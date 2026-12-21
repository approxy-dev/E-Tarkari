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
import { MAX_CART_LINES } from '../src/modules/cart/cart.service.js';
import { MaintenanceJobs } from '../src/modules/jobs/maintenance-jobs.js';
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
 * T4.04 acceptance over real HTTP against real PostgreSQL:
 *
 *   - no row until the first add: `GET` answers the empty envelope
 *     (`cart: null`, zero totals) and writes nothing; a missing or
 *     unapproved store with no cart is 404;
 *   - add creates/reuses the one active cart per store, re-adding a
 *     variant increments its line, PATCH sets (and `"0"` removes),
 *     DELETE item/cart answer the resulting envelope, clearing
 *     abandons and the next add mints a fresh cart;
 *   - quantity codes: `QTY_MIN_INVALID` / `QTY_MAX_INVALID` /
 *     `QTY_STEP_INVALID` (whole-only included) and `OUT_OF_STOCK`
 *     with `availableUnits`, judged on the merged quantity;
 *   - cross-store live variant 422, inactive variant/product and
 *     unapproved store 404;
 *   - `unitPriceAtAdd` snapshot survives increments and price edits;
 *     `priceChanged` flags the line and totals use current prices;
 *   - a line that stops being live stays visible at zero
 *     availability and can be resized/removed; a cart at a suspended
 *     store stays readable and clearable;
 *   - the 100-line cap refuses a new line, admits an increment;
 *   - parallel adds merge exactly; isolation and audience (anonymous
 *     401, rider/owner 403, cookie CSRF);
 *   - the stale-cart job abandons only active carts untouched 7+
 *     days, twice-run safe.
 *
 * Fixtures carry a unique token so the suite is exact on a shared
 * test database. Skips cleanly without `etarkari_test`.
 */

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

const BASE = '/api/v1';
const CODE = '123456';

interface CartItemBody {
  id: string;
  variantId: string;
  productId: string;
  productNameEn: string;
  variantNameEn: string;
  unit: string;
  quantity: string;
  unitPriceAtAdd: string;
  currentUnitPrice: string;
  priceChanged: boolean;
  lineTotal: string;
  availableUnits: string;
  inStock: boolean;
  stockSufficient: boolean;
  [key: string]: unknown;
}

interface CartBody {
  cart: { id: string; storeId: string; status: string; updatedAt: string } | null;
  storeId: string;
  items: CartItemBody[];
  subtotal: string;
  itemCount: number;
}

