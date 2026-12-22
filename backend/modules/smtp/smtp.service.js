const fs = require('fs');
const { SMTPServer } = require('smtp-server');
const User = require('../auth/auth.model');
const Domain = require('../domains/domain.model');
const Mailbox = require('../domains/mailbox.model');
const Email = require('../mail/email.model');
const { parseRawEmail } = require('../mail/mail.helpers');
const { deleteEmailAttachmentFiles } = require('../mail/attachment.storage');
const { getWorkspaceOwnerId } = require('../../utils/authMiddleware');
const env = require('../../config/env');

const MAX_SMTP_BYTES = env.smtpMaxBytes; // 10 MB default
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

          for (const target of targets) {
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
              folder: 'inbox',
              deliveryStatus: 'received',
              isRead: false,
              date: parsed.date,
            });
            savedAny = true;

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

module.exports = { startSmtpServer };
