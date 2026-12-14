import { Injectable } from '@nestjs/common';
import { DbService, type Row, type TxClient } from '../../db/db.service.js';
import type { PaymentRow } from './payments.repository.js';

/**
 * Wallet reads and the top-up credit (T5.04).
 *
 * The balance is never written here: `wallets` is revoked from
 * the app role (0002) and only the `apply_wallet_txn` trigger
 * moves it, one ledger row at a time — which is also what
 * creates the wallet row, lazily, on the first entry. A read
 * therefore never creates state: no wallet row is balance
 * `0.00` and an empty ledger.
 *
 * The credit is the one ledger write this file makes, and the
 * DB carries its invariants (T5.01): `guard_wallet_txn_payment`
 * requires a paid `wallet_topup` payment of the same user for
 * the same amount, and `uq_wallet_txn_payment` allows exactly
 * one credit per payment. The insert below leans on that
 * unique with `ON CONFLICT DO NOTHING`, so crediting is
 * idempotent by construction — the webhook's duplicate path
 * can re-attempt it and change nothing.
 */

/** One ledger row beside the balance snapshot it was read with. */
export interface WalletLedgerRow extends Row {
  balance: string;
  id: string | null;
  reason: string | null;
  amount: string | null;
  balance_after: string | null;
  order_id: string | null;
  payment_id: string | null;
  created_at: string | null;
}

const ISO_UTC = `'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'`;

@Injectable()
export class WalletRepository {
  constructor(private readonly db: DbService) {}

  /**
   * The balance and one ledger page (newest first) in a single
   * statement, so the two are one snapshot: a credit landing
   * mid-read cannot make the balance disagree with the page
   * beside it. The keyset is the ledger id (`BIGSERIAL`,
   * monotonic with insertion) — entries written during a walk
   * are newer than the cursor and never shift older pages.
   * `balance_after` is the ledger sum up to that entry,
   * computed in SQL so every page is self-checking; the newest
   * entry's `balance_after` is the ledger total, which the
   * trigger keeps equal to `wallets.balance`.
   *
   * Always returns at least one row (the balance, with null
   * entry fields when the ledger page is empty). Fetches
   * `fetchLimit` entries; the service asks for `limit + 1`.
   */
  async balanceAndLedger(
    userId: string,
    cursorId: string | null,
    fetchLimit: number,
  ): Promise<WalletLedgerRow[]> {
    return this.db.query<WalletLedgerRow>(
      `WITH bal AS (
         SELECT COALESCE(
                  (SELECT balance FROM wallets WHERE user_id = $1),
                  0::numeric(12,2)
                )::text AS balance
       )
       SELECT bal.balance,
              wt.id::text AS id,
              wt.reason,
              wt.amount::text AS amount,
              (SELECT COALESCE(SUM(w2.amount), 0)::text
                 FROM wallet_transactions w2
                WHERE w2.user_id = wt.user_id AND w2.id <= wt.id)
                AS balance_after,
              wt.order_id,
              wt.payment_id,
              to_char(wt.created_at AT TIME ZONE 'UTC', ${ISO_UTC}) AS created_at
         FROM bal
         LEFT JOIN wallet_transactions wt
           ON wt.user_id = $1
          AND ($2::bigint IS NULL OR wt.id < $2::bigint)
        ORDER BY wt.id DESC
        LIMIT $3`,
      [userId, cursorId, fetchLimit],
    );
  }

  /**
   * Writes the `pending` top-up payment: purpose
   * `wallet_topup`, no order (the linkage CHECK's shape),
   * provider named now so the webhook can judge the callback
   * against it. The caller asks the provider port inside the
   * same transaction, so a throwing stub rolls this row back
   * with everything else — no orphan pending top-up.
   */
  async insertTopupPayment(
    client: TxClient,
    topup: { userId: string; method: string; amount: string; idempotencyKey: string },
  ): Promise<PaymentRow> {
    const { rows } = await client.query<PaymentRow>(
      `INSERT INTO payments
         (order_id, user_id, purpose, method, amount, status,
          provider, idempotency_key)
       VALUES (NULL, $1, 'wallet_topup', $2::payment_method, $3::numeric, 'pending', $2::text, $4)
       RETURNING id, order_id, purpose, method, status,
                 amount::text AS amount, provider, provider_ref, provider_payload,
                 to_char(created_at AT TIME ZONE 'UTC', ${ISO_UTC}) AS created_at,
                 to_char(paid_at AT TIME ZONE 'UTC', ${ISO_UTC}) AS paid_at`,
      [topup.userId, topup.method, topup.amount, topup.idempotencyKey],
    );
    return rows[0]!;
  }

  /**
   * Credits the wallet for a paid top-up payment — the ledger
   * row the trigger applies to the balance. Called by the
   * webhook in the same transaction that marks the payment
   * paid (the guard requires `paid`, so the order matters),
   * and re-attempted harmlessly on a duplicate delivery:
   * `ON CONFLICT` on `uq_wallet_txn_payment` makes the second
   * attempt a no-op. Returns the ledger id when this call
   * wrote the credit, null when it already existed — the
   * caller audits `wallet.credit` only for the write.
   * `created_by` stays null: the actor is the provider
   * callback, and `payment_id` is the provenance.
   */
  async creditTopup(
    client: TxClient,
    credit: { userId: string; paymentId: string; amount: string },
  ): Promise<string | null> {
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO wallet_transactions (user_id, amount, reason, payment_id)
       VALUES ($1, $2, 'topup', $3)
       ON CONFLICT (payment_id) WHERE payment_id IS NOT NULL DO NOTHING
       RETURNING id::text AS id`,
      [credit.userId, credit.amount, credit.paymentId],
    );
    return rows[0]?.id ?? null;
  }
}
