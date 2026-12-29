const crypto = require('crypto');
const mongoose = require('mongoose');
const env = require('../../config/env');

const PLANS_CACHE_TTL_MS = 30 * 1000;
const TRIAL_CACHE_TTL_MS = 30 * 1000;
const STATUS_SYNC_TTL_MS = 60 * 1000;
const REQUEST_TIMEOUT_MS = 8000;
const BYTES_PER_GB = 1024 * 1024 * 1024;

let plansCache = { items: null, fetchedAt: 0 };
let trialCache = { months: null, fetchedAt: 0 };
const adminSyncAt = new Map();

function isConfigured() {
  return Boolean(env.closedCircuitBillingUrl && env.billingServiceSecret);
}

function getBaseUrl() {
  return String(env.closedCircuitBillingUrl || 'https://closedcircuit.in').replace(/\/+$/, '');
}

function buildAuthHeaders(extra = {}) {
  return {
    Authorization: `Bearer ${env.billingServiceSecret}`,
    'x-service-key': env.billingServiceSecret,
    'Content-Type': 'application/json',
    ...extra,
  };
}

async function ccRequest(path, { method = 'GET', body = undefined, timeoutMs = REQUEST_TIMEOUT_MS } = {}) {
  if (!isConfigured()) {
    const err = new Error('Closed Circuit billing service is not configured (set BILLING_SERVICE_SECRET in backend .env).');
    err.status = 503;
    throw err;
  }

  const url = `${getBaseUrl()}${path}`;
  const res = await fetch(url, {
    method,
    headers: buildAuthHeaders(),
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(timeoutMs),
  });

  const text = await res.text().catch(() => '');
  let json = {};
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = {};
    }
  }

  if (!res.ok) {
    const err = new Error(
      json?.message || json?.error || `Closed Circuit billing API error (${res.status}).`
    );
    err.status = res.status >= 400 && res.status < 600 ? res.status : 502;
    err.data = json;
    throw err;
  }

  return json;
}

function normalizePlan(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const storageGb = Number(raw.storageGb ?? raw.storage_gb ?? 0);
  const storageBytes = Number(
    raw.storageBytes ?? raw.storage_bytes ?? Math.round(storageGb * BYTES_PER_GB)
  );
  return {
    id: String(raw.id ?? raw._id ?? raw.planId ?? raw.code ?? raw.name ?? ''),
    planCode: String(raw.planCode || raw.code || '').trim(),
    name: String(raw.name || '').trim(),
    description: String(raw.description || '').trim(),
    storageGb,
    storageBytes,
    priceMonthly: Number(raw.priceMonthly ?? raw.price_monthly ?? 0),
    priceYearly:
      raw.priceYearly !== undefined && raw.priceYearly !== null
        ? Number(raw.priceYearly)
        : raw.price_yearly !== undefined && raw.price_yearly !== null
          ? Number(raw.price_yearly)
          : null,
    currency: String(raw.currency || 'INR').toUpperCase() === 'USD' ? 'USD' : 'INR',
    badge: String(raw.badge || '').trim(),
    features: Array.isArray(raw.features) ? raw.features.map(String) : [],
    sortOrder: Number(raw.sortOrder ?? raw.sort_order ?? 0),
    isActive: raw.isActive !== false && raw.is_active !== false,
  };
}

function extractPlansArray(payload) {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.data?.plans)) return payload.data.plans;
  if (Array.isArray(payload?.data)) return payload.data;
  if (Array.isArray(payload?.plans)) return payload.plans;
  return [];
}

async function fetchTrialSettings({ force = false } = {}) {
  const now = Date.now();
  if (!force && trialCache.months && now - trialCache.fetchedAt < TRIAL_CACHE_TTL_MS) {
    return { trialDurationMonths: trialCache.months, source: 'cache' };
  }
  if (!isConfigured()) return null;

  const json = await ccRequest('/api/mailserver/billing/trial-settings');
  const rawMonths =
    json?.data?.trialDurationMonths ??
    json?.data?.trial_duration_months ??
    json?.trialDurationMonths ??
    json?.trial_duration_months;
  const months = Math.round(Number(rawMonths));
  if (!Number.isFinite(months) || months < 1 || months > 36) {
    return null;
  }
  trialCache = { months, fetchedAt: now };
  return { trialDurationMonths: months, source: 'closedcircuit' };
}

