import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { TokenService } from '../src/auth/token.service.js';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter.js';
import { PasswordService } from '../src/crypto/password.service.js';
import { API_GLOBAL_PREFIX, GLOBAL_PREFIX_EXEMPT_ROUTES } from '../src/http/routing.js';
import {
  databaseAvailable,
  insertUser,
  openTestDb,
  releaseUsers,
  testDatabaseUrl,
  testOwnerDatabaseUrl,
  uniquePhone,
  type TestDb,
} from './db-test-helper.js';

/**
 * T3.07 acceptance over real HTTP against real PostgreSQL:
 *
 *   - owner prices variants in a pending store; the public shelf
 *     (variant list/detail, product list `minVariantPrice`, product
 *     detail embedding variants) appears after approval;
 *   - money/quantities are decimal strings (JSON numbers refused),
 *     mrp < price / price 0 / fractional whole-only / min-not-step-
 *     multiple / unit-incompatible / wrong conversion are 422 field
 *     errors, never 500s from the DB CHECKs;
 *   - duplicate name/SKU within the product are 409s, the same SKU
 *     on another product is fine, barcodes may repeat;
 *   - staff read / manager write / plain-staff 403, cross-store
 *     product 404 on every verb; inactive variants hidden publicly;
 *     DELETE deactivates idempotently and the name stays taken;
 *   - audit: `variant.create` API-written, a price change produces
 *     exactly one row (the DB trigger's `product_variants.update`,
 *     actor = caller), a name-only patch one `variant.update`, a
 *     no-op patch none, DELETE only the trigger's is_active row;
 *   - cookie CSRF on writes.
 *
 * Skips cleanly without `etarkari_test`, like every DB suite.
 */

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

const BASE = '/api/v1';
const CODE = '123456';
const PASSWORD = 'correct-horse-battery';
const RUN = randomUUID().slice(0, 8);

interface VariantBody {
  id: string;
  productId: string;
  nameEn: string;
  unit: string;
  baseQty: string;
  price: string;
  mrp: string | null;
  allowFractional: boolean;
  minOrderQty: string;
  qtyStep: string;
  maxOrderQty: string | null;
  sku: string | null;
  barcode: string | null;
  isActive: boolean;
}

