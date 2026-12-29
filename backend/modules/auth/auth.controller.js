const crypto = require('crypto');
const mongoose = require('mongoose');
const User = require('./auth.model');
const Mailbox = require('../domains/mailbox.model');
const Domain = require('../domains/domain.model');
const RefreshToken = require('./refreshToken.model');
const PasswordResetToken = require('./passwordResetToken.model');
const { sendDirectEmail } = require('../smtp/outbound.service');
const {
  ensureAdminTrialStarted,
  getSubscriptionForUser,
} = require('../mail/subscription.service');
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

function serializeUser(user, subscription = null) {
  const base = {
    id: user._id,
    name: user.name,
    email: user.email,
    role: ['super_admin', 'admin', 'hrm'].includes(user.role) ? user.role : 'user',
    isActive: user.isActive !== false,
    mailboxAddress: user.mailboxAddress || '',
    recoveryEmail: user.recoveryEmail || '',
    mustChangePassword: Boolean(user.mustChangePassword),
    catchAllDomains: user.catchAllDomains,
    theme: user.theme || 'default',
    createdAt: user.createdAt,
  };
  if (subscription) {
    base.subscription = subscription;
  }
  return base;
}

async function buildClientSubscription(user) {
  if (!user) return null;
  if (user.role === 'super_admin') {
    return {
      status: 'unlimited',
      isBlocked: false,
      isUnlimited: true,
      plan: null,
      trialEndsAt: null,
      trialDaysLeft: null,
      quotaBytes: 0,
      usedBytes: 0,
      percentUsed: 0,
    };
  }
  const includeUsage = user.role === 'admin';
  const sub = await getSubscriptionForUser(user, { includeUsage });
  if (user.role === 'admin') {
    return {
      status: sub.status,
      isBlocked: Boolean(sub.isBlocked),
      isUnlimited: Boolean(sub.isUnlimited),
      lockReason: sub.lockReason || '',
      firstLoginAt: sub.firstLoginAt || null,
      trialEndsAt: sub.trialEndsAt || null,
      trialDaysLeft: sub.trialDaysLeft ?? null,
      plan: sub.plan || null,
      planStartedAt: sub.planStartedAt || null,
      planExpiresAt: sub.planExpiresAt || null,
      quotaBytes: sub.quotaBytes || 0,
      usedBytes: sub.usedBytes || 0,
      emailCount: sub.emailCount || 0,
      percentUsed: sub.percentUsed || 0,
      isWarning: Boolean(sub.isWarning),
      isCritical: Boolean(sub.isCritical),
      isFull: Boolean(sub.isFull),
    };
  }
  // Normal user / HRM only receives lock state (no pricing/plan details exposed)
  return {
    status: sub.isBlocked ? 'expired' : 'active',
    isBlocked: Boolean(sub.isBlocked),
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

  const subscription = await buildClientSubscription(user);
  return {
    accessToken,
    token: accessToken,
    user: serializeUser(user, subscription),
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

    if (user.role === 'admin') {
      await ensureAdminTrialStarted(user);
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

    if (user.role === 'admin' && (!user.firstLoginAt || !user.trialEndsAt)) {
      await ensureAdminTrialStarted(user);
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
    const {
      currentPassword,
      newPassword,
      displayName,
      name,
      recoveryEmail,
      personalEmail,
    } = req.body || {};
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
    const rawRecoveryEmail = String(recoveryEmail ?? personalEmail ?? '')
      .trim()
      .toLowerCase();

    if (user.mustChangePassword) {
      if (!rawDisplayName || rawDisplayName.length > 80) {
        return res.status(400).json({
          message: 'Display name is required (max 80 characters)',
        });
      }
      if (!rawRecoveryEmail || rawRecoveryEmail.length > 254 || !EMAIL_REGEX.test(rawRecoveryEmail)) {
        return res.status(400).json({
          message: 'A valid personal email ID is required for password recovery',
        });
      }
    } else {
      if (rawDisplayName && rawDisplayName.length > 80) {
        return res.status(400).json({
          message: 'Display name must be 80 characters or fewer',
        });
      }
      if (!user.recoveryEmail && !rawRecoveryEmail) {
        return res.status(400).json({
          message: 'A valid personal email ID is required for password recovery',
        });
      }
      if (rawRecoveryEmail && (rawRecoveryEmail.length > 254 || !EMAIL_REGEX.test(rawRecoveryEmail))) {
        return res.status(400).json({
          message: 'Enter a valid personal recovery email address',
        });
      }
    }

    if (
      rawRecoveryEmail &&
      (rawRecoveryEmail === user.email ||
        (user.mailboxAddress && rawRecoveryEmail === user.mailboxAddress))
    ) {
      return res.status(400).json({
        message: 'Personal recovery email must be different from your mailbox email',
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
    if (rawRecoveryEmail) {
      user.recoveryEmail = rawRecoveryEmail;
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

const RESET_TOKEN_TTL_MS = 30 * 60 * 1000;

function maskEmailAddress(addr = '') {
  const [local, domain] = String(addr || '').split('@');
  if (!local || !domain) return '';
  if (local.length <= 2) return `${local[0]}*@${domain}`;
  return `${local.slice(0, 2)}${'*'.repeat(Math.min(6, local.length - 2))}@${domain}`;
}

function escapeHtmlBasic(str = '') {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function updateRecoveryEmail(req, res, next) {
  try {
    const rawRecoveryEmail = String(
      req.body?.recoveryEmail ?? req.body?.personalEmail ?? ''
    )
      .trim()
      .toLowerCase();

    const user = await User.findById(req.user._id);
    if (!user || user.isActive === false) {
      return res.status(404).json({ message: 'User not found' });
    }
    if (user.role === 'super_admin') {
      return res.status(403).json({
        message: 'Super Admin credentials are managed via server .env configuration.',
      });
    }

    if (!rawRecoveryEmail || rawRecoveryEmail.length > 254 || !EMAIL_REGEX.test(rawRecoveryEmail)) {
      return res.status(400).json({
        message: 'A valid personal email ID is required for password recovery',
      });
    }
    if (
      rawRecoveryEmail === user.email ||
      (user.mailboxAddress && rawRecoveryEmail === user.mailboxAddress)
    ) {
      return res.status(400).json({
        message: 'Personal recovery email must be different from your mailbox email',
      });
    }

    user.recoveryEmail = rawRecoveryEmail;
    await user.save();

    return res.json({
      message: 'Personal recovery email saved successfully.',
      user: serializeUser(user),
    });
  } catch (err) {
    next(err);
  }
}

async function forgotPassword(req, res, next) {
  try {
    const email = String(req.body?.email || '').trim().toLowerCase();
    if (!email || !EMAIL_REGEX.test(email)) {
      return res.status(400).json({ message: 'Enter a valid email address' });
    }

    const user = await User.findOne({ email, isActive: { $ne: false } }).select(
      '_id name email role mailboxAddress recoveryEmail'
    );

    if (!user || user.role === 'super_admin') {
      return res.status(404).json({
        message: 'We could not find a resettable account with that email address. Please contact your Admin or HRM.',
      });
    }

    if (!user.recoveryEmail) {
      return res.status(400).json({
        code: 'RECOVERY_EMAIL_MISSING',
        message:
          'No personal recovery email is saved for this account yet. Please contact your Admin or HRM to reset your password, and add your personal email on your next login.',
      });
    }

    await PasswordResetToken.updateMany(
      { userId: user._id, usedAt: null },
      { $set: { usedAt: new Date() } }
    );

    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = hashToken(rawToken);
    const expiresAt = new Date(Date.now() + RESET_TOKEN_TTL_MS);

    await PasswordResetToken.create({
      userId: user._id,
      tokenHash,
      requestIp: String(req.ip || req.headers['x-forwarded-for'] || '').slice(0, 100),
      expiresAt,
    });

    const resetBase = String(env.clientUrl || 'http://localhost:3000').replace(/\/+$/, '');
    const resetLink = `${resetBase}/reset-password?token=${encodeURIComponent(rawToken)}`;

    const userDomain = user.email.split('@')[1] || '';
    let domainDoc = await Domain.findOne({ domain: env.primaryDomain });
    if (!domainDoc && userDomain) {
      domainDoc = await Domain.findOne({ domain: userDomain });
    }
    if (!domainDoc) {
      domainDoc = await Domain.findOne().sort({ createdAt: 1 });
    }
    const fromDomain = domainDoc?.domain || env.primaryDomain;
    const fromAddress = env.systemFromEmail || `cc@${fromDomain}`;
    const safeName = escapeHtmlBasic(user.name || user.email);
    const safeAccountEmail = escapeHtmlBasic(user.email);
    const safeResetLink = escapeHtmlBasic(resetLink);

    const subject = 'Reset your CC Mail Server password';
    const text = [
      `Hi ${user.name || user.email},`,
      '',
      `We received a request to reset the password for your CC Mail Server account (${user.email}).`,
      '',
      'Open the link below within 30 minutes to set a new password:',
      resetLink,
      '',
      'If you did not request this, you can safely ignore this email.',
      '',
      '— CC Mail Server',
    ].join('\n');

    const html = `
      <div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#1f1f1f;background:#ffffff;border:1px solid #e0e3eb;border-radius:16px;">
        <h2 style="margin:0 0 12px;font-size:20px;color:#0b57d0;">Reset your password</h2>
        <p style="margin:0 0 12px;font-size:14px;line-height:1.5;">Hi <strong>${safeName}</strong>,</p>
        <p style="margin:0 0 16px;font-size:14px;line-height:1.5;">
          We received a request to reset the password for your CC Mail Server account (<strong>${safeAccountEmail}</strong>).
        </p>
        <p style="margin:0 0 20px;">
          <a href="${safeResetLink}" style="display:inline-block;padding:11px 24px;background:#0b57d0;color:#ffffff;text-decoration:none;border-radius:999px;font-size:14px;font-weight:600;">
            Reset Password
          </a>
        </p>
        <p style="margin:0 0 12px;font-size:12px;color:#5f6368;line-height:1.5;word-break:break-all;">
          This link expires in <strong>30 minutes</strong>. If the button does not work, copy and paste this URL into your browser:<br/>
          <a href="${safeResetLink}" style="color:#0b57d0;">${safeResetLink}</a>
        </p>
        <hr style="border:none;border-top:1px solid #eceff1;margin:20px 0 12px;" />
        <p style="margin:0;font-size:12px;color:#5f6368;">
          If you did not request a password reset, you can safely ignore this email — your password will remain unchanged.
        </p>
      </div>
    `;

    const maskedRecoveryEmail = maskEmailAddress(user.recoveryEmail);
    let deliveryFailed = false;
    try {
      const delivery = await sendDirectEmail({
        domainDoc,
        fromName: 'CC Mail Server',
        fromAddress,
        toList: [user.recoveryEmail],
        subject,
        text,
        html,
      });
      if (delivery.deliveryStatus === 'failed') {
        deliveryFailed = true;
        console.warn(
          `[Auth] Password reset email failed for ${user.email} -> ${maskedRecoveryEmail}: ${
            delivery.deliveryError || 'unknown error'
          }`
        );
      } else {
        console.log(
          `[Auth] Password reset email (${delivery.deliveryStatus}) sent for ${user.email} -> ${maskedRecoveryEmail}`
        );
      }
    } catch (sendErr) {
      deliveryFailed = true;
      console.error('[Auth] Failed to dispatch password reset email:', sendErr.message);
    }

    if (deliveryFailed) {
      return res.status(502).json({
        message: `Could not deliver the reset email to ${maskedRecoveryEmail} right now. Please try again shortly or contact your Admin.`,
      });
    }

    return res.json({
      sent: true,
      maskedRecoveryEmail,
      message: `Password reset link sent to your saved personal email (${maskedRecoveryEmail}). Please check your inbox and spam folder.`,
    });
  } catch (err) {
    next(err);
  }
}

async function verifyResetToken(req, res, next) {
  try {
    const rawToken = String(req.query?.token || '').trim();
    if (!rawToken || rawToken.length < 20) {
      return res.status(400).json({
        valid: false,
        message: 'This password reset link is invalid or has expired.',
      });
    }

    const record = await PasswordResetToken.findOne({
      tokenHash: hashToken(rawToken),
      usedAt: null,
      expiresAt: { $gt: new Date() },
    }).lean();

    if (!record) {
      return res.status(400).json({
        valid: false,
        message: 'This password reset link is invalid or has expired.',
      });
    }

    const user = await User.findOne({
      _id: record.userId,
      isActive: { $ne: false },
      role: { $ne: 'super_admin' },
    })
      .select('email')
      .lean();

    if (!user) {
      return res.status(400).json({
        valid: false,
        message: 'This password reset link is invalid or has expired.',
      });
    }

    return res.json({
      valid: true,
      email: maskEmailAddress(user.email),
    });
  } catch (err) {
    next(err);
  }
}

async function resetPassword(req, res, next) {
  try {
    const rawToken = String(req.body?.token || '').trim();
    const newPassword = req.body?.newPassword;

    if (!rawToken || rawToken.length < 20) {
      return res.status(400).json({
        message: 'This password reset link is invalid or has expired.',
      });
    }

    const passwordErr = validatePassword(newPassword, 'New password');
    if (passwordErr) {
      return res.status(400).json({ message: passwordErr });
    }

    const consumed = await PasswordResetToken.findOneAndUpdate(
      {
        tokenHash: hashToken(rawToken),
        usedAt: null,
        expiresAt: { $gt: new Date() },
      },
      { $set: { usedAt: new Date() } }
    );

    if (!consumed) {
      return res.status(400).json({
        message: 'This password reset link is invalid or has expired.',
      });
    }

    const user = await User.findOne({
      _id: consumed.userId,
      isActive: { $ne: false },
      role: { $ne: 'super_admin' },
    });

    if (!user) {
      return res.status(400).json({
        message: 'This password reset link is invalid or has expired.',
      });
    }

    user.password = String(newPassword);
    user.mustChangePassword = false;
    user.tokenVersion = (user.tokenVersion || 0) + 1;
    await user.save();

    await Promise.all([
      PasswordResetToken.updateMany(
        { userId: user._id, usedAt: null },
        { $set: { usedAt: new Date() } }
      ),
      revokeUserRefreshTokens(user._id),
    ]);

    return res.json({
      message: 'Password reset successfully. You can now sign in with your new password.',
    });
  } catch (err) {
    next(err);
  }
}

async function getMe(req, res, next) {
  try {
    if (req.user.role === 'admin' && (!req.user.firstLoginAt || !req.user.trialEndsAt)) {
      await ensureAdminTrialStarted(req.user);
    }
    const subscription = await buildClientSubscription(req.user);
    return res.json({ user: serializeUser(req.user, subscription) });
  } catch (err) {
    next(err);
  }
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
  updateRecoveryEmail,
  forgotPassword,
  verifyResetToken,
  resetPassword,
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
