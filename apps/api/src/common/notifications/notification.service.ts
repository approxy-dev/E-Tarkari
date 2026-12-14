import { Injectable, Logger } from '@nestjs/common';
import { renderNotification, type Language } from '@etarkari/shared/i18n';
import type { TxClient } from '../../db/db.service.js';
import {
  NOTIFICATION_CHANNELS,
  NOTIFICATION_TEMPLATES,
  type NotificationChannel,
  type NotificationTemplateKey,
} from './notification-catalog.js';

export {
  NOTIFICATION_CHANNELS,
  NOTIFICATION_TEMPLATES,
  type NotificationChannel,
  type NotificationTemplateKey,
} from './notification-catalog.js';

/**
 * Notification core (T7.06): the one writer of `notifications`
 * rows. Delivery (push/sms dispatch, retries) and the inbox read
 * are T7.07; this service only enqueues, inside the caller's
 * transaction.
 *
 * ## Atomic with the event, by construction
 *
 * `enqueue` takes the caller's `TxClient` and writes with it — no
 * nested transaction, no outbox, no after-commit hook. The order
 * and its notifications commit together or not at all, so a
 * notification can neither announce an event that rolled back nor
 * be lost after the event committed. The price is the converse:
 * an enqueue failure (a DB error, a param bug) fails the event
 * too. That is deliberate — silently losing the only notice of a
 * cancellation or a payout is worse than a retryable 500, and the
 * param validation below makes the failure a programming error
 * caught in tests, not a runtime condition. The one non-failure
 * is a recipient who no longer exists (deleted between the event
 * judgement and the enqueue): there is nobody to notify, the row
 * would cascade-delete anyway, so that recipient is skipped and
 * counted in a warning. Suspended users still get rows — the
 * record is theirs when they return.
 *
 * ## Snapshot rendering, template retained
 *
 * Title/body are rendered at enqueue in the recipient's
 * `preferred_language` and stored, because push/SMS need text at
 * dispatch time (T7.07) and the inbox must show what was sent.
 * `template_key` + resolved `params` are kept beside the snapshot
 * so T7.07 can re-render in-app rows after a language switch; a
 * bilingual name param (`storeNameEn`/`storeNameNe`) is collapsed
 * to the recipient's language before storing, so a re-render keeps
 * the original-language name — a proper noun, and the snapshot is
 * the primary text either way.
 *
 * ## Dedupe
 *
 * The caller names the event instance (`order.placed:<orderId>`,
 * `assignment.offered:<assignmentId>`); the stored key appends
 * user and channel, and the partial unique index (0019) makes a
 * replayed enqueue a no-op per row. Callers whose event can recur
 * for one entity (KYC decided twice, a second rider assigned
 * after a drop) include the instance discriminator (decision
 * timestamp, assignment id) in their key.
 *
 * ## Never logged
 *
 * Rendered title/body and param values stay out of logs: they can
 * carry names and amounts. Logs name template keys and counts.
 */

export interface EnqueueNotification {
  userId: string;
  templateKey: NotificationTemplateKey;
  /** Exact template params; a bilingual name as `<name>En`/`<name>Ne`. */
  params?: Readonly<Record<string, string | number>>;
  /** Defaults to the catalog policy; `in_app` is always added. */
  channels?: readonly NotificationChannel[];
  /** Event instance key, e.g. `order.placed:<orderId>`; user+channel are appended. */
  dedupeKey: string;
  /** Deep-link ids for T7.07 (`entityType`/`entityId`/`orderId`/…); ids only. */
  data?: Readonly<Record<string, string>>;
}

/** What order-event call sites need, read once inside their transaction. */
export interface OrderNotificationContext {
  customerId: string;
  orderNumber: string;
  storeId: string;
  storeNameEn: string;
  storeNameNe: string;
  total: string;
  riderUserId: string | null;
  riderFirstName: string | null;
}

export interface StoreNotificationContext {
  ownerId: string;
  storeNameEn: string;
  storeNameNe: string;
}

/** One product's low-stock state, for crossing detection. */
export interface LowStockSnapshot {
  productId: string;
  storeId: string;
  productNameEn: string;
  productNameNe: string;
  quantityOnHand: string;
  lowStock: boolean;
}

const DEDUPE_KEY_SHAPE = /^[A-Za-z0-9][A-Za-z0-9:._-]*$/;
const DATA_KEYS = new Set([
  'entityType',
  'entityId',
  'orderId',
  'storeId',
  'returnId',
  'refundId',
  'payoutId',
  'settlementId',
  'offerId',
  'assignmentId',
  'riderId',
  'productId',
]);
const PARAM_MAX_LENGTH = 120;
const TITLE_MAX_LENGTH = 200;
const BODY_MAX_LENGTH = 1000;

