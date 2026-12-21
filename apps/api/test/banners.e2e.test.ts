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
import { base32Decode, totpCodeForStep, totpStep } from '../src/auth/totp.js';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter.js';
import { PasswordService } from '../src/crypto/password.service.js';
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
 * T7.03 acceptance over real HTTP against real PostgreSQL:
 *
 *   - admin create with bilingual titles, an own confirmed
 *     `banner_image` upload and each link type; the public
 *     carousel shows live banners in sort order with the discovery
 *     cache header;
 *   - expired/inactive/scheduled banners are absent publicly but
 *     present for admins, with the derived `state` filter;
 *   - invalid window, missing/foreign/private/unconfirmed image,
 *     nonexistent entity targets and non-https URLs are 422;
 *   - PATCH judges the merged banner (half-pair link, one-sided
 *     window) and sort/window edits reflect publicly; a no-op
 *     patch writes no audit row;
 *   - DELETE removes the row (public and admin), audits, and a
 *     second delete is 404;
 *   - non-admin 403 on every admin route, cookie CSRF on writes,
 *     audit rows counted (no DB trigger exists on `banners`, so
 *     exactly one API row per event).
 *
 * Fixtures are run-unique and every banner created is deleted in
 * `afterAll` (the public list is global state other suites read);
 * assertions filter the public list to this run's ids and use
 * high explicit sort orders, never assuming an empty carousel.
 * Skips cleanly without `etarkari_test`, like every DB suite.
 */

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

const BASE = '/api/v1';
const CODE = '123456';
const PASSWORD = 'correct-horse-battery';
const RUN = randomUUID().slice(0, 8);
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(100, 3),
]);

interface BannerBody {
  id: string;
  titleEn: string;
  titleNe: string;
  imageFileKey: string | null;
  imageUrl: string | null;
  linkType: string;
  linkTarget: string | null;
  sortOrder: number;
  startsAt: string | null;
  endsAt: string | null;
  isActive: boolean;
  state: string;
  createdBy: string | null;
  createdAt: string;
}

interface PublicBannerBody {
  id: string;
  titleEn: string;
  titleNe: string;
  imageUrl: string | null;
  linkType: string;
  linkTarget: string | null;
  sortOrder: number;
}

const HOUR = 60 * 60 * 1000;
const iso = (offsetMs: number): string => new Date(Date.now() + offsetMs).toISOString();

