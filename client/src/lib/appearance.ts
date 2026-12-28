export type ColorModePreference = 'system' | 'light' | 'dark';
export type HighContrastPreference = 'system' | 'on' | 'off';
export type AccentPreset =
  | 'default'
  | 'sky'
  | 'indigo'
  | 'emerald'
  | 'violet'
  | 'rose'
  | 'amber'
  | 'teal'
  | 'custom';

export interface AppearanceState {
  colorMode: ColorModePreference;
  highContrast: HighContrastPreference;
  accentPreset: AccentPreset;
  customAccentHex: string;
}

export interface AccentOption {
  value: AccentPreset;
  label: string;
  hex: string;
}

export const THEME_STORAGE_KEY = 'bankiq-theme';
export const HIGH_CONTRAST_STORAGE_KEY = 'bankiq-high-contrast';
export const ACCENT_STORAGE_KEY = 'bankiq-accent';
export const ACCENT_VARS_STORAGE_KEY = 'bankiq-accent-vars';

export const DEFAULT_ACCENT_HEX = '#e11d48';

export const ACCENT_OPTIONS: AccentOption[] = [
  { value: 'default', label: 'Default (Rose)', hex: '#e11d48' },
  { value: 'sky', label: 'Sky', hex: '#0284c7' },
  { value: 'indigo', label: 'Indigo', hex: '#4f46e5' },
  { value: 'emerald', label: 'Emerald', hex: '#059669' },
  { value: 'violet', label: 'Violet', hex: '#7c3aed' },
  { value: 'amber', label: 'Amber', hex: '#d97706' },
  { value: 'teal', label: 'Teal', hex: '#0d9488' },
  { value: 'custom', label: 'Custom', hex: '#e11d48' },
];

// Exact Tailwind `rose` RGB triplets so `default` renders crisp Rose across all shades.
const DEFAULT_ROSE_SCALE: Record<string, string> = {
  '50': '255 241 242',
  '100': '255 228 230',
  '200': '254 205 211',
  '300': '253 164 175',
  '400': '251 113 133',
  '500': '244 63 94',
  '600': '225 29 72',
  '700': '190 18 60',
  '800': '159 18 57',
  '900': '136 19 55',
  '950': '76 5 25',
};

const SKY_PRESET_SCALE: Record<string, string> = {
  '50': '240 249 255',
  '100': '224 242 254',
  '200': '186 230 253',
  '300': '125 211 252',
  '400': '56 189 248',
  '500': '14 165 233',
  '600': '2 132 199',
  '700': '3 105 161',
  '800': '7 89 133',
  '900': '12 74 110',
  '950': '8 47 73',
};

export function normalizeHexColor(raw: string): string | null {
  const trimmed = raw.trim();
  const shortMatch = /^#?([0-9a-f]{3})$/i.exec(trimmed);
  if (shortMatch) {
    const [r, g, b] = shortMatch[1].split('');
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  const fullMatch = /^#?([0-9a-f]{6})$/i.exec(trimmed);
  if (fullMatch) {
    return `#${fullMatch[1].toLowerCase()}`;
  }
  return null;
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = (normalizeHexColor(hex) || DEFAULT_ACCENT_HEX).slice(1);
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function mixRgb(
  base: [number, number, number],
  target: [number, number, number],
  weight: number
): string {
  const r = Math.round(base[0] * (1 - weight) + target[0] * weight);
  const g = Math.round(base[1] * (1 - weight) + target[1] * weight);
  const b = Math.round(base[2] * (1 - weight) + target[2] * weight);
  return `${r} ${g} ${b}`;
}

export function buildAccentScale(hex: string): Record<string, string> {
  const normalized = normalizeHexColor(hex) || DEFAULT_ACCENT_HEX;
  if (normalized === DEFAULT_ACCENT_HEX) {
    return { ...DEFAULT_ROSE_SCALE };
  }
  if (normalized === '#0284c7') {
    return { ...SKY_PRESET_SCALE };
  }
  const base = hexToRgb(normalized);
  const white: [number, number, number] = [255, 255, 255];
  const dark: [number, number, number] = [9, 13, 22];

  // Keep 600 anchored to the selected color (or slightly darkened if extremely bright) for white-text legibility.
  const luminance = (0.299 * base[0] + 0.587 * base[1] + 0.114 * base[2]) / 255;
  const buttonBase: [number, number, number] =
    luminance > 0.72
      ? [
          Math.round(base[0] * 0.72),
          Math.round(base[1] * 0.72),
          Math.round(base[2] * 0.72),
        ]
      : base;

  return {
    '50': mixRgb(base, white, 0.92),
    '100': mixRgb(base, white, 0.84),
    '200': mixRgb(base, white, 0.68),
    '300': mixRgb(base, white, 0.45),
    '400': mixRgb(base, white, 0.2),
    '500': `${base[0]} ${base[1]} ${base[2]}`,
    '600': `${buttonBase[0]} ${buttonBase[1]} ${buttonBase[2]}`,
    '700': mixRgb(buttonBase, dark, 0.2),
    '800': mixRgb(buttonBase, dark, 0.38),
    '900': mixRgb(buttonBase, dark, 0.54),
    '950': mixRgb(buttonBase, dark, 0.72),
  };
}

export function getActiveAccentHex(preset: AccentPreset, customHex: string): string {
  if (preset === 'custom') {
    return normalizeHexColor(customHex) || DEFAULT_ACCENT_HEX;
  }
  if (preset === 'rose') {
    return DEFAULT_ACCENT_HEX;
  }
  const match = ACCENT_OPTIONS.find((opt) => opt.value === preset);
  return match?.hex || DEFAULT_ACCENT_HEX;
}

export function resolveColorMode(mode: ColorModePreference): 'light' | 'dark' {
  if (mode === 'light' || mode === 'dark') return mode;
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return 'dark';
}

export function resolveHighContrast(mode: HighContrastPreference): boolean {
  if (mode === 'on') return true;
  if (mode === 'off') return false;
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-contrast: more)').matches;
  }
  return false;
}

