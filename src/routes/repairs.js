// routes/repairs.js: repair requests. Mount at /api/repairs
const express = require('express');
const db = require('../db');
const { requireRole } = require('../middleware/guards');

const router = express.Router();

const STAFF = ['Owner', 'System Administrator'];
const PRIORITIES = ['Low', 'Medium', 'High', 'Urgent'];
const STATUSES = ['Pending', 'In Progress', 'Resolved', 'Rejected'];
const isStaff = (user) => STAFF.includes(user.role);

router.use(requireRole('Tenant', ...STAFF));

function fail(res, status, message) {
    return res.status(status).json({ error: message });
}

async function audit(req, action, id, details) {
    await db.query(
        'INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details, ip_address) VALUES (?,?,?,?,?,?)',
        [req.session.user.user_id, action, 'repair_request', id, details, req.ip || null]
    );
}

// GET /api/repairs/options: who is logged in, and which units a tenant can report for
router.get('/options', async (req, res) => {
    const user = req.session.user;
    let units = [];
    if (!isStaff(user)) {
        [units] = await db.query(
            `SELECT un.unit_id, CONCAT(p.name, ' - ', un.unit_name) AS label
             FROM rental_contracts rc
             JOIN tenants t ON t.tenant_id = rc.tenant_id
             JOIN units un ON un.unit_id = rc.unit_id
             JOIN properties p ON p.property_id = un.property_id
             WHERE t.user_id = ? AND rc.status = 'Active'`,
            [user.user_id]
        );
    }
    res.json({ role: user.role, name: user.full_name, units });
});

// GET /api/repairs?q=text&status=Pending&priority=Urgent   (tenants only see their own)
router.get('/', async (req, res) => {
    const { q, status, priority } = req.query;
    const where = [];
    const values = [];

    if (!isStaff(req.session.user)) {
        where.push('t.user_id = ?');
        values.push(req.session.user.user_id);
    }
    if (q && q.trim()) {
        where.push('(r.title LIKE ? OR u.full_name LIKE ? OR un.unit_name LIKE ?)');
        const like = '%' + q.trim() + '%';
        values.push(like, like, like);
    }
    if (status) {
        if (!STATUSES.includes(status)) return fail(res, 400, 'Invalid status.');
        where.push('r.status = ?');
        values.push(status);
    }
    if (priority) {
        if (!PRIORITIES.includes(priority)) return fail(res, 400, 'Invalid priority.');
        where.push('r.priority = ?');
        values.push(priority);
    }

    const [rows] = await db.query(
        `SELECT r.request_id, r.title, r.description, r.priority, r.status,
                r.resolution_notes, r.created_at, r.resolved_at,
                u.full_name AS tenant_name, p.name AS property_name, un.unit_name
         FROM repair_requests r
         JOIN tenants t ON t.tenant_id = r.tenant_id
         JOIN users u ON u.user_id = t.user_id
         JOIN units un ON un.unit_id = r.unit_id
         JOIN properties p ON p.property_id = un.property_id
         ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
         ORDER BY FIELD(r.status, 'Pending', 'In Progress', 'Resolved', 'Rejected'),
                  FIELD(r.priority, 'Urgent', 'High', 'Medium', 'Low'),
                  r.created_at DESC`,
        values
    );
    res.json(rows);
});

// POST /api/repairs: a tenant submits a new request for a unit they rent
router.post('/', requireRole('Tenant'), async (req, res) => {
    const { unit_id, title, description, priority } = req.body;
    const cleanTitle = String(title || '').trim();
    const cleanDesc = String(description || '').trim();

    if (!unit_id) return fail(res, 400, 'Please choose a unit.');
    if (!cleanTitle || cleanTitle.length > 120) return fail(res, 400, 'Title is required (up to 120 characters).');
    if (!cleanDesc) return fail(res, 400, 'Please describe the problem.');
    if (priority && !PRIORITIES.includes(priority)) return fail(res, 400, 'Invalid priority.');

    const [[contract]] = await db.query(
        `SELECT t.tenant_id FROM rental_contracts rc
         JOIN tenants t ON t.tenant_id = rc.tenant_id
         WHERE t.user_id = ? AND rc.unit_id = ? AND rc.status = 'Active' LIMIT 1`,
        [req.session.user.user_id, unit_id]
    );
    if (!contract) return fail(res, 403, 'You can only report repairs for a unit you are renting.');

    const [ins] = await db.query(
        'INSERT INTO repair_requests (tenant_id, unit_id, title, description, priority) VALUES (?,?,?,?,?)',
        [contract.tenant_id, unit_id, cleanTitle, cleanDesc, priority || 'Medium']
    );
    await audit(req, 'SUBMIT_REPAIR', ins.insertId, `${req.session.user.full_name} submitted a repair request`);
    res.status(201).json({ request_id: ins.insertId });
});

// PUT /api/repairs/:id/status: Owner or Admin updates the status
router.put('/:id/status', requireRole(...STAFF), async (req, res) => {
    const { status, resolution_notes } = req.body;
    const notes = resolution_notes ? String(resolution_notes).trim() : null;

    if (!STATUSES.includes(status)) return fail(res, 400, 'Invalid status.');
    if ((status === 'Resolved' || status === 'Rejected') && !notes) {
        return fail(res, 400, 'Please add a note when resolving or rejecting a request.');
    }

    const [result] = await db.query(
        `UPDATE repair_requests
         SET status = ?, resolution_notes = COALESCE(?, resolution_notes),
             resolved_at = IF(? IN ('Resolved', 'Rejected'), NOW(), NULL)
         WHERE request_id = ?`,
        [status, notes, status, req.params.id]
    );
    if (result.affectedRows === 0) return fail(res, 404, 'Repair request not found.');

    await audit(req, 'UPDATE_REPAIR_STATUS', Number(req.params.id), `Status changed to ${status}`);
    res.json({ ok: true });
});

module.exports = router;
