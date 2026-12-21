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
 * T3.05 acceptance over real HTTP against real PostgreSQL:
 *
 *   - admin CRUD with bilingual names required, derived/explicit
 *     slugs (`SLUG_TAKEN` on an explicit collision, suffixing on a
 *     derived one), flat keyset list with the parent filter;
 *   - the public tree: active only, nested, sibling order, an
 *     inactive ancestor hiding its subtree while the admin still
 *     sees it; `DELETE` deactivates without cascading and
 *     reactivation restores the subtree;
 *   - reparent cycle (self and descendant) and depth-cap refusals
 *     are 422, proven against the recursive CTEs;
 *   - image attach: own confirmed `category_image` works, another
 *     user's key is 422, `null` clears;
 *   - non-admin 403 on every admin route, cookie CSRF on writes,
 *     audit rows counted.
 *
 * Fixtures create their own categories with run-unique names/slugs
 * (the migration seeds eight roots, which the public tree also
 * carries — assertions look for this run's nodes, never the whole
 * tree) and delete them afterwards. Skips cleanly without
 * `etarkari_test`, like every DB suite.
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

interface CategoryBody {
  id: string;
  parentId: string | null;
  nameEn: string;
  nameNe: string;
  slug: string;
  sortOrder: number;
  isActive: boolean;
  imageFileKey: string | null;
  imageUrl: string | null;
}

interface TreeNode {
  id: string;
  parentId: string | null;
  nameEn: string;
  slug: string;
  sortOrder: number;
  imageUrl: string | null;
  children: TreeNode[];
}

