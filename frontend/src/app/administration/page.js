'use client';

import { Suspense, useState, useEffect, useCallback, useMemo } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  ArrowLeft,
  ShieldCheck,
  Globe,
  Users,
  MailPlus,
  CheckCircle2,
  Settings2,
  HardDrive,
} from 'lucide-react';
import {
  authApi,
  domainsApi,
  getAccessToken,
  setAccessToken,
  refreshSession,
} from '@/lib/api';
import { DomainManagerPanel } from '@/components/DomainManagerPanel';
import { RoleAccountsPanel } from '@/components/RoleAccountsPanel';
import { StorageSettingsPanel } from '@/components/StorageSettingsPanel';
import { TrialExpiredGate } from '@/components/TrialExpiredGate';

function isAdminRole(role) {
  return role === 'super_admin' || role === 'admin';
}

function canManageMailboxes(role) {
  return role === 'super_admin' || role === 'admin' || role === 'hrm';
}

function getRoleLabel(role) {
  if (role === 'super_admin') return 'Super Admin';
  if (role === 'admin') return 'Admin';
  if (role === 'hrm') return 'HRM';
  return 'User';
}

function AdministrationContent() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const [user, setUser] = useState(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [activeTab, setActiveTab] = useState('domains');
  const [domains, setDomains] = useState([]);
  const [mailboxes, setMailboxes] = useState([]);
  const [toast, setToast] = useState('');

  const showNotice = useCallback((msg) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(''), 3200);
    return () => clearTimeout(t);
  }, [toast]);

  const loadDomainSeed = useCallback(async () => {
    try {
      const res = await domainsApi.list({
        domainPage: 1,
        domainLimit: 50,
        mailboxPage: 1,
        mailboxLimit: 30,
        includeDns: false,
      });
      setDomains(res.domains || []);
      setMailboxes(res.mailboxes || []);
    } catch {
      // DomainManagerPanel handles retries/display
    }
  }, []);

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
        if (!canManageMailboxes(resolvedUser?.role)) {
          router.replace('/');
          return;
        }

        setUser(resolvedUser);
        if (resolvedUser?.role === 'super_admin' || !resolvedUser?.subscription?.isBlocked) {
          await loadDomainSeed();
        }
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
  }, [router, loadDomainSeed]);

  const tabs = useMemo(() => {
    if (!user) return [];
    const role = user.role;
    const items = [
      {
        id: 'domains',
        label: isAdminRole(role) ? 'Domains & Mailboxes' : 'Mailboxes',
        icon: isAdminRole(role) ? Globe : MailPlus,
      },
    ];
    if (role === 'super_admin') {
      items.push({ id: 'admins', label: 'Admins', icon: ShieldCheck });
    }
    if (isAdminRole(role)) {
      items.push({ id: 'hrm', label: 'HRM', icon: Users });
    }
    if (role === 'super_admin') {
      items.push({ id: 'storage', label: 'Plans & Storage', icon: HardDrive });
    }
    return items;
  }, [user]);

  useEffect(() => {
    if (!user || tabs.length === 0) return;
    const requested = String(searchParams.get('tab') || '').toLowerCase();
    if (requested && tabs.some((t) => t.id === requested)) {
      setActiveTab(requested);
    } else if (requested === 'mailboxes') {
      setActiveTab('domains');
    } else if (!tabs.some((t) => t.id === activeTab)) {
      setActiveTab(tabs[0].id);
    }
  }, [user, tabs, searchParams, activeTab]);

  const handleUnauthorized = useCallback(
    (reason) => {
      if (reason === 'login') {
        router.replace('/login');
      } else {
        setActiveTab('domains');
      }
    },
    [router]
  );

  function selectTab(tabId) {
    setActiveTab(tabId);
    router.replace(`/administration?tab=${tabId}`, { scroll: false });
  }

  const handleLogout = async () => {
    try {
      await authApi.logout();
    } catch {
      // ignore
    }
    setAccessToken('');
    router.replace('/login');
  };

  if (checkingAuth || !user) {
    return (
      <div className="flex h-[100dvh] items-center justify-center bg-[#f6f8fc] text-sm text-[#444746]">
        Loading Control Panel...
      </div>
    );
  }

  if (user.role !== 'super_admin' && user.subscription?.isBlocked) {
    return <TrialExpiredGate user={user} onLogout={handleLogout} onActivated={(nextSub) => { if (nextSub) setUser((prev) => (prev ? { ...prev, subscription: nextSub } : prev)); else window.location.reload(); }} />;
  }

  const isAdmin = isAdminRole(user.role);
  const roleLabel = getRoleLabel(user.role);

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
                <Settings2 className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="truncate text-base font-semibold text-[#1f1f1f] sm:text-lg">
                    Control Panel
                  </h1>
                  <span className="rounded-full bg-[#e8f0fe] px-2.5 py-0.5 text-[10px] font-semibold text-[#0b57d0]">
                    {roleLabel}
                  </span>
                </div>
                <p className="truncate text-xs text-[#5f6368]">{user.email}</p>
              </div>
            </div>
          </div>
        </div>

        {/* Role-Based Tabs */}
        {tabs.length > 1 && (
          <div className="mx-auto flex max-w-6xl gap-1 overflow-x-auto px-4 pb-0 sm:px-6">
            {tabs.map((tab) => {
              const TabIcon = tab.icon;
              const isSelected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => selectTab(tab.id)}
                  className={`relative inline-flex shrink-0 items-center gap-2 whitespace-nowrap px-4 py-2.5 text-xs font-medium transition sm:text-sm ${
                    isSelected
                      ? 'text-[#0b57d0]'
                      : 'text-[#5f6368] hover:bg-[#f8fafd] hover:text-[#1f1f1f]'
                  }`}
                >
                  <TabIcon className="h-4 w-4" />
                  <span>{tab.label}</span>
                  {isSelected && (
                    <span className="absolute bottom-0 left-3 right-3 h-[3px] rounded-t-full bg-[#0b57d0]" />
                  )}
                </button>
              );
            })}
          </div>
        )}
      </header>

      <main className="mx-auto max-w-6xl px-4 py-5 sm:px-6 sm:py-6">
        {activeTab === 'domains' && (
          <DomainManagerPanel
            isActive={activeTab === 'domains'}
            isAdmin={isAdmin}
            domains={domains}
            mailboxes={mailboxes}
            onChanged={async () => {
              await loadDomainSeed();
              showNotice(isAdmin ? 'Domains & mailboxes updated' : 'Mailboxes updated');
            }}
          />
        )}

        {activeTab === 'admins' && user.role === 'super_admin' && (
          <RoleAccountsPanel
            mode="admin"
            onNotice={showNotice}
            onUnauthorized={handleUnauthorized}
          />
        )}

        {activeTab === 'hrm' && isAdmin && (
          <RoleAccountsPanel
            mode="hrm"
            onNotice={showNotice}
            onUnauthorized={handleUnauthorized}
          />
        )}

        {activeTab === 'storage' && user.role === 'super_admin' && (
          <StorageSettingsPanel onNotice={showNotice} />
        )}
      </main>

      {toast && (
        <div className="fixed bottom-4 left-4 z-50 flex items-center gap-2 rounded-xl bg-[#202124] px-4 py-3 text-xs font-medium text-white shadow-lg">
          <CheckCircle2 className="h-4 w-4 text-[#81c995]" />
          {toast}
        </div>
      )}
    </div>
  );
}

export default function AdministrationPage() {
  return (
    <Suspense
      fallback={
        <div className="flex h-[100dvh] items-center justify-center bg-[#f6f8fc] text-sm text-[#444746]">
          Loading Control Panel...
        </div>
      }
    >
      <AdministrationContent />
    </Suspense>
  );
}
