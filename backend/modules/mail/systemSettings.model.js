const mongoose = require('mongoose');
const env = require('../../config/env');

const INITIAL_DEFAULT_QUOTA_BYTES = Math.max(
  10 * 1024 * 1024,
  Math.round((Number(env.defaultMailboxQuotaGb) || 15) * 1024 * 1024 * 1024)
);

const systemSettingsSchema = new mongoose.Schema(
  {
    key: {
      type: String,
      default: 'global',
      unique: true,
      immutable: true,
    },
    defaultQuotaBytes: {
      type: Number,
      required: true,
      default: INITIAL_DEFAULT_QUOTA_BYTES,
      min: 10 * 1024 * 1024,
    },
    trialDurationMonths: {
      type: Number,
      required: true,
      default: Math.max(1, Math.min(36, Math.round(Number(env.defaultTrialMonths) || 3))),
      min: 1,
      max: 36,
    },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model('SystemSettings', systemSettingsSchema);
