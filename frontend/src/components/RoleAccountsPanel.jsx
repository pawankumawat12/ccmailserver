'use client';

import { useState, useEffect, useCallback } from 'react';
import {
  ShieldCheck,
  Users,
  Plus,
  Search,
  X,
  Pencil,
  Trash2,
  UserCheck,
  UserX,
  Eye,
  EyeOff,
  AtSign,
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  Copy,
  Check,
} from 'lucide-react';
import { adminsApi, hrmsApi, setAccessToken } from '@/lib/api';
import { SenderAvatar } from '@/components/SenderAvatar';

function formatCreatedDate(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' });
}

export function RoleAccountsPanel({ mode = 'admin', onNotice, onUnauthorized }) {
  const isHrm = mode === 'hrm';
  const api = isHrm ? hrmsApi : adminsApi;
  const label = isHrm ? 'HRM' : 'Admin';
  const labelPlural = isHrm ? 'HRMs' : 'Admins';
  const Icon = isHrm ? Users : ShieldCheck;

  const [accounts, setAccounts] = useState([]);
  const [primaryDomain, setPrimaryDomain] = useState('closedcircuit.in');
  const [summary, setSummary] = useState({
    total: 0,
    active: 0,
    disabled: 0,
    pendingSetup: 0,
  });
  const [pagination, setPagination] = useState({ page: 1, limit: 10, total: 0, pages: 1 });

  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(10);
  const [statusFilter, setStatusFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');

  const [loadingList, setLoadingList] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [createLocalPart, setCreateLocalPart] = useState('');
  const [createPassword, setCreatePassword] = useState('');
  const [showCreatePassword, setShowCreatePassword] = useState(false);
  const [createError, setCreateError] = useState('');

  const [editTarget, setEditTarget] = useState(null);
  const [editName, setEditName] = useState('');
  const [editLocalPart, setEditLocalPart] = useState('');
  const [editPassword, setEditPassword] = useState('');
  const [showEditPassword, setShowEditPassword] = useState(false);
  const [editError, setEditError] = useState('');

  const [deleteTarget, setDeleteTarget] = useState(null);
  const [copiedEmailId, setCopiedEmailId] = useState('');

  function handleCopyEmail(email, id) {
    navigator.clipboard?.writeText(email);
    setCopiedEmailId(id);
    setTimeout(() => setCopiedEmailId((cur) => (cur === id ? '' : cur)), 1500);
  }

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchQuery);
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const loadAccounts = useCallback(async () => {
    setLoadingList(true);
    setError('');
    try {
      const res = await api.list({
        page,
        limit,
        status: statusFilter,
        search: debouncedSearch.trim(),
      });
      setAccounts(isHrm ? res.hrms || [] : res.admins || []);
      if (res.pagination) setPagination(res.pagination);
      if (res.summary) {
        setSummary(
          isHrm
            ? {
                total: res.summary.totalHrms || 0,
                active: res.summary.activeHrms || 0,
                disabled: res.summary.disabledHrms || 0,
                pendingSetup: res.summary.pendingSetupHrms || 0,
              }
            : {
                total: res.summary.totalAdmins || 0,
                active: res.summary.activeAdmins || 0,
                disabled: res.summary.disabledAdmins || 0,
                pendingSetup: res.summary.pendingSetupAdmins || 0,
              }
        );
      }
      if (res.primaryDomain) setPrimaryDomain(res.primaryDomain);
    } catch (err) {
      if (err.status === 401) {
        setAccessToken('');
        onUnauthorized?.('login');
        return;
      }
      if (err.status === 403) {
        onUnauthorized?.('forbidden');
        return;
      }
      setError(err.message || `Failed to load ${labelPlural.toLowerCase()}`);
    } finally {
      setLoadingList(false);
    }
  }, [api, isHrm, labelPlural, page, limit, statusFilter, debouncedSearch, onUnauthorized]);

  useEffect(() => {
    loadAccounts();
  }, [loadAccounts]);

  async function handleCreateSubmit(e) {
    e.preventDefault();
    setCreateError('');
    const cleanLocal = createLocalPart.trim().toLowerCase().replace(/@.*$/, '');
    if (!cleanLocal) {
      setCreateError('Username is required.');
      return;
    }

    setBusy('create');
    try {
      const res = await api.create({
        localPart: cleanLocal,
        password: createPassword,
      });
      setShowCreateModal(false);
      setCreateLocalPart('');
      setCreatePassword('');
      setShowCreatePassword(false);
      onNotice?.(res.message || `${label} created`);
      if (page !== 1) {
        setPage(1);
      } else {
        await loadAccounts();
      }
    } catch (err) {
      setCreateError(err.message || `Failed to create ${label}`);
    } finally {
      setBusy('');
    }
  }

  function openEditModal(account) {
    setEditTarget(account);
    setEditName(account.name || '');
    setEditLocalPart(String(account.email || '').split('@')[0] || '');
    setEditPassword('');
    setShowEditPassword(false);
    setEditError('');
  }

  async function handleEditSubmit(e) {
    e.preventDefault();
    if (!editTarget) return;
    setEditError('');
    const cleanLocal = editLocalPart.trim().toLowerCase().replace(/@.*$/, '');
    if (!cleanLocal) {
      setEditError('Username is required.');
      return;
    }

    setBusy(`edit-${editTarget.id}`);
    try {
      const payload = {
        name: editName.trim(),
        localPart: cleanLocal,
      };
      if (editPassword.length > 0) {
        payload.password = editPassword;
      }
      const res = await api.update(editTarget.id, payload);
      setEditTarget(null);
      setEditPassword('');
      onNotice?.(res.message || `${label} updated`);
      await loadAccounts();
    } catch (err) {
      setEditError(err.message || `Failed to update ${label}`);
    } finally {
      setBusy('');
    }
  }

  async function handleToggleActive(account) {
    setError('');
    setBusy(`toggle-${account.id}`);
    try {
      const nextActive = account.isActive === false;
      const res = await api.update(account.id, { isActive: nextActive });
      onNotice?.(res.message || (nextActive ? `${label} enabled` : `${label} disabled`));
      await loadAccounts();
    } catch (err) {
      setError(err.message || `Failed to update ${label} status`);
    } finally {
      setBusy('');
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return;
    setError('');
    setBusy(`del-${deleteTarget.id}`);
    try {
      const res = await api.remove(deleteTarget.id);
      const removedEmail = deleteTarget.email;
      setDeleteTarget(null);
      onNotice?.(res.message || `${label} ${removedEmail} deleted`);
      if (accounts.length === 1 && page > 1) {
        setPage((p) => Math.max(1, p - 1));
      } else {
        await loadAccounts();
      }
    } catch (err) {
      setError(err.message || `Failed to delete ${label}`);
    } finally {
      setBusy('');
    }
  }

  const startItem = pagination.total === 0 ? 0 : (pagination.page - 1) * pagination.limit + 1;
  const endItem = Math.min(pagination.total, pagination.page * pagination.limit);

  return (
    <div className="space-y-5">
      {/* Top Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-[#1f1f1f]">
            {isHrm ? 'HRM Accounts' : 'Admin Accounts'}
          </h2>
          <p className="text-xs text-[#5f6368]">
            {isHrm
              ? 'HRM accounts can only create and manage their own email mailboxes — no domain or admin access.'
              : 'Super Admin only — create and manage Admin accounts.'}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={loadAccounts}
            disabled={loadingList}
            className="rounded-full border border-[#dadce0] bg-white p-2 text-[#444746] hover:bg-[#f1f3f4] disabled:opacity-50"
            title="Refresh"
          >
            <RefreshCw className={`h-4 w-4 ${loadingList ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={() => {
              setCreateLocalPart('');
              setCreatePassword('');
              setShowCreatePassword(false);
              setCreateError('');
              setShowCreateModal(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-full bg-[#0b57d0] px-4 py-2 text-xs font-medium text-white shadow-sm hover:bg-[#0842a0]"
          >
            <Plus className="h-4 w-4" />
            Create {label}
          </button>
        </div>
      </div>

      {/* Summary Stats */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-2xl border border-[#e0e3eb] bg-white p-4">
          <div className="text-xs font-medium text-[#5f6368]">Total {labelPlural}</div>
          <div className="mt-1 text-2xl font-semibold text-[#1f1f1f]">{summary.total}</div>
        </div>
        <div className="rounded-2xl border border-[#e0e3eb] bg-white p-4">
          <div className="text-xs font-medium text-[#5f6368]">Active</div>
          <div className="mt-1 text-2xl font-semibold text-[#137333]">{summary.active}</div>
        </div>
        <div className="rounded-2xl border border-[#e0e3eb] bg-white p-4">
          <div className="text-xs font-medium text-[#5f6368]">Disabled</div>
          <div className="mt-1 text-2xl font-semibold text-[#c5221f]">{summary.disabled}</div>
        </div>
        <div className="rounded-2xl border border-[#e0e3eb] bg-white p-4">
          <div className="text-xs font-medium text-[#5f6368]">Setup Pending</div>
          <div className="mt-1 text-2xl font-semibold text-[#b06000]">{summary.pendingSetup}</div>
        </div>
      </div>

      {/* Filter & Search Toolbar */}
      <div className="rounded-2xl border border-[#e0e3eb] bg-white p-4 shadow-xs">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 flex-1 items-center rounded-xl border border-[#dadce0] bg-[#f8fafd] px-3 py-2 focus-within:border-[#0b57d0] focus-within:bg-white sm:max-w-sm">
            <Search className="mr-2 h-4 w-4 shrink-0 text-[#5f6368]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search by name or email..."
              className="w-full bg-transparent text-xs text-[#1f1f1f] outline-none placeholder:text-[#80868b]"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="ml-1 rounded-full p-0.5 text-[#5f6368] hover:bg-[#eaeef5]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 sm:justify-end">
            <div className="inline-flex rounded-full bg-[#f1f3f4] p-1">
              {[
                ['all', 'All'],
                ['active', 'Active'],
                ['disabled', 'Disabled'],
              ].map(([val, text]) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => {
                    setStatusFilter(val);
                    setPage(1);
                  }}
                  className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                    statusFilter === val
                      ? 'bg-white text-[#0b57d0] shadow-xs'
                      : 'text-[#5f6368] hover:text-[#1f1f1f]'
                  }`}
                >
                  {text}
                </button>
              ))}
            </div>

            <select
              value={limit}
              onChange={(e) => {
                setLimit(Number(e.target.value));
                setPage(1);
              }}
              className="rounded-xl border border-[#dadce0] bg-white px-2.5 py-1.5 text-xs text-[#444746] outline-none focus:border-[#0b57d0]"
              aria-label="Rows per page"
            >
              <option value={10}>10 / page</option>
              <option value={20}>20 / page</option>
              <option value={50}>50 / page</option>
            </select>
          </div>
        </div>

        {error && (
          <div className="mt-3 flex items-start gap-2 rounded-xl border border-[#f5c2c7] bg-[#fce8e6] px-3.5 py-2.5 text-xs text-[#c5221f]">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* Desktop Table */}
        <div className="mt-4 hidden overflow-x-auto md:block">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#eceff1] text-[11px] font-semibold uppercase tracking-wide text-[#5f6368]">
                <th className="py-3 pr-4">{label}</th>
                <th className="px-4 py-3">Email</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">First Login</th>
                <th className="px-4 py-3">Created</th>
                <th className="py-3 pl-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#eceff1]">
              {loadingList && accounts.length === 0 ? (
                [0, 1, 2].map((i) => (
                  <tr key={i}>
                    <td colSpan={6} className="py-3">
                      <div className="h-9 animate-pulse rounded-xl bg-[#f1f3f4]" />
                    </td>
                  </tr>
                ))
              ) : accounts.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-xs text-[#5f6368]">
                    No {label} accounts found. Click <strong>Create {label}</strong> to add one.
                  </td>
                </tr>
              ) : (
                accounts.map((account) => {
                  const isActive = account.isActive !== false;
                  return (
                    <tr key={account.id} className="transition hover:bg-[#f8fafd]">
                      <td className="py-3 pr-4">
                        <div className="flex items-center gap-2.5">
                          <SenderAvatar name={account.name} email={account.email} size="sm" />
                          <span className="font-medium text-[#1f1f1f]">{account.name}</span>
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-[#444746]">
                        <div className="inline-flex items-center gap-1.5">
                          <span>{account.email}</span>
                          <button
                            type="button"
                            onClick={() => handleCopyEmail(account.email, account.id)}
                            className="rounded-full p-1 text-[#5f6368] transition hover:bg-[#e8eaed] hover:text-[#1f1f1f]"
                            title="Copy email"
                            aria-label={`Copy ${account.email}`}
                          >
                            {copiedEmailId === account.id ? (
                              <Check className="h-3 w-3 text-[#137333]" />
                            ) : (
                              <Copy className="h-3 w-3" />
                            )}
                          </button>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                            isActive
                              ? 'bg-[#e6f4ea] text-[#137333]'
                              : 'bg-[#fce8e6] text-[#c5221f]'
                          }`}
                        >
                          {isActive ? 'Active' : 'Disabled'}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        {account.mustChangePassword ? (
                          <span className="inline-flex rounded-full bg-[#fef7e0] px-2.5 py-0.5 text-[11px] font-medium text-[#b06000]">
                            Setup pending
                          </span>
                        ) : (
                          <span className="inline-flex rounded-full bg-[#e8f0fe] px-2.5 py-0.5 text-[11px] font-medium text-[#0b57d0]">
                            Completed
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-[#5f6368]">
                        {formatCreatedDate(account.createdAt)}
                      </td>
                      <td className="py-3 pl-4 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openEditModal(account)}
                            className="rounded-full p-1.5 text-[#444746] hover:bg-[#e8f0fe] hover:text-[#0b57d0]"
                            title="Edit / Reset Password"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={busy === `toggle-${account.id}`}
                            onClick={() => handleToggleActive(account)}
                            className={`rounded-full p-1.5 disabled:opacity-50 ${
                              isActive
                                ? 'text-[#444746] hover:bg-[#fef7e0] hover:text-[#b06000]'
                                : 'text-[#137333] hover:bg-[#e6f4ea]'
                            }`}
                            title={isActive ? `Disable ${label}` : `Enable ${label}`}
                          >
                            {isActive ? (
                              <UserX className="h-3.5 w-3.5" />
                            ) : (
                              <UserCheck className="h-3.5 w-3.5" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(account)}
                            className="rounded-full p-1.5 text-[#444746] hover:bg-[#fce8e6] hover:text-[#c5221f]"
                            title={`Delete ${label}`}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Mobile Card List */}
        <div className="mt-4 space-y-2.5 md:hidden">
          {loadingList && accounts.length === 0 ? (
            [0, 1, 2].map((i) => (
              <div
                key={i}
                className="h-24 animate-pulse rounded-xl border border-[#eceff1] bg-[#f8fafd]"
              />
            ))
          ) : accounts.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#dadce0] bg-[#f8fafd] px-4 py-8 text-center text-xs text-[#5f6368]">
              No {label} accounts found. Tap <strong>Create {label}</strong> above to add one.
            </div>
          ) : (
            accounts.map((account) => {
              const isActive = account.isActive !== false;
              return (
                <div
                  key={account.id}
                  className="rounded-xl border border-[#eceff1] bg-[#f8fafd] p-3.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <SenderAvatar name={account.name} email={account.email} size="sm" />
                      <div className="min-w-0">
                        <div className="truncate text-sm font-medium text-[#1f1f1f]">
                          {account.name}
                        </div>
                        <div className="flex min-w-0 items-center gap-1">
                          <span className="truncate font-mono text-[11px] text-[#5f6368]">
                            {account.email}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleCopyEmail(account.email, account.id)}
                            className="shrink-0 rounded-full p-1 text-[#5f6368] hover:bg-[#e8eaed]"
                            aria-label={`Copy ${account.email}`}
                          >
                            {copiedEmailId === account.id ? (
                              <Check className="h-3 w-3 text-[#137333]" />
                            ) : (
                              <Copy className="h-3 w-3" />
                            )}
                          </button>
                        </div>
                      </div>
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                        isActive ? 'bg-[#e6f4ea] text-[#137333]' : 'bg-[#fce8e6] text-[#c5221f]'
                      }`}
                    >
                      {isActive ? 'Active' : 'Disabled'}
                    </span>
                  </div>

                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-[#e0e3eb] pt-2.5">
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#5f6368]">
                      <span>{formatCreatedDate(account.createdAt)}</span>
                      {account.mustChangePassword && (
                        <span className="rounded-full bg-[#fef7e0] px-2 py-0.5 text-[10px] font-medium text-[#b06000]">
                          Setup pending
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => openEditModal(account)}
                        className="rounded-full p-2 text-[#444746] hover:bg-[#e8f0fe] hover:text-[#0b57d0]"
                        title="Edit / Reset Password"
                      >
                        <Pencil className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        disabled={busy === `toggle-${account.id}`}
                        onClick={() => handleToggleActive(account)}
                        className={`rounded-full p-2 disabled:opacity-50 ${
                          isActive
                            ? 'text-[#444746] hover:bg-[#fef7e0] hover:text-[#b06000]'
                            : 'text-[#137333] hover:bg-[#e6f4ea]'
                        }`}
                        title={isActive ? `Disable ${label}` : `Enable ${label}`}
                      >
                        {isActive ? (
                          <UserX className="h-4 w-4" />
                        ) : (
                          <UserCheck className="h-4 w-4" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(account)}
                        className="rounded-full p-2 text-[#444746] hover:bg-[#fce8e6] hover:text-[#c5221f]"
                        title={`Delete ${label}`}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Pagination Footer */}
        <div className="mt-4 flex flex-col items-center justify-between gap-2 border-t border-[#eceff1] pt-3 text-xs text-[#5f6368] sm:flex-row">
          <span>
            Showing <strong>{startItem}</strong>–<strong>{endItem}</strong> of{' '}
            <strong>{pagination.total}</strong> {labelPlural.toLowerCase()}
          </span>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={pagination.page <= 1 || loadingList}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="inline-flex items-center gap-1 rounded-full border border-[#dadce0] bg-white px-3 py-1.5 font-medium text-[#444746] hover:bg-[#f1f3f4] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <ChevronLeft className="h-3.5 w-3.5" /> Prev
            </button>
            <span className="px-1 font-medium text-[#1f1f1f]">
              Page {pagination.page} of {pagination.pages}
            </span>
            <button
              type="button"
              disabled={pagination.page >= pagination.pages || loadingList}
              onClick={() => setPage((p) => Math.min(pagination.pages, p + 1))}
              className="inline-flex items-center gap-1 rounded-full border border-[#dadce0] bg-white px-3 py-1.5 font-medium text-[#444746] hover:bg-[#f1f3f4] disabled:cursor-not-allowed disabled:opacity-40"
            >
              Next <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Create Popup (NO outside-click close) */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 backdrop-blur-[1px] sm:items-center sm:p-4">
          <form
            onSubmit={handleCreateSubmit}
            className="w-full max-w-md overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl"
          >
            <div className="flex items-center justify-between border-b border-[#eceff1] px-5 py-4">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 items-center justify-center rounded-full bg-[#e8f0fe] text-[#0b57d0]">
                  <Icon className="h-4 w-4" />
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-[#1f1f1f]">Create New {label}</h2>
                  <p className="text-[11px] text-[#5f6368]">
                    Email automatically uses @{primaryDomain}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={busy === 'create'}
                onClick={() => setShowCreateModal(false)}
                className="rounded-full p-1.5 text-[#5f6368] hover:bg-[#f1f3f4]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3.5 p-5">
              <div>
                <label className="mb-1 block text-xs font-medium text-[#444746]">
                  {label} Username
                </label>
                <div className="flex items-center rounded-xl border border-[#dadce0] bg-white px-3 focus-within:border-[#0b57d0]">
                  <AtSign className="mr-1.5 h-4 w-4 shrink-0 text-[#5f6368]" />
                  <input
                    type="text"
                    required
                    autoFocus
                    value={createLocalPart}
                    onChange={(e) => setCreateLocalPart(e.target.value)}
                    placeholder={isHrm ? 'hr' : 'pawan'}
                    className="min-w-0 w-full bg-transparent py-2.5 text-sm text-[#1f1f1f] outline-none"
                  />
                  <span className="shrink-0 text-xs font-medium text-[#5f6368]">
                    @{primaryDomain}
                  </span>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-[#444746]">
                  Temporary Password (6+ chars)
                </label>
                <div className="relative">
                  <input
                    type={showCreatePassword ? 'text' : 'password'}
                    required
                    minLength={6}
                    value={createPassword}
                    onChange={(e) => setCreatePassword(e.target.value)}
                    placeholder="Enter temporary password"
                    className="w-full rounded-xl border border-[#dadce0] bg-white py-2.5 pl-3 pr-10 text-sm text-[#1f1f1f] outline-none focus:border-[#0b57d0]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowCreatePassword((v) => !v)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-[#5f6368] hover:text-[#1f1f1f]"
                  >
                    {showCreatePassword ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
              </div>

              <p className="rounded-xl bg-[#f8fafd] px-3 py-2 text-[11px] text-[#5f6368]">
                {isHrm
                  ? 'This HRM account can only create and manage its own email mailboxes (no domain or admin access) and must set a display name & new password on first login.'
                  : 'The new Admin will be required to enter their Display Name and set a new password on first login at /login.'}
              </p>

              {createError && (
                <div className="flex items-start gap-2 rounded-xl bg-[#fce8e6] px-3 py-2 text-xs text-[#c5221f]">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{createError}</span>
                </div>
              )}

              <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
                <button
                  type="button"
                  disabled={busy === 'create'}
                  onClick={() => setShowCreateModal(false)}
                  className="w-full rounded-full border border-[#dadce0] px-4 py-2 text-xs font-medium text-[#444746] hover:bg-[#f1f3f4] sm:w-auto"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy === 'create'}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-full bg-[#0b57d0] px-5 py-2 text-xs font-semibold text-white hover:bg-[#0842a0] disabled:opacity-50 sm:w-auto"
                >
                  <Plus className="h-4 w-4" />
                  {busy === 'create' ? 'Creating...' : `Create ${label}`}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Edit / Reset Password Popup (NO outside-click close) */}
      {editTarget && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 backdrop-blur-[1px] sm:items-center sm:p-4">
          <form
            onSubmit={handleEditSubmit}
            className="w-full max-w-md overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl"
          >
            <div className="flex items-center justify-between border-b border-[#eceff1] px-5 py-4">
              <div className="min-w-0">
                <h2 className="truncate text-sm font-semibold text-[#1f1f1f]">
                  Edit {label} ({editTarget.email})
                </h2>
                <p className="text-[11px] text-[#5f6368]">
                  Update display name, username, or reset password
                </p>
              </div>
              <button
                type="button"
                disabled={busy === `edit-${editTarget.id}`}
                onClick={() => setEditTarget(null)}
                className="rounded-full p-1.5 text-[#5f6368] hover:bg-[#f1f3f4]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3.5 p-5">
              <div>
                <label className="mb-1 block text-xs font-medium text-[#444746]">
                  Display Name
                </label>
                <input
                  type="text"
                  required
                  maxLength={80}
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full rounded-xl border border-[#dadce0] bg-white px-3 py-2 text-sm text-[#1f1f1f] outline-none focus:border-[#0b57d0]"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-[#444746]">Username</label>
                <div className="flex items-center rounded-xl border border-[#dadce0] bg-white px-3 focus-within:border-[#0b57d0]">
                  <AtSign className="mr-1.5 h-4 w-4 shrink-0 text-[#5f6368]" />
                  <input
                    type="text"
                    required
                    value={editLocalPart}
                    onChange={(e) => setEditLocalPart(e.target.value)}
                    className="min-w-0 w-full bg-transparent py-2 text-sm text-[#1f1f1f] outline-none"
                  />
                  <span className="shrink-0 text-xs font-medium text-[#5f6368]">
                    @{primaryDomain}
                  </span>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-[#444746]">
                  Reset Password (optional)
                </label>
                <div className="relative">
                  <input
                    type={showEditPassword ? 'text' : 'password'}
                    minLength={6}
                    value={editPassword}
                    onChange={(e) => setEditPassword(e.target.value)}
                    placeholder="Leave blank to keep current password"
                    className="w-full rounded-xl border border-[#dadce0] bg-white py-2 pl-3 pr-10 text-sm text-[#1f1f1f] outline-none focus:border-[#0b57d0]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowEditPassword((v) => !v)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-[#5f6368] hover:text-[#1f1f1f]"
                  >
                    {showEditPassword ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
              </div>

              {editError && (
                <div className="flex items-start gap-2 rounded-xl bg-[#fce8e6] px-3 py-2 text-xs text-[#c5221f]">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{editError}</span>
                </div>
              )}

              <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
                <button
                  type="button"
                  disabled={busy === `edit-${editTarget.id}`}
                  onClick={() => setEditTarget(null)}
                  className="w-full rounded-full border border-[#dadce0] px-4 py-2 text-xs font-medium text-[#444746] hover:bg-[#f1f3f4] sm:w-auto"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy === `edit-${editTarget.id}`}
                  className="w-full rounded-full bg-[#0b57d0] px-5 py-2 text-xs font-semibold text-white hover:bg-[#0842a0] disabled:opacity-50 sm:w-auto"
                >
                  {busy === `edit-${editTarget.id}` ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Delete Confirmation Popup (NO outside-click close) */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 p-0 backdrop-blur-[1px] sm:items-center sm:p-4">
          <div className="w-full max-w-md overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl">
            <div className="flex items-center justify-between border-b border-[#eceff1] px-5 py-4">
              <div className="flex items-center gap-2">
                <AlertCircle className="h-4 w-4 text-[#c5221f]" />
                <h2 className="text-sm font-semibold text-[#1f1f1f]">Delete {label} Account</h2>
              </div>
              <button
                type="button"
                disabled={busy === `del-${deleteTarget.id}`}
                onClick={() => setDeleteTarget(null)}
                className="rounded-full p-1 text-[#5f6368] hover:bg-[#f1f3f4]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-4 p-5">
              <p className="text-xs text-[#444746]">
                Remove {label} login access for{' '}
                <strong className="break-all text-[#1f1f1f]">{deleteTarget.email}</strong>? Domains,
                mailboxes, and stored emails will remain safe.
              </p>
              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <button
                  type="button"
                  disabled={busy === `del-${deleteTarget.id}`}
                  onClick={() => setDeleteTarget(null)}
                  className="w-full rounded-full border border-[#dadce0] px-4 py-2 text-xs font-medium text-[#444746] hover:bg-[#f1f3f4] sm:w-auto"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={busy === `del-${deleteTarget.id}`}
                  onClick={handleConfirmDelete}
                  className="w-full rounded-full bg-[#c5221f] px-4 py-2 text-xs font-semibold text-white hover:bg-[#a51d1a] disabled:opacity-50 sm:w-auto"
                >
                  {busy === `del-${deleteTarget.id}` ? 'Deleting...' : `Delete ${label}`}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
