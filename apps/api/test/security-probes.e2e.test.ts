import 'reflect-metadata';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { TokenService } from '../src/auth/token.service.js';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter.js';
import { configureBodyParsers } from '../src/http/body-parsers.js';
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
 * T11.10 security pass — the probes the existing suites did not
 * already pin, over real HTTP against real PostgreSQL:
 *
 *   - JWT forgery at the guard, not just the token service: edited
 *     role claim, expired, wrong audience, wrong secret and
 *     `alg: none` are one 401 on a customer route and an admin
 *     route alike (audience/role confusion web↔mobile↔console is
 *     the role matrix's job; this proves the HTTP wiring);
 *   - upload abuse beyond uploads.e2e: a confirmed grant cannot be
 *     re-PUT to swap the bytes, path traversal against the public
 *     file route is 404, SVG (script-bearing) declarations are
 *     refused, and a client-supplied filename cannot shape the
 *     server-generated storage key;
 *   - cross-store staff and another rider's assignment are the
 *     ownership 404, identical to a missing id;
 *   - forged provider webhooks with the providers *enabled* (the
 *     disabled refusal is payment-initiation.e2e): an eSewa callback
 *     with a bad HMAC is 401 before any state, and a Khalti callback
 *     naming an unknown pidx cannot pay anything — Khalti's verdict
 *     comes from the authenticated lookup, which here points at an
 *     unroutable loopback port, so the answer must be a refusal,
 *     never a paid ack.
 *
 * Already covered elsewhere and re-run for this pass, not duplicated
 * here: role matrix + admin-only endpoints per role
 * (role-matrix.e2e), cross-customer order/address (order-reads,
 * users-addresses), webhook bad signature with the simulated
 * adapter (payment-webhook.e2e), eSewa/Khalti signature units
 * (payment-provider.adapters.test), oversize/wrong-magic/expired
 * upload grants (uploads.e2e), rate limits (security.e2e), console
 * CSRF (console-auth.e2e). Skips cleanly without `etarkari_test`.
 */

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

const BASE = '/api/v1';
const ACCESS_SECRET = 'test-access-secret-at-least-32-bytes-long';
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(100, 3),
]);
const PNG_SWAP = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(100, 9),
]);

