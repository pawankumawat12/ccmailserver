const mongoose = require('mongoose');
const Email = require('./email.model');
const Domain = require('../domains/domain.model');
const Mailbox = require('../domains/mailbox.model');
const User = require('../auth/auth.model');
const {
  canManageMailboxes,
  getWorkspaceOwnerId,
} = require('../../utils/authMiddleware');
const {
  checkAppPasswordRateLimit,
  verifyAppPasswordCredentials,
} = require('../auth/appPassword.service');
const env = require('../../config/env');
const { buildSnippet } = require('./mail.helpers');
const {
  formatBytes,
  INLINE_IMAGE_TYPES,
  saveAttachmentBuffer,
  readAttachmentBuffer,
  deleteAttachmentFile,
  deleteUnreferencedAttachmentFiles,
  parseBase64AttachmentInput,
  buildNodemailerAttachments,
} = require('./attachment.storage');
const {
  sendDirectEmail,
  classifyRecipient,
  scheduleExternalRetry,
} = require('../smtp/outbound.service');
const {
  BYTES_PER_MB,
  BYTES_PER_GB,
  calculateEmailSizeBytes,
  buildQuotaStatus,
  getGlobalQuotaBytes,
  updateGlobalQuotaBytes,
  getMailboxUsedBytes,
  assertMailboxHasSpace,
  getMailboxStorageSummary,
  getSystemStorageOverview,
  triggerStorageAlertAsync,
} = require('./storageQuota.service');
const {
  getSubscriptionForUser,
  getBillingMailboxBreakdown,
  getAllAdminSubscriptions,
  updateTrialDurationMonths,
} = require('./subscription.service');

function stripHeaderLineBreaks(value) {
  return String(value || '').replace(/[\r\n]+/g, ' ').trim();
}

