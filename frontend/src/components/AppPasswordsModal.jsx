'use client';

import { useState, useEffect, useCallback } from 'react';
import {
  X,
  KeyRound,
  Plus,
  Trash2,
  Copy,
  Check,
  AlertCircle,
  CheckCircle2,
  ShieldCheck,
  Code2,
  Server,
} from 'lucide-react';
import { appPasswordsApi } from '@/lib/api';

const API_BASE = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5000';

function formatDate(value) {
  if (!value) return 'Never used';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString([], {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function AppPasswordsModal({ isOpen, onClose, userEmail }) {
  const [items, setItems] = useState([]);
  const [limit, setLimit] = useState(10);
  const [connection, setConnection] = useState({
    email: userEmail || '',
    smtpHost: 'mail.closedcircuit.in',
    smtpPort: 587,
    httpSendPath: '/api/mail/v1/send',
    maxPerHour: 60,
  });
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [label, setLabel] = useState('');
  const [createdSecret, setCreatedSecret] = useState('');
  const [createdLabel, setCreatedLabel] = useState('');
  const [confirmRevokeId, setConfirmRevokeId] = useState('');
  const [copiedKey, setCopiedKey] = useState('');
  const [snippetTab, setSnippetTab] = useState('smtp'); // 'smtp' | 'http'

  const loadList = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await appPasswordsApi.list();
      setItems(res.appPasswords || []);
      if (res.limit) setLimit(res.limit);
      if (res.connection) setConnection((prev) => ({ ...prev, ...res.connection }));
    } catch (err) {
      setError(err.message || 'Failed to load app passwords.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    setError('');
    setNotice('');
    setLabel('');
    setCreatedSecret('');
    setCreatedLabel('');
    setConfirmRevokeId('');
    setSnippetTab('smtp');
    loadList();
  }, [isOpen, loadList]);

  if (!isOpen) return null;

  function copyText(text, key) {
    navigator.clipboard?.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey((cur) => (cur === key ? '' : cur)), 1600);
  }

  async function handleCreate(e) {
    e.preventDefault();
    const cleanLabel = label.trim();
    if (!cleanLabel) {
      setError('Please enter an app name (e.g. Closed Circuit App).');
      return;
    }

    setError('');
    setNotice('');
    setBusy('create');
    try {
      const res = await appPasswordsApi.create(cleanLabel);
      setCreatedSecret(res.secret || '');
      setCreatedLabel(cleanLabel);
      setLabel('');
      setNotice(res.message || 'App password created.');
      await loadList();
    } catch (err) {
      setError(err.message || 'Failed to create app password.');
    } finally {
      setBusy('');
    }
  }

  async function handleRevoke(id) {
    setError('');
    setNotice('');
    setBusy(`revoke-${id}`);
    try {
      const res = await appPasswordsApi.revoke(id);
      setConfirmRevokeId('');
      setNotice(res.message || 'App password revoked.');
      await loadList();
    } catch (err) {
      setError(err.message || 'Failed to revoke app password.');
    } finally {
      setBusy('');
    }
  }

  const displayEmail = connection.email || userEmail || 'you@closedcircuit.in';
  const passwordForSnippet = createdSecret || 'xxxx xxxx xxxx xxxx';

  const nodemailerSnippet = `const nodemailer = require('nodemailer');

const transporter = nodemailer.createTransport({
  host: '${connection.smtpHost}',
  port: ${connection.smtpPort},
  secure: false, // STARTTLS
  auth: {
    user: '${displayEmail}',
    pass: '${passwordForSnippet}',
  },
});

await transporter.sendMail({
  from: '${displayEmail}',
  to: 'recipient@example.com',
  subject: 'Hello from my project',
  text: 'Sent via CC Mail Server!',
});`;

  const httpSnippet = `await fetch('${API_BASE}${connection.httpSendPath}', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    'X-App-Email': '${displayEmail}',
    'X-App-Password': '${passwordForSnippet}',
  },
  body: JSON.stringify({
    to: 'recipient@example.com',
    subject: 'Hello from my project',
    text: 'Sent via CC Mail Server HTTP API!',
  }),
});`;

  const activeSnippet = snippetTab === 'smtp' ? nodemailerSnippet : httpSnippet;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 p-0 backdrop-blur-[1px] sm:items-center sm:p-4">
      <div className="flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl">
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[#eceff1] px-5 py-4">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#e8f0fe] text-[#0b57d0]">
              <KeyRound className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h2 className="truncate text-base font-semibold text-[#1f1f1f]">App Passwords</h2>
              <p className="truncate text-xs text-[#5f6368]">
                Connect external projects securely for {displayEmail}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="shrink-0 rounded-full p-1.5 text-[#444746] hover:bg-[#f1f3f4]"
            aria-label="Close"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="space-y-4 overflow-y-auto bg-[#f8fafd] p-4 sm:p-6">
          {/* Connection Summary */}
          <div className="grid grid-cols-1 gap-2 rounded-2xl border border-[#d3e3fd] bg-[#e8f0fe]/60 p-3.5 text-xs sm:grid-cols-3">
            <div className="min-w-0">
              <div className="text-[10px] font-semibold uppercase tracking-wide text-[#0b57d0]">
                SMTP Host
              </div>
              <div className="truncate font-mono font-semibold text-[#041e49]">
                {connection.smtpHost}
              </div>
            </div>
            <div className="min-w-0">
              <div className="text-[10px] font-semibold uppercase tracking-wide text-[#0b57d0]">
                SMTP Port (STARTTLS)
              </div>
              <div className="font-mono font-semibold text-[#041e49]">{connection.smtpPort}</div>
            </div>
            <div className="min-w-0">
              <div className="text-[10px] font-semibold uppercase tracking-wide text-[#0b57d0]">
                Rate Limit
              </div>
              <div className="font-semibold text-[#041e49]">{connection.maxPerHour} mails / hr</div>
            </div>
          </div>

          {/* Create Form */}
          <form
            onSubmit={handleCreate}
            className="rounded-2xl border border-[#e0e3eb] bg-white p-4 shadow-xs"
          >
            <div className="mb-2 flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-[#1f1f1f]">Generate New App Password</h3>
              <span className="text-[11px] text-[#5f6368]">
                {items.length} / {limit} active
              </span>
            </div>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                type="text"
                required
                maxLength={60}
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="App name (e.g. Personal Project, CRM Backend)"
                className="min-w-0 flex-1 rounded-xl border border-[#dadce0] bg-[#f8fafd] px-3.5 py-2 text-sm text-[#1f1f1f] outline-none focus:border-[#0b57d0] focus:bg-white"
              />
              <button
                type="submit"
                disabled={busy === 'create' || items.length >= limit}
                className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-full bg-[#0b57d0] px-5 py-2 text-xs font-semibold text-white transition hover:bg-[#0842a0] active:scale-[0.98] disabled:opacity-50"
              >
                <Plus className="h-4 w-4" />
                {busy === 'create' ? 'Generating...' : 'Generate'}
              </button>
            </div>
          </form>

          {/* One-Time Generated Password Reveal */}
          {createdSecret && (
            <div className="space-y-3 rounded-2xl border border-[#c4eed0] bg-[#e6f4ea] p-4">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-[#137333]">
                    <ShieldCheck className="h-4 w-4 shrink-0" />
                    <span>Your App Password for &ldquo;{createdLabel}&rdquo;</span>
                  </div>
                  <p className="mt-0.5 text-[11px] text-[#137333]/90">
                    Copy this password now — for security, it will <strong>not</strong> be shown
                    again after closing.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setCreatedSecret('')}
                  className="shrink-0 rounded-full p-1 text-[#137333] hover:bg-[#ceead6]"
                  aria-label="Hide password"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#b7e1cd] bg-white px-4 py-3">
                <code className="select-all font-mono text-base font-bold tracking-wider text-[#1f1f1f] sm:text-lg">
                  {createdSecret}
                </code>
                <button
                  type="button"
                  onClick={() => copyText(createdSecret, 'new-secret')}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#137333] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#0d5a27]"
                >
                  {copiedKey === 'new-secret' ? (
                    <>
                      <Check className="h-3.5 w-3.5" /> Copied
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" /> Copy
                    </>
                  )}
                </button>
              </div>
            </div>
          )}

          {error && (
            <div className="flex items-start justify-between gap-2 rounded-xl border border-[#f5c2c7] bg-[#fce8e6] px-3.5 py-2.5 text-xs text-[#c5221f]">
              <div className="flex items-start gap-2">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{error}</span>
              </div>
              <button
                type="button"
                onClick={() => setError('')}
                className="shrink-0 rounded-full p-0.5 hover:bg-[#f2b8b5]/50"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {notice && !createdSecret && (
            <div className="flex items-start justify-between gap-2 rounded-xl border border-[#b7e1cd] bg-[#e6f4ea] px-3.5 py-2.5 text-xs text-[#137333]">
              <div className="flex items-start gap-2">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{notice}</span>
              </div>
              <button
                type="button"
                onClick={() => setNotice('')}
                className="shrink-0 rounded-full p-0.5 hover:bg-[#ceead6]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* Active App Passwords List */}
          <div className="rounded-2xl border border-[#e0e3eb] bg-white p-4">
            <h3 className="mb-3 text-sm font-semibold text-[#1f1f1f]">Active App Passwords</h3>
            {loading ? (
              <div className="space-y-2">
                {[0, 1].map((i) => (
                  <div key={i} className="h-14 animate-pulse rounded-xl bg-[#f1f3f4]" />
                ))}
              </div>
            ) : items.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#dadce0] bg-[#f8fafd] px-4 py-6 text-center text-xs text-[#5f6368]">
                No app passwords created yet. Generate one above to connect your projects.
              </div>
            ) : (
              <div className="space-y-2">
                {items.map((item) => (
                  <div
                    key={item.id}
                    className="flex flex-col gap-2 rounded-xl border border-[#eceff1] bg-[#f8fafd] p-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate text-sm font-medium text-[#1f1f1f]">
                          {item.label}
                        </span>
                        <code className="rounded bg-white px-2 py-0.5 font-mono text-[11px] text-[#5f6368] ring-1 ring-[#e0e3eb]">
                          {item.masked}
                        </code>
                      </div>
                      <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-[#5f6368]">
                        <span>Created: {formatDate(item.createdAt)}</span>
                        <span>Last used: {formatDate(item.lastUsedAt)}</span>
                      </div>
                    </div>

                    {confirmRevokeId === item.id ? (
                      <div className="flex shrink-0 items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => setConfirmRevokeId('')}
                          className="rounded-full px-2.5 py-1 text-xs text-[#5f6368] hover:bg-[#e1e5ea]"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={busy === `revoke-${item.id}`}
                          onClick={() => handleRevoke(item.id)}
                          className="rounded-full bg-[#c5221f] px-3 py-1 text-xs font-semibold text-white hover:bg-[#a51d1a] disabled:opacity-50"
                        >
                          {busy === `revoke-${item.id}` ? 'Revoking...' : 'Confirm'}
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmRevokeId(item.id)}
                        className="inline-flex shrink-0 items-center justify-center gap-1 self-end rounded-full border border-[#f2b8b5] bg-white px-3 py-1 text-xs font-medium text-[#c5221f] hover:bg-[#fce8e6] sm:self-center"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Revoke
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Code Integration Snippets */}
          <div className="rounded-2xl border border-[#e0e3eb] bg-white p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex rounded-full bg-[#f1f3f4] p-1 text-xs">
                <button
                  type="button"
                  onClick={() => setSnippetTab('smtp')}
                  className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 font-medium transition ${
                    snippetTab === 'smtp'
                      ? 'bg-white text-[#0b57d0] shadow-xs'
                      : 'text-[#5f6368] hover:text-[#1f1f1f]'
                  }`}
                >
                  <Server className="h-3.5 w-3.5" /> Nodemailer (SMTP)
                </button>
                <button
                  type="button"
                  onClick={() => setSnippetTab('http')}
                  className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 font-medium transition ${
                    snippetTab === 'http'
                      ? 'bg-white text-[#0b57d0] shadow-xs'
                      : 'text-[#5f6368] hover:text-[#1f1f1f]'
                  }`}
                >
                  <Code2 className="h-3.5 w-3.5" /> HTTP API
                </button>
              </div>
              <button
                type="button"
                onClick={() => copyText(activeSnippet, 'snippet')}
                className="inline-flex items-center gap-1 rounded-full border border-[#dadce0] bg-white px-3 py-1 text-[11px] font-medium text-[#444746] hover:bg-[#f1f3f4]"
              >
                {copiedKey === 'snippet' ? (
                  <>
                    <Check className="h-3 w-3 text-[#137333]" /> Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" /> Copy Code
                  </>
                )}
              </button>
            </div>
            <pre className="overflow-x-auto rounded-xl bg-[#1e2430] p-3.5 font-mono text-[11px] leading-relaxed text-[#e6edf3]">
              {activeSnippet}
            </pre>
          </div>
        </div>

        {/* Footer */}
        <div className="flex shrink-0 justify-end border-t border-[#eceff1] bg-white px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-full bg-[#f1f3f4] px-5 py-2 text-xs font-medium text-[#1f1f1f] hover:bg-[#e1e5ea]"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
