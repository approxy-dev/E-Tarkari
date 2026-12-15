import { CONTENT_MAX_WIDTH } from './theme';

/**
 * Responsive layout decisions (pure, unit-tested): the app is a
 * single-column phone layout that must stay usable at 320pt,
 * with large system fonts and long Nepali strings, and must not
 * stretch into unreadable full-width cards on tablets/foldables
 * (content is capped at CONTENT_MAX_WIDTH and centred).
 *
 * Screens feed these helpers `useWindowDimensions()` (or an
 * onLayout-measured container width) so rotation, split-screen
 * and foldable posture changes re-layout instead of clipping.
 */

/** Horizontal page padding every screen body uses. */
export const SCREEN_PADDING = 20;

/** Gap between category tiles on the home grid. */
export const CATEGORY_GRID_GAP = 12;

/**
 * Font-scale caps for chrome that breaks when it grows without
 * bound (badges beside a truncating title, letter-spaced codes).
 * Body text is never capped: it wraps and containers use
 * minHeight, so system font scaling stays fully honoured there.
 */
export const BADGE_MAX_FONT_SCALE = 1.3;
export const CHIP_MAX_FONT_SCALE = 1.4;
export const CODE_MAX_FONT_SCALE = 1.2;

/**
 * Usable content width inside the centred, capped column:
 * window width minus page padding, never wider than the cap.
 */
export function contentInnerWidth(windowWidth: number): number {
  return Math.max(0, Math.min(windowWidth, CONTENT_MAX_WIDTH) - SCREEN_PADDING * 2);
}

/**
 * Category grid columns for a given inner width. Tiles keep at
 * least ~80pt so a two-line Nepali category name fits; the old
 * fixed 31%-width tiles plus gaps overflowed the row below
 * ~390pt and silently wrapped to two ragged columns.
 */
export function categoryColumns(innerWidth: number): number {
  const minTileWidth = 80;
  const columns = Math.floor((innerWidth + CATEGORY_GRID_GAP) / (minTileWidth + CATEGORY_GRID_GAP));
  return Math.min(6, Math.max(1, columns));
}

/** Exact tile width so a full row plus gaps fills the inner width. */
export function gridTileWidth(innerWidth: number, columns: number, gap: number): number {
  if (columns <= 1) return innerWidth;
  return (innerWidth - gap * (columns - 1)) / columns;
}

/**
 * Tab label size: six text-only customer tabs get ~53pt each at
 * 320pt, where the 14pt labels ("Favorites", "मनपर्ने सामान")
 * truncate. Shrink the base size on narrow windows; system font
 * scaling still applies on top (React Navigation offers no
 * multiplier cap for tab labels, only on/off).
 */
export function tabLabelFontSize(windowWidth: number, tabCount: number): number {
  const perTab = tabCount > 0 ? windowWidth / tabCount : windowWidth;
  if (perTab < 60) return 12;
  if (perTab < 70) return 13;
  return 14;
}

/**
 * Banner slide image height: proportional to the slide so a
 * tablet-width slide is not a 160pt letterbox crop, clamped so
 * small phones keep a useful image and tablets stay banner-like.
 */
export function bannerSlideHeight(slideWidth: number): number {
  return Math.min(240, Math.max(140, Math.round(slideWidth * 0.46)));
}
