import { Inject, Injectable, Logger } from '@nestjs/common';
// Value imports: injected classes/tokens, decorator metadata (ADR 0002).
import { DbService, type Row } from '../../db/db.service.js';
import { PUSH_PROVIDER, type PushProvider, type PushSendResult } from '../../push/push-provider.js';
import { SmsService, type SendOutcome } from '../../sms/sms.service.js';
import { AppError } from '../errors/app-error.js';

/**
 * Notification delivery (T7.07): claims queued push/SMS rows and
 * sends them through the push port / `SmsService`. The inbox
 * rows were delivered at enqueue (T7.06); this service owns only
 * the `pending` push/sms set, driven by the
 * `notification-dispatch` maintenance job every 15 seconds.
 *
 * ## Claim, then send, then mark — never send inside the claim tx
 *
 * A claim is one short transaction: `FOR UPDATE SKIP LOCKED`
 * picks due rows, increments `attempts`, and pushes
 * `next_attempt_at` out by the claim lease. The provider calls
 * then happen with no transaction and no row locks held, and
 * each outcome is marked in its own short transaction guarded
 * by `status='pending' AND attempts=<claimed attempts>`, so a
 * stale marker whose lease expired and whose row was reclaimed
 * cannot overwrite the newer attempt's verdict.
 *
 * Crash semantics are therefore **at-least-once**: a process that
 * dies after the provider accepted but before the mark commits
 * leaves the row `pending`, and after the lease it is claimed
 * and sent again. A duplicate push is the accepted price; the
 * alternative (holding locks across a provider call, or marking
 * before sending) trades it for blocked dispatchers or lost
 * notifications. `attempts` increments at claim, so even a row
 * that kills every process that touches it exhausts its attempts
 * and parks instead of spinning forever.
 *
 * ## Terminal states, and what `last_error` may hold
 *
 * `sent` (provider accepted; `sent_at` stamped), `skipped`
 * (nothing to send to: no device tokens, every token dead, no
 * reachable recipient, SMS budget exhausted — retrying the same
 * row cannot change the answer), `failed` (attempts exhausted,
 * or a fail-loud `NOT_IMPLEMENTED` adapter that retrying cannot
 * fix). Everything else stays `pending` with exponential
 * backoff. `last_error` holds only a stable redacted code from
 * the set below — never a provider message, body, token or
 * phone, any of which a provider error could embed. Logs follow
 * the same rule: notification id, channel, attempts, code.
 *
 * A failed push/SMS never blocks order flow: enqueue already
 * committed with the event (T7.06), and this job's failures are
 * row state plus logs, not request errors.
 */

/** Rows claimed per run; the 15 s cadence drains any backlog in batches. */
export const NOTIFICATION_DISPATCH_BATCH_LIMIT = 50;
/** Sends in flight at once within a claimed batch. */
export const NOTIFICATION_DISPATCH_CONCURRENCY = 5;
/** Total claims a row gets before it parks `failed`. */
export const NOTIFICATION_MAX_ATTEMPTS = 5;
/**
 * How long a claimed row stays unclaimable while its send is in
 * flight (and after a crash, before another dispatcher retries
 * it). Sized for a batch of provider calls at the concurrency
 * above with each adapter bounding its own timeout well under
 * this; see the push port's bounds.
 */
export const NOTIFICATION_CLAIM_LEASE_MS = 2 * 60 * 1000;

const BACKOFF_BASE_MS = 15 * 1000;
const BACKOFF_CAP_MS = 15 * 60 * 1000;

/**
 * Delay before the next attempt after attempt `attempts` (1-based,
 * the claim that just failed) fails transiently: 15 s, 30 s, 60 s,
 * 120 s, … capped at 15 min. The first retries are quick because
 * the time-sensitive rows (an assignment offer) are worthless
 * minutes later; the cap keeps a provider outage from turning
 * the queue into a hammer.
 */
export function notificationBackoffMs(attempts: number): number {
  const exponent = Math.max(0, attempts - 1);
  return Math.min(BACKOFF_BASE_MS * 2 ** exponent, BACKOFF_CAP_MS);
}

/** The only values `last_error` (and dispatch logs) may carry. */
export type NotificationDispatchErrorCode =
  | 'no_device_tokens'
  | 'invalid_device_tokens'
  | 'recipient_unavailable'
  | 'sms_budget_exhausted'
  | 'push_not_implemented'
  | 'sms_not_implemented'
  | 'push_provider_error'
  | 'sms_provider_error'
  | 'dispatch_error';

