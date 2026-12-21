import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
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
  openTestDb,
  releaseUsers,
  testDatabaseUrl,
  testOwnerDatabaseUrl,
  uniquePhone,
  type TestDb,
} from './db-test-helper.js';

/**
 * T7.02 acceptance, over real HTTP against a real database:
 *
 *   - admin reads exactly the eleven allowlisted keys with
 *     defaults/descriptions; an internal settings row is exposed
 *     neither there nor on the public config;
 *   - a valid patch is reflected in the admin read and in
 *     `GET /app/config` immediately (no cache);
 *   - invalid shape / unknown key / out-of-bounds is a 422 naming
 *     the key, and the patch is atomic — the valid half of a
 *     refused patch is not written;
 *   - a no-op patch (empty, or already-current values) succeeds
 *     and writes no audit rows;
 *   - `cod_enabled=false` blocks COD placement and re-enabling
 *     restores it; `maintenance_mode=true` is visible on the
 *     public config, refuses new placement with 503
 *     `MAINTENANCE_MODE`, and still answers an idempotent replay;
 *   - non-admin is 403, anonymous 401;
 *   - audit is exact: one API `settings.update` row per patch
 *     (changed keys old → new, support phone masked) beside one
 *     DB-trigger `platform_settings.update` snapshot per changed
 *     key.
 *
 * Settings are global state shared with every other suite, so
 * the suite snapshots all eleven values up front, restores each
 * flip in a `finally`, and restores the snapshot again in
 * `afterAll` — a failed assertion must not leave COD or
 * maintenance flipped for the next file.
 */

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

const BASE = '/api/v1';
const ALLOWLIST = [
  'cod_enabled',
  'maintenance_mode',
  'default_store_commission_pct',
  'default_rider_commission_pct',
  'weight_tolerance_pct',
  'order_accept_timeout_minutes',
  'dispatch_radius_m',
  'stale_ready_order_alert_minutes',
  'support_phone',
  'default_language',
  'min_app_version',
];

interface SettingBody {
  key: string;
  value: unknown;
  defaultValue: unknown;
  description: string;
  updatedAt: string | null;
  updatedBy: string | null;
}

