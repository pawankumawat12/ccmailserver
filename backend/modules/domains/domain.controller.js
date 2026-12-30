const dns = require('dns').promises;
const mongoose = require('mongoose');
const Domain = require('./domain.model');
const Mailbox = require('./mailbox.model');
const User = require('../auth/auth.model');
const RefreshToken = require('../auth/refreshToken.model');
const Email = require('../mail/email.model');
const { deleteUnreferencedAttachmentFiles } = require('../mail/attachment.storage');
const { encryptSecret } = require('../../utils/crypto');
const { generateDkimKeyPair, buildDnsInstructions } = require('./dkim.utils');
const {
  isAdminRole,
  canManageMailboxes,
  getWorkspaceOwnerId,
} = require('../../utils/authMiddleware');
const env = require('../../config/env');

const DOMAIN_REGEX = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/;

function isDefaultPrimaryDomain(domain) {
  const clean = String(domain || '').trim().toLowerCase();
  return Boolean(clean && env.primaryDomain && clean === env.primaryDomain);
}

function buildMailboxScopeFilter(reqUser, ownerAdminId, extra = {}) {
  const filter = { userId: ownerAdminId, ...extra };
  if (reqUser?.role !== 'super_admin') {
    filter.createdBy = reqUser._id;
  }
  return filter;
}

/**
 * Strictly isolates domains per owner:
 * - super_admin -> ALL domains (own + legacy null + every Admin's domains)
 * - admin       -> ONLY domains created by THAT Admin (default/legacy closedcircuit.in is HIDDEN)
 * - hrm         -> ONLY domains created by their creator Admin (or Super Admin if created by SA)
 */
async function buildDomainScopeFilter(reqUser, ownerAdminId, extra = {}) {
  const filter = { userId: ownerAdminId, ...extra };
  if (!reqUser || reqUser.role === 'super_admin') {
    return filter;
  }
  if (reqUser.role === 'admin') {
    filter.createdBy = reqUser._id;
    return filter;
  }
  if (reqUser.role === 'hrm') {
    if (!reqUser.createdBy) {
      filter._id = { $in: [] };
      return filter;
    }
    const creator = await User.findById(reqUser.createdBy).select('_id role').lean();
    if (!creator) {
      filter._id = { $in: [] };
      return filter;
    }
    if (creator.role === 'super_admin') {
      // Super Admin's HRM sees Super Admin's domains (including legacy createdBy: null)
      const saOrLegacy = [
        { createdBy: creator._id },
        { createdBy: null },
        { createdBy: { $exists: false } },
      ];
      if (filter.$and) {
        filter.$and.push({ $or: saOrLegacy });
      } else {
        filter.$and = [{ $or: saOrLegacy }];
      }
      return filter;
    }
    filter.createdBy = creator._id;
    return filter;
  }
  filter._id = { $in: [] };
  return filter;
}

function isLocalTestDomainName(domain) {
  const clean = String(domain || '').trim().toLowerCase();
  return clean === 'local.test' || clean.endsWith('.test') || clean.endsWith('.local');
}

