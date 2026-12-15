import { Injectable } from '@nestjs/common';
import { DbService, type Row, type TxClient } from '../../db/db.service.js';

/**
 * Payment-initiation reads and writes (T5.02). Everything runs
 * inside the initiating transaction: the customer row locks first
 * (the serialisation point every customer mutation shares), then
 * the order row, so the total charged is the total as locked —
 * a concurrent weigh, cancel or second initiation is decided by
 * whoever locks first and the loser re-reads the decided state.
 *
 * The DB carries the invariants this file relies on (T5.01): the
 * payer must be the order's customer, identity/money fields are
 * immutable once written, `pending → failed` is the supersede
 * walk, and `uq_payment_idempotency` scopes the key to the payer.
 * `recompute_payment_status` (trigger) keeps
 * `orders.payment_status` honest from the rows written here; the
 * wallet debit goes through the ledger, the only wallet write the
 * app role may make (`apply_wallet_txn` refuses a negative
 * balance, rolling the initiation back — the placement pattern).
 */

/** The locked customer row initiation judges. */
export interface LockedPayerRow extends Row {
  status: string;
  deleted_at: Date | null;
}

/** The locked order row initiation judges and charges against. */
export interface LockedPayableOrderRow extends Row {
  id: string;
  order_number: string;
  store_id: string;
  status: string;
  payment_method: string;
  payment_status: string;
  total: string;
}

/**
 * One `payments` row as the webhook judges it (T5.03): the payer
 * and provider transaction beside the customer-surface fields.
 * The stored payload is never read back — it is dispute evidence,
 * not state.
 */
export interface WebhookPaymentRow extends Row {
  id: string;
  order_id: string | null;
  user_id: string;
  purpose: string;
  method: string;
  status: string;
  amount: string;
  provider: string | null;
  provider_ref: string | null;
  provider_txn_id: string | null;
}

/**
 * One `payments` row as initiation judges it. `provider_ref` /
 * `provider_payload` are internal binding state (the stored
 * Khalti pidx + payment URL a replay re-answers); they never
 * reach the wire — `toWire` picks the customer fields.
 */
export interface PaymentRow extends Row {
  id: string;
  order_id: string | null;
  purpose: string;
  method: string;
  status: string;
  amount: string;
  provider: string | null;
  provider_ref: string | null;
  provider_payload: unknown;
  created_at: string;
  paid_at: string | null;
}

const ISO_UTC = `'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'`;

const PAYMENT_SELECT = `
  SELECT id, order_id, purpose, method, status,
         amount::text AS amount, provider, provider_ref, provider_payload,
         to_char(created_at AT TIME ZONE 'UTC', ${ISO_UTC}) AS created_at,
         to_char(paid_at AT TIME ZONE 'UTC', ${ISO_UTC}) AS paid_at
    FROM payments`;

@Injectable()
export class PaymentsRepository {
  constructor(private readonly db: DbService) {}

  /**
   * Locks the caller's user row — closes the deletion race and
   * serialises one customer's initiations, so a double-submit's
   * second transaction sees the first's payment and replays it.
   * Null when the row is gone or not a customer.
   */
  async lockCustomer(client: TxClient, customerId: string): Promise<LockedPayerRow | null> {
    const { rows } = await client.query<LockedPayerRow>(
      `SELECT status, deleted_at
         FROM users
        WHERE id = $1 AND role = 'customer'
        FOR UPDATE`,
      [customerId],
    );
    return rows[0] ?? null;
  }

  /**
   * The payment this payer already initiated under this key, if
   * any — across purposes, because the unique index is: a key
   * spent on a top-up (T5.04) or another order is a conflict here,
   * not a second payment.
   */
  async findByIdempotencyKey(
    client: TxClient,
    userId: string,
    idempotencyKey: string,
  ): Promise<PaymentRow | null> {
    const { rows } = await client.query<PaymentRow>(
      `${PAYMENT_SELECT} WHERE user_id = $1 AND idempotency_key = $2`,
      [userId, idempotencyKey],
    );
    return rows[0] ?? null;
  }

  /**
   * Locks the caller's order row. Null is the ownership 404 —
   * another customer's order and a missing id are the same.
   */
  async lockOwnedOrder(
    client: TxClient,
    customerId: string,
    orderId: string,
  ): Promise<LockedPayableOrderRow | null> {
    const { rows } = await client.query<LockedPayableOrderRow>(
      `SELECT id, order_number::text AS order_number, store_id, status,
              payment_method, payment_status, total::text AS total
         FROM orders
        WHERE id = $1 AND customer_id = $2
        FOR UPDATE`,
      [orderId, customerId],
    );
    return rows[0] ?? null;
  }

