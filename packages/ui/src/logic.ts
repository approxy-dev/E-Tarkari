/**
 * Platform-neutral component logic shared by the web and React Native
 * primitives, so a discount badge or a timeline state can never mean
 * two different things on two surfaces.
 */

/** Whole-percent discount of `price` vs `compareAt`; null when no deal. */
export function discountPercent(
  price: number,
  compareAt: number | null | undefined,
): number | null {
  if (compareAt === null || compareAt === undefined) return null;
  if (!Number.isFinite(price) || !Number.isFinite(compareAt)) return null;
  if (compareAt <= 0 || price < 0 || price >= compareAt) return null;
  return Math.round((1 - price / compareAt) * 100);
}

/**
 * Star fill for a 0–5 rating: five entries, each 0 (empty), 0.5 (half)
 * or 1 (full). Ratings are clamped, never trusted.
 */
export function ratingStars(value: number): Array<0 | 0.5 | 1> {
  const clamped = Number.isFinite(value) ? Math.min(5, Math.max(0, value)) : 0;
  return [0, 1, 2, 3, 4].map((i) => {
    const rest = clamped - i;
    if (rest >= 0.75) return 1;
    if (rest >= 0.25) return 0.5;
    return 0;
  });
}

export type TimelineStepState = 'done' | 'now' | 'todo';

/**
 * Derives timeline states from the index of the current step.
 * `currentIndex` past the end means every step is done (delivered);
 * a negative index means nothing has started yet.
 */
export function timelineStates(stepCount: number, currentIndex: number): TimelineStepState[] {
  return Array.from({ length: Math.max(0, stepCount) }, (_, i) => {
    if (i < currentIndex) return 'done';
    if (i === currentIndex) return 'now';
    return 'todo';
  });
}

/** Clamps a 0–1 progress fraction (free-delivery bar, upload, etc.). */
export function progressFraction(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}
