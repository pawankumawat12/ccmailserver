'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import {
  X,
  Minus,
  Maximize2,
  Minimize2,
  Paperclip,
  Image as ImageIcon,
  Link2,
  Smile,
  Trash2,
  Bold,
  Italic,
  Underline,
  Strikethrough,
  List,
  ListOrdered,
  AlignLeft,
  AlignCenter,
  AlignRight,
  Quote,
  RemoveFormatting,
  IndentIncrease,
  IndentDecrease,
  FileText,
  File as FileIcon,
  AlertCircle,
  Loader2,
  Baseline,
} from 'lucide-react';
import { mailApi, fetchAttachmentDataUrl } from '@/lib/api';
import { RecipientInput } from '@/components/RecipientInput';

const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MB
const MAX_TOTAL_BYTES = 20 * 1024 * 1024; // 20 MB
const MAX_FILES = 10;
const INLINE_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
const BLOCKED_EXTENSIONS = new Set([
  '.exe',
  '.bat',
  '.cmd',
  '.com',
  '.msi',
  '.scr',
  '.pif',
  '.vbs',
  '.vbe',
  '.js',
  '.jse',
  '.jar',
  '.ps1',
  '.sh',
  '.hta',
  '.cpl',
]);

const QUICK_EMOJIS = [
  '😀', '😊', '😂', '🥰', '😎', '🙏', '👍', '👏',
  '🎉', '🔥', '✅', '❤️', '💯', '🚀', '✨', '📌',
  '📅', '📎', '📞', '📧', '🤝', '💡', '⚠️', '❗',
];

const TEXT_COLORS = [
  '#1f1f1f', '#5f6368', '#c5221f', '#e37400',
  '#137333', '#0b57d0', '#7627bb', '#b80672',
];

function formatBytes(bytes = 0) {
  const num = Number(bytes) || 0;
  if (num < 1024) return `${num} B`;
  if (num < 1024 * 1024) return `${(num / 1024).toFixed(1)} KB`;
  return `${(num / (1024 * 1024)).toFixed(2)} MB`;
}

function getFileExtension(name = '') {
  const idx = String(name).lastIndexOf('.');
  return idx >= 0 ? String(name).slice(idx).toLowerCase() : '';
}

function readFileAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const comma = result.indexOf(',');
      resolve({
        dataUrl: result,
        base64: comma >= 0 ? result.slice(comma + 1) : result,
      });
    };
    reader.onerror = () => reject(new Error(`Could not read file "${file.name}".`));
    reader.readAsDataURL(file);
  });
}

function escapeHtml(text = '') {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function normalizeUrl(raw = '') {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  if (/^(https?:\/\/|mailto:)/i.test(trimmed)) return trimmed;
  if (/^[^\s]+\.[^\s]+/.test(trimmed)) return `https://${trimmed}`;
  return '';
}

function makeCid(name = 'img') {
  const base = String(name || 'img')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 12) || 'img';
  const rand = Math.random().toString(36).slice(2, 10);
  return `inline-${base}-${Date.now()}-${rand}`;
}

