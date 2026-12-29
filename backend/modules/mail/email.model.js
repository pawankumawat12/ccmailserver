const mongoose = require('mongoose');

const addressSchema = new mongoose.Schema(
  {
    name: { type: String, default: '' },
    address: { type: String, lowercase: true, trim: true, default: '' },
  },
  { _id: false }
);

const attachmentSchema = new mongoose.Schema(
  {
    filename: { type: String, default: 'attachment' },
    contentType: { type: String, default: 'application/octet-stream' },
    size: { type: Number, default: 0 },
    storageProvider: { type: String, enum: ['local', 'spaces', 'mongo'], default: 'local' },
    storageKey: { type: String, default: '' },
    storagePath: { type: String, default: '' },
    contentBase64: { type: String, default: '' },
    cid: { type: String, default: '' },
    isInline: { type: Boolean, default: false },
  },
  { _id: true }
);

const emailSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    domain: {
      type: String,
      lowercase: true,
      trim: true,
      default: 'local.test',
      index: true,
    },
    mailboxAddress: {
      type: String,
      lowercase: true,
      trim: true,
      default: '',
      index: true,
    },
    messageId: { type: String, trim: true, default: '', index: true },
    inReplyTo: { type: String, trim: true, default: '' },
    from: { type: addressSchema, default: () => ({ name: '', address: '' }) },
    to: { type: [addressSchema], default: [] },
    cc: { type: [addressSchema], default: [] },
    subject: { type: String, default: '(No Subject)' },
    snippet: { type: String, default: '' },
    text: { type: String, default: '' },
    html: { type: String, default: '' },
    attachments: { type: [attachmentSchema], default: [] },
    sizeBytes: { type: Number, default: 0, index: true },
    folder: {
      type: String,
      enum: ['inbox', 'sent', 'drafts', 'trash'],
      default: 'inbox',
      index: true,
    },
    deliveryStatus: {
      type: String,
      enum: ['received', 'local', 'queued', 'delivered', 'failed', 'draft'],
      default: 'received',
    },
    deliveryError: { type: String, default: '' },
    isRead: { type: Boolean, default: false, index: true },
    isStarred: { type: Boolean, default: false, index: true },
    date: { type: Date, default: Date.now, index: true },
  },
  { timestamps: true }
);

emailSchema.index({ userId: 1, folder: 1, date: -1 });
emailSchema.index({ userId: 1, domain: 1, folder: 1, date: -1 });
emailSchema.index({ userId: 1, mailboxAddress: 1, folder: 1, date: -1 });
emailSchema.index({ subject: 'text', text: 'text', 'from.address': 'text', 'from.name': 'text' });

module.exports = mongoose.model('Email', emailSchema);
