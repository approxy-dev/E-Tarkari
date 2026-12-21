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
import {
  NotificationDispatchService,
  type NotificationSmsSender,
} from '../src/common/notifications/notification-dispatch.service.js';
import { NotificationService } from '../src/common/notifications/notification.service.js';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter.js';
import { DbService } from '../src/db/db.service.js';
import { API_GLOBAL_PREFIX, GLOBAL_PREFIX_EXEMPT_ROUTES } from '../src/http/routing.js';
import { JobsService } from '../src/modules/jobs/jobs.service.js';
import { FcmPushProvider } from '../src/push/adapters.js';
import { PushReceiptsService } from '../src/push/push-receipts.service.js';
import { LogPushProvider } from '../src/push/log-push.provider.js';
import type { PushMessage, PushProvider, PushSendResult } from '../src/push/push-provider.js';
import { SparrowSmsProvider } from '../src/sms/adapters.js';
import { ConsoleSmsProvider } from '../src/sms/console-sms.provider.js';
import { SmsService } from '../src/sms/sms.service.js';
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
 * T7.07 acceptance over real HTTP against real PostgreSQL:
 *
 *   - inbox list (newest, keyset, unread filter), unread count,
 *     mark-one (idempotent, ownership 404), read-all;
 *   - dispatch: push with a device log-sends to `sent`, no
 *     device `skipped`, a failing provider retries with backoff
 *     then parks `failed` with a redacted `last_error`, an
 *     invalid-token answer prunes the device, SMS log-sends
 *     under the budget guard, stub adapters park terminally;
 *   - concurrent dispatchers claim disjoint rows, and a locked
 *     row is skipped (`SKIP LOCKED`) rather than waited on.
 *
 * The dispatcher claims every due row in the shared test
 * database, so the suite first parks pre-existing pending rows
 * a day out (status/attempts untouched) and backdates its own
 * rows — its assertions then name only its own fixtures. Skips
 * cleanly without `etarkari_test`.
 */

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

const BASE = '/api/v1';

interface RowState {
  status: string;
  attempts: number;
  last_error: string | null;
  sent_at: Date | null;
  next_attempt_at: Date;
}