describeDb('product variants (e2e)', () => {
  let app: INestApplication;
  let helper: TestDb;
  let ownerPool: pg.Pool;
  let tokens: TokenService;
  let storageDir: string;
  const createdUsers: string[] = [];
  const createdStores: string[] = [];
  const phones: string[] = [];
  const savedEnv = { ...process.env };
  let ipCounter = 0;

  function nextIp(): string {
    ipCounter += 1;
    return `198.51.105.${(ipCounter % 250) + 1}`;
  }

  function freshPhone(): string {
    const phone = uniquePhone();
    phones.push(phone);
    return phone;
  }

  /** One HTTP call on its own source IP, so rate limits never decide the answer. */
  function call(method: 'get' | 'post' | 'patch' | 'delete' | 'put', path: string, token?: string) {
    const req = request(app.getHttpServer())[method](path).set('X-Forwarded-For', nextIp());
    if (token) req.set('Authorization', `Bearer ${token}`);
    return req;
  }

  async function makeUser(
    role: 'admin' | 'store_owner' | 'store_staff' | 'customer',
    options: { withPassword?: boolean } = {},
  ): Promise<{ id: string; phone: string; token: string }> {
    const phone = freshPhone();
    const id = await insertUser(helper, { role, phone });
    createdUsers.push(id);
    if (options.withPassword) {
      const hash = await new PasswordService().hash(PASSWORD);
      await helper.query(
        'UPDATE users SET password_hash = $2, phone_verified_at = now() WHERE id = $1',
        [id, hash],
      );
    }
    const { token } = await tokens.sign({ userId: id, role, sessionId: randomUUID() });
    return { id, phone, token };
  }

  async function createStore(token: string): Promise<{ id: string }> {
    const res = await call('post', `${BASE}/stores`, token).send({
      nameEn: `Variant Pasal ${RUN} ${randomUUID().slice(0, 8)}`,
      nameNe: 'तरकारी पसल',
      phone: freshPhone(),
      addressText: 'Main Road, Kathmandu',
      latitude: 28.687,
      longitude: 80.589,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    createdStores.push(res.body.id as string);
    return res.body as { id: string };
  }

  /** Approves the store directly (admin approval is T3.10). */
  async function approve(storeId: string): Promise<void> {
    await ownerPool.query(`UPDATE stores SET status = 'approved' WHERE id = $1`, [storeId]);
  }

  async function addStaff(
    storeId: string,
    role: 'manager' | 'staff',
  ): Promise<{ id: string; token: string }> {
    const user = await makeUser('store_staff');
    await helper.query('INSERT INTO store_staff (store_id, user_id, role) VALUES ($1, $2, $3)', [
      storeId,
      user.id,
      role,
    ]);
    return user;
  }

  async function createProduct(
    token: string,
    storeId: string,
    overrides: Record<string, unknown> = {},
  ): Promise<{ id: string; minVariantPrice: string | null }> {
    const res = await call('post', `${BASE}/stores/${storeId}/products`, token).send({
      nameEn: `Product ${RUN} ${randomUUID().slice(0, 8)}`,
      nameNe: 'तरकारी',
      baseUnit: 'kg',
      ...overrides,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as { id: string; minVariantPrice: string | null };
  }

  function variantsPath(storeId: string, productId: string): string {
    return `${BASE}/stores/${storeId}/products/${productId}/variants`;
  }

  async function createVariant(
    token: string,
    storeId: string,
    productId: string,
    overrides: Record<string, unknown> = {},
  ): Promise<VariantBody> {
    const res = await call('post', variantsPath(storeId, productId), token).send({
      nameEn: 'Per kg',
      nameNe: 'प्रति केजी',
      unit: 'kg',
      baseQty: '1.000',
      price: '100.00',
      allowFractional: true,
      minOrderQty: '0.250',
      qtyStep: '0.250',
      maxOrderQty: '10.000',
      ...overrides,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as VariantBody;
  }

  async function auditRows(
    variantId: string,
  ): Promise<Array<{ action: string; entity_type: string; actor_user_id: string | null }>> {
    return helper.query(
      `SELECT action, entity_type, actor_user_id FROM audit_logs
        WHERE entity_id = $1 ORDER BY created_at, action`,
      [variantId],
    );
  }

  beforeAll(async () => {
    helper = openTestDb();
    ownerPool = new pg.Pool({ connectionString: testOwnerDatabaseUrl, max: 1 });
    storageDir = await mkdtemp(path.join(tmpdir(), 'etarkari-variants-e2e-'));

    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = testDatabaseUrl;
    process.env.SMS_PROVIDER = 'log';
    process.env.SMS_VERIFICATION_ENABLED = 'true';
    process.env.DEV_FIXED_OTP = CODE;
    process.env.JWT_ACCESS_SECRET = 'test-access-secret-at-least-32-bytes-long';
    process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-at-least-32-bytes-long';
    process.env.HMAC_KEY = 'test-hmac-key-at-least-32-bytes-long-value';
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 17).toString('base64');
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
    (app as unknown as { set: (key: string, value: unknown) => void }).set('trust proxy', 1);
    app.setGlobalPrefix(API_GLOBAL_PREFIX, { exclude: [...GLOBAL_PREFIX_EXEMPT_ROUTES] });
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();
    tokens = app.get(TokenService);
  });

  afterAll(async () => {
    await app?.close();
    if (helper !== undefined) {
      if (createdStores.length > 0) {
        await ownerPool
          .query(
            `DELETE FROM inventory_movements WHERE product_id IN
               (SELECT id FROM products WHERE store_id = ANY($1::uuid[]))`,
            [createdStores],
          )
          .catch(() => undefined);
        // Variants cascade with their products.
        await ownerPool
          .query('DELETE FROM products WHERE store_id = ANY($1::uuid[])', [createdStores])
          .catch(() => undefined);
      }
      for (const phone of phones) {
        await helper
          .query('DELETE FROM otp_codes WHERE phone = $1', [phone])
          .catch(() => undefined);
      }
      await releaseUsers(helper, createdUsers);
      await ownerPool.end();
      await helper.close();
      await rm(storageDir, { recursive: true, force: true });
    }
    for (const key of Object.keys(process.env)) {
      if (!(key in savedEnv)) delete process.env[key];
    }
    Object.assign(process.env, savedEnv);
  });

  it('CRUD: pending store prices, public shelf after approval, min price, audit split', async () => {
    const owner = await makeUser('store_owner');
    const store = await createStore(owner.token);
    const tomato = await createProduct(owner.token, store.id, {
      nameEn: `Tomato ${RUN}`,
      nameNe: 'गोलभेडा',
    });
    expect(tomato.minVariantPrice).toBeNull();

    // Pricing a pending store is allowed; its variants are not public yet.
    const perKg = await createVariant(owner.token, store.id, tomato.id, { mrp: '120.00' });
    expect(perKg.price).toBe('100.00');
    expect(perKg.baseQty).toBe('1.000');
    const pack = await createVariant(owner.token, store.id, tomato.id, {
      nameEn: '500 g pack',
      nameNe: '५०० ग्राम प्याक',
      unit: 'pack',
      baseQty: '0.500',
      price: '55.10',
      allowFractional: false,
      minOrderQty: '1.000',
      qtyStep: '1.000',
      sku: `TOM-500G-${RUN}`,
      barcode: '8901234567890',
      weightGrams: 500,
    });
    // The database canonicalizes the decimal string; no float rounding.
    expect(pack.price).toBe('55.10');
    expect((await call('get', variantsPath(store.id, tomato.id))).status).toBe(404);
    const mine = await call(
      'get',
      `${variantsPath(store.id, tomato.id)}?includeInactive=true`,
      owner.token,
    );
    expect(mine.status).toBe(200);
    expect((mine.body.items as VariantBody[]).map((v) => v.id)).toEqual([perKg.id, pack.id]);

    await approve(store.id);

    // Public shelf: variant list/detail, product list min price, detail embed.
    const shelf = await call('get', variantsPath(store.id, tomato.id));
    expect(shelf.status).toBe(200);
    expect((shelf.body.items as VariantBody[]).map((v) => v.nameEn)).toEqual([
      'Per kg',
      '500 g pack',
    ]);
    const detail = await call('get', `${variantsPath(store.id, tomato.id)}/${pack.id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.sku).toBe(`TOM-500G-${RUN}`);

    const productList = await call('get', `${BASE}/stores/${store.id}/products`);
    const listed = (productList.body.items as Array<{ id: string; minVariantPrice: string }>).find(
      (p) => p.id === tomato.id,
    );
    expect(listed?.minVariantPrice).toBe('55.10');

    const productDetail = await call('get', `${BASE}/stores/${store.id}/products/${tomato.id}`);
    expect(productDetail.status).toBe(200);
    expect(productDetail.body.minVariantPrice).toBe('55.10');
    expect((productDetail.body.variants as VariantBody[]).map((v) => v.id)).toEqual([
      perKg.id,
      pack.id,
    ]);

    // Audit so far: one API variant.create per variant, nothing else.
    expect(await auditRows(perKg.id)).toEqual([
      { action: 'variant.create', entity_type: 'variant', actor_user_id: owner.id },
    ]);

    // A price change is exactly one new audit row — the DB trigger's,
    // with the caller as actor; the API does not duplicate it.
    const repriced = await call(
      'patch',
      `${variantsPath(store.id, tomato.id)}/${perKg.id}`,
      owner.token,
    ).send({
      price: '110.00',
    });
    expect(repriced.status, JSON.stringify(repriced.body)).toBe(200);
    expect(repriced.body.price).toBe('110.00');
    const afterPrice = await auditRows(perKg.id);
    expect(afterPrice).toHaveLength(2);
    expect(afterPrice[1]).toEqual({
      action: 'product_variants.update',
      entity_type: 'product_variants',
      actor_user_id: owner.id,
    });

    // A name-only patch is the API's variant.update; a no-op patch is nothing.
    const renamed = await call(
      'patch',
      `${variantsPath(store.id, tomato.id)}/${perKg.id}`,
      owner.token,
    ).send({
      nameEn: 'Per kilo',
    });
    expect(renamed.status).toBe(200);
    const noop = await call(
      'patch',
      `${variantsPath(store.id, tomato.id)}/${perKg.id}`,
      owner.token,
    ).send({
      price: '110.0',
    });
    expect(noop.status).toBe(200);
    const afterRename = await auditRows(perKg.id);
    expect(afterRename).toHaveLength(3);
    expect(afterRename[2]?.action).toBe('variant.update');
  });

  it('validation: field errors, never DB 500s', async () => {
    const owner = await makeUser('store_owner');
    const store = await createStore(owner.token);
    const product = await createProduct(owner.token, store.id);
    const path = variantsPath(store.id, product.id);
    const base = {
      nameEn: 'Per kg',
      nameNe: 'प्रति केजी',
      unit: 'kg',
      baseQty: '1.000',
      price: '100.00',
    };

    const cases: Array<[Record<string, unknown>, string, string]> = [
      [{ ...base, mrp: '99.99' }, 'mrp', 'mrp_below_price'],
      [{ ...base, price: '0.00' }, 'price', 'must_be_positive'],
      [{ ...base, price: 100.0 }, 'price', 'required'],
      [{ ...base, baseQty: '0.000' }, 'baseQty', 'must_be_positive'],
      [
        { ...base, unit: 'pack', baseQty: '0.500', minOrderQty: '0.500', qtyStep: '0.500' },
        'minOrderQty',
        'whole_only',
      ],
      [
        { ...base, allowFractional: true, minOrderQty: '0.300', qtyStep: '0.250' },
        'minOrderQty',
        'min_not_multiple_of_step',
      ],
      [{ ...base, minOrderQty: '2.000', maxOrderQty: '1.000' }, 'maxOrderQty', 'max_below_min'],
      [{ ...base, unit: 'litre' }, 'unit', 'unit_incompatible_with_base_unit'],
      [{ ...base, unit: 'g', baseQty: '0.500' }, 'baseQty', 'base_qty_must_match_unit_conversion'],
    ];
    for (const [body, field, rule] of cases) {
      const res = await call('post', path, owner.token).send(body);
      expect(res.status, JSON.stringify(res.body)).toBe(422);
      expect(res.body.code).toBe('VALIDATION_ERROR');
      expect(res.body.params.fields).toContainEqual({ field, rule });
    }

    // Merged-state PATCH: raising price above the stored mrp is 422.
    const variant = await createVariant(owner.token, store.id, product.id, { mrp: '120.00' });
    const raised = await call('patch', `${path}/${variant.id}`, owner.token).send({
      price: '121.00',
    });
    expect(raised.status).toBe(422);
    expect(raised.body.params.fields).toEqual([{ field: 'mrp', rule: 'mrp_below_price' }]);
  });

  it('duplicates: name/SKU 409 within the product, fine elsewhere; barcode may repeat', async () => {
    const owner = await makeUser('store_owner');
    const store = await createStore(owner.token);
    const tomato = await createProduct(owner.token, store.id);
    const potato = await createProduct(owner.token, store.id);
    const sku = `SKU-${RUN}`;
    await createVariant(owner.token, store.id, tomato.id, { sku, barcode: '8900000000001' });

    const dupName = await call('post', variantsPath(store.id, tomato.id), owner.token).send({
      nameEn: 'Per kg',
      nameNe: 'प्रति केजी',
      unit: 'kg',
      baseQty: '1.000',
      price: '90.00',
    });
    expect(dupName.status).toBe(409);
    expect(dupName.body.code).toBe('VARIANT_NAME_TAKEN');

    const dupSku = await call('post', variantsPath(store.id, tomato.id), owner.token).send({
      nameEn: '2 kg bag',
      nameNe: '२ केजी झोला',
      unit: 'kg',
      baseQty: '2.000',
      price: '190.00',
      sku,
    });
    expect(dupSku.status).toBe(409);
    expect(dupSku.body.code).toBe('VARIANT_SKU_TAKEN');

    // Same SKU and barcode on another product: fine.
    const other = await createVariant(owner.token, store.id, potato.id, {
      sku,
      barcode: '8900000000001',
    });
    expect(other.sku).toBe(sku);
  });

  it('audience and hiding: staff 403, manager writes, cross-store 404, delete deactivates', async () => {
    const owner = await makeUser('store_owner');
    const otherOwner = await makeUser('store_owner');
    const customer = await makeUser('customer');
    const store = await createStore(owner.token);
    const otherStore = await createStore(otherOwner.token);
    const product = await createProduct(owner.token, store.id);
    const variant = await createVariant(owner.token, store.id, product.id);
    const manager = await addStaff(store.id, 'manager');
    const staff = await addStaff(store.id, 'staff');
    await approve(store.id);
    const path = variantsPath(store.id, product.id);

    // Plain staff read (management view included) but cannot write.
    expect((await call('get', `${path}?includeInactive=true`, staff.token)).status).toBe(200);
    expect(
      (
        await call('post', path, staff.token).send({
          nameEn: 'Pack',
          nameNe: 'प्याक',
          unit: 'pack',
          baseQty: '0.500',
          price: '55.00',
        })
      ).status,
    ).toBe(403);
    expect(
      (await call('patch', `${path}/${variant.id}`, staff.token).send({ price: '1.00' })).status,
    ).toBe(403);
    expect((await call('delete', `${path}/${variant.id}`, staff.token)).status).toBe(403);

    // Manager writes.
    const managerVariant = await createVariant(manager.token, store.id, product.id, {
      nameEn: 'Manager pack',
      nameNe: 'प्याक',
      unit: 'pack',
      baseQty: '0.500',
      price: '55.00',
      allowFractional: false,
      minOrderQty: '1.000',
      qtyStep: '1.000',
      maxOrderQty: null,
    });
    expect(managerVariant.isActive).toBe(true);

    // Cross-store: this product under another store, and another owner
    // on this store, are the same 404 on every verb.
    expect((await call('get', variantsPath(otherStore.id, product.id), owner.token)).status).toBe(
      404,
    );
    expect(
      (await call('get', `${variantsPath(otherStore.id, product.id)}/${variant.id}`, owner.token))
        .status,
    ).toBe(404);
    expect((await call('get', path, otherOwner.token)).status).toBe(200); // public shelf
    expect((await call('get', `${path}?includeInactive=true`, otherOwner.token)).status).toBe(404);
    expect((await call('get', `${path}?includeInactive=true`)).status).toBe(401);
    expect(
      (
        await call('post', path, otherOwner.token).send({
          nameEn: 'Pack',
          nameNe: 'प्याक',
          unit: 'pack',
          baseQty: '0.500',
          price: '55.00',
        })
      ).status,
    ).toBe(404);
    expect(
      (await call('patch', `${path}/${variant.id}`, otherOwner.token).send({ price: '1.00' }))
        .status,
    ).toBe(404);
    expect((await call('delete', `${path}/${variant.id}`, otherOwner.token)).status).toBe(404);
    expect((await call('post', path, customer.token).send({})).status).toBe(403);

    // DELETE deactivates: gone publicly, visible to the store, idempotent,
    // name stays taken, audit is the trigger's row only.
    const before = await auditRows(managerVariant.id);
    const deleted = await call('delete', `${path}/${managerVariant.id}`, owner.token);
    expect(deleted.status, JSON.stringify(deleted.body)).toBe(200);
    expect(deleted.body.isActive).toBe(false);
    const again = await call('delete', `${path}/${managerVariant.id}`, owner.token);
    expect(again.status).toBe(200);
    expect(again.body.isActive).toBe(false);

    const shelf = await call('get', path);
    expect((shelf.body.items as VariantBody[]).map((v) => v.id)).toEqual([variant.id]);
    expect((await call('get', `${path}/${managerVariant.id}`)).status).toBe(404);
    expect((await call('get', `${path}/${managerVariant.id}`, customer.token)).status).toBe(404);
    expect((await call('get', `${path}/${managerVariant.id}`, owner.token)).status).toBe(200);
    const managed = await call('get', `${path}?includeInactive=true`, owner.token);
    expect((managed.body.items as VariantBody[]).map((v) => v.id)).toContain(managerVariant.id);

    const reuseName = await call('post', path, owner.token).send({
      nameEn: 'Manager pack',
      nameNe: 'प्याक',
      unit: 'pack',
      baseQty: '0.500',
      price: '55.00',
    });
    expect(reuseName.status).toBe(409);
    expect(reuseName.body.code).toBe('VARIANT_NAME_TAKEN');

    const after = await auditRows(managerVariant.id);
    expect(after).toHaveLength(before.length + 1);
    expect(after[after.length - 1]?.action).toBe('product_variants.update');

    // Min price follows the active set: deactivate the last active
    // variant and the shelf price goes null.
    await call('delete', `${path}/${variant.id}`, owner.token);
    const productDetail = await call('get', `${BASE}/stores/${store.id}/products/${product.id}`);
    expect(productDetail.body.minVariantPrice).toBeNull();
    expect(productDetail.body.variants).toEqual([]);
    const ownerDetail = await call(
      'get',
      `${BASE}/stores/${store.id}/products/${product.id}`,
      owner.token,
    );
    expect(ownerDetail.body.variants).toHaveLength(2);
  });

  it('cookie writes need CSRF', async () => {
    const owner = await makeUser('store_owner', { withPassword: true });
    const store = await createStore(owner.token);
    const product = await createProduct(owner.token, store.id);

    const login = await call('post', `${BASE}/auth/console/login`).send({
      identifier: owner.phone,
      password: PASSWORD,
    });
    expect(login.status, JSON.stringify(login.body)).toBe(200);
    const setCookie = (login.headers['set-cookie'] as string[] | undefined) ?? [];
    const cookies = new Map(
      setCookie.map((line) => {
        const pair = line.split(';')[0] as string;
        const eq = pair.indexOf('=');
        return [pair.slice(0, eq), decodeURIComponent(pair.slice(eq + 1))] as const;
      }),
    );
    const cookieHeader = [...cookies.entries()].map(([n, v]) => `${n}=${v}`).join('; ');
    const body = {
      nameEn: 'Per kg',
      nameNe: 'प्रति केजी',
      unit: 'kg',
      baseQty: '1.000',
      price: '100.00',
    };
    const path = variantsPath(store.id, product.id);

    const noCsrf = await call('post', path).set('Cookie', cookieHeader).send(body);
    expect(noCsrf.status).toBe(403);
    expect(noCsrf.body.code).toBe('CSRF_INVALID');

    const withCsrf = await call('post', path)
      .set('Cookie', cookieHeader)
      .set('X-CSRF-Token', cookies.get('et_csrf') as string)
      .send(body);
    expect(withCsrf.status, JSON.stringify(withCsrf.body)).toBe(201);
  });
});
