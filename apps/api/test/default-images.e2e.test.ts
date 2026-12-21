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
 * System default images over real HTTP: public manifest + file route
 * (allowlist, traversal 404), and selection on store/product/category
 * writes — valid slug stored as the relative path and reported back,
 * bogus slug and fileKey+default together are 422.
 */

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;
const BASE = '/api/v1';
const RUN = randomUUID().slice(0, 8);
const CODE = '123456';

describeDb('default images (e2e)', () => {
  let app: INestApplication;
  let helper: TestDb;
  let ownerPool: pg.Pool;
  let tokens: TokenService;
  let storageDir: string;
  const createdUsers: string[] = [];
  const createdStores: string[] = [];
  const createdCategories: string[] = [];
  const phones: string[] = [];
  const savedEnv = { ...process.env };
  let ipCounter = 0;

  function call(method: 'get' | 'post' | 'patch', path: string, token?: string) {
    ipCounter += 1;
    const req = request(app.getHttpServer())
      [method](path)
      .set('X-Forwarded-For', `198.51.105.${(ipCounter % 250) + 1}`);
    if (token) req.set('Authorization', `Bearer ${token}`);
    return req;
  }

  async function makeUser(role: 'admin' | 'store_owner'): Promise<{ id: string; token: string }> {
    const phone = uniquePhone();
    phones.push(phone);
    const id = await insertUser(helper, { role, phone });
    createdUsers.push(id);
    const { token } = await tokens.sign({ userId: id, role, sessionId: randomUUID() });
    return { id, token };
  }

  beforeAll(async () => {
    helper = openTestDb();
    ownerPool = new pg.Pool({ connectionString: testOwnerDatabaseUrl, max: 1 });
    storageDir = await mkdtemp(path.join(tmpdir(), 'etarkari-default-images-e2e-'));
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
        await ownerPool
          .query('DELETE FROM products WHERE store_id = ANY($1::uuid[])', [createdStores])
          .catch(() => undefined);
        await ownerPool
          .query('DELETE FROM stores WHERE id = ANY($1::uuid[])', [createdStores])
          .catch(() => undefined);
      }
      if (createdCategories.length > 0) {
        await ownerPool
          .query('DELETE FROM categories WHERE id = ANY($1::uuid[])', [createdCategories])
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

  it('serves the manifest and allowlisted files publicly; traversal is 404', async () => {
    const list = await call('get', `${BASE}/default-images`);
    expect(list.status).toBe(200);
    expect(list.body.items).toHaveLength(38);
    const tomato = list.body.items.find((i: { slug: string }) => i.slug === 'tomato');
    expect(tomato.keywords).toContain('golbheda');

    const products = await call('get', `${BASE}/default-images?kind=products`);
    expect(products.body.items).toHaveLength(27);

    const file = await call('get', `${BASE}/default-images/products/tomato.webp`);
    expect(file.status).toBe(200);
    expect(file.headers['content-type']).toContain('image/webp');
    expect(file.headers['cache-control']).toContain('immutable');

    for (const bad of [
      `${BASE}/default-images/products/nope.webp`,
      `${BASE}/default-images/products/tomato.png`,
      `${BASE}/default-images/etc/passwd.webp`,
      `${BASE}/default-images/products/..%2F..%2Fpackage.json`,
    ]) {
      expect((await call('get', bad)).status, bad).toBe(404);
    }
  });

  it('store, product and category accept default slugs; bogus/conflicting are 422', async () => {
    const owner = await makeUser('store_owner');
    const admin = await makeUser('admin');

    const store = await call('post', `${BASE}/stores`, owner.token).send({
      nameEn: `Default Images Pasal ${RUN}`,
      nameNe: 'तरकारी पसल',
      phone: uniquePhone(),
      addressText: 'Main Road, Kathmandu',
      latitude: 28.687,
      longitude: 80.589,
      logoDefaultImage: 'store-logo',
      bannerDefaultImage: 'store-banner',
    });
    expect(store.status, JSON.stringify(store.body)).toBe(201);
    createdStores.push(store.body.id as string);
    expect(store.body.logoDefaultImage).toBe('store-logo');
    expect(store.body.bannerUrl).toBe('/api/v1/default-images/store/store-banner.webp');

    const product = await call(
      'post',
      `${BASE}/stores/${store.body.id}/products`,
      owner.token,
    ).send({
      nameEn: `Tomato ${RUN}`,
      nameNe: 'गोलभेडा',
      baseUnit: 'kg',
      defaultImage: 'tomato',
    });
    expect(product.status, JSON.stringify(product.body)).toBe(201);
    expect(product.body.defaultImage).toBe('tomato');
    expect(product.body.imageUrl).toBe('/api/v1/default-images/products/tomato.webp');
    expect(product.body.imageFileKey).toBeNull();

    const bogus = await call('post', `${BASE}/stores/${store.body.id}/products`, owner.token).send({
      nameEn: `Dragon ${RUN}`,
      nameNe: 'ड्रागन',
      baseUnit: 'kg',
      defaultImage: 'dragon-fruit',
    });
    expect(bogus.status).toBe(422);

    const conflict = await call(
      'patch',
      `${BASE}/stores/${store.body.id}/products/${product.body.id}`,
      owner.token,
    ).send({ imageFileKey: 'product_image/x.webp', defaultImage: 'potato' });
    expect(conflict.status).toBe(422);

    const category = await call('post', `${BASE}/admin/categories`, admin.token).send({
      nameEn: `Leafy ${RUN}`,
      nameNe: 'पाते साग',
      defaultImage: 'leafy-greens',
    });
    expect(category.status, JSON.stringify(category.body)).toBe(201);
    createdCategories.push(category.body.id as string);
    expect(category.body.defaultImage).toBe('leafy-greens');
    expect(category.body.imageUrl).toBe('/api/v1/default-images/categories/leafy-greens.webp');
  });
});