async function fetchActivePlans({ force = false } = {}) {
  const now = Date.now();
  if (!force && plansCache.items && now - plansCache.fetchedAt < PLANS_CACHE_TTL_MS) {
    return { plans: plansCache.items, source: 'cache' };
  }
  if (!isConfigured()) return null;

  const json = await ccRequest('/api/mailserver/billing/plans');
  const plans = extractPlansArray(json)
    .map(normalizePlan)
    .filter((p) => p && p.name && p.isActive !== false)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.storageGb - b.storageGb);
  plansCache = { items: plans, fetchedAt: now };
  return { plans, source: 'closedcircuit' };
}

function mapAdminSnapshotToUserUpdate(data = {}) {
  const update = {
    billingLastSyncedAt: new Date(),
  };

  if (data.firstLoginAt) update.firstLoginAt = new Date(data.firstLoginAt);
  if (data.trialEndsAt) update.trialEndsAt = new Date(data.trialEndsAt);

  if (data.activePlanId !== undefined) update.activePlanId = data.activePlanId || null;
  if (data.activePlanName !== undefined) update.activePlanName = String(data.activePlanName || '');
  if (data.billingCycle !== undefined) update.billingCycle = String(data.billingCycle || '');
  if (data.planStartedAt !== undefined) {
    update.planStartedAt = data.planStartedAt ? new Date(data.planStartedAt) : null;
  }
  if (data.planExpiresAt !== undefined) {
    update.planExpiresAt = data.planExpiresAt ? new Date(data.planExpiresAt) : null;
  }
  if (data.storageBytes !== undefined) {
    update.activePlanStorageBytes = Number(data.storageBytes) || 0;
  } else if (data.storageGb !== undefined && Number(data.storageGb) > 0) {
    update.activePlanStorageBytes = Math.round(Number(data.storageGb) * BYTES_PER_GB);
  }
  if (data.status !== undefined) {
    update.billingStatus = String(data.status || '').toLowerCase();
  }
  if (data.isLocked !== undefined || data.shouldLockAdminAndMailboxes !== undefined) {
    update.billingLocked = Boolean(data.isLocked || data.shouldLockAdminAndMailboxes);
  } else if (update.billingStatus === 'locked' || update.billingStatus === 'expired') {
    update.billingLocked = true;
  } else if (update.billingStatus === 'active' || update.billingStatus === 'trial') {
    update.billingLocked = false;
  }
  if (data.lockReason !== undefined) {
    update.billingLockReason = String(data.lockReason || '');
  }

  return update;
}

async function applyRemoteAdminSnapshot(adminId, data) {
  if (!adminId || !data || typeof data !== 'object') return null;
  const User = require('../auth/auth.model');
  const update = mapAdminSnapshotToUserUpdate(data);
  await User.updateOne({ _id: adminId }, { $set: update });
  adminSyncAt.set(String(adminId), Date.now());
  return update;
}

/**
 * Registers an Admin's first login with Closed Circuit (idempotent).
 * Updates local cached trial dates on the passed Mongoose doc or DB.
 */
async function registerAdminFirstLogin(adminUserDoc, { domain = '', usedStorageBytes = 0 } = {}) {
  if (!adminUserDoc || adminUserDoc.role !== 'admin' || !isConfigured()) return null;

  const payload = {
    externalAdminId: String(adminUserDoc._id),
    adminName: String(adminUserDoc.name || ''),
    adminEmail: String(adminUserDoc.email || ''),
    domain: String(domain || env.clientUrl || ''),
    usedStorageBytes: Math.max(0, Number(usedStorageBytes) || 0),
  };

  const json = await ccRequest('/api/mailserver/billing/admin/first-login', {
    method: 'POST',
    body: payload,
  });

  const adminData = json?.data?.admin || json?.data || null;
  if (json?.data?.trialDurationMonths) {
    const m = Math.round(Number(json.data.trialDurationMonths));
    if (m >= 1 && m <= 36) trialCache = { months: m, fetchedAt: Date.now() };
  }

  if (adminData) {
    const update = mapAdminSnapshotToUserUpdate(adminData);
    Object.assign(adminUserDoc, update);
    if (typeof adminUserDoc.save === 'function') {
      await adminUserDoc.save();
    } else {
      const User = require('../auth/auth.model');
      await User.updateOne({ _id: adminUserDoc._id }, { $set: update });
    }
    adminSyncAt.set(String(adminUserDoc._id), Date.now());
  }

  return adminData;
}

