const dns = require('dns').promises;
const nodemailer = require('nodemailer');
const Domain = require('../domains/domain.model');
const Mailbox = require('../domains/mailbox.model');
const User = require('../auth/auth.model');
const Email = require('../mail/email.model');
const { decryptSecret } = require('../../utils/crypto');
const env = require('../../config/env');

const RETRY_DELAYS_MS = [60 * 1000, 5 * 60 * 1000, 15 * 60 * 1000];

function isTransientSmtpError(err) {
  const code = String(err?.code || '');
  const responseCode = Number(err?.responseCode || 0);
  const msg = String(err?.message || '');
  if (responseCode >= 400 && responseCode < 500) return true;
  if (/^(421|450|451|452)\b|\b4\.\d+\.\d+\b|greylist|try again|rate.?limit|too busy|temporar/i.test(msg)) {
    return true;
  }
  return code === 'EAI_AGAIN' || code === 'ECONNRESET';
}

function getOutboundHeloHost(domainDoc) {
  return (
    String(
      env.smtpHeloHost ||
        env.smtpSharedMxHost ||
        domainDoc?.mailHost ||
        domainDoc?.domain ||
        env.mailDomain ||
        ''
    ).trim() || undefined
  );
}

function buildDkimConfig(domainDoc) {
  const privateKey = domainDoc?.encryptedDkimPrivateKey
    ? decryptSecret(domainDoc.encryptedDkimPrivateKey)
    : '';
  if (!domainDoc || !privateKey) return undefined;
  return {
    domainName: domainDoc.domain,
    keySelector: domainDoc.dkimSelector || 'default',
    privateKey,
  };
}

async function deliverExternalDomain({
  rcptDomain,
  domainRecipients,
  heloName,
  dkimConfig,
  fromName,
  fromAddress,
  toList,
  ccList,
  subject,
  text,
  html,
  inReplyTo,
  attachments = [],
}) {
  const mxRecords = await dns.resolveMx(rcptDomain);
  mxRecords.sort((a, b) => a.priority - b.priority);

  if (!mxRecords.length) {
    const noMxErr = new Error(`Domain ${rcptDomain} has no MX mail records`);
    noMxErr.code = 'ENODATA';
    throw noMxErr;
  }

  let mxErr = null;
  const ipFamily = env.smtpIpFamily;
  for (const mx of mxRecords.slice(0, 3)) {
    try {
      let connectHost = mx.exchange;
      if (ipFamily === 4) {
        const v4 = await dns.resolve4(mx.exchange).catch(() => []);
        if (v4.length > 0) connectHost = v4[0];
      } else if (ipFamily === 6) {
        const v6 = await dns.resolve6(mx.exchange).catch(() => []);
        if (v6.length > 0) connectHost = v6[0];
      }

      const transporter = nodemailer.createTransport({
        host: connectHost,
        port: 25,
        name: heloName,
        secure: false,
        connectionTimeout: 10000,
        greetingTimeout: 10000,
        socketTimeout: 15000,
        tls: {
          servername: mx.exchange,
          rejectUnauthorized: env.smtpStrictTls,
        },
        dkim: dkimConfig,
      });

      const info = await transporter.sendMail({
        envelope: {
          from: fromAddress,
          to: domainRecipients,
        },
        from: `"${fromName.replace(/"/g, '')}" <${fromAddress}>`,
        to: toList.join(', '),
        cc: ccList.length ? ccList.join(', ') : undefined,
        subject,
        text: text || '',
        html,
        inReplyTo: inReplyTo || undefined,
        attachments: attachments.length ? attachments : undefined,
      });

      return { ok: true, messageId: info.messageId || '' };
    } catch (err) {
      mxErr = err;
    }
  }

  throw mxErr || new Error(`Failed to deliver to ${rcptDomain}`);
}

const EMAIL_FORMAT_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function isLocalTestDomain(domain) {
  const defaultDomain = env.mailDomain;
  return domain === defaultDomain || domain.endsWith('.test') || domain.endsWith('.local');
}

function isExternalSmtpEnabled() {
  return Boolean(env.serverPublicIp) || env.allowExternalSmtp;
}

/**
 * Classifies a single recipient address as local, external, or missing/invalid.
 */
