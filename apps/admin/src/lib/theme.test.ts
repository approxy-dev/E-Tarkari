import { describe, expect, it } from 'vitest';
import { parseThemePreference, resolveTheme, THEME_INIT_SCRIPT, THEME_STORAGE_KEY } from './theme';
describe('admin theme', () => {
  it('defaults to system, honours explicit light/dark', () => {
    expect(parseThemePreference(null)).toBe('system');
    expect(parseThemePreference('junk')).toBe('system');
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('dark', false)).toBe('dark');
  });
  it('init script reads the persisted key before paint', () => {
    expect(THEME_INIT_SCRIPT).toContain(THEME_STORAGE_KEY);
    expect(THEME_INIT_SCRIPT).toContain('prefers-color-scheme: dark');
  });
});
