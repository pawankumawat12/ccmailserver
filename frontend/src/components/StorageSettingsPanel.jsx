'use client';

import { useState, useEffect, useCallback } from 'react';
import {
  Save,
  AlertCircle,
  CheckCircle2,
  RefreshCw,
  Mail,
  Users,
  Plus,
  Pencil,
  Trash2,
  X,
  Power,
  Sparkles,
  Check,
  Clock,
  ShieldCheck,
} from 'lucide-react';
import { storagePlansApi, subscriptionsApi } from '@/lib/api';
import { formatStorageSize } from './StorageModal';

export function formatPlanPrice(amount, currency = 'INR') {
  const num = Number(amount);
  if (!Number.isFinite(num)) return '';
  const symbol = currency === 'USD' ? '$' : '₹';
  const locale = currency === 'USD' ? 'en-US' : 'en-IN';
  if (num === 0) return `${symbol}0`;
  return `${symbol}${num % 1 === 0 ? num.toLocaleString(locale) : num.toFixed(2)}`;
}

const EMPTY_PLAN_FORM = {
  name: '',
  storageGb: '100',
  priceMonthly: '499',
  priceYearly: '',
  currency: 'INR',
  badge: '',
  description: '',
  featuresText: '',
  sortOrder: '0',
  isActive: true,
};