async function runLiveDnsCheck(domainDoc) {
  const safeLookup = async (fn) => {
    try {
      const timeoutPromise = new Promise((_, reject) =>
        setTimeout(() => reject(new Error('DNS_TIMEOUT')), 3500)
      );
      const data = await Promise.race([fn(), timeoutPromise]);
      return { ok: true, data };
    } catch (err) {
      return { ok: false, error: err.code || err.message };
    }
  };

  const [aRes, mxRes, txtRes, dkimRes, dmarcRes] = await Promise.all([
    safeLookup(() => dns.resolve4(domainDoc.mailHost)),
    safeLookup(() => dns.resolveMx(domainDoc.domain)),
    safeLookup(() => dns.resolveTxt(domainDoc.domain)),
    safeLookup(() => dns.resolveTxt(`${domainDoc.dkimSelector}._domainkey.${domainDoc.domain}`)),
    safeLookup(() => dns.resolveTxt(`_dmarc.${domainDoc.domain}`)),
  ]);

  const expectedIp = env.serverPublicIp;
  const aHasRecords = Boolean(aRes.ok && aRes.data.length > 0);
  const aIpMatched = !expectedIp || (aHasRecords && aRes.data.includes(expectedIp));
  const aOk = aHasRecords && aIpMatched;

  const expectedMailHost = domainDoc.mailHost.toLowerCase().replace(/\.$/, '');
  const mxMatched = Boolean(
    mxRes.ok &&
      mxRes.data.some((m) => m.exchange.toLowerCase().replace(/\.$/, '') === expectedMailHost)
  );

  const txtRecords = txtRes.ok ? txtRes.data.map((r) => r.join('')) : [];
  const spfFound = txtRecords.find((s) => s.toLowerCase().startsWith('v=spf1'));
  const spfIpMatched =
    !expectedIp ||
    (spfFound &&
      (spfFound.includes(expectedIp) ||
        spfFound.toLowerCase().includes(`include:${expectedMailHost}`)));
  const spfOk = Boolean(spfFound && spfIpMatched);

  const dkimTxt = dkimRes.ok ? dkimRes.data.map((r) => r.join('')).join(' ') : '';
  const dkimMatched = Boolean(
    dkimTxt && dkimTxt.includes('v=DKIM1') && dkimTxt.includes(domainDoc.dkimPublicKey.slice(0, 32))
  );

  const dmarcFound = dmarcRes.ok
    ? dmarcRes.data.map((r) => r.join('')).find((s) => s.toLowerCase().startsWith('v=dmarc1'))
    : '';

  const report = {
    checkedAt: new Date().toISOString(),
    aRecord: {
      ok: aOk,
      found: aHasRecords
        ? aIpMatched
          ? aRes.data.join(', ')
          : `${aRes.data.join(', ')} (expected ${expectedIp})`
        : aRes.error,
    },
    mxRecord: {
      ok: mxMatched,
      found: mxRes.ok
        ? mxRes.data.map((m) => `${m.priority} ${m.exchange}`).join(', ')
        : mxRes.error,
    },
    spfRecord: {
      ok: spfOk,
      found: spfFound
        ? spfIpMatched
          ? spfFound
          : `${spfFound} (missing ip4:${expectedIp})`
        : txtRes.error || 'Not found',
    },
    dkimRecord: {
      ok: dkimMatched,
      found: dkimTxt || dkimRes.error || 'Not found',
    },
    dmarcRecord: {
      ok: Boolean(dmarcFound),
      found: dmarcFound || dmarcRes.error || 'Not found',
    },
  };

  const missingRecords = [];
  if (!report.aRecord.ok) missingRecords.push('A Record');
  if (!report.mxRecord.ok) missingRecords.push('MX Record');
  if (!report.spfRecord.ok) missingRecords.push('SPF');
  if (!report.dkimRecord.ok) missingRecords.push('DKIM');
  if (!report.dmarcRecord.ok) missingRecords.push('DMARC');

  report.allVerified = missingRecords.length === 0;
  report.missingRecords = missingRecords;

  domainDoc.lastDnsCheck = report;
  await domainDoc.save();

  return report;
}

function serializeDomain(doc, { includeDns = true, mailboxCount } = {}) {
  const base = {
    id: doc._id,
    domain: doc.domain,
    mailHost: doc.mailHost,
    dkimSelector: doc.dkimSelector,
    catchAllEnabled: doc.catchAllEnabled,
    isDefault: isDefaultPrimaryDomain(doc.domain),
    lastDnsCheck: doc.lastDnsCheck,
    createdAt: doc.createdAt,
  };
  if (typeof mailboxCount === 'number') {
    base.mailboxCount = mailboxCount;
  }
  if (includeDns) {
    base.dkimPublicKey = doc.dkimPublicKey;
    base.dnsRecords = buildDnsInstructions(doc);
  }
  return base;
}

function serializeMailbox(doc, actorUser = null) {
  const ownerId = actorUser ? getWorkspaceOwnerId(actorUser) : null;
  const isPrimaryAdmin = Boolean(
    actorUser &&
      (doc.address === actorUser.email ||
        (doc.memberUserId &&
          (String(doc.memberUserId) === String(actorUser._id) ||
            (ownerId && String(doc.memberUserId) === String(ownerId)))))
  );
  return {
    id: doc._id,
    domainId: doc.domainId,
    domain: doc.domain,
    address: doc.address,
    displayName: doc.displayName,
    hasLoginAccount: Boolean(doc.memberUserId),
    isPrimaryAdmin,
    isActive: doc.isActive,
    createdAt: doc.createdAt,
  };
}

