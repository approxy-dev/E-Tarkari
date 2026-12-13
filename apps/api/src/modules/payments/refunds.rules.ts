import type { PaymentMethod, ResolutionType } from '@etarkari/shared/enums';
import type { PaymentProviderName } from './payment-provider.port.js';

/**
 * Refund routing (T5.05): where processing sends the money,
 * decided by the original payment method — with one override.
 *
 *   - A store-credit return resolution always credits the
 *     wallet as `store_credit`, whatever paid for the order:
 *     the customer chose credit over cash back (T5.06 writes
 *     those refunds), so the provider is never asked.
 *   - `wallet` refunds credit the wallet (`refund_effects`,
 *     0001): the money came out of the wallet and goes back.
 *   - `cod` refunds credit the wallet too (0009): the cash was
 *     already collected at delivery, and handing cash back
 *     through a rider is not a flow this platform has. The
 *     customer spends it on the next order instead.
 *   - `esewa`/`khalti` refunds go back through the provider
 *     adapter to the original instrument; the DB credits
 *     nothing for them, or the customer would be paid twice.
 *
 * The DB trigger applies the same table on the processed
 * transition (0009 routes by the linked payment's method,
 * falling back to the order's), so this function and
 * `refund_effects` must agree — the SQL suite
 * `db/tests/0009_refund_effects.test.sql` pins the DB half and
 * `refunds.rules.test.ts` pins this half.
 */

export type RefundDestination = 'wallet' | 'store_credit' | 'provider';

export interface RefundRoute {
  destination: RefundDestination;
  /** The provider to ask, when the destination is `provider`; otherwise null. */
  provider: PaymentProviderName | null;
}

export function refundRoute(input: {
  /** Original payment method: linked payment's, else the order's. */
  method: PaymentMethod;
  /** The return resolution, when the refund settles a return. */
  resolution: ResolutionType | null;
}): RefundRoute {
  if (input.resolution === 'store_credit') {
    return { destination: 'store_credit', provider: null };
  }
  if (input.method === 'esewa' || input.method === 'khalti') {
    return { destination: 'provider', provider: input.method };
  }
  // wallet and cod both land as wallet credit.
  return { destination: 'wallet', provider: null };
}
