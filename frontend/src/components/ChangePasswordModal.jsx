'use client';

import { useState, useEffect } from 'react';
import { X, KeyRound, AlertCircle, CheckCircle2, Eye, EyeOff } from 'lucide-react';
import { authApi } from '@/lib/api';

export function ChangePasswordModal({
  isOpen,
  onClose,
  userEmail,
  initialRecoveryEmail = '',
  forced = false,
  requireCurrentPassword = true,
  onSuccess,
}) {
  const [recoveryEmail, setRecoveryEmail] = useState(initialRecoveryEmail || '');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [saving, setSaving] = useState(false);
  const [sendingReset, setSendingReset] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    setRecoveryEmail(initialRecoveryEmail || '');
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setShowCurrentPassword(false);
    setShowNewPassword(false);
    setShowConfirmPassword(false);
    setSendingReset(false);
    setError('');
    setSuccess('');
  }, [isOpen, initialRecoveryEmail]);

  if (!isOpen) return null;

  async function handleSendResetLink() {
    if (!userEmail || sendingReset) return;
    setError('');
    setSuccess('');
    setSendingReset(true);
    try {
      const res = await authApi.forgotPassword(userEmail);
      setSuccess(
        res.message ||
          'Password reset link sent to your saved personal email. Please check your inbox and spam folder.'
      );
    } catch (err) {
      setError(err.message || 'Could not send password reset link.');
    } finally {
      setSendingReset(false);
    }
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setSuccess('');

    const cleanRecovery = recoveryEmail.trim().toLowerCase();
    const recoveryRequired = forced || !String(initialRecoveryEmail || '').trim();
    if (recoveryRequired && (!cleanRecovery || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanRecovery))) {
      setError('Please enter a valid personal recovery email ID.');
      return;
    }
    if (cleanRecovery && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanRecovery)) {
      setError('Please enter a valid personal recovery email ID.');
      return;
    }
    if (cleanRecovery && userEmail && cleanRecovery === String(userEmail).trim().toLowerCase()) {
      setError('Personal recovery email must be different from your mailbox email.');
      return;
    }
    if (newPassword.length < 6) {
      setError('New password must be at least 6 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('New passwords do not match.');
      return;
    }

    setSaving(true);
    try {
      const payload = requireCurrentPassword
        ? { currentPassword, newPassword }
        : { newPassword };
      if (cleanRecovery) payload.recoveryEmail = cleanRecovery;
      const res = await authApi.changePassword(payload);
      setSuccess(res.message || 'Password updated.');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setShowCurrentPassword(false);
      setShowNewPassword(false);
      setShowConfirmPassword(false);
      onSuccess?.(res.user);
      if (!forced) {
        setTimeout(() => {
          onClose?.();
        }, 700);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]">
      <div className="w-full max-w-md overflow-hidden rounded-3xl bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#eceff1] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-[#e8f0fe] text-[#0b57d0]">
              <KeyRound className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-[#1f1f1f]">
                {forced ? 'Set Your New Password' : 'Account Settings'}
              </h2>
              <p className="truncate text-[11px] text-[#5f6368]">
                {forced ? userEmail : `Change password for ${userEmail}`}
              </p>
            </div>
          </div>
          {!forced && (
            <button
              type="button"
              onClick={onClose}
              className="rounded-full p-1.5 text-[#5f6368] hover:bg-[#f1f3f4]"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        <form onSubmit={handleSubmit} className="space-y-3 p-5">
          {forced && (
            <div className="rounded-xl border border-[#d3e3fd] bg-[#e8f0fe] px-3 py-2 text-xs text-[#0b57d0]">
              Your Admin created this account with a temporary password. Please set your personal password to continue.
            </div>
          )}

          {error && (
            <div className="flex items-start gap-2 rounded-xl border border-[#f2b8b5] bg-[#fce8e6] px-3 py-2 text-xs text-[#b3261e]">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {success && (
            <div className="flex items-start gap-2 rounded-xl border border-[#c4eed0] bg-[#e6f4ea] px-3 py-2 text-xs text-[#137333]">
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{success}</span>
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs font-medium text-[#444746]">
              Personal Email ID (for password recovery){' '}
              {forced || !String(initialRecoveryEmail || '').trim() ? (
                <span className="text-[#c5221f]">*</span>
              ) : (
                '(optional)'
              )}
            </label>
            <input
              type="email"
              required={forced || !String(initialRecoveryEmail || '').trim()}
              maxLength={254}
              value={recoveryEmail}
              onChange={(e) => setRecoveryEmail(e.target.value)}
              className="w-full rounded-xl border border-[#dadce0] bg-[#f8fafd] px-3 py-2 text-sm text-[#1f1f1f] outline-none focus:border-[#0b57d0]"
              placeholder="you@gmail.com"
            />
            <p className="mt-1 text-[11px] text-[#5f6368]">
              Password reset links will be sent to this personal email address.
            </p>
          </div>

          {requireCurrentPassword && (
            <div>
              <div className="mb-1 flex items-center justify-between">
                <label className="block text-xs font-medium text-[#444746]">
                  Current Password
                </label>
                <button
                  type="button"
                  onClick={handleSendResetLink}
                  disabled={sendingReset || saving}
                  className="text-xs font-medium text-[#0b57d0] hover:underline disabled:opacity-50"
                >
                  {sendingReset ? 'Sending reset link...' : 'Forgot password?'}
                </button>
              </div>
              <div className="relative">
                <input
                  type={showCurrentPassword ? 'text' : 'password'}
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className="w-full rounded-xl border border-[#dadce0] bg-[#f8fafd] py-2 pl-3 pr-10 text-sm text-[#1f1f1f] outline-none focus:border-[#0b57d0]"
                  placeholder="Enter current password"
                />
                <button
                  type="button"
                  onClick={() => setShowCurrentPassword((v) => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-[#5f6368] hover:text-[#1f1f1f]"
                  aria-label={showCurrentPassword ? 'Hide current password' : 'Show current password'}
                  title={showCurrentPassword ? 'Hide password' : 'Show password'}
                >
                  {showCurrentPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs font-medium text-[#444746]">
              New Password (min 6 chars)
            </label>
            <div className="relative">
              <input
                type={showNewPassword ? 'text' : 'password'}
                required
                minLength={6}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="w-full rounded-xl border border-[#dadce0] bg-[#f8fafd] py-2 pl-3 pr-10 text-sm text-[#1f1f1f] outline-none focus:border-[#0b57d0]"
                placeholder="Enter new password"
              />
              <button
                type="button"
                onClick={() => setShowNewPassword((v) => !v)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-[#5f6368] hover:text-[#1f1f1f]"
                aria-label={showNewPassword ? 'Hide new password' : 'Show new password'}
                title={showNewPassword ? 'Hide password' : 'Show password'}
              >
                {showNewPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-[#444746]">
              Confirm New Password
            </label>
            <div className="relative">
              <input
                type={showConfirmPassword ? 'text' : 'password'}
                required
                minLength={6}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="w-full rounded-xl border border-[#dadce0] bg-[#f8fafd] py-2 pl-3 pr-10 text-sm text-[#1f1f1f] outline-none focus:border-[#0b57d0]"
                placeholder="Re-enter new password"
              />
              <button
                type="button"
                onClick={() => setShowConfirmPassword((v) => !v)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-[#5f6368] hover:text-[#1f1f1f]"
                aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                title={showConfirmPassword ? 'Hide password' : 'Show password'}
              >
                {showConfirmPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            {!forced && (
              <button
                type="button"
                onClick={onClose}
                className="rounded-full px-4 py-2 text-xs font-medium text-[#444746] hover:bg-[#f1f3f4]"
              >
                Cancel
              </button>
            )}
            <button
              type="submit"
              disabled={saving}
              className="rounded-full bg-[#0b57d0] px-5 py-2 text-xs font-semibold text-white hover:bg-[#0842a0] disabled:opacity-60"
            >
              {saving ? 'Updating...' : forced ? 'Set Password & Continue' : 'Update Password'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
