import { Inject, Injectable, Logger } from '@nestjs/common';
// Value import: injected class, decorator metadata (ADR 0002).
import { DbService, type Row } from '../db/db.service.js';
import { PUSH_PROVIDER, type PushProvider } from './push-provider.js';

/**
 * Push receipt read-back (T11.05): the second half of Expo
 * delivery. A send ticket only proves Expo accepted the
 * message; the receipt — ready about 15 minutes later, cleared
 * after 24 hours — says whether FCM/APNs took it, and is where
 * `DeviceNotRegistered` usually appears. The dispatcher records
 * every accepted ticket in `push_tickets` (migration 0021);
 * this service, driven by the `push-receipts` maintenance job
 * every 15 minutes, asks the provider for due receipts and
 * prunes the `device_tokens` rows Expo reports dead.
 *
 * Judgement per ticket:
 *
 *   - receipt `ok` or `error` (credentials, size, …): the
 *     ticket is resolved and deleted; the device stays. An
 *     `error` code is logged by stable code — a run of
 *     `InvalidCredentials` is an operator alarm, not a prune.
 *   - receipt `invalid_token`: the device row is deleted (the
 *     dispatcher's prune, one step later) and the ticket with
 *     it, by cascade.
 *   - no receipt yet: the ticket stays for the next run, until
 *     it is older than Expo's 24-hour receipt retention, when
 *     it is deleted unresolved — asking again can never answer.
 *
 * A provider without receipt support (log/FCM stub) makes the
 * run a no-op that still sweeps expired tickets, so the table
 * cannot grow unbounded under any configuration.
 */

/** Expo: check receipts about 15 minutes after sending. */
export const PUSH_RECEIPT_MIN_AGE_MS = 15 * 60 * 1000;
/** Expo clears receipts after 24 hours; older tickets are swept. */
export const PUSH_RECEIPT_MAX_AGE_MS = 24 * 60 * 60 * 1000;
/** Tickets judged per run; the 15-minute cadence drains backlogs. */
export const PUSH_RECEIPT_BATCH_LIMIT = 1000;

export interface PushReceiptResult {
  /** Due tickets examined this run. */
  checked: number;
  /** Receipts the provider had ready. */
  resolved: number;
  /** Device rows pruned on a dead-token receipt. */
  prunedDevices: number;
  /** Tickets swept past the provider's receipt retention. */
  expired: number;
}

interface TicketRow extends Row {
  ticket_id: string;
  device_token_id: string;
}

@Injectable()
export class PushReceiptsService {
  private readonly logger = new Logger('Push');

  constructor(
    private readonly db: DbService,
    @Inject(PUSH_PROVIDER) private readonly push: PushProvider,
  ) {}

  /** One receipt run. `nowMs` is injectable for boundary tests. */
  async checkReceipts(nowMs: number = Date.now()): Promise<PushReceiptResult> {
    const expired = await this.sweepExpired(nowMs);
    if (!this.push.checkReceipts) {
      return { checked: 0, resolved: 0, prunedDevices: 0, expired };
    }

    const dueBefore = new Date(nowMs - PUSH_RECEIPT_MIN_AGE_MS);
    const tickets = await this.db.query<TicketRow>(
      `SELECT ticket_id, device_token_id
         FROM push_tickets
        WHERE created_at <= $1
        ORDER BY created_at, ticket_id
        LIMIT $2`,
      [dueBefore, PUSH_RECEIPT_BATCH_LIMIT],
    );
    if (tickets.length === 0) {
      return { checked: 0, resolved: 0, prunedDevices: 0, expired };
    }

    const receipts = await this.push.checkReceipts(tickets.map((t) => t.ticket_id));
    const resolvedTicketIds: string[] = [];
    const deadDeviceIds: string[] = [];
    for (const ticket of tickets) {
      const receipt = receipts.get(ticket.ticket_id);
      if (!receipt) continue; // Not ready yet; next run asks again.
      resolvedTicketIds.push(ticket.ticket_id);
      if (receipt.status === 'invalid_token') {
        deadDeviceIds.push(ticket.device_token_id);
      } else if (receipt.status === 'error') {
        this.logger.warn(`push receipt error code=${receipt.code}`);
      }
    }

    let prunedDevices = 0;
    if (resolvedTicketIds.length > 0 || deadDeviceIds.length > 0) {
      prunedDevices = await this.db.withTx(null, async (client) => {
        let pruned = 0;
        if (deadDeviceIds.length > 0) {
          const result = await client.query(
            `DELETE FROM device_tokens WHERE id = ANY($1::uuid[])`,
            [[...new Set(deadDeviceIds)]],
          );
          pruned = result.rowCount ?? 0;
        }
        if (resolvedTicketIds.length > 0) {
          // Dead devices' tickets already went by cascade; the
          // delete is idempotent for the rest.
          await client.query(`DELETE FROM push_tickets WHERE ticket_id = ANY($1::text[])`, [
            resolvedTicketIds,
          ]);
        }
        return pruned;
      });
    }

    return {
      checked: tickets.length,
      resolved: resolvedTicketIds.length,
      prunedDevices,
      expired,
    };
  }

  /** Deletes tickets older than the provider's receipt retention. */
  private async sweepExpired(nowMs: number): Promise<number> {
    const cutoff = new Date(nowMs - PUSH_RECEIPT_MAX_AGE_MS);
    return this.db.withTx(null, async (client) => {
      const result = await client.query(`DELETE FROM push_tickets WHERE created_at < $1`, [cutoff]);
      return result.rowCount ?? 0;
    });
  }
}
