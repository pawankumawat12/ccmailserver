'use client';

import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { KeyRound, Lock, Eye, EyeOff, ArrowRight, CheckCircle2, AlertCircle, ArrowLeft } from 'lucide-react';
import { authApi } from '@/lib/api';

function ResetPasswordForm() {
  const searchParams = useSearchParams();
  const token = searchParams.get('token') || '';

  const [checking, setChecking] = useState(true);
  const [valid, setValid] = useState(false);
  const [maskedEmail, setMaskedEmail] = useState('');
  const [invalidMessage, setInvalidMessage] = useState('');

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [doneMessage, setDoneMessage] = useState('');

  useEffect(() => {
    let active = true;
    async function verify() {
      if (!token) {
        if (active) {
          setValid(false);
          setInvalidMessage('Password reset token is missing.');
          setChecking(false);
        }
        return;
      }
      try {
        const res = await authApi.verifyResetToken(token);
        if (!active) return;
        setValid(Boolean(res?.valid));
        setMaskedEmail(res?.email || '');
      } catch (err) {
        if (!active) return;
        setValid(false);
        setInvalidMessage(err.message || 'This password reset link is invalid or has expired.');
      } finally {
        if (active) setChecking(false);
      }
    }
    verify();
    return () => {
      active = false;
    };
  }, [token]);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');

    if (newPassword.length < 6) {
      setError('New password must be at least 6 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await authApi.resetPassword({ token, newPassword });
      setDoneMessage(
        res.message || 'Password reset successfully. You can now sign in with your new password.'
      );
      setNewPassword('');
      setConfirmPassword('');
    } catch (err) {
      setError(err.message || 'Failed to reset password.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-[100dvh] items-center justify-center bg-[#f0f4f9] px-4 py-6 sm:py-10">
      <div className="mx-auto w-full max-w-md rounded-3xl border border-[#e0e3eb] bg-white p-6 shadow-sm sm:p-9">
        <div className="mb-6 flex flex-col items-center text-center">
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#e8f0fe] text-[#0b57d0]">
            <KeyRound className="h-6 w-6" />
          </div>
          <h1 className="text-2xl font-normal text-[#1f1f1f]">Reset password</h1>
          <p className="mt-1 text-sm text-[#444746]">
            {checking
              ? 'Verifying your password reset link...'
              : doneMessage
                ? 'Your password has been updated.'
                : valid
                  ? `Create a new password for ${maskedEmail || 'your account'}.`
                  : 'Unable to verify this reset link.'}
          </p>
        </div>

        {checking ? (
          <div className="flex justify-center py-6">
            <div className="h-7 w-7 animate-spin rounded-full border-2 border-[#d3e3fd] border-t-[#0b57d0]" />
          </div>
        ) : doneMessage ? (
          <div className="space-y-4">
            <div className="flex items-start gap-2 rounded-xl border border-[#c4eed0] bg-[#e6f4ea] px-3 py-3 text-xs text-[#137333]">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{doneMessage}</span>
            </div>
            <Link
              href="/login"
              className="flex w-full items-center justify-center gap-2 rounded-full bg-[#0b57d0] py-2.5 text-sm font-medium text-white shadow-sm transition hover:bg-[#0842a0]"
            >
              Sign In
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        ) : !valid ? (
          <div className="space-y-4">
            <div className="flex items-start gap-2 rounded-xl border border-[#f2b8b5] bg-[#fce8e6] px-3 py-3 text-xs text-[#b3261e]">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{invalidMessage || 'This password reset link is invalid or has expired.'}</span>
            </div>
            <Link
              href="/login"
              className="flex w-full items-center justify-center gap-1.5 rounded-full bg-[#0b57d0] py-2.5 text-sm font-medium text-white shadow-sm transition hover:bg-[#0842a0]"
            >
              <ArrowLeft className="h-4 w-4" />
              Back to Sign In
            </Link>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#444746]">
                New Password (min 6 chars)
              </label>
              <div className="relative">
                <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#5f6368]" />
                <input
                  type={showNewPassword ? 'text' : 'password'}
                  required
                  minLength={6}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Enter your new password"
                  className="w-full rounded-xl border border-[#dadce0] bg-white py-2.5 pl-10 pr-10 text-sm text-[#1f1f1f] outline-none transition focus:border-[#0b57d0]"
                />
                <button
                  type="button"
                  onClick={() => setShowNewPassword((v) => !v)}
                  className="absolute right-3.5 top-1/2 -translate-y-1/2 text-[#5f6368] hover:text-[#1f1f1f]"
                  aria-label={showNewPassword ? 'Hide new password' : 'Show new password'}
                >
                  {showNewPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#444746]">
                Confirm New Password
              </label>
              <div className="relative">
                <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#5f6368]" />
                <input
                  type={showConfirmPassword ? 'text' : 'password'}
                  required
                  minLength={6}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter your new password"
                  className="w-full rounded-xl border border-[#dadce0] bg-white py-2.5 pl-10 pr-10 text-sm text-[#1f1f1f] outline-none transition focus:border-[#0b57d0]"
                />
                <button
                  type="button"
                  onClick={() => setShowConfirmPassword((v) => !v)}
                  className="absolute right-3.5 top-1/2 -translate-y-1/2 text-[#5f6368] hover:text-[#1f1f1f]"
                  aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                >
                  {showConfirmPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            {error && (
              <div className="rounded-xl bg-[#fce8e6] px-3 py-2 text-xs text-[#c5221f]">{error}</div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="flex w-full items-center justify-center gap-2 rounded-full bg-[#0b57d0] py-2.5 text-sm font-medium text-white shadow-sm transition hover:bg-[#0842a0] disabled:opacity-50"
            >
              {submitting ? 'Resetting password...' : 'Reset Password'}
              <ArrowRight className="h-4 w-4" />
            </button>

            <Link
              href="/login"
              className="flex w-full items-center justify-center gap-1.5 rounded-full py-2 text-xs font-medium text-[#444746] transition hover:bg-[#f1f3f4]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Sign In
            </Link>
          </form>
        )}
      </div>
    </div>
  );
}

export default function ResetPasswordPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[100dvh] items-center justify-center bg-[#f0f4f9]">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-[#d3e3fd] border-t-[#0b57d0]" />
        </div>
      }
    >
      <ResetPasswordForm />
    </Suspense>
  );
}
