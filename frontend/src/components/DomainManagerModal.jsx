'use client';

import { useState, useEffect, useRef } from 'react';
import {
  X,
  Globe,
  Plus,
  Copy,
  Check,
  ShieldCheck,
  RefreshCw,
  Trash2,
  AtSign,
  AlertCircle,
  KeyRound,
  Pencil,
  Search,
  CheckSquare,
  Square,
} from 'lucide-react';
import { domainsApi } from '@/lib/api';

function isLocalTestDomain(domain) {
  const clean = String(domain || '').trim().toLowerCase();
  return clean === 'local.test' || clean.endsWith('.test') || clean.endsWith('.local');
}

function isReportAllVerified(report) {
  return Boolean(
    report?.aRecord?.ok &&
      report?.mxRecord?.ok &&
      report?.spfRecord?.ok &&
      report?.dkimRecord?.ok &&
      report?.dmarcRecord?.ok
  );
}

function getMissingDnsLabels(report) {
  if (!report) return ['A Record', 'MX Record', 'SPF', 'DKIM', 'DMARC'];
  const missing = [];
  if (!report.aRecord?.ok) missing.push('A Record');
  if (!report.mxRecord?.ok) missing.push('MX Record');
  if (!report.spfRecord?.ok) missing.push('SPF');
  if (!report.dkimRecord?.ok) missing.push('DKIM');
  if (!report.dmarcRecord?.ok) missing.push('DMARC');
  return missing;
}