describeDb('security probes (T11.10 e2e)', () => {
  let app: INestApplication;
  let helper: TestDb;
  let tokens: TokenService;
  let storageDir: string;
  const createdUsers: string[] = [];
  const savedEnv = { ...process.env };
  const token = `probe${randomUUID().replace(/-/g, '').slice(0, 10)}`;
  let ipCounter = 0;

  function call(method: 'get' | 'post' | 'put', path: string, auth?: string) {
    ipCounter += 1;
    const req = request(app.getHttpServer())
      [method](path)
      .set('X-Forwarded-For', `198.51.130.${(ipCounter % 250) + 1}`);
    if (auth) req.set('Authorization', `Bearer ${auth}`);
    return req;
  }

  async function makeUser(
    role: 'admin' | 'store_owner' | 'store_staff' | 'customer' | 'rider',
  ): Promise<{ id: string; token: string }> {
    const id = await insertUser(helper, { role, phone: uniquePhone() });
    createdUsers.push(id);
    const { token: auth } = await tokens.sign({ userId: id, role, sessionId: randomUUID() });
    return { id, token: auth };
  }

  /** A live store for this owner, so product_image minting unlocks. */
  async function makeStoreFor(ownerId: string): Promise<void> {
    const suffix = randomUUID().slice(0, 8);
    await helper.query(
      `INSERT INTO stores (owner_id, name_en, name_ne, slug, phone, address_text, location)
       VALUES ($1, $2, 'पसल', $3, $4, 'Kathmandu',
               ST_SetSRID(ST_MakePoint(80.589, 28.687), 4326)::geography)`,
      [ownerId, `Probe Upload ${suffix}`, `probe-upload-${suffix}`, uniquePhone()],
    );
  }

  /** Hand-mints a JWT the way an attacker with no secret cannot. */
  function forge(
    claims: Record<string, unknown>,
    options: { secret?: string; alg?: string } = {},
  ): string {
    const enc = (obj: unknown) => Buffer.from(JSON.stringify(obj)).toString('base64url');
    const head = enc({ alg: options.alg ?? 'HS256', typ: 'JWT' });
    const body = enc(claims);
    if (options.alg === 'none') return `${head}.${body}.`;
    const sig = createHmac('sha256', options.secret ?? ACCESS_SECRET)
      .update(`${head}.${body}`)
      .digest('base64url');
    return `${head}.${body}.${sig}`;
  }

  function claimsFor(userId: string, role: string, overrides: Record<string, unknown> = {}) {
    const now = Math.floor(Date.now() / 1000);
    return {
      sub: userId,
      role,
      sid: randomUUID(),
      jti: randomUUID(),
      iss: 'etarkari-api',
      aud: 'etarkari-clients',
      iat: now,
      exp: now + 3600,
      ...overrides,
    };
  }

  beforeAll(async () => {
    helper = openTestDb();
    storageDir = await mkdtemp(path.join(tmpdir(), 'etarkari-probes-e2e-'));

    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = testDatabaseUrl;
    process.env.SMS_PROVIDER = 'log';
    process.env.SMS_VERIFICATION_ENABLED = 'true';
    process.env.DEV_FIXED_OTP = '123456';
    process.env.JWT_ACCESS_SECRET = ACCESS_SECRET;
    process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-at-least-32-bytes-long';
    process.env.HMAC_KEY = 'test-hmac-key-at-least-32-bytes-long-value';
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 23).toString('base64');
    process.env.ENCRYPTION_KEY_VERSION = '1';
    delete process.env.ENCRYPTION_KEY_PREVIOUS;
    delete process.env.ENCRYPTION_KEY_PREVIOUS_VERSIONS;
    process.env.COOKIE_SECURE = 'false';
    delete process.env.COOKIE_DOMAIN;
    delete process.env.REDIS_URL;
    process.env.STORAGE_PROVIDER = 'local';
    process.env.STORAGE_LOCAL_DIR = storageDir;
    // Providers enabled with throwaway credentials and unroutable
    // loopback endpoints: forged callbacks must refuse without any
    // network verdict being reachable.
    process.env.ESEWA_ENABLED = 'true';
    process.env.ESEWA_MERCHANT_ID = 'PROBE-MERCHANT';
    process.env.ESEWA_SECRET_KEY = 'probe-esewa-secret-not-real';
    process.env.ESEWA_FORM_URL = 'http://127.0.0.1:9/form';
    process.env.ESEWA_STATUS_URL = 'http://127.0.0.1:9/status';
    process.env.ESEWA_CALLBACK_URL = 'http://127.0.0.1:9/callback';
    process.env.KHALTI_ENABLED = 'true';
    process.env.KHALTI_SECRET_KEY = 'probe-khalti-secret-not-real';
    process.env.KHALTI_BASE_URL = 'http://127.0.0.1:9';
    process.env.KHALTI_CALLBACK_URL = 'http://127.0.0.1:9/callback';
    process.env.KHALTI_WEBSITE_URL = 'http://127.0.0.1:9';

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication({ logger: false, rawBody: true });
    (app as unknown as { set: (key: string, value: unknown) => void }).set('trust proxy', 1);
    configureBodyParsers(app as NestExpressApplication);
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

  it('forged JWTs are one 401 on customer and admin routes alike', async () => {
    const customer = await makeUser('customer');
    const now = Math.floor(Date.now() / 1000);
    const forgeries: Array<[string, string]> = [
      // Role escalation: a real customer id claiming admin, signed
      // with a guessed secret.
      [
        'role escalation, wrong secret',
        forge(claimsFor(customer.id, 'admin'), { secret: 'guess' }),
      ],
      // Edited payload under the original signature.
      [
        'edited payload',
        (() => {
          const [head, , sig] = customer.token.split('.');
          const body = Buffer.from(JSON.stringify(claimsFor(customer.id, 'admin'))).toString(
            'base64url',
          );
          return `${head}.${body}.${sig}`;
        })(),
      ],
      ['expired', forge(claimsFor(customer.id, 'customer', { iat: now - 7200, exp: now - 3600 }))],
      ['wrong audience', forge(claimsFor(customer.id, 'customer', { aud: 'some-other-app' }))],
      ['wrong issuer', forge(claimsFor(customer.id, 'customer', { iss: 'some-other-api' }))],
      ['alg none', forge(claimsFor(customer.id, 'admin'), { alg: 'none' })],
      [
        'purpose token as access token',
        forge({
          sub: customer.id,
          purpose: 'mfa',
          jti: randomUUID(),
          iss: 'etarkari-api',
          aud: 'etarkari-clients',
          iat: now,
          exp: now + 300,
        }),
      ],
    ];
    for (const [name, forged] of forgeries) {
      for (const path of [`${BASE}/me`, `${BASE}/admin/ops/summary`]) {
        const res = await call('get', path, forged);
        expect(res.status, `${name} on ${path}`).toBe(401);
        expect(res.body.code, `${name} on ${path}`).toBe('UNAUTHORIZED');
      }
    }
    // The honest token still works, and role confusion the other
    // way (customer on an admin route) is the matrix's 403.
    expect((await call('get', `${BASE}/me`, customer.token)).status).toBe(200);
    expect((await call('get', `${BASE}/admin/ops/summary`, customer.token)).status).toBe(403);
  });

  it('a confirmed upload grant cannot be re-PUT to swap its bytes', async () => {
    const owner = await makeUser('store_owner');
    await makeStoreFor(owner.id);
    const grant = await call('post', `${BASE}/me/uploads`, owner.token).send({
      purpose: 'product_image',
      contentType: 'image/png',
      sizeBytes: PNG.length,
    });
    expect(grant.status).toBe(201);
    const put = (bytes: Buffer) =>
      call('put', grant.body.uploadUrl as string, owner.token)
        .set('Content-Type', 'image/png')
        .send(bytes);
    expect((await put(PNG)).status).toBe(200);
    const confirm = await call(
      'post',
      `${BASE}/me/uploads/${grant.body.uploadId}/confirm`,
      owner.token,
    ).send({});
    expect(confirm.status).toBe(200);

    // Grant reuse after confirm: refused, and the public bytes are
    // still the confirmed ones (immutable URL means immutable).
    const reuse = await put(PNG_SWAP);
    expect(reuse.status).toBe(422);
    const fetched = await call('get', confirm.body.publicUrl as string)
      .buffer(true)
      .parse((res, callback) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => callback(null, Buffer.concat(chunks)));
      });
    expect(fetched.status).toBe(200);
    expect((fetched.body as Buffer).equals(PNG)).toBe(true);
  });

  it('upload declarations cannot smuggle SVG or a traversal filename', async () => {
    const owner = await makeUser('store_owner');
    await makeStoreFor(owner.id);
    const svg = await call('post', `${BASE}/me/uploads`, owner.token).send({
      purpose: 'product_image',
      contentType: 'image/svg+xml',
      sizeBytes: 100,
    });
    expect(svg.status).toBe(422);

    // A client-supplied filename is either refused by the schema or
    // ignored; either way the storage key is server-generated.
    const traversal = await call('post', `${BASE}/me/uploads`, owner.token).send({
      purpose: 'product_image',
      contentType: 'image/png',
      sizeBytes: PNG.length,
      fileName: '../../evil.png',
    });
    if (traversal.status === 201) {
      expect(traversal.body.fileKey).toMatch(/^product_image\/[0-9a-f-]{36}\.png$/);
      expect(traversal.body.fileKey).not.toContain('..');
    } else {
      expect(traversal.status).toBe(422);
    }

    // Traversal against the public file route itself.
    for (const path of [
      `${BASE}/uploads/product_image/..%2f..%2fetc%2fpasswd`,
      `${BASE}/uploads/..%2fproduct_image/${randomUUID()}.png`,
      `${BASE}/uploads/product_image/%2e%2e%2f${randomUUID()}.png`,
    ]) {
      const res = await call('get', path);
      expect(res.status, path).toBe(404);
    }
  });

  it("cross-store staff and another rider's assignment are the ownership 404", async () => {
    const ownerA = await makeUser('store_owner');
    const ownerB = await makeUser('store_owner');
    const staffA = await makeUser('store_staff');
    const mkStore = async (ownerId: string, suffix: string) => {
      const rows = await helper.query<{ id: string }>(
        `INSERT INTO stores (owner_id, name_en, name_ne, slug, phone, address_text, location,
                             status, is_open, max_delivery_distance_m)
         VALUES ($1, $2, 'पसल', $3, $4, 'Kathmandu',
                 ST_SetSRID(ST_MakePoint(80.589, 28.687), 4326)::geography, 'approved', true, 5000)
         RETURNING id`,
        [ownerId, `Probe ${token} ${suffix}`, `${token}-${suffix}`, uniquePhone()],
      );
      return rows[0].id;
    };
    const storeA = await mkStore(ownerA.id, 'a');
    const storeB = await mkStore(ownerB.id, 'b');
    await helper.query(
      `INSERT INTO delivery_fee_tiers (store_id, up_to_distance_m, fee) VALUES ($1, 3000, 50), ($2, 3000, 50)`,
      [storeA, storeB],
    );
    await helper.query(
      `INSERT INTO store_staff (store_id, user_id, role) VALUES ($1, $2, 'staff')`,
      [storeA, staffA.id],
    );

    // Staff of A reads A's orders, and B's are the same 404 as a
    // store that does not exist.
    expect((await call('get', `${BASE}/stores/${storeA}/orders`, staffA.token)).status).toBe(200);
    const foreign = await call('get', `${BASE}/stores/${storeB}/orders`, staffA.token);
    const missing = await call('get', `${BASE}/stores/${randomUUID()}/orders`, staffA.token);
    expect(foreign.status).toBe(404);
    expect(missing.status).toBe(404);
    expect(foreign.body.code).toBe(missing.body.code);

    // Another rider's assignment: accept/reject are 404, exactly
    // like a random id — the offer's existence is not leaked.
    const customer = await makeUser('customer');
    const riderOne = await makeUser('rider');
    const riderTwo = await makeUser('rider');
    const mkRider = async (userId: string) => {
      const rows = await helper.query<{ id: string }>(
        `INSERT INTO riders (user_id, address_text, home_location, citizenship_no_enc,
                             citizenship_no_hash, license_no_enc, license_no_hash, license_expiry,
                             vehicle_type, vehicle_number, kyc_status, status, current_location, location_updated_at)
         VALUES ($1, 'Kathmandu', ST_SetSRID(ST_MakePoint(80.589, 28.687), 4326)::geography,
                 $2, $3, $4, $5, '2030-01-15', 'motorcycle', $6, 'approved', 'online',
                 ST_SetSRID(ST_MakePoint(80.589, 28.687), 4326)::geography, now())
         RETURNING id`,
        [
          userId,
          randomBytes(16),
          randomBytes(32),
          randomBytes(16),
          randomBytes(32),
          `PRB${Math.floor(Math.random() * 1e8)}`,
        ],
      );
      return rows[0].id;
    };
    const riderOneId = await mkRider(riderOne.id);
    await mkRider(riderTwo.id);
    const products = await helper.query<{ id: string }>(
      `INSERT INTO products (store_id, name_en, name_ne, base_unit, is_active)
       VALUES ($1, $2, 'तरकारी', 'kg', true) RETURNING id`,
      [storeA, `Probe Tomato ${token}`],
    );
    await helper.query(
      `INSERT INTO inventory_movements (product_id, reason, qty_change) VALUES ($1, 'restock', 100)`,
      [products[0].id],
    );
    const variants = await helper.query<{ id: string }>(
      `INSERT INTO product_variants (product_id, name_en, name_ne, unit, base_qty, price,
                                     allow_fractional, qty_step, min_order_qty, is_active)
       VALUES ($1, 'Per kg', 'प्रति केजी', 'kg', 1, 100, true, 0.25, 0.5, true) RETURNING id`,
      [products[0].id],
    );
    // Order + item in one transaction: the deferred trigger refuses
    // an order with no items at commit.
    const orderId = await helper.tx(null, async (client) => {
      const order = await client.query<{ id: string }>(
        `INSERT INTO orders (store_id, customer_id, status, recipient_name, recipient_phone,
                             delivery_address_text, delivery_location)
         VALUES ($1, $2, 'pending', 'Probe Customer', $3, 'Kathmandu',
                 ST_SetSRID(ST_MakePoint(80.589, 28.687), 4326)::geography)
         RETURNING id`,
        [storeA, customer.id, uniquePhone()],
      );
      await client.query(
        `INSERT INTO order_items (order_id, variant_id, quantity) VALUES ($1, $2, 1)`,
        [order.rows[0].id, variants[0].id],
      );
      return order.rows[0].id;
    });
    const orders = [{ id: orderId }];
    // Walk to ready so an offered assignment is a legal row.
    for (const status of ['accepted', 'preparing']) {
      await helper.query('UPDATE orders SET status = $2 WHERE id = $1', [orderId, status]);
    }
    await helper.query('UPDATE order_items SET quantity_fulfilled = quantity WHERE order_id = $1', [
      orderId,
    ]);
    await helper.query("UPDATE orders SET status = 'ready_for_pickup' WHERE id = $1", [orderId]);
    const assignments = await helper.query<{ id: string }>(
      `INSERT INTO rider_assignments (order_id, rider_id, status, offered_at, expires_at)
       VALUES ($1, $2, 'offered', now(), now() + interval '30 seconds') RETURNING id`,
      [orders[0].id, riderOneId],
    );
    for (const action of ['accept', 'reject']) {
      const foreignAttempt = await call(
        'post',
        `${BASE}/me/rider/assignments/${assignments[0].id}/${action}`,
        riderTwo.token,
      ).send({});
      const missingAttempt = await call(
        'post',
        `${BASE}/me/rider/assignments/${randomUUID()}/${action}`,
        riderTwo.token,
      ).send({});
      expect(foreignAttempt.status, action).toBe(404);
      expect(missingAttempt.status, action).toBe(404);
      expect(foreignAttempt.body.code).toBe(missingAttempt.body.code);
    }
    // The offer is untouched by the probes.
    const rows = await helper.query<{ status: string }>(
      'SELECT status FROM rider_assignments WHERE id = $1',
      [assignments[0].id],
    );
    expect(rows[0].status).toBe('offered');
  });

  it('forged eSewa/Khalti webhooks with providers enabled pay nothing', async () => {
    // eSewa: well-shaped callback, signature made with the wrong
    // secret. 401 before any payment state is read.
    const payload = {
      transaction_code: 'PROBE-TXN-1',
      status: 'COMPLETE',
      total_amount: '150.0',
      transaction_uuid: randomUUID(),
      product_code: 'PROBE-MERCHANT',
      signed_field_names: 'transaction_code,status,total_amount,transaction_uuid,product_code',
      signature: createHmac('sha256', 'attacker-secret')
        .update('transaction_code=PROBE-TXN-1')
        .digest('base64'),
    };
    const esewa = await call('post', `${BASE}/webhooks/payments/esewa`).send({
      data: Buffer.from(JSON.stringify(payload)).toString('base64'),
    });
    expect(esewa.status).toBe(401);
    expect(esewa.body.code).toBe('UNAUTHORIZED');

    // Malformed eSewa data is a validation refusal, not a 500.
    const malformed = await call('post', `${BASE}/webhooks/payments/esewa`).send({
      data: 'not-base64-json!!!',
    });
    expect([400, 401, 422]).toContain(malformed.status);

    // Khalti: the callback body is never trusted; the verdict is
    // the authenticated lookup, unreachable here, so a forged
    // "Completed" callback is refused and creates no payment.
    const before = await helper.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM payments WHERE provider = 'khalti'",
    );
    const khalti = await call('post', `${BASE}/webhooks/payments/khalti`).send({
      pidx: `probe-${randomUUID()}`,
      status: 'Completed',
      purchase_order_id: randomUUID(),
      total_amount: 15000,
    });
    expect(khalti.status).not.toBe(200);
    expect(khalti.body?.outcome).not.toBe('paid');
    const after = await helper.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM payments WHERE provider = 'khalti'",
    );
    expect(after[0].count).toBe(before[0].count);
  });
});