function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeDownloadFilename(name) {
  return (
    String(name || 'attachment')
      .replace(/[/\\?%*:|"<>]/g, '_')
      .replace(/[\r\n]/g, '')
      .trim() || 'attachment'
  );
}

function getOwnMailboxAddress(user) {
  if (!user) return '';
  return String((canManageMailboxes(user.role) ? user.email : user.mailboxAddress) || '')
    .trim()
    .toLowerCase();
}

/**
 * Builds strict per-account MongoDB filter scope: every user (Super Admin, Admin, or User)
 * can access only emails belonging to their own email address.
 */
async function buildEmailScope(user, extra = {}) {
  const ownerAdminId = getWorkspaceOwnerId(user);
  const ownAddress = getOwnMailboxAddress(user);
  if (!ownerAdminId || !ownAddress) {
    return { _id: null };
  }

  return {
    userId: ownerAdminId,
    mailboxAddress: ownAddress,
    ...extra,
  };
}

function sanitizeEmailAttachmentsForClient(emailObj) {
  if (!emailObj) return emailObj;
  const plain = typeof emailObj.toObject === 'function' ? emailObj.toObject() : { ...emailObj };
  if (Array.isArray(plain.attachments)) {
    plain.attachments = plain.attachments.map((att) => ({
      _id: att._id,
      filename: att.filename,
      contentType: att.contentType,
      size: att.size,
      cid: att.cid || '',
      isInline: Boolean(att.isInline),
    }));
  }
  return plain;
}

/**
 * Validates and persists new base64 attachments from the request while preserving kept draft attachments.
 */
async function prepareEmailAttachments({
  existingDraft = null,
  keepAttachmentIds = null,
  incomingAttachments = [],
}) {
  const existingList = Array.isArray(existingDraft?.attachments) ? existingDraft.attachments : [];
  const keepSet =
    Array.isArray(keepAttachmentIds)
      ? new Set(keepAttachmentIds.map((id) => String(id || '').trim()).filter(Boolean))
      : null;

  const keptAttachments = [];
  const removedStorageRefs = [];

  for (const att of existingList) {
    if (!keepSet || keepSet.has(String(att._id))) {
      keptAttachments.push(typeof att.toObject === 'function' ? att.toObject() : { ...att });
    } else if (att.storageKey || att.storagePath) {
      removedStorageRefs.push({
        storageKey: att.storageKey || '',
        storagePath: att.storagePath || '',
      });
    }
  }

  const rawNewList = Array.isArray(incomingAttachments) ? incomingAttachments : [];
  if (keptAttachments.length + rawNewList.length > env.maxAttachmentsPerEmail) {
    const err = new Error(
      `Maximum ${env.maxAttachmentsPerEmail} attachments allowed per email.`
    );
    err.status = 400;
    throw err;
  }

  let runningTotalBytes = keptAttachments.reduce((sum, a) => sum + (Number(a.size) || 0), 0);
  const parsedNew = [];

  // Validate all incoming files BEFORE writing any file to disk
  for (const rawItem of rawNewList) {
    const parsed = parseBase64AttachmentInput(rawItem);
    runningTotalBytes += parsed.buffer.length;
    if (runningTotalBytes > env.maxAttachmentTotalBytes) {
      const err = new Error(
        `Total attachment size exceeds the ${formatBytes(env.maxAttachmentTotalBytes)} limit.`
      );
      err.status = 413;
      throw err;
    }
    parsedNew.push(parsed);
  }

  const savedNew = [];
  try {
    for (const parsed of parsedNew) {
      const saved = await saveAttachmentBuffer({
        buffer: parsed.buffer,
        filename: parsed.filename,
        contentType: parsed.contentType,
        cid: parsed.cid,
        isInline: parsed.isInline,
        strictValidation: true,
      });
      savedNew.push(saved);
    }
  } catch (err) {
    // Roll back any files saved earlier in this request
    await Promise.allSettled(
      savedNew.map((a) =>
        deleteAttachmentFile({ storageKey: a.storageKey || '', storagePath: a.storagePath || '' })
      )
    );
    throw err;
  }

  return {
    attachments: [...keptAttachments, ...savedNew],
    savedNewStoragePaths: savedNew
      .filter((a) => a.storageKey || a.storagePath)
      .map((a) => ({ storageKey: a.storageKey || '', storagePath: a.storagePath || '' })),
    removedStoragePaths: removedStorageRefs,
  };
}

/**
 * Lists emails belonging exclusively to the authenticated user's own email address.
 */
async function getEmails(req, res, next) {
  try {
    const folder = typeof req.query.folder === 'string' ? req.query.folder : 'inbox';
    const search = typeof req.query.search === 'string' ? req.query.search : '';
    const unreadOnly = req.query.unreadOnly === 'true';
    const starredOnly = req.query.starredOnly === 'true';
    const page = req.query.page || 1;
    const limit = req.query.limit || 40;

    const filter = await buildEmailScope(req.user);

    if (starredOnly) {
      filter.isStarred = true;
      filter.folder = { $ne: 'trash' };
    } else if (['inbox', 'sent', 'drafts', 'trash'].includes(folder)) {
      filter.folder = folder;
    }

    if (unreadOnly) filter.isRead = false;

    if (search.trim()) {
      const regex = new RegExp(search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [
        { subject: regex },
        { snippet: regex },
        { 'from.address': regex },
        { 'from.name': regex },
        { 'to.address': regex },
        { 'cc.address': regex },
        { mailboxAddress: regex },
      ];
    }

    const pageNum = Math.max(1, Number(page) || 1);
    const limitNum = Math.min(100, Math.max(1, Number(limit) || 40));
    const skip = (pageNum - 1) * limitNum;

    const baseScope = await buildEmailScope(req.user);

    const [
      emails,
      total,
      unreadInboxCount,
      starredTotal,
      sentTotal,
      draftsTotal,
      trashTotal,
      domainBuckets,
      mailboxBuckets,
      workspaceSub,
    ] = await Promise.all([
      Email.find(filter)
        .select('-html -text -attachments.contentBase64 -attachments.storagePath -attachments.storageKey')
        .sort({ date: -1, createdAt: -1 })
        .skip(skip)
        .limit(limitNum)
        .lean(),
      Email.countDocuments(filter),
      Email.countDocuments({ ...baseScope, folder: 'inbox', isRead: false }),
      Email.countDocuments({ ...baseScope, isStarred: true, folder: { $ne: 'trash' } }),
      Email.countDocuments({ ...baseScope, folder: 'sent' }),
      Email.countDocuments({ ...baseScope, folder: 'drafts' }),
      Email.countDocuments({ ...baseScope, folder: 'trash' }),
      Email.aggregate([
        { $match: { ...baseScope, folder: 'inbox', domain: { $ne: '' } } },
        {
          $group: {
            _id: '$domain',
            total: { $sum: 1 },
            unread: { $sum: { $cond: ['$isRead', 0, 1] } },
          },
        },
        { $sort: { total: -1 } },
        { $limit: 50 },
      ]),
      Email.aggregate([
        { $match: { ...baseScope, folder: 'inbox', mailboxAddress: { $ne: '' } } },
        {
          $group: {
            _id: '$mailboxAddress',
            total: { $sum: 1 },
            unread: { $sum: { $cond: ['$isRead', 0, 1] } },
          },
        },
        { $sort: { total: -1 } },
        { $limit: 40 },
      ]),
      req.user.role === 'admin' || req.user.role === 'super_admin'
        ? getSubscriptionForUser(req.user, { includeUsage: true })
        : Promise.resolve(null),
    ]);

    const normalized = emails.map((item) => ({
      ...item,
      hasAttachments:
        Array.isArray(item.attachments) && item.attachments.some((a) => !a?.isInline),
    }));

    const clientSubscription = workspaceSub
      ? {
          status: workspaceSub.status,
          isBlocked: Boolean(workspaceSub.isBlocked),
          isUnlimited: Boolean(workspaceSub.isUnlimited),
          trialEndsAt: workspaceSub.trialEndsAt || null,
          trialDaysLeft: workspaceSub.trialDaysLeft ?? null,
          plan: workspaceSub.plan || null,
          planStartedAt: workspaceSub.planStartedAt || null,
          planExpiresAt: workspaceSub.planExpiresAt || null,
          quotaBytes: workspaceSub.quotaBytes || 0,
          usedBytes: workspaceSub.usedBytes || 0,
          emailCount: workspaceSub.emailCount || 0,
          percentUsed: workspaceSub.percentUsed || 0,
          isWarning: Boolean(workspaceSub.isWarning),
          isCritical: Boolean(workspaceSub.isCritical),
          isFull: Boolean(workspaceSub.isFull),
        }
      : null;

    return res.json({
      emails: normalized,
      pagination: { page: pageNum, limit: limitNum, total, pages: Math.ceil(total / limitNum) },
      subscription: clientSubscription,
      stats: {
        unreadInboxCount,
        starredTotal,
        sentTotal,
        draftsTotal,
        trashTotal,
        domains: domainBuckets.map((d) => ({ domain: d._id, total: d.total, unread: d.unread })),
        mailboxes: mailboxBuckets.map((m) => ({
          address: m._id,
          total: m.total,
          unread: m.unread,
        })),
      },
    });
  } catch (err) {
    next(err);
  }
}

async function getEmailById(req, res, next) {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: 'Invalid email ID' });
    }

    const email = await Email.findOne(await buildEmailScope(req.user, { _id: req.params.id }));
    if (!email) {
      return res.status(404).json({ message: 'Email not found' });
    }

    if (!email.isRead) {
      email.isRead = true;
      await email.save();
    }

    return res.json({ email: sanitizeEmailAttachmentsForClient(email) });
  } catch (err) {
    next(err);
  }
}

