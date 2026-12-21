import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { TokenService } from '../src/auth/token.service.js';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter.js';
import { DbService } from '../src/db/db.service.js';
import { API_GLOBAL_PREFIX, GLOBAL_PREFIX_EXEMPT_ROUTES } from '../src/http/routing.js';
import { RidersService } from '../src/modules/riders/riders.service.js';
import {
  databaseAvailable,
  insertUser,
  openTestDb,
  releaseUsers,
  testDatabaseUrl,
  uniquePhone,
  type TestDb,
} from './db-test-helper.js';

/**
 * T6.02 KYC review acceptance, real PostgreSQL:
 *
 *   - a pending rider is listed/filtered in the admin queue;
 *     non-admins are 403 everywhere;
 *   - approval with a required document missing (or rejected) is
 *     422 `KYC_DOCUMENTS_INCOMPLETE` naming it;
 *   - the detail read mints signed document URLs (≤ 5 min) that
 *     fetch the bytes without a session, fail tampered/expired,
 *     and are audited under the minting admin;
 *   - per-document review stamps status, same-status is 409,
 *     unattached is 404;
 *   - commission edits validate bounds, reflect in the rider's
 *     own profile, and are trigger-audited only;
 *   - approve passes the `requireKycApproved` gate and the DB
 *     online check; re-approve is 409; reject forces an online
 *     rider offline with the reason visible on `GET /me/rider`;
 *   - a seeded-style rider with dummy ciphertext bytes reads
 *     masked-null, never 500.
 *
 * Identity numbers are unique per run (released users keep their
 * rider rows). Skips cleanly without `etarkari_test`.
 */

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

const BASE = '/api/v1';
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(100, 7),
]);

function digits(length: number): string {
  let out = '';
  while (out.length < length) out += String(Math.floor(Math.random() * 1e9));
  return out.slice(0, length);
}

interface SummaryBody {
  id: string;
  kycStatus: string;
  status: string;
  kycRejectionReason: string | null;
  kycReviewedBy: string | null;
  citizenshipNumberMasked: string | null;
  riderCommissionRate: string;
  perDeliveryBonus: string;
  missingRequiredDocuments: string[];
  user: { id: string; phone: string };
  [key: string]: unknown;
}