  /** Money already captured against the order (`paid`/`partially_refunded`), NPR decimal string. */
  async paidTotal(client: TxClient, orderId: string): Promise<string> {
    const { rows } = await client.query<{ paid: string }>(
      `SELECT COALESCE(SUM(amount), 0)::text AS paid
         FROM payments
        WHERE order_id = $1 AND status IN ('paid', 'partially_refunded')`,
      [orderId],
    );
    return rows[0]!.paid;
  }

  /** The order's live `pending` attempts, oldest first. */
  async pendingPayments(client: TxClient, orderId: string): Promise<PaymentRow[]> {
    const { rows } = await client.query<PaymentRow>(
      `${PAYMENT_SELECT} WHERE order_id = $1 AND status = 'pending'
        ORDER BY created_at, id`,
      [orderId],
    );
    return rows;
  }

  /**
   * Fails every pending attempt against the order — a new
   * initiation supersedes the old ones, so two provider pages can
   * never both capture. Returns the superseded ids for the audit
   * row. `pending → failed` is the guard's legal walk; a webhook
   * arriving later for a superseded attempt finds a terminal row.
   */
  async supersedePending(client: TxClient, orderId: string): Promise<string[]> {
    const { rows } = await client.query<{ id: string }>(
      `UPDATE payments SET status = 'failed'
        WHERE order_id = $1 AND status = 'pending'
        RETURNING id`,
      [orderId],
    );
    return rows.map((row) => row.id);
  }

  /** The customer's wallet balance; no wallet row yet is zero. */
  async walletBalance(client: TxClient, customerId: string): Promise<string> {
    const { rows } = await client.query<{ balance: string }>(
      `SELECT COALESCE(
                (SELECT balance FROM wallets WHERE user_id = $1), 0
              )::text AS balance`,
      [customerId],
    );
    return rows[0]!.balance;
  }

  /**
   * Debits the wallet through the ledger (reason `order_payment`,
   * the placement debit). `apply_wallet_txn` applies it and
   * refuses a negative balance, rolling the initiation back; the
   * service pre-checks for the param-carrying error.
   */
  async debitWallet(
    client: TxClient,
    debit: { customerId: string; orderId: string; amount: string },
  ): Promise<void> {
    await client.query(
      `INSERT INTO wallet_transactions (user_id, amount, reason, order_id, created_by)
       VALUES ($1, -$2::numeric, 'order_payment', $3, $1)`,
      [debit.customerId, debit.amount, debit.orderId],
    );
  }

  /**
   * Writes the payment row: `pending` for a provider attempt
   * (provider named now, txn id/payload filled by the T5.03
   * webhook in the same update that marks it paid), `paid` for
   * wallet beside its ledger debit. Purpose is always `order`
   * here; the amount is the locked order total the caller read.
   */
  async insertPayment(
    client: TxClient,
    payment: {
      orderId: string;
      userId: string;
      method: string;
      amount: string;
      status: 'pending' | 'paid';
      provider: string | null;
      idempotencyKey: string;
    },
  ): Promise<PaymentRow> {
    const { rows } = await client.query<PaymentRow>(
      `INSERT INTO payments
         (order_id, user_id, purpose, method, amount, status,
          provider, paid_at, idempotency_key)
       VALUES ($1, $2, 'order', $3, $4, $5::payment_status, $6,
               CASE WHEN $5 = 'paid' THEN now() END, $7)
       RETURNING id, order_id, purpose, method, status,
                 amount::text AS amount, provider, provider_ref, provider_payload,
                 to_char(created_at AT TIME ZONE 'UTC', ${ISO_UTC}) AS created_at,
                 to_char(paid_at AT TIME ZONE 'UTC', ${ISO_UTC}) AS paid_at`,
      [
        payment.orderId,
        payment.userId,
        payment.method,
        payment.amount,
        payment.status,
        payment.provider,
        payment.idempotencyKey,
      ],
    );
    return rows[0]!;
  }