interface PreparedEvent {
  userId: string;
  templateKey: NotificationTemplateKey;
  /** Param name -> value, or the en/ne pair to collapse per recipient. */
  params: ReadonlyMap<string, string | { en: string; ne: string }>;
  channels: readonly NotificationChannel[];
  dedupeKey: string;
  data: Readonly<Record<string, string>>;
}

@Injectable()
export class NotificationService {
  private readonly logger = new Logger('Notifications');

  /**
   * Writes one recipient's notification set (one row per channel)
   * in the caller's transaction. Returns rows actually inserted —
   * 0 when the dedupe key already landed or the recipient is gone.
   */
  async enqueue(client: TxClient, event: EnqueueNotification): Promise<number> {
    return this.enqueueMany(client, [event]);
  }

  /**
   * The batch form: validates every event before any write, reads
   * recipient languages in one query, inserts in one statement.
   * Same transaction, same atomicity as {@link enqueue}.
   */
  async enqueueMany(client: TxClient, events: readonly EnqueueNotification[]): Promise<number> {
    if (events.length === 0) return 0;
    const prepared = events.map(prepareEvent);

    const userIds = [...new Set(prepared.map((event) => event.userId))];
    const { rows: recipients } = await client.query<{
      id: string;
      preferred_language: string;
    }>(
      `SELECT id, preferred_language
         FROM users
        WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL`,
      [userIds],
    );
    const languageByUser = new Map(
      recipients.map((row) => [
        row.id,
        row.preferred_language === 'ne' ? ('ne' as Language) : ('en' as Language),
      ]),
    );
    const missing = userIds.filter((id) => !languageByUser.has(id));
    if (missing.length > 0) {
      // Nobody to notify (deleted account): skip, never fail the
      // event. Count only — ids and bodies stay out of the log.
      this.logger.warn(`skipped notifications for ${missing.length} missing/deleted recipient(s)`);
    }

    const values: unknown[] = [];
    const tuples: string[] = [];
    for (const event of prepared) {
      const language = languageByUser.get(event.userId);
      if (language === undefined) continue;
      const params: Record<string, string> = {};
      for (const [name, value] of event.params) {
        params[name] = typeof value === 'string' ? value : value[language];
      }
      const rendered = renderNotification(event.templateKey, params, language);
      const title = rendered.title.slice(0, TITLE_MAX_LENGTH);
      const body = rendered.body.slice(0, BODY_MAX_LENGTH);
      for (const channel of event.channels) {
        const base = values.length;
        tuples.push(
          `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, ` +
            `$${base + 6}::jsonb, $${base + 7}::text, $${base + 8}::jsonb, $${base + 9}, ` +
            // ::text: the same parameter feeds the varchar channel
            // column, and bare reuse makes PG deduce two types.
            `$${base + 10}, CASE WHEN $${base + 7}::text = 'in_app' THEN now() END)`,
        );
        values.push(
          event.userId,
          event.templateKey,
          title,
          body,
          event.templateKey,
          JSON.stringify(params),
          channel,
          JSON.stringify(event.data),
          `${event.dedupeKey}:${event.userId}:${channel}`,
          // In-app delivery is the insert itself; push/sms wait
          // for the T7.07 dispatcher to claim them.
          channel === 'in_app' ? 'sent' : 'pending',
        );
      }
    }
    if (tuples.length === 0) return 0;

    const result = await client.query(
      `INSERT INTO notifications
         (user_id, type, title, body, template_key, params, channel, data,
          dedupe_key, status, sent_at)
       VALUES ${tuples.join(', ')}
       ON CONFLICT (dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING`,
      values,
    );
    return result.rowCount ?? 0;
  }

  /**
   * Store recipients: the owner plus staff. `all` for operations
   * every hand at the bench acts on (a new order, low stock);
   * `managers` for money and decisions (returns, settlements,
   * store status, offer outcomes) — the owner/manager split the
   * settlement and audit reads already draw. Active accounts only.
   */
  async storeUserIds(
    client: TxClient,
    storeId: string,
    scope: 'all' | 'managers',
  ): Promise<string[]> {
    const { rows } = await client.query<{ id: string }>(
      `SELECT u.id
         FROM users u
        WHERE u.deleted_at IS NULL AND u.status = 'active'
          AND (u.id = (SELECT owner_id FROM stores WHERE id = $1)
               OR EXISTS (SELECT 1 FROM store_staff ss
                           WHERE ss.store_id = $1 AND ss.user_id = u.id
                             AND ($2 = 'all' OR ss.role = 'manager')))
        ORDER BY u.id`,
      [storeId, scope],
    );
    return rows.map((row) => row.id);
  }

