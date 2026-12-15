import { describe, expect, it, vi } from 'vitest';
import { mockNotifications } from '../../common/notifications/notification-mock.js';
import type { AuditService } from '../../common/audit/audit.service.js';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { AppError } from '../../common/errors/app-error.js';
import type { EncryptionService } from '../../crypto/crypto.module.js';
import type { DbService, TxClient } from '../../db/db.service.js';
import type { StoragePort } from '../../storage/storage.port.js';
import type { AdminRiderRow, AdminRidersRepository } from './admin-riders.repository.js';
import { AdminRidersService } from './admin-riders.service.js';

/**
 * KYC review decisions against fakes (T6.02): the transition
 * table enforced as 409s, the required-document 422 naming what
 * is missing, audit pairing (decision row beside the trigger),
 * masked-or-null identity numbers, signed URLs only on detail,
 * per-document review resetting an approved profile, and the
 * commission edit writing no API audit row. The e2e suite proves
 * the same against real PostgreSQL.
 */

const ADMIN: AuthenticatedUser = {
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  role: 'admin',
  sessionId: 'family-1',
};
const CUSTOMER: AuthenticatedUser = { ...ADMIN, role: 'customer' };
const RIDER_ID = '22222222-2222-4222-8222-222222222222';
const USER_ID = '11111111-1111-4111-8111-111111111111';

function riderRow(overrides: Partial<AdminRiderRow> = {}): AdminRiderRow {
  return {
    id: RIDER_ID,
    user_id: USER_ID,
    user_full_name: 'Rider One',
    user_phone: '+9779812345678',
    user_status: 'active',
    address_text: 'Kathmandu-2',
    latitude: 28.687,
    longitude: 80.589,
    citizenship_no_enc: Buffer.from('riders.citizenship_no_enc:27017201234'),
    license_no_enc: Buffer.from('riders.license_no_enc:0106123456'),
    license_expiry: '2030-01-15',
    vehicle_type: 'motorcycle',
    vehicle_number: 'SU1PA1111',
    kyc_status: 'pending',
    kyc_reviewed_by: null,
    kyc_reviewed_at: null,
    kyc_rejection_reason: null,
    status: 'offline',
    rider_commission_rate: '100.00',
    per_delivery_bonus: '0.00',
    rating_avg: '0.00',
    rating_count: 0,
    total_deliveries: 0,
    document_types: ['license', 'nid_front'],
    created_at: new Date('2026-12-14T03:04:05.000Z'),
    updated_at: new Date('2026-12-14T03:04:05.000Z'),
    created_at_cursor: '2026-12-14T03:04:05.000000Z',
    ...overrides,
  };
}

interface Fakes {
  service: AdminRidersService;
  auditRecord: ReturnType<typeof vi.fn>;
  decideKyc: ReturnType<typeof vi.fn>;
  reviewDocument: ReturnType<typeof vi.fn>;
  resetKycToPending: ReturnType<typeof vi.fn>;
  updateCommission: ReturnType<typeof vi.fn>;
  createSignedDownloadUrl: ReturnType<typeof vi.fn>;
}

