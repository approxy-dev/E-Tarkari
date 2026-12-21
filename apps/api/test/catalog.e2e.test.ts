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
 * T4.02 acceptance over real HTTP against real PostgreSQL:
 *
 *   - one approved store's catalog in shelf order, active variants
 *     embedded with `availableUnits` from `v_variant_stock`
 *     (fractional rounding down to `qtyStep`; out-of-stock shown as
 *     `"0"`, not hidden), `minVariantPrice`, `inStock`;
 *   - three-script search: `golbheda`, `गोलभेडा` and `tomato` all
 *     hit the tomato (and only it), a typo still ranks it first,
 *     substring-only hits rank below exact keyword hits;
 *   - category filter rolls up the active subtree;
 *   - offers summary: store/platform/category-targeted (ancestor
 *     match)/product-targeted offers applicable to each product,
 *     while pending/rejected/expired/future/exhausted/inactive and
 *     other-store offers are absent — summarized, never computed;
 *   - keyset pagination exact-once in both orderings, cursors do
 *     not cross orderings;
 *   - suspended/pending/missing stores and inactive/deleted/
 *     unapproved-store products are the same 404, owner included
 *     (no widening — the shelf is the management view).
 *
 * Fixtures carry a unique token (slugs, offer codes) so the suite
 * is exact on a shared test database. Offer rows are inserted
 * directly — owner-created store offers start `pending` by trigger
 * and are approved by an admin update, the state T4.06's CRUD will
 * produce. Skips cleanly without `etarkari_test`.
 */

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

const BASE = '/api/v1';
const CODE = '123456';

interface CatalogVariantBody {
  nameEn: string;
  price: string;
  availableUnits: string;
  [key: string]: unknown;
}

interface OfferBody {
  id: string;
  scope: string;
  code: string | null;
  titleEn: string;
  discountType: string;
  discountValue: string;
  maxDiscountAmount: string | null;
  minOrderAmount: string;
  appliesTo: string;
  firstOrderOnly: boolean;
  endsAt: string;
  [key: string]: unknown;
}

interface CatalogItem {
  id: string;
  nameEn: string;
  nameNe: string;
  categoryId: string | null;
  inStock: boolean;
  minVariantPrice: string | null;
  variants: CatalogVariantBody[];
  offers: OfferBody[];
  [key: string]: unknown;
}

interface CatalogBody {
  items: CatalogItem[];
  nextCursor: string | null;
}

