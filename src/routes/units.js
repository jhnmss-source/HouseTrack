
const express = require('express');
const db = require('../db');
const requireLogin = require('../middleware/authMiddleware');

const router = express.Router();

router.use(requireLogin);

const STATUSES = ['Vacant', 'Occupied', 'Under Repair'];

function validateUnit(body) {
    const { property_id, unit_name, monthly_rent, status } = body;

    if (!property_id || !unit_name || !String(unit_name).trim()) {
        return 'Property and unit name are required.';
    }

    if (
        monthly_rent === undefined ||
        monthly_rent === '' ||
        isNaN(monthly_rent) ||
        Number(monthly_rent) < 0
    ) {
        return 'Monthly rent must be a number, 0 or higher.';
    }

    if (status && !STATUSES.includes(status)) {
        return 'Status must be Vacant, Occupied, or Under Repair.';
    }

    return null;
}

function handleDbError(err, res) {
    if (err.code === 'ER_DUP_ENTRY') {
        return res.status(409).json({
            message: 'That unit name already exists in this property.'
        });
    }

    if (err.code === 'ER_NO_REFERENCED_ROW_2') {
        return res.status(400).json({
            message: 'Property does not exist.'
        });
    }

    console.error('Units database error:', err);

    return res.status(500).json({
        message: 'Database error.'
    });
}

// VIEW ALL
router.get('/', async (req, res) => {
    try {
        const [results] = await db.query(`
            SELECT unit_id, property_id, unit_name, monthly_rent,
                   status, description
            FROM units
            WHERE is_archived = 0
            ORDER BY property_id, unit_name
        `);

        res.json(results);
    } catch (err) {
        handleDbError(err, res);
    }
});

// PROPERTY LIST (names for the unit form dropdown)
router.get('/properties', async (req, res) => {
    try {
        const [rows] = await db.query('SELECT property_id, name FROM properties ORDER BY name');
        res.json(rows);
    } catch (err) {
        console.error('Properties database error:', err);
        res.status(500).json({ message: 'Could not load properties.' });
    }
});

// VIEW ONE
router.get('/:id', async (req, res) => {
    try {
        const [results] = await db.query(`
            SELECT unit_id, property_id, unit_name, monthly_rent,
                   status, description
            FROM units
            WHERE unit_id = ? AND is_archived = 0
            LIMIT 1
        `, [req.params.id]);

        if (results.length === 0) {
            return res.status(404).json({
                message: 'Unit not found.'
            });
        }

        res.json(results[0]);
    } catch (err) {
        handleDbError(err, res);
    }
});

// ADD
router.post('/', async (req, res) => {
    const error = validateUnit(req.body);
    if (error) {
        return res.status(400).json({ message: error });
    }

    const {
        property_id,
        unit_name,
        monthly_rent,
        status,
        description
    } = req.body;

    try {
        const [result] = await db.query(`
            INSERT INTO units
                (property_id, unit_name, monthly_rent, status, description)
            VALUES (?, ?, ?, ?, ?)
        `, [
            property_id,
            unit_name.trim(),
            monthly_rent,
            status || 'Vacant',
            description || null
        ]);

        res.status(201).json({
            message: 'Unit added.',
            unit_id: result.insertId
        });
    } catch (err) {
        handleDbError(err, res);
    }
});

// EDIT
router.put('/:id', async (req, res) => {
    const error = validateUnit(req.body);
    if (error) {
        return res.status(400).json({ message: error });
    }

    const {
        property_id,
        unit_name,
        monthly_rent,
        status,
        description
    } = req.body;

    try {
        const [result] = await db.query(`
            UPDATE units
            SET property_id = ?, unit_name = ?, monthly_rent = ?,
                status = ?, description = ?
            WHERE unit_id = ? AND is_archived = 0
        `, [
            property_id,
            unit_name.trim(),
            monthly_rent,
            status || 'Vacant',
            description || null,
            req.params.id
        ]);

        if (result.affectedRows === 0) {
            return res.status(404).json({
                message: 'Unit not found.'
            });
        }

        res.json({ message: 'Unit updated.' });
    } catch (err) {
        handleDbError(err, res);
    }
});

// ARCHIVE
router.patch('/:id/archive', async (req, res) => {
    try {
        const [result] = await db.query(`
            UPDATE units
            SET is_archived = 1
            WHERE unit_id = ? AND is_archived = 0
        `, [req.params.id]);

        if (result.affectedRows === 0) {
            return res.status(404).json({
                message: 'Unit not found.'
            });
        }

        res.json({ message: 'Unit archived.' });
    } catch (err) {
        handleDbError(err, res);
    }
});

module.exports = router;
