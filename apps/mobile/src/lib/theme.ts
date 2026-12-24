import { colors, nativeFontDisplay, nativeFontFamily } from '@etarkari/ui';

/**
 * Brand palette, derived from the shared design tokens
 * (`@etarkari/ui`, redesign Phase B) so mobile, web and admin can
 * never drift apart. Rules that travel with it: lime is never text
 * (contrast), harvest orange is offers/prices only, body text is ink
 * on cream/white, orange badges use dark-orange text on the pale
 * wash (white on #D97A16 is ~3.1:1; #9A540E on #FBE3C8 is 4.64:1).
 * Muted/border now use the shared token values (#5A6B5E / #E3E8DF);
 * muted on cream is 5.31:1, still WCAG AA.
 */
export const theme = {
  primary: colors.primary,
  deep: colors.deep,
  fresh: colors.fresh,
  freshText: colors.freshText,
  soft: colors.soft,
  lime: colors.lime,
  orange: colors.orange,
  orangeSoft: colors.orangeSoft,
  orangeText: colors.orangeText,
  cream: colors.cream,
  /** Sheet page background (2026-12-23 app sheets): warm off-white. */
  page: '#F6F5EF',
  /** Sheet hairline on white cards. */
  hairline: '#E7E5DC',
  /** Sand accent on deep green (delivering-to line, badges). */
  sand: '#E8D9B8',
  card: colors.surface,
  ink: colors.ink,
  muted: colors.muted,
  border: colors.border,
  danger: colors.danger,
  onPrimary: colors.onPrimary,
  /** Body/UI face (Mukta, Latin + Devanagari). See lib/fonts.ts. */
  fontSans: nativeFontFamily,
  /** Display/heading face (Baloo 2, Latin + Devanagari). */
  fontDisplay: nativeFontDisplay,
} as const;

/**
 * Minimum touch target (accessibility rule for the whole app).
 * Stricter than the shared 44pt token floor: mobile keeps 48dp.
 */
export const TOUCH_TARGET = 48;

/**
 * Widest the single content column may grow (tablet/foldable):
 * screen bodies cap at this width and centre instead of
 * stretching cards and text lines across the full window.
 * See lib/responsive.ts for the derived layout decisions.
 */
export const CONTENT_MAX_WIDTH = 640;
