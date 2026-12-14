require('dotenv').config();

const express = require('express');
const session = require('express-session');
const path = require('path');
const { requireRole } = require('./middleware/guards');
const requireLogin = require('./middleware/authMiddleware');

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Session configuration
app.use(session({
    secret: process.env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: {
        httpOnly: true,
        maxAge: 1000 * 60 * 60 // 1 hour
    }
}));

// API routes
const authRoutes = require('./routes/auth');
app.use('/auth', authRoutes);
app.use('/api/tenants', require('./routes/tenants'));
app.use('/api/units', require('./routes/units'));
app.use('/api/contracts', requireRole('Owner'), require('./routes/contracts'));
app.use('/api/receipts', require('./routes/receipts'));
app.use('/api/repairs', require('./routes/repairs'));
app.use('/api/reports', require('./routes/reports'));
app.use('/api/dues', require('./routes/dues'));
app.use('/api/payments', require('./routes/payments'));

// Protected page (must be BEFORE static files)
app.get('/dashboard.html', requireLogin, (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'dashboard.html'));
});
app.get('/payments.html', requireLogin, (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'payments.html'));
});

// Public files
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