describeDb('categories (e2e)', () => {
  let app: INestApplication;
  let helper: TestDb;
  let tokens: TokenService;
  let storageDir: string;
  const createdUsers: string[] = [];
  const createdCategories: string[] = [];
  const phones: string[] = [];
  const savedEnv = { ...process.env };
  let ipCounter = 0;

  function nextIp(): string {
    ipCounter += 1;
    return `198.51.103.${(ipCounter % 250) + 1}`;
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

  async function createCategory(
    token: string,
    overrides: Record<string, unknown> = {},
  ): Promise<CategoryBody> {
    const label = randomUUID().slice(0, 8);
    const res = await call('post', `${BASE}/admin/categories`, token).send({
      nameEn: `Cat ${RUN} ${label}`,
      nameNe: 'तरकारी समूह',
      ...overrides,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const body = res.body as CategoryBody;
    createdCategories.push(body.id);
    return body;
  }

  async function publicTree(): Promise<{ nodes: TreeNode[]; cacheControl: string }> {
    const res = await call('get', `${BASE}/categories`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return {
      nodes: res.body as TreeNode[],
      cacheControl: String(res.headers['cache-control'] ?? ''),
    };
  }

  function findInTree(nodes: TreeNode[], id: string): TreeNode | undefined {
    for (const node of nodes) {
      if (node.id === id) return node;
      const found = findInTree(node.children, id);
      if (found) return found;
    }
    return undefined;
  }

  async function auditCount(categoryId: string, action: string): Promise<number> {
    const rows = await helper.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM audit_logs WHERE entity_id = $1 AND action = $2',
      [categoryId, action],
    );
    return Number(rows[0]?.count ?? 0);
  }

  beforeAll(async () => {
    helper = openTestDb();
    storageDir = await mkdtemp(path.join(tmpdir(), 'etarkari-categories-e2e-'));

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
      // This run's categories go away (audit rows keep the ids; they
      // are evidence, not fixtures). Unparent first so the self-FK
      // does not order the delete.
      if (createdCategories.length > 0) {
        await helper
          .query('UPDATE categories SET parent_id = NULL WHERE id = ANY($1::uuid[])', [
            createdCategories,
          ])
          .catch(() => undefined);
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

  it('admin CRUD: bilingual names, slug derivation/suffixing, SLUG_TAKEN, list + pagination', async () => {
    const admin = await makeUser('admin');

    // Both names required: a missing Nepali name is 422, never copied.
    const noNe = await call('post', `${BASE}/admin/categories`, admin.token).send({
      nameEn: `Cat ${RUN} NoNepali`,
    });
    expect(noNe.status).toBe(422);
    const noEn = await call('post', `${BASE}/admin/categories`, admin.token).send({
      nameNe: 'तरकारी',
    });
    expect(noEn.status).toBe(422);

    const root = await createCategory(admin.token, {
      nameEn: `Cat ${RUN} Vegetables`,
      nameNe: 'तरकारी',
      sortOrder: 90001,
    });
    expect(root.slug).toBe(`cat-${RUN}-vegetables`);
    expect(root.parentId).toBeNull();
    expect(root.isActive).toBe(true);

    // Derived slug collision suffixes instead of failing.
    const namesake = await createCategory(admin.token, {
      nameEn: `Cat ${RUN} Vegetables`,
      nameNe: 'तरकारी',
    });
    expect(namesake.slug).toBe(`cat-${RUN}-vegetables-2`);

    // Explicit slug collision is the 409.
    const explicit = await call('post', `${BASE}/admin/categories`, admin.token).send({
      nameEn: `Cat ${RUN} Explicit`,
      nameNe: 'तरकारी',
      slug: root.slug,
    });
    expect(explicit.status).toBe(409);
    expect(explicit.body.code).toBe('SLUG_TAKEN');

    // Reserved explicit slug is a validation error.
    const reserved = await call('post', `${BASE}/admin/categories`, admin.token).send({
      nameEn: `Cat ${RUN} Reserved`,
      nameNe: 'तरकारी',
      slug: 'admin',
    });
    expect(reserved.status).toBe(422);
    expect(JSON.stringify(reserved.body)).toContain('slug_reserved');

    // Children append sortOrder after siblings when omitted.
    const childA = await createCategory(admin.token, { parentId: root.id, sortOrder: 5 });
    const childB = await createCategory(admin.token, { parentId: root.id });
    expect(childB.sortOrder).toBe(6);

    const got = await call('get', `${BASE}/admin/categories/${childA.id}`, admin.token);
    expect(got.status).toBe(200);
    expect((got.body as CategoryBody).parentId).toBe(root.id);
    const missing = await call('get', `${BASE}/admin/categories/${randomUUID()}`, admin.token);
    expect(missing.status).toBe(404);

    // Parent filter + keyset walk over the children.
    const childC = await createCategory(admin.token, { parentId: root.id, sortOrder: 7 });
    const page1 = await call(
      'get',
      `${BASE}/admin/categories?parentId=${root.id}&limit=2`,
      admin.token,
    );
    expect(page1.status).toBe(200);
    expect((page1.body.items as CategoryBody[]).map((c) => c.id)).toEqual([childA.id, childB.id]);
    expect(page1.body.nextCursor).toBeTruthy();
    const page2 = await call(
      'get',
      `${BASE}/admin/categories?parentId=${root.id}&limit=2&cursor=${encodeURIComponent(page1.body.nextCursor)}`,
      admin.token,
    );
    expect((page2.body.items as CategoryBody[]).map((c) => c.id)).toEqual([childC.id]);
    expect(page2.body.nextCursor).toBeNull();

    // Roots only, and a garbage parent filter is 422.
    const roots = await call(
      'get',
      `${BASE}/admin/categories?parentId=root&limit=100`,
      admin.token,
    );
    const rootIds = (roots.body.items as CategoryBody[]).map((c) => c.id);
    expect(rootIds).toContain(root.id);
    expect(rootIds).not.toContain(childA.id);
    const badFilter = await call('get', `${BASE}/admin/categories?parentId=banana`, admin.token);
    expect(badFilter.status).toBe(422);
    const badCursor = await call('get', `${BASE}/admin/categories?cursor=banana`, admin.token);
    expect(badCursor.status).toBe(422);

    // PATCH renames and re-slugs; onto a taken slug is 409.
    const renamed = await call('patch', `${BASE}/admin/categories/${childA.id}`, admin.token).send({
      nameEn: `Cat ${RUN} Leafy`,
      slug: `cat-${RUN}-leafy`,
    });
    expect(renamed.status).toBe(200);
    expect(renamed.body.slug).toBe(`cat-${RUN}-leafy`);
    const slugClash = await call(
      'patch',
      `${BASE}/admin/categories/${childA.id}`,
      admin.token,
    ).send({
      slug: root.slug,
    });
    expect(slugClash.status).toBe(409);
    expect(slugClash.body.code).toBe('SLUG_TAKEN');

    expect(await auditCount(root.id, 'category.create')).toBe(1);
    expect(await auditCount(childA.id, 'category.update')).toBe(1);
  });

  it('public tree: nested order, inactive hides subtree, DELETE deactivates without cascading', async () => {
    const admin = await makeUser('admin');
    const root = await createCategory(admin.token, { sortOrder: 90002 });
    const second = await createCategory(admin.token, {
      parentId: root.id,
      nameEn: `Cat ${RUN} Spinach`,
      sortOrder: 2,
    });
    const first = await createCategory(admin.token, {
      parentId: root.id,
      nameEn: `Cat ${RUN} Mustard`,
      sortOrder: 1,
    });
    const grandchild = await createCategory(admin.token, { parentId: first.id });

    const { nodes, cacheControl } = await publicTree();
    expect(cacheControl).toContain('public');
    expect(cacheControl).toContain('max-age=60');
    const publicRoot = findInTree(nodes, root.id);
    expect(publicRoot).toBeDefined();
    expect(publicRoot?.children.map((c) => c.id)).toEqual([first.id, second.id]);
    expect(publicRoot?.children[0]?.children.map((c) => c.id)).toEqual([grandchild.id]);
    // The seeded roots ride along (migration 0001) — the tree is the
    // whole taxonomy, not just this run's fixtures.
    expect(nodes.some((n) => n.slug === 'leafy-greens')).toBe(true);

    // DELETE deactivates the root only: children keep isActive, the
    // whole subtree leaves the public tree, the admin still sees all.
    const deactivated = await call('delete', `${BASE}/admin/categories/${root.id}`, admin.token);
    expect(deactivated.status).toBe(200);
    expect(deactivated.body.isActive).toBe(false);
    const again = await call('delete', `${BASE}/admin/categories/${root.id}`, admin.token);
    expect(again.status).toBe(200);
    expect(again.body.isActive).toBe(false);
    expect(await auditCount(root.id, 'category.deactivate')).toBe(1);

    const childAfter = await call('get', `${BASE}/admin/categories/${first.id}`, admin.token);
    expect(childAfter.body.isActive).toBe(true); // no cascade
    const hidden = await publicTree();
    expect(findInTree(hidden.nodes, root.id)).toBeUndefined();
    expect(findInTree(hidden.nodes, first.id)).toBeUndefined();
    expect(findInTree(hidden.nodes, grandchild.id)).toBeUndefined();

    // Admin list still carries the inactive root.
    const adminRoots = await call(
      'get',
      `${BASE}/admin/categories?parentId=root&limit=100`,
      admin.token,
    );
    const inactiveRoot = (adminRoots.body.items as CategoryBody[]).find((c) => c.id === root.id);
    expect(inactiveRoot?.isActive).toBe(false);

    // Reactivating restores the subtree exactly as it was.
    const reactivated = await call(
      'patch',
      `${BASE}/admin/categories/${root.id}`,
      admin.token,
    ).send({ isActive: true });
    expect(reactivated.status).toBe(200);
    const restored = await publicTree();
    expect(findInTree(restored.nodes, grandchild.id)).toBeDefined();
  });

  it('reparent guards: self/descendant cycle and depth cap are 422', async () => {
    const admin = await makeUser('admin');
    const root = await createCategory(admin.token);
    const child = await createCategory(admin.token, { parentId: root.id });
    const grandchild = await createCategory(admin.token, { parentId: child.id });

    // Creating under a grandchild would be a fourth level.
    const tooDeep = await call('post', `${BASE}/admin/categories`, admin.token).send({
      nameEn: `Cat ${RUN} TooDeep`,
      nameNe: 'तरकारी',
      parentId: grandchild.id,
    });
    expect(tooDeep.status).toBe(422);
    expect(JSON.stringify(tooDeep.body)).toContain('category_depth_exceeded');

    // Missing parent is a body-reference 422, not a 404.
    const orphan = await call('post', `${BASE}/admin/categories`, admin.token).send({
      nameEn: `Cat ${RUN} Orphan`,
      nameNe: 'तरकारी',
      parentId: randomUUID(),
    });
    expect(orphan.status).toBe(422);
    expect(JSON.stringify(orphan.body)).toContain('parent_not_found');

    // Self-parent and descendant-parent are cycles.
    for (const parentId of [root.id, child.id, grandchild.id]) {
      const cycle = await call('patch', `${BASE}/admin/categories/${root.id}`, admin.token).send({
        parentId,
      });
      expect(cycle.status).toBe(422);
      expect(JSON.stringify(cycle.body)).toContain('category_cycle');
    }

    // Moving the two-level subtree (child+grandchild) under another
    // child would put the grandchild at depth four.
    const otherRoot = await createCategory(admin.token);
    const otherChild = await createCategory(admin.token, { parentId: otherRoot.id });
    const deepMove = await call('patch', `${BASE}/admin/categories/${child.id}`, admin.token).send({
      parentId: otherChild.id,
    });
    expect(deepMove.status).toBe(422);
    expect(JSON.stringify(deepMove.body)).toContain('category_depth_exceeded');

    // Moving it under the other root fits exactly (depths 2 and 3);
    // moving to the root always fits.
    const fits = await call('patch', `${BASE}/admin/categories/${child.id}`, admin.token).send({
      parentId: otherRoot.id,
    });
    expect(fits.status, JSON.stringify(fits.body)).toBe(200);
    expect(fits.body.parentId).toBe(otherRoot.id);
    const toRoot = await call('patch', `${BASE}/admin/categories/${child.id}`, admin.token).send({
      parentId: null,
    });
    expect(toRoot.status).toBe(200);
    expect(toRoot.body.parentId).toBeNull();
  });

  it('image attach: own confirmed category_image works, foreign key 422, null clears', async () => {
    const admin = await makeUser('admin');
    const other = await makeUser('admin');

    async function confirmedImage(token: string): Promise<string> {
      const grant = await call('post', `${BASE}/me/uploads`, token).send({
        purpose: 'category_image',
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
      expect(confirm.status).toBe(200);
      return grant.body.fileKey as string;
    }

    const ownKey = await confirmedImage(admin.token);
    const category = await createCategory(admin.token, { imageFileKey: ownKey });
    expect(category.imageFileKey).toBe(ownKey);
    expect(category.imageUrl).toBe(`${BASE}/uploads/${ownKey}`);

    const foreignKey = await confirmedImage(other.token);
    const rejected = await call(
      'patch',
      `${BASE}/admin/categories/${category.id}`,
      admin.token,
    ).send({ imageFileKey: foreignKey });
    expect(rejected.status).toBe(422);
    expect(rejected.body.params.fields).toEqual([
      { field: 'imageFileKey', rule: 'not_owned_confirmed_upload' },
    ]);

    const cleared = await call(
      'patch',
      `${BASE}/admin/categories/${category.id}`,
      admin.token,
    ).send({ imageFileKey: null });
    expect(cleared.status).toBe(200);
    expect(cleared.body.imageFileKey).toBeNull();
    expect(cleared.body.imageUrl).toBeNull();
  });

  it('non-admin is 403 on every admin route; cookie writes need CSRF', async () => {
    const admin = await makeUser('admin', { withPassword: true });
    const customer = await makeUser('customer');
    const owner = await makeUser('store_owner');
    const category = await createCategory(admin.token);

    for (const token of [customer.token, owner.token]) {
      expect((await call('get', `${BASE}/admin/categories`, token)).status).toBe(403);
      expect((await call('get', `${BASE}/admin/categories/${category.id}`, token)).status).toBe(
        403,
      );
      expect(
        (
          await call('post', `${BASE}/admin/categories`, token).send({
            nameEn: `Cat ${RUN} Nope`,
            nameNe: 'तरकारी',
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await call('patch', `${BASE}/admin/categories/${category.id}`, token).send({
            sortOrder: 1,
          })
        ).status,
      ).toBe(403);
      expect((await call('delete', `${BASE}/admin/categories/${category.id}`, token)).status).toBe(
        403,
      );
    }
    expect((await call('get', `${BASE}/admin/categories`)).status).toBe(401);

    // An admin cookie session only exists after TOTP enrollment
    // (T2.13): password login answers an enroll token and no
    // cookies, enrollment confirm issues the session cookies.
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
    const body = { nameEn: `Cat ${RUN} Csrf`, nameNe: 'तरकारी' };

    const noCsrf = await call('post', `${BASE}/admin/categories`)
      .set('Cookie', cookieHeader)
      .send(body);
    expect(noCsrf.status).toBe(403);
    expect(noCsrf.body.code).toBe('CSRF_INVALID');

    const withCsrf = await call('post', `${BASE}/admin/categories`)
      .set('Cookie', cookieHeader)
      .set('X-CSRF-Token', cookies.get('et_csrf') as string)
      .send(body);
    expect(withCsrf.status, JSON.stringify(withCsrf.body)).toBe(201);
    createdCategories.push(withCsrf.body.id as string);
  });
});
