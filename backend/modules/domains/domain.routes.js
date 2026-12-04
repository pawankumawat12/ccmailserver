const express = require('express');
const {
  listDomains,
  createDomain,
  updateDomain,
  rotateDkim,
  verifyDomainDns,
  deleteDomain,
  bulkDeleteDomains,
  createMailbox,
  updateMailbox,
  resetMailboxPassword,
  deleteMailbox,
} = require('./domain.controller');
const { protect, requireAdmin } = require('../../utils/authMiddleware');

const router = express.Router();

router.use(protect);
router.get('/', listDomains);

router.post('/', requireAdmin, createDomain);
router.post('/bulk-delete', requireAdmin, bulkDeleteDomains);
router.patch('/:id', requireAdmin, updateDomain);
router.post('/:id/rotate-dkim', requireAdmin, rotateDkim);
router.get('/:id/verify-dns', requireAdmin, verifyDomainDns);
router.delete('/:id', requireAdmin, deleteDomain);

router.post('/mailboxes', requireAdmin, createMailbox);
router.patch('/mailboxes/:mailboxId', requireAdmin, updateMailbox);
router.patch('/mailboxes/:mailboxId/password', requireAdmin, resetMailboxPassword);
router.delete('/mailboxes/:mailboxId', requireAdmin, deleteMailbox);

module.exports = router;