describeDb('admin rider KYC review (e2e)', () => {
  let app: INestApplication;
  let helper: TestDb;
  let tokens: TokenService;
  let storageDir: string;
  const createdUsers: string[] = [];
  const savedEnv = { ...process.env };
  let ipCounter = 0;

  const citizenship = `27${digits(9)}`;
  const license = `01${digits(8)}`;
  const vehicle = `SU${digits(6)}`;

  function nextIp(): string {
    ipCounter += 1;
    return `198.51.118.${(ipCounter % 250) + 1}`;
  }

  function call(method: 'get' | 'post' | 'patch' | 'put', path: string, auth?: string) {
    const req = request(app.getHttpServer())[method](path).set('X-Forwarded-For', nextIp());
    if (auth) req.set('Authorization', `Bearer ${auth}`);
    return req;
  }

  async function makeUser(role: string): Promise<{ id: string; token: string }> {
    const id = await insertUser(helper, { role, phone: uniquePhone() });
    createdUsers.push(id);
    const { token } = await tokens.sign({
      userId: id,
      role: role as never,
      sessionId: randomUUID(),
    });
    return { id, token };
  }

  async function uploadAndAttach(
    riderToken: string,
    docType: string,
  ): Promise<{ uploadId: string; fileKey: string }> {
    const grant = await call('post', `${BASE}/me/uploads`, riderToken).send({
      purpose: 'rider_document',
      contentType: 'image/png',
      sizeBytes: PNG.length,
    });
    expect(grant.status, JSON.stringify(grant.body)).toBe(201);
    const put = await call('put', grant.body.uploadUrl as string, riderToken)
      .set('Content-Type', 'image/png')
      .send(PNG);
    expect(put.status).toBe(200);
    const confirm = await call(
      'post',
      `${BASE}/me/uploads/${grant.body.uploadId}/confirm`,
      riderToken,
    ).send({});
    expect(confirm.status).toBe(200);
    const attach = await call('put', `${BASE}/me/rider/documents/${docType}`, riderToken).send({
      uploadId: grant.body.uploadId,
    });
    expect(attach.status, JSON.stringify(attach.body)).toBe(200);
    return { uploadId: grant.body.uploadId as string, fileKey: grant.body.fileKey as string };
  }

  let admin: { id: string; token: string };
  let rider: { id: string; token: string };
  let riderId: string;

  beforeAll(async () => {
    helper = openTestDb();
    storageDir = await mkdtemp(path.join(tmpdir(), 'etarkari-admin-rider-e2e-'));

    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = testDatabaseUrl;
    process.env.SMS_PROVIDER = 'log';
    process.env.SMS_VERIFICATION_ENABLED = 'true';
    process.env.DEV_FIXED_OTP = '123456';
    process.env.JWT_ACCESS_SECRET = 'test-access-secret-at-least-32-bytes-long';
    process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-at-least-32-bytes-long';
    process.env.HMAC_KEY = 'test-hmac-key-at-least-32-bytes-long-value';
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 9).toString('base64');
    process.env.ENCRYPTION_KEY_VERSION = '1';
    delete process.env.ENCRYPTION_KEY_PREVIOUS;
    delete process.env.ENCRYPTION_KEY_PREVIOUS_VERSIONS;
    process.env.COOKIE_SECURE = 'false';
    delete process.env.COOKIE_DOMAIN;
    delete process.env.REDIS_URL;
    delete process.env.ESEWA_ENABLED;
    delete process.env.KHALTI_ENABLED;
    process.env.STORAGE_PROVIDER = 'local';
    process.env.STORAGE_LOCAL_DIR = storageDir;

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    (app as unknown as { set: (key: string, value: unknown) => void }).set('trust proxy', 1);
    app.setGlobalPrefix(API_GLOBAL_PREFIX, { exclude: [...GLOBAL_PREFIX_EXEMPT_ROUTES] });
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();
    tokens = app.get(TokenService);

    admin = await makeUser('admin');
    rider = await makeUser('rider');
    const onboard = await call('post', `${BASE}/me/rider`, rider.token).send({
      addressText: 'Kathmandu-2',
      latitude: 28.687,
      longitude: 80.589,
      citizenshipNumber: citizenship,
      licenseNumber: license,
      licenseExpiry: '2030-01-15',
      vehicleType: 'motorcycle',
      vehicleNumber: vehicle,
    });
    expect(onboard.status, JSON.stringify(onboard.body)).toBe(201);
    riderId = onboard.body.id as string;
    await uploadAndAttach(rider.token, 'nid_front');
  });

  afterAll(async () => {
    await app?.close();
    if (helper !== undefined) {
      await releaseUsers(helper, createdUsers);
      await helper.close();
    }
    if (storageDir) await rm(storageDir, { recursive: true, force: true });
    process.env = savedEnv;
  });

  it('lists the pending rider in the queue; non-admins are 403', async () => {
    const queue = await call(
      'get',
      `${BASE}/admin/riders?kycStatus=pending&vehicleType=motorcycle&limit=100`,
      admin.token,
    );
    expect(queue.status, JSON.stringify(queue.body)).toBe(200);
    const mine = (queue.body.items as SummaryBody[]).find((item) => item.id === riderId);
    expect(mine).toBeDefined();
    expect(mine?.kycStatus).toBe('pending');
    expect(mine?.citizenshipNumberMasked).toBe(`****${citizenship.slice(-4)}`);
    expect(mine?.missingRequiredDocuments).toEqual(['license']);
    expect(JSON.stringify(queue.body)).not.toContain(citizenship);
    expect(JSON.stringify(queue.body)).not.toContain('signedUrl');

    const approved = await call(
      'get',
      `${BASE}/admin/riders?kycStatus=approved&limit=100`,
      admin.token,
    );
    expect((approved.body.items as SummaryBody[]).some((item) => item.id === riderId)).toBe(false);
    expect((await call('get', `${BASE}/admin/riders?kycStatus=bogus`, admin.token)).status).toBe(
      422,
    );
    expect(
      (await call('get', `${BASE}/admin/riders?cursor=not-a-cursor`, admin.token)).status,
    ).toBe(422);

    const customer = await makeUser('customer');
    for (const attempt of [
      call('get', `${BASE}/admin/riders`, customer.token),
      call('get', `${BASE}/admin/riders/${riderId}`, customer.token),
      call('post', `${BASE}/admin/riders/${riderId}/kyc/approve`, customer.token).send({}),
      call('post', `${BASE}/admin/riders/${riderId}/kyc/reject`, customer.token).send({
        reason: 'no',
      }),
      call('patch', `${BASE}/admin/riders/${riderId}/commission`, customer.token).send({
        riderCommissionRate: '1',
      }),
      call('patch', `${BASE}/admin/riders/${riderId}/documents/nid_front`, customer.token).send({
        status: 'approved',
      }),
      call('get', `${BASE}/admin/riders`, rider.token),
    ]) {
      expect((await attempt).status).toBe(403);
    }
    expect((await call('get', `${BASE}/admin/riders`)).status).toBe(401);
    expect((await call('get', `${BASE}/admin/riders/${randomUUID()}`, admin.token)).status).toBe(
      404,
    );
  });

  it('refuses approval while a required document is missing, naming it', async () => {
    const res = await call('post', `${BASE}/admin/riders/${riderId}/kyc/approve`, admin.token).send(
      {},
    );
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('KYC_DOCUMENTS_INCOMPLETE');
    expect(res.body.params.missingDocuments).toBe('license');
    expect(JSON.stringify(res.body.params.fields)).toContain('documents.license');

    // The gate agrees: a pending rider is not KYC-approved.
    const riders = app.get(RidersService);
    const db = app.get(DbService);
    await expect(
      db.withTx(rider.id, (client) => riders.requireKycApproved(client, rider.id)),
    ).rejects.toMatchObject({ code: 'KYC_REQUIRED' });
  });

  it('detail mints signed URLs that fetch bytes, fail tampered/expired, and audit', async () => {
    const licenseDoc = await uploadAndAttach(rider.token, 'license');
    const detail = await call('get', `${BASE}/admin/riders/${riderId}`, admin.token);
    expect(detail.status, JSON.stringify(detail.body)).toBe(200);
    expect(detail.body.missingRequiredDocuments).toEqual([]);
    const docs = detail.body.documents as Array<{
      docType: string;
      signedUrl: string;
      signedUrlExpiresAt: string;
    }>;
    expect(docs.map((doc) => doc.docType)).toEqual(['nid_front', 'license']);
    for (const doc of docs) {
      const ttlMs = new Date(doc.signedUrlExpiresAt).getTime() - Date.now();
      expect(ttlMs).toBeGreaterThan(0);
      expect(ttlMs).toBeLessThanOrEqual(5 * 60 * 1000);
      expect(doc.signedUrl).not.toContain(citizenship);
    }

    const signedUrl = docs.find((doc) => doc.docType === 'license')?.signedUrl as string;
    // No session: the signature is the credential. Binary-safe
    // fetch, or supertest tries to parse the PNG as text/JSON.
    const fetched = await call('get', signedUrl)
      .buffer(true)
      .parse((res, callback) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => callback(null, Buffer.concat(chunks)));
      });
    expect(fetched.status).toBe(200);
    expect((fetched.body as Buffer).equals(PNG)).toBe(true);
    expect(fetched.headers['cache-control']).toContain('no-store');

    // Tampered signature and a moved expiry are the same 404.
    const tampered = signedUrl.replace(/signature=([0-9a-f])/, (_m, c: string) =>
      c === '0' ? 'signature=1' : 'signature=0',
    );
    expect((await call('get', tampered)).status).toBe(404);
    const expired = signedUrl.replace(/expires=\d+/, 'expires=1000000000');
    expect((await call('get', expired)).status).toBe(404);
    const noGrant = signedUrl.split('?')[0] as string;
    expect((await call('get', noGrant)).status).toBe(404);

    // The fetch was audited under the minting admin, without the URL.
    const audit = await helper.query<{ actor_user_id: string; new_data: unknown }>(
      `SELECT actor_user_id, new_data FROM audit_logs
        WHERE action = 'upload.download' AND entity_id = $1`,
      [licenseDoc.uploadId],
    );
    expect(audit.length).toBeGreaterThanOrEqual(1);
    expect(audit[0]?.actor_user_id).toBe(admin.id);
    expect(JSON.stringify(audit[0]?.new_data)).toContain('signed_url');
    expect(JSON.stringify(audit[0]?.new_data)).not.toContain('signature');
  });

  it('per-document review stamps status; rejected required doc blocks approval', async () => {
    const approveDoc = await call(
      'patch',
      `${BASE}/admin/riders/${riderId}/documents/nid_front`,
      admin.token,
    ).send({ status: 'approved' });
    expect(approveDoc.status, JSON.stringify(approveDoc.body)).toBe(200);
    expect(approveDoc.body).toMatchObject({
      docType: 'nid_front',
      status: 'approved',
      riderKycStatus: 'pending',
    });
    // Same status again is a conflict, not a re-stamp.
    const again = await call(
      'patch',
      `${BASE}/admin/riders/${riderId}/documents/nid_front`,
      admin.token,
    ).send({ status: 'approved' });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('KYC_STATUS_CONFLICT');
    // Unattached document type is 404; unknown type is 422.
    expect(
      (
        await call('patch', `${BASE}/admin/riders/${riderId}/documents/selfie`, admin.token).send({
          status: 'approved',
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await call('patch', `${BASE}/admin/riders/${riderId}/documents/passport`, admin.token).send(
          { status: 'approved' },
        )
      ).status,
    ).toBe(422);
    // Rejecting needs a reason.
    expect(
      (
        await call('patch', `${BASE}/admin/riders/${riderId}/documents/license`, admin.token).send({
          status: 'rejected',
        })
      ).status,
    ).toBe(422);
    const rejectDoc = await call(
      'patch',
      `${BASE}/admin/riders/${riderId}/documents/license`,
      admin.token,
    ).send({ status: 'rejected', reason: 'photo is blurry' });
    expect(rejectDoc.status).toBe(200);

    const blocked = await call(
      'post',
      `${BASE}/admin/riders/${riderId}/kyc/approve`,
      admin.token,
    ).send({});
    expect(blocked.status).toBe(422);
    expect(blocked.body.params.rejectedDocuments).toBe('license');

    const fix = await call(
      'patch',
      `${BASE}/admin/riders/${riderId}/documents/license`,
      admin.token,
    ).send({ status: 'approved' });
    expect(fix.status).toBe(200);

    const audit = await helper.query<{ action: string }>(
      `SELECT action FROM audit_logs
        WHERE entity_type = 'rider' AND entity_id = $1 AND action = 'rider.document_review'`,
      [riderId],
    );
    expect(audit.length).toBe(3);
  });

  it('commission edits validate bounds and reflect in the rider profile', async () => {
    for (const body of [
      { riderCommissionRate: '100.01' },
      { riderCommissionRate: '-1' },
      { riderCommissionRate: '80.001' },
      { perDeliveryBonus: '-5.00' },
      { perDeliveryBonus: '10000.01' },
      { perDeliveryBonus: 'five' },
      {},
    ]) {
      const res = await call(
        'patch',
        `${BASE}/admin/riders/${riderId}/commission`,
        admin.token,
      ).send(body);
      expect(res.status, JSON.stringify(body)).toBe(422);
    }

    const before = await helper.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM audit_logs
        WHERE entity_type = 'riders' AND entity_id = $1 AND action = 'riders.update'`,
      [riderId],
    );
    const edited = await call(
      'patch',
      `${BASE}/admin/riders/${riderId}/commission`,
      admin.token,
    ).send({ riderCommissionRate: '80.00', perDeliveryBonus: '5.00' });
    expect(edited.status, JSON.stringify(edited.body)).toBe(200);
    expect(edited.body.riderCommissionRate).toBe('80.00');
    expect(edited.body.perDeliveryBonus).toBe('5.00');

    const mine = await call('get', `${BASE}/me/rider`, rider.token);
    expect(mine.body.riderCommissionRate).toBe('80.00');
    expect(mine.body.perDeliveryBonus).toBe('5.00');

    // Trigger-audited exactly once; no API commission row exists.
    const after = await helper.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM audit_logs
        WHERE entity_type = 'riders' AND entity_id = $1 AND action = 'riders.update'`,
      [riderId],
    );
    expect(Number(after[0]?.n)).toBe(Number(before[0]?.n) + 1);
    const apiRows = await helper.query<{ action: string }>(
      `SELECT action FROM audit_logs
        WHERE entity_type = 'rider' AND entity_id = $1
          AND action NOT IN ('rider.update', 'rider.document_review')`,
      [riderId],
    );
    expect(apiRows).toEqual([]);

    // Same values again: no-op success, no second trigger row.
    const noop = await call(
      'patch',
      `${BASE}/admin/riders/${riderId}/commission`,
      admin.token,
    ).send({ riderCommissionRate: '80.00', perDeliveryBonus: '5.00' });
    expect(noop.status).toBe(200);
    const afterNoop = await helper.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM audit_logs
        WHERE entity_type = 'riders' AND entity_id = $1 AND action = 'riders.update'`,
      [riderId],
    );
    expect(Number(afterNoop[0]?.n)).toBe(Number(after[0]?.n));
  });

  it('approve passes the KYC gate; reject forces offline with reason visible', async () => {
    const approved = await call(
      'post',
      `${BASE}/admin/riders/${riderId}/kyc/approve`,
      admin.token,
    ).send({ reason: 'documents verified' });
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    expect(approved.body.kycStatus).toBe('approved');
    expect(approved.body.status).toBe('offline');
    expect(approved.body.kycReviewedBy).toBe(admin.id);
    expect(approved.body.kycRejectionReason).toBeNull();

    // The gate helper passes now, and the DB lets the rider online.
    const riders = app.get(RidersService);
    const db = app.get(DbService);
    const gated = await db.withTx(rider.id, (client) =>
      riders.requireKycApproved(client, rider.id),
    );
    expect(gated.kyc_status).toBe('approved');
    await helper.query(
      `UPDATE riders
          SET status = 'online',
              current_location = ST_SetSRID(ST_MakePoint(80.59, 28.69), 4326)::geography,
              location_updated_at = now()
        WHERE id = $1`,
      [riderId],
    );

    // Re-approve is a conflict and does not rewrite the reviewer.
    const again = await call(
      'post',
      `${BASE}/admin/riders/${riderId}/kyc/approve`,
      admin.token,
    ).send({});
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('KYC_STATUS_CONFLICT');

    // Reject requires a reason, forces offline, rider sees why.
    expect(
      (await call('post', `${BASE}/admin/riders/${riderId}/kyc/reject`, admin.token).send({}))
        .status,
    ).toBe(422);
    const rejected = await call(
      'post',
      `${BASE}/admin/riders/${riderId}/kyc/reject`,
      admin.token,
    ).send({ reason: 'licence photo does not match' });
    expect(rejected.status, JSON.stringify(rejected.body)).toBe(200);
    expect(rejected.body.kycStatus).toBe('rejected');
    expect(rejected.body.status).toBe('offline');
    expect(rejected.body.kycRejectionReason).toBe('licence photo does not match');

    const mine = await call('get', `${BASE}/me/rider`, rider.token);
    expect(mine.body.kycStatus).toBe('rejected');
    expect(mine.body.status).toBe('offline');
    expect(mine.body.kycRejectionReason).toBe('licence photo does not match');

    await expect(
      db.withTx(rider.id, (client) => riders.requireKycApproved(client, rider.id)),
    ).rejects.toMatchObject({ code: 'KYC_REQUIRED' });

    // Audit pairing: one API decision row per decision beside the
    // trigger snapshots, reasons carried, numbers absent.
    const audit = await helper.query<{ action: string; entity_type: string; new_data: unknown }>(
      `SELECT action, entity_type, new_data FROM audit_logs
        WHERE entity_id = $1 AND action IN ('rider.kyc_approve', 'rider.kyc_reject')
        ORDER BY created_at, id`,
      [riderId],
    );
    expect(audit.map((row) => row.action)).toEqual(['rider.kyc_approve', 'rider.kyc_reject']);
    expect(JSON.stringify(audit)).toContain('licence photo does not match');
    expect(JSON.stringify(audit)).not.toContain(citizenship);
    expect(JSON.stringify(audit)).not.toContain(license);

    // Rejecting a rejected rider is a conflict; re-approve works
    // and clears the reason.
    expect(
      (
        await call('post', `${BASE}/admin/riders/${riderId}/kyc/reject`, admin.token).send({
          reason: 'again',
        })
      ).status,
    ).toBe(409);
    const reapproved = await call(
      'post',
      `${BASE}/admin/riders/${riderId}/kyc/approve`,
      admin.token,
    ).send({});
    expect(reapproved.status).toBe(200);
    expect(reapproved.body.kycStatus).toBe('approved');
    expect(reapproved.body.kycRejectionReason).toBeNull();
    expect(reapproved.body.status).toBe('offline');
  });

  it('un-approving a document resets an approved profile to pending/offline', async () => {
    await helper.query(
      `UPDATE riders SET status = 'online',
              current_location = ST_SetSRID(ST_MakePoint(80.59, 28.69), 4326)::geography
        WHERE id = $1`,
      [riderId],
    );
    const reviewed = await call(
      'patch',
      `${BASE}/admin/riders/${riderId}/documents/license`,
      admin.token,
    ).send({ status: 'pending' });
    expect(reviewed.status, JSON.stringify(reviewed.body)).toBe(200);
    expect(reviewed.body.riderKycStatus).toBe('pending');
    expect(reviewed.body.riderStatus).toBe('offline');
    const mine = await call('get', `${BASE}/me/rider`, rider.token);
    expect(mine.body.kycStatus).toBe('pending');
    expect(mine.body.status).toBe('offline');
  });

  it('a seeded-style rider with dummy ciphertext reads masked-null, not 500', async () => {
    const seedRider = await makeUser('rider');
    const rows = await helper.query<{ id: string }>(
      `INSERT INTO riders (user_id, address_text, home_location,
                           citizenship_no_enc, citizenship_no_hash,
                           license_no_enc, license_no_hash, license_expiry,
                           vehicle_type, vehicle_number, kyc_status, status)
       VALUES ($1, 'Kathmandu-5', ST_SetSRID(ST_MakePoint(80.61, 28.69), 4326)::geography,
               '\\x3101', $2, '\\x3201', $3, current_date + 365,
               'bicycle', $4, 'pending', 'offline')
       RETURNING id`,
      [
        seedRider.id,
        Buffer.from(digits(32), 'hex'),
        Buffer.from(digits(32), 'hex'),
        `SEED${digits(8)}`,
      ],
    );
    const seedId = rows[0]?.id as string;
    const detail = await call('get', `${BASE}/admin/riders/${seedId}`, admin.token);
    expect(detail.status, JSON.stringify(detail.body)).toBe(200);
    expect(detail.body.citizenshipNumberMasked).toBeNull();
    expect(detail.body.licenseNumberMasked).toBeNull();
    expect(detail.body.documents).toEqual([]);
    expect(detail.body.missingRequiredDocuments).toEqual(['nid_front', 'license']);
  });
});
