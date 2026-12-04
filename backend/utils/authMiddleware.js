const User = require('../modules/auth/auth.model');
const { verifyAccessToken } = require('./tokens');

/**
 * Express middleware that verifies the Bearer Access JWT and attaches req.user.
 */
async function protect(req, res, next) {
  try {
    const authHeader = req.headers.authorization || '';
    if (!authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ message: 'Access token required' });
    }

    const token = authHeader.slice(7).trim();
    if (!token) {
      return res.status(401).json({ message: 'Access token required' });
    }

    const decoded = verifyAccessToken(token);
    const user = await User.findById(decoded.userId).select('-password');
    if (!user || user.isActive === false) {
      return res.status(401).json({ message: 'User not found or inactive' });
    }
    if ((decoded.tv ?? 0) !== (user.tokenVersion ?? 0)) {
      return res.status(401).json({ message: 'Session has been revoked. Please sign in again.' });
    }

    const isPasswordSetupRoute =
      req.baseUrl === '/api/auth' &&
      ((req.method === 'GET' && req.path === '/me') ||
        (req.method === 'POST' && req.path === '/change-password'));
    if ((user.mustChangePassword || decoded.scope === 'password_setup') && !isPasswordSetupRoute) {
      return res.status(403).json({
        code: 'PASSWORD_CHANGE_REQUIRED',
        message: 'You must set a new password before accessing your mailbox.',
      });
    }

    req.user = user;
    next();
  } catch {
    return res.status(401).json({ message: 'Invalid or expired access token' });
  }
}

/**
 * Restricts route access to Admin accounts only.
 */
function requireAdmin(req, res, next) {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ message: 'Admin access required' });
  }
  next();
}

module.exports = { protect, requireAdmin };
