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
 * T4.06 acceptance over real HTTP against real PostgreSQL:
 *
 *   - owner/manager store offers start `pending`, invisible in the
 *     public list and generic-`COUPON_INVALID` at quote until an
 *     admin approves; plain staff read but cannot write;
 *   - validation: value rules per type, free-delivery cap refusal,
 *     mixed/duplicate/cross-store/missing targets, store funding,
 *     window and limit coherence, global code uniqueness (409,
 *     case-insensitive, surviving deactivation);
 *   - targeted discounts apply only to eligible lines at quote
 *     (category ancestor and product), expired/exhausted codes give
 *     their named verdicts and leave the public list;
 *   - admin platform offers start approved, run everywhere, stay
 *     approved under edit, and cannot be approved/rejected;
 *   - material edits re-pend (title included), `isActive` toggles
 *     do not, rejected offers resubmit, DELETE deactivates
 *     idempotently;
 *   - audit: create/deactivate are the trigger's rows, approve is
 *     the API decision row with the reason, a title-only edit is
 *     `offer.update` and a value edit is not double-written.
 *
 * Fixtures carry a unique token; every offer this suite creates
 * is deactivated afterwards so no auto-applied sale leaks into
 * later suites' quotes. Skips cleanly without `etarkari_test`.
 */

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

const BASE = '/api/v1';
const CODE = '123456';
const POINT = { latitude: 28.687, longitude: 80.589 };

interface OfferBody {
  id: string;
  scope: string;
  storeId: string | null;
  createdBy: string;
  fundedBy: string;
  code: string | null;
  autoApplied: boolean;
  titleEn: string;
  discountType: string;
  discountValue: string;
  appliesTo: string;
  targets: Array<{ type: string; id: string }>;
  approval: string;
  approvedBy: string | null;
  isActive: boolean;
  usageLimitPerUser: number | null;
  [key: string]: unknown;
}

