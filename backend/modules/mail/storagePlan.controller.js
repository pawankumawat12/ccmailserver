const mongoose = require('mongoose');
const StoragePlan = require('./storagePlan.model');
const User = require('../auth/auth.model');
const { BYTES_PER_GB } = require('./storageQuota.service');

const ALLOWED_CURRENCIES = new Set(['INR', 'USD']);

function serializePlan(doc) {
  return {
    id: doc._id,
    name: doc.name,
    description: doc.description || '',
    storageGb: doc.storageGb,
    storageBytes: doc.storageBytes,
    priceMonthly: doc.priceMonthly,
    priceYearly: doc.priceYearly ?? null,
    currency: doc.currency || 'INR',
    badge: doc.badge || '',
    features: Array.isArray(doc.features) ? doc.features : [],
    sortOrder: Number(doc.sortOrder) || 0,
    isActive: doc.isActive !== false,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

function normalizeFeatures(raw) {
  if (!raw) return [];
  const list = Array.isArray(raw)
    ? raw
    : String(raw)
        .split(/\r?\n/)
        .map((line) => line.trim());
  return list
    .map((item) => String(item || '').trim().slice(0, 120))
    .filter(Boolean)
    .slice(0, 15);
}

function parsePlanFields(body = {}, { partial = false } = {}) {
  const updates = {};

  if (!partial || body.name !== undefined) {
    const cleanName = String(body.name || '').trim();
    if (!cleanName || cleanName.length > 60) {
      return { error: 'Plan name is required (1 to 60 characters).' };
    }
    updates.name = cleanName;
    updates.nameLower = cleanName.toLowerCase();
  }

  if (body.description !== undefined) {
    const cleanDesc = String(body.description || '').trim();
    if (cleanDesc.length > 200) {
      return { error: 'Description must be 200 characters or fewer.' };
    }
    updates.description = cleanDesc;
  }

  if (!partial || body.storageGb !== undefined) {
    const storageGb = Number(body.storageGb);
    if (!Number.isFinite(storageGb) || storageGb < 0.1 || storageGb > 10000) {
      return { error: 'Storage must be between 0.1 GB and 10,000 GB.' };
    }
    const roundedGb = Number(storageGb.toFixed(2));
    updates.storageGb = roundedGb;
    updates.storageBytes = Math.round(roundedGb * BYTES_PER_GB);
  }

  if (!partial || body.priceMonthly !== undefined) {
    if (body.priceMonthly === '' || body.priceMonthly === null || body.priceMonthly === undefined) {
      return { error: 'Monthly price is required.' };
    }
    const priceMonthly = Number(body.priceMonthly);
    if (!Number.isFinite(priceMonthly) || priceMonthly < 0 || priceMonthly > 10000000) {
      return { error: 'Enter a valid monthly price (0 or greater).' };
    }
    updates.priceMonthly = Number(priceMonthly.toFixed(2));
  }

  if (body.priceYearly !== undefined) {
    if (body.priceYearly === null || body.priceYearly === '') {
      updates.priceYearly = null;
    } else {
      const priceYearly = Number(body.priceYearly);
      if (!Number.isFinite(priceYearly) || priceYearly < 0 || priceYearly > 100000000) {
        return { error: 'Enter a valid yearly price (0 or greater).' };
      }
      updates.priceYearly = Number(priceYearly.toFixed(2));
    }
  }

  if (body.currency !== undefined) {
    const curr = String(body.currency || 'INR').trim().toUpperCase();
    if (!ALLOWED_CURRENCIES.has(curr)) {
      return { error: 'Currency must be INR or USD.' };
    }
    updates.currency = curr;
  }

  if (body.badge !== undefined) {
    const cleanBadge = String(body.badge || '').trim();
    if (cleanBadge.length > 30) {
      return { error: 'Badge must be 30 characters or fewer.' };
    }
    updates.badge = cleanBadge;
  }

  if (body.features !== undefined) {
    updates.features = normalizeFeatures(body.features);
  }

  if (body.sortOrder !== undefined) {
    const order = Number(body.sortOrder);
    if (!Number.isFinite(order)) {
      return { error: 'Sort order must be a valid number.' };
    }
    updates.sortOrder = Math.round(order);
  }

  if (body.isActive !== undefined) {
    if (typeof body.isActive === 'boolean') {
      updates.isActive = body.isActive;
    } else if (typeof body.isActive === 'string') {
      const normalized = body.isActive.trim().toLowerCase();
      if (normalized === 'true') updates.isActive = true;
      else if (normalized === 'false') updates.isActive = false;
      else return { error: 'isActive must be true or false.' };
    } else {
      updates.isActive = Boolean(body.isActive);
    }
  }

  return { updates };
}

/**
 * Returns ONLY enabled plans for all logged-in users (show-only pricing view).
 */
async function listActivePlans(req, res, next) {
  try {
    const plans = await StoragePlan.find({ isActive: true })
      .sort({ sortOrder: 1, storageGb: 1, createdAt: 1 })
      .lean();
    return res.json({ plans: plans.map(serializePlan) });
  } catch (err) {
    next(err);
  }
}

/**
 * Returns ALL plans (active + disabled) for Super Admin management.
 */
async function listAllPlans(req, res, next) {
  try {
    const plans = await StoragePlan.find({})
      .sort({ sortOrder: 1, storageGb: 1, createdAt: 1 })
      .lean();
    return res.json({ plans: plans.map(serializePlan) });
  } catch (err) {
    next(err);
  }
}

async function createPlan(req, res, next) {
  try {
    const { updates, error } = parsePlanFields(req.body || {}, { partial: false });
    if (error) {
      return res.status(400).json({ message: error });
    }

    const dup = await StoragePlan.findOne({ nameLower: updates.nameLower }).select('_id');
    if (dup) {
      return res.status(409).json({ message: `A plan named "${updates.name}" already exists.` });
    }

    const created = await StoragePlan.create({
      ...updates,
      isActive: updates.isActive !== undefined ? updates.isActive : true,
      createdBy: req.user._id,
      updatedBy: req.user._id,
    });

    return res.status(201).json({
      plan: serializePlan(created),
      message: `Plan "${created.name}" created.`,
    });
  } catch (err) {
    if (err.code === 11000) {
      return res.status(409).json({ message: 'A plan with that name already exists.' });
    }
    next(err);
  }
}

async function updatePlan(req, res, next) {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ message: 'Invalid plan ID.' });
    }

    const plan = await StoragePlan.findById(id);
    if (!plan) {
      return res.status(404).json({ message: 'Storage plan not found.' });
    }

    const { updates, error } = parsePlanFields(req.body || {}, { partial: true });
    if (error) {
      return res.status(400).json({ message: error });
    }

    if (updates.nameLower && updates.nameLower !== plan.nameLower) {
      const dup = await StoragePlan.findOne({
        nameLower: updates.nameLower,
        _id: { $ne: plan._id },
      }).select('_id');
      if (dup) {
        return res.status(409).json({ message: `A plan named "${updates.name}" already exists.` });
      }
    }

    Object.assign(plan, updates, { updatedBy: req.user._id });
    await plan.save();

    return res.json({
      plan: serializePlan(plan),
      message: `Plan "${plan.name}" updated.`,
    });
  } catch (err) {
    if (err.code === 11000) {
      return res.status(409).json({ message: 'A plan with that name already exists.' });
    }
    next(err);
  }
}

async function deletePlan(req, res, next) {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ message: 'Invalid plan ID.' });
    }

    const activeSubscriber = await User.exists({
      role: 'admin',
      activePlanId: id,
      $or: [{ planExpiresAt: null }, { planExpiresAt: { $gt: new Date() } }],
    });
    if (activeSubscriber) {
      return res.status(409).json({
        message:
          'Cannot delete this plan while an Admin has an active subscription on it. Disable the plan instead so existing subscribers keep access.',
      });
    }

    const deleted = await StoragePlan.findByIdAndDelete(id);
    if (!deleted) {
      return res.status(404).json({ message: 'Storage plan not found.' });
    }

    return res.json({ message: `Plan "${deleted.name}" deleted.` });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  listActivePlans,
  listAllPlans,
  createPlan,
  updatePlan,
  deletePlan,
};
