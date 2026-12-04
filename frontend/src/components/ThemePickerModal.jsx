'use client';

import { useRef, useState } from 'react';
import { X, Check, ImagePlus, RotateCcw, Palette } from 'lucide-react';
import { MAIL_THEMES } from '@/lib/themes';

export function ThemeTile({ theme, selected, onClick, compact = false }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={theme.name}
      className={`group relative overflow-hidden rounded-lg border transition ${
        selected
          ? 'border-[#0b57d0] ring-2 ring-[#0b57d0]/30'
          : 'border-[#dadce0] hover:border-[#747775]'
      } ${compact ? 'h-12 w-full' : 'h-20 w-full'}`}
      style={theme.previewStyle}
    >
      {theme.isDefaultTile && (
        <div className="flex h-full w-full flex-col justify-between bg-[#f6f8fc] p-1.5 text-left">
          <div className="flex items-center gap-1">
            <span className="h-1.5 w-1.5 rounded-full bg-[#ea4335]" />
            <span className="text-[8px] font-semibold text-[#444746]">Mail</span>
          </div>
          <div className="flex gap-1">
            <div className="h-4 w-5 rounded bg-[#c2e7ff]" />
            <div className="flex-1 space-y-1 rounded bg-white p-0.5 shadow-sm">
              <div className="h-1 w-3/4 rounded bg-[#dadce0]" />
              <div className="h-1 w-1/2 rounded bg-[#e8eaed]" />
            </div>
          </div>
        </div>
      )}

      {selected && (
        <span className="absolute right-1 top-1 flex h-4 w-4 items-center justify-center rounded-full bg-[#0b57d0] text-white shadow">
          <Check className="h-2.5 w-2.5" />
        </span>
      )}

      {!compact && (
        <span className="absolute inset-x-0 bottom-0 truncate bg-gradient-to-t from-black/65 to-transparent px-1.5 pb-1 pt-2 text-left text-[10px] font-medium text-white">
          {theme.name}
        </span>
      )}
    </button>
  );
}

async function compressImageToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read image file'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Unsupported image format'));
      img.onload = () => {
        const maxDim = 1600;
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          const ratio = Math.min(maxDim / width, maxDim / height);
          width = Math.round(width * ratio);
          height = Math.round(height * ratio);
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', 0.82));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

export function ThemePickerModal({
  isOpen,
  onClose,
  activeThemeId,
  customImageDataUrl,
  onSelectTheme,
  onUploadCustomImage,
}) {
  const fileInputRef = useRef(null);
  const [uploadError, setUploadError] = useState('');

  if (!isOpen) return null;

  const scenicThemes = MAIL_THEMES.filter((t) => t.category === 'featured' || t.category === 'scenic');
  const solidThemes = MAIL_THEMES.filter((t) => t.category === 'solid');

  async function handleFileChange(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadError('');
    try {
      const dataUrl = await compressImageToDataUrl(file);
      onUploadCustomImage?.(dataUrl);
    } catch (err) {
      setUploadError(err.message || 'Could not load image');
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 p-0 backdrop-blur-[1px] sm:items-center sm:p-4">
      <div className="flex max-h-[88dvh] w-full max-w-2xl flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl">
        <div className="flex shrink-0 items-center justify-between border-b border-[#eceff1] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-[#e8f0fe] text-[#0b57d0]">
              <Palette className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-base font-medium text-[#1f1f1f]">Pick your theme</h2>
              <p className="text-xs text-[#5f6368]">
                Customize your workspace background like Gmail
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-1.5 text-[#444746] hover:bg-[#f1f3f4]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-5 overflow-y-auto p-5">
          <div>
            <div className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-[#5f6368]">
              Default &amp; Scenic Themes
            </div>
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              {scenicThemes.map((theme) => (
                <ThemeTile
                  key={theme.id}
                  theme={theme}
                  selected={activeThemeId === theme.id}
                  onClick={() => onSelectTheme(theme.id)}
                />
              ))}
            </div>
          </div>

          <div>
            <div className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-[#5f6368]">
              Colors &amp; Dark Mode
            </div>
            <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-6">
              {solidThemes.map((theme) => (
                <ThemeTile
                  key={theme.id}
                  theme={theme}
                  selected={activeThemeId === theme.id}
                  onClick={() => onSelectTheme(theme.id)}
                />
              ))}
            </div>
          </div>

          <div className="rounded-2xl border border-[#eceff1] bg-[#f8fafd] p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-xs font-semibold text-[#1f1f1f]">My Photos</div>
                <div className="text-[11px] text-[#5f6368]">
                  Upload any wallpaper from your device
                </div>
              </div>
              <div className="flex items-center gap-2">
                {customImageDataUrl && (
                  <button
                    type="button"
                    onClick={() => onSelectTheme('custom')}
                    className={`rounded-full border px-3 py-1.5 text-xs font-medium transition ${
                      activeThemeId === 'custom'
                        ? 'border-[#0b57d0] bg-[#e8f0fe] text-[#0b57d0]'
                        : 'border-[#dadce0] bg-white text-[#444746] hover:bg-[#f1f3f4]'
                    }`}
                  >
                    Use uploaded photo
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#0b57d0] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#0842a0]"
                >
                  <ImagePlus className="h-3.5 w-3.5" />
                  Upload photo
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handleFileChange}
                  className="hidden"
                />
              </div>
            </div>
            {uploadError && (
              <p className="mt-2 text-xs text-[#c5221f]">{uploadError}</p>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center justify-between border-t border-[#eceff1] px-5 py-3">
          <button
            type="button"
            onClick={() => onSelectTheme('default')}
            className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium text-[#444746] hover:bg-[#f1f3f4]"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset to Default
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full bg-[#0b57d0] px-5 py-2 text-xs font-medium text-white hover:bg-[#0842a0]"
          >
            Save
          </button>
        </div>
      </div>
    </div>
  );
}
