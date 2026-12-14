import { describe, expect, it } from 'vitest';
import { UpdatePlatformSettingsBodySchema } from './admin-settings.schema.js';

const parse = (body: unknown) => UpdatePlatformSettingsBodySchema.safeParse(body);

describe('UpdatePlatformSettingsBodySchema', () => {
  it('accepts an empty patch and every key at a valid value', () => {
    expect(parse({}).success).toBe(true);
    const result = parse({
      cod_enabled: false,
      maintenance_mode: true,
      default_store_commission_pct: 12.5,
      default_rider_commission_pct: 90,
      weight_tolerance_pct: 7.5,
      order_accept_timeout_minutes: 45,
      dispatch_radius_m: 7500,
      stale_ready_order_alert_minutes: 20,
      support_phone: '9812345678',
      default_language: 'en',
      min_app_version: { android: '1.2.0', ios: '1.2.1' },
    });
    expect(result.success).toBe(true);
    if (result.success) {
      // The support phone is normalized to E.164 by the schema.
      expect(result.data.support_phone).toBe('+9779812345678');
    }
    expect(parse({ support_phone: '' }).success).toBe(true);
  });

  it('rejects unknown keys, naming them', () => {
    const result = parse({ internal_secret: true });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.code).toBe('unrecognized_keys');
    }
  });

  it('rejects wrong shapes per key', () => {
    for (const body of [
      { cod_enabled: 'false' },
      { maintenance_mode: 1 },
      { default_language: 'fr' },
      { support_phone: '12345' },
      { support_phone: '+14155552671' },
      { min_app_version: { android: '1.2', ios: '1.2.0' } },
      { min_app_version: { android: '1.2.0' } },
      { min_app_version: '1.2.0' },
      { dispatch_radius_m: 5000.5 },
    ]) {
      expect(parse(body).success, JSON.stringify(body)).toBe(false);
    }
  });

  it('enforces the consumer bounds', () => {
    for (const body of [
      { default_store_commission_pct: -1 },
      { default_store_commission_pct: 100.01 },
      { default_rider_commission_pct: 10.123 },
      { weight_tolerance_pct: -0.5 },
      { weight_tolerance_pct: 51 },
      { order_accept_timeout_minutes: 4 },
      { order_accept_timeout_minutes: 1441 },
      { dispatch_radius_m: 99 },
      { dispatch_radius_m: 50_001 },
      { stale_ready_order_alert_minutes: 4 },
      { stale_ready_order_alert_minutes: 241 },
    ]) {
      expect(parse(body).success, JSON.stringify(body)).toBe(false);
    }
    // Boundaries themselves are valid.
    for (const body of [
      { default_store_commission_pct: 0 },
      { default_rider_commission_pct: 100 },
      { weight_tolerance_pct: 0 },
      { weight_tolerance_pct: 50 },
      { order_accept_timeout_minutes: 5 },
      { order_accept_timeout_minutes: 1440 },
      { dispatch_radius_m: 100 },
      { dispatch_radius_m: 50_000 },
      { stale_ready_order_alert_minutes: 5 },
      { stale_ready_order_alert_minutes: 240 },
    ]) {
      expect(parse(body).success, JSON.stringify(body)).toBe(true);
    }
  });
});