/**
 * Syncs live Admin subscription status + combined workspace usedStorageBytes with Closed Circuit.
 * Throttled to once per minute per Admin unless `force: true`.
 */
async function syncAdminStatus(adminUser, { usedStorageBytes = 0, getUsedBytes = null, force = false } = {}) {
  if (!adminUser?._id || adminUser.role !== 'admin' || !isConfigured()) return null;

  const key = String(adminUser._id);
  const last = adminSyncAt.get(key) || 0;
  if (!force && Date.now() - last < STATUS_SYNC_TTL_MS) {
    return null;
  }

  let bytes = Number(usedStorageBytes) || 0;
  if (typeof getUsedBytes === 'function') {
    bytes = Number(await getUsedBytes().catch(() => 0)) || 0;
  }

  const json = await ccRequest('/api/mailserver/billing/admin/status', {
    method: 'POST',
    body: {
      externalAdminId: key,
      usedStorageBytes: Math.max(0, bytes),
    },
  });

  const data = json?.data || null;
  if (data) {
    await applyRemoteAdminSnapshot(adminUser._id, data);
  }
  return data;
}

async function createCheckoutSession({
  adminUser,
  planId,
  billingCycle = 'monthly',
  returnUrl,
  domain,
  orderId = '',
  expiresInMinutes = 30,
}) {
  const payload = {
    externalAdminId: String(adminUser._id),
    adminName: String(adminUser.name || ''),
    adminEmail: String(adminUser.email || ''),
    domain: String(domain || env.clientUrl || ''),
    planId: String(planId),
    billingCycle: String(billingCycle).toLowerCase() === 'yearly' ? 'yearly' : 'monthly',
    returnUrl: String(returnUrl),
    orderId: String(orderId || ''),
    expiresInMinutes,
  };

  return ccRequest('/api/mailserver/billing/checkout-session/create', {
    method: 'POST',
    body: payload,
    timeoutMs: 15000,
  });
}

async function fetchCheckoutStatus({ referenceId, paymentId = '', paymentLinkId = '', status = '' }) {
  const qs = new URLSearchParams();
  if (referenceId) qs.set('reference_id', String(referenceId));
  if (paymentId) qs.set('payment_id', String(paymentId));
  if (paymentLinkId) qs.set('payment_link_id', String(paymentLinkId));
  if (status) qs.set('status', String(status));

  return ccRequest(`/api/mailserver/billing/checkout-status?${qs.toString()}`);
}