describeDb('cart (e2e)', () => {
  let app: INestApplication;
  let helper: TestDb;
  let tokens: TokenService;
  let storageDir: string;
  const createdUsers: string[] = [];
  const savedEnv = { ...process.env };
  let ipCounter = 0;

  const token = `cart${randomUUID().replace(/-/g, '').slice(0, 10)}`;
  const ids: Record<string, string> = {};
  let riderToken = '';
  let ownerToken = '';

  function nextIp(): string {
    ipCounter += 1;
    return `198.51.106.${(ipCounter % 250) + 1}`;
  }

  function call(method: 'get' | 'post' | 'patch' | 'delete', path: string, auth?: string) {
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

  async function getCart(auth: string, storeId: string): Promise<CartBody> {
    const res = await call('get', `${BASE}/me/cart?storeId=${storeId}`, auth);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body as CartBody;
  }

  async function addItem(auth: string, storeId: string, variantId: string, quantity: string) {
    return call('post', `${BASE}/me/cart/items`, auth).send({ storeId, variantId, quantity });
  }

  async function cartCount(customerId: string): Promise<number> {
    const rows = await helper.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM carts WHERE customer_id = $1',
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
        `Cart ${token} ${key}`,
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
    isActive?: boolean;
    stock?: string;
  }): Promise<string> {
    const rows = await helper.query<{ id: string }>(
      `INSERT INTO products (store_id, name_en, name_ne, base_unit, is_active)
       VALUES ($1, $2, $3, 'kg', $4) RETURNING id`,
      [options.storeId ?? ids.main, options.nameEn, options.nameNe, options.isActive ?? true],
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
    allowFractional?: boolean;
    qtyStep?: string;
    minOrderQty?: string;
    maxOrderQty?: string;
    isActive?: boolean;
  }): Promise<string> {
    const rows = await helper.query<{ id: string }>(
      `INSERT INTO product_variants (product_id, name_en, name_ne, unit, base_qty, price,
                                     allow_fractional, qty_step, min_order_qty, max_order_qty,
                                     is_active)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
      [
        options.productId,
        options.nameEn,
        options.nameNe,
        options.unit,
        options.baseQty,
        options.price,
        options.allowFractional ?? false,
        options.qtyStep ?? '1',
        options.minOrderQty ?? options.qtyStep ?? '1',
        options.maxOrderQty ?? null,
        options.isActive ?? true,
      ],
    );
    return rows[0].id;
  }

  beforeAll(async () => {
    helper = openTestDb();
    storageDir = await mkdtemp(path.join(tmpdir(), 'etarkari-cart-e2e-'));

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
    ids.tomatoKg = await insertVariant({
      productId: tomato,
      nameEn: 'Per kg',
      nameNe: 'प्रति केजी',
      unit: 'kg',
      baseQty: '1',
      price: '100',
      allowFractional: true,
      qtyStep: '0.25',
      minOrderQty: '0.5',
      maxOrderQty: '5',
    });
    ids.tomatoPack = await insertVariant({
      productId: tomato,
      nameEn: '500 g pack',
      nameNe: '५०० ग्राम प्याक',
      unit: 'pack',
      baseQty: '0.5',
      price: '55',
    });
    ids.tomatoInactiveVariant = await insertVariant({
      productId: tomato,
      nameEn: 'Retired pack',
      nameNe: 'पुरानो प्याक',
      unit: 'pack',
      baseQty: '0.5',
      price: '50',
      isActive: false,
    });

    const potato = await insertProduct({
      key: 'potato',
      nameEn: `Potato ${token}`,
      nameNe: 'आलु',
    });
    ids.potatoKg = await insertVariant({
      productId: potato,
      nameEn: 'Per kg',
      nameNe: 'प्रति केजी',
      unit: 'kg',
      baseQty: '1',
      price: '40',
      allowFractional: true,
      qtyStep: '0.25',
      minOrderQty: '0.5',
    });

    const onion = await insertProduct({
      key: 'onion',
      storeId: ids.other,
      nameEn: `Onion ${token}`,
      nameNe: 'प्याज',
      stock: '5',
    });
    ids.onionKg = await insertVariant({
      productId: onion,
      nameEn: 'Per kg',
      nameNe: 'प्रति केजी',
      unit: 'kg',
      baseQty: '1',
      price: '80',
      allowFractional: true,
      qtyStep: '0.25',
      minOrderQty: '0.5',
    });

    const inactive = await insertProduct({
      key: 'inactive',
      nameEn: `Inactive ${token}`,
      nameNe: 'निष्क्रिय',
      isActive: false,
      stock: '5',
    });
    ids.inactiveVariant = await insertVariant({
      productId: inactive,
      nameEn: 'Per kg',
      nameNe: 'प्रति केजी',
      unit: 'kg',
      baseQty: '1',
      price: '10',
      allowFractional: true,
      qtyStep: '0.25',
      minOrderQty: '0.5',
    });

    const suspendedProduct = await insertProduct({
      key: 'suspendedProduct',
      storeId: ids.suspended,
      nameEn: `Suspended ${token}`,
      nameNe: 'रोकिएको',
      stock: '5',
    });
    ids.suspendedVariant = await insertVariant({
      productId: suspendedProduct,
      nameEn: 'Per kg',
      nameNe: 'प्रति केजी',
      unit: 'kg',
      baseQty: '1',
      price: '10',
      allowFractional: true,
      qtyStep: '0.25',
      minOrderQty: '0.5',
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

  it('GET with no cart answers the empty envelope and writes no row', async () => {
    const customer = await makeCustomer();
    const cart = await getCart(customer.token, ids.main);
    expect(cart).toEqual({
      cart: null,
      storeId: ids.main,
      items: [],
      subtotal: '0.00',
      itemCount: 0,
    });
    expect(await cartCount(customer.id)).toBe(0);

    // Missing/unapproved store with no cart: the catalog 404.
    const missing = await call('get', `${BASE}/me/cart?storeId=${randomUUID()}`, customer.token);
    expect(missing.status).toBe(404);
    expect(missing.body.code).toBe('NOT_FOUND');
    const suspended = await call('get', `${BASE}/me/cart?storeId=${ids.suspended}`, customer.token);
    expect(suspended.status).toBe(404);

    // storeId is required and the query is strict.
    expect((await call('get', `${BASE}/me/cart`, customer.token)).status).toBe(422);
    expect(
      (await call('get', `${BASE}/me/cart?storeId=${ids.main}&extra=1`, customer.token)).status,
    ).toBe(422);
  });

  it('GET /me/carts lists every active cart with its store summary (T8.05)', async () => {
    const customer = await makeCustomer();
    const empty = await call('get', `${BASE}/me/carts`, customer.token);
    expect(empty.status, JSON.stringify(empty.body)).toBe(200);
    expect(empty.body).toEqual({ carts: [] });
    expect(await cartCount(customer.id)).toBe(0);

    await addItem(customer.token, ids.main, ids.tomatoKg, '0.5');
    await addItem(customer.token, ids.other, ids.onionKg, '1');

    const listed = await call('get', `${BASE}/me/carts`, customer.token);
    expect(listed.status, JSON.stringify(listed.body)).toBe(200);
    const carts = listed.body.carts as Array<
      CartBody & { store: { slug: string; status: string; openNow: boolean } }
    >;
    expect(carts).toHaveLength(2);
    // Most recently active first: the other store was touched last.
    expect(carts[0]?.storeId).toBe(ids.other);
    expect(carts[0]?.store.slug).toBe(`${token}-other`);
    expect(carts[0]?.store.status).toBe('approved');
    expect(carts[0]?.store.openNow).toBe(true);
    expect(carts[0]?.subtotal).toBe('80.00');
    expect(carts[1]?.storeId).toBe(ids.main);
    expect(carts[1]?.itemCount).toBe(1);

    // Clearing one store drops it from the list; the other remains.
    await call('delete', `${BASE}/me/cart?storeId=${ids.other}`, customer.token);
    const after = await call('get', `${BASE}/me/carts`, customer.token);
    expect(after.body.carts).toHaveLength(1);
    expect(after.body.carts[0].storeId).toBe(ids.main);

    // Isolation and audience.
    const stranger = await makeCustomer();
    const theirs = await call('get', `${BASE}/me/carts`, stranger.token);
    expect(theirs.body).toEqual({ carts: [] });
    expect((await call('get', `${BASE}/me/carts`)).status).toBe(401);
    expect((await call('get', `${BASE}/me/carts`, riderToken)).status).toBe(403);
    expect((await call('get', `${BASE}/me/carts`, ownerToken)).status).toBe(403);
  });

  it('add creates, re-add increments, patch/remove/clear answer the envelope', async () => {
    const customer = await makeCustomer();

    const first = await addItem(customer.token, ids.main, ids.tomatoKg, '0.5');
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    const firstCart = first.body as CartBody;
    expect(firstCart.cart).toMatchObject({ storeId: ids.main, status: 'active' });
    expect(firstCart.subtotal).toBe('50.00');
    expect(firstCart.itemCount).toBe(1);
    expect(firstCart.items[0]).toMatchObject({
      variantId: ids.tomatoKg,
      productId: ids.tomato,
      quantity: '0.500',
      unitPriceAtAdd: '100.00',
      currentUnitPrice: '100.00',
      priceChanged: false,
      lineTotal: '50.00',
      availableUnits: '10.25',
      inStock: true,
      stockSufficient: true,
    });
    const cartId = firstCart.cart!.id;
    const kgItemId = firstCart.items[0].id;

    // Increment: same cart, same line, merged quantity.
    const incremented = await addItem(customer.token, ids.main, ids.tomatoKg, '1');
    const incrementedCart = incremented.body as CartBody;
    expect(incrementedCart.cart?.id).toBe(cartId);
    expect(incrementedCart.items).toHaveLength(1);
    expect(incrementedCart.items[0].id).toBe(kgItemId);
    expect(incrementedCart.items[0].quantity).toBe('1.500');
    expect(incrementedCart.subtotal).toBe('150.00');

    // A second line; itemCount counts lines, subtotal sums line totals.
    const withPack = await addItem(customer.token, ids.main, ids.tomatoPack, '2');
    const withPackCart = withPack.body as CartBody;
    expect(withPackCart.itemCount).toBe(2);
    expect(withPackCart.subtotal).toBe('260.00');
    const packItem = withPackCart.items.find((item) => item.variantId === ids.tomatoPack)!;
    expect(packItem).toMatchObject({ quantity: '2.000', lineTotal: '110.00' });

    // GET agrees, lines in first-added order.
    const read = await getCart(customer.token, ids.main);
    expect(read.items.map((item) => item.variantId)).toEqual([ids.tomatoKg, ids.tomatoPack]);
    expect(read.subtotal).toBe('260.00');

    // PATCH sets; PATCH "0" removes.
    const patched = await call(
      'patch',
      `${BASE}/me/cart/items/${packItem.id}`,
      customer.token,
    ).send({ quantity: '1' });
    expect((patched.body as CartBody).subtotal).toBe('205.00');
    const zeroed = await call('patch', `${BASE}/me/cart/items/${kgItemId}`, customer.token).send({
      quantity: '0',
    });
    const zeroedCart = zeroed.body as CartBody;
    expect(zeroedCart.items.map((item) => item.variantId)).toEqual([ids.tomatoPack]);
    expect(zeroedCart.subtotal).toBe('55.00');

    // DELETE the last line: the active cart remains, empty.
    const emptied = await call('delete', `${BASE}/me/cart/items/${packItem.id}`, customer.token);
    const emptiedCart = emptied.body as CartBody;
    expect(emptiedCart.cart?.id).toBe(cartId);
    expect(emptiedCart.items).toEqual([]);
    expect(emptiedCart.subtotal).toBe('0.00');

    // Clear abandons; the next add mints a fresh cart.
    await addItem(customer.token, ids.main, ids.tomatoPack, '1');
    const cleared = await call('delete', `${BASE}/me/cart?storeId=${ids.main}`, customer.token);
    expect(cleared.status).toBe(200);
    expect(cleared.body).toEqual({
      cart: null,
      storeId: ids.main,
      items: [],
      subtotal: '0.00',
      itemCount: 0,
    });
    const statuses = await helper.query<{ status: string }>(
      'SELECT status FROM carts WHERE id = $1',
      [cartId],
    );
    expect(statuses[0].status).toBe('abandoned');
    // Clearing again is the same idempotent answer.
    expect(
      (await call('delete', `${BASE}/me/cart?storeId=${ids.main}`, customer.token)).status,
    ).toBe(200);
    const readded = await addItem(customer.token, ids.main, ids.tomatoPack, '1');
    expect((readded.body as CartBody).cart?.id).not.toBe(cartId);
  });

  it('quantity codes judge the merged quantity; failures create no cart', async () => {
    const customer = await makeCustomer();
    const cases: Array<[string, string, string, Record<string, string>]> = [
      // variantId, quantity, code, params subset
      [ids.tomatoKg, '0.25', 'QTY_MIN_INVALID', { minOrderQty: '0.500' }],
      [ids.tomatoKg, '0', 'QTY_MIN_INVALID', { minOrderQty: '0.500' }],
      [ids.tomatoKg, '5.25', 'QTY_MAX_INVALID', { maxOrderQty: '5.000' }],
      [ids.tomatoKg, '0.6', 'QTY_STEP_INVALID', { qtyStep: '0.250' }],
      [ids.tomatoPack, '1.5', 'QTY_STEP_INVALID', { qtyStep: '1.000' }],
      [ids.tomatoPack, '21', 'OUT_OF_STOCK', { availableUnits: '20' }],
      [ids.potatoKg, '0.5', 'OUT_OF_STOCK', { availableUnits: '0' }],
    ];
    for (const [variantId, quantity, code, params] of cases) {
      const res = await addItem(customer.token, ids.main, variantId, quantity);
      expect(res.status, `${code} ${JSON.stringify(res.body)}`).toBe(
        code === 'OUT_OF_STOCK' ? 409 : 422,
      );
      expect(res.body.code).toBe(code);
      expect(res.body.params).toMatchObject(params);
    }
    // Every failure rolled back: no cart row was left behind.
    expect(await cartCount(customer.id)).toBe(0);

    // Merged judgement: an increment below the minimum is fine when
    // the line already satisfies it; one pushing over stock is not.
    await addItem(customer.token, ids.main, ids.tomatoKg, '0.5');
    const merged = await addItem(customer.token, ids.main, ids.tomatoKg, '0.25');
    expect(merged.status, JSON.stringify(merged.body)).toBe(200);
    expect((merged.body as CartBody).items[0].quantity).toBe('0.750');
    const overStock = await addItem(customer.token, ids.main, ids.tomatoPack, '20');
    expect(overStock.status).toBe(200);
    const oneMore = await addItem(customer.token, ids.main, ids.tomatoPack, '1');
    expect(oneMore.status).toBe(409);
    expect(oneMore.body.code).toBe('OUT_OF_STOCK');
    expect(oneMore.body.params).toMatchObject({ quantity: '21.000', availableUnits: '20' });

    // A JSON number quantity is a validation error, never a float.
    const numeric = await call('post', `${BASE}/me/cart/items`, customer.token).send({
      storeId: ids.main,
      variantId: ids.tomatoKg,
      quantity: 0.5,
    });
    expect(numeric.status).toBe(422);
  });

  it('cross-store is 422; inactive variant/product and unapproved store are 404', async () => {
    const customer = await makeCustomer();

    const crossStore = await addItem(customer.token, ids.main, ids.onionKg, '0.5');
    expect(crossStore.status, JSON.stringify(crossStore.body)).toBe(422);
    expect(crossStore.body.code).toBe('VALIDATION_ERROR');
    expect(crossStore.body.params).toEqual({
      fields: [{ field: 'variantId', rule: 'variant_store_mismatch' }],
    });

    for (const [storeId, variantId] of [
      [ids.main, ids.tomatoInactiveVariant],
      [ids.main, ids.inactiveVariant],
      [ids.suspended, ids.suspendedVariant],
      [ids.main, randomUUID()],
      [randomUUID(), ids.tomatoKg],
    ] as const) {
      const res = await addItem(customer.token, storeId, variantId, '0.5');
      expect(res.status, JSON.stringify(res.body)).toBe(404);
      expect(res.body.code).toBe('NOT_FOUND');
    }
    expect(await cartCount(customer.id)).toBe(0);
  });

  it('price edits flag the line; the snapshot survives increments', async () => {
    const customer = await makeCustomer();
    await addItem(customer.token, ids.main, ids.tomatoKg, '1');
    try {
      await helper.query('UPDATE product_variants SET price = 120 WHERE id = $1', [ids.tomatoKg]);
      const cart = await getCart(customer.token, ids.main);
      expect(cart.items[0]).toMatchObject({
        unitPriceAtAdd: '100.00',
        currentUnitPrice: '120.00',
        priceChanged: true,
        lineTotal: '120.00',
      });
      expect(cart.subtotal).toBe('120.00');

      // Incrementing at the new price keeps the first-add snapshot.
      const incremented = await addItem(customer.token, ids.main, ids.tomatoKg, '0.5');
      expect((incremented.body as CartBody).items[0]).toMatchObject({
        quantity: '1.500',
        unitPriceAtAdd: '100.00',
        currentUnitPrice: '120.00',
        priceChanged: true,
        lineTotal: '180.00',
      });
    } finally {
      await helper.query('UPDATE product_variants SET price = 100 WHERE id = $1', [ids.tomatoKg]);
    }
    const restored = await getCart(customer.token, ids.main);
    expect(restored.items[0].priceChanged).toBe(false);
  });

  it('a line that stops being live stays visible and manageable', async () => {
    const customer = await makeCustomer();
    const added = await addItem(customer.token, ids.main, ids.tomatoPack, '2');
    const itemId = (added.body as CartBody).items[0].id;
    try {
      await helper.query('UPDATE product_variants SET is_active = false WHERE id = $1', [
        ids.tomatoPack,
      ]);
      const cart = await getCart(customer.token, ids.main);
      expect(cart.items[0]).toMatchObject({
        availableUnits: '0',
        inStock: false,
        stockSufficient: false,
        lineTotal: '110.00',
      });
      // Resize still works (stock check skipped for a non-live line).
      const patched = await call('patch', `${BASE}/me/cart/items/${itemId}`, customer.token).send({
        quantity: '1',
      });
      expect(patched.status, JSON.stringify(patched.body)).toBe(200);
      // But adding more of it is the admission 404.
      expect((await addItem(customer.token, ids.main, ids.tomatoPack, '1')).status).toBe(404);
    } finally {
      await helper.query('UPDATE product_variants SET is_active = true WHERE id = $1', [
        ids.tomatoPack,
      ]);
    }
  });

  it('a cart at a since-suspended store stays readable and clearable', async () => {
    const customer = await makeCustomer();
    await addItem(customer.token, ids.other, ids.onionKg, '1');
    try {
      await helper.query(`UPDATE stores SET status = 'suspended', is_open = false WHERE id = $1`, [
        ids.other,
      ]);
      const cart = await getCart(customer.token, ids.other);
      expect(cart.items).toHaveLength(1);
      expect(cart.items[0]).toMatchObject({ availableUnits: '0', inStock: false });
      expect((await addItem(customer.token, ids.other, ids.onionKg, '0.5')).status).toBe(404);
      const cleared = await call('delete', `${BASE}/me/cart?storeId=${ids.other}`, customer.token);
      expect(cleared.status).toBe(200);
      expect((cleared.body as CartBody).cart).toBeNull();
    } finally {
      await helper.query(`UPDATE stores SET status = 'approved', is_open = true WHERE id = $1`, [
        ids.other,
      ]);
    }
  });

  it('the line cap refuses a new line and admits an increment', async () => {
    const customer = await makeCustomer();
    const bulk = await insertProduct({
      key: 'bulk',
      nameEn: `Bulk ${token}`,
      nameNe: 'थोक',
      stock: '100000',
    });
    // MAX_CART_LINES variants in the cart plus one spare, bulk-inserted.
    const variants = await helper.query<{ id: string }>(
      `INSERT INTO product_variants (product_id, name_en, name_ne, unit, base_qty, price)
       SELECT $1, 'Pack ' || g, 'प्याक ' || g, 'pack', 1, 10
         FROM generate_series(1, $2::int) g
       RETURNING id`,
      [bulk, MAX_CART_LINES + 1],
    );
    const carts = await helper.query<{ id: string }>(
      'INSERT INTO carts (customer_id, store_id) VALUES ($1, $2) RETURNING id',
      [customer.id, ids.main],
    );
    const inCart = variants.slice(0, MAX_CART_LINES).map((row) => row.id);
    const spare = variants[MAX_CART_LINES].id;
    await helper.query(
      `INSERT INTO cart_items (cart_id, variant_id, quantity, unit_price_at_add)
       SELECT $1, unnest($2::uuid[]), 1, 10`,
      [carts[0].id, inCart],
    );

    const refused = await addItem(customer.token, ids.main, spare, '1');
    expect(refused.status, JSON.stringify(refused.body)).toBe(409);
    expect(refused.body.code).toBe('CART_LIMIT_REACHED');
    expect(refused.body.params).toEqual({ max: MAX_CART_LINES });

    const increment = await addItem(customer.token, ids.main, inCart[0], '1');
    expect(increment.status, JSON.stringify(increment.body)).toBe(200);
    expect((increment.body as CartBody).itemCount).toBe(MAX_CART_LINES);
  });

  it('parallel adds of one variant merge exactly into one line', async () => {
    const customer = await makeCustomer();
    const results = await Promise.all(
      Array.from({ length: 5 }, () => addItem(customer.token, ids.main, ids.tomatoPack, '1')),
    );
    for (const res of results) expect(res.status, JSON.stringify(res.body)).toBe(200);
    const cart = await getCart(customer.token, ids.main);
    expect(cart.items).toHaveLength(1);
    expect(cart.items[0].quantity).toBe('5.000');
    expect(cart.subtotal).toBe('275.00');
    expect(await cartCount(customer.id)).toBe(1);
  });

  it('isolation: another customer sees nothing and cannot touch the lines', async () => {
    const owner = await makeCustomer();
    const other = await makeCustomer();
    const added = await addItem(owner.token, ids.main, ids.tomatoPack, '1');
    const itemId = (added.body as CartBody).items[0].id;

    expect((await getCart(other.token, ids.main)).cart).toBeNull();
    const patch = await call('patch', `${BASE}/me/cart/items/${itemId}`, other.token).send({
      quantity: '2',
    });
    expect(patch.status).toBe(404);
    expect((await call('delete', `${BASE}/me/cart/items/${itemId}`, other.token)).status).toBe(404);
    await call('delete', `${BASE}/me/cart?storeId=${ids.main}`, other.token);

    const cart = await getCart(owner.token, ids.main);
    expect(cart.items).toHaveLength(1);
    expect(cart.items[0].quantity).toBe('1.000');
  });

  it('audience: anonymous 401, rider and owner 403 on every verb', async () => {
    const customer = await makeCustomer();
    const added = await addItem(customer.token, ids.main, ids.tomatoPack, '1');
    const itemId = (added.body as CartBody).items[0].id;
    const attempts: Array<['get' | 'post' | 'patch' | 'delete', string]> = [
      ['get', `${BASE}/me/cart?storeId=${ids.main}`],
      ['post', `${BASE}/me/cart/items`],
      ['patch', `${BASE}/me/cart/items/${itemId}`],
      ['delete', `${BASE}/me/cart/items/${itemId}`],
      ['delete', `${BASE}/me/cart?storeId=${ids.main}`],
    ];
    for (const [method, path] of attempts) {
      const anon = await call(method, path).send({});
      expect(anon.status, `${method} ${path} anon`).toBe(401);
      const rider = await call(method, path, riderToken).send({});
      expect(rider.status, `${method} ${path} rider`).toBe(403);
      expect(rider.body.code).toBe('FORBIDDEN');
      const owner = await call(method, path, ownerToken).send({});
      expect(owner.status, `${method} ${path} owner`).toBe(403);
    }
  });

  it('cookie-authenticated mutations need the CSRF header; bearer does not', async () => {
    const customer = await makeCustomer();
    const cookieOnly = await request(app.getHttpServer())
      .post(`${BASE}/me/cart/items`)
      .set('X-Forwarded-For', nextIp())
      .set('Cookie', `et_at=${customer.token}`)
      .send({ storeId: ids.main, variantId: ids.tomatoPack, quantity: '1' });
    expect(cookieOnly.status).toBe(403);
    expect(cookieOnly.body.code).toBe('CSRF_INVALID');

    const withCsrf = await request(app.getHttpServer())
      .post(`${BASE}/me/cart/items`)
      .set('X-Forwarded-For', nextIp())
      .set('Cookie', `et_at=${customer.token}; et_csrf=csrf-value-123`)
      .set('X-CSRF-Token', 'csrf-value-123')
      .send({ storeId: ids.main, variantId: ids.tomatoPack, quantity: '1' });
    expect(withCsrf.status, JSON.stringify(withCsrf.body)).toBe(200);

    const deleteCookieOnly = await request(app.getHttpServer())
      .delete(`${BASE}/me/cart?storeId=${ids.main}`)
      .set('X-Forwarded-For', nextIp())
      .set('Cookie', `et_at=${customer.token}`);
    expect(deleteCookieOnly.status).toBe(403);
    expect(deleteCookieOnly.body.code).toBe('CSRF_INVALID');
  });

  it('stale-cart job abandons only active carts untouched 7+ days, twice-run safe', async () => {
    const customer = await makeCustomer();
    // Inserted directly with old timestamps: the set_updated_at
    // trigger rewrites updated_at on UPDATE, so backdating a live
    // cart through the API's role is impossible by design.
    const stale = await helper.query<{ id: string }>(
      `INSERT INTO carts (customer_id, store_id, status, created_at, updated_at)
       VALUES ($1, $2, 'active', now() - interval '9 days', now() - interval '8 days')
       RETURNING id`,
      [customer.id, ids.main],
    );
    const fresh = await helper.query<{ id: string }>(
      `INSERT INTO carts (customer_id, store_id, status, created_at, updated_at)
       VALUES ($1, $2, 'active', now() - interval '9 days', now() - interval '6 days')
       RETURNING id`,
      [customer.id, ids.other],
    );
    const converted = await helper.query<{ id: string }>(
      `INSERT INTO carts (customer_id, store_id, status, created_at, updated_at)
       VALUES ($1, $2, 'converted', now() - interval '30 days', now() - interval '30 days')
       RETURNING id`,
      [customer.id, ids.suspended],
    );

    const jobs = app.get(MaintenanceJobs);
    const first = await jobs.abandonStaleCarts(Date.now());
    expect(first.rowsAffected).toBeGreaterThanOrEqual(1);
    const statuses = async () =>
      helper.query<{ id: string; status: string }>(
        'SELECT id, status FROM carts WHERE id = ANY($1::uuid[])',
        [[stale[0].id, fresh[0].id, converted[0].id]],
      );
    const byId = new Map((await statuses()).map((row) => [row.id, row.status]));
    expect(byId.get(stale[0].id)).toBe('abandoned');
    expect(byId.get(fresh[0].id)).toBe('active');
    expect(byId.get(converted[0].id)).toBe('converted');

    // Second run: our rows are unchanged (the job is idempotent).
    await jobs.abandonStaleCarts(Date.now());
    const again = new Map((await statuses()).map((row) => [row.id, row.status]));
    expect(again.get(stale[0].id)).toBe('abandoned');
    expect(again.get(fresh[0].id)).toBe('active');
    expect(again.get(converted[0].id)).toBe('converted');

    // The abandoned cart no longer answers; a fresh add mints anew.
    expect((await getCart(customer.token, ids.main)).cart).toBeNull();
    const readded = await addItem(customer.token, ids.main, ids.tomatoPack, '1');
    expect(readded.status, JSON.stringify(readded.body)).toBe(200);
    expect((readded.body as CartBody).cart?.id).not.toBe(stale[0].id);
  });
});
