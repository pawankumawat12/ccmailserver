const User = require('../modules/auth/auth.model');
const { verifyAccessToken } = require('./tokens');

function isAdminRole(role) {
  return role === 'super_admin' || role === 'admin';
}

function isHrmRole(role) {
  return role === 'hrm';
}

function canManageMailboxes(role) {
  return role === 'super_admin' || role === 'admin' || role === 'hrm';
}

function getWorkspaceOwnerId(user) {
  if (!user) return null;
  if (user.role === 'super_admin') return user._id;
  return user.adminUserId || user._id;
}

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

    // Enforce Admin workspace 3-month free trial / active plan (Super Admin is never blocked)
    if (user.role !== 'super_admin') {
      const isAllowedWhenExpired =
        (req.baseUrl === '/api/auth' &&
          ((req.method === 'GET' && req.path === '/me') ||
            (req.method === 'POST' && req.path === '/logout') ||
            (req.method === 'POST' && req.path === '/refresh') ||
            (req.method === 'PATCH' && req.path === '/recovery-email'))) ||
        (user.role === 'admin' &&
          ((req.baseUrl === '/api/mail' && req.method === 'GET' && req.path === '/plans') ||
            req.baseUrl === '/api/billing'));

      if (!isAllowedWhenExpired) {
        const { getSubscriptionForUser } = require('../modules/mail/subscription.service');
        const sub = await getSubscriptionForUser(user, { includeUsage: false });
        if (sub?.isBlocked) {
          return res.status(403).json({
            code: 'PLAN_REQUIRED',
            message:
              user.role === 'admin'
                ? 'Your 3-month free trial has ended. Please select a storage plan to continue using CC Mail Server.'
                : 'Your workspace free trial has ended. Please contact your Admin to activate a storage plan.',
          });
        }
      }
    }

    req.user = user;
    next();
  } catch {
    return res.status(401).json({ message: 'Invalid or expired access token' });
  }
}

/**
 * Restricts route access to Super Admin and Admin accounts.
 */
function requireAdmin(req, res, next) {
  if (!req.user || !isAdminRole(req.user.role)) {
    return res.status(403).json({ message: 'Admin access required' });
  }
  next();
}

/**
 * Restricts route access to Super Admin, Admin, and HRM accounts (mailbox management only).
 */
function requireMailboxManager(req, res, next) {
  if (!req.user || !canManageMailboxes(req.user.role)) {
    return res.status(403).json({ message: 'Mailbox management access required' });
  }
  next();
}

/**
 * Restricts route access strictly to the Super Admin account.
 */
function requireSuperAdmin(req, res, next) {
  if (!req.user || req.user.role !== 'super_admin') {
    return res.status(403).json({ message: 'Super Admin access required' });
  }
  next();
}

module.exports = {
  protect,
  requireAdmin,
  requireMailboxManager,
  requireSuperAdmin,
  isAdminRole,
  isHrmRole,
  canManageMailboxes,
  getWorkspaceOwnerId,
};
