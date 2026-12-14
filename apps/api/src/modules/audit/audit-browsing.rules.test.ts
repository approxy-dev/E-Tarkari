import { describe, expect, it } from 'vitest';
import { AUDIT_ACTIONS, AUDIT_ENTITY_TYPES } from '../../common/audit/audit-catalog.js';
import {
  AUDIT_FILTER_ACTIONS,
  AUDIT_FILTER_ENTITY_TYPES,
  REDACTED_VALUE,
  STORE_AUDIT_ENTITY_TYPES,
  TRIGGER_AUDIT_ACTIONS,
  TRIGGER_AUDIT_ENTITY_TYPES,
  isRedactedAuditKey,
  redactAuditData,
} from './audit-browsing.rules.js';

/**
 * Audit-browsing policy (T7.05): the filter vocabulary spans
 * both writers (API catalog + DB triggers), and read-side
 * redaction withholds known secret/PII keys however deeply
 * they are nested, without gutting the decision record.
 */
describe('audit filter vocabulary', () => {
  it('contains every catalog action and every trigger action, once', () => {
    for (const action of Object.values(AUDIT_ACTIONS)) {
      expect(AUDIT_FILTER_ACTIONS).toContain(action);
    }
    for (const action of TRIGGER_AUDIT_ACTIONS) {
      expect(AUDIT_FILTER_ACTIONS).toContain(action);
    }
    expect(new Set(AUDIT_FILTER_ACTIONS).size).toBe(AUDIT_FILTER_ACTIONS.length);
    // The two spellings of a store approval are both findable.
    expect(AUDIT_FILTER_ACTIONS).toContain('store.approve');
    expect(AUDIT_FILTER_ACTIONS).toContain('stores.update');
  });

  it('contains every API entity type and every trigger table name', () => {
    for (const entityType of AUDIT_ENTITY_TYPES) {
      expect(AUDIT_FILTER_ENTITY_TYPES).toContain(entityType);
    }
    for (const entityType of TRIGGER_AUDIT_ENTITY_TYPES) {
      expect(AUDIT_FILTER_ENTITY_TYPES).toContain(entityType);
    }
    expect(new Set(AUDIT_FILTER_ENTITY_TYPES).size).toBe(AUDIT_FILTER_ENTITY_TYPES.length);
  });

  it('store scope names only store-owned entity types', () => {
    for (const platform of [
      'user',
      'users',
      'session',
      'upload',
      'category',
      'rider',
      'riders',
      'payout',
      'rider_payouts',
      'settings',
      'platform_settings',
      'banner',
      // T7.09: a support report is customer-to-platform; its
      // description must not reach the store trail.
      'support',
    ]) {
      expect(STORE_AUDIT_ENTITY_TYPES).not.toContain(platform);
    }
    for (const owned of STORE_AUDIT_ENTITY_TYPES) {
      expect(AUDIT_FILTER_ENTITY_TYPES).toContain(owned);
    }
  });
});

describe('read-side redaction', () => {
  it('withholds secret families by key substring, any spelling', () => {
    for (const key of [
      'password',
      'password_hash',
      'refreshToken',
      'access_token',
      'providerSecret',
      'otp',
      'otpCode',
      'code_hash',
      'citizenship_no_enc',
      'citizenshipNo',
      'license_no_hash',
      'account_ref',
      'idempotency_key',
      'credentialId',
      'totp_secret',
    ]) {
      expect(isRedactedAuditKey(key), key).toBe(true);
    }
  });

  it('withholds historical PII and whole-row trigger columns', () => {
    for (const key of [
      'phone',
      'email',
      'full_name',
      'address_text',
      'registration_number',
      'location',
      'home_location',
      'vehicle_number',
      'code',
      'barcode',
      'delivery_code',
    ]) {
      expect(isRedactedAuditKey(key), key).toBe(true);
    }
  });

  it('keeps the decision record legible', () => {
    for (const key of [
      'status',
      'fromStatus',
      'toStatus',
      'reason',
      'storeId',
      'orderNumber',
      'total',
      'support_phone',
      'license_expiry',
      'licenceExpiry',
      'codePresent',
      'photoCount',
      'slug',
      'commission_rate',
    ]) {
      expect(isRedactedAuditKey(key), key).toBe(false);
    }
  });

  it('redacts deep through objects and arrays, replacing not removing', () => {
    expect(
      redactAuditData({
        status: 'approved',
        nested: { password_hash: 'x', keep: 1 },
        lines: [{ token: 'y' }, { quantity: 2 }],
      }),
    ).toEqual({
      status: 'approved',
      nested: { password_hash: REDACTED_VALUE, keep: 1 },
      lines: [{ token: REDACTED_VALUE }, { quantity: 2 }],
    });
  });

  it('null stays null; a non-object payload is wrapped, not dropped', () => {
    expect(redactAuditData(null)).toBeNull();
    expect(redactAuditData(undefined)).toBeNull();
    expect(redactAuditData('planted')).toEqual({ value: 'planted' });
    expect(redactAuditData([{ secret: 'x' }])).toEqual({
      value: [{ secret: REDACTED_VALUE }],
    });
  });
});
