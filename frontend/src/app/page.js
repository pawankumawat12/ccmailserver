'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { useRouter } from 'next/navigation';
import dynamic from 'next/dynamic';
import { io } from 'socket.io-client';
import {
  Mail,
  Inbox,
  Send,
  Star,
  Trash2,
  Search,
  RefreshCw,
  Pencil,
  Globe,
  LogOut,
  Paperclip,
  Reply,
  MailOpen,
  MailCheck,
  Download,
  Menu,
  X,
  ArrowLeft,
  Code2,
  FileText,
  Columns2,
  List,
  Plus,
  CheckCircle2,
  KeyRound,
  Settings,
  Palette,
  ChevronDown,
  ShieldCheck,
} from 'lucide-react';
import {
  authApi,
  domainsApi,
  mailApi,
  getAccessToken,
  setAccessToken,
  refreshAccessToken,
  refreshSession,
  downloadAttachmentFile,
} from '@/lib/api';
import { DomainBadge, DeliveryBadge } from '@/components/StatusBadge';
import { SenderAvatar } from '@/components/SenderAvatar';
import { MAIL_THEMES, getThemeById } from '@/lib/themes';
import { ThemeTile } from '@/components/ThemePickerModal';

const DomainManagerModal = dynamic(
  () => import('@/components/DomainManagerModal').then((m) => m.DomainManagerModal),
  { ssr: false }
);
const ComposeModal = dynamic(
  () => import('@/components/ComposeModal').then((m) => m.ComposeModal),
  { ssr: false }
);
const ConfirmModal = dynamic(
  () => import('@/components/ConfirmModal').then((m) => m.ConfirmModal),
  { ssr: false }
);
const ChangePasswordModal = dynamic(
  () => import('@/components/ChangePasswordModal').then((m) => m.ChangePasswordModal),
  { ssr: false }
);
const ThemePickerModal = dynamic(
  () => import('@/components/ThemePickerModal').then((m) => m.ThemePickerModal),
  { ssr: false }
);
const AdminManagerModal = dynamic(
  () => import('@/components/AdminManagerModal').then((m) => m.AdminManagerModal),
  { ssr: false }
);

function isAdminRole(role) {
  return role === 'super_admin' || role === 'admin';
}

let domPurifyCache = null;
async function ensureDomPurify() {
  if (domPurifyCache) return domPurifyCache;
  const mod = await import('dompurify');
  domPurifyCache = mod.default || mod;
  return domPurifyCache;
}

const SOCKET_URL = process.env.NEXT_PUBLIC_SOCKET_URL || 'http://localhost:5000';

function formatShortDate(value) {
  if (!value) return '';
  const d = new Date(value);
  const now = new Date();
  const isToday = d.toDateString() === now.toDateString();
  return isToday
    ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

function buildSafeEmailSrcDoc(rawHtml) {
  const clean = domPurifyCache
    ? domPurifyCache.sanitize(rawHtml || '', {
        USE_PROFILES: { html: true },
        FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'base'],
        FORBID_ATTR: ['onerror', 'onload', 'onclick', 'onmouseover', 'onfocus'],
      })
    : '';
  return `<!DOCTYPE html><html><head><meta charset="utf-8" /><base target="_blank" /><style>html,body{font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.55;color:#202124;margin:0;padding:16px 0;background:#ffffff;overflow-x:hidden;overflow-wrap:anywhere;word-break:break-word;}*{max-width:100%;box-sizing:border-box;}pre,code{white-space:pre-wrap;overflow-wrap:anywhere;}img{max-width:100%;height:auto;border-radius:8px;}a{color:#0b57d0;}</style></head><body>${clean}</body></html>`;
}

function useDebouncedValue(value, delayMs = 350) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}

