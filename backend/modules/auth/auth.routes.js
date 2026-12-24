const express = require('express');
const rateLimit = require('express-rate-limit');
const {
  login,
  refresh,
  logout,
  changePassword,
  updateRecoveryEmail,
  forgotPassword,
  verifyResetToken,
  resetPassword,
  getMe,
  updateTheme,
  listAdmins,
  createAdmin,
  updateAdmin,
  deleteAdmin,
  listHrms,
  createHrm,
  updateHrm,
  deleteHrm,
} = require('./auth.controller');
const {
  listAppPasswords,
  createAppPassword,
  revokeAppPassword,
} = require('./appPassword.controller');
const { protect, requireAdmin, requireSuperAdmin } = require('../../utils/authMiddleware');

const router = express.Router();

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'Too many authentication attempts. Please try again later.' },
});

const passwordResetLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'Too many password reset attempts. Please try again later.' },
});

router.post('/login', authLimiter, login);
router.post('/refresh', authLimiter, refresh);
router.post('/logout', logout);
router.post('/forgot-password', passwordResetLimiter, forgotPassword);
router.get('/reset-password/verify', passwordResetLimiter, verifyResetToken);
router.post('/reset-password', passwordResetLimiter, resetPassword);
router.post('/change-password', authLimiter, protect, changePassword);
router.patch('/recovery-email', authLimiter, protect, updateRecoveryEmail);
router.get('/me', protect, getMe);
router.patch('/theme', protect, updateTheme);

router.get('/app-passwords', protect, listAppPasswords);
router.post('/app-passwords', protect, createAppPassword);
router.delete('/app-passwords/:id', protect, revokeAppPassword);

router.get('/admins', protect, requireSuperAdmin, listAdmins);
router.post('/admins', protect, requireSuperAdmin, createAdmin);
router.patch('/admins/:id', protect, requireSuperAdmin, updateAdmin);
router.delete('/admins/:id', protect, requireSuperAdmin, deleteAdmin);

router.get('/hrms', protect, requireAdmin, listHrms);
router.post('/hrms', protect, requireAdmin, createHrm);
router.patch('/hrms/:id', protect, requireAdmin, updateHrm);
router.delete('/hrms/:id', protect, requireAdmin, deleteHrm);

module.exports = router;
