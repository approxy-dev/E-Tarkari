import { describe, expect, it, vi } from 'vitest';
import type { AppConfig } from '../../config/config.module.js';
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

/** Provider flags come from env config (T11.05); both off by default. */
const config = {
  ESEWA_ENABLED: false,
  KHALTI_ENABLED: false,
  EMAIL_VERIFICATION_ENABLED: true,
  SMS_VERIFICATION_ENABLED: false,
} as unknown as AppConfig;

function reader(service: DbService, cfg: AppConfig = config): PublicConfigService {
  return new PublicConfigService(service, cfg);
}

describe('PublicConfigService', () => {
  it('returns the seeded values', async () => {
    const { service } = dbReturning([
      { key: 'min_app_version', value: { android: '1.0.0', ios: '1.0.0' } },
      { key: 'maintenance_mode', value: false },
    ]);

    await expect(reader(service).read()).resolves.toEqual({
      minAppVersion: { android: '1.0.0', ios: '1.0.0' },
      maintenance: false,
      maintenanceMode: false,
      supportPhone: '',
      defaultLanguage: 'ne',
      codEnabled: true,
      esewaEnabled: false,
      khaltiEnabled: false,
      emailVerificationEnabled: true,
      whatsappVerificationEnabled: false,
      smsVerificationEnabled: false,
    });
  });

  it('reports maintenance mode when the setting is true', async () => {
    const { service } = dbReturning([{ key: 'maintenance_mode', value: true }]);
    const result = await reader(service).read();
    expect(result.maintenance).toBe(true);
    expect(result.maintenanceMode).toBe(true);
  });

  it('falls back to no minimum when the version row is absent', async () => {
    // An empty settings table is a fresh database, not an outage. Returning an
    // error here would make every app fail to launch.
    const { service } = dbReturning([]);
    await expect(reader(service).read()).resolves.toEqual({
      minAppVersion: { android: '0.0.0', ios: '0.0.0' },
      maintenance: false,
      maintenanceMode: false,
      supportPhone: '',
      defaultLanguage: 'ne',
      codEnabled: true,
      esewaEnabled: false,
      khaltiEnabled: false,
      emailVerificationEnabled: true,
      whatsappVerificationEnabled: false,
      smsVerificationEnabled: false,
    });
  });

  it('does not throw when min_app_version holds the wrong type', async () => {
    // `value` is JSONB: an operator can store a string, a number or an array.
    // None of those may crash the endpoint.
    const { service } = dbReturning([{ key: 'min_app_version', value: 'not-an-object' }]);
    const result = await reader(service).read();
    expect(result.minAppVersion).toEqual({ android: '0.0.0', ios: '0.0.0' });
    expect(result.maintenance).toBe(false);
  });

  it('keeps one platform when the other is missing', async () => {
    const { service } = dbReturning([{ key: 'min_app_version', value: { android: '2.1.0' } }]);
    const result = await reader(service).read();
    expect(result.minAppVersion).toEqual({ android: '2.1.0', ios: '0.0.0' });
  });

  it('only treats a JSON true as maintenance, not the string "true"', async () => {
    // `platform_settings` stores JSONB, so a boolean is a boolean. Accepting the
    // string would mean the column contains two representations of one value.
    const { service } = dbReturning([{ key: 'maintenance_mode', value: 'true' }]);
    const result = await reader(service).read();
    expect(result.maintenance).toBe(false);
  });

  it('reads only the five keys it exposes', async () => {
    const { service, query } = dbReturning([]);
    await reader(service).read();
    const [sql, params] = query.mock.calls[0] as unknown as [string, unknown[]];
    expect(sql).toMatch(/platform_settings/);
    expect(sql).toMatch(/key IN/);
    expect(params).toBeUndefined();
    // A `SELECT *` would make every future settings row world-readable by
    // accident, which is the mistake this assertion exists to prevent.
    expect(sql).not.toMatch(/SELECT\s+\*/i);
    // Exactly the public allowlist — no commission, radius or
    // tolerance key may ride along.
    for (const key of [
      'min_app_version',
      'maintenance_mode',
      'support_phone',
      'default_language',
      'cod_enabled',
    ]) {
      expect(sql).toContain(`'${key}'`);
    }
    expect(sql).not.toMatch(/commission|dispatch_radius|weight_tolerance|timeout/);
  });

  it('publishes support phone, language and COD state (T7.02)', async () => {
    const { service } = dbReturning([
      { key: 'support_phone', value: '+9779812345678' },
      { key: 'default_language', value: 'en' },
      { key: 'cod_enabled', value: false },
    ]);
    const result = await reader(service).read();
    expect(result.supportPhone).toBe('+9779812345678');
    expect(result.defaultLanguage).toBe('en');
    expect(result.codEnabled).toBe(false);
  });

  it('falls back per key on malformed T7.02 values', async () => {
    const { service } = dbReturning([
      { key: 'support_phone', value: 9812345678 },
      { key: 'default_language', value: 'fr' },
      // Present but not JSON true: COD fails closed, like placement.
      { key: 'cod_enabled', value: 'true' },
    ]);
    const result = await reader(service).read();
    expect(result.supportPhone).toBe('');
    expect(result.defaultLanguage).toBe('ne');
    expect(result.codEnabled).toBe(false);
  });
  it('publishes WhatsApp verification only when fully configured', async () => {
    const { service } = dbReturning([]);
    const partial = await reader(service, {
      ...config,
      WHATSAPP_ACCESS_TOKEN: 'example-token',
    } as unknown as AppConfig).read();
    expect(partial.whatsappVerificationEnabled).toBe(false);
    const full = await reader(service, {
      ...config,
      WHATSAPP_PHONE_NUMBER_ID: '123456789012345',
      WHATSAPP_ACCESS_TOKEN: 'example-token',
      WHATSAPP_OTP_TEMPLATE_NAME: 'etarkari_otp',
    } as unknown as AppConfig).read();
    expect(full.whatsappVerificationEnabled).toBe(true);
    expect(full.emailVerificationEnabled).toBe(true);
  });

  it('publishes provider enablement from config (T11.05)', async () => {
    const { service } = dbReturning([]);
    const result = await reader(service, {
      ESEWA_ENABLED: true,
      KHALTI_ENABLED: false,
    } as unknown as AppConfig).read();
    expect(result.esewaEnabled).toBe(true);
    expect(result.khaltiEnabled).toBe(false);
  });
});
