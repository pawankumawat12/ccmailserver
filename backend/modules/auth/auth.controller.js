const mongoose = require('mongoose');
const User = require('./auth.model');
const Mailbox = require('../domains/mailbox.model');
const RefreshToken = require('./refreshToken.model');
const env = require('../../config/env');
const { getWorkspaceOwnerId } = require('../../utils/authMiddleware');
const {
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
  hashToken,
  getRefreshCookieOptions,
  getClearRefreshCookieOptions,
} = require('../../utils/tokens');

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const LOCAL_PART_REGEX = /^[a-z0-9._+-]{1,64}$/;

function validatePassword(password, label = 'Password') {
  const str = String(password || '');
  if (str.length < 6) {
    return `${label} must be at least 6 characters`;
  }
  if (str.length > 128) {
    return `${label} must be 128 characters or fewer`;
  }
  return '';
}

async function revokeUserRefreshTokens(userId) {
  await RefreshToken.updateMany(
    { userId, revokedAt: null },
    { $set: { revokedAt: new Date() } }
  );
}

function serializeUser(user) {
  return {
    id: user._id,
    name: user.name,
    email: user.email,
    role: ['super_admin', 'admin', 'hrm'].includes(user.role) ? user.role : 'user',
    isActive: user.isActive !== false,
    mailboxAddress: user.mailboxAddress || '',
    mustChangePassword: Boolean(user.mustChangePassword),
    catchAllDomains: user.catchAllDomains,
    theme: user.theme || 'default',
    createdAt: user.createdAt,
  };
}

async function issueSession(user, req, res) {
  const accessToken = signAccessToken(
    user._id,
    user.tokenVersion || 0,
    Boolean(user.mustChangePassword)
  );
  const refreshToken = signRefreshToken(user._id);
  const decodedRefresh = verifyRefreshToken(refreshToken);

  await RefreshToken.create({
    userId: user._id,
    tokenHash: hashToken(refreshToken),
    userAgent: String(req.headers['user-agent'] || '').slice(0, 200),
    expiresAt: new Date(decodedRefresh.exp * 1000),
  });

  res.cookie('refreshToken', refreshToken, getRefreshCookieOptions());

  return {
    accessToken,
    token: accessToken,
    user: serializeUser(user),
  };
}

