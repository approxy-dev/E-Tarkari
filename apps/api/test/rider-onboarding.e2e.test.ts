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
import { API_GLOBAL_PREFIX, GLOBAL_PREFIX_EXEMPT_ROUTES } from '../src/http/routing.js';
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
 * T6.01 rider onboarding acceptance, real PostgreSQL:
 *
 *   - onboard happy path answers masked last-4 only, KYC pending,
 *     commission seeded from the setting; the full numbers appear
 *     nowhere in the body, the DB holds ciphertext + 32-byte HMAC
 *     hashes, and the audit trail is the trigger's `riders.insert`
 *     (no API `rider.onboard` double-write);
 *   - duplicate citizenship/license/vehicle (respelled) are the
 *     field's own 409 without revealing the holder; a second
 *     onboarding is `RIDER_ALREADY_ONBOARDED`;
 *   - documents attach by upload id, private (no public URL, the
 *     public route 404s), foreign/wrong-purpose uploads refused,
 *     replace resets the document (and KYC on a non-pending
 *     profile, forcing offline);
 *   - non-rider 403, GET before onboarding 404, PATCH identity
 *     change re-encrypts/re-hashes and resets approved KYC.
 *
 * Identity numbers are unique per run: released users keep their
 * rider rows (the audit trail outlives the account), so fixed
 * numbers would collide with the previous run.
 *
 * Skips cleanly without `etarkari_test`.
 */

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

const BASE = '/api/v1';
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(100, 7),
]);

/** Unique-per-run digit string of the given length. */
function digits(length: number): string {
  let out = '';
  while (out.length < length) out += String(Math.floor(Math.random() * 1e9));
  return out.slice(0, length);
}

interface ProfileBody {
  id: string;
  addressText: string;
  latitude: number;
  longitude: number;
  citizenshipNumberMasked: string;
  licenseNumberMasked: string;
  licenseExpiry: string;
  vehicleType: string;
  vehicleNumber: string;
  kycStatus: string;
  kycRejectionReason: string | null;
  status: string;
  riderCommissionRate: string;
  documents: Array<{ docType: string; status: string; uploadId: string | null }>;
}

