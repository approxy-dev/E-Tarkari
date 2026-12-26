import { colors, nativeFontDisplay, nativeFontFamily } from '@etarkari/ui';

/**
 * E-Rider palette: Boss's identity guide (Logo E-Rider sheet) on top
 * of the shared tokens — Forest Night #0C3320 headers/tiles, Signal
 * Marigold #FF8A1F action orange, Online Lime #22C55E status, cream
 * #FAF9F6 base. The customer app keeps the shared E-Tarkari tokens;
 * only this binary re-skins. Contrast rules that travel with it:
 * white text sits on deep/primary, never on orange/lime (ink text on
 * orange instead); small orange/green text uses the darker shared
 * orangeText/freshText values; Online Lime is a status dot/pill on
 * Forest Night, never body text on cream.
 */
export const theme = {
  primary: colors.primary,
  /** Forest Night — headers, brand tile, profile card. */
  deep: '#0C3320',
  /** Online Lime — status dot/pill/switch track on deep. */
  fresh: '#22C55E',
  freshText: colors.freshText,
  lime: '#22C55E',
  /** Signal Marigold — earnings hero, accept/deposit CTAs, bars. */
  orange: '#FF8A1F',
  orangeSoft: '#FFF1E2',
  /** Stitch CTA brown-orange (white text, = orangeText contrast). */
  cta: colors.orangeText,
  /** Peach COD/offline surface from the Stitch rider screens. */
  peach: '#FDEBD9',
  orangeText: colors.orangeText,
  cream: '#FAF7F0',
  card: colors.surface,
  ink: colors.ink,
  muted: colors.muted,
  border: '#E7E2D6',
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

/** Soft Stitch card shadow (white cards on cream). */
export const cardShadow = {
  shadowColor: '#0C3320',
  shadowOpacity: 0.07,
  shadowRadius: 12,
  shadowOffset: { width: 0, height: 4 },
  elevation: 2,
} as const;