async function login(req, res, next) {
  try {
    const { email, password } = req.body || {};
    if (!email || !password) {
      return res.status(400).json({ message: 'Email and password are required' });
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    const user = await User.findOne({ email: normalizedEmail });
    if (!user || user.isActive === false || !(await user.comparePassword(String(password)))) {
      return res.status(401).json({ message: 'Invalid email or password' });
    }

    const session = await issueSession(user, req, res);
    return res.json(session);
  } catch (err) {
    next(err);
  }
}

async function refresh(req, res) {
  try {
    const rawRefresh = req.cookies?.refreshToken || req.body?.refreshToken;
    if (!rawRefresh) {
      return res.status(401).json({ message: 'Refresh token missing' });
    }

    const decoded = verifyRefreshToken(rawRefresh);
    const tokenHash = hashToken(rawRefresh);
    const stored = await RefreshToken.findOne({ tokenHash });

    if (!stored || String(stored.userId) !== String(decoded.userId)) {
      res.clearCookie('refreshToken', getClearRefreshCookieOptions());
      return res.status(401).json({ message: 'Refresh session not recognized' });
    }

    if (stored.revokedAt) {
      await Promise.all([
        revokeUserRefreshTokens(stored.userId),
        User.updateOne({ _id: stored.userId }, { $inc: { tokenVersion: 1 } }),
      ]);
      res.clearCookie('refreshToken', getClearRefreshCookieOptions());
      return res.status(401).json({ message: 'Refresh token reuse detected. Please sign in again.' });
    }

    if (stored.expiresAt <= new Date()) {
      res.clearCookie('refreshToken', getClearRefreshCookieOptions());
      return res.status(401).json({ message: 'Refresh token expired' });
    }

    const user = await User.findById(decoded.userId).select('-password');
    if (!user || user.isActive === false) {
      res.clearCookie('refreshToken', getClearRefreshCookieOptions());
      return res.status(401).json({ message: 'User not found or inactive' });
    }

    const rotated = await RefreshToken.findOneAndUpdate(
      { _id: stored._id, revokedAt: null },
      { $set: { revokedAt: new Date() } }
    );
    if (!rotated) {
      await Promise.all([
        revokeUserRefreshTokens(stored.userId),
        User.updateOne({ _id: stored.userId }, { $inc: { tokenVersion: 1 } }),
      ]);
      res.clearCookie('refreshToken', getClearRefreshCookieOptions());
      return res.status(401).json({ message: 'Refresh token reuse detected. Please sign in again.' });
    }

    const session = await issueSession(user, req, res);
    return res.json(session);
  } catch {
    res.clearCookie('refreshToken', getClearRefreshCookieOptions());
    return res.status(401).json({ message: 'Invalid or expired refresh token' });
  }
}

async function logout(req, res, next) {
  try {
    const rawRefresh = req.cookies?.refreshToken || req.body?.refreshToken;
    if (rawRefresh) {
      await RefreshToken.updateOne(
        { tokenHash: hashToken(rawRefresh), revokedAt: null },
        { $set: { revokedAt: new Date() } }
      );
    }
    res.clearCookie('refreshToken', getClearRefreshCookieOptions());
    return res.json({ message: 'Logged out successfully' });
  } catch (err) {
    next(err);
  }
}

async function changePassword(req, res, next) {
  try {
    const { currentPassword, newPassword, displayName, name } = req.body || {};
    if (!newPassword) {
      return res.status(400).json({ message: 'New password is required' });
    }
    const passwordErr = validatePassword(newPassword, 'New password');
    if (passwordErr) {
      return res.status(400).json({ message: passwordErr });
    }

    const user = await User.findById(req.user._id);
    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }
    if (user.role === 'super_admin') {
      return res.status(403).json({
        message: 'Super Admin credentials are managed via server .env configuration.',
      });
    }

    const rawDisplayName = String(displayName ?? name ?? '').trim();
    if (user.mustChangePassword) {
      if (!rawDisplayName || rawDisplayName.length > 80) {
        return res.status(400).json({
          message: 'Display name is required (max 80 characters)',
        });
      }
    } else if (rawDisplayName && rawDisplayName.length > 80) {
      return res.status(400).json({
        message: 'Display name must be 80 characters or fewer',
      });
    }

    if (!user.mustChangePassword) {
      if (!currentPassword) {
        return res.status(400).json({ message: 'Current password is required' });
      }
      if (!(await user.comparePassword(String(currentPassword)))) {
        return res.status(401).json({ message: 'Current password is incorrect' });
      }
    } else if (await user.comparePassword(String(newPassword))) {
      return res.status(400).json({
        message: 'New password must be different from your temporary password',
      });
    }

    if (rawDisplayName) {
      user.name = rawDisplayName;
    }
    user.password = String(newPassword);
    user.mustChangePassword = false;
    user.tokenVersion = (user.tokenVersion || 0) + 1;
    await user.save();

    if (rawDisplayName) {
      const mailboxFilter = user.mailboxAddress
        ? { $or: [{ memberUserId: user._id }, { address: user.mailboxAddress }] }
        : { memberUserId: user._id };
      await Mailbox.updateMany(mailboxFilter, { $set: { displayName: rawDisplayName } });
    }

    await revokeUserRefreshTokens(user._id);
    const session = await issueSession(user, req, res);

    return res.json({
      message: 'Account setup completed successfully',
      ...session,
    });
  } catch (err) {
    next(err);
  }
}

async function getMe(req, res) {
  return res.json({ user: serializeUser(req.user) });
}

