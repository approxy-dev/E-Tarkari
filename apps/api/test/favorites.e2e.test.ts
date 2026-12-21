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
import { MAX_FAVORITES_PER_CUSTOMER } from '../src/modules/favorites/favorites.service.js';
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
 * T4.03 acceptance over real HTTP against real PostgreSQL:
 *
 *   - idempotent PUT (200 first and repeat, one row, original
 *     `favoritedAt`, list order unmoved) answering the favorite as
 *     the list renders it, across stores, newest saved first;
 *   - current price/stock: a variant price edit and a stock drain
 *     after saving are what the list shows, best variant recomputed;
 *   - non-live products (inactive, deleted, unapproved store,
 *     missing, malformed) are one PUT 404 and create no row;
 *   - a product/store going non-live drops the item from the list
 *     while the row remains, restore brings it back in place, a
 *     repeat PUT after restore is the same idempotent success, and
 *     DELETE removes a hidden row;
 *   - isolation: another customer's list is empty and their DELETE
 *     removes nothing of the owner's;
 *   - audience: anonymous 401, rider/owner 403, cookie callers need
 *     the CSRF header on PUT/DELETE;
 *   - keyset pagination exact-once (same-millisecond saves included),
 *     garbage cursor and unknown query keys 422, limit clamped;
 *   - the 500 cap refuses a new save with `FAVORITE_LIMIT_REACHED`
 *     while a repeat save at the cap still succeeds.
 *
 * Fixtures carry a unique token (slugs, product names) so the suite
 * is exact on a shared test database. Skips cleanly without
 * `etarkari_test`.
 */

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

const BASE = '/api/v1';
const CODE = '123456';

interface FavoriteBody {
  productId: string;
  storeId: string;
  storeSlug: string;
  storeNameEn: string;
  storeNameNe: string;
  nameEn: string;
  nameNe: string;
  imageUrl: string | null;
  minVariantPrice: string | null;
  inStock: boolean;
  bestVariant: {
    id: string;
    nameEn: string;
    nameNe: string;
    unit: string;
    price: string;
    mrp: string | null;
    availableUnits: string;
  } | null;
  favoritedAt: string;
  [key: string]: unknown;
}

interface FavoritesBody {
  items: FavoriteBody[];
  nextCursor: string | null;
}

