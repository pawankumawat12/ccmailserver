const mongoose = require('mongoose');

const mailboxSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    memberUserId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true,
    },
    domainId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Domain',
      required: true,
      index: true,
    },
    domain: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
      index: true,
    },
    address: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    displayName: {
      type: String,
      default: '',
      trim: true,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
  },
  { timestamps: true }
);

mailboxSchema.index({ userId: 1, domainId: 1, createdAt: 1 });
mailboxSchema.index({ userId: 1, createdBy: 1, domainId: 1, createdAt: 1 });
mailboxSchema.index({ userId: 1, isActive: 1, address: 1 });
mailboxSchema.index({ userId: 1, memberUserId: 1 });

module.exports = mongoose.model('Mailbox', mailboxSchema);