async function resolveSenderContext(reqUser, requestedFromAddress = '') {
  const isPrivilegedAccount = canManageMailboxes(reqUser.role);
  const ownerAdminId = getWorkspaceOwnerId(reqUser);
  const ownAddress = getOwnMailboxAddress(reqUser);

  if (!ownAddress) {
    const err = new Error('Your account does not have an assigned email address.');
    err.status = 400;
    throw err;
  }

  const requested = stripHeaderLineBreaks(requestedFromAddress).toLowerCase();
  if (requested && requested !== ownAddress) {
    const err = new Error('You can only send emails from your own email address.');
    err.status = 403;
    throw err;
  }

  const senderEmail = ownAddress;

  const matchedMailbox = await Mailbox.findOne({
    userId: ownerAdminId,
    address: senderEmail,
    isActive: true,
  });
  const isAdminAccountFallback = !matchedMailbox && isPrivilegedAccount;

  if (!matchedMailbox && !isAdminAccountFallback) {
    const err = new Error(`Mailbox "${senderEmail}" does not exist or is inactive.`);
    err.status = 403;
    throw err;
  }

  let ownedDomain = null;
  if (matchedMailbox) {
    ownedDomain = await Domain.findOne({
      _id: matchedMailbox.domainId,
      userId: ownerAdminId,
    });
    if (!ownedDomain) {
      const err = new Error('Sender domain not found');
      err.status = 404;
      throw err;
    }
  } else {
    const senderDomain = senderEmail.split('@')[1] || '';
    ownedDomain = senderDomain
      ? await Domain.findOne({ domain: senderDomain, userId: ownerAdminId })
      : null;
  }

  const senderDomainName = ownedDomain?.domain || senderEmail.split('@')[1] || 'local.test';
  const senderName = stripHeaderLineBreaks(
    matchedMailbox?.displayName || reqUser.name || senderEmail.split('@')[0]
  );

  return {
    ownerAdminId,
    senderEmail,
    senderDomainName,
    senderName,
    ownedDomain,
  };
}

