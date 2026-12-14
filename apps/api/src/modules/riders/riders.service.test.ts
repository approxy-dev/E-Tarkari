import { describe, expect, it, vi } from 'vitest';
import type { AuditService } from '../../common/audit/audit.service.js';
import type { AuthenticatedUser } from '../../common/decorators/current-user.decorator.js';
import { AppError, Errors } from '../../common/errors/app-error.js';
import type { AppConfig } from '../../config/config.module.js';
import type { EncryptionService } from '../../crypto/crypto.module.js';
import { hmacSha256Hex } from '../../crypto/hex.js';
import type { DbService, TxClient } from '../../db/db.service.js';
import type { CreateRiderBody } from '../../openapi/schemas/rider.schema.js';
import type { UploadsService } from '../uploads/uploads.service.js';
import type { RiderRow, RidersRepository } from './riders.repository.js';
import { RidersService } from './riders.service.js';

/**
 * Rider-onboarding decisions against fakes (T6.01): canonicalise →
 * encrypt + HMAC, duplicate 409s naming no owner, masked answers,
 * the KYC reset on identity/document change, audit ownership, and
 * the KYC gate. The e2e suite proves the same against real
 * PostgreSQL; this file proves the service asks in the right order.
 * The fake encryption is reversible-by-construction so the mask
 * path runs; real AES-GCM is the crypto module's own test.
 */

const RIDER_USER: AuthenticatedUser = {
  id: '11111111-1111-4111-8111-111111111111',
  role: 'rider',
  sessionId: 'family-1',
};
const CUSTOMER: AuthenticatedUser = { ...RIDER_USER, role: 'customer' };
const RIDER_ID = '22222222-2222-4222-8222-222222222222';
const UPLOAD_ID = '33333333-3333-4333-8333-333333333333';
const HMAC_KEY = 'test-hmac-key-at-least-32-bytes-long-value';

const BODY: CreateRiderBody = {
  addressText: 'Dhangadhi-2',
  latitude: 28.687,
  longitude: 80.589,
  citizenshipNumber: '27-01-72-01234',
  licenseNumber: '01-06-123456',
  licenseExpiry: '2030-01-15',
  vehicleType: 'motorcycle',
  vehicleNumber: 'SU 1 PA 1111',
};

function hash(domain: string, canonical: string): Buffer {
  return Buffer.from(hmacSha256Hex(HMAC_KEY, `${domain}|${canonical}`), 'hex');
}

function riderRow(overrides: Partial<RiderRow> = {}): RiderRow {
  return {
    id: RIDER_ID,
    user_id: RIDER_USER.id,
    address_text: 'Dhangadhi-2',
    latitude: 28.687,
    longitude: 80.589,
    citizenship_no_enc: Buffer.from('riders.citizenship_no_enc:27017201234'),
    citizenship_no_hash: hash('rider-citizenship', '27017201234'),
    license_no_enc: Buffer.from('riders.license_no_enc:0106123456'),
    license_no_hash: hash('rider-license', '0106123456'),
    license_expiry: '2030-01-15',
    vehicle_type: 'motorcycle',
    vehicle_number: 'SU1PA1111',
    kyc_status: 'pending',
    kyc_rejection_reason: null,
    status: 'offline',
    rider_commission_rate: '100.00',
    per_delivery_bonus: '0.00',
    rating_avg: '0.00',
    rating_count: 0,
    total_deliveries: 0,
    created_at: new Date('2026-12-14T03:04:05.000Z'),
    updated_at: new Date('2026-12-14T03:04:05.000Z'),
    ...overrides,
  };
}

interface Fakes {
  service: RidersService;
  insert: ReturnType<typeof vi.fn>;
  update: ReturnType<typeof vi.fn>;
  auditRecord: ReturnType<typeof vi.fn>;
  upsertDocument: ReturnType<typeof vi.fn>;
}

