import { Module } from '@nestjs/common';
import { SessionModule } from '../../auth/session.module.js';
import { CsrfGuard } from '../../common/guards/csrf.guard.js';
import { OfferDiscountService } from './offer-discount.service.js';
import {
  AdminOffersController,
  PublicOffersController,
  StoreOffersController,
} from './offers.controller.js';
import { OffersCrudRepository } from './offers-crud.repository.js';
import { OffersRepository } from './offers.repository.js';
import { OffersService } from './offers.service.js';

/**
 * Offers: discount computation (T4.05) plus CRUD and approval
 * (T4.06). `OfferDiscountService` is exported for checkout quote
 * now and order placement in T4.07 — one computation, so the
 * quoted total is the placed total. `SessionModule` supplies
 * `AuditService`; `DbModule` is global.
 */
@Module({
  imports: [SessionModule],
  controllers: [StoreOffersController, PublicOffersController, AdminOffersController],
  providers: [
    OffersRepository,
    OfferDiscountService,
    OffersCrudRepository,
    OffersService,
    CsrfGuard,
  ],
  exports: [OfferDiscountService, OffersService],
})
export class OffersModule {}