async function listDomains(req, res, next) {
  try {
    if (!canManageMailboxes(req.user.role)) {
      const ownMailbox = await Mailbox.findOne({
        userId: req.user.adminUserId,
        address: req.user.mailboxAddress,
        isActive: true,
      });
      const ownDomain = ownMailbox
        ? await Domain.findById(ownMailbox.domainId).select('domain')
        : null;

      return res.json({
        domains: ownDomain ? [{ id: ownDomain._id, domain: ownDomain.domain }] : [],
        mailboxes: ownMailbox ? [serializeMailbox(ownMailbox)] : [],
      });
    }

    const ownerAdminId = getWorkspaceOwnerId(req.user);
    const isAdminUser = isAdminRole(req.user.role);

    const rawDomainSearch =
      typeof req.query.domainSearch === 'string'
        ? req.query.domainSearch
        : typeof req.query.search === 'string'
          ? req.query.search
          : '';
    const rawMailboxSearch =
      typeof req.query.mailboxSearch === 'string' ? req.query.mailboxSearch : '';
    const exactDomain = typeof req.query.domain === 'string' ? req.query.domain.trim().toLowerCase() : '';
    const exactDomainId =
      typeof req.query.domainId === 'string' && mongoose.isValidObjectId(req.query.domainId)
        ? req.query.domainId
        : '';
    const includeDns = isAdminUser && req.query.includeDns !== 'false';

    const dPage = Math.max(1, Number(req.query.domainPage) || 1);
    const dLimit = Math.min(200, Math.max(1, Number(req.query.domainLimit) || 50));
    const mPage = Math.max(1, Number(req.query.mailboxPage) || 1);
    const mLimit = Math.min(300, Math.max(1, Number(req.query.mailboxLimit) || 100));

    const domainFilter = await buildDomainScopeFilter(req.user, ownerAdminId);
    if (exactDomainId) {
      domainFilter._id = new mongoose.Types.ObjectId(exactDomainId);
    } else if (exactDomain) {
      domainFilter.domain = exactDomain;
    } else if (rawDomainSearch.trim()) {
      const escaped = rawDomainSearch.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      domainFilter.domain = new RegExp(escaped, 'i');
    }

    const mailboxFilter = buildMailboxScopeFilter(req.user, ownerAdminId);
    if (exactDomainId) {
      mailboxFilter.domainId = new mongoose.Types.ObjectId(exactDomainId);
    } else if (exactDomain) {
      mailboxFilter.domain = exactDomain;
    }
    if (rawMailboxSearch.trim()) {
      const escapedMb = rawMailboxSearch.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const mbRegex = new RegExp(escapedMb, 'i');
      mailboxFilter.$or = [{ address: mbRegex }, { displayName: mbRegex }];
    }

    const [domains, domainTotal, mailboxes, mailboxTotal] = await Promise.all([
      Domain.find(domainFilter)
        .select(includeDns ? '' : '-dkimPublicKey -encryptedDkimPrivateKey')
        .sort({ createdAt: 1 })
        .skip((dPage - 1) * dLimit)
        .limit(dLimit)
        .lean(),
      Domain.countDocuments(domainFilter),
      Mailbox.find(mailboxFilter)
        .sort({ createdAt: 1 })
        .skip((mPage - 1) * mLimit)
        .limit(mLimit)
        .lean(),
      Mailbox.countDocuments(mailboxFilter),
    ]);

    const pageDomainNames = domains.map((d) => d.domain);
    const countsAgg =
      pageDomainNames.length > 0
        ? await Mailbox.aggregate([
            {
              $match: buildMailboxScopeFilter(req.user, ownerAdminId, {
                domain: { $in: pageDomainNames },
              }),
            },
            { $group: { _id: '$domain', count: { $sum: 1 } } },
          ])
        : [];
    const countMap = new Map(countsAgg.map((c) => [c._id, c.count]));

    const serializedDomains = domains
      .map((d) => {
        if (!isAdminUser) {
          return {
            id: d._id,
            domain: d.domain,
            isDefault: isDefaultPrimaryDomain(d.domain),
            mailboxCount: countMap.get(d.domain) || 0,
            dnsVerified: Boolean(
              isLocalTestDomainName(d.domain) || d.lastDnsCheck?.allVerified
            ),
            missingRecords: Array.isArray(d.lastDnsCheck?.missingRecords)
              ? d.lastDnsCheck.missingRecords
              : [],
          };
        }
        return serializeDomain(d, {
          includeDns,
          mailboxCount: countMap.get(d.domain) || 0,
        });
      })
      .sort((a, b) => Number(Boolean(b.isDefault)) - Number(Boolean(a.isDefault)));

    return res.json({
      domains: serializedDomains,
      mailboxes: mailboxes.map((mb) => serializeMailbox(mb, req.user)),
      domainPagination: {
        page: dPage,
        limit: dLimit,
        total: domainTotal,
        pages: Math.max(1, Math.ceil(domainTotal / dLimit)),
      },
      mailboxPagination: {
        page: mPage,
        limit: mLimit,
        total: mailboxTotal,
        pages: Math.max(1, Math.ceil(mailboxTotal / mLimit)),
      },
    });
  } catch (err) { 
    next(err);
  }
}

