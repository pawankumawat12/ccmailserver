const fs = require('fs');
const { SMTPServer } = require('smtp-server');
const User = require('../auth/auth.model');
const Domain = require('../domains/domain.model');
const Mailbox = require('../domains/mailbox.model');
const Email = require('../mail/email.model');
const { parseRawEmail } = require('../mail/mail.helpers');
const {
  deleteEmailAttachmentFiles,
  buildNodemailerAttachments,
} = require('../mail/attachment.storage');
const { sendDirectEmail, scheduleExternalRetry } = require('./outbound.service');
const {
  checkAppPasswordRateLimit,
  verifyAppPasswordCredentials,
} = require('../auth/appPassword.service');
const { getWorkspaceOwnerId } = require('../../utils/authMiddleware');
const {
  calculateEmailSizeBytes,
  checkMailboxQuota,
  triggerStorageAlertAsync,
} = require('../mail/storageQuota.service');
const env = require('../../config/env');

const MAX_SMTP_BYTES = env.smtpMaxBytes; // 35 MB default (fits 20 MB attachments in base64 MIME)
const MAX_RECIPIENTS = 50;

/**
 * Resolves a single recipient address to its owning user & mailbox.
 */
async function resolveSingleRecipient(addr) {
  const mailbox = await Mailbox.findOne({ address: addr, isActive: true });
  if (mailbox) {
    return {
      userId: mailbox.userId,
      notifyUserId: mailbox.memberUserId || mailbox.userId,
      domain: mailbox.domain,
      mailboxAddress: mailbox.address,
    };
  }

  const domainName = addr.split('@')[1] || '';
  if (domainName) {
    const domainDoc = await Domain.findOne({ domain: domainName });
    if (domainDoc) {
      if (domainDoc.catchAllEnabled) {
        return { userId: domainDoc.userId, domain: domainDoc.domain, mailboxAddress: addr };
      }
      const adminOnDomain = await User.findOne({
        email: addr,
        role: { $in: ['super_admin', 'admin', 'hrm'] },
        isActive: { $ne: false },
      });
      if (adminOnDomain) {
        return {
          userId: getWorkspaceOwnerId(adminOnDomain),
          notifyUserId: adminOnDomain._id,
          domain: domainDoc.domain,
          mailboxAddress: addr,
        };
      }
      // Domain exists with catch-all disabled and no matching mailbox
      return null;
    }
  }

  const exactUser = await User.findOne({
    email: addr,
    role: { $in: ['super_admin', 'admin', 'hrm'] },
    isActive: { $ne: false },
  });
  if (exactUser) {
    return {
      userId: getWorkspaceOwnerId(exactUser),
      notifyUserId: exactUser._id,
      domain: domainName || 'local.test',
      mailboxAddress: addr,
    };
  }

  if (env.strictLocalDomains) {
    return null;
  }

  if (domainName) {
    const catchAllUser = await User.findOne({ catchAllDomains: domainName });
    if (catchAllUser) {
      return {
        userId: getWorkspaceOwnerId(catchAllUser),
        domain: domainName,
        mailboxAddress: addr,
      };
    }
  }

  const fallbackUser = await User.findOne({ role: { $in: ['super_admin', 'admin'] } }).sort({
    createdAt: 1,
  });
  if (!fallbackUser) return null;

  return {
    userId: getWorkspaceOwnerId(fallbackUser),
    domain: domainName || env.mailDomain,
    mailboxAddress: addr,
  };
}

/**
 * Resolves unique (userId, mailboxAddress) delivery targets for all recipients.
 */
async function resolveTargetsForRecipients(recipientAddresses) {
  const seen = new Set();
  const targets = [];

  for (const addr of recipientAddresses) {
    const resolved = await resolveSingleRecipient(addr);
    if (!resolved) continue;
    const key = `${resolved.userId}:${resolved.mailboxAddress}`;
    if (seen.has(key)) continue;
    seen.add(key);
    targets.push(resolved);
  }

  return targets;
}

function loadTlsOptions() {
  const keyPath = env.smtpTlsKeyPath;
  const certPath = env.smtpTlsCertPath;
  const caPath = env.smtpTlsCaPath;

  if (!keyPath || !certPath) return null;
  try {
    if (!fs.existsSync(keyPath) || !fs.existsSync(certPath)) {
      console.warn('[SMTP] TLS cert/key path configured but file not found; falling back to non-TLS.');
      return null;
    }
    const tls = {
      key: fs.readFileSync(keyPath),
      cert: fs.readFileSync(certPath),
    };
    if (caPath && fs.existsSync(caPath)) {
      tls.ca = fs.readFileSync(caPath);
    }
    return tls;
  } catch (err) {
    console.warn('[SMTP] Failed to load TLS certs; falling back to non-TLS:', err.message);
    return null;
  }
}

