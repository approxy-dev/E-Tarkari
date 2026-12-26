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
  /** Stitch page background: Boss cream on every customer screen. */
  page: colors.cream,
  /** Stitch bottom-nav inactive + secondary text on white. */
  inactive: '#7A7F7A',
  /** Stitch offline banner wash (pale harvest, ink text). */
  offlineWash: '#FFF3E2',
  offlineBorder: '#F3D9B8',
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

/**
 * Stitch customer geometry (2026-12-26 screens): 20dp page margins,
 * 16-18dp white cards, 13-14dp controls, pill chips, and one soft
 * green-tinted card shadow. Screens spread `cardShadow` into card
 * styles instead of inventing per-screen elevations.
 */
export const stitch = {
  pagePadding: 20,
  cardRadius: 18,
  controlRadius: 14,
  inputRadius: 13,
  headerHeight: 64,
  tabBarHeight: 76,
} as const;

export const cardShadow = {
  shadowColor: '#0B5D2E',
  shadowOffset: { width: 0, height: 2 },
  shadowOpacity: 0.07,
  shadowRadius: 10,
  elevation: 2,
} as const;