describeDb('admin platform settings (e2e)', () => {
  let app: INestApplication;
  let helper: TestDb;
  let ownerPool: pg.Pool;
  let tokens: TokenService;
  const createdUsers: string[] = [];
  const savedEnv = { ...process.env };
  const run = randomUUID().slice(0, 8);
  let ipCounter = 0;
  let keyCounter = 0;
  /** The eleven values as found, restored in afterAll. */
  let snapshot = new Map<string, unknown>();

  function http(method: 'get' | 'patch' | 'post', path: string) {
    ipCounter += 1;
    return request(app.getHttpServer())
      [method](path)
      .set('X-Forwarded-For', `198.51.100.${(ipCounter % 250) + 1}`);
  }
  function bearer(token: string) {
    return { Authorization: `Bearer ${token}` };
  }

  async function makeUser(role: string): Promise<{ id: string; token: string }> {
    const rows = await helper.query<{ id: string }>(
      `INSERT INTO users (phone, full_name, role, status, phone_verified_at)
       VALUES ($1, $2, $3, 'active', now()) RETURNING id`,
      [uniquePhone(), `Admin Settings ${run}`, role],
    );
    const id = rows[0]?.id as string;
    createdUsers.push(id);
    const { token } = await tokens.sign({
      userId: id,
      role: role as 'admin',
      sessionId: randomUUID(),
    });
    return { id, token };
  }

  let admin: { id: string; token: string };
  let customer: { id: string; token: string; addressId: string };
  let storeId: string;
  let variantId: string;

  async function getSettings(token = admin.token): Promise<SettingBody[]> {
    const res = await http('get', `${BASE}/admin/settings`).set(bearer(token));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body.settings as SettingBody[];
  }

  async function settingValue(key: string): Promise<unknown> {
    const settings = await getSettings();
    return settings.find((setting) => setting.key === key)?.value;
  }

  function patchSettings(body: Record<string, unknown>, token = admin.token) {
    return http('patch', `${BASE}/admin/settings`).set(bearer(token)).send(body);
  }

  async function getConfig(): Promise<Record<string, unknown>> {
    const res = await http('get', `${BASE}/app/config`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body as Record<string, unknown>;
  }

  function placeCod(key?: string) {
    keyCounter += 1;
    return http('post', `${BASE}/me/orders`)
      .set(bearer(customer.token))
      .set('Idempotency-Key', key ?? `${run}-order-${keyCounter}`)
      .send({
        storeId,
        items: [{ variantId, quantity: '1' }],
        addressId: customer.addressId,
        paymentMethod: 'cod',
      });
  }

  async function auditWatermark(): Promise<string> {
    const rows = await helper.query<{ id: string }>(
      'SELECT COALESCE(max(id), 0)::text AS id FROM audit_logs',
    );
    return rows[0]?.id as string;
  }

  async function auditRowsSince(
    watermark: string,
    action: string,
  ): Promise<Array<{ actor: string; oldData: unknown; newData: unknown }>> {
    return helper.query(
      `SELECT actor_user_id AS actor, old_data AS "oldData", new_data AS "newData"
         FROM audit_logs
        WHERE id > $1::bigint AND action = $2 AND actor_user_id = $3
        ORDER BY id`,
      [watermark, action, admin.id],
    );
  }

  beforeAll(async () => {
    helper = openTestDb();
    ownerPool = new pg.Pool({ connectionString: testOwnerDatabaseUrl, max: 1 });

    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = testDatabaseUrl;
    process.env.SMS_PROVIDER = 'log';
    process.env.SMS_VERIFICATION_ENABLED = 'true';
    process.env.DEV_FIXED_OTP = '123456';
    process.env.JWT_ACCESS_SECRET = 'test-access-secret-at-least-32-bytes-long';
    process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-at-least-32-bytes-long';
    process.env.HMAC_KEY = 'test-hmac-key-at-least-32-bytes-long-value';
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
    process.env.ENCRYPTION_KEY_VERSION = '1';
    delete process.env.ENCRYPTION_KEY_PREVIOUS;
    delete process.env.ENCRYPTION_KEY_PREVIOUS_VERSIONS;
    process.env.COOKIE_SECURE = 'false';
    delete process.env.COOKIE_DOMAIN;
    delete process.env.REDIS_URL;

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    app.setGlobalPrefix(API_GLOBAL_PREFIX, { exclude: [...GLOBAL_PREFIX_EXEMPT_ROUTES] });
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();
    tokens = app.get(TokenService);
    admin = await makeUser('admin');

    const rows = await helper.query<{ key: string; value: unknown }>(
      'SELECT key, value FROM platform_settings WHERE key = ANY($1::text[])',
      [ALLOWLIST],
    );
    snapshot = new Map(rows.map((row) => [row.key, row.value]));

    // Order fixture: approved open store, one stocked variant, a
    // customer with an address at the store's pin.
    const owner = await makeUser('store_owner');
    const suffix = randomUUID().slice(0, 8);
    const store = await ownerPool.query<{ id: string }>(
      `INSERT INTO stores (owner_id, name_en, name_ne, slug, phone, email, address_text,
                           location, status, is_open)
       VALUES ($1, $2, $2, $3, '+9779800000002', $4, 'Main Road',
               ST_SetSRID(ST_MakePoint(80.589, 28.687), 4326)::geography, 'approved', true)
       RETURNING id`,
      [owner.id, `Settings Store ${suffix}`, `settings-store-${suffix}`, `s-${suffix}@example.com`],
    );
    storeId = store.rows[0]?.id as string;
    await ownerPool.query(
      'INSERT INTO delivery_fee_tiers (store_id, up_to_distance_m, fee) VALUES ($1, 5000, 0)',
      [storeId],
    );
    const product = await ownerPool.query<{ id: string }>(
      `INSERT INTO products (store_id, name_en, name_ne, base_unit)
       VALUES ($1, 'Fixture Tomato', 'Fixture Tomato', 'kg') RETURNING id`,
      [storeId],
    );
    const productId = product.rows[0]?.id as string;
    const variant = await ownerPool.query<{ id: string }>(
      `INSERT INTO product_variants (product_id, name_en, name_ne, unit, base_qty, price)
       VALUES ($1, 'Per kg', 'Per kg', 'kg', 1, 100) RETURNING id`,
      [productId],
    );
    variantId = variant.rows[0]?.id as string;
    await ownerPool.query(
      `INSERT INTO inventory_movements (product_id, reason, qty_change)
       VALUES ($1, 'restock', 100)`,
      [productId],
    );

    const customerUser = await makeUser('customer');
    const address = await helper.query<{ id: string }>(
      `INSERT INTO addresses (user_id, label, recipient_name, recipient_phone,
                              address_text, location)
       VALUES ($1, 'Home', 'Settings Customer', $2, 'Main Road, Kathmandu',
               ST_SetSRID(ST_MakePoint(80.589, 28.687), 4326)::geography)
       RETURNING id`,
      [customerUser.id, uniquePhone()],
    );
    customer = { ...customerUser, addressId: address[0]?.id as string };
  });

  afterAll(async () => {
    // Restore the snapshot whatever happened above.
    for (const [key, value] of snapshot) {
      await helper
        .query(
          `INSERT INTO platform_settings (key, value) VALUES ($1, $2::jsonb)
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = NULL`,
          [key, JSON.stringify(value)],
        )
        .catch(() => undefined);
    }
    await app?.close();
    await releaseUsers(helper, createdUsers);
    await ownerPool.end();
    await helper.close();
    for (const key of Object.keys(process.env)) {
      if (!(key in savedEnv)) delete process.env[key];
    }
    Object.assign(process.env, savedEnv);
  });

  it('admin reads exactly the allowlist with defaults; internal rows stay hidden', async () => {
    await ownerPool.query(
      `INSERT INTO platform_settings (key, value, description)
       VALUES ('internal_probe', '"secret"'::jsonb, 'not allowlisted')
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    );
    try {
      const settings = await getSettings();
      expect(settings.map((setting) => setting.key)).toEqual(ALLOWLIST);
      const byKey = new Map(settings.map((setting) => [setting.key, setting]));
      expect(byKey.get('cod_enabled')?.defaultValue).toBe(true);
      expect(byKey.get('maintenance_mode')?.defaultValue).toBe(false);
      expect(byKey.get('dispatch_radius_m')?.defaultValue).toBe(5000);
      expect(byKey.get('min_app_version')?.defaultValue).toEqual({
        android: '1.0.0',
        ios: '1.0.0',
      });
      for (const setting of settings) {
        expect(setting.description.length).toBeGreaterThan(0);
        expect(setting).toHaveProperty('updatedAt');
        expect(setting).toHaveProperty('updatedBy');
      }
      const config = await getConfig();
      expect(JSON.stringify(config)).not.toContain('internal_probe');
      expect(JSON.stringify(config)).not.toContain('secret');
      expect(Object.keys(config).sort()).toEqual(
        [
          'codEnabled',
          'defaultLanguage',
          'esewaEnabled',
          'khaltiEnabled',
          'maintenance',
          'maintenanceMode',
          'minAppVersion',
          'supportPhone',
        ].sort(),
      );
    } finally {
      await ownerPool.query("DELETE FROM platform_settings WHERE key = 'internal_probe'");
    }
  });

  it('a valid patch is reflected in the admin read and public config immediately', async () => {
    const before = {
      support_phone: await settingValue('support_phone'),
      default_language: await settingValue('default_language'),
      dispatch_radius_m: await settingValue('dispatch_radius_m'),
    };
    const language = before.default_language === 'en' ? 'ne' : 'en';
    try {
      const res = await patchSettings({
        support_phone: '9812345678',
        default_language: language,
        dispatch_radius_m: 7500,
      });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      const patched = new Map(
        (res.body.settings as SettingBody[]).map((setting) => [setting.key, setting]),
      );
      expect(patched.get('support_phone')?.value).toBe('+9779812345678');
      expect(patched.get('support_phone')?.updatedBy).toBe(admin.id);
      expect(patched.get('default_language')?.value).toBe(language);
      expect(patched.get('dispatch_radius_m')?.value).toBe(7500);

      expect(await settingValue('support_phone')).toBe('+9779812345678');
      const config = await getConfig();
      expect(config.supportPhone).toBe('+9779812345678');
      expect(config.defaultLanguage).toBe(language);
    } finally {
      const restore = await patchSettings(before as Record<string, unknown>);
      expect(restore.status).toBe(200);
    }
  });

  it('invalid shape, unknown key and out-of-bounds are 422 naming the key, atomically', async () => {
    const radiusBefore = await settingValue('dispatch_radius_m');

    const badShape = await patchSettings({ dispatch_radius_m: 9999, cod_enabled: 'no' });
    expect(badShape.status).toBe(422);
    expect(badShape.body.code).toBe('VALIDATION_ERROR');
    expect(badShape.body.params.fields).toContainEqual(
      expect.objectContaining({ field: 'cod_enabled' }),
    );
    expect(await settingValue('dispatch_radius_m')).toBe(radiusBefore);

    const unknown = await patchSettings({ dispatch_radius_m: 9999, internal_probe: true });
    expect(unknown.status).toBe(422);
    expect(JSON.stringify(unknown.body.params.fields)).toContain('internal_probe');
    expect(await settingValue('dispatch_radius_m')).toBe(radiusBefore);

    const outOfBounds = await patchSettings({ weight_tolerance_pct: 500 });
    expect(outOfBounds.status).toBe(422);
    expect(outOfBounds.body.params.fields).toContainEqual(
      expect.objectContaining({ field: 'weight_tolerance_pct' }),
    );

    const badPhone = await patchSettings({ support_phone: '12345' });
    expect(badPhone.status).toBe(422);
    expect(badPhone.body.params.fields).toContainEqual(
      expect.objectContaining({ field: 'support_phone', rule: 'phone_invalid' }),
    );
  });

  it('a no-op patch succeeds and writes no audit rows', async () => {
    const watermark = await auditWatermark();
    const empty = await patchSettings({});
    expect(empty.status).toBe(200);
    const current = await settingValue('dispatch_radius_m');
    const same = await patchSettings({ dispatch_radius_m: current });
    expect(same.status).toBe(200);
    expect(await auditRowsSince(watermark, 'settings.update')).toEqual([]);
    expect(await auditRowsSince(watermark, 'platform_settings.update')).toEqual([]);
  });

  it('cod_enabled=false blocks COD placement; re-enabling restores it', async () => {
    const off = await patchSettings({ cod_enabled: false });
    expect(off.status).toBe(200);
    try {
      expect((await getConfig()).codEnabled).toBe(false);
      const refused = await placeCod();
      expect(refused.status).toBe(422);
      expect(refused.body.code).toBe('PAYMENT_METHOD_UNAVAILABLE');
    } finally {
      const on = await patchSettings({ cod_enabled: true });
      expect(on.status).toBe(200);
    }
    expect((await getConfig()).codEnabled).toBe(true);
    const placed = await placeCod();
    expect(placed.status, JSON.stringify(placed.body)).toBe(201);
  });

  it('maintenance is visible on config, refuses new placement, answers replays', async () => {
    const replayKey = `${run}-replay-1`;
    const placed = await placeCod(replayKey);
    expect(placed.status, JSON.stringify(placed.body)).toBe(201);

    const on = await patchSettings({ maintenance_mode: true });
    expect(on.status).toBe(200);
    try {
      const config = await getConfig();
      expect(config.maintenance).toBe(true);
      expect(config.maintenanceMode).toBe(true);

      const refused = await placeCod();
      expect(refused.status).toBe(503);
      expect(refused.body.code).toBe('MAINTENANCE_MODE');

      // A retry of the order placed before the switch still
      // answers it — maintenance stops new work, not retries.
      const replay = await placeCod(replayKey);
      expect(replay.status, JSON.stringify(replay.body)).toBe(200);
      expect(replay.body.id).toBe(placed.body.id);
    } finally {
      const off = await patchSettings({ maintenance_mode: false });
      expect(off.status).toBe(200);
    }
    const config = await getConfig();
    expect(config.maintenance).toBe(false);
    expect(config.maintenanceMode).toBe(false);
    const after = await placeCod();
    expect(after.status, JSON.stringify(after.body)).toBe(201);
  });

  it('non-admin is 403 and anonymous is 401 on both operations', async () => {
    const anonymous = await http('get', `${BASE}/admin/settings`);
    expect(anonymous.status).toBe(401);
    const refused = await http('get', `${BASE}/admin/settings`).set(bearer(customer.token));
    expect(refused.status).toBe(403);
    const refusedPatch = await patchSettings({ cod_enabled: false }, customer.token);
    expect(refusedPatch.status).toBe(403);
    expect(await settingValue('cod_enabled')).toBe(true);
  });

  it('audit is exact: one settings.update beside one trigger snapshot per key', async () => {
    const before = {
      support_phone: await settingValue('support_phone'),
      stale_ready_order_alert_minutes: await settingValue('stale_ready_order_alert_minutes'),
    };
    const stale = before.stale_ready_order_alert_minutes === 20 ? 15 : 20;
    const watermark = await auditWatermark();
    try {
      const res = await patchSettings({
        support_phone: '9801234567',
        stale_ready_order_alert_minutes: stale,
      });
      expect(res.status, JSON.stringify(res.body)).toBe(200);

      const apiRows = await auditRowsSince(watermark, 'settings.update');
      expect(apiRows).toHaveLength(1);
      expect(apiRows[0]?.actor).toBe(admin.id);
      expect(apiRows[0]?.newData).toEqual({
        support_phone: '+977******4567',
        stale_ready_order_alert_minutes: stale,
      });
      expect(apiRows[0]?.oldData).toMatchObject({
        stale_ready_order_alert_minutes: before.stale_ready_order_alert_minutes,
      });
      // The full support number never enters the API audit row.
      expect(JSON.stringify(apiRows[0])).not.toContain('9801234567');

      const triggerRows = await auditRowsSince(watermark, 'platform_settings.update');
      expect(triggerRows).toHaveLength(2);
      const triggerKeys = triggerRows.map((row) => (row.newData as { key: string }).key).sort();
      expect(triggerKeys).toEqual(['stale_ready_order_alert_minutes', 'support_phone']);
      for (const row of triggerRows) {
        expect(row.actor).toBe(admin.id);
        expect((row.newData as { updated_by: string }).updated_by).toBe(admin.id);
      }
    } finally {
      const restore = await patchSettings(before as Record<string, unknown>);
      expect(restore.status).toBe(200);
    }
  });
});