function parseAddressCsv(raw) {
  const clean = stripHeaderLineBreaks(raw);
  if (!clean) return [];
  return clean
    .split(/[,;]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

async function saveDraft(req, res, next) {
  try {
    const {
      draftId: bodyDraftId,
      fromAddress,
      to = '',
      cc = '',
      subject = '',
      text = '',
      html = '',
      inReplyTo = '',
      attachments: incomingAttachments = [],
      keepAttachmentIds = null,
    } = req.body || {};
    const targetDraftId = req.params.id || bodyDraftId || '';

    const toList = parseAddressCsv(to);
    const ccList = parseAddressCsv(cc);
    const cleanSubject = stripHeaderLineBreaks(subject);
    const cleanReplyTo = stripHeaderLineBreaks(inReplyTo);
    const bodyText = String(text || '');
    const bodyHtml = typeof html === 'string' ? html : '';

    let existingDraft = null;
    if (targetDraftId && mongoose.isValidObjectId(targetDraftId)) {
      const scope = await buildEmailScope(req.user, {
        _id: targetDraftId,
        folder: 'drafts',
      });
      existingDraft = await Email.findOne(scope);
    }

    const hasIncomingFiles = Array.isArray(incomingAttachments) && incomingAttachments.length > 0;
    const hasKeptFiles =
      Array.isArray(keepAttachmentIds)
        ? keepAttachmentIds.length > 0
        : Boolean(existingDraft?.attachments?.length);

    if (
      toList.length === 0 &&
      ccList.length === 0 &&
      !cleanSubject &&
      !bodyText.trim() &&
      !bodyHtml.trim() &&
      !hasIncomingFiles &&
      !hasKeptFiles
    ) {
      return res.status(400).json({ message: 'Draft cannot be completely empty' });
    }

    const { ownerAdminId, senderEmail, senderDomainName, senderName } =
      await resolveSenderContext(req.user, fromAddress);

    const { attachments, savedNewStoragePaths, removedStoragePaths } =
      await prepareEmailAttachments({
        existingDraft,
        keepAttachmentIds,
        incomingAttachments,
      });

    const sizeBytes = calculateEmailSizeBytes({
      subject: cleanSubject,
      text: bodyText,
      html: bodyHtml,
      attachments,
    });
    const prevDraftBytes = existingDraft ? Number(existingDraft.sizeBytes) || 0 : 0;
    try {
      await assertMailboxHasSpace({
        ownerAdminId,
        mailboxAddress: senderEmail,
        deltaBytes: sizeBytes - prevDraftBytes,
      });
    } catch (quotaErr) {
      await Promise.allSettled(savedNewStoragePaths.map((p) => deleteAttachmentFile(p)));
      throw quotaErr;
    }

    const payload = {
      userId: ownerAdminId,
      domain: senderDomainName,
      mailboxAddress: senderEmail,
      inReplyTo: cleanReplyTo,
      from: { name: senderName, address: senderEmail },
      to: toList.map((address) => ({ name: '', address })),
      cc: ccList.map((address) => ({ name: '', address })),
      subject: cleanSubject,
      snippet: buildSnippet(bodyText, bodyHtml),
      text: bodyText,
      html: bodyHtml,
      attachments,
      sizeBytes,
      folder: 'drafts',
      deliveryStatus: 'draft',
      deliveryError: '',
      isRead: true,
      date: new Date(),
    };

    let draftDoc = null;
    try {
      if (existingDraft) {
        draftDoc = await Email.findOneAndUpdate(
          { _id: existingDraft._id },
          { $set: payload },
          { new: true }
        );
      } else {
        draftDoc = await Email.create(payload);
      }
    } catch (dbErr) {
      await Promise.allSettled(savedNewStoragePaths.map((p) => deleteAttachmentFile(p)));
      throw dbErr;
    }

    if (removedStoragePaths.length > 0) {
      await Promise.allSettled(removedStoragePaths.map((p) => deleteAttachmentFile(p)));
    }

    triggerStorageAlertAsync({ ownerAdminId, mailboxAddress: senderEmail });
    return res.status(200).json({ draft: sanitizeEmailAttachmentsForClient(draftDoc) });
  } catch (err) {
    next(err);
  }
}

async function sendEmail(req, res, next) {
  let savedNewStoragePaths = [];
  try {
    const {
      draftId,
      fromAddress,
      to,
      cc,
      subject,
      text,
      html,
      inReplyTo,
      attachments: incomingAttachments = [],
      keepAttachmentIds = null,
    } = req.body || {};
    const cleanTo = stripHeaderLineBreaks(to);
    const cleanSubject = stripHeaderLineBreaks(subject);
    const cleanReplyTo = stripHeaderLineBreaks(inReplyTo);

    if (!cleanTo || !cleanSubject) {
      return res.status(400).json({ message: 'Recipient (to) and subject are required' });
    }

    const { ownerAdminId, senderEmail, senderDomainName, senderName, ownedDomain } =
      await resolveSenderContext(req.user, fromAddress);

    let existingDraft = null;
    if (draftId && mongoose.isValidObjectId(draftId)) {
      const draftScope = await buildEmailScope(req.user, {
        _id: draftId,
        folder: 'drafts',
      });
      existingDraft = await Email.findOne(draftScope);
    }

    const prepared = await prepareEmailAttachments({
      existingDraft,
      keepAttachmentIds,
      incomingAttachments,
    });
    const storedAttachments = prepared.attachments;
    savedNewStoragePaths = prepared.savedNewStoragePaths;
    const removedDraftPaths = prepared.removedStoragePaths;

    const toList = parseAddressCsv(cleanTo);
    const ccList = parseAddressCsv(cc);

    const mailHtml = html || (text ? `<p>${escapeHtml(text).replace(/\n/g, '<br/>')}</p>` : '');
    const sentSizeBytes = calculateEmailSizeBytes({
      subject: cleanSubject,
      text: text || '',
      html: mailHtml,
      attachments: storedAttachments,
    });
    const prevDraftBytes = existingDraft ? Number(existingDraft.sizeBytes) || 0 : 0;
    await assertMailboxHasSpace({
      ownerAdminId,
      mailboxAddress: senderEmail,
      deltaBytes: sentSizeBytes - prevDraftBytes,
    });

    const nodemailerAttachments = await buildNodemailerAttachments(storedAttachments);

    const result = await sendDirectEmail({
      domainDoc: ownedDomain,
      fromName: senderName,
      fromAddress: senderEmail,
      toList,
      ccList,
      subject: cleanSubject,
      text: text || '',
      html: mailHtml,
      inReplyTo: cleanReplyTo,
      attachments: nodemailerAttachments,
    });

    if (result.deliveryStatus === 'failed' && result.errorCode === 'RECIPIENT_NOT_FOUND') {
      await Promise.allSettled(savedNewStoragePaths.map((p) => deleteAttachmentFile(p)));
      return res.status(404).json({
        message: result.deliveryError || 'Recipient email address does not exist',
      });
    }

    const sentDoc = await Email.create({
      userId: ownerAdminId,
      domain: senderDomainName,
      mailboxAddress: senderEmail,
      messageId: result.messageId || '',
      inReplyTo: cleanReplyTo,
      from: { name: senderName, address: senderEmail },
      to: toList.map((address) => ({ name: '', address })),
      cc: ccList.map((address) => ({ name: '', address })),
      subject: cleanSubject,
      snippet: buildSnippet(text || '', mailHtml),
      text: text || '',
      html: mailHtml,
      attachments: storedAttachments,
      sizeBytes: sentSizeBytes,
      folder: 'sent',
      deliveryStatus: result.deliveryStatus,
      deliveryError: result.deliveryError,
      isRead: true,
      date: new Date(),
    });
    // Ownership of newly persisted files now belongs to sentDoc
    savedNewStoragePaths = [];
    triggerStorageAlertAsync({ ownerAdminId, mailboxAddress: senderEmail });

    if (removedDraftPaths.length > 0) {
      await Promise.allSettled(removedDraftPaths.map((p) => deleteAttachmentFile(p)));
    }

    if (result.deliveryStatus !== 'failed' && existingDraft) {
      await Email.deleteOne({ _id: existingDraft._id });
    }

    if (result.deliveryStatus === 'queued' && result.queuedTargets?.length > 0) {
      scheduleExternalRetry({
        emailId: sentDoc._id,
        domainDoc: ownedDomain,
        fromName: senderName,
        fromAddress: senderEmail,
        toList,
        ccList,
        queuedTargets: result.queuedTargets,
        subject: cleanSubject,
        text: text || '',
        html: mailHtml,
        inReplyTo: cleanReplyTo,
        attachments: nodemailerAttachments,
        io: req.app.get('io'),
      });
      return res.status(202).json({
        email: sanitizeEmailAttachmentsForClient(sentDoc),
        messageId: result.messageId,
        deliveryStatus: result.deliveryStatus,
      });
    }

    if (result.deliveryStatus === 'failed') {
      return res.status(502).json({
        message: result.deliveryError || 'Failed to deliver to external mail server',
        email: sanitizeEmailAttachmentsForClient(sentDoc),
      });
    }

    return res.status(201).json({
      email: sanitizeEmailAttachmentsForClient(sentDoc),
      messageId: result.messageId,
      deliveryStatus: result.deliveryStatus,
    });
  } catch (err) {
    if (savedNewStoragePaths.length > 0) {
      await Promise.allSettled(savedNewStoragePaths.map((p) => deleteAttachmentFile(p)));
    }
    next(err);
  }
}

async function updateEmail(req, res, next) {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: 'Invalid email ID' });
    }

    const { isRead, isStarred, folder } = req.body || {};
    const updates = {};
    if (typeof isRead === 'boolean') updates.isRead = isRead;
    if (typeof isStarred === 'boolean') updates.isStarred = isStarred;
    if (['inbox', 'sent', 'trash'].includes(folder)) updates.folder = folder;

    const email = await Email.findOneAndUpdate(
      await buildEmailScope(req.user, { _id: req.params.id }),
      { $set: updates },
      { new: true }
    );
    if (!email) {
      return res.status(404).json({ message: 'Email not found' });
    }

    return res.json({ email: sanitizeEmailAttachmentsForClient(email) });
  } catch (err) {
    next(err);
  }
}