async function updateTheme(req, res, next) {
  try {
    const rawTheme = String(req.body?.theme || 'default').trim();
    if (!/^[a-z0-9_-]{1,40}$/i.test(rawTheme)) {
      return res.status(400).json({ message: 'Invalid theme identifier' });
    }
    const updated = await User.findByIdAndUpdate(
      req.user._id,
      { $set: { theme: rawTheme } },
      { new: true }
    ).select('-password');
    if (!updated) {
      return res.status(404).json({ message: 'User not found' });
    }
    return res.json({ user: serializeUser(updated) });
  } catch (err) {
    next(err);
  }
}

async function listAdmins(req, res, next) {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 10));
    const search = String(req.query.search || '').trim();
    const status = String(req.query.status || 'all').trim().toLowerCase();

    const filter = { role: 'admin' };
    if (status === 'active') {
      filter.isActive = { $ne: false };
    } else if (status === 'disabled') {
      filter.isActive = false;
    }

    if (search) {
      const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(escaped, 'i');
      filter.$or = [{ name: regex }, { email: regex }];
    }

    const skip = (page - 1) * limit;
    const [admins, total, totalAdmins, activeAdmins, disabledAdmins, pendingSetupAdmins] =
      await Promise.all([
        User.find(filter).select('-password').sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
        User.countDocuments(filter),
        User.countDocuments({ role: 'admin' }),
        User.countDocuments({ role: 'admin', isActive: { $ne: false } }),
        User.countDocuments({ role: 'admin', isActive: false }),
        User.countDocuments({ role: 'admin', mustChangePassword: true }),
      ]);

    const pages = Math.max(1, Math.ceil(total / limit));
    return res.json({
      admins: admins.map(serializeUser),
      pagination: { page, limit, total, pages },
      summary: {
        totalAdmins,
        activeAdmins,
        disabledAdmins,
        pendingSetupAdmins,
      },
      primaryDomain: env.primaryDomain,
    });
  } catch (err) {
    next(err);
  }
}

async function createAdmin(req, res, next) {
  try {
    const rawName = String(req.body?.name || '').trim();
    const rawLocalPart = String(req.body?.localPart || '').trim().toLowerCase();
    const rawEmail = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');

    if (rawName.length > 80) {
      return res.status(400).json({ message: 'Admin name must be 80 characters or fewer' });
    }

    let email = rawEmail;
    if (rawLocalPart) {
      if (!LOCAL_PART_REGEX.test(rawLocalPart)) {
        return res.status(400).json({
          message: 'Username may contain letters, numbers, dots, underscores, +, or hyphens',
        });
      }
      email = `${rawLocalPart}@${env.primaryDomain}`;
    } else {
      if (!EMAIL_REGEX.test(email)) {
        return res.status(400).json({ message: 'Enter a valid email address' });
      }
      if (!email.endsWith(`@${env.primaryDomain}`)) {
        return res.status(400).json({
          message: `Admin email must use the default @${env.primaryDomain} domain`,
        });
      }
    }

    const name = rawName || email.split('@')[0] || 'Admin';
    const passwordErr = validatePassword(password, 'Password');
    if (passwordErr) {
      return res.status(400).json({ message: passwordErr });
    }

    const existing = await User.findOne({ email }).select('_id');
    if (existing) {
      return res.status(409).json({ message: `An account with ${email} already exists` });
    }

    const admin = await User.create({
      name,
      email,
      password,
      role: 'admin',
      adminUserId: req.user._id,
      mustChangePassword: true,
      isActive: true,
    });

    return res.status(201).json({
      admin: serializeUser(admin),
      message: `Admin ${email} created`,
    });
  } catch (err) {
    if (err.code === 11000) {
      return res.status(409).json({ message: 'An account with this email already exists' });
    }
    next(err);
  }
}

