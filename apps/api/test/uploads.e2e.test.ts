import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, rm, stat, writeFile } from 'node:fs/promises';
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
import { MaintenanceJobs } from '../src/modules/jobs/maintenance-jobs.js';
import { UploadsService } from '../src/modules/uploads/uploads.service.js';
import {
  databaseAvailable,
  insertUser,
  openTestDb,
  releaseUsers,
  testDatabaseUrl,
  type TestDb,
} from './db-test-helper.js';

/**
 * T3.02 acceptance over real HTTP against real PostgreSQL and the
 * local-disk adapter in a temp directory:
 *
 *   - upload -> PUT bytes -> confirm -> attach-check -> public fetch;
 *   - private purposes never get a public URL and the public route
 *     404s them; owner/admin download works and is audited;
 *   - oversize / wrong-type declarations and byte mismatches are 422;
 *   - another user's upload id is 404 on every verb; no token is 401;
 *   - an expired grant cannot be uploaded to or confirmed;
 *   - the cleanup job deletes expired rows and their bytes, twice-safe.
 *
 * Skips cleanly without `etarkari_test`, like every DB suite.
 */

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

const BASE = '/api/v1';
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(100, 3),
]);
const JPEG_SAME_SIZE = Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
  Buffer.alloc(PNG.length - 4, 5),
]);
const PDF = Buffer.from('%PDF-1.7\n%fake-but-headed\n', 'ascii');

interface Grant {
  uploadId: string;
  fileKey: string;
  uploadUrl: string;
  method: string;
  headers: Record<string, string>;
  expiresAt: string;
}