export function StorageSettingsPanel({ onNotice }) {
  const [subOverview, setSubOverview] = useState(null);
  const [trialMonthsInput, setTrialMonthsInput] = useState('3');
  const [loadingSubs, setLoadingSubs] = useState(true);
  const [savingTrial, setSavingTrial] = useState(false);
  const [trialError, setTrialError] = useState('');
  const [trialSuccess, setTrialSuccess] = useState('');

  // Storage Plans state
  const [plans, setPlans] = useState([]);
  const [loadingPlans, setLoadingPlans] = useState(true);
  const [plansError, setPlansError] = useState('');
  const [planBusyId, setPlanBusyId] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState('');

  const [showPlanModal, setShowPlanModal] = useState(false);
  const [editingPlanId, setEditingPlanId] = useState('');
  const [planForm, setPlanForm] = useState(EMPTY_PLAN_FORM);
  const [savingPlan, setSavingPlan] = useState(false);
  const [planModalError, setPlanModalError] = useState('');

  const loadSubscriptions = useCallback(async () => {
    setLoadingSubs(true);
    setTrialError('');
    try {
      const res = await subscriptionsApi.listAdmins();
      setSubOverview(res);
      setTrialMonthsInput(String(res.trialDurationMonths ?? 3));
    } catch (err) {
      setTrialError(err.message || 'Failed to load admin subscriptions.');
    } finally {
      setLoadingSubs(false);
    }
  }, []);

  const loadPlans = useCallback(async () => {
    setLoadingPlans(true);
    setPlansError('');
    try {
      const res = await storagePlansApi.listAdmin();
      setPlans(res.plans || []);
    } catch (err) {
      setPlansError(err.message || 'Failed to load plans.');
    } finally {
      setLoadingPlans(false);
    }
  }, []);

  useEffect(() => {
    loadSubscriptions();
    loadPlans();
  }, [loadSubscriptions, loadPlans]);

  async function handleSaveTrial(e) {
    e.preventDefault();
    setTrialError('');
    setTrialSuccess('');
    const months = Math.round(Number(trialMonthsInput));
    if (!Number.isFinite(months) || months < 1 || months > 36) {
      setTrialError('Trial duration must be between 1 and 36 months.');
      return;
    }
    setSavingTrial(true);
    try {
      const res = await subscriptionsApi.updateTrialSettings(months);
      setSubOverview(res);
      setTrialMonthsInput(String(res.trialDurationMonths));
      const msg = res.message || `Free trial duration updated to ${months} month(s).`;
      setTrialSuccess(msg);
      onNotice?.(msg);
    } catch (err) {
      setTrialError(err.message || 'Failed to save trial settings.');
    } finally {
      setSavingTrial(false);
    }
  }

  function openCreatePlanModal() {
    setEditingPlanId('');
    setPlanForm(EMPTY_PLAN_FORM);
    setPlanModalError('');
    setShowPlanModal(true);
  }

  function openEditPlanModal(plan) {
    setEditingPlanId(plan.id);
    setPlanForm({
      name: plan.name || '',
      storageGb: String(plan.storageGb ?? ''),
      priceMonthly: String(plan.priceMonthly ?? ''),
      priceYearly:
        plan.priceYearly !== null && plan.priceYearly !== undefined
          ? String(plan.priceYearly)
          : '',
      currency: plan.currency || 'INR',
      badge: plan.badge || '',
      description: plan.description || '',
      featuresText: Array.isArray(plan.features) ? plan.features.join('\n') : '',
      sortOrder: String(plan.sortOrder ?? 0),
      isActive: plan.isActive !== false,
    });
    setPlanModalError('');
    setShowPlanModal(true);
  }

  async function handleSavePlan(e) {
    e.preventDefault();
    setPlanModalError('');

    const cleanName = planForm.name.trim();
    const storageGb = Number(planForm.storageGb);
    const priceMonthly = Number(planForm.priceMonthly);
    const hasYearly = planForm.priceYearly.trim() !== '';
    const priceYearly = hasYearly ? Number(planForm.priceYearly) : null;

    if (!cleanName) return setPlanModalError('Plan name is required.');
    if (!Number.isFinite(storageGb) || storageGb < 0.1 || storageGb > 10000) {
      return setPlanModalError('Storage must be between 0.1 GB and 10,000 GB.');
    }
    if (planForm.priceMonthly.trim() === '' || !Number.isFinite(priceMonthly) || priceMonthly < 0) {
      return setPlanModalError('Enter a valid monthly price.');
    }
    if (hasYearly && (!Number.isFinite(priceYearly) || priceYearly < 0)) {
      return setPlanModalError('Enter a valid yearly price or leave blank.');
    }

    const payload = {
      name: cleanName,
      storageGb,
      priceMonthly,
      priceYearly,
      currency: planForm.currency || 'INR',
      badge: planForm.badge.trim(),
      description: planForm.description.trim(),
      features: planForm.featuresText,
      sortOrder: Number(planForm.sortOrder) || 0,
      isActive: Boolean(planForm.isActive),
    };

    setSavingPlan(true);
    try {
      const res = editingPlanId
        ? await storagePlansApi.update(editingPlanId, payload)
        : await storagePlansApi.create(payload);
      setShowPlanModal(false);
      await Promise.all([loadPlans(), loadSubscriptions()]);
      onNotice?.(res.message || (editingPlanId ? 'Plan updated' : 'Plan created'));
    } catch (err) {
      setPlanModalError(err.message || 'Failed to save plan.');
    } finally {
      setSavingPlan(false);
    }
  }

  async function handleTogglePlanActive(plan) {
    setPlanBusyId(plan.id);
    setPlansError('');
    try {
      const nextState = plan.isActive === false;
      await storagePlansApi.update(plan.id, { isActive: nextState });
      await loadPlans();
      onNotice?.(`Plan "${plan.name}" ${nextState ? 'enabled' : 'disabled'}`);
    } catch (err) {
      setPlansError(err.message || 'Failed to update plan status.');
    } finally {
      setPlanBusyId('');
    }
  }

  async function handleDeletePlan(plan) {
    setPlanBusyId(plan.id);
    setPlansError('');
    try {
      const res = await storagePlansApi.remove(plan.id);
      setConfirmDeleteId('');
      await Promise.all([loadPlans(), loadSubscriptions()]);
      onNotice?.(res.message || 'Plan deleted');
    } catch (err) {
      setPlansError(err.message || 'Failed to delete plan.');
    } finally {
      setPlanBusyId('');
    }
  }

  return (
    <div className="space-y-5">
      {/* Free Trial Settings */}
      <div className="rounded-3xl border border-[#e0e3eb] bg-white p-5 shadow-sm sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[#e8f0fe] text-[#0b57d0]">
              <Clock className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-[#1f1f1f]">
                Admin Free Trial Settings
              </h2>
              <p className="text-xs text-[#5f6368]">
                Every Admin gets unlimited storage free from their first login. After the trial expires, a plan is required to keep access.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              loadSubscriptions();
              loadPlans();
            }}
            disabled={loadingSubs}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#dadce0] px-3 py-1.5 text-xs font-medium text-[#444746] hover:bg-[#f1f3f4] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingSubs ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        {subOverview && (
          <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="rounded-2xl border border-[#e0e3eb] bg-[#f8fafd] px-4 py-3">
              <div className="flex items-center gap-1.5 text-xs text-[#5f6368]">
                <Clock className="h-3.5 w-3.5 text-[#0b57d0]" />
                Default Free Trial
              </div>
              <div className="mt-1 text-xl font-semibold text-[#1f1f1f]">
                {subOverview.trialDurationMonths} {subOverview.trialDurationMonths === 1 ? 'Month' : 'Months'}
              </div>
            </div>
            <div className="rounded-2xl border border-[#e0e3eb] bg-[#f8fafd] px-4 py-3">
              <div className="flex items-center gap-1.5 text-xs text-[#5f6368]">
                <Users className="h-3.5 w-3.5 text-[#0b57d0]" />
                Total Storage Used (All)
              </div>
              <div className="mt-1 text-xl font-semibold text-[#1f1f1f]">
                {formatStorageSize(subOverview.totalUsedBytes)}
              </div>
            </div>
            <div className="rounded-2xl border border-[#e0e3eb] bg-[#f8fafd] px-4 py-3">
              <div className="flex items-center gap-1.5 text-xs text-[#5f6368]">
                <Mail className="h-3.5 w-3.5 text-[#0b57d0]" />
                Total Stored Emails
              </div>
              <div className="mt-1 text-xl font-semibold text-[#1f1f1f]">
                {subOverview.totalEmails || 0}
              </div>
            </div>
          </div>
        )}

        <form onSubmit={handleSaveTrial} className="mt-5 space-y-3">
          {trialError && (
            <div className="flex items-start gap-2 rounded-xl border border-[#f2b8b5] bg-[#fce8e6] px-3 py-2 text-xs text-[#b3261e]">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{trialError}</span>
            </div>
          )}
          {trialSuccess && (
            <div className="flex items-start gap-2 rounded-xl border border-[#c4eed0] bg-[#e6f4ea] px-3 py-2 text-xs text-[#137333]">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{trialSuccess}</span>
            </div>
          )}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="w-full sm:max-w-[220px]">
              <label className="mb-1.5 block text-xs font-medium text-[#444746]">
                Free Trial Duration (Months)
              </label>
              <input
                type="number"
                min="1"
                max="36"
                required
                value={trialMonthsInput}
                onChange={(e) => setTrialMonthsInput(e.target.value)}
                className="w-full rounded-xl border border-[#dadce0] bg-[#f8fafd] px-3.5 py-2.5 text-sm text-[#1f1f1f] outline-none focus:border-[#0b57d0]"
              />
            </div>
            <button
              type="submit"
              disabled={savingTrial}
              className="inline-flex items-center justify-center gap-2 rounded-full bg-[#0b57d0] px-5 py-2.5 text-xs font-semibold text-white shadow-sm hover:bg-[#0842a0] disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              {savingTrial ? 'Saving...' : 'Save Trial Period'}
            </button>
          </div>
          <p className="text-[11px] text-[#5f6368]">
            Applies to Admins starting their first login. Already started trials are not shortened.
          </p>
        </form>
      </div>

      {/* Super Admin Storage Plans Manager */}
      <div className="rounded-3xl border border-[#e0e3eb] bg-white p-5 shadow-sm sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[#f3e8fd] text-[#7627bb]">
              <Sparkles className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-[#1f1f1f]">
                Admin Storage Plans ({plans.length})
              </h2>
              <p className="text-xs text-[#5f6368]">
                Shown ONLY to Admins (never to regular users or HRM). Create, edit, delete, or enable/disable plans here.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={openCreatePlanModal}
            className="inline-flex items-center gap-1.5 rounded-full bg-[#0b57d0] px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-[#0842a0]"
          >
            <Plus className="h-3.5 w-3.5" />
            Create Plan
          </button>
        </div>

        {plansError && (
          <div className="mt-4 flex items-start gap-2 rounded-xl border border-[#f2b8b5] bg-[#fce8e6] px-3 py-2 text-xs text-[#b3261e]">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{plansError}</span>
          </div>
        )}

        {loadingPlans ? (
          <div className="py-8 text-center text-xs text-[#5f6368]">Loading plans...</div>
        ) : plans.length === 0 ? (
          <div className="mt-4 rounded-2xl border border-dashed border-[#dadce0] bg-[#f8fafd] px-4 py-8 text-center">
            <Sparkles className="mx-auto mb-2 h-6 w-6 text-[#9aa0a6]" />
            <div className="text-xs font-medium text-[#444746]">No Admin plans created yet</div>
            <p className="mt-1 text-[11px] text-[#5f6368]">
              Click &quot;Create Plan&quot; to add workspace storage plans for Admins.
            </p>
          </div>
        ) : (
          <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {plans.map((plan) => {
              const isBusy = planBusyId === plan.id;
              return (
                <div
                  key={plan.id}
                  className={`flex flex-col rounded-2xl border p-4 transition ${
                    plan.isActive
                      ? 'border-[#d3e3fd] bg-white hover:shadow-sm'
                      : 'border-[#e0e3eb] bg-[#f8fafd] opacity-80'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <h3 className="truncate text-sm font-semibold text-[#1f1f1f]">
                          {plan.name}
                        </h3>
                        {plan.badge && (
                          <span className="rounded-full bg-[#e8f0fe] px-2 py-0.5 text-[10px] font-semibold text-[#0b57d0]">
                            {plan.badge}
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 text-xs font-medium text-[#0b57d0]">
                        {formatStorageSize(plan.storageBytes)} Workspace Storage
                      </div>
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        plan.isActive
                          ? 'bg-[#e6f4ea] text-[#137333]'
                          : 'bg-[#f1f3f4] text-[#5f6368]'
                      }`}
                    >
                      {plan.isActive ? 'Enabled' : 'Disabled'}
                    </span>
                  </div>

                  <div className="mt-3">
                    <span className="text-2xl font-bold text-[#1f1f1f]">
                      {formatPlanPrice(plan.priceMonthly, plan.currency)}
                    </span>
                    <span className="ml-1 text-xs text-[#5f6368]">/month</span>
                    {plan.priceYearly !== null && (
                      <div className="text-[11px] text-[#5f6368]">
                        or {formatPlanPrice(plan.priceYearly, plan.currency)}/year
                      </div>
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

                  <div className="mt-auto pt-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#eceff1] pt-3">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleTogglePlanActive(plan)}
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition disabled:opacity-50 ${
                          plan.isActive
                            ? 'bg-[#fef7e0] text-[#b06000] hover:bg-[#fde293]'
                            : 'bg-[#e6f4ea] text-[#137333] hover:bg-[#ceead6]'
                        }`}
                      >
                        <Power className="h-3 w-3" />
                        {plan.isActive ? 'Disable' : 'Enable'}
                      </button>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => openEditPlanModal(plan)}
                          className="rounded-full p-1.5 text-[#5f6368] hover:bg-[#e8f0fe] hover:text-[#0b57d0]"
                          title="Edit plan"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        {confirmDeleteId === plan.id ? (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId('')}
                              className="rounded-full px-2 py-1 text-[10px] text-[#5f6368] hover:bg-[#f1f3f4]"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleDeletePlan(plan)}
                              className="rounded-full bg-[#c5221f] px-2.5 py-1 text-[10px] font-semibold text-white hover:bg-[#a50e0e] disabled:opacity-50"
                            >
                              Confirm
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => setConfirmDeleteId(plan.id)}
                            className="rounded-full p-1.5 text-[#5f6368] hover:bg-[#fce8e6] hover:text-[#c5221f]"
                            title="Delete plan"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Admin Subscriptions Table */}
      <div className="rounded-3xl border border-[#e0e3eb] bg-white p-5 shadow-sm sm:p-6">
        <div className="flex items-center gap-2.5">
          <ShieldCheck className="h-5 w-5 text-[#0b57d0]" />
          <div>
            <h3 className="text-sm font-semibold text-[#1f1f1f]">
              Admin Trials & Subscriptions ({subOverview?.adminsCount || 0})
            </h3>
            <p className="text-xs text-[#5f6368]">
              Live trial status, active plan, and combined workspace storage for each Admin account.
            </p>
          </div>
        </div>

        {loadingSubs && !subOverview ? (
          <div className="py-8 text-center text-xs text-[#5f6368]">Loading admins...</div>
        ) : !subOverview?.admins?.length ? (
          <div className="mt-4 rounded-xl bg-[#f8fafd] py-6 text-center text-xs text-[#5f6368]">
            No Admin accounts created yet.
          </div>
        ) : (
          <div className="mt-4 divide-y divide-[#eceff1] overflow-hidden rounded-2xl border border-[#e0e3eb]">
            {subOverview.admins.map((admin) => {
              const badgeCls =
                admin.status === 'active'
                  ? 'bg-[#e6f4ea] text-[#137333]'
                  : admin.status === 'expired'
                    ? 'bg-[#fce8e6] text-[#c5221f]'
                    : 'bg-[#e8f0fe] text-[#0b57d0]';
              const statusText =
                admin.status === 'active'
                  ? `${admin.plan?.name || 'Active Plan'}`
                  : admin.status === 'expired'
                    ? 'Trial Expired'
                    : admin.trialDaysLeft !== null
                      ? `Trial • ${admin.trialDaysLeft}d left`
                      : 'Trial (Not started)';

              return (
                <div
                  key={admin.id}
                  className="flex flex-col gap-1.5 bg-white px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-xs font-semibold text-[#1f1f1f]">
                        {admin.email}
                      </span>
                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${badgeCls}`}>
                        {statusText}
                      </span>
                    </div>
                    <div className="mt-0.5 text-[11px] text-[#5f6368]">
                      {formatStorageSize(admin.usedBytes)} used • {admin.emailCount} emails
                      {admin.plan?.storageBytes
                        ? ` / ${formatStorageSize(admin.plan.storageBytes)}`
                        : ' (Unlimited during trial)'}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Create / Edit Plan Popup (NO outside-click close) */}
      {showPlanModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]">
          <div className="flex max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-3xl bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#eceff1] px-5 py-4">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 items-center justify-center rounded-full bg-[#f3e8fd] text-[#7627bb]">
                  <Sparkles className="h-4 w-4" />
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-[#1f1f1f]">
                    {editingPlanId ? 'Edit Admin Plan' : 'Create Admin Plan'}
                  </h3>
                  <p className="text-[11px] text-[#5f6368]">
                    Shown ONLY to Admin accounts
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowPlanModal(false)}
                className="rounded-full p-1.5 text-[#5f6368] hover:bg-[#f1f3f4]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSavePlan} className="flex-1 space-y-3 overflow-y-auto p-5">
              {planModalError && (
                <div className="flex items-start gap-2 rounded-xl border border-[#f2b8b5] bg-[#fce8e6] px-3 py-2 text-xs text-[#b3261e]">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{planModalError}</span>
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#444746]">
                    Plan Name <span className="text-[#c5221f]">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={60}
                    value={planForm.name}
                    onChange={(e) => setPlanForm((f) => ({ ...f, name: e.target.value }))}
                    placeholder="e.g. Starter 100 GB"
                    className="w-full rounded-xl border border-[#dadce0] bg-[#f8fafd] px-3 py-2 text-sm text-[#1f1f1f] outline-none focus:border-[#0b57d0]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#444746]">
                    Badge (optional)
                  </label>
                  <input
                    type="text"
                    maxLength={30}
                    value={planForm.badge}
                    onChange={(e) => setPlanForm((f) => ({ ...f, badge: e.target.value }))}
                    placeholder="e.g. Popular"
                    className="w-full rounded-xl border border-[#dadce0] bg-[#f8fafd] px-3 py-2 text-sm text-[#1f1f1f] outline-none focus:border-[#0b57d0]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#444746]">
                    Workspace Storage (GB) <span className="text-[#c5221f]">*</span>
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="0.1"
                    max="10000"
                    required
                    value={planForm.storageGb}
                    onChange={(e) => setPlanForm((f) => ({ ...f, storageGb: e.target.value }))}
                    className="w-full rounded-xl border border-[#dadce0] bg-[#f8fafd] px-3 py-2 text-sm text-[#1f1f1f] outline-none focus:border-[#0b57d0]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#444746]">
                    Currency
                  </label>
                  <select
                    value={planForm.currency}
                    onChange={(e) => setPlanForm((f) => ({ ...f, currency: e.target.value }))}
                    className="w-full rounded-xl border border-[#dadce0] bg-[#f8fafd] px-3 py-2 text-sm text-[#1f1f1f] outline-none focus:border-[#0b57d0]"
                  >
                    <option value="INR">INR (₹)</option>
                    <option value="USD">USD ($)</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#444746]">
                    Monthly Price <span className="text-[#c5221f]">*</span>
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    required
                    value={planForm.priceMonthly}
                    onChange={(e) => setPlanForm((f) => ({ ...f, priceMonthly: e.target.value }))}
                    className="w-full rounded-xl border border-[#dadce0] bg-[#f8fafd] px-3 py-2 text-sm text-[#1f1f1f] outline-none focus:border-[#0b57d0]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#444746]">
                    Yearly Price (opt.)
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={planForm.priceYearly}
                    onChange={(e) => setPlanForm((f) => ({ ...f, priceYearly: e.target.value }))}
                    className="w-full rounded-xl border border-[#dadce0] bg-[#f8fafd] px-3 py-2 text-sm text-[#1f1f1f] outline-none focus:border-[#0b57d0]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#444746]">
                    Sort Order
                  </label>
                  <input
                    type="number"
                    value={planForm.sortOrder}
                    onChange={(e) => setPlanForm((f) => ({ ...f, sortOrder: e.target.value }))}
                    className="w-full rounded-xl border border-[#dadce0] bg-[#f8fafd] px-3 py-2 text-sm text-[#1f1f1f] outline-none focus:border-[#0b57d0]"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-[#444746]">
                  Description (optional)
                </label>
                <input
                  type="text"
                  maxLength={200}
                  value={planForm.description}
                  onChange={(e) => setPlanForm((f) => ({ ...f, description: e.target.value }))}
                  className="w-full rounded-xl border border-[#dadce0] bg-[#f8fafd] px-3 py-2 text-sm text-[#1f1f1f] outline-none focus:border-[#0b57d0]"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-[#444746]">
                  Features (one per line)
                </label>
                <textarea
                  rows={3}
                  value={planForm.featuresText}
                  onChange={(e) => setPlanForm((f) => ({ ...f, featuresText: e.target.value }))}
                  placeholder={'100 GB workspace storage\nUnlimited mailboxes\nPriority support'}
                  className="w-full rounded-xl border border-[#dadce0] bg-[#f8fafd] px-3 py-2 text-xs text-[#1f1f1f] outline-none focus:border-[#0b57d0]"
                />
              </div>

              <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-[#e0e3eb] bg-[#f8fafd] px-3 py-2.5 text-xs font-medium text-[#1f1f1f]">
                <input
                  type="checkbox"
                  checked={planForm.isActive}
                  onChange={(e) => setPlanForm((f) => ({ ...f, isActive: e.target.checked }))}
                  className="h-4 w-4 rounded accent-[#0b57d0]"
                />
                <span>Enable plan (show to Admins)</span>
              </label>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowPlanModal(false)}
                  className="rounded-full px-4 py-2 text-xs font-medium text-[#444746] hover:bg-[#f1f3f4]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingPlan}
                  className="rounded-full bg-[#0b57d0] px-5 py-2 text-xs font-semibold text-white hover:bg-[#0842a0] disabled:opacity-60"
                >
                  {savingPlan ? 'Saving...' : editingPlanId ? 'Save Changes' : 'Create Plan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
