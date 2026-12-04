'use client';

const AVATAR_PALETTES = [
  'bg-[#1a73e8] text-white',
  'bg-[#1e8e3e] text-white',
  'bg-[#d93025] text-white',
  'bg-[#f29900] text-white',
  'bg-[#9334e6] text-white',
  'bg-[#00897b] text-white',
];

function getInitials(name, email) {
  const source = (name || email || '?').trim();
  const parts = source.split(/[\s@._-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

function getPaletteIndex(seed) {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return hash % AVATAR_PALETTES.length;
}

export function SenderAvatar({ name = '', email = '', size = 'md' }) {
  const initials = getInitials(name, email);
  const palette = AVATAR_PALETTES[getPaletteIndex(email || name || 'mail')];
  const sizeClass =
    size === 'sm' ? 'h-8 w-8 text-xs' : size === 'lg' ? 'h-10 w-10 text-sm' : 'h-9 w-9 text-xs';

  return (
    <div
      className={`flex shrink-0 items-center justify-center rounded-full font-semibold ${sizeClass} ${palette}`}
    >
      {initials}
    </div>
  );
}