  /** The order facts every order-event notification is built from. */
  async orderContext(client: TxClient, orderId: string): Promise<OrderNotificationContext | null> {
    const { rows } = await client.query<{
      customer_id: string;
      order_number: string;
      store_id: string;
      store_name_en: string;
      store_name_ne: string;
      total: string;
      rider_user_id: string | null;
      rider_first_name: string | null;
    }>(
      `SELECT o.customer_id, o.order_number::text AS order_number, o.store_id,
              s.name_en AS store_name_en, s.name_ne AS store_name_ne,
              o.total::text AS total,
              r.user_id AS rider_user_id,
              split_part(ru.full_name, ' ', 1) AS rider_first_name
         FROM orders o
         JOIN stores s ON s.id = o.store_id
         LEFT JOIN riders r ON r.id = o.rider_id
         LEFT JOIN users ru ON ru.id = r.user_id
        WHERE o.id = $1`,
      [orderId],
    );
    const row = rows[0];
    if (row === undefined) return null;
    return {
      customerId: row.customer_id,
      orderNumber: row.order_number,
      storeId: row.store_id,
      storeNameEn: row.store_name_en,
      storeNameNe: row.store_name_ne,
      total: row.total,
      riderUserId: row.rider_user_id,
      riderFirstName: row.rider_first_name,
    };
  }

  /** Owner + bilingual name for store-scoped events. */
  async storeContext(client: TxClient, storeId: string): Promise<StoreNotificationContext | null> {
    const { rows } = await client.query<{
      owner_id: string;
      name_en: string;
      name_ne: string;
    }>(`SELECT owner_id, name_en, name_ne FROM stores WHERE id = $1`, [storeId]);
    const row = rows[0];
    if (row === undefined) return null;
    return { ownerId: row.owner_id, storeNameEn: row.name_en, storeNameNe: row.name_ne };
  }

  /** The user behind a rider profile (payout/KYC recipients). */
  async riderUserId(client: TxClient, riderId: string): Promise<string | null> {
    const { rows } = await client.query<{ user_id: string }>(
      `SELECT user_id FROM riders WHERE id = $1`,
      [riderId],
    );
    return rows[0]?.user_id ?? null;
  }

  /** Low-stock state of products, read before a stock-moving write. */
  async lowStockSnapshot(
    client: TxClient,
    productIds: readonly string[],
  ): Promise<LowStockSnapshot[]> {
    if (productIds.length === 0) return [];
    return this.lowStockQuery(client, 'p.id = ANY($1::uuid[])', [[...new Set(productIds)]]);
  }

  /** The same, for every product on an order (the ready transition). */
  async lowStockSnapshotForOrder(client: TxClient, orderId: string): Promise<LowStockSnapshot[]> {
    return this.lowStockQuery(
      client,
      `p.id IN (SELECT pv.product_id
                  FROM order_items oi
                  JOIN product_variants pv ON pv.id = oi.variant_id
                 WHERE oi.order_id = $1)`,
      [orderId],
    );
  }

  private async lowStockQuery(
    client: TxClient,
    where: string,
    params: readonly unknown[],
  ): Promise<LowStockSnapshot[]> {
    const { rows } = await client.query<{
      product_id: string;
      store_id: string;
      name_en: string;
      name_ne: string;
      quantity_on_hand: string;
      low_stock: boolean;
    }>(
      `SELECT p.id AS product_id, p.store_id, p.name_en, p.name_ne,
              trim_scale(i.quantity_on_hand)::text AS quantity_on_hand,
              (i.low_stock_threshold > 0
               AND i.quantity_on_hand <= i.low_stock_threshold) AS low_stock
         FROM products p
         JOIN inventory i ON i.product_id = p.id
        WHERE ${where}`,
      params,
    );
    return rows.map((row) => ({
      productId: row.product_id,
      storeId: row.store_id,
      productNameEn: row.name_en,
      productNameNe: row.name_ne,
      quantityOnHand: row.quantity_on_hand,
      lowStock: row.low_stock,
    }));
  }

