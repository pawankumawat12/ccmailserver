export const MAIL_THEMES = [
  {
    id: 'default',
    name: 'Default',
    category: 'featured',
    isDarkShell: false,
    backgroundStyle: { backgroundColor: '#f6f8fc' },
    previewStyle: { backgroundColor: '#f6f8fc' },
    isDefaultTile: true,
  },
  {
    id: 'golden-canyon',
    name: 'Golden Canyon',
    category: 'scenic',
    isDarkShell: true,
    backgroundStyle: {
      backgroundColor: '#3a1409',
      backgroundImage:
        'radial-gradient(ellipse at 52% 62%, #ffd54f 0%, #f57c00 24%, #8e2408 55%, #2b0b04 100%)',
    },
    previewStyle: {
      background:
        'radial-gradient(ellipse at 52% 62%, #ffd54f 0%, #f57c00 28%, #8e2408 60%, #2b0b04 100%)',
    },
  },
  {
    id: 'forest-canopy',
    name: 'Forest Canopy',
    category: 'scenic',
    isDarkShell: true,
    backgroundStyle: {
      backgroundColor: '#1b3b15',
      backgroundImage:
        'radial-gradient(circle at 30% 25%, #8bc34a 0%, transparent 45%), radial-gradient(circle at 75% 70%, #558b2f 0%, transparent 50%), linear-gradient(135deg, #1b3b15 0%, #33691e 50%, #0f240b 100%)',
    },
    previewStyle: {
      background:
        'radial-gradient(circle at 30% 25%, #8bc34a 0%, transparent 48%), linear-gradient(135deg, #1b3b15 0%, #33691e 55%, #0f240b 100%)',
    },
  },
  {
    id: 'desert-sand',
    name: 'Desert Dunes',
    category: 'scenic',
    isDarkShell: false,
    backgroundStyle: {
      backgroundColor: '#dfd1bd',
      backgroundImage:
        'radial-gradient(circle at 72% 28%, #f5ece0 0%, transparent 45%), linear-gradient(160deg, #e7dac8 0%, #ccb79b 58%, #b39b7d 100%)',
    },
    previewStyle: {
      background: 'linear-gradient(160deg, #ede2d3 0%, #ccb79b 58%, #a68d6d 100%)',
    },
  },
  {
    id: 'midnight-steel',
    name: 'Steel Monochrome',
    category: 'scenic',
    isDarkShell: true,
    backgroundStyle: {
      backgroundColor: '#262b30',
      backgroundImage:
        'radial-gradient(circle at 22% 22%, #606972 0%, transparent 38%), radial-gradient(circle at 78% 72%, #4a5259 0%, transparent 42%), linear-gradient(135deg, #1b1f23 0%, #343a40 50%, #15181b 100%)',
    },
    previewStyle: {
      background:
        'radial-gradient(circle at 30% 30%, #7d8690 0%, transparent 45%), linear-gradient(135deg, #1b1f23 0%, #3a4148 55%, #15181b 100%)',
    },
  },
  {
    id: 'autumn-leaves',
    name: 'Autumn Glow',
    category: 'scenic',
    isDarkShell: true,
    backgroundStyle: {
      backgroundColor: '#3b1c12',
      backgroundImage:
        'radial-gradient(circle at 25% 30%, #e65100 0%, transparent 42%), radial-gradient(circle at 75% 65%, #b71c1c 0%, transparent 45%), linear-gradient(145deg, #2e150c 0%, #6d2c12 52%, #241009 100%)',
    },
    previewStyle: {
      background:
        'radial-gradient(circle at 30% 30%, #ff8f00 0%, transparent 45%), linear-gradient(145deg, #3e1b0e 0%, #8d3515 55%, #241009 100%)',
    },
  },
  {
    id: 'ocean-dusk',
    name: 'Ocean Dusk',
    category: 'scenic',
    isDarkShell: true,
    backgroundStyle: {
      backgroundColor: '#0d253f',
      backgroundImage:
        'radial-gradient(circle at 80% 20%, #00acc1 0%, transparent 45%), linear-gradient(135deg, #091e3a 0%, #164e63 55%, #0f172a 100%)',
    },
    previewStyle: {
      background:
        'radial-gradient(circle at 78% 22%, #00acc1 0%, transparent 48%), linear-gradient(135deg, #091e3a 0%, #164e63 55%, #0f172a 100%)',
    },
  },
  {
    id: 'aurora-bloom',
    name: 'Aurora Bloom',
    category: 'scenic',
    isDarkShell: true,
    backgroundStyle: {
      backgroundColor: '#231942',
      backgroundImage:
        'radial-gradient(circle at 20% 20%, #7b2cbf 0%, transparent 45%), radial-gradient(circle at 80% 75%, #0096c7 0%, transparent 48%), linear-gradient(135deg, #1b1433 0%, #3c165c 55%, #111827 100%)',
    },
    previewStyle: {
      background:
        'radial-gradient(circle at 20% 25%, #9d4edd 0%, transparent 45%), radial-gradient(circle at 80% 75%, #00b4d8 0%, transparent 48%), linear-gradient(135deg, #1b1433 0%, #3c165c 100%)',
    },
  },
  {
    id: 'sky-blue',
    name: 'Sky Blue',
    category: 'solid',
    isDarkShell: false,
    backgroundStyle: { backgroundColor: '#e4eefc' },
    previewStyle: { backgroundColor: '#d3e3fd' },
  },
  {
    id: 'mint-leaf',
    name: 'Soft Mint',
    category: 'solid',
    isDarkShell: false,
    backgroundStyle: { backgroundColor: '#e3f3ea' },
    previewStyle: { backgroundColor: '#cbead9' },
  },
  {
    id: 'lavender-mist',
    name: 'Lavender Mist',
    category: 'solid',
    isDarkShell: false,
    backgroundStyle: { backgroundColor: '#ece7f8' },
    previewStyle: { backgroundColor: '#dcd3f5' },
  },
  {
    id: 'rose-blush',
    name: 'Rose Blush',
    category: 'solid',
    isDarkShell: false,
    backgroundStyle: { backgroundColor: '#fae8ec' },
    previewStyle: { backgroundColor: '#f5cfd8' },
  },
  {
    id: 'dark-slate',
    name: 'Dark Slate',
    category: 'solid',
    isDarkShell: true,
    backgroundStyle: { backgroundColor: '#1f2228' },
    previewStyle: { backgroundColor: '#1f2228' },
  },
  {
    id: 'deep-indigo',
    name: 'Deep Indigo',
    category: 'solid',
    isDarkShell: true,
    backgroundStyle: { backgroundColor: '#172554' },
    previewStyle: { backgroundColor: '#1e3a8a' },
  },
];

export function getThemeById(themeId, customImageDataUrl = '') {
  if (themeId === 'custom' && customImageDataUrl) {
    return {
      id: 'custom',
      name: 'Custom Photo',
      category: 'custom',
      isDarkShell: true,
      backgroundStyle: {
        backgroundColor: '#1f2228',
        backgroundImage: `linear-gradient(rgba(15, 23, 42, 0.36), rgba(15, 23, 42, 0.36)), url("${customImageDataUrl}")`,
        backgroundSize: 'cover',
        backgroundPosition: 'center',
      },
      previewStyle: {
        backgroundImage: `url("${customImageDataUrl}")`,
        backgroundSize: 'cover',
        backgroundPosition: 'center',
      },
    };
  }
  return MAIL_THEMES.find((t) => t.id === themeId) || MAIL_THEMES[0];
}
