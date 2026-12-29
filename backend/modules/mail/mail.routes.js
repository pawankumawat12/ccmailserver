const express = require('express');
const {
  getEmails,
  getEmailById,
  saveDraft,
  sendEmail,
  sendEmailWithAppPassword,
  updateEmail,
  deleteEmail,
  downloadAttachment,
  suggestRecipients,
  checkRecipient,
  getMyStorage,
  getStorageSettings,
  updateStorageSettings,
  listAdminSubscriptions,
  updateTrialSettings,
} = require('./mail.controller');
const {
  listActivePlans,
  listAllPlans,
  createPlan,
  updatePlan,
  deletePlan,
} = require('./storagePlan.controller');
const { protect, requireAdmin, requireSuperAdmin } = require('../../utils/authMiddleware');

const router = express.Router();
const largeMailJson = express.json({ limit: '32mb' });

// External project HTTP Send API (authenticated via App Password, no JWT needed)
router.post('/v1/send', largeMailJson, sendEmailWithAppPassword);

router.use(protect);
router.get('/', getEmails);
router.get('/storage', requireAdmin, getMyStorage);
router.get('/storage/settings', requireSuperAdmin, getStorageSettings);
router.patch('/storage/settings', requireSuperAdmin, updateStorageSettings);
router.get('/subscriptions/admins', requireSuperAdmin, listAdminSubscriptions);
router.patch('/subscriptions/settings', requireSuperAdmin, updateTrialSettings);
router.get('/plans', requireAdmin, listActivePlans);
router.get('/plans/admin', requireSuperAdmin, listAllPlans);
router.post('/plans', requireSuperAdmin, createPlan);
router.patch('/plans/:id', requireSuperAdmin, updatePlan);
router.delete('/plans/:id', requireSuperAdmin, deletePlan);
router.get('/recipients/suggest', suggestRecipients);
router.get('/recipients/check', checkRecipient);
router.post('/drafts', largeMailJson, saveDraft);
router.put('/drafts/:id', largeMailJson, saveDraft);
router.post('/send', largeMailJson, sendEmail);
router.get('/:id', getEmailById);
router.get('/:id/attachments/:attachmentId', downloadAttachment);
router.patch('/:id', updateEmail);
router.delete('/:id', deleteEmail);

module.exports = router;