/**
 * Starts the built-in Node.js SMTP receiver for your own domains.
 */
function startSmtpServer(io) {
  const port = env.smtpPort;
  const host = env.smtpHost;
  const tlsOptions = loadTlsOptions();

  const server = new SMTPServer({
    authOptional: true,
    ...(tlsOptions ? tlsOptions : { disabledCommands: ['STARTTLS'] }),
    size: MAX_SMTP_BYTES,
    onConnect(session, callback) {
      console.log(`[SMTP] onConnect ${session.remoteAddress} (session: ${session.id})`);
      return callback();
    },
    onMailFrom(address, session, callback) {
      const addr = String(address?.address || '').trim();
      if (addr && (!addr.includes('@') || addr.length > 254)) {
        const err = new Error('Invalid sender address');
        err.responseCode = 550;
        return callback(err);
      }
      console.log(`[SMTP] onMailFrom ${addr || '<>'} (session: ${session.id})`);
      return callback();
    },
    async onRcptTo(address, session, callback) {
      try {
        const addr = String(address?.address || '').trim().toLowerCase();
        if (!addr || !addr.includes('@') || addr.length > 254) {
          const err = new Error('Invalid recipient address');
          err.responseCode = 550;
          return callback(err);
        }
        if ((session.envelope?.rcptTo?.length || 0) >= MAX_RECIPIENTS) {
          const err = new Error('Too many recipients');
          err.responseCode = 452;
          return callback(err);
        }

        const domainName = addr.split('@')[1] || '';
        const domainDoc = domainName ? await Domain.findOne({ domain: domainName }) : null;
        if (domainDoc && !domainDoc.catchAllEnabled) {
          const [mailboxExists, adminExists] = await Promise.all([
            Mailbox.exists({ address: addr, isActive: true }),
            User.exists({
              email: addr,
              role: { $in: ['super_admin', 'admin', 'hrm'] },
              isActive: { $ne: false },
            }),
          ]);
          if (!mailboxExists && !adminExists) {
            const err = new Error(`Mailbox ${addr} does not exist`);
            err.responseCode = 550;
            return callback(err);
          }
        }

        if (env.strictLocalDomains) {
          const targets = await resolveTargetsForRecipients([addr]);
          if (targets.length === 0) {
            const err = new Error(`Relay access denied for ${addr}`);
            err.responseCode = 550;
            return callback(err);
          }
        }

        console.log(`[SMTP] onRcptTo ${addr} (session: ${session.id})`);
        return callback();
      } catch (err) {
        return callback(err);
      }
    },
    onData(stream, session, callback) {
      const chunks = [];
      let totalBytes = 0;
      let settled = false;

      const finish = (err) => {
        if (settled) return;
        settled = true;
        callback(err);
      };

      stream.on('error', (err) => {
        console.error('[SMTP] Stream error:', err.message);
        finish(err);
      });

      stream.on('data', (chunk) => {
        totalBytes += chunk.length;
        if (totalBytes <= MAX_SMTP_BYTES) {
          chunks.push(chunk);
        }
      });

      stream.on('end', async () => {
        if (settled) return;

        if (stream.sizeExceeded || totalBytes > MAX_SMTP_BYTES) {
          const err = new Error('Message size exceeds maximum allowed limit');
          err.responseCode = 552;
          return finish(err);
        }

        let parsed = null;
        let savedAny = false;
        try {
          const rawBuffer = Buffer.concat(chunks);
          parsed = await parseRawEmail(rawBuffer);

          const envelopeRecipients = (session.envelope?.rcptTo || [])
            .map((r) => String(r.address || '').trim().toLowerCase())
            .filter(Boolean);

          const parsedRecipients = parsed.to.map((t) => t.address).filter(Boolean);
          // Route strictly by SMTP envelope RCPT TO (fallback to To header only if envelope empty)
          const allRecipients =
            envelopeRecipients.length > 0 ? [...new Set(envelopeRecipients)] : [...new Set(parsedRecipients)];

          if (parsed.to.length === 0 && envelopeRecipients.length > 0) {
            parsed.to = envelopeRecipients.map((address) => ({ name: '', address }));
          }

          if (!parsed.from?.address && session.envelope?.mailFrom?.address) {
            parsed.from = {
              name: '',
              address: String(session.envelope.mailFrom.address).toLowerCase(),
            };
          }

          const targets = await resolveTargetsForRecipients(allRecipients);
          if (targets.length === 0) {
            await deleteEmailAttachmentFiles([parsed]);
            console.warn('[SMTP] Mail received but no matching mailbox/domain user exists.');
            return finish();
          }

          const incomingSizeBytes = calculateEmailSizeBytes(parsed);
          const eligibleTargets = [];
          for (const target of targets) {
            const quota = await checkMailboxQuota({
              ownerAdminId: target.userId,
              mailboxAddress: target.mailboxAddress,
              deltaBytes: incomingSizeBytes,
            });
            if (quota.allowed) {
              eligibleTargets.push(target);
            } else {
              triggerStorageAlertAsync({
                ownerAdminId: target.userId,
                mailboxAddress: target.mailboxAddress,
              });
              console.warn(
                `[SMTP] Rejected incoming email for ${target.mailboxAddress}: ${
                  quota.isBlocked ? 'workspace trial expired' : 'plan storage quota exceeded'
                }`
              );
            }
          }

          if (eligibleTargets.length === 0) {
            await deleteEmailAttachmentFiles([parsed]);
            const quotaErr = new Error('5.2.2 Mailbox full / storage quota exceeded');
            quotaErr.responseCode = 552;
            return finish(quotaErr);
          }

          for (const target of eligibleTargets) {
            const saved = await Email.create({
              userId: target.userId,
              domain: target.domain,
              mailboxAddress: target.mailboxAddress,
              messageId: parsed.messageId,
              inReplyTo: parsed.inReplyTo,
              from: parsed.from,
              to: parsed.to,
              cc: parsed.cc,
              subject: parsed.subject,
              snippet: parsed.snippet,
              text: parsed.text,
              html: parsed.html,
              attachments: parsed.attachments,
              sizeBytes: incomingSizeBytes,
              folder: 'inbox',
              deliveryStatus: 'received',
              isRead: false,
              date: parsed.date,
            });
            savedAny = true;
            triggerStorageAlertAsync({
              ownerAdminId: target.userId,
              mailboxAddress: target.mailboxAddress,
            });

            if (io) {
              const payload = {
                _id: saved._id,
                domain: saved.domain,
                mailboxAddress: saved.mailboxAddress,
                from: saved.from,
                to: saved.to,
                subject: saved.subject,
                snippet: saved.snippet,
                folder: saved.folder,
                deliveryStatus: saved.deliveryStatus,
                isRead: saved.isRead,
                isStarred: saved.isStarred,
                date: saved.date,
                hasAttachments: saved.attachments.length > 0,
              };
              if (target.mailboxAddress) {
                io.to(`mailbox:${target.mailboxAddress}`).emit('new_email', payload);
              } else if (target.notifyUserId || target.userId) {
                io.to(`user:${target.notifyUserId || target.userId}`).emit('new_email', payload);
              }
            }

            console.log(
              `[SMTP] Stored incoming email for ${target.mailboxAddress} | Subject: ${saved.subject}`
            );
          }
          finish();
        } catch (err) {
          if (parsed && !savedAny) {
            await deleteEmailAttachmentFiles([parsed]);
          }
          console.error('[SMTP] Failed to process incoming email:', err);
          finish(err);
        }
      });
    },
  });

  server.on('error', (err) => {
    console.error('[SMTP] Server error:', err.message);
  });

  server.listen(port, host, () => {
    console.log(
      `[SMTP] Standalone Mail Server listening on ${host}:${port} (STARTTLS: ${
        tlsOptions ? 'enabled' : 'disabled'
      })`
    );
  });

  return server;
}

