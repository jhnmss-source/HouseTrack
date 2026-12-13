const express = require('express');
const router = express.Router();
const db = require('../db').promise();

const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '');

// Dropdown options: active tenants at vacant units
router.get('/options', async (req, res) => {
  try {
    const [tenants] = await db.query(
      `SELECT t.tenant_id, u.full_name
       FROM tenants t JOIN users u ON u.user_id = t.user_id
       WHERE u.status = 'Active' ORDER BY u.full_name`);
    const [units] = await db.query(
      `SELECT un.unit_id, CONCAT(p.name, ' - ', un.unit_name) AS label, un.monthly_rent
       FROM units un JOIN properties p ON p.property_id = un.property_id
       WHERE un.status = 'Vacant' ORDER BY p.name, un.unit_name`);
    res.json({ tenants, units });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not load options.' });
  }
});

// List
router.get('/', async (req, res) => {
  try {
    const status = req.query.status || '';
    const [rows] = await db.query(
      `SELECT c.contract_id, u.full_name AS tenant, un.unit_name, p.name AS property,
              DATE_FORMAT(c.start_date, '%Y-%m-%d') AS start_date,
              DATE_FORMAT(c.end_date, '%Y-%m-%d') AS end_date,
              c.monthly_rent, c.status
       FROM rental_contracts c
       JOIN tenants t ON t.tenant_id = c.tenant_id
       JOIN users u ON u.user_id = t.user_id
       JOIN units un ON un.unit_id = c.unit_id
       JOIN properties p ON p.property_id = un.property_id
       WHERE (? = '' OR c.status = ?)
       ORDER BY c.contract_id DESC`, [status, status]);
    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not load contracts.' });
  }
});

// Create (blocks a second Active contract for the same unit)
router.post('/', async (req, res) => {
  const { tenant_id, unit_id, start_date, end_date, monthly_rent,
          security_deposit, due_day } = req.body;

  if (!tenant_id || !unit_id || !isDate(start_date) || !isDate(end_date) || monthly_rent === '' || monthly_rent == null) {
    return res.status(400).json({ error: 'Tenant, unit, start date, end date, and rent are required.' });
  }
  if (end_date <= start_date) {
    return res.status(400).json({ error: 'End date must be after the start date.' });
  }
  if (Number(monthly_rent) < 0 || isNaN(Number(monthly_rent))) {
    return res.status(400).json({ error: 'Rent must be a valid amount.' });
  }
  const day = Number(due_day || 5);
  if (day < 1 || day > 28) {
    return res.status(400).json({ error: 'Due day must be from 1 to 28.' });
  }

  try {
    const [units] = await db.query('SELECT status FROM units WHERE unit_id = ?', [unit_id]);
    if (units.length === 0) return res.status(404).json({ error: 'Unit not found.' });
    if (units[0].status === 'Under Repair') {
      return res.status(400).json({ error: 'This unit is under repair.' });
    }

    const [active] = await db.query(
      `SELECT contract_id FROM rental_contracts WHERE unit_id = ? AND status = 'Active'`, [unit_id]);
    if (active.length > 0) {
      return res.status(400).json({ error: 'This unit already has an active contract.' });
    }

    const [result] = await db.query(
      `INSERT INTO rental_contracts
         (tenant_id, unit_id, start_date, end_date, monthly_rent, security_deposit, due_day, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'Active')`,
      [tenant_id, unit_id, start_date, end_date, monthly_rent, security_deposit || 0, day]);

    await db.query(`UPDATE units SET status = 'Occupied' WHERE unit_id = ?`, [unit_id]);
    res.json({ contract_id: result.insertId });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not create contract.' });
  }
});

// Renew (extend end date)
router.put('/:id/renew', async (req, res) => {
  const { end_date } = req.body;
  if (!isDate(end_date)) {
    return res.status(400).json({ error: 'A valid new end date is required.' });
  }
  try {
    const [rows] = await db.query(
      `SELECT status, DATE_FORMAT(end_date, '%Y-%m-%d') AS end_date
       FROM rental_contracts WHERE contract_id = ?`, [req.params.id]);
    if (rows.length === 0) return res.status(404).json({ error: 'Contract not found.' });
    if (rows[0].status !== 'Active') {
      return res.status(400).json({ error: 'Only active contracts can be renewed.' });
    }
    if (end_date <= rows[0].end_date) {
      return res.status(400).json({ error: 'New end date must be after the current end date.' });
    }
    await db.query('UPDATE rental_contracts SET end_date = ? WHERE contract_id = ?',
      [end_date, req.params.id]);
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not renew contract.' });
  }
});

// End contract (unit becomes Vacant)
router.put('/:id/end', async (req, res) => {
  try {
    const [rows] = await db.query(
      'SELECT unit_id, status FROM rental_contracts WHERE contract_id = ?', [req.params.id]);
    if (rows.length === 0) return res.status(404).json({ error: 'Contract not found.' });
    if (rows[0].status !== 'Active') {
      return res.status(400).json({ error: 'This contract is not active.' });
    }
    await db.query(`UPDATE rental_contracts SET status = 'Ended' WHERE contract_id = ?`, [req.params.id]);
    await db.query(`UPDATE units SET status = 'Vacant' WHERE unit_id = ?`, [rows[0].unit_id]);
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not end contract.' });
  }
});

module.exports = router;