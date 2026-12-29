'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import {
  X,
  HardDrive,
  Paperclip,
  FileText,
  Trash2,
  Inbox,
  Send,
  AlertTriangle,
  RefreshCw,
  Sparkles,
  Check,
  Clock,
} from 'lucide-react';
import { mailApi, closedCircuitBillingApi } from '@/lib/api';

const BYTES_PER_MB = 1024 * 1024;
const BYTES_PER_GB = 1024 * 1024 * 1024;

export function formatStorageSize(bytes = 0) {
  const num = Math.max(0, Number(bytes) || 0);
  if (num < 1024) return `${Math.round(num)} B`;
  if (num < BYTES_PER_MB) return `${(num / 1024).toFixed(1)} KB`;
  if (num < BYTES_PER_GB) {
    return `${(num / BYTES_PER_MB).toFixed(num < 10 * BYTES_PER_MB ? 1 : 0)} MB`;
  }
  return `${(num / BYTES_PER_GB).toFixed(num % BYTES_PER_GB === 0 ? 0 : 2)} GB`;
}

function formatPrice(amount, currency = 'INR') {
  const num = Number(amount);
  if (!Number.isFinite(num)) return '';
  const symbol = currency === 'USD' ? '$' : '₹';
  const locale = currency === 'USD' ? 'en-US' : 'en-IN';
  if (num === 0) return `${symbol}0`;
  return `${symbol}${num % 1 === 0 ? num.toLocaleString(locale) : num.toFixed(2)}`;
}

function formatShortDate(raw) {
  if (!raw) return '';
  try {
    return new Date(raw).toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  } catch {
    return '';
  }
}