/**
 * Starts the authenticated SMTP Submission server (Port 587) for external projects using App Passwords.
 */
function startSmtpSubmissionServer(io) {
  const port = env.smtpSubmissionPort;
  const host = env.smtpSubmissionHost;
  const tlsOptions = loadTlsOptions();

  if (env.isProduction && !tlsOptions) {
    console.warn(
      '[SMTP-587] WARNING: TLS cert/key not configured. Configure SMTP_TLS_CERT_PATH & SMTP_TLS_KEY_PATH to enforce STARTTLS on submission port.'
    );
  }

  const server = new SMTPServer({
    authOptional: false,
    authMethods: ['PLAIN', 'LOGIN'],
    ...(tlsOptions
      ? { ...tlsOptions, allowInsecureAuth: false }
      : { disabledCommands: ['STARTTLS'], allowInsecureAuth: !env.isProduction }),
    size: MAX_SMTP_BYTES,
    onConnect(session, callback) {
      console.log(`[SMTP-587] onConnect ${session.remoteAddress} (session: ${session.id})`);
      return callback();
    },
    async onAuth(auth, session, callback) {
      try {
        const verified = await verifyAppPasswordCredentials(auth.username, auth.password);
        if (!verified) {
          const err = new Error('Invalid email or app password');
          err.responseCode = 535;
          return callback(err);
        }
        return callback(null, { user: verified });
      } catch (err) {
        console.error('[SMTP-587] onAuth error:', err.message);
        const authErr = new Error('Authentication service unavailable');
        authErr.responseCode = 454;
        return callback(authErr);
      }
    },
    onMailFrom(address, session, callback) {
      const sender = String(address?.address || '').trim().toLowerCase();
      const allowedSender = session.user?.ownAddress || '';
      if (!allowedSender || sender !== allowedSender) {
        const err = new Error(`Sender address must match authenticated account (${allowedSender})`);
        err.responseCode = 553;
        return callback(err);
      }
      return callback();
    },
    onRcptTo(address, session, callback) {
      const rcpt = String(address?.address || '').trim().toLowerCase();
      if (!rcpt || !rcpt.includes('@') || rcpt.length > 254) {
        const err = new Error('Invalid recipient address');
        err.responseCode = 550;
        return callback(err);
      }
      if ((session.envelope?.rcptTo?.length || 0) >= MAX_RECIPIENTS) {
        const err = new Error('Too many recipients');
        err.responseCode = 452;
        return callback(err);
      }
      return callback();
    },
    onData(stream, session, callback) {
      const chunks = [];
      let totalBytes = 0;
      let settled = false;

      const finish = (err) => {
        if (settled) return;
        settled = true;
        callback(err);
      };

      stream.on('error', (err) => finish(err));
      stream.on('data', (chunk) => {
        totalBytes += chunk.length;
        if (totalBytes <= MAX_SMTP_BYTES) {
          chunks.push(chunk);
        }
      });

      stream.on('end', async () => {
        if (settled) return;
        if (stream.sizeExceeded || totalBytes > MAX_SMTP_BYTES) {
          const err = new Error('Message size exceeds maximum allowed limit');
          err.responseCode = 552;
          return finish(err);
        }

        const authCtx = session.user;
        if (!authCtx?.ownAddress || !authCtx?.appPassword?._id) {
          const err = new Error('Authentication required');
          err.responseCode = 530;
          return finish(err);
        }

        const rate = checkAppPasswordRateLimit(authCtx.appPassword._id);
        if (!rate.allowed) {
          const err = new Error(`Rate limit exceeded (${rate.limit} emails/hour)`);
          err.responseCode = 450;
          return finish(err);
        }

        let parsed = null;
        let savedToDb = false;
        try {
          const rawBuffer = Buffer.concat(chunks);
          parsed = await parseRawEmail(rawBuffer);

          const envelopeRecipients = (session.envelope?.rcptTo || [])
            .map((r) => String(r.address || '').trim().toLowerCase())
            .filter(Boolean);
          const envelopeSet = new Set(envelopeRecipients);
          const toAddresses = parsed.to
            .map((t) => t.address)
            .filter((addr) => addr && envelopeSet.has(addr));
          const ccAddresses = parsed.cc
            .map((c) => c.address)
            .filter((addr) => addr && envelopeSet.has(addr));

          const toList = toAddresses.length ? toAddresses : [];
          const ccList = ccAddresses;
          const visibleSet = new Set([...toList, ...ccList]);
          const bccList = envelopeRecipients.filter((addr) => !visibleSet.has(addr));
          const displayTo = parsed.to.map((t) => t.address).filter(Boolean);
          const displayCc = parsed.cc.map((c) => c.address).filter(Boolean);

          const senderEmail = authCtx.ownAddress;
          const ownerAdminId = authCtx.ownerAdminId;
          const matchedMailbox = await Mailbox.findOne({
            userId: ownerAdminId,
            address: senderEmail,
            isActive: true,
          });
          const senderDomainName = senderEmail.split('@')[1] || env.primaryDomain;
          const ownedDomain = matchedMailbox
            ? await Domain.findOne({ _id: matchedMailbox.domainId, userId: ownerAdminId })
            : await Domain.findOne({ domain: senderDomainName, userId: ownerAdminId });
          const senderName =
            parsed.from?.name ||
            matchedMailbox?.displayName ||
            authCtx.user?.name ||
            senderEmail.split('@')[0];

          const mailHtml =
            parsed.html ||
            (parsed.text
              ? `<p>${String(parsed.text)
                  .replace(/&/g, '&amp;')
                  .replace(/</g, '&lt;')
                  .replace(/>/g, '&gt;')
                  .replace(/\n/g, '<br/>')}</p>`
              : '');

          const sentSizeBytes = calculateEmailSizeBytes({
            subject: parsed.subject || '(No Subject)',
            text: parsed.text || '',
            html: mailHtml,
            attachments: parsed.attachments || [],
          });
          const senderQuota = await checkMailboxQuota({
            ownerAdminId,
            mailboxAddress: senderEmail,
            deltaBytes: sentSizeBytes,
          });
          if (!senderQuota.allowed) {
            triggerStorageAlertAsync({ ownerAdminId, mailboxAddress: senderEmail });
            await deleteEmailAttachmentFiles([parsed]);
            const quotaErr = new Error(
              senderQuota.isBlocked
                ? '5.2.2 Workspace 3-month free trial expired. Activate a storage plan to continue.'
                : '5.2.2 Workspace storage plan limit exceeded. Upgrade your plan or delete old emails.'
            );
            quotaErr.responseCode = 552;
            return finish(quotaErr);
          }

          const nodemailerAttachments = await buildNodemailerAttachments(parsed.attachments || []);

          const result = await sendDirectEmail({
            domainDoc: ownedDomain,
            fromName: senderName,
            fromAddress: senderEmail,
            toList: displayTo.length ? displayTo : envelopeRecipients,
            ccList: displayCc,
            bccList,
            envelopeRecipients,
            subject: parsed.subject || '(No Subject)',
            text: parsed.text || '',
            html: mailHtml,
            inReplyTo: parsed.inReplyTo || '',
            attachments: nodemailerAttachments,
          });

          if (result.deliveryStatus === 'failed' && result.errorCode === 'RECIPIENT_NOT_FOUND') {
            await deleteEmailAttachmentFiles([parsed]);
            const err = new Error(result.deliveryError || 'Recipient does not exist');
            err.responseCode = 550;
            return finish(err);
          }

          const sentDoc = await Email.create({
            userId: ownerAdminId,
            domain: ownedDomain?.domain || senderDomainName,
            mailboxAddress: senderEmail,
            messageId: result.messageId || parsed.messageId || '',
            inReplyTo: parsed.inReplyTo || '',
            from: { name: senderName, address: senderEmail },
            to: (displayTo.length ? displayTo : envelopeRecipients).map((address) => ({
              name: '',
              address,
            })),
            cc: displayCc.map((address) => ({ name: '', address })),
            subject: parsed.subject || '(No Subject)',
            snippet: parsed.snippet || '',
            text: parsed.text || '',
            html: mailHtml,
            attachments: parsed.attachments || [],
            sizeBytes: sentSizeBytes,
            folder: 'sent',
            deliveryStatus: result.deliveryStatus,
            deliveryError: result.deliveryError,
            isRead: true,
            date: new Date(),
          });
          savedToDb = true;
          triggerStorageAlertAsync({ ownerAdminId, mailboxAddress: senderEmail });

          if (result.deliveryStatus === 'queued' && result.queuedTargets?.length > 0) {
            scheduleExternalRetry({
              emailId: sentDoc._id,
              domainDoc: ownedDomain,
              fromName: senderName,
              fromAddress: senderEmail,
              toList: displayTo.length ? displayTo : envelopeRecipients,
              ccList: displayCc,
              queuedTargets: result.queuedTargets,
              subject: parsed.subject || '(No Subject)',
              text: parsed.text || '',
              html: mailHtml,
              inReplyTo: parsed.inReplyTo || '',
              attachments: nodemailerAttachments,
              io,
            });
          }

          if (result.deliveryStatus === 'failed') {
            const err = new Error(result.deliveryError || 'Failed to deliver email');
            err.responseCode = 550;
            return finish(err);
          }

          console.log(
            `[SMTP-587] Submitted email from ${senderEmail} (${authCtx.appPassword.label}) | Status: ${result.deliveryStatus}`
          );
          return finish();
        } catch (err) {
          if (parsed && !savedToDb) {
            await deleteEmailAttachmentFiles([parsed]);
          }
          console.error('[SMTP-587] Failed to relay submitted email:', err.message);
          const smtpErr = new Error(err.message || 'Temporary submission failure');
          smtpErr.responseCode = err.responseCode || 451;
          return finish(smtpErr);
        }
      });
    },
  });

  server.on('error', (err) => {
    console.error('[SMTP-587] Submission server error:', err.message);
  });

  server.listen(port, host, () => {
    console.log(
      `[SMTP-587] Authenticated Submission Server listening on ${host}:${port} (STARTTLS: ${
        tlsOptions ? 'enabled' : 'disabled'
      })`
    );
  });

  return server;
}

module.exports = { startSmtpServer, startSmtpSubmissionServer };
