const env = require('./config/env');
const http = require('http');
const { Server } = require('socket.io');

const app = require('./app');
const { connectDB } = require('./config/db');
const { verifyAccessToken } = require('./utils/tokens');
const { canManageMailboxes, getWorkspaceOwnerId } = require('./utils/authMiddleware');
const { getSubscriptionForUser } = require('./modules/mail/subscription.service');
const User = require('./modules/auth/auth.model');
const { syncAdminFromEnv } = require('./scripts/seedAdmin');
const { logStorageStatus } = require('./modules/mail/attachment.storage');
const { backfillMissingEmailSizes } = require('./modules/mail/storageQuota.service');
const { syncExistingAdminsToClosedCircuit } = require('./modules/billing/closedCircuitBilling.service');
const { startSmtpServer, startSmtpSubmissionServer } = require('./modules/smtp/smtp.service');

async function bootstrap() {
  await connectDB();
  await syncAdminFromEnv();
  logStorageStatus();
  backfillMissingEmailSizes().catch((err) => {
    console.warn('[Storage] Backfill warning:', err.message);
  });
  syncExistingAdminsToClosedCircuit().catch((err) => {
    console.warn('[CC Billing] Startup sync warning:', err.message);
  });

  const server = http.createServer(app);
  const io = new Server(server, {
    cors: {
      origin: env.corsOrigin,
      credentials: true,
    },
  });

  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.token;
      if (!token) return next(new Error('Unauthorized'));
      const decoded = verifyAccessToken(token);
      const user = await User.findById(decoded.userId).select(
        'email role adminUserId createdBy mailboxAddress isActive mustChangePassword tokenVersion firstLoginAt trialEndsAt activePlanId planExpiresAt'
      );
      if (!user || user.isActive === false || user.mustChangePassword) {
        return next(new Error('Unauthorized'));
      }
      if ((decoded.tv ?? 0) !== (user.tokenVersion ?? 0)) {
        return next(new Error('Unauthorized'));
      }
      if (user.role !== 'super_admin') {
        const sub = await getSubscriptionForUser(user, { includeUsage: false });
        if (sub?.isBlocked) {
          return next(new Error('Plan required'));
        }
      }

      socket.userId = String(user._id);
      socket.userRole = canManageMailboxes(user.role) ? user.role : 'user';
      socket.mailboxAddress = String(
        (canManageMailboxes(user.role) ? user.email : user.mailboxAddress) || ''
      )
        .trim()
        .toLowerCase();
      next();
    } catch {
      next(new Error('Unauthorized'));
    }
  });

  io.on('connection', (socket) => {
    socket.join(`user:${socket.userId}`);
    if (socket.mailboxAddress) {
      socket.join(`mailbox:${socket.mailboxAddress}`);
    }
  });

  app.set('io', io);

  const apiPort = env.port;
  server.listen(apiPort, () => {
    console.log(`[API] Express + Socket.io listening on http://localhost:${apiPort}`);
  });

  startSmtpServer(io);
  if (env.smtpSubmissionEnabled) {
    startSmtpSubmissionServer(io);
  }
}

bootstrap().catch((err) => {
  console.error('[Bootstrap] Fatal startup error:', err);
  process.exit(1);
});
