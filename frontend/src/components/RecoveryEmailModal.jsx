'use client';

import { useState, useEffect } from 'react';
import { Mail, AlertCircle, ShieldCheck } from 'lucide-react';
import { authApi } from '@/lib/api';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function RecoveryEmailModal({ isOpen, userEmail, onSuccess }) {
  const [recoveryEmail, setRecoveryEmail] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    setRecoveryEmail('');
    setError('');
  }, [isOpen]);

  if (!isOpen) return null;

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');

    const clean = recoveryEmail.trim().toLowerCase();
    if (!clean || !EMAIL_PATTERN.test(clean)) {
      setError('Please enter a valid personal email ID.');
      return;
    }
    if (userEmail && clean === String(userEmail).trim().toLowerCase()) {
      setError('Personal recovery email must be different from your mailbox email.');
      return;
    }

    setSaving(true);
    try {
      const res = await authApi.updateRecoveryEmail(clean);
      onSuccess?.(res.user);
    } catch (err) {
      setError(err.message || 'Failed to save personal recovery email.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]">
      <div className="w-full max-w-md overflow-hidden rounded-3xl bg-white shadow-2xl">
        <div className="flex items-center gap-2.5 border-b border-[#eceff1] px-5 py-4">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#e8f0fe] text-[#0b57d0]">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-[#1f1f1f]">Add Your Personal Recovery Email</h2>
            <p className="truncate text-[11px] text-[#5f6368]">{userEmail}</p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5 p-5">
          <div className="rounded-xl border border-[#d3e3fd] bg-[#e8f0fe] px-3 py-2.5 text-xs text-[#0b57d0]">
            This is required once so we can securely send you a password reset link if you ever forget your password.
          </div>

          {error && (
            <div className="flex items-start gap-2 rounded-xl border border-[#f2b8b5] bg-[#fce8e6] px-3 py-2 text-xs text-[#b3261e]">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div>
            <label className="mb-1.5 block text-xs font-medium text-[#444746]">
              Personal Email ID <span className="text-[#c5221f]">*</span>
            </label>
            <div className="relative">
              <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#5f6368]" />
              <input
                type="email"
                required
                maxLength={254}
                autoFocus
                value={recoveryEmail}
                onChange={(e) => setRecoveryEmail(e.target.value)}
                placeholder="you@gmail.com"
                className="w-full rounded-xl border border-[#dadce0] bg-[#f8fafd] py-2.5 pl-9 pr-3 text-sm text-[#1f1f1f] outline-none focus:border-[#0b57d0]"
              />
            </div>
            <p className="mt-1 text-[11px] text-[#5f6368]">
              Must be different from your work mailbox ({userEmail}).
            </p>
          </div>

          <div className="flex justify-end pt-1">
            <button
              type="submit"
              disabled={saving}
              className="w-full rounded-full bg-[#0b57d0] px-5 py-2.5 text-xs font-semibold text-white transition hover:bg-[#0842a0] disabled:opacity-60 sm:w-auto"
            >
              {saving ? 'Saving...' : 'Save & Continue'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