async function updateAdmin(req, res, next) {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ message: 'Invalid admin ID' });
    }
    if (String(id) === String(req.user._id)) {
      return res.status(400).json({ message: 'Super Admin cannot be modified here' });
    }

    const admin = await User.findOne({ _id: id, role: 'admin' });
    if (!admin) {
      return res.status(404).json({ message: 'Admin account not found' });
    }

    let shouldRevokeTokens = false;

    if (typeof req.body?.name === 'string') {
      const cleanName = req.body.name.trim();
      if (!cleanName || cleanName.length > 80) {
        return res.status(400).json({ message: 'Admin name must be 1 to 80 characters' });
      }
      admin.name = cleanName;
    }

    if (typeof req.body?.localPart === 'string' && req.body.localPart.trim()) {
      const cleanLocal = req.body.localPart.trim().toLowerCase();
      if (!LOCAL_PART_REGEX.test(cleanLocal)) {
        return res.status(400).json({
          message: 'Username may contain letters, numbers, dots, underscores, +, or hyphens',
        });
      }
      const nextEmail = `${cleanLocal}@${env.primaryDomain}`;
      if (nextEmail !== admin.email) {
        const dup = await User.findOne({ email: nextEmail, _id: { $ne: admin._id } }).select('_id');
        if (dup) {
          return res.status(409).json({ message: `Email ${nextEmail} is already in use` });
        }
        admin.email = nextEmail;
        shouldRevokeTokens = true;
      }
    } else if (typeof req.body?.email === 'string') {
      const cleanEmail = req.body.email.trim().toLowerCase();
      if (!EMAIL_REGEX.test(cleanEmail)) {
        return res.status(400).json({ message: 'Enter a valid email address' });
      }
      if (!cleanEmail.endsWith(`@${env.primaryDomain}`)) {
        return res.status(400).json({
          message: `Admin email must use the default @${env.primaryDomain} domain`,
        });
      }
      if (cleanEmail !== admin.email) {
        const dup = await User.findOne({ email: cleanEmail, _id: { $ne: admin._id } }).select('_id');
        if (dup) {
          return res.status(409).json({ message: `Email ${cleanEmail} is already in use` });
        }
        admin.email = cleanEmail;
        shouldRevokeTokens = true;
      }
    }

    if (typeof req.body?.isActive === 'boolean') {
      if (admin.isActive !== req.body.isActive && req.body.isActive === false) {
        shouldRevokeTokens = true;
      }
      admin.isActive = req.body.isActive;
    }

    if (typeof req.body?.mustChangePassword === 'boolean') {
      admin.mustChangePassword = req.body.mustChangePassword;
    }

    if (typeof req.body?.password === 'string' && req.body.password.length > 0) {
      const passwordErr = validatePassword(req.body.password, 'Password');
      if (passwordErr) {
        return res.status(400).json({ message: passwordErr });
      }
      admin.password = String(req.body.password);
      if (typeof req.body?.mustChangePassword !== 'boolean') {
        admin.mustChangePassword = true;
      }
      shouldRevokeTokens = true;
    }

    if (shouldRevokeTokens) {
      admin.tokenVersion = (admin.tokenVersion || 0) + 1;
    }

    await admin.save();

    if (shouldRevokeTokens) {
      await revokeUserRefreshTokens(admin._id);
    }

    return res.json({
      admin: serializeUser(admin),
      message: `Admin ${admin.email} updated`,
    });
  } catch (err) {
    if (err.code === 11000) {
      return res.status(409).json({ message: 'An account with this email already exists' });
    }
    next(err);
  }
}

async function deleteAdmin(req, res, next) {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ message: 'Invalid admin ID' });
    }
    if (String(id) === String(req.user._id)) {
      return res.status(400).json({ message: 'Super Admin cannot be deleted' });
    }

    const admin = await User.findOne({ _id: id, role: 'admin' });
    if (!admin) {
      return res.status(404).json({ message: 'Admin account not found' });
    }

    await RefreshToken.deleteMany({ userId: admin._id });
    await User.deleteOne({ _id: admin._id, role: 'admin' });

    return res.json({ message: `Admin ${admin.email} deleted` });
  } catch (err) {
    next(err);
  }
}

function buildHrmScopeFilter(reqUser, extra = {}) {
  const filter = { role: 'hrm', ...extra };
  if (reqUser?.role !== 'super_admin') {
    filter.createdBy = reqUser._id;
  }
  return filter;
}