export interface NotificationDispatchResult {
  claimed: number;
  sent: number;
  skipped: number;
  /** Parked `failed` this run (attempts exhausted or not-implemented). */
  failed: number;
  /** Left `pending` with backoff for a later run. */
  retried: number;
  /** Device tokens pruned on a provider invalid-token answer. */
  prunedDevices: number;
}

/** The SMS surface the dispatcher needs; `SmsService` is the real one. */
export interface NotificationSmsSender {
  sendNotification(input: {
    phone: string;
    body: string;
    language: 'en' | 'ne';
  }): Promise<SendOutcome>;
}

interface ClaimedRow extends Row {
  id: string;
  user_id: string;
  channel: 'push' | 'sms';
  title: string;
  body: string | null;
  data: Record<string, string>;
  attempts: number;
}

interface DeviceRow extends Row {
  id: string;
  push_token: string;
  platform: 'ios' | 'android' | 'web';
}

type RowOutcome =
  | { kind: 'sent'; prunedDevices: number }
  | { kind: 'skipped'; code: NotificationDispatchErrorCode; prunedDevices: number }
  | { kind: 'failed'; code: NotificationDispatchErrorCode; prunedDevices: number }
  | { kind: 'retry'; code: NotificationDispatchErrorCode; prunedDevices: number };

@Injectable()
export class NotificationDispatchService {
  private readonly logger = new Logger('Notifications');

  constructor(
    private readonly db: DbService,
    @Inject(PUSH_PROVIDER) private readonly push: PushProvider,
    @Inject(SmsService) private readonly sms: NotificationSmsSender,
  ) {}

  /**
   * One dispatch run: claim a bounded batch of due rows, send
   * each outside any transaction, mark each outcome. `nowMs` is
   * injectable so tests pin due/backoff boundaries without
   * waiting. One row's failure never fails the run — it is row
   * state (retry/failed/skipped) plus a log line.
   */
  async dispatch(nowMs: number = Date.now()): Promise<NotificationDispatchResult> {
    const claimed = await this.claim(nowMs);
    const result: NotificationDispatchResult = {
      claimed: claimed.length,
      sent: 0,
      skipped: 0,
      failed: 0,
      retried: 0,
      prunedDevices: 0,
    };

    let next = 0;
    const workers = Array.from(
      { length: Math.min(NOTIFICATION_DISPATCH_CONCURRENCY, claimed.length) },
      async () => {
        while (next < claimed.length) {
          const row = claimed[next]!;
          next += 1;
          const outcome = await this.deliver(row, nowMs);
          result.prunedDevices += outcome.prunedDevices;
          if (outcome.kind === 'sent') result.sent += 1;
          else if (outcome.kind === 'skipped') result.skipped += 1;
          else if (outcome.kind === 'failed') result.failed += 1;
          else result.retried += 1;
        }
      },
    );
    await Promise.all(workers);
    return result;
  }

  /**
   * The claim: one statement in one short transaction (null
   * actor — a job, not a user). `SKIP LOCKED` makes concurrent
   * dispatchers claim disjoint sets; the lease in
   * `next_attempt_at` keeps a claimed row out of every later
   * claim until it is marked or the lease expires.
   */
  private async claim(nowMs: number): Promise<ClaimedRow[]> {
    const now = new Date(nowMs);
    const leaseUntil = new Date(nowMs + NOTIFICATION_CLAIM_LEASE_MS);
    return this.db.withTx(null, async (client) => {
      const { rows } = await client.query<ClaimedRow>(
        `WITH due AS (
           SELECT id
             FROM notifications
            WHERE status = 'pending'
              AND channel IN ('push', 'sms')
              AND next_attempt_at <= $1
            ORDER BY next_attempt_at, created_at, id
            LIMIT $2
            FOR UPDATE SKIP LOCKED
         )
         UPDATE notifications n
            SET attempts = n.attempts + 1,
                next_attempt_at = $3
           FROM due
          WHERE n.id = due.id
         RETURNING n.id, n.user_id, n.channel, n.title, n.body, n.data, n.attempts`,
        [now, NOTIFICATION_DISPATCH_BATCH_LIMIT, leaseUntil],
      );
      return rows;
    });
  }