function build(
  options: {
    row?: AdminRiderRow | null;
    documents?: Array<{ docType: 'nid_front' | 'license' | 'selfie'; status: string }>;
    decryptThrows?: boolean;
    previousDocStatus?: string | null;
  } = {},
): Fakes {
  const row = options.row === undefined ? riderRow() : options.row;
  const auditRecord = vi.fn(async () => true);
  const decideKyc = vi.fn(
    async (
      _c: unknown,
      _id: string,
      action: 'approve' | 'reject',
      _from: unknown,
      adminId: string,
      reason: string | null,
    ) =>
      row === null
        ? null
        : riderRow({
            ...row,
            kyc_status: action === 'approve' ? 'approved' : 'rejected',
            kyc_reviewed_by: adminId,
            kyc_reviewed_at: new Date(),
            kyc_rejection_reason: action === 'reject' ? reason : null,
            status: action === 'reject' ? 'offline' : row.status,
          }),
  );
  const reviewDocument = vi.fn(async () =>
    options.previousDocStatus === null
      ? null
      : {
          previousStatus: options.previousDocStatus ?? 'pending',
          reviewedAt: new Date('2026-12-14T04:00:00.000Z'),
        },
  );
  const resetKycToPending = vi.fn(async () =>
    row === null ? null : riderRow({ ...row, kyc_status: 'pending', status: 'offline' }),
  );
  const updateCommission = vi.fn(
    async (_c: unknown, _id: string, fields: Record<string, string | undefined>) =>
      row === null
        ? null
        : riderRow({
            ...row,
            rider_commission_rate: fields.riderCommissionRate ?? row.rider_commission_rate,
            per_delivery_bonus: fields.perDeliveryBonus ?? row.per_delivery_bonus,
          }),
  );
  const createSignedDownloadUrl = vi.fn(async (input: { storageKey: string; expiresAt: Date }) => ({
    url: `/api/v1/uploads/signed/${input.storageKey}?expires=1&actor=${ADMIN.id}&signature=abc`,
    expiresAt: input.expiresAt,
  }));
  const repo = {
    list: vi.fn(async () => (row === null ? [] : [row])),
    findById: vi.fn(async () => row),
    lockById: vi.fn(async () => row),
    documents: vi.fn(async () => [
      {
        doc_type: 'nid_front',
        status: 'pending',
        file_key: 'rider_document/0f8fad5b-d9cb-469f-a165-70867728950e.pdf',
        upload_id: '33333333-3333-4333-8333-333333333333',
        reviewed_by: null,
        reviewed_at: null,
        created_at: new Date('2026-12-14T03:05:00.000Z'),
      },
      {
        doc_type: 'license',
        status: 'pending',
        file_key: 'rider_document/0f8fad5b-d9cb-469f-a165-70867728950f.pdf',
        upload_id: null,
        reviewed_by: null,
        reviewed_at: null,
        created_at: new Date('2026-12-14T03:06:00.000Z'),
      },
    ]),
    documentStates: vi.fn(
      async () =>
        options.documents ?? [
          { docType: 'nid_front', status: 'pending' },
          { docType: 'license', status: 'pending' },
        ],
    ),
    decideKyc,
    reviewDocument,
    resetKycToPending,
    updateCommission,
  };
  const db = {
    withTx: vi.fn(async (_actor: string, fn: (client: TxClient) => Promise<unknown>) =>
      fn({
        query: async () => ({
          rows: [{ overdue: false, auto_offline: true, reserved: false }],
          rowCount: 0,
        }),
      } as unknown as TxClient),
    ),
  };
  const encryption = {
    decrypt: vi.fn((purpose: string, payload: Buffer) => {
      if (options.decryptThrows) throw new Error('cannot decrypt');
      return payload.toString().slice(purpose.length + 1);
    }),
  };
  const service = new AdminRidersService(
    db as unknown as DbService,
    repo as unknown as AdminRidersRepository,
    { record: auditRecord } as unknown as AuditService,
    encryption as unknown as EncryptionService,
    { createSignedDownloadUrl } as unknown as StoragePort,
    mockNotifications().service,
    { S3_SIGNED_DOWNLOAD_TTL_SECONDS: 300 } as never,
  );
  return {
    service,
    auditRecord,
    decideKyc,
    reviewDocument,
    resetKycToPending,
    updateCommission,
    createSignedDownloadUrl,
  };
}

async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
    return 'no-error';
  } catch (error) {
    return error instanceof AppError ? error.code : `other:${String(error)}`;
  }
}