describeDb('banners (e2e)', () => {
  let app: INestApplication;
  let helper: TestDb;
  let tokens: TokenService;
  let storageDir: string;
  const createdUsers: string[] = [];
  const createdBanners: string[] = [];
  const createdCategories: string[] = [];
  const createdStores: string[] = [];
  const createdProducts: string[] = [];
  const createdOffers: string[] = [];
  const phones: string[] = [];
  const savedEnv = { ...process.env };
  let ipCounter = 0;
  let sortCounter = 91000;

  function nextIp(): string {
    ipCounter += 1;
    return `198.51.104.${(ipCounter % 250) + 1}`;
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
    role: 'admin' | 'store_owner' | 'customer',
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

  /** A confirmed upload of `purpose` for this caller; returns its ids. */
  async function confirmedUpload(
    token: string,
    purpose = 'banner_image',
  ): Promise<{ uploadId: string; fileKey: string }> {
    const grant = await call('post', `${BASE}/me/uploads`, token).send({
      purpose,
      contentType: 'image/png',
      sizeBytes: PNG.length,
    });
    expect(grant.status, JSON.stringify(grant.body)).toBe(201);
    const put = await call('put', grant.body.uploadUrl as string, token)
      .set('Content-Type', 'image/png')
      .send(PNG);
    expect(put.status).toBe(200);
    const confirm = await call(
      'post',
      `${BASE}/me/uploads/${grant.body.uploadId as string}/confirm`,
      token,
    ).send({});
    expect(confirm.status, JSON.stringify(confirm.body)).toBe(200);
    return { uploadId: grant.body.uploadId as string, fileKey: grant.body.fileKey as string };
  }

  async function createBanner(
    token: string,
    imageUploadId: string,
    overrides: Record<string, unknown> = {},
  ): Promise<BannerBody> {
    sortCounter += 1;
    const label = randomUUID().slice(0, 8);
    const res = await call('post', `${BASE}/admin/banners`, token).send({
      titleEn: `Banner ${RUN} ${label}`,
      titleNe: 'ताजा तरकारी',
      imageUploadId,
      sortOrder: sortCounter,
      ...overrides,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const body = res.body as BannerBody;
    createdBanners.push(body.id);
    return body;
  }

  async function publicBanners(): Promise<{ banners: PublicBannerBody[]; cacheControl: string }> {
    const res = await call('get', `${BASE}/banners`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return {
      banners: res.body as PublicBannerBody[],
      cacheControl: String(res.headers['cache-control'] ?? ''),
    };
  }

  /** This run's banners from a public list, in carousel order. */
  function ours(banners: PublicBannerBody[], ids: string[]): string[] {
    return banners.filter((banner) => ids.includes(banner.id)).map((banner) => banner.id);
  }

  async function auditCount(bannerId: string, action: string): Promise<number> {
    const rows = await helper.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM audit_logs WHERE entity_id = $1 AND action = $2',
      [bannerId, action],
    );
    return Number(rows[0]?.count ?? 0);
  }

  beforeAll(async () => {
    helper = openTestDb();
    storageDir = await mkdtemp(path.join(tmpdir(), 'etarkari-banners-e2e-'));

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
  });

  afterAll(async () => {
    await app?.close();
    if (helper !== undefined) {
      // Every banner this run created goes away — the public list
      // is global state. Audit rows keep the ids; they are
      // evidence, not fixtures.
      if (createdBanners.length > 0) {
        await helper
          .query('DELETE FROM banners WHERE id = ANY($1::uuid[])', [createdBanners])
          .catch(() => undefined);
      }
      if (createdOffers.length > 0) {
        await helper
          .query('DELETE FROM offers WHERE id = ANY($1::uuid[])', [createdOffers])
          .catch(() => undefined);
      }
      if (createdProducts.length > 0) {
        await helper
          .query('DELETE FROM products WHERE id = ANY($1::uuid[])', [createdProducts])
          .catch(() => undefined);
      }
      if (createdStores.length > 0) {
        await helper
          .query('DELETE FROM stores WHERE id = ANY($1::uuid[])', [createdStores])
          .catch(() => undefined);
      }
      if (createdCategories.length > 0) {
        await helper
          .query('DELETE FROM categories WHERE id = ANY($1::uuid[])', [createdCategories])
          .catch(() => undefined);
      }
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

  it('create bilingual banner with image + category link; public list ordered + cacheable', async () => {
    const admin = await makeUser('admin');
    const image = await confirmedUpload(admin.token);

    const category = await call('post', `${BASE}/admin/categories`, admin.token).send({
      nameEn: `BannerCat ${RUN}`,
      nameNe: 'समूह',
      isActive: false,
    });
    expect(category.status, JSON.stringify(category.body)).toBe(201);
    createdCategories.push(category.body.id as string);

    // Created out of order; the carousel sorts by sortOrder.
    const third = await createBanner(admin.token, image.uploadId, { sortOrder: 91303 });
    const first = await createBanner(admin.token, image.uploadId, {
      sortOrder: 91301,
      linkType: 'category',
      linkTarget: category.body.id as string,
      startsAt: iso(-HOUR),
      endsAt: iso(24 * HOUR),
    });
    const second = await createBanner(admin.token, image.uploadId, {
      sortOrder: 91302,
      linkType: 'url',
      linkTarget: 'https://example.com/dashain-sale',
    });

    expect(first.titleNe).toBe('ताजा तरकारी');
    expect(first.imageFileKey).toBe(image.fileKey);
    expect(first.imageUrl).toBe(`${BASE}/uploads/${image.fileKey}`);
    expect(first.linkType).toBe('category');
    expect(first.state).toBe('live');
    expect(first.createdBy).toBe(admin.id);
    expect(second.linkTarget).toBe('https://example.com/dashain-sale');
    expect(third.linkType).toBe('none');
    expect(third.linkTarget).toBeNull();

    const { banners, cacheControl } = await publicBanners();
    expect(cacheControl).toContain('public');
    expect(cacheControl).toContain('max-age=30');
    expect(ours(banners, [first.id, second.id, third.id])).toEqual([first.id, second.id, third.id]);
    const publicFirst = banners.find((banner) => banner.id === first.id);
    expect(publicFirst?.titleEn).toBe(first.titleEn);
    expect(publicFirst?.titleNe).toBe(first.titleNe);
    expect(publicFirst?.imageUrl).toBe(first.imageUrl);
    // The public shape carries no admin fields.
    expect(publicFirst).not.toHaveProperty('isActive');
    expect(publicFirst).not.toHaveProperty('createdBy');

    // Admin detail + filtered lists.
    const got = await call('get', `${BASE}/admin/banners/${first.id}`, admin.token);
    expect(got.status).toBe(200);
    expect((got.body as BannerBody).state).toBe('live');
    const live = await call('get', `${BASE}/admin/banners?state=live&limit=100`, admin.token);
    expect(live.status).toBe(200);
    const liveIds = (live.body.items as BannerBody[]).map((banner) => banner.id);
    expect(liveIds).toContain(first.id);
    const byLink = await call('get', `${BASE}/admin/banners?linkType=url&limit=100`, admin.token);
    const urlIds = (byLink.body.items as BannerBody[]).map((banner) => banner.id);
    expect(urlIds).toContain(second.id);
    expect(urlIds).not.toContain(first.id);
    const badFilter = await call('get', `${BASE}/admin/banners?state=paused`, admin.token);
    expect(badFilter.status).toBe(422);

    expect(await auditCount(first.id, 'banner.create')).toBe(1);
  });

  it('entity links: store/product/offer targets must exist', async () => {
    const admin = await makeUser('admin');
    const owner = await makeUser('store_owner');
    const image = await confirmedUpload(admin.token);

    const storeRows = await helper.query<{ id: string }>(
      `INSERT INTO stores (owner_id, name_en, name_ne, slug, phone, address_text,
                           location, status, is_open, min_order_amount)
       VALUES ($1, $2, 'पसल', $3, $4, 'Main Road',
               ST_SetSRID(ST_MakePoint(80.589, 28.687), 4326)::geography,
               'pending', false, 200)
       RETURNING id`,
      [owner.id, `BannerStore ${RUN}`, `banner-store-${RUN}`, freshPhone()],
    );
    const storeId = storeRows[0]?.id as string;
    createdStores.push(storeId);

    const productRows = await helper.query<{ id: string }>(
      `INSERT INTO products (store_id, name_en, name_ne, base_unit, is_active)
       VALUES ($1, $2, 'गोलभेडा', 'kg', false) RETURNING id`,
      [storeId, `BannerProduct ${RUN}`],
    );
    const productId = productRows[0]?.id as string;
    createdProducts.push(productId);

    const offerRows = await helper.query<{ id: string }>(
      // Inactive on purpose: a live platform offer would discount
      // parallel suites' orders. A banner may link an offer that
      // is not live yet (existence, not liveness, is judged).
      `INSERT INTO offers (scope, created_by, title_en, title_ne, discount_type,
                           discount_value, starts_at, ends_at, approval, approved_by,
                           is_active)
       VALUES ('platform', $1, $2, 'छुट', 'percentage', 10,
               now() - interval '1 hour', now() + interval '1 day',
               'approved', $1, false)
       RETURNING id`,
      [admin.id, `BannerOffer ${RUN}`],
    );
    const offerId = offerRows[0]?.id as string;
    createdOffers.push(offerId);

    for (const [linkType, linkTarget] of [
      ['store', storeId],
      ['product', productId],
      ['offer', offerId],
    ] as const) {
      const banner = await createBanner(admin.token, image.uploadId, { linkType, linkTarget });
      expect(banner.linkType).toBe(linkType);
      expect(banner.linkTarget).toBe(linkTarget);
    }

    // A soft-deleted product is not a target.
    await helper.query('UPDATE products SET deleted_at = now() WHERE id = $1', [productId]);
    const deletedTarget = await call('post', `${BASE}/admin/banners`, admin.token).send({
      titleEn: `Banner ${RUN} deleted-target`,
      titleNe: 'ताजा',
      imageUploadId: image.uploadId,
      linkType: 'product',
      linkTarget: productId,
    });
    expect(deletedTarget.status).toBe(422);
    expect(JSON.stringify(deletedTarget.body)).toContain('link_target_not_found');
  });

  it('expired/inactive/scheduled absent publicly, present for admins by state', async () => {
    const admin = await makeUser('admin');
    const image = await confirmedUpload(admin.token);

    const expired = await createBanner(admin.token, image.uploadId, {
      startsAt: iso(-48 * HOUR),
      endsAt: iso(-HOUR),
    });
    const inactive = await createBanner(admin.token, image.uploadId, { isActive: false });
    const scheduled = await createBanner(admin.token, image.uploadId, {
      startsAt: iso(24 * HOUR),
    });
    // Inactive wins over an expired window.
    const inactiveExpired = await createBanner(admin.token, image.uploadId, {
      isActive: false,
      endsAt: iso(-HOUR),
    });
    expect(expired.state).toBe('expired');
    expect(inactive.state).toBe('inactive');
    expect(scheduled.state).toBe('scheduled');
    expect(inactiveExpired.state).toBe('inactive');

    const { banners } = await publicBanners();
    expect(ours(banners, [expired.id, inactive.id, scheduled.id, inactiveExpired.id])).toEqual([]);

    for (const [state, banner] of [
      ['expired', expired],
      ['inactive', inactive],
      ['scheduled', scheduled],
    ] as const) {
      const list = await call('get', `${BASE}/admin/banners?state=${state}&limit=100`, admin.token);
      expect(list.status).toBe(200);
      const ids = (list.body.items as BannerBody[]).map((item) => item.id);
      expect(ids, state).toContain(banner.id);
      const got = await call('get', `${BASE}/admin/banners/${banner.id}`, admin.token);
      expect(got.status).toBe(200);
      expect((got.body as BannerBody).state).toBe(state);
    }
  });

  it('invalid window, link target and URL are refused', async () => {
    const admin = await makeUser('admin');
    const image = await confirmedUpload(admin.token);
    const base = {
      titleEn: `Banner ${RUN} invalid`,
      titleNe: 'ताजा',
      imageUploadId: image.uploadId,
    };

    const cases: Array<[Record<string, unknown>, string]> = [
      // Inverted and empty windows (chk_banner_dates, judged first).
      [{ startsAt: iso(HOUR), endsAt: iso(-HOUR) }, 'banner_window_invalid'],
      [{ startsAt: iso(HOUR), endsAt: iso(HOUR) }, 'banner_window_invalid'],
      // Nonexistent entity targets, every type.
      [{ linkType: 'category', linkTarget: randomUUID() }, 'link_target_not_found'],
      [{ linkType: 'store', linkTarget: randomUUID() }, 'link_target_not_found'],
      [{ linkType: 'offer', linkTarget: randomUUID() }, 'link_target_not_found'],
      [{ linkType: 'product', linkTarget: randomUUID() }, 'link_target_not_found'],
      // Malformed entity target.
      [{ linkType: 'category', linkTarget: 'not-a-uuid' }, 'link_target_invalid'],
      // Pair incoherence.
      [{ linkType: 'category' }, 'link_target_required'],
      [{ linkTarget: randomUUID() }, 'link_target_not_allowed'],
      // Non-https / script-bearing / credentialed URLs.
      [{ linkType: 'url', linkTarget: 'http://example.com' }, 'link_url_invalid'],
      [{ linkType: 'url', linkTarget: 'javascript:alert(1)' }, 'link_url_invalid'],
      [{ linkType: 'url', linkTarget: 'data:text/html;base64,PHNjcmlwdD4=' }, 'link_url_invalid'],
      [{ linkType: 'url', linkTarget: 'https://user:pass@example.com/' }, 'link_url_invalid'],
    ];
    for (const [overrides, rule] of cases) {
      const res = await call('post', `${BASE}/admin/banners`, admin.token).send({
        ...base,
        ...overrides,
      });
      expect(res.status, `${rule}: ${JSON.stringify(res.body)}`).toBe(422);
      expect(JSON.stringify(res.body), rule).toContain(rule);
    }

    // Bilingual by construction: a missing Nepali title is 422.
    const noNe = await call('post', `${BASE}/admin/banners`, admin.token).send({
      titleEn: `Banner ${RUN} no-nepali`,
      imageUploadId: image.uploadId,
    });
    expect(noNe.status).toBe(422);
  });

  it('foreign, private-purpose and unconfirmed uploads are refused', async () => {
    const admin = await makeUser('admin');
    const otherAdmin = await makeUser('admin');
    const base = { titleEn: `Banner ${RUN} image`, titleNe: 'ताजा' };

    const foreign = await confirmedUpload(otherAdmin.token);
    const foreignRes = await call('post', `${BASE}/admin/banners`, admin.token).send({
      ...base,
      imageUploadId: foreign.uploadId,
    });
    expect(foreignRes.status).toBe(422);
    expect(foreignRes.body.params.fields).toEqual([
      { field: 'imageUploadId', rule: 'not_owned_confirmed_upload' },
    ]);

    // A private purpose (return_photo) can never become a banner.
    // Minted by a customer: return_photo is customer-only now, so an
    // admin cannot even create the grant this attach refuses.
    const customer = await makeUser('customer');
    const privateUpload = await confirmedUpload(customer.token, 'return_photo');
    const privateRes = await call('post', `${BASE}/admin/banners`, admin.token).send({
      ...base,
      imageUploadId: privateUpload.uploadId,
    });
    expect(privateRes.status).toBe(422);
    expect(JSON.stringify(privateRes.body)).toContain('not_owned_confirmed_upload');

    // An unconfirmed grant is not attachable.
    const grant = await call('post', `${BASE}/me/uploads`, admin.token).send({
      purpose: 'banner_image',
      contentType: 'image/png',
      sizeBytes: PNG.length,
    });
    expect(grant.status).toBe(201);
    const unconfirmedRes = await call('post', `${BASE}/admin/banners`, admin.token).send({
      ...base,
      imageUploadId: grant.body.uploadId as string,
    });
    expect(unconfirmedRes.status).toBe(422);
    expect(JSON.stringify(unconfirmedRes.body)).toContain('not_owned_confirmed_upload');
  });

  it('PATCH sort/window/link reflects publicly; merged halves judged; no-op unaudited', async () => {
    const admin = await makeUser('admin');
    const image = await confirmedUpload(admin.token);
    const category = await call('post', `${BASE}/admin/categories`, admin.token).send({
      nameEn: `BannerPatchCat ${RUN}`,
      nameNe: 'समूह',
      isActive: false,
    });
    expect(category.status).toBe(201);
    createdCategories.push(category.body.id as string);

    const a = await createBanner(admin.token, image.uploadId, {
      sortOrder: 91401,
      linkType: 'category',
      linkTarget: category.body.id as string,
      startsAt: iso(-HOUR),
      endsAt: iso(24 * HOUR),
    });
    const b = await createBanner(admin.token, image.uploadId, { sortOrder: 91402 });

    // Sort edit reorders the carousel.
    const moved = await call('patch', `${BASE}/admin/banners/${b.id}`, admin.token).send({
      sortOrder: 91400,
    });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    let { banners } = await publicBanners();
    expect(ours(banners, [a.id, b.id])).toEqual([b.id, a.id]);

    // Half-pair patches are judged against the stored half:
    // linkType url alone would pair with the category UUID.
    const halfPair = await call('patch', `${BASE}/admin/banners/${a.id}`, admin.token).send({
      linkType: 'url',
    });
    expect(halfPair.status).toBe(422);
    expect(JSON.stringify(halfPair.body)).toContain('link_url_invalid');
    // endsAt alone before the stored startsAt inverts the window.
    const halfWindow = await call('patch', `${BASE}/admin/banners/${a.id}`, admin.token).send({
      endsAt: iso(-2 * HOUR),
    });
    expect(halfWindow.status).toBe(422);
    expect(JSON.stringify(halfWindow.body)).toContain('banner_window_invalid');
    // A nonexistent replacement target is refused.
    const badTarget = await call('patch', `${BASE}/admin/banners/${a.id}`, admin.token).send({
      linkTarget: randomUUID(),
    });
    expect(badTarget.status).toBe(422);
    expect(JSON.stringify(badTarget.body)).toContain('link_target_not_found');

    // Window edit into the past removes it publicly; clearing the
    // bound and the link brings it back.
    const expired = await call('patch', `${BASE}/admin/banners/${a.id}`, admin.token).send({
      startsAt: iso(-48 * HOUR),
      endsAt: iso(-HOUR),
    });
    expect(expired.status).toBe(200);
    expect((expired.body as BannerBody).state).toBe('expired');
    ({ banners } = await publicBanners());
    expect(ours(banners, [a.id])).toEqual([]);

    const revived = await call('patch', `${BASE}/admin/banners/${a.id}`, admin.token).send({
      endsAt: null,
      linkType: 'none',
      linkTarget: null,
    });
    expect(revived.status, JSON.stringify(revived.body)).toBe(200);
    expect((revived.body as BannerBody).state).toBe('live');
    expect((revived.body as BannerBody).linkTarget).toBeNull();
    ({ banners } = await publicBanners());
    expect(ours(banners, [a.id])).toEqual([a.id]);

    // A patch that changes nothing writes no audit row.
    const updatesBefore = await auditCount(a.id, 'banner.update');
    expect(updatesBefore).toBe(2); // expire + revive; refusals wrote none
    const noop = await call('patch', `${BASE}/admin/banners/${a.id}`, admin.token).send({
      sortOrder: 91401,
    });
    expect(noop.status).toBe(200);
    expect(await auditCount(a.id, 'banner.update')).toBe(updatesBefore);

    // Empty patch is a validation error; unknown id is 404.
    expect(
      (await call('patch', `${BASE}/admin/banners/${a.id}`, admin.token).send({})).status,
    ).toBe(422);
    expect(
      (
        await call('patch', `${BASE}/admin/banners/${randomUUID()}`, admin.token).send({
          sortOrder: 1,
        })
      ).status,
    ).toBe(404);
  });

  it('DELETE removes the banner publicly and for admins, audited once', async () => {
    const admin = await makeUser('admin');
    const image = await confirmedUpload(admin.token);
    const banner = await createBanner(admin.token, image.uploadId);

    let { banners } = await publicBanners();
    expect(ours(banners, [banner.id])).toEqual([banner.id]);

    const deleted = await call('delete', `${BASE}/admin/banners/${banner.id}`, admin.token);
    expect(deleted.status, JSON.stringify(deleted.body)).toBe(200);
    expect((deleted.body as BannerBody).id).toBe(banner.id);
    expect((deleted.body as BannerBody).titleEn).toBe(banner.titleEn);

    ({ banners } = await publicBanners());
    expect(ours(banners, [banner.id])).toEqual([]);
    expect((await call('get', `${BASE}/admin/banners/${banner.id}`, admin.token)).status).toBe(404);
    expect((await call('delete', `${BASE}/admin/banners/${banner.id}`, admin.token)).status).toBe(
      404,
    );
    expect(await auditCount(banner.id, 'banner.delete')).toBe(1);
    expect(await auditCount(banner.id, 'banner.create')).toBe(1);
  });

  it('non-admin is 403 on every admin route; cookie writes need CSRF', async () => {
    const admin = await makeUser('admin', { withPassword: true });
    const customer = await makeUser('customer');
    const owner = await makeUser('store_owner');
    const image = await confirmedUpload(admin.token);
    const banner = await createBanner(admin.token, image.uploadId);
    const body = {
      titleEn: `Banner ${RUN} nope`,
      titleNe: 'ताजा',
      imageUploadId: image.uploadId,
    };

    for (const token of [customer.token, owner.token]) {
      expect((await call('get', `${BASE}/admin/banners`, token)).status).toBe(403);
      expect((await call('get', `${BASE}/admin/banners/${banner.id}`, token)).status).toBe(403);
      expect((await call('post', `${BASE}/admin/banners`, token).send(body)).status).toBe(403);
      expect(
        (await call('patch', `${BASE}/admin/banners/${banner.id}`, token).send({ sortOrder: 1 }))
          .status,
      ).toBe(403);
      expect((await call('delete', `${BASE}/admin/banners/${banner.id}`, token)).status).toBe(403);
    }
    expect((await call('get', `${BASE}/admin/banners`)).status).toBe(401);
    // The carousel itself is public.
    expect((await call('get', `${BASE}/banners`)).status).toBe(200);

    // Cookie session via console login + TOTP enrollment (T2.13),
    // as in the categories suite.
    const login = await call('post', `${BASE}/auth/console/login`).send({
      identifier: admin.phone,
      password: PASSWORD,
    });
    expect(login.status, JSON.stringify(login.body)).toBe(200);
    expect(login.body.mfaEnrollmentRequired).toBe(true);
    const enrollToken = login.body.enrollToken as string;
    const started = await call('post', `${BASE}/auth/console/totp/enroll/start`).send({
      enrollToken,
    });
    expect(started.status, JSON.stringify(started.body)).toBe(200);
    const secret = base32Decode(started.body.secretBase32 as string) as Buffer;
    const confirmed = await call('post', `${BASE}/auth/console/totp/enroll/confirm`).send({
      code: totpCodeForStep(secret, totpStep(new Date())),
      enrollToken,
    });
    expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(200);
    const setCookie = (confirmed.headers['set-cookie'] as string[] | undefined) ?? [];
    const cookies = new Map(
      setCookie.map((line) => {
        const pair = line.split(';')[0] as string;
        const eq = pair.indexOf('=');
        return [pair.slice(0, eq), decodeURIComponent(pair.slice(eq + 1))] as const;
      }),
    );
    const cookieHeader = [...cookies.entries()].map(([n, v]) => `${n}=${v}`).join('; ');

    const noCsrf = await call('post', `${BASE}/admin/banners`)
      .set('Cookie', cookieHeader)
      .send(body);
    expect(noCsrf.status).toBe(403);
    expect(noCsrf.body.code).toBe('CSRF_INVALID');

    const withCsrf = await call('post', `${BASE}/admin/banners`)
      .set('Cookie', cookieHeader)
      .set('X-CSRF-Token', cookies.get('et_csrf') as string)
      .send(body);
    expect(withCsrf.status, JSON.stringify(withCsrf.body)).toBe(201);
    createdBanners.push(withCsrf.body.id as string);
  });
});
