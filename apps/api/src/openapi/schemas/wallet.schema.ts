import { PAYMENT_STATUSES, WALLET_TXN_REASONS } from '@etarkari/shared/enums';
import { MONEY_STRING } from '../../modules/products/variant-rules.js';
import { registry, z } from '../registry.js';
import { PaymentRedirectSchema } from './payments.schema.js';

/**
 * Wallet schemas (T5.04): `GET /me/wallet` and
 * `POST /me/wallet/topup`.
 *
 * Decisions where the roadmap was silent, recorded in
 * `docs/phase5-notes.md` §4:
 *
 *   - **The balance is the ledger's, never a stored client
 *     value.** `balance` is `wallets.balance`, which only the
 *     `apply_wallet_txn` trigger moves, one ledger row at a
 *     time; the ledger page rides the same response so the
 *     client renders balance and history from one snapshot.
 *     A customer who has never transacted has no wallet row
 *     yet (the trigger creates it lazily on the first ledger
 *     entry and the app role may not insert one), so the read
 *     answers `0.00` with an empty ledger instead of creating
 *     state on a GET.
 *   - **Ledger entries are newest first, keyset-paginated by
 *     ledger id.** `amount` is signed (credit positive, debit
 *     negative) and `balanceAfter` is the running ledger sum
 *     up to that entry, so a page is self-checking without
 *     walking the whole history. Entry ids are strings: the
 *     ledger key is a `BIGSERIAL` and must not round-trip
 *     through a JSON number.
 *   - **Top-up amount is the client's, bounded.** Unlike an
 *     order payment (amount = the order total), a top-up is
 *     for whatever the customer chooses between NPR 10 and
 *     NPR 100,000 per initiation; the service refuses outside
 *     that with a field rule naming the bound. The method is
 *     `esewa`/`khalti` only — topping up by wallet or COD is
 *     not recordable (DB CHECK, T5.01) and is a shape refusal
 *     here, not a state conflict. Credit lands only on the
 *     verified provider callback, never at initiation.
 */

export const WalletQuerySchema = registry.register(
  'WalletQuery',
  z
    .object({
      cursor: z
        .string()
        .min(1)
        .max(512)
        .optional()
        .openapi({
          description:
            'Opaque keyset cursor from a previous response’s ' +
            '`ledger.nextCursor`. Omit for the first page; never construct one.',
        }),
      limit: z.coerce.number().int().optional().openapi({
        description: 'Ledger page size, default 20, clamped to 1–100.',
        example: 20,
      }),
    })
    .strict()
    .openapi({
      description: 'Wallet read query: the ledger page to return, newest first.',
      additionalProperties: false,
    }),
);
export type WalletQuery = z.infer<typeof WalletQuerySchema>;

/** One `wallet_transactions` row as the customer sees it. */
export const WalletLedgerEntrySchema = registry.register(
  'WalletLedgerEntry',
  z
    .object({
      id: z.string().describe('Ledger entry id (a string: the key is a 64-bit serial).'),
      reason: z
        .enum(WALLET_TXN_REASONS)
        .describe(
          '`topup` credit, `order_payment` debit, `refund`/`store_credit` ' +
            'credit, `payout` or `adjustment`.',
        ),
      amount: z.string().describe('Signed NPR decimal string: credits positive, debits negative.'),
      balanceAfter: z
        .string()
        .describe(
          'The wallet balance immediately after this entry — the ledger ' +
            'sum up to and including it, NPR decimal string.',
        ),
      orderId: z
        .string()
        .uuid()
        .nullable()
        .describe('The order this entry paid for or refunded, or null.'),
      paymentId: z
        .string()
        .uuid()
        .nullable()
        .describe(
          'The `wallet_topup` payment that funded this credit, or null ' +
            'for entries no payment funded.',
        ),
      createdAt: z.string().describe('When the entry was written, ISO 8601 UTC.'),
    })
    .openapi({
      description: 'One wallet ledger entry.',
      additionalProperties: false,
    }),
);
export type WalletLedgerEntry = z.infer<typeof WalletLedgerEntrySchema>;

/** The caller's wallet: balance plus one ledger page. */
export const WalletResponseSchema = registry.register(
  'WalletResponse',
  z
    .object({
      balance: z
        .string()
        .describe(
          'Current balance, NPR decimal string. `0.00` before the first ' +
            'ledger entry — the wallet row is created lazily by the ledger.',
        ),
      currency: z.literal('NPR').describe('The wallet currency. Always NPR.'),
      ledger: z
        .object({
          items: z.array(WalletLedgerEntrySchema).describe('Ledger entries, newest first.'),
          nextCursor: z
            .string()
            .nullable()
            .describe('Cursor for the next (older) page, or null when the walk is finished.'),
        })
        .openapi({
          description: 'One keyset page of the ledger.',
          additionalProperties: false,
        }),
    })
    .openapi({
      description: 'The caller’s wallet balance and ledger page.',
      additionalProperties: false,
    }),
);
export type WalletResponse = z.infer<typeof WalletResponseSchema>;

export const WalletTopupRequestSchema = registry.register(
  'WalletTopupRequest',
  z
    .object({
      amount: z
        .string()
        .regex(MONEY_STRING)
        .openapi({
          description:
            'How much to add, NPR decimal string, between `10.00` and ' +
            '`100000.00` per top-up. The wallet is credited only when ' +
            'the provider callback verifies this exact amount.',
          example: '500.00',
        }),
      method: z.enum(['esewa', 'khalti']).openapi({
        description:
          'The provider to pay through. Until the provider adapters go ' +
          'live (T11.05) initiation answers 501 `NOT_IMPLEMENTED` and ' +
          'nothing is recorded.',
        example: 'esewa',
      }),
    })
    .strict()
    .openapi({
      description: 'A wallet top-up request. Send with a required `Idempotency-Key` header.',
      additionalProperties: false,
    }),
);
export type WalletTopupRequest = z.infer<typeof WalletTopupRequestSchema>;

/** One top-up attempt, as the customer sees it. No order: a top-up funds the wallet. */
export const WalletTopupSchema = registry.register(
  'WalletTopup',
  z
    .object({
      id: z.string().uuid(),
      purpose: z.literal('wallet_topup'),
      method: z.enum(['esewa', 'khalti']),
      status: z
        .enum(PAYMENT_STATUSES)
        .describe(
          '`pending` awaiting the provider, `paid` once the verified ' +
            'callback credited the wallet, or `failed`.',
        ),
      amount: z.string().describe('The top-up amount, NPR decimal string.'),
      provider: z.string().describe('The provider name — the same as `method`.'),
      redirect: PaymentRedirectSchema.nullable().describe(
        'The provider handoff while the top-up is `pending`; null once ' +
          'it is decided (it is not stored).',
      ),
      createdAt: z.string().describe('When the attempt was created, ISO 8601 UTC.'),
      paidAt: z
        .string()
        .nullable()
        .describe('When the provider payment was confirmed, ISO 8601 UTC, or null.'),
    })
    .openapi({
      description: 'One wallet top-up attempt.',
      additionalProperties: false,
    }),
);
export type WalletTopup = z.infer<typeof WalletTopupSchema>;