export function StorageModal({ isOpen, onClose, userEmail, onSubscriptionChanged, onDeleted }) {
  const [activeTab, setActiveTab] = useState('plans'); // 'plans' | 'usage'
  const [billingCycle, setBillingCycle] = useState('monthly');

  const [subscription, setSubscription] = useState(null);
  const [workspaceMailboxes, setWorkspaceMailboxes] = useState([]);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [confirmId, setConfirmId] = useState('');
  const [deletingId, setDeletingId] = useState('');

  const [plans, setPlans] = useState([]);
  const [trialMonths, setTrialMonths] = useState(null);
  const [loadingPlans, setLoadingPlans] = useState(false);
  const [plansError, setPlansError] = useState('');
  const [buyingPlanId, setBuyingPlanId] = useState('');

  const onSubRef = useRef(onSubscriptionChanged);
  useEffect(() => {
    onSubRef.current = onSubscriptionChanged;
  }, [onSubscriptionChanged]);

  const loadStorage = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await mailApi.getStorage();
      setData(res.storage || null);
      setWorkspaceMailboxes(Array.isArray(res.workspaceMailboxes) ? res.workspaceMailboxes : []);
      if (res.subscription) {
        setSubscription(res.subscription);
        onSubRef.current?.(res.subscription);
      }
    } catch (err) {
      setError(err.message || 'Failed to load workspace storage details.');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadPlans = useCallback(async () => {
    setLoadingPlans(true);
    setPlansError('');
    try {
      const res = await closedCircuitBillingApi.getPlans();
      setPlans(res.plans || []);
      if (Number(res.trialDurationMonths) >= 1) {
        setTrialMonths(Math.round(Number(res.trialDurationMonths)));
      }
    } catch (err) {
      setPlansError(err.message || 'Failed to load storage plans.');
    } finally {
      setLoadingPlans(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    setActiveTab('usage');
    setBillingCycle('monthly');
    setConfirmId('');
    loadStorage();
    loadPlans();
  }, [isOpen, loadStorage, loadPlans]);

  if (!isOpen) return null;

  async function handlePermanentDelete(emailId) {
    setDeletingId(emailId);
    setError('');
    try {
      await mailApi.remove(emailId);
      setConfirmId('');
      onDeleted?.(emailId);
      await loadStorage();
    } catch (err) {
      setError(err.message || 'Failed to delete email.');
    } finally {
      setDeletingId('');
    }
  }

  const isTrial = subscription?.status === 'trial';
  const adminTrialMonths = (() => {
    if (subscription?.firstLoginAt && subscription?.trialEndsAt) {
      const start = new Date(subscription.firstLoginAt);
      const end = new Date(subscription.trialEndsAt);
      const months =
        (end.getFullYear() - start.getFullYear()) * 12 + (end.getMonth() - start.getMonth());
      if (Number.isFinite(months) && months >= 1 && months <= 36) return months;
    }
    return trialMonths;
  })();
  const isActivePlan = subscription?.status === 'active';
  const usedBytes = Number(subscription?.usedBytes ?? data?.usedBytes) || 0;
  const quotaBytes = Number(subscription?.quotaBytes) || 0;
  const percentUsed = Number(subscription?.percentUsed) || 0;
  const isFull = Boolean(subscription?.isFull);
  const isCritical = Boolean(subscription?.isCritical);
  const isWarning = Boolean(subscription?.isWarning);

  const barColor =
    isFull || isCritical
      ? 'bg-[#c5221f]'
      : isWarning
        ? 'bg-[#f29900]'
        : 'bg-[#0b57d0]';

  const folders = [
    { key: 'inbox', label: 'Inbox', icon: Inbox },
    { key: 'sent', label: 'Sent', icon: Send },
    { key: 'drafts', label: 'Drafts', icon: FileText },
    { key: 'trash', label: 'Trash', icon: Trash2 },
  ];

  const hasAnyYearly = plans.some((p) => p.priceYearly !== null && p.priceYearly !== undefined);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]">
      <div className="flex max-h-[90dvh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl">
        {/* Header */}
        <div className="border-b border-[#eceff1]">
          <div className="flex items-center justify-between px-5 py-4">
            <div className="flex min-w-0 items-center gap-2.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#e8f0fe] text-[#0b57d0]">
                {activeTab === 'plans' ? (
                  <Sparkles className="h-5 w-5" />
                ) : (
                  <HardDrive className="h-5 w-5" />
                )}
              </div>
              <div className="min-w-0">
                <h2 className="text-sm font-semibold text-[#1f1f1f]">Admin Plan & Storage</h2>
                <p className="truncate text-[11px] text-[#5f6368]">{userEmail}</p>
              </div>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  loadStorage();
                  loadPlans();
                }}
                disabled={loading || loadingPlans}
                className="rounded-full p-1.5 text-[#5f6368] hover:bg-[#f1f3f4] disabled:opacity-50"
                title="Refresh"
              >
                <RefreshCw
                  className={`h-4 w-4 ${loading || loadingPlans ? 'animate-spin' : ''}`}
                />
              </button>
              <button
                type="button"
                onClick={onClose}
                className="rounded-full p-1.5 text-[#5f6368] hover:bg-[#f1f3f4]"
                aria-label="Close storage popup"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Tabs */}
          <div className="flex gap-1 overflow-x-auto px-4 sm:px-5">
            <button
              type="button"
              onClick={() => setActiveTab('usage')}
              className={`relative inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap px-3.5 py-2 text-xs font-medium transition sm:px-4 ${
                activeTab === 'usage'
                  ? 'text-[#0b57d0]'
                  : 'text-[#5f6368] hover:text-[#1f1f1f]'
              }`}
            >
              <HardDrive className="h-3.5 w-3.5" />
              Workspace Usage
              {activeTab === 'usage' && (
                <span className="absolute bottom-0 left-3 right-3 h-[3px] rounded-t-full bg-[#0b57d0]" />
              )}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('plans')}
              className={`relative inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap px-3.5 py-2 text-xs font-medium transition sm:px-4 ${
                activeTab === 'plans'
                  ? 'text-[#0b57d0]'
                  : 'text-[#5f6368] hover:text-[#1f1f1f]'
              }`}
            >
              <Sparkles className="h-3.5 w-3.5" />
              Storage Plans
              {plans.length > 0 && (
                <span className="rounded-full bg-[#e8f0fe] px-1.5 py-0.5 text-[10px] font-semibold text-[#0b57d0]">
                  {plans.length}
                </span>
              )}
              {activeTab === 'plans' && (
                <span className="absolute bottom-0 left-3 right-3 h-[3px] rounded-t-full bg-[#0b57d0]" />
              )}
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          {activeTab === 'usage' ? (
            <>
              {error && (
                <div className="flex items-start gap-2 rounded-xl border border-[#f2b8b5] bg-[#fce8e6] px-3 py-2 text-xs text-[#b3261e]">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              {loading && !data ? (
                <div className="py-10 text-center text-xs text-[#5f6368]">
                  Loading workspace storage...
                </div>
              ) : (
                <>
                  {/* Trial Banner — ONLY shown during free trial (never after paid plan is active!) */}
                  {isTrial && (
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#d3e3fd] bg-[#e8f0fe]/70 px-4 py-3">
                      <div className="text-xs text-[#0b57d0]">
                        {adminTrialMonths
                          ? `After your ${adminTrialMonths}-month free trial, select a storage plan to continue uninterrupted access.`
                          : 'After your free trial, select a storage plan to continue uninterrupted access.'}
                      </div>
                      <button
                        type="button"
                        onClick={() => setActiveTab('plans')}
                        className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[#0b57d0] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#0842a0]"
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        View Plans
                      </button>
                    </div>
                  )}

                  {/* Trial or Active Plan Summary */}
                  {isTrial ? (
                    <div className="rounded-2xl border border-[#c4eed0] bg-[#e6f4ea]/70 p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="inline-flex items-center gap-1 rounded-full bg-[#137333] px-2.5 py-0.5 text-[10px] font-semibold text-white">
                              <Clock className="h-3 w-3" />
                              Free Trial
                            </span>
                            <span className="text-sm font-semibold text-[#1f1f1f]">
                              Unlimited Storage
                            </span>
                          </div>
                          <p className="mt-1 text-xs text-[#444746]">
                            {subscription?.trialDaysLeft !== null
                              ? `${subscription.trialDaysLeft} day(s) remaining${
                                  subscription.trialEndsAt
                                    ? ` (ends ${formatShortDate(subscription.trialEndsAt)})`
                                    : ''
                                }.`
                              : adminTrialMonths
                                ? `${adminTrialMonths}-month unlimited trial active.`
                                : 'Unlimited free trial active.'}
                          </p>
                        </div>
                        <div className="text-right">
                          <div className="text-xl font-bold text-[#1f1f1f]">
                            {formatStorageSize(usedBytes)}
                          </div>
                          <div className="text-[11px] text-[#5f6368]">total workspace used</div>
                        </div>
                      </div>
                    </div>
                  ) : isActivePlan ? (
                    <div className="rounded-2xl border border-[#e0e3eb] bg-[#f8fafd] p-4">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="inline-flex items-center rounded-full bg-[#137333] px-2.5 py-0.5 text-[10px] font-semibold text-white">
                              Active Plan
                            </span>
                            <span className="text-xs font-semibold text-[#0b57d0]">
                              {subscription.plan?.name || 'Storage Plan'}
                              {subscription.planExpiresAt
                                ? ` • Valid till ${formatShortDate(subscription.planExpiresAt)}`
                                : ''}
                            </span>
                          </div>
                          <div className="mt-1">
                            <span className="text-2xl font-semibold text-[#1f1f1f]">
                              {formatStorageSize(usedBytes)}
                            </span>
                            <span className="ml-1.5 text-sm text-[#5f6368]">
                              of {formatStorageSize(quotaBytes)} used
                            </span>
                          </div>
                        </div>
                        <span
                          className={`text-xs font-semibold ${
                            isFull || isCritical
                              ? 'text-[#c5221f]'
                              : isWarning
                                ? 'text-[#b06000]'
                                : 'text-[#0b57d0]'
                          }`}
                        >
                          {percentUsed}%
                        </span>
                      </div>
                      <div className="mt-3 h-2.5 w-full overflow-hidden rounded-full bg-[#e0e3eb]">
                        <div
                          className={`h-full rounded-full transition-all duration-300 ${barColor}`}
                          style={{
                            width: `${Math.max(usedBytes > 0 ? 1 : 0, Math.min(100, percentUsed))}%`,
                          }}
                        />
                      </div>
                    </div>
                  ) : null}

                  {data && (
                    <>
                      <div className="grid grid-cols-2 gap-3 text-xs">
                        <div className="flex items-center gap-2 rounded-xl border border-[#eceff1] bg-[#f8fafd] px-3 py-2.5">
                          <Paperclip className="h-4 w-4 shrink-0 text-[#0b57d0]" />
                          <div className="min-w-0">
                            <div className="text-[11px] text-[#5f6368]">Your Attachments</div>
                            <div className="font-semibold text-[#1f1f1f]">
                              {formatStorageSize(data.attachmentsBytes)} ({data.attachmentsCount || 0})
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 rounded-xl border border-[#eceff1] bg-[#f8fafd] px-3 py-2.5">
                          <FileText className="h-4 w-4 shrink-0 text-[#5f6368]" />
                          <div className="min-w-0">
                            <div className="text-[11px] text-[#5f6368]">Your Messages</div>
                            <div className="font-semibold text-[#1f1f1f]">
                              {formatStorageSize(data.bodyBytes)} ({data.totalEmails || 0})
                            </div>
                          </div>
                        </div>
                      </div>

                      <div>
                        <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-[#5f6368]">
                          Your Mailbox Folders
                        </h3>
                        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                          {folders.map(({ key, label, icon: FolderIcon }) => {
                            const f = data.breakdownByFolder?.[key] || { bytes: 0, count: 0 };
                            return (
                              <div
                                key={key}
                                className="rounded-xl border border-[#e0e3eb] bg-white px-3 py-2.5"
                              >
                                <div className="flex items-center gap-1.5 text-xs text-[#5f6368]">
                                  <FolderIcon className="h-3.5 w-3.5" />
                                  <span>{label}</span>
                                </div>
                                <div className="mt-1 text-sm font-semibold text-[#1f1f1f]">
                                  {formatStorageSize(f.bytes)}
                                </div>
                                <div className="text-[10px] text-[#5f6368]">
                                  {f.count} {f.count === 1 ? 'mail' : 'mails'}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>

                      {workspaceMailboxes.length > 0 && (
                        <div>
                          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-[#5f6368]">
                            Workspace Mailboxes Storage ({workspaceMailboxes.length})
                          </h3>
                          <div className="divide-y divide-[#eceff1] overflow-hidden rounded-2xl border border-[#e0e3eb]">
                            {workspaceMailboxes.map((mb) => {
                              const sharePct =
                                usedBytes > 0
                                  ? Math.min(100, Number(((mb.usedBytes / usedBytes) * 100).toFixed(1)))
                                  : 0;
                              return (
                                <div
                                  key={mb.address}
                                  className="flex flex-wrap items-center justify-between gap-2 bg-white px-3.5 py-2.5"
                                >
                                  <div className="min-w-0 flex-1">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <span className="truncate text-xs font-medium text-[#1f1f1f]">
                                        {mb.address}
                                      </span>
                                      {mb.isOwn && (
                                        <span className="rounded-full bg-[#e8f0fe] px-2 py-0.5 text-[10px] font-semibold text-[#0b57d0]">
                                          Admin
                                        </span>
                                      )}
                                    </div>
                                    <div className="text-[11px] text-[#5f6368]">
                                      {mb.emailCount} {mb.emailCount === 1 ? 'email' : 'emails'}
                                    </div>
                                  </div>
                                  <div className="flex items-center gap-3">
                                    <div className="hidden h-1.5 w-20 overflow-hidden rounded-full bg-[#e0e3eb] sm:block">
                                      <div
                                        className="h-full rounded-full bg-[#0b57d0]"
                                        style={{ width: `${mb.usedBytes > 0 ? Math.max(3, sharePct) : 0}%` }}
                                      />
                                    </div>
                                    <span className="w-20 text-right text-xs font-semibold text-[#1f1f1f]">
                                      {formatStorageSize(mb.usedBytes)}
                                    </span>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                          <p className="mt-1.5 text-[11px] text-[#5f6368]">
                            Total across all mailboxes above counts toward your Admin workspace storage &amp; plan.
                          </p>
                        </div>
                      )}

                      <div>
                        <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-[#5f6368]">
                          Largest Emails
                        </h3>
                        {!data.largestEmails?.length ? (
                          <div className="rounded-xl border border-[#eceff1] bg-[#f8fafd] px-4 py-6 text-center text-xs text-[#5f6368]">
                            No emails found.
                          </div>
                        ) : (
                          <div className="divide-y divide-[#eceff1] overflow-hidden rounded-2xl border border-[#e0e3eb]">
                            {data.largestEmails.map((mail) => (
                              <div
                                key={mail._id}
                                className="flex flex-wrap items-center justify-between gap-2 bg-white px-3.5 py-2.5 hover:bg-[#f8fafd]"
                              >
                                <div className="min-w-0 flex-1">
                                  <div className="truncate text-xs font-medium text-[#1f1f1f]">
                                    {mail.subject || '(No Subject)'}
                                  </div>
                                  <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-[#5f6368]">
                                    <span className="max-w-[180px] truncate">
                                      {mail.from?.name || mail.from?.address || 'Unknown'}
                                    </span>
                                    <span className="rounded bg-[#f1f3f4] px-1.5 py-0.5 text-[10px] capitalize text-[#444746]">
                                      {mail.folder}
                                    </span>
                                    <span>{formatShortDate(mail.date)}</span>
                                  </div>
                                </div>
                                <div className="flex shrink-0 items-center gap-2">
                                  <span className="text-xs font-semibold text-[#1f1f1f]">
                                    {formatStorageSize(mail.sizeBytes)}
                                  </span>
                                  {confirmId === mail._id ? (
                                    <div className="flex items-center gap-1">
                                      <button
                                        type="button"
                                        onClick={() => setConfirmId('')}
                                        className="rounded-full px-2 py-1 text-[11px] text-[#5f6368] hover:bg-[#f1f3f4]"
                                      >
                                        Cancel
                                      </button>
                                      <button
                                        type="button"
                                        disabled={deletingId === mail._id}
                                        onClick={() => handlePermanentDelete(mail._id)}
                                        className="rounded-full bg-[#c5221f] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[#a50e0e] disabled:opacity-50"
                                      >
                                        {deletingId === mail._id ? 'Deleting...' : 'Delete forever'}
                                      </button>
                                    </div>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => setConfirmId(mail._id)}
                                      className="rounded-full p-1.5 text-[#5f6368] hover:bg-[#fce8e6] hover:text-[#c5221f]"
                                      title="Delete forever"
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                    </button>
                                  )}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </>
                  )}
                </>
              )}
            </>
          ) : (
            <div className="space-y-4">
              {plansError && (
                <div className="flex items-start gap-2 rounded-xl border border-[#f2b8b5] bg-[#fce8e6] px-3 py-2 text-xs text-[#b3261e]">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{plansError}</span>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-[#1f1f1f]">
                    Admin Workspace Storage Plans
                  </h3>
                  <p className="text-xs text-[#5f6368]">
                    Plans cover your entire Admin workspace (you + your created HRM & mailboxes). Purchases will be processed on closedcircuit.in.
                  </p>
                </div>

                {hasAnyYearly && (
                  <div className="inline-flex rounded-full border border-[#dadce0] bg-[#f8fafd] p-0.5 text-xs">
                    <button
                      type="button"
                      onClick={() => setBillingCycle('monthly')}
                      className={`rounded-full px-3 py-1 font-medium transition ${
                        billingCycle === 'monthly'
                          ? 'bg-[#0b57d0] text-white'
                          : 'text-[#5f6368] hover:text-[#1f1f1f]'
                      }`}
                    >
                      Monthly
                    </button>
                    <button
                      type="button"
                      onClick={() => setBillingCycle('yearly')}
                      className={`rounded-full px-3 py-1 font-medium transition ${
                        billingCycle === 'yearly'
                          ? 'bg-[#0b57d0] text-white'
                          : 'text-[#5f6368] hover:text-[#1f1f1f]'
                      }`}
                    >
                      Yearly
                    </button>
                  </div>
                )}
              </div>

              {loadingPlans ? (
                <div className="py-10 text-center text-xs text-[#5f6368]">
                  Loading available plans...
                </div>
              ) : plans.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-[#dadce0] bg-[#f8fafd] px-4 py-8 text-center">
                  <Sparkles className="mx-auto mb-2 h-6 w-6 text-[#9aa0a6]" />
                  <div className="text-xs font-medium text-[#444746]">
                    No upgrade plans available right now
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {plans.map((plan) => {
                    const showYearly =
                      billingCycle === 'yearly' &&
                      plan.priceYearly !== null &&
                      plan.priceYearly !== undefined;
                    const isCurrent =
                      isActivePlan && String(subscription?.plan?.id) === String(plan.id);
                    return (
                      <div
                        key={plan.id}
                        className={`flex flex-col rounded-2xl border p-4 shadow-sm ${
                          isCurrent
                            ? 'border-[#137333] bg-[#e6f4ea]/40'
                            : 'border-[#d3e3fd] bg-white'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <h4 className="text-sm font-semibold text-[#1f1f1f]">{plan.name}</h4>
                          {isCurrent ? (
                            <span className="shrink-0 rounded-full bg-[#137333] px-2 py-0.5 text-[10px] font-semibold text-white">
                              Current
                            </span>
                          ) : plan.badge ? (
                            <span className="shrink-0 rounded-full bg-[#e8f0fe] px-2 py-0.5 text-[10px] font-semibold text-[#0b57d0]">
                              {plan.badge}
                            </span>
                          ) : null}
                        </div>
                        <div className="mt-0.5 text-xs font-semibold text-[#0b57d0]">
                          {formatStorageSize(plan.storageBytes)} Workspace Storage
                        </div>

                        <div className="mt-3">
                          <span className="text-2xl font-bold text-[#1f1f1f]">
                            {formatPrice(
                              showYearly ? plan.priceYearly : plan.priceMonthly,
                              plan.currency
                            )}
                          </span>
                          <span className="ml-1 text-xs text-[#5f6368]">
                            /{showYearly ? 'year' : 'month'}
                          </span>
                        </div>

                        {plan.description && (
                          <p className="mt-2 text-xs text-[#444746]">{plan.description}</p>
                        )}

                        {plan.features?.length > 0 && (
                          <ul className="mt-3 space-y-1.5 text-xs text-[#444746]">
                            {plan.features.map((feat, idx) => (
                              <li key={idx} className="flex items-start gap-1.5">
                                <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#137333]" />
                                <span>{feat}</span>
                              </li>
                            ))}
                          </ul>
                        )}

                        <div className="mt-auto pt-4">
                          <button
                            type="button"
                            disabled={buyingPlanId === plan.id}
                            onClick={async () => {
                              setPlansError('');
                              setBuyingPlanId(plan.id);
                              try {
                                const res = await closedCircuitBillingApi.createCheckoutSession({
                                  planId: plan.id,
                                  billingCycle: showYearly ? 'yearly' : 'monthly',
                                  returnOrigin:
                                    typeof window !== 'undefined'
                                      ? window.location.origin
                                      : undefined,
                                });
                                const target = res.redirectUrl || res.payUrl;
                                if (!target) {
                                  throw new Error('Checkout URL not received from Closed Circuit.');
                                }
                                window.location.assign(target);
                              } catch (err) {
                                setBuyingPlanId('');
                                setPlansError(err.message || 'Unable to start checkout.');
                              }
                            }}
                            className="w-full rounded-full bg-[#0b57d0] py-2 text-xs font-semibold text-white transition hover:bg-[#0842a0] disabled:opacity-60"
                          >
                            {buyingPlanId === plan.id
                              ? 'Redirecting to Closed Circuit...'
                              : isCurrent
                                ? `Extend (+${showYearly ? '1 yr' : '1 mo'}) — ${formatPrice(
                                    showYearly ? plan.priceYearly : plan.priceMonthly,
                                    plan.currency
                                  )}`
                                : `Buy Now — ${formatPrice(
                                    showYearly ? plan.priceYearly : plan.priceMonthly,
                                    plan.currency
                                  )}`}
                          </button>
                          {isCurrent && (
                            <p className="mt-1.5 text-center text-[10px] text-[#5f6368]">
                              Extends your validity date (keeps {formatStorageSize(plan.storageBytes)}).
                            </p>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="flex justify-end border-t border-[#eceff1] px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-full bg-[#f1f3f4] px-5 py-2 text-xs font-medium text-[#1f1f1f] hover:bg-[#e8eaed]"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
