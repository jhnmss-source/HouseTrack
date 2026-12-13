// routes/dashboard.js: live numbers for the Owner / Admin dashboard. Mount at /api/dashboard
const router = require('express').Router();
const db = require('../db');
const { requireRole } = require('../middleware/auth');
const { HttpError, handle, todayManila } = require('../utils/dueHelpers');

// Verified payments grouped per due, so balances never count Pending or Rejected money
const PAID_PER_DUE = `(SELECT due_id, SUM(amount) AS paid FROM payments WHERE status = 'Verified' GROUP BY due_id)`;

function lastMonths(endMonth, n) {
  const [y, m] = endMonth.split('-').map(Number);
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 1 - (n - 1 - i), 1));
    return d.toISOString().slice(0, 7);
  });
}

// GET /api/dashboard?month=2026-11   (month is optional, defaults to the current month in Manila)
router.get('/', requireRole('Owner', 'System Administrator'), handle(async (req, res) => {
  const month = req.query.month || todayManila().slice(0, 7);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new HttpError(400, 'month must be in YYYY-MM format');
  const first = `${month}-01`;
  const months = lastMonths(month, 6);

  const [
    [[collected]], [[balances]], [[pending]], [duesByStatus], [unitRows], [repairRows], [[tenants]], [recent], [trend],
  ] = await Promise.all([
    db.query(
      `SELECT COALESCE(SUM(amount), 0) AS total FROM payments
       WHERE status = 'Verified' AND payment_date >= ? AND payment_date < DATE_ADD(?, INTERVAL 1 MONTH)`,
      [first, first]
    ),
    db.query(
      `SELECT COALESCE(SUM(d.amount - COALESCE(p.paid, 0)), 0) AS outstanding,
              COALESCE(SUM(CASE WHEN d.status = 'Overdue' THEN d.amount - COALESCE(p.paid, 0) END), 0) AS overdue_amount,
              COUNT(CASE WHEN d.status = 'Overdue' THEN 1 END) AS overdue_count
       FROM dues d LEFT JOIN ${PAID_PER_DUE} p ON p.due_id = d.due_id
       WHERE d.status <> 'Paid'`
    ),
    db.query("SELECT COUNT(*) AS n FROM payments WHERE status = 'Pending'"),
    db.query('SELECT status, COUNT(*) AS n FROM dues GROUP BY status'),
    db.query('SELECT status, COUNT(*) AS n FROM units WHERE is_archived = 0 GROUP BY status'),
    db.query(
      `SELECT status, COUNT(*) AS n,
              SUM(priority = 'Urgent' AND status IN ('Pending', 'In Progress')) AS urgent_open
       FROM repair_requests GROUP BY status`
    ),
    db.query("SELECT COUNT(*) AS n FROM tenants t JOIN users u ON u.user_id = t.user_id WHERE u.status = 'Active'"),
    db.query(
      `SELECT p.payment_id, p.amount, p.payment_date, p.method, p.status, u.full_name AS tenant_name, un.unit_name
       FROM payments p
       JOIN dues d ON d.due_id = p.due_id
       JOIN rental_contracts rc ON rc.contract_id = d.contract_id
       JOIN tenants t ON t.tenant_id = rc.tenant_id
       JOIN users u ON u.user_id = t.user_id
       JOIN units un ON un.unit_id = rc.unit_id
       ORDER BY p.payment_date DESC, p.payment_id DESC LIMIT 5`
    ),
    db.query(
      `SELECT DATE_FORMAT(payment_date, '%Y-%m') AS month, SUM(amount) AS collected
       FROM payments
       WHERE status = 'Verified' AND payment_date >= ? AND payment_date < DATE_ADD(?, INTERVAL 1 MONTH)
       GROUP BY month`,
      [`${months[0]}-01`, first]
    ),
  ]);

  const countBy = (rows, keys) => Object.fromEntries(keys.map((k) => [k, Number(rows.find((r) => r.status === k)?.n || 0)]));
  const unitCounts = countBy(unitRows, ['Vacant', 'Occupied', 'Under Repair']);
  const totalUnits = Object.values(unitCounts).reduce((a, b) => a + b, 0);
  const trendMap = Object.fromEntries(trend.map((r) => [r.month, Number(r.collected)]));

  res.json({
    month,
    collected_this_month: Number(collected.total),
    total_outstanding: Number(balances.outstanding),
    overdue: { count: Number(balances.overdue_count), amount: Number(balances.overdue_amount) },
    payments_awaiting_verification: Number(pending.n),
    active_tenants: Number(tenants.n),
    dues_by_status: countBy(duesByStatus, ['Unpaid', 'Partially Paid', 'Paid', 'Overdue']),
    units: {
      total: totalUnits,
      ...unitCounts,
      occupancy_rate: totalUnits ? Math.round((unitCounts.Occupied / totalUnits) * 100) : 0,
    },
    repairs: {
      ...countBy(repairRows, ['Pending', 'In Progress', 'Resolved', 'Rejected']),
      urgent_open: repairRows.reduce((sum, r) => sum + Number(r.urgent_open || 0), 0),
    },
    recent_payments: recent,
    monthly_collections: months.map((m) => ({ month: m, collected: trendMap[m] || 0 })),
  });
}));

module.exports = router;