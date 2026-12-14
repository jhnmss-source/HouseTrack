// routes/dues.js: dues (what tenants owe). Mount at /api/dues
const router = require('express').Router();
const db = require('../db');
const { requireRole } = require('../middleware/guards');
const { HttpError, handle, cents, todayManila, isRealDate, withTransaction, logAudit } = require('../utils/dueHelpers');

const STAFF = ['Owner', 'System Administrator'];
const DUE_STATUSES = ['Unpaid', 'Partially Paid', 'Paid', 'Overdue'];

// Each due with tenant, unit, how much has been Verified-paid, and the remaining balance
const DUES_SELECT = `
  SELECT d.due_id, d.contract_id, d.description, d.billing_month, d.amount, d.due_date, d.status,
         t.tenant_id, u.full_name AS tenant_name, un.unit_name, pr.name AS property_name,
         COALESCE(p.paid, 0) AS amount_paid,
         d.amount - COALESCE(p.paid, 0) AS balance,
         COALESCE(q.pending, 0) AS pending_amount
  FROM dues d
  JOIN rental_contracts rc ON rc.contract_id = d.contract_id
  JOIN tenants t ON t.tenant_id = rc.tenant_id
  JOIN users u ON u.user_id = t.user_id
  JOIN units un ON un.unit_id = rc.unit_id
  JOIN properties pr ON pr.property_id = un.property_id
  LEFT JOIN (SELECT due_id, SUM(amount) AS paid FROM payments WHERE status = 'Verified' GROUP BY due_id) p
         ON p.due_id = d.due_id
  LEFT JOIN (SELECT due_id, SUM(amount) AS pending FROM payments WHERE status = 'Pending' GROUP BY due_id) q
         ON q.due_id = d.due_id`;

// GET /api/dues?status=Overdue&tenant_id=1   (tenants only ever see their own dues)
router.get('/', requireRole('Tenant', ...STAFF), handle(async (req, res) => {
  const where = [];
  const params = [];
  if (req.user.role === 'Tenant') {
    where.push('t.user_id = ?');
    params.push(req.user.user_id);
  } else if (req.query.tenant_id) {
    where.push('t.tenant_id = ?');
    params.push(Number(req.query.tenant_id));
  }
  if (req.query.status) {
    if (!DUE_STATUSES.includes(req.query.status)) throw new HttpError(400, `status must be one of: ${DUE_STATUSES.join(', ')}`);
    where.push('d.status = ?');
    params.push(req.query.status);
  }
  const [rows] = await db.query(
    `${DUES_SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY d.due_date DESC, d.due_id DESC`,
    params
  );
  res.json(rows);
}));

// GET /api/dues/:id: one due plus its payments
router.get('/:id', requireRole('Tenant', ...STAFF), handle(async (req, res) => {
  const [[due]] = await db.query(`${DUES_SELECT} WHERE d.due_id = ?`, [req.params.id]);
  if (!due) throw new HttpError(404, 'Due not found');
  if (req.user.role === 'Tenant') {
    const [[own]] = await db.query('SELECT 1 AS ok FROM tenants WHERE tenant_id = ? AND user_id = ?', [due.tenant_id, req.user.user_id]);
    if (!own) throw new HttpError(403, 'You can only view your own dues');
  }
  const [payments] = await db.query(
    `SELECT p.payment_id, p.amount, p.payment_date, p.method, p.reference_number, p.status, r.receipt_number
     FROM payments p LEFT JOIN receipts r ON r.payment_id = p.payment_id
     WHERE p.due_id = ? ORDER BY p.payment_date, p.payment_id`,
    [due.due_id]
  );
  res.json({ ...due, payments });
}));

// POST /api/dues: add a single charge (rent, penalty, etc.) to a contract
router.post('/', requireRole(...STAFF), handle(async (req, res) => {
  const { contract_id, description, billing_month, amount, due_date } = req.body;
  const amt = Number(amount);
  if (!description || !String(description).trim()) throw new HttpError(400, 'description is required');
  if (!(amt > 0) || Math.abs(amt * 100 - cents(amt)) > 1e-6) throw new HttpError(400, 'amount must be greater than 0 with at most 2 decimals');
  if (!isRealDate(due_date)) throw new HttpError(400, 'due_date must be a valid YYYY-MM-DD date');
  const bm = String(billing_month || due_date).slice(0, 7) + '-01';
  if (!isRealDate(bm)) throw new HttpError(400, 'billing_month must look like YYYY-MM or YYYY-MM-DD');

  const id = await withTransaction(async (conn) => {
    const [[c]] = await conn.query('SELECT contract_id FROM rental_contracts WHERE contract_id = ?', [contract_id]);
    if (!c) throw new HttpError(404, 'Contract not found');
    const [r] = await conn.query(
      'INSERT INTO dues (contract_id, description, billing_month, amount, due_date) VALUES (?,?,?,?,?)',
      [contract_id, String(description).trim(), bm, amt, due_date]
    );
    await logAudit(conn, req, 'CREATE_DUE', 'due', r.insertId, `${String(description).trim()} (₱${amt.toFixed(2)}) added to contract #${contract_id}`);
    return r.insertId;
  });
  res.status(201).json({ due_id: id });
}));

// POST /api/dues/generate  { "month": "2026-12" }: create that month's rent for every Active contract.
// Safe to run twice; contracts that already have that month's rent are skipped.
router.post('/generate', requireRole(...STAFF), handle(async (req, res) => {
  const month = req.body.month || todayManila().slice(0, 7);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new HttpError(400, 'month must be in YYYY-MM format');
  const first = `${month}-01`;
  const [y, m] = month.split('-').map(Number);
  const monthName = new Date(Date.UTC(y, m - 1, 1)).toLocaleString('en-US', { month: 'long', timeZone: 'UTC' });
  const description = `Rent - ${monthName} ${y}`;

  const created = await withTransaction(async (conn) => {
    const [contracts] = await conn.query(
      `SELECT contract_id, monthly_rent, due_day FROM rental_contracts
       WHERE status = 'Active' AND start_date <= LAST_DAY(?) AND end_date >= ?`,
      [first, first]
    );
    let count = 0;
    for (const c of contracts) {
      const [exists] = await conn.query(
        'SELECT 1 FROM dues WHERE contract_id = ? AND billing_month = ? AND description = ?',
        [c.contract_id, first, description]
      );
      if (exists.length) continue;
      await conn.query(
        'INSERT INTO dues (contract_id, description, billing_month, amount, due_date) VALUES (?,?,?,?,?)',
        [c.contract_id, description, first, c.monthly_rent, `${month}-${String(c.due_day).padStart(2, '0')}`]
      );
      count++;
    }
    await logAudit(conn, req, 'GENERATE_DUES', 'due', null, `${description}: ${count} due(s) created`);
    return count;
  });
  res.status(201).json({ month, description, created });
}));

module.exports = router;