  /**
   * Notifies owner + all staff of each product that crossed into
   * low stock since `before` was read. Crossing-only: selling
   * further into an already-low product does not re-nag, and a
   * restock above the threshold re-arms the next crossing. The
   * caller supplies the instance token (movement/order/threshold
   * write) so a replayed transaction cannot double-notify.
   */
  async notifyLowStockCrossings(
    client: TxClient,
    before: readonly LowStockSnapshot[],
    token: string,
  ): Promise<number> {
    const candidates = before.filter((row) => !row.lowStock);
    if (candidates.length === 0) return 0;
    const after = await this.lowStockSnapshot(
      client,
      candidates.map((row) => row.productId),
    );
    const crossed = after.filter((row) => row.lowStock);
    if (crossed.length === 0) return 0;

    const events: EnqueueNotification[] = [];
    const recipientsByStore = new Map<string, string[]>();
    for (const row of crossed) {
      let recipients = recipientsByStore.get(row.storeId);
      if (recipients === undefined) {
        recipients = await this.storeUserIds(client, row.storeId, 'all');
        recipientsByStore.set(row.storeId, recipients);
      }
      for (const userId of recipients) {
        events.push({
          userId,
          templateKey: 'lowStock',
          params: {
            productNameEn: row.productNameEn,
            productNameNe: row.productNameNe,
            quantity: row.quantityOnHand,
          },
          dedupeKey: `inventory.low_stock:${row.productId}:${token}`,
          data: { entityType: 'product', entityId: row.productId, storeId: row.storeId },
        });
      }
    }
    return this.enqueueMany(client, events);
  }
}

/** Validates one event against the catalog; throws on a caller bug. */
function prepareEvent(event: EnqueueNotification): PreparedEvent {
  const template = NOTIFICATION_TEMPLATES[event.templateKey];
  if (template === undefined) {
    throw new Error(`unknown notification template: ${String(event.templateKey)}`);
  }
  if (!DEDUPE_KEY_SHAPE.test(event.dedupeKey) || event.dedupeKey.length > 120) {
    throw new Error(`invalid notification dedupe key for ${event.templateKey}`);
  }

  const raw = event.params ?? {};
  const params = new Map<string, string | { en: string; ne: string }>();
  const consumed = new Set<string>();
  for (const name of template.params) {
    if (name in raw) {
      params.set(name, sanitizeParam(event.templateKey, name, raw[name]!));
      consumed.add(name);
    } else if (`${name}En` in raw && `${name}Ne` in raw) {
      params.set(name, {
        en: sanitizeParam(event.templateKey, name, raw[`${name}En`]!),
        ne: sanitizeParam(event.templateKey, name, raw[`${name}Ne`]!),
      });
      consumed.add(`${name}En`);
      consumed.add(`${name}Ne`);
    } else {
      throw new Error(`notification ${event.templateKey} is missing param ${name}`);
    }
  }
  for (const key of Object.keys(raw)) {
    if (!consumed.has(key)) {
      // The allowlist is the PII control: an undeclared param —
      // a phone, a code, a reason — never reaches a body.
      throw new Error(`notification ${event.templateKey} does not take param ${key}`);
    }
  }

  const requested = event.channels ?? template.channels;
  const channels: NotificationChannel[] = ['in_app'];
  for (const channel of requested) {
    if (!(NOTIFICATION_CHANNELS as readonly string[]).includes(channel)) {
      throw new Error(`unknown notification channel: ${String(channel)}`);
    }
    if (!channels.includes(channel)) channels.push(channel);
  }

  const data: Record<string, string> = {};
  for (const [key, value] of Object.entries(event.data ?? {})) {
    if (!DATA_KEYS.has(key)) {
      throw new Error(`notification ${event.templateKey} does not take data key ${key}`);
    }
    data[key] = sanitizeParam(event.templateKey, key, value);
  }

  return {
    userId: event.userId,
    templateKey: event.templateKey,
    params,
    channels,
    dedupeKey: event.dedupeKey,
    data,
  };
}

/**
 * One param value, made safe for a stored/pushed plain-text body:
 * control characters stripped (no newline smuggling into an SMS),
 * trimmed, length-capped. Braces need no escaping — interpolation
 * is single-pass, so a value containing `{amount}` renders
 * literally and is never re-interpolated. A rider name is cut to
 * its first word: the customer needs to recognise the rider at
 * the door, not learn their full name from a lock screen.
 */
function sanitizeParam(templateKey: string, name: string, value: string | number): string {
  let text = String(value)
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (name === 'riderName') text = text.split(' ')[0] ?? '';
  if (text.length === 0) {
    throw new Error(`notification ${templateKey} param ${name} is empty`);
  }
  return text.slice(0, PARAM_MAX_LENGTH);
}
