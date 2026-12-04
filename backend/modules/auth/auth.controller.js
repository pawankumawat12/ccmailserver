const User = require('./auth.model');
const RefreshToken = require('./refreshToken.model');
const {
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
  hashToken,
  getRefreshCookieOptions,
  getClearRefreshCookieOptions,
} = require('../../utils/tokens');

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
    role: user.role === 'admin' ? 'admin' : 'user',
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
    const { currentPassword, newPassword } = req.body || {};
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
    if (user.role === 'admin') {
      return res.status(403).json({
        message: 'Admin credentials are managed via server .env configuration.',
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

    user.password = String(newPassword);
    user.mustChangePassword = false;
    user.tokenVersion = (user.tokenVersion || 0) + 1;
    await user.save();

    await revokeUserRefreshTokens(user._id);
    const session = await issueSession(user, req, res);

    return res.json({
      message: 'Password updated successfully',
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

module.exports = {
  login,
  refresh,
  logout,
  changePassword,
  getMe,
  updateTheme,
};
