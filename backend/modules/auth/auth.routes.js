const express = require('express');
const rateLimit = require('express-rate-limit');
const {
  login,
  refresh,
  logout,
  changePassword,
  getMe,
  updateTheme,
  listAdmins,
  createAdmin,
  updateAdmin,
  deleteAdmin,
} = require('./auth.controller');
const { protect, requireSuperAdmin } = require('../../utils/authMiddleware');

const router = express.Router();

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: 'Too many authentication attempts. Please try again later.' },
});

router.post('/login', authLimiter, login);
router.post('/refresh', authLimiter, refresh);
router.post('/logout', logout);
router.post('/change-password', authLimiter, protect, changePassword);
router.get('/me', protect, getMe);
router.patch('/theme', protect, updateTheme);

router.get('/admins', protect, requireSuperAdmin, listAdmins);
router.post('/admins', protect, requireSuperAdmin, createAdmin);
router.patch('/admins/:id', protect, requireSuperAdmin, updateAdmin);
router.delete('/admins/:id', protect, requireSuperAdmin, deleteAdmin);

module.exports = router;