async function deleteEmail(req, res, next) {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: 'Invalid email ID' });
    }

    const deleted = await Email.findOneAndDelete(
      await buildEmailScope(req.user, { _id: req.params.id })
    );
    if (!deleted) {
      return res.status(404).json({ message: 'Email not found' });
    }

    await deleteUnreferencedAttachmentFiles([deleted]);
    triggerStorageAlertAsync({
      ownerAdminId: deleted.userId,
      mailboxAddress: deleted.mailboxAddress,
    });

    return res.json({ message: 'Email permanently deleted' });
  } catch (err) {
    next(err);
  }
}

async function downloadAttachment(req, res, next) {
  try {
    if (
      !mongoose.isValidObjectId(req.params.id) ||
      !mongoose.isValidObjectId(req.params.attachmentId)
    ) {
      return res.status(400).json({ message: 'Invalid email or attachment ID' });
    }

    const email = await Email.findOne(await buildEmailScope(req.user, { _id: req.params.id }));
    if (!email) return res.status(404).json({ message: 'Email not found' });

    const attachment = email.attachments.id(req.params.attachmentId);
    if (!attachment) {
      return res.status(404).json({ message: 'Attachment not available' });
    }

    const buffer = await readAttachmentBuffer(attachment);
    if (!buffer) {
      return res.status(404).json({ message: 'Attachment file missing from storage' });
    }

    const safeFilename = sanitizeDownloadFilename(attachment.filename);
    const wantsInline = req.query.inline === '1' || req.query.inline === 'true';
    const rawMime = String(attachment.contentType || '').toLowerCase().split(';')[0].trim();
    const allowInline = wantsInline && INLINE_IMAGE_TYPES.has(rawMime);

    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (allowInline) {
      res.setHeader('Content-Type', rawMime);
      res.setHeader('Content-Disposition', `inline; filename="${safeFilename}"`);
      res.setHeader('Cache-Control', 'private, max-age=300');
    } else {
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${safeFilename}"; filename*=UTF-8''${encodeURIComponent(safeFilename)}`
      );
    }
    return res.send(buffer);
  } catch (err) {
    next(err);
  }
}

