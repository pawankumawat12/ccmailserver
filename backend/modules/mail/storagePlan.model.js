const mongoose = require('mongoose');

const storagePlanSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 60,
    },
    nameLower: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    description: {
      type: String,
      default: '',
      trim: true,
      maxlength: 200,
    },
    storageGb: {
      type: Number,
      required: true,
      min: 0.1,
      max: 10000,
    },
    storageBytes: {
      type: Number,
      required: true,
      min: 100 * 1024 * 1024,
    },
    priceMonthly: {
      type: Number,
      required: true,
      min: 0,
    },
    priceYearly: {
      type: Number,
      default: null,
      min: 0,
    },
    currency: {
      type: String,
      enum: ['INR', 'USD'],
      default: 'INR',
    },
    badge: {
      type: String,
      default: '',
      trim: true,
      maxlength: 30,
    },
    features: {
      type: [String],
      default: [],
    },
    sortOrder: {
      type: Number,
      default: 0,
    },
    isActive: {
      type: Boolean,
      default: true,
      index: true,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
  },
  { timestamps: true }
);

storagePlanSchema.index({ isActive: 1, sortOrder: 1, storageGb: 1 });

module.exports = mongoose.model('StoragePlan', storagePlanSchema);