async function createDomain(req, res, next) {
  try {
    const rawDomain = String(req.body?.domain || '').trim().toLowerCase();
    const rawHost = String(req.body?.mailHost || '').trim().toLowerCase();
    const catchAllEnabled =
      req.body?.catchAllEnabled !== undefined ? Boolean(req.body.catchAllEnabled) : false;

    if (!DOMAIN_REGEX.test(rawDomain)) {
      return res.status(400).json({
        message: 'Enter a valid domain name (e.g. mydomain.com or local.test)',
      });
    }

    const exists = await Domain.findOne({ domain: rawDomain });
    if (exists) {
      return res.status(409).json({ message: 'This domain is already registered on the server' });
    }

    const ownerAdminId = getWorkspaceOwnerId(req.user);
    const sharedMxHost = env.smtpSharedMxHost;
    const keys = generateDkimKeyPair();
    const domainDoc = await Domain.create({
      userId: ownerAdminId,
      createdBy: req.user._id,
      domain: rawDomain,
      mailHost: rawHost || sharedMxHost || `mail.${rawDomain}`,
      dkimSelector: 'default',
      dkimPublicKey: keys.publicKeyBase64,
      encryptedDkimPrivateKey: encryptSecret(keys.privateKeyPem),
      catchAllEnabled,
    });

    if (!isLocalTestDomainName(rawDomain)) {
      await runLiveDnsCheck(domainDoc).catch(() => {});
    }

    return res.status(201).json({ domain: serializeDomain(domainDoc) });
  } catch (err) {
    next(err);
  }
}

async function updateDomain(req, res, next) {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: 'Invalid domain ID' });
    }

    const updates = {};
    if (typeof req.body?.catchAllEnabled === 'boolean') {
      updates.catchAllEnabled = req.body.catchAllEnabled;
    }
    if (typeof req.body?.mailHost === 'string' && req.body.mailHost.trim()) {
      updates.mailHost = req.body.mailHost.trim().toLowerCase();
    }

    const ownerAdminId = getWorkspaceOwnerId(req.user);
    const domainDoc = await Domain.findOne(
      await buildDomainScopeFilter(req.user, ownerAdminId, { _id: req.params.id })
    );
    if (!domainDoc) return res.status(404).json({ message: 'Domain not found' });
    if (isDefaultPrimaryDomain(domainDoc.domain)) {
      return res.status(400).json({
        message: `Default domain (${domainDoc.domain}) cannot be modified.`,
      });
    }

    if (typeof updates.catchAllEnabled === 'boolean') {
      domainDoc.catchAllEnabled = updates.catchAllEnabled;
    }
    if (updates.mailHost) {
      domainDoc.mailHost = updates.mailHost;
    }
    await domainDoc.save();

    return res.json({ domain: serializeDomain(domainDoc) });
  } catch (err) {
    next(err);
  }
}

