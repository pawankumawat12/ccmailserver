'use client';

import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { X } from 'lucide-react';
import { mailApi } from '@/lib/api';

const EMAIL_FORMAT_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const CHIP_AVATAR_PALETTES = [
  'bg-[#5e35b1] text-white',
  'bg-[#1a73e8] text-white',
  'bg-[#1e8e3e] text-white',
  'bg-[#00897b] text-white',
  'bg-[#d93025] text-white',
  'bg-[#e37400] text-white',
];

function getAvatarPalette(seed) {
  const str = String(seed || 'mail').toLowerCase();
  let hash = 0;
  for (let i = 0; i < str.length; i += 1) {
    hash = (hash * 31 + str.charCodeAt(i)) >>> 0;
  }
  return CHIP_AVATAR_PALETTES[hash % CHIP_AVATAR_PALETTES.length];
}

function getAvatarLetter(name, email) {
  const trimmedName = String(name || '').trim();
  if (trimmedName) return trimmedName[0].toUpperCase();
  const trimmedEmail = String(email || '').trim();
  if (trimmedEmail) return trimmedEmail[0].toLowerCase();
  return '?';
}

function parseRecipientTokens(raw) {
  if (!raw) return [];
  const seen = new Set();
  const result = [];
  for (const part of String(raw).split(/[,;\n\r]+/)) {
    const cleaned = extractEmailAddress(part);
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    result.push(cleaned);
  }
  return result;
}

function extractEmailAddress(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  const angleMatch = trimmed.match(/<([^<>]+)>/);
  const candidate = (angleMatch ? angleMatch[1] : trimmed).trim().toLowerCase();
  return candidate;
}