  /**
   * Switches the order's payment method to the initiated one.
   * This is what makes paying a COD order safe: the delivery
   * trigger records cash only for `payment_method = 'cod'`, the
   * weight-adjustment refund queues only for non-COD, and refund
   * routing reads the method — leaving `cod` on a prepaid order
   * would double-collect at the door. For an online initiation it
   * also arms the accept guard (unpaid non-COD cannot be
   * accepted). The status predicate is not repeated: the row is
   * locked and the service already judged it payable.
   */
  async setOrderPaymentMethod(client: TxClient, orderId: string, method: string): Promise<void> {
    await client.query(`UPDATE orders SET payment_method = $2 WHERE id = $1`, [orderId, method]);
  }

  /** Whether the order is the caller's — the list read's ownership 404. */
  async ownsOrder(customerId: string, orderId: string): Promise<boolean> {
    const row = await this.db.queryOne<{ id: string }>(
      `SELECT id FROM orders WHERE id = $1 AND customer_id = $2`,
      [orderId, customerId],
    );
    return row !== null;
  }

  /** Every attempt against the order, oldest first (the history the client renders). */
  async listPayments(orderId: string): Promise<PaymentRow[]> {
    return this.db.query<PaymentRow>(
      `${PAYMENT_SELECT} WHERE order_id = $1 ORDER BY created_at, id`,
      [orderId],
    );
  }

  /**
   * Locks the payment a verified callback names (T5.03). The row
   * lock serialises duplicate deliveries of the same callback:
   * the second transaction waits, then re-reads the decided
   * state and answers duplicate instead of marking twice. Null
   * when no such payment exists — the webhook's unknown-payment
   * answer, never a guess at a neighbouring row.
   */
  async lockPaymentById(client: TxClient, paymentId: string): Promise<WebhookPaymentRow | null> {
    const { rows } = await client.query<WebhookPaymentRow>(
      `SELECT id, order_id, user_id, purpose, method, status,
              amount::text AS amount, provider, provider_ref, provider_txn_id
         FROM payments
        WHERE id = $1
        FOR UPDATE`,
      [paymentId],
    );
    return rows[0] ?? null;
  }

  /**
   * One payment by id, unlocked (T11.06 eSewa handoff page): the
   * read only decides whether the signed form may be re-issued —
   * pending, eSewa, bound to its initiation reference — and the
   * callback judgement re-locks the row before deciding anything,
   * so no lock is held across rendering a page.
   */
  async findPaymentById(paymentId: string): Promise<WebhookPaymentRow | null> {
    return this.db.queryOne<WebhookPaymentRow>(
      `SELECT id, order_id, user_id, purpose, method, status,
              amount::text AS amount, provider, provider_ref, provider_txn_id
         FROM payments
        WHERE id = $1`,
      [paymentId],
    );
  }

  /**
   * The payment already carrying this provider transaction, if
   * any — the `uq_payment_provider_txn` dedupe read. A hit naming
   * a different payment than the callback's is a replayed
   * transaction, refused rather than acked.
   */
  async findByProviderTxn(
    client: TxClient,
    provider: string,
    providerTxnId: string,
  ): Promise<WebhookPaymentRow | null> {
    const { rows } = await client.query<WebhookPaymentRow>(
      `SELECT id, order_id, user_id, purpose, method, status,
              amount::text AS amount, provider, provider_ref, provider_txn_id
         FROM payments
        WHERE provider = $1 AND provider_txn_id = $2`,
      [provider, providerTxnId],
    );
    return rows[0] ?? null;
  }

  /**
   * The verified-callback walk: `pending → paid` filling
   * `provider_txn_id`/`provider_payload` in the same update (the
   * T5.01 guard freezes provider fields once the payment leaves
   * `pending`, so they must land together), `paid_at` stamped by
   * the same statement. The status predicate is repeated so a
   * row decided between lock and update matches nothing instead
   * of walking illegally — the guard would refuse anyway, this
   * keeps the refusal a value, not an exception. The
   * `recompute_payment_status` trigger moves the order.
   */
  async markPaidFromCallback(
    client: TxClient,
    paymentId: string,
    providerTxnId: string,
    redactedPayloadJson: string,
  ): Promise<boolean> {
    const { rows } = await client.query<{ id: string }>(
      `UPDATE payments
          SET status = 'paid', paid_at = now(),
              provider_txn_id = $2, provider_payload = $3::jsonb
        WHERE id = $1 AND status = 'pending'
        RETURNING id`,
      [paymentId, providerTxnId, redactedPayloadJson],
    );
    return rows.length === 1;
  }

