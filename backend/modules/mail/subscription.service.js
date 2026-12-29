const mongoose = require('mongoose');
const env = require('../../config/env');
const Email = require('./email.model');
const SystemSettings = require('./systemSettings.model');
const StoragePlan = require('./storagePlan.model');

const DEFAULT_TRIAL_MONTHS = Math.max(
  1,
  Math.min(36, Math.round(Number(env.defaultTrialMonths) || 3))
);
const MS_PER_DAY = 24 * 60 * 60 * 1000;
const SETTINGS_CACHE_TTL_MS = 10 * 1000;

let cachedTrialMonths = { value: DEFAULT_TRIAL_MONTHS, fetchedAt: 0 };

const OWNER_SELECT =
  '_id name email role createdBy recoveryEmail firstLoginAt trialEndsAt activePlanId activePlanName activePlanStorageBytes billingCycle billingStatus billingLocked billingLockReason billingLastSyncedAt planStartedAt planExpiresAt storageAlertsSent';

function toObjectId(val) {
  if (!val) return null;
  if (val instanceof mongoose.Types.ObjectId) return val;
  if (mongoose.isValidObjectId(val)) return new mongoose.Types.ObjectId(String(val));
  return val;
}

function addMonths(baseDate, months) {
  const d = new Date(baseDate.getTime());
  d.setMonth(d.getMonth() + Number(months || DEFAULT_TRIAL_MONTHS));
  return d;
}

async function getTrialDurationMonths() {
  try {
    const ccBilling = require('../billing/closedCircuitBilling.service');
    if (ccBilling.isConfigured()) {
      const remote = await ccBilling.fetchTrialSettings();
      if (remote?.trialDurationMonths) {
        cachedTrialMonths = { value: remote.trialDurationMonths, fetchedAt: Date.now() };
        return remote.trialDurationMonths;
      }
    }
  } catch (err) {
    console.warn('[Trial] Closed Circuit fetch failed, using fallback:', err.message);
  }

  const now = Date.now();
  if (cachedTrialMonths.fetchedAt && now - cachedTrialMonths.fetchedAt < SETTINGS_CACHE_TTL_MS) {
    return cachedTrialMonths.value;
  }
  const doc = await SystemSettings.findOne({ key: 'global' }).lean();
  const value =
    doc?.trialDurationMonths && doc.trialDurationMonths >= 1
      ? Math.round(Number(doc.trialDurationMonths))
      : DEFAULT_TRIAL_MONTHS;
  cachedTrialMonths = { value, fetchedAt: now };
  return value;
}

async function updateTrialDurationMonths(months, updatedByUserId = null) {
  const clean = Math.round(Number(months) || 0);
  if (clean < 1 || clean > 36) {
    const err = new Error('Free trial duration must be between 1 and 36 months.');
    err.status = 400;
    throw err;
  }
  const updated = await SystemSettings.findOneAndUpdate(
    { key: 'global' },
    { $set: { trialDurationMonths: clean, updatedBy: updatedByUserId || null } },
    { upsert: true, new: true }
  ).lean();
  cachedTrialMonths = { value: updated.trialDurationMonths, fetchedAt: Date.now() };
  return updated.trialDurationMonths;
}

/**
 * Starts the Admin's 3-month free unlimited trial on their very first login.
 * Never resets or shortens an already started trial.
 */
async function ensureAdminTrialStarted(adminUserDoc) {
  if (!adminUserDoc || adminUserDoc.role !== 'admin') return adminUserDoc;

  // Always sync with Closed Circuit when configured (idempotent on their side)
  try {
    const ccBilling = require('../billing/closedCircuitBilling.service');
    if (ccBilling.isConfigured()) {
      const usage = await getWorkspaceUsedBytesForAdmin(adminUserDoc).catch(() => ({ usedBytes: 0 }));
      const remote = await ccBilling.registerAdminFirstLogin(adminUserDoc, {
        usedStorageBytes: usage.usedBytes,
      });
      if (remote && adminUserDoc.firstLoginAt && adminUserDoc.trialEndsAt) {
        return adminUserDoc;
      }
    }
  } catch (err) {
    console.warn('[Trial] Closed Circuit first-login sync failed, using local fallback:', err.message);
  }

  if (adminUserDoc.firstLoginAt && adminUserDoc.trialEndsAt) return adminUserDoc;

  const months = await getTrialDurationMonths();
  const now = adminUserDoc.firstLoginAt ? new Date(adminUserDoc.firstLoginAt) : new Date();
  const trialEndsAt = adminUserDoc.trialEndsAt
    ? new Date(adminUserDoc.trialEndsAt)
    : addMonths(now, months);

  adminUserDoc.firstLoginAt = now;
  adminUserDoc.trialEndsAt = trialEndsAt;
  await adminUserDoc.save();
  return adminUserDoc;
}