async function classifyRecipient(rawAddress) {
  const address = String(rawAddress || '').trim().toLowerCase();
  if (!EMAIL_FORMAT_REGEX.test(address)) {
    return {
      mode: 'missing',
      address,
      reason: `Invalid email address "${address}".`,
    };
  }

  const rcptDomain = address.split('@')[1] || '';

  const [activeMailbox, adminUser, domainDoc] = await Promise.all([
    Mailbox.findOne({ address, isActive: true }).select('_id domain').lean(),
    User.findOne({
      email: address,
      role: { $in: ['super_admin', 'admin', 'hrm'] },
      isActive: { $ne: false },
    })
      .select('_id')
      .lean(),
    Domain.findOne({ domain: rcptDomain }).select('domain catchAllEnabled').lean(),
  ]);

  if (activeMailbox || adminUser) {
    return { mode: 'local', address, domain: rcptDomain };
  }

  if (domainDoc) {
    if (domainDoc.catchAllEnabled) {
      return { mode: 'local', address, domain: rcptDomain };
    }
    return {
      mode: 'missing',
      address,
      reason: `Email address "${address}" does not exist.`,
    };
  }

  if (isLocalTestDomain(rcptDomain)) {
    return {
      mode: 'missing',
      address,
      reason: `Email address "${address}" does not exist.`,
    };
  }

  if (!isExternalSmtpEnabled()) {
    return {
      mode: 'missing',
      address,
      reason: `Email address "${address}" does not exist on this server.`,
    };
  }

  return { mode: 'external', address, domain: rcptDomain };
}

/**
 * Sends an email directly to the recipient's mail server (MX lookup + Port 25 + DKIM),
 * or routes locally via 127.0.0.1:SMTP_PORT for hosted domains and registered local users.
 */
async function sendDirectEmail({
  domainDoc,
  fromName,
  fromAddress,
  toList,
  ccList = [],
  bccList = [],
  envelopeRecipients = null,
  subject,
  text,
  html,
  inReplyTo,
  attachments = [],
}) {
  const dkimConfig = buildDkimConfig(domainDoc);
  const heloName = getOutboundHeloHost(domainDoc);

  const rawRecipients =
    Array.isArray(envelopeRecipients) && envelopeRecipients.length > 0
      ? envelopeRecipients
      : [...toList, ...ccList, ...bccList];
  const allRecipients = [
    ...new Set(rawRecipients.map((r) => String(r || '').trim().toLowerCase()).filter(Boolean)),
  ];
  const classifications = await Promise.all(allRecipients.map(classifyRecipient));

  const missingRecipients = classifications.filter((c) => c.mode === 'missing');
  if (missingRecipients.length > 0) {
    return {
      messageId: '',
      deliveryStatus: 'failed',
      errorCode: 'RECIPIENT_NOT_FOUND',
      deliveryError: missingRecipients.map((m) => m.reason).join(' '),
    };
  }

  const localRecipients = classifications.filter((c) => c.mode === 'local').map((c) => c.address);
  const externalByDomain = new Map();
  for (const item of classifications) {
    if (item.mode !== 'external') continue;
    if (!externalByDomain.has(item.domain)) externalByDomain.set(item.domain, []);
    externalByDomain.get(item.domain).push(item.address);
  }

  let overallStatus = 'local';
  let lastMessageId = '';
  let errorCode = '';
  const errors = [];
  const queuedTargets = [];

  if (localRecipients.length > 0) {
    try {
      const transporter = nodemailer.createTransport({
        host: '127.0.0.1',
        port: env.smtpPort,
        secure: false,
        tls: { rejectUnauthorized: false },
        dkim: dkimConfig,
      });

      const info = await transporter.sendMail({
        envelope: {
          from: fromAddress,
          to: localRecipients,
        },
        from: `"${fromName.replace(/"/g, '')}" <${fromAddress}>`,
        to: toList.join(', '),
        cc: ccList.length ? ccList.join(', ') : undefined,
        subject,
        text: text || '',
        html,
        inReplyTo: inReplyTo || undefined,
        attachments: attachments.length ? attachments : undefined,
      });

      lastMessageId = info.messageId || lastMessageId;
    } catch (err) {
      overallStatus = 'failed';
      const isMissingMailbox = /550|does not exist|no such user/i.test(err.message || '');
      if (isMissingMailbox) errorCode = 'RECIPIENT_NOT_FOUND';
      errors.push(
        isMissingMailbox
          ? `Email address does not exist (${err.message}).`
          : `Local delivery failed: ${err.message}`
      );
    }
  }

  for (const [rcptDomain, domainRecipients] of externalByDomain.entries()) {
    try {
      const sent = await deliverExternalDomain({
        rcptDomain,
        domainRecipients,
        heloName,
        dkimConfig,
        fromName,
        fromAddress,
        toList,
        ccList,
        subject,
        text,
        html,
        inReplyTo,
        attachments,
      });
      lastMessageId = sent.messageId || lastMessageId;
      if (overallStatus !== 'failed' && overallStatus !== 'queued') {
        overallStatus = 'delivered';
      }
    } catch (err) {
      const rawMsg = err.message || '';
      const isNoSuchDomainOrUser =
        /ENOTFOUND|ENODATA/i.test(err.code || '') ||
        /5\.1\.1|does not exist|no such user|user unknown|unknown user|mailbox unavailable|invalid mailbox|recipient.*rejected/i.test(
          rawMsg
        );

      if (!isNoSuchDomainOrUser && isTransientSmtpError(err)) {
        queuedTargets.push({ rcptDomain, domainRecipients });
        if (overallStatus !== 'failed') {
          overallStatus = 'queued';
        }
        errors.push(`${rcptDomain}: Deferred (${rawMsg}); scheduled automatic retry.`);
        continue;
      }

      overallStatus = 'failed';
      const isPolicyOrPtr = !isNoSuchDomainOrUser && /550|PTR|IPv6AuthError|SPF|DKIM|5\.7\.1/i.test(rawMsg);
      const isNetworkBlock =
        !isNoSuchDomainOrUser && /ETIMEDOUT|ECONNREFUSED|EACCES/i.test(err.code || rawMsg);

      if (isNoSuchDomainOrUser) {
        errorCode = errorCode || 'RECIPIENT_NOT_FOUND';
        errors.push(`Email address "${domainRecipients.join(', ')}" does not exist.`);
      } else {
        const hint = isPolicyOrPtr
          ? ' (Gmail/external servers reject mail from @local.test or home IPs without Reverse DNS PTR + SPF + DKIM. Use a real domain on a Cloud VPS with PTR/SPF/DKIM configured, or test locally between your own mailboxes.)'
          : isNetworkBlock
            ? ' (Outbound Port 25 is typically blocked on home Wi-Fi/local PCs; deploy on a Port-25-open Cloud VPS with MX/SPF/DKIM/PTR DNS for direct internet delivery.)'
            : '';
        errors.push(`${rcptDomain}: ${rawMsg}${hint}`);
      }
    }
  }

  return {
    messageId: lastMessageId,
    deliveryStatus: overallStatus,
    errorCode,
    deliveryError: errors.join('; '),
    queuedTargets,
  };
}