async function listHrms(req, res, next) {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 10));
    const search = String(req.query.search || '').trim();
    const status = String(req.query.status || 'all').trim().toLowerCase();

    const baseScope = buildHrmScopeFilter(req.user);
    const filter = { ...baseScope };
    if (status === 'active') {
      filter.isActive = { $ne: false };
    } else if (status === 'disabled') {
      filter.isActive = false;
    }

    if (search) {
      const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(escaped, 'i');
      filter.$or = [{ name: regex }, { email: regex }];
    }

    const skip = (page - 1) * limit;
    const [hrms, total, totalHrms, activeHrms, disabledHrms, pendingSetupHrms] = await Promise.all([
      User.find(filter).select('-password').sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      User.countDocuments(filter),
      User.countDocuments(baseScope),
      User.countDocuments({ ...baseScope, isActive: { $ne: false } }),
      User.countDocuments({ ...baseScope, isActive: false }),
      User.countDocuments({ ...baseScope, mustChangePassword: true }),
    ]);

    const pages = Math.max(1, Math.ceil(total / limit));
    return res.json({
      hrms: hrms.map(serializeUser),
      pagination: { page, limit, total, pages },
      summary: {
        totalHrms,
        activeHrms,
        disabledHrms,
        pendingSetupHrms,
      },
      primaryDomain: env.primaryDomain,
    });
  } catch (err) {
    next(err);
  }
}

async function createHrm(req, res, next) {
  try {
    const rawName = String(req.body?.name || '').trim();
    const rawLocalPart = String(req.body?.localPart || '').trim().toLowerCase();
    const rawEmail = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');

    if (rawName.length > 80) {
      return res.status(400).json({ message: 'HRM name must be 80 characters or fewer' });
    }

    let email = rawEmail;
    if (rawLocalPart) {
      if (!LOCAL_PART_REGEX.test(rawLocalPart)) {
        return res.status(400).json({
          message: 'Username may contain letters, numbers, dots, underscores, +, or hyphens',
        });
      }
      email = `${rawLocalPart}@${env.primaryDomain}`;
    } else {
      if (!EMAIL_REGEX.test(email)) {
        return res.status(400).json({ message: 'Enter a valid email address' });
      }
      if (!email.endsWith(`@${env.primaryDomain}`)) {
        return res.status(400).json({
          message: `HRM email must use the default @${env.primaryDomain} domain`,
        });
      }
    }

    const name = rawName || email.split('@')[0] || 'HRM';
    const passwordErr = validatePassword(password, 'Password');
    if (passwordErr) {
      return res.status(400).json({ message: passwordErr });
    }

    const [existingUser, existingMailbox] = await Promise.all([
      User.findOne({ email }).select('_id'),
      Mailbox.findOne({ address: email }).select('_id'),
    ]);
    if (existingUser || existingMailbox) {
      return res.status(409).json({ message: `An account with ${email} already exists` });
    }

    const ownerAdminId = getWorkspaceOwnerId(req.user);
    const hrm = await User.create({
      name,
      email,
      password,
      role: 'hrm',
      adminUserId: ownerAdminId,
      createdBy: req.user._id,
      mailboxAddress: email,
      mustChangePassword: true,
      isActive: true,
    });

    return res.status(201).json({
      hrm: serializeUser(hrm),
      message: `HRM ${email} created`,
    });
  } catch (err) {
    if (err.code === 11000) {
      return res.status(409).json({ message: 'An account with this email already exists' });
    }
    next(err);
  }
}