describe('AdminRidersService (T6.02)', () => {
  it('refuses non-admins and answers 404 for malformed or missing ids', async () => {
    const { service } = build();
    expect(await codeOf(service.list(CUSTOMER, {}))).toBe('FORBIDDEN');
    expect(await codeOf(service.get(ADMIN, 'not-a-uuid'))).toBe('NOT_FOUND');
    expect(await codeOf(build({ row: null }).service.get(ADMIN, RIDER_ID))).toBe('NOT_FOUND');
    expect(await codeOf(service.approve(CUSTOMER, RIDER_ID, {}, {}))).toBe('FORBIDDEN');
  });

  it('lists the queue masked, with missing required documents named', async () => {
    const { service } = build({ row: riderRow({ document_types: ['nid_front'] }) });
    const page = await service.list(ADMIN, { kycStatus: 'pending' });
    expect(page.items).toHaveLength(1);
    expect(page.items[0]?.citizenshipNumberMasked).toBe('****1234');
    expect(page.items[0]?.licenseNumberMasked).toBe('****3456');
    expect(page.items[0]?.missingRequiredDocuments).toEqual(['license']);
    expect(JSON.stringify(page)).not.toContain('27017201234');
    expect(JSON.stringify(page)).not.toContain('signedUrl');
  });

  it('answers masked numbers as null when ciphertext is undecryptable (seed rows)', async () => {
    const { service } = build({ decryptThrows: true });
    const page = await service.list(ADMIN, {});
    expect(page.items[0]?.citizenshipNumberMasked).toBeNull();
    expect(page.items[0]?.licenseNumberMasked).toBeNull();
  });

  it('mints signed URLs on detail only, null when the upload row is gone', async () => {
    const { service, createSignedDownloadUrl } = build();
    const detail = await service.get(ADMIN, RIDER_ID);
    expect(detail.documents).toHaveLength(2);
    expect(detail.documents[0]?.signedUrl).toContain('/api/v1/uploads/signed/rider_document/');
    expect(detail.documents[0]?.signedUrlExpiresAt).not.toBeNull();
    const ttlMs =
      new Date(detail.documents[0]?.signedUrlExpiresAt as string).getTime() - Date.now();
    expect(ttlMs).toBeLessThanOrEqual(5 * 60 * 1000);
    expect(detail.documents[1]?.signedUrl).toBeNull();
    expect(createSignedDownloadUrl).toHaveBeenCalledTimes(1);
    expect(createSignedDownloadUrl.mock.calls[0]?.[0]).toMatchObject({
      purpose: 'rider_document',
      actorUserId: ADMIN.id,
    });
  });

  it('approves a pending rider with documents and audits the decision', async () => {
    const { service, auditRecord } = build();
    const approved = await service.approve(ADMIN, RIDER_ID, { reason: 'docs clear' }, {});
    expect(approved.kycStatus).toBe('approved');
    expect(approved.status).toBe('offline');
    expect(approved.kycReviewedBy).toBe(ADMIN.id);
    expect(auditRecord).toHaveBeenCalledTimes(1);
    const event = auditRecord.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(event.action).toBe('rider.kyc_approve');
    expect(event.entityType).toBe('rider');
    expect(JSON.stringify(event)).not.toContain('27017201234');
  });

  it('refuses approval with missing or rejected required documents, naming them', async () => {
    const missing = build({ documents: [{ docType: 'nid_front', status: 'pending' }] });
    await expect(missing.service.approve(ADMIN, RIDER_ID, {}, {})).rejects.toMatchObject({
      code: 'KYC_DOCUMENTS_INCOMPLETE',
      statusCode: 422,
      params: expect.objectContaining({ missingDocuments: 'license' }),
    });
    expect(missing.decideKyc).not.toHaveBeenCalled();

    const rejected = build({
      documents: [
        { docType: 'nid_front', status: 'approved' },
        { docType: 'license', status: 'rejected' },
      ],
    });
    await expect(rejected.service.approve(ADMIN, RIDER_ID, {}, {})).rejects.toMatchObject({
      code: 'KYC_DOCUMENTS_INCOMPLETE',
      params: expect.objectContaining({ rejectedDocuments: 'license' }),
    });
  });

  it('refuses approval when the licence expiry has lapsed', async () => {
    const { service, decideKyc } = build({
      row: riderRow({ kyc_status: 'expired', license_expiry: '2020-01-01' }),
    });
    expect(await codeOf(service.approve(ADMIN, RIDER_ID, {}, {}))).toBe('VALIDATION_ERROR');
    expect(decideKyc).not.toHaveBeenCalled();
  });

  it('same-state decisions are 409 conflicts', async () => {
    const approved = build({ row: riderRow({ kyc_status: 'approved' }) });
    await expect(approved.service.approve(ADMIN, RIDER_ID, {}, {})).rejects.toMatchObject({
      code: 'KYC_STATUS_CONFLICT',
      statusCode: 409,
      params: { fromStatus: 'approved', toStatus: 'approved' },
    });
    const rejected = build({ row: riderRow({ kyc_status: 'rejected' }) });
    expect(await codeOf(rejected.service.reject(ADMIN, RIDER_ID, { reason: 'again' }, {}))).toBe(
      'KYC_STATUS_CONFLICT',
    );
  });

  it('rejects an online approved rider, forcing offline, reason stored and audited', async () => {
    const { service, auditRecord } = build({
      row: riderRow({ kyc_status: 'approved', status: 'online' }),
    });
    const rejected = await service.reject(ADMIN, RIDER_ID, { reason: 'fake licence' }, {});
    expect(rejected.kycStatus).toBe('rejected');
    expect(rejected.status).toBe('offline');
    expect(rejected.kycRejectionReason).toBe('fake licence');
    const event = auditRecord.mock.calls[0]?.[1] as { action: string; data: unknown };
    expect(event.action).toBe('rider.kyc_reject');
    expect(event.data).toMatchObject({ reason: 'fake licence', riderStatusAfter: 'offline' });
  });

  it('reviews a document; un-approving one resets an approved profile', async () => {
    const { service, auditRecord, resetKycToPending } = build({
      row: riderRow({ kyc_status: 'approved', status: 'online' }),
      previousDocStatus: 'approved',
    });
    const reviewed = await service.reviewDocument(
      ADMIN,
      RIDER_ID,
      'license',
      { status: 'rejected', reason: 'blurry' },
      {},
    );
    expect(reviewed.status).toBe('rejected');
    expect(reviewed.riderKycStatus).toBe('pending');
    expect(reviewed.riderStatus).toBe('offline');
    expect(resetKycToPending).toHaveBeenCalledTimes(1);
    const event = auditRecord.mock.calls[0]?.[1] as { action: string; data: unknown };
    expect(event.action).toBe('rider.document_review');
    expect(event.data).toMatchObject({ docType: 'license', kycReset: true, reason: 'blurry' });
  });

  it('document review: unknown type 422, unattached 404, same status 409', async () => {
    const { service } = build();
    expect(
      await codeOf(service.reviewDocument(ADMIN, RIDER_ID, 'passport', { status: 'approved' })),
    ).toBe('VALIDATION_ERROR');
    const unattached = build({ previousDocStatus: null });
    expect(
      await codeOf(
        unattached.service.reviewDocument(ADMIN, RIDER_ID, 'selfie', { status: 'approved' }),
      ),
    ).toBe('NOT_FOUND');
    const same = build({ previousDocStatus: 'approved' });
    expect(
      await codeOf(same.service.reviewDocument(ADMIN, RIDER_ID, 'license', { status: 'approved' })),
    ).toBe('KYC_STATUS_CONFLICT');
  });

  it('edits commission with no API audit row (the trigger owns it)', async () => {
    const { service, auditRecord } = build();
    const updated = await service.updateCommission(ADMIN, RIDER_ID, {
      riderCommissionRate: '80.00',
      perDeliveryBonus: '5.00',
    });
    expect(updated.riderCommissionRate).toBe('80.00');
    expect(updated.perDeliveryBonus).toBe('5.00');
    expect(auditRecord).not.toHaveBeenCalled();
  });
});