async function rotateDkim(req, res, next) {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: 'Invalid domain ID' });
    }

    const ownerAdminId = getWorkspaceOwnerId(req.user);
    const keys = generateDkimKeyPair();
    const updated = await Domain.findOneAndUpdate(
      await buildDomainScopeFilter(req.user, ownerAdminId, { _id: req.params.id }),
      {
        $set: {
          dkimPublicKey: keys.publicKeyBase64,
          encryptedDkimPrivateKey: encryptSecret(keys.privateKeyPem),
        },
      },
      { new: true }
    );
    if (!updated) return res.status(404).json({ message: 'Domain not found' });

    return res.json({ domain: serializeDomain(updated) });
  } catch (err) {
    next(err);
  }
}

async function verifyDomainDns(req, res, next) {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: 'Invalid domain ID' });
    }

    const ownerAdminId = getWorkspaceOwnerId(req.user);
    const domainDoc = await Domain.findOne(
      await buildDomainScopeFilter(req.user, ownerAdminId, { _id: req.params.id })
    );
    if (!domainDoc) return res.status(404).json({ message: 'Domain not found' });

    const report = await runLiveDnsCheck(domainDoc);

    return res.json({ report, domain: serializeDomain(domainDoc) });
  } catch (err) {
    next(err);
  }
}

async function removeDomainsWithData(adminUserId, domainDocs) {
  if (!domainDocs.length) return 0;

  const domainIds = domainDocs.map((d) => d._id);
  const domainNames = domainDocs.map((d) => d.domain);

  await Domain.deleteMany({ _id: { $in: domainIds }, userId: adminUserId });

  const domainMailboxes = await Mailbox.find({
    domainId: { $in: domainIds },
    userId: adminUserId,
  });
  const memberIds = domainMailboxes
    .map((m) => m.memberUserId)
    .filter((id) => id && String(id) !== String(adminUserId));

  if (memberIds.length > 0) {
    await RefreshToken.deleteMany({ userId: { $in: memberIds } });
    await User.deleteMany({ _id: { $in: memberIds }, role: 'user' });
  }

  const domainEmails = await Email.find({ userId: adminUserId, domain: { $in: domainNames } })
    .select('attachments.storageKey attachments.storagePath')
    .lean();

  await Mailbox.deleteMany({ domainId: { $in: domainIds }, userId: adminUserId });
  await Email.deleteMany({ userId: adminUserId, domain: { $in: domainNames } });
  await deleteUnreferencedAttachmentFiles(domainEmails);
  return domainDocs.length;
}

async function deleteDomain(req, res, next) {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: 'Invalid domain ID' });
    }

    const ownerAdminId = getWorkspaceOwnerId(req.user);
    const domainDoc = await Domain.findOne(
      await buildDomainScopeFilter(req.user, ownerAdminId, { _id: req.params.id })
    );
    if (!domainDoc) return res.status(404).json({ message: 'Domain not found' });
    if (isDefaultPrimaryDomain(domainDoc.domain)) {
      return res.status(400).json({
        message: `Default domain (${domainDoc.domain}) cannot be deleted.`,
      });
    }

    if (req.user.role !== 'super_admin') {
      const hasOtherMailboxes = await Mailbox.exists({
        domainId: domainDoc._id,
        userId: ownerAdminId,
        createdBy: { $ne: req.user._id },
      });
      if (hasOtherMailboxes) {
        return res.status(403).json({
          message:
            'Cannot delete a domain that contains mailboxes created by another admin or Super Admin.',
        });
      }
    }

    await removeDomainsWithData(ownerAdminId, [domainDoc]);
    return res.json({ message: 'Domain, mailboxes, and emails deleted' });
  } catch (err) {
    next(err);
  }
}

