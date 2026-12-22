const mongoose = require('mongoose');
const AppPassword = require('./appPassword.model');
const {
  MAX_ACTIVE_APP_PASSWORDS,
  generateAppPasswordPlain,
  hashAppPassword,
  getOwnAddressForUser,
} = require('./appPassword.service');
const env = require('../../config/env');

function serializeAppPassword(doc) {
  return {
    id: doc._id,
    email: doc.email,
    label: doc.label,
    prefix: doc.prefix,
    masked: `${doc.prefix} •••• •••• ••••`,
    lastUsedAt: doc.lastUsedAt || null,
    createdAt: doc.createdAt,
  };
}

async function listAppPasswords(req, res, next) {
  try {
    const email = getOwnAddressForUser(req.user);
    if (!email) {
      return res.status(400).json({ message: 'Your account does not have an assigned email address.' });
    }

    const items = await AppPassword.find({
      userId: req.user._id,
      email,
      isRevoked: false,
    })
      .sort({ createdAt: -1 })
      .lean();

    const smtpHost = env.smtpSharedMxHost || env.smtpHeloHost || `mail.${env.primaryDomain}`;
    return res.json({
      appPasswords: items.map(serializeAppPassword),
      limit: MAX_ACTIVE_APP_PASSWORDS,
      connection: {
        email,
        smtpHost,
        smtpPort: env.smtpSubmissionPort,
        httpSendPath: '/api/mail/v1/send',
        maxPerHour: env.appPasswordMaxPerHour,
      },
    });
  } catch (err) {
    next(err);
  }
}

async function createAppPassword(req, res, next) {
  try {
    const email = getOwnAddressForUser(req.user);
    if (!email) {
      return res.status(400).json({ message: 'Your account does not have an assigned email address.' });
    }

    const label = String(req.body?.label || '').trim();
    if (!label || label.length > 60) {
      return res.status(400).json({ message: 'App name / label is required (max 60 characters).' });
    }

    const activeCount = await AppPassword.countDocuments({
      userId: req.user._id,
      email,
      isRevoked: false,
    });
    if (activeCount >= MAX_ACTIVE_APP_PASSWORDS) {
      return res.status(400).json({
        message: `Maximum ${MAX_ACTIVE_APP_PASSWORDS} active app passwords allowed. Revoke an unused one first.`,
      });
    }

    const { raw, formatted, prefix } = generateAppPasswordPlain();
    const passwordHash = await hashAppPassword(raw);

    const record = await AppPassword.create({
      userId: req.user._id,
      email,
      label,
      prefix,
      passwordHash,
      isRevoked: false,
    });

    return res.status(201).json({
      appPassword: serializeAppPassword(record),
      secret: formatted,
      message: `App password created for "${label}". Copy it now — it will not be shown again.`,
    });
  } catch (err) {
    next(err);
  }
}

async function revokeAppPassword(req, res, next) {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ message: 'Invalid app password ID' });
    }

    const updated = await AppPassword.findOneAndUpdate(
      { _id: id, userId: req.user._id, isRevoked: false },
      { $set: { isRevoked: true, revokedAt: new Date() } },
      { new: true }
    );
    if (!updated) {
      return res.status(404).json({ message: 'App password not found' });
    }

    return res.json({ message: `App password "${updated.label}" revoked` });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  listAppPasswords,
  createAppPassword,
  revokeAppPassword,
};
