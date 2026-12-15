export const THEME_IDS = [
  'native',
  'linear',
  'liveglass',
  'carbon',
  'ultraviolet',
  'cobalt',
] as const;

export type ThemeId = (typeof THEME_IDS)[number];

export const DEFAULT_THEME_ID: ThemeId = 'native';

export interface ThemeSwatch {
  readonly bg: string;
  readonly surface: string;
  readonly inset: string;
  readonly border: string;
  readonly accent: string;
  readonly onAccent: string;
  readonly btnBg: string;
  readonly btnText: string;
}

export interface ThemeDefinition {
  readonly id: ThemeId;
  readonly isGlass: boolean;
  readonly dark: ThemeSwatch;
  readonly light: ThemeSwatch;
}

export const THEME_CATALOG: readonly ThemeDefinition[] = [
  {
    id: 'native',
    isGlass: false,
    dark: {
      bg: '#202126', surface: '#292b31', inset: '#24262a', border: '#41434a',
      accent: '#aeb8c6', onAccent: '#17181a', btnBg: '#3a3d45', btnText: '#f0f0f0',
    },
    light: {
      bg: '#edf2f5', surface: '#ffffff', inset: '#f3f6f8', border: '#c7d2da',
      accent: '#096482', onAccent: '#ffffff', btnBg: '#afe174', btnText: '#17220d',
    },
  },
  {
    id: 'linear',
    isGlass: false,
    dark: {
      bg: '#0e0e10', surface: '#171719', inset: '#202023', border: '#303033',
      accent: '#e6e6e8', onAccent: '#141416', btnBg: '#e6e6e8', btnText: '#141416',
    },
    light: {
      bg: '#f7f7f8', surface: '#ffffff', inset: '#f3f3f5', border: '#dedee1',
      accent: '#000000', onAccent: '#ffffff', btnBg: '#000000', btnText: '#ffffff',
    },
  },
  {
    id: 'liveglass',
    isGlass: true,
    dark: {
      bg: '#131619',
      surface: '#1c2025',
      inset: '#171b20',
      border: '#353b43',
      accent: '#a1c2ff',
      onAccent: '#121e30',
      btnBg: '#a1c2ff',
      btnText: '#121e30',
    },
    light: {
      bg: '#eef1f5',
      surface: '#f8f9fb',
      inset: '#e9edf2',
      border: '#cdd4dd',
      accent: '#245fb7',
      onAccent: '#ffffff',
      btnBg: '#245fb7',
      btnText: '#ffffff',
    },
  },
  {
    id: 'carbon',
    isGlass: false,
    dark: {
      bg: '#101215',
      surface: '#191c21',
      inset: '#1b1f26',
      border: '#2b3037',
      accent: '#b0b8c4',
      onAccent: '#111111',
      btnBg: '#c1c9d6',
      btnText: '#111111',
    },
    light: {
      bg: '#f3f4f6',
      surface: '#ffffff',
      inset: '#f9fafb',
      border: '#d1d5db',
      accent: '#4b5563',
      onAccent: '#ffffff',
      btnBg: '#374151',
      btnText: '#ffffff',
    },
  },
  {
    id: 'ultraviolet',
    isGlass: false,
    dark: {
      bg: '#0f0e15',
      surface: '#171520',
      inset: '#1c1926',
      border: '#2d293d',
      accent: '#a78bfa',
      onAccent: '#1b1138',
      btnBg: '#a78bfa',
      btnText: '#1b1138',
    },
    light: {
      bg: '#f8f7fb',
      surface: '#ffffff',
      inset: '#faf9fd',
      border: '#e5e3f0',
      accent: '#7c3aed',
      onAccent: '#ffffff',
      btnBg: '#7c3aed',
      btnText: '#ffffff',
    },
  },
  {
    id: 'cobalt',
    isGlass: false,
    dark: {
      bg: '#0a0d14',
      surface: '#111724',
      inset: '#151c2b',
      border: '#1e293b',
      accent: '#60a5fa',
      onAccent: '#ffffff',
      btnBg: '#2563eb',
      btnText: '#ffffff',
    },
    light: {
      bg: '#f8fafc',
      surface: '#ffffff',
      inset: '#f8fafc',
      border: '#cbd5e1',
      accent: '#2563eb',
      onAccent: '#ffffff',
      btnBg: '#2563eb',
      btnText: '#ffffff',
    },
  },
];

const THEME_BY_ID: Readonly<Record<ThemeId, ThemeDefinition>> = Object.fromEntries(
  THEME_CATALOG.map((theme) => [theme.id, theme]),
) as Record<ThemeId, ThemeDefinition>;

export function isThemeId(value: unknown): value is ThemeId {
  return typeof value === 'string' && Object.hasOwn(THEME_BY_ID, value);
}

export function getThemeDefinition(id: ThemeId): ThemeDefinition {
  return THEME_BY_ID[id];
}

export function isGlassTheme(id: ThemeId): boolean {
  return THEME_BY_ID[id].isGlass;
}

export function resolveTheme({ theme, light }: { theme: ThemeId; light: boolean }) {
  return {
    isNative: theme === 'native',
    isGlass: isGlassTheme(theme),
    light,
    attributes: { 'data-theme': light ? 'light' : 'dark', 'data-theme-preset': theme } as const,
  };
}