async function bulkDeleteDomains(req, res, next) {
  try {
    const rawIds = Array.isArray(req.body?.ids) ? req.body.ids : [];
    const uniqueValidIds = [...new Set(rawIds.map((id) => String(id || '').trim()))].filter((id) =>
      mongoose.isValidObjectId(id)
    );

    if (uniqueValidIds.length === 0) {
      return res.status(400).json({ message: 'Select at least one valid domain to delete' });
    }

    const ownerAdminId = getWorkspaceOwnerId(req.user);
    const domainDocs = await Domain.find(
      await buildDomainScopeFilter(req.user, ownerAdminId, { _id: { $in: uniqueValidIds } })
    );
    if (domainDocs.length === 0) {
      return res.status(404).json({ message: 'No matching domains found' });
    }
    if (domainDocs.some((d) => isDefaultPrimaryDomain(d.domain))) {
      return res.status(400).json({
        message: `Default domain (${env.primaryDomain}) cannot be deleted.`,
      });
    }

    if (req.user.role !== 'super_admin') {
      const hasOtherMailboxes = await Mailbox.exists({
        domainId: { $in: domainDocs.map((d) => d._id) },
        userId: ownerAdminId,
        createdBy: { $ne: req.user._id },
      });
      if (hasOtherMailboxes) {
        return res.status(403).json({
          message:
            'Cannot delete domains containing mailboxes created by another admin or Super Admin.',
        });
      }
    }

    const deletedCount = await removeDomainsWithData(ownerAdminId, domainDocs);
    return res.json({
      deletedCount,
      message: `${deletedCount} domain${deletedCount === 1 ? '' : 's'}, mailboxes, and emails deleted`,
    });
  } catch (err) {
    next(err);
  }
}

async function createMailbox(req, res, next) {
  try {
    const localPart = String(req.body?.localPart || '')
      .trim()
      .toLowerCase();
    const domainId = req.body?.domainId;
    const displayName = String(req.body?.displayName || '').trim();
    const password = String(req.body?.password || '');

    if (!/^[a-z0-9._+-]{1,64}$/.test(localPart)) {
      return res.status(400).json({
        message: 'Mailbox name may contain letters, numbers, dots, underscores, +, or hyphens',
      });
    }
    if (!mongoose.isValidObjectId(domainId)) {
      return res.status(400).json({ message: 'Valid domain is required' });
    }
    if (password.length < 6 || password.length > 128) {
      return res.status(400).json({
        message: 'Mailbox login password must be between 6 and 128 characters',
      });
    }

    const ownerAdminId = getWorkspaceOwnerId(req.user);
    const domainDoc = await Domain.findOne(
      await buildDomainScopeFilter(req.user, ownerAdminId, { _id: domainId })
    );
    if (!domainDoc) return res.status(404).json({ message: 'Domain not found' });

    if (!isLocalTestDomainName(domainDoc.domain)) {
      const dnsReport = await runLiveDnsCheck(domainDoc);
      if (!dnsReport.allVerified) {
        return res.status(400).json({
          code: 'DNS_NOT_VERIFIED',
          message: `Complete DNS setup for ${domainDoc.domain} before creating mailboxes. Missing/invalid: ${dnsReport.missingRecords.join(', ')}.`,
          report: dnsReport,
        });
      }
    }

    const address = `${localPart}@${domainDoc.domain}`;
    const [existingMailbox, existingUser] = await Promise.all([
      Mailbox.findOne({ address }),
      User.findOne({ email: address }),
    ]);
    if (existingMailbox || existingUser) {
      return res.status(409).json({ message: `Mailbox ${address} already exists` });
    }

    const memberUser = await User.create({
      name: displayName || localPart,
      email: address,
      password,
      role: 'user',
      adminUserId: ownerAdminId,
      createdBy: req.user._id,
      mailboxAddress: address,
      mustChangePassword: true,
    });

    try {
      const mailbox = await Mailbox.create({
        userId: ownerAdminId,
        memberUserId: memberUser._id,
        createdBy: req.user._id,
        domainId: domainDoc._id,
        domain: domainDoc.domain,
        address,
        displayName: displayName || localPart,
      });

      return res.status(201).json({ mailbox: serializeMailbox(mailbox) });
    } catch (mbErr) {
      await User.deleteOne({ _id: memberUser._id });
      throw mbErr;
    }
  } catch (err) {
    if (err.code === 11000) {
      return res.status(409).json({ message: 'This email address is already taken' });
    }
    next(err);
  }
}

