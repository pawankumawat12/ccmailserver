const crypto = require('crypto');
const env = require('../../config/env');
const StoragePlan = require('../mail/storagePlan.model');
const {
  getTrialDurationMonths,
  getSubscriptionForUser,
  getWorkspaceUsedBytesForAdmin,
} = require('../mail/subscription.service');
const {
  isConfigured,
  fetchActivePlans,
  fetchTrialSettings,
  syncAdminStatus,
  createCheckoutSession,
  fetchCheckoutStatus,
  verifyWebhookSignature,
  applyWebhookSubscriptionUpdate,
} = require('./closedCircuitBilling.service');

function resolveSafeOrigin(req) {
  const allowed = [env.clientUrl, ...(env.allowedOrigins || [])]
    .filter(Boolean)
    .map((v) => String(v).trim().replace(/\/+$/, ''))
    .filter(Boolean);

  const requested = String(req.body?.returnOrigin || req.headers?.origin || '')
    .trim()
    .replace(/\/+$/, '');

  if (requested) {
    if (allowed.includes(requested)) return requested;
    if (!env.isProduction && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(requested)) {
      return requested;
    }
  }

  return (allowed[0] || 'http://localhost:3000').replace(/\/+$/, '');
}

function serializeSub(sub) {
  if (!sub) return null;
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

/**
 * Returns active storage plans (prefers Closed Circuit API, falls back to local DB if unconfigured).
 */
async function getBillingPlans(req, res, next) {
  try {
    const force = req.query.refresh === '1';
    if (isConfigured()) {
      try {
        const [plansRes, trialRes] = await Promise.all([
          fetchActivePlans({ force }),
          fetchTrialSettings({ force }).catch(() => null),
        ]);
        if (plansRes?.plans) {
          return res.json({
            configured: true,
            source: 'closedcircuit',
            manageUrl: `${env.closedCircuitBillingUrl}/admin/mailserver-billing`,
            trialDurationMonths:
              trialRes?.trialDurationMonths ?? (await getTrialDurationMonths()),
            plans: plansRes.plans,
          });
        }
      } catch (err) {
        console.warn('[CC Billing] Failed to fetch plans from Closed Circuit:', err.message);
      }
    }

    const [localPlans, trialDurationMonths] = await Promise.all([
      StoragePlan.find({ isActive: true })
        .sort({ sortOrder: 1, storageGb: 1, createdAt: 1 })
        .lean(),
      getTrialDurationMonths(),
    ]);

    return res.json({
      configured: isConfigured(),
      source: 'local_fallback',
      manageUrl: `${env.closedCircuitBillingUrl}/admin/mailserver-billing`,
      trialDurationMonths,
      plans: localPlans.map((p) => ({
        id: String(p._id),
        name: p.name,
        description: p.description || '',
        storageGb: p.storageGb,
        storageBytes: p.storageBytes,
        priceMonthly: p.priceMonthly,
        priceYearly: p.priceYearly ?? null,
        currency: p.currency || 'INR',
        badge: p.badge || '',
        features: Array.isArray(p.features) ? p.features : [],
        sortOrder: Number(p.sortOrder) || 0,
        isActive: p.isActive !== false,
      })),
    });
  } catch (err) {
    next(err);
  }
}

async function getBillingTrialSettings(req, res, next) {
  try {
    if (isConfigured()) {
      try {
        const remote = await fetchTrialSettings({ force: req.query.refresh === '1' });
        if (remote?.trialDurationMonths) {
          return res.json({
            configured: true,
            source: 'closedcircuit',
            trialDurationMonths: remote.trialDurationMonths,
          });
        }
      } catch (err) {
        console.warn('[CC Billing] Trial settings fetch failed:', err.message);
      }
    }
    const trialDurationMonths = await getTrialDurationMonths();
    return res.json({
      configured: isConfigured(),
      source: 'local_fallback',
      trialDurationMonths,
    });
  } catch (err) {
    next(err);
  }
}

/**
 * Initiates a hosted checkout session on Closed Circuit (`closedcircuit.in/pay?token=ms_...`).
 */
async function createHostedCheckout(req, res, next) {
  try {
    if (req.user.role !== 'admin') {
      return res.status(403).json({ message: 'Only Admin accounts can purchase storage plans.' });
    }
    if (!isConfigured()) {
      return res.status(503).json({
        message: 'Closed Circuit billing service is not configured yet (set BILLING_SERVICE_SECRET in backend .env).',
      });
    }

    const planId = String(req.body?.planId || '').trim();
    if (!planId) {
      return res.status(400).json({ message: 'planId is required.' });
    }
    const billingCycle =
      String(req.body?.billingCycle || 'monthly').toLowerCase() === 'yearly' ? 'yearly' : 'monthly';

    const origin = resolveSafeOrigin(req);
    const returnUrl = `${origin}/billing/success`;
    const orderId = `ms_ord_${crypto.randomBytes(4).toString('hex')}`;

    const ccRes = await createCheckoutSession({
      adminUser: req.user,
      planId,
      billingCycle,
      returnUrl,
      domain: origin,
      orderId,
      expiresInMinutes: 30,
    });

    const data = ccRes?.data || ccRes || {};
    const redirectUrl = data.redirectUrl || data.payUrl || ccRes?.redirectUrl || ccRes?.payUrl || '';
    const instantActivated = Boolean(ccRes?.instantActivated || data.instantActivated);

    if (instantActivated) {
      const usage = await getWorkspaceUsedBytesForAdmin(req.user);
      await syncAdminStatus(req.user, { usedStorageBytes: usage.usedBytes, force: true }).catch(
        () => {}
      );
    }

    return res.status(201).json({
      success: true,
      instantActivated,
      redirectUrl,
      payUrl: redirectUrl,
      reference_id: data.reference_id || ccRes?.reference_id || '',
      order_id: orderId,
      amount: data.amount,
      currency: data.currency,
      planName: data.planName,
      billingCycle,
    });
  } catch (err) {
    next(err);
  }
}

/**
 * Verifies checkout status via Closed Circuit (fallback when webhook is delayed or on localhost)
 * and force-syncs the Admin's live subscription state immediately.
 */
async function getHostedCheckoutStatus(req, res, next) {
  try {
    if (req.user.role !== 'admin') {
      return res.status(403).json({ message: 'Admin access required.' });
    }
    if (!isConfigured()) {
      return res.status(503).json({ message: 'Closed Circuit billing service is not configured.' });
    }

    const referenceId = String(req.query?.reference_id || req.query?.referenceId || '').trim();
    if (!referenceId) {
      return res.status(400).json({ message: 'reference_id is required.' });
    }

    const ccRes = await fetchCheckoutStatus({
      referenceId,
      paymentId: String(req.query?.payment_id || ''),
      paymentLinkId: String(req.query?.payment_link_id || ''),
      status: String(req.query?.status || ''),
    });

    const usage = await getWorkspaceUsedBytesForAdmin(req.user);
    await syncAdminStatus(req.user, { usedStorageBytes: usage.usedBytes, force: true }).catch(
      () => {}
    );
    const sub = await getSubscriptionForUser(req.user, { includeUsage: true });

    return res.json({
      success: true,
      data: ccRes?.data || ccRes,
      subscription: serializeSub(sub),
    });
  } catch (err) {
    next(err);
  }
}

async function forceSyncMySubscription(req, res, next) {
  try {
    if (req.user.role !== 'admin') {
      return res.status(403).json({ message: 'Admin access required.' });
    }
    if (isConfigured()) {
      const usage = await getWorkspaceUsedBytesForAdmin(req.user);
      await syncAdminStatus(req.user, { usedStorageBytes: usage.usedBytes, force: true }).catch(
        (err) => console.warn('[CC Billing] Force sync warning:', err.message)
      );
    }
    const sub = await getSubscriptionForUser(req.user, { includeUsage: true });
    return res.json({ subscription: serializeSub(sub) });
  } catch (err) {
    next(err);
  }
}

/**
 * Signed Webhook Receiver from Closed Circuit (`POST /api/webhooks/razorpay`).
 * Verifies HMAC-SHA256 using BILLING_SERVICE_SECRET over raw JSON body.
 */
async function handleClosedCircuitWebhook(req, res) {
  try {
    const signature = req.headers['x-signature'] || req.headers['x-razorpay-signature'] || '';
    const rawBody = req.rawBody !== undefined ? req.rawBody : JSON.stringify(req.body || {});
    const check = verifyWebhookSignature(rawBody, signature);
    if (!check.ok) {
      return res.status(check.status || 400).json({ message: check.error || 'Webhook rejected.' });
    }

    const body = req.body || {};
    if (body.event === 'mailserver.subscription.updated' || body.project === 'mailserver') {
      await applyWebhookSubscriptionUpdate(body);
      return res.json({ status: 'ok', updated: true });
    }

    return res.json({ status: 'ok', ignored: true });
  } catch (err) {
    console.error('[CC Billing Webhook] Error:', err.message);
    return res.status(err.status || 500).json({ message: err.message || 'Webhook processing failed.' });
  }
}

module.exports = {
  getBillingPlans,
  getBillingTrialSettings,
  createHostedCheckout,
  getHostedCheckoutStatus,
  forceSyncMySubscription,
  handleClosedCircuitWebhook,
};
