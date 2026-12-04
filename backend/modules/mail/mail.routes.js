const express = require('express');
const {
  getEmails,
  getEmailById,
  saveDraft,
  sendEmail,
  updateEmail,
  deleteEmail,
  downloadAttachment,
  suggestRecipients,
  checkRecipient,
} = require('./mail.controller');
const { protect } = require('../../utils/authMiddleware');

const router = express.Router();

router.use(protect);
router.get('/', getEmails);
router.get('/recipients/suggest', suggestRecipients);
router.get('/recipients/check', checkRecipient);
router.post('/drafts', saveDraft);
router.put('/drafts/:id', saveDraft);
router.post('/send', sendEmail);
router.get('/:id', getEmailById);
router.get('/:id/attachments/:attachmentId', downloadAttachment);
router.patch('/:id', updateEmail);
router.delete('/:id', deleteEmail);

module.exports = router;
