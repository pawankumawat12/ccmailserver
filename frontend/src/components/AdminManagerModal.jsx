'use client';

import { useState, useEffect, useCallback } from 'react';
import {
  X,
  ShieldCheck,
  Plus,
  Trash2,
  Pencil,
  Eye,
  EyeOff,
  CheckCircle2,
  AlertCircle,
  UserCheck,
  UserX,
  AtSign,
} from 'lucide-react';
import { adminsApi } from '@/lib/api';

export function AdminManagerModal({ isOpen, onClose, onChanged }) {
  const [admins, setAdmins] = useState([]);
  const [primaryDomain, setPrimaryDomain] = useState('closedcircuit.in');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [statusMessage, setStatusMessage] = useState('');

  const [localPart, setLocalPart] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [editingId, setEditingId] = useState('');
  const [editName, setEditName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editPassword, setEditPassword] = useState('');
  const [showEditPassword, setShowEditPassword] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState('');

  const loadAdmins = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await adminsApi.list();
      setAdmins(res.admins || []);
      if (res.primaryDomain) {
        setPrimaryDomain(res.primaryDomain);
      }
    } catch (err) {
      setError(err.message || 'Failed to load admins');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    setError('');
    setStatusMessage('');
    setEditingId('');
    setConfirmDeleteId('');
    loadAdmins();
  }, [isOpen, loadAdmins]);

  if (!isOpen) return null;

  async function handleCreateAdmin(e) {
    e.preventDefault();
    setError('');
    setStatusMessage('');
    setBusy('create');
    try {
      const cleanLocal = localPart.trim().toLowerCase().replace(/@.*$/, '');
      const res = await adminsApi.create({
        localPart: cleanLocal,
        password,
      });
      setLocalPart('');
      setPassword('');
      setStatusMessage(res.message || 'Admin created.');
      await loadAdmins();
      onChanged?.();
    } catch (err) {
      setError(err.message || 'Failed to create admin');
    } finally {
      setBusy('');
    }
  }

  function startEdit(admin) {
    setEditingId(admin.id);
    setEditName(admin.name || '');
    setEditEmail(admin.email || '');
    setEditPassword('');
    setShowEditPassword(false);
    setConfirmDeleteId('');
    setError('');
    setStatusMessage('');
  }

  async function handleSaveEdit(e) {
    e.preventDefault();
    if (!editingId) return;
    setError('');
    setStatusMessage('');
    setBusy(`edit-${editingId}`);
    try {
      const payload = {
        name: editName.trim(),
        email: editEmail.trim(),
      };
      if (editPassword.length > 0) {
        payload.password = editPassword;
      }
      const res = await adminsApi.update(editingId, payload);
      setEditingId('');
      setEditPassword('');
      setShowEditPassword(false);
      setStatusMessage(res.message || 'Admin updated.');
      await loadAdmins();
      onChanged?.();
    } catch (err) {
      setError(err.message || 'Failed to update admin');
    } finally {
      setBusy('');
    }
  }

  async function handleToggleActive(admin) {
    setError('');
    setStatusMessage('');
    setBusy(`toggle-${admin.id}`);
    try {
      const nextActive = admin.isActive === false;
      const res = await adminsApi.update(admin.id, { isActive: nextActive });
      setStatusMessage(res.message || 'Admin status updated.');
      await loadAdmins();
      onChanged?.();
    } catch (err) {
      setError(err.message || 'Failed to update admin status');
    } finally {
      setBusy('');
    }
  }

  async function handleDeleteAdmin(id) {
    setError('');
    setStatusMessage('');
    setBusy(`del-${id}`);
    try {
      const res = await adminsApi.remove(id);
      setConfirmDeleteId('');
      if (editingId === id) setEditingId('');
      setStatusMessage(res.message || 'Admin removed.');
      await loadAdmins();
      onChanged?.();
    } catch (err) {
      setError(err.message || 'Failed to delete admin');
    } finally {
      setBusy('');
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 backdrop-blur-[1px] sm:items-center sm:p-4">
      <div className="flex max-h-[92dvh] w-full max-w-2xl min-w-0 flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl">
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[#eceff1] px-4 py-3.5 sm:px-6 sm:py-4">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#e8f0fe] text-[#0b57d0]">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h2 className="truncate text-base font-semibold text-[#1f1f1f] sm:text-lg">
                Manage Admins
              </h2>
              <p className="truncate text-xs text-[#5f6368]">
                Super Admin only — create and manage Admin accounts
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="shrink-0 rounded-full p-2 text-[#444746] hover:bg-[#f1f3f4]"
            aria-label="Close"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4 overflow-y-auto overflow-x-hidden bg-[#f8fafd] p-3.5 sm:space-y-5 sm:p-6">
          {/* Create Admin Form */}
          <form
            onSubmit={handleCreateAdmin}
            className="rounded-2xl border border-[#e0e3eb] bg-white p-3.5 shadow-xs sm:p-4"
          >
            <h3 className="mb-3 text-sm font-medium text-[#1f1f1f]">Create New Admin</h3>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div className="flex min-w-0 items-center rounded-xl border border-[#dadce0] bg-white px-3 focus-within:border-[#0b57d0]">
                <AtSign className="mr-1.5 h-4 w-4 shrink-0 text-[#5f6368]" />
                <input
                  type="text"
                  required
                  value={localPart}
                  onChange={(e) => setLocalPart(e.target.value)}
                  placeholder="username (e.g. pawan)"
                  className="min-w-0 w-full bg-transparent py-2 text-sm text-[#1f1f1f] outline-none"
                />
                <span className="shrink-0 text-xs font-medium text-[#5f6368]">
                  @{primaryDomain}
                </span>
              </div>
              <div className="relative min-w-0">
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Password (6+ chars)"
                  className="min-w-0 w-full rounded-xl border border-[#dadce0] bg-white py-2 pl-3 pr-9 text-sm text-[#1f1f1f] outline-none focus:border-[#0b57d0]"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#5f6368] hover:text-[#1f1f1f]"
                  title={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <div className="mt-3 flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-[11px] text-[#5f6368]">
                Admins can manage all domains, mailboxes, and emails, and must enter their display name &amp; new password on first login.
              </p>

              <button
                type="submit"
                disabled={busy === 'create'}
                className="inline-flex w-full shrink-0 items-center justify-center gap-1.5 rounded-full bg-[#0b57d0] px-4 py-2.5 text-xs font-medium text-white hover:bg-[#0842a0] disabled:opacity-50 sm:w-auto sm:py-2"
              >
                <Plus className="h-4 w-4" />
                {busy === 'create' ? 'Creating...' : 'Create Admin'}
              </button>
            </div>
          </form>

          {error && (
            <div className="flex items-start gap-2 break-words rounded-xl border border-[#f5c2c7] bg-[#fce8e6] px-3.5 py-2.5 text-xs text-[#c5221f]">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span className="min-w-0 flex-1">{error}</span>
            </div>
          )}

          {statusMessage && (
            <div className="flex items-start gap-2 break-words rounded-xl border border-[#b7e1cd] bg-[#e6f4ea] px-3.5 py-2.5 text-xs text-[#137333]">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              <span className="min-w-0 flex-1">{statusMessage}</span>
            </div>
          )}

          {/* Admins List */}
          <div className="rounded-2xl border border-[#e0e3eb] bg-white p-3.5 sm:p-4">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-medium text-[#1f1f1f]">
                Admin Accounts ({admins.length})
              </h3>
            </div>

            {loading ? (
              <div className="py-6 text-center text-xs text-[#5f6368]">Loading admins...</div>
            ) : admins.length === 0 ? (
              <div className="rounded-xl bg-[#f8fafd] px-4 py-6 text-center text-xs text-[#5f6368]">
                No Admin accounts created yet.
              </div>
            ) : (
              <div className="space-y-2.5">
                {admins.map((admin) => {
                  const isEditing = editingId === admin.id;
                  const isConfirmDelete = confirmDeleteId === admin.id;
                  const isActive = admin.isActive !== false;

                  return (
                    <div
                      key={admin.id}
                      className="rounded-xl border border-[#eceff1] bg-[#f8fafd] p-3"
                    >
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                            <span className="truncate text-sm font-medium text-[#1f1f1f]">
                              {admin.name}
                            </span>
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                                isActive
                                  ? 'bg-[#e6f4ea] text-[#137333]'
                                  : 'bg-[#fce8e6] text-[#c5221f]'
                              }`}
                            >
                              {isActive ? 'Active' : 'Disabled'}
                            </span>
                            {admin.mustChangePassword && (
                              <span className="rounded-full bg-[#fef7e0] px-2 py-0.5 text-[10px] font-medium text-[#b06000]">
                                Password setup pending
                              </span>
                            )}
                          </div>
                          <div className="truncate text-xs text-[#5f6368]">{admin.email}</div>
                        </div>

                        <div className="flex shrink-0 items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => (isEditing ? setEditingId('') : startEdit(admin))}
                            className="rounded-full p-2 text-[#444746] hover:bg-[#e8f0fe] hover:text-[#0b57d0] sm:p-1.5"
                            title="Edit / Reset Password"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>

                          <button
                            type="button"
                            disabled={busy === `toggle-${admin.id}`}
                            onClick={() => handleToggleActive(admin)}
                            className={`rounded-full p-2 sm:p-1.5 ${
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

                          {isConfirmDelete ? (
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                disabled={busy === `del-${admin.id}`}
                                onClick={() => handleDeleteAdmin(admin.id)}
                                className="rounded-full bg-[#c5221f] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[#a51d1a] disabled:opacity-50"
                              >
                                {busy === `del-${admin.id}` ? 'Deleting...' : 'Confirm'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId('')}
                                className="rounded-full px-2 py-1 text-[11px] text-[#5f6368] hover:bg-[#eceff1]"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setConfirmDeleteId(admin.id);
                                setEditingId('');
                              }}
                              className="rounded-full p-2 text-[#444746] hover:bg-[#fce8e6] hover:text-[#c5221f] sm:p-1.5"
                              title="Delete admin"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      {isEditing && (
                        <form
                          onSubmit={handleSaveEdit}
                          className="mt-3 grid grid-cols-1 gap-2 border-t border-[#e0e3eb] pt-3 sm:grid-cols-2 lg:grid-cols-3"
                        >
                          <input
                            type="text"
                            required
                            value={editName}
                            onChange={(e) => setEditName(e.target.value)}
                            placeholder="Full name"
                            className="min-w-0 w-full rounded-lg border border-[#dadce0] bg-white px-2.5 py-1.5 text-xs text-[#1f1f1f] outline-none focus:border-[#0b57d0]"
                          />
                          <input
                            type="email"
                            required
                            value={editEmail}
                            onChange={(e) => setEditEmail(e.target.value)}
                            placeholder="Email"
                            className="min-w-0 w-full rounded-lg border border-[#dadce0] bg-white px-2.5 py-1.5 text-xs text-[#1f1f1f] outline-none focus:border-[#0b57d0]"
                          />
                          <div className="relative min-w-0 w-full sm:col-span-2 lg:col-span-1">
                            <input
                              type={showEditPassword ? 'text' : 'password'}
                              minLength={6}
                              value={editPassword}
                              onChange={(e) => setEditPassword(e.target.value)}
                              placeholder="New password (optional)"
                              className="min-w-0 w-full rounded-lg border border-[#dadce0] bg-white py-1.5 pl-2.5 pr-8 text-xs text-[#1f1f1f] outline-none focus:border-[#0b57d0]"
                            />
                            <button
                              type="button"
                              onClick={() => setShowEditPassword((v) => !v)}
                              className="absolute right-2 top-1/2 -translate-y-1/2 text-[#5f6368] hover:text-[#1f1f1f]"
                              aria-label={showEditPassword ? 'Hide password' : 'Show password'}
                              title={showEditPassword ? 'Hide password' : 'Show password'}
                            >
                              {showEditPassword ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                            </button>
                          </div>
                          <div className="flex justify-end gap-2 sm:col-span-2 lg:col-span-3">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingId('');
                                setShowEditPassword(false);
                              }}
                              className="rounded-full px-3 py-1.5 text-xs text-[#5f6368] hover:bg-[#eceff1]"
                            >
                              Cancel
                            </button>
                            <button
                              type="submit"
                              disabled={busy === `edit-${admin.id}`}
                              className="rounded-full bg-[#0b57d0] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#0842a0] disabled:opacity-50"
                            >
                              {busy === `edit-${admin.id}` ? 'Saving...' : 'Save Changes'}
                            </button>
                          </div>
                        </form>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
