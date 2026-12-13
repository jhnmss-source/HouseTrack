require('dotenv').config();

const express = require('express');
const session = require('express-session');
const path = require('path');
const { requireRole } = require('./middleware/guards');
const requireLogin = require('./middleware/authMiddleware');[git checkout feature/contracts-errors]
app.use(express.static(path.join(__dirname, 'public')));

// Homepage
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'login.html'));
});

// 404 handler (always after all routes)
app.use((req, res) => {
    if (req.originalUrl.startsWith('/api/')) {
        return res.status(404).json({ error: 'Not found.' });
    }
    res.status(404).sendFile(path.join(__dirname, 'public', '404.html'));
});

// Start server (always last)
app.listen(PORT, () => {
    console.log(`HouseTrack server running at http://localhost:${PORT}`);
});