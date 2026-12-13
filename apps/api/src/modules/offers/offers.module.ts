import { Module } from '@nestjs/common';
import { OfferDiscountService } from './offer-discount.service.js';
import { OffersRepository } from './offers.repository.js';

/**
 * Offers (T4.05 discount computation; CRUD lands in T4.06).
 * `OfferDiscountService` is exported for checkout quote now and
 * order placement in T4.07 — one computation, so the quoted total
 * is the placed total. `DbModule` is global.
 */
@Module({
  providers: [OffersRepository, OfferDiscountService],
  exports: [OfferDiscountService],
})
export class OffersModule {}
