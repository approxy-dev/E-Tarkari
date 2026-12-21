import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { TokenService } from '../src/auth/token.service.js';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter.js';
import { configureBodyParsers } from '../src/http/body-parsers.js';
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
 * T5.04 wallet acceptance against the real (stub) providers:
 *
 *   - a first read answers balance `0.00`, NPR, empty ledger —
 *     and creates no wallet row (the ledger trigger creates it
 *     lazily; the app role cannot insert one);
 *   - seeded ledger entries render newest first with signed
 *     amounts and running `balanceAfter`, keyset pages walk
 *     the whole history, and the ledger sums to the balance;
 *   - top-up initiation through either stub answers 501 and
 *     rolls back whole: no payment row, no audit row, balance
 *     untouched, and the same key may be retried (it created
 *     nothing to replay);
 *   - bounds (NPR 10–100,000), shape and key refusals are 422;
 *   - isolation: another customer's wallet is their own;
 *     anonymous 401, rider 403, cookie without CSRF 403.
 *
 * The simulated-provider half (pending + redirect, callback
 * crediting exactly once) is `wallet-topup.e2e.test.ts`.
 * Skips cleanly without `etarkari_test`.
 */

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

const BASE = '/api/v1';
const CODE = '123456';
const HMAC_KEY = 'test-hmac-key-at-least-32-bytes-long-value';

interface LedgerEntryBody {
  id: string;
  reason: string;
  amount: string;
  balanceAfter: string;
  orderId: string | null;
  paymentId: string | null;
  createdAt: string;
}

interface WalletBody {
  balance: string;
  currency: string;
  ledger: { items: LedgerEntryBody[]; nextCursor: string | null };
}

