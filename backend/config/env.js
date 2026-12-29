const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

function toBool(val, fallback = false) {
  if (val === undefined || val === null || val === '') return fallback;
  return String(val).trim().toLowerCase() === 'true';
}

function toOptionalBool(val) {
  if (val === undefined || val === null) return null;
  const normalized = String(val).trim().toLowerCase();
  if (normalized === 'true') return true;
  if (normalized === 'false') return false;
  return null;
}

function toNum(val, fallback) {
  if (val === undefined || val === null || String(val).trim() === '') return fallback;
  const parsed = Number(val);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function toStr(val, fallback = '') {
  if (val === undefined || val === null) return fallback;
  return String(val).trim();
}

function parseAllowedOrigins(raw) {
  const origins = String(raw || '')
    .split(',')
    .map((item) => item.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  const unique = [...new Set(origins)];
  return unique.length ? unique : ['http://localhost:3000'];
}

function resolveCookieSameSite(val) {
  const normalized = toStr(val, 'lax').toLowerCase();
  if (normalized === 'lax' || normalized === 'strict' || normalized === 'none') {
    return normalized;
  }
  return 'lax';
}

const PUBLIC_CONSUMER_DOMAINS = new Set([
  'gmail.com',
  'googlemail.com',
  'yahoo.com',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'icloud.com',
  'proton.me',
  'protonmail.com',
]);

function resolvePrimaryDomain(mailDomainVal, seedEmailVal) {
  const cleanMailDomain = toStr(mailDomainVal, 'local.test').toLowerCase();
  if (cleanMailDomain && cleanMailDomain !== 'local.test') {
    return cleanMailDomain;
  }
  const emailDomain = String(seedEmailVal || '').split('@')[1]?.trim().toLowerCase() || '';
  if (emailDomain && emailDomain !== 'local.test' && !PUBLIC_CONSUMER_DOMAINS.has(emailDomain)) {
    return emailDomain;
  }
  return 'closedcircuit.in';
}

const nodeEnv = toStr(process.env.NODE_ENV, 'development');
const isProduction = nodeEnv === 'production';
const allowedOrigins = parseAllowedOrigins(process.env.CLIENT_URL);
const cookieSameSite = resolveCookieSameSite(process.env.COOKIE_SAME_SITE);
const explicitCookieSecure = toOptionalBool(process.env.COOKIE_SECURE);
const allOriginsHttps = allowedOrigins.every((origin) => origin.toLowerCase().startsWith('https://'));
const cookieSecure =
  cookieSameSite === 'none'
    ? true
    : explicitCookieSecure !== null
      ? explicitCookieSecure
      : isProduction && allOriginsHttps;

function normalizeSpacesEndpoint(raw) {
  const clean = toStr(raw).replace(/\/+$/, '');
  if (!clean) return '';
  if (/^https?:\/\//i.test(clean)) return clean;
  return `https://${clean}`;
}

function normalizeFolderPrefix(raw, fallback = 'attachments') {
  const clean = toStr(raw, fallback).replace(/^\/+|\/+$/g, '');
  return clean || fallback;
}

const mailDomain = toStr(process.env.MAIL_DOMAIN, 'local.test').toLowerCase();
const seedAdminEmail = toStr(process.env.SEED_ADMIN_EMAIL).toLowerCase();
const primaryDomain = resolvePrimaryDomain(mailDomain, seedAdminEmail);

const env = Object.freeze({
  nodeEnv,
  isProduction,
  port: toNum(process.env.PORT, 5000),
  clientUrl: allowedOrigins[0],
  allowedOrigins,
  corsOrigin: allowedOrigins.length === 1 ? allowedOrigins[0] : allowedOrigins,
  cookieSecure,
  cookieSameSite,
  cookieDomain: toStr(process.env.COOKIE_DOMAIN),
  mongoUri: toStr(process.env.MONGO_URI, 'mongodb://127.0.0.1:27017/mailserver'),

  jwtAccessSecret: toStr(process.env.JWT_ACCESS_SECRET || process.env.JWT_SECRET),
  jwtRefreshSecret: toStr(process.env.JWT_REFRESH_SECRET || process.env.JWT_SECRET),
  jwtAccessExpires: toStr(process.env.JWT_ACCESS_EXPIRES, '15m'),
  jwtRefreshExpires: toStr(process.env.JWT_REFRESH_EXPIRES, '7d'),
  encryptionKey: toStr(process.env.ENCRYPTION_KEY),

  mailDomain,
  primaryDomain,
  systemFromEmail: toStr(process.env.SYSTEM_FROM_EMAIL).toLowerCase(),
  serverPublicIp: toStr(process.env.SERVER_PUBLIC_IP),
  strictLocalDomains: toBool(process.env.STRICT_LOCAL_DOMAINS, false),

  smtpPort: toNum(process.env.SMTP_PORT, 2525),
  smtpHost: toStr(process.env.SMTP_HOST, '0.0.0.0'),
  smtpSubmissionEnabled: toBool(process.env.SMTP_SUBMISSION_ENABLED, true),
  smtpSubmissionPort: toNum(
    process.env.SMTP_SUBMISSION_PORT,
    isProduction ? 587 : 2587
  ),
  smtpSubmissionHost: toStr(
    process.env.SMTP_SUBMISSION_HOST,
    toStr(process.env.SMTP_HOST, '0.0.0.0')
  ),
  appPasswordMaxPerHour: toNum(process.env.APP_PASSWORD_MAX_PER_HOUR, 0),
  smtpMaxBytes: toNum(process.env.SMTP_MAX_BYTES, 35 * 1024 * 1024),
  attachmentsDir: toStr(
    process.env.ATTACHMENTS_DIR,
    path.resolve(__dirname, '../uploads/attachments')
  ),
  doSpacesKey: toStr(process.env.DO_SPACES_KEY),
  doSpacesSecret: toStr(process.env.DO_SPACES_SECRET),
  doSpacesEndpoint: normalizeSpacesEndpoint(process.env.DO_SPACES_ENDPOINT),
  doSpacesRegion: toStr(process.env.DO_SPACES_REGION, 'sgp1'),
  doSpacesBucket: toStr(process.env.DO_SPACES_BUCKET),
  doSpacesRootFolder: normalizeFolderPrefix(process.env.DO_SPACES_ROOT_FOLDER, 'attachments'),
  maxAttachmentFileBytes: toNum(process.env.MAX_ATTACHMENT_FILE_BYTES, 10 * 1024 * 1024),
  maxAttachmentTotalBytes: toNum(process.env.MAX_ATTACHMENT_TOTAL_BYTES, 20 * 1024 * 1024),
  maxAttachmentsPerEmail: toNum(process.env.MAX_ATTACHMENTS_PER_EMAIL, 10),
  defaultMailboxQuotaGb: toNum(process.env.DEFAULT_MAILBOX_QUOTA_GB, 15),
  defaultTrialMonths: toNum(process.env.DEFAULT_TRIAL_MONTHS, 3),

  closedCircuitBillingUrl: toStr(
    process.env.CLOSED_CIRCUIT_BILLING_URL,
    'https://closedcircuit.in'
  ).replace(/\/+$/, ''),
  billingServiceSecret: toStr(process.env.BILLING_SERVICE_SECRET),

  allowExternalSmtp: toBool(process.env.ALLOW_EXTERNAL_SMTP, false),
  smtpSharedMxHost: toStr(process.env.SMTP_SHARED_MX_HOST).toLowerCase(),
  smtpHeloHost: toStr(process.env.SMTP_HELO_HOST).toLowerCase(),
  smtpTlsKeyPath: toStr(process.env.SMTP_TLS_KEY_PATH),
  smtpTlsCertPath: toStr(process.env.SMTP_TLS_CERT_PATH),
  smtpTlsCaPath: toStr(process.env.SMTP_TLS_CA_PATH),
  smtpStrictTls: toBool(process.env.SMTP_STRICT_TLS, false),
  smtpIpFamily: toNum(process.env.SMTP_IP_FAMILY, 4),

  seedAdminName: toStr(process.env.SEED_ADMIN_NAME, 'Admin') || 'Admin',
  seedAdminEmail,
  seedAdminPassword: process.env.SEED_ADMIN_PASSWORD ? String(process.env.SEED_ADMIN_PASSWORD) : '',
});

module.exports = env;