async function suggestRecipients(req, res, next) {
  try {
    const query = stripHeaderLineBreaks(req.query.q || '').toLowerCase();
    const baseScope = await buildEmailScope(req.user, { folder: { $in: ['sent', 'inbox'] } });

    const emailFilter = { ...baseScope };
    if (query) {
      const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(escaped, 'i');
      emailFilter.$or = [
        { 'to.address': regex },
        { 'to.name': regex },
        { 'cc.address': regex },
        { 'cc.name': regex },
        { 'from.address': regex },
        { 'from.name': regex },
      ];
    }

    const recentEmails = await Email.find(emailFilter)
      .select('folder mailboxAddress from to cc date')
      .sort({ date: -1 })
      .limit(60)
      .lean();

    const directory = new Map();
    const upsert = (rawAddress, rawName = '', isSentTarget = false, dateMs = 0) => {
      const address = String(rawAddress || '').trim().toLowerCase();
      if (!address || !address.includes('@')) return;
      const name = String(rawName || '').trim();
      const existing = directory.get(address);
      if (!existing) {
        directory.set(address, { address, name, isSentTarget, lastDate: dateMs });
        return;
      }
      if (!existing.name && name) existing.name = name;
      if (isSentTarget) existing.isSentTarget = true;
      if (dateMs > existing.lastDate) existing.lastDate = dateMs;
    };

    for (const doc of recentEmails) {
      const dateMs = doc.date ? new Date(doc.date).getTime() : 0;
      const ownMailbox = String(doc.mailboxAddress || '').trim().toLowerCase();

      if (doc.folder === 'sent') {
        if (Array.isArray(doc.to)) {
          for (const item of doc.to) upsert(item?.address, item?.name, true, dateMs);
        }
        if (Array.isArray(doc.cc)) {
          for (const item of doc.cc) upsert(item?.address, item?.name, true, dateMs);
        }
      } else {
        if (doc.from?.address) {
          upsert(doc.from.address, doc.from.name, false, dateMs);
        }
        if (Array.isArray(doc.to)) {
          for (const item of doc.to) {
            const addr = String(item?.address || '').trim().toLowerCase();
            if (addr && addr !== ownMailbox) upsert(addr, item?.name, false, dateMs);
          }
        }
        if (Array.isArray(doc.cc)) {
          for (const item of doc.cc) {
            const addr = String(item?.address || '').trim().toLowerCase();
            if (addr && addr !== ownMailbox) upsert(addr, item?.name, false, dateMs);
          }
        }
      }
    }

    const suggestions = [];
    for (const entry of directory.values()) {
      if (
        !query ||
        entry.address.includes(query) ||
        entry.name.toLowerCase().includes(query)
      ) {
        suggestions.push(entry);
      }
    }

    suggestions.sort((a, b) => {
      if (a.isSentTarget !== b.isSentTarget) return a.isSentTarget ? -1 : 1;
      const aPrefix = query && a.address.startsWith(query) ? 0 : 1;
      const bPrefix = query && b.address.startsWith(query) ? 0 : 1;
      if (aPrefix !== bPrefix) return aPrefix - bPrefix;
      return b.lastDate - a.lastDate;
    });

    return res.json({
      suggestions: suggestions.slice(0, 8).map(({ address, name }) => ({ address, name })),
    });
  } catch (err) {
    next(err);
  }
}

async function checkRecipient(req, res, next) {
  try {
    const address = stripHeaderLineBreaks(req.query.email || '').toLowerCase();
    if (!address) {
      return res.status(400).json({ message: 'Email query parameter is required' });
    }

    const rcptDomain = address.split('@')[1] || '';
    const [result, mailbox, user, domainDoc] = await Promise.all([
      classifyRecipient(address),
      Mailbox.findOne({ address, isActive: true }).select('displayName').lean(),
      User.findOne({
        email: address,
        role: { $in: ['super_admin', 'admin', 'hrm'] },
        isActive: { $ne: false },
      })
        .select('name')
        .lean(),
      rcptDomain ? Domain.findOne({ domain: rcptDomain }).select('_id').lean() : null,
    ]);

    return res.json({
      address: result.address || address,
      exists: result.mode !== 'missing',
      mode: result.mode,
      isHostedDomain: Boolean(domainDoc),
      reason: result.reason || '',
      name: mailbox?.displayName || user?.name || '',
    });
  } catch (err) {
    next(err);
  }
}

