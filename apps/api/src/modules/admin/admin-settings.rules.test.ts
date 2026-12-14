import { describe, expect, it } from 'vitest';
import {
  PLATFORM_SETTINGS_CATALOG,
  PLATFORM_SETTING_KEYS,
  auditSettingValue,
  settingValuesEqual,
} from './admin-settings.rules.js';

describe('platform settings catalog', () => {
  it('allowlist is exactly the eleven seeded keys, no duplicates', () => {
    expect([...PLATFORM_SETTING_KEYS].sort()).toEqual(
      [
        'cod_enabled',
        'default_language',
        'default_rider_commission_pct',
        'default_store_commission_pct',
        'dispatch_radius_m',
        'maintenance_mode',
        'min_app_version',
        'order_accept_timeout_minutes',
        'stale_ready_order_alert_minutes',
        'support_phone',
        'weight_tolerance_pct',
      ].sort(),
    );
    expect(new Set(PLATFORM_SETTING_KEYS).size).toBe(PLATFORM_SETTING_KEYS.length);
    for (const definition of PLATFORM_SETTINGS_CATALOG) {
      expect(definition.description.length).toBeGreaterThan(0);
    }
  });

  it('defaults are the migration seeds', () => {
    const byKey = new Map(PLATFORM_SETTINGS_CATALOG.map((d) => [d.key, d.defaultValue]));
    expect(byKey.get('cod_enabled')).toBe(true);
    expect(byKey.get('maintenance_mode')).toBe(false);
    expect(byKey.get('default_store_commission_pct')).toBe(10);
    expect(byKey.get('default_rider_commission_pct')).toBe(100);
    expect(byKey.get('weight_tolerance_pct')).toBe(5);
    expect(byKey.get('order_accept_timeout_minutes')).toBe(30);
    expect(byKey.get('dispatch_radius_m')).toBe(5000);
    expect(byKey.get('stale_ready_order_alert_minutes')).toBe(15);
    expect(byKey.get('support_phone')).toBe('');
    expect(byKey.get('default_language')).toBe('ne');
    expect(byKey.get('min_app_version')).toEqual({ android: '1.0.0', ios: '1.0.0' });
  });
});

describe('settingValuesEqual', () => {
  it('compares primitives and version objects key-order-insensitively', () => {
    expect(settingValuesEqual(true, true)).toBe(true);
    expect(settingValuesEqual(true, 'true')).toBe(false);
    expect(settingValuesEqual(5, 5)).toBe(true);
    expect(
      settingValuesEqual({ android: '1.0.0', ios: '2.0.0' }, { ios: '2.0.0', android: '1.0.0' }),
    ).toBe(true);
    expect(settingValuesEqual({ android: '1.0.0', ios: '2.0.0' }, { android: '1.0.0' })).toBe(
      false,
    );
    expect(settingValuesEqual('', '')).toBe(true);
  });
});

describe('auditSettingValue', () => {
  it('masks the support phone last-4 and passes everything else through', () => {
    expect(auditSettingValue('support_phone', '+9779812345678')).toBe('+977******5678');
    expect(auditSettingValue('support_phone', '')).toBe('');
    expect(auditSettingValue('cod_enabled', false)).toBe(false);
    expect(auditSettingValue('min_app_version', { android: '1.0.0', ios: '1.0.0' })).toEqual({
      android: '1.0.0',
      ios: '1.0.0',
    });
  });
});