async function resetMailboxPassword(req, res, next) {
  try {
    if (!mongoose.isValidObjectId(req.params.mailboxId)) {
      return res.status(400).json({ message: 'Invalid mailbox ID' });
    }

    const newPassword = String(req.body?.password || '');
    if (newPassword.length < 6 || newPassword.length > 128) {
      return res.status(400).json({ message: 'Password must be between 6 and 128 characters' });
    }

    const ownerAdminId = getWorkspaceOwnerId(req.user);
    const mailbox = await Mailbox.findOne(
      buildMailboxScopeFilter(req.user, ownerAdminId, { _id: req.params.mailboxId })
    );
    if (!mailbox) return res.status(404).json({ message: 'Mailbox not found' });

    let memberUser = mailbox.memberUserId
      ? await User.findById(mailbox.memberUserId)
      : await User.findOne({ email: mailbox.address });

    if (
      memberUser &&
      (String(memberUser._id) === String(req.user._id) ||
        String(memberUser._id) === String(ownerAdminId) ||
        memberUser.role !== 'user')
    ) {
      return res.status(400).json({
        message: 'Use Profile or Admin Management to update privileged account passwords.',
      });
    }

    if (memberUser) {
      memberUser.password = newPassword;
      memberUser.mustChangePassword = true;
      memberUser.tokenVersion = (memberUser.tokenVersion || 0) + 1;
      await memberUser.save();
      await RefreshToken.updateMany(
        { userId: memberUser._id, revokedAt: null },
        { $set: { revokedAt: new Date() } }
      );
    } else {
      memberUser = await User.create({
        name: mailbox.displayName || mailbox.address.split('@')[0],
        email: mailbox.address,
        password: newPassword,
        role: 'user',
        adminUserId: ownerAdminId,
        mailboxAddress: mailbox.address,
        mustChangePassword: true,
      });
      mailbox.memberUserId = memberUser._id;
      await mailbox.save();
    }

    return res.json({
      message: `Password updated for ${mailbox.address}`,
      mailbox: serializeMailbox(mailbox),
    });
  } catch (err) {
    next(err);
  }
}

async function updateMailbox(req, res, next) {
  try {
    if (!mongoose.isValidObjectId(req.params.mailboxId)) {
      return res.status(400).json({ message: 'Invalid mailbox ID' });
    }

    const ownerAdminId = getWorkspaceOwnerId(req.user);
    const mailbox = await Mailbox.findOne(
      buildMailboxScopeFilter(req.user, ownerAdminId, { _id: req.params.mailboxId })
    );
    if (!mailbox) return res.status(404).json({ message: 'Mailbox not found' });

    const isPrimaryAdmin =
      mailbox.address === req.user.email ||
      (mailbox.memberUserId &&
        (String(mailbox.memberUserId) === String(req.user._id) ||
          String(mailbox.memberUserId) === String(ownerAdminId)));
    if (isPrimaryAdmin) {
      return res.status(400).json({
        message: 'Primary admin mailbox cannot be renamed here.',
      });
    }

    const rawLocalPart = req.body?.localPart;
    const rawDisplayName = req.body?.displayName;
    const rawPassword = req.body?.password;

    const oldAddress = mailbox.address;
    let newAddress = oldAddress;

    if (typeof rawLocalPart === 'string') {
      const cleanLocal = rawLocalPart.trim().toLowerCase();
      if (!/^[a-z0-9._+-]{1,64}$/.test(cleanLocal)) {
        return res.status(400).json({
          message: 'Mailbox name may contain letters, numbers, dots, underscores, +, or hyphens',
        });
      }
      newAddress = `${cleanLocal}@${mailbox.domain}`;
    }

    if (newAddress !== oldAddress) {
      const [dupMailbox, dupUser] = await Promise.all([
        Mailbox.findOne({ address: newAddress, _id: { $ne: mailbox._id } }),
        User.findOne({
          email: newAddress,
          ...(mailbox.memberUserId ? { _id: { $ne: mailbox.memberUserId } } : {}),
        }),
      ]);
      if (dupMailbox || dupUser) {
        return res.status(409).json({ message: `Mailbox ${newAddress} already exists` });
      }
    }

    const hasPasswordUpdate = typeof rawPassword === 'string' && rawPassword.length > 0;
    if (hasPasswordUpdate && (rawPassword.length < 6 || rawPassword.length > 128)) {
      return res.status(400).json({ message: 'Password must be between 6 and 128 characters' });
    }

    let memberUser = mailbox.memberUserId
      ? await User.findById(mailbox.memberUserId)
      : await User.findOne({ email: oldAddress, role: 'user' });

    if (memberUser && memberUser.role !== 'user') {
      return res.status(403).json({
        message: 'Privileged admin accounts cannot be modified via mailbox management.',
      });
    }

    const cleanDisplayName =
      typeof rawDisplayName === 'string'
        ? rawDisplayName.trim() || newAddress.split('@')[0]
        : mailbox.displayName;

    mailbox.address = newAddress;
    mailbox.displayName = cleanDisplayName;

    if (memberUser) {
      memberUser.name = cleanDisplayName;
      memberUser.email = newAddress;
      memberUser.mailboxAddress = newAddress;
      if (hasPasswordUpdate) {
        memberUser.password = rawPassword;
        memberUser.mustChangePassword = true;
      }
      if (newAddress !== oldAddress || hasPasswordUpdate) {
        memberUser.tokenVersion = (memberUser.tokenVersion || 0) + 1;
      }
      await memberUser.save();

      if (newAddress !== oldAddress || hasPasswordUpdate) {
        await RefreshToken.updateMany(
          { userId: memberUser._id, revokedAt: null },
          { $set: { revokedAt: new Date() } }
        );
      }
    } else if (hasPasswordUpdate) {
      memberUser = await User.create({
        name: cleanDisplayName,
        email: newAddress,
        password: rawPassword,
        role: 'user',
        adminUserId: ownerAdminId,
        mailboxAddress: newAddress,
        mustChangePassword: true,
      });
      mailbox.memberUserId = memberUser._id;
    }

    await mailbox.save();

    if (newAddress !== oldAddress) {
      await Email.updateMany(
        { userId: ownerAdminId, mailboxAddress: oldAddress },
        { $set: { mailboxAddress: newAddress } }
      );
    }

    return res.json({
      message: `Updated ${newAddress}`,
      mailbox: serializeMailbox(mailbox, req.user),
    });
  } catch (err) {
    if (err.code === 11000) {
      return res.status(409).json({ message: 'This email address is already taken' });
    }
    next(err);
  }
}