describeDb('favorites (e2e)', () => {
  let app: INestApplication;
  let helper: TestDb;
  let tokens: TokenService;
  let storageDir: string;
  const createdUsers: string[] = [];
  const savedEnv = { ...process.env };
  let ipCounter = 0;

  const token = `fav${randomUUID().replace(/-/g, '').slice(0, 10)}`;
  const ids: Record<string, string> = {};
  let riderToken = '';
  let ownerToken = '';

  function nextIp(): string {
    ipCounter += 1;
    return `198.51.105.${(ipCounter % 250) + 1}`;
  }

  function call(method: 'get' | 'put' | 'delete', path: string, auth?: string) {
    const req = request(app.getHttpServer())[method](path).set('X-Forwarded-For', nextIp());
    if (auth) req.set('Authorization', `Bearer ${auth}`);
    return req;
  }

  async function makeCustomer(): Promise<{ id: string; token: string }> {
    const id = await insertUser(helper, { role: 'customer', phone: uniquePhone() });
    createdUsers.push(id);
    const { token: auth } = await tokens.sign({
      userId: id,
      role: 'customer',
      sessionId: randomUUID(),
    });
    return { id, token: auth };
  }

  async function putFavorite(auth: string, productId: string) {
    return call('put', `${BASE}/me/favorites/${productId}`, auth);
  }

  async function listFavorites(
    auth: string,
    extra: Record<string, string> = {},
  ): Promise<FavoritesBody> {
    const params = new URLSearchParams(extra);
    const qs = params.toString();
    const res = await call('get', `${BASE}/me/favorites${qs ? `?${qs}` : ''}`, auth);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body as FavoritesBody;
  }

  async function favoriteCount(customerId: string): Promise<number> {
    const rows = await helper.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM favorites WHERE customer_id = $1',
      [customerId],
    );
    return Number(rows[0].count);
  }

  async function insertStore(key: string, status = 'approved'): Promise<string> {
    const rows = await helper.query<{ id: string }>(
      `INSERT INTO stores (owner_id, name_en, name_ne, slug, phone, address_text,
                           location, status, is_open, min_order_amount)
       VALUES ($1, $2, 'तरकारी पसल', $3, $4, 'Main Road, Kathmandu',
               ST_SetSRID(ST_MakePoint(80.589, 28.687), 4326)::geography, $5, $6, 200)
       RETURNING id`,
      [
        ids.owner,
        `Favorites ${token} ${key}`,
        `${token}-${key}`,
        uniquePhone(),
        status,
        status === 'approved',
      ],
    );
    ids[key] = rows[0].id;
    return rows[0].id;
  }

  async function insertProduct(options: {
    key: string;
    storeId?: string;
    nameEn: string;
    nameNe: string;
    baseUnit?: string;
    isActive?: boolean;
    deleted?: boolean;
    stock?: string;
  }): Promise<string> {
    const rows = await helper.query<{ id: string }>(
      `INSERT INTO products (store_id, name_en, name_ne, base_unit, is_active, deleted_at)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [
        options.storeId ?? ids.main,
        options.nameEn,
        options.nameNe,
        options.baseUnit ?? 'kg',
        options.isActive ?? true,
        options.deleted ? new Date() : null,
      ],
    );
    const id = rows[0].id;
    ids[options.key] = id;
    if (options.stock !== undefined) {
      await helper.query(
        `INSERT INTO inventory_movements (product_id, reason, qty_change)
         VALUES ($1, 'restock', $2)`,
        [id, options.stock],
      );
    }
    return id;
  }

  async function insertVariant(options: {
    productId: string;
    nameEn: string;
    nameNe: string;
    unit: string;
    baseQty: string;
    price: string;
    mrp?: string;
    allowFractional?: boolean;
    qtyStep?: string;
  }): Promise<string> {
    const rows = await helper.query<{ id: string }>(
      `INSERT INTO product_variants (product_id, name_en, name_ne, unit, base_qty, price,
                                     mrp, allow_fractional, qty_step, min_order_qty)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9) RETURNING id`,
      [
        options.productId,
        options.nameEn,
        options.nameNe,
        options.unit,
        options.baseQty,
        options.price,
        options.mrp ?? null,
        options.allowFractional ?? false,
        options.qtyStep ?? '1',
      ],
    );
    return rows[0].id;
  }

  beforeAll(async () => {
    helper = openTestDb();
    storageDir = await mkdtemp(path.join(tmpdir(), 'etarkari-favorites-e2e-'));

    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = testDatabaseUrl;
    process.env.SMS_PROVIDER = 'log';
    process.env.SMS_VERIFICATION_ENABLED = 'true';
    process.env.DEV_FIXED_OTP = CODE;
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
    process.env.STORAGE_PROVIDER = 'local';
    process.env.STORAGE_LOCAL_DIR = storageDir;

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    (app as unknown as { set: (key: string, value: unknown) => void }).set('trust proxy', 1);
    app.setGlobalPrefix(API_GLOBAL_PREFIX, { exclude: [...GLOBAL_PREFIX_EXEMPT_ROUTES] });
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();
    tokens = app.get(TokenService);

    ids.owner = await insertUser(helper, { role: 'store_owner', phone: uniquePhone() });
    createdUsers.push(ids.owner);
    ownerToken = (
      await tokens.sign({ userId: ids.owner, role: 'store_owner', sessionId: randomUUID() })
    ).token;
    const riderId = await insertUser(helper, { role: 'rider', phone: uniquePhone() });
    createdUsers.push(riderId);
    riderToken = (await tokens.sign({ userId: riderId, role: 'rider', sessionId: randomUUID() }))
      .token;

    await insertStore('main');
    await insertStore('other');
    await insertStore('suspended', 'suspended');

    const tomato = await insertProduct({
      key: 'tomato',
      nameEn: `Tomato ${token}`,
      nameNe: 'गोलभेडा',
      stock: '10.3',
    });
    await insertVariant({
      productId: tomato,
      nameEn: 'Per kg',
      nameNe: 'प्रति केजी',
      unit: 'kg',
      baseQty: '1',
      price: '100',
      allowFractional: true,
      qtyStep: '0.25',
    });
    ids.tomatoPack = await insertVariant({
      productId: tomato,
      nameEn: '500 g pack',
      nameNe: '५०० ग्राम प्याक',
      unit: 'pack',
      baseQty: '0.5',
      price: '55',
      mrp: '60',
    });

    const potato = await insertProduct({
      key: 'potato',
      nameEn: `Potato ${token}`,
      nameNe: 'आलु',
    });
    await insertVariant({
      productId: potato,
      nameEn: 'Per kg',
      nameNe: 'प्रति केजी',
      unit: 'kg',
      baseQty: '1',
      price: '40',
      allowFractional: true,
      qtyStep: '0.25',
    });

    const onion = await insertProduct({
      key: 'onion',
      storeId: ids.other,
      nameEn: `Onion ${token}`,
      nameNe: 'प्याज',
      stock: '5',
    });
    await insertVariant({
      productId: onion,
      nameEn: 'Per kg',
      nameNe: 'प्रति केजी',
      unit: 'kg',
      baseQty: '1',
      price: '80',
      allowFractional: true,
      qtyStep: '0.25',
    });

    await insertProduct({ key: 'noVariant', nameEn: `Unpriced ${token}`, nameNe: 'मूल्य छैन' });
    await insertProduct({
      key: 'inactive',
      nameEn: `Inactive ${token}`,
      nameNe: 'निष्क्रिय',
      isActive: false,
    });
    await insertProduct({
      key: 'deleted',
      nameEn: `Deleted ${token}`,
      nameNe: 'मेटिएको',
      deleted: true,
    });
    await insertProduct({
      key: 'suspendedProduct',
      storeId: ids.suspended,
      nameEn: `Suspended ${token}`,
      nameNe: 'रोकिएको',
    });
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

  it('PUT is idempotent, answers the rendered item, list is newest first across stores', async () => {
    const customer = await makeCustomer();

    const first = await putFavorite(customer.token, ids.tomato);
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body).toMatchObject({
      productId: ids.tomato,
      storeId: ids.main,
      storeSlug: `${token}-main`,
      storeNameEn: `Favorites ${token} main`,
      nameEn: `Tomato ${token}`,
      nameNe: 'गोलभेडा',
      imageUrl: null,
      minVariantPrice: '55.00',
      inStock: true,
      bestVariant: {
        id: ids.tomatoPack,
        nameEn: '500 g pack',
        unit: 'pack',
        price: '55.00',
        mrp: '60.00',
        availableUnits: '20',
      },
    });
    expect(typeof first.body.favoritedAt).toBe('string');

    const repeat = await putFavorite(customer.token, ids.tomato);
    expect(repeat.status).toBe(200);
    expect(repeat.body.favoritedAt).toBe(first.body.favoritedAt);
    expect(await favoriteCount(customer.id)).toBe(1);

    const onion = await putFavorite(customer.token, ids.onion);
    expect(onion.status).toBe(200);
    expect(onion.body.storeId).toBe(ids.other);

    const list = await listFavorites(customer.token);
    expect(list.items.map((item) => item.productId)).toEqual([ids.onion, ids.tomato]);
    expect(list.nextCursor).toBeNull();

    // A repeat save does not move the item to the top.
    await putFavorite(customer.token, ids.tomato);
    const after = await listFavorites(customer.token);
    expect(after.items.map((item) => item.productId)).toEqual([ids.onion, ids.tomato]);
  });

  it('list joins current price and stock, best variant recomputed', async () => {
    const customer = await makeCustomer();
    const productId = await insertProduct({
      key: 'repriced',
      nameEn: `Repriced ${token}`,
      nameNe: 'मूल्य फेरिएको',
      stock: '1',
    });
    const packId = await insertVariant({
      productId,
      nameEn: '500 g pack',
      nameNe: '५०० ग्राम प्याक',
      unit: 'pack',
      baseQty: '0.5',
      price: '40',
    });
    await insertVariant({
      productId,
      nameEn: 'Per kg',
      nameNe: 'प्रति केजी',
      unit: 'kg',
      baseQty: '1',
      price: '90',
      allowFractional: true,
      qtyStep: '0.25',
    });

    const saved = await putFavorite(customer.token, productId);
    expect(saved.body.minVariantPrice).toBe('40.00');
    expect(saved.body.bestVariant).toMatchObject({ id: packId, availableUnits: '2' });
    expect(saved.body.inStock).toBe(true);

    // Price edit after saving: the pack stops being the cheapest.
    await helper.query('UPDATE product_variants SET price = 120 WHERE id = $1', [packId]);
    let list = await listFavorites(customer.token);
    expect(list.items[0].minVariantPrice).toBe('90.00');
    expect(list.items[0].bestVariant).toMatchObject({ nameEn: 'Per kg', price: '90.00' });

    // Stock drain after saving: out of stock is shown, not hidden.
    await helper.query(
      `INSERT INTO inventory_movements (product_id, reason, qty_change)
       VALUES ($1, 'spoilage', '-1')`,
      [productId],
    );
    list = await listFavorites(customer.token);
    expect(list.items).toHaveLength(1);
    expect(list.items[0].inStock).toBe(false);
    expect(list.items[0].bestVariant?.availableUnits).toBe('0');
  });

  it('out-of-stock and variant-less products render their state plainly', async () => {
    const customer = await makeCustomer();
    await putFavorite(customer.token, ids.potato);
    await putFavorite(customer.token, ids.noVariant);
    const list = await listFavorites(customer.token);
    const byId = new Map(list.items.map((item) => [item.productId, item]));
    expect(byId.get(ids.potato)).toMatchObject({
      inStock: false,
      minVariantPrice: '40.00',
      bestVariant: { availableUnits: '0' },
    });
    expect(byId.get(ids.noVariant)).toMatchObject({
      inStock: false,
      minVariantPrice: null,
      bestVariant: null,
    });
  });

  it('non-live, missing and malformed products are one PUT 404 and save nothing', async () => {
    const customer = await makeCustomer();
    for (const productId of [
      ids.inactive,
      ids.deleted,
      ids.suspendedProduct,
      randomUUID(),
      'tomato',
    ]) {
      const res = await putFavorite(customer.token, productId);
      expect(res.status, productId).toBe(404);
      expect(res.body.code).toBe('NOT_FOUND');
    }
    expect(await favoriteCount(customer.id)).toBe(0);
    expect((await listFavorites(customer.token)).items).toEqual([]);
  });

  it('going non-live drops the item but keeps the row; restore brings it back', async () => {
    const customer = await makeCustomer();
    const storeId = await insertStore('flaky');
    const productId = await insertProduct({
      key: 'flakyProduct',
      storeId,
      nameEn: `Flaky ${token}`,
      nameNe: 'अस्थिर',
      stock: '3',
    });
    await insertVariant({
      productId,
      nameEn: 'Per kg',
      nameNe: 'प्रति केजी',
      unit: 'kg',
      baseQty: '1',
      price: '70',
      allowFractional: true,
      qtyStep: '0.25',
    });

    const saved = await putFavorite(customer.token, productId);
    expect(saved.status).toBe(200);
    const favoritedAt = saved.body.favoritedAt as string;

    // Product deactivated: absent from the list, row kept, PUT 404.
    await helper.query('UPDATE products SET is_active = false WHERE id = $1', [productId]);
    expect((await listFavorites(customer.token)).items).toEqual([]);
    expect(await favoriteCount(customer.id)).toBe(1);
    expect((await putFavorite(customer.token, productId)).status).toBe(404);

    // Restored: back in the list with the original save time, and a
    // repeat PUT is the same idempotent success.
    await helper.query('UPDATE products SET is_active = true WHERE id = $1', [productId]);
    const restored = await listFavorites(customer.token);
    expect(restored.items.map((item) => item.productId)).toEqual([productId]);
    expect(restored.items[0].favoritedAt).toBe(favoritedAt);
    const reput = await putFavorite(customer.token, productId);
    expect(reput.status).toBe(200);
    expect(reput.body.favoritedAt).toBe(favoritedAt);
    expect(await favoriteCount(customer.id)).toBe(1);

    // Store suspended: same drop; re-approved: same return.
    await helper.query(`UPDATE stores SET status = 'suspended', is_open = false WHERE id = $1`, [
      storeId,
    ]);
    expect((await listFavorites(customer.token)).items).toEqual([]);
    expect(await favoriteCount(customer.id)).toBe(1);
    await helper.query(`UPDATE stores SET status = 'approved' WHERE id = $1`, [storeId]);
    expect((await listFavorites(customer.token)).items).toHaveLength(1);

    // DELETE removes the hidden row too, freeing the save for good.
    await helper.query('UPDATE products SET is_active = false WHERE id = $1', [productId]);
    const removed = await call('delete', `${BASE}/me/favorites/${productId}`, customer.token);
    expect(removed.status).toBe(204);
    expect(await favoriteCount(customer.id)).toBe(0);
    await helper.query('UPDATE products SET is_active = true WHERE id = $1', [productId]);
    expect((await listFavorites(customer.token)).items).toEqual([]);
  });

  it('another customer sees nothing and cannot delete the owner’s favorite', async () => {
    const alice = await makeCustomer();
    const bob = await makeCustomer();
    await putFavorite(alice.token, ids.tomato);

    expect((await listFavorites(bob.token)).items).toEqual([]);
    const bobDelete = await call('delete', `${BASE}/me/favorites/${ids.tomato}`, bob.token);
    expect(bobDelete.status).toBe(204);
    expect((await listFavorites(alice.token)).items.map((item) => item.productId)).toEqual([
      ids.tomato,
    ]);

    // Bob saving and removing the same product is his own row only.
    await putFavorite(bob.token, ids.tomato);
    await call('delete', `${BASE}/me/favorites/${ids.tomato}`, bob.token);
    expect((await listFavorites(bob.token)).items).toEqual([]);
    expect((await listFavorites(alice.token)).items).toHaveLength(1);

    // Deleting a never-saved or malformed product is the same 204.
    expect((await call('delete', `${BASE}/me/favorites/${randomUUID()}`, alice.token)).status).toBe(
      204,
    );
    expect((await call('delete', `${BASE}/me/favorites/tomato`, alice.token)).status).toBe(204);
  });

  it('anonymous is 401 and non-customers are 403 on every verb', async () => {
    for (const [method, path] of [
      ['get', `${BASE}/me/favorites`],
      ['put', `${BASE}/me/favorites/${ids.tomato}`],
      ['delete', `${BASE}/me/favorites/${ids.tomato}`],
    ] as const) {
      const anon = await call(method, path);
      expect(anon.status, `${method} anon`).toBe(401);
      const rider = await call(method, path, riderToken);
      expect(rider.status, `${method} rider`).toBe(403);
      expect(rider.body.code).toBe('FORBIDDEN');
      const owner = await call(method, path, ownerToken);
      expect(owner.status, `${method} owner`).toBe(403);
    }
  });

  it('cookie-authenticated mutations need the CSRF header; bearer do not', async () => {
    const customer = await makeCustomer();
    const cookieOnly = await request(app.getHttpServer())
      .put(`${BASE}/me/favorites/${ids.tomato}`)
      .set('X-Forwarded-For', nextIp())
      .set('Cookie', `et_at=${customer.token}`);
    expect(cookieOnly.status).toBe(403);
    expect(cookieOnly.body.code).toBe('CSRF_INVALID');

    const withCsrf = await request(app.getHttpServer())
      .put(`${BASE}/me/favorites/${ids.tomato}`)
      .set('X-Forwarded-For', nextIp())
      .set('Cookie', `et_at=${customer.token}; et_csrf=csrf-value-123`)
      .set('X-CSRF-Token', 'csrf-value-123');
    expect(withCsrf.status, JSON.stringify(withCsrf.body)).toBe(200);

    const deleteCookieOnly = await request(app.getHttpServer())
      .delete(`${BASE}/me/favorites/${ids.tomato}`)
      .set('X-Forwarded-For', nextIp())
      .set('Cookie', `et_at=${customer.token}`);
    expect(deleteCookieOnly.status).toBe(403);
    expect(deleteCookieOnly.body.code).toBe('CSRF_INVALID');
  });

  it('keyset pagination walks exact-once, same-millisecond saves included', async () => {
    const customer = await makeCustomer();
    const pageProduct = await insertProduct({
      key: 'pageProduct',
      nameEn: `Paged ${token}`,
      nameNe: 'पृष्ठ',
    });
    const productIds = [ids.tomato, ids.potato, ids.onion, ids.noVariant, pageProduct];
    for (const productId of productIds) {
      expect((await putFavorite(customer.token, productId)).status).toBe(200);
    }
    // Pin save times: distinct, except the last two share one instant
    // so the product-id tiebreak decides — the case a millisecond
    // cursor would skip or repeat.
    const times = new Map<string, string>([
      [ids.tomato, '2026-12-01T00:00:00.000001Z'],
      [ids.potato, '2026-12-02T00:00:00.000002Z'],
      [ids.onion, '2026-12-03T00:00:00.000003Z'],
      [ids.noVariant, '2026-12-04T00:00:00.000004Z'],
      [pageProduct, '2026-12-04T00:00:00.000004Z'],
    ]);
    for (const [productId, at] of times) {
      await helper.query(
        'UPDATE favorites SET created_at = $3 WHERE customer_id = $1 AND product_id = $2',
        [customer.id, productId, at],
      );
    }
    const expected = [...productIds].sort((a, b) => {
      const byTime = (times.get(b) as string).localeCompare(times.get(a) as string);
      return byTime !== 0 ? byTime : b.localeCompare(a);
    });

    const walked: string[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 10; page += 1) {
      const body = await listFavorites(customer.token, {
        limit: '2',
        ...(cursor === undefined ? {} : { cursor }),
      });
      walked.push(...body.items.map((item) => item.productId));
      if (body.nextCursor === null) break;
      cursor = body.nextCursor;
    }
    expect(walked).toEqual(expected);

    // Limit clamps instead of refusing; garbage cursor and unknown
    // query keys are 422.
    expect((await listFavorites(customer.token, { limit: '0' })).items).toHaveLength(1);
    expect((await listFavorites(customer.token, { limit: '1000' })).items).toHaveLength(5);
    const garbage = await call('get', `${BASE}/me/favorites?cursor=garbage!!`, customer.token);
    expect(garbage.status).toBe(422);
    const strict = await call('get', `${BASE}/me/favorites?bogus=1`, customer.token);
    expect(strict.status).toBe(422);
  });

  it('the cap refuses a new save but not a repeat; deleting frees a slot', async () => {
    const customer = await makeCustomer();
    const capName = `Cap ${token}`;
    try {
      await helper.query(
        `INSERT INTO products (store_id, name_en, name_ne, base_unit)
         SELECT $1, $2 || ' ' || g, 'क्याप', 'kg'
           FROM generate_series(1, $3) AS g`,
        [ids.main, capName, MAX_FAVORITES_PER_CUSTOMER],
      );
      await helper.query(
        `INSERT INTO favorites (customer_id, product_id)
         SELECT $1, id FROM products WHERE store_id = $2 AND name_en LIKE $3`,
        [customer.id, ids.main, `${capName} %`],
      );
      expect(await favoriteCount(customer.id)).toBe(MAX_FAVORITES_PER_CUSTOMER);

      const refused = await putFavorite(customer.token, ids.tomato);
      expect(refused.status).toBe(409);
      expect(refused.body.code).toBe('FAVORITE_LIMIT_REACHED');
      expect(refused.body.params).toEqual({ max: MAX_FAVORITES_PER_CUSTOMER });

      // A repeat save at the cap adds no row and still succeeds.
      const oneSaved = await helper.query<{ product_id: string }>(
        'SELECT product_id FROM favorites WHERE customer_id = $1 LIMIT 1',
        [customer.id],
      );
      const repeat = await putFavorite(customer.token, oneSaved[0].product_id);
      expect(repeat.status, JSON.stringify(repeat.body)).toBe(200);

      const removed = await call(
        'delete',
        `${BASE}/me/favorites/${oneSaved[0].product_id}`,
        customer.token,
      );
      expect(removed.status).toBe(204);
      expect((await putFavorite(customer.token, ids.tomato)).status).toBe(200);
    } finally {
      // Cascades the favorite rows with the fixture products.
      await helper
        .query('DELETE FROM products WHERE store_id = $1 AND name_en LIKE $2', [
          ids.main,
          `${capName} %`,
        ])
        .catch(() => undefined);
    }
  });
});