export function ComposeModal({
  isOpen,
  onClose,
  mailboxes = [],
  domains = [],
  initialDraft = null,
  onOpenDomains,
  onSent,
  onDraftSaved,
  onDraftDiscarded,
}) {
  const [fromAddress, setFromAddress] = useState('');
  const [to, setTo] = useState('');
  const [cc, setCc] = useState('');
  const [showCc, setShowCc] = useState(false);
  const [subject, setSubject] = useState('');
  const [bodyHtml, setBodyHtml] = useState('');
  const [bodyText, setBodyText] = useState('');

  // Attachments: savedAttachments (already stored on draft) + pendingAttachments (new files to upload)
  const [savedAttachments, setSavedAttachments] = useState([]);
  const [pendingAttachments, setPendingAttachments] = useState([]);
  const [draggingOver, setDraggingOver] = useState(false);

  // Toolbar UI state
  const [showFormatBar, setShowFormatBar] = useState(false);
  const [showColorMenu, setShowColorMenu] = useState(false);
  const [showEmojiMenu, setShowEmojiMenu] = useState(false);
  const [showLinkPopover, setShowLinkPopover] = useState(false);
  const [linkUrl, setLinkUrl] = useState('');
  const [linkText, setLinkText] = useState('');

  const [minimized, setMinimized] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const [draftStatus, setDraftStatus] = useState(''); // '' | 'saving' | 'saved'
  const [error, setError] = useState('');

  const toInputRef = useRef(null);
  const ccInputRef = useRef(null);
  const editorRef = useRef(null);
  const fileInputRef = useRef(null);
  const imageInputRef = useRef(null);
  const savedRangeRef = useRef(null);
  const inlinePreviewMapRef = useRef(new Map()); // cid -> dataUrl

  const draftIdRef = useRef('');
  const lastSavedSigRef = useRef('');
  const autoSaveTimerRef = useRef(null);
  const skipAutoSaveRef = useRef(false);
  const editorSeededRef = useRef(false);

  const serializeHtmlForTransport = useCallback((rawHtml = '') => {
    if (!rawHtml) return '';
    if (typeof DOMParser === 'undefined') return rawHtml;
    const parser = new DOMParser();
    const doc = parser.parseFromString(rawHtml, 'text/html');
    doc.querySelectorAll('img').forEach((img) => {
      const cid = img.getAttribute('data-cid');
      if (cid) {
        img.setAttribute('src', `cid:${cid}`);
        img.removeAttribute('data-cid');
      }
      img.setAttribute('style', 'max-width:100%;height:auto;border-radius:8px;');
    });
    return doc.body.innerHTML;
  }, []);

  const syncEditorContent = useCallback(() => {
    const el = editorRef.current;
    if (!el) return;
    const rawHtml = el.innerHTML;
    const plain = (el.innerText || '').replace(/\u00a0/g, ' ');
    setBodyHtml(rawHtml);
    setBodyText(plain);
  }, []);

  useEffect(() => {
    clearTimeout(autoSaveTimerRef.current);
    if (!isOpen) return;

    const requestedFrom = initialDraft?.fromAddress || '';
    const hasMatch = mailboxes.some((m) => m.address === requestedFrom);
    const resolvedFrom = hasMatch ? requestedFrom : mailboxes[0]?.address || '';
    const initTo = initialDraft?.to || '';
    const initCc = initialDraft?.cc || '';
    const initSubject = initialDraft?.subject || '';
    const initText = initialDraft?.text || '';
    const initHtml =
      initialDraft?.html ||
      (initText ? `<p>${escapeHtml(initText).replace(/\n/g, '<br/>')}</p>` : '');
    const initSavedAtts = Array.isArray(initialDraft?.attachments)
      ? initialDraft.attachments
      : [];

    setFromAddress(resolvedFrom);
    setTo(initTo);
    setCc(initCc);
    setShowCc(Boolean(initCc));
    setSubject(initSubject);
    setBodyHtml(initHtml);
    setBodyText(initText);
    setSavedAttachments(initSavedAtts);
    setPendingAttachments([]);
    setShowColorMenu(false);
    setShowEmojiMenu(false);
    setShowLinkPopover(false);
    setLinkUrl('');
    setLinkText('');
    setMinimized(false);
    setError('');
    inlinePreviewMapRef.current.clear();
    editorSeededRef.current = false;

    draftIdRef.current = initialDraft?.id || '';
    setDraftStatus(initialDraft?.id ? 'saved' : '');
    lastSavedSigRef.current = JSON.stringify({
      fromAddress: resolvedFrom,
      to: initTo,
      cc: initCc,
      subject: initSubject,
      text: initText,
      html: serializeHtmlForTransport(initHtml),
      savedIds: initSavedAtts.map((a) => String(a._id)),
      pendingCount: 0,
    });
    skipAutoSaveRef.current = false;

    // Seed editor DOM once mounted + hydrate any draft cid inline images
    setTimeout(async () => {
      if (!editorRef.current) return;
      let hydratedHtml = initHtml;
      if (initialDraft?.id && initSavedAtts.some((a) => a.isInline && a.cid)) {
        const inlineAtts = initSavedAtts.filter((a) => a.isInline && a.cid);
        const results = await Promise.all(
          inlineAtts.map(async (att) => ({
            cid: att.cid,
            url: await fetchAttachmentDataUrl(initialDraft.id, att._id),
          }))
        );
        for (const item of results) {
          if (item.url) {
            inlinePreviewMapRef.current.set(item.cid, item.url);
            const escapedCid = item.cid.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            hydratedHtml = hydratedHtml.replace(
              new RegExp(`src=["']cid:${escapedCid}["']`, 'gi'),
              `src="${item.url}" data-cid="${item.cid}"`
            );
          }
        }
      }
      if (editorRef.current && !editorSeededRef.current) {
        editorRef.current.innerHTML = hydratedHtml;
        editorSeededRef.current = true;
      }
    }, 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, initialDraft]);

  useEffect(() => {
    if (!isOpen || fromAddress || mailboxes.length === 0) return;
    const requestedFrom = initialDraft?.fromAddress || '';
    const hasMatch = mailboxes.some((m) => m.address === requestedFrom);
    setFromAddress(hasMatch ? requestedFrom : mailboxes[0]?.address || '');
  }, [isOpen, fromAddress, mailboxes, initialDraft]);

  const persistDraftNow = useCallback(
    async ({ overrideTo, overrideCc } = {}) => {
      if (skipAutoSaveRef.current || !fromAddress) return null;
      const finalTo = overrideTo !== undefined ? overrideTo : to;
      const finalCc = overrideCc !== undefined ? overrideCc : cc;
      const transportHtml = serializeHtmlForTransport(bodyHtml);
      const hasContent = Boolean(
        finalTo.trim() ||
          finalCc.trim() ||
          subject.trim() ||
          bodyText.trim() ||
          transportHtml.trim() ||
          savedAttachments.length > 0 ||
          pendingAttachments.length > 0
      );
      if (!hasContent) return null;

      const sig = JSON.stringify({
        fromAddress,
        to: finalTo,
        cc: finalCc,
        subject,
        text: bodyText,
        html: transportHtml,
        savedIds: savedAttachments.map((a) => String(a._id)),
        pendingCount: pendingAttachments.length,
      });
      if (sig === lastSavedSigRef.current && draftIdRef.current) {
        return draftIdRef.current;
      }

      const referencedCids = new Set();
      for (const m of transportHtml.matchAll(/src=["']cid:([^"']+)["']/gi)) {
        referencedCids.add(m[1]);
      }
      const keepDraftAttachments = savedAttachments.filter(
        (a) => !a.isInline || referencedCids.has(a.cid)
      );
      const sendPendingAttachments = pendingAttachments.filter(
        (p) => !p.isInline || referencedCids.has(p.cid)
      );

      setDraftStatus('saving');
      try {
        const res = await mailApi.saveDraft({
          draftId: draftIdRef.current || undefined,
          fromAddress,
          to: finalTo,
          cc: finalCc,
          subject,
          text: bodyText,
          html: transportHtml,
          inReplyTo: initialDraft?.inReplyTo || '',
          keepAttachmentIds: keepDraftAttachments.map((a) => String(a._id)),
          attachments: sendPendingAttachments.map((p) => ({
            filename: p.filename,
            contentType: p.contentType,
            contentBase64: p.contentBase64,
            isInline: Boolean(p.isInline),
            cid: p.cid || '',
          })),
        });
        if (skipAutoSaveRef.current) return null;
        if (res?.draft?._id) {
          draftIdRef.current = res.draft._id;
          const nextSaved = Array.isArray(res.draft.attachments) ? res.draft.attachments : [];
          setSavedAttachments(nextSaved);
          setPendingAttachments([]);
          lastSavedSigRef.current = JSON.stringify({
            fromAddress,
            to: finalTo,
            cc: finalCc,
            subject,
            text: bodyText,
            html: transportHtml,
            savedIds: nextSaved.map((a) => String(a._id)),
            pendingCount: 0,
          });
          setDraftStatus('saved');
          onDraftSaved?.(res.draft);
          return res.draft._id;
        }
      } catch (err) {
        setDraftStatus('');
        setError(err.message || 'Could not auto-save draft.');
      }
      return null;
    },
    [
      fromAddress,
      to,
      cc,
      subject,
      bodyText,
      bodyHtml,
      savedAttachments,
      pendingAttachments,
      initialDraft?.inReplyTo,
      onDraftSaved,
      serializeHtmlForTransport,
    ]
  );

  // Debounced draft auto-save
  useEffect(() => {
    if (!isOpen || skipAutoSaveRef.current || !fromAddress) return undefined;
    const hasContent = Boolean(
      to.trim() ||
        cc.trim() ||
        subject.trim() ||
        bodyText.trim() ||
        savedAttachments.length > 0 ||
        pendingAttachments.length > 0
    );
    if (!hasContent) return undefined;

    const sig = JSON.stringify({
      fromAddress,
      to,
      cc,
      subject,
      text: bodyText,
      html: serializeHtmlForTransport(bodyHtml),
      savedIds: savedAttachments.map((a) => String(a._id)),
      pendingCount: pendingAttachments.length,
    });
    if (sig === lastSavedSigRef.current) return undefined;

    clearTimeout(autoSaveTimerRef.current);
    autoSaveTimerRef.current = setTimeout(() => {
      persistDraftNow();
    }, 1500);

    return () => clearTimeout(autoSaveTimerRef.current);
  }, [
    isOpen,
    fromAddress,
    to,
    cc,
    subject,
    bodyText,
    bodyHtml,
    savedAttachments,
    pendingAttachments,
    persistDraftNow,
    serializeHtmlForTransport,
  ]);

  if (!isOpen) return null;

  const totalCount = savedAttachments.length + pendingAttachments.length;
  const totalBytes =
    savedAttachments.reduce((sum, a) => sum + (Number(a.size) || 0), 0) +
    pendingAttachments.reduce((sum, a) => sum + (Number(a.size) || 0), 0);

  const visibleFileAttachments = [
    ...savedAttachments.filter((a) => !a.isInline).map((a) => ({ ...a, source: 'saved' })),
    ...pendingAttachments.filter((a) => !a.isInline).map((a) => ({ ...a, source: 'pending' })),
  ];

  function saveSelection() {
    const sel = window.getSelection?.();
    if (sel && sel.rangeCount > 0 && editorRef.current?.contains(sel.anchorNode)) {
      savedRangeRef.current = sel.getRangeAt(0).cloneRange();
    }
  }

  function restoreSelection() {
    const el = editorRef.current;
    if (!el) return;
    el.focus();
    const sel = window.getSelection?.();
    if (savedRangeRef.current && sel) {
      sel.removeAllRanges();
      sel.addRange(savedRangeRef.current);
    }
  }

  function execFormat(command, value = null) {
    restoreSelection();
    try {
      document.execCommand(command, false, value);
    } catch {
      // ignore unsupported command
    }
    syncEditorContent();
    saveSelection();
  }

  function insertHtmlAtCursor(htmlSnippet) {
    restoreSelection();
    const ok = document.execCommand('insertHTML', false, htmlSnippet);
    if (!ok && editorRef.current) {
      editorRef.current.innerHTML += htmlSnippet;
    }
    syncEditorContent();
    saveSelection();
  }

  async function processFiles(fileList, { asInline = false } = {}) {
    setError('');
    const files = Array.from(fileList || []);
    if (!files.length) return;

    let count = totalCount;
    let runningBytes = totalBytes;
    const additions = [];
    const errors = [];

    for (const file of files) {
      if (count >= MAX_FILES) {
        errors.push(`Maximum ${MAX_FILES} attachments allowed per email.`);
        break;
      }
      if (file.size === 0) {
        errors.push(`"${file.name}" is empty.`);
        continue;
      }
      const ext = getFileExtension(file.name);
      if (BLOCKED_EXTENSIONS.has(ext)) {
        errors.push(`"${file.name}" is blocked for security reasons.`);
        continue;
      }
      if (
        asInline &&
        !INLINE_IMAGE_TYPES.has(file.type) &&
        !['.png', '.jpg', '.jpeg', '.gif', '.webp'].includes(ext)
      ) {
        errors.push(`"${file.name}" must be PNG, JPEG, GIF, or WebP.`);
        continue;
      }
      if (file.size > MAX_FILE_BYTES) {
        errors.push(`"${file.name}" exceeds the ${formatBytes(MAX_FILE_BYTES)} per-file limit.`);
        continue;
      }
      if (runningBytes + file.size > MAX_TOTAL_BYTES) {
        errors.push(`Total attachments exceed the ${formatBytes(MAX_TOTAL_BYTES)} limit.`);
        break;
      }

      try {
        const { dataUrl, base64 } = await readFileAsBase64(file);
        const cid = asInline ? makeCid(file.name) : '';
        additions.push({
          tempId: `tmp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          filename: file.name,
          contentType: file.type || 'application/octet-stream',
          size: file.size,
          contentBase64: base64,
          previewUrl: file.type.startsWith('image/') ? dataUrl : '',
          isInline: asInline,
          cid,
        });
        if (asInline && cid) {
          inlinePreviewMapRef.current.set(cid, dataUrl);
          insertHtmlAtCursor(
            `<img src="${dataUrl}" data-cid="${cid}" alt="${escapeHtml(
              file.name
            )}" style="max-width:100%;height:auto;border-radius:8px;margin:6px 0;" />`
          );
        }
        count += 1;
        runningBytes += file.size;
      } catch (err) {
        errors.push(err.message || `Failed to attach "${file.name}".`);
      }
    }

    if (additions.length > 0) {
      setPendingAttachments((prev) => [...prev, ...additions]);
    }
    if (errors.length > 0) {
      setError(errors.join(' '));
    }
  }

  function removeAttachment(item) {
    if (item.source === 'saved') {
      setSavedAttachments((prev) => prev.filter((a) => String(a._id) !== String(item._id)));
    } else {
      setPendingAttachments((prev) => prev.filter((a) => a.tempId !== item.tempId));
    }
  }

  function handleInsertLink(e) {
    e.preventDefault();
    const safeUrl = normalizeUrl(linkUrl);
    if (!safeUrl) {
      setError('Please enter a valid URL (e.g. https://example.com).');
      return;
    }
    const label = escapeHtml(linkText.trim() || safeUrl);
    insertHtmlAtCursor(
      `<a href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer" style="color:#0b57d0;text-decoration:underline;">${label}</a>`
    );
    setLinkUrl('');
    setLinkText('');
    setShowLinkPopover(false);
    setError('');
  }

  async function handleClose() {
    clearTimeout(autoSaveTimerRef.current);
    const pendingTo = toInputRef.current?.commitPending() ?? to;
    const pendingCc = ccInputRef.current?.commitPending() ?? cc;
    await persistDraftNow({ overrideTo: pendingTo, overrideCc: pendingCc });
    onClose();
  }

  async function handleDiscard() {
    clearTimeout(autoSaveTimerRef.current);
    skipAutoSaveRef.current = true;
    const existingId = draftIdRef.current;
    if (existingId) {
      setDiscarding(true);
      try {
        await mailApi.remove(existingId);
        onDraftDiscarded?.(existingId);
      } catch {
        // ignore delete failure on discard
      } finally {
        setDiscarding(false);
      }
    }
    onClose();
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (!fromAddress) {
      setError('Please create a unique mailbox first before sending.');
      return;
    }
    const finalTo = (toInputRef.current?.commitPending() ?? to).trim();
    const finalCc = (ccInputRef.current?.commitPending() ?? cc).trim();
    if (!finalTo) {
      setError('Please add at least one recipient.');
      toInputRef.current?.focus();
      return;
    }
    if (!subject.trim()) {
      setError('Please enter a subject.');
      return;
    }

    const currentHtml = editorRef.current ? editorRef.current.innerHTML : bodyHtml;
    const currentText = editorRef.current
      ? (editorRef.current.innerText || '').replace(/\u00a0/g, ' ').trim()
      : bodyText.trim();
    const transportHtml = serializeHtmlForTransport(currentHtml);

    const hasInlineImg = /<img\b/i.test(transportHtml);
    if (!currentText && !hasInlineImg && visibleFileAttachments.length === 0) {
      setError('Please write a message or attach a file before sending.');
      editorRef.current?.focus();
      return;
    }

    // Filter out orphaned inline images if the user deleted them from the editor DOM
    const referencedCids = new Set();
    const cidMatches = transportHtml.matchAll(/src=["']cid:([^"']+)["']/gi);
    for (const m of cidMatches) referencedCids.add(m[1]);

    const keepIds = savedAttachments
      .filter((a) => !a.isInline || referencedCids.has(a.cid))
      .map((a) => String(a._id));
    const finalPending = pendingAttachments.filter(
      (p) => !p.isInline || referencedCids.has(p.cid)
    );

    clearTimeout(autoSaveTimerRef.current);
    skipAutoSaveRef.current = true;
    setLoading(true);
    setError('');
    try {
      const res = await mailApi.send({
        draftId: draftIdRef.current || undefined,
        fromAddress,
        to: finalTo,
        cc: finalCc,
        subject: subject.trim(),
        text: currentText,
        html: transportHtml,
        inReplyTo: initialDraft?.inReplyTo || '',
        keepAttachmentIds: keepIds,
        attachments: finalPending.map((p) => ({
          filename: p.filename,
          contentType: p.contentType,
          contentBase64: p.contentBase64,
          isInline: Boolean(p.isInline),
          cid: p.cid || '',
        })),
      });
      onSent?.(res.email);
      onClose();
    } catch (err) {
      skipAutoSaveRef.current = false;
      setError(err.message || 'Failed to send email.');
    } finally {
      setLoading(false);
    }
  }

  const containerClasses = expanded
    ? 'fixed inset-2 z-50 mx-auto max-w-4xl rounded-2xl sm:inset-4'
    : 'fixed inset-0 z-50 sm:inset-auto sm:bottom-0 sm:right-6 sm:w-[600px] sm:rounded-t-2xl';

  return (
    <div
      className={`flex flex-col overflow-hidden border border-[#d3dbe5] bg-white shadow-[0_8px_30px_rgb(0,0,0,0.18)] ${
        minimized
          ? 'fixed bottom-0 right-4 z-50 w-72 rounded-t-xl sm:right-6'
          : `${containerClasses} max-h-[100dvh] sm:max-h-[88dvh]`
      }`}
    >
      {/* Header */}
      <div
        onClick={() => minimized && setMinimized(false)}
        className="flex shrink-0 cursor-pointer items-center justify-between bg-[#f2f6fc] px-4 py-2.5 text-[#1f1f1f]"
      >
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate text-sm font-medium">
            {initialDraft?.inReplyTo ? 'Reply Message' : 'New Message'}
          </span>
          {draftStatus === 'saving' && (
            <span className="shrink-0 text-[11px] text-[#5f6368]">Saving...</span>
          )}
          {draftStatus === 'saved' && (
            <span className="shrink-0 text-[11px] text-[#5f6368]">Draft saved</span>
          )}
        </div>
        <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            onClick={() => {
              setMinimized((v) => !v);
              setExpanded(false);
            }}
            className="rounded p-1 text-[#444746] hover:bg-[#e1e5ea]"
            title={minimized ? 'Restore' : 'Minimize'}
          >
            <Minus className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              setExpanded((v) => !v);
              setMinimized(false);
            }}
            className="hidden rounded p-1 text-[#444746] hover:bg-[#e1e5ea] sm:inline-flex"
            title={expanded ? 'Exit full screen' : 'Full screen'}
          >
            {expanded ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
          </button>
          <button
            type="button"
            onClick={handleClose}
            className="rounded p-1 text-[#444746] hover:bg-[#e1e5ea]"
            title="Save & Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {!minimized && (
        <form
          onSubmit={handleSubmit}
          onDragOver={(e) => {
            e.preventDefault();
            setDraggingOver(true);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget)) setDraggingOver(false);
          }}
          onDrop={(e) => {
            e.preventDefault();
            setDraggingOver(false);
            if (e.dataTransfer?.files?.length) {
              processFiles(e.dataTransfer.files, { asInline: false });
            }
          }}
          className="relative flex min-h-0 flex-1 flex-col bg-white"
        >
          {draggingOver && (
            <div className="pointer-events-none absolute inset-2 z-30 flex items-center justify-center rounded-2xl border-2 border-dashed border-[#0b57d0] bg-[#e8f0fe]/85 text-sm font-medium text-[#0b57d0]">
              Drop files here to attach
            </div>
          )}

          {/* Header fields */}
          <div className="shrink-0 divide-y divide-[#eceff1] px-4 text-sm">
            {/* From */}
            <div className="flex items-center gap-2 py-2">
              <span className="w-12 shrink-0 text-xs text-[#5f6368]">From</span>
              {mailboxes.length > 0 ? (
                <select
                  value={fromAddress}
                  onChange={(e) => setFromAddress(e.target.value)}
                  className="min-w-0 flex-1 bg-transparent text-sm text-[#1f1f1f] outline-none"
                >
                  {mailboxes.map((mb) => (
                    <option key={mb.id} value={mb.address}>
                      {mb.displayName ? `${mb.displayName} <${mb.address}>` : mb.address}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="flex-1 text-xs text-[#b3261e]">No mailbox created yet.</span>
              )}
              {onOpenDomains && (
                <button
                  type="button"
                  onClick={onOpenDomains}
                  className="shrink-0 text-xs font-medium text-[#0b57d0] hover:underline"
                >
                  + Mailbox
                </button>
              )}
            </div>

            {/* To */}
            <div className="flex items-start gap-2 py-2">
              <span className="w-12 shrink-0 pt-1.5 text-xs text-[#5f6368]">To</span>
              <RecipientInput
                key={`to-${initialDraft?.id || 'new'}`}
                ref={toInputRef}
                value={to}
                onChange={setTo}
                knownMailboxes={mailboxes}
                ariaLabel="To recipients"
                placeholder={`recipient@${domains[0]?.domain || 'closedcircuit.in'}`}
              />
              {!showCc && (
                <button
                  type="button"
                  onClick={() => setShowCc(true)}
                  className="shrink-0 pt-1.5 text-xs text-[#5f6368] hover:text-[#1f1f1f]"
                >
                  Cc
                </button>
              )}
            </div>

            {/* Cc */}
            {showCc && (
              <div className="flex items-start gap-2 py-2">
                <span className="w-12 shrink-0 pt-1.5 text-xs text-[#5f6368]">Cc</span>
                <RecipientInput
                  key={`cc-${initialDraft?.id || 'new'}`}
                  ref={ccInputRef}
                  value={cc}
                  onChange={setCc}
                  knownMailboxes={mailboxes}
                  ariaLabel="Cc recipients"
                  placeholder="cc@example.com"
                  autoFocus={!cc}
                />
              </div>
            )}

            {/* Subject */}
            <div className="flex items-center gap-2 py-2">
              <input
                type="text"
                required
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="Subject"
                className="w-full bg-transparent text-sm font-medium text-[#1f1f1f] outline-none placeholder:font-normal placeholder:text-[#9aa0a6]"
              />
            </div>
          </div>

          {/* Rich Text Editor Body */}
          <div className="relative min-h-[180px] flex-1 overflow-y-auto px-4 py-3">
            {!bodyText.trim() && !/<img\b/i.test(bodyHtml) && (
              <span className="pointer-events-none absolute left-4 top-3 text-sm text-[#9aa0a6]">
                Write your message...
              </span>
            )}
            <div
              ref={editorRef}
              contentEditable
              suppressContentEditableWarning
              onInput={syncEditorContent}
              onKeyUp={saveSelection}
              onMouseUp={saveSelection}
              onBlur={saveSelection}
              className="min-h-[150px] w-full break-words text-sm leading-relaxed text-[#1f1f1f] outline-none [&_a]:text-[#0b57d0] [&_a]:underline [&_blockquote]:border-l-2 [&_blockquote]:border-[#dadce0] [&_blockquote]:pl-3 [&_blockquote]:text-[#5f6368] [&_img]:my-1.5 [&_img]:max-w-full [&_img]:rounded-lg [&_ol]:list-decimal [&_ol]:pl-5 [&_ul]:list-disc [&_ul]:pl-5"
            />
          </div>

          {/* Attached Files Chips */}
          {visibleFileAttachments.length > 0 && (
            <div className="max-h-28 shrink-0 space-y-1.5 overflow-y-auto border-t border-[#eceff1] bg-[#f8fafd] px-4 py-2">
              <div className="flex items-center justify-between text-[11px] text-[#5f6368]">
                <span>
                  {visibleFileAttachments.length} attached{' '}
                  {visibleFileAttachments.length === 1 ? 'file' : 'files'}
                </span>
                <span>
                  {formatBytes(totalBytes)} / {formatBytes(MAX_TOTAL_BYTES)}
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {visibleFileAttachments.map((att) => {
                  const key = att.source === 'saved' ? att._id : att.tempId;
                  const isImg = String(att.contentType || '').startsWith('image/');
                  return (
                    <div
                      key={key}
                      className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-[#dadce0] bg-white px-2.5 py-1 text-xs text-[#1f1f1f]"
                    >
                      {att.previewUrl ? (
                        <img
                          src={att.previewUrl}
                          alt={att.filename}
                          className="h-5 w-5 shrink-0 rounded object-cover"
                        />
                      ) : isImg ? (
                        <ImageIcon className="h-3.5 w-3.5 shrink-0 text-[#0b57d0]" />
                      ) : String(att.contentType || '').includes('pdf') ? (
                        <FileText className="h-3.5 w-3.5 shrink-0 text-[#c5221f]" />
                      ) : (
                        <FileIcon className="h-3.5 w-3.5 shrink-0 text-[#5f6368]" />
                      )}
                      <span className="max-w-[160px] truncate font-medium" title={att.filename}>
                        {att.filename}
                      </span>
                      <span className="shrink-0 text-[10px] text-[#5f6368]">
                        ({formatBytes(att.size)})
                      </span>
                      <button
                        type="button"
                        onClick={() => removeAttachment(att)}
                        className="shrink-0 rounded-full p-0.5 text-[#5f6368] hover:bg-[#f1f3f4] hover:text-[#c5221f]"
                        aria-label={`Remove ${att.filename}`}
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Error Banner */}
          {error && (
            <div className="mx-4 mb-2 flex items-start justify-between gap-2 rounded-xl border border-[#f5c2c7] bg-[#fce8e6] px-3 py-2 text-xs text-[#c5221f]">
              <div className="flex min-w-0 items-start gap-2">
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span className="min-w-0 break-words">{error}</span>
              </div>
              <button
                type="button"
                onClick={() => setError('')}
                className="shrink-0 rounded-full p-0.5 hover:bg-[#f2b8b5]/50"
                aria-label="Dismiss error"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          )}

          {/* Link Popover */}
          {showLinkPopover && (
            <div className="mx-4 mb-2 rounded-xl border border-[#d3dbe5] bg-[#f8fafd] p-2.5 shadow-sm">
              <div className="mb-2 flex items-center justify-between text-xs font-medium text-[#1f1f1f]">
                <span>Insert Link</span>
                <button
                  type="button"
                  onClick={() => setShowLinkPopover(false)}
                  className="rounded-full p-0.5 text-[#5f6368] hover:bg-[#e1e5ea]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <input
                  type="text"
                  value={linkText}
                  onChange={(e) => setLinkText(e.target.value)}
                  placeholder="Text to display (optional)"
                  className="rounded-lg border border-[#dadce0] bg-white px-2.5 py-1.5 text-xs outline-none focus:border-[#0b57d0]"
                />
                <input
                  type="text"
                  value={linkUrl}
                  onChange={(e) => setLinkUrl(e.target.value)}
                  placeholder="https://example.com"
                  className="rounded-lg border border-[#dadce0] bg-white px-2.5 py-1.5 text-xs outline-none focus:border-[#0b57d0]"
                />
              </div>
              <div className="mt-2 flex justify-end gap-1.5">
                <button
                  type="button"
                  onClick={() => setShowLinkPopover(false)}
                  className="rounded-full px-3 py-1 text-xs text-[#5f6368] hover:bg-[#e1e5ea]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleInsertLink}
                  className="rounded-full bg-[#0b57d0] px-3.5 py-1 text-xs font-medium text-white hover:bg-[#0842a0]"
                >
                  Insert
                </button>
              </div>
            </div>
          )}

          {/* Emoji Picker Popover */}
          {showEmojiMenu && (
            <div className="mx-4 mb-2 rounded-xl border border-[#d3dbe5] bg-white p-2 shadow-md">
              <div className="mb-1 flex items-center justify-between px-1 text-[11px] font-medium text-[#5f6368]">
                <span>Quick Emoji</span>
                <button
                  type="button"
                  onClick={() => setShowEmojiMenu(false)}
                  className="rounded-full p-0.5 hover:bg-[#f1f3f4]"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
              <div className="grid grid-cols-8 gap-1">
                {QUICK_EMOJIS.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    onClick={() => {
                      insertHtmlAtCursor(emoji);
                      setShowEmojiMenu(false);
                    }}
                    className="flex h-8 w-full items-center justify-center rounded-lg text-base transition hover:bg-[#f1f3f4]"
                  >
                    {emoji}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Color Picker Popover */}
          {showColorMenu && (
            <div className="mx-4 mb-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#d3dbe5] bg-white px-3 py-2 shadow-md">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="mr-1 text-[11px] font-medium text-[#5f6368]">Text color:</span>
                {TEXT_COLORS.map((color) => (
                  <button
                    key={color}
                    type="button"
                    onClick={() => {
                      execFormat('foreColor', color);
                      setShowColorMenu(false);
                    }}
                    className="h-5 w-5 rounded-full border border-black/15 transition hover:scale-110"
                    style={{ backgroundColor: color }}
                    title={color}
                  />
                ))}
              </div>
              <button
                type="button"
                onClick={() => setShowColorMenu(false)}
                className="rounded-full p-0.5 text-[#5f6368] hover:bg-[#f1f3f4]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* Gmail Formatting Bar (toggled by Aa) */}
          {showFormatBar && (
            <div className="mx-3 mb-2 flex shrink-0 items-center gap-0.5 overflow-x-auto rounded-full border border-[#e0e3eb] bg-[#f8fafd] px-2.5 py-1 shadow-xs">
              <select
                aria-label="Font family"
                defaultValue="Arial, sans-serif"
                onChange={(e) => execFormat('fontName', e.target.value)}
                className="shrink-0 bg-transparent px-1 py-1 text-xs font-medium text-[#444746] outline-none"
              >
                <option value="Arial, sans-serif">Sans Serif</option>
                <option value="Georgia, serif">Serif</option>
                <option value="monospace">Fixed Width</option>
              </select>

              <span className="mx-1 h-4 w-px shrink-0 bg-[#dadce0]" />

              <select
                aria-label="Font size"
                defaultValue="3"
                onChange={(e) => execFormat('fontSize', e.target.value)}
                className="shrink-0 bg-transparent px-1 py-1 text-xs font-medium text-[#444746] outline-none"
              >
                <option value="2">Small</option>
                <option value="3">Normal</option>
                <option value="4">Large</option>
                <option value="5">Huge</option>
              </select>

              <span className="mx-1 h-4 w-px shrink-0 bg-[#dadce0]" />

              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => execFormat('bold')}
                className="shrink-0 rounded p-1.5 text-[#444746] hover:bg-[#e1e5ea]"
                title="Bold"
              >
                <Bold className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => execFormat('italic')}
                className="shrink-0 rounded p-1.5 text-[#444746] hover:bg-[#e1e5ea]"
                title="Italic"
              >
                <Italic className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => execFormat('underline')}
                className="shrink-0 rounded p-1.5 text-[#444746] hover:bg-[#e1e5ea]"
                title="Underline"
              >
                <Underline className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => execFormat('strikeThrough')}
                className="shrink-0 rounded p-1.5 text-[#444746] hover:bg-[#e1e5ea]"
                title="Strikethrough"
              >
                <Strikethrough className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setShowEmojiMenu(false);
                  setShowLinkPopover(false);
                  setShowColorMenu((v) => !v);
                }}
                className={`shrink-0 rounded p-1.5 hover:bg-[#e1e5ea] ${
                  showColorMenu ? 'bg-[#d3e3fd] text-[#0b57d0]' : 'text-[#444746]'
                }`}
                title="Text color"
              >
                <Baseline className="h-3.5 w-3.5" />
              </button>

              <span className="mx-1 h-4 w-px shrink-0 bg-[#dadce0]" />

              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => execFormat('justifyLeft')}
                className="shrink-0 rounded p-1.5 text-[#444746] hover:bg-[#e1e5ea]"
                title="Align left"
              >
                <AlignLeft className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => execFormat('justifyCenter')}
                className="shrink-0 rounded p-1.5 text-[#444746] hover:bg-[#e1e5ea]"
                title="Align center"
              >
                <AlignCenter className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => execFormat('justifyRight')}
                className="shrink-0 rounded p-1.5 text-[#444746] hover:bg-[#e1e5ea]"
                title="Align right"
              >
                <AlignRight className="h-3.5 w-3.5" />
              </button>

              <span className="mx-1 h-4 w-px shrink-0 bg-[#dadce0]" />

              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => execFormat('insertOrderedList')}
                className="shrink-0 rounded p-1.5 text-[#444746] hover:bg-[#e1e5ea]"
                title="Numbered list"
              >
                <ListOrdered className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => execFormat('insertUnorderedList')}
                className="shrink-0 rounded p-1.5 text-[#444746] hover:bg-[#e1e5ea]"
                title="Bulleted list"
              >
                <List className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => execFormat('outdent')}
                className="shrink-0 rounded p-1.5 text-[#444746] hover:bg-[#e1e5ea]"
                title="Indent less"
              >
                <IndentDecrease className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => execFormat('indent')}
                className="shrink-0 rounded p-1.5 text-[#444746] hover:bg-[#e1e5ea]"
                title="Indent more"
              >
                <IndentIncrease className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => execFormat('formatBlock', 'blockquote')}
                className="shrink-0 rounded p-1.5 text-[#444746] hover:bg-[#e1e5ea]"
                title="Quote"
              >
                <Quote className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => execFormat('removeFormat')}
                className="shrink-0 rounded p-1.5 text-[#444746] hover:bg-[#e1e5ea]"
                title="Remove formatting"
              >
                <RemoveFormatting className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* Hidden File Inputs */}
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              processFiles(e.target.files, { asInline: false });
              e.target.value = '';
            }}
          />
          <input
            ref={imageInputRef}
            type="file"
            multiple
            accept="image/png,image/jpeg,image/gif,image/webp"
            className="hidden"
            onChange={(e) => {
              processFiles(e.target.files, { asInline: true });
              e.target.value = '';
            }}
          />

          {/* Gmail Bottom Toolbar */}
          <div className="flex shrink-0 items-center justify-between gap-2 border-t border-[#eceff1] px-3 py-2.5 sm:px-4">
            <div className="flex min-w-0 items-center gap-1 overflow-x-auto sm:gap-1.5">
              <button
                type="submit"
                disabled={loading || mailboxes.length === 0}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[#0b57d0] px-5 py-2 text-sm font-medium text-white shadow-sm transition hover:bg-[#0842a0] active:scale-[0.98] disabled:opacity-50 sm:px-6"
              >
                {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {loading ? 'Sending...' : 'Send'}
              </button>

              <button
                type="button"
                onClick={() => setShowFormatBar((v) => !v)}
                className={`shrink-0 rounded-full px-2.5 py-1.5 text-xs font-semibold transition ${
                  showFormatBar
                    ? 'bg-[#e8f0fe] text-[#0b57d0]'
                    : 'text-[#444746] hover:bg-[#f1f3f4]'
                }`}
                title="Formatting options"
                aria-label="Toggle formatting options"
              >
                Aa
              </button>

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="shrink-0 rounded-full p-2 text-[#444746] transition hover:bg-[#f1f3f4]"
                title="Attach files (max 10 MB each, 20 MB total)"
                aria-label="Attach files"
              >
                <Paperclip className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={() => {
                  saveSelection();
                  setShowEmojiMenu(false);
                  setShowColorMenu(false);
                  setShowLinkPopover((v) => !v);
                }}
                className={`shrink-0 rounded-full p-2 transition ${
                  showLinkPopover
                    ? 'bg-[#e8f0fe] text-[#0b57d0]'
                    : 'text-[#444746] hover:bg-[#f1f3f4]'
                }`}
                title="Insert link"
                aria-label="Insert link"
              >
                <Link2 className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={() => {
                  saveSelection();
                  setShowLinkPopover(false);
                  setShowColorMenu(false);
                  setShowEmojiMenu((v) => !v);
                }}
                className={`shrink-0 rounded-full p-2 transition ${
                  showEmojiMenu
                    ? 'bg-[#e8f0fe] text-[#0b57d0]'
                    : 'text-[#444746] hover:bg-[#f1f3f4]'
                }`}
                title="Insert emoji"
                aria-label="Insert emoji"
              >
                <Smile className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={() => {
                  saveSelection();
                  imageInputRef.current?.click();
                }}
                className="shrink-0 rounded-full p-2 text-[#444746] transition hover:bg-[#f1f3f4]"
                title="Insert inline photo (PNG, JPEG, GIF, WebP)"
                aria-label="Insert inline photo"
              >
                <ImageIcon className="h-4 w-4" />
              </button>
            </div>

            <button
              type="button"
              onClick={handleDiscard}
              disabled={loading || discarding}
              className="shrink-0 rounded-full p-2 text-[#444746] transition hover:bg-[#fce8e6] hover:text-[#c5221f] disabled:opacity-50"
              title="Discard draft"
              aria-label="Discard draft"
            >
              {discarding ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Trash2 className="h-4 w-4" />
              )}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