  /** Sends one claimed row and marks its outcome; never throws. */
  private async deliver(row: ClaimedRow, nowMs: number): Promise<RowOutcome> {
    let outcome: RowOutcome;
    try {
      outcome = row.channel === 'push' ? await this.deliverPush(row) : await this.deliverSms(row);
    } catch {
      // A bug or a database failure while judging the row (the
      // provider paths return outcomes). Redacted like every
      // other code; the retry/failed judgement below still runs.
      outcome = { kind: 'retry', code: 'dispatch_error', prunedDevices: 0 };
    }

    if (outcome.kind === 'retry' && row.attempts >= NOTIFICATION_MAX_ATTEMPTS) {
      outcome = { kind: 'failed', code: outcome.code, prunedDevices: outcome.prunedDevices };
    }

    try {
      await this.mark(row, outcome, nowMs);
    } catch {
      // The mark failed (database blip): the row stays pending
      // under its lease and is retried after it expires — the
      // at-least-once contract. Counted as retried, logged by id.
      this.logger.error(
        `notification ${row.id} ${row.channel} outcome could not be recorded; ` +
          'it stays pending until its claim lease expires',
      );
      return { kind: 'retry', code: 'dispatch_error', prunedDevices: outcome.prunedDevices };
    }

    if (outcome.kind === 'failed') {
      this.logger.error(
        `notification ${row.id} ${row.channel} parked failed ` +
          `code=${outcome.code} attempts=${row.attempts}`,
      );
    } else if (outcome.kind === 'retry') {
      this.logger.warn(
        `notification ${row.id} ${row.channel} will retry ` +
          `code=${outcome.code} attempts=${row.attempts}`,
      );
    } else if (outcome.kind === 'skipped') {
      this.logger.log(`notification ${row.id} ${row.channel} skipped code=${outcome.code}`);
    }
    return outcome;
  }

  /**
   * Push: fan out to every registered device. At least one
   * acceptance is `sent` (the person was reached); dead tokens
   * are pruned whatever the verdict; no devices — or only dead
   * ones — is `skipped`, because retrying cannot conjure a
   * device. A not-implemented adapter parks the row at once.
   *
   * When the provider batches (Expo, T11.05) the whole fan-out
   * is one call per documented chunk; otherwise devices are
   * sent one by one. Either way the verdicts are per device,
   * and every accepted ticket id is persisted (`push_tickets`)
   * so the receipt job can prune tokens Expo only later reports
   * dead.
   */
  private async deliverPush(row: ClaimedRow): Promise<RowOutcome> {
    const devices = await this.db.query<DeviceRow>(
      `SELECT id, push_token, platform
         FROM device_tokens
        WHERE user_id = $1
        ORDER BY last_seen_at DESC, id`,
      [row.user_id],
    );
    if (devices.length === 0) {
      return { kind: 'skipped', code: 'no_device_tokens', prunedDevices: 0 };
    }

    const messages = devices.map((device) => ({
      token: device.push_token,
      platform: device.platform,
      title: row.title,
      body: row.body ?? '',
      data: row.data ?? {},
    }));

    let results: Array<PushSendResult | null>;
    if (this.push.sendBatch) {
      try {
        results = await this.push.sendBatch(messages);
      } catch (error) {
        if (error instanceof AppError && error.code === 'NOT_IMPLEMENTED') {
          return { kind: 'failed', code: 'push_not_implemented', prunedDevices: 0 };
        }
        // Batch outcome unknown (transport/provider-wide): the
        // row retries; devices may get a duplicate, the
        // at-least-once price recorded in the header.
        return { kind: 'retry', code: 'push_provider_error', prunedDevices: 0 };
      }
    } else {
      results = [];
      for (const message of messages) {
        try {
          results.push(await this.push.send(message));
        } catch (error) {
          if (error instanceof AppError && error.code === 'NOT_IMPLEMENTED') {
            const deadSoFar = devices
              .filter((_, index) => results[index]?.status === 'invalid_token')
              .map((device) => device.id);
            await this.recordTickets(devices, results);
            const prunedDevices = await this.pruneDevices(deadSoFar);
            // The adapter cannot succeed on any device; trying
            // the rest, or retrying the row, only spins.
            return { kind: 'failed', code: 'push_not_implemented', prunedDevices };
          }
          results.push(null);
        }
      }
    }

    let sent = 0;
    let transientFailures = 0;
    const deadDeviceIds: string[] = [];
    results.forEach((result, index) => {
      if (result?.status === 'sent') sent += 1;
      else if (result?.status === 'invalid_token') deadDeviceIds.push(devices[index]!.id);
      else transientFailures += 1;
    });

    await this.recordTickets(devices, results);
    const prunedDevices = await this.pruneDevices(deadDeviceIds);
    if (sent > 0) return { kind: 'sent', prunedDevices };
    if (transientFailures === 0) {
      // Every device answered dead and is now pruned.
      return { kind: 'skipped', code: 'invalid_device_tokens', prunedDevices };
    }
    return { kind: 'retry', code: 'push_provider_error', prunedDevices };
  }

