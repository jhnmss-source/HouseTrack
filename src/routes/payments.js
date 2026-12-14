// routes/payments.js: payments, verification and receipts. Mount at /api/payments
const router = require('express').Router();
const db = require('../db');
const { requireRole } = require('../middleware/guards');
const {
  HttpError, handle, cents, todayManila, isRealDate, withTransaction,
  getSetting, logAudit, verifiedTotal, recalcDueStatus, issueReceipt,
} = require('../utils/dueHelpers');

const STAFF = ['Owner', 'System Administrator'];
const METHODS = ['Cash', 'GCash', 'Bank Transfer'];
const PAYMENT_STATUSES = ['Pending', 'Verified', 'Rejected'];
const isStaff = (user) => STAFF.includes(user.role);
const peso = (n) => `₱${Number(n).toFixed(2)}`;

// GET /api/payments?status=Pending&due_id=8   (tenants only see their own)
router.get('/', requireRole('Tenant', ...STAFF), handle(async (req, res) => {
  const where = [];
  const params = [];
  if (!isStaff(req.user)) {
    where.push('t.user_id = ?');
    params.push(req.user.user_id);
  }
  if (req.query.status) {
    if (!PAYMENT_STATUSES.includes(req.query.status)) throw new HttpError(400, `status must be one of: ${PAYMENT_STATUSES.join(', ')}`);
    where.push('p.status = ?');
    params.push(req.query.status);
  }
  if (req.query.due_id) {
    where.push('p.due_id = ?');
    params.push(Number(req.query.due_id));
  }
  const [rows] = await db.query(
    `SELECT p.payment_id, p.due_id, d.description, p.amount, p.payment_date, p.method,
            p.reference_number, p.proof_path, p.status, u.full_name AS tenant_name, un.unit_name,
            r.receipt_id, r.receipt_number
     FROM payments p
     JOIN dues d ON d.due_id = p.due_id
     JOIN rental_contracts rc ON rc.contract_id = d.contract_id
     JOIN tenants t ON t.tenant_id = rc.tenant_id
     JOIN users u ON u.user_id = t.user_id
     JOIN units un ON un.unit_id = rc.unit_id
     LEFT JOIN receipts r ON r.payment_id = p.payment_id
     ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
     ORDER BY p.payment_date DESC, p.payment_id DESC`,
    params
  );
  res.json(rows);
}));

// POST /api/payments: a tenant submits a payment (Pending until verified);
// the Owner/Admin records one and it is Verified immediately with a receipt (send "status":"Pending" to hold it).
router.post('/', requireRole('Tenant', ...STAFF), handle(async (req, res) => {
  const { due_id, amount, payment_date, method, reference_number, proof_path } = req.body;
  const amt = Number(amount);
  const ref = reference_number ? String(reference_number).trim() : null;

  if (!Number.isInteger(Number(due_id))) throw new HttpError(400, 'due_id is required');
  if (!(amt > 0) || Math.abs(amt * 100 - cents(amt)) > 1e-6) throw new HttpError(400, 'amount must be greater than 0 with at most 2 decimals');
  if (!METHODS.includes(method)) throw new HttpError(400, `method must be one of: ${METHODS.join(', ')}`);
  if (!isRealDate(payment_date) || payment_date > todayManila()) throw new HttpError(400, 'payment_date must be a valid YYYY-MM-DD date, not in the future');
  if (method !== 'Cash' && !ref) throw new HttpError(400, `reference_number is required for ${method} payments`);

  const autoVerify = isStaff(req.user) && req.body.status !== 'Pending';

  const out = await withTransaction(async (conn) => {
    const [[due]] = await conn.query('SELECT due_id, contract_id, amount, status FROM dues WHERE due_id = ? FOR UPDATE', [due_id]);
    if (!due) throw new HttpError(404, 'Due not found');

    if (req.user.role === 'Tenant') {
      const [own] = await conn.query(
        `SELECT 1 FROM rental_contracts rc JOIN tenants t ON t.tenant_id = rc.tenant_id
         WHERE rc.contract_id = ? AND t.user_id = ?`,
        [due.contract_id, req.user.user_id]
      );
      if (!own.length) throw new HttpError(403, 'You can only pay your own dues');
    }
    if (due.status === 'Paid') throw new HttpError(409, 'This due is already fully paid');

    const balance = cents(due.amount) - cents(await verifiedTotal(conn, due.due_id));
    let availableBalance = balance;
    if (req.user.role === 'Tenant') {
      const [[pending]] = await conn.query(
        `SELECT COALESCE(SUM(amount), 0) AS pending
         FROM payments
         WHERE due_id = ? AND status = 'Pending'`,
        [due.due_id]
      );
      availableBalance = balance - cents(pending.pending);
      if (availableBalance <= 0) {
        throw new HttpError(409, 'This due already has a payment awaiting verification');
      }
    }
    if (cents(amt) > availableBalance) throw new HttpError(400, `Amount exceeds the remaining balance of ${peso(availableBalance / 100)}`);

    const [ins] = await conn.query(
      `INSERT INTO payments (due_id, amount, payment_date, method, reference_number, proof_path, status, recorded_by)
       VALUES (?,?,?,?,?,?,?,?)`,
      [due.due_id, amt, payment_date, method, ref, proof_path || null, autoVerify ? 'Verified' : 'Pending', req.user.user_id]
    );
    await logAudit(conn, req, 'RECORD_PAYMENT', 'payment', ins.insertId, `${method} payment of ${peso(amt)} for due #${due.due_id}`);

    let receiptNumber = null;
    let dueStatus = due.status;
    if (autoVerify) {
      receiptNumber = await issueReceipt(conn, req, ins.insertId);
      dueStatus = await recalcDueStatus(conn, due.due_id);
    }
    return { payment_id: ins.insertId, status: autoVerify ? 'Verified' : 'Pending', receipt_number: receiptNumber, due_status: dueStatus };
  });
  res.status(201).json(out);
}));

