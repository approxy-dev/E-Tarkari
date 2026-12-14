import { Readable } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import type { AuditService } from '../../common/audit/audit.service.js';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import type { DbService, TxClient } from '../../db/db.service.js';
import type { StoragePort } from '../../storage/storage.port.js';
import { UploadsService } from './uploads.service.js';
import type { UploadRow, UploadsRepository } from './uploads.repository.js';

/**
 * Upload service rules that do not need a database: policy refusal
 * before any row exists, the stub adapter leaving nothing behind,
 * magic-byte refusal at confirm, private purposes never getting a
 * public URL, and the attach check. The full flow over HTTP against
 * real PostgreSQL is test/uploads.e2e.test.ts.
 */

const caller: AuthenticatedUser = {
  id: '11111111-1111-4111-8111-111111111111',
  role: 'customer',
  sessionId: '22222222-2222-4222-8222-222222222222',
};

const PNG_HEAD = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function row(overrides: Partial<UploadRow> = {}): UploadRow {
  return {
    id: '33333333-3333-4333-8333-333333333333',
    owner_user_id: caller.id,
    purpose: 'return_photo',
    storage_key: 'return_photo/44444444-4444-4444-8444-444444444444.png',
    content_type: 'image/png',
    size_bytes: '108',
    status: 'pending',
    expires_at: new Date(Date.now() + 60_000),
    confirmed_at: null,
    created_at: new Date(),
    ...overrides,
  };
}

interface Fakes {
  service: UploadsService;
  repo: Record<string, ReturnType<typeof vi.fn>>;
  audit: { record: ReturnType<typeof vi.fn> };
  storage: Record<string, ReturnType<typeof vi.fn>>;
}

function build(options: { existing?: UploadRow | null; affiliated?: boolean } = {}): Fakes {
  const repo = {
    hasStoreAffiliation: vi.fn(async () => options.affiliated ?? false),
    insert: vi.fn(async (_client: TxClient, input: Record<string, unknown>) =>
      row({
        id: input.id as string,
        purpose: input.purpose as UploadRow['purpose'],
        storage_key: input.storageKey as string,
        content_type: input.contentType as UploadRow['content_type'],
        size_bytes: String(input.sizeBytes),
        expires_at: input.expiresAt as Date,
      }),
    ),
    findForOwner: vi.fn(async () => options.existing ?? null),
    findById: vi.fn(async () => options.existing ?? null),
    findConfirmedByKey: vi.fn(async () => options.existing ?? null),
    findOwnedConfirmedByKey: vi.fn(async () => options.existing ?? null),
    markConfirmed: vi.fn(async () =>
      row({ ...(options.existing ?? {}), status: 'confirmed', confirmed_at: new Date() }),
    ),
    markExpired: vi.fn(async () => undefined),
  };
  const audit = { record: vi.fn(async () => true) };
  const storage = {
    name: 'local',
    createUploadTarget: vi.fn(async (input: { uploadId: string; contentType: string }) => ({
      uploadUrl: `/api/v1/me/uploads/${input.uploadId}/content`,
      method: 'PUT' as const,
      headers: { 'Content-Type': input.contentType },
    })),
    receiveUpload: vi.fn(async () => ({ sizeBytes: 108 })),
    statObject: vi.fn(async () => ({ sizeBytes: 108 })),
    readPrefix: vi.fn(async () => PNG_HEAD),
    openReadStream: vi.fn(async () => ({ stream: Readable.from([PNG_HEAD]), sizeBytes: 108 })),
    deleteObject: vi.fn(async () => undefined),
    markObjectConfirmed: vi.fn(async () => undefined),
    publicUrl: vi.fn((key: string) => `/api/v1/uploads/${key}`),
    createSignedDownloadUrl: vi.fn(async () => ({ url: '/signed', expiresAt: new Date() })),
    verifySignedDownload: vi.fn(async () => true),
  };
  const db = {
    withTx: async <T>(_actor: string | null, fn: (client: TxClient) => Promise<T>) =>
      fn({ query: vi.fn() } as unknown as TxClient),
  } as unknown as DbService;

  const service = new UploadsService(
    db,
    repo as unknown as UploadsRepository,
    audit as unknown as AuditService,
    storage as unknown as StoragePort,
  );
  return { service, repo, audit, storage };
}