export default function GmailStyleMailPage() {
  const router = useRouter();
  const [user, setUser] = useState(null);
  const [domains, setDomains] = useState([]);
  const [mailboxes, setMailboxes] = useState([]);
  const [domainPagination, setDomainPagination] = useState({ page: 1, pages: 1, total: 0 });
  const [loadingMoreDomains, setLoadingMoreDomains] = useState(false);
  const [emails, setEmails] = useState([]);
  const [stats, setStats] = useState({
    unreadInboxCount: 0,
    starredTotal: 0,
    sentTotal: 0,
    draftsTotal: 0,
    trashTotal: 0,
    domains: [],
    mailboxes: [],
  });
  const [selectedEmail, setSelectedEmail] = useState(null);
  const [selectedIds, setSelectedIds] = useState([]);

  const [folder, setFolder] = useState('inbox');
  const [starredOnly, setStarredOnly] = useState(false);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [domainFilter, setDomainFilter] = useState('all');
  const [mailboxFilter, setMailboxFilter] = useState('all');
  const [sidebarDomainQuery, setSidebarDomainQuery] = useState('');
  const [filteredSidebarDomains, setFilteredSidebarDomains] = useState([]);
  const [searchQuery, setSearchQuery] = useState('');
  const debouncedDomainQuery = useDebouncedValue(sidebarDomainQuery, 350);
  const debouncedSearchQuery = useDebouncedValue(searchQuery, 350);

  const [loadingList, setLoadingList] = useState(true);
  const [toast, setToast] = useState('');

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [splitPane, setSplitPane] = useState(true);
  const [showProfileMenu, setShowProfileMenu] = useState(false);
  const [showQuickSettings, setShowQuickSettings] = useState(false);
  const [showThemePicker, setShowThemePicker] = useState(false);
  const [showSelectMenu, setShowSelectMenu] = useState(false);
  const [themeId, setThemeId] = useState('default');
  const [customThemeImage, setCustomThemeImage] = useState('');

  const [readerViewMode, setReaderViewMode] = useState('html');
  const [replyOpen, setReplyOpen] = useState(false);
  const [quickReplyText, setQuickReplyText] = useState('');
  const [sendingQuickReply, setSendingQuickReply] = useState(false);

  const [showDomains, setShowDomains] = useState(false);
  const [showAdmins, setShowAdmins] = useState(false);
  const [showCompose, setShowCompose] = useState(false);
  const [showChangePassword, setShowChangePassword] = useState(false);
  const [composeDraft, setComposeDraft] = useState(null);
  const [confirmState, setConfirmState] = useState(null);
  const [confirmLoading, setConfirmLoading] = useState(false);

  const searchInputRef = useRef(null);
  const selectAllRef = useRef(null);
  const socketRef = useRef(null);
  const loadEmailsRef = useRef(null);

  const showToast = useCallback((msg) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? '' : cur)), 3500);
  }, []);

  const mergeMailboxes = useCallback((incomingList = []) => {
    if (!incomingList.length) return;
    setMailboxes((prev) => {
      const map = new Map(prev.map((m) => [m.address, m]));
      for (const mb of incomingList) {
        if (mb?.address) map.set(mb.address, mb);
      }
      return Array.from(map.values());
    });
  }, []);

  const loadDomains = useCallback(async () => {
    const res = await domainsApi.list({
      domainPage: 1,
      domainLimit: 50,
      mailboxPage: 1,
      mailboxLimit: 100,
      includeDns: false,
    });
    setDomains(res.domains || []);
    setMailboxes(res.mailboxes || []);
    setDomainPagination(
      res.domainPagination || {
        page: 1,
        pages: 1,
        total: (res.domains || []).length,
      }
    );
  }, []);

  const loadMoreDomains = useCallback(async () => {
    if (loadingMoreDomains || domainPagination.page >= domainPagination.pages) return;
    setLoadingMoreDomains(true);
    try {
      const nextPage = domainPagination.page + 1;
      const res = await domainsApi.list({
        domainPage: nextPage,
        domainLimit: 50,
        mailboxPage: 1,
        mailboxLimit: 100,
        includeDns: false,
      });
      setDomains((prev) => {
        const seen = new Set(prev.map((d) => d.id));
        const next = [...prev];
        for (const d of res.domains || []) {
          if (!seen.has(d.id)) {
            seen.add(d.id);
            next.push(d);
          }
        }
        return next;
      });
      mergeMailboxes(res.mailboxes || []);
      if (res.domainPagination) setDomainPagination(res.domainPagination);
    } finally {
      setLoadingMoreDomains(false);
    }
  }, [loadingMoreDomains, domainPagination, mergeMailboxes]);

  useEffect(() => {
    if (!user || !isAdminRole(user.role)) return;
    const trimmed = debouncedDomainQuery.trim();
    if (!trimmed) {
      setFilteredSidebarDomains(domains);
      return;
    }

    let cancelled = false;
    domainsApi
      .list({
        domainSearch: trimmed,
        domainLimit: 50,
        mailboxLimit: 100,
        includeDns: false,
      })
      .then((res) => {
        if (!cancelled) {
          setFilteredSidebarDomains(res.domains || []);
          mergeMailboxes(res.mailboxes || []);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [user, debouncedDomainQuery, domains, mergeMailboxes]);

  useEffect(() => {
    if (!user || !isAdminRole(user.role) || domainFilter === 'all') return;
    let cancelled = false;
    domainsApi
      .list({
        domain: domainFilter,
        domainLimit: 1,
        mailboxLimit: 100,
        includeDns: false,
      })
      .then((res) => {
        if (!cancelled) {
          mergeMailboxes(res.mailboxes || []);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [user, domainFilter, mergeMailboxes]);

  const loadEmails = useCallback(async () => {
    setLoadingList(true);
    try {
      const res = await mailApi.list({
        folder: starredOnly ? 'all' : folder,
        starredOnly: starredOnly ? 'true' : undefined,
        unreadOnly: unreadOnly ? 'true' : undefined,
        domain: domainFilter,
        mailboxAddress: mailboxFilter,
        search: debouncedSearchQuery,
      });
      setEmails(res.emails || []);
      setSelectedIds([]);
      setStats((prev) => ({
        ...prev,
        ...(res.stats || {}),
      }));
    } catch (err) {
      if (err.status === 401) {
        setAccessToken('');
        router.push('/login');
      }
    } finally {
      setLoadingList(false);
    }
  }, [folder, starredOnly, unreadOnly, domainFilter, mailboxFilter, debouncedSearchQuery, router]);

  useEffect(() => {
    loadEmailsRef.current = loadEmails;
  }, [loadEmails]);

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
        setUser(resolvedUser);
        if (typeof window !== 'undefined') {
          const userKey = resolvedUser?.id || 'local';
          const savedCustom = localStorage.getItem(`ccmail_custom_bg_${userKey}`) || '';
          const savedLocalTheme = localStorage.getItem(`ccmail_theme_${userKey}`) || '';
          if (savedCustom) setCustomThemeImage(savedCustom);
          const nextTheme =
            resolvedUser?.theme && (resolvedUser.theme !== 'custom' || savedCustom)
              ? resolvedUser.theme
              : savedLocalTheme || 'default';
          setThemeId(nextTheme);
        } else if (resolvedUser?.theme) {
          setThemeId(resolvedUser.theme);
        }
        loadDomains();
      } catch {
        setAccessToken('');
        if (active) router.replace('/login');
      }
    }

    initSession();
    return () => {
      active = false;
    };
  }, [router, loadDomains]);

  useEffect(() => {
    if (!user) return;
    loadEmails();
  }, [user, loadEmails]);

  useEffect(() => {
    if (!user) return;
    const token = getAccessToken();
    if (!token) return;

    const socket = io(SOCKET_URL, { auth: { token } });
    socketRef.current = socket;

    socket.on('new_email', (incoming) => {
      showToast(`New mail → ${incoming.mailboxAddress}: ${incoming.subject}`);
      loadEmailsRef.current?.();
    });

    socket.on('email_status_updated', (update) => {
      if (!update?._id) return;
      setEmails((prev) =>
        prev.map((e) =>
          e._id === update._id
            ? {
                ...e,
                deliveryStatus: update.deliveryStatus,
                deliveryError: update.deliveryError,
              }
            : e
        )
      );
      setSelectedEmail((prev) =>
        prev && prev._id === update._id
          ? {
              ...prev,
              deliveryStatus: update.deliveryStatus,
              deliveryError: update.deliveryError,
            }
          : prev
      );
    });

    socket.on('connect_error', async (err) => {
      if (err?.message === 'Unauthorized') {
        const fresh = await refreshAccessToken();
        if (fresh) {
          socket.auth = { token: fresh };
          socket.connect();
        }
      }
    });

    return () => {
      socket.disconnect();
    };
  }, [user, showToast]);

  const handleSelectEmail = useCallback(
    async (item) => {
      try {
        if (item.folder === 'drafts') {
          const res = await mailApi.get(item._id);
          const draft = res.email;
          setComposeDraft({
            id: draft._id,
            fromAddress: draft.mailboxAddress || draft.from?.address || '',
            to: (draft.to || []).map((t) => t.address).filter(Boolean).join(', '),
            cc: (draft.cc || []).map((c) => c.address).filter(Boolean).join(', '),
            subject: draft.subject || '',
            text: draft.text || '',
            inReplyTo: draft.inReplyTo || '',
          });
          setShowCompose(true);
          return;
        }
        const [res] = await Promise.all([mailApi.get(item._id), ensureDomPurify()]);
        setSelectedEmail(res.email);
        setReaderViewMode(res.email?.html ? 'html' : 'text');
        setReplyOpen(false);
        setQuickReplyText('');
        setEmails((prev) =>
          prev.map((e) => (e._id === item._id ? { ...e, isRead: true } : e))
        );
        if (!item.isRead) {
          setStats((s) => ({
            ...s,
            unreadInboxCount: Math.max(0, (s.unreadInboxCount || 0) - 1),
          }));
        }
      } catch (err) {
        showToast(err.message);
      }
    },
    [showToast]
  );

  useEffect(() => {
    function onKeyDown(e) {
      const tag = e.target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.metaKey || e.ctrlKey) {
        return;
      }

      if (e.key === '/') {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === 'c') {
        e.preventDefault();
        setComposeDraft(null);
        setShowCompose(true);
      } else if (e.key === 'Escape' && selectedEmail && !splitPane) {
        setSelectedEmail(null);
      }
    }

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedEmail, splitPane]);

  function toggleRowSelection(id, e) {
    if (e) e.stopPropagation();
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  }

  function toggleSelectAll() {
    if (selectedIds.length > 0) {
      setSelectedIds([]);
    } else {
      setSelectedIds(emails.map((e) => e._id));
    }
  }

  function selectEmailsByFilter(mode) {
    if (mode === 'all') {
      setSelectedIds(emails.map((e) => e._id));
    } else if (mode === 'none') {
      setSelectedIds([]);
    } else if (mode === 'read') {
      setSelectedIds(emails.filter((e) => e.isRead).map((e) => e._id));
    } else if (mode === 'unread') {
      setSelectedIds(emails.filter((e) => !e.isRead).map((e) => e._id));
    } else if (mode === 'starred') {
      setSelectedIds(emails.filter((e) => e.isStarred).map((e) => e._id));
    } else if (mode === 'unstarred') {
      setSelectedIds(emails.filter((e) => !e.isStarred).map((e) => e._id));
    }
    setShowSelectMenu(false);
  }

  useEffect(() => {
    if (!selectAllRef.current) return;
    selectAllRef.current.indeterminate =
      selectedIds.length > 0 && selectedIds.length < emails.length;
  }, [selectedIds.length, emails.length]);

  async function handleToggleStar(emailItem, e) {
    if (e) e.stopPropagation();
    try {
      const nextVal = !emailItem.isStarred;
      await mailApi.update(emailItem._id, { isStarred: nextVal });
      setEmails((prev) =>
        prev.map((m) => (m._id === emailItem._id ? { ...m, isStarred: nextVal } : m))
      );
      if (selectedEmail?._id === emailItem._id) {
        setSelectedEmail((prev) => (prev ? { ...prev, isStarred: nextVal } : prev));
      }
      loadEmails();
    } catch (err) {
      showToast(err.message);
    }
  }

  async function handleQuickReadToggle(emailItem, e) {
    if (e) e.stopPropagation();
    try {
      const nextRead = !emailItem.isRead;
      await mailApi.update(emailItem._id, { isRead: nextRead });
      if (selectedEmail?._id === emailItem._id && !nextRead) {
        setSelectedEmail(null);
      }
      loadEmails();
    } catch (err) {
      showToast(err.message);
    }
  }

  async function handleBulkRead(isRead) {
    if (selectedIds.length === 0) return;
    try {
      await Promise.all(selectedIds.map((id) => mailApi.update(id, { isRead })));
      showToast(isRead ? 'Marked as read' : 'Marked as unread');
      loadEmails();
    } catch (err) {
      showToast(err.message);
    }
  }

  function requestDeleteEmails(items) {
    const list = Array.isArray(items) ? items : [items];
    if (list.length === 0) return;
    const isTrashFolder = folder === 'trash' && !starredOnly;
    const isSingle = list.length === 1;
    setConfirmState({
      items: list,
      isPermanent: isTrashFolder,
      title: isTrashFolder
        ? isSingle
          ? 'Delete forever?'
          : `Delete ${list.length} conversations forever?`
        : isSingle
          ? 'Move to Trash?'
          : `Move ${list.length} conversations to Trash?`,
      message: isTrashFolder
        ? 'These messages will be permanently deleted and cannot be recovered.'
        : isSingle
          ? `"${list[0].subject}" will be moved to Trash.`
          : `${list.length} selected messages will be moved to Trash.`,
      confirmLabel: isTrashFolder ? 'Delete forever' : 'Move to Trash',
    });
  }

  async function handleConfirmDelete() {
    if (!confirmState?.items?.length) return;
    setConfirmLoading(true);
    try {
      await Promise.all(
        confirmState.items.map((item) =>
          item.folder === 'trash'
            ? mailApi.remove(item._id)
            : mailApi.update(item._id, { folder: 'trash' })
        )
      );
      if (
        selectedEmail &&
        confirmState.items.some((item) => item._id === selectedEmail._id)
      ) {
        setSelectedEmail(null);
      }
      showToast(
        confirmState.isPermanent
          ? 'Deleted permanently'
          : `${confirmState.items.length} moved to Trash`
      );
      setConfirmState(null);
      await loadEmails();
    } catch (err) {
      showToast(err.message);
    } finally {
      setConfirmLoading(false);
    }
  }

  function openReply(email) {
    const replyFrom = email.mailboxAddress || mailboxes[0]?.address || '';
    setComposeDraft({
      fromAddress: replyFrom,
      to: email.from?.address || '',
      subject: email.subject?.startsWith('Re:') ? email.subject : `Re: ${email.subject}`,
      text: `\n\nOn ${new Date(email.date).toLocaleString()}, ${email.from?.address} wrote:\n${email.text || ''}`,
      inReplyTo: email.messageId || '',
    });
    setShowCompose(true);
  }

  async function handleQuickReply(e) {
    e.preventDefault();
    if (!selectedEmail || !quickReplyText.trim()) return;
    setSendingQuickReply(true);
    try {
      const isAdminUser = isAdminRole(user?.role);
      const canUseEmailMailbox =
        mailboxes.some((m) => m.address === selectedEmail.mailboxAddress) ||
        (isAdminUser &&
          user?.email &&
          selectedEmail.mailboxAddress === user.email.toLowerCase());
      const replyFrom = canUseEmailMailbox
        ? selectedEmail.mailboxAddress
        : mailboxes[0]?.address || user?.email || `admin@${domains[0]?.domain || 'local.test'}`;
      await mailApi.send({
        fromAddress: replyFrom,
        to: selectedEmail.from?.address,
        subject: selectedEmail.subject?.startsWith('Re:')
          ? selectedEmail.subject
          : `Re: ${selectedEmail.subject}`,
        text: quickReplyText,
        inReplyTo: selectedEmail.messageId || '',
      });
      setQuickReplyText('');
      setReplyOpen(false);
      showToast('Message sent');
      loadEmails();
    } catch (err) {
      showToast(err.message);
    } finally {
      setSendingQuickReply(false);
    }
  }

  async function handleLogout() {
    await authApi.logout().catch(() => {});
    setAccessToken('');
    router.push('/login');
  }

  function handleSelectTheme(nextId) {
    setThemeId(nextId);
    const userKey = user?.id || 'local';
    if (typeof window !== 'undefined') {
      localStorage.setItem(`ccmail_theme_${userKey}`, nextId);
    }
    authApi.updateTheme(nextId).catch(() => {});
  }

  function handleUploadCustomTheme(dataUrl) {
    const userKey = user?.id || 'local';
    setCustomThemeImage(dataUrl);
    setThemeId('custom');
    if (typeof window !== 'undefined') {
      localStorage.setItem(`ccmail_custom_bg_${userKey}`, dataUrl);
      localStorage.setItem(`ccmail_theme_${userKey}`, 'custom');
    }
    authApi.updateTheme('custom').catch(() => {});
  }

  if (!user) {
    return (
      <div className="flex h-[100dvh] items-center justify-center bg-[#f6f8fc] text-sm text-[#444746]">
        Loading CC Mail Server...
      </div>
    );
  }

  const isSuperAdmin = user?.role === 'super_admin';
  const isAdmin = isAdminRole(user?.role);
  const hasAdminSelf =
    isAdmin &&
    user?.email &&
    mailboxes.some((mb) => mb.address === user.email.toLowerCase());
  const allSidebarMailboxes =
    isAdmin && user?.email && !hasAdminSelf
      ? [
          ...mailboxes,
          {
            id: `admin-self-${user.id || 'account'}`,
            address: user.email,
            displayName: user.name || 'Admin',
            domain: user.email.split('@')[1] || '',
            isPrimaryAdmin: true,
            hasLoginAccount: true,
          },
        ]
      : mailboxes;
  const visibleSidebarMailboxes =
    domainFilter === 'all'
      ? allSidebarMailboxes
      : allSidebarMailboxes.filter((mb) => mb.domain === domainFilter);
  const safeSrcDoc = selectedEmail?.html ? buildSafeEmailSrcDoc(selectedEmail.html) : '';
  const allChecked = emails.length > 0 && selectedIds.length === emails.length;
  const activeTheme = getThemeById(themeId, customThemeImage);
  const isDarkShell = Boolean(activeTheme?.isDarkShell);
  const navActiveClass = isDarkShell
    ? 'bg-white/25 font-semibold text-white'
    : 'bg-[#d3e3fd] font-semibold text-[#001d35]';
  const navIdleClass = isDarkShell
    ? 'text-white/90 hover:bg-white/15'
    : 'text-[#444746] hover:bg-[#eaeef5]';
  const navBadgeClass = isDarkShell ? 'text-white/80' : 'text-[#5f6368]';

  const sidebarContent = (
    <div className="flex h-full flex-col px-3 py-2">
      {/* Gmail Compose Pill */}
      <button
        onClick={() => {
          setComposeDraft(null);
          setShowCompose(true);
          setMobileSidebarOpen(false);
        }}
        className={`mb-4 inline-flex w-fit items-center gap-3 rounded-2xl px-5 py-3.5 text-sm font-medium shadow-sm transition hover:shadow-md ${
          isDarkShell
            ? 'bg-white text-[#1f1f1f] hover:bg-[#f1f3f4]'
            : 'bg-[#c2e7ff] text-[#001d35] hover:bg-[#b2ddf9]'
        }`}
      >
        <Pencil className="h-4 w-4" />
        <span>Compose</span>
      </button>

      {/* Folders */}
      <nav className="space-y-0.5 text-sm">
        <button
          onClick={() => {
            setFolder('inbox');
            setStarredOnly(false);
            setSelectedEmail(null);
            setMobileSidebarOpen(false);
          }}
          className={`flex w-full items-center justify-between rounded-full px-4 py-2 transition ${
            folder === 'inbox' && !starredOnly ? navActiveClass : navIdleClass
          }`}
        >
          <span className="flex items-center gap-3.5">
            <Inbox className="h-4 w-4" /> Inbox
          </span>
          {stats.unreadInboxCount > 0 && (
            <span className={`text-xs font-bold ${isDarkShell ? 'text-white' : 'text-[#001d35]'}`}>
              {stats.unreadInboxCount}
            </span>
          )}
        </button>

        <button
          onClick={() => {
            setStarredOnly(true);
            setSelectedEmail(null);
            setMobileSidebarOpen(false);
          }}
          className={`flex w-full items-center justify-between rounded-full px-4 py-2 transition ${
            starredOnly ? navActiveClass : navIdleClass
          }`}
        >
          <span className="flex items-center gap-3.5">
            <Star className="h-4 w-4" /> Starred
          </span>
          {stats.starredTotal > 0 && (
            <span className={`text-xs ${navBadgeClass}`}>{stats.starredTotal}</span>
          )}
        </button>

        <button
          onClick={() => {
            setFolder('sent');
            setStarredOnly(false);
            setSelectedEmail(null);
            setMobileSidebarOpen(false);
          }}
          className={`flex w-full items-center justify-between rounded-full px-4 py-2 transition ${
            folder === 'sent' && !starredOnly ? navActiveClass : navIdleClass
          }`}
        >
          <span className="flex items-center gap-3.5">
            <Send className="h-4 w-4" /> Sent
          </span>
          {stats.sentTotal > 0 && (
            <span className={`text-xs ${navBadgeClass}`}>{stats.sentTotal}</span>
          )}
        </button>

        <button
          onClick={() => {
            setFolder('drafts');
            setStarredOnly(false);
            setSelectedEmail(null);
            setMobileSidebarOpen(false);
          }}
          className={`flex w-full items-center justify-between rounded-full px-4 py-2 transition ${
            folder === 'drafts' && !starredOnly ? navActiveClass : navIdleClass
          }`}
        >
          <span className="flex items-center gap-3.5">
            <FileText className="h-4 w-4" /> Drafts
          </span>
          {stats.draftsTotal > 0 && (
            <span className={`text-xs font-semibold ${navBadgeClass}`}>{stats.draftsTotal}</span>
          )}
        </button>

        <button
          onClick={() => {
            setFolder('trash');
            setStarredOnly(false);
            setSelectedEmail(null);
            setMobileSidebarOpen(false);
          }}
          className={`flex w-full items-center justify-between rounded-full px-4 py-2 transition ${
            folder === 'trash' && !starredOnly ? navActiveClass : navIdleClass
          }`}
        >
          <span className="flex items-center gap-3.5">
            <Trash2 className="h-4 w-4" /> Trash
          </span>
          {stats.trashTotal > 0 && (
            <span className={`text-xs ${navBadgeClass}`}>{stats.trashTotal}</span>
          )}
        </button>
      </nav>

      {/* Domains Search & Created Mailboxes */}
      <div
        className={`mt-5 flex-1 overflow-y-auto border-t pt-4 ${
          isDarkShell ? 'border-white/20' : 'border-[#e0e3eb]'
        }`}
      >
        {isAdmin ? (
          <>
            {/* Domains + Search Bar */}
            <div className="mb-4">
              <div className="mb-2 flex items-center justify-between px-3">
                <span
                  className={`text-xs font-medium ${
                    isDarkShell ? 'text-white/90' : 'text-[#444746]'
                  }`}
                >
                  Domains
                </span>
                <button
                  onClick={() => setShowDomains(true)}
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                    isDarkShell
                      ? 'text-white hover:bg-white/15'
                      : 'text-[#0b57d0] hover:bg-[#e8f0fe]'
                  }`}
                  title="Add Domain / Manage DNS & Mailboxes"
                >
                  <Plus className="h-3.5 w-3.5" /> Add
                </button>
              </div>

              {domains.length > 0 ? (
                <>
                  <div className="mb-2 px-2">
                    <div
                      className={`flex items-center rounded-full border px-2.5 py-1 focus-within:border-[#0b57d0] ${
                        isDarkShell
                          ? 'border-white/25 bg-white/15 focus-within:bg-white'
                          : 'border-[#dadce0] bg-white'
                      }`}
                    >
                      <Search
                        className={`mr-1.5 h-3.5 w-3.5 shrink-0 ${
                          isDarkShell ? 'text-white/75' : 'text-[#5f6368]'
                        }`}
                      />
                      <input
                        type="text"
                        value={sidebarDomainQuery}
                        onChange={(e) => setSidebarDomainQuery(e.target.value)}
                        placeholder="Search domain..."
                        className={`w-full bg-transparent text-xs outline-none ${
                          isDarkShell
                            ? 'text-white placeholder:text-white/70 focus:text-[#1f1f1f] focus:placeholder:text-[#80868b]'
                            : 'text-[#1f1f1f] placeholder:text-[#80868b]'
                        }`}
                      />
                      {sidebarDomainQuery && (
                        <button
                          type="button"
                          onClick={() => setSidebarDomainQuery('')}
                          className="ml-1 rounded-full p-0.5 text-[#5f6368] hover:bg-[#f1f3f4]"
                          title="Clear domain search"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="px-1">
                    <button
                      onClick={() => {
                        setDomainFilter('all');
                        setMailboxFilter('all');
                        setSelectedEmail(null);
                        setMobileSidebarOpen(false);
                      }}
                      className={`mb-0.5 flex w-full items-center justify-between rounded-full px-3 py-1.5 text-xs transition ${
                        domainFilter === 'all'
                          ? isDarkShell
                            ? 'bg-white/25 font-semibold text-white'
                            : 'bg-[#e8f0fe] font-semibold text-[#0b57d0]'
                          : navIdleClass
                      }`}
                    >
                      <span>All Domains</span>
                      <span className={`text-[11px] ${navBadgeClass}`}>
                        {domainPagination.total || domains.length}
                      </span>
                    </button>

                    <div className="max-h-36 space-y-0.5 overflow-y-auto pr-1">
                      {filteredSidebarDomains.length === 0 ? (
                        <div className={`px-3 py-2 text-[11px] ${navBadgeClass}`}>
                          No matching domain
                        </div>
                      ) : (
                        <>
                          {filteredSidebarDomains.map((d) => {
                            const domainMbCount =
                              typeof d.mailboxCount === 'number'
                                ? d.mailboxCount
                                : mailboxes.filter((m) => m.domain === d.domain).length;
                            const active = domainFilter === d.domain;
                            return (
                              <button
                                key={d.id}
                                onClick={() => {
                                  setDomainFilter((cur) => (cur === d.domain ? 'all' : d.domain));
                                  setMailboxFilter('all');
                                  setSelectedEmail(null);
                                  setMobileSidebarOpen(false);
                                }}
                                className={`flex w-full items-center justify-between rounded-full px-3 py-1.5 text-xs transition ${
                                  active
                                    ? 'bg-[#0b57d0] font-semibold text-white'
                                    : navIdleClass
                                }`}
                              >
                                <span className="truncate">@{d.domain}</span>
                                <span
                                  className={`ml-2 text-[11px] ${
                                    active ? 'text-white/90' : navBadgeClass
                                  }`}
                                >
                                  {domainMbCount}
                                </span>
                              </button>
                            );
                          })}
                          {!debouncedDomainQuery.trim() &&
                            domainPagination.page < domainPagination.pages && (
                              <button
                                type="button"
                                onClick={loadMoreDomains}
                                disabled={loadingMoreDomains}
                                className={`mt-1 w-full rounded-full px-3 py-1 text-center text-[11px] font-medium disabled:opacity-50 ${
                                  isDarkShell
                                    ? 'text-white hover:bg-white/15'
                                    : 'text-[#0b57d0] hover:bg-[#e8f0fe]'
                                }`}
                              >
                                {loadingMoreDomains
                                  ? 'Loading...'
                                  : `Load more (${domains.length}/${domainPagination.total})`}
                              </button>
                            )}
                        </>
                      )}
                    </div>
                  </div>
                </>
              ) : (
                <div className={`px-3 text-[11px] ${navBadgeClass}`}>
                  No domain added yet.
                </div>
              )}
            </div>

            {/* Created Mailboxes (filtered by selected domain) */}
            <div
              className={`border-t pt-3 ${
                isDarkShell ? 'border-white/20' : 'border-[#e0e3eb]'
              }`}
            >
              <div className="mb-2 flex items-center justify-between px-3">
                <span
                  className={`truncate text-xs font-medium ${
                    isDarkShell ? 'text-white/90' : 'text-[#444746]'
                  }`}
                >
                  {domainFilter === 'all' ? 'All Mailboxes' : `@${domainFilter} Mails`}
                </span>
                <button
                  onClick={() => setShowDomains(true)}
                  className={`rounded-full p-1 ${
                    isDarkShell ? 'text-white/90 hover:bg-white/15' : 'text-[#444746] hover:bg-[#eaeef5]'
                  }`}
                  title="Create / Edit / Delete Mailboxes"
                >
                  <Plus className="h-4 w-4" />
                </button>
              </div>

              <div className="max-h-44 space-y-0.5 overflow-y-auto px-1 pr-1.5">
                {visibleSidebarMailboxes.length === 0 ? (
                  <div className={`px-3 py-1.5 text-[11px] ${navBadgeClass}`}>
                    {domainFilter === 'all'
                      ? 'No mailbox created yet.'
                      : `No mailbox created for @${domainFilter}.`}
                  </div>
                ) : (
                  visibleSidebarMailboxes.map((mb) => {
                    const bucket = stats.mailboxes?.find((sb) => sb.address === mb.address);
                    return (
                      <button
                        key={mb.id}
                        onClick={() => {
                          setMailboxFilter((cur) => (cur === mb.address ? 'all' : mb.address));
                          setSelectedEmail(null);
                          setMobileSidebarOpen(false);
                        }}
                        title={`Filter mails for ${mb.address}`}
                        className={`flex w-full items-center justify-between rounded-full px-3 py-1.5 text-xs transition ${
                          mailboxFilter === mb.address
                            ? isDarkShell
                              ? 'bg-white/25 font-semibold text-white'
                              : 'bg-[#e8f0fe] font-semibold text-[#0b57d0]'
                            : navIdleClass
                        }`}
                      >
                        <span className="truncate">{mb.address}</span>
                        {bucket && (
                          <span
                            className={`ml-2 text-[11px] ${
                              bucket.unread > 0
                                ? isDarkShell
                                  ? 'font-bold text-white'
                                  : 'font-bold text-[#0b57d0]'
                                : navBadgeClass
                            }`}
                          >
                            {bucket.unread > 0 ? bucket.unread : bucket.total}
                          </span>
                        )}
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          </>
        ) : (
          <div className="px-2">
            <div
              className={`mb-1.5 px-1 text-xs font-medium ${
                isDarkShell ? 'text-white/90' : 'text-[#444746]'
              }`}
            >
              Your Mailbox
            </div>
            <div
              className={`rounded-2xl border px-3 py-2.5 text-xs ${
                isDarkShell
                  ? 'border-white/25 bg-white/15 text-white'
                  : 'border-[#d3e3fd] bg-[#e8f0fe] text-[#0b57d0]'
              }`}
            >
              <div className="truncate font-semibold">{user.mailboxAddress || user.email}</div>
              <div
                className={`mt-0.5 text-[11px] ${
                  isDarkShell ? 'text-white/80' : 'text-[#444746]'
                }`}
              >
                Private mailbox session
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );

  const threadView = selectedEmail && (
    <div className="flex h-full min-w-0 flex-col overflow-x-hidden bg-white">
      {/* Thread Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#eceff1] px-3 py-2 sm:px-5">
        <div className="flex items-center gap-1">
          <button
            onClick={() => setSelectedEmail(null)}
            className="rounded-full p-2 text-[#444746] hover:bg-[#f1f3f4]"
            title="Back"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <button
            onClick={() => requestDeleteEmails(selectedEmail)}
            className="rounded-full p-2 text-[#444746] hover:bg-[#fce8e6] hover:text-[#c5221f]"
            title={selectedEmail.folder === 'trash' ? 'Delete forever' : 'Move to Trash'}
          >
            <Trash2 className="h-4 w-4" />
          </button>
          <button
            onClick={() => handleQuickReadToggle(selectedEmail)}
            className="rounded-full p-2 text-[#444746] hover:bg-[#f1f3f4]"
            title="Mark as unread"
          >
            <MailOpen className="h-4 w-4" />
          </button>
          <button
            onClick={() => handleToggleStar(selectedEmail)}
            className="rounded-full p-2 text-[#444746] hover:bg-[#f1f3f4]"
            title={selectedEmail.isStarred ? 'Unstar' : 'Star'}
          >
            <Star
              className={`h-4 w-4 ${selectedEmail.isStarred ? 'text-[#f29900]' : ''}`}
              fill={selectedEmail.isStarred ? 'currentColor' : 'none'}
            />
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          {selectedEmail.html && selectedEmail.text && (
            <button
              onClick={() => setReaderViewMode((m) => (m === 'html' ? 'text' : 'html'))}
              className="inline-flex items-center gap-1 rounded-full border border-[#dadce0] px-3 py-1 text-xs font-medium text-[#444746] hover:bg-[#f1f3f4]"
            >
              {readerViewMode === 'html' ? (
                <>
                  <FileText className="h-3.5 w-3.5" /> Plain text
                </>
              ) : (
                <>
                  <Code2 className="h-3.5 w-3.5" /> HTML
                </>
              )}
            </button>
          )}
          <button
            onClick={() => openReply(selectedEmail)}
            className="inline-flex items-center gap-1.5 rounded-full bg-[#e8f0fe] px-3.5 py-1.5 text-xs font-medium text-[#0b57d0] hover:bg-[#d2e3fc]"
          >
            <Reply className="h-3.5 w-3.5" /> Reply
          </button>
        </div>
      </div>

      {/* Thread Content */}
      <div className="min-w-0 flex-1 overflow-y-auto overflow-x-hidden px-4 py-5 sm:px-8">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h1 className="min-w-0 max-w-full break-words text-xl font-normal text-[#1f1f1f] [overflow-wrap:anywhere] sm:text-2xl">
            {selectedEmail.subject}
          </h1>
          <span className="shrink-0 rounded bg-[#f1f3f4] px-2 py-0.5 text-[11px] font-medium uppercase text-[#444746]">
            {selectedEmail.folder}
          </span>
          <DomainBadge domain={selectedEmail.domain || 'local.test'} size="xs" />
          <DeliveryBadge status={selectedEmail.deliveryStatus} />
        </div>

        {selectedEmail.deliveryError && (
          <div className="mt-3 break-words rounded-xl bg-[#fce8e6] px-3.5 py-2 text-xs text-[#c5221f] [overflow-wrap:anywhere]">
            Delivery Note: {selectedEmail.deliveryError}
          </div>
        )}

        {/* Sender Row */}
        <div className="mt-5 flex min-w-0 flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-3">
            <SenderAvatar
              name={selectedEmail.from?.name}
              email={selectedEmail.from?.address}
              size="lg"
            />
            <div className="min-w-0 text-xs">
              <div className="flex flex-wrap items-baseline gap-1.5">
                <span className="min-w-0 break-words text-sm font-semibold text-[#1f1f1f] [overflow-wrap:anywhere]">
                  {selectedEmail.from?.name || selectedEmail.from?.address}
                </span>
                <span className="break-all text-[#5f6368]">
                  &lt;{selectedEmail.from?.address}&gt;
                </span>
              </div>
              <div className="mt-0.5 break-all text-[#5f6368]">
                to{' '}
                {selectedEmail.to?.map((t) => t.address).join(', ') ||
                  selectedEmail.mailboxAddress}
              </div>
              {selectedEmail.cc?.length > 0 && (
                <div className="mt-0.5 break-all text-[#5f6368]">
                  cc {selectedEmail.cc.map((c) => c.address).join(', ')}
                </div>
              )}
            </div>
          </div>

          <div className="text-xs text-[#5f6368]">
            {new Date(selectedEmail.date).toLocaleString()}
          </div>
        </div>

        {/* Attachments */}
        {selectedEmail.attachments?.length > 0 && (
          <div className="mt-4 flex flex-wrap gap-2">
            {selectedEmail.attachments.map((att) => (
              <button
                key={att._id}
                onClick={() => downloadAttachmentFile(selectedEmail._id, att._id, att.filename)}
                className="inline-flex items-center gap-2 rounded-xl border border-[#dadce0] bg-[#f8fafd] px-3 py-2 text-xs text-[#1f1f1f] hover:border-[#0b57d0] hover:bg-[#e8f0fe]"
              >
                <Download className="h-3.5 w-3.5 text-[#0b57d0]" />
                <span className="font-medium">{att.filename}</span>
                <span className="text-[#5f6368]">
                  ({Math.max(1, Math.round((att.size || 0) / 1024))} KB)
                </span>
              </button>
            ))}
          </div>
        )}

        {/* Body */}
        <div className="mt-5 min-w-0 overflow-x-hidden">
          {safeSrcDoc && readerViewMode === 'html' ? (
            <iframe
              title="Email Content"
              sandbox="allow-popups allow-popups-to-escape-sandbox"
              srcDoc={safeSrcDoc}
              className="h-[50dvh] min-h-[260px] w-full rounded-xl bg-white sm:h-[440px]"
            />
          ) : (
            <pre className="min-w-0 max-w-full whitespace-pre-wrap break-words py-2 font-sans text-sm leading-relaxed text-[#202124] [overflow-wrap:anywhere]">
              {selectedEmail.text || '(Empty message body)'}
            </pre>
          )}
        </div>

        {/* Gmail Bottom Reply Bar */}
        {selectedEmail.from?.address && (
          <div className="mt-6 border-t border-[#eceff1] pt-5">
            {!replyOpen ? (
              <div className="flex flex-wrap gap-2">
                <button
                  onClick={() => setReplyOpen(true)}
                  className="inline-flex items-center gap-2 rounded-full border border-[#747775] px-5 py-2 text-sm font-medium text-[#444746] transition hover:bg-[#f1f3f4]"
                >
                  <Reply className="h-4 w-4" /> Reply
                </button>
                <button
                  onClick={() => openReply(selectedEmail)}
                  className="inline-flex items-center gap-2 rounded-full border border-[#dadce0] px-4 py-2 text-xs font-medium text-[#444746] hover:bg-[#f1f3f4]"
                >
                  Pop out reply
                </button>
              </div>
            ) : (
              <form
                onSubmit={handleQuickReply}
                className="rounded-2xl border border-[#dadce0] bg-white p-4 shadow-sm"
              >
                <div className="mb-2 flex items-center justify-between text-xs text-[#5f6368]">
                  <span>
                    Reply to <strong className="text-[#1f1f1f]">{selectedEmail.from.address}</strong>
                  </span>
                  <button
                    type="button"
                    onClick={() => openReply(selectedEmail)}
                    className="text-[#0b57d0] hover:underline"
                  >
                    Full composer
                  </button>
                </div>
                <textarea
                  rows={4}
                  autoFocus
                  value={quickReplyText}
                  onChange={(e) => setQuickReplyText(e.target.value)}
                  placeholder="Write your reply..."
                  className="w-full resize-none bg-transparent text-sm text-[#1f1f1f] outline-none"
                />
                <div className="mt-3 flex items-center justify-between">
                  <button
                    type="submit"
                    disabled={sendingQuickReply || !quickReplyText.trim()}
                    className="rounded-full bg-[#0b57d0] px-5 py-2 text-sm font-medium text-white hover:bg-[#0842a0] disabled:opacity-50"
                  >
                    {sendingQuickReply ? 'Sending...' : 'Send'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setReplyOpen(false)}
                    className="rounded-full p-2 text-[#444746] hover:bg-[#f1f3f4]"
                    title="Discard"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </form>
            )}
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div
      style={activeTheme.backgroundStyle}
      className={`flex h-[100dvh] flex-col overflow-hidden transition-colors duration-200 ${
        isDarkShell ? 'text-white' : 'text-[#1f1f1f]'
      }`}
    >
      {/* Gmail-Style Top Header */}
      <header className="flex h-16 shrink-0 items-center justify-between gap-2 px-3 sm:px-4">
        <div className="flex min-w-0 items-center gap-1.5 sm:gap-3">
          <button
            onClick={() => {
              if (window.innerWidth < 768) {
                setMobileSidebarOpen((v) => !v);
              } else {
                setSidebarOpen((v) => !v);
              }
            }}
            className={`shrink-0 rounded-full p-2 sm:p-2.5 ${
              isDarkShell ? 'text-white hover:bg-white/15' : 'text-[#444746] hover:bg-[#eaeef5]'
            }`}
            aria-label="Main menu"
          >
            <Menu className="h-5 w-5" />
          </button>

          <div
            onClick={() => {
              setFolder('inbox');
              setStarredOnly(false);
              setSelectedEmail(null);
            }}
            className="flex min-w-0 cursor-pointer items-center gap-2 sm:gap-2.5"
          >
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-white shadow-sm ring-1 ring-[#e0e3eb] sm:h-9 sm:w-9">
              <Mail className="h-4 w-4 text-[#d93025] sm:h-5 sm:w-5" />
            </div>
            <span
              className={`truncate text-base font-medium tracking-tight sm:text-xl ${
                isDarkShell ? 'text-white' : 'text-[#444746]'
              }`}
            >
              CC Mail Server
            </span>
          </div>
        </div>

        {/* Gmail Pill Search Bar */}
        <div className="mx-2 hidden max-w-2xl flex-1 md:block">
          <div
            className={`group flex items-center rounded-full px-4 py-2 transition focus-within:bg-white focus-within:text-[#1f1f1f] focus-within:shadow-md ${
              isDarkShell ? 'bg-white/20 text-white' : 'bg-[#eaf1fb] text-[#1f1f1f]'
            }`}
          >
            <Search
              className={`mr-3 h-4 w-4 ${
                isDarkShell
                  ? 'text-white/80 group-focus-within:text-[#444746]'
                  : 'text-[#444746]'
              }`}
            />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search mail (Press /)"
              className={`w-full bg-transparent text-sm outline-none ${
                isDarkShell
                  ? 'text-white placeholder:text-white/80 focus:text-[#1f1f1f] focus:placeholder:text-[#5f6368]'
                  : 'text-[#1f1f1f] placeholder:text-[#5f6368]'
              }`}
            />
            {searchQuery && (
              <button
                onClick={() => setSearchQuery('')}
                className="rounded-full p-1 text-[#444746] hover:bg-[#eaeef5]"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>

        {/* Right Utility Icons + Profile Bubble */}
        <div className="relative flex shrink-0 items-center gap-0.5 sm:gap-1.5">
          {isSuperAdmin && (
            <button
              onClick={() => setShowAdmins(true)}
              className={`inline-flex items-center gap-1.5 rounded-full p-2 text-xs font-medium sm:px-3 sm:py-2 ${
                isDarkShell
                  ? 'text-white hover:bg-white/15'
                  : 'text-[#444746] hover:bg-[#eaeef5]'
              }`}
              title="Manage Admins (Super Admin only)"
            >
              <ShieldCheck className={`h-4 w-4 ${isDarkShell ? 'text-white' : 'text-[#0b57d0]'}`} />
              <span className="hidden sm:inline">Admins</span>
            </button>
          )}

          {isAdmin ? (
            <button
              onClick={() => setShowDomains(true)}
              className={`inline-flex items-center gap-1.5 rounded-full p-2 text-xs font-medium sm:px-3 sm:py-2 ${
                isDarkShell
                  ? 'text-white hover:bg-white/15'
                  : 'text-[#444746] hover:bg-[#eaeef5]'
              }`}
              title="Domains & Mailboxes"
            >
              <Globe className={`h-4 w-4 ${isDarkShell ? 'text-white' : 'text-[#0b57d0]'}`} />
              <span className="hidden sm:inline">Domains</span>
            </button>
          ) : (
            <span
              className={`hidden rounded-full px-3 py-1 text-xs font-medium sm:inline-flex ${
                isDarkShell ? 'bg-white/20 text-white' : 'bg-[#e8f0fe] text-[#0b57d0]'
              }`}
            >
              {user.mailboxAddress || user.email}
            </span>
          )}

          {/* Quick Settings / Theme Picker Trigger */}
          <button
            type="button"
            onClick={() => {
              setShowProfileMenu(false);
              setShowQuickSettings((v) => !v);
            }}
            className={`inline-flex items-center gap-1.5 rounded-full p-2 text-xs font-medium sm:px-2.5 ${
              isDarkShell
                ? 'text-white hover:bg-white/15'
                : 'text-[#444746] hover:bg-[#eaeef5]'
            }`}
            title="Quick settings & Theme"
          >
            <Palette className="h-4 w-4" />
            <span className="hidden lg:inline">Theme</span>
          </button>

          {showQuickSettings && (
            <>
              <div
                className="fixed inset-0 z-40"
                onClick={() => setShowQuickSettings(false)}
              />
              <div className="absolute right-0 top-12 z-50 w-[min(20rem,calc(100vw-1.5rem))] rounded-3xl border border-[#e0e3eb] bg-white p-4 text-[#1f1f1f] shadow-xl">
                <div className="mb-3 flex items-center justify-between">
                  <span className="text-sm font-medium text-[#1f1f1f]">Quick settings</span>
                  <button
                    type="button"
                    onClick={() => setShowQuickSettings(false)}
                    className="rounded-full p-1 text-[#5f6368] hover:bg-[#f1f3f4]"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <div className="border-t border-[#eceff1] pt-3">
                  <div className="mb-2.5 flex items-center justify-between">
                    <span className="text-xs font-medium text-[#444746]">Theme</span>
                    <button
                      type="button"
                      onClick={() => {
                        setShowQuickSettings(false);
                        setShowThemePicker(true);
                      }}
                      className="text-xs font-medium text-[#0b57d0] hover:underline"
                    >
                      View all
                    </button>
                  </div>

                  <div className="grid grid-cols-4 gap-2">
                    {MAIL_THEMES.slice(0, 8).map((theme) => (
                      <ThemeTile
                        key={theme.id}
                        theme={theme}
                        compact
                        selected={themeId === theme.id}
                        onClick={() => handleSelectTheme(theme.id)}
                      />
                    ))}
                  </div>
                </div>

                <div className="mt-3 hidden border-t border-[#eceff1] pt-3 lg:block">
                  <div className="mb-2 text-xs font-medium text-[#444746]">Reading pane</div>
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() => setSplitPane(true)}
                      className={`rounded-xl border px-2.5 py-2 text-left font-medium transition ${
                        splitPane
                          ? 'border-[#0b57d0] bg-[#e8f0fe] text-[#0b57d0]'
                          : 'border-[#dadce0] text-[#444746] hover:bg-[#f8fafd]'
                      }`}
                    >
                      Split view
                    </button>
                    <button
                      type="button"
                      onClick={() => setSplitPane(false)}
                      className={`rounded-xl border px-2.5 py-2 text-left font-medium transition ${
                        !splitPane
                          ? 'border-[#0b57d0] bg-[#e8f0fe] text-[#0b57d0]'
                          : 'border-[#dadce0] text-[#444746] hover:bg-[#f8fafd]'
                      }`}
                    >
                      Full list
                    </button>
                  </div>
                </div>
              </div>
            </>
          )}

          {/* Profile Avatar Dropdown */}
          <button
            onClick={() => {
              setShowQuickSettings(false);
              setShowProfileMenu((v) => !v);
            }}
            className="ml-1 rounded-full p-0.5 ring-2 ring-transparent transition hover:ring-[#d3e3fd]"
            title={user.email}
          >
            <SenderAvatar name={user.name} email={user.email} size="sm" />
          </button>

          {showProfileMenu && (
            <>
              <div
                className="fixed inset-0 z-40"
                onClick={() => setShowProfileMenu(false)}
              />
              <div className="absolute right-0 top-12 z-50 w-[min(18rem,calc(100vw-1.5rem))] rounded-3xl border border-[#e0e3eb] bg-[#e9eef6] p-4 text-[#1f1f1f] shadow-xl">
                <div className="rounded-2xl bg-white p-4 text-center">
                  <div className="mx-auto flex justify-center">
                    <SenderAvatar name={user.name} email={user.email} size="lg" />
                  </div>
                  <div className="mt-2 font-medium text-[#1f1f1f]">Hi, {user.name}!</div>
                  <div className="truncate text-xs text-[#5f6368]">{user.email}</div>
                  {isSuperAdmin && (
                    <div className="mt-1.5 inline-flex items-center gap-1 rounded-full bg-[#e8f0fe] px-2.5 py-0.5 text-[10px] font-semibold text-[#0b57d0]">
                      <ShieldCheck className="h-3 w-3" /> Super Admin
                    </div>
                  )}
                  {user.role === 'admin' && (
                    <div className="mt-1.5 inline-flex items-center gap-1 rounded-full bg-[#e6f4ea] px-2.5 py-0.5 text-[10px] font-semibold text-[#137333]">
                      <ShieldCheck className="h-3 w-3" /> Admin
                    </div>
                  )}
                  {isAdmin && (
                    <button
                      onClick={() => {
                        setShowProfileMenu(false);
                        setShowDomains(true);
                      }}
                      className="mt-3 w-full rounded-full border border-[#747775] py-1.5 text-xs font-medium text-[#0b57d0] hover:bg-[#f0f4f9]"
                    >
                      Manage Mailboxes &amp; DNS
                    </button>
                  )}
                  {isSuperAdmin && (
                    <>
                      <button
                        onClick={() => {
                          setShowProfileMenu(false);
                          setShowAdmins(true);
                        }}
                        className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-full border border-[#0b57d0] py-1.5 text-xs font-medium text-[#0b57d0] hover:bg-[#f0f4f9]"
                      >
                        <ShieldCheck className="h-3.5 w-3.5" /> Manage Admins
                      </button>
                    </>
                  )}
                  {!isSuperAdmin && (
                    <button
                      onClick={() => {
                        setShowProfileMenu(false);
                        setShowChangePassword(true);
                      }}
                      className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-full border border-[#dadce0] py-1.5 text-xs font-medium text-[#444746] hover:bg-[#f8fafd]"
                    >
                      <Settings className="h-3.5 w-3.5" /> Settings (Change Password)
                    </button>
                  )}
                </div>
                <button
                  onClick={handleLogout}
                  className="mt-2 flex w-full items-center justify-center gap-2 rounded-full bg-white py-2.5 text-xs font-medium text-[#444746] hover:bg-[#f8fafd]"
                >
                  <LogOut className="h-4 w-4" /> Sign out
                </button>
              </div>
            </>
          )}
        </div>
      </header>

      {/* Mobile Search & Compose Bar */}
      <div className="flex items-center gap-2 px-3 pb-2 md:hidden">
        <div
          className={`flex flex-1 items-center rounded-full px-3.5 py-2 ${
            isDarkShell ? 'bg-white/20 text-white' : 'bg-[#eaf1fb] text-[#1f1f1f]'
          }`}
        >
          <Search className={`mr-2 h-4 w-4 ${isDarkShell ? 'text-white/80' : 'text-[#5f6368]'}`} />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search mail"
            className={`w-full bg-transparent text-xs outline-none ${
              isDarkShell ? 'text-white placeholder:text-white/75' : 'text-[#1f1f1f]'
            }`}
          />
        </div>
        <button
          onClick={() => {
            setComposeDraft(null);
            setShowCompose(true);
          }}
          className={`inline-flex shrink-0 items-center gap-1.5 rounded-2xl px-3.5 py-2 text-xs font-medium ${
            isDarkShell ? 'bg-white text-[#1f1f1f]' : 'bg-[#c2e7ff] text-[#001d35]'
          }`}
        >
          <Pencil className="h-3.5 w-3.5" /> Compose
        </button>
      </div>

      {/* Toast */}
      {toast && (
        <div className="fixed bottom-4 left-4 z-50 flex items-center gap-2 rounded-xl bg-[#202124] px-4 py-3 text-xs font-medium text-white shadow-lg">
          <CheckCircle2 className="h-4 w-4 text-[#81c995]" />
          {toast}
        </div>
      )}

      {/* Workspace Body */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden pb-2 sm:pr-4">
        {/* Mobile Drawer */}
        {mobileSidebarOpen && (
          <div
            className="fixed inset-0 z-40 bg-black/30 md:hidden"
            onClick={() => setMobileSidebarOpen(false)}
          >
            <aside
              style={activeTheme.backgroundStyle}
              className="h-full w-64 pt-2 shadow-xl"
              onClick={(e) => e.stopPropagation()}
            >
              {sidebarContent}
            </aside>
          </div>
        )}

        {/* Desktop Sidebar */}
        {sidebarOpen && (
          <aside className="hidden w-64 shrink-0 md:block">{sidebarContent}</aside>
        )}

        {/* Main White Gmail Container */}
        <div
          className={`mx-2 flex min-w-0 max-w-full flex-1 overflow-hidden rounded-2xl text-[#1f1f1f] shadow-sm ring-1 sm:mx-0 ${
            themeId !== 'default'
              ? 'bg-white/95 ring-black/10 backdrop-blur-sm'
              : 'bg-white ring-[#e0e3eb]'
          }`}
        >
          {/* Email List Pane (Left split pane on Desktop, Full screen on Mobile when no email selected) */}
          {(!selectedEmail || splitPane) && (
            <section
              className={`min-w-0 flex-col overflow-x-clip ${
                splitPane
                  ? selectedEmail
                    ? 'hidden w-full lg:flex lg:w-[380px] lg:shrink-0 lg:border-r lg:border-[#eceff1] xl:w-[420px]'
                    : 'flex flex-1 lg:w-[380px] lg:flex-none lg:shrink-0 lg:border-r lg:border-[#eceff1] xl:w-[420px]'
                  : 'flex flex-1'
              }`}
            >
              {/* Gmail Top Action Toolbar */}
              <div className="relative z-20 flex flex-wrap items-center justify-between gap-2 border-b border-[#eceff1] px-3 py-1.5 sm:px-4">
                <div className="flex items-center gap-1">
                  <div
                    className={`relative flex items-center rounded-md transition ${
                      showSelectMenu ? 'bg-[#e8eaed]' : 'hover:bg-[#f1f3f4]'
                    }`}
                  >
                    <label
                      className="flex cursor-pointer items-center py-1.5 pl-2 pr-1"
                      title={selectedIds.length > 0 ? 'Unselect all' : 'Select all'}
                    >
                      <input
                        ref={selectAllRef}
                        type="checkbox"
                        checked={allChecked}
                        onChange={toggleSelectAll}
                        className="h-4 w-4 cursor-pointer rounded border-[#747775] accent-[#0b57d0]"
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() => setShowSelectMenu((v) => !v)}
                      className="flex items-center py-2 pr-1.5 text-[#444746]"
                      title="Select options"
                      aria-label="Select options"
                    >
                      <ChevronDown className="h-3.5 w-3.5" />
                    </button>

                    {showSelectMenu && (
                      <>
                        <div
                          className="fixed inset-0 z-30"
                          onClick={() => setShowSelectMenu(false)}
                        />
                        <div className="absolute left-0 top-full z-40 mt-1 w-36 rounded-lg border border-[#e0e3eb] bg-white py-1.5 shadow-[0_4px_16px_rgba(0,0,0,0.16)]">
                          {[
                            ['all', 'All'],
                            ['none', 'None'],
                            ['read', 'Read'],
                            ['unread', 'Unread'],
                            ['starred', 'Starred'],
                            ['unstarred', 'Unstarred'],
                          ].map(([mode, label]) => (
                            <button
                              key={mode}
                              type="button"
                              onClick={() => selectEmailsByFilter(mode)}
                              className="flex w-full items-center px-4 py-1.5 text-left text-sm text-[#1f1f1f] transition hover:bg-[#f1f3f4]"
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                      </>
                    )}
                  </div>

                  <button
                    onClick={loadEmails}
                    className="ml-1 rounded-full p-2 text-[#444746] hover:bg-[#f1f3f4]"
                    title="Refresh"
                  >
                    <RefreshCw className={`h-4 w-4 ${loadingList ? 'animate-spin' : ''}`} />
                  </button>

                  {selectedIds.length > 0 && (
                    <>
                      <button
                        onClick={() =>
                          requestDeleteEmails(emails.filter((e) => selectedIds.includes(e._id)))
                        }
                        className="rounded-full p-2 text-[#444746] hover:bg-[#fce8e6] hover:text-[#c5221f]"
                        title="Delete selected"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                      <button
                        onClick={() => handleBulkRead(true)}
                        className="rounded-full p-2 text-[#444746] hover:bg-[#f1f3f4]"
                        title="Mark selected as read"
                      >
                        <MailCheck className="h-4 w-4" />
                      </button>
                      <button
                        onClick={() => handleBulkRead(false)}
                        className="rounded-full p-2 text-[#444746] hover:bg-[#f1f3f4]"
                        title="Mark selected as unread"
                      >
                        <MailOpen className="h-4 w-4" />
                      </button>
                    </>
                  )}
                </div>

                <div className="flex items-center gap-2 text-xs text-[#5f6368]">
                  {(mailboxFilter !== 'all' || domainFilter !== 'all') && (
                    <button
                      onClick={() => {
                        setMailboxFilter('all');
                        setDomainFilter('all');
                      }}
                      className="rounded-full bg-[#e8f0fe] px-2.5 py-0.5 text-[11px] font-medium text-[#0b57d0]"
                    >
                      {mailboxFilter !== 'all' ? mailboxFilter : `@${domainFilter}`} ×
                    </button>
                  )}
                  <span>
                    {emails.length > 0 ? `1–${emails.length} of ${emails.length}` : '0 messages'}
                  </span>
                  <button
                    onClick={() => setSplitPane((v) => !v)}
                    className="hidden rounded-full p-1.5 text-[#444746] hover:bg-[#f1f3f4] lg:inline-flex"
                    title={splitPane ? 'Switch to Full List view' : 'Switch to Split Pane view'}
                  >
                    {splitPane ? <List className="h-4 w-4" /> : <Columns2 className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              {/* Gmail Category Tabs (Primary vs Unread) */}
              <div className="flex border-b border-[#eceff1] text-sm">
                <button
                  onClick={() => setUnreadOnly(false)}
                  className={`relative flex items-center gap-2 px-6 py-3 font-medium transition ${
                    !unreadOnly ? 'text-[#0b57d0]' : 'text-[#444746] hover:bg-[#f8fafd]'
                  }`}
                >
                  <Inbox className="h-4 w-4" />
                  <span>Primary</span>
                  {!unreadOnly && (
                    <span className="absolute bottom-0 left-3 right-3 h-[3px] rounded-t-full bg-[#0b57d0]" />
                  )}
                </button>
                <button
                  onClick={() => setUnreadOnly(true)}
                  className={`relative flex items-center gap-2 px-6 py-3 font-medium transition ${
                    unreadOnly ? 'text-[#0b57d0]' : 'text-[#444746] hover:bg-[#f8fafd]'
                  }`}
                >
                  <MailOpen className="h-4 w-4" />
                  <span>Unread</span>
                  {stats.unreadInboxCount > 0 && (
                    <span className="rounded-full bg-[#e8f0fe] px-2 py-0.5 text-[11px] text-[#0b57d0]">
                      {stats.unreadInboxCount}
                    </span>
                  )}
                  {unreadOnly && (
                    <span className="absolute bottom-0 left-3 right-3 h-[3px] rounded-t-full bg-[#0b57d0]" />
                  )}
                </button>
              </div>

              {/* Gmail Email Rows */}
              <div className="min-w-0 flex-1 divide-y divide-[#eceff1] overflow-y-auto overflow-x-hidden">
                {emails.length === 0 ? (
                  <div className="flex h-full flex-col items-center justify-center p-8 text-center">
                    <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-[#eaf1fb] text-[#0b57d0]">
                      <Inbox className="h-7 w-7" />
                    </div>
                    <p className="text-base font-medium text-[#1f1f1f]">Your inbox is empty</p>
                    <p className="mt-1 max-w-sm text-xs text-[#5f6368]">
                      {isAdmin ? (
                        domainFilter !== 'all' || mailboxFilter !== 'all' ? (
                          <>
                            Showing mails filtered by{' '}
                            <strong>
                              {mailboxFilter !== 'all' ? mailboxFilter : `@${domainFilter}`}
                            </strong>
                            . Click <strong>Show All Mails</strong> to view all mailbox
                            emails.
                          </>
                        ) : (
                          <>
                            All incoming and outgoing emails across your domains and mailboxes
                            will appear here automatically.
                          </>
                        )
                      ) : (
                        <>
                          Emails sent to <strong>{user.mailboxAddress || user.email}</strong> will
                          appear here automatically.
                        </>
                      )}
                    </p>
                    <div className="mt-4 flex flex-wrap justify-center gap-2">
                      {isAdmin ? (
                        <>
                          {(domainFilter !== 'all' || mailboxFilter !== 'all') && (
                            <button
                              onClick={() => {
                                setDomainFilter('all');
                                setMailboxFilter('all');
                              }}
                              className="inline-flex items-center gap-1.5 rounded-full bg-[#0b57d0] px-4 py-2 text-xs font-medium text-white hover:bg-[#0842a0]"
                            >
                              Show All Mails
                            </button>
                          )}
                          <button
                            onClick={() => setShowDomains(true)}
                            className="inline-flex items-center gap-1.5 rounded-full border border-[#dadce0] px-4 py-2 text-xs font-medium text-[#444746] hover:bg-[#f1f3f4]"
                          >
                            <Globe className="h-3.5 w-3.5" /> Manage Mailboxes
                          </button>
                        </>
                      ) : (
                        <button
                          onClick={() => {
                            setComposeDraft(null);
                            setShowCompose(true);
                          }}
                          className="inline-flex items-center gap-1.5 rounded-full bg-[#c2e7ff] px-4 py-2 text-xs font-medium text-[#001d35] hover:bg-[#b2ddf9]"
                        >
                          <Pencil className="h-3.5 w-3.5" /> Compose Mail
                        </button>
                      )}
                    </div>
                  </div>
                ) : (
                  emails.map((item) => {
                    const isChecked = selectedIds.includes(item._id);
                    const isActive = selectedEmail?._id === item._id;
                    const senderLabel =
                      item.folder === 'drafts'
                        ? item.to?.length
                          ? `To: ${item.to.map((t) => t.address).join(', ')}`
                          : 'Draft'
                        : item.from?.name || item.from?.address || 'Unknown';
                    const checkboxEl = (
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => {}}
                        onClick={(e) => toggleRowSelection(item._id, e)}
                        className="h-4 w-4 shrink-0 cursor-pointer rounded border-[#747775] accent-[#0b57d0]"
                      />
                    );
                    const starEl = (
                      <button
                        onClick={(e) => handleToggleStar(item, e)}
                        className={`shrink-0 rounded-full p-1 hover:bg-[#e1e5ea] ${
                          item.isStarred ? 'text-[#f29900]' : 'text-[#9aa0a6]'
                        }`}
                        title="Star"
                      >
                        <Star
                          className="h-4 w-4"
                          fill={item.isStarred ? 'currentColor' : 'none'}
                        />
                      </button>
                    );
                    const quickActionsEl = (
                      <div className="hidden items-center gap-0.5 group-hover:flex">
                        <button
                          onClick={(e) => handleQuickReadToggle(item, e)}
                          className="rounded-full p-1.5 text-[#444746] hover:bg-[#e1e5ea]"
                          title={item.isRead ? 'Mark as unread' : 'Mark as read'}
                        >
                          {item.isRead ? (
                            <MailOpen className="h-3.5 w-3.5" />
                          ) : (
                            <MailCheck className="h-3.5 w-3.5" />
                          )}
                        </button>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            requestDeleteEmails(item);
                          }}
                          className="rounded-full p-1.5 text-[#444746] hover:bg-[#fce8e6] hover:text-[#c5221f]"
                          title="Delete"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    );

                    return (
                      <div
                        key={item._id}
                        onClick={() => handleSelectEmail(item)}
                        className={`group min-w-0 cursor-pointer overflow-hidden px-3 py-2.5 transition sm:px-4 ${
                          isChecked || isActive
                            ? 'bg-[#c2dbff]/45'
                            : item.isRead
                              ? 'bg-[#f2f6fc] hover:shadow-[inset_0_-1px_0_#dadce0]'
                              : 'bg-white hover:shadow-[inset_0_-1px_0_#dadce0]'
                        }`}
                      >
                        {/* Desktop Split-Pane Stacked Row (Gmail Right-of-Inbox style) */}
                        {splitPane && (
                          <div className="hidden items-start gap-2.5 lg:flex">
                            <div className="pt-0.5">{checkboxEl}</div>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center justify-between gap-2">
                                <span
                                  className={`truncate text-[13px] ${
                                    item.isRead
                                      ? 'font-normal text-[#444746]'
                                      : 'font-semibold text-[#1f1f1f]'
                                  }`}
                                >
                                  {senderLabel}
                                </span>
                                <div className="flex shrink-0 items-center gap-1">
                                  {quickActionsEl}
                                  <span
                                    className={`text-[11px] group-hover:hidden ${
                                      item.isRead
                                        ? 'font-normal text-[#5f6368]'
                                        : 'font-semibold text-[#1f1f1f]'
                                    }`}
                                  >
                                    {formatShortDate(item.date)}
                                  </span>
                                </div>
                              </div>

                              <div className="mt-0.5 flex items-center justify-between gap-2">
                                <span
                                  className={`truncate text-[13px] ${
                                    item.isRead
                                      ? 'font-normal text-[#444746]'
                                      : 'font-semibold text-[#1f1f1f]'
                                  }`}
                                >
                                  {item.subject || '(no subject)'}
                                </span>
                                {starEl}
                              </div>

                              <div className="mt-0.5 flex items-center gap-1.5">
                                <span className="min-w-0 flex-1 truncate text-xs text-[#5f6368]">
                                  {item.snippet || 'No preview available'}
                                </span>
                                {item.hasAttachments && (
                                  <Paperclip className="h-3 w-3 shrink-0 text-[#5f6368]" />
                                )}
                                <DeliveryBadge status={item.deliveryStatus} />
                                <DomainBadge domain={item.domain || 'local.test'} size="xs" />
                              </div>
                            </div>
                          </div>
                        )}

                        {/* Classic Row (Always on Mobile, and on Desktop when Full List mode is toggled) */}
                        <div
                          className={`flex items-center gap-2.5 ${
                            splitPane ? 'lg:hidden' : ''
                          }`}
                        >
                          {checkboxEl}
                          {starEl}

                          <div
                            className={`w-32 shrink-0 truncate text-sm sm:w-44 ${
                              item.isRead
                                ? 'font-normal text-[#444746]'
                                : 'font-semibold text-[#1f1f1f]'
                            }`}
                          >
                            {senderLabel}
                          </div>

                          <div className="flex min-w-0 flex-1 items-center gap-2">
                            <span className="hidden shrink-0 sm:inline-flex">
                              <DomainBadge domain={item.domain || 'local.test'} size="xs" />
                            </span>
                            <span
                              className={`truncate text-sm ${
                                item.isRead
                                  ? 'font-normal text-[#444746]'
                                  : 'font-semibold text-[#1f1f1f]'
                              }`}
                            >
                              {item.subject || '(no subject)'}
                            </span>
                            <span className="hidden truncate text-xs text-[#5f6368] sm:inline">
                              — {item.snippet}
                            </span>
                          </div>

                          <div className="flex shrink-0 items-center gap-1.5">
                            {item.hasAttachments && (
                              <Paperclip className="h-3.5 w-3.5 text-[#5f6368]" />
                            )}
                            <DeliveryBadge status={item.deliveryStatus} />
                            <span className="hidden rounded bg-[#f1f3f4] px-1.5 py-0.5 text-[10px] text-[#5f6368] xl:inline-block">
                              {item.mailboxAddress}
                            </span>

                            {quickActionsEl}

                            <span
                              className={`w-16 text-right text-xs group-hover:hidden ${
                                item.isRead
                                  ? 'font-normal text-[#5f6368]'
                                  : 'font-semibold text-[#1f1f1f]'
                              }`}
                            >
                              {formatShortDate(item.date)}
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </section>
          )}

          {/* Email Thread Reader Pane */}
          {selectedEmail ? (
            <main className="min-w-0 flex-1 overflow-x-hidden">{threadView}</main>
          ) : (
            splitPane && (
              <main className="hidden flex-1 flex-col items-center justify-center bg-white p-8 text-center lg:flex">
                <Mail className="mb-3 h-12 w-12 text-[#dadce0]" />
                <p className="text-sm font-medium text-[#444746]">Select an email to read</p>
              </main>
            )
          )}
        </div>
      </div>

      {/* Modals */}
      <div className="text-[#1f1f1f]">
      {isAdmin && showDomains && (
        <DomainManagerModal
          isOpen={showDomains}
          onClose={() => setShowDomains(false)}
          domains={domains}
          mailboxes={mailboxes}
          onChanged={async () => {
            await loadDomains();
            setMailboxFilter('all');
            setSelectedEmail(null);
            await loadEmails();
            showToast('Domains & mailboxes updated');
          }}
        />
      )}

      {isSuperAdmin && showAdmins && (
        <AdminManagerModal
          isOpen={showAdmins}
          onClose={() => setShowAdmins(false)}
          onChanged={() => {
            showToast('Admin accounts updated');
          }}
        />
      )}

      {showCompose && (
        <ComposeModal
          isOpen={showCompose}
          onClose={() => setShowCompose(false)}
          mailboxes={allSidebarMailboxes}
          domains={domains}
          initialDraft={composeDraft}
          onOpenDomains={
            isAdmin
              ? () => {
                  setShowCompose(false);
                  setShowDomains(true);
                }
              : undefined
          }
          onSent={() => {
            showToast('Message sent');
            loadEmails();
          }}
          onDraftSaved={() => {
            loadEmails();
          }}
          onDraftDiscarded={() => {
            showToast('Draft discarded');
            loadEmails();
          }}
        />
      )}

      {(Boolean(user?.mustChangePassword) || showChangePassword) && (
        <ChangePasswordModal
          isOpen={Boolean(user?.mustChangePassword) || showChangePassword}
          onClose={() => setShowChangePassword(false)}
          userEmail={user.email}
          forced={Boolean(user?.mustChangePassword)}
          requireCurrentPassword={!user?.mustChangePassword}
          onSuccess={(updatedUser) => {
            if (updatedUser) {
              setUser(updatedUser);
            } else {
              setUser((prev) => (prev ? { ...prev, mustChangePassword: false } : prev));
            }
            showToast('Password updated');
          }}
        />
      )}

      {Boolean(confirmState) && (
        <ConfirmModal
          isOpen={Boolean(confirmState)}
          title={confirmState?.title}
          message={confirmState?.message}
          confirmLabel={confirmState?.confirmLabel}
          loading={confirmLoading}
          onConfirm={handleConfirmDelete}
          onCancel={() => setConfirmState(null)}
        />
      )}

      {showThemePicker && (
        <ThemePickerModal
          isOpen={showThemePicker}
          onClose={() => setShowThemePicker(false)}
          activeThemeId={themeId}
          customImageDataUrl={customThemeImage}
          onSelectTheme={handleSelectTheme}
          onUploadCustomImage={handleUploadCustomTheme}
        />
      )}
      </div>
    </div>
  );
}
