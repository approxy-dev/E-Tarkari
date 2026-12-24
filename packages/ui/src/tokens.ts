/**
 * E-Tarkari design tokens — the single source of truth for every surface
 * (customer web, admin console, E-Tarkari mobile, E-Rider mobile).
 *
 * Brand values are Boss's own (logo: green location pin + leaf + "e"
 * swirl): dark green primary, fresh green actions, lime accents, harvest
 * orange reserved for offers/prices/COD alerts, cream background.
 *
 * Usage rules that travel with the palette (contrast verified in the
 * Phase 8 accessibility pass):
 * - White text sits on `primary`/`deep`/`freshText`/`orangeText`,
 *   never on `fresh` (3.47:1), `orange` (3.11:1) or `lime`
 *   (1.88:1); lime is a badge background under deep text, and
 *   `fresh`/`orange` are non-text accents (bars, dots, borders).
 * - Small orange/green text uses `orangeText` (#9A540E, 5.76:1 on
 *   white) / `freshText` (#147A38, 5.43:1); ratios are pinned by
 *   the contrast regression test in tokens.test.ts.
 * - `muted` on cream is 5.31:1; `ink` on cream is 14.85:1.
 *
 * `tokens.css` (package root) mirrors these values as CSS variables for
 * web/admin; a unit test fails if the two drift apart. React Native
 * components read this file directly.
 */
export const colors = {
  /** Brand dark green — headers, primary buttons, headings. */
  primary: '#0B5D2E',
  /** Deepest green — header gradients, footer, text on lime. */
  deep: '#073F1F',
  /** Fresh green — active states, success, large accents. Never text. */
  fresh: '#1E9E4A',
  /** Darker fresh for small green text / white-on-green (WCAG AA). */
  freshText: '#147A38',
  /** Lime — badges under deep text, chart highlights. Never text. */
  lime: '#9ACD32',
  /** Harvest orange — offers, prices, COD alerts only. */
  orange: '#D97A16',
  /** Darker orange for small orange text (WCAG AA on white/cream). */
  orangeText: '#9A540E',
  /** Pale orange wash behind orange badges/text. */
  orangeSoft: '#FBE3C8',
  /** Page background. */
  cream: '#FAF7F0',
  /** Card / raised surface. */
  surface: '#FFFFFF',
  /** Primary text. */
  ink: '#14261A',
  /** Secondary text (5.31:1 on cream). */
  muted: '#5A6B5E',
  /** Hairline borders. */
  border: '#E3E8DF',
  /** Pale green wash for selected/soft surfaces. */
  soft: '#EEF6E9',
  /** Error / destructive text. */
  danger: '#B3261E',
  /** Text on primary/deep surfaces. */
  onPrimary: '#FFFFFF',
} as const;

export type ColorToken = keyof typeof colors;

/** Type scale (px/pt). Devanagari-capable stack; see `fontFamily`. */
export const fontSize = {
  caption: 12,
  small: 12.5,
  body: 13.5,
  bodyLarge: 15,
  title: 17,
  heading: 21,
  display: 24,
} as const;

export const fontWeight = {
  regular: 400,
  medium: 500,
  semibold: 600,
  bold: 700,
  extrabold: 800,
} as const;

/**
 * Type pairing (Boss order 2026-12-24): Baloo 2 for display/headings,
 * Mukta for body/UI. Both are Ek Type designs with full Latin +
 * Devanagari coverage (incl. ₹), SIL OFL 1.1, so English and Nepali
 * share one voice instead of Nepali falling back to a system face
 * with different metrics. Baloo 2's rounded, market-stall warmth is
 * the distinctive brand voice; Mukta stays clean and compact for
 * prices, tables and dense console/app UI. Weights in use:
 * Mukta 400/500/600/700/800 (web/admin), 400/600/700/800 (native);
 * Baloo 2 600/700/800 (variable on web/admin, static TTFs native).
 * The fallback stack stays Devanagari-capable for glyphs neither
 * face carries (★, ✓, ♥ render from the system font).
 */
export const fontFamily =
  "'Mukta', 'Noto Sans Devanagari', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif";

/** Display/headings stack (Baloo 2), same fallbacks as `fontFamily`. */
export const fontDisplay =
  "'Baloo 2', 'Mukta', 'Noto Sans Devanagari', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif";

/**
 * React Native family names (expo-font registration names in each
 * app's `src/lib/fonts.ts`); native styles take one family, no stack.
 */
export const nativeFontFamily = 'Mukta';
export const nativeFontDisplay = 'Baloo 2';

/** 4-pt spacing grid. Every margin/padding/gap is a multiple of 4. */
export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
  xxxl: 32,
  huge: 40,
  giant: 48,
} as const;

/** Corner radii: controls < cards < panels < sheets. */
export const radius = {
  sm: 8,
  control: 11,
  card: 16,
  panel: 18,
  sheet: 22,
  pill: 999,
} as const;

/** Soft elevation. Web uses the shadow strings; native maps to shadow*. */
export const elevation = {
  none: 'none',
  card: '0 1px 3px rgb(11 93 46 / 0.08), 0 4px 14px rgb(11 93 46 / 0.06)',
  raised: '0 6px 24px rgb(11 93 46 / 0.14)',
} as const;

/** Minimum tap/click target. Nothing interactive is smaller than this. */
export const tapTarget = 44;

/** Motion: one easing curve, short feedback / longer entrances. */
export const motion = {
  easing: 'cubic-bezier(0.2, 0, 0, 1)',
  fastMs: 120,
  baseMs: 200,
  slowMs: 320,
} as const;

/** Breakpoints shared by web/admin layouts (px). */
export const breakpoints = {
  mobile: 390,
  tablet: 768,
  desktop: 1024,
  wide: 1280,
} as const;

export const tokens = {
  colors,
  fontSize,
  fontWeight,
  fontFamily,
  fontDisplay,
  nativeFontFamily,
  nativeFontDisplay,
  spacing,
  radius,
  elevation,
  tapTarget,
  motion,
  breakpoints,
} as const;
