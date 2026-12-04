const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const env = require('../config/env');

function getAccessSecret() {
  const secret = env.jwtAccessSecret;
  if (!secret) {
    if (env.isProduction) {
      throw new Error('JWT_ACCESS_SECRET is required in production');
    }
    return 'dev_only_access_secret_fallback';
  }
  return secret;
}

function getRefreshSecret() {
  const secret = env.jwtRefreshSecret;
  if (!secret) {
    if (env.isProduction) {
      throw new Error('JWT_REFRESH_SECRET is required in production');
    }
    return 'dev_only_refresh_secret_fallback';
  }
  return secret;
}

function signAccessToken(userId, tokenVersion = 0, mustChangePassword = false) {
  return jwt.sign(
    {
      userId: String(userId),
      tv: Number(tokenVersion) || 0,
      scope: mustChangePassword ? 'password_setup' : 'full',
      type: 'access',
    },
    getAccessSecret(),
    {
      expiresIn: env.jwtAccessExpires,
    }
  );
}

function signRefreshToken(userId) {
  const jti = crypto.randomBytes(16).toString('hex');
  return jwt.sign({ userId: String(userId), jti, type: 'refresh' }, getRefreshSecret(), {
    expiresIn: env.jwtRefreshExpires,
  });
}

function verifyAccessToken(token) {
  const payload = jwt.verify(token, getAccessSecret());
  if (payload.type !== 'access' || !payload.userId) {
    throw new Error('Invalid access token type');
  }
  return payload;
}

function verifyRefreshToken(token) {
  const payload = jwt.verify(token, getRefreshSecret());
  if (payload.type !== 'refresh' || !payload.userId || !payload.jti) {
    throw new Error('Invalid refresh token type');
  }
  return payload;
}

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function buildBaseRefreshCookieOptions() {
  const options = {
    httpOnly: true,
    secure: env.cookieSecure,
    sameSite: env.cookieSameSite,
    path: '/api/auth',
  };
  if (env.cookieDomain) {
    options.domain = env.cookieDomain;
  }
  return options;
}

function getRefreshCookieOptions() {
  return {
    ...buildBaseRefreshCookieOptions(),
    maxAge: 7 * 24 * 60 * 60 * 1000,
  };
}

function getClearRefreshCookieOptions() {
  return buildBaseRefreshCookieOptions();
}

module.exports = {
  signAccessToken,
  signRefreshToken,
  verifyAccessToken,
  verifyRefreshToken,
  hashToken,
  getRefreshCookieOptions,
  getClearRefreshCookieOptions,
};