describeDb('wallet (e2e)', () => {
  let app: INestApplication;
  let helper: TestDb;
  let tokens: TokenService;
  let storageDir: string;
  const createdUsers: string[] = [];
  const savedEnv = { ...process.env };
  let ipCounter = 0;
  let keyCounter = 0;
  let riderToken = '';

  const token = `wal${randomUUID().replace(/-/g, '').slice(0, 10)}`;

  function nextIp(): string {
    ipCounter += 1;
    return `198.51.112.${(ipCounter % 250) + 1}`;
  }

  function nextKey(): string {
    keyCounter += 1;
    return `${token}-key-${keyCounter}`;
  }

  function call(method: 'get' | 'post', path: string, auth?: string) {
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

  async function getWallet(auth: string, query = ''): Promise<WalletBody> {
    const res = await call('get', `${BASE}/me/wallet${query}`, auth);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body as WalletBody;
  }

  function topup(auth: string, body: Record<string, unknown>, key: string | null = nextKey()) {
    const req = call('post', `${BASE}/me/wallet/topup`, auth);
    if (key !== null) req.set('Idempotency-Key', key);
    return req.send(body);
  }

  async function countRows(sql: string, params: unknown[]): Promise<number> {
    const rows = await helper.query<{ count: string }>(sql, params);
    return Number(rows[0].count);
  }

  /** A manual ledger entry, as an admin credit / placement debit would leave it. */
  async function seedEntry(customerId: string, amount: string, reason: string): Promise<void> {
    await helper.query(
      `INSERT INTO wallet_transactions (user_id, amount, reason, created_by)
       VALUES ($1, $2, $3::wallet_txn_reason, $1)`,
      [customerId, amount, reason],
    );
  }

  beforeAll(async () => {
    helper = openTestDb();
    storageDir = await mkdtemp(path.join(tmpdir(), 'etarkari-wallet-e2e-'));

    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = testDatabaseUrl;
    process.env.SMS_PROVIDER = 'log';
    process.env.SMS_VERIFICATION_ENABLED = 'true';
    process.env.DEV_FIXED_OTP = CODE;
    process.env.JWT_ACCESS_SECRET = 'test-access-secret-at-least-32-bytes-long';
    process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-at-least-32-bytes-long';
    process.env.HMAC_KEY = HMAC_KEY;
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 9).toString('base64');
    process.env.ENCRYPTION_KEY_VERSION = '1';
    delete process.env.ENCRYPTION_KEY_PREVIOUS;
    delete process.env.ENCRYPTION_KEY_PREVIOUS_VERSIONS;
    process.env.COOKIE_SECURE = 'false';
    delete process.env.COOKIE_DOMAIN;
    delete process.env.REDIS_URL;
    delete process.env.ESEWA_ENABLED;
    delete process.env.KHALTI_ENABLED;
    process.env.STORAGE_PROVIDER = 'local';
    process.env.STORAGE_LOCAL_DIR = storageDir;

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication({ logger: false, rawBody: true });
    (app as unknown as { set: (key: string, value: unknown) => void }).set('trust proxy', 1);
    app.setGlobalPrefix(API_GLOBAL_PREFIX, { exclude: [...GLOBAL_PREFIX_EXEMPT_ROUTES] });
    configureBodyParsers(app as NestExpressApplication);
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();
    tokens = app.get(TokenService);

    const riderId = await insertUser(helper, { role: 'rider', phone: uniquePhone() });
    createdUsers.push(riderId);
    riderToken = (await tokens.sign({ userId: riderId, role: 'rider', sessionId: randomUUID() }))
      .token;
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

  it('first read is 0.00/NPR/empty and creates no wallet row', async () => {
    const customer = await makeCustomer();
    const wallet = await getWallet(customer.token);
    expect(wallet).toEqual({
      balance: '0.00',
      currency: 'NPR',
      ledger: { items: [], nextCursor: null },
    });
    expect(
      await countRows('SELECT count(*)::text AS count FROM wallets WHERE user_id = $1', [
        customer.id,
      ]),
    ).toBe(0);
  });

  it('ledger renders newest first, pages by cursor, and sums to the balance', async () => {
    const customer = await makeCustomer();
    await seedEntry(customer.id, '500.00', 'topup');
    await seedEntry(customer.id, '-250.00', 'order_payment');
    await seedEntry(customer.id, '75.50', 'refund');

    const first = await getWallet(customer.token, '?limit=2');
    expect(first.balance).toBe('325.50');
    expect(first.currency).toBe('NPR');
    expect(first.ledger.items.map((item) => [item.reason, item.amount, item.balanceAfter])).toEqual(
      [
        ['refund', '75.50', '325.50'],
        ['order_payment', '-250.00', '250.00'],
      ],
    );
    expect(first.ledger.items[0]).toMatchObject({ orderId: null, paymentId: null });
    expect(first.ledger.nextCursor).not.toBeNull();

    const second = await getWallet(
      customer.token,
      `?limit=2&cursor=${encodeURIComponent(first.ledger.nextCursor!)}`,
    );
    expect(second.balance).toBe('325.50');
    expect(
      second.ledger.items.map((item) => [item.reason, item.amount, item.balanceAfter]),
    ).toEqual([['topup', '500.00', '500.00']]);
    expect(second.ledger.nextCursor).toBeNull();

    // The acceptance identity: every entry walked sums to the
    // balance the trigger maintains.
    const walked = [...first.ledger.items, ...second.ledger.items];
    const sumPaisa = walked.reduce(
      (total, item) => total + Math.round(Number(item.amount) * 100),
      0,
    );
    expect(sumPaisa).toBe(32550);
    const rows = await helper.query<{ balance: string; ledger_sum: string }>(
      `SELECT (SELECT balance::text FROM wallets WHERE user_id = $1) AS balance,
              (SELECT COALESCE(SUM(amount), 0)::text
                 FROM wallet_transactions WHERE user_id = $1) AS ledger_sum`,
      [customer.id],
    );
    expect(rows[0].balance).toBe('325.50');
    expect(rows[0].ledger_sum).toBe(rows[0].balance);

    const badCursor = await call('get', `${BASE}/me/wallet?cursor=garbage!!`, customer.token);
    expect(badCursor.status).toBe(422);
    expect(badCursor.body.code).toBe('VALIDATION_ERROR');
  });

  it('stub top-up answers 501 and rolls back whole for both providers', async () => {
    const customer = await makeCustomer();
    await seedEntry(customer.id, '100.00', 'topup');

    for (const method of ['esewa', 'khalti']) {
      const key = nextKey();
      const res = await topup(customer.token, { amount: '500.00', method }, key);
      expect(res.status, JSON.stringify(res.body)).toBe(501);
      expect(res.body.code).toBe('NOT_IMPLEMENTED');
      // Retrying the same key meets the same stub: the first
      // attempt created nothing to replay or conflict with.
      const retry = await topup(customer.token, { amount: '500.00', method }, key);
      expect(retry.status).toBe(501);
    }

    expect(
      await countRows(
        `SELECT count(*)::text AS count FROM payments
          WHERE user_id = $1 AND purpose = 'wallet_topup'`,
        [customer.id],
      ),
    ).toBe(0);
    expect(
      await countRows(
        `SELECT count(*)::text AS count FROM audit_logs
          WHERE actor_user_id = $1 AND action = 'wallet.topup_initiate'`,
        [customer.id],
      ),
    ).toBe(0);
    const wallet = await getWallet(customer.token);
    expect(wallet.balance).toBe('100.00');
    expect(wallet.ledger.items).toHaveLength(1);
  });

  it('bounds, shape and key refusals are 422 before any state', async () => {
    const customer = await makeCustomer();

    const below = await topup(customer.token, { amount: '9.99', method: 'esewa' });
    expect(below.status).toBe(422);
    expect(below.body.code).toBe('VALIDATION_ERROR');
    expect(below.body.params.fields).toEqual([{ field: 'amount', rule: 'topup_amount_below_min' }]);

    const above = await topup(customer.token, { amount: '100000.01', method: 'khalti' });
    expect(above.status).toBe(422);
    expect(above.body.params.fields).toEqual([{ field: 'amount', rule: 'topup_amount_above_max' }]);

    // The bounds themselves pass validation and meet the stub.
    for (const amount of ['10.00', '100000.00']) {
      const atBound = await topup(customer.token, { amount, method: 'esewa' });
      expect(atBound.status, amount).toBe(501);
    }

    for (const body of [
      { amount: '500.00', method: 'wallet' },
      { amount: '500.00', method: 'cod' },
      { amount: 500, method: 'esewa' },
      { amount: '-500.00', method: 'esewa' },
      { method: 'esewa' },
      {},
    ]) {
      const res = await topup(customer.token, body);
      expect(res.status, JSON.stringify(body)).toBe(422);
    }

    const noKey = await topup(customer.token, { amount: '500.00', method: 'esewa' }, null);
    expect(noKey.status).toBe(422);
    const shortKey = await topup(customer.token, { amount: '500.00', method: 'esewa' }, 'short');
    expect(shortKey.status).toBe(422);

    expect(
      await countRows('SELECT count(*)::text AS count FROM payments WHERE user_id = $1', [
        customer.id,
      ]),
    ).toBe(0);
  });

  it('isolation: another customer sees only their own wallet; 401/403/CSRF hold', async () => {
    const customer = await makeCustomer();
    const other = await makeCustomer();
    await seedEntry(customer.id, '700.00', 'topup');

    const otherWallet = await getWallet(other.token);
    expect(otherWallet.balance).toBe('0.00');
    expect(otherWallet.ledger.items).toEqual([]);

    const anonymous = await call('get', `${BASE}/me/wallet`);
    expect(anonymous.status).toBe(401);
    const rider = await call('get', `${BASE}/me/wallet`, riderToken);
    expect(rider.status).toBe(403);
    const riderTopup = await topup(riderToken, { amount: '500.00', method: 'esewa' });
    expect(riderTopup.status).toBe(403);

    const cookieOnly = await request(app.getHttpServer())
      .post(`${BASE}/me/wallet/topup`)
      .set('X-Forwarded-For', nextIp())
      .set('Cookie', `et_at=${customer.token}`)
      .set('Idempotency-Key', nextKey())
      .send({ amount: '500.00', method: 'esewa' });
    expect(cookieOnly.status).toBe(403);
    expect(cookieOnly.body.code).toBe('CSRF_INVALID');
  });
});
