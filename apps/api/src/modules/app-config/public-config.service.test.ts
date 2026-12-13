import { describe, expect, it, vi } from 'vitest';
import type { DbService } from '../../db/db.service.js';
import { PublicConfigService } from './public-config.service.js';

/**
 * The settings reader is small, but two of its behaviours matter:
 *
 *  - a missing or malformed row must not stop every installed app from starting,
 *    so the defaults are returned rather than an exception; and
 *  - the query must be the parameterless, index-backed lookup it claims to be,
 *    not a `SELECT *` over the settings table.
 *
 * A hand-written stub is used instead of the real service: the point is the
 * mapping from rows to the response, and a database would not make that clearer.
 */

/** A `DbService` whose `query` returns these rows, recording the SQL it saw. */
function dbReturning(rows: Array<{ key: string; value: unknown }>) {
  const query = vi.fn(async () => rows);
  return { service: { query } as unknown as DbService, query };
}

describe('PublicConfigService', () => {
  it('returns the seeded values', async () => {
    const { service } = dbReturning([
      { key: 'min_app_version', value: { android: '1.0.0', ios: '1.0.0' } },
      { key: 'maintenance_mode', value: false },
    ]);

    await expect(new PublicConfigService(service).read()).resolves.toEqual({
      minAppVersion: { android: '1.0.0', ios: '1.0.0' },
      maintenance: false,
    });
  });

  it('reports maintenance mode when the setting is true', async () => {
    const { service } = dbReturning([{ key: 'maintenance_mode', value: true }]);
    const result = await new PublicConfigService(service).read();
    expect(result.maintenance).toBe(true);
  });

  it('falls back to no minimum when the version row is absent', async () => {
    // An empty settings table is a fresh database, not an outage. Returning an
    // error here would make every app fail to launch.
    const { service } = dbReturning([]);
    await expect(new PublicConfigService(service).read()).resolves.toEqual({
      minAppVersion: { android: '0.0.0', ios: '0.0.0' },
      maintenance: false,
    });
  });

  it('does not throw when min_app_version holds the wrong type', async () => {
    // `value` is JSONB: an operator can store a string, a number or an array.
    // None of those may crash the endpoint.
    const { service } = dbReturning([{ key: 'min_app_version', value: 'not-an-object' }]);
    await expect(new PublicConfigService(service).read()).resolves.toEqual({
      minAppVersion: { android: '0.0.0', ios: '0.0.0' },
      maintenance: false,
    });
  });

  it('keeps one platform when the other is missing', async () => {
    const { service } = dbReturning([{ key: 'min_app_version', value: { android: '2.1.0' } }]);
    const result = await new PublicConfigService(service).read();
    expect(result.minAppVersion).toEqual({ android: '2.1.0', ios: '0.0.0' });
  });

  it('only treats a JSON true as maintenance, not the string "true"', async () => {
    // `platform_settings` stores JSONB, so a boolean is a boolean. Accepting the
    // string would mean the column contains two representations of one value.
    const { service } = dbReturning([{ key: 'maintenance_mode', value: 'true' }]);
    const result = await new PublicConfigService(service).read();
    expect(result.maintenance).toBe(false);
  });

  it('reads only the two keys it exposes', async () => {
    const { service, query } = dbReturning([]);
    await new PublicConfigService(service).read();
    const [sql, params] = query.mock.calls[0] as unknown as [string, unknown[]];
    expect(sql).toMatch(/platform_settings/);
    expect(sql).toMatch(/key IN/);
    expect(params).toBeUndefined();
    // A `SELECT *` would make every future settings row world-readable by
    // accident, which is the mistake this assertion exists to prevent.
    expect(sql).not.toMatch(/SELECT\s+\*/i);
  });
});
