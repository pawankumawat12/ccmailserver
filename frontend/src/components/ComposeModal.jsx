'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { X, Minus, Maximize2, Minimize2 } from 'lucide-react';
import { mailApi } from '@/lib/api';
import { RecipientInput } from '@/components/RecipientInput';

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
  const [text, setText] = useState('');
  const [minimized, setMinimized] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const [draftStatus, setDraftStatus] = useState(''); // '' | 'saving' | 'saved'
  const [error, setError] = useState('');

  const toInputRef = useRef(null);
  const ccInputRef = useRef(null);
  const draftIdRef = useRef('');
  const lastSavedSigRef = useRef('');
  const autoSaveTimerRef = useRef(null);
  const skipAutoSaveRef = useRef(false);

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

    setFromAddress(resolvedFrom);
    setTo(initTo);
    setCc(initCc);
    setShowCc(Boolean(initCc));
    setSubject(initSubject);
    setText(initText);
    setMinimized(false);
    setError('');

    draftIdRef.current = initialDraft?.id || '';
    setDraftStatus(initialDraft?.id ? 'saved' : '');
    lastSavedSigRef.current = JSON.stringify({
      fromAddress: resolvedFrom,
      to: initTo,
      cc: initCc,
      subject: initSubject,
      text: initText,
    });
    skipAutoSaveRef.current = false;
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
      const hasContent = Boolean(
        finalTo.trim() || finalCc.trim() || subject.trim() || text.trim()
      );
      if (!hasContent) return null;

      const sig = JSON.stringify({
        fromAddress,
        to: finalTo,
        cc: finalCc,
        subject,
        text,
      });
      if (sig === lastSavedSigRef.current && draftIdRef.current) {
        return draftIdRef.current;
      }

      setDraftStatus('saving');
      try {
        const res = await mailApi.saveDraft({
          draftId: draftIdRef.current || undefined,
          fromAddress,
          to: finalTo,
          cc: finalCc,
          subject,
          text,
          inReplyTo: initialDraft?.inReplyTo || '',
        });
        if (skipAutoSaveRef.current) return null;
        if (res?.draft?._id) {
          draftIdRef.current = res.draft._id;
          lastSavedSigRef.current = sig;
          setDraftStatus('saved');
          onDraftSaved?.(res.draft);
          return res.draft._id;
        }
      } catch {
        setDraftStatus('');
      }
      return null;
    },
    [fromAddress, to, cc, subject, text, initialDraft?.inReplyTo, onDraftSaved]
  );

  // Gmail-style debounced draft auto-save
  useEffect(() => {
    if (!isOpen || skipAutoSaveRef.current || !fromAddress) return undefined;
    const hasContent = Boolean(to.trim() || cc.trim() || subject.trim() || text.trim());
    if (!hasContent) return undefined;

    const sig = JSON.stringify({ fromAddress, to, cc, subject, text });
    if (sig === lastSavedSigRef.current) return undefined;

    clearTimeout(autoSaveTimerRef.current);
    autoSaveTimerRef.current = setTimeout(() => {
      persistDraftNow();
    }, 1200);

    return () => clearTimeout(autoSaveTimerRef.current);
  }, [isOpen, fromAddress, to, cc, subject, text, persistDraftNow]);

  if (!isOpen) return null;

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
        subject,
        text,
        inReplyTo: initialDraft?.inReplyTo || '',
      });
      onSent?.(res.email);
      onClose();
    } catch (err) {
      skipAutoSaveRef.current = false;
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  const containerClasses = expanded
    ? 'fixed inset-4 z-50 mx-auto max-w-4xl rounded-2xl'
    : 'fixed inset-0 z-50 sm:inset-auto sm:bottom-0 sm:right-6 sm:w-[540px] sm:rounded-t-2xl';

  return (
    <div
      className={`flex flex-col overflow-hidden border border-[#d3dbe5] bg-white shadow-[0_8px_30px_rgb(0,0,0,0.18)] ${
        minimized
          ? 'fixed bottom-0 right-4 z-50 w-72 rounded-t-xl sm:right-6'
          : `${containerClasses} max-h-[100dvh] sm:max-h-[85dvh]`
      }`}
    >
      {/* Gmail Compose Header */}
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
        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col bg-white">
          <div className="shrink-0 divide-y divide-[#eceff1] px-4 text-sm">
            {/* From Row */}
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
                <span className="flex-1 text-xs text-[#b3261e]">
                  No mailbox created yet.
                </span>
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

            {/* To Row */}
            <div className="flex items-start gap-2 py-2">
              <span className="w-12 shrink-0 pt-1.5 text-xs text-[#5f6368]">To</span>
              <RecipientInput
                key={`to-${initialDraft?.id || 'new'}`}
                ref={toInputRef}
                value={to}
                onChange={setTo}
                knownMailboxes={mailboxes}
                ariaLabel="To recipients"
                placeholder={`recipient@${domains[0]?.domain || 'local.test'}`}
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

            {/* Cc Row */}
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

            {/* Subject Row */}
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

          <textarea
            required
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Write your message..."
            className="min-h-[200px] flex-1 resize-none px-4 py-3 text-sm leading-relaxed text-[#1f1f1f] outline-none placeholder:text-[#9aa0a6]"
          />

          {error && (
            <div className="mx-4 mb-2 rounded-lg bg-[#fce8e6] px-3 py-2 text-xs text-[#c5221f]">
              {error}
            </div>
          )}

          {/* Gmail Compose Footer */}
          <div className="flex shrink-0 items-center justify-between border-t border-[#eceff1] px-4 py-3">
            <button
              type="submit"
              disabled={loading || mailboxes.length === 0}
              className="rounded-full bg-[#0b57d0] px-6 py-2 text-sm font-medium text-white shadow-sm transition hover:bg-[#0842a0] disabled:opacity-50"
            >
              {loading ? 'Sending...' : 'Send'}
            </button>
            <button
              type="button"
              onClick={handleDiscard}
              disabled={loading || discarding}
              className="rounded-full px-3 py-1.5 text-xs font-medium text-[#444746] hover:bg-[#f1f3f4] disabled:opacity-50"
            >
              {discarding ? 'Discarding...' : 'Discard'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