/**
 * Follows createdBy chain (max 3 hops) to find the billing Admin who owns a user's trial/plan.
 * - super_admin -> super_admin (always unlimited)
 * - admin -> self (THAT admin's own trial/plan — NEVER their parent super_admin!)
 * - hrm -> creator admin (or super_admin if created by super_admin)
 * - user -> Mailbox.createdBy (or user.createdBy) -> creator admin (or hrm's creator admin)
 */
async function resolveBillingAdminUser(user) {
  if (!user) return null;
  if (user.role === 'super_admin' || user.role === 'admin') {
    return user;
  }

  const User = require('../auth/auth.model');
  const Mailbox = require('../domains/mailbox.model');

  let creatorId = user.createdBy || null;
  if (!creatorId && user.role === 'user') {
    const addr = String(user.mailboxAddress || user.email || '').trim().toLowerCase();
    const mb = await Mailbox.findOne(
      addr ? { $or: [{ memberUserId: user._id }, { address: addr }] } : { memberUserId: user._id }
    )
      .select('createdBy')
      .lean();
    creatorId = mb?.createdBy || null;
  }

  let currentCreatorId = creatorId;
  for (let hop = 0; hop < 3 && currentCreatorId; hop += 1) {
    const creator = await User.findById(currentCreatorId).select(OWNER_SELECT).lean();
    if (!creator) return null;
    if (creator.role === 'admin' || creator.role === 'super_admin') {
      return creator;
    }
    currentCreatorId = creator.createdBy || null;
  }

  // Fallback for legacy records with no createdBy -> treat as Super Admin (unlimited, safe)
  return null;
}

/**
 * Finds the billing Admin for a mailbox email address (used by SMTP-25, SMTP-587, /v1/send, alerts).
 */
async function resolveBillingAdminForMailbox(mailboxAddress) {
  const addr = String(mailboxAddress || '').trim().toLowerCase();
  if (!addr) return null;

  const User = require('../auth/auth.model');
  const Mailbox = require('../domains/mailbox.model');

  const user = await User.findOne({
    $or: [{ email: addr }, { mailboxAddress: addr }],
  })
    .select(OWNER_SELECT)
    .lean();
  if (user) {
    return resolveBillingAdminUser(user);
  }

  const mb = await Mailbox.findOne({ address: addr }).select('createdBy').lean();
  if (!mb?.createdBy) return null;

  let currentCreatorId = mb.createdBy;
  for (let hop = 0; hop < 3 && currentCreatorId; hop += 1) {
    const creator = await User.findById(currentCreatorId).select(OWNER_SELECT).lean();
    if (!creator) return null;
    if (creator.role === 'admin' || creator.role === 'super_admin') {
      return creator;
    }
    currentCreatorId = creator.createdBy || null;
  }
  return null;
}

/**
 * Returns every email address billed under an Admin account:
 * admin.email + HRMs created by admin + Mailboxes created by admin or those HRMs.
 */
async function getBillingScopeAddresses(adminUser) {
  if (!adminUser?._id) return [];
  const adminId = toObjectId(adminUser._id);

  const User = require('../auth/auth.model');
  const Mailbox = require('../domains/mailbox.model');

  const hrms = await User.find({ role: 'hrm', createdBy: adminId })
    .select('_id email')
    .lean();
  const creatorIds = [adminId, ...hrms.map((h) => h._id)];
  const mailboxes = await Mailbox.find({ createdBy: { $in: creatorIds } })
    .select('address')
    .lean();

  const addresses = new Set();
  if (adminUser.email) addresses.add(String(adminUser.email).trim().toLowerCase());
  for (const h of hrms) {
    if (h.email) addresses.add(String(h.email).trim().toLowerCase());
  }
  for (const mb of mailboxes) {
    if (mb.address) addresses.add(String(mb.address).trim().toLowerCase());
  }
  return [...addresses];
}

