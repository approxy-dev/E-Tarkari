import { describe, expect, it, vi } from 'vitest';
import type { DbService } from '../../db/db.service.js';
import { OwnershipService, ownershipFailure } from './ownership.service.js';

/**
 * Ownership decisions against a fake `DbService` (T2.14). The fake proves
 * the branching — admin bypass, owner-only removing the staff branch,
 * the 404-by-default failure — and the SQL shape; that the SQL itself
 * matches the real schema (triggers, `deleted_at`, staff membership) is
 * proved against PostgreSQL in `test/ownership.integration.test.ts`,
 * because a fake that reimplements the query proves only that two fakes
 * agree.
 */

const STORE_ID = '11111111-1111-4111-8111-111111111111';
const OWNER = { id: '22222222-2222-4222-8222-222222222222', role: 'store_owner' as const };
const STAFF = { id: '33333333-3333-4333-8333-333333333333', role: 'store_staff' as const };
const ADMIN = { id: '44444444-4444-4444-8444-444444444444', role: 'admin' as const };
const CUSTOMER = { id: '55555555-5555-4555-8555-555555555555', role: 'customer' as const };

function build(found: boolean) {
  const queryOne = vi.fn(async () => (found ? { found: 1 } : null));
  const service = new OwnershipService({ queryOne } as unknown as DbService);
  return { service, queryOne };
}

describe('OwnershipService.assertStoreAccess', () => {
  it('allows the owner, querying owner-or-staff in one statement', async () => {
    const { service, queryOne } = build(true);
    await expect(service.assertStoreAccess(OWNER, STORE_ID)).resolves.toBeUndefined();

    expect(queryOne).toHaveBeenCalledTimes(1);
    const [sql, params] = queryOne.mock.calls[0] as unknown as [string, unknown[]];
    expect(sql).toContain('FROM stores');
    expect(sql).toContain('owner_id = $2');
    expect(sql).toContain('UNION ALL');
    expect(sql).toContain('FROM store_staff');
    expect(sql).toContain('deleted_at IS NULL');
    // Parameterized, never interpolated: the ids travel as bind values.
    expect(params).toEqual([STORE_ID, OWNER.id]);
    expect(sql).not.toContain(STORE_ID);
  });

  it('allows staff membership through the staff branch', async () => {
    const { service } = build(true);
    await expect(service.assertStoreAccess(STAFF, STORE_ID)).resolves.toBeUndefined();
  });

  it('ownerOnly removes the staff branch from the query entirely', async () => {
    const { service, queryOne } = build(true);
    await service.assertStoreAccess(OWNER, STORE_ID, { ownerOnly: true });

    const [sql] = queryOne.mock.calls[0] as unknown as [string];
    expect(sql).toContain('owner_id = $2');
    expect(sql).not.toContain('store_staff');
    expect(sql).not.toContain('UNION');
  });

  it('refuses a non-member with 404 by default, hiding existence', async () => {
    const { service } = build(false);
    await expect(service.assertStoreAccess(CUSTOMER, STORE_ID)).rejects.toMatchObject({
      code: 'NOT_FOUND',
      statusCode: 404,
    });
  });

  it('answers the same 404 for a store that does not exist as for one not theirs', async () => {
    // The fake returns no row in both cases, which is the point: the
    // service cannot distinguish them, so neither can a probing caller.
    const { service } = build(false);
    const otherOwner = { id: STAFF.id, role: 'store_owner' as const };
    await expect(service.assertStoreAccess(otherOwner, STORE_ID)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('answers 403 only when the caller opts out of hiding existence', async () => {
    const { service } = build(false);
    await expect(
      service.assertStoreAccess(CUSTOMER, STORE_ID, { hideExistence: false }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', statusCode: 403 });
  });

  it('lets an admin pass without querying, even ownerOnly', async () => {
    const { service, queryOne } = build(false);
    await expect(service.assertStoreAccess(ADMIN, STORE_ID)).resolves.toBeUndefined();
    await expect(
      service.assertStoreAccess(ADMIN, STORE_ID, { ownerOnly: true }),
    ).resolves.toBeUndefined();
    expect(queryOne).not.toHaveBeenCalled();
  });

  it('treats a malformed store id as an ownership failure, not a 422', async () => {
    const { service, queryOne } = build(true);
    await expect(service.assertStoreAccess(OWNER, 'not-a-uuid')).rejects.toMatchObject({
      code: 'NOT_FOUND',
      statusCode: 404,
    });
    await expect(
      service.assertStoreAccess(OWNER, 'not-a-uuid', { hideExistence: false }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', statusCode: 403 });
    expect(queryOne).not.toHaveBeenCalled();
  });
});

describe('OwnershipService.assertSelf', () => {
  it('allows the user themselves', () => {
    const { service } = build(false);
    expect(() => service.assertSelf(CUSTOMER, CUSTOMER.id)).not.toThrow();
  });

  it('refuses another user with 404 by default', () => {
    const { service } = build(false);
    expect(() => service.assertSelf(CUSTOMER, OWNER.id)).toThrow(
      expect.objectContaining({ code: 'NOT_FOUND', statusCode: 404 }),
    );
  });

  it('answers 403 when hiding is opted out of', () => {
    const { service } = build(false);
    expect(() => service.assertSelf(CUSTOMER, OWNER.id, { hideExistence: false })).toThrow(
      expect.objectContaining({ code: 'FORBIDDEN', statusCode: 403 }),
    );
  });

  it('does not let an admin pass for someone else by default', () => {
    // "Self" guards password change and account deletion, where an admin
    // acting as the user is the wrong outcome; the bypass is opt-in.
    const { service } = build(false);
    expect(() => service.assertSelf(ADMIN, CUSTOMER.id)).toThrow(
      expect.objectContaining({ code: 'NOT_FOUND' }),
    );
    expect(() => service.assertSelf(ADMIN, CUSTOMER.id, { allowAdmin: true })).not.toThrow();
    expect(() => service.assertSelf(ADMIN, ADMIN.id)).not.toThrow();
  });
});

describe('ownershipFailure, the one failure helper', () => {
  it('is 404 by default and 403 only on explicit opt-out', () => {
    expect(() => ownershipFailure()).toThrow(
      expect.objectContaining({ code: 'NOT_FOUND', statusCode: 404 }),
    );
    expect(() => ownershipFailure(true)).toThrow(
      expect.objectContaining({ code: 'NOT_FOUND', statusCode: 404 }),
    );
    expect(() => ownershipFailure(false)).toThrow(
      expect.objectContaining({ code: 'FORBIDDEN', statusCode: 403 }),
    );
  });
});
