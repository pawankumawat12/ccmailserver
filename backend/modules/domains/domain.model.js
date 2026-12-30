const mongoose = require('mongoose');

const domainSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true,
    },
    domain: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    mailHost: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
    },
    dkimSelector: {
      type: String,
      default: 'default',
      trim: true,
    },
    dkimPublicKey: {
      type: String,
      default: '',
    },
    encryptedDkimPrivateKey: {
      type: String,
      default: '',
    },
    catchAllEnabled: {
      type: Boolean,
      default: false,
    },
    lastDnsCheck: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
  },
  { timestamps: true }
);

domainSchema.index({ userId: 1, createdAt: 1 });
domainSchema.index({ userId: 1, createdBy: 1, createdAt: 1 });
domainSchema.index({ userId: 1, domain: 1 });

module.exports = mongoose.model('Domain', domainSchema);