  /**
   * Persists accepted ticket ids for the receipt job (T11.05).
   * Only providers that return ticket ids and read receipts
   * back produce rows; a failure to record loses pruning for
   * that ticket, never the delivery, so it is logged by count
   * and swallowed.
   */
  private async recordTickets(
    devices: readonly DeviceRow[],
    results: ReadonlyArray<PushSendResult | null>,
  ): Promise<void> {
    const tickets = results.flatMap((result, index) =>
      result?.status === 'sent' && result.providerMessageId
        ? [{ ticketId: result.providerMessageId, deviceId: devices[index]!.id }]
        : [],
    );
    if (tickets.length === 0) return;
    try {
      await this.db.withTx(null, async (client) => {
        for (const ticket of tickets) {
          await client.query(
            `INSERT INTO push_tickets (ticket_id, device_token_id)
             VALUES ($1, $2)
             ON CONFLICT (ticket_id) DO NOTHING`,
            [ticket.ticketId, ticket.deviceId],
          );
        }
      });
    } catch {
      this.logger.error(
        `could not record ${tickets.length} push ticket(s); receipt pruning will miss them`,
      );
    }
  }

  /**
   * SMS: the recipient's current phone, through `SmsService` so
   * the daily budget guard covers notification SMS exactly as it
   * covers OTPs. Budget exhaustion is `skipped`, not a retry:
   * the one SMS event (an assignment offer) expires in seconds,
   * so a row retried after the budget resets would announce a
   * dead offer. A deleted recipient is likewise `skipped`; a
   * not-implemented gateway parks `failed`.
   */
  private async deliverSms(row: ClaimedRow): Promise<RowOutcome> {
    const recipient = await this.db.queryOne<{ phone: string; preferred_language: string }>(
      `SELECT phone, preferred_language
         FROM users
        WHERE id = $1 AND deleted_at IS NULL`,
      [row.user_id],
    );
    if (!recipient || !recipient.phone) {
      return { kind: 'skipped', code: 'recipient_unavailable', prunedDevices: 0 };
    }

    // SMS has no title field; the snapshot title is the context
    // ("New delivery offer") and the body the detail.
    const text = row.body ? `${row.title}: ${row.body}` : row.title;
    const outcome = await this.sms.sendNotification({
      phone: recipient.phone,
      body: text,
      language: recipient.preferred_language === 'ne' ? 'ne' : 'en',
    });
    if (outcome.sent) return { kind: 'sent', prunedDevices: 0 };
    switch (outcome.reason) {
      case 'budget':
        return { kind: 'skipped', code: 'sms_budget_exhausted', prunedDevices: 0 };
      case 'not_implemented':
        return { kind: 'failed', code: 'sms_not_implemented', prunedDevices: 0 };
      case 'provider':
        return { kind: 'retry', code: 'sms_provider_error', prunedDevices: 0 };
    }
  }

  /** Deletes dead device rows by id; returns how many went. */
  private async pruneDevices(deviceIds: readonly string[]): Promise<number> {
    if (deviceIds.length === 0) return 0;
    return this.db.withTx(null, async (client) => {
      const result = await client.query(`DELETE FROM device_tokens WHERE id = ANY($1::uuid[])`, [
        [...deviceIds],
      ]);
      return result.rowCount ?? 0;
    });
  }

  /**
   * Records the outcome in its own short transaction. The
   * `attempts` guard is the stale-marker defence: if the lease
   * expired mid-send and another dispatcher reclaimed the row,
   * this mark matches nothing and the newer attempt owns the
   * verdict. Only the 0019 dispatch columns are written.
   */
  private async mark(row: ClaimedRow, outcome: RowOutcome, nowMs: number): Promise<void> {
    const now = new Date(nowMs);
    await this.db.withTx(null, async (client) => {
      if (outcome.kind === 'sent') {
        await client.query(
          `UPDATE notifications
              SET status = 'sent', sent_at = $3, last_error = NULL
            WHERE id = $1 AND status = 'pending' AND attempts = $2`,
          [row.id, row.attempts, now],
        );
      } else if (outcome.kind === 'retry') {
        await client.query(
          `UPDATE notifications
              SET last_error = $3, next_attempt_at = $4
            WHERE id = $1 AND status = 'pending' AND attempts = $2`,
          [
            row.id,
            row.attempts,
            outcome.code,
            new Date(nowMs + notificationBackoffMs(row.attempts)),
          ],
        );
      } else {
        await client.query(
          `UPDATE notifications
              SET status = $3, last_error = $4
            WHERE id = $1 AND status = 'pending' AND attempts = $2`,
          [row.id, row.attempts, outcome.kind, outcome.code],
        );
      }
    });
  }
}