function build(
  options: {
    existing?: RiderRow | null;
    duplicates?: { citizenship: boolean; license: boolean; vehicle: boolean };
    documentKey?: string | null;
    uploadError?: Error;
  } = {},
): Fakes {
  const existing = options.existing === undefined ? null : options.existing;
  const insert = vi.fn(async () => riderRow());
  const update = vi.fn(async (_c, _id, _u, patch: { resetKyc: boolean }) =>
    riderRow({
      ...(existing ?? {}),
      kyc_status: patch.resetKyc ? 'pending' : (existing?.kyc_status ?? 'pending'),
      status: patch.resetKyc ? 'offline' : (existing?.status ?? 'offline'),
    }),
  );
  const auditRecord = vi.fn(async () => true);
  const upsertDocument = vi.fn(async () => ({ replaced: options.documentKey != null }));
  const repo = {
    lockUser: vi.fn(async () => undefined),
    findByUserId: vi.fn(async () => existing),
    duplicates: vi.fn(
      async () => options.duplicates ?? { citizenship: false, license: false, vehicle: false },
    ),
    defaultCommissionRate: vi.fn(async () => '100'),
    insert,
    update,
    documents: vi.fn(async () => []),
    documentFileKey: vi.fn(async () => options.documentKey ?? null),
    upsertDocument,
  };
  const db = {
    withTx: vi.fn(async (_actor: string, fn: (client: TxClient) => Promise<unknown>) =>
      fn({} as TxClient),
    ),
  };
  const encryption = {
    encrypt: vi.fn((purpose: string, plaintext: string) => Buffer.from(`${purpose}:${plaintext}`)),
    decrypt: vi.fn((purpose: string, payload: Buffer) =>
      payload.toString().slice(purpose.length + 1),
    ),
  };
  const config = { requireSecret: vi.fn(() => HMAC_KEY) };
  const uploads = {
    assertOwnedConfirmedUploadById: vi.fn(async () => {
      if (options.uploadError) throw options.uploadError;
      return { storage_key: 'rider_document/abc.pdf' };
    }),
  };
  const service = new RidersService(
    db as unknown as DbService,
    repo as unknown as RidersRepository,
    { record: auditRecord } as unknown as AuditService,
    encryption as unknown as EncryptionService,
    config as unknown as AppConfig,
    uploads as unknown as UploadsService,
  );
  return { service, insert, update, auditRecord, upsertDocument };
}

async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
    return 'no-error';
  } catch (error) {
    return error instanceof AppError ? error.code : `other:${String(error)}`;
  }
}

