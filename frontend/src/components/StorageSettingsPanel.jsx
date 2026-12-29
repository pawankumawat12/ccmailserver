'use client';

import { useState, useEffect, useCallback } from 'react';
import {
  AlertCircle,
  RefreshCw,
  Mail,
  Users,
  Sparkles,
  Check,
  Clock,
  ShieldCheck,
  ExternalLink,
} from 'lucide-react';
import { closedCircuitBillingApi, subscriptionsApi } from '@/lib/api';
import { formatStorageSize } from './StorageModal';

export function formatPlanPrice(amount, currency = 'INR') {
  const num = Number(amount);
  if (!Number.isFinite(num)) return '';
  const symbol = currency === 'USD' ? '$' : '₹';
  const locale = currency === 'USD' ? 'en-US' : 'en-IN';
  if (num === 0) return `${symbol}0`;
  return `${symbol}${num % 1 === 0 ? num.toLocaleString(locale) : num.toFixed(2)}`;
}

function formatDate(raw) {
  if (!raw) return '';
  try {
    return new Date(raw).toLocaleDateString(undefined, {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return '';
  }
}

export function StorageSettingsPanel({ onNotice }) {
  const [subOverview, setSubOverview] = useState(null);
  const [loadingSubs, setLoadingSubs] = useState(true);
  const [subError, setSubError] = useState('');

  const [plans, setPlans] = useState([]);
  const [trialMonths, setTrialMonths] = useState(null);
  const [planSource, setPlanSource] = useState('');
  const [manageUrl, setManageUrl] = useState('https://closedcircuit.in/admin/mailserver-billing');
  const [loadingPlans, setLoadingPlans] = useState(true);
  const [plansError, setPlansError] = useState('');

  const loadSubscriptions = useCallback(async () => {
    setLoadingSubs(true);
    setSubError('');
    try {
      const res = await subscriptionsApi.listAdmins();
      setSubOverview(res);
    } catch (err) {
      setSubError(err.message || 'Failed to load admin subscriptions.');
    } finally {
      setLoadingSubs(false);
    }
  }, []);

  const loadCatalog = useCallback(async (force = false) => {
    setLoadingPlans(true);
    setPlansError('');
    try {
      const res = await closedCircuitBillingApi.getPlans({ refresh: force });
      setPlans(res.plans || []);
      if (res.trialDurationMonths) setTrialMonths(res.trialDurationMonths);
      setPlanSource(res.source || '');
      if (res.manageUrl) setManageUrl(res.manageUrl);
      if (force) onNotice?.('Synced plans & trial settings from closedcircuit.in');
    } catch (err) {
      setPlansError(err.message || 'Failed to load plans from Closed Circuit.');
    } finally {
      setLoadingPlans(false);
    }
  }, [onNotice]);

  useEffect(() => {
    loadSubscriptions();
    loadCatalog(false);
  }, [loadSubscriptions, loadCatalog]);

  const effectiveTrialMonths = trialMonths ?? subOverview?.trialDurationMonths ?? 3;
  const admins = subOverview?.admins || [];

  return (
    <div className="space-y-5">
      {/* Central Management Banner */}
      <div className="flex flex-col gap-3 rounded-3xl border border-[#d3e3fd] bg-[#f8fafd] p-5 shadow-sm sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[#e8f0fe] text-[#0b57d0]">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-[#1f1f1f]">
              Managed Centrally on Closed Circuit
            </h2>
            <p className="mt-0.5 text-xs text-[#444746]">
              Storage plans, pricing, free trial duration, and Razorpay payments are managed at{' '}
              <strong>closedcircuit.in</strong>. This panel displays live synced status only.
            </p>
            {planSource && (
              <div className="mt-1.5 inline-flex items-center gap-1.5 rounded-full bg-white px-2.5 py-0.5 text-[10px] font-semibold text-[#0b57d0] border border-[#d3e3fd]">
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    planSource === 'closedcircuit' ? 'bg-[#137333]' : 'bg-[#f29900]'
                  }`}
                />
                {planSource === 'closedcircuit'
                  ? 'Live from closedcircuit.in'
                  : 'Local fallback (check BILLING_SERVICE_SECRET)'}
              </div>
            )}
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              loadCatalog(true);
              loadSubscriptions();
            }}
            disabled={loadingPlans || loadingSubs}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#dadce0] bg-white px-3.5 py-2 text-xs font-medium text-[#444746] hover:bg-[#f1f3f4] disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${loadingPlans || loadingSubs ? 'animate-spin' : ''}`}
            />
            Sync Now
          </button>
          <a
            href={manageUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-full bg-[#0b57d0] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0842a0]"
          >
            Manage on closedcircuit.in
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </div>
      </div>

      {/* Overview Metrics */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-2xl border border-[#e0e3eb] bg-white p-4 shadow-sm">
          <div className="flex items-center gap-1.5 text-xs text-[#5f6368]">
            <Clock className="h-3.5 w-3.5 text-[#0b57d0]" />
            Free Trial Duration
          </div>
          <div className="mt-1.5 text-2xl font-bold text-[#1f1f1f]">
            {effectiveTrialMonths} {effectiveTrialMonths === 1 ? 'Month' : 'Months'}
          </div>
          <div className="mt-0.5 text-[11px] text-[#5f6368]">
            Unlimited storage from each Admin&apos;s first login
          </div>
        </div>

        <div className="rounded-2xl border border-[#e0e3eb] bg-white p-4 shadow-sm">
          <div className="flex items-center gap-1.5 text-xs text-[#5f6368]">
            <Users className="h-3.5 w-3.5 text-[#0b57d0]" />
            Total Storage Used (All)
          </div>
          <div className="mt-1.5 text-2xl font-bold text-[#1f1f1f]">
            {formatStorageSize(subOverview?.totalUsedBytes || 0)}
          </div>
          <div className="mt-0.5 text-[11px] text-[#5f6368]">
            Combined across all workspaces
          </div>
        </div>

        <div className="rounded-2xl border border-[#e0e3eb] bg-white p-4 shadow-sm">
          <div className="flex items-center gap-1.5 text-xs text-[#5f6368]">
            <Mail className="h-3.5 w-3.5 text-[#0b57d0]" />
            Total Stored Emails
          </div>
          <div className="mt-1.5 text-2xl font-bold text-[#1f1f1f]">
            {(subOverview?.totalEmails || 0).toLocaleString()}
          </div>
          <div className="mt-0.5 text-[11px] text-[#5f6368]">
            Across all active mailboxes
          </div>
        </div>
      </div>

      {/* Live Plans Catalog (Read-Only) */}
      <div className="rounded-3xl border border-[#e0e3eb] bg-white p-5 shadow-sm">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-semibold text-[#1f1f1f]">
              <Sparkles className="h-4 w-4 text-[#0b57d0]" />
              Active Admin Storage Plans ({plans.length})
            </h3>
            <p className="mt-0.5 text-xs text-[#5f6368]">
              Fetched from Closed Circuit. Add, edit, or disable plans at{' '}
              <span className="font-medium text-[#444746]">closedcircuit.in/admin/mailserver-billing</span>.
            </p>
          </div>
        </div>

        {plansError && (
          <div className="mb-4 flex items-start gap-2 rounded-xl border border-[#f2b8b5] bg-[#fce8e6] px-3 py-2 text-xs text-[#b3261e]">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{plansError}</span>
          </div>
        )}

        {loadingPlans && plans.length === 0 ? (
          <div className="py-10 text-center text-xs text-[#5f6368]">
            Loading plans from Closed Circuit...
          </div>
        ) : plans.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[#dadce0] bg-[#f8fafd] px-4 py-10 text-center">
            <Sparkles className="mx-auto mb-2 h-6 w-6 text-[#9aa0a6]" />
            <div className="text-xs font-semibold text-[#444746]">
              No active plans found on Closed Circuit
            </div>
            <p className="mt-1 text-xs text-[#5f6368]">
              Create plans in Closed Circuit Super Admin panel and click &quot;Sync Now&quot;.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {plans.map((plan) => (
              <div
                key={plan.id}
                className="flex flex-col rounded-2xl border border-[#e0e3eb] bg-[#fcfcfd] p-4"
              >
                <div className="flex items-start justify-between gap-2">
                  <h4 className="text-sm font-semibold text-[#1f1f1f]">{plan.name}</h4>
                  {plan.badge && (
                    <span className="shrink-0 rounded-full bg-[#e8f0fe] px-2 py-0.5 text-[10px] font-semibold text-[#0b57d0]">
                      {plan.badge}
                    </span>
                  )}
                </div>
                <div className="mt-0.5 text-xs font-semibold text-[#0b57d0]">
                  {formatStorageSize(plan.storageBytes)} Workspace Storage
                </div>
                <div className="mt-3 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <span className="text-xl font-bold text-[#1f1f1f]">
                    {formatPlanPrice(plan.priceMonthly, plan.currency)}
                  </span>
                  <span className="text-xs text-[#5f6368]">/month</span>
                  {plan.priceYearly !== null && plan.priceYearly !== undefined && (
                    <span className="text-[11px] text-[#5f6368]">
                      • {formatPlanPrice(plan.priceYearly, plan.currency)}/year
                    </span>
                  )}
                </div>
                {plan.description && (
                  <p className="mt-2 text-xs text-[#444746]">{plan.description}</p>
                )}
                {plan.features?.length > 0 && (
                  <ul className="mt-3 space-y-1 text-xs text-[#444746]">
                    {plan.features.map((feat, idx) => (
                      <li key={idx} className="flex items-start gap-1.5">
                        <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#137333]" />
                        <span>{feat}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Admin Trials & Subscriptions (Live Status Only) */}
      <div className="rounded-3xl border border-[#e0e3eb] bg-white p-5 shadow-sm">
        <div className="mb-4">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-[#1f1f1f]">
            <ShieldCheck className="h-4 w-4 text-[#0b57d0]" />
            Admin Trials &amp; Subscriptions ({admins.length})
          </h3>
          <p className="mt-0.5 text-xs text-[#5f6368]">
            Live trial, paid plan, and combined workspace storage status for every Admin account.
          </p>
        </div>

        {subError && (
          <div className="mb-4 flex items-start gap-2 rounded-xl border border-[#f2b8b5] bg-[#fce8e6] px-3 py-2 text-xs text-[#b3261e]">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{subError}</span>
          </div>
        )}

        {loadingSubs && admins.length === 0 ? (
          <div className="py-8 text-center text-xs text-[#5f6368]">
            Loading admin subscriptions...
          </div>
        ) : admins.length === 0 ? (
          <div className="rounded-2xl bg-[#f8fafd] py-8 text-center text-xs text-[#5f6368]">
            No Admin accounts created yet.
          </div>
        ) : (
          <div className="space-y-2.5">
            {admins.map((a) => {
              const badgeCls =
                a.status === 'active'
                  ? 'bg-[#e6f4ea] text-[#137333]'
                  : a.isBlocked || a.status === 'expired' || a.status === 'locked'
                    ? 'bg-[#fce8e6] text-[#c5221f]'
                    : 'bg-[#e8f0fe] text-[#0b57d0]';
              const statusLabel =
                a.status === 'active'
                  ? `${a.plan?.name || 'Active Plan'}${a.planExpiresAt ? ` • till ${formatDate(a.planExpiresAt)}` : ''}`
                  : a.isBlocked || a.status === 'expired' || a.status === 'locked'
                    ? 'Expired / Locked'
                    : a.trialDaysLeft !== null
                      ? `Trial • ${a.trialDaysLeft}d left`
                      : 'Trial (Not started)';
              return (
                <div
                  key={a.id}
                  className="flex flex-col gap-2 rounded-2xl border border-[#eceff1] bg-[#f8fafd] px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-xs font-semibold text-[#1f1f1f]">
                        {a.email}
                      </span>
                      <span className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${badgeCls}`}>
                        {statusLabel}
                      </span>
                    </div>
                    <div className="mt-0.5 text-[11px] text-[#5f6368]">
                      {formatStorageSize(a.usedBytes)} used
                      {a.quotaBytes
                        ? ` / ${formatStorageSize(a.quotaBytes)} (${a.percentUsed}%)`
                        : ' (Unlimited during trial)'}
                      {a.billedAddressesCount
                        ? ` • ${a.billedAddressesCount} billed account(s)`
                        : ''}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