export const RecipientInput = forwardRef(function RecipientInput(
  {
    value = '',
    onChange,
    placeholder = '',
    knownMailboxes = [],
    ariaLabel = 'Recipients',
    autoFocus = false,
  },
  ref
) {
  const [inputValue, setInputValue] = useState('');
  const [suggestions, setSuggestions] = useState([]);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [metaByEmail, setMetaByEmail] = useState({});

  const inputRef = useRef(null);
  const containerRef = useRef(null);
  const checkedRef = useRef(new Set());
  const suggestCacheRef = useRef(new Map());

  const chips = useMemo(() => parseRecipientTokens(value), [value]);

  const mailboxMap = useMemo(() => {
    const map = new Map();
    for (const mb of knownMailboxes) {
      if (mb?.address) {
        map.set(mb.address.toLowerCase(), mb.displayName || '');
      }
    }
    return map;
  }, [knownMailboxes]);

  // Verify newly added valid email chips so we enrich display names and flag missing local mailboxes.
  useEffect(() => {
    let cancelled = false;
    for (const email of chips) {
      if (!EMAIL_FORMAT_REGEX.test(email)) continue;
      if (checkedRef.current.has(email)) continue;
      checkedRef.current.add(email);

      mailApi
        .checkRecipient(email)
        .then((res) => {
          if (cancelled) return;
          setMetaByEmail((prev) => ({
            ...prev,
            [email]: {
              exists: Boolean(res.exists),
              isHostedDomain: Boolean(res.isHostedDomain),
              reason: res.reason || '',
              name: res.name || prev[email]?.name || '',
            },
          }));
        })
        .catch(() => {
          // Keep non-blocking default chip appearance if check fails.
        });
    }
    return () => {
      cancelled = true;
    };
  }, [chips]);

  // Fetch autocomplete suggestions strictly from the user's own email history (debounced + cached).
  useEffect(() => {
    const query = inputValue.trim().toLowerCase();
    if (!query) {
      setSuggestions([]);
      setDropdownOpen(false);
      return;
    }

    const existingSet = new Set(chips);
    const cached = suggestCacheRef.current.get(query);
    if (cached) {
      const filtered = cached.filter(
        (item) => item?.address && !existingSet.has(item.address.toLowerCase())
      );
      setSuggestions(filtered);
      setDropdownOpen(filtered.length > 0);
      setActiveIndex(0);
      return;
    }

    let cancelled = false;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      mailApi
        .suggestRecipients(query, { signal: controller.signal })
        .then((res) => {
          if (cancelled) return;
          const list = res.suggestions || [];
          suggestCacheRef.current.set(query, list);
          const filtered = list.filter(
            (item) => item?.address && !existingSet.has(item.address.toLowerCase())
          );
          setSuggestions(filtered);
          setDropdownOpen(filtered.length > 0);
          setActiveIndex(0);
        })
        .catch((err) => {
          if (cancelled || err?.name === 'AbortError') return;
          setSuggestions([]);
          setDropdownOpen(false);
        });
    }, 400);

    return () => {
      cancelled = true;
      controller.abort();
      clearTimeout(timer);
    };
  }, [inputValue, chips]);

  const commitTokens = useCallback(
    (rawTokens, metaPatch = null) => {
      const additions = [];
      const seen = new Set(chips);
      for (const raw of rawTokens) {
        const email = extractEmailAddress(raw);
        if (!email || seen.has(email)) continue;
        seen.add(email);
        additions.push(email);
      }
      if (metaPatch?.address) {
        setMetaByEmail((prev) => ({
          ...prev,
          [metaPatch.address]: {
            ...(prev[metaPatch.address] || {}),
            name: metaPatch.name || prev[metaPatch.address]?.name || '',
            exists: true,
          },
        }));
      }
      const nextList = additions.length > 0 ? [...chips, ...additions] : chips;
      const nextValue = nextList.join(', ');
      if (additions.length > 0) {
        onChange?.(nextValue);
      }
      setInputValue('');
      setDropdownOpen(false);
      return nextValue;
    },
    [chips, onChange]
  );

  useImperativeHandle(
    ref,
    () => ({
      commitPending: () => {
        if (!inputValue.trim()) return chips.join(', ');
        return commitTokens(inputValue.split(/[,;\n\r]+/));
      },
      focus: () => inputRef.current?.focus(),
    }),
    [inputValue, chips, commitTokens]
  );

  function removeChip(emailToRemove) {
    const next = chips.filter((item) => item !== emailToRemove);
    onChange?.(next.join(', '));
    inputRef.current?.focus();
  }

  function handleSelectSuggestion(suggestion) {
    commitTokens([suggestion.address], {
      address: suggestion.address.toLowerCase(),
      name: suggestion.name || '',
    });
    inputRef.current?.focus();
  }

  function handleInputChange(e) {
    const raw = e.target.value;
    if (/[,;\n\r]/.test(raw)) {
      const parts = raw.split(/[,;\n\r]+/);
      const trailing = parts.pop() || '';
      if (parts.some((p) => p.trim())) {
        commitTokens(parts);
      }
      setInputValue(trailing);
      return;
    }
    setInputValue(raw);
  }

  function handleKeyDown(e) {
    if (dropdownOpen && suggestions.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((idx) => (idx + 1) % suggestions.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((idx) => (idx - 1 + suggestions.length) % suggestions.length);
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        const picked = suggestions[activeIndex] || suggestions[0];
        if (picked) {
          handleSelectSuggestion(picked);
          return;
        }
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setDropdownOpen(false);
        return;
      }
    }

    if (e.key === 'Enter') {
      if (inputValue.trim()) {
        e.preventDefault();
        commitTokens(inputValue.split(/[,;\n\r]+/));
      }
      return;
    }

    if (e.key === 'Tab' && inputValue.trim()) {
      commitTokens(inputValue.split(/[,;\n\r]+/));
      return;
    }

    if (e.key === ' ' && EMAIL_FORMAT_REGEX.test(extractEmailAddress(inputValue))) {
      e.preventDefault();
      commitTokens([inputValue]);
      return;
    }

    if (e.key === 'Backspace' && !inputValue && chips.length > 0) {
      e.preventDefault();
      removeChip(chips[chips.length - 1]);
    }
  }

  function handlePaste(e) {
    const pasted = e.clipboardData?.getData('text') || '';
    if (!pasted) return;
    if (/[,;\n\r\s]/.test(pasted)) {
      const tokens = pasted.split(/[,;\n\r\s]+/).filter(Boolean);
      if (tokens.length > 1 || (tokens.length === 1 && EMAIL_FORMAT_REGEX.test(extractEmailAddress(tokens[0])))) {
        e.preventDefault();
        commitTokens(tokens);
      }
    }
  }

  function handleBlur(e) {
    if (containerRef.current?.contains(e.relatedTarget)) return;
    setTimeout(() => {
      if (containerRef.current?.contains(document.activeElement)) return;
      setDropdownOpen(false);
      if (inputValue.trim()) {
        commitTokens(inputValue.split(/[,;\n\r]+/));
      }
    }, 120);
  }

  return (
    <div
      ref={containerRef}
      onClick={() => inputRef.current?.focus()}
      className="relative flex min-w-0 flex-1 cursor-text flex-wrap items-center gap-1.5"
    >
      {chips.map((email) => {
        const isValidSyntax = EMAIL_FORMAT_REGEX.test(email);
        const meta = metaByEmail[email];
        const displayName = meta?.name || mailboxMap.get(email) || '';
        const isMissingHosted = Boolean(isValidSyntax && meta?.isHostedDomain && !meta?.exists);
        const isError = !isValidSyntax || isMissingHosted;

        const tooltip = !isValidSyntax
          ? `Invalid email address: ${email}`
          : isMissingHosted
            ? meta?.reason || `Mailbox "${email}" does not exist`
            : displayName
              ? `${displayName} <${email}>`
              : email;

        return (
          <span
            key={email}
            title={tooltip}
            onDoubleClick={(e) => {
              e.stopPropagation();
              const next = chips.filter((item) => item !== email);
              onChange?.(next.join(', '));
              setInputValue(email);
              inputRef.current?.focus();
            }}
            className={`inline-flex h-7 max-w-full items-center gap-1.5 rounded-full border pl-[3px] pr-1.5 text-[13px] transition ${
              isError
                ? 'border-[#d93025] bg-[#fce8e6] text-[#c5221f]'
                : 'border-[#747775]/55 bg-white text-[#1f1f1f] hover:bg-[#f1f3f4]'
            }`}
          >
            <span
              className={`flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full text-[11px] font-medium ${
                isError ? 'bg-[#d93025] text-white' : getAvatarPalette(email)
              }`}
            >
              {isError && !isValidSyntax ? '!' : getAvatarLetter(displayName, email)}
            </span>
            <span className="max-w-[230px] truncate font-medium leading-none">{email}</span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                removeChip(email);
              }}
              aria-label={`Remove ${email}`}
              className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full transition ${
                isError
                  ? 'text-[#c5221f] hover:bg-[#f6aea9]/50'
                  : 'text-[#5f6368] hover:bg-[#dadce0]/70 hover:text-[#1f1f1f]'
              }`}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </span>
        );
      })}

      <input
        ref={inputRef}
        type="text"
        autoFocus={autoFocus}
        aria-label={ariaLabel}
        value={inputValue}
        onChange={handleInputChange}
        onKeyDown={handleKeyDown}
        onPaste={handlePaste}
        onBlur={handleBlur}
        placeholder={chips.length === 0 ? placeholder : ''}
        className="min-w-[140px] flex-1 bg-transparent py-0.5 text-sm text-[#1f1f1f] outline-none placeholder:text-[#9aa0a6]"
      />

      {dropdownOpen && suggestions.length > 0 && (
        <div className="absolute left-0 right-0 top-full z-30 mt-1.5 max-h-56 overflow-y-auto rounded-xl border border-[#dadce0] bg-white py-1 shadow-lg">
          {suggestions.map((item, index) => {
            const isActive = index === activeIndex;
            return (
              <button
                key={item.address}
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  handleSelectSuggestion(item);
                }}
                className={`flex w-full items-center gap-2.5 px-3 py-2 text-left transition ${
                  isActive ? 'bg-[#e8f0fe]' : 'hover:bg-[#f1f3f4]'
                }`}
              >
                <span
                  className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-medium ${getAvatarPalette(
                    item.address
                  )}`}
                >
                  {getAvatarLetter(item.name, item.address)}
                </span>
                <div className="min-w-0 flex-1">
                  {item.name ? (
                    <>
                      <p className="truncate text-xs font-medium text-[#1f1f1f]">{item.name}</p>
                      <p className="truncate text-[11px] text-[#5f6368]">{item.address}</p>
                    </>
                  ) : (
                    <p className="truncate text-xs font-medium text-[#1f1f1f]">{item.address}</p>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
});
