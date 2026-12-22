const crypto = require('crypto');
const bcrypt = require('bcrypt');
const User = require('./auth.model');
const AppPassword = require('./appPassword.model');
const { canManageMailboxes, getWorkspaceOwnerId } = require('../../utils/authMiddleware');
const env = require('../../config/env');

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz';
const MAX_ACTIVE_APP_PASSWORDS = 10;

// In-memory sliding-window rate limiter per AppPassword ID (resets on restart)
const sendTimestampsByKey = new Map();

function normalizeAppPassword(raw = '') {
  return String(raw || '')
    .replace(/\s+/g, '')
    .trim()
    .toLowerCase();
}

/**
 * Generates a 16-character Gmail-style app password ("abcd efgh ijkl mnop").
 */
function generateAppPasswordPlain() {
  let raw = '';
  for (let i = 0; i < 16; i += 1) {
    raw += ALPHABET[crypto.randomInt(0, ALPHABET.length)];
  }
  const formatted = raw.match(/.{1,4}/g).join(' ');
  return { raw, formatted, prefix: raw.slice(0, 4) };
}

async function hashAppPassword(raw) {
  return bcrypt.hash(normalizeAppPassword(raw), 10);
}

function getOwnAddressForUser(user) {
  if (!user) return '';
  return String((canManageMailboxes(user.role) ? user.email : user.mailboxAddress) || '')
    .trim()
    .toLowerCase();
}

/**
 * Enforces per-app-password hourly send limit to protect VPS IP reputation.
 */
function checkAppPasswordRateLimit(appPasswordId) {
  const limit = Number(env.appPasswordMaxPerHour) || 0;
  if (limit <= 0) {
    return { allowed: true, limit: 0, remaining: Infinity };
  }
  const windowMs = 60 * 60 * 1000;
  const key = String(appPasswordId);
  const now = Date.now();
  const prev = sendTimestampsByKey.get(key) || [];
  const recent = prev.filter((ts) => now - ts < windowMs);
  if (recent.length >= limit) {
    return { allowed: false, limit, retryAfterSec: Math.ceil((windowMs - (now - recent[0])) / 1000) };
  }
  recent.push(now);
  sendTimestampsByKey.set(key, recent);
  return { allowed: true, limit, remaining: limit - recent.length };
}

/**
 * Verifies an (email, appPassword) credential pair for SMTP Submission (587) or HTTP Send API.
 * Returns { user, appPassword, ownerAdminId, ownAddress } or null.
 */
async function verifyAppPasswordCredentials(rawEmail, rawPassword) {
  const email = String(rawEmail || '').trim().toLowerCase();
  const candidate = normalizeAppPassword(rawPassword);
  if (!email || !candidate || candidate.length < 12) return null;

  const user = await User.findOne({
    $or: [{ email }, { mailboxAddress: email }],
    isActive: { $ne: false },
  }).select('-password');

  if (!user || user.mustChangePassword) return null;

  const ownAddress = getOwnAddressForUser(user);
  if (!ownAddress || ownAddress !== email) return null;

  const candidates = await AppPassword.find({
    userId: user._id,
    email: ownAddress,
    isRevoked: false,
  });

  if (!candidates.length) return null;

  for (const record of candidates) {
    const matched = await bcrypt.compare(candidate, record.passwordHash);
    if (matched) {
      AppPassword.updateOne(
        { _id: record._id },
        { $set: { lastUsedAt: new Date() } }
      ).catch(() => {});
      return {
        user,
        appPassword: record,
        ownerAdminId: getWorkspaceOwnerId(user),
        ownAddress,
      };
    }
  }

  return null;
}

module.exports = {
  MAX_ACTIVE_APP_PASSWORDS,
  normalizeAppPassword,
  generateAppPasswordPlain,
  hashAppPassword,
  getOwnAddressForUser,
  checkAppPasswordRateLimit,
  verifyAppPasswordCredentials,
};