async function deleteMailbox(req, res, next) {
  try {
    if (!mongoose.isValidObjectId(req.params.mailboxId)) {
      return res.status(400).json({ message: 'Invalid mailbox ID' });
    }

    const ownerAdminId = getWorkspaceOwnerId(req.user);
    const mailbox = await Mailbox.findOne(
      buildMailboxScopeFilter(req.user, ownerAdminId, { _id: req.params.mailboxId })
    );
    if (!mailbox) return res.status(404).json({ message: 'Mailbox not found' });

    if (
      mailbox.address === req.user.email ||
      (mailbox.memberUserId &&
        (String(mailbox.memberUserId) === String(req.user._id) ||
          String(mailbox.memberUserId) === String(ownerAdminId)))
    ) {
      return res.status(400).json({ message: 'Cannot delete the primary admin mailbox' });
    }

    if (mailbox.memberUserId) {
      const targetUser = await User.findById(mailbox.memberUserId).select('role');
      if (targetUser && targetUser.role !== 'user') {
        return res.status(403).json({
          message: 'Privileged admin accounts cannot be deleted via mailbox management.',
        });
      }
      await RefreshToken.deleteMany({ userId: mailbox.memberUserId });
      await User.deleteOne({ _id: mailbox.memberUserId, role: 'user' });
    } else {
      const legacyMember = await User.findOne({ email: mailbox.address, role: 'user' }).select(
        '_id'
      );
      if (legacyMember) {
        await RefreshToken.deleteMany({ userId: legacyMember._id });
        await User.deleteOne({ _id: legacyMember._id, role: 'user' });
      }
    }

    const mailboxEmails = await Email.find({
      userId: ownerAdminId,
      mailboxAddress: mailbox.address,
    })
      .select('attachments.storageKey attachments.storagePath')
      .lean();

    const emailCleanup = await Email.deleteMany({
      userId: ownerAdminId,
      mailboxAddress: mailbox.address,
    });
    await deleteUnreferencedAttachmentFiles(mailboxEmails);
    await Mailbox.deleteOne({ _id: mailbox._id });
    return res.json({
      message: `Mailbox ${mailbox.address} removed`,
      deletedEmailsCount: emailCleanup.deletedCount || 0,
    });
  } catch (err) {
    next(err);
  }
}

module.exports = {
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
};
