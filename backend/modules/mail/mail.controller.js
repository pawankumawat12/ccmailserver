const mongoose = require('mongoose');
const Email = require('./email.model');
const Domain = require('../domains/domain.model');
const Mailbox = require('../domains/mailbox.model');
const User = require('../auth/auth.model');
const { buildSnippet } = require('./mail.helpers');
const {
  sendDirectEmail,
  classifyRecipient,
  scheduleExternalRetry,
} = require('../smtp/outbound.service');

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

/**
 * Returns mailbox addresses belonging to separate mailbox users (not the Admin).
 */
async function getOtherMailboxAddresses(adminUserId) {
  const [memberMailboxes, memberUsers] = await Promise.all([
    Mailbox.find({
      userId: adminUserId,
      memberUserId: { $ne: null, $ne: adminUserId },
    })
      .select('address')
      .lean(),
    User.find({
      adminUserId,
      role: 'user',
    })
      .select('mailboxAddress')
      .lean(),
  ]);

  const excluded = new Set();
  for (const m of memberMailboxes) {
    if (m.address) excluded.add(m.address.toLowerCase());
  }
  for (const u of memberUsers) {
    if (u.mailboxAddress) excluded.add(u.mailboxAddress.toLowerCase());
  }
  return [...excluded];
}

/**
 * Builds the MongoDB filter scope for either an Admin (only Admin's own/unassigned mail)
 * or an individual User (only their own mailboxAddress).
 */
async function buildEmailScope(user, extra = {}, precomputedExcluded = null) {
  if (user.role !== 'admin') {
    if (!user.adminUserId || !user.mailboxAddress) {
      return { _id: null };
    }
    return {
      userId: user.adminUserId,
      mailboxAddress: user.mailboxAddress.toLowerCase(),
      ...extra,
    };
  }

  const excludedAddresses = precomputedExcluded ?? (await getOtherMailboxAddresses(user._id));
  const scope = {
    userId: user._id,
    ...extra,
  };
  if (excludedAddresses.length > 0 && !Object.prototype.hasOwnProperty.call(extra, 'mailboxAddress')) {
    scope.mailboxAddress = { $nin: excludedAddresses };
  }
  return scope;
}

/**
 * Lists all emails visible to the authenticated user (admin = all mailboxes, mailbox = own only).
 */
