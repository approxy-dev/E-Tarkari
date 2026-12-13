import { NEPAL_BOUNDS, type ValidationFieldError } from '@etarkari/shared/constants';

/**
 * Pure validation/normalization for store operations config (T3.04):
 * the weekly hours grid and delivery-zone polygons. The Zod schemas
 * check shape; these functions check meaning, returning the same
 * `{ field, rule }` pairs the validation pipe produces so the service
 * can throw one `VALIDATION_ERROR` either way. Database-only facts
 * (polygon self-intersection, area) are checked in SQL by the service.
 */

// ---- store hours -----------------------------------------------------------

/** One opening interval, store-local `HH:MM`. Never crosses midnight. */
export interface HoursInterval {
  openTime: string;
  closeTime: string;
}

/** One day of the week grid. `dayOfWeek` 0 = Sunday … 6 = Saturday. */
export interface HoursDay {
  dayOfWeek: number;
  intervals: HoursInterval[];
}

/** Split shifts are real (morning/evening); eight intervals is generous sanity. */
export const MAX_INTERVALS_PER_DAY = 8;

const TIME_SHAPE = /^([01]\d|2[0-3]):[0-5]\d$/;

function timeToMinutes(time: string): number {
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
}

export interface WeekValidation {
  /** The week sorted by day, intervals sorted by opening time. Empty when invalid. */
  days: HoursDay[];
  errors: ValidationFieldError[];
}

/**
 * Validates a replace-the-week payload against `store_hours` semantics:
 *
 *   - exactly seven day entries, each `dayOfWeek` 0–6 exactly once — a
 *     partial week would silently close the omitted days, so omission
 *     is refused rather than interpreted;
 *   - a day with no intervals is closed that day (there is no closed
 *     flag in the schema; absence is the flag);
 *   - **at least one interval in the week.** Zero rows is what
 *     `store_is_open_now()` reads as "no hours configured, open around
 *     the clock" — accepting an all-closed week would invert the
 *     owner's intent into 24/7. Closing entirely is the store
 *     open/close switch, not an empty grid;
 *   - `closeTime > openTime` per interval (the schema's CHECK): hours
 *     do not cross midnight, so a 22:00–02:00 night store is two
 *     intervals on adjacent days and `24:00` is not a time here;
 *   - intervals within a day must not overlap (adjacent is fine:
 *     closing at 13:00 and reopening at 13:00 is one shift written as
 *     two). The schema's unique is `(store, day, open_time)`, which
 *     alone would let 09:00–17:00 and 12:00–20:00 coexist.
 */
export function validateWeek(input: readonly HoursDay[]): WeekValidation {
  const errors: ValidationFieldError[] = [];

  if (input.length !== 7) {
    errors.push({ field: 'days', rule: 'week_incomplete' });
  }
  const seenDays = new Set<number>();
  input.forEach((day, index) => {
    if (!Number.isInteger(day.dayOfWeek) || day.dayOfWeek < 0 || day.dayOfWeek > 6) {
      errors.push({ field: `days.${index}.dayOfWeek`, rule: 'day_of_week_range' });
    } else if (seenDays.has(day.dayOfWeek)) {
      errors.push({ field: `days.${index}.dayOfWeek`, rule: 'day_duplicated' });
    }
    seenDays.add(day.dayOfWeek);
  });
  if (input.length === 7 && seenDays.size !== 7 && errors.length === 0) {
    errors.push({ field: 'days', rule: 'week_incomplete' });
  }

  let totalIntervals = 0;
  const days: HoursDay[] = input.map((day, dayIndex) => {
    if (day.intervals.length > MAX_INTERVALS_PER_DAY) {
      errors.push({
        field: `days.${dayIndex}.intervals`,
        rule: `max_length_${MAX_INTERVALS_PER_DAY}`,
      });
    }
    totalIntervals += day.intervals.length;

    const intervals = day.intervals.map((interval, intervalIndex) => {
      for (const key of ['openTime', 'closeTime'] as const) {
        if (!TIME_SHAPE.test(interval[key])) {
          errors.push({
            field: `days.${dayIndex}.intervals.${intervalIndex}.${key}`,
            rule: 'time_format',
          });
        }
      }
      if (
        TIME_SHAPE.test(interval.openTime) &&
        TIME_SHAPE.test(interval.closeTime) &&
        timeToMinutes(interval.closeTime) <= timeToMinutes(interval.openTime)
      ) {
        errors.push({
          field: `days.${dayIndex}.intervals.${intervalIndex}.closeTime`,
          rule: 'close_not_after_open',
        });
      }
      return { openTime: interval.openTime, closeTime: interval.closeTime };
    });

    intervals.sort((a, b) => timeToMinutes(a.openTime) - timeToMinutes(b.openTime));
    for (let i = 1; i < intervals.length; i++) {
      const previous = intervals[i - 1] as HoursInterval;
      const current = intervals[i] as HoursInterval;
      if (
        TIME_SHAPE.test(previous.closeTime) &&
        TIME_SHAPE.test(current.openTime) &&
        timeToMinutes(current.openTime) < timeToMinutes(previous.closeTime)
      ) {
        errors.push({ field: `days.${dayIndex}.intervals`, rule: 'intervals_overlap' });
        break;
      }
    }
    return { dayOfWeek: day.dayOfWeek, intervals };
  });

  if (totalIntervals === 0) {
    errors.push({ field: 'days', rule: 'hours_empty' });
  }

  days.sort((a, b) => a.dayOfWeek - b.dayOfWeek);
  return { days: errors.length === 0 ? days : [], errors };
}

