const express = require('express');
const {
  getBillingPlans,
  getBillingTrialSettings,
  createHostedCheckout,
  getHostedCheckoutStatus,
  forceSyncMySubscription,
} = require('./closedCircuit.controller');
const { protect, requireAdmin } = require('../../utils/authMiddleware');

const router = express.Router();

router.use(protect);

router.get('/plans', requireAdmin, getBillingPlans);
router.get('/trial-settings', requireAdmin, getBillingTrialSettings);
router.post('/checkout-session', requireAdmin, createHostedCheckout);
router.get('/checkout-status', requireAdmin, getHostedCheckoutStatus);
router.post('/sync-status', requireAdmin, forceSyncMySubscription);

module.exports = router;
