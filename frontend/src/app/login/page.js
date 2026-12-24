'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Mail, Lock, ArrowRight, Eye, EyeOff, KeyRound, User } from 'lucide-react';
import { authApi, setAccessToken, refreshSession } from '@/lib/api';

export default function LoginPage() {
  const router = useRouter();
  const [step, setStep] = useState('login'); // 'login' | 'set-password'
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [displayName, setDisplayName] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    refreshSession().then(async (session) => {
      if (!session?.token) return;
      try {
        const resolvedUser = session.user || (await authApi.me())?.user;
        if (resolvedUser?.mustChangePassword) {
          setEmail(resolvedUser.email || '');
          setDisplayName('');
          setStep('set-password');
        } else {
          router.replace('/');
        }
      } catch {
        // stay on login
      }
    });
  }, [router]);

  async function handleLoginSubmit(e) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await authApi.login({ email, password });
      setAccessToken(res.accessToken || res.token);
      if (res.user?.mustChangePassword) {
        setEmail(res.user.email || email);
        setDisplayName('');
        setPassword('');
        setStep('set-password');
      } else {
        router.push('/');
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function handleSetPasswordSubmit(e) {
    e.preventDefault();
    setError('');

    const cleanDisplayName = displayName.trim();
    if (!cleanDisplayName) {
      setError('Display name is required.');
      return;
    }
    if (cleanDisplayName.length > 80) {
      setError('Display name must be 80 characters or fewer.');
      return;
    }
    if (newPassword.length < 6) {
      setError('New password must be at least 6 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setLoading(true);
    try {
      await authApi.changePassword({
        displayName: cleanDisplayName,
        newPassword,
      });
      router.push('/');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-[100dvh] items-center justify-center bg-[#f0f4f9] px-4 py-6 sm:py-10">
      <div className="mx-auto w-full max-w-md rounded-3xl border border-[#e0e3eb] bg-white p-6 shadow-sm sm:p-9">
        <div className="mb-6 flex flex-col items-center text-center">
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#e8f0fe] text-[#0b57d0]">
            {step === 'login' ? <Mail className="h-6 w-6" /> : <KeyRound className="h-6 w-6" />}
          </div>
          <h1 className="text-2xl font-normal text-[#1f1f1f]">
            {step === 'login' ? 'Sign in' : 'Complete your account setup'}
          </h1>
          <p className="mt-1 text-sm text-[#444746]">
            {step === 'login'
              ? 'Sign in to CC Mail Server with your Admin or assigned Mailbox email'
              : `First-time setup for ${email}. Enter your display name and choose a new password to continue.`}
          </p>
        </div>

        {step === 'login' ? (
          <form onSubmit={handleLoginSubmit} className="space-y-4">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#444746]">Email address</label>
              <div className="relative">
                <Mail className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#5f6368]" />
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@yourdomain.com"
                  className="w-full rounded-xl border border-[#dadce0] bg-white py-2.5 pl-10 pr-3 text-sm text-[#1f1f1f] outline-none transition focus:border-[#0b57d0]"
                />
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#444746]">Password</label>
              <div className="relative">
                <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#5f6368]" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your password"
                  className="w-full rounded-xl border border-[#dadce0] bg-white py-2.5 pl-10 pr-10 text-sm text-[#1f1f1f] outline-none transition focus:border-[#0b57d0]"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute right-3.5 top-1/2 -translate-y-1/2 text-[#5f6368] hover:text-[#1f1f1f]"
                  aria-label="Toggle password visibility"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            {error && (
              <div className="rounded-xl bg-[#fce8e6] px-3 py-2 text-xs text-[#c5221f]">{error}</div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="flex w-full items-center justify-center gap-2 rounded-full bg-[#0b57d0] py-2.5 text-sm font-medium text-white shadow-sm transition hover:bg-[#0842a0] disabled:opacity-50"
            >
              {loading ? 'Please wait...' : 'Sign In'}
              <ArrowRight className="h-4 w-4" />
            </button>
          </form>
        ) : (
          <form onSubmit={handleSetPasswordSubmit} className="space-y-4">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#444746]">
                Display Name
              </label>
              <div className="relative">
                <User className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#5f6368]" />
                <input
                  type="text"
                  required
                  maxLength={80}
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Enter your full / display name"
                  className="w-full rounded-xl border border-[#dadce0] bg-white py-2.5 pl-10 pr-3 text-sm text-[#1f1f1f] outline-none transition focus:border-[#0b57d0]"
                />
              </div>
            </div>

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
                  placeholder="Create your new password"
                  className="w-full rounded-xl border border-[#dadce0] bg-white py-2.5 pl-10 pr-10 text-sm text-[#1f1f1f] outline-none transition focus:border-[#0b57d0]"
                />
                <button
                  type="button"
                  onClick={() => setShowNewPassword((v) => !v)}
                  className="absolute right-3.5 top-1/2 -translate-y-1/2 text-[#5f6368] hover:text-[#1f1f1f]"
                  aria-label="Toggle password visibility"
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
              disabled={loading}
              className="flex w-full items-center justify-center gap-2 rounded-full bg-[#0b57d0] py-2.5 text-sm font-medium text-white shadow-sm transition hover:bg-[#0842a0] disabled:opacity-50"
            >
              {loading ? 'Saving password...' : 'Set Password & Open Mail'}
              <ArrowRight className="h-4 w-4" />
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