  /** The failed-callback walk: `pending → failed`, provider fields in the same update. */
  async markFailedFromCallback(
    client: TxClient,
    paymentId: string,
    providerTxnId: string,
    redactedPayloadJson: string,
  ): Promise<boolean> {
    const { rows } = await client.query<{ id: string }>(
      `UPDATE payments
          SET status = 'failed',
              provider_txn_id = $2, provider_payload = $3::jsonb
        WHERE id = $1 AND status = 'pending'
        RETURNING id`,
      [paymentId, providerTxnId, redactedPayloadJson],
    );
    return rows.length === 1;
  }

  /**
   * Stores the callback evidence on a still-`pending` payment
   * without walking it — the amount-mismatch case: the payload is
   * dispute evidence, the payment stays payable, and a corrected
   * callback carrying the same transaction id can still mark it
   * paid (provider fields may change while `pending`; the guard
   * freezes them only on leaving it).
   */
  /**
   * Phase B of two-phase initiation (T11.05): binds the
   * provider's initiation reference (Khalti `pidx`, eSewa
   * `transaction_uuid`) and the initiation evidence (including
   * the Khalti payment URL a replay re-answers) to the still-
   * `pending` attempt. False when the attempt was superseded or
   * decided while the provider call was in flight — the caller
   * then answers the decided state, never the stale redirect.
   */
  async attachProviderRef(
    client: TxClient,
    paymentId: string,
    providerRef: string,
    initiationPayloadJson: string,
  ): Promise<boolean> {
    const { rows } = await client.query<{ id: string }>(
      `UPDATE payments
          SET provider_ref = $2, provider_payload = $3::jsonb
        WHERE id = $1 AND status = 'pending'
        RETURNING id`,
      [paymentId, providerRef, initiationPayloadJson],
    );
    return rows.length === 1;
  }

  /**
   * Phase B failure walk: the provider refused or could not be
   * reached, so the attempt fails and a fresh initiation is the
   * retry. Predicated on `pending` — a callback that somehow
   * already decided the attempt wins.
   */
  async markAttemptFailed(client: TxClient, paymentId: string): Promise<boolean> {
    const { rows } = await client.query<{ id: string }>(
      `UPDATE payments SET status = 'failed'
        WHERE id = $1 AND status = 'pending'
        RETURNING id`,
      [paymentId],
    );
    return rows.length === 1;
  }

  /**
   * A failed online attempt on an order that started as COD returns
   * the order to cash-on-delivery. Initiation switched
   * `payment_method` away from `cod` (see setOrderPaymentMethod);
   * leaving it switched after the attempt failed would strand the
   * order: the accept guard refuses unpaid non-COD orders and the
   * delivery trigger records cash only for `cod`, so the customer
   * could neither be accepted nor pay at the door. The initiation
   * audit row is the record of the previous method (there is no
   * column for it); only a `cod` origin reverts — an order placed
   * as eSewa/Khalti stays online-payable after a failure. Guards:
   * no other pending/captured payment (a live attempt or captured
   * money owns the method), and the order is not terminal.
   * `payment_status` returns to `pending`: the failed attempt is
   * history, the COD obligation is what is outstanding.
   */
  async revertCodOrderAfterFailedAttempt(
    client: TxClient,
    paymentId: string,
    orderId: string,
  ): Promise<boolean> {
    const { rows } = await client.query<{ id: string }>(
      `UPDATE orders o
          SET payment_method = 'cod', payment_status = 'pending'
        WHERE o.id = $2
          AND o.payment_method IN ('esewa', 'khalti')
          AND o.status NOT IN ('delivered', 'cancelled', 'rejected')
          AND EXISTS (
            SELECT 1 FROM audit_logs a
             WHERE a.action = 'payment.initiate'
               AND a.entity_type = 'payment'
               AND a.entity_id = $1
               AND a.new_data->>'previousPaymentMethod' = 'cod')
          AND NOT EXISTS (
            SELECT 1 FROM payments p
             WHERE p.order_id = o.id
               AND p.status IN ('pending', 'paid', 'partially_refunded', 'refunded'))
        RETURNING o.id`,
      [paymentId, orderId],
    );
    return rows.length === 1;
  }

  async storeCallbackEvidence(
    client: TxClient,
    paymentId: string,
    providerTxnId: string,
    redactedPayloadJson: string,
  ): Promise<void> {
    await client.query(
      `UPDATE payments
          SET provider_txn_id = $2, provider_payload = $3::jsonb
        WHERE id = $1 AND status = 'pending'`,
      [paymentId, providerTxnId, redactedPayloadJson],
    );
  }
}
