import { describe, expect, it } from 'vitest';
import {
  validatePolygon,
  validateWeek,
  type GeoJsonPolygon,
  type HoursDay,
} from './store-config.rules.js';

/** A week open 07:00–21:00 daily except Saturday (closed), given out of order. */
function week(overrides: Partial<Record<number, HoursDay['intervals']>> = {}): HoursDay[] {
  return [3, 0, 6, 1, 5, 2, 4].map((dayOfWeek) => ({
    dayOfWeek,
    intervals:
      overrides[dayOfWeek] ?? (dayOfWeek === 6 ? [] : [{ openTime: '07:00', closeTime: '21:00' }]),
  }));
}

describe('validateWeek', () => {
  it('accepts a full week with a closed day and sorts days and intervals', () => {
    const result = validateWeek(
      week({
        1: [
          { openTime: '16:00', closeTime: '21:00' },
          { openTime: '07:00', closeTime: '13:00' },
        ],
      }),
    );
    expect(result.errors).toEqual([]);
    expect(result.days.map((day) => day.dayOfWeek)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(result.days[1]?.intervals).toEqual([
      { openTime: '07:00', closeTime: '13:00' },
      { openTime: '16:00', closeTime: '21:00' },
    ]);
    expect(result.days[6]?.intervals).toEqual([]);
  });

  it('allows adjacent intervals (close = next open)', () => {
    const result = validateWeek(
      week({
        0: [
          { openTime: '07:00', closeTime: '13:00' },
          { openTime: '13:00', closeTime: '21:00' },
        ],
      }),
    );
    expect(result.errors).toEqual([]);
  });

  it('refuses a partial week, a duplicated day and an out-of-range day', () => {
    expect(validateWeek(week().slice(0, 6)).errors).toContainEqual({
      field: 'days',
      rule: 'week_incomplete',
    });
    const duplicated = week();
    duplicated[1] = { dayOfWeek: 3, intervals: [{ openTime: '07:00', closeTime: '21:00' }] };
    expect(validateWeek(duplicated).errors).toContainEqual({
      field: 'days.1.dayOfWeek',
      rule: 'day_duplicated',
    });
    const outOfRange = week();
    outOfRange[0] = { dayOfWeek: 7, intervals: [] };
    expect(validateWeek(outOfRange).errors).toContainEqual({
      field: 'days.0.dayOfWeek',
      rule: 'day_of_week_range',
    });
  });

  it('refuses an all-closed week (zero rows would read as open 24/7)', () => {
    const closed = [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({ dayOfWeek, intervals: [] }));
    expect(validateWeek(closed).errors).toEqual([{ field: 'days', rule: 'hours_empty' }]);
  });

  it('refuses midnight crossing, equal times and malformed times', () => {
    expect(
      validateWeek(week({ 2: [{ openTime: '22:00', closeTime: '02:00' }] })).errors,
    ).toContainEqual(expect.objectContaining({ rule: 'close_not_after_open' }));
    expect(
      validateWeek(week({ 2: [{ openTime: '09:00', closeTime: '09:00' }] })).errors,
    ).toContainEqual(expect.objectContaining({ rule: 'close_not_after_open' }));
    expect(
      validateWeek(week({ 2: [{ openTime: '24:00', closeTime: '23:59' }] })).errors,
    ).toContainEqual(expect.objectContaining({ rule: 'time_format' }));
    expect(
      validateWeek(week({ 2: [{ openTime: '7:00', closeTime: '21:00' }] })).errors,
    ).toContainEqual(expect.objectContaining({ rule: 'time_format' }));
  });

  it('refuses overlapping intervals within a day, including duplicates', () => {
    expect(
      validateWeek(
        week({
          4: [
            { openTime: '09:00', closeTime: '17:00' },
            { openTime: '12:00', closeTime: '20:00' },
          ],
        }),
      ).errors,
    ).toContainEqual(expect.objectContaining({ rule: 'intervals_overlap' }));
    expect(
      validateWeek(
        week({
          4: [
            { openTime: '09:00', closeTime: '17:00' },
            { openTime: '09:00', closeTime: '17:00' },
          ],
        }),
      ).errors,
    ).toContainEqual(expect.objectContaining({ rule: 'intervals_overlap' }));
  });
});

/** A ~2 km square around Kathmandu (28.687, 80.589), counter-clockwise. */
const SQUARE_CCW: GeoJsonPolygon = {
  type: 'Polygon',
  coordinates: [
    [
      [80.579, 28.677],
      [80.599, 28.677],
      [80.599, 28.697],
      [80.579, 28.697],
      [80.579, 28.677],
    ],
  ],
};

describe('validatePolygon', () => {
  it('accepts a CCW square unchanged and counts vertices', () => {
    const result = validatePolygon(SQUARE_CCW);
    expect(result.errors).toEqual([]);
    expect(result.polygon).toEqual(SQUARE_CCW);
    expect(result.vertexCount).toBe(5);
  });

  it('normalizes a clockwise exterior to counter-clockwise', () => {
    const cw: GeoJsonPolygon = {
      type: 'Polygon',
      coordinates: [[...(SQUARE_CCW.coordinates[0] as [number, number][])].reverse()],
    };
    const result = validatePolygon(cw);
    expect(result.errors).toEqual([]);
    expect(result.polygon).toEqual(SQUARE_CCW);
  });

  it('normalizes holes to clockwise and rounds coordinates to 7 decimals', () => {
    const withHole: GeoJsonPolygon = {
      type: 'Polygon',
      coordinates: [
        SQUARE_CCW.coordinates[0] as [number, number][],
        // Hole drawn counter-clockwise with excess precision.
        [
          [80.585123456789, 28.683],
          [80.593, 28.683],
          [80.593, 28.691],
          [80.585123456789, 28.691],
          [80.585123456789, 28.683],
        ],
      ],
    };
    const result = validatePolygon(withHole);
    expect(result.errors).toEqual([]);
    const hole = result.polygon?.coordinates[1] as [number, number][];
    // Reversed to clockwise, closure preserved, precision trimmed.
    expect(hole[0]).toEqual([80.5851235, 28.683]);
    expect(hole[1]).toEqual([80.5851235, 28.691]);
    expect(hole[hole.length - 1]).toEqual(hole[0]);
  });

  it('refuses unclosed, too-short and degenerate rings', () => {
    const unclosed: GeoJsonPolygon = {
      type: 'Polygon',
      coordinates: [
        [
          [80.579, 28.677],
          [80.599, 28.677],
          [80.599, 28.697],
          [80.579, 28.697],
        ],
      ],
    };
    expect(validatePolygon(unclosed).errors).toContainEqual({
      field: 'area.coordinates.0',
      rule: 'polygon_not_closed',
    });

    const triangle: GeoJsonPolygon = {
      type: 'Polygon',
      coordinates: [
        [
          [80.579, 28.677],
          [80.599, 28.677],
          [80.579, 28.677],
        ],
      ],
    };
    expect(validatePolygon(triangle).errors).toContainEqual(
      expect.objectContaining({ rule: 'polygon_ring_too_short' }),
    );

    const line: GeoJsonPolygon = {
      type: 'Polygon',
      coordinates: [
        [
          [80.579, 28.677],
          [80.589, 28.687],
          [80.599, 28.697],
          [80.579, 28.677],
        ],
      ],
    };
    expect(validatePolygon(line).errors).toContainEqual(
      expect.objectContaining({ rule: 'polygon_degenerate' }),
    );
  });

  it('refuses vertices outside Nepal, including swapped lat/lng', () => {
    const swapped: GeoJsonPolygon = {
      type: 'Polygon',
      coordinates: [
        [
          [28.677, 80.579],
          [28.697, 80.579],
          [28.697, 80.599],
          [28.677, 80.599],
          [28.677, 80.579],
        ],
      ],
    };
    const result = validatePolygon(swapped);
    expect(result.polygon).toBeNull();
    expect(result.errors).toContainEqual(expect.objectContaining({ rule: 'outside_nepal' }));
  });

  it('refuses more than the position cap', () => {
    const ring: [number, number][] = [];
    for (let i = 0; i < 501; i++) {
      const angle = (i / 501) * Math.PI * 2;
      ring.push([80.589 + Math.cos(angle) * 0.01, 28.687 + Math.sin(angle) * 0.01]);
    }
    ring.push(ring[0] as [number, number]);
    expect(validatePolygon({ type: 'Polygon', coordinates: [ring] }).errors).toContainEqual(
      expect.objectContaining({ rule: 'max_positions_500' }),
    );
  });
});