describe('RidersService (T6.01)', () => {
  it('onboards: canonicalised, encrypted, HMAC-hashed, masked, no API audit row', async () => {
    const { service, insert, auditRecord } = build();
    const profile = await service.onboard(RIDER_USER, BODY);
    expect(profile.citizenshipNumberMasked).toBe('****1234');
    expect(profile.licenseNumberMasked).toBe('****3456');
    expect(profile.kycStatus).toBe('pending');
    expect(profile.vehicleNumber).toBe('SU1PA1111');
    expect(JSON.stringify(profile)).not.toContain('27017201234');
    const fields = insert.mock.calls[0]?.[2] as Record<string, unknown>;
    expect((fields.citizenshipEnc as Buffer).toString()).toBe(
      'riders.citizenship_no_enc:27017201234',
    );
    expect(
      (fields.citizenshipHash as Buffer).equals(hash('rider-citizenship', '27017201234')),
    ).toBe(true);
    expect((fields.licenseHash as Buffer).equals(hash('rider-license', '0106123456'))).toBe(true);
    expect(fields.commissionRate).toBe('100');
    // trg_audit_riders_i owns the insert row.
    expect(auditRecord).not.toHaveBeenCalled();
  });

  it('refuses a non-rider, a second onboarding, and each duplicate with its own 409', async () => {
    expect(await codeOf(build().service.onboard(CUSTOMER, BODY))).toBe('FORBIDDEN');
    expect(await codeOf(build({ existing: riderRow() }).service.onboard(RIDER_USER, BODY))).toBe(
      'RIDER_ALREADY_ONBOARDED',
    );
    const dup = (d: { citizenship: boolean; license: boolean; vehicle: boolean }) =>
      codeOf(build({ duplicates: d }).service.onboard(RIDER_USER, BODY));
    expect(await dup({ citizenship: true, license: true, vehicle: true })).toBe(
      'CITIZENSHIP_TAKEN',
    );
    expect(await dup({ citizenship: false, license: true, vehicle: true })).toBe(
      'DRIVING_LICENSE_TAKEN',
    );
    expect(await dup({ citizenship: false, license: false, vehicle: true })).toBe(
      'VEHICLE_NUMBER_TAKEN',
    );
  });

  it('validates identity shape and license expiry as field errors', async () => {
    const bad = (patch: Partial<CreateRiderBody>) =>
      build().service.onboard(RIDER_USER, { ...BODY, ...patch });
    await expect(bad({ citizenshipNumber: '12!' })).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      params: { fields: [{ field: 'citizenshipNumber', rule: 'identity_number_invalid' }] },
    });
    await expect(bad({ licenseExpiry: '2020-01-01' })).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
    await expect(bad({ licenseExpiry: '2030-02-31' })).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      params: { fields: [{ field: 'licenseExpiry', rule: 'invalid_date' }] },
    });
  });

  it('answers 404 before onboarding on read and patch', async () => {
    expect(await codeOf(build().service.getMine(RIDER_USER))).toBe('NOT_FOUND');
    expect(await codeOf(build().service.updateMine(RIDER_USER, { addressText: 'X' }))).toBe(
      'NOT_FOUND',
    );
  });

  it('patches address on an approved rider without KYC reset, API-audited', async () => {
    const { service, update, auditRecord } = build({
      existing: riderRow({ kyc_status: 'approved', status: 'online' }),
    });
    await service.updateMine(RIDER_USER, { addressText: 'Dhangadhi-5' });
    expect(update.mock.calls[0]?.[3]).toMatchObject({
      addressText: 'Dhangadhi-5',
      resetKyc: false,
    });
    expect(auditRecord).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: 'rider.update',
        data: { changedFields: ['addressText'], kycReset: false },
      }),
    );
  });

  it('re-encrypts a changed citizenship number and resets approved KYC to pending/offline', async () => {
    const { service, update, auditRecord } = build({
      existing: riderRow({ kyc_status: 'approved', status: 'online' }),
    });
    await service.updateMine(RIDER_USER, { citizenshipNumber: '27-01-72-99999' });
    const patch = update.mock.calls[0]?.[3] as Record<string, unknown>;
    expect(patch.resetKyc).toBe(true);
    expect((patch.citizenshipEnc as Buffer).toString()).toBe(
      'riders.citizenship_no_enc:27017299999',
    );
    expect((patch.citizenshipHash as Buffer).equals(hash('rider-citizenship', '27017299999'))).toBe(
      true,
    );
    // The kyc_status flip is the trigger's riders.update row.
    expect(auditRecord).not.toHaveBeenCalled();
  });

  it('treats a respelled same number as a no-op', async () => {
    const { service, update, auditRecord } = build({ existing: riderRow() });
    const profile = await service.updateMine(RIDER_USER, {
      citizenshipNumber: '27 01 72 01234',
      vehicleNumber: 'su 1 pa 1111',
    });
    expect(profile.citizenshipNumberMasked).toBe('****1234');
    expect(update).not.toHaveBeenCalled();
    expect(auditRecord).not.toHaveBeenCalled();
  });

  it('attaches a document, replacing and resetting KYC on a non-pending profile', async () => {
    const { service, upsertDocument, update, auditRecord } = build({
      existing: riderRow({ kyc_status: 'approved', status: 'online' }),
      documentKey: 'rider_document/old.pdf',
    });
    await service.attachDocument(RIDER_USER, 'license', { uploadId: UPLOAD_ID });
    expect(upsertDocument).toHaveBeenCalledWith(
      expect.anything(),
      RIDER_ID,
      'license',
      'rider_document/abc.pdf',
    );
    expect(update.mock.calls[0]?.[3]).toMatchObject({ resetKyc: true });
    expect(auditRecord).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: 'rider.update',
        data: { changedFields: ['documents.license'], replaced: true, kycReset: true },
      }),
    );
  });

  it('re-attaching the same upload is a no-op; a foreign upload is the one 422', async () => {
    const same = build({
      existing: riderRow({ kyc_status: 'approved', status: 'online' }),
      documentKey: 'rider_document/abc.pdf',
    });
    await same.service.attachDocument(RIDER_USER, 'license', { uploadId: UPLOAD_ID });
    expect(same.upsertDocument).not.toHaveBeenCalled();
    expect(same.auditRecord).not.toHaveBeenCalled();

    const foreign = build({
      existing: riderRow(),
      uploadError: Errors.validation([{ field: 'uploadId', rule: 'not_owned_confirmed_upload' }]),
    });
    expect(
      await codeOf(foreign.service.attachDocument(RIDER_USER, 'license', { uploadId: UPLOAD_ID })),
    ).toBe('VALIDATION_ERROR');
    expect(
      await codeOf(
        build({ existing: riderRow() }).service.attachDocument(RIDER_USER, 'passport', {
          uploadId: UPLOAD_ID,
        }),
      ),
    ).toBe('VALIDATION_ERROR');
  });

  it('gates requireKycApproved on the approved status', async () => {
    const client = {} as TxClient;
    await expect(
      build({ existing: riderRow({ kyc_status: 'approved' }) }).service.requireKycApproved(
        client,
        RIDER_USER.id,
      ),
    ).resolves.toMatchObject({ id: RIDER_ID });
    expect(
      await codeOf(
        build({ existing: riderRow() }).service.requireKycApproved(client, RIDER_USER.id),
      ),
    ).toBe('KYC_REQUIRED');
    expect(await codeOf(build().service.requireKycApproved(client, RIDER_USER.id))).toBe(
      'KYC_REQUIRED',
    );
  });
});