async function updateHrm(req, res, next) {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ message: 'Invalid HRM ID' });
    }

    const hrm = await User.findOne(buildHrmScopeFilter(req.user, { _id: id }));
    if (!hrm) {
      return res.status(404).json({ message: 'HRM account not found' });
    }

    let shouldRevokeTokens = false;

    if (typeof req.body?.name === 'string') {
      const cleanName = req.body.name.trim();
      if (!cleanName || cleanName.length > 80) {
        return res.status(400).json({ message: 'HRM name must be 1 to 80 characters' });
      }
      hrm.name = cleanName;
    }

    if (typeof req.body?.localPart === 'string' && req.body.localPart.trim()) {
      const cleanLocal = req.body.localPart.trim().toLowerCase();
      if (!LOCAL_PART_REGEX.test(cleanLocal)) {
        return res.status(400).json({
          message: 'Username may contain letters, numbers, dots, underscores, +, or hyphens',
        });
      }
      const nextEmail = `${cleanLocal}@${env.primaryDomain}`;
      if (nextEmail !== hrm.email) {
        const [dupUser, dupMailbox] = await Promise.all([
          User.findOne({ email: nextEmail, _id: { $ne: hrm._id } }).select('_id'),
          Mailbox.findOne({ address: nextEmail }).select('_id'),
        ]);
        if (dupUser || dupMailbox) {
          return res.status(409).json({ message: `Email ${nextEmail} is already in use` });
        }
        hrm.email = nextEmail;
        hrm.mailboxAddress = nextEmail;
        shouldRevokeTokens = true;
      }
    } else if (typeof req.body?.email === 'string') {
      const cleanEmail = req.body.email.trim().toLowerCase();
      if (!EMAIL_REGEX.test(cleanEmail)) {
        return res.status(400).json({ message: 'Enter a valid email address' });
      }
      if (!cleanEmail.endsWith(`@${env.primaryDomain}`)) {
        return res.status(400).json({
          message: `HRM email must use the default @${env.primaryDomain} domain`,
        });
      }
      if (cleanEmail !== hrm.email) {
        const [dupUser, dupMailbox] = await Promise.all([
          User.findOne({ email: cleanEmail, _id: { $ne: hrm._id } }).select('_id'),
          Mailbox.findOne({ address: cleanEmail }).select('_id'),
        ]);
        if (dupUser || dupMailbox) {
          return res.status(409).json({ message: `Email ${cleanEmail} is already in use` });
        }
        hrm.email = cleanEmail;
        hrm.mailboxAddress = cleanEmail;
        shouldRevokeTokens = true;
      }
    }

    if (typeof req.body?.isActive === 'boolean') {
      if (hrm.isActive !== req.body.isActive && req.body.isActive === false) {
        shouldRevokeTokens = true;
      }
      hrm.isActive = req.body.isActive;
    }

    if (typeof req.body?.mustChangePassword === 'boolean') {
      hrm.mustChangePassword = req.body.mustChangePassword;
    }

    if (typeof req.body?.password === 'string' && req.body.password.length > 0) {
      const passwordErr = validatePassword(req.body.password, 'Password');
      if (passwordErr) {
        return res.status(400).json({ message: passwordErr });
      }
      hrm.password = String(req.body.password);
      if (typeof req.body?.mustChangePassword !== 'boolean') {
        hrm.mustChangePassword = true;
      }
      shouldRevokeTokens = true;
    }

    if (shouldRevokeTokens) {
      hrm.tokenVersion = (hrm.tokenVersion || 0) + 1;
    }

    await hrm.save();

    if (shouldRevokeTokens) {
      await revokeUserRefreshTokens(hrm._id);
    }

    return res.json({
      hrm: serializeUser(hrm),
      message: `HRM ${hrm.email} updated`,
    });
  } catch (err) {
    if (err.code === 11000) {
      return res.status(409).json({ message: 'An account with this email already exists' });
    }
    next(err);
  }
}

async function deleteHrm(req, res, next) {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ message: 'Invalid HRM ID' });
    }

    const hrm = await User.findOne(buildHrmScopeFilter(req.user, { _id: id }));
    if (!hrm) {
      return res.status(404).json({ message: 'HRM account not found' });
    }

    await RefreshToken.deleteMany({ userId: hrm._id });
    await User.deleteOne({ _id: hrm._id, role: 'hrm' });

    return res.json({ message: `HRM ${hrm.email} deleted` });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  login,
  refresh,
  logout,
  changePassword,
  getMe,
  updateTheme,
  listAdmins,
  createAdmin,
  updateAdmin,
  deleteAdmin,
  listHrms,
  createHrm,
  updateHrm,
  deleteHrm,
};