async function getWorkspaceUsedBytesForAdmin(adminUser) {
  if (!adminUser?._id) return { usedBytes: 0, emailCount: 0, addresses: [] };
  const addresses = await getBillingScopeAddresses(adminUser);
  if (!addresses.length) return { usedBytes: 0, emailCount: 0, addresses: [] };

  const agg = await Email.aggregate([
    { $match: { mailboxAddress: { $in: addresses } } },
    {
      $group: {
        _id: null,
        totalBytes: { $sum: { $ifNull: ['$sizeBytes', 0] } },
        emailCount: { $sum: 1 },
      },
    },
  ]);
  return {
    usedBytes: Number(agg[0]?.totalBytes) || 0,
    emailCount: Number(agg[0]?.emailCount) || 0,
    addresses,
  };
}

function serializePlanMini(plan) {
  if (!plan) return null;
  return {
    id: plan._id,
    name: plan.name,
    storageGb: plan.storageGb,
    storageBytes: plan.storageBytes,
    priceMonthly: plan.priceMonthly,
    priceYearly: plan.priceYearly ?? null,
    currency: plan.currency || 'INR',
    badge: plan.badge || '',
  };
}

/**
 * Evaluates subscription/trial status strictly for an Admin (or Super Admin).
 */
async function evaluateOwnerSubscription(ownerUser, { includeUsage = false } = {}) {
  if (!ownerUser || ownerUser.role === 'super_admin') {
    return {
      status: 'unlimited',
      isBlocked: false,
      isUnlimited: true,
      firstLoginAt: null,
      trialEndsAt: null,
      trialDaysLeft: null,
      plan: null,
      planStartedAt: null,
      planExpiresAt: null,
      quotaBytes: 0,
      usedBytes: 0,
      emailCount: 0,
      percentUsed: 0,
      isWarning: false,
      isCritical: false,
      isFull: false,
    };
  }

  const now = new Date();
  const usage = includeUsage ? await getWorkspaceUsedBytesForAdmin(ownerUser) : null;
  const usedBytes = usage ? usage.usedBytes : 0;
  const emailCount = usage ? usage.emailCount : 0;

  let activePlan = null;
  const planActiveByDate = !ownerUser.planExpiresAt || new Date(ownerUser.planExpiresAt) > now;
  if (ownerUser.activePlanId && planActiveByDate) {
    // Support remote Closed Circuit plan IDs (MySQL strings/ints) without MongoDB CastError
    if (ownerUser.activePlanName && Number(ownerUser.activePlanStorageBytes) > 0) {
      activePlan = {
        _id: ownerUser.activePlanId,
        name: ownerUser.activePlanName,
        storageGb: Number((Number(ownerUser.activePlanStorageBytes) / (1024 ** 3)).toFixed(2)),
        storageBytes: Number(ownerUser.activePlanStorageBytes),
      };
    } else if (mongoose.isValidObjectId(ownerUser.activePlanId)) {
      activePlan = await StoragePlan.findById(ownerUser.activePlanId).lean();
    }
  }

  // Explicit lock pushed/synced from Closed Circuit overrides local state
  if (ownerUser.billingLocked) {
    const quotaBytes = activePlan ? Number(activePlan.storageBytes) || 0 : 0;
    return {
      status: ownerUser.billingStatus === 'locked' ? 'locked' : 'expired',
      isBlocked: true,
      isUnlimited: false,
      lockReason: ownerUser.billingLockReason || 'Subscription expired or locked.',
      firstLoginAt: ownerUser.firstLoginAt || null,
      trialEndsAt: ownerUser.trialEndsAt || null,
      trialDaysLeft: 0,
      plan: activePlan ? serializePlanMini(activePlan) : null,
      planStartedAt: ownerUser.planStartedAt || null,
      planExpiresAt: ownerUser.planExpiresAt || null,
      quotaBytes,
      usedBytes,
      emailCount,
      percentUsed: 100,
      isWarning: false,
      isCritical: false,
      isFull: true,
    };
  }

  if (activePlan) {
    const quotaBytes = Number(activePlan.storageBytes) || 0;
    const rawPercent = quotaBytes > 0 ? (usedBytes / quotaBytes) * 100 : 0;
    const percentUsed = Number(
      Math.min(100, rawPercent).toFixed(rawPercent > 0 && rawPercent < 1 ? 2 : 1)
    );
    return {
      status: 'active',
      isBlocked: false,
      isUnlimited: false,
      firstLoginAt: ownerUser.firstLoginAt || null,
      trialEndsAt: ownerUser.trialEndsAt || null,
      trialDaysLeft: 0,
      plan: serializePlanMini(activePlan),
      planStartedAt: ownerUser.planStartedAt || null,
      planExpiresAt: ownerUser.planExpiresAt || null,
      quotaBytes,
      usedBytes,
      emailCount,
      percentUsed,
      isWarning: rawPercent >= 80 && rawPercent < 90,
      isCritical: rawPercent >= 90 && rawPercent < 100,
      isFull: quotaBytes > 0 && usedBytes >= quotaBytes,
    };
  }

  // Free trial check (starts on Admin's first login)
  const trialEndsAt = ownerUser.trialEndsAt ? new Date(ownerUser.trialEndsAt) : null;
  if (!trialEndsAt || trialEndsAt > now) {
    const msLeft = trialEndsAt ? Math.max(0, trialEndsAt.getTime() - now.getTime()) : null;
    const trialDaysLeft = msLeft !== null ? Math.ceil(msLeft / MS_PER_DAY) : null;
    return {
      status: 'trial',
      isBlocked: false,
      isUnlimited: true,
      firstLoginAt: ownerUser.firstLoginAt || null,
      trialEndsAt,
      trialDaysLeft,
      plan: null,
      planStartedAt: null,
      planExpiresAt: null,
      quotaBytes: 0,
      usedBytes,
      emailCount,
      percentUsed: 0,
      isWarning: false,
      isCritical: false,
      isFull: false,
    };
  }

  // Trial ended without active plan -> LOCKED (Admin + all HRM & Mailboxes they created)
  return {
    status: 'expired',
    isBlocked: true,
    isUnlimited: false,
    lockReason: ownerUser.billingLockReason || 'Your free trial has ended. Please select a storage plan.',
    firstLoginAt: ownerUser.firstLoginAt || null,
    trialEndsAt,
    trialDaysLeft: 0,
    plan: null,
    planStartedAt: ownerUser.planStartedAt || null,
    planExpiresAt: ownerUser.planExpiresAt || null,
    quotaBytes: 0,
    usedBytes,
    emailCount,
    percentUsed: 100,
    isWarning: false,
    isCritical: false,
    isFull: true,
  };
}

