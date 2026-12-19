const env = require('./config/env');
const http = require('http');
const { Server } = require('socket.io');

const app = require('./app');
const { connectDB } = require('./config/db');
const { verifyAccessToken } = require('./utils/tokens');
const { isAdminRole, getWorkspaceOwnerId } = require('./utils/authMiddleware');
const User = require('./modules/auth/auth.model');
const { syncAdminFromEnv } = require('./scripts/seedAdmin');
const { startSmtpServer } = require('./modules/smtp/smtp.service');

async function bootstrap() {
  await connectDB();
  await syncAdminFromEnv();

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
        'role adminUserId mailboxAddress isActive mustChangePassword tokenVersion'
      );
      if (!user || user.isActive === false || user.mustChangePassword) {
        return next(new Error('Unauthorized'));
      }
      if ((decoded.tv ?? 0) !== (user.tokenVersion ?? 0)) {
        return next(new Error('Unauthorized'));
      }

      socket.userId = String(user._id);
      socket.userRole = isAdminRole(user.role) ? user.role : 'user';
      socket.workspaceOwnerId = String(getWorkspaceOwnerId(user) || '');
      socket.mailboxAddress = user.mailboxAddress || '';
      next();
    } catch {
      next(new Error('Unauthorized'));
    }
  });

  io.on('connection', (socket) => {
    socket.join(`user:${socket.userId}`);
    if (isAdminRole(socket.userRole) && socket.workspaceOwnerId) {
      socket.join(`workspace:${socket.workspaceOwnerId}`);
    }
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
}

bootstrap().catch((err) => {
  console.error('[Bootstrap] Fatal startup error:', err);
  process.exit(1);
});