function extractAppPasswordCredentials(req) {
  const headerEmail = String(req.headers['x-app-email'] || '').trim();
  const headerPass = String(req.headers['x-app-password'] || '').trim();
  if (headerEmail && headerPass) {
    return { email: headerEmail, password: headerPass };
  }

  const authHeader = String(req.headers.authorization || '').trim();
  if (authHeader.toLowerCase().startsWith('basic ')) {
    const decoded = Buffer.from(authHeader.slice(6).trim(), 'base64').toString('utf8');
    const sep = decoded.indexOf(':');
    if (sep > 0) {
      return {
        email: decoded.slice(0, sep).trim(),
        password: decoded.slice(sep + 1).trim(),
      };
    }
  }

  return null;
}

/**
 * External project HTTP Send API authenticated strictly by (email, appPassword).
 * Supports HTTP Basic Auth or X-App-Email + X-App-Password headers.
 */
async function sendEmailWithAppPassword(req, res, next) {
  let savedNewStoragePaths = [];
  try {
    const creds = extractAppPasswordCredentials(req);
    if (!creds) {
      return res.status(401).json({
        message: 'Provide X-App-Email and X-App-Password headers (or HTTP Basic Auth).',
      });
    }

    const auth = await verifyAppPasswordCredentials(creds.email, creds.password);
    if (!auth) {
      return res.status(401).json({ message: 'Invalid email or app password.' });
    }

    const rate = checkAppPasswordRateLimit(auth.appPassword._id);
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
      return res.status(429).json({
        message: `Rate limit exceeded (${rate.limit} emails/hour for this app password).`,
      });
    }

    const { to, cc, subject, text, html, inReplyTo, attachments: incomingAttachments = [] } =
      req.body || {};
    const toCsv = Array.isArray(to) ? to.join(', ') : to;
    const ccCsv = Array.isArray(cc) ? cc.join(', ') : cc;
    const cleanTo = stripHeaderLineBreaks(toCsv);
    const cleanSubject = stripHeaderLineBreaks(subject);
    const cleanReplyTo = stripHeaderLineBreaks(inReplyTo);

    if (!cleanTo || !cleanSubject) {
      return res.status(400).json({ message: 'Recipient (to) and subject are required.' });
    }

    const { ownerAdminId, senderEmail, senderDomainName, senderName, ownedDomain } =
      await resolveSenderContext(auth.user, auth.ownAddress);

    const prepared = await prepareEmailAttachments({
      existingDraft: null,
      keepAttachmentIds: null,
      incomingAttachments,
    });
    const storedAttachments = prepared.attachments;
    savedNewStoragePaths = prepared.savedNewStoragePaths;

    const toList = parseAddressCsv(cleanTo);
    const ccList = parseAddressCsv(ccCsv);
    const mailHtml =
      (typeof html === 'string' && html.trim()) ||
      (text ? `<p>${escapeHtml(text).replace(/\n/g, '<br/>')}</p>` : '');
    const sentSizeBytes = calculateEmailSizeBytes({
      subject: cleanSubject,
      text: String(text || ''),
      html: mailHtml,
      attachments: storedAttachments,
    });
    await assertMailboxHasSpace({
      ownerAdminId,
      mailboxAddress: senderEmail,
      deltaBytes: sentSizeBytes,
    });
    const nodemailerAttachments = await buildNodemailerAttachments(storedAttachments);

    const result = await sendDirectEmail({
      domainDoc: ownedDomain,
      fromName: senderName,
      fromAddress: senderEmail,
      toList,
      ccList,
      subject: cleanSubject,
      text: String(text || ''),
      html: mailHtml,
      inReplyTo: cleanReplyTo,
      attachments: nodemailerAttachments,
    });

    if (result.deliveryStatus === 'failed' && result.errorCode === 'RECIPIENT_NOT_FOUND') {
      await Promise.allSettled(savedNewStoragePaths.map((p) => deleteAttachmentFile(p)));
      return res.status(404).json({
        message: result.deliveryError || 'Recipient email address does not exist',
      });
    }

    const sentDoc = await Email.create({
      userId: ownerAdminId,
      domain: senderDomainName,
      mailboxAddress: senderEmail,
      messageId: result.messageId || '',
      inReplyTo: cleanReplyTo,
      from: { name: senderName, address: senderEmail },
      to: toList.map((address) => ({ name: '', address })),
      cc: ccList.map((address) => ({ name: '', address })),
      subject: cleanSubject,
      snippet: buildSnippet(String(text || ''), mailHtml),
      text: String(text || ''),
      html: mailHtml,
      attachments: storedAttachments,
      sizeBytes: sentSizeBytes,
      folder: 'sent',
      deliveryStatus: result.deliveryStatus,
      deliveryError: result.deliveryError,
      isRead: true,
      date: new Date(),
    });
    savedNewStoragePaths = [];
    triggerStorageAlertAsync({ ownerAdminId, mailboxAddress: senderEmail });

    if (result.deliveryStatus === 'queued' && result.queuedTargets?.length > 0) {
      scheduleExternalRetry({
        emailId: sentDoc._id,
        domainDoc: ownedDomain,
        fromName: senderName,
        fromAddress: senderEmail,
        toList,
        ccList,
        queuedTargets: result.queuedTargets,
        subject: cleanSubject,
        text: String(text || ''),
        html: mailHtml,
        inReplyTo: cleanReplyTo,
        attachments: nodemailerAttachments,
        io: req.app.get('io'),
      });
      return res.status(202).json({
        messageId: result.messageId,
        deliveryStatus: result.deliveryStatus,
        emailId: sentDoc._id,
      });
    }

    if (result.deliveryStatus === 'failed') {
      return res.status(502).json({
        message: result.deliveryError || 'Failed to deliver email',
        emailId: sentDoc._id,
      });
    }

    return res.status(201).json({
      messageId: result.messageId,
      deliveryStatus: result.deliveryStatus,
      emailId: sentDoc._id,
    });
  } catch (err) {
    if (savedNewStoragePaths.length > 0) {
      await Promise.allSettled(savedNewStoragePaths.map((p) => deleteAttachmentFile(p)));
    }
    next(err);
  }
}