function scheduleExternalRetry({
  emailId,
  domainDoc,
  fromName,
  fromAddress,
  toList,
  ccList,
  queuedTargets,
  subject,
  text,
  html,
  inReplyTo,
  attachments = [],
  io,
}) {
  if (!emailId || !Array.isArray(queuedTargets) || queuedTargets.length === 0) return;

  const dkimConfig = buildDkimConfig(domainDoc);
  const heloName = getOutboundHeloHost(domainDoc);

  const attemptDelivery = async (pendingTargets, attemptIndex) => {
    const nextPending = [];
    const permanentErrors = [];
    let latestMessageId = '';

    for (const target of pendingTargets) {
      try {
        const sent = await deliverExternalDomain({
          rcptDomain: target.rcptDomain,
          domainRecipients: target.domainRecipients,
          heloName,
          dkimConfig,
          fromName,
          fromAddress,
          toList,
          ccList,
          subject,
          text,
          html,
          inReplyTo,
          attachments,
        });
        latestMessageId = sent.messageId || latestMessageId;
      } catch (err) {
        if (isTransientSmtpError(err) && attemptIndex + 1 < RETRY_DELAYS_MS.length) {
          nextPending.push(target);
        } else {
          permanentErrors.push(`${target.rcptDomain}: ${err.message}`);
        }
      }
    }

    if (nextPending.length > 0 && attemptIndex + 1 < RETRY_DELAYS_MS.length) {
      const nextDelay = RETRY_DELAYS_MS[attemptIndex + 1];
      const timer = setTimeout(() => {
        attemptDelivery(nextPending, attemptIndex + 1).catch(() => {});
      }, nextDelay);
      timer.unref?.();
      return;
    }

    const finalStatus = permanentErrors.length > 0 ? 'failed' : 'delivered';
    const updated = await Email.findByIdAndUpdate(
      emailId,
      {
        $set: {
          deliveryStatus: finalStatus,
          deliveryError: permanentErrors.join('; '),
          ...(latestMessageId ? { messageId: latestMessageId } : {}),
        },
      },
      { new: true }
    ).lean();

    if (updated && io) {
      const payload = {
        _id: updated._id,
        deliveryStatus: updated.deliveryStatus,
        deliveryError: updated.deliveryError,
      };
      if (updated.mailboxAddress) {
        io.to(`mailbox:${updated.mailboxAddress}`).emit('email_status_updated', payload);
      }
    }
  };

  const firstTimer = setTimeout(() => {
    attemptDelivery(queuedTargets, 0).catch(() => {});
  }, RETRY_DELAYS_MS[0]);
  firstTimer.unref?.();
}

module.exports = { sendDirectEmail, classifyRecipient, scheduleExternalRetry };
