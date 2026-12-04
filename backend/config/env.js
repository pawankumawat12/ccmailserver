const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

function toBool(val, fallback = false) {
  if (val === undefined || val === null || val === '') return fallback;
  return String(val).trim().toLowerCase() === 'true';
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

const nodeEnv = toStr(process.env.NODE_ENV, 'development');

const env = Object.freeze({
  nodeEnv,
  isProduction: nodeEnv === 'production',
  port: toNum(process.env.PORT, 5000),
  clientUrl: toStr(process.env.CLIENT_URL, 'http://localhost:3000'),
  mongoUri: toStr(process.env.MONGO_URI, 'mongodb://127.0.0.1:27017/mailserver'),

  jwtAccessSecret: toStr(process.env.JWT_ACCESS_SECRET || process.env.JWT_SECRET),
  jwtRefreshSecret: toStr(process.env.JWT_REFRESH_SECRET || process.env.JWT_SECRET),
  jwtAccessExpires: toStr(process.env.JWT_ACCESS_EXPIRES, '15m'),
  jwtRefreshExpires: toStr(process.env.JWT_REFRESH_EXPIRES, '7d'),
  encryptionKey: toStr(process.env.ENCRYPTION_KEY),

  mailDomain: toStr(process.env.MAIL_DOMAIN, 'local.test').toLowerCase(),
  serverPublicIp: toStr(process.env.SERVER_PUBLIC_IP),
  strictLocalDomains: toBool(process.env.STRICT_LOCAL_DOMAINS, false),

  smtpPort: toNum(process.env.SMTP_PORT, 2525),
  smtpHost: toStr(process.env.SMTP_HOST, '0.0.0.0'),
  smtpMaxBytes: toNum(process.env.SMTP_MAX_BYTES, 10 * 1024 * 1024),
  allowExternalSmtp: toBool(process.env.ALLOW_EXTERNAL_SMTP, false),
  smtpSharedMxHost: toStr(process.env.SMTP_SHARED_MX_HOST).toLowerCase(),
  smtpHeloHost: toStr(process.env.SMTP_HELO_HOST).toLowerCase(),
  smtpTlsKeyPath: toStr(process.env.SMTP_TLS_KEY_PATH),
  smtpTlsCertPath: toStr(process.env.SMTP_TLS_CERT_PATH),
  smtpTlsCaPath: toStr(process.env.SMTP_TLS_CA_PATH),
  smtpStrictTls: toBool(process.env.SMTP_STRICT_TLS, false),
  smtpIpFamily: toNum(process.env.SMTP_IP_FAMILY, 4),

  seedAdminName: toStr(process.env.SEED_ADMIN_NAME, 'Admin') || 'Admin',
  seedAdminEmail: toStr(process.env.SEED_ADMIN_EMAIL).toLowerCase(),
  seedAdminPassword: process.env.SEED_ADMIN_PASSWORD ? String(process.env.SEED_ADMIN_PASSWORD) : '',
});

module.exports = env;
