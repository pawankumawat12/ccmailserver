const mongoose = require('mongoose');

const appPasswordSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    email: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
      index: true,
    },
    label: {
      type: String,
      required: true,
      trim: true,
      maxlength: 60,
    },
    prefix: {
      type: String,
      required: true,
      trim: true,
      maxlength: 8,
    },
    passwordHash: {
      type: String,
      required: true,
    },
    lastUsedAt: {
      type: Date,
      default: null,
    },
    isRevoked: {
      type: Boolean,
      default: false,
      index: true,
    },
    revokedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

appPasswordSchema.index({ userId: 1, isRevoked: 1, createdAt: -1 });
appPasswordSchema.index({ email: 1, isRevoked: 1 });

module.exports = mongoose.model('AppPassword', appPasswordSchema);
