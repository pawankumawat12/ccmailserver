const env = require('../config/env');
const mongoose = require('mongoose');
const { connectDB } = require('../config/db');
const User = require('../modules/auth/auth.model');
const RefreshToken = require('../modules/auth/refreshToken.model');
const Mailbox = require('../modules/domains/mailbox.model');
const Domain = require('../modules/domains/domain.model');
const Email = require('../modules/mail/email.model');
const { generateDkimKeyPair } = require('../modules/domains/dkim.utils');
const { encryptSecret } = require('../utils/crypto');

async function ensurePrimaryDomain(superAdminId) {
  const domainName = env.primaryDomain;
  if (!superAdminId || !domainName) return null;

  const existing = await Domain.findOne({ domain: domainName });
  if (existing) {
    let changed = false;
    if (String(existing.userId) !== String(superAdminId)) {
      existing.userId = superAdminId;
      changed = true;
    }
    if (!existing.createdBy) {
      existing.createdBy = superAdminId;
      changed = true;
    }
    if (changed) await existing.save();
    return existing;
  }

  const keys = generateDkimKeyPair();
  const created = await Domain.create({
    userId: superAdminId,
    createdBy: superAdminId,
    domain: domainName,
    mailHost: env.smtpSharedMxHost || `mail.${domainName}`,
    dkimSelector: 'default',
    dkimPublicKey: keys.publicKeyBase64,
    encryptedDkimPrivateKey: encryptSecret(keys.privateKeyPem),
    catchAllEnabled: false,
  });
  console.log(`[SeedAdmin] Created default primary domain: ${created.domain}`);
  return created;
}

function parseCliArgs(argv) {
  const args = {};
  for (const item of argv) {
    if (!item.startsWith('--')) continue;
    const eqIndex = item.indexOf('=');
    if (eqIndex === -1) {
      args[item.slice(2)] = true;
    } else {
      args[item.slice(2, eqIndex)] = item.slice(eqIndex + 1);
    }
  }
  return args;
}

/**
 * Creates or syncs the Admin user from SEED_ADMIN_* env vars (or CLI overrides).
 * Updates the DB only when name, email, or password actually changed.
 */