function timingSafeHexEqual(a, b) {
  const bufA = Buffer.from(String(a || '').trim().toLowerCase(), 'utf8');
  const bufB = Buffer.from(String(b || '').trim().toLowerCase(), 'utf8');
  if (bufA.length !== bufB.length || bufA.length === 0) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function verifyWebhookSignature(rawBody, signatureHeader) {
  if (!env.billingServiceSecret) {
    return { ok: false, status: 503, error: 'BILLING_SERVICE_SECRET is not configured on this server.' };
  }
  const sig = String(signatureHeader || '').trim();
  if (!sig) {
    return { ok: false, status: 400, error: 'Missing webhook signature header.' };
  }
  const expected = crypto
    .createHmac('sha256', env.billingServiceSecret)
    .update(String(rawBody || ''), 'utf8')
    .digest('hex');

  if (!timingSafeHexEqual(expected, sig)) {
    return { ok: false, status: 400, error: 'Invalid webhook signature.' };
  }
  return { ok: true };
}

/**
 * Applies Closed Circuit `mailserver.subscription.updated` webhook payload
 * directly to the local Admin User cache (no payment tables stored here).
 */
async function applyWebhookSubscriptionUpdate(payload = {}) {
  const User = require('../auth/auth.model');
  const extId = String(payload.external_admin_id || payload.externalAdminId || '').trim();
  if (!extId) {
    const err = new Error('Missing external_admin_id in webhook payload.');
    err.status = 400;
    throw err;
  }

  let admin = null;
  if (mongoose.isValidObjectId(extId)) {
    admin = await User.findById(extId);
  }
  if (!admin && payload.admin_email) {
    admin = await User.findOne({ email: String(payload.admin_email).trim().toLowerCase() });
  }
  if (!admin || admin.role !== 'admin') {
    const err = new Error(`Admin account "${extId}" not found.`);
    err.status = 404;
    throw err;
  }

  const refId = String(payload.reference_id || '').trim();
  const nextStatus = String(payload.status || 'active').toLowerCase();
  const isLocked = nextStatus === 'locked' || nextStatus === 'expired';
  const storageBytes =
    payload.storage_bytes !== undefined
      ? Number(payload.storage_bytes) || 0
      : payload.storage_gb !== undefined
        ? Math.round(Number(payload.storage_gb) * BYTES_PER_GB)
        : admin.activePlanStorageBytes || 0;

  admin.activePlanId = payload.plan_id ?? admin.activePlanId ?? null;
  admin.activePlanName = String(payload.plan_name || admin.activePlanName || '');
  admin.activePlanStorageBytes = storageBytes;
  admin.billingCycle = String(payload.billing_cycle || admin.billingCycle || '');
  if (payload.plan_started_at) admin.planStartedAt = new Date(payload.plan_started_at);
  if (payload.plan_expires_at) admin.planExpiresAt = new Date(payload.plan_expires_at);
  admin.billingStatus = nextStatus;
  admin.billingLocked = isLocked;
  admin.billingLockReason = isLocked ? String(payload.lock_reason || 'Subscription expired or locked') : '';
  if (refId) admin.billingLastRefId = refId;
  admin.billingLastSyncedAt = new Date();

  if (!isLocked && nextStatus === 'active') {
    admin.storageAlertsSent = { at80: null, at90: null, at100: null };
  }

  await admin.save();
  adminSyncAt.set(String(admin._id), Date.now());
  return admin;
}

/**
 * One-time non-blocking startup sync: pushes ALL active Admins who have already
 * completed first login (`mustChangePassword !== true`) to Closed Circuit along with
 * their combined workspace `usedStorageBytes`, skipping `Setup pending` Admins.
 * Idempotent on Closed Circuit — existing trialEndsAt dates are never reset.
 */
async function syncExistingAdminsToClosedCircuit() {
  if (!isConfigured()) return { synced: 0, total: 0, skipped: true };

  const User = require('../auth/auth.model');
  const { getWorkspaceUsedBytesForAdmin } = require('../mail/subscription.service');

  const admins = await User.find({
    role: 'admin',
    isActive: { $ne: false },
    mustChangePassword: { $ne: true },
  });

  let synced = 0;
  for (const admin of admins) {
    try {
      const usage = await getWorkspaceUsedBytesForAdmin(admin).catch(() => ({ usedBytes: 0 }));
      await registerAdminFirstLogin(admin, { usedStorageBytes: usage.usedBytes });
      await syncAdminStatus(admin, { usedStorageBytes: usage.usedBytes, force: true });
      synced += 1;
    } catch (err) {
      console.warn(
        `[CC Billing] Startup sync skipped for ${admin.email}:`,
        err.message
      );
    }
  }

  console.log(
    `[CC Billing] Synced ${synced}/${admins.length} logged-in Admin(s) with Closed Circuit.`
  );
  return { synced, total: admins.length, skipped: false };
}

function invalidateCaches() {
  plansCache = { items: null, fetchedAt: 0 };
  trialCache = { months: null, fetchedAt: 0 };
  adminSyncAt.clear();
}

module.exports = {
  isConfigured,
  fetchTrialSettings,
  fetchActivePlans,
  registerAdminFirstLogin,
  syncAdminStatus,
  syncExistingAdminsToClosedCircuit,
  createCheckoutSession,
  fetchCheckoutStatus,
  verifyWebhookSignature,
  applyWebhookSubscriptionUpdate,
  invalidateCaches,
};
