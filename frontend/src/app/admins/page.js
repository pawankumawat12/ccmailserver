'use client';

import { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import {
  ArrowLeft,
  ShieldCheck,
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
  CheckCircle2,
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
} from 'lucide-react';
import {
  authApi,
  adminsApi,
  getAccessToken,
  setAccessToken,
  refreshSession,
} from '@/lib/api';
import { SenderAvatar } from '@/components/SenderAvatar';

function formatCreatedDate(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' });
}

export default function AdminsPage() {
  const router = useRouter();
  const [user, setUser] = useState(null);
  const [checkingAuth, setCheckingAuth] = useState(true);

  const [admins, setAdmins] = useState([]);
  const [primaryDomain, setPrimaryDomain] = useState('closedcircuit.in');
  const [summary, setSummary] = useState({
    totalAdmins: 0,
    activeAdmins: 0,
    disabledAdmins: 0,
    pendingSetupAdmins: 0,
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
  const [toast, setToast] = useState('');

  // Create Admin Modal state
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [createLocalPart, setCreateLocalPart] = useState('');
  const [createPassword, setCreatePassword] = useState('');
  const [showCreatePassword, setShowCreatePassword] = useState(false);
  const [createError, setCreateError] = useState('');

  // Edit Admin Modal state
  const [editTarget, setEditTarget] = useState(null);
  const [editName, setEditName] = useState('');
  const [editLocalPart, setEditLocalPart] = useState('');
  const [editPassword, setEditPassword] = useState('');
  const [showEditPassword, setShowEditPassword] = useState(false);
  const [editError, setEditError] = useState('');

  // Delete Admin Confirm Modal state
  const [deleteTarget, setDeleteTarget] = useState(null);

  const showNotice = useCallback((msg) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(''), 3200);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchQuery);
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  useEffect(() => {
    let active = true;

    async function initSession() {
      let token = getAccessToken();
      let resolvedUser = null;

      if (!token) {
        const session = await refreshSession();
        token = session.token;
        resolvedUser = session.user;
      }

      if (!token) {
        if (active) router.replace('/login');
        return;
      }

      try {
        if (!resolvedUser) {
          const res = await authApi.me();
          resolvedUser = res.user;
        }
        if (!active) return;

        if (resolvedUser?.mustChangePassword) {
          router.replace('/login');
          return;
        }
        if (resolvedUser?.role !== 'super_admin') {
          router.replace('/');
          return;
        }

        setUser(resolvedUser);
      } catch {
        setAccessToken('');
        if (active) router.replace('/login');
      } finally {
        if (active) setCheckingAuth(false);
      }
    }

    initSession();
    return () => {
      active = false;
    };
  }, [router]);

  const loadAdmins = useCallback(async () => {
    setLoadingList(true);
    setError('');
    try {
      const res = await adminsApi.list({
        page,
        limit,
        status: statusFilter,
        search: debouncedSearch.trim(),
      });
      setAdmins(res.admins || []);
      if (res.pagination) setPagination(res.pagination);
      if (res.summary) setSummary(res.summary);
      if (res.primaryDomain) setPrimaryDomain(res.primaryDomain);
    } catch (err) {
      if (err.status === 401) {
        setAccessToken('');
        router.replace('/login');
        return;
      }
      if (err.status === 403) {
        router.replace('/');
        return;
      }
      setError(err.message || 'Failed to load admins');
    } finally {
      setLoadingList(false);
    }
  }, [page, limit, statusFilter, debouncedSearch, router]);

  useEffect(() => {
    if (!user) return;
    loadAdmins();
  }, [user, loadAdmins]);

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
      const res = await adminsApi.create({
        localPart: cleanLocal,
        password: createPassword,
      });
      setShowCreateModal(false);
      setCreateLocalPart('');
      setCreatePassword('');
      setShowCreatePassword(false);
      showNotice(res.message || 'Admin created');
      if (page !== 1) {
        setPage(1);
      } else {
        await loadAdmins();
      }
    } catch (err) {
      setCreateError(err.message || 'Failed to create admin');
    } finally {
      setBusy('');
    }
  }

  function openEditModal(admin) {
    setEditTarget(admin);
    setEditName(admin.name || '');
    setEditLocalPart(String(admin.email || '').split('@')[0] || '');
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
      const res = await adminsApi.update(editTarget.id, payload);
      setEditTarget(null);
      setEditPassword('');
      showNotice(res.message || 'Admin updated');
      await loadAdmins();
    } catch (err) {
      setEditError(err.message || 'Failed to update admin');
    } finally {
      setBusy('');
    }
  }

  async function handleToggleActive(admin) {
    setError('');
    setBusy(`toggle-${admin.id}`);
    try {
      const nextActive = admin.isActive === false;
      const res = await adminsApi.update(admin.id, { isActive: nextActive });
      showNotice(res.message || (nextActive ? 'Admin enabled' : 'Admin disabled'));
      await loadAdmins();
    } catch (err) {
      setError(err.message || 'Failed to update admin status');
    } finally {
      setBusy('');
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return;
    setError('');
    setBusy(`del-${deleteTarget.id}`);
    try {
      const res = await adminsApi.remove(deleteTarget.id);
      const removedEmail = deleteTarget.email;
      setDeleteTarget(null);
      showNotice(res.message || `Admin ${removedEmail} deleted`);
      if (admins.length === 1 && page > 1) {
        setPage((p) => Math.max(1, p - 1));
      } else {
        await loadAdmins();
      }
    } catch (err) {
      setError(err.message || 'Failed to delete admin');
    } finally {
      setBusy('');
    }
  }

  if (checkingAuth || !user) {
    return (
      <div className="flex h-[100dvh] items-center justify-center bg-[#f6f8fc] text-sm text-[#444746]">
        Loading Admin Management...
      </div>
    );
  }

  const startItem = pagination.total === 0 ? 0 : (pagination.page - 1) * pagination.limit + 1;
  const endItem = Math.min(pagination.total, pagination.page * pagination.limit);

  return (
    <div className="min-h-[100dvh] bg-[#f6f8fc] text-[#1f1f1f]">
      {/* Top Header */}
      <header className="sticky top-0 z-30 border-b border-[#e0e3eb] bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
            <button
              type="button"
              onClick={() => router.push('/')}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[#dadce0] bg-white px-3 py-1.5 text-xs font-medium text-[#444746] hover:bg-[#f1f3f4]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Back to Inbox</span>
              <span className="sm:hidden">Inbox</span>
            </button>

            <div className="flex min-w-0 items-center gap-2.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#e8f0fe] text-[#0b57d0]">
                <ShieldCheck className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="truncate text-base font-semibold text-[#1f1f1f] sm:text-lg">
                    Admin Management
                  </h1>
                  <span className="hidden rounded-full bg-[#e8f0fe] px-2.5 py-0.5 text-[11px] font-medium text-[#0b57d0] sm:inline-block">
                    @{primaryDomain}
                  </span>
                </div>
                <p className="truncate text-xs text-[#5f6368]">
                  Super Admin: {user.email}
                </p>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={loadAdmins}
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
              Create Admin
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-5 px-4 py-5 sm:px-6 sm:py-6">
        {/* Summary Stats */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-2xl border border-[#e0e3eb] bg-white p-4">
            <div className="text-xs font-medium text-[#5f6368]">Total Admins</div>
            <div className="mt-1 text-2xl font-semibold text-[#1f1f1f]">
              {summary.totalAdmins}
            </div>
          </div>
          <div className="rounded-2xl border border-[#e0e3eb] bg-white p-4">
            <div className="text-xs font-medium text-[#5f6368]">Active</div>
            <div className="mt-1 text-2xl font-semibold text-[#137333]">
              {summary.activeAdmins}
            </div>
          </div>
          <div className="rounded-2xl border border-[#e0e3eb] bg-white p-4">
            <div className="text-xs font-medium text-[#5f6368]">Disabled</div>
            <div className="mt-1 text-2xl font-semibold text-[#c5221f]">
              {summary.disabledAdmins}
            </div>
          </div>
          <div className="rounded-2xl border border-[#e0e3eb] bg-white p-4">
            <div className="text-xs font-medium text-[#5f6368]">Setup Pending</div>
            <div className="mt-1 text-2xl font-semibold text-[#b06000]">
              {summary.pendingSetupAdmins}
            </div>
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
                ].map(([val, label]) => (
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
                    {label}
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
                  <th className="py-3 pr-4">Admin</th>
                  <th className="px-4 py-3">Email</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">First Login</th>
                  <th className="px-4 py-3">Created</th>
                  <th className="py-3 pl-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eceff1]">
                {loadingList && admins.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-xs text-[#5f6368]">
                      Loading admins...
                    </td>
                  </tr>
                ) : admins.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-xs text-[#5f6368]">
                      No Admin accounts found. Click <strong>Create Admin</strong> to add one.
                    </td>
                  </tr>
                ) : (
                  admins.map((admin) => {
                    const isActive = admin.isActive !== false;
                    return (
                      <tr key={admin.id} className="transition hover:bg-[#f8fafd]">
                        <td className="py-3 pr-4">
                          <div className="flex items-center gap-2.5">
                            <SenderAvatar name={admin.name} email={admin.email} size="sm" />
                            <span className="font-medium text-[#1f1f1f]">{admin.name}</span>
                          </div>
                        </td>
                        <td className="px-4 py-3 font-mono text-[11px] text-[#444746]">
                          {admin.email}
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
                          {admin.mustChangePassword ? (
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
                          {formatCreatedDate(admin.createdAt)}
                        </td>
                        <td className="py-3 pl-4 text-right">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openEditModal(admin)}
                              className="rounded-full p-1.5 text-[#444746] hover:bg-[#e8f0fe] hover:text-[#0b57d0]"
                              title="Edit / Reset Password"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={busy === `toggle-${admin.id}`}
                              onClick={() => handleToggleActive(admin)}
                              className={`rounded-full p-1.5 disabled:opacity-50 ${
                                isActive
                                  ? 'text-[#444746] hover:bg-[#fef7e0] hover:text-[#b06000]'
                                  : 'text-[#137333] hover:bg-[#e6f4ea]'
                              }`}
                              title={isActive ? 'Disable admin' : 'Enable admin'}
                            >
                              {isActive ? (
                                <UserX className="h-3.5 w-3.5" />
                              ) : (
                                <UserCheck className="h-3.5 w-3.5" />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(admin)}
                              className="rounded-full p-1.5 text-[#444746] hover:bg-[#fce8e6] hover:text-[#c5221f]"
                              title="Delete admin"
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
            {loadingList && admins.length === 0 ? (
              <div className="py-8 text-center text-xs text-[#5f6368]">Loading admins...</div>
            ) : admins.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#dadce0] bg-[#f8fafd] px-4 py-8 text-center text-xs text-[#5f6368]">
                No Admin accounts found. Tap <strong>Create Admin</strong> above to add one.
              </div>
            ) : (
              admins.map((admin) => {
                const isActive = admin.isActive !== false;
                return (
                  <div
                    key={admin.id}
                    className="rounded-xl border border-[#eceff1] bg-[#f8fafd] p-3.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <SenderAvatar name={admin.name} email={admin.email} size="sm" />
                        <div className="min-w-0">
                          <div className="truncate text-sm font-medium text-[#1f1f1f]">
                            {admin.name}
                          </div>
                          <div className="truncate font-mono text-[11px] text-[#5f6368]">
                            {admin.email}
                          </div>
                        </div>
                      </div>
                      <span
                        className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                          isActive
                            ? 'bg-[#e6f4ea] text-[#137333]'
                            : 'bg-[#fce8e6] text-[#c5221f]'
                        }`}
                      >
                        {isActive ? 'Active' : 'Disabled'}
                      </span>
                    </div>

                    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-[#e0e3eb] pt-2.5">
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#5f6368]">
                        <span>{formatCreatedDate(admin.createdAt)}</span>
                        {admin.mustChangePassword && (
                          <span className="rounded-full bg-[#fef7e0] px-2 py-0.5 text-[10px] font-medium text-[#b06000]">
                            Setup pending
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openEditModal(admin)}
                          className="rounded-full p-2 text-[#444746] hover:bg-[#e8f0fe] hover:text-[#0b57d0]"
                          title="Edit / Reset Password"
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          disabled={busy === `toggle-${admin.id}`}
                          onClick={() => handleToggleActive(admin)}
                          className={`rounded-full p-2 disabled:opacity-50 ${
                            isActive
                              ? 'text-[#444746] hover:bg-[#fef7e0] hover:text-[#b06000]'
                              : 'text-[#137333] hover:bg-[#e6f4ea]'
                          }`}
                          title={isActive ? 'Disable admin' : 'Enable admin'}
                        >
                          {isActive ? (
                            <UserX className="h-4 w-4" />
                          ) : (
                            <UserCheck className="h-4 w-4" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(admin)}
                          className="rounded-full p-2 text-[#444746] hover:bg-[#fce8e6] hover:text-[#c5221f]"
                          title="Delete admin"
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
              <strong>{pagination.total}</strong> admins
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
      </main>

      {/* Create Admin Popup */}
      {showCreateModal && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 backdrop-blur-[1px] sm:items-center sm:p-4"
          onClick={() => busy !== 'create' && setShowCreateModal(false)}
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleCreateSubmit}
            className="w-full max-w-md overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl"
          >
            <div className="flex items-center justify-between border-b border-[#eceff1] px-5 py-4">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 items-center justify-center rounded-full bg-[#e8f0fe] text-[#0b57d0]">
                  <ShieldCheck className="h-4 w-4" />
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-[#1f1f1f]">Create New Admin</h2>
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
                  Admin Username
                </label>
                <div className="flex items-center rounded-xl border border-[#dadce0] bg-white px-3 focus-within:border-[#0b57d0]">
                  <AtSign className="mr-1.5 h-4 w-4 shrink-0 text-[#5f6368]" />
                  <input
                    type="text"
                    required
                    autoFocus
                    value={createLocalPart}
                    onChange={(e) => setCreateLocalPart(e.target.value)}
                    placeholder="pawan"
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
                The new Admin will be required to enter their Display Name and set a new password
                on first login at <strong>/login</strong>.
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
                  {busy === 'create' ? 'Creating...' : 'Create Admin'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Edit / Reset Password Popup */}
      {editTarget && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 backdrop-blur-[1px] sm:items-center sm:p-4"
          onClick={() => busy !== `edit-${editTarget.id}` && setEditTarget(null)}
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleEditSubmit}
            className="w-full max-w-md overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl"
          >
            <div className="flex items-center justify-between border-b border-[#eceff1] px-5 py-4">
              <div className="min-w-0">
                <h2 className="truncate text-sm font-semibold text-[#1f1f1f]">
                  Edit Admin ({editTarget.email})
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

      {/* Delete Confirmation Popup */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 p-0 backdrop-blur-[1px] sm:items-center sm:p-4"
          onClick={() => busy !== `del-${deleteTarget.id}` && setDeleteTarget(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl"
          >
            <div className="flex items-center justify-between border-b border-[#eceff1] px-5 py-4">
              <div className="flex items-center gap-2">
                <AlertCircle className="h-4 w-4 text-[#c5221f]" />
                <h2 className="text-sm font-semibold text-[#1f1f1f]">Delete Admin Account</h2>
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
                Remove Admin login access for{' '}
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
                  {busy === `del-${deleteTarget.id}` ? 'Deleting...' : 'Delete Admin'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div className="fixed bottom-4 left-4 z-50 flex items-center gap-2 rounded-xl bg-[#202124] px-4 py-3 text-xs font-medium text-white shadow-lg">
          <CheckCircle2 className="h-4 w-4 text-[#81c995]" />
          {toast}
        </div>
      )}
    </div>
  );
}
