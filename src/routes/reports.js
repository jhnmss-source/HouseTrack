
// routes/reports.js
// Owner reports. Mount at /api/reports

const express = require('express');
const db = require('../db');
const { requireRole } = require('../middleware/guards');

const router = express.Router();

// Only Owners and System Administrators can access reports
router.use(requireRole('Owner', 'System Administrator'));

const isDate = (s) =>
    typeof s === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(s) &&
    !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) &&
    new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;

// Verified payments per due, so balances never count Pending or Rejected money
const PAID_PER_DUE = `
    (SELECT due_id, SUM(amount) AS paid
     FROM payments
     WHERE status = 'Verified'
     GROUP BY due_id)
`;

// GET /api/reports?from=2026-01-01&to=2026-12-31
router.get('/', async (req, res) => {
    try {
        const today = new Date().toLocaleDateString('en-CA', {
            timeZone: 'Asia/Manila'
        });

        const from = req.query.from || today.slice(0, 4) + '-01-01';
        const to = req.query.to || today;

        // Validate dates
        if (!isDate(from) || !isDate(to)) {
            return res.status(400).json({
                error: 'Dates must be YYYY-MM-DD.'
            });
        }

        if (from > to) {
            return res.status(400).json({
                error: 'The From date must be before the To date.'
            });
        }

        // Run all report queries
        const [
            [[collected]],
            [byMonth],
            [byMethod],
            [[balances]],
            [overdue],
            [units],
            [repairs]
        ] = await Promise.all([
            // Total verified payments
            db.query(
                `SELECT
                    COALESCE(SUM(amount), 0) AS total,
                    COUNT(*) AS count
                 FROM payments
                 WHERE status = 'Verified'
                 AND payment_date BETWEEN ? AND ?`,
                [from, to]
            ),

            // Monthly collection summary
            db.query(
                `SELECT
                    DATE_FORMAT(payment_date, '%Y-%m') AS month,
                    SUM(amount) AS total
                 FROM payments
                 WHERE status = 'Verified'
                 AND payment_date BETWEEN ? AND ?
                 GROUP BY month
                 ORDER BY month`,
                [from, to]
            ),

            // Collection by payment method
            db.query(
                `SELECT
                    method,
                    SUM(amount) AS total,
                    COUNT(*) AS count
                 FROM payments
                 WHERE status = 'Verified'
                 AND payment_date BETWEEN ? AND ?
                 GROUP BY method
                 ORDER BY total DESC`,
                [from, to]
            ),

            // Outstanding and overdue balances
            db.query(
                `SELECT
                    COALESCE(
                        SUM(d.amount - COALESCE(p.paid, 0)), 0
                    ) AS outstanding,

                    COALESCE(
                        SUM(
                            CASE
                                WHEN d.status = 'Overdue'
                                THEN d.amount - COALESCE(p.paid, 0)
                            END
                        ), 0
                    ) AS overdue

                 FROM dues d
                 LEFT JOIN ${PAID_PER_DUE} p
                    ON p.due_id = d.due_id
                 WHERE d.status <> 'Paid'`
            ),

            // List of overdue tenants and balances
            db.query(
                `SELECT
                    u.full_name AS tenant_name,
                    CONCAT(pr.name, ' - ', un.unit_name) AS unit,
                    d.description,
                    d.due_date,
                    d.amount - COALESCE(p.paid, 0) AS balance

                 FROM dues d

                 LEFT JOIN ${PAID_PER_DUE} p
                    ON p.due_id = d.due_id

                 JOIN rental_contracts rc
                    ON rc.contract_id = d.contract_id

                 JOIN tenants t
                    ON t.tenant_id = rc.tenant_id

                 JOIN users u
                    ON u.user_id = t.user_id

                 JOIN units un
                    ON un.unit_id = rc.unit_id

                 JOIN properties pr
                    ON pr.property_id = un.property_id

                 WHERE d.status = 'Overdue'
                 ORDER BY d.due_date`
            ),

            // Unit status summary
            db.query(
                `SELECT
                    status,
                    COUNT(*) AS n
                 FROM units
                 WHERE is_archived = 0
                 GROUP BY status`
            ),

            // Repair request summary
            db.query(
                `SELECT
                    status,
                    COUNT(*) AS n
                 FROM repair_requests
                 WHERE DATE(created_at) BETWEEN ? AND ?
                 GROUP BY status`,
                [from, to]
            )
        ]);

        // Return report data
        res.json({
            from,
            to,

            collected: collected.total,
            payment_count: collected.count,

            outstanding: balances.outstanding,
            overdue_amount: balances.overdue,

            by_month: byMonth,
            by_method: byMethod,
            overdue_list: overdue,

            units,
            repairs
        });

    } catch (err) {
        console.error('Reports database error:', err);

        return res.status(500).json({
            error: 'Could not generate reports.'
        });
    }
});

// Export router
module.exports = router;