describeDb('rider onboarding (e2e)', () => {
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
    return `198.51.117.${(ipCounter % 250) + 1}`;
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

  function onboardBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      addressText: 'Kathmandu-2',
      latitude: 28.687,
      longitude: 80.589,
      citizenshipNumber: citizenship,
      licenseNumber: license,
      licenseExpiry: '2030-01-15',
      vehicleType: 'motorcycle',
      vehicleNumber: vehicle,
      ...overrides,
    };
  }

  /** Uploads + confirms one file through the real grant flow. */
  async function upload(
    auth: string,
    purpose: string,
  ): Promise<{ uploadId: string; fileKey: string }> {
    const grant = await call('post', `${BASE}/me/uploads`, auth).send({
      purpose,
      contentType: 'image/png',
      sizeBytes: PNG.length,
    });
    expect(grant.status, JSON.stringify(grant.body)).toBe(201);
    const put = await call('put', grant.body.uploadUrl as string, auth)
      .set('Content-Type', 'image/png')
      .send(PNG);
    expect(put.status, JSON.stringify(put.body)).toBe(200);
    const confirm = await call(
      'post',
      `${BASE}/me/uploads/${grant.body.uploadId}/confirm`,
      auth,
    ).send({});
    expect(confirm.status, JSON.stringify(confirm.body)).toBe(200);
    expect(confirm.body.publicUrl).toBeNull();
    return { uploadId: grant.body.uploadId as string, fileKey: grant.body.fileKey as string };
  }

  let riderA: { id: string; token: string };
  let profileA: ProfileBody;

  beforeAll(async () => {
    helper = openTestDb();
    storageDir = await mkdtemp(path.join(tmpdir(), 'etarkari-rider-e2e-'));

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
    riderA = await makeUser('rider');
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

  it('refuses non-riders and answers 404 before onboarding', async () => {
    const customer = await makeUser('customer');
    expect(
      (await call('post', `${BASE}/me/rider`, customer.token).send(onboardBody())).status,
    ).toBe(403);
    expect((await call('get', `${BASE}/me/rider`, customer.token)).status).toBe(403);
    expect((await call('get', `${BASE}/me/rider`)).status).toBe(401);
    const before = await call('get', `${BASE}/me/rider`, riderA.token);
    expect(before.status).toBe(404);
    expect(before.body.code).toBe('NOT_FOUND');
    const patchBefore = await call('patch', `${BASE}/me/rider`, riderA.token).send({
      addressText: 'Elsewhere',
    });
    expect(patchBefore.status).toBe(404);
  });

  it('validates expiry and coordinates', async () => {
    const expired = await call('post', `${BASE}/me/rider`, riderA.token).send(
      onboardBody({ licenseExpiry: '2020-01-01' }),
    );
    expect(expired.status).toBe(422);
    const outside = await call('post', `${BASE}/me/rider`, riderA.token).send(
      onboardBody({ latitude: 10 }),
    );
    expect(outside.status).toBe(422);
  });

  it('onboards with masked numbers, pending KYC and seeded commission', async () => {
    const res = await call('post', `${BASE}/me/rider`, riderA.token).send(
      onboardBody({
        citizenshipNumber: `${citizenship.slice(0, 2)}-${citizenship.slice(2)}`,
        vehicleNumber: vehicle.toLowerCase(),
      }),
    );
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    profileA = res.body as ProfileBody;
    expect(profileA.citizenshipNumberMasked).toBe(`****${citizenship.slice(-4)}`);
    expect(profileA.licenseNumberMasked).toBe(`****${license.slice(-4)}`);
    expect(profileA.kycStatus).toBe('pending');
    expect(profileA.status).toBe('offline');
    expect(profileA.vehicleNumber).toBe(vehicle);
    expect(profileA.documents).toEqual([]);
    const body = JSON.stringify(res.body);
    expect(body).not.toContain(citizenship);
    expect(body).not.toContain(license);

    const setting = await helper.query<{ rate: string }>(
      `SELECT setting_num('default_rider_commission_pct', 100)::text AS rate`,
    );
    expect(Number(profileA.riderCommissionRate)).toBe(Number(setting[0].rate));

    const rows = await helper.query<{
      citizenship_no_enc: Buffer;
      citizenship_no_hash: Buffer;
      license_no_hash: Buffer;
    }>(
      `SELECT citizenship_no_enc, citizenship_no_hash, license_no_hash
         FROM riders WHERE id = $1`,
      [profileA.id],
    );
    expect(rows[0].citizenship_no_enc.toString()).not.toContain(citizenship);
    expect(rows[0].citizenship_no_hash.length).toBe(32);
    expect(rows[0].license_no_hash.length).toBe(32);
    expect(rows[0].citizenship_no_hash.equals(rows[0].license_no_hash)).toBe(false);

    const audit = await helper.query<{ action: string; entity_type: string; new_data: unknown }>(
      `SELECT action, entity_type, new_data FROM audit_logs
        WHERE entity_id = $1 ORDER BY created_at, id`,
      [profileA.id],
    );
    expect(audit.map((row) => row.action)).toEqual(['riders.insert']);
    expect(JSON.stringify(audit[0].new_data)).not.toContain(citizenship);
    expect(JSON.stringify(audit[0].new_data)).not.toContain('citizenship_no_enc');

    const again = await call('post', `${BASE}/me/rider`, riderA.token).send(onboardBody());
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('RIDER_ALREADY_ONBOARDED');
  });

  it('rejects duplicate citizenship/license/vehicle without revealing the holder', async () => {
    const other = await makeUser('rider');
    const base = {
      citizenshipNumber: `28${digits(9)}`,
      licenseNumber: `02${digits(8)}`,
      vehicleNumber: `SU${digits(6)}`,
    };
    const dupCitizenship = await call('post', `${BASE}/me/rider`, other.token).send(
      onboardBody({
        ...base,
        citizenshipNumber: `${citizenship.slice(0, 4)} ${citizenship.slice(4)}`,
      }),
    );
    expect(dupCitizenship.status).toBe(409);
    expect(dupCitizenship.body.code).toBe('CITIZENSHIP_TAKEN');
    expect(JSON.stringify(dupCitizenship.body)).not.toContain(riderA.id);
    expect(JSON.stringify(dupCitizenship.body)).not.toContain(profileA.id);

    const dupLicense = await call('post', `${BASE}/me/rider`, other.token).send(
      onboardBody({ ...base, licenseNumber: license }),
    );
    expect(dupLicense.status).toBe(409);
    expect(dupLicense.body.code).toBe('DRIVING_LICENSE_TAKEN');

    const dupVehicle = await call('post', `${BASE}/me/rider`, other.token).send(
      onboardBody({ ...base, vehicleNumber: vehicle.toLowerCase() }),
    );
    expect(dupVehicle.status).toBe(409);
    expect(dupVehicle.body.code).toBe('VEHICLE_NUMBER_TAKEN');

    // The refused attempts created nothing.
    expect((await call('get', `${BASE}/me/rider`, other.token)).status).toBe(404);
  });

  it('attaches private documents by upload id; foreign uploads cannot attach', async () => {
    const doc = await upload(riderA.token, 'rider_document');
    const attach = await call('put', `${BASE}/me/rider/documents/nid_front`, riderA.token).send({
      uploadId: doc.uploadId,
    });
    expect(attach.status, JSON.stringify(attach.body)).toBe(200);
    expect(attach.body.documents).toEqual([
      expect.objectContaining({ docType: 'nid_front', status: 'pending', uploadId: doc.uploadId }),
    ]);
    expect(JSON.stringify(attach.body)).not.toContain(doc.fileKey);
    expect(JSON.stringify(attach.body)).not.toContain('publicUrl');

    // Private: the public file route does not serve it.
    const publicFetch = await call('get', `${BASE}/uploads/${doc.fileKey}`);
    expect(publicFetch.status).toBe(404);
    // The owner downloads through the audited route.
    const download = await call('get', `${BASE}/me/uploads/${doc.uploadId}/download`, riderA.token);
    expect(download.status).toBe(200);

    // Another rider's upload, and a wrong-purpose upload, are the one 422.
    const stranger = await makeUser('rider');
    const foreign = await upload(stranger.token, 'rider_document');
    const foreignAttach = await call(
      'put',
      `${BASE}/me/rider/documents/nid_back`,
      riderA.token,
    ).send({ uploadId: foreign.uploadId });
    expect(foreignAttach.status).toBe(422);

    // return_photo is customer-only to mint now; a customer's upload is
    // still the same wrong-purpose 422 at attach.
    const customer = await makeUser('customer');
    const wrongPurpose = await upload(customer.token, 'return_photo');
    const wrongAttach = await call('put', `${BASE}/me/rider/documents/selfie`, riderA.token).send({
      uploadId: wrongPurpose.uploadId,
    });
    expect(wrongAttach.status).toBe(422);

    const badType = await call('put', `${BASE}/me/rider/documents/passport`, riderA.token).send({
      uploadId: doc.uploadId,
    });
    expect(badType.status).toBe(422);

    // Replace: a second attach of the same type supersedes.
    const replacement = await upload(riderA.token, 'rider_document');
    const replaced = await call('put', `${BASE}/me/rider/documents/nid_front`, riderA.token).send({
      uploadId: replacement.uploadId,
    });
    expect(replaced.status).toBe(200);
    expect(replaced.body.documents).toHaveLength(1);
    expect(replaced.body.documents[0].uploadId).toBe(replacement.uploadId);
    expect(replaced.body.kycStatus).toBe('pending');
  });

  it('patches allowed fields; identity change re-hashes; duplicates still 409', async () => {
    const address = await call('patch', `${BASE}/me/rider`, riderA.token).send({
      addressText: 'Kathmandu-5',
      latitude: 28.7,
      longitude: 80.6,
    });
    expect(address.status, JSON.stringify(address.body)).toBe(200);
    expect(address.body.addressText).toBe('Kathmandu-5');
    expect(address.body.latitude).toBeCloseTo(28.7, 5);

    const before = await helper.query<{ citizenship_no_hash: Buffer }>(
      'SELECT citizenship_no_hash FROM riders WHERE id = $1',
      [profileA.id],
    );
    const newCitizenship = `29${digits(9)}`;
    const changed = await call('patch', `${BASE}/me/rider`, riderA.token).send({
      citizenshipNumber: newCitizenship,
    });
    expect(changed.status, JSON.stringify(changed.body)).toBe(200);
    expect(changed.body.citizenshipNumberMasked).toBe(`****${newCitizenship.slice(-4)}`);
    const after = await helper.query<{ citizenship_no_hash: Buffer }>(
      'SELECT citizenship_no_hash FROM riders WHERE id = $1',
      [profileA.id],
    );
    expect(after[0].citizenship_no_hash.equals(before[0].citizenship_no_hash)).toBe(false);

    // The old number is free now; the new one is taken for others.
    const other = await makeUser('rider');
    const dup = await call('post', `${BASE}/me/rider`, other.token).send(
      onboardBody({
        citizenshipNumber: newCitizenship,
        licenseNumber: `03${digits(8)}`,
        vehicleNumber: `SU${digits(6)}`,
      }),
    );
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe('CITIZENSHIP_TAKEN');
  });

  it('identity/document change on an approved rider resets KYC and forces offline', async () => {
    await helper.query(
      `UPDATE riders
          SET kyc_status = 'approved', status = 'online',
              current_location = ST_SetSRID(ST_MakePoint(80.59, 28.69), 4326)::geography,
              location_updated_at = now()
        WHERE id = $1`,
      [profileA.id],
    );
    // Address-only patch keeps approval and online status.
    const address = await call('patch', `${BASE}/me/rider`, riderA.token).send({
      addressText: 'Kathmandu-6',
    });
    expect(address.body.kycStatus).toBe('approved');
    expect(address.body.status).toBe('online');

    const identity = await call('patch', `${BASE}/me/rider`, riderA.token).send({
      vehicleNumber: `SU${digits(6)}`,
    });
    expect(identity.status, JSON.stringify(identity.body)).toBe(200);
    expect(identity.body.kycStatus).toBe('pending');
    expect(identity.body.status).toBe('offline');

    // Re-approve, then replace a document: same reset.
    await helper.query(
      `UPDATE riders SET kyc_status = 'approved', status = 'online' WHERE id = $1`,
      [profileA.id],
    );
    const doc = await upload(riderA.token, 'rider_document');
    const attach = await call('put', `${BASE}/me/rider/documents/license`, riderA.token).send({
      uploadId: doc.uploadId,
    });
    expect(attach.status).toBe(200);
    expect(attach.body.kycStatus).toBe('pending');
    expect(attach.body.status).toBe('offline');

    const audit = await helper.query<{ action: string }>(
      `SELECT action FROM audit_logs
        WHERE entity_type = 'rider' AND entity_id = $1 AND action = 'rider.update'`,
      [profileA.id],
    );
    expect(audit.length).toBeGreaterThanOrEqual(2);
  });
});