async function syncAdminFromEnv(overrides = {}) {
  const name = String(overrides.name ?? env.seedAdminName ?? 'Admin').trim() || 'Admin';
  const email = String(overrides.email ?? env.seedAdminEmail ?? '')
    .trim()
    .toLowerCase();
  const password = String(overrides.password ?? env.seedAdminPassword ?? '');

  if (!email || !password) {
    const existingSuper = await User.findOne({ role: 'super_admin' }).select('_id');
    if (existingSuper) {
      await ensurePrimaryDomain(existingSuper._id);
    }
    return { action: 'skipped', reason: 'SEED_ADMIN_EMAIL or SEED_ADMIN_PASSWORD not set' };
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error(`Invalid SEED_ADMIN_EMAIL address: ${email}`);
  }

  if (password.length < 6 || password.length > 128) {
    throw new Error('SEED_ADMIN_PASSWORD must be between 6 and 128 characters.');
  }

  await Promise.all([
    User.collection.updateMany({ role: 'mailbox' }, { $set: { role: 'user' } }),
    Domain.updateMany({ catchAllEnabled: true }, { $set: { catchAllEnabled: false } }),
  ]);

  let existingAdmin = await User.findOne({ role: 'super_admin' });
  if (!existingAdmin) {
    existingAdmin =
      (await User.findOne({ email, role: 'admin' })) ||
      (await User.findOne({ role: 'admin' }).sort({ createdAt: 1 }));
  }

  if (!existingAdmin) {
    const [dupUser, dupMailbox] = await Promise.all([
      User.findOne({ email }).select('_id'),
      Mailbox.findOne({ address: email }).select('_id'),
    ]);
    if (dupUser || dupMailbox) {
      throw new Error(`Email "${email}" is already in use by an existing user or mailbox.`);
    }

    const admin = await User.create({
      name,
      email,
      password,
      role: 'super_admin',
      adminUserId: null,
      mustChangePassword: false,
    });
    await ensurePrimaryDomain(admin._id);
    console.log(`[SeedAdmin] Created super_admin account: ${admin.email}`);
    return { action: 'created', email: admin.email };
  }

  await User.updateMany(
    { role: 'admin', adminUserId: null, _id: { $ne: existingAdmin._id } },
    { $set: { adminUserId: existingAdmin._id } }
  );

  const oldEmail = existingAdmin.email;
  const roleMigrated =
    existingAdmin.role !== 'super_admin' || Boolean(existingAdmin.adminUserId);
  const nameChanged = existingAdmin.name !== name;
  const emailChanged = oldEmail !== email;
  const passwordChanged = !(await existingAdmin.comparePassword(password));

  if (!roleMigrated && !nameChanged && !emailChanged && !passwordChanged) {
    await ensurePrimaryDomain(existingAdmin._id);
    return { action: 'unchanged', email: existingAdmin.email };
  }

  if (emailChanged) {
    const [dupUser, dupMailbox] = await Promise.all([
      User.findOne({ email, _id: { $ne: existingAdmin._id } }).select('_id'),
      Mailbox.findOne({
        address: email,
        memberUserId: { $ne: null, $ne: existingAdmin._id },
      }).select('_id'),
    ]);
    if (dupUser || dupMailbox) {
      throw new Error(`Cannot update super admin email to "${email}": already in use.`);
    }
  }

  existingAdmin.role = 'super_admin';
  existingAdmin.adminUserId = null;
  existingAdmin.name = name;
  existingAdmin.email = email;
  if (passwordChanged) {
    existingAdmin.password = password;
    existingAdmin.mustChangePassword = false;
  }
  if (emailChanged || passwordChanged) {
    existingAdmin.tokenVersion = (existingAdmin.tokenVersion || 0) + 1;
  }
  await existingAdmin.save();

  if (emailChanged) {
    const domainPart = email.split('@')[1];
    const ownedDomain = domainPart
      ? await Domain.findOne({ userId: existingAdmin._id, domain: domainPart })
      : null;
    const primaryMailbox = await Mailbox.findOne({
      userId: existingAdmin._id,
      address: oldEmail,
    });
    if (primaryMailbox && ownedDomain) {
      const collision = await Mailbox.findOne({
        address: email,
        _id: { $ne: primaryMailbox._id },
      }).select('_id');
      if (!collision) {
        primaryMailbox.address = email;
        primaryMailbox.domainId = ownedDomain._id;
        primaryMailbox.domain = ownedDomain.domain;
        primaryMailbox.displayName = existingAdmin.name;
        await primaryMailbox.save();

        await Email.updateMany(
          { userId: existingAdmin._id, mailboxAddress: oldEmail },
          { $set: { mailboxAddress: email, domain: ownedDomain.domain } }
        );
      }
    }
  }

  if (emailChanged || passwordChanged) {
    await RefreshToken.updateMany(
      { userId: existingAdmin._id, revokedAt: null },
      { $set: { revokedAt: new Date() } }
    );
  }

  await ensurePrimaryDomain(existingAdmin._id);
  console.log(`[SeedAdmin] Updated admin account from .env: ${existingAdmin.email}`);
  return { action: 'updated', email: existingAdmin.email };
}

async function seedAdmin() {
  const cli = parseCliArgs(process.argv.slice(2));
  await connectDB();
  try {
    const result = await syncAdminFromEnv({
      name: cli.name,
      email: cli.email,
      password: cli.password,
    });
    if (result.action === 'skipped') {
      console.error(
        'Missing admin credentials. Set SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD in .env, or pass --email=... --password=... --name=...'
      );
      process.exitCode = 1;
    } else if (result.action === 'unchanged') {
      console.log(`Admin already up to date (${result.email}).`);
    }
  } finally {
    await mongoose.disconnect();
  }
}

if (require.main === module) {
  seedAdmin().catch((err) => {
    console.error('[SeedAdmin] Failed:', err.message);
    process.exit(1);
  });
}

module.exports = { syncAdminFromEnv, seedAdmin, parseCliArgs };