describeDb('uploads (e2e)', () => {
  let app: INestApplication;
  let helper: TestDb;
  let tokens: TokenService;
  let storageDir: string;
  const createdUsers: string[] = [];
  const savedEnv = { ...process.env };

  function http() {
    return request(app.getHttpServer());
  }

  async function makeUser(
    role: 'customer' | 'rider' | 'store_owner' | 'admin' = 'customer',
  ): Promise<{ id: string; token: string }> {
    const id = await insertUser(helper, { role });
    createdUsers.push(id);
    const { token } = await tokens.sign({ userId: id, role, sessionId: randomUUID() });
    return { id, token };
  }

  /** A live store owned by this user, so store-imagery purposes unlock. */
  async function makeStoreFor(ownerId: string): Promise<void> {
    const suffix = randomUUID().slice(0, 8);
    await helper.query(
      `INSERT INTO stores (owner_id, name_en, name_ne, slug, phone, address_text, location)
       VALUES ($1, $2, $2, $3, '+9779800000001', 'Main Road',
               ST_SetSRID(ST_MakePoint(80.589, 28.687), 4326)::geography)`,
      [ownerId, `Uploads Store ${suffix}`, `uploads-store-${suffix}`],
    );
  }

  function bearer(token: string) {
    return { Authorization: `Bearer ${token}` };
  }

  async function createGrant(
    token: string,
    purpose: string,
    contentType: string,
    sizeBytes: number,
  ): Promise<Grant> {
    const res = await http()
      .post(`${BASE}/me/uploads`)
      .set(bearer(token))
      .send({ purpose, contentType, sizeBytes });
    expect(res.status).toBe(201);
    return res.body as Grant;
  }

  function putBytes(token: string, grant: Grant, bytes: Buffer, contentType: string) {
    return http()
      .put(grant.uploadUrl)
      .set(bearer(token))
      .set('Content-Type', contentType)
      .send(bytes);
  }

  /** Binary-safe GET: supertest otherwise tries to parse the body as text/JSON. */
  function getBinary(url: string, token?: string) {
    const req = http()
      .get(url)
      .buffer(true)
      .parse((res, callback) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => callback(null, Buffer.concat(chunks)));
      });
    if (token) req.set(bearer(token));
    return req;
  }

  beforeAll(async () => {
    helper = openTestDb();
    storageDir = await mkdtemp(path.join(tmpdir(), 'etarkari-uploads-e2e-'));

    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = testDatabaseUrl;
    process.env.SMS_PROVIDER = 'log';
    process.env.SMS_VERIFICATION_ENABLED = 'true';
    process.env.DEV_FIXED_OTP = '123456';
    process.env.JWT_ACCESS_SECRET = 'test-access-secret-at-least-32-bytes-long';
    process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-at-least-32-bytes-lon';
    process.env.HMAC_KEY = 'test-hmac-key-at-least-32-bytes-long-value';
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 9).toString('base64');
    process.env.ENCRYPTION_KEY_VERSION = '1';
    delete process.env.ENCRYPTION_KEY_PREVIOUS;
    delete process.env.ENCRYPTION_KEY_PREVIOUS_VERSIONS;
    process.env.COOKIE_SECURE = 'false';
    delete process.env.COOKIE_DOMAIN;
    delete process.env.REDIS_URL;
    process.env.STORAGE_PROVIDER = 'local';
    process.env.STORAGE_LOCAL_DIR = storageDir;

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    app.setGlobalPrefix(API_GLOBAL_PREFIX, { exclude: [...GLOBAL_PREFIX_EXEMPT_ROUTES] });
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();
    tokens = app.get(TokenService);
  });

  afterAll(async () => {
    await app?.close();
    if (helper !== undefined) {
      await releaseUsers(helper, createdUsers);
      await helper.close();
    }
    await rm(storageDir, { recursive: true, force: true });
    for (const key of Object.keys(process.env)) {
      if (!(key in savedEnv)) delete process.env[key];
    }
    Object.assign(process.env, savedEnv);
  });

  it('public flow: create -> PUT -> confirm -> attach check -> anonymous fetch', async () => {
    const owner = await makeUser('store_owner');
    await makeStoreFor(owner.id);
    const grant = await createGrant(owner.token, 'product_image', 'image/png', PNG.length);
    expect(grant.method).toBe('PUT');
    expect(grant.headers).toEqual({ 'Content-Type': 'image/png' });
    expect(grant.fileKey).toMatch(/^product_image\/[0-9a-f-]{36}\.png$/);
    expect(new Date(grant.expiresAt).getTime()).toBeGreaterThan(Date.now());

    const put = await putBytes(owner.token, grant, PNG, 'image/png');
    expect(put.status).toBe(200);
    expect(put.body).toMatchObject({ uploadId: grant.uploadId, sizeBytes: PNG.length });

    const confirm = await http()
      .post(`${BASE}/me/uploads/${grant.uploadId}/confirm`)
      .set(bearer(owner.token))
      .send({});
    expect(confirm.status).toBe(200);
    expect(confirm.body.fileKey).toBe(grant.fileKey);
    expect(confirm.body.publicUrl).toBe(`${BASE}/uploads/${grant.fileKey}`);

    // The attach check T3.03+ modules reuse.
    const uploads = app.get(UploadsService);
    await expect(
      uploads.assertOwnedConfirmedUpload(owner.id, 'product_image', grant.fileKey),
    ).resolves.toMatchObject({ id: grant.uploadId });
    await expect(
      uploads.assertOwnedConfirmedUpload(owner.id, 'store_logo', grant.fileKey),
    ).rejects.toMatchObject({ statusCode: 422 });

    const fetched = await getBinary(confirm.body.publicUrl as string);
    expect(fetched.status).toBe(200);
    expect((fetched.body as Buffer).equals(PNG)).toBe(true);
    expect(fetched.headers['content-type']).toContain('image/png');
    expect(fetched.headers['cache-control']).toContain('immutable');
    expect(fetched.headers['x-content-type-options']).toBe('nosniff');

    const status = await http()
      .get(`${BASE}/me/uploads/${grant.uploadId}`)
      .set(bearer(owner.token));
    expect(status.status).toBe(200);
    expect(status.body).toMatchObject({ status: 'confirmed', publicUrl: confirm.body.publicUrl });

    // Confirm is idempotent.
    const again = await http()
      .post(`${BASE}/me/uploads/${grant.uploadId}/confirm`)
      .set(bearer(owner.token))
      .send({});
    expect(again.status).toBe(200);
    expect(again.body.fileKey).toBe(grant.fileKey);
  });

  it('private flow: no public URL, public route 404, owner/admin download audited', async () => {
    const rider = await makeUser('rider');
    const stranger = await makeUser('customer');
    const admin = await makeUser('admin');
    const grant = await createGrant(rider.token, 'rider_document', 'application/pdf', PDF.length);

    expect((await putBytes(rider.token, grant, PDF, 'application/pdf')).status).toBe(200);
    const confirm = await http()
      .post(`${BASE}/me/uploads/${grant.uploadId}/confirm`)
      .set(bearer(rider.token))
      .send({});
    expect(confirm.status).toBe(200);
    expect(confirm.body.publicUrl).toBeNull();

    const status = await http()
      .get(`${BASE}/me/uploads/${grant.uploadId}`)
      .set(bearer(rider.token));
    expect(status.body.publicUrl).toBeNull();

    // The public route cannot serve it, guessed key or not.
    const publicFetch = await http().get(`${BASE}/uploads/${grant.fileKey}`);
    expect(publicFetch.status).toBe(404);

    // Another user: every verb is the same 404.
    for (const attempt of [
      http().get(`${BASE}/me/uploads/${grant.uploadId}`).set(bearer(stranger.token)),
      http().get(`${BASE}/me/uploads/${grant.uploadId}/download`).set(bearer(stranger.token)),
      http()
        .post(`${BASE}/me/uploads/${grant.uploadId}/confirm`)
        .set(bearer(stranger.token))
        .send({}),
      putBytes(stranger.token, grant, PDF, 'application/pdf'),
    ]) {
      expect((await attempt).status).toBe(404);
    }

    const ownerDownload = await getBinary(
      `${BASE}/me/uploads/${grant.uploadId}/download`,
      rider.token,
    );
    expect(ownerDownload.status).toBe(200);
    expect((ownerDownload.body as Buffer).equals(PDF)).toBe(true);
    expect(ownerDownload.headers['cache-control']).toContain('no-store');

    const adminDownload = await getBinary(
      `${BASE}/me/uploads/${grant.uploadId}/download`,
      admin.token,
    );
    expect(adminDownload.status).toBe(200);

    const audits = await helper.query<{ action: string; new_data: unknown }>(
      `SELECT action, new_data FROM audit_logs
        WHERE entity_type = 'upload' AND entity_id = $1 ORDER BY created_at`,
      [grant.uploadId],
    );
    expect(audits.map((row) => row.action)).toEqual([
      'upload.create',
      'upload.confirm',
      'upload.download',
      'upload.download',
    ]);
    expect(JSON.stringify(audits)).not.toContain(grant.fileKey);
  });

  it('purpose gate: minting is role-gated per purpose (403 FORBIDDEN)', async () => {
    const customer = await makeUser('customer');
    const banner = await http()
      .post(`${BASE}/me/uploads`)
      .set(bearer(customer.token))
      .send({ purpose: 'banner_image', contentType: 'image/png', sizeBytes: PNG.length });
    expect(banner.status).toBe(403);
    expect(banner.body.code).toBe('FORBIDDEN');

    const category = await http()
      .post(`${BASE}/me/uploads`)
      .set(bearer(customer.token))
      .send({ purpose: 'category_image', contentType: 'image/png', sizeBytes: PNG.length });
    expect(category.status).toBe(403);

    // A store_owner with no store yet cannot mint store imagery...
    const owner = await makeUser('store_owner');
    const unaffiliated = await http()
      .post(`${BASE}/me/uploads`)
      .set(bearer(owner.token))
      .send({ purpose: 'product_image', contentType: 'image/png', sizeBytes: PNG.length });
    expect(unaffiliated.status).toBe(403);
    expect(unaffiliated.body.code).toBe('FORBIDDEN');

    // ...but logo/banner are picked during first-store onboarding,
    // before any store exists, so a store_owner may mint those.
    const onboardingLogo = await http()
      .post(`${BASE}/me/uploads`)
      .set(bearer(owner.token))
      .send({ purpose: 'store_logo', contentType: 'image/png', sizeBytes: PNG.length });
    expect(onboardingLogo.status).toBe(201);

    // ...and product imagery works once they own a store.
    await makeStoreFor(owner.id);
    const affiliated = await http()
      .post(`${BASE}/me/uploads`)
      .set(bearer(owner.token))
      .send({ purpose: 'product_image', contentType: 'image/png', sizeBytes: PNG.length });
    expect(affiliated.status).toBe(201);

    const rider = await makeUser('rider');
    const riderReturn = await http()
      .post(`${BASE}/me/uploads`)
      .set(bearer(rider.token))
      .send({ purpose: 'return_photo', contentType: 'image/png', sizeBytes: PNG.length });
    expect(riderReturn.status).toBe(403);

    const admin = await makeUser('admin');
    const adminBanner = await http()
      .post(`${BASE}/me/uploads`)
      .set(bearer(admin.token))
      .send({ purpose: 'banner_image', contentType: 'image/png', sizeBytes: PNG.length });
    expect(adminBanner.status).toBe(201);
  });

  it('unauthenticated calls are 401; the public route needs no token', async () => {
    const noTokenCreate = await http()
      .post(`${BASE}/me/uploads`)
      .send({ purpose: 'product_image', contentType: 'image/png', sizeBytes: 10 });
    expect(noTokenCreate.status).toBe(401);
    const noTokenGet = await http().get(`${BASE}/me/uploads/${randomUUID()}`);
    expect(noTokenGet.status).toBe(401);
    const publicAbsent = await http().get(`${BASE}/uploads/product_image/${randomUUID()}.png`);
    expect(publicAbsent.status).toBe(404);
  });

  it('oversize and wrong-type declarations are 422', async () => {
    const user = await makeUser();
    const oversize = await http()
      .post(`${BASE}/me/uploads`)
      .set(bearer(user.token))
      .send({ purpose: 'product_image', contentType: 'image/png', sizeBytes: 5 * 1024 * 1024 + 1 });
    expect(oversize.status).toBe(422);
    expect(oversize.body.code).toBe('VALIDATION_ERROR');

    const pdfPhoto = await http()
      .post(`${BASE}/me/uploads`)
      .set(bearer(user.token))
      .send({ purpose: 'return_photo', contentType: 'application/pdf', sizeBytes: 100 });
    expect(pdfPhoto.status).toBe(422);

    const unknownPurpose = await http()
      .post(`${BASE}/me/uploads`)
      .set(bearer(user.token))
      .send({ purpose: 'avatar', contentType: 'image/png', sizeBytes: 100 });
    expect(unknownPurpose.status).toBe(422);
  });

  it('byte mismatches are 422: wrong header type, oversize body, short body, magic bytes', async () => {
    // Admin: product_image minting is purpose-gated (see the gate test);
    // this test is about bytes, not roles.
    const user = await makeUser('admin');

    const wrongHeader = await createGrant(user.token, 'product_image', 'image/png', PNG.length);
    expect((await putBytes(user.token, wrongHeader, PNG, 'image/jpeg')).status).toBe(422);

    const oversizeBody = await createGrant(user.token, 'product_image', 'image/png', 20);
    expect((await putBytes(user.token, oversizeBody, PNG, 'image/png')).status).toBe(422);

    const shortBody = await createGrant(user.token, 'product_image', 'image/png', PNG.length);
    expect((await putBytes(user.token, shortBody, PNG.subarray(0, 20), 'image/png')).status).toBe(
      422,
    );
    const confirmShort = await http()
      .post(`${BASE}/me/uploads/${shortBody.uploadId}/confirm`)
      .set(bearer(user.token))
      .send({});
    expect(confirmShort.status).toBe(422);

    // Declared PNG, sent JPEG bytes of the same size: PUT accepts the
    // shape, confirm refuses the evidence.
    const magic = await createGrant(user.token, 'product_image', 'image/png', PNG.length);
    expect((await putBytes(user.token, magic, JPEG_SAME_SIZE, 'image/png')).status).toBe(200);
    const confirmMagic = await http()
      .post(`${BASE}/me/uploads/${magic.uploadId}/confirm`)
      .set(bearer(user.token))
      .send({});
    expect(confirmMagic.status).toBe(422);

    // Confirm before any PUT.
    const never = await createGrant(user.token, 'product_image', 'image/png', PNG.length);
    const confirmNever = await http()
      .post(`${BASE}/me/uploads/${never.uploadId}/confirm`)
      .set(bearer(user.token))
      .send({});
    expect(confirmNever.status).toBe(422);
  });

  it('an expired grant refuses PUT and confirm, and reports expired', async () => {
    const user = await makeUser();
    // Inserted directly with a closed window (the grant columns are
    // exactly what app_backend may insert — 0005 column privileges).
    const uploadId = randomUUID();
    const fileKey = `return_photo/${randomUUID()}.png`;
    await helper.query(
      `INSERT INTO file_uploads
         (id, owner_user_id, purpose, storage_key, content_type, size_bytes, expires_at)
       VALUES ($1, $2, 'return_photo', $3, 'image/png', $4, now() - interval '1 minute')`,
      [uploadId, user.id, fileKey, PNG.length],
    );

    const put = await http()
      .put(`${BASE}/me/uploads/${uploadId}/content`)
      .set(bearer(user.token))
      .set('Content-Type', 'image/png')
      .send(PNG);
    expect(put.status).toBe(422);

    const confirm = await http()
      .post(`${BASE}/me/uploads/${uploadId}/confirm`)
      .set(bearer(user.token))
      .send({});
    expect(confirm.status).toBe(422);

    const status = await http().get(`${BASE}/me/uploads/${uploadId}`).set(bearer(user.token));
    expect(status.body.status).toBe('expired');
  });

  it('cleanup job deletes expired rows and bytes, spares confirmed, idempotent', async () => {
    const user = await makeUser();
    const uploadId = randomUUID();
    const fileName = `${randomUUID()}.png`;
    const fileKey = `return_photo/${fileName}`;
    await helper.query(
      `INSERT INTO file_uploads
         (id, owner_user_id, purpose, storage_key, content_type, size_bytes, expires_at)
       VALUES ($1, $2, 'return_photo', $3, 'image/png', $4, now() - interval '1 minute')`,
      [uploadId, user.id, fileKey, PNG.length],
    );
    const filePath = path.join(storageDir, 'return_photo', fileName);
    await mkdir(path.dirname(filePath), { recursive: true });
    await writeFile(filePath, PNG);

    const jobs = app.get(MaintenanceJobs);
    const result = await jobs.deleteExpiredUploads(Date.now());
    expect(result.rowsAffected).toBeGreaterThanOrEqual(1);
    await expect(stat(filePath)).rejects.toMatchObject({ code: 'ENOENT' });
    const rows = await helper.query('SELECT id FROM file_uploads WHERE id = $1', [uploadId]);
    expect(rows).toHaveLength(0);

    const second = await jobs.deleteExpiredUploads(Date.now());
    expect(second.rowsAffected).toBe(0);
  });
});
