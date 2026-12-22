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
const { protect, requireAdmin, requireMailboxManager } = require('../../utils/authMiddleware');

const router = express.Router();

router.use(protect);
router.get('/', listDomains);

router.post('/', requireAdmin, createDomain);
router.post('/bulk-delete', requireAdmin, bulkDeleteDomains);
router.patch('/:id', requireAdmin, updateDomain);
router.post('/:id/rotate-dkim', requireAdmin, rotateDkim);
router.get('/:id/verify-dns', requireAdmin, verifyDomainDns);
router.delete('/:id', requireAdmin, deleteDomain);

router.post('/mailboxes', requireMailboxManager, createMailbox);
router.patch('/mailboxes/:mailboxId', requireMailboxManager, updateMailbox);
router.patch('/mailboxes/:mailboxId/password', requireMailboxManager, resetMailboxPassword);
router.delete('/mailboxes/:mailboxId', requireMailboxManager, deleteMailbox);

module.exports = router;