export function DomainManagerModal({ isOpen, onClose, domains = [], mailboxes = [], onChanged }) {
  const [newDomain, setNewDomain] = useState('');
  const [domainSearchQuery, setDomainSearchQuery] = useState('');
  const [debouncedDomainSearch, setDebouncedDomainSearch] = useState('');
  const [modalDomainPage, setModalDomainPage] = useState(1);
  const [modalDomains, setModalDomains] = useState([]);
  const [modalDomainPagination, setModalDomainPagination] = useState({ page: 1, pages: 1, total: 0 });
  const [searchingDomains, setSearchingDomains] = useState(false);
  const [activeDomainDetail, setActiveDomainDetail] = useState(null);
  const [activeDomainMailboxes, setActiveDomainMailboxes] = useState([]);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedDomainIds, setSelectedDomainIds] = useState([]);
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
  const [bulkDeleteInput, setBulkDeleteInput] = useState('');
  const [deleteDomainTarget, setDeleteDomainTarget] = useState(null);
  const [deleteDomainInput, setDeleteDomainInput] = useState('');
  const [selectedDomainId, setSelectedDomainId] = useState('');
  const [localPart, setLocalPart] = useState('');
  const [mailboxPassword, setMailboxPassword] = useState('');
  const [editMailboxId, setEditMailboxId] = useState('');
  const [editLocalPart, setEditLocalPart] = useState('');
  const [editDisplayName, setEditDisplayName] = useState('');
  const [editPassword, setEditPassword] = useState('');
  const [resetMailboxId, setResetMailboxId] = useState('');
  const [resetPasswordValue, setResetPasswordValue] = useState('');
  const [confirmDeleteMailboxId, setConfirmDeleteMailboxId] = useState('');
  const [statusMessage, setStatusMessage] = useState('');
  const [copiedKey, setCopiedKey] = useState('');
  const [dnsReport, setDnsReport] = useState(null);
  const [checkingDns, setCheckingDns] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const autoCheckedIdsRef = useRef(new Set());

  useEffect(() => {
    if (isOpen) return;
    setSelectMode(false);
    setSelectedDomainIds([]);
    setConfirmBulkDelete(false);
    setBulkDeleteInput('');
    setDeleteDomainTarget(null);
    setDeleteDomainInput('');
    setDomainSearchQuery('');
    setDebouncedDomainSearch('');
    setModalDomainPage(1);
    autoCheckedIdsRef.current.clear();
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    setError('');
    setStatusMessage('');
    setEditMailboxId('');
    setEditLocalPart('');
    setEditDisplayName('');
    setEditPassword('');
    setResetMailboxId('');
    setResetPasswordValue('');
    setConfirmDeleteMailboxId('');
    setConfirmBulkDelete(false);
    setBulkDeleteInput('');
    setDeleteDomainTarget(null);
    setDeleteDomainInput('');
  }, [isOpen]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedDomainSearch(domainSearchQuery);
      setModalDomainPage(1);
    }, 350);
    return () => clearTimeout(timer);
  }, [domainSearchQuery]);

  useEffect(() => {
    if (!isOpen) return;
    const trimmed = debouncedDomainSearch.trim();
    let cancelled = false;
    setSearchingDomains(true);

    domainsApi
      .list({
        domainPage: modalDomainPage,
        domainLimit: 30,
        domainSearch: trimmed,
        includeDns: false,
      })
      .then((res) => {
        if (cancelled) return;
        const list = res.domains || [];
        setModalDomains(list);
        setModalDomainPagination(
          res.domainPagination || { page: 1, pages: 1, total: list.length }
        );
        if (list.length > 0) {
          setSelectedDomainId((prev) =>
            prev && list.some((d) => d.id === prev) ? prev : prev || list[0].id
          );
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setSearchingDomains(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, modalDomainPage, debouncedDomainSearch, refreshNonce]);

  const fallbackDomainId = modalDomains[0]?.id || domains[0]?.id || '';
  const targetDomainId = selectedDomainId || fallbackDomainId;

  useEffect(() => {
    if (!isOpen || !targetDomainId) {
      setActiveDomainDetail(null);
      setActiveDomainMailboxes([]);
      return;
    }

    let cancelled = false;
    setCheckingDns(false);
    domainsApi
      .list({
        domainId: targetDomainId,
        domainLimit: 1,
        mailboxLimit: 150,
        includeDns: true,
      })
      .then((res) => {
        if (cancelled) return;
        const found = (res.domains || []).find((d) => d.id === targetDomainId) || res.domains?.[0] || null;
        setActiveDomainDetail(found);
        setActiveDomainMailboxes(res.mailboxes || []);
        if (found) {
          setDnsReport(found.lastDnsCheck || null);
          if (
            !isLocalTestDomain(found.domain) &&
            !isReportAllVerified(found.lastDnsCheck) &&
            !autoCheckedIdsRef.current.has(found.id)
          ) {
            autoCheckedIdsRef.current.add(found.id);
            setCheckingDns(true);
            domainsApi
              .verifyDns(found.id)
              .then((verifyRes) => {
                if (!cancelled && verifyRes?.report) {
                  setDnsReport(verifyRes.report);
                }
              })
              .catch(() => {})
              .finally(() => {
                if (!cancelled) setCheckingDns(false);
              });
          }
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [isOpen, targetDomainId, refreshNonce]);

  if (!isOpen) return null;

  const visibleDomains = modalDomains.length > 0 || debouncedDomainSearch.trim() ? modalDomains : domains;
  const activeBase =
    visibleDomains.find((d) => d.id === targetDomainId) ||
    domains.find((d) => d.id === targetDomainId) ||
    visibleDomains[0] ||
    domains[0] ||
    null;
  const activeDomain =
    activeDomainDetail && activeBase && activeDomainDetail.id === activeBase.id
      ? activeDomainDetail
      : activeBase;
  const domainMailboxes = activeDomain
    ? (activeDomainMailboxes.length > 0 ? activeDomainMailboxes : mailboxes).filter(
        (m) => m.domainId === activeDomain.id || m.domain === activeDomain.domain
      )
    : [];
  const isLocalDomain = Boolean(activeDomain && isLocalTestDomain(activeDomain.domain));
  const dnsReady = Boolean(isLocalDomain || isReportAllVerified(dnsReport));
  const missingDnsRecords = isLocalDomain ? [] : getMissingDnsLabels(dnsReport);

  function copyValue(text, key) {
    navigator.clipboard?.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey((c) => (c === key ? '' : c)), 1500);
  }

  async function handleAddDomain(e) {
    e.preventDefault();
    setError('');
    setBusy('add-domain');
    try {
      const res = await domainsApi.create({ domain: newDomain });
      setNewDomain('');
      setSelectedDomainId(res.domain.id);
      setRefreshNonce((n) => n + 1);
      await onChanged?.();
    } catch (err) {
      if (err?.data?.report) {
        setDnsReport(err.data.report);
      }
      setError(err.message);
    } finally {
      setBusy('');
    }
  }

  async function handleAddMailbox(e) {
    e.preventDefault();
    if (!activeDomain) return;
    setError('');
    setStatusMessage('');
    setBusy('add-mailbox');
    try {
      const res = await domainsApi.createMailbox({
        domainId: activeDomain.id,
        localPart,
        password: mailboxPassword,
      });
      setLocalPart('');
      setMailboxPassword('');
      setStatusMessage(
        `Created ${res.mailbox?.address}. They can now log in at /login using this email and password.`
      );
      setRefreshNonce((n) => n + 1);
      await onChanged?.();
    } catch (err) {
      if (err?.data?.report) {
        setDnsReport(err.data.report);
      }
      setError(err.message);
    } finally {
      setBusy('');
    }
  }

  async function handleResetMailboxPassword(e) {
    e.preventDefault();
    if (!resetMailboxId) return;
    setError('');
    setStatusMessage('');
    setBusy(`pw-mb-${resetMailboxId}`);
    try {
      const res = await domainsApi.resetMailboxPassword(resetMailboxId, resetPasswordValue);
      setStatusMessage(res.message || 'Mailbox login password updated.');
      setResetMailboxId('');
      setResetPasswordValue('');
      setRefreshNonce((n) => n + 1);
      await onChanged?.();
    } catch (err) {
      if (err?.data?.report) {
        setDnsReport(err.data.report);
      }
      setError(err.message);
    } finally {
      setBusy('');
    }
  }

  async function handleUpdateMailbox(e) {
    e.preventDefault();
    if (!editMailboxId) return;
    setError('');
    setStatusMessage('');
    setBusy(`edit-mb-${editMailboxId}`);
    try {
      const payload = {
        localPart: editLocalPart,
        displayName: editDisplayName,
      };
      if (editPassword.trim()) payload.password = editPassword;
      const res = await domainsApi.updateMailbox(editMailboxId, payload);
      setStatusMessage(res.message || 'Mailbox updated.');
      setEditMailboxId('');
      setEditLocalPart('');
      setEditDisplayName('');
      setEditPassword('');
      setRefreshNonce((n) => n + 1);
      await onChanged?.();
    } catch (err) {
      if (err?.data?.report) {
        setDnsReport(err.data.report);
      }
      setError(err.message);
    } finally {
      setBusy('');
    }
  }

  async function handleVerifyDns() {
    if (!activeDomain) return;
    setError('');
    setBusy('verify-dns');
    try {
      const res = await domainsApi.verifyDns(activeDomain.id);
      setDnsReport(res.report);
      setRefreshNonce((n) => n + 1);
      await onChanged?.();
    } catch (err) {
      if (err?.data?.report) {
        setDnsReport(err.data.report);
      }
      setError(err.message);
    } finally {
      setBusy('');
    }
  }

  async function handleRotateDkim() {
    if (!activeDomain) return;
    setError('');
    setBusy('rotate-dkim');
    try {
      await domainsApi.rotateDkim(activeDomain.id);
      setRefreshNonce((n) => n + 1);
      await onChanged?.();
    } catch (err) {
      if (err?.data?.report) {
        setDnsReport(err.data.report);
      }
      setError(err.message);
    } finally {
      setBusy('');
    }
  }

  async function handleDeleteMailbox(mailboxId) {
    setError('');
    setStatusMessage('');
    setBusy(`del-mb-${mailboxId}`);
    try {
      const res = await domainsApi.removeMailbox(mailboxId);
      setConfirmDeleteMailboxId('');
      if (resetMailboxId === mailboxId) {
        setResetMailboxId('');
        setResetPasswordValue('');
      }
      setStatusMessage(res.message || 'Mailbox removed.');
      setRefreshNonce((n) => n + 1);
      await onChanged?.();
    } catch (err) {
      if (err?.data?.report) {
        setDnsReport(err.data.report);
      }
      setError(err.message);
    } finally {
      setBusy('');
    }
  }

  async function handleDeleteDomain(domainId) {
    setError('');
    setBusy(`del-dom-${domainId}`);
    try {
      await domainsApi.remove(domainId);
      setDeleteDomainTarget(null);
      setDeleteDomainInput('');
      setSelectedDomainId('');
      setSelectedDomainIds((prev) => prev.filter((id) => id !== domainId));
      setRefreshNonce((n) => n + 1);
      await onChanged?.();
    } catch (err) {
      if (err?.data?.report) {
        setDnsReport(err.data.report);
      }
      setError(err.message);
    } finally {
      setBusy('');
    }
  }

  function toggleDomainSelection(domainId) {
    setConfirmBulkDelete(false);
    setBulkDeleteInput('');
    setSelectedDomainIds((prev) =>
      prev.includes(domainId) ? prev.filter((id) => id !== domainId) : [...prev, domainId]
    );
  }

  async function handleBulkDeleteDomains() {
    if (selectedDomainIds.length === 0) return;
    setError('');
    setStatusMessage('');
    setBusy('bulk-del-dom');
    try {
      const res = await domainsApi.removeMany(selectedDomainIds);
      if (selectedDomainIds.includes(selectedDomainId)) {
        setSelectedDomainId('');
      }
      setSelectedDomainIds([]);
      setConfirmBulkDelete(false);
      setBulkDeleteInput('');
      setSelectMode(false);
      setStatusMessage(res.message || 'Selected domains deleted.');
      setRefreshNonce((n) => n + 1);
      await onChanged?.();
    } catch (err) {
      if (err?.data?.report) {
        setDnsReport(err.data.report);
      }
      setError(err.message);
    } finally {
      setBusy('');
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 backdrop-blur-[1px] sm:items-center sm:p-4">
      <div className="flex max-h-[92dvh] w-full max-w-3xl flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl">
        <div className="flex shrink-0 items-center justify-between border-b border-[#eceff1] px-5 py-4 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-full bg-[#e8f0fe] text-[#0b57d0]">
              <Globe className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-[#1f1f1f] sm:text-lg">
                Domains, Mailboxes &amp; DNS
              </h2>
              <p className="text-xs text-[#5f6368]">
                Create unique mailboxes and manage DKIM / MX / SPF / DMARC records
              </p>
            </div>
          </div>
          <button onClick={onClose} className="rounded-full p-1.5 text-[#444746] hover:bg-[#f1f3f4]">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-5 overflow-y-auto bg-[#f8fafd] p-4 sm:p-6">
          {/* Add Domain */}
          <form onSubmit={handleAddDomain} className="flex flex-col gap-2 sm:flex-row">
            <input
              type="text"
              required
              value={newDomain}
              onChange={(e) => setNewDomain(e.target.value)}
              placeholder="Add domain (e.g. mycompany.com or local.test)"
              className="flex-1 rounded-xl border border-[#dadce0] bg-white px-3.5 py-2 text-sm text-[#1f1f1f] outline-none focus:border-[#0b57d0]"
            />
            <button
              type="submit"
              disabled={busy === 'add-domain'}
              className="inline-flex items-center justify-center gap-1.5 rounded-full bg-[#0b57d0] px-5 py-2 text-sm font-medium text-white hover:bg-[#0842a0] disabled:opacity-50"
            >
              <Plus className="h-4 w-4" />
              {busy === 'add-domain' ? 'Adding...' : 'Add Domain'}
            </button>
          </form>

          {(domains.length > 0 || modalDomains.length > 0) && (
            <div className="space-y-2.5">
              {/* Backend Debounced Domain Search + Multi-Select Delete Toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-[200px] flex-1 items-center rounded-xl border border-[#dadce0] bg-white px-3 py-1.5 focus-within:border-[#0b57d0]">
                  <Search className="mr-2 h-3.5 w-3.5 shrink-0 text-[#5f6368]" />
                  <input
                    type="text"
                    value={domainSearchQuery}
                    onChange={(e) => setDomainSearchQuery(e.target.value)}
                    placeholder="Search domains..."
                    className="w-full bg-transparent text-xs text-[#1f1f1f] outline-none placeholder:text-[#80868b]"
                  />
                  {domainSearchQuery && (
                    <button
                      type="button"
                      onClick={() => setDomainSearchQuery('')}
                      className="ml-1 rounded-full p-0.5 text-[#5f6368] hover:bg-[#f1f3f4]"
                      title="Clear search"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {selectMode ? (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          const visibleIds = visibleDomains
                            .filter((d) => !d.isDefault)
                            .map((d) => d.id);
                          const allSelected =
                            visibleIds.length > 0 &&
                            visibleIds.every((id) => selectedDomainIds.includes(id));
                          setConfirmBulkDelete(false);
                          if (allSelected) {
                            setSelectedDomainIds((prev) =>
                              prev.filter((id) => !visibleIds.includes(id))
                            );
                          } else {
                            setSelectedDomainIds((prev) => [...new Set([...prev, ...visibleIds])]);
                          }
                        }}
                        className="rounded-full border border-[#dadce0] bg-white px-3 py-1.5 text-xs font-medium text-[#444746] hover:bg-[#f1f3f4]"
                      >
                        {visibleDomains.some((d) => !d.isDefault) &&
                        visibleDomains
                          .filter((d) => !d.isDefault)
                          .every((d) => selectedDomainIds.includes(d.id))
                          ? 'Unselect All'
                          : 'Select All'}
                      </button>

                      {selectedDomainIds.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setBulkDeleteInput('');
                            setConfirmBulkDelete(true);
                          }}
                          disabled={busy === 'bulk-del-dom'}
                          className="inline-flex items-center gap-1 rounded-full bg-[#c5221f] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#a51d1a] disabled:opacity-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Delete ({selectedDomainIds.length})
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          setSelectMode(false);
                          setSelectedDomainIds([]);
                          setConfirmBulkDelete(false);
                          setBulkDeleteInput('');
                        }}
                        className="rounded-full px-3 py-1.5 text-xs font-medium text-[#5f6368] hover:bg-[#eaeef5]"
                      >
                        Cancel
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectMode(true);
                        setConfirmBulkDelete(false);
                        setBulkDeleteInput('');
                      }}
                      className="inline-flex items-center gap-1.5 rounded-full border border-[#dadce0] bg-white px-3 py-1.5 text-xs font-medium text-[#444746] hover:bg-[#f1f3f4]"
                    >
                      <CheckSquare className="h-3.5 w-3.5 text-[#0b57d0]" />
                      Select Multiple
                    </button>
                  )}
                </div>
              </div>

              {confirmBulkDelete &&
                selectedDomainIds.length > 0 &&
                (() => {
                  const singleSelected =
                    selectedDomainIds.length === 1
                      ? visibleDomains.find((d) => d.id === selectedDomainIds[0]) ||
                        domains.find((d) => d.id === selectedDomainIds[0])
                      : null;
                  const bulkKeyword = singleSelected
                    ? singleSelected.domain
                    : `DELETE ${selectedDomainIds.length} DOMAINS`;
                  const bulkMatched =
                    bulkDeleteInput.trim().toLowerCase() === bulkKeyword.toLowerCase();

                  return (
                    <div className="space-y-2.5 rounded-2xl border border-[#f2b8b5] bg-[#fce8e6] p-3.5">
                      <p className="text-xs text-[#b3261e]">
                        Delete <strong>{selectedDomainIds.length}</strong> selected{' '}
                        {selectedDomainIds.length === 1 ? 'domain' : 'domains'}, along with all their
                        mailboxes, logins, and stored emails?
                      </p>
                      <div className="space-y-1.5">
                        <label className="block text-[11px] text-[#7f1d1d]">
                          Type{' '}
                          <code className="break-all rounded bg-white/80 px-1.5 py-0.5 font-mono font-semibold text-[#b3261e]">
                            {bulkKeyword}
                          </code>{' '}
                          to confirm:
                        </label>
                        <input
                          type="text"
                          value={bulkDeleteInput}
                          onChange={(e) => setBulkDeleteInput(e.target.value)}
                          placeholder={bulkKeyword}
                          className="w-full rounded-xl border border-[#f2b8b5] bg-white px-3 py-1.5 font-mono text-xs text-[#1f1f1f] outline-none focus:border-[#c5221f]"
                        />
                      </div>
                      <div className="flex flex-wrap items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setConfirmBulkDelete(false);
                            setBulkDeleteInput('');
                          }}
                          className="rounded-full px-3 py-1 text-xs text-[#5f6368] hover:bg-white/60"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => bulkMatched && handleBulkDeleteDomains()}
                          disabled={!bulkMatched || busy === 'bulk-del-dom'}
                          className="rounded-full bg-[#c5221f] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#a51d1a] disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          {busy === 'bulk-del-dom' ? 'Deleting...' : 'Confirm Delete'}
                        </button>
                      </div>
                    </div>
                  );
                })()}

              {searchingDomains ? (
                <div className="px-1 py-2 text-xs text-[#5f6368]">Searching domains...</div>
              ) : visibleDomains.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[#dadce0] bg-white px-3.5 py-2.5 text-xs text-[#5f6368]">
                  No domains match "{debouncedDomainSearch.trim()}".
                </div>
              ) : (
                <div
                  className={
                    visibleDomains.length > 4
                      ? 'grid w-full min-w-0 grid-flow-col grid-rows-2 auto-cols-max gap-2 overflow-x-auto pb-1.5'
                      : 'flex w-full min-w-0 flex-wrap gap-2'
                  }
                >
                  {visibleDomains.map((d) => {
                    const isChecked = selectedDomainIds.includes(d.id);
                    const isActive = activeDomain?.id === d.id;
                    const isLockedInSelect = selectMode && Boolean(d.isDefault);
                    return (
                      <button
                        key={d.id}
                        type="button"
                        disabled={isLockedInSelect}
                        title={isLockedInSelect ? 'Default domain cannot be deleted' : undefined}
                        onClick={() => {
                          if (selectMode) {
                            if (d.isDefault) return;
                            toggleDomainSelection(d.id);
                          } else {
                            setSelectedDomainId(d.id);
                            setDnsReport(d.lastDnsCheck || null);
                          }
                        }}
                        className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
                          isLockedInSelect
                            ? 'cursor-not-allowed border border-[#dadce0] bg-[#f1f3f4] text-[#80868b] opacity-70'
                            : selectMode
                              ? isChecked
                                ? 'border border-[#c5221f] bg-[#fce8e6] text-[#b3261e]'
                                : 'border border-[#dadce0] bg-white text-[#444746] hover:bg-[#f1f3f4]'
                              : isActive
                                ? 'bg-[#d3e3fd] text-[#041e49]'
                                : 'border border-[#dadce0] bg-white text-[#444746] hover:bg-[#f1f3f4]'
                        }`}
                      >
                        {selectMode &&
                          !d.isDefault &&
                          (isChecked ? (
                            <CheckSquare className="h-3.5 w-3.5 shrink-0 text-[#c5221f]" />
                          ) : (
                            <Square className="h-3.5 w-3.5 shrink-0 text-[#80868b]" />
                          ))}
                        <span>@{d.domain}</span>
                        {d.isDefault && (
                          <span className="rounded-full bg-[#e8f0fe] px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-[#0b57d0]">
                            Default
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}

              {modalDomainPagination.pages > 1 && (
                <div className="flex items-center justify-between pt-1 text-[11px] text-[#5f6368]">
                  <span>
                    Page {modalDomainPagination.page} of {modalDomainPagination.pages} ({modalDomainPagination.total} domains)
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={modalDomainPagination.page <= 1}
                      onClick={() => setModalDomainPage((p) => Math.max(1, p - 1))}
                      className="rounded-full border border-[#dadce0] bg-white px-2.5 py-0.5 font-medium text-[#444746] hover:bg-[#f1f3f4] disabled:opacity-40"
                    >
                      Prev
                    </button>
                    <button
                      type="button"
                      disabled={modalDomainPagination.page >= modalDomainPagination.pages}
                      onClick={() =>
                        setModalDomainPage((p) => Math.min(modalDomainPagination.pages, p + 1))
                      }
                      className="rounded-full border border-[#dadce0] bg-white px-2.5 py-0.5 font-medium text-[#444746] hover:bg-[#f1f3f4] disabled:opacity-40"
                    >
                      Next
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {error && (
            <div className="flex items-center gap-2 rounded-xl bg-[#fce8e6] px-3.5 py-2.5 text-xs text-[#c5221f]">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {!activeDomain && (
            <div className="rounded-2xl border border-dashed border-[#dadce0] bg-white p-6 text-center text-xs text-[#5f6368]">
              No domain added yet. Add your own domain above (e.g.{' '}
              <strong>yoursneha.in</strong>) to create mailboxes and DNS records.
            </div>
          )}

          {activeDomain && (
            <>
              {/* Mailboxes Card */}
              <div className="rounded-2xl border border-[#e0e3eb] bg-white p-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-[#1f1f1f]">
                      Unique Mailboxes (@{activeDomain.domain})
                    </h3>
                    <p className="text-xs text-[#5f6368]">
                      Send from and receive emails into each created mailbox.
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    {activeDomain.isDefault ? (
                      <span
                        title="Default primary domain cannot be edited or deleted"
                        className="inline-flex items-center gap-1 rounded-full border border-[#d3e3fd] bg-[#e8f0fe] px-2.5 py-1 text-[11px] font-medium text-[#0b57d0]"
                      >
                        <ShieldCheck className="h-3 w-3" /> Default Domain
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setDeleteDomainInput('');
                          setDeleteDomainTarget({ id: activeDomain.id, domain: activeDomain.domain });
                        }}
                        disabled={busy === `del-dom-${activeDomain.id}`}
                        className="inline-flex items-center gap-1 rounded-full border border-[#f2b8b5] px-2.5 py-1 text-[11px] font-medium text-[#c5221f] hover:bg-[#fce8e6] disabled:opacity-50"
                      >
                        <Trash2 className="h-3 w-3" /> Delete Domain
                      </button>
                    )}
                  </div>
                </div>

                {/* Live DNS Readiness Gate before Mailbox Creation */}
                {isLocalDomain ? (
                  <div className="mb-3 flex items-center justify-between gap-2 rounded-xl border border-[#d3e3fd] bg-[#e8f0fe] px-3 py-2 text-xs text-[#0b57d0]">
                    <span>Local test domain — DNS verification skipped. Ready to create mailboxes.</span>
                  </div>
                ) : checkingDns || busy === 'verify-dns' ? (
                  <div className="mb-3 flex items-center gap-2 rounded-xl border border-[#d3e3fd] bg-[#f8fafd] px-3 py-2 text-xs text-[#444746]">
                    <RefreshCw className="h-3.5 w-3.5 animate-spin text-[#0b57d0]" />
                    <span>
                      Checking live DNS records (A, MX, SPF, DKIM, DMARC) for{' '}
                      <strong>@{activeDomain.domain}</strong>...
                    </span>
                  </div>
                ) : dnsReady ? (
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#c4eed0] bg-[#e6f4ea] px-3 py-2 text-xs text-[#137333]">
                    <span className="inline-flex items-center gap-1.5 font-medium">
                      <ShieldCheck className="h-4 w-4 shrink-0" />
                      All DNS records (A, MX, SPF, DKIM, DMARC) verified — ready to create mailboxes.
                    </span>
                    <button
                      type="button"
                      onClick={handleVerifyDns}
                      className="text-[11px] font-semibold underline hover:opacity-80"
                    >
                      Re-check
                    </button>
                  </div>
                ) : (
                  <div className="mb-3 rounded-xl border border-[#f2b8b5] bg-[#fce8e6] px-3 py-2.5 text-xs text-[#b3261e]">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 font-semibold">
                        <AlertCircle className="h-4 w-4 shrink-0" />
                        <span>DNS setup incomplete — mailbox creation locked</span>
                      </div>
                      <button
                        type="button"
                        onClick={handleVerifyDns}
                        disabled={busy === 'verify-dns'}
                        className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-1 text-[11px] font-semibold text-[#b3261e] shadow-sm hover:bg-[#f8fafd]"
                      >
                        <RefreshCw className="h-3 w-3" /> Re-check DNS
                      </button>
                    </div>
                    <p className="mt-1 text-[11px]">
                      Missing / unverified: <strong>{missingDnsRecords.join(', ')}</strong>. Add the
                      DNS records shown below in your domain DNS panel, then click{' '}
                      <strong>Re-check DNS</strong>.
                    </p>
                  </div>
                )}

                <form onSubmit={handleAddMailbox} className="mb-2 grid grid-cols-1 gap-2 sm:grid-cols-6">
                  <div
                    className={`flex items-center rounded-xl border border-[#dadce0] px-3 sm:col-span-3 ${
                      !dnsReady ? 'bg-[#f1f3f4] opacity-60' : 'bg-[#f8fafd]'
                    }`}
                  >
                    <AtSign className="mr-1.5 h-3.5 w-3.5 text-[#5f6368]" />
                    <input
                      type="text"
                      required
                      disabled={!dnsReady || checkingDns}
                      value={localPart}
                      onChange={(e) => setLocalPart(e.target.value)}
                      placeholder="support"
                      className="w-full bg-transparent py-2 text-xs text-[#1f1f1f] outline-none disabled:cursor-not-allowed"
                    />
                    <span className="truncate text-[11px] text-[#5f6368]">
                      @{activeDomain.domain}
                    </span>
                  </div>
                  <input
                    type="password"
                    required
                    minLength={6}
                    disabled={!dnsReady || checkingDns}
                    value={mailboxPassword}
                    onChange={(e) => setMailboxPassword(e.target.value)}
                    placeholder="Login password (6+ chars)"
                    className="rounded-xl border border-[#dadce0] bg-[#f8fafd] px-3 py-2 text-xs text-[#1f1f1f] outline-none focus:border-[#0b57d0] disabled:cursor-not-allowed disabled:bg-[#f1f3f4] disabled:opacity-60 sm:col-span-2"
                  />
                  <button
                    type="submit"
                    disabled={!dnsReady || checkingDns || busy === 'add-mailbox'}
                    className="inline-flex items-center justify-center gap-1 rounded-full bg-[#c2e7ff] px-3 py-2 text-xs font-semibold text-[#001d35] hover:bg-[#a8d8f8] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Plus className="h-3.5 w-3.5" /> Create
                  </button>
                </form>

                <p className="mb-3 text-[11px] text-[#5f6368]">
                  Each created mailbox signs in at <strong>/login</strong> and sets their display name &amp; new password on first login.
                </p>

                {statusMessage && (
                  <div className="mb-3 rounded-xl border border-[#c4eed0] bg-[#e6f4ea] px-3 py-2 text-xs text-[#137333]">
                    {statusMessage}
                  </div>
                )}

                <div className="flex max-h-36 flex-wrap gap-2 overflow-y-auto pr-1">
                  {domainMailboxes.map((mb) => (
                    <div
                      key={mb.id}
                      className="inline-flex items-center gap-2 rounded-full border border-[#dadce0] bg-[#f8fafd] px-3 py-1.5 text-xs text-[#1f1f1f]"
                    >
                      <span className="font-medium">{mb.address}</span>
                      {mb.displayName && (
                        <span className="text-[11px] text-[#5f6368]">({mb.displayName})</span>
                      )}
                      {mb.isPrimaryAdmin ? (
                        <span className="rounded-full bg-[#e8f0fe] px-2 py-0.5 text-[10px] font-semibold text-[#0b57d0]">
                          Admin
                        </span>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmDeleteMailboxId('');
                              setResetMailboxId('');
                              setResetPasswordValue('');
                              if (editMailboxId === mb.id) {
                                setEditMailboxId('');
                              } else {
                                setEditMailboxId(mb.id);
                                setEditLocalPart(mb.address.split('@')[0] || '');
                                setEditDisplayName(mb.displayName || '');
                                setEditPassword('');
                              }
                              setError('');
                              setStatusMessage('');
                            }}
                            className="text-[#444746] hover:text-[#0b57d0]"
                            title="Edit mailbox address, name, or password"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmDeleteMailboxId('');
                              setEditMailboxId('');
                              setResetMailboxId((cur) => (cur === mb.id ? '' : mb.id));
                              setResetPasswordValue('');
                              setError('');
                              setStatusMessage('');
                            }}
                            className="text-[#0b57d0] hover:text-[#0842a0]"
                            title="Set or reset login password"
                          >
                            <KeyRound className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditMailboxId('');
                              setResetMailboxId('');
                              setResetPasswordValue('');
                              setConfirmDeleteMailboxId((cur) => (cur === mb.id ? '' : mb.id));
                              setError('');
                              setStatusMessage('');
                            }}
                            disabled={busy === `del-mb-${mb.id}`}
                            className="text-[#5f6368] hover:text-[#c5221f]"
                            title="Delete mailbox & its login"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  ))}
                </div>

                {editMailboxId && (
                  <form
                    onSubmit={handleUpdateMailbox}
                    className="mt-3 grid grid-cols-1 gap-2 rounded-2xl border border-[#d3e3fd] bg-[#f8fafd] p-3 sm:grid-cols-6"
                  >
                    <div className="sm:col-span-6 text-xs font-medium text-[#1f1f1f]">
                      Edit mailbox{' '}
                      <strong>
                        {domainMailboxes.find((m) => m.id === editMailboxId)?.address}
                      </strong>
                    </div>
                    <div className="flex items-center rounded-xl border border-[#dadce0] bg-white px-3 sm:col-span-2">
                      <AtSign className="mr-1.5 h-3.5 w-3.5 text-[#5f6368]" />
                      <input
                        type="text"
                        required
                        value={editLocalPart}
                        onChange={(e) => setEditLocalPart(e.target.value)}
                        placeholder="pawan"
                        className="w-full bg-transparent py-1.5 text-xs text-[#1f1f1f] outline-none"
                      />
                      <span className="truncate text-[11px] text-[#5f6368]">
                        @{activeDomain.domain}
                      </span>
                    </div>
                    <input
                      type="text"
                      value={editDisplayName}
                      onChange={(e) => setEditDisplayName(e.target.value)}
                      placeholder="Display Name"
                      className="rounded-xl border border-[#dadce0] bg-white px-3 py-1.5 text-xs text-[#1f1f1f] outline-none focus:border-[#0b57d0]"
                    />
                    <input
                      type="password"
                      minLength={6}
                      value={editPassword}
                      onChange={(e) => setEditPassword(e.target.value)}
                      placeholder="New password (optional)"
                      className="rounded-xl border border-[#dadce0] bg-white px-3 py-1.5 text-xs text-[#1f1f1f] outline-none focus:border-[#0b57d0] sm:col-span-2"
                    />
                    <div className="flex items-center gap-1.5">
                      <button
                        type="submit"
                        disabled={busy === `edit-mb-${editMailboxId}`}
                        className="rounded-full bg-[#0b57d0] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0842a0] disabled:opacity-50"
                      >
                        {busy === `edit-mb-${editMailboxId}` ? 'Saving...' : 'Save'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditMailboxId('');
                          setEditPassword('');
                        }}
                        className="rounded-full px-2.5 py-1.5 text-xs text-[#5f6368] hover:bg-[#eaeef5]"
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                )}

                {confirmDeleteMailboxId && (
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#f2b8b5] bg-[#fce8e6] p-3">
                    <span className="text-xs text-[#b3261e]">
                      Delete{' '}
                      <strong>
                        {domainMailboxes.find((m) => m.id === confirmDeleteMailboxId)?.address}
                      </strong>
                      , its login access, and all its stored emails?
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleDeleteMailbox(confirmDeleteMailboxId)}
                        disabled={busy === `del-mb-${confirmDeleteMailboxId}`}
                        className="rounded-full bg-[#c5221f] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#a50e0e] disabled:opacity-50"
                      >
                        {busy === `del-mb-${confirmDeleteMailboxId}` ? 'Deleting...' : 'Delete Mailbox'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteMailboxId('')}
                        className="rounded-full px-3 py-1.5 text-xs text-[#444746] hover:bg-white/70"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}

                {resetMailboxId && (
                  <form
                    onSubmit={handleResetMailboxPassword}
                    className="mt-3 flex flex-wrap items-center gap-2 rounded-2xl border border-[#d3e3fd] bg-[#f8fafd] p-3"
                  >
                    <span className="text-xs font-medium text-[#1f1f1f]">
                      Set password for{' '}
                      <strong>
                        {domainMailboxes.find((m) => m.id === resetMailboxId)?.address}
                      </strong>
                      :
                    </span>
                    <input
                      type="password"
                      required
                      minLength={6}
                      value={resetPasswordValue}
                      onChange={(e) => setResetPasswordValue(e.target.value)}
                      placeholder="New password (min 6 chars)"
                      className="flex-1 rounded-xl border border-[#dadce0] bg-white px-3 py-1.5 text-xs text-[#1f1f1f] outline-none focus:border-[#0b57d0]"
                    />
                    <button
                      type="submit"
                      disabled={busy === `pw-mb-${resetMailboxId}`}
                      className="rounded-full bg-[#0b57d0] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#0842a0] disabled:opacity-50"
                    >
                      {busy === `pw-mb-${resetMailboxId}` ? 'Saving...' : 'Save Password'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setResetMailboxId('');
                        setResetPasswordValue('');
                      }}
                      className="rounded-full px-3 py-1.5 text-xs text-[#5f6368] hover:bg-[#eaeef5]"
                    >
                      Cancel
                    </button>
                  </form>
                )}
              </div>

              {/* DNS & DKIM Card */}
              <div className="rounded-2xl border border-[#e0e3eb] bg-white p-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-[#1f1f1f]">
                      VPS DNS &amp; DKIM Records ({activeDomain.domain})
                    </h3>
                    <p className="text-xs text-[#5f6368]">
                      Required only when deploying to a live VPS + public domain.
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={handleRotateDkim}
                      disabled={busy === 'rotate-dkim'}
                      className="inline-flex items-center gap-1.5 rounded-full border border-[#dadce0] bg-white px-3 py-1.5 text-xs font-medium text-[#444746] hover:bg-[#f1f3f4]"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${busy === 'rotate-dkim' ? 'animate-spin' : ''}`} />
                      Rotate DKIM
                    </button>
                    <button
                      type="button"
                      onClick={handleVerifyDns}
                      disabled={busy === 'verify-dns'}
                      className="inline-flex items-center gap-1.5 rounded-full bg-[#e6f4ea] px-3.5 py-1.5 text-xs font-medium text-[#137333] hover:bg-[#ceead6]"
                    >
                      <ShieldCheck className="h-3.5 w-3.5" />
                      {busy === 'verify-dns' ? 'Checking...' : 'Verify Live DNS'}
                    </button>
                  </div>
                </div>

                {dnsReport && (
                  <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-5">
                    {[
                      ['A Record', dnsReport.aRecord],
                      ['MX Record', dnsReport.mxRecord],
                      ['SPF', dnsReport.spfRecord],
                      ['DKIM', dnsReport.dkimRecord],
                      ['DMARC', dnsReport.dmarcRecord],
                    ].map(([label, item]) => (
                      <div
                        key={label}
                        className={`rounded-xl px-2.5 py-2 text-xs ${
                          item?.ok
                            ? 'bg-[#e6f4ea] text-[#137333]'
                            : 'bg-[#fef7e0] text-[#b06000]'
                        }`}
                      >
                        <div className="font-semibold">{label}</div>
                        <div className="mt-0.5 truncate text-[10px] opacity-85">
                          {item?.ok ? 'Verified' : item?.found || 'Pending'}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <div className="space-y-2">
                  {(activeDomain.dnsRecords || []).map((rec) => (
                    <div
                      key={`${rec.type}-${rec.host}`}
                      className="rounded-xl border border-[#eceff1] bg-[#f8fafd] p-3 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="rounded bg-[#e8f0fe] px-2 py-0.5 font-mono text-[11px] font-semibold text-[#1967d2]">
                            {rec.type}
                          </span>
                          <span className="font-mono text-[#1f1f1f]">{rec.host}</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => copyValue(rec.value, `${rec.type}-${rec.host}`)}
                          className="inline-flex items-center gap-1 rounded-full border border-[#dadce0] bg-white px-2.5 py-0.5 text-[11px] text-[#444746] hover:bg-[#f1f3f4]"
                        >
                          {copiedKey === `${rec.type}-${rec.host}` ? (
                            <>
                              <Check className="h-3 w-3 text-[#137333]" /> Copied
                            </>
                          ) : (
                            <>
                              <Copy className="h-3 w-3" /> Copy
                            </>
                          )}
                        </button>
                      </div>
                      <div className="mt-1.5 break-all rounded-lg bg-white p-2 font-mono text-[11px] text-[#444746]">
                        {rec.value}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      {deleteDomainTarget && (
        <div
          className="fixed inset-0 z-[60] flex items-end justify-center bg-black/50 p-0 backdrop-blur-[1px] sm:items-center sm:p-4"
          onClick={() => {
            if (busy === `del-dom-${deleteDomainTarget.id}`) return;
            setDeleteDomainTarget(null);
            setDeleteDomainInput('');
          }}
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              if (
                deleteDomainInput.trim().toLowerCase() ===
                deleteDomainTarget.domain.toLowerCase()
              ) {
                handleDeleteDomain(deleteDomainTarget.id);
              }
            }}
            className="w-full max-w-md overflow-hidden rounded-t-3xl border border-[#e0e3eb] bg-white shadow-2xl sm:rounded-3xl"
          >
            <div className="flex items-center justify-between border-b border-[#eceff1] px-5 py-3.5">
              <div className="flex min-w-0 items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0 text-[#c5221f]" />
                <h3 className="truncate text-sm font-semibold text-[#1f1f1f]">
                  Delete {deleteDomainTarget.domain}
                </h3>
              </div>
              <button
                type="button"
                disabled={busy === `del-dom-${deleteDomainTarget.id}`}
                onClick={() => {
                  setDeleteDomainTarget(null);
                  setDeleteDomainInput('');
                }}
                className="rounded-full p-1 text-[#5f6368] hover:bg-[#f1f3f4] disabled:opacity-50"
                aria-label="Close delete confirmation"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3.5 p-5">
              <div className="rounded-xl border border-[#f2b8b5] bg-[#fce8e6] px-3.5 py-2.5 text-xs text-[#b3261e]">
                <strong>This action cannot be undone.</strong> Deleting{' '}
                <strong className="break-all">{deleteDomainTarget.domain}</strong> will permanently
                delete all mailboxes, user logins, and stored emails for this domain.
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs text-[#444746]">
                  To confirm, type{' '}
                  <code className="break-all rounded bg-[#f1f3f4] px-1.5 py-0.5 font-mono font-semibold text-[#1f1f1f]">
                    {deleteDomainTarget.domain}
                  </code>{' '}
                  below:
                </label>
                <input
                  type="text"
                  autoFocus
                  value={deleteDomainInput}
                  onChange={(e) => setDeleteDomainInput(e.target.value)}
                  placeholder={deleteDomainTarget.domain}
                  className="w-full rounded-xl border border-[#dadce0] bg-white px-3 py-2 font-mono text-xs text-[#1f1f1f] outline-none focus:border-[#c5221f]"
                />
              </div>

              <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
                <button
                  type="button"
                  disabled={busy === `del-dom-${deleteDomainTarget.id}`}
                  onClick={() => {
                    setDeleteDomainTarget(null);
                    setDeleteDomainInput('');
                  }}
                  className="w-full rounded-full border border-[#dadce0] px-4 py-2 text-xs font-medium text-[#444746] hover:bg-[#f1f3f4] disabled:opacity-50 sm:w-auto"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={
                    busy === `del-dom-${deleteDomainTarget.id}` ||
                    deleteDomainInput.trim().toLowerCase() !==
                      deleteDomainTarget.domain.toLowerCase()
                  }
                  className="w-full rounded-full bg-[#c5221f] px-4 py-2 text-xs font-semibold text-white hover:bg-[#a51d1a] disabled:cursor-not-allowed disabled:opacity-40 sm:w-auto"
                >
                  {busy === `del-dom-${deleteDomainTarget.id}`
                    ? 'Deleting...'
                    : 'I understand, delete this domain'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