async function getMyStorage(req, res, next) {
  try {
    const ownerAdminId = getWorkspaceOwnerId(req.user);
    const ownAddress = getOwnMailboxAddress(req.user);
    if (!ownerAdminId || !ownAddress) {
      return res.status(400).json({ message: 'No mailbox assigned to this account.' });
    }
    const [sub, mailboxSummary] = await Promise.all([
      getSubscriptionForUser(req.user, { includeUsage: true }),
      getMailboxStorageSummary(ownerAdminId, ownAddress),
    ]);
    const workspaceMailboxes =
      req.user.role === 'admin' ? await getBillingMailboxBreakdown(sub.owner || req.user) : [];
    return res.json({
      address: ownAddress,
      subscription: {
        status: sub.status,
        isBlocked: Boolean(sub.isBlocked),
        isUnlimited: Boolean(sub.isUnlimited),
        trialEndsAt: sub.trialEndsAt || null,
        trialDaysLeft: sub.trialDaysLeft ?? null,
        plan: sub.plan || null,
        planStartedAt: sub.planStartedAt || null,
        planExpiresAt: sub.planExpiresAt || null,
        quotaBytes: sub.quotaBytes || 0,
        usedBytes: sub.usedBytes || 0,
        emailCount: sub.emailCount || 0,
        percentUsed: sub.percentUsed || 0,
        isWarning: Boolean(sub.isWarning),
        isCritical: Boolean(sub.isCritical),
        isFull: Boolean(sub.isFull),
      },
      workspaceMailboxes,
      storage: mailboxSummary,
    });
  } catch (err) {
    next(err);
  }
}

async function listAdminSubscriptions(req, res, next) {
  try {
    const overview = await getAllAdminSubscriptions();
    return res.json(overview);
  } catch (err) {
    next(err);
  }
}

async function updateTrialSettings(req, res, next) {
  try {
    const months = Number(req.body?.trialDurationMonths);
    if (!Number.isFinite(months) || months < 1 || months > 36) {
      return res.status(400).json({ message: 'Trial duration must be between 1 and 36 months.' });
    }
    const updated = await updateTrialDurationMonths(months, req.user._id);
    const overview = await getAllAdminSubscriptions();
    return res.json({
      message: `Default free trial updated to ${updated} month(s) for new Admins.`,
      ...overview,
    });
  } catch (err) {
    next(err);
  }
}

async function getStorageSettings(req, res, next) {
  try {
    const overview = await getSystemStorageOverview();
    return res.json(overview);
  } catch (err) {
    next(err);
  }
}

async function updateStorageSettings(req, res, next) {
  try {
    const { quotaGb, quotaMb, quotaBytes } = req.body || {};
    let nextBytes = 0;
    if (quotaBytes !== undefined && quotaBytes !== null && quotaBytes !== '') {
      nextBytes = Number(quotaBytes);
    } else if (quotaGb !== undefined && quotaGb !== null && quotaGb !== '') {
      nextBytes = Number(quotaGb) * BYTES_PER_GB;
    } else if (quotaMb !== undefined && quotaMb !== null && quotaMb !== '') {
      nextBytes = Number(quotaMb) * BYTES_PER_MB;
    } else {
      return res.status(400).json({ message: 'Provide quotaGb or quotaMb.' });
    }

    if (!Number.isFinite(nextBytes) || nextBytes <= 0) {
      return res.status(400).json({ message: 'Enter a valid positive storage quota.' });
    }

    await updateGlobalQuotaBytes(nextBytes, req.user._id);
    const overview = await getSystemStorageOverview();
    if (Array.isArray(overview.accounts)) {
      for (const acc of overview.accounts) {
        const emailDoc = await Email.findOne({ mailboxAddress: acc.address }).select('userId').lean();
        if (emailDoc?.userId) {
          triggerStorageAlertAsync({ ownerAdminId: emailDoc.userId, mailboxAddress: acc.address });
        }
      }
    }
    return res.json({
      message: `Default storage quota updated to ${formatBytes(overview.defaultQuotaBytes)} for all mailboxes.`,
      ...overview,
    });
  } catch (err) {
    next(err);
  }
}

module.exports = {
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
};