/**
 * Primary helper for authMiddleware, auth.controller, mail.controller, and Socket.io:
 * resolves the TRUE billing Admin for ANY user (admin, hrm, user, super_admin).
 */
async function getSubscriptionForUser(user, { includeUsage = false, forceSync = false } = {}) {
  if (!user || user.role === 'super_admin') {
    return { ...(await evaluateOwnerSubscription(user)), owner: user || null };
  }
  let billingAdmin = await resolveBillingAdminUser(user);

  // Throttled live sync with Closed Circuit (max once/min per Admin; non-fatal if unreachable)
  if (billingAdmin && billingAdmin.role === 'admin') {
    try {
      const ccBilling = require('../billing/closedCircuitBilling.service');
      if (ccBilling.isConfigured()) {
        const synced = await ccBilling.syncAdminStatus(billingAdmin, {
          getUsedBytes: async () => (await getWorkspaceUsedBytesForAdmin(billingAdmin)).usedBytes,
          force: forceSync,
        });
        if (synced) {
          const User = require('../auth/auth.model');
          const refreshed = await User.findById(billingAdmin._id).select(OWNER_SELECT).lean();
          if (refreshed) billingAdmin = refreshed;
        }
      }
    } catch (err) {
      console.warn('[Subscription] Closed Circuit status sync skipped:', err.message);
    }
  }

  const sub = await evaluateOwnerSubscription(billingAdmin, { includeUsage });
  return { ...sub, owner: billingAdmin };
}

