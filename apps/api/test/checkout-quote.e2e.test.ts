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
 * T4.05 acceptance over real HTTP against real PostgreSQL:
 *
 *   - the itemised quote (cart or items, address or coordinates)
 *     in placement arithmetic, writing nothing;
 *   - advisory verdicts for every rejection placement would make:
 *     `STORE_CLOSED` (now and at `scheduledFor`), `OUT_OF_RANGE`,
 *     `DELIVERY_UNAVAILABLE` (no fee tier), `MIN_ORDER_NOT_MET`,
 *     line `ITEM_UNAVAILABLE` / `OUT_OF_STOCK` / `QTY_*`, and the
 *     coupon codes (`COUPON_INVALID` generic, `COUPON_EXPIRED`,
 *     `COUPON_LIMIT_REACHED`, `COUPON_FIRST_ORDER_ONLY`,
 *     `COUPON_MIN_ORDER_NOT_MET`, `COUPON_NOT_APPLICABLE`);
 *   - hard errors only for incoherence: missing/unapproved store,
 *     foreign cart/address, missing variant (404), cross-store
 *     variant/cart, empty cart, XOR shape (422);
 *   - discount computation: percentage cap, targeted eligible
 *     subtotal (product and category-ancestor), fixed clamp,
 *     free delivery, threshold stacking (G10), auto-apply best
 *     offer vs a supplied code;
 *   - **quote total == placed total**: placement (T4.07) is not
 *     built yet, so the property inserts orders/order_items/
 *     offer_redemptions directly in one transaction exactly as
 *     placement will, letting the DB derive fee/subtotal/total,
 *     and compares every money field with the quote.
 *
 * Fixtures carry a unique token so the suite is exact on a shared
 * test database. Platform auto-applied offers created here are
 * deactivated afterwards: they would otherwise discount every
 * later suite's no-code quote. Skips cleanly without
 * `etarkari_test`.
 */

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

const BASE = '/api/v1';
const CODE = '123456';
const POINT = { latitude: 28.687, longitude: 80.589 };

interface QuoteLineBody {
  variantId: string;
  quantity: string;
  unitPrice: string;
  lineTotal: string;
  availableUnits: string;
  available: boolean;
  stockSufficient: boolean;
  issues: string[];
  [key: string]: unknown;
}

interface QuoteBody {
  storeId: string;
  cartId: string | null;
  addressId: string | null;
  lines: QuoteLineBody[];
  subtotal: string;
  discount: string;
  deliveryFee: string | null;
  deliveryDiscount: string;
  taxTotal: string;
  packagingFee: string;
  total: string | null;
  minOrderAmount: string | null;
  minOrderMet: boolean;
  serviceable: boolean;
  reason: string | null;
  storeOpen: boolean;
  distanceM: number | null;
  feeSource: string | null;
  freeDeliveryAbove: string | null;
  offer: {
    applied: boolean;
    offerId: string | null;
    code: string | null;
    titleEn: string | null;
    discount: string;
    deliveryDiscount: string;
    eligibleSubtotal: string | null;
    minOrderAmount: string | null;
    rejectionCode: string | null;
  } | null;
  verdicts: string[];
  placeable: boolean;
}

