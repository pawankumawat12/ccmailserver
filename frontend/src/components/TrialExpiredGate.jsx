'use client';

import { useState, useEffect } from 'react';
import { Lock, Sparkles, Check, LogOut, AlertTriangle } from 'lucide-react';
import { closedCircuitBillingApi } from '@/lib/api';

function formatStorageSize(bytes = 0) {
  const num = Math.max(0, Number(bytes) || 0);
  const MB = 1024 * 1024;
  const GB = 1024 * 1024 * 1024;
  if (num < 1024) return `${Math.round(num)} B`;
  if (num < MB) return `${(num / 1024).toFixed(1)} KB`;
  if (num < GB) return `${(num / MB).toFixed(num < 10 * MB ? 1 : 0)} MB`;
  return `${(num / GB).toFixed(num % GB === 0 ? 0 : 2)} GB`;
}

function formatPrice(amount, currency = 'INR') {
  const num = Number(amount);
  if (!Number.isFinite(num)) return '';
  const symbol = currency === 'USD' ? '$' : '₹';
  const locale = currency === 'USD' ? 'en-US' : 'en-IN';
  if (num === 0) return `${symbol}0`;
  return `${symbol}${num % 1 === 0 ? num.toLocaleString(locale) : num.toFixed(2)}`;
}

export function TrialExpiredGate({ user, onLogout, onActivated }) {
  const isAdmin = user?.role === 'admin';
  const [plans, setPlans] = useState([]);
  const [trialMonths, setTrialMonths] = useState(null);
  const [loading, setLoading] = useState(isAdmin);
  const [error, setError] = useState('');
  const [buyingPlanId, setBuyingPlanId] = useState('');
  const [billingCycle, setBillingCycle] = useState('monthly');

  useEffect(() => {
    if (!isAdmin) return;
    let active = true;
    setLoading(true);
    closedCircuitBillingApi
      .getPlans()
      .then((res) => {
        if (!active) return;
        setPlans(res.plans || []);
        if (Number(res.trialDurationMonths) >= 1) {
          setTrialMonths(Math.round(Number(res.trialDurationMonths)));
        }
      })
      .catch((err) => {
        if (!active) return;
        setError(err.message || 'Failed to load available plans.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isAdmin]);

  const hasAnyYearly = plans.some((p) => p.priceYearly !== null && p.priceYearly !== undefined);
  const adminTrialMonths = (() => {
    const sub = user?.subscription;
    if (sub?.firstLoginAt && sub?.trialEndsAt) {
      const start = new Date(sub.firstLoginAt);
      const end = new Date(sub.trialEndsAt);
      const months =
        (end.getFullYear() - start.getFullYear()) * 12 + (end.getMonth() - start.getMonth());
      if (Number.isFinite(months) && months >= 1 && months <= 36) return months;
    }
    return trialMonths;
  })();

  return (
    <div className="flex min-h-[100dvh] items-center justify-center bg-[#f0f4f9] px-4 py-8">
      <div className="w-full max-w-4xl rounded-3xl border border-[#e0e3eb] bg-white p-6 shadow-sm sm:p-9">
        <div className="flex flex-col items-center text-center">
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#fce8e6] text-[#c5221f]">
            <Lock className="h-6 w-6" />
          </div>
          <h1 className="text-xl font-semibold text-[#1f1f1f] sm:text-2xl">
            {isAdmin
              ? adminTrialMonths
                ? `Your ${adminTrialMonths}-Month Free Trial Has Ended`
                : 'Your Free Trial Has Ended'
              : 'Workspace Access Paused'}
          </h1>
          <p className="mt-2 max-w-xl text-sm text-[#444746]">
            {isAdmin
              ? user?.subscription?.lockReason ||
                `Your free unlimited storage trial for ${user.email} has expired. Choose a storage plan below to restore full access for you and your team.`
              : 'Your organization’s storage plan or free trial has ended. Please contact your Admin to activate a storage plan and restore access.'}
          </p>
        </div>

        {isAdmin && (
          <div className="mt-6 space-y-4">
            {error && (
              <div className="flex items-start gap-2 rounded-xl border border-[#f2b8b5] bg-[#fce8e6] px-3 py-2 text-xs text-[#b3261e]">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {hasAnyYearly && (
              <div className="flex justify-center">
                <div className="inline-flex rounded-full border border-[#dadce0] bg-[#f8fafd] p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setBillingCycle('monthly')}
                    className={`rounded-full px-3.5 py-1 font-medium transition ${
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
                    className={`rounded-full px-3.5 py-1 font-medium transition ${
                      billingCycle === 'yearly'
                        ? 'bg-[#0b57d0] text-white'
                        : 'text-[#5f6368] hover:text-[#1f1f1f]'
                    }`}
                  >
                    Yearly
                  </button>
                </div>
              </div>
            )}

            {loading ? (
              <div className="py-10 text-center text-xs text-[#5f6368]">
                Loading available plans...
              </div>
            ) : plans.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-[#dadce0] bg-[#f8fafd] px-4 py-8 text-center">
                <Sparkles className="mx-auto mb-2 h-6 w-6 text-[#9aa0a6]" />
                <div className="text-xs font-medium text-[#444746]">
                  No active plans published yet
                </div>
                <p className="mt-1 text-xs text-[#5f6368]">
                  Please contact the Super Admin to activate your storage plan or extend your trial.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {plans.map((plan) => {
                  const showYearly =
                    billingCycle === 'yearly' &&
                    plan.priceYearly !== null &&
                    plan.priceYearly !== undefined;
                  return (
                    <div
                      key={plan.id}
                      className="flex flex-col rounded-2xl border border-[#d3e3fd] bg-white p-5 shadow-sm"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="text-sm font-semibold text-[#1f1f1f]">{plan.name}</h3>
                        {plan.badge && (
                          <span className="shrink-0 rounded-full bg-[#e8f0fe] px-2 py-0.5 text-[10px] font-semibold text-[#0b57d0]">
                            {plan.badge}
                          </span>
                        )}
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
                            setError('');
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
                              setError(err.message || 'Unable to start checkout.');
                            }
                          }}
                          className="w-full rounded-full bg-[#0b57d0] py-2 text-xs font-semibold text-white transition hover:bg-[#0842a0] disabled:opacity-60"
                        >
                          {buyingPlanId === plan.id
                            ? 'Redirecting to Closed Circuit...'
                            : `Buy Now — ${formatPrice(
                                showYearly ? plan.priceYearly : plan.priceMonthly,
                                plan.currency
                              )}`}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        <div className="mt-6 flex justify-center border-t border-[#eceff1] pt-4">
          <button
            type="button"
            onClick={onLogout}
            className="inline-flex items-center gap-2 rounded-full border border-[#dadce0] px-5 py-2 text-xs font-medium text-[#444746] hover:bg-[#f1f3f4]"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign out
          </button>
        </div>
      </div>
    </div>
  );
}