/**
 * Backward-compatible helper resolving subscription status by Admin ID (or mailbox address).
 */
async function getWorkspaceSubscriptionStatus(ownerAdminId, { includeUsage = false, mailboxAddress = '' } = {}) {
  if (mailboxAddress) {
    const billingAdmin = await resolveBillingAdminForMailbox(mailboxAddress);
    const sub = await evaluateOwnerSubscription(billingAdmin, { includeUsage });
    return { ...sub, owner: billingAdmin };
  }
  const User = require('../auth/auth.model');
  const owner = await User.findById(ownerAdminId).select(OWNER_SELECT).lean();
  const sub = await evaluateOwnerSubscription(owner, { includeUsage });
  return { ...sub, owner };
}

/**
 * Super Admin overview of ALL Admin accounts with exact per-Admin billed storage (own + HRMs + mailboxes).
 */
async function getAllAdminSubscriptions() {
  const User = require('../auth/auth.model');
  const [trialDurationMonths, admins, totalsAgg] = await Promise.all([
    getTrialDurationMonths(),
    User.find({ role: 'admin' })
      .select('_id name email isActive firstLoginAt trialEndsAt activePlanId planStartedAt planExpiresAt createdAt')
      .sort({ createdAt: -1 })
      .lean(),
    Email.aggregate([
      {
        $group: {
          _id: null,
          totalBytes: { $sum: { $ifNull: ['$sizeBytes', 0] } },
          emailCount: { $sum: 1 },
        },
      },
    ]),
  ]);

  const totalUsedBytes = Number(totalsAgg[0]?.totalBytes) || 0;
  const totalEmails = Number(totalsAgg[0]?.emailCount) || 0;

  const results = [];
  for (const admin of admins) {
    const evaluated = await evaluateOwnerSubscription(admin, { includeUsage: true });
    const usage = await getBillingScopeAddresses(admin);
    results.push({
      id: admin._id,
      name: admin.name,
      email: admin.email,
      isActive: admin.isActive !== false,
      createdAt: admin.createdAt,
      billedAddressesCount: usage.length,
      ...evaluated,
    });
  }

  return {
    trialDurationMonths,
    totalUsedBytes,
    totalEmails,
    adminsCount: results.length,
    admins: results,
  };
}

async function getBillingMailboxBreakdown(adminUser) {
  if (!adminUser?._id) return [];
  const addresses = await getBillingScopeAddresses(adminUser);
  if (!addresses.length) return [];

  const agg = await Email.aggregate([
    { $match: { mailboxAddress: { $in: addresses } } },
    {
      $group: {
        _id: '$mailboxAddress',
        totalBytes: { $sum: { $ifNull: ['$sizeBytes', 0] } },
        emailCount: { $sum: 1 },
      },
    },
  ]);

  const byAddr = new Map();
  for (const row of agg) {
    byAddr.set(String(row._id || '').toLowerCase(), {
      usedBytes: Number(row.totalBytes) || 0,
      emailCount: Number(row.emailCount) || 0,
    });
  }

  const ownEmail = String(adminUser.email || '').trim().toLowerCase();
  return addresses
    .map((addr) => {
      const stats = byAddr.get(addr) || { usedBytes: 0, emailCount: 0 };
      return {
        address: addr,
        usedBytes: stats.usedBytes,
        emailCount: stats.emailCount,
        isOwn: addr === ownEmail,
      };
    })
    .sort((a, b) => b.usedBytes - a.usedBytes || (a.isOwn ? -1 : b.isOwn ? 1 : a.address.localeCompare(b.address)));
}

module.exports = {
  DEFAULT_TRIAL_MONTHS,
  addMonths,
  getTrialDurationMonths,
  updateTrialDurationMonths,
  ensureAdminTrialStarted,
  resolveBillingAdminUser,
  resolveBillingAdminForMailbox,
  getBillingScopeAddresses,
  getBillingMailboxBreakdown,
  getWorkspaceUsedBytesForAdmin,
  evaluateOwnerSubscription,
  getSubscriptionForUser,
  getWorkspaceSubscriptionStatus,
  getAllAdminSubscriptions,
};