describeDb('checkout quote (e2e)', () => {
  let app: INestApplication;
  let helper: TestDb;
  let tokens: TokenService;
  let storageDir: string;
  const createdUsers: string[] = [];
  const platformAutoOfferIds: string[] = [];
  const savedEnv = { ...process.env };
  let ipCounter = 0;

  const token = `quote${randomUUID().replace(/-/g, '').slice(0, 10)}`;
  const ids: Record<string, string> = {};
  let riderToken = '';
  let ownerToken = '';

  function nextIp(): string {
    ipCounter += 1;
    return `198.51.107.${(ipCounter % 250) + 1}`;
  }

  function call(method: 'get' | 'post' | 'delete', path: string, auth?: string) {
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

  async function quote(auth: string, body: Record<string, unknown>) {
    return call('post', `${BASE}/me/checkout/quote`, auth).send(body);
  }

  async function quoteOk(auth: string, body: Record<string, unknown>): Promise<QuoteBody> {
    const res = await quote(auth, body);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body as QuoteBody;
  }

  /** The default selection: 2 kg tomato + 1 kg potato at the main store = Rs 240. */
  function itemsBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      storeId: ids.main,
      items: [
        { variantId: ids.tomatoKg, quantity: '2' },
        { variantId: ids.potatoKg, quantity: '1' },
      ],
      ...POINT,
      ...overrides,
    };
  }

  async function insertStore(
    key: string,
    options: {
      status?: string;
      isOpen?: boolean;
      minOrder?: string;
      freeAbove?: string | null;
      tiers?: boolean;
    } = {},
  ): Promise<string> {
    const status = options.status ?? 'approved';
    const rows = await helper.query<{ id: string }>(
      `INSERT INTO stores (owner_id, name_en, name_ne, slug, phone, address_text,
                           location, status, is_open, min_order_amount,
                           free_delivery_above, max_delivery_distance_m)
       VALUES ($1, $2, 'तरकारी पसल', $3, $4, 'Main Road, Kathmandu',
               ST_SetSRID(ST_MakePoint(80.589, 28.687), 4326)::geography,
               $5, $6, $7, $8, 5000)
       RETURNING id`,
      [
        ids.owner,
        `Quote ${token} ${key}`,
        `${token}-${key}`,
        uniquePhone(),
        status,
        options.isOpen ?? status === 'approved',
        options.minOrder ?? '200',
        options.freeAbove ?? null,
      ],
    );
    const id = rows[0].id;
    ids[key] = id;
    if (options.tiers ?? true) {
      await helper.query(
        `INSERT INTO delivery_fee_tiers (store_id, up_to_distance_m, fee)
         VALUES ($1, 3000, 50), ($1, 6000, 80)`,
        [id],
      );
    }
    return id;
  }

  async function insertCategory(key: string, parentId: string | null): Promise<string> {
    const rows = await helper.query<{ id: string }>(
      `INSERT INTO categories (parent_id, name_en, name_ne, slug, is_active)
       VALUES ($1, $2, 'तरकारी', $3, true) RETURNING id`,
      [parentId, `Quote ${token} ${key}`, `${token}-${key}`],
    );
    ids[key] = rows[0].id;
    return rows[0].id;
  }

  async function insertProduct(options: {
    key: string;
    storeId?: string;
    categoryId?: string | null;
    nameEn: string;
    stock?: string;
  }): Promise<string> {
    const rows = await helper.query<{ id: string }>(
      `INSERT INTO products (store_id, category_id, name_en, name_ne, base_unit, is_active)
       VALUES ($1, $2, $3, 'तरकारी', 'kg', true) RETURNING id`,
      [options.storeId ?? ids.main, options.categoryId ?? null, options.nameEn],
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
    price: string;
    nameEn?: string;
    isActive?: boolean;
    maxOrderQty?: string;
  }): Promise<string> {
    const rows = await helper.query<{ id: string }>(
      `INSERT INTO product_variants (product_id, name_en, name_ne, unit, base_qty, price,
                                     allow_fractional, qty_step, min_order_qty,
                                     max_order_qty, is_active)
       VALUES ($1, $5, 'प्रति केजी', 'kg', 1, $2, true, 0.25, 0.5, $3, $4)
       RETURNING id`,
      [
        options.productId,
        options.price,
        options.maxOrderQty ?? null,
        options.isActive ?? true,
        options.nameEn ?? 'Per kg',
      ],
    );
    return rows[0].id;
  }

  /**
   * Inserts an offer the way T4.06 will leave it (the catalog
   * pattern): owner store offers start pending and are approved
   * by the admin update; platform offers are admin-created.
   */
  async function insertOffer(options: {
    scope?: 'store' | 'platform';
    storeId?: string;
    code: string | null;
    discountType: string;
    discountValue: string;
    maxDiscountAmount?: string;
    minOrderAmount?: string;
    appliesTo?: string;
    firstOrderOnly?: boolean;
    startsInHours?: number;
    endsInHours?: number;
    usageLimitTotal?: number;
    usageLimitPerUser?: number | null;
    usedCount?: number;
    isActive?: boolean;
    approval?: 'approved' | 'pending' | 'rejected';
    targetCategoryId?: string;
    targetProductId?: string;
  }): Promise<string> {
    const scope = options.scope ?? 'store';
    const rows = await helper.query<{ id: string }>(
      `INSERT INTO offers (scope, store_id, created_by, code, title_en, title_ne,
                           discount_type, discount_value, max_discount_amount,
                           min_order_amount, applies_to, first_order_only,
                           starts_at, ends_at, usage_limit_total,
                           usage_limit_per_user, used_count,
                           is_active, approval, approved_by)
       VALUES ($1, $2, $3, $4, $5, 'छुट', $6, $7, $8, $9, $10, $11,
               now() + ($12 || ' hours')::interval,
               now() + ($13 || ' hours')::interval,
               $14, $15, $16, $17, $18, $19)
       RETURNING id`,
      [
        scope,
        scope === 'store' ? (options.storeId ?? ids.main) : null,
        scope === 'platform' ? ids.admin : ids.owner,
        options.code,
        `Offer ${options.code ?? token}`,
        options.discountType,
        options.discountValue,
        options.maxDiscountAmount ?? null,
        options.minOrderAmount ?? '0',
        options.appliesTo ?? 'all_products',
        options.firstOrderOnly ?? false,
        String(options.startsInHours ?? -1),
        String(options.endsInHours ?? 24),
        options.usageLimitTotal ?? null,
        options.usageLimitPerUser === undefined ? 1 : options.usageLimitPerUser,
        options.usedCount ?? 0,
        options.isActive ?? true,
        scope === 'platform' ? 'approved' : 'pending',
        scope === 'platform' ? ids.admin : null,
      ],
    );
    const id = rows[0].id;
    const approval = options.approval ?? 'approved';
    if (scope === 'store' && approval !== 'pending') {
      await helper.query('UPDATE offers SET approval = $2, approved_by = $3 WHERE id = $1', [
        id,
        approval,
        ids.admin,
      ]);
    }
    if (options.targetCategoryId !== undefined) {
      await helper.query('INSERT INTO offer_targets (offer_id, category_id) VALUES ($1, $2)', [
        id,
        options.targetCategoryId,
      ]);
    }
    if (options.targetProductId !== undefined) {
      await helper.query('INSERT INTO offer_targets (offer_id, product_id) VALUES ($1, $2)', [
        id,
        options.targetProductId,
      ]);
    }
    if (scope === 'platform' && options.code === null) platformAutoOfferIds.push(id);
    return id;
  }

  async function insertAddress(customerId: string): Promise<string> {
    const rows = await helper.query<{ id: string }>(
      `INSERT INTO addresses (user_id, label, recipient_name, recipient_phone,
                              address_text, location)
       VALUES ($1, 'Home', 'Test User', $2, 'Main Road, Kathmandu',
               ST_SetSRID(ST_MakePoint(80.589, 28.687), 4326)::geography)
       RETURNING id`,
      [customerId, uniquePhone()],
    );
    return rows[0].id;
  }

  /**
   * Places an order the way T4.07 will — one transaction, order
   * row with the quote's discount fields, multi-row items (the DB
   * fills snapshots and reserves), redemption when an offer
   * applied — and returns the DB-derived money. This is the
   * quote==placed property's other side until placement exists.
   */
  async function placeFromQuote(
    customerId: string,
    quoted: QuoteBody,
    items: Array<{ variantId: string; quantity: string }>,
  ): Promise<Record<string, string>> {
    const offerId = quoted.offer?.applied ? quoted.offer.offerId : null;
    const redemptionAmount = quoted.offer?.applied
      ? (Number(quoted.offer.discount) + Number(quoted.offer.deliveryDiscount)).toFixed(2)
      : null;
    const orderId = await helper.tx(customerId, async (client) => {
      const order = await client.query<{ id: string }>(
        `INSERT INTO orders (store_id, customer_id, recipient_name, recipient_phone,
                             delivery_address_text, delivery_location,
                             offer_id, discount_total, delivery_discount)
         VALUES ($1, $2, 'Test User', $3, 'Main Road, Kathmandu',
                 ST_SetSRID(ST_MakePoint(80.589, 28.687), 4326)::geography,
                 $4, $5, $6)
         RETURNING id`,
        [
          quoted.storeId,
          customerId,
          uniquePhone(),
          offerId,
          quoted.discount,
          quoted.deliveryDiscount,
        ],
      );
      const id = order.rows[0].id;
      const values = items
        .map((_, index) => `($1, $${index * 2 + 2}, $${index * 2 + 3})`)
        .join(', ');
      await client.query(
        `INSERT INTO order_items (order_id, variant_id, quantity) VALUES ${values}`,
        [id, ...items.flatMap((item) => [item.variantId, item.quantity])],
      );
      if (offerId !== null) {
        await client.query(
          `INSERT INTO offer_redemptions (offer_id, customer_id, order_id, discount_amount)
           VALUES ($1, $2, $3, $4)`,
          [offerId, customerId, id, redemptionAmount],
        );
      }
      return id;
    });
    const rows = await helper.query<Record<string, string>>(
      `SELECT subtotal::text, discount_total::text, delivery_fee::text,
              delivery_discount::text, tax_total::text, packaging_fee::text,
              total::text
         FROM orders WHERE id = $1`,
      [orderId],
    );
    return rows[0];
  }

  function expectPlacedEqualsQuote(placed: Record<string, string>, quoted: QuoteBody) {
    expect(placed.subtotal).toBe(quoted.subtotal);
    expect(placed.discount_total).toBe(quoted.discount);
    expect(placed.delivery_fee).toBe(quoted.deliveryFee);
    expect(placed.delivery_discount).toBe(quoted.deliveryDiscount);
    expect(placed.tax_total).toBe(quoted.taxTotal);
    expect(placed.packaging_fee).toBe(quoted.packagingFee);
    expect(placed.total).toBe(quoted.total);
  }

  beforeAll(async () => {
    helper = openTestDb();
    storageDir = await mkdtemp(path.join(tmpdir(), 'etarkari-checkout-e2e-'));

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

    ids.admin = await insertUser(helper, { role: 'admin', phone: uniquePhone() });
    ids.owner = await insertUser(helper, { role: 'store_owner', phone: uniquePhone() });
    const riderId = await insertUser(helper, { role: 'rider', phone: uniquePhone() });
    createdUsers.push(ids.admin, ids.owner, riderId);
    ownerToken = (
      await tokens.sign({ userId: ids.owner, role: 'store_owner', sessionId: randomUUID() })
    ).token;
    riderToken = (await tokens.sign({ userId: riderId, role: 'rider', sessionId: randomUUID() }))
      .token;

    await insertStore('main');
    await insertStore('other');
    await insertStore('suspended', { status: 'suspended' });
    await insertStore('closed', { isOpen: false });
    await insertStore('noTier', { tiers: false });
    await insertStore('freeAbove', { freeAbove: '200' });
    await insertStore('zone');
    await insertStore('hoursOpen');
    await insertStore('hoursClosed');

    // A zone covering the point: fee Rs 30 (beats the Rs 50 tier),
    // minimum raised to Rs 300.
    await helper.query(
      `INSERT INTO delivery_zones (store_id, name, area, fee, min_order_amount, is_active)
       VALUES ($1, 'Central',
               ST_GeomFromText('POLYGON((80.58 28.68, 80.60 28.68, 80.60 28.70, 80.58 28.70, 80.58 28.68))', 4326)::geography,
               30, 300, true)`,
      [ids.zone],
    );
    // Hours stores: one open all day, one only 00:00–00:01, every
    // day — scheduled verdicts then do not depend on the clock.
    for (let day = 0; day <= 6; day += 1) {
      await helper.query(
        `INSERT INTO store_hours (store_id, day_of_week, open_time, close_time)
         VALUES ($1, $2, '00:00', '23:59'), ($3, $2, '00:00', '00:01')`,
        [ids.hoursOpen, day, ids.hoursClosed],
      );
    }

    const veg = await insertCategory('veg', null);
    const leafy = await insertCategory('leafy', veg);

    const tomato = await insertProduct({
      key: 'tomato',
      categoryId: leafy,
      nameEn: `Tomato ${token}`,
      stock: '1000',
    });
    ids.tomatoKg = await insertVariant({ productId: tomato, price: '100' });
    ids.tomatoInactive = await insertVariant({
      productId: tomato,
      nameEn: 'Retired kg',
      price: '90',
      isActive: false,
    });

    const potato = await insertProduct({
      key: 'potato',
      nameEn: `Potato ${token}`,
      stock: '1000',
    });
    ids.potatoKg = await insertVariant({ productId: potato, price: '40' });

    // Rounding product: Rs 99.99/kg, and a low-stock product.
    const premium = await insertProduct({
      key: 'premium',
      nameEn: `Premium ${token}`,
      stock: '1000',
    });
    ids.premiumKg = await insertVariant({ productId: premium, price: '99.99' });
    const scarce = await insertProduct({
      key: 'scarce',
      nameEn: `Scarce ${token}`,
      stock: '1',
    });
    ids.scarceKg = await insertVariant({ productId: scarce, price: '100' });

    // The same basket at the free-above, zone and hours stores.
    for (const key of ['freeAbove', 'zone', 'hoursOpen', 'hoursClosed', 'closed', 'noTier']) {
      const product = await insertProduct({
        key: `${key}Tomato`,
        storeId: ids[key],
        nameEn: `Tomato ${token} ${key}`,
        stock: '1000',
      });
      ids[`${key}TomatoKg`] = await insertVariant({ productId: product, price: '100' });
    }
    const onion = await insertProduct({
      key: 'onion',
      storeId: ids.other,
      nameEn: `Onion ${token}`,
      stock: '100',
    });
    ids.onionKg = await insertVariant({ productId: onion, price: '80' });
  });

  afterAll(async () => {
    if (helper !== undefined && platformAutoOfferIds.length > 0) {
      await helper.query('UPDATE offers SET is_active = false WHERE id = ANY($1::uuid[])', [
        platformAutoOfferIds,
      ]);
    }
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

  it('quotes items at coordinates itemised, placeable, writing nothing', async () => {
    const customer = await makeCustomer();
    const quoted = await quoteOk(customer.token, itemsBody());
    expect(quoted.subtotal).toBe('240.00');
    expect(quoted.discount).toBe('0.00');
    expect(quoted.deliveryFee).toBe('50.00');
    expect(quoted.deliveryDiscount).toBe('0.00');
    expect(quoted.taxTotal).toBe('0.00');
    expect(quoted.packagingFee).toBe('0.00');
    expect(quoted.total).toBe('290.00');
    expect(quoted.minOrderAmount).toBe('200.00');
    expect(quoted.minOrderMet).toBe(true);
    expect(quoted.serviceable).toBe(true);
    expect(quoted.storeOpen).toBe(true);
    expect(quoted.reason).toBeNull();
    expect(quoted.feeSource).toBe('tier');
    expect(quoted.offer).toBeNull();
    expect(quoted.verdicts).toEqual([]);
    expect(quoted.placeable).toBe(true);
    expect(quoted.lines.map((line) => line.lineTotal)).toEqual(['200.00', '40.00']);

    // Nothing written: no order, no cart, no redemption.
    for (const table of ['orders', 'carts', 'offer_redemptions']) {
      const column = table === 'orders' || table === 'carts' ? 'customer_id' : 'customer_id';
      const rows = await helper.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM ${table} WHERE ${column} = $1`,
        [customer.id],
      );
      expect(Number(rows[0].count), table).toBe(0);
    }

    // The same basket at a saved address quotes identically.
    const addressId = await insertAddress(customer.id);
    const byAddress = await quoteOk(customer.token, {
      storeId: ids.main,
      items: [
        { variantId: ids.tomatoKg, quantity: '2' },
        { variantId: ids.potatoKg, quantity: '1' },
      ],
      addressId,
    });
    expect(byAddress.total).toBe('290.00');
    expect(byAddress.addressId).toBe(addressId);
  });

  it('quotes the caller’s cart; foreign/abandoned 404, mismatch/empty 422', async () => {
    const customer = await makeCustomer();
    const stranger = await makeCustomer();
    const add = await call('post', `${BASE}/me/cart/items`, customer.token).send({
      storeId: ids.main,
      variantId: ids.tomatoKg,
      quantity: '2',
    });
    expect(add.status, JSON.stringify(add.body)).toBe(200);
    const cartId = (add.body as { cart: { id: string } }).cart.id;
    const addressId = await insertAddress(customer.id);

    const quoted = await quoteOk(customer.token, {
      storeId: ids.main,
      cartId,
      addressId,
    });
    expect(quoted.cartId).toBe(cartId);
    expect(quoted.subtotal).toBe('200.00');
    expect(quoted.total).toBe('250.00');
    expect(quoted.verdicts).toEqual([]);

    // Another customer's cart and address are the ownership 404.
    const foreignCart = await quote(stranger.token, {
      storeId: ids.main,
      cartId,
      ...POINT,
    });
    expect(foreignCart.status).toBe(404);
    const foreignAddress = await quote(stranger.token, {
      storeId: ids.main,
      items: [{ variantId: ids.tomatoKg, quantity: '2' }],
      addressId,
    });
    expect(foreignAddress.status).toBe(404);

    // The cart named against another store is a 422 mismatch.
    const mismatch = await quote(customer.token, {
      storeId: ids.other,
      cartId,
      ...POINT,
    });
    expect(mismatch.status).toBe(422);
    expect(mismatch.body.params.fields).toContainEqual({
      field: 'cartId',
      rule: 'cart_store_mismatch',
    });

    // Clearing abandons the cart; quoting it is then the 404.
    const cleared = await call('delete', `${BASE}/me/cart?storeId=${ids.main}`, customer.token);
    expect(cleared.status).toBe(200);
    const abandoned = await quote(customer.token, {
      storeId: ids.main,
      cartId,
      ...POINT,
    });
    expect(abandoned.status).toBe(404);

    // An active but empty cart has nothing to itemise.
    const emptyRows = await helper.query<{ id: string }>(
      `INSERT INTO carts (customer_id, store_id) VALUES ($1, $2) RETURNING id`,
      [customer.id, ids.main],
    );
    const empty = await quote(customer.token, {
      storeId: ids.main,
      cartId: emptyRows[0].id,
      ...POINT,
    });
    expect(empty.status).toBe(422);
    expect(empty.body.params.fields).toContainEqual({
      field: 'cartId',
      rule: 'cart_empty',
    });
  });

  it('hard errors: shape, store, variant, audience, CSRF', async () => {
    const customer = await makeCustomer();

    // XOR shape and duplicates are 422 field errors.
    for (const body of [
      { storeId: ids.main, ...POINT },
      {
        storeId: ids.main,
        cartId: randomUUID(),
        items: [{ variantId: ids.tomatoKg, quantity: '1' }],
        ...POINT,
      },
      { storeId: ids.main, items: [{ variantId: ids.tomatoKg, quantity: '1' }] },
      {
        storeId: ids.main,
        items: [
          { variantId: ids.tomatoKg, quantity: '1' },
          { variantId: ids.tomatoKg, quantity: '1' },
        ],
        ...POINT,
      },
      { ...itemsBody(), scheduledFor: new Date(Date.now() - 3600_000).toISOString() },
    ]) {
      const res = await quote(customer.token, body);
      expect(res.status, JSON.stringify(body)).toBe(422);
      expect(res.body.code).toBe('VALIDATION_ERROR');
    }

    // Missing/unapproved store and missing variant are 404.
    expect((await quote(customer.token, itemsBody({ storeId: randomUUID() }))).status).toBe(404);
    expect((await quote(customer.token, itemsBody({ storeId: ids.suspended }))).status).toBe(404);
    const missingVariant = await quote(
      customer.token,
      itemsBody({ items: [{ variantId: randomUUID(), quantity: '1' }] }),
    );
    expect(missingVariant.status).toBe(404);

    // A live variant of another store is the 422 mismatch.
    const crossStore = await quote(
      customer.token,
      itemsBody({ items: [{ variantId: ids.onionKg, quantity: '3' }] }),
    );
    expect(crossStore.status).toBe(422);
    expect(crossStore.body.params.fields).toContainEqual({
      field: 'items',
      rule: 'variant_store_mismatch',
    });

    // Audience: anonymous 401, rider/owner 403.
    expect((await call('post', `${BASE}/me/checkout/quote`).send(itemsBody())).status).toBe(401);
    expect((await quote(riderToken, itemsBody())).status).toBe(403);
    expect((await quote(ownerToken, itemsBody())).status).toBe(403);

    // Cookie-authenticated callers need the CSRF header.
    const cookieOnly = await request(app.getHttpServer())
      .post(`${BASE}/me/checkout/quote`)
      .set('X-Forwarded-For', nextIp())
      .set('Cookie', `et_at=${customer.token}`)
      .send(itemsBody());
    expect(cookieOnly.status).toBe(403);
    expect(cookieOnly.body.code).toBe('CSRF_INVALID');
    const withCsrf = await request(app.getHttpServer())
      .post(`${BASE}/me/checkout/quote`)
      .set('X-Forwarded-For', nextIp())
      .set('Cookie', `et_at=${customer.token}; et_csrf=csrf-value-123`)
      .set('X-CSRF-Token', 'csrf-value-123')
      .send(itemsBody());
    expect(withCsrf.status, JSON.stringify(withCsrf.body)).toBe(200);
  });

  it('geography, minimum and closed verdicts still itemise totals', async () => {
    const customer = await makeCustomer();

    // ~11 km north: beyond the 5 km radius, unpriced.
    const far = await quoteOk(customer.token, itemsBody({ latitude: 28.787, longitude: 80.589 }));
    expect(far.serviceable).toBe(false);
    expect(far.reason).toBe('out_of_range');
    expect(far.deliveryFee).toBeNull();
    expect(far.minOrderAmount).toBeNull();
    expect(far.total).toBeNull();
    expect(far.subtotal).toBe('240.00');
    expect(far.verdicts).toEqual(['OUT_OF_RANGE']);

    // A store with no fee tiers cannot price the point.
    const noTier = await quoteOk(customer.token, {
      storeId: ids.noTier,
      items: [{ variantId: ids.noTierTomatoKg, quantity: '3' }],
      ...POINT,
    });
    expect(noTier.reason).toBe('no_fee_tier');
    expect(noTier.total).toBeNull();
    expect(noTier.verdicts).toEqual(['DELIVERY_UNAVAILABLE']);

    // Below the Rs 200 minimum: totals itemised, verdict named.
    const belowMin = await quoteOk(
      customer.token,
      itemsBody({ items: [{ variantId: ids.tomatoKg, quantity: '0.5' }] }),
    );
    expect(belowMin.minOrderMet).toBe(false);
    expect(belowMin.total).toBe('100.00');
    expect(belowMin.verdicts).toEqual(['MIN_ORDER_NOT_MET']);

    // Closed but priced: fee and total travel, STORE_CLOSED named.
    const closed = await quoteOk(customer.token, {
      storeId: ids.closed,
      items: [{ variantId: ids.closedTomatoKg, quantity: '3' }],
      ...POINT,
    });
    expect(closed.storeOpen).toBe(false);
    expect(closed.reason).toBe('store_closed');
    expect(closed.deliveryFee).toBe('50.00');
    expect(closed.total).toBe('350.00');
    expect(closed.verdicts).toEqual(['STORE_CLOSED']);

    // The zone prices the point and raises the minimum.
    const zoned = await quoteOk(customer.token, {
      storeId: ids.zone,
      items: [{ variantId: ids.zoneTomatoKg, quantity: '3' }],
      ...POINT,
    });
    expect(zoned.feeSource).toBe('zone');
    expect(zoned.deliveryFee).toBe('30.00');
    expect(zoned.minOrderAmount).toBe('300.00');
    expect(zoned.total).toBe('330.00');
    expect(zoned.verdicts).toEqual([]);
  });

  it('scheduledFor judges store hours at that time', async () => {
    const customer = await makeCustomer();
    // Tomorrow 12:00 in Kathmandu, whatever today is.
    const tomorrow = new Date(Date.now() + 24 * 3600_000);
    const datePart = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kathmandu',
    }).format(tomorrow);
    const scheduledFor = `${datePart}T12:00:00+05:45`;

    const open = await quoteOk(customer.token, {
      storeId: ids.hoursOpen,
      items: [{ variantId: ids.hoursOpenTomatoKg, quantity: '3' }],
      ...POINT,
      scheduledFor,
    });
    expect(open.storeOpen).toBe(true);
    expect(open.verdicts).toEqual([]);

    const closed = await quoteOk(customer.token, {
      storeId: ids.hoursClosed,
      items: [{ variantId: ids.hoursClosedTomatoKg, quantity: '3' }],
      ...POINT,
      scheduledFor,
    });
    expect(closed.storeOpen).toBe(false);
    expect(closed.verdicts).toEqual(['STORE_CLOSED']);
    expect(closed.total).toBe('350.00');
  });

  it('line issues: unavailable, short stock, quantity rules', async () => {
    const customer = await makeCustomer();

    const unavailable = await quoteOk(
      customer.token,
      itemsBody({
        items: [
          { variantId: ids.tomatoInactive, quantity: '3' },
          { variantId: ids.potatoKg, quantity: '1' },
        ],
      }),
    );
    expect(unavailable.lines[0].available).toBe(false);
    expect(unavailable.lines[0].availableUnits).toBe('0');
    expect(unavailable.lines[0].issues).toEqual(['ITEM_UNAVAILABLE']);
    expect(unavailable.verdicts).toEqual(['ITEM_UNAVAILABLE']);

    const short = await quoteOk(
      customer.token,
      itemsBody({ items: [{ variantId: ids.scarceKg, quantity: '3' }] }),
    );
    expect(short.lines[0].stockSufficient).toBe(false);
    expect(short.lines[0].issues).toEqual(['OUT_OF_STOCK']);
    expect(short.verdicts).toEqual(['OUT_OF_STOCK']);

    const belowMinQty = await quoteOk(
      customer.token,
      itemsBody({
        items: [
          { variantId: ids.tomatoKg, quantity: '0.25' },
          { variantId: ids.potatoKg, quantity: '5' },
        ],
      }),
    );
    expect(belowMinQty.lines[0].issues).toEqual(['QTY_MIN_INVALID']);
    expect(belowMinQty.verdicts).toContain('QTY_MIN_INVALID');

    const offStep = await quoteOk(
      customer.token,
      itemsBody({
        items: [
          { variantId: ids.tomatoKg, quantity: '2.1' },
          { variantId: ids.potatoKg, quantity: '1' },
        ],
      }),
    );
    expect(offStep.lines[0].issues).toEqual(['QTY_STEP_INVALID']);
  });

  it('percentage code with cap, case-insensitive, usage not consumed', async () => {
    const customer = await makeCustomer();
    const code = `${token}cap`.toUpperCase();
    const offerId = await insertOffer({
      code,
      discountType: 'percentage',
      discountValue: '20',
      maxDiscountAmount: '30',
    });
    const quoted = await quoteOk(customer.token, itemsBody({ offerCode: code.toLowerCase() }));
    // 20% of Rs 240 is Rs 48, capped at Rs 30.
    expect(quoted.discount).toBe('30.00');
    expect(quoted.total).toBe('260.00');
    expect(quoted.offer).toMatchObject({
      applied: true,
      offerId,
      code,
      eligibleSubtotal: '240.00',
      rejectionCode: null,
    });
    expect(quoted.verdicts).toEqual([]);

    const rows = await helper.query<{ used_count: number }>(
      'SELECT used_count FROM offers WHERE id = $1',
      [offerId],
    );
    expect(rows[0].used_count).toBe(0);
  });

  it('targeted offers discount only eligible lines (G9)', async () => {
    const customer = await makeCustomer();

    // Category-ancestor target: veg covers the leafy tomato, not
    // the uncategorized potato. 20% of Rs 200, not of Rs 240.
    const vegCode = `${token}veg`.toUpperCase();
    await insertOffer({
      code: vegCode,
      discountType: 'percentage',
      discountValue: '20',
      appliesTo: 'categories',
      targetCategoryId: ids.veg,
    });
    const veg = await quoteOk(customer.token, itemsBody({ offerCode: vegCode }));
    expect(veg.offer?.eligibleSubtotal).toBe('200.00');
    expect(veg.discount).toBe('40.00');
    expect(veg.total).toBe('250.00');

    // Product target, fixed clamped to the eligible line: Rs 100
    // off a Rs 40 potato line is Rs 40, not Rs 100 off the basket.
    const potatoCode = `${token}pot`.toUpperCase();
    await insertOffer({
      code: potatoCode,
      discountType: 'fixed_amount',
      discountValue: '100',
      appliesTo: 'products',
      targetProductId: ids.potato,
    });
    const potato = await quoteOk(customer.token, itemsBody({ offerCode: potatoCode }));
    expect(potato.offer?.eligibleSubtotal).toBe('40.00');
    expect(potato.discount).toBe('40.00');
    expect(potato.total).toBe('250.00');

    // A targeted code with no eligible line in the basket.
    const none = await quoteOk(
      customer.token,
      itemsBody({
        items: [{ variantId: ids.potatoKg, quantity: '6' }],
        offerCode: vegCode,
      }),
    );
    expect(none.offer?.applied).toBe(false);
    expect(none.offer?.rejectionCode).toBe('COUPON_NOT_APPLICABLE');
    expect(none.discount).toBe('0.00');
    expect(none.verdicts).toEqual(['COUPON_NOT_APPLICABLE']);
  });

  it('coupon rejections: generic, expired, limits, minimum', async () => {
    const customer = await makeCustomer();

    // Unknown code: generic, echoing only what was typed.
    const unknown = await quoteOk(customer.token, itemsBody({ offerCode: `${token}nope` }));
    expect(unknown.offer).toMatchObject({
      applied: false,
      offerId: null,
      titleEn: null,
      rejectionCode: 'COUPON_INVALID',
    });
    expect(unknown.verdicts).toEqual(['COUPON_INVALID']);
    expect(unknown.total).toBe('290.00');

    // Another store's code, a pending offer and a future campaign
    // are the same generic answer — no oracle.
    const otherCode = `${token}oth`.toUpperCase();
    await insertOffer({
      storeId: ids.other,
      code: otherCode,
      discountType: 'percentage',
      discountValue: '10',
    });
    const pendingCode = `${token}pen`.toUpperCase();
    await insertOffer({
      code: pendingCode,
      discountType: 'percentage',
      discountValue: '10',
      approval: 'pending',
    });
    const futureCode = `${token}fut`.toUpperCase();
    await insertOffer({
      code: futureCode,
      discountType: 'percentage',
      discountValue: '10',
      startsInHours: 5,
      endsInHours: 10,
    });
    for (const code of [otherCode, pendingCode, futureCode]) {
      const rejected = await quoteOk(customer.token, itemsBody({ offerCode: code }));
      expect(rejected.offer?.rejectionCode, code).toBe('COUPON_INVALID');
      expect(rejected.offer?.offerId, code).toBeNull();
      expect(rejected.offer?.titleEn, code).toBeNull();
    }

    // Expired is named, with the offer's identity.
    const expiredCode = `${token}exp`.toUpperCase();
    await insertOffer({
      code: expiredCode,
      discountType: 'percentage',
      discountValue: '10',
      startsInHours: -10,
      endsInHours: -1,
    });
    const expired = await quoteOk(customer.token, itemsBody({ offerCode: expiredCode }));
    expect(expired.offer?.rejectionCode).toBe('COUPON_EXPIRED');
    expect(expired.offer?.titleEn).not.toBeNull();
    expect(expired.verdicts).toEqual(['COUPON_EXPIRED']);

    // Total limit exhausted.
    const limitCode = `${token}lim`.toUpperCase();
    await insertOffer({
      code: limitCode,
      discountType: 'percentage',
      discountValue: '10',
      usageLimitTotal: 3,
      usedCount: 3,
    });
    const limited = await quoteOk(customer.token, itemsBody({ offerCode: limitCode }));
    expect(limited.offer?.rejectionCode).toBe('COUPON_LIMIT_REACHED');

    // Below the offer's own minimum (distinct from the store's).
    const minCode = `${token}min`.toUpperCase();
    await insertOffer({
      code: minCode,
      discountType: 'fixed_amount',
      discountValue: '50',
      minOrderAmount: '500',
    });
    const belowOfferMin = await quoteOk(customer.token, itemsBody({ offerCode: minCode }));
    expect(belowOfferMin.offer?.rejectionCode).toBe('COUPON_MIN_ORDER_NOT_MET');
    expect(belowOfferMin.offer?.minOrderAmount).toBe('500.00');
    expect(belowOfferMin.verdicts).toEqual(['COUPON_MIN_ORDER_NOT_MET']);
  });

  it('first-order and per-user limits read placed orders', async () => {
    const customer = await makeCustomer();
    const firstCode = `${token}first`.toUpperCase();
    await insertOffer({
      code: firstCode,
      discountType: 'fixed_amount',
      discountValue: '50',
      firstOrderOnly: true,
    });
    const before = await quoteOk(customer.token, itemsBody({ offerCode: firstCode }));
    expect(before.offer?.applied).toBe(true);
    expect(before.total).toBe('240.00');

    // Place it (direct insert, as placement will), then the same
    // code is both first-order-refused and per-user-exhausted;
    // precedence answers the limit first.
    const placed = await placeFromQuote(customer.id, before, [
      { variantId: ids.tomatoKg, quantity: '2' },
      { variantId: ids.potatoKg, quantity: '1' },
    ]);
    expectPlacedEqualsQuote(placed, before);

    const after = await quoteOk(customer.token, itemsBody({ offerCode: firstCode }));
    expect(after.offer?.applied).toBe(false);
    expect(after.offer?.rejectionCode).toBe('COUPON_LIMIT_REACHED');

    // A different first-order code now meets the prior order.
    const first2Code = `${token}first2`.toUpperCase();
    await insertOffer({
      code: first2Code,
      discountType: 'fixed_amount',
      discountValue: '50',
      firstOrderOnly: true,
    });
    const refused = await quoteOk(customer.token, itemsBody({ offerCode: first2Code }));
    expect(refused.offer?.rejectionCode).toBe('COUPON_FIRST_ORDER_ONLY');
    expect(refused.verdicts).toEqual(['COUPON_FIRST_ORDER_ONLY']);
  });

  it('free delivery offer, threshold stacking and not-applicable', async () => {
    const customer = await makeCustomer();
    const freeCode = `${token}free`.toUpperCase();
    await insertOffer({
      code: freeCode,
      discountType: 'free_delivery',
      discountValue: '0',
    });
    const free = await quoteOk(customer.token, itemsBody({ offerCode: freeCode }));
    expect(free.discount).toBe('0.00');
    expect(free.deliveryDiscount).toBe('50.00');
    expect(free.offer?.deliveryDiscount).toBe('50.00');
    expect(free.total).toBe('240.00');
    expect(free.verdicts).toEqual([]);

    // At the free-above store the threshold waives delivery and a
    // coupon still discounts goods (G10 stacking).
    const stackCode = `${token}stack`.toUpperCase();
    await insertOffer({
      storeId: ids.freeAbove,
      code: stackCode,
      discountType: 'fixed_amount',
      discountValue: '50',
    });
    const stacked = await quoteOk(customer.token, {
      storeId: ids.freeAbove,
      items: [{ variantId: ids.freeAboveTomatoKg, quantity: '3' }],
      ...POINT,
      offerCode: stackCode,
    });
    expect(stacked.subtotal).toBe('300.00');
    expect(stacked.discount).toBe('50.00');
    expect(stacked.deliveryDiscount).toBe('50.00');
    expect(stacked.offer?.deliveryDiscount).toBe('0.00');
    expect(stacked.total).toBe('250.00');

    // A free-delivery code where the threshold already covers the
    // fee has nothing to waive: not applicable, threshold stands.
    const freeAboveCode = `${token}freeabove`.toUpperCase();
    await insertOffer({
      storeId: ids.freeAbove,
      code: freeAboveCode,
      discountType: 'free_delivery',
      discountValue: '0',
    });
    const redundant = await quoteOk(customer.token, {
      storeId: ids.freeAbove,
      items: [{ variantId: ids.freeAboveTomatoKg, quantity: '3' }],
      ...POINT,
      offerCode: freeAboveCode,
    });
    expect(redundant.offer?.rejectionCode).toBe('COUPON_NOT_APPLICABLE');
    expect(redundant.deliveryDiscount).toBe('50.00');
    expect(redundant.total).toBe('300.00');
  });

  it('auto-applies the best eligible sale; a code overrides it', async () => {
    const customer = await makeCustomer();
    // Two store sales: 10% (Rs 24) and fixed Rs 30. Best wins.
    await insertOffer({
      code: null,
      discountType: 'percentage',
      discountValue: '10',
      endsInHours: 5,
    });
    const fixedAuto = await insertOffer({
      code: null,
      discountType: 'fixed_amount',
      discountValue: '30',
      endsInHours: 9,
    });
    const auto = await quoteOk(customer.token, itemsBody());
    expect(auto.offer?.applied).toBe(true);
    expect(auto.offer?.offerId).toBe(fixedAuto);
    expect(auto.offer?.code).toBeNull();
    expect(auto.discount).toBe('30.00');
    expect(auto.total).toBe('260.00');

    // A supplied code is the offer even when the auto sale is
    // better — no silent substitution.
    const smallCode = `${token}small`.toUpperCase();
    await insertOffer({
      code: smallCode,
      discountType: 'fixed_amount',
      discountValue: '10',
    });
    const coded = await quoteOk(customer.token, itemsBody({ offerCode: smallCode }));
    expect(coded.offer?.code).toBe(smallCode);
    expect(coded.discount).toBe('10.00');
    expect(coded.total).toBe('280.00');

    // A platform sale applies at this store too, and wins when
    // bigger. Deactivated immediately: it must not leak into
    // other suites' quotes.
    const platformAuto = await insertOffer({
      scope: 'platform',
      code: null,
      discountType: 'fixed_amount',
      discountValue: '45',
    });
    try {
      const platform = await quoteOk(customer.token, itemsBody());
      expect(platform.offer?.offerId).toBe(platformAuto);
      expect(platform.discount).toBe('45.00');
    } finally {
      await helper.query('UPDATE offers SET is_active = false WHERE id = $1', [platformAuto]);
    }
  });

  it('quote total equals placed total across scenarios (property)', async () => {
    // Each scenario: fresh customer, quote, place by direct
    // insert as T4.07 will, compare every money field. Offers
    // are per-scenario so usage limits never interfere; the
    // auto sales from the previous test are store-scoped to the
    // main store, so main-store scenarios always carry a code
    // (a code overrides auto) and the plain scenario runs at the
    // zone store, which has no sales.
    const scenarios: Array<{
      name: string;
      body: (customerId: string) => Promise<Record<string, unknown>>;
      items: Array<{ variantId: string; quantity: string }>;
    }> = [
      {
        name: 'plain zone-priced',
        body: async () => ({
          storeId: ids.zone,
          items: [{ variantId: ids.zoneTomatoKg, quantity: '3.5' }],
          ...POINT,
        }),
        items: [{ variantId: ids.zoneTomatoKg, quantity: '3.5' }],
      },
      {
        name: 'percentage capped',
        body: async () => {
          const code = `${token}pcap`.toUpperCase();
          await insertOffer({
            code,
            discountType: 'percentage',
            discountValue: '20',
            maxDiscountAmount: '30',
          });
          return itemsBody({ offerCode: code });
        },
        items: [
          { variantId: ids.tomatoKg, quantity: '2' },
          { variantId: ids.potatoKg, quantity: '1' },
        ],
      },
      {
        name: 'targeted category',
        body: async () => {
          const code = `${token}ptgt`.toUpperCase();
          await insertOffer({
            code,
            discountType: 'percentage',
            discountValue: '20',
            appliesTo: 'categories',
            targetCategoryId: ids.veg,
          });
          return itemsBody({ offerCode: code });
        },
        items: [
          { variantId: ids.tomatoKg, quantity: '2' },
          { variantId: ids.potatoKg, quantity: '1' },
        ],
      },
      {
        name: 'fixed clamped to eligible',
        body: async () => {
          const code = `${token}pfix`.toUpperCase();
          await insertOffer({
            code,
            discountType: 'fixed_amount',
            discountValue: '100',
            appliesTo: 'products',
            targetProductId: ids.potato,
          });
          return itemsBody({ offerCode: code });
        },
        items: [
          { variantId: ids.tomatoKg, quantity: '2' },
          { variantId: ids.potatoKg, quantity: '1' },
        ],
      },
      {
        name: 'free delivery offer',
        body: async () => {
          const code = `${token}pfree`.toUpperCase();
          await insertOffer({
            code,
            discountType: 'free_delivery',
            discountValue: '0',
          });
          return itemsBody({ offerCode: code });
        },
        items: [
          { variantId: ids.tomatoKg, quantity: '2' },
          { variantId: ids.potatoKg, quantity: '1' },
        ],
      },
      {
        name: 'threshold plus coupon',
        body: async () => {
          const code = `${token}pstack`.toUpperCase();
          await insertOffer({
            storeId: ids.freeAbove,
            code,
            discountType: 'fixed_amount',
            discountValue: '50',
          });
          return {
            storeId: ids.freeAbove,
            items: [{ variantId: ids.freeAboveTomatoKg, quantity: '3' }],
            ...POINT,
            offerCode: code,
          };
        },
        items: [{ variantId: ids.freeAboveTomatoKg, quantity: '3' }],
      },
      {
        name: 'fractional rounding with percentage',
        body: async () => {
          const code = `${token}pround`.toUpperCase();
          await insertOffer({
            code,
            discountType: 'percentage',
            discountValue: '12.5',
          });
          return itemsBody({
            items: [{ variantId: ids.premiumKg, quantity: '2.5' }],
            offerCode: code,
          });
        },
        items: [{ variantId: ids.premiumKg, quantity: '2.5' }],
      },
    ];

    for (const scenario of scenarios) {
      const customer = await makeCustomer();
      const quoted = await quoteOk(customer.token, await scenario.body(customer.id));
      expect(quoted.verdicts, scenario.name).toEqual([]);
      expect(quoted.placeable, scenario.name).toBe(true);
      const placed = await placeFromQuote(customer.id, quoted, scenario.items);
      expectPlacedEqualsQuote(placed, quoted);
    }

    // The rounding scenario's exact figures: 2.5 × 99.99 =
    // 249.975 → 249.98; 12.5% of that = 31.2475 → 31.25.
    const customer = await makeCustomer();
    const code = `${token}pround2`.toUpperCase();
    await insertOffer({
      code,
      discountType: 'percentage',
      discountValue: '12.5',
    });
    const rounded = await quoteOk(
      customer.token,
      itemsBody({
        items: [{ variantId: ids.premiumKg, quantity: '2.5' }],
        offerCode: code,
      }),
    );
    expect(rounded.lines[0].lineTotal).toBe('249.98');
    expect(rounded.discount).toBe('31.25');
    expect(rounded.total).toBe('268.73');
  });
});
