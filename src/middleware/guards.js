const path = require('path');

function isApi(req) {
  return req.originalUrl.startsWith('/api/');
}

// Gamitin: requireRole('Owner')
exports.requireRole = (...roles) => (req, res, next) => {
  const user = req.session && req.session.user;

  // Walang login
  if (!user) {
    const expired = (req.headers.cookie || '').includes('connect.sid');
    if (isApi(req)) {
      return res.status(401).json({ error: expired ? 'Session ended.' : 'Please log in.' });
    }
    return res.redirect(expired ? '/session-ended.html' : '/login.html');
  }

  // Maling role
  if (!roles.includes(user.role)) {
    if (isApi(req)) return res.status(403).json({ error: 'You do not have access.' });
    return res.status(403).sendFile(path.join(__dirname, '..', 'public', '403.html'));
  }

  req.user = user;
  next();
};