export function loadAppearance(): AppearanceState {
  const defaults: AppearanceState = {
    colorMode: 'dark',
    highContrast: 'off',
    accentPreset: 'default',
    customAccentHex: DEFAULT_ACCENT_HEX,
  };
  if (typeof window === 'undefined') return defaults;

  try {
    const rawTheme = window.localStorage.getItem(THEME_STORAGE_KEY);
    const colorMode: ColorModePreference =
      rawTheme === 'system' || rawTheme === 'light' || rawTheme === 'dark' ? rawTheme : 'dark';

    const rawContrast = window.localStorage.getItem(HIGH_CONTRAST_STORAGE_KEY);
    const highContrast: HighContrastPreference =
      rawContrast === 'system' || rawContrast === 'on' || rawContrast === 'off' ? rawContrast : 'off';

    const rawAccent = window.localStorage.getItem(ACCENT_STORAGE_KEY);
    let accentPreset: AccentPreset = 'default';
    let customAccentHex = DEFAULT_ACCENT_HEX;
    if (rawAccent) {
      const parsed = JSON.parse(rawAccent);
      if (parsed && typeof parsed === 'object') {
        if (ACCENT_OPTIONS.some((o) => o.value === parsed.preset)) {
          accentPreset = parsed.preset;
        }
        const validCustom = typeof parsed.customHex === 'string' ? normalizeHexColor(parsed.customHex) : null;
        if (validCustom) {
          customAccentHex = validCustom;
        }
      }
    }

    return { colorMode, highContrast, accentPreset, customAccentHex };
  } catch {
    return defaults;
  }
}

export function saveAppearance(state: AppearanceState): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, state.colorMode);
    window.localStorage.setItem(HIGH_CONTRAST_STORAGE_KEY, state.highContrast);
    window.localStorage.setItem(
      ACCENT_STORAGE_KEY,
      JSON.stringify({ preset: state.accentPreset, customHex: state.customAccentHex })
    );
    const scale = buildAccentScale(getActiveAccentHex(state.accentPreset, state.customAccentHex));
    window.localStorage.setItem(ACCENT_VARS_STORAGE_KEY, JSON.stringify(scale));
  } catch (e) {
    console.warn('Failed to persist appearance settings:', e);
  }
}

export function applyAppearance(state: AppearanceState): {
  resolvedColorMode: 'light' | 'dark';
  resolvedHighContrast: boolean;
  activeAccentHex: string;
} {
  const resolvedColorMode = resolveColorMode(state.colorMode);
  const resolvedHighContrast = resolveHighContrast(state.highContrast);
  const activeAccentHex = getActiveAccentHex(state.accentPreset, state.customAccentHex);

  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    root.classList.toggle('dark', resolvedColorMode === 'dark');
    root.classList.toggle('high-contrast', resolvedHighContrast);

    const scale = buildAccentScale(activeAccentHex);
    for (const [shade, rgb] of Object.entries(scale)) {
      root.style.setProperty(`--accent-${shade}`, rgb);
    }
    root.style.setProperty('--accent-hex', activeAccentHex);

    const themeMeta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (themeMeta) {
      themeMeta.setAttribute('content', activeAccentHex);
    }
  }

  return { resolvedColorMode, resolvedHighContrast, activeAccentHex };
}
