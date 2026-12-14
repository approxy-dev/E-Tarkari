import { describe, expect, it } from 'vitest';
import { AuditListQuerySchema } from './audit.schema.js';

/**
 * Audit-browsing query validation (T7.05): closed filter
 * allowlists (unknown action/entity type is a refusal, not an
 * empty page) and the half-open instant window.
 */
describe('AuditListQuerySchema', () => {
  it('accepts catalog and trigger spellings alike', () => {
    expect(
      AuditListQuerySchema.parse({
        action: 'store.approve',
        entityType: 'store',
      }),
    ).toMatchObject({ action: 'store.approve', entityType: 'store' });
    expect(
      AuditListQuerySchema.parse({
        action: 'stores.update',
        entityType: 'stores',
      }),
    ).toMatchObject({ action: 'stores.update', entityType: 'stores' });
    expect(AuditListQuerySchema.parse({})).toEqual({});
  });

  it('refuses an unknown action or entity type', () => {
    expect(AuditListQuerySchema.safeParse({ action: 'store.aproved' }).success).toBe(false);
    expect(AuditListQuerySchema.safeParse({ entityType: 'warehouse' }).success).toBe(false);
  });

  it('refuses malformed ids, instants and unknown fields', () => {
    expect(AuditListQuerySchema.safeParse({ entityId: 'not-a-uuid' }).success).toBe(false);
    expect(AuditListQuerySchema.safeParse({ actorId: 'not-a-uuid' }).success).toBe(false);
    expect(AuditListQuerySchema.safeParse({ from: '2026-12-01' }).success).toBe(false);
    expect(AuditListQuerySchema.safeParse({ search: 'x' }).success).toBe(false);
  });

  it('refuses an inverted or empty window, accepts a half-open one', () => {
    expect(
      AuditListQuerySchema.safeParse({
        from: '2026-12-08T00:00:00Z',
        to: '2026-12-01T00:00:00Z',
      }).success,
    ).toBe(false);
    expect(
      AuditListQuerySchema.safeParse({
        from: '2026-12-01T00:00:00Z',
        to: '2026-12-01T00:00:00Z',
      }).success,
    ).toBe(false);
    expect(
      AuditListQuerySchema.safeParse({
        from: '2026-12-01T00:00:00+05:45',
        to: '2026-12-08T00:00:00Z',
      }).success,
    ).toBe(true);
  });
});