describeDb('notification delivery + inbox (e2e)', () => {
  let app: INestApplication;
  let helper: TestDb;
  let tokens: TokenService;
  let db: DbService;
  let storageDir: string;
  const createdUsers: string[] = [];
  const savedEnv = { ...process.env };
  let ipCounter = 0;

  function call(method: 'get' | 'post', path: string, bearer?: string) {
    ipCounter += 1;
    const req = request(app.getHttpServer())
      [method](path)
      .set('X-Forwarded-For', `198.51.108.${(ipCounter % 250) + 1}`);
    if (bearer) req.set('Authorization', `Bearer ${bearer}`);
    return req;
  }

  async function makeUser(
    role: 'customer' | 'rider' | 'admin' = 'customer',
  ): Promise<{ id: string; token: string }> {
    const id = await insertUser(helper, { role, phone: uniquePhone() });
    createdUsers.push(id);
    const signed = await tokens.sign({ userId: id, role, sessionId: randomUUID() });
    return { id, token: signed.token };
  }

  /** Enqueues one event for a user through the real T7.06 writer. */
  async function enqueue(
    userId: string,
    channels: Array<'in_app' | 'push' | 'sms'>,
    dedupe: string,
  ): Promise<void> {
    const notifications = app.get(NotificationService);
    await db.withTx(null, (client) =>
      notifications.enqueue(client, {
        userId,
        templateKey: 'offerAvailable',
        params: { distance: '1.2' },
        channels,
        dedupeKey: `test.t707:${dedupe}:${randomUUID()}`,
        data: { entityType: 'assignment', entityId: randomUUID() },
      }),
    );
    // Backdate due time so this suite's rows claim ahead of any
    // row a parallel suite queues mid-run.
    await helper.query(
      `UPDATE notifications SET next_attempt_at = '2020-01-01T00:00:00Z'
        WHERE user_id = $1 AND status = 'pending'`,
      [userId],
    );
  }

  async function rowFor(userId: string, channel: string): Promise<RowState & { id: string }> {
    const rows = await helper.query<RowState & { id: string }>(
      `SELECT id, status, attempts, last_error, sent_at, next_attempt_at
         FROM notifications
        WHERE user_id = $1 AND channel = $2
        ORDER BY created_at DESC LIMIT 1`,
      [userId, channel],
    );
    return rows[0]!;
  }

  async function addDevice(userId: string, token: string): Promise<void> {
    await helper.query(
      `INSERT INTO device_tokens (user_id, push_token, platform) VALUES ($1, $2, 'android')`,
      [userId, token],
    );
  }

  function dispatchWith(push: PushProvider, sms?: NotificationSmsSender) {
    return new NotificationDispatchService(db, push, sms ?? app.get(SmsService));
  }

  beforeAll(async () => {
    helper = openTestDb();
    storageDir = await mkdtemp(path.join(tmpdir(), 'etarkari-notification-delivery-'));

    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = testDatabaseUrl;
    process.env.SMS_PROVIDER = 'log';
    process.env.SMS_VERIFICATION_ENABLED = 'true';
    process.env.PUSH_PROVIDER = 'log';
    process.env.RUN_JOBS = 'false';
    process.env.DEV_FIXED_OTP = '123456';
    process.env.JWT_ACCESS_SECRET = 'test-access-secret-at-least-32-bytes-long';
    process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-at-least-32-bytes';
    process.env.HMAC_KEY = 'test-hmac-key-at-least-32-bytes-long-value';
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 41).toString('base64');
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
    app = moduleRef.createNestApplication({ logger: false });
    (app as unknown as { set: (key: string, value: unknown) => void }).set('trust proxy', 1);
    app.setGlobalPrefix(API_GLOBAL_PREFIX, { exclude: [...GLOBAL_PREFIX_EXEMPT_ROUTES] });
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();
    tokens = app.get(TokenService);
    db = app.get(DbService);

    // Park other suites' queued rows: this suite's dispatcher
    // must not send (or fail) fixtures it does not own.
    await helper.query(
      `UPDATE notifications
          SET next_attempt_at = now() + interval '1 day'
        WHERE status = 'pending' AND channel IN ('push', 'sms')`,
    );
  });

  afterAll(async () => {
    await releaseUsers(helper, createdUsers);
    await helper.close();
    await app.close();
    await rm(storageDir, { recursive: true, force: true });
    process.env = savedEnv;
  });

  it('inbox: list newest-first with unread filter, count, read, read-all, ownership', async () => {
    const user = await makeUser();
    const other = await makeUser();
    for (let i = 0; i < 3; i += 1) {
      await enqueue(user.id, ['in_app'], `inbox-${i}`);
    }
    await enqueue(other.id, ['in_app'], 'inbox-other');

    const count = await call('get', `${BASE}/me/notifications/unread-count`, user.token);
    expect(count.status).toBe(200);
    expect(count.body).toEqual({ unreadCount: 3 });

    const page1 = await call('get', `${BASE}/me/notifications?limit=2`, user.token);
    expect(page1.status).toBe(200);
    expect(page1.body.items).toHaveLength(2);
    expect(page1.body.nextCursor).toBeTypeOf('string');
    // Snapshot + re-render material, deep-link ids, no delivery copies.
    expect(page1.body.items[0]).toMatchObject({
      type: 'offerAvailable',
      templateKey: 'offerAvailable',
      params: { distance: '1.2' },
      readAt: null,
    });
    expect(page1.body.items[0].data.entityType).toBe('assignment');

    const page2 = await call(
      'get',
      `${BASE}/me/notifications?limit=2&cursor=${encodeURIComponent(page1.body.nextCursor)}`,
      user.token,
    );
    expect(page2.body.items).toHaveLength(1);
    expect(page2.body.nextCursor).toBeNull();
    const walked = [...page1.body.items, ...page2.body.items].map(
      (item: { id: string }) => item.id,
    );
    expect(new Set(walked).size).toBe(3);

    // Mark one read: idempotent, first readAt kept.
    const target = page1.body.items[0].id as string;
    const marked = await call('post', `${BASE}/me/notifications/${target}/read`, user.token);
    expect(marked.status).toBe(200);
    expect(marked.body.readAt).toBeTypeOf('string');
    const remarked = await call('post', `${BASE}/me/notifications/${target}/read`, user.token);
    expect(remarked.body.readAt).toBe(marked.body.readAt);

    // Ownership: the other user's row and a malformed id are one 404.
    const otherRow = await rowFor(other.id, 'in_app');
    expect(
      (await call('post', `${BASE}/me/notifications/${otherRow.id}/read`, user.token)).status,
    ).toBe(404);
    expect(
      (await call('post', `${BASE}/me/notifications/not-a-uuid/read`, user.token)).status,
    ).toBe(404);
    expect((await call('get', `${BASE}/me/notifications`)).status).toBe(401);

    const unread = await call('get', `${BASE}/me/notifications?unread=true`, user.token);
    expect(unread.body.items).toHaveLength(2);
    expect((await call('get', `${BASE}/me/notifications/unread-count`, user.token)).body).toEqual({
      unreadCount: 2,
    });

    const all = await call('post', `${BASE}/me/notifications/read-all`, user.token);
    expect(all.status).toBe(200);
    expect(all.body).toEqual({ markedRead: 2 });
    expect((await call('post', `${BASE}/me/notifications/read-all`, user.token)).body).toEqual({
      markedRead: 0,
    });
    expect((await call('get', `${BASE}/me/notifications/unread-count`, user.token)).body).toEqual({
      unreadCount: 0,
    });
    // Read-all touched only the caller's inbox.
    expect((await call('get', `${BASE}/me/notifications/unread-count`, other.token)).body).toEqual({
      unreadCount: 1,
    });
  });

  it('dispatch job log-sends push to a registered device and marks sent', async () => {
    const user = await makeUser('rider');
    await addDevice(user.id, `push-${randomUUID()}`);
    await enqueue(user.id, ['push'], 'push-sent');
    const logPush = app.get(LogPushProvider);
    logPush.clearOutbox();

    const result = await app.get(JobsService).runJob('notification-dispatch');
    expect(result.detail).toContain('sent=');

    const row = await rowFor(user.id, 'push');
    expect(row.status).toBe('sent');
    expect(row.attempts).toBe(1);
    expect(row.sent_at).not.toBeNull();
    expect(row.last_error).toBeNull();
    expect(logPush.outbox).toHaveLength(1);
    expect(logPush.outbox[0]?.platform).toBe('android');
    // The inbox copy is untouched by dispatch.
    expect((await rowFor(user.id, 'in_app')).status).toBe('sent');
  });

  it('dispatch skips push with no device, and SMS log-sends under the budget', async () => {
    const noDevice = await makeUser('rider');
    await enqueue(noDevice.id, ['push'], 'push-no-device');
    const smsUser = await makeUser('rider');
    await enqueue(smsUser.id, ['sms'], 'sms-sent');
    const consoleSms = app.get(ConsoleSmsProvider);
    consoleSms.clearOutbox();

    await app.get(NotificationDispatchService).dispatch();

    const pushRow = await rowFor(noDevice.id, 'push');
    expect(pushRow.status).toBe('skipped');
    expect(pushRow.last_error).toBe('no_device_tokens');
    expect(pushRow.sent_at).toBeNull();

    const smsRow = await rowFor(smsUser.id, 'sms');
    expect(smsRow.status).toBe('sent');
    expect(smsRow.sent_at).not.toBeNull();
    expect(consoleSms.outbox).toHaveLength(1);
    expect(consoleSms.outbox[0]?.purpose).toBe('notification');
  });

  it('a failing provider retries with backoff, then parks failed redacted', async () => {
    const user = await makeUser('rider');
    const token = `push-${randomUUID()}`;
    await addDevice(user.id, token);
    await enqueue(user.id, ['push'], 'push-failing');
    const failing: PushProvider = {
      name: 'simulated',
      send: async (message: PushMessage): Promise<PushSendResult> => {
        // Provider messages can embed the token and body; neither
        // may reach last_error.
        throw new Error(`gateway down for ${message.token}: ${message.body}`);
      },
    };
    const service = dispatchWith(failing);
    const t0 = Date.parse('2026-12-14T00:00:00.000Z');

    await service.dispatch(t0);
    let row = await rowFor(user.id, 'push');
    expect(row.status).toBe('pending');
    expect(row.attempts).toBe(1);
    expect(row.last_error).toBe('push_provider_error');
    expect(row.next_attempt_at.getTime()).toBe(t0 + 15_000);

    // Not due yet: a run before the backoff instant claims nothing of ours.
    await service.dispatch(t0 + 14_000);
    row = await rowFor(user.id, 'push');
    expect(row.attempts).toBe(1);

    await service.dispatch(t0 + 15_000);
    row = await rowFor(user.id, 'push');
    expect(row.attempts).toBe(2);
    expect(row.next_attempt_at.getTime()).toBe(t0 + 15_000 + 30_000);

    await service.dispatch(t0 + 45_000);
    await service.dispatch(t0 + 105_000);
    await service.dispatch(t0 + 225_000);
    row = await rowFor(user.id, 'push');
    expect(row.status).toBe('failed');
    expect(row.attempts).toBe(5);
    expect(row.last_error).toBe('push_provider_error');
    expect(row.last_error).not.toContain(token);
    expect(row.sent_at).toBeNull();
  });

  it('an invalid-token answer prunes the device; all-dead skips', async () => {
    const user = await makeUser('rider');
    const deadToken = `push-dead-${randomUUID()}`;
    const liveToken = `push-live-${randomUUID()}`;
    await addDevice(user.id, deadToken);
    await addDevice(user.id, liveToken);
    await enqueue(user.id, ['push'], 'push-prune');
    const provider: PushProvider = {
      name: 'simulated',
      send: async (message: PushMessage): Promise<PushSendResult> =>
        message.token === deadToken ? { status: 'invalid_token' } : { status: 'sent' },
    };

    const result = await dispatchWith(provider).dispatch();
    expect(result.prunedDevices).toBeGreaterThanOrEqual(1);
    expect((await rowFor(user.id, 'push')).status).toBe('sent');
    const devices = await helper.query<{ push_token: string }>(
      `SELECT push_token FROM device_tokens WHERE user_id = $1`,
      [user.id],
    );
    expect(devices.map((d) => d.push_token)).toEqual([liveToken]);

    // Now the only remaining device answers dead too.
    await enqueue(user.id, ['push'], 'push-all-dead');
    const allDead: PushProvider = {
      name: 'simulated',
      send: async (): Promise<PushSendResult> => ({ status: 'invalid_token' }),
    };
    await dispatchWith(allDead).dispatch();
    const row = await rowFor(user.id, 'push');
    expect(row.status).toBe('skipped');
    expect(row.last_error).toBe('invalid_device_tokens');
    expect(
      await helper.query(`SELECT id FROM device_tokens WHERE user_id = $1`, [user.id]),
    ).toHaveLength(0);
  });

  it('stub adapters park terminally instead of spinning', async () => {
    const pushUser = await makeUser('rider');
    await addDevice(pushUser.id, `push-${randomUUID()}`);
    await enqueue(pushUser.id, ['push'], 'push-stub');
    await dispatchWith(new FcmPushProvider()).dispatch();
    const pushRow = await rowFor(pushUser.id, 'push');
    expect(pushRow.status).toBe('failed');
    expect(pushRow.attempts).toBe(1);
    expect(pushRow.last_error).toBe('push_not_implemented');

    const smsUser = await makeUser('rider');
    await enqueue(smsUser.id, ['sms'], 'sms-stub');
    const stubSms = new SmsService(
      // Unconfigured Sparrow (no token/sender) fails loud.
      new SparrowSmsProvider({} as never),
      { charge: async () => ({ allowed: true, used: 1, limit: 10 }) } as never,
      { OTP_TTL_SECONDS: 300 } as never,
    );
    await dispatchWith(app.get(LogPushProvider), stubSms).dispatch();
    const smsRow = await rowFor(smsUser.id, 'sms');
    expect(smsRow.status).toBe('failed');
    expect(smsRow.attempts).toBe(1);
    expect(smsRow.last_error).toBe('sms_not_implemented');
  });

  it('batch tickets are recorded; receipt DeviceNotRegistered prunes the device (T11.05)', async () => {
    const user = await makeUser('rider');
    const tokenValue = `push-ticket-${randomUUID()}`;
    await addDevice(user.id, tokenValue);
    await enqueue(user.id, ['push'], 'push-ticket');
    const ticketId = `ticket-${randomUUID()}`;
    const provider: PushProvider = {
      name: 'expo',
      send: async (): Promise<PushSendResult> => ({ status: 'sent' }),
      sendBatch: async (messages) =>
        messages.map(() => ({ status: 'sent' as const, providerMessageId: ticketId })),
      checkReceipts: async () => new Map([[ticketId, { status: 'invalid_token' as const }]]),
    };

    const result = await dispatchWith(provider).dispatch();
    expect(result.sent).toBeGreaterThanOrEqual(1);
    expect((await rowFor(user.id, 'push')).status).toBe('sent');
    const tickets = await helper.query(`SELECT ticket_id FROM push_tickets WHERE ticket_id = $1`, [
      ticketId,
    ]);
    expect(tickets).toHaveLength(1);

    // Judge receipts as of 20 minutes from now (past Expo's
    // receipt-ready window): device pruned, ticket gone. The
    // app role holds no UPDATE on push_tickets, by design.
    const receipts = new PushReceiptsService(db, provider);
    const outcome = await receipts.checkReceipts(Date.now() + 20 * 60 * 1000);
    expect(outcome.prunedDevices).toBe(1);
    expect(
      await helper.query(`SELECT id FROM device_tokens WHERE user_id = $1`, [user.id]),
    ).toHaveLength(0);
    expect(
      await helper.query(`SELECT ticket_id FROM push_tickets WHERE ticket_id = $1`, [ticketId]),
    ).toHaveLength(0);
  });

  it('concurrent dispatchers claim disjoint rows', async () => {
    const user = await makeUser('rider');
    await addDevice(user.id, `push-${randomUUID()}`);
    for (let i = 0; i < 6; i += 1) {
      await enqueue(user.id, ['push'], `concurrent-${i}`);
    }
    const sentTitles: string[] = [];
    const slow: PushProvider = {
      name: 'simulated',
      send: async (message: PushMessage): Promise<PushSendResult> => {
        await new Promise((resolve) => setTimeout(resolve, 25));
        sentTitles.push(message.title);
        return { status: 'sent' };
      },
    };
    const service = dispatchWith(slow);
    await Promise.all([service.dispatch(), service.dispatch()]);

    const rows = await helper.query<RowState>(
      `SELECT status, attempts, last_error, sent_at, next_attempt_at
         FROM notifications WHERE user_id = $1 AND channel = 'push'`,
      [user.id],
    );
    expect(rows).toHaveLength(6);
    expect(rows.every((row) => row.status === 'sent' && row.attempts === 1)).toBe(true);
    // Six sends for six rows: no row was sent twice.
    expect(sentTitles).toHaveLength(6);
  });

  it('a locked row is skipped, not waited on, and sends after release', async () => {
    const user = await makeUser('rider');
    await addDevice(user.id, `push-${randomUUID()}`);
    await enqueue(user.id, ['push'], 'locked-one');
    await enqueue(user.id, ['push'], 'locked-two');
    const rows = await helper.query<{ id: string }>(
      `SELECT id FROM notifications
        WHERE user_id = $1 AND channel = 'push' ORDER BY created_at`,
      [user.id],
    );
    const [lockedId, freeId] = [rows[0]!.id, rows[1]!.id];
    const service = app.get(NotificationDispatchService);

    await helper.tx(null, async (client) => {
      await client.query(`SELECT id FROM notifications WHERE id = $1 FOR UPDATE`, [lockedId]);
      await service.dispatch();
      const states = await helper.query<{ id: string; status: string; attempts: number }>(
        `SELECT id, status, attempts FROM notifications WHERE id = ANY($1::uuid[])`,
        [[lockedId, freeId]],
      );
      const byId = new Map(states.map((s) => [s.id, s]));
      expect(byId.get(freeId)?.status).toBe('sent');
      expect(byId.get(lockedId)?.status).toBe('pending');
      expect(byId.get(lockedId)?.attempts).toBe(0);
    });

    await service.dispatch();
    expect((await rowFor(user.id, 'push')).status).toBe('sent');
    const locked = await helper.query<RowState>(
      `SELECT status, attempts, last_error, sent_at, next_attempt_at
         FROM notifications WHERE id = $1`,
      [lockedId],
    );
    expect(locked[0]?.status).toBe('sent');
    expect(locked[0]?.attempts).toBe(1);
  });
});