// PATCH /api/payments/:id/verify: confirm a Pending payment, issue its receipt, update the due
router.patch('/:id/verify', requireRole(...STAFF), handle(async (req, res) => {
  const out = await withTransaction(async (conn) => {
    const [[pay]] = await conn.query('SELECT payment_id, due_id, amount, status FROM payments WHERE payment_id = ? FOR UPDATE', [req.params.id]);
    if (!pay) throw new HttpError(404, 'Payment not found');
    if (pay.status !== 'Pending') throw new HttpError(409, `Payment is already ${pay.status}`);

    const [[due]] = await conn.query('SELECT amount FROM dues WHERE due_id = ? FOR UPDATE', [pay.due_id]);
    const balance = cents(due.amount) - cents(await verifiedTotal(conn, pay.due_id));
    if (cents(pay.amount) > balance) throw new HttpError(409, `Verifying this would exceed the due (remaining balance is ${peso(balance / 100)})`);

    await conn.query("UPDATE payments SET status = 'Verified' WHERE payment_id = ?", [pay.payment_id]);
    await logAudit(conn, req, 'VERIFY_PAYMENT', 'payment', pay.payment_id, `Payment #${pay.payment_id} verified`);
    const receiptNumber = await issueReceipt(conn, req, pay.payment_id);
    const dueStatus = await recalcDueStatus(conn, pay.due_id);
    return { payment_id: pay.payment_id, status: 'Verified', receipt_number: receiptNumber, due_status: dueStatus };
  });
  res.json(out);
}));

// PATCH /api/payments/:id/reject  { "reason": "Reference number not found" }
router.patch('/:id/reject', requireRole(...STAFF), handle(async (req, res) => {
  const out = await withTransaction(async (conn) => {
    const [[pay]] = await conn.query('SELECT payment_id, status FROM payments WHERE payment_id = ? FOR UPDATE', [req.params.id]);
    if (!pay) throw new HttpError(404, 'Payment not found');
    if (pay.status !== 'Pending') throw new HttpError(409, `Payment is already ${pay.status}`);
    await conn.query("UPDATE payments SET status = 'Rejected' WHERE payment_id = ?", [pay.payment_id]);
    const reason = req.body.reason ? `: ${String(req.body.reason).trim()}` : '';
    await logAudit(conn, req, 'REJECT_PAYMENT', 'payment', pay.payment_id, `Payment #${pay.payment_id} rejected${reason}`);
    return { payment_id: pay.payment_id, status: 'Rejected' };
  });
  res.json(out);
}));

// GET /api/payments/:id/receipt: everything needed to render or print a receipt
router.get('/:id/receipt', requireRole('Tenant', ...STAFF), handle(async (req, res) => {
  const [[r]] = await db.query(
    `SELECT r.receipt_number, r.issued_at, p.payment_id, p.amount, p.payment_date, p.method, p.reference_number,
            d.due_id, d.description, d.amount AS due_amount,
            u.full_name AS tenant_name, t.user_id AS tenant_user_id, un.unit_name, pr.name AS property_name,
            ib.full_name AS issued_by
     FROM receipts r
     JOIN payments p ON p.payment_id = r.payment_id
     JOIN dues d ON d.due_id = p.due_id
     JOIN rental_contracts rc ON rc.contract_id = d.contract_id
     JOIN tenants t ON t.tenant_id = rc.tenant_id
     JOIN users u ON u.user_id = t.user_id
     JOIN units un ON un.unit_id = rc.unit_id
     JOIN properties pr ON pr.property_id = un.property_id
     JOIN users ib ON ib.user_id = r.issued_by
     WHERE p.payment_id = ?`,
    [req.params.id]
  );
  if (!r) throw new HttpError(404, 'No receipt for this payment (it may not be verified yet)');
  if (req.user.role === 'Tenant' && r.tenant_user_id !== req.user.user_id) throw new HttpError(403, 'You can only view your own receipts');

  const { tenant_user_id, ...receipt } = r;
  receipt.business_name = await getSetting(db, 'business_name', 'HouseTrack');
  receipt.currency = await getSetting(db, 'currency', 'PHP');
  receipt.remaining_balance = (cents(r.due_amount) - cents(await verifiedTotal(db, r.due_id))) / 100;
  res.json(receipt);
}));

module.exports = router;