// ---- delivery-zone polygons --------------------------------------------------

/** A GeoJSON position: `[longitude, latitude]` — longitude first. */
export type GeoJsonPosition = [number, number];

export interface GeoJsonPolygon {
  type: 'Polygon';
  coordinates: GeoJsonPosition[][];
}

/** Bounds the payload and the geometry work one zone can demand. */
export const MAX_POLYGON_POSITIONS = 500;
/** A delivery zone smaller than 10 m × 10 m is a drawing mistake. */
export const MIN_ZONE_AREA_M2 = 100;
/** Sanity ceiling: 10,000 km² dwarfs any store's delivery radius. */
export const MAX_ZONE_AREA_M2 = 10_000_000_000;

/** Signed area in the lng/lat plane; positive is counter-clockwise. */
function signedArea(ring: readonly GeoJsonPosition[]): number {
  let sum = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const [x1, y1] = ring[i] as GeoJsonPosition;
    const [x2, y2] = ring[i + 1] as GeoJsonPosition;
    sum += x1 * y2 - x2 * y1;
  }
  return sum / 2;
}

function round7(value: number): number {
  return Math.round(value * 1e7) / 1e7;
}

export interface PolygonValidation {
  /** Normalized polygon (winding, precision), or null when invalid. */
  polygon: GeoJsonPolygon | null;
  vertexCount: number;
  errors: ValidationFieldError[];
}

/**
 * Validates and normalizes a zone polygon before it reaches PostGIS:
 *
 *   - every ring has ≥ 4 positions and is closed (first = last);
 *   - every vertex is inside Nepal (`NEPAL_BOUNDS`, the same box store
 *     pins and addresses use) — a swapped lat/lng pair lands outside it
 *     and is refused instead of stored on another continent;
 *   - total positions capped; no ring is degenerate (zero signed area,
 *     e.g. all points on one line);
 *   - winding normalized to RFC 7946 right-hand rule (exterior
 *     counter-clockwise, holes clockwise in the lng/lat plane) and
 *     coordinates rounded to 7 decimals (~1 cm), so what is stored and
 *     returned is canonical whatever the client drew. (The
 *     geometry→geography cast also normalizes to the smaller area —
 *     verified against the live database — but the API does not rely
 *     on that silently.)
 *
 * Self-intersection, holes outside the exterior and the area bounds
 * are PostGIS facts (`ST_IsValid`, `ST_Area`) checked by the service
 * in the same transaction; reimplementing planar topology here would
 * be a second, worse geometry engine.
 */
export function validatePolygon(input: GeoJsonPolygon, field = 'area'): PolygonValidation {
  const errors: ValidationFieldError[] = [];
  const rings = input.coordinates;

  if (!Array.isArray(rings) || rings.length === 0) {
    return { polygon: null, vertexCount: 0, errors: [{ field, rule: 'polygon_rings_required' }] };
  }

  let vertexCount = 0;
  const normalized: GeoJsonPosition[][] = [];

  rings.forEach((ring, ringIndex) => {
    const ringField = `${field}.coordinates.${ringIndex}`;
    if (!Array.isArray(ring) || ring.length < 4) {
      errors.push({ field: ringField, rule: 'polygon_ring_too_short' });
      return;
    }
    vertexCount += ring.length;

    const positions: GeoJsonPosition[] = [];
    ring.forEach((position, positionIndex) => {
      const [lng, lat] = position;
      if (
        typeof lng !== 'number' ||
        typeof lat !== 'number' ||
        !Number.isFinite(lng) ||
        !Number.isFinite(lat)
      ) {
        errors.push({ field: `${ringField}.${positionIndex}`, rule: 'polygon_position_invalid' });
        return;
      }
      if (
        lat < NEPAL_BOUNDS.minLat ||
        lat > NEPAL_BOUNDS.maxLat ||
        lng < NEPAL_BOUNDS.minLng ||
        lng > NEPAL_BOUNDS.maxLng
      ) {
        errors.push({ field: `${ringField}.${positionIndex}`, rule: 'outside_nepal' });
      }
      positions.push([round7(lng), round7(lat)]);
    });
    if (positions.length !== ring.length) return;

    const first = positions[0] as GeoJsonPosition;
    const last = positions[positions.length - 1] as GeoJsonPosition;
    if (first[0] !== last[0] || first[1] !== last[1]) {
      errors.push({ field: ringField, rule: 'polygon_not_closed' });
      return;
    }

    const distinct = new Set(positions.slice(0, -1).map(([lng, lat]) => `${lng},${lat}`));
    if (distinct.size < 3) {
      errors.push({ field: ringField, rule: 'polygon_degenerate' });
      return;
    }
    const area = signedArea(positions);
    if (area === 0) {
      errors.push({ field: ringField, rule: 'polygon_degenerate' });
      return;
    }

    // RFC 7946: exterior counter-clockwise (positive), holes clockwise.
    const wantPositive = ringIndex === 0;
    normalized.push(area > 0 === wantPositive ? positions : [...positions].reverse());
  });

  if (vertexCount > MAX_POLYGON_POSITIONS) {
    errors.push({ field, rule: `max_positions_${MAX_POLYGON_POSITIONS}` });
  }

  if (errors.length > 0) return { polygon: null, vertexCount, errors };
  return { polygon: { type: 'Polygon', coordinates: normalized }, vertexCount, errors };
}