describe('UploadsService.create', () => {
  it('issues a grant and audits without the storage key', async () => {
    const { service, audit } = build();
    const grant = await service.create(caller, {
      purpose: 'return_photo',
      contentType: 'image/png',
      sizeBytes: 108,
    });
    expect(grant.method).toBe('PUT');
    expect(grant.uploadUrl).toBe(`/api/v1/me/uploads/${grant.uploadId}/content`);
    expect(grant.fileKey).toMatch(/^return_photo\/[0-9a-f-]{36}\.png$/);
    expect(grant.status).toBe('pending');
    const event = audit.record.mock.calls[0]?.[1] as { action: string; data: unknown };
    expect(event.action).toBe('upload.create');
    expect(JSON.stringify(event.data)).not.toContain(grant.fileKey);
  });

  it('refuses oversize and wrong-type declarations before any row or target', async () => {
    const { service, repo, storage } = build();
    await expect(
      service.create(caller, {
        purpose: 'product_image',
        contentType: 'image/png',
        sizeBytes: 5 * 1024 * 1024 + 1,
      }),
    ).rejects.toMatchObject({ statusCode: 422 });
    await expect(
      service.create(caller, {
        purpose: 'return_photo',
        contentType: 'application/pdf',
        sizeBytes: 100,
      }),
    ).rejects.toMatchObject({ statusCode: 422 });
    expect(repo.insert).not.toHaveBeenCalled();
    expect(storage.createUploadTarget).not.toHaveBeenCalled();
  });

  it('a stub adapter failure leaves no pending row behind', async () => {
    const { service, repo, storage } = build();
    storage.createUploadTarget.mockRejectedValueOnce(
      Object.assign(new Error('not implemented'), { code: 'NOT_IMPLEMENTED' }),
    );
    await expect(
      service.create(caller, {
        purpose: 'return_photo',
        contentType: 'image/png',
        sizeBytes: 100,
      }),
    ).rejects.toMatchObject({ code: 'NOT_IMPLEMENTED' });
    expect(repo.insert).not.toHaveBeenCalled();
  });

  it('purpose gate: a customer cannot mint banner/category/store imagery (403)', async () => {
    const { service, repo, storage } = build();
    for (const purpose of [
      'banner_image',
      'category_image',
      'store_logo',
      'store_banner',
      'product_image',
      'rider_document',
    ] as const) {
      await expect(
        service.create(caller, { purpose, contentType: 'image/png', sizeBytes: 100 }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN', statusCode: 403 });
    }
    expect(repo.insert).not.toHaveBeenCalled();
    expect(storage.createUploadTarget).not.toHaveBeenCalled();
  });

  it('purpose gate: admin mints banner/category/store imagery, not rider/customer purposes', async () => {
    const admin: AuthenticatedUser = { ...caller, role: 'admin' };
    const { service } = build();
    for (const purpose of ['banner_image', 'category_image', 'product_image'] as const) {
      const grant = await service.create(admin, {
        purpose,
        contentType: 'image/png',
        sizeBytes: 100,
      });
      expect(grant.purpose).toBe(purpose);
    }
    for (const purpose of ['rider_document', 'return_photo'] as const) {
      await expect(
        service.create(admin, { purpose, contentType: 'image/png', sizeBytes: 100 }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN', statusCode: 403 });
    }
  });

  it('purpose gate: store imagery needs a store affiliation for owner/staff', async () => {
    const owner: AuthenticatedUser = { ...caller, role: 'store_owner' };
    const staff: AuthenticatedUser = { ...caller, role: 'store_staff' };

    const unaffiliated = build({ affiliated: false });
    await expect(
      unaffiliated.service.create(owner, {
        purpose: 'product_image',
        contentType: 'image/png',
        sizeBytes: 100,
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', statusCode: 403 });
    expect(unaffiliated.repo.hasStoreAffiliation).toHaveBeenCalledWith(
      expect.anything(),
      caller.id,
    );

    const affiliated = build({ affiliated: true });
    const grant = await affiliated.service.create(owner, {
      purpose: 'product_image',
      contentType: 'image/png',
      sizeBytes: 100,
    });
    expect(grant.purpose).toBe('product_image');
    const logo = await affiliated.service.create(staff, {
      purpose: 'store_logo',
      contentType: 'image/png',
      sizeBytes: 100,
    });
    expect(logo.purpose).toBe('store_logo');
    // Affiliation does not unlock platform imagery.
    await expect(
      affiliated.service.create(owner, {
        purpose: 'banner_image',
        contentType: 'image/png',
        sizeBytes: 100,
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', statusCode: 403 });
  });

  it('purpose gate: rider_document is rider-only, return_photo customer-only', async () => {
    const rider: AuthenticatedUser = { ...caller, role: 'rider' };
    const { service } = build();
    const doc = await service.create(rider, {
      purpose: 'rider_document',
      contentType: 'application/pdf',
      sizeBytes: 100,
    });
    expect(doc.purpose).toBe('rider_document');
    await expect(
      service.create(rider, { purpose: 'return_photo', contentType: 'image/png', sizeBytes: 100 }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', statusCode: 403 });
  });
});

describe('UploadsService.confirm', () => {
  it('confirms verified bytes; private purpose gets no public URL', async () => {
    const { service, audit } = build({ existing: row() });
    const confirmed = await service.confirm(caller, row().id);
    expect(confirmed.status).toBe('confirmed');
    expect(confirmed.publicUrl).toBeNull();
    expect(audit.record.mock.calls[0]?.[1]).toMatchObject({ action: 'upload.confirm' });
  });

  it('refuses bytes whose magic does not match the declared type', async () => {
    const { service, repo, storage } = build({ existing: row() });
    storage.readPrefix.mockResolvedValueOnce(Buffer.from('<html>nope</html>'));
    await expect(service.confirm(caller, row().id)).rejects.toMatchObject({ statusCode: 422 });
    expect(repo.markConfirmed).not.toHaveBeenCalled();
  });

  it('refuses confirm before any bytes were uploaded', async () => {
    const { service, storage } = build({ existing: row() });
    storage.statObject.mockResolvedValueOnce(null);
    await expect(service.confirm(caller, row().id)).rejects.toMatchObject({ statusCode: 422 });
  });

  it('refuses an expired grant and lazily marks it expired', async () => {
    const expired = row({ expires_at: new Date(Date.now() - 1000) });
    const { service, repo } = build({ existing: expired });
    await expect(service.confirm(caller, expired.id)).rejects.toMatchObject({
      statusCode: 422,
    });
    expect(repo.markExpired).toHaveBeenCalledOnce();
  });

  it('another user’s id and a malformed id are the same 404', async () => {
    const { service } = build({ existing: null });
    await expect(service.confirm(caller, row().id)).rejects.toMatchObject({ statusCode: 404 });
    await expect(service.get(caller, 'not-a-uuid')).rejects.toMatchObject({ statusCode: 404 });
  });

  it('confirming a confirmed upload is idempotent and writes no second audit', async () => {
    const confirmedRow = row({
      purpose: 'product_image',
      storage_key: 'product_image/44444444-4444-4444-8444-444444444444.png',
      status: 'confirmed',
      confirmed_at: new Date(),
    });
    const { service, audit, repo } = build({ existing: confirmedRow });
    const again = await service.confirm(caller, confirmedRow.id);
    expect(again.status).toBe('confirmed');
    expect(again.publicUrl).toBe(`/api/v1/uploads/${confirmedRow.storage_key}`);
    expect(repo.markConfirmed).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });
});

describe('UploadsService.assertOwnedConfirmedUpload', () => {
  it('returns the row for an owned confirmed key of the right purpose', async () => {
    const confirmedRow = row({ status: 'confirmed', confirmed_at: new Date() });
    const { service } = build({ existing: confirmedRow });
    await expect(
      service.assertOwnedConfirmedUpload(caller.id, 'return_photo', confirmedRow.storage_key),
    ).resolves.toEqual(confirmedRow);
  });

  it('refuses a key of another purpose without querying', async () => {
    const { service, repo } = build({ existing: row() });
    await expect(
      service.assertOwnedConfirmedUpload(
        caller.id,
        'product_image',
        'return_photo/44444444-4444-4444-8444-444444444444.png',
      ),
    ).rejects.toMatchObject({ statusCode: 422 });
    expect(repo.findOwnedConfirmedByKey).not.toHaveBeenCalled();
  });

  it('refuses pending, foreign and unknown keys alike', async () => {
    const { service } = build({ existing: null });
    await expect(
      service.assertOwnedConfirmedUpload(
        caller.id,
        'return_photo',
        'return_photo/44444444-4444-4444-8444-444444444444.png',
      ),
    ).rejects.toMatchObject({ statusCode: 422 });
  });
});

describe('UploadsService.publicFile', () => {
  it('never serves a private purpose, even a confirmed one', async () => {
    const confirmedRow = row({ status: 'confirmed', confirmed_at: new Date() });
    const { service, repo } = build({ existing: confirmedRow });
    await expect(
      service.publicFile('return_photo', '44444444-4444-4444-8444-444444444444.png'),
    ).rejects.toMatchObject({ statusCode: 404 });
    expect(repo.findConfirmedByKey).not.toHaveBeenCalled();
  });
});

describe('UploadsService.signedFile (T6.02)', () => {
  const adminId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const key = 'rider_document/44444444-4444-4444-8444-444444444444.pdf';
  const fileName = '44444444-4444-4444-8444-444444444444.pdf';
  const grant = {
    expires: String(Math.floor(Date.now() / 1000) + 120),
    actor: adminId,
    signature: 'a'.repeat(64),
  };

  it('serves a genuine grant and audits the download under the minting admin', async () => {
    const confirmedRow = row({
      purpose: 'rider_document',
      storage_key: key,
      content_type: 'application/pdf',
      status: 'confirmed',
      confirmed_at: new Date(),
    });
    const { service, audit } = build({ existing: confirmedRow });
    const file = await service.signedFile('rider_document', fileName, grant);
    expect(file.purpose).toBe('rider_document');
    const event = audit.record.mock.calls[0]?.[1] as {
      action: string;
      actorUserId: string;
      data: unknown;
    };
    expect(event.action).toBe('upload.download');
    expect(event.actorUserId).toBe(adminId);
    expect(JSON.stringify(event.data)).not.toContain(grant.signature);
    expect(JSON.stringify(event.data)).not.toContain(key);
  });

  it('expired/tampered grants, public purposes and malformed actors are one 404', async () => {
    const confirmedRow = row({
      purpose: 'rider_document',
      storage_key: key,
      content_type: 'application/pdf',
      status: 'confirmed',
      confirmed_at: new Date(),
    });
    const bad = build({ existing: confirmedRow });
    bad.storage.verifySignedDownload.mockResolvedValue(false);
    await expect(bad.service.signedFile('rider_document', fileName, grant)).rejects.toMatchObject({
      statusCode: 404,
    });
    expect(bad.audit.record).not.toHaveBeenCalled();

    const { service, storage } = build({ existing: confirmedRow });
    await expect(
      service.signedFile('product_image', '44444444-4444-4444-8444-444444444444.png', grant),
    ).rejects.toMatchObject({ statusCode: 404 });
    await expect(
      service.signedFile('rider_document', fileName, { ...grant, actor: 'not-a-uuid' }),
    ).rejects.toMatchObject({ statusCode: 404 });
    await expect(
      service.signedFile('rider_document', fileName, { expires: 'soon' }),
    ).rejects.toMatchObject({ statusCode: 404 });
    expect(storage.verifySignedDownload).not.toHaveBeenCalled();
  });
});