describeDb('offers CRUD (e2e)', () => {
  let app: INestApplication;
  let helper: TestDb;
  let tokens: TokenService;
  let storageDir: string;
  const createdUsers: string[] = [];
  const savedEnv = { ...process.env };
  let ipCounter = 0;

  const token = `offer${randomUUID().replace(/-/g, '').slice(0, 10)}`;
  const codePrefix = token.toUpperCase();
  const ids: Record<string, string> = {};
  const auth: Record<string, string> = {};

  function nextIp(): string {
    ipCounter += 1;
    return `198.51.108.${(ipCounter % 250) + 1}`;
  }

  function call(method: 'get' | 'post' | 'patch' | 'delete', path: string, bearer?: string) {
    const req = request(app.getHttpServer())[method](path).set('X-Forwarded-For', nextIp());
    if (bearer) req.set('Authorization', `Bearer ${bearer}`);
    return req;
  }

  function iso(hoursFromNow: number): string {
    return new Date(Date.now() + hoursFromNow * 3600_000).toISOString();
  }

  function offerBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      titleEn: `Offer ${token}`,
      titleNe: 'छुट',
      discountType: 'percentage',
      discountValue: '10.00',
      startsAt: iso(-1),
      endsAt: iso(24),
      ...overrides,
    };
  }

  async function createStoreOffer(
    bearer: string,
    overrides: Record<string, unknown> = {},
    storeId: string = ids.main,
  ) {
    return call('post', `${BASE}/stores/${storeId}/offers`, bearer).send(offerBody(overrides));
  }

  async function createStoreOfferOk(
    bearer: string,
    overrides: Record<string, unknown> = {},
  ): Promise<OfferBody> {
    const res = await createStoreOffer(bearer, overrides);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as OfferBody;
  }

  async function approveOk(offerId: string, reason?: string): Promise<OfferBody> {
    const res = await call('post', `${BASE}/admin/offers/${offerId}/approve`, auth.admin).send(
      reason === undefined ? {} : { reason },
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body as OfferBody;
  }

  async function publicOffers(storeId: string = ids.main): Promise<OfferBody[]> {
    const res = await call('get', `${BASE}/stores/${storeId}/offers?limit=100`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return (res.body.items as OfferBody[]).filter((item) => item.titleEn.includes(token));
  }

  async function quote(offerCode?: string, storeId: string = ids.main) {
    const items =
      storeId === ids.main
        ? [
            { variantId: ids.tomatoKg, quantity: '2' },
            { variantId: ids.potatoKg, quantity: '1' },
          ]
        : [{ variantId: ids.onionKg, quantity: '2' }];
    const res = await call('post', `${BASE}/me/checkout/quote`, auth.customer).send({
      storeId,
      items,
      ...POINT,
      ...(offerCode === undefined ? {} : { offerCode }),
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body as {
      subtotal: string;
      discount: string;
      deliveryFee: string | null;
      deliveryDiscount: string;
      total: string | null;
      verdicts: string[];
      offer: {
        applied: boolean;
        offerId: string | null;
        discount: string;
        eligibleSubtotal: string | null;
        rejectionCode: string | null;
      } | null;
    };
  }

  async function auditActions(
    offerId: string,
  ): Promise<Array<{ action: string; new_data: unknown }>> {
    return helper.query(
      `SELECT action, new_data FROM audit_logs
        WHERE entity_id = $1 AND entity_type IN ('offer', 'offers')
        ORDER BY id`,
      [offerId],
    );
  }

  beforeAll(async () => {
    helper = openTestDb();
    storageDir = await mkdtemp(path.join(tmpdir(), 'etarkari-offers-e2e-'));

    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = testDatabaseUrl;
    process.env.SMS_PROVIDER = 'log';
    process.env.SMS_VERIFICATION_ENABLED = 'true';
    process.env.DEV_FIXED_OTP = CODE;
    process.env.JWT_ACCESS_SECRET = 'test-access-secret-at-least-32-bytes-long';
    process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-at-least-32-bytes-long';
    process.env.HMAC_KEY = 'test-hmac-key-at-least-32-bytes-long-value';
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 13).toString('base64');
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

    const roles = {
      admin: 'admin',
      owner: 'store_owner',
      otherOwner: 'store_owner',
      manager: 'store_staff',
      staff: 'store_staff',
      customer: 'customer',
      rider: 'rider',
    } as const;
    for (const [key, role] of Object.entries(roles)) {
      ids[key] = await insertUser(helper, { role, phone: uniquePhone() });
      createdUsers.push(ids[key]);
      auth[key] = (await tokens.sign({ userId: ids[key], role, sessionId: randomUUID() })).token;
    }

    async function insertStore(key: string, status = 'approved'): Promise<string> {
      const rows = await helper.query<{ id: string }>(
        `INSERT INTO stores (owner_id, name_en, name_ne, slug, phone, address_text,
                             location, status, is_open, min_order_amount,
                             max_delivery_distance_m)
         VALUES ($1, $2, 'तरकारी पसल', $3, $4, 'Main Road, Kathmandu',
                 ST_SetSRID(ST_MakePoint(80.589, 28.687), 4326)::geography,
                 $5, $6, 100, 5000)
         RETURNING id`,
        [
          ids.owner,
          `Offer ${token} ${key}`,
          `${token}-${key}`,
          uniquePhone(),
          status,
          status === 'approved',
        ],
      );
      ids[key] = rows[0].id;
      await helper.query(
        'INSERT INTO delivery_fee_tiers (store_id, up_to_distance_m, fee) VALUES ($1, 3000, 50)',
        [ids[key]],
      );
      return ids[key];
    }
    await insertStore('main');
    await insertStore('other');
    await insertStore('suspended', 'suspended');

    await helper.query(
      `INSERT INTO store_staff (store_id, user_id, role) VALUES ($1, $2, 'manager'), ($1, $3, 'staff')`,
      [ids.main, ids.manager, ids.staff],
    );

    async function insertCategory(key: string, parentId: string | null): Promise<string> {
      const rows = await helper.query<{ id: string }>(
        `INSERT INTO categories (parent_id, name_en, name_ne, slug, is_active)
         VALUES ($1, $2, 'तरकारी', $3, true) RETURNING id`,
        [parentId, `Offer ${token} ${key}`, `${token}-${key}`],
      );
      ids[key] = rows[0].id;
      return ids[key];
    }
    const veg = await insertCategory('veg', null);
    const leafy = await insertCategory('leafy', veg);

    async function insertProduct(
      key: string,
      storeId: string,
      categoryId: string | null,
    ): Promise<string> {
      const rows = await helper.query<{ id: string }>(
        `INSERT INTO products (store_id, category_id, name_en, name_ne, base_unit, is_active)
         VALUES ($1, $2, $3, 'तरकारी', 'kg', true) RETURNING id`,
        [storeId, categoryId, `${key} ${token}`],
      );
      ids[key] = rows[0].id;
      await helper.query(
        `INSERT INTO inventory_movements (product_id, reason, qty_change)
         VALUES ($1, 'restock', 1000)`,
        [ids[key]],
      );
      return ids[key];
    }
    async function insertVariant(key: string, productId: string, price: string): Promise<void> {
      const rows = await helper.query<{ id: string }>(
        `INSERT INTO product_variants (product_id, name_en, name_ne, unit, base_qty, price,
                                       allow_fractional, qty_step, min_order_qty, is_active)
         VALUES ($1, 'Per kg', 'प्रति केजी', 'kg', 1, $2, true, 0.25, 0.5, true)
         RETURNING id`,
        [productId, price],
      );
      ids[key] = rows[0].id;
    }
    await insertVariant('tomatoKg', await insertProduct('tomato', ids.main, leafy), '100');
    await insertVariant('potatoKg', await insertProduct('potato', ids.main, null), '40');
    await insertVariant('onionKg', await insertProduct('onion', ids.other, null), '80');
  });

  afterAll(async () => {
    if (helper !== undefined) {
      // No auto-applied sale from this suite may discount a later
      // suite's no-code quote.
      await helper
        .query('UPDATE offers SET is_active = false WHERE title_en LIKE $1', [`%${token}%`])
        .catch(() => undefined);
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

  it('owner offer is pending and invisible until admin approves', async () => {
    const code = `${codePrefix}FEST`;
    const created = await createStoreOfferOk(auth.owner, { code: code.toLowerCase() });
    expect(created).toMatchObject({
      scope: 'store',
      storeId: ids.main,
      createdBy: ids.owner,
      fundedBy: 'store',
      code,
      autoApplied: false,
      approval: 'pending',
      approvedBy: null,
      usageLimitPerUser: 1,
    });

    expect((await publicOffers()).map((o) => o.id)).not.toContain(created.id);
    const before = await quote(code);
    expect(before.offer?.applied).toBe(false);
    expect(before.offer?.rejectionCode).toBe('COUPON_INVALID');
    expect(before.discount).toBe('0.00');

    // Management sees it; the approval queue filter finds it.
    const management = await call(
      'get',
      `${BASE}/stores/${ids.main}/offers?management=true&approval=pending&limit=100`,
      auth.owner,
    );
    expect(management.status).toBe(200);
    expect(management.body.items.map((o: OfferBody) => o.id)).toContain(created.id);
    const queue = await call(
      'get',
      `${BASE}/admin/offers?approval=pending&storeId=${ids.main}&limit=100`,
      auth.admin,
    );
    expect(queue.body.items.map((o: OfferBody) => o.id)).toContain(created.id);

    const approved = await approveOk(created.id, 'festival terms checked');
    expect(approved.approval).toBe('approved');
    expect(approved.approvedBy).toBe(ids.admin);

    expect((await publicOffers()).map((o) => o.id)).toContain(created.id);
    const after = await quote(code.toLowerCase());
    expect(after.offer?.applied).toBe(true);
    expect(after.discount).toBe('24.00'); // 10% of 240
    expect(after.total).toBe('266.00'); // 240 - 24 + 50 fee

    // Audit: trigger insert + API decision row with the reason.
    const audit = await auditActions(created.id);
    expect(audit.map((row) => row.action)).toEqual([
      'offers.insert',
      'offers.update',
      'offer.approve',
    ]);
    expect(JSON.stringify(audit[2]?.new_data)).toContain('festival terms checked');

    // The code is taken globally, case-insensitively.
    const duplicate = await createStoreOffer(auth.owner, { code: code.toLowerCase() });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.code).toBe('COUPON_CODE_TAKEN');
  });

  it('manager creates (owner of record), staff read-only, cross-store 404, audiences', async () => {
    const created = await createStoreOfferOk(auth.manager, { code: `${codePrefix}MGR` });
    expect(created.createdBy).toBe(ids.owner);
    expect(created.approval).toBe('pending');

    const staffWrite = await createStoreOffer(auth.staff, { code: `${codePrefix}STAFF` });
    expect(staffWrite.status).toBe(403);
    const staffRead = await call(
      'get',
      `${BASE}/stores/${ids.main}/offers/${created.id}`,
      auth.staff,
    );
    expect(staffRead.status).toBe(200);

    const cross = await call(
      'get',
      `${BASE}/stores/${ids.main}/offers/${created.id}`,
      auth.otherOwner,
    );
    expect(cross.status).toBe(404);
    const crossCreate = await createStoreOffer(auth.otherOwner, { code: `${codePrefix}X` });
    expect(crossCreate.status).toBe(404);

    expect(
      (await call('post', `${BASE}/stores/${ids.main}/offers`, auth.customer).send(offerBody()))
        .status,
    ).toBe(403);
    expect((await call('get', `${BASE}/stores/${ids.main}/offers?management=true`)).status).toBe(
      401,
    );
    expect(
      (await call('get', `${BASE}/stores/${ids.main}/offers?management=true`, auth.customer))
        .status,
    ).toBe(404);
    expect((await call('get', `${BASE}/admin/offers`, auth.owner)).status).toBe(403);
    expect((await call('get', `${BASE}/stores/${ids.suspended}/offers`)).status).toBe(404);
  });

  it('validation matrix', async () => {
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ discountValue: '0.00' }, 'percentage_must_be_above_zero'],
      [{ discountValue: '100.01' }, 'percentage_above_100'],
      [{ discountType: 'fixed_amount', discountValue: '0.00' }, 'fixed_must_be_above_zero'],
      [
        { discountType: 'free_delivery', discountValue: '0.00', maxDiscountAmount: '50.00' },
        'free_delivery_cap_not_allowed',
      ],
      [
        { discountType: 'free_delivery', discountValue: '50.00' },
        'free_delivery_value_must_be_zero',
      ],
      [{ endsAt: iso(-2) }, 'ends_must_be_after_starts'],
      [{ usageLimitTotal: 2, usageLimitPerUser: 3 }, 'per_user_exceeds_total'],
      [{ fundedBy: 'platform' }, 'store_offer_must_be_store_funded'],
      [
        {
          targets: [
            { type: 'product', id: ids.tomato },
            { type: 'category', id: ids.veg },
          ],
        },
        'targets_mixed_types',
      ],
      [
        {
          targets: [
            { type: 'product', id: ids.tomato },
            { type: 'product', id: ids.tomato },
          ],
        },
        'duplicate_target',
      ],
      [{ targets: [{ type: 'product', id: ids.onion }] }, 'target_product_not_in_store'],
      [{ targets: [{ type: 'category', id: randomUUID() }] }, 'target_category_not_found'],
      [{ targets: [{ type: 'product', id: randomUUID() }] }, 'target_product_not_found'],
    ];
    for (const [overrides, rule] of cases) {
      const res = await createStoreOffer(auth.owner, overrides);
      expect(res.status, `${rule}: ${JSON.stringify(res.body)}`).toBe(422);
      expect(JSON.stringify(res.body.params)).toContain(rule);
    }
    // Shape errors are 422 before the service.
    const shape = await createStoreOffer(auth.owner, { discountValue: 10 });
    expect(shape.status).toBe(422);
  });

  it('targeted discounts apply only to eligible lines at quote', async () => {
    const categoryCode = `${codePrefix}VEG`;
    const categoryOffer = await createStoreOfferOk(auth.owner, {
      code: categoryCode,
      targets: [{ type: 'category', id: ids.veg }],
    });
    expect(categoryOffer.appliesTo).toBe('categories');
    await approveOk(categoryOffer.id);
    // Tomato (leafy under veg) is eligible, potato is not:
    // 10% of 200, not of 240.
    const quoted = await quote(categoryCode);
    expect(quoted.offer?.eligibleSubtotal).toBe('200.00');
    expect(quoted.discount).toBe('20.00');

    const productCode = `${codePrefix}POT`;
    const productOffer = await createStoreOfferOk(auth.owner, {
      code: productCode,
      discountType: 'fixed_amount',
      discountValue: '10.00',
      targets: [{ type: 'product', id: ids.potato }],
    });
    expect(productOffer.appliesTo).toBe('products');
    await approveOk(productOffer.id);
    const productQuoted = await quote(productCode);
    expect(productQuoted.offer?.eligibleSubtotal).toBe('40.00');
    expect(productQuoted.discount).toBe('10.00');

    // Public shape distinguishes auto vs code and carries targets.
    const listed = await publicOffers();
    const vegListed = listed.find((o) => o.id === categoryOffer.id);
    expect(vegListed).toMatchObject({ autoApplied: false, appliesTo: 'categories' });
    expect(vegListed?.targets).toEqual([{ type: 'category', id: ids.veg }]);
  });

  it('free-delivery and auto-applied offers', async () => {
    const freeCode = `${codePrefix}FREE`;
    const free = await createStoreOfferOk(auth.owner, {
      code: freeCode,
      discountType: 'free_delivery',
      discountValue: undefined,
    });
    expect(free.discountValue).toBe('0.00');
    await approveOk(free.id);
    const quoted = await quote(freeCode);
    expect(quoted.offer?.applied).toBe(true);
    expect(quoted.discount).toBe('0.00');
    expect(quoted.deliveryDiscount).toBe('50.00');
    expect(quoted.total).toBe('240.00');

    const auto = await createStoreOfferOk(auth.owner, { discountValue: '5.00' });
    expect(auto.code).toBeNull();
    expect(auto.autoApplied).toBe(true);
    await approveOk(auto.id);
    const listed = (await publicOffers()).find((o) => o.id === auto.id);
    expect(listed).toMatchObject({ code: null, autoApplied: true });
    const autoQuoted = await quote();
    expect(autoQuoted.offer?.applied).toBe(true);
    expect(autoQuoted.discount).not.toBe('0.00');
  });

  it('expired and exhausted codes give named verdicts and leave the public list', async () => {
    const expiredCode = `${codePrefix}OLD`;
    const expired = await createStoreOfferOk(auth.owner, {
      code: expiredCode,
      startsAt: iso(-48),
      endsAt: iso(-24),
    });
    await approveOk(expired.id);
    expect((await publicOffers()).map((o) => o.id)).not.toContain(expired.id);
    expect((await quote(expiredCode)).offer?.rejectionCode).toBe('COUPON_EXPIRED');

    const exhaustedCode = `${codePrefix}GONE`;
    const exhausted = await createStoreOfferOk(auth.owner, {
      code: exhaustedCode,
      usageLimitTotal: 1,
    });
    await approveOk(exhausted.id);
    await helper.query('UPDATE offers SET used_count = 1 WHERE id = $1', [exhausted.id]);
    expect((await publicOffers()).map((o) => o.id)).not.toContain(exhausted.id);
    expect((await quote(exhaustedCode)).offer?.rejectionCode).toBe('COUPON_LIMIT_REACHED');
  });

  it('admin platform offer runs everywhere, stays approved, deactivates', async () => {
    const code = `${codePrefix}PLAT`;
    const res = await call('post', `${BASE}/admin/offers`, auth.admin).send(
      offerBody({ code, discountValue: '25.00', targets: [{ type: 'product', id: ids.onion }] }),
    );
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const platform = res.body as OfferBody;
    expect(platform).toMatchObject({
      scope: 'platform',
      storeId: null,
      approval: 'approved',
      approvedBy: ids.admin,
      fundedBy: 'platform',
      createdBy: ids.admin,
    });
    expect((await publicOffers(ids.other)).map((o) => o.id)).toContain(platform.id);
    const quoted = await quote(code, ids.other);
    expect(quoted.discount).toBe('40.00'); // 25% of 2 x 80 onion

    // Edit keeps approval; decisions on platform offers conflict;
    // store offers are absent from the admin CRUD.
    const patched = await call('patch', `${BASE}/admin/offers/${platform.id}`, auth.admin).send({
      titleEn: `Offer ${token} platform v2`,
    });
    expect(patched.status).toBe(200);
    expect(patched.body.approval).toBe('approved');
    const decide = await call(
      'post',
      `${BASE}/admin/offers/${platform.id}/reject`,
      auth.admin,
    ).send({});
    expect(decide.status).toBe(409);
    expect(decide.body.code).toBe('OFFER_STATUS_CONFLICT');

    const storeOffer = await createStoreOfferOk(auth.owner, { code: `${codePrefix}ADM404` });
    const adminPatch = await call(
      'patch',
      `${BASE}/admin/offers/${storeOffer.id}`,
      auth.admin,
    ).send({
      titleEn: 'Nope',
    });
    expect(adminPatch.status).toBe(404);

    const deleted = await call('delete', `${BASE}/admin/offers/${platform.id}`, auth.admin);
    expect(deleted.status).toBe(200);
    expect(deleted.body.isActive).toBe(false);
    expect((await publicOffers(ids.other)).map((o) => o.id)).not.toContain(platform.id);
    expect((await quote(code, ids.other)).offer?.rejectionCode).toBe('COUPON_INVALID');
    // The code stays taken after deactivation.
    const reuse = await call('post', `${BASE}/admin/offers`, auth.admin).send(offerBody({ code }));
    expect(reuse.status).toBe(409);
    expect(reuse.body.code).toBe('COUPON_CODE_TAKEN');
  });

  it('material edits re-pend, toggles do not, rejected resubmits, decisions conflict', async () => {
    const code = `${codePrefix}EDIT`;
    const created = await createStoreOfferOk(auth.owner, { code });
    await approveOk(created.id);
    expect((await quote(code)).offer?.applied).toBe(true);

    // Title edit is material: back to pending, invisible, generic.
    const renamed = await call(
      'patch',
      `${BASE}/stores/${ids.main}/offers/${created.id}`,
      auth.owner,
    ).send({ titleEn: `Offer ${token} renamed` });
    expect(renamed.status).toBe(200);
    expect(renamed.body.approval).toBe('pending');
    expect(renamed.body.approvedBy).toBeNull();
    expect((await quote(code)).offer?.rejectionCode).toBe('COUPON_INVALID');

    await approveOk(created.id);
    // Approving again conflicts; isActive toggle keeps approval.
    const again = await call('post', `${BASE}/admin/offers/${created.id}/approve`, auth.admin).send(
      {},
    );
    expect(again.status).toBe(409);
    const off = await call(
      'patch',
      `${BASE}/stores/${ids.main}/offers/${created.id}`,
      auth.owner,
    ).send({
      isActive: false,
    });
    expect(off.body).toMatchObject({ approval: 'approved', isActive: false });
    const on = await call(
      'patch',
      `${BASE}/stores/${ids.main}/offers/${created.id}`,
      auth.owner,
    ).send({
      isActive: true,
    });
    expect(on.body).toMatchObject({ approval: 'approved', isActive: true });
    expect((await quote(code)).offer?.applied).toBe(true);

    // Rejecting an approved offer is the takedown; a material
    // edit resubmits it as pending.
    const rejected = await call(
      'post',
      `${BASE}/admin/offers/${created.id}/reject`,
      auth.admin,
    ).send({
      reason: 'terms changed',
    });
    expect(rejected.body.approval).toBe('rejected');
    const rejectAgain = await call(
      'post',
      `${BASE}/admin/offers/${created.id}/reject`,
      auth.admin,
    ).send({});
    expect(rejectAgain.status).toBe(409);
    const resubmitted = await call(
      'patch',
      `${BASE}/stores/${ids.main}/offers/${created.id}`,
      auth.owner,
    ).send({ discountValue: '15.00' });
    expect(resubmitted.body.approval).toBe('pending');
  });

  it('DELETE deactivates idempotently; audit layers do not double-write', async () => {
    const created = await createStoreOfferOk(auth.owner, { code: `${codePrefix}DEL` });
    // Title-only edit while pending: the API row is the only
    // update audit (no watched column moved).
    await call('patch', `${BASE}/stores/${ids.main}/offers/${created.id}`, auth.owner).send({
      titleEn: `Offer ${token} del renamed`,
    });
    let audit = await auditActions(created.id);
    expect(audit.map((row) => row.action)).toEqual(['offers.insert', 'offer.update']);

    const deleted = await call(
      'delete',
      `${BASE}/stores/${ids.main}/offers/${created.id}`,
      auth.owner,
    );
    expect(deleted.status).toBe(200);
    expect(deleted.body.isActive).toBe(false);
    const deletedAgain = await call(
      'delete',
      `${BASE}/stores/${ids.main}/offers/${created.id}`,
      auth.owner,
    );
    expect(deletedAgain.status).toBe(200);
    expect(deletedAgain.body.isActive).toBe(false);

    audit = await auditActions(created.id);
    // One trigger row for the deactivation; the idempotent second
    // DELETE added nothing.
    expect(audit.map((row) => row.action)).toEqual([
      'offers.insert',
      'offer.update',
      'offers.update',
    ]);
    const stillThere = await call(
      'get',
      `${BASE}/stores/${ids.main}/offers/${created.id}`,
      auth.owner,
    );
    expect(stillThere.status).toBe(200);
  });

  it('public offer by id: banner landing for store and platform offers (T8.04)', async () => {
    const created = await createStoreOfferOk(auth.owner, { code: `${codePrefix}BYID` });
    // Pending is not public: the same 404 as missing.
    const pending = await call('get', `${BASE}/offers/${created.id}`);
    expect(pending.status).toBe(404);
    expect(pending.body.code).toBe('NOT_FOUND');

    await approveOk(created.id);
    const live = await call('get', `${BASE}/offers/${created.id}`);
    expect(live.status, JSON.stringify(live.body)).toBe(200);
    expect(live.headers['cache-control']).toContain('public, max-age=30');
    expect(live.body).toMatchObject({
      id: created.id,
      scope: 'store',
      code: `${codePrefix}BYID`,
      autoApplied: false,
      store: { id: ids.main, slug: `${token}-main` },
    });
    expect(live.body).not.toHaveProperty('createdBy');
    expect(live.body).not.toHaveProperty('usedCount');

    const platformRes = await call('post', `${BASE}/admin/offers`, auth.admin).send(
      offerBody({ code: `${codePrefix}BYIDP` }),
    );
    expect(platformRes.status, JSON.stringify(platformRes.body)).toBe(201);
    const platform = await call('get', `${BASE}/offers/${platformRes.body.id}`);
    expect(platform.status).toBe(200);
    expect(platform.body).toMatchObject({ scope: 'platform', store: null });

    // Deactivated, missing and malformed are one 404.
    const deleted = await call('delete', `${BASE}/admin/offers/${platformRes.body.id}`, auth.admin);
    expect(deleted.status).toBe(200);
    for (const id of [platformRes.body.id, randomUUID(), 'not-a-uuid']) {
      const missing = await call('get', `${BASE}/offers/${id}`);
      expect(missing.status, id).toBe(404);
      expect(missing.body.code).toBe('NOT_FOUND');
    }
  });

  it('cookie-authenticated mutations need the CSRF header', async () => {
    const cookieOnly = await request(app.getHttpServer())
      .post(`${BASE}/stores/${ids.main}/offers`)
      .set('X-Forwarded-For', nextIp())
      .set('Cookie', `et_at=${auth.owner}; et_csrf=csrf-value-123`)
      .send(offerBody({ code: `${codePrefix}CSRF` }));
    expect(cookieOnly.status).toBe(403);
    expect(cookieOnly.body.code).toBe('CSRF_INVALID');

    const withCsrf = await request(app.getHttpServer())
      .post(`${BASE}/stores/${ids.main}/offers`)
      .set('X-Forwarded-For', nextIp())
      .set('Cookie', `et_at=${auth.owner}; et_csrf=csrf-value-123`)
      .set('X-CSRF-Token', 'csrf-value-123')
      .send(offerBody({ code: `${codePrefix}CSRF` }));
    expect(withCsrf.status, JSON.stringify(withCsrf.body)).toBe(201);
  });
});
