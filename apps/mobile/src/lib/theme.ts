/**
 * Brand palette (T10.01), from Boss's logo set (BRAND.md in the brand
 * folder; same values the web store and console carry). Rules that
 * travel with it: lime is never text (contrast), harvest orange is
 * offers/prices only, body text is ink on cream/white.
 */
export const theme = {
  primary: '#0B5D2E',
  deep: '#073F1F',
  fresh: '#1E9E4A',
  lime: '#9ACD32',
  orange: '#D97A16',
  // Badge pair for orange: white on #D97A16 is ~3.1:1, so badges sit
  // dark-orange text on a pale orange wash instead (the web accent
  // -100/-700 tokens; #9A540E on #FBE3C8 is 4.64:1, WCAG AA).
  orangeSoft: '#FBE3C8',
  orangeText: '#9A540E',
  cream: '#FAF7F0',
  card: '#FFFFFF',
  ink: '#14261A',
  muted: '#4A5A4F',
  border: '#DCE3D8',
  danger: '#B3261E',
  onPrimary: '#FFFFFF',
} as const;

/** Minimum touch target (accessibility rule for the whole app). */
export const TOUCH_TARGET = 48;

/**
 * Widest the single content column may grow (tablet/foldable):
 * screen bodies cap at this width and centre instead of
 * stretching cards and text lines across the full window.
 * See lib/responsive.ts for the derived layout decisions.
 */
export const CONTENT_MAX_WIDTH = 640;
