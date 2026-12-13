// utils/dueHelpers.js: shared helpers for dues, payments, receipts, and the scheduler
const db = require('../db');

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// Wraps an async route so thrown errors become JSON responses instead of hanging the request
const handle = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (err) {
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
    console.error(err);
    res.status(500).json({ error: 'Internal server error' });
  }
};

// Money math in whole centavos so 0.1 + 0.2 style float errors never reach the database
const cents = (n) => Math.round(Number(n) * 100);

// Today's date in Manila as 'YYYY-MM-DD', independent of the server's or MySQL's timezone
const todayManila = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });

const isRealDate = (s) =>
  typeof s === 'string' &&
  /^\d{4}-\d{2}-\d{2}$/.test(s) &&
  new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;

async function withTransaction(fn) {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const out = await fn(conn);
    await conn.commit();
    return out;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

async function getSetting(conn, key, fallback) {
  const [rows] = await conn.query('SELECT setting_value FROM system_settings WHERE setting_key = ?', [key]);
  return rows.length ? rows[0].setting_value : fallback;
}

async function getGraceDays(conn = db) {
  const n = parseInt(await getSetting(conn, 'grace_period_days', '0'), 10);
  return Number.isNaN(n) ? 0 : n;
}

// req may be null (e.g. the scheduler), which logs a system action with no user
async function logAudit(conn, req, action, entityType, entityId, details) {
  await conn.query(
    'INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details, ip_address) VALUES (?,?,?,?,?,?)',
    [req?.user?.user_id ?? null, action, entityType, entityId, details, req?.ip ?? null]
  );
}

// Sum of Verified payments for a due (Pending and Rejected never count)
async function verifiedTotal(conn, dueId) {
  const [[row]] = await conn.query(
    "SELECT COALESCE(SUM(amount), 0) AS paid FROM payments WHERE due_id = ? AND status = 'Verified'",
    [dueId]
  );
  return Number(row.paid);
}

// Recomputes a due's status from its Verified payments and the grace period:
// fully paid -> Paid, past due + grace -> Overdue, some paid -> Partially Paid, else Unpaid
async function recalcDueStatus(conn, dueId) {
  const grace = await getGraceDays(conn);
  const [[due]] = await conn.query(
    'SELECT amount, DATE_ADD(due_date, INTERVAL ? DAY) < ? AS is_late FROM dues WHERE due_id = ?',
    [grace, todayManila(), dueId]
  );
  const paid = await verifiedTotal(conn, dueId);

  let status;
  if (cents(paid) >= cents(due.amount)) status = 'Paid';
  else if (due.is_late) status = 'Overdue';
  else if (paid > 0) status = 'Partially Paid';
  else status = 'Unpaid';

  await conn.query('UPDATE dues SET status = ? WHERE due_id = ?', [status, dueId]);
  return status;
}

// Creates the receipt row for a Verified payment, e.g. HT-2026-0009 (prefix comes from system_settings)
async function issueReceipt(conn, req, paymentId) {
  const prefix = await getSetting(conn, 'receipt_prefix', 'HT');
  const stem = `${prefix}-${todayManila().slice(0, 4)}-`;
  const [[row]] = await conn.query(
    `SELECT COALESCE(MAX(CAST(SUBSTRING(receipt_number, ?) AS UNSIGNED)), 0) AS last_no
     FROM receipts WHERE receipt_number LIKE ?`,
    [stem.length + 1, `${stem}%`]
  );
  const receiptNumber = `${stem}${String(Number(row.last_no) + 1).padStart(4, '0')}`;
  const [ins] = await conn.query(
    'INSERT INTO receipts (payment_id, receipt_number, issued_by) VALUES (?,?,?)',
    [paymentId, receiptNumber, req.user.user_id]
  );
  await logAudit(conn, req, 'ISSUE_RECEIPT', 'receipt', ins.insertId, `Receipt ${receiptNumber} issued`);
  return receiptNumber;
}

module.exports = {
  HttpError, handle, cents, todayManila, isRealDate, withTransaction,
  getSetting, getGraceDays, logAudit, verifiedTotal, recalcDueStatus, issueReceipt,
};