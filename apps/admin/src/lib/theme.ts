export type ThemePreference = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';
export const THEME_STORAGE_KEY = 'etarkari-admin-theme';
export function parseThemePreference(v: string | null): ThemePreference {
  return v === 'light' || v === 'dark' ? v : 'system';
}
export function resolveTheme(p: ThemePreference, systemDark: boolean): ResolvedTheme {
  return p === 'system' ? (systemDark ? 'dark' : 'light') : p;
}
export function applyTheme(p: ThemePreference): ResolvedTheme {
  const systemDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  const resolved = resolveTheme(p, systemDark);
  document.documentElement.classList.toggle('dark', resolved === 'dark');
  document.documentElement.dataset.theme = resolved;
  document.documentElement.style.colorScheme = resolved;
  return resolved;
}
/** Runs before paint (layout) so a saved/system dark choice never flashes light. */
export const THEME_INIT_SCRIPT = `(function(){try{var p=localStorage.getItem('${THEME_STORAGE_KEY}');var d=p==='dark'||((p!=='light')&&window.matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.classList.toggle('dark',d);document.documentElement.dataset.theme=d?'dark':'light';document.documentElement.style.colorScheme=d?'dark':'light';}catch(e){}})();`;
