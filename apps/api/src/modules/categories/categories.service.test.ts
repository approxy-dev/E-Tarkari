import { describe, expect, it, vi } from 'vitest';
import type { AuditService } from '../../common/audit/audit.service.js';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { AppError, Errors } from '../../common/errors/app-error.js';
import type { DbService, TxClient } from '../../db/db.service.js';
import type { StoragePort } from '../../storage/storage.port.js';
import type { UploadsService } from '../uploads/uploads.service.js';
import type { CategoriesRepository, CategoryRow } from './categories.repository.js';
import { CategoriesService } from './categories.service.js';

/**
 * Category decisions against fakes (T3.05): slug derivation and
 * collision answers, the cycle/depth reparent guards, deactivate
 * idempotence and audit ownership. The e2e suite proves the same
 * rules against real PostgreSQL (recursive CTEs included).
 */

const ADMIN: AuthenticatedUser = {
  id: '11111111-1111-4111-8111-111111111111',
  role: 'admin',
  sessionId: 'family-1',
};
const CUSTOMER: AuthenticatedUser = {
  id: '22222222-2222-4222-8222-222222222222',
  role: 'customer',
  sessionId: 'family-2',
};
const ROOT_ID = '33333333-3333-4333-8333-333333333333';
const CHILD_ID = '44444444-4444-4444-8444-444444444444';

function categoryRow(overrides: Partial<CategoryRow> = {}): CategoryRow {
  return {
    id: ROOT_ID,
    parent_id: null,
    name_en: 'Leafy Greens',
    name_ne: 'पाते सागसब्जी',
    slug: 'leafy-greens',
    image_url: null,
    sort_order: 1,
    is_active: true,
    ...overrides,
  };
}

interface Fakes {
  service: CategoriesService;
  insert: ReturnType<typeof vi.fn>;
  update: ReturnType<typeof vi.fn>;
  auditRecord: ReturnType<typeof vi.fn>;
}

function build(
  options: {
    takenSlugs?: string[];
    current?: CategoryRow | null;
    parentDepth?: number | null;
    subtreeHeight?: number;
    cycle?: boolean;
    imageRejected?: boolean;
  } = {},
): Fakes {
  const stubClient = { query: async () => ({ rows: [], rowCount: 0 }) } as unknown as TxClient;
  const db = {
    withTx: async <T>(_actor: string | null, fn: (client: TxClient) => Promise<T>): Promise<T> =>
      fn(stubClient),
  } as unknown as DbService;

  const current = options.current === undefined ? categoryRow() : options.current;
  const insert = vi.fn(
    async (_c: TxClient, fields: { slug: string; sortOrder: number; parentId?: string | null }) =>
      categoryRow({
        slug: fields.slug,
        sort_order: fields.sortOrder,
        parent_id: fields.parentId ?? null,
      }),
  );
  const update = vi.fn(async (_c: TxClient, _id: string, fields: Record<string, unknown>) =>
    categoryRow({
      ...(current ?? categoryRow()),
      ...(fields.isActive !== undefined ? { is_active: fields.isActive as boolean } : {}),
      ...(fields.slug !== undefined ? { slug: fields.slug as string } : {}),
      ...(fields.parentId !== undefined ? { parent_id: fields.parentId as string | null } : {}),
    }),
  );
  const repo = {
    lockTree: vi.fn(async () => undefined),
    slugTaken: vi.fn(async (_c: TxClient, slug: string) =>
      (options.takenSlugs ?? []).includes(slug),
    ),
    depthOf: vi.fn(async () => (options.parentDepth === undefined ? 1 : options.parentDepth)),
    subtreeHeight: vi.fn(async () => options.subtreeHeight ?? 1),
    isSelfOrDescendant: vi.fn(async () => options.cycle ?? false),
    nextSortOrder: vi.fn(async () => 9),
    insert,
    update,
    lockById: vi.fn(async () => current),
    findById: vi.fn(async () => current),
    listAdmin: vi.fn(async () => []),
    listActive: vi.fn(async () => []),
  } as unknown as CategoriesRepository;

  const uploads = {
    assertOwnedConfirmedUpload: vi.fn(async () => {
      if (options.imageRejected) {
        throw Errors.validation([{ field: 'fileKey', rule: 'not_owned_confirmed_upload' }]);
      }
      return {};
    }),
  } as unknown as UploadsService;
  const auditRecord = vi.fn(async () => true);
  const audit = { record: auditRecord } as unknown as AuditService;
  const storage = {
    publicUrl: vi.fn((key: string) => `/api/v1/uploads/${key}`),
  } as unknown as StoragePort;

  return {
    service: new CategoriesService(db, repo, uploads, audit, storage),
    insert,
    update,
    auditRecord,
  };
}

async function expectValidation(
  promise: Promise<unknown>,
  field: string,
  rule: string,
): Promise<void> {
  const error = await promise.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(AppError);
  expect((error as AppError).code).toBe('VALIDATION_ERROR');
  expect((error as AppError).params).toEqual({ fields: [{ field, rule }] });
}

