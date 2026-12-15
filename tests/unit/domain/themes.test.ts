import { describe, expect, it } from 'vitest';
import {
  DEFAULT_THEME_ID,
  getThemeDefinition,
  isGlassTheme,
  isThemeId,
  resolveTheme,
  THEME_CATALOG,
  THEME_IDS,
} from '../../../src/portal/themes';

describe('themes', () => {
  it('defaults to the original VACNet theme and retains the five custom themes', () => {
    expect(DEFAULT_THEME_ID).toBe('native');
    expect(THEME_IDS).toEqual(['native', 'linear', 'liveglass', 'carbon', 'ultraviolet', 'cobalt']);
    expect(THEME_CATALOG.map((theme) => theme.id)).toEqual(THEME_IDS);
  });

  it('keeps liquid glass exclusive to liveglass', () => {
    for (const id of THEME_IDS) {
      const def = getThemeDefinition(id);
      expect(def.isGlass).toBe(id === 'liveglass');
      expect(isGlassTheme(id)).toBe(id === 'liveglass');
      expect(def.dark.bg).toMatch(/^#[0-9a-f]{6}$/i);
      expect(def.light.bg).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });

  it('uses the same effective mode for the page and shadow controls without losing the saved mode', () => {
    for (const theme of THEME_IDS) {
      for (const light of [false, true]) {
        const saved = { theme, light };
        const resolved = resolveTheme(saved);
        expect(resolved.light).toBe(light);
        expect(resolved.attributes).toEqual({
          'data-theme-preset': theme,
          'data-theme': light ? 'light' : 'dark',
        });
        expect(saved).toEqual({ theme, light });
      }
    }
  });

  it('validates known theme identifiers strictly', () => {
    for (const id of THEME_IDS) {
      expect(isThemeId(id)).toBe(true);
    }
    expect(isThemeId('carbon-amber')).toBe(false);
    expect(isThemeId('')).toBe(false);
    expect(isThemeId(null)).toBe(false);
    expect(isThemeId(123)).toBe(false);
  });
});
