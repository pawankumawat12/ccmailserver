const mongoose = require('mongoose');
const env = require('../../config/env');
const Email = require('./email.model');
const SystemSettings = require('./systemSettings.model');

const ALERT_RESET_THRESHOLD_PCT = 75;
const ALERT_100_REMINDER_MS = 30 * 24 * 60 * 60 * 1000;

function escapeHtmlSafe(str = '') {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function toObjectId(val) {
  if (!val) return null;
  if (val instanceof mongoose.Types.ObjectId) return val;
  if (mongoose.isValidObjectId(val)) return new mongoose.Types.ObjectId(String(val));
  return val;
}

const BYTES_PER_MB = 1024 * 1024;
const BYTES_PER_GB = 1024 * 1024 * 1024;
const MIN_QUOTA_BYTES = 10 * BYTES_PER_MB; // 10 MB minimum
const MAX_QUOTA_BYTES = 1000 * BYTES_PER_GB; // 1000 GB maximum
const DEFAULT_QUOTA_BYTES = Math.max(
  MIN_QUOTA_BYTES,
  Math.round((Number(env.defaultMailboxQuotaGb) || 15) * BYTES_PER_GB)
);
const SETTINGS_CACHE_TTL_MS = 10 * 1000;

let cachedQuota = { value: DEFAULT_QUOTA_BYTES, fetchedAt: 0 };

function formatStorageBytes(bytes = 0) {
  const num = Math.max(0, Number(bytes) || 0);
  if (num < 1024) return `${Math.round(num)} B`;
  if (num < BYTES_PER_MB) return `${(num / 1024).toFixed(1)} KB`;
  if (num < BYTES_PER_GB) return `${(num / BYTES_PER_MB).toFixed(num < 10 * BYTES_PER_MB ? 1 : 0)} MB`;
  return `${(num / BYTES_PER_GB).toFixed(num % BYTES_PER_GB === 0 ? 0 : 2)} GB`;
}

/**
 * Gmail-style size calculation: UTF-8 bytes of subject + text + html + all attachment/inline sizes.
 */
function calculateEmailSizeBytes({ subject = '', text = '', html = '', attachments = [] } = {}) {
  const bodyBytes =
    Buffer.byteLength(String(subject || ''), 'utf8') +
    Buffer.byteLength(String(text || ''), 'utf8') +
    Buffer.byteLength(String(html || ''), 'utf8');

  let attachmentsBytes = 0;
  if (Array.isArray(attachments)) {
    for (const att of attachments) {
      if (!att) continue;
      const declared = Number(att.size) || 0;
      if (declared > 0) {
        attachmentsBytes += declared;
      } else if (att.contentBase64) {
        attachmentsBytes += Buffer.byteLength(String(att.contentBase64), 'base64');
      }
    }
  }

  return Math.max(0, Math.round(bodyBytes + attachmentsBytes));
}

function buildQuotaStatus(usedBytes = 0, quotaBytes = DEFAULT_QUOTA_BYTES) {
  const used = Math.max(0, Number(usedBytes) || 0);
  const quota = Math.max(MIN_QUOTA_BYTES, Number(quotaBytes) || DEFAULT_QUOTA_BYTES);
  const remainingBytes = Math.max(0, quota - used);
  const rawPercent = (used / quota) * 100;
  const percentUsed = Number(Math.min(100, rawPercent).toFixed(rawPercent > 0 && rawPercent < 1 ? 2 : 1));
  return {
    usedBytes: used,
    quotaBytes: quota,
    remainingBytes,
    percentUsed,
    isWarning: rawPercent >= 80 && rawPercent < 90,
    isCritical: rawPercent >= 90 && rawPercent < 100,
    isFull: used >= quota,
  };
}

async function getGlobalQuotaBytes() {
  const now = Date.now();
  if (cachedQuota.fetchedAt && now - cachedQuota.fetchedAt < SETTINGS_CACHE_TTL_MS) {
    return cachedQuota.value;
  }
  const doc = await SystemSettings.findOne({ key: 'global' }).lean();
  const value = doc?.defaultQuotaBytes ? Number(doc.defaultQuotaBytes) : DEFAULT_QUOTA_BYTES;
  cachedQuota = { value, fetchedAt: now };
  return value;
}

async function updateGlobalQuotaBytes(quotaBytes, updatedByUserId = null) {
  const cleanBytes = Math.round(Number(quotaBytes) || 0);
  if (cleanBytes < MIN_QUOTA_BYTES || cleanBytes > MAX_QUOTA_BYTES) {
    const err = new Error(
      `Quota must be between ${formatStorageBytes(MIN_QUOTA_BYTES)} and ${formatStorageBytes(
        MAX_QUOTA_BYTES
      )}.`
    );
    err.status = 400;
    throw err;
  }

  const updated = await SystemSettings.findOneAndUpdate(
    { key: 'global' },
    {
      $set: {
        defaultQuotaBytes: cleanBytes,
        updatedBy: updatedByUserId || null,
      },
    },
    { upsert: true, new: true }
  ).lean();

  cachedQuota = { value: updated.defaultQuotaBytes, fetchedAt: Date.now() };
  return updated.defaultQuotaBytes;
}

/**
 * Returns total used bytes across ALL folders (inbox, sent, drafts, trash) for one mailbox.
 */
async function getMailboxUsedBytes(ownerAdminId, mailboxAddress) {
  if (!ownerAdminId || !mailboxAddress) return 0;
  const ownerId = toObjectId(ownerAdminId);
  const addr = String(mailboxAddress).trim().toLowerCase();
  const agg = await Email.aggregate([
    {
      $match: {
        userId: ownerId,
        mailboxAddress: addr,
      },
    },
    {
      $group: {
        _id: null,
        totalBytes: { $sum: { $ifNull: ['$sizeBytes', 0] } },
      },
    },
  ]);
  return Number(agg[0]?.totalBytes) || 0;
}

/**
 * Checks Admin workspace-level storage quota (trial = unlimited, active plan = plan.storageBytes, expired = blocked).
 */
async function checkMailboxQuota({ ownerAdminId, mailboxAddress, deltaBytes = 0 }) {
  const { getWorkspaceSubscriptionStatus } = require('./subscription.service');
  const sub = await getWorkspaceSubscriptionStatus(ownerAdminId, {
    includeUsage: true,
    mailboxAddress,
  });

  if (sub.status === 'unlimited' || sub.status === 'trial') {
    return {
      allowed: true,
      isUnlimited: true,
      status: sub.status,
      usedBytes: sub.usedBytes || 0,
      quotaBytes: 0,
      projectedBytes: (sub.usedBytes || 0) + Math.max(0, Number(deltaBytes) || 0),
      remainingBytes: Infinity,
    };
  }

  if (sub.isBlocked) {
    return {
      allowed: false,
      isBlocked: true,
      status: 'expired',
      usedBytes: sub.usedBytes || 0,
      quotaBytes: 0,
      projectedBytes: sub.usedBytes || 0,
      remainingBytes: 0,
    };
  }

  const usedBytes = sub.usedBytes || 0;
  const quotaBytes = sub.quotaBytes || 0;
  const netDelta = Number(deltaBytes) || 0;
  const projected = Math.max(0, usedBytes + netDelta);
  const allowed = netDelta <= 0 || quotaBytes <= 0 || projected <= quotaBytes;
  return {
    allowed,
    isUnlimited: false,
    status: 'active',
    usedBytes,
    quotaBytes,
    projectedBytes: projected,
    remainingBytes: Math.max(0, quotaBytes - usedBytes),
  };
}

/**
 * Throws 403/413 when Admin's trial is expired or active plan storage quota would be exceeded.
 */
async function assertMailboxHasSpace({ ownerAdminId, mailboxAddress, deltaBytes = 0 }) {
  const check = await checkMailboxQuota({ ownerAdminId, mailboxAddress, deltaBytes });
  if (!check.allowed) {
    if (check.isBlocked) {
      const err = new Error(
        'Your workspace 3-month free trial has ended. Activate a storage plan to continue sending and receiving emails.'
      );
      err.status = 403;
      err.code = 'PLAN_REQUIRED';
      throw err;
    }
    const err = new Error(
      `Workspace storage plan limit exceeded (${formatStorageBytes(check.usedBytes)} / ${formatStorageBytes(
        check.quotaBytes
      )} used). Upgrade your plan or permanently delete emails from Trash.`
    );
    err.status = 413;
    err.code = 'QUOTA_EXCEEDED';
    err.quota = check;
    throw err;
  }
  return check;
}

/**
 * Builds full Gmail-style storage breakdown for a single mailbox.
 */
async function getMailboxStorageSummary(ownerAdminId, mailboxAddress) {
  const ownerId = toObjectId(ownerAdminId);
  const addr = String(mailboxAddress || '').trim().toLowerCase();
  const [quotaBytes, folderAgg, attachmentAgg, largestDocs] = await Promise.all([
    getGlobalQuotaBytes(),
    Email.aggregate([
      { $match: { userId: ownerId, mailboxAddress: addr } },
      {
        $group: {
          _id: '$folder',
          bytes: { $sum: { $ifNull: ['$sizeBytes', 0] } },
          count: { $sum: 1 },
        },
      },
    ]),
    Email.aggregate([
      { $match: { userId: ownerId, mailboxAddress: addr } },
      { $unwind: { path: '$attachments', preserveNullAndEmptyArrays: false } },
      {
        $group: {
          _id: null,
          bytes: { $sum: { $ifNull: ['$attachments.size', 0] } },
          count: { $sum: 1 },
        },
      },
    ]),
    Email.find({ userId: ownerId, mailboxAddress: addr })
      .select('subject from to folder date sizeBytes attachments.filename attachments.size attachments.isInline')
      .sort({ sizeBytes: -1, date: -1 })
      .limit(12)
      .lean(),
  ]);

  const breakdownByFolder = {
    inbox: { bytes: 0, count: 0 },
    sent: { bytes: 0, count: 0 },
    drafts: { bytes: 0, count: 0 },
    trash: { bytes: 0, count: 0 },
  };
  let usedBytes = 0;
  let totalEmails = 0;

  for (const row of folderAgg) {
    const key = breakdownByFolder[row._id] ? row._id : 'inbox';
    const b = Number(row.bytes) || 0;
    const c = Number(row.count) || 0;
    breakdownByFolder[key].bytes += b;
    breakdownByFolder[key].count += c;
    usedBytes += b;
    totalEmails += c;
  }

  const attachmentsBytes = Math.min(usedBytes, Number(attachmentAgg[0]?.bytes) || 0);
  const attachmentsCount = Number(attachmentAgg[0]?.count) || 0;
  const bodyBytes = Math.max(0, usedBytes - attachmentsBytes);

  return {
    ...buildQuotaStatus(usedBytes, quotaBytes),
    totalEmails,
    attachmentsBytes,
    attachmentsCount,
    bodyBytes,
    breakdownByFolder,
    largestEmails: largestDocs.map((doc) => ({
      _id: doc._id,
      subject: doc.subject || '(No Subject)',
      from: doc.from || { name: '', address: '' },
      to: doc.to || [],
      folder: doc.folder || 'inbox',
      date: doc.date,
      sizeBytes: Number(doc.sizeBytes) || 0,
      attachmentCount: Array.isArray(doc.attachments)
        ? doc.attachments.filter((a) => !a?.isInline).length
        : 0,
    })),
  };
}

/**
 * Super Admin overview of global quota and system-wide storage usage across all mailboxes.
 */
async function getSystemStorageOverview() {
  const [quotaBytes, totalsAgg, topAccounts] = await Promise.all([
    getGlobalQuotaBytes(),
    Email.aggregate([
      {
        $group: {
          _id: null,
          totalUsedBytes: { $sum: { $ifNull: ['$sizeBytes', 0] } },
          totalEmails: { $sum: 1 },
        },
      },
    ]),
    Email.aggregate([
      { $match: { mailboxAddress: { $ne: '' } } },
      {
        $group: {
          _id: '$mailboxAddress',
          usedBytes: { $sum: { $ifNull: ['$sizeBytes', 0] } },
          emailCount: { $sum: 1 },
        },
      },
      { $sort: { usedBytes: -1 } },
      { $limit: 50 },
    ]),
  ]);

  const totalUsedBytes = Number(totalsAgg[0]?.totalUsedBytes) || 0;
  const totalEmails = Number(totalsAgg[0]?.totalEmails) || 0;

  return {
    defaultQuotaBytes: quotaBytes,
    defaultQuotaGb: Number((quotaBytes / BYTES_PER_GB).toFixed(2)),
    minQuotaMb: MIN_QUOTA_BYTES / BYTES_PER_MB,
    maxQuotaGb: MAX_QUOTA_BYTES / BYTES_PER_GB,
    totalUsedBytes,
    totalEmails,
    accountsCount: topAccounts.length,
    accounts: topAccounts.map((acc) => ({
      address: acc._id,
      emailCount: acc.emailCount,
      ...buildQuotaStatus(acc.usedBytes, quotaBytes),
    })),
  };
}

/**
 * One-time startup backfill so legacy emails created before sizeBytes existed are counted accurately.
 */
async function backfillMissingEmailSizes() {
  const cursor = Email.find({
    $or: [{ sizeBytes: { $exists: false } }, { sizeBytes: null }, { sizeBytes: 0 }],
  })
    .select('subject text html attachments.size attachments.contentBase64')
    .lean()
    .cursor();

  let ops = [];
  let updated = 0;
  for await (const doc of cursor) {
    const sizeBytes = calculateEmailSizeBytes(doc);
    if (sizeBytes <= 0) continue;
    ops.push({
      updateOne: {
        filter: { _id: doc._id },
        update: { $set: { sizeBytes } },
      },
    });
    if (ops.length >= 200) {
      await Email.bulkWrite(ops);
      updated += ops.length;
      ops = [];
    }
  }
  if (ops.length > 0) {
    await Email.bulkWrite(ops);
    updated += ops.length;
  }
  if (updated > 0) {
    console.log(`[Storage] Backfilled sizeBytes for ${updated} existing email(s).`);
  }
}

/**
 * Sends Gmail-style storage warning emails (80%, 90%, 100% FULL) with duplicate protection
 * and automatic reset once the mailbox drops below 75%.
 */
async function maybeSendStorageAlert({ ownerAdminId, mailboxAddress }) {
  if (!ownerAdminId && !mailboxAddress) return { action: 'skipped', reason: 'missing_args' };
  const { getWorkspaceSubscriptionStatus } = require('./subscription.service');
  const sub = await getWorkspaceSubscriptionStatus(ownerAdminId, {
    includeUsage: true,
    mailboxAddress,
  });

  // No storage limit alerts during Super Admin unlimited or Admin 3-month free trial
  if (!sub || sub.status !== 'active' || !sub.quotaBytes || !sub.owner) {
    return { action: 'skipped', reason: sub?.status || 'no_active_plan' };
  }

  const user = sub.owner;
  const addr = String(user.email || mailboxAddress || '').trim().toLowerCase();
  const status = buildQuotaStatus(sub.usedBytes || 0, sub.quotaBytes);
  const rawPercent = (status.usedBytes / status.quotaBytes) * 100;
  const User = require('../auth/auth.model');

  const sent = user.storageAlertsSent || {};

  // Auto-reset flags when user frees space below 75% (hysteresis avoids flapping spam)
  if (rawPercent < ALERT_RESET_THRESHOLD_PCT) {
    if (sent.at80 || sent.at90 || sent.at100) {
      await User.updateOne(
        { _id: user._id },
        {
          $set: {
            'storageAlertsSent.at80': null,
            'storageAlertsSent.at90': null,
            'storageAlertsSent.at100': null,
          },
        }
      );
      return { action: 'reset', address: addr, percent: status.percentUsed };
    }
    return { action: 'none', address: addr, percent: status.percentUsed };
  }

  let tier = '';
  let levelPct = 0;
  if (rawPercent >= 100) {
    tier = 'at100';
    levelPct = 100;
  } else if (rawPercent >= 90) {
    tier = 'at90';
    levelPct = 90;
  } else if (rawPercent >= 80) {
    tier = 'at80';
    levelPct = 80;
  } else {
    return { action: 'none', address: addr, percent: status.percentUsed };
  }

  const now = new Date();
  const claimFilter = { _id: user._id };
  if (tier === 'at100') {
    const cutoff = new Date(now.getTime() - ALERT_100_REMINDER_MS);
    claimFilter.$or = [
      { 'storageAlertsSent.at100': null },
      { 'storageAlertsSent.at100': { $lt: cutoff } },
    ];
  } else {
    claimFilter[`storageAlertsSent.${tier}`] = null;
  }

  const claimSet = { [`storageAlertsSent.${tier}`]: now };
  if (tier === 'at90' && !sent.at80) claimSet['storageAlertsSent.at80'] = now;
  if (tier === 'at100') {
    if (!sent.at80) claimSet['storageAlertsSent.at80'] = now;
    if (!sent.at90) claimSet['storageAlertsSent.at90'] = now;
  }

  const claimed = await User.findOneAndUpdate(claimFilter, { $set: claimSet });
  if (!claimed) {
    return { action: 'already_sent', tier, address: addr };
  }

  const recovery = String(user.recoveryEmail || '').trim().toLowerCase();
  const rawRecipients =
    tier === 'at100'
      ? recovery
        ? [recovery]
        : []
      : [addr, ...(recovery ? [recovery] : [])];
  const toList = [...new Set(rawRecipients.filter((e) => e && e.includes('@')))];

  if (!toList.length) {
    await User.updateOne({ _id: user._id }, { $set: { [`storageAlertsSent.${tier}`]: null } }).catch(() => {});
    console.warn(`[StorageAlert] No deliverable recipient for ${addr} (${tier}) — recoveryEmail missing`);
    return { action: 'skipped', reason: 'no_recipient', tier };
  }

  const Domain = require('../domains/domain.model');
  const { sendDirectEmail } = require('../smtp/outbound.service');

  const userDomain = addr.split('@')[1] || '';
  let domainDoc = await Domain.findOne({ domain: env.primaryDomain });
  if (!domainDoc && userDomain) {
    domainDoc = await Domain.findOne({ domain: userDomain });
  }
  if (!domainDoc) {
    domainDoc = await Domain.findOne().sort({ createdAt: 1 });
  }
  const fromDomain = domainDoc?.domain || env.primaryDomain;
  const fromAddress = env.systemFromEmail || `cc@${fromDomain}`;
  const appUrl = String(env.clientUrl || 'http://localhost:3000').replace(/\/+$/, '');

  const usedLabel = formatStorageBytes(status.usedBytes);
  const quotaLabel = formatStorageBytes(status.quotaBytes);
  const safeName = escapeHtmlSafe(user.name || addr);
  const safeAddr = escapeHtmlSafe(addr);
  const safeAppUrl = escapeHtmlSafe(appUrl);

  const isFull = tier === 'at100';
  const accentColor = tier === 'at80' ? '#b06000' : '#c5221f';
  const bgColor = tier === 'at80' ? '#fef7e0' : '#fce8e6';
  const borderColor = tier === 'at80' ? '#fdd663' : '#f2b8b5';
  const subject = isFull
    ? `Action required: Your ${addr} mailbox storage is full`
    : `Storage warning: ${addr} is ${status.percentUsed}% full`;
  const headline = isFull
    ? 'Your mailbox is out of storage'
    : `Your mailbox is ${levelPct}%+ full`;
  const detailLine = isFull
    ? 'You cannot send or receive new emails until you permanently delete emails from Trash or remove large attachments.'
    : 'To avoid missing incoming emails, consider permanently deleting old emails or large attachments from Trash.';

  const text = [
    `Hi ${user.name || addr},`,
    '',
    `${headline} (${usedLabel} of ${quotaLabel} used — ${status.percentUsed}%).`,
    detailLine,
    '',
    `Open CC Mail Server to free up space: ${appUrl}`,
    '',
    '— CC Mail Server',
  ].join('\n');

  const html = `
    <div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#1f1f1f;background:#ffffff;border:1px solid #e0e3eb;border-radius:16px;">
      <div style="display:inline-block;padding:4px 12px;border-radius:999px;background:${bgColor};border:1px solid ${borderColor};color:${accentColor};font-size:12px;font-weight:700;margin-bottom:12px;">
        ${isFull ? '100% Full' : `${status.percentUsed}% Used`}
      </div>
      <h2 style="margin:0 0 10px;font-size:20px;color:#1f1f1f;">${headline}</h2>
      <p style="margin:0 0 12px;font-size:14px;line-height:1.5;">Hi <strong>${safeName}</strong>,</p>
      <p style="margin:0 0 14px;font-size:14px;line-height:1.5;">
        Your mailbox <strong>${safeAddr}</strong> has used <strong>${usedLabel}</strong> of <strong>${quotaLabel}</strong>.
        ${detailLine}
      </p>
      <div style="height:8px;width:100%;background:#e0e3eb;border-radius:999px;overflow:hidden;margin:0 0 20px;">
        <div style="height:100%;width:${Math.min(100, Math.max(5, status.percentUsed))}%;background:${accentColor};border-radius:999px;"></div>
      </div>
      <p style="margin:0 0 20px;">
        <a href="${safeAppUrl}" style="display:inline-block;padding:11px 24px;background:#0b57d0;color:#ffffff;text-decoration:none;border-radius:999px;font-size:14px;font-weight:600;">
          Manage Storage
        </a>
      </p>
      <p style="margin:0;font-size:12px;color:#5f6368;">
        Tip: Moving emails to Trash does not free up space — use <strong>Delete forever</strong> to reclaim storage immediately.
      </p>
    </div>
  `;

  try {
    const result = await sendDirectEmail({
      domainDoc,
      fromName: 'CC Mail Server',
      fromAddress,
      toList,
      subject,
      text,
      html,
    });
    if (result.deliveryStatus === 'failed') {
      await User.updateOne({ _id: user._id }, { $set: { [`storageAlertsSent.${tier}`]: null } });
      console.warn(`[StorageAlert] Delivery failed for ${addr} (${tier}): ${result.deliveryError}`);
      return { action: 'failed', tier, error: result.deliveryError };
    }
    console.log(`[StorageAlert] Sent ${tier} alert for ${addr} -> ${toList.join(', ')}`);
    return { action: 'sent', tier, toList, percent: status.percentUsed };
  } catch (err) {
    await User.updateOne({ _id: user._id }, { $set: { [`storageAlertsSent.${tier}`]: null } }).catch(() => {});
    console.warn(`[StorageAlert] Error sending ${tier} alert for ${addr}:`, err.message);
    return { action: 'failed', tier, error: err.message };
  }
}

/**
 * Non-blocking wrapper so SMTP/API calls never wait on alert emails.
 */
function triggerStorageAlertAsync({ ownerAdminId, mailboxAddress }) {
  if (!ownerAdminId || !mailboxAddress) return;
  setImmediate(() => {
    maybeSendStorageAlert({ ownerAdminId, mailboxAddress }).catch((err) => {
      console.warn('[StorageAlert] Async check error:', err.message);
    });
  });
}

module.exports = {
  BYTES_PER_MB,
  BYTES_PER_GB,
  MIN_QUOTA_BYTES,
  MAX_QUOTA_BYTES,
  DEFAULT_QUOTA_BYTES,
  formatStorageBytes,
  calculateEmailSizeBytes,
  buildQuotaStatus,
  getGlobalQuotaBytes,
  updateGlobalQuotaBytes,
  getMailboxUsedBytes,
  checkMailboxQuota,
  assertMailboxHasSpace,
  getMailboxStorageSummary,
  getSystemStorageOverview,
  backfillMissingEmailSizes,
  maybeSendStorageAlert,
  triggerStorageAlertAsync,
};
