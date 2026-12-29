const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const cookieParser = require('cookie-parser');
const rateLimit = require('express-rate-limit');
const env = require('./config/env');

const authRoutes = require('./modules/auth/auth.routes');
const domainRoutes = require('./modules/domains/domain.routes');
const mailRoutes = require('./modules/mail/mail.routes');
const closedCircuitBillingRoutes = require('./modules/billing/closedCircuit.routes');
const { handleClosedCircuitWebhook } = require('./modules/billing/closedCircuit.controller');

const app = express();

const corsOptions = {
  origin(origin, callback) {
    // Allow non-browser / server-to-server requests (e.g. webhooks, curl)
    if (!origin) return callback(null, true);
    const normalized = String(origin).trim().replace(/\/+$/, '');
    if (env.allowedOrigins.includes(normalized)) {
      return callback(null, true);
    }
    // In development only, allow localhost <-> 127.0.0.1 mismatches without CORS failures
    if (
      !env.isProduction &&
      /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(normalized)
    ) {
      return callback(null, true);
    }
    return callback(null, false);
  },
  credentials: true,
};

app.set('trust proxy', 1);
app.use(
  helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  })
);
app.use(cors(corsOptions));
app.use(cookieParser());
app.use(morgan('dev'));
const defaultJsonParser = express.json({
  limit: '5mb',
  verify: (req, _res, buf) => {
    if (req.originalUrl && req.originalUrl.startsWith('/api/webhooks/razorpay')) {
      req.rawBody = buf.toString('utf8');
    }
  },
});
app.use((req, res, next) => {
  if (
    (req.path === '/api/mail/send' && req.method === 'POST') ||
    (req.path === '/api/mail/v1/send' && req.method === 'POST') ||
    (req.path === '/api/mail/drafts' && req.method === 'POST') ||
    (req.path.startsWith('/api/mail/drafts/') && req.method === 'PUT')
  ) {
    return next();
  }
  return defaultJsonParser(req, res, next);
});

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 600,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'Rate limit exceeded. Please slow down.' },
});

app.use('/api', apiLimiter);

app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    service: 'CC Mail Server API',
    smtpPort: env.smtpPort,
    mailDomain: env.mailDomain,
  });
});

app.post('/api/webhooks/razorpay', handleClosedCircuitWebhook);

app.use('/api/auth', authRoutes);
app.use('/api/domains', domainRoutes);
app.use('/api/mail', mailRoutes);
app.use('/api/billing', closedCircuitBillingRoutes);

app.use((req, res) => {
  res.status(404).json({ message: 'Route not found' });
});

app.use((err, req, res, next) => {
  console.error('[API Error]', err);
  if (err?.type === 'entity.too.large') {
    return res.status(413).json({
      message: 'Attachment payload is too large (max 20 MB total per email).',
    });
  }
  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({
      message: 'Invalid request payload format.',
    });
  }
  res.status(err.status || 500).json({
    message: err.message || 'Internal server error',
  });
});

module.exports = app;
