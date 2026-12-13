import { Injectable } from '@nestjs/common';
import type { TxClient } from '../../db/db.service.js';
import {
  bestAutoOffer,
  evaluateOffer,
  type DiscountContext,
  type DiscountLine,
  type OfferEvaluation,
} from './offer-discount.rules.js';
import { OffersRepository } from './offers.repository.js';

/**
 * Discount computation as a service (T4.05): the one place quote
 * (now) and placement (T4.07) turn a cart, a store and an optional
 * code into an applied offer or a rejection. The rules are pure
 * (`offer-discount.rules.ts`); this class only reads.
 *
 * The code-versus-auto decision, recorded in phase4-notes §5:
 *
 *   - **A supplied code is the offer.** It applies or is rejected
 *     with its code; there is no fallback to an auto offer the
 *     customer did not ask about, and no comparison against a
 *     better auto offer — removing the code is how a customer
 *     takes the auto offer instead. Placement with the same code
 *     must reach the same answer, which a silent substitution
 *     would break.
 *   - **No code auto-applies the best eligible auto offer**
 *     (`code IS NULL`, the catalog's "auto-applied sale"): greatest
 *     benefit, soonest ending on a tie. One offer per order (G10),
 *     so a coupon and a free-delivery offer never stack; the
 *     store's `free_delivery_above` threshold still can.
 *
 * `client` is placement's transaction client, or null for the
 * quote's pool reads. Placement must evaluate **before** inserting
 * its order row: the first-order check counts prior orders and
 * would see its own pending order (the redemption guard excludes
 * it by id; this read cannot). Nothing here writes: usage is
 * consumed by
 * the `offer_redemptions` insert at placement, under
 * `guard_offer_redemption`'s row lock, so a quote can be repeated
 * freely and two quotes racing for the last usage both answer
 * applied — placement decides.
 */

/** What one evaluation needs beyond the offer rows themselves. */
export interface DiscountRequest {
  customerId: string;
  storeId: string;
  lines: readonly DiscountLine[];
  subtotalPaisa: bigint;
  deliveryFeePaisa: bigint | null;
  thresholdCoversDelivery: boolean;
  /** The customer's code, or undefined to auto-apply. */
  offerCode?: string;
}

/** The outcome: an evaluation, or null when no code was given and no auto offer applies. */
export interface DiscountOutcome {
  evaluation: OfferEvaluation | null;
  /** The code as supplied (trimmed), for echoing an unknown code's rejection. */
  requestedCode: string | null;
}

@Injectable()
export class OfferDiscountService {
  constructor(private readonly repo: OffersRepository) {}

  async evaluate(client: TxClient | null, request: DiscountRequest): Promise<DiscountOutcome> {
    const requestedCode = request.offerCode?.trim() ? request.offerCode.trim() : null;
    const read =
      requestedCode !== null
        ? await this.repo.findByCode(client, request.customerId, requestedCode)
        : await this.repo.findAutoCandidates(client, request.customerId, request.storeId);
    const context: DiscountContext = {
      storeId: request.storeId,
      lines: request.lines,
      subtotalPaisa: request.subtotalPaisa,
      deliveryFeePaisa: request.deliveryFeePaisa,
      thresholdCoversDelivery: request.thresholdCoversDelivery,
      hasPriorOrder: read.hasPriorOrder,
      now: read.now,
    };
    if (requestedCode !== null) {
      const candidate = read.candidates[0];
      // An unknown code has no row to judge; the caller renders the
      // generic rejection from requestedCode alone.
      return {
        evaluation: candidate === undefined ? null : evaluateOffer(candidate, context),
        requestedCode,
      };
    }
    return { evaluation: bestAutoOffer(read.candidates, context), requestedCode: null };
  }
}