describeDb('catalog discovery + search (e2e)', () => {
  let app: INestApplication;
  let helper: TestDb;
  let tokens: TokenService;
  let storageDir: string;
  const createdUsers: string[] = [];
  const phones: string[] = [];
  const savedEnv = { ...process.env };
  let ipCounter = 0;

  const token = `cat${randomUUID().replace(/-/g, '').slice(0, 10)}`;
  const ids: Record<string, string> = {};
  let ownerToken = '';
  let parentCategoryId = '';
  let childCategoryId = '';
  let inactiveCategoryId = '';

  const codes = {
    fest: `FEST-${token}`,
    veg: `VEG-${token}`,
    tom: `TOM-${token}`,
    pending: `PEND-${token}`,
    rejected: `REJ-${token}`,
    expired: `OLD-${token}`,
    future: `FUT-${token}`,
    exhausted: `GONE-${token}`,
    inactive: `OFF-${token}`,
    otherStore: `OTHER-${token}`,
  };

  function nextIp(): string {
    ipCounter += 1;
    return `198.51.104.${(ipCounter % 250) + 1}`;
  }

  function call(path: string, auth?: string) {
    const req = request(app.getHttpServer()).get(path).set('X-Forwarded-For', nextIp());
    if (auth) req.set('Authorization', `Bearer ${auth}`);
    return req;
  }

  function catalogPath(storeId: string, extra: Record<string, string> = {}): string {
    const params = new URLSearchParams(extra);
    const qs = params.toString();
    return `${BASE}/stores/${storeId}/catalog${qs ? `?${qs}` : ''}`;
  }

  async function catalog(
    extra: Record<string, string> = {},
    storeId: string = ids.main as string,
  ): Promise<CatalogBody> {
    const res = await call(catalogPath(storeId, extra));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body as CatalogBody;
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
        `Catalog ${token} ${key}`,
        `${token}-${key}`,
        uniquePhone(),
        status,
        // chk_store_open_only_when_approved: only approved stores open.
        status === 'approved',
      ],
    );
    ids[key] = rows[0].id;
    return rows[0].id;
  }

  async function insertCategory(
    key: string,
    parentId: string | null,
    isActive = true,
  ): Promise<string> {
    const rows = await helper.query<{ id: string }>(
      `INSERT INTO categories (parent_id, name_en, name_ne, slug, is_active)
       VALUES ($1, $2, 'तरकारी', $3, $4) RETURNING id`,
      [parentId, `Catalog ${token} ${key}`, `${token}-${key}`, isActive],
    );
    return rows[0].id;
  }

  async function insertProduct(options: {
    key: string;
    storeId?: string;
    categoryId?: string | null;
    nameEn: string;
    nameNe: string;
    keywords?: string;
    baseUnit: string;
    sortOrder: number;
    isActive?: boolean;
    deleted?: boolean;
    stock?: string;
  }): Promise<string> {
    const rows = await helper.query<{ id: string }>(
      `INSERT INTO products (store_id, category_id, name_en, name_ne, search_keywords,
                             base_unit, sort_order, is_active, deleted_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
      [
        options.storeId ?? ids.main,
        options.categoryId ?? null,
        options.nameEn,
        options.nameNe,
        options.keywords ?? null,
        options.baseUnit,
        options.sortOrder,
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

  /**
   * Inserts an offer row the way T4.06 will leave it: owner-created
   * store offers are forced `pending` by `guard_offer_creator`, so
   * approval is the admin update; platform offers are admin-created
   * and approved at insert.
   */
  async function insertOffer(options: {
    scope: 'store' | 'platform';
    storeId?: string;
    code: string | null;
    titleEn: string;
    discountType: string;
    discountValue: string;
    maxDiscountAmount?: string;
    minOrderAmount?: string;
    appliesTo?: string;
    firstOrderOnly?: boolean;
    startsInHours?: number;
    endsInHours?: number;
    usageLimitTotal?: number;
    usedCount?: number;
    isActive?: boolean;
    approval?: 'approved' | 'pending' | 'rejected';
    targetCategoryId?: string;
    targetProductId?: string;
  }): Promise<string> {
    const createdBy = options.scope === 'platform' ? ids.admin : ids.owner;
    const rows = await helper.query<{ id: string }>(
      `INSERT INTO offers (scope, store_id, created_by, code, title_en, title_ne,
                           discount_type, discount_value, max_discount_amount,
                           min_order_amount, applies_to, first_order_only,
                           starts_at, ends_at, usage_limit_total, used_count,
                           is_active, approval, approved_by)
       VALUES ($1, $2, $3, $4, $5, 'छुट', $6, $7, $8, $9, $10, $11,
               now() + ($12 || ' hours')::interval,
               now() + ($13 || ' hours')::interval,
               $14, $15, $16, $17, $18)
       RETURNING id`,
      [
        options.scope,
        options.scope === 'store' ? (options.storeId ?? ids.main) : null,
        createdBy,
        options.code,
        options.titleEn,
        options.discountType,
        options.discountValue,
        options.maxDiscountAmount ?? null,
        options.minOrderAmount ?? '0',
        options.appliesTo ?? 'all_products',
        options.firstOrderOnly ?? false,
        String(options.startsInHours ?? -1),
        String(options.endsInHours ?? 8),
        options.usageLimitTotal ?? null,
        options.usedCount ?? 0,
        options.isActive ?? true,
        options.scope === 'platform' ? 'approved' : 'pending',
        options.scope === 'platform' ? ids.admin : null,
      ],
    );
    const id = rows[0].id;
    const approval = options.approval ?? 'approved';
    if (options.scope === 'store' && approval !== 'pending') {
      await helper.query(`UPDATE offers SET approval = $2, approved_by = $3 WHERE id = $1`, [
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
    return id;
  }

  beforeAll(async () => {
    helper = openTestDb();
    storageDir = await mkdtemp(path.join(tmpdir(), 'etarkari-catalog-e2e-'));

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

    const ownerPhone = uniquePhone();
    phones.push(ownerPhone);
    ids.owner = await insertUser(helper, { role: 'store_owner', phone: ownerPhone });
    createdUsers.push(ids.owner);
    ownerToken = (
      await tokens.sign({ userId: ids.owner, role: 'store_owner', sessionId: randomUUID() })
    ).token;
    const adminPhone = uniquePhone();
    phones.push(adminPhone);
    ids.admin = await insertUser(helper, { role: 'admin', phone: adminPhone });
    createdUsers.push(ids.admin);

    await insertStore('main');
    await insertStore('other');
    await insertStore('suspended', 'suspended');
    await insertStore('pending', 'pending');

    parentCategoryId = await insertCategory('vegetables', null);
    childCategoryId = await insertCategory('tomato-chili', parentCategoryId);
    inactiveCategoryId = await insertCategory('hidden', null, false);
    const hiddenChildId = await insertCategory('hidden-child', inactiveCategoryId);

    // The seed's shapes (db/seeds/0100_seed_demo.sql), token-isolated
    // only by store: names and keywords are the seed's, because the
    // search threshold was tuned on them.
    const tomato = await insertProduct({
      key: 'tomato',
      categoryId: childCategoryId,
      nameEn: 'Tomato',
      nameNe: 'गोलभेडा',
      keywords: 'golbheda tamatar tomato',
      baseUnit: 'kg',
      sortOrder: 1,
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
      maxOrderQty: '10',
    });
    await insertVariant({
      productId: tomato,
      nameEn: '500 g pack',
      nameNe: '५०० ग्राम प्याक',
      unit: 'pack',
      baseQty: '0.5',
      price: '55',
      maxOrderQty: '10',
    });
    // Inactive and cheaper: hidden, and not the minVariantPrice.
    await insertVariant({
      productId: tomato,
      nameEn: 'Old pack',
      nameNe: 'पुरानो प्याक',
      unit: 'pack',
      baseQty: '0.5',
      price: '1',
      isActive: false,
    });

    const potato = await insertProduct({
      key: 'potato',
      categoryId: parentCategoryId,
      nameEn: 'Potato',
      nameNe: 'आलु',
      keywords: 'aalu alu potato',
      baseUnit: 'kg',
      sortOrder: 2,
      // No stock: the out-of-stock case.
    });
    await insertVariant({
      productId: potato,
      nameEn: 'Per kg',
      nameNe: 'प्रति केजी',
      unit: 'kg',
      baseQty: '1',
      price: '60',
      allowFractional: true,
      qtyStep: '0.5',
      maxOrderQty: '20',
    });

    const spinach = await insertProduct({
      key: 'spinach',
      categoryId: parentCategoryId,
      nameEn: 'Spinach',
      nameNe: 'पालुङ्गो',
      keywords: 'palungo spinach saag',
      baseUnit: 'bunch',
      sortOrder: 3,
      stock: '60',
    });
    await insertVariant({
      productId: spinach,
      nameEn: '1 bunch',
      nameNe: '१ मुठा',
      unit: 'bunch',
      baseQty: '1',
      price: '25',
      maxOrderQty: '10',
    });

    const onion = await insertProduct({
      key: 'onion',
      nameEn: 'Onion',
      nameNe: 'प्याज',
      keywords: 'pyaj pyaz onion',
      baseUnit: 'kg',
      sortOrder: 4,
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
      qtyStep: '0.5',
      maxOrderQty: '20',
    });

    const eggs = await insertProduct({
      key: 'eggs',
      nameEn: 'Eggs',
      nameNe: 'अण्डा',
      keywords: 'anda egg eggs',
      baseUnit: 'piece',
      sortOrder: 5,
      stock: '30',
    });
    await insertVariant({
      productId: eggs,
      nameEn: 'Dozen',
      nameNe: 'दर्जन',
      unit: 'dozen',
      baseQty: '12',
      price: '240',
      maxOrderQty: '10',
    });

    await insertProduct({
      key: 'banana',
      nameEn: 'Banana',
      nameNe: 'केरा',
      keywords: 'kera banana',
      baseUnit: 'kg',
      sortOrder: 6,
      isActive: false,
      stock: '10',
    });
    await insertProduct({
      key: 'deleted',
      nameEn: 'Deletedmelon',
      nameNe: 'खरबुजा',
      baseUnit: 'kg',
      sortOrder: 7,
      deleted: true,
    });
    await insertProduct({
      key: 'hiddenCatProduct',
      categoryId: hiddenChildId,
      nameEn: 'Hiddenherb',
      nameNe: 'जडीबुटी',
      keywords: 'jadi herb',
      baseUnit: 'bunch',
      sortOrder: 8,
      stock: '5',
    });
    await insertProduct({
      key: 'suspendedProduct',
      storeId: ids.suspended,
      nameEn: 'Tomato',
      nameNe: 'गोलभेडा',
      keywords: 'golbheda tamatar tomato',
      baseUnit: 'kg',
      sortOrder: 1,
      stock: '10',
    });
    await insertProduct({
      key: 'pendingProduct',
      storeId: ids.pending,
      nameEn: 'Tomato',
      nameNe: 'गोलभेडा',
      keywords: 'golbheda tamatar tomato',
      baseUnit: 'kg',
      sortOrder: 1,
      stock: '10',
    });

    // Applicable offers, distinct ends so soonest-ending order is exact.
    await insertOffer({
      scope: 'store',
      code: codes.tom,
      titleEn: 'Tomato Treat',
      discountType: 'percentage',
      discountValue: '15',
      appliesTo: 'products',
      targetProductId: tomato,
      endsInHours: 2,
    });
    await insertOffer({
      scope: 'store',
      code: codes.veg,
      titleEn: 'Veg Week',
      discountType: 'percentage',
      discountValue: '20',
      appliesTo: 'categories',
      targetCategoryId: parentCategoryId,
      endsInHours: 4,
    });
    await insertOffer({
      scope: 'store',
      code: null,
      titleEn: 'Store Sale',
      discountType: 'percentage',
      discountValue: '10',
      maxDiscountAmount: '100',
      endsInHours: 6,
    });
    await insertOffer({
      scope: 'platform',
      code: codes.fest,
      titleEn: 'Festival Fifty',
      discountType: 'fixed_amount',
      discountValue: '50',
      minOrderAmount: '500',
      firstOrderOnly: true,
      endsInHours: 8,
    });
    // Inapplicable for one reason each.
    await insertOffer({
      scope: 'store',
      code: codes.pending,
      titleEn: 'Pending',
      discountType: 'percentage',
      discountValue: '10',
      approval: 'pending',
    });
    await insertOffer({
      scope: 'store',
      code: codes.rejected,
      titleEn: 'Rejected',
      discountType: 'percentage',
      discountValue: '10',
      approval: 'rejected',
    });
    await insertOffer({
      scope: 'store',
      code: codes.expired,
      titleEn: 'Expired',
      discountType: 'percentage',
      discountValue: '10',
      startsInHours: -48,
      endsInHours: -1,
    });
    await insertOffer({
      scope: 'store',
      code: codes.future,
      titleEn: 'Future',
      discountType: 'percentage',
      discountValue: '10',
      startsInHours: 24,
      endsInHours: 48,
    });
    await insertOffer({
      scope: 'store',
      code: codes.exhausted,
      titleEn: 'Exhausted',
      discountType: 'percentage',
      discountValue: '10',
      usageLimitTotal: 1,
      usedCount: 1,
    });
    await insertOffer({
      scope: 'store',
      code: codes.inactive,
      titleEn: 'Inactive',
      discountType: 'percentage',
      discountValue: '10',
      isActive: false,
    });
    await insertOffer({
      scope: 'store',
      storeId: ids.other,
      code: codes.otherStore,
      titleEn: 'Other Store',
      discountType: 'percentage',
      discountValue: '10',
    });
  });

  afterAll(async () => {
    await app?.close();
    if (helper !== undefined) {
      for (const phone of phones) {
        await helper
          .query('DELETE FROM otp_codes WHERE phone = $1', [phone])
          .catch(() => undefined);
      }
      await releaseUsers(helper, createdUsers);
      await helper.close();
      await rm(storageDir, { recursive: true, force: true });
    }
    for (const key of Object.keys(process.env)) {
      if (!(key in savedEnv)) delete process.env[key];
    }
    Object.assign(process.env, savedEnv);
  });

  it('shelf order with variants, live availability and min price embedded', async () => {
    const res = await call(catalogPath(ids.main as string));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.headers['cache-control']).toContain('public, max-age=30');
    expect(res.headers['ratelimit-limit']).toBeDefined();
    const body = res.body as CatalogBody;
    // Inactive banana and deleted melon are absent; the hidden-
    // category herb is present (category visibility is the tree's
    // business, not the product's — phase3-notes §6.2).
    expect(body.items.map((item) => item.nameEn)).toEqual([
      'Tomato',
      'Potato',
      'Spinach',
      'Onion',
      'Eggs',
      'Hiddenherb',
    ]);
    const [tomato, potato, , , eggs, herb] = body.items as [
      CatalogItem,
      CatalogItem,
      CatalogItem,
      CatalogItem,
      CatalogItem,
      CatalogItem,
    ];
    // 10.3 kg: per-kg rounds down to the 0.25 step, packs to whole.
    expect(tomato.variants.map((variant) => [variant.nameEn, variant.availableUnits])).toEqual([
      ['Per kg', '10.25'],
      ['500 g pack', '20'],
    ]);
    expect(tomato).toMatchObject({ inStock: true, minVariantPrice: '55.00' });
    expect(tomato).not.toHaveProperty('searchKeywords');
    // Out of stock: shown with "0", not hidden.
    expect(potato.variants).toHaveLength(1);
    expect(potato.variants[0]?.availableUnits).toBe('0');
    expect(potato).toMatchObject({ inStock: false, minVariantPrice: '60.00' });
    // 30 pieces are 2 dozen.
    expect(eggs.variants[0]?.availableUnits).toBe('2');
    expect(eggs.inStock).toBe(true);
    // No variants: nothing sellable, said plainly.
    expect(herb.variants).toEqual([]);
    expect(herb).toMatchObject({ inStock: false, minVariantPrice: null });
  });

  it('offers summary: applicable store/platform/targeted only, soonest-ending first', async () => {
    const body = await catalog();
    const byName = new Map(body.items.map((item) => [item.nameEn, item]));
    // Platform offers from earlier runs of this suite are still in
    // their window and legitimately applicable; only this run's
    // token-coded offers (and the store sale's null code, which is
    // store-scoped) are asserted.
    const offerCodes = (name: string) =>
      (byName.get(name)?.offers ?? [])
        .map((offer) => offer.code)
        .filter((code) => code === null || code.includes(token));
    // Tomato: product-targeted, category-targeted via its parent
    // (ancestor match), store sale, platform — in ends order.
    expect(offerCodes('Tomato')).toEqual([codes.tom, codes.veg, null, codes.fest]);
    expect(offerCodes('Potato')).toEqual([codes.veg, null, codes.fest]);
    expect(offerCodes('Spinach')).toEqual([codes.veg, null, codes.fest]);
    // Uncategorized: all-products offers only.
    expect(offerCodes('Onion')).toEqual([null, codes.fest]);
    expect(offerCodes('Eggs')).toEqual([null, codes.fest]);

    const tomatoOffers = byName.get('Tomato')?.offers ?? [];
    const storeSale = tomatoOffers.find((offer) => offer.code === null);
    expect(storeSale).toMatchObject({
      scope: 'store',
      titleEn: 'Store Sale',
      discountType: 'percentage',
      discountValue: '10.00',
      maxDiscountAmount: '100.00',
      minOrderAmount: '0.00',
      appliesTo: 'all_products',
      firstOrderOnly: false,
    });
    const fest = tomatoOffers.find((offer) => offer.code === codes.fest);
    expect(fest).toMatchObject({
      scope: 'platform',
      discountType: 'fixed_amount',
      discountValue: '50.00',
      maxDiscountAmount: null,
      minOrderAmount: '500.00',
      appliesTo: 'all_products',
      firstOrderOnly: true,
    });
    expect(new Date(fest?.endsAt as string).getTime()).toBeGreaterThan(Date.now());
    // Summary, not a price: no computed discount rides along.
    for (const offer of tomatoOffers) {
      expect(offer).not.toHaveProperty('discountAmount');
      expect(offer).not.toHaveProperty('fundedBy');
      expect(offer).not.toHaveProperty('usedCount');
    }
    // One inapplicable reason each, none present anywhere.
    const allCodes = body.items.flatMap((item) => item.offers.map((offer) => offer.code));
    for (const absent of [
      codes.pending,
      codes.rejected,
      codes.expired,
      codes.future,
      codes.exhausted,
      codes.inactive,
      codes.otherStore,
    ]) {
      expect(allCodes).not.toContain(absent);
    }
  });

  it('three scripts and a typo all find the tomato; substring hits rank below exact', async () => {
    for (const query of ['golbheda', 'गोलभेडा', 'tomato', 'tamatar']) {
      const body = await catalog({ query });
      expect(
        body.items.map((item) => item.nameEn),
        query,
      ).toEqual(['Tomato']);
    }
    // One-edit typo: still the tomato, first.
    const typo = await catalog({ query: 'tomto' });
    expect(typo.items[0]?.nameEn).toBe('Tomato');
    const onionTypo = await catalog({ query: 'onoin' });
    expect(onionTypo.items.map((item) => item.nameEn)).toEqual(['Onion']);
    // Exact keyword hit (potato) above the substring-only hit
    // (`alu` inside `palungo`), and out-of-stock still ranks.
    const alu = await catalog({ query: 'alu' });
    expect(alu.items.map((item) => item.nameEn)).toEqual(['Potato', 'Spinach']);
    // Wildcards are literal; nonsense matches nothing.
    expect((await catalog({ query: '%' })).items).toEqual([]);
    expect((await catalog({ query: 'xyzqq' })).items).toEqual([]);
  });

  it('category filter rolls up the active subtree and composes with search', async () => {
    const parent = await catalog({ categoryId: parentCategoryId });
    expect(parent.items.map((item) => item.nameEn)).toEqual(['Tomato', 'Potato', 'Spinach']);
    const child = await catalog({ categoryId: childCategoryId });
    expect(child.items.map((item) => item.nameEn)).toEqual(['Tomato']);
    expect((await catalog({ categoryId: randomUUID() })).items).toEqual([]);
    // An inactive root matches nothing, even though its child holds
    // an active product.
    expect((await catalog({ categoryId: inactiveCategoryId })).items).toEqual([]);
    const combined = await catalog({ categoryId: parentCategoryId, query: 'alu' });
    expect(combined.items.map((item) => item.nameEn)).toEqual(['Potato', 'Spinach']);
  });

  it('keyset walk is exact-once in both orderings; cursors do not cross', async () => {
    async function walk(extra: Record<string, string>): Promise<string[]> {
      const seen: string[] = [];
      let cursor: string | null = null;
      do {
        const body = await catalog({ ...extra, limit: '2', ...(cursor ? { cursor } : {}) });
        seen.push(...body.items.map((item) => item.nameEn));
        cursor = body.nextCursor;
      } while (cursor !== null);
      return seen;
    }
    expect(await walk({})).toEqual(['Tomato', 'Potato', 'Spinach', 'Onion', 'Eggs', 'Hiddenherb']);
    // `a` substring-matches every keyword bag; relevance order is
    // whatever it is, but the walk must be exact-once.
    const searched = await walk({ query: 'a' });
    expect([...searched].sort()).toEqual(
      ['Eggs', 'Hiddenherb', 'Onion', 'Potato', 'Spinach', 'Tomato'].sort(),
    );
    expect(new Set(searched).size).toBe(searched.length);

    const shelfFirst = await catalog({ limit: '2' });
    const crossed = await call(
      catalogPath(ids.main as string, {
        query: 'tomato',
        cursor: shelfFirst.nextCursor as string,
      }),
    );
    expect(crossed.status).toBe(422);
    const searchFirst = await catalog({ query: 'a', limit: '2' });
    const crossedBack = await call(
      catalogPath(ids.main as string, { cursor: searchFirst.nextCursor as string }),
    );
    expect(crossedBack.status).toBe(422);
    const garbage = await call(catalogPath(ids.main as string, { cursor: 'not-a-cursor!!' }));
    expect(garbage.status).toBe(422);
    const unknownParam = await call(`${catalogPath(ids.main as string)}?bogus=1`);
    expect(unknownParam.status).toBe(422);
    // Limit clamps rather than refusing.
    expect((await catalog({ limit: '0' })).items).toHaveLength(1);
  });

  it('suspended, pending, missing and malformed stores are the same 404, owner included', async () => {
    for (const storeId of [ids.suspended, ids.pending, randomUUID(), 'not-an-id']) {
      const res = await call(catalogPath(storeId as string));
      expect(res.status, storeId).toBe(404);
      expect(res.body.code).toBe('NOT_FOUND');
    }
    // No widening: the owner gets the same 404 on their suspended
    // store's catalog — the shelf is the management view.
    const ownerView = await call(catalogPath(ids.suspended as string), ownerToken);
    expect(ownerView.status).toBe(404);
  });

  it('public product detail carries variants, offers and the store summary', async () => {
    const res = await call(`${BASE}/products/${ids.tomato}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.headers['cache-control']).toContain('public, max-age=30');
    expect(res.body).toMatchObject({
      nameEn: 'Tomato',
      nameNe: 'गोलभेडा',
      inStock: true,
      minVariantPrice: '55.00',
      isRefundable: true,
      returnWindowHours: 24,
      store: {
        id: ids.main,
        slug: `${token}-main`,
        nameEn: `Catalog ${token} main`,
        openNow: true,
        isOpen: true,
        minOrderAmount: '200.00',
      },
    });
    expect(res.body.variants.map((variant: CatalogVariantBody) => variant.availableUnits)).toEqual([
      '10.25',
      '20',
    ]);
    expect(
      res.body.offers
        .map((offer: OfferBody) => offer.code)
        .filter((code: string | null) => code === null || code.includes(token)),
    ).toEqual([codes.tom, codes.veg, null, codes.fest]);
    expect(res.body.store).not.toHaveProperty('commissionRate');
    expect(res.body.store).not.toHaveProperty('ownerId');
  });

  it('inactive, deleted, unapproved-store and missing products are the same 404', async () => {
    for (const productId of [
      ids.banana,
      ids.deleted,
      ids.suspendedProduct,
      ids.pendingProduct,
      randomUUID(),
      'not-an-id',
    ]) {
      const res = await call(`${BASE}/products/${productId}`);
      expect(res.status, productId).toBe(404);
      expect(res.body.code).toBe('NOT_FOUND');
    }
    // No widening on the detail either.
    const ownerView = await call(`${BASE}/products/${ids.banana}`, ownerToken);
    expect(ownerView.status).toBe(404);
  });
});