describe('CategoriesService.create', () => {
  it('derives the slug, suffixes past taken ones, appends sortOrder, audits', async () => {
    const { service, insert, auditRecord } = build({
      takenSlugs: ['leafy-greens', 'leafy-greens-2'],
    });
    const created = await service.create(ADMIN, {
      nameEn: 'Leafy Greens',
      nameNe: 'पाते सागसब्जी',
    });
    expect(created.slug).toBe('leafy-greens-3');
    expect(created.sortOrder).toBe(9); // nextSortOrder: appended after siblings
    expect(insert).toHaveBeenCalledOnce();
    expect(auditRecord).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ action: 'category.create', entityType: 'category' }),
    );
  });

  it('falls back to "category" when the English name folds to nothing', async () => {
    const { service } = build();
    const created = await service.create(ADMIN, { nameEn: 'तरकारी', nameNe: 'तरकारी' });
    expect(created.slug).toBe('category');
  });

  it('answers SLUG_TAKEN for an explicit taken slug, without inserting', async () => {
    const { service, insert } = build({ takenSlugs: ['leafy-greens'] });
    await expect(
      service.create(ADMIN, {
        nameEn: 'Leafy Greens',
        nameNe: 'पाते सागसब्जी',
        slug: 'leafy-greens',
      }),
    ).rejects.toMatchObject({ code: 'SLUG_TAKEN' });
    expect(insert).not.toHaveBeenCalled();
  });

  it('refuses a reserved explicit slug', async () => {
    const { service } = build();
    await expectValidation(
      service.create(ADMIN, { nameEn: 'Admin', nameNe: 'प्रशासन', slug: 'admin' }),
      'slug',
      'slug_reserved',
    );
  });

  it('refuses a missing parent and a parent at the depth cap', async () => {
    const missing = build({ parentDepth: null });
    await expectValidation(
      missing.service.create(ADMIN, {
        nameEn: 'Spinach',
        nameNe: 'पालुङ्गो',
        parentId: CHILD_ID,
      }),
      'parentId',
      'parent_not_found',
    );
    const deep = build({ parentDepth: 3 });
    await expectValidation(
      deep.service.create(ADMIN, {
        nameEn: 'Too Deep',
        nameNe: 'धेरै गहिरो',
        parentId: CHILD_ID,
      }),
      'parentId',
      'category_depth_exceeded',
    );
    expect(deep.insert).not.toHaveBeenCalled();
  });

  it('remaps a foreign image key to imageFileKey', async () => {
    const { service, insert } = build({ imageRejected: true });
    await expectValidation(
      service.create(ADMIN, {
        nameEn: 'Leafy Greens',
        nameNe: 'पाते सागसब्जी',
        imageFileKey: 'category_image/55555555-5555-4555-8555-555555555555.jpg',
      }),
      'imageFileKey',
      'not_owned_confirmed_upload',
    );
    expect(insert).not.toHaveBeenCalled();
  });

  it('is admin-only in the service, not just the route', async () => {
    const { service } = build();
    await expect(
      service.create(CUSTOMER, { nameEn: 'Leafy Greens', nameNe: 'पाते सागसब्जी' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});

describe('CategoriesService.update (reparent guards)', () => {
  it('refuses parenting to itself or a descendant with category_cycle', async () => {
    const { service, update } = build({ cycle: true });
    await expectValidation(
      service.update(ADMIN, ROOT_ID, { parentId: CHILD_ID }),
      'parentId',
      'category_cycle',
    );
    expect(update).not.toHaveBeenCalled();
  });

  it('refuses a reparent whose subtree would exceed the depth cap', async () => {
    // Parent at depth 2 + a two-level subtree = depth 4 at the leaves.
    const { service, update } = build({ parentDepth: 2, subtreeHeight: 2 });
    await expectValidation(
      service.update(ADMIN, ROOT_ID, { parentId: CHILD_ID }),
      'parentId',
      'category_depth_exceeded',
    );
    expect(update).not.toHaveBeenCalled();
  });

  it('allows a reparent that exactly fits, and audits old/new parent', async () => {
    const { service, auditRecord } = build({ parentDepth: 1, subtreeHeight: 2 });
    const updated = await service.update(ADMIN, ROOT_ID, { parentId: CHILD_ID });
    expect(updated.parentId).toBe(CHILD_ID);
    expect(auditRecord).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: 'category.update',
        oldData: { parentId: null },
        data: { fields: ['parentId'], parentId: CHILD_ID },
      }),
    );
  });

  it('answers SLUG_TAKEN when renaming onto a taken slug', async () => {
    const { service } = build({ takenSlugs: ['root-vegetables'] });
    await expect(service.update(ADMIN, ROOT_ID, { slug: 'root-vegetables' })).rejects.toMatchObject(
      { code: 'SLUG_TAKEN' },
    );
  });

  it('writes no audit row for a patch that changes nothing', async () => {
    const { service, auditRecord } = build();
    await service.update(ADMIN, ROOT_ID, { nameEn: 'Leafy Greens' });
    expect(auditRecord).not.toHaveBeenCalled();
  });

  it('404s a missing or malformed id', async () => {
    const { service } = build({ current: null });
    await expect(service.update(ADMIN, ROOT_ID, { nameEn: 'X' })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
    await expect(service.get(ADMIN, 'not-a-uuid')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });
});

describe('CategoriesService.deactivate', () => {
  it('deactivates, returns the category and audits once', async () => {
    const { service, auditRecord } = build();
    const result = await service.deactivate(ADMIN, ROOT_ID);
    expect(result.isActive).toBe(false);
    expect(auditRecord).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ action: 'category.deactivate', entityType: 'category' }),
    );
  });

  it('is idempotent: an inactive category answers unchanged, no second audit', async () => {
    const { service, update, auditRecord } = build({
      current: categoryRow({ is_active: false }),
    });
    const result = await service.deactivate(ADMIN, ROOT_ID);
    expect(result.isActive).toBe(false);
    expect(update).not.toHaveBeenCalled();
    expect(auditRecord).not.toHaveBeenCalled();
  });
});