async function getEmails(req, res, next) {
  try {
    const folder = typeof req.query.folder === 'string' ? req.query.folder : 'inbox';
    const domain = typeof req.query.domain === 'string' ? req.query.domain : 'all';
    const mailboxAddress =
      typeof req.query.mailboxAddress === 'string' ? req.query.mailboxAddress : 'all';
    const search = typeof req.query.search === 'string' ? req.query.search : '';
    const unreadOnly = req.query.unreadOnly === 'true';
    const starredOnly = req.query.starredOnly === 'true';
    const page = req.query.page || 1;
    const limit = req.query.limit || 40;

    const excludedAddresses =
      req.user.role !== 'admin' ? [] : await getOtherMailboxAddresses(req.user._id);
    const excludedSet = new Set(excludedAddresses);

    const filter = await buildEmailScope(req.user, {}, excludedAddresses);

    if (starredOnly) {
      filter.isStarred = true;
      filter.folder = { $ne: 'trash' };
    } else if (['inbox', 'sent', 'drafts', 'trash'].includes(folder)) {
      filter.folder = folder;
    }

    if (req.user.role === 'admin') {
      if (domain !== 'all') filter.domain = domain.toLowerCase();
      if (mailboxAddress !== 'all') {
        const requestedMailbox = mailboxAddress.toLowerCase();
        if (excludedSet.has(requestedMailbox)) {
          filter._id = null;
        } else {
          filter.mailboxAddress = requestedMailbox;
        }
      }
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

    const baseScope = await buildEmailScope(req.user, {}, excludedAddresses);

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
    ] = await Promise.all([
      Email.find(filter)
        .select('-html -text -attachments.contentBase64')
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
    ]);

    const normalized = emails.map((item) => ({
      ...item,
      hasAttachments: Array.isArray(item.attachments) && item.attachments.length > 0,
    }));

    return res.json({
      emails: normalized,
      pagination: { page: pageNum, limit: limitNum, total, pages: Math.ceil(total / limitNum) },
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

    return res.json({ email });
  } catch (err) {
    next(err);
  }
}

async function resolveSenderContext(reqUser, requestedFromAddress = '') {
  const ownerAdminId = reqUser.role !== 'admin' ? reqUser.adminUserId : reqUser._id;

  let senderEmail;
  if (reqUser.role !== 'admin') {
    senderEmail = reqUser.mailboxAddress;
  } else {
    senderEmail = stripHeaderLineBreaks(requestedFromAddress).toLowerCase();
    if (!senderEmail) {
      const primaryMailbox = await Mailbox.findOne({
        userId: ownerAdminId,
        isActive: true,
        $or: [
          { memberUserId: reqUser._id },
          { memberUserId: null },
          { address: reqUser.email },
        ],
      }).sort({ createdAt: 1 });
      senderEmail = primaryMailbox ? primaryMailbox.address : String(reqUser.email || '').toLowerCase();
      if (!senderEmail) {
        const err = new Error('Please create a unique mailbox first before sending emails.');
        err.status = 400;
        throw err;
      }
    }
  }

  const matchedMailbox = await Mailbox.findOne({
    userId: ownerAdminId,
    address: senderEmail,
    isActive: true,
  });
  const isAdminAccountFallback =
    !matchedMailbox &&
    reqUser.role === 'admin' &&
    senderEmail === String(reqUser.email || '').toLowerCase();

  if (!matchedMailbox && !isAdminAccountFallback) {
    const err = new Error(`Mailbox "${senderEmail}" does not exist or is inactive.`);
    err.status = 403;
    throw err;
  }
  if (
    matchedMailbox &&
    reqUser.role === 'admin' &&
    matchedMailbox.memberUserId &&
    String(matchedMailbox.memberUserId) !== String(reqUser._id)
  ) {
    const err = new Error("You cannot send from another user's private mailbox.");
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
      inReplyTo = '',
    } = req.body || {};
    const targetDraftId = req.params.id || bodyDraftId || '';

    const toList = parseAddressCsv(to);
    const ccList = parseAddressCsv(cc);
    const cleanSubject = stripHeaderLineBreaks(subject);
    const cleanReplyTo = stripHeaderLineBreaks(inReplyTo);
    const bodyText = String(text || '');

    if (toList.length === 0 && ccList.length === 0 && !cleanSubject && !bodyText.trim()) {
      return res.status(400).json({ message: 'Draft cannot be completely empty' });
    }

    const { ownerAdminId, senderEmail, senderDomainName, senderName } =
      await resolveSenderContext(req.user, fromAddress);

    const payload = {
      userId: ownerAdminId,
      domain: senderDomainName,
      mailboxAddress: senderEmail,
      inReplyTo: cleanReplyTo,
      from: { name: senderName, address: senderEmail },
      to: toList.map((address) => ({ name: '', address })),
      cc: ccList.map((address) => ({ name: '', address })),
      subject: cleanSubject,
      snippet: buildSnippet(bodyText, ''),
      text: bodyText,
      html: '',
      folder: 'drafts',
      deliveryStatus: 'draft',
      deliveryError: '',
      isRead: true,
      date: new Date(),
    };

    let draftDoc = null;
    if (targetDraftId && mongoose.isValidObjectId(targetDraftId)) {
      const scope = await buildEmailScope(req.user, {
        _id: targetDraftId,
        folder: 'drafts',
      });
      draftDoc = await Email.findOneAndUpdate(scope, { $set: payload }, { new: true });
    }

    if (!draftDoc) {
      draftDoc = await Email.create(payload);
    }

    return res.status(200).json({ draft: draftDoc });
  } catch (err) {
    next(err);
  }
}

async function sendEmail(req, res, next) {
  try {
    const { draftId, fromAddress, to, cc, subject, text, html, inReplyTo } = req.body || {};
    const cleanTo = stripHeaderLineBreaks(to);
    const cleanSubject = stripHeaderLineBreaks(subject);
    const cleanReplyTo = stripHeaderLineBreaks(inReplyTo);

    if (!cleanTo || !cleanSubject) {
      return res.status(400).json({ message: 'Recipient (to) and subject are required' });
    }

    const { ownerAdminId, senderEmail, senderDomainName, senderName, ownedDomain } =
      await resolveSenderContext(req.user, fromAddress);

    const toList = parseAddressCsv(cleanTo);
    const ccList = parseAddressCsv(cc);

    const mailHtml = html || (text ? `<p>${escapeHtml(text).replace(/\n/g, '<br/>')}</p>` : '');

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
    });

    if (result.deliveryStatus === 'failed' && result.errorCode === 'RECIPIENT_NOT_FOUND') {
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
      folder: 'sent',
      deliveryStatus: result.deliveryStatus,
      deliveryError: result.deliveryError,
      isRead: true,
      date: new Date(),
    });

    if (result.deliveryStatus !== 'failed' && draftId && mongoose.isValidObjectId(draftId)) {
      await Email.deleteOne(
        await buildEmailScope(req.user, { _id: draftId, folder: 'drafts' })
      );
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
        io: req.app.get('io'),
      });
      return res.status(202).json({
        email: sentDoc,
        messageId: result.messageId,
        deliveryStatus: result.deliveryStatus,
      });
    }

    if (result.deliveryStatus === 'failed') {
      return res.status(502).json({
        message: result.deliveryError || 'Failed to deliver to external mail server',
        email: sentDoc,
      });
    }

    return res.status(201).json({
      email: sentDoc,
      messageId: result.messageId,
      deliveryStatus: result.deliveryStatus,
    });
  } catch (err) {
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

    return res.json({ email });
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
    if (!attachment || !attachment.contentBase64) {
      return res.status(404).json({ message: 'Attachment not available' });
    }

    const safeFilename = sanitizeDownloadFilename(attachment.filename);
    const buffer = Buffer.from(attachment.contentBase64, 'base64');

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${safeFilename}"; filename*=UTF-8''${encodeURIComponent(safeFilename)}`
    );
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
      User.findOne({ email: address, role: 'admin', isActive: { $ne: false } })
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

module.exports = {
  getEmails,
  getEmailById,
  saveDraft,
  sendEmail,
  updateEmail,
  deleteEmail,
  downloadAttachment,
  suggestRecipients,
  checkRecipient,
};
