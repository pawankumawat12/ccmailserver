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
} = require('./mail.controller');
const { protect } = require('../../utils/authMiddleware');

const router = express.Router();
const largeMailJson = express.json({ limit: '32mb' });

// External project HTTP Send API (authenticated via App Password, no JWT needed)
router.post('/v1/send', largeMailJson, sendEmailWithAppPassword);

router.use(protect);
router.get('/', getEmails);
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
