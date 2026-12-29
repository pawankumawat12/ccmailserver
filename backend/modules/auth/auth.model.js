const mongoose = require('mongoose');
const bcrypt = require('bcrypt');
const env = require('../../config/env');

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 80,
    },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    password: {
      type: String,
      required: true,
      minlength: 6,
    },
    role: {
      type: String,
      enum: ['super_admin', 'admin', 'hrm', 'user'],
      default: 'user',
      index: true,
    },
    adminUserId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true,
    },
    mailboxAddress: {
      type: String,
      lowercase: true,
      trim: true,
      default: '',
    },
    recoveryEmail: {
      type: String,
      lowercase: true,
      trim: true,
      default: '',
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    mustChangePassword: {
      type: Boolean,
      default: false,
    },
    tokenVersion: {
      type: Number,
      default: 0,
    },
    catchAllDomains: {
      type: [String],
      default: () => [env.mailDomain],
    },
    theme: {
      type: String,
      trim: true,
      maxlength: 40,
      default: 'default',
    },
    storageAlertsSent: {
      at80: { type: Date, default: null },
      at90: { type: Date, default: null },
      at100: { type: Date, default: null },
    },
    firstLoginAt: {
      type: Date,
      default: null,
    },
    trialEndsAt: {
      type: Date,
      default: null,
    },
    activePlanId: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    activePlanName: {
      type: String,
      default: '',
      trim: true,
    },
    activePlanStorageBytes: {
      type: Number,
      default: 0,
    },
    billingCycle: {
      type: String,
      default: '',
      trim: true,
    },
    billingStatus: {
      type: String,
      default: '',
      trim: true,
    },
    billingLocked: {
      type: Boolean,
      default: false,
    },
    billingLockReason: {
      type: String,
      default: '',
      trim: true,
    },
    billingLastRefId: {
      type: String,
      default: '',
      trim: true,
    },
    billingLastSyncedAt: {
      type: Date,
      default: null,
    },
    planStartedAt: {
      type: Date,
      default: null,
    },
    planExpiresAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

userSchema.pre('save', async function hashPassword() {
  if (!this.isModified('password')) return;
  this.password = await bcrypt.hash(this.password, 10);
});

userSchema.methods.comparePassword = function comparePassword(candidate) {
  return bcrypt.compare(candidate, this.password);
};

module.exports = mongoose.model('User', userSchema);
