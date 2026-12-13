import { Module } from '@nestjs/common';
import { CsrfGuard } from '../../common/guards/csrf.guard.js';
import { OffersModule } from '../offers/offers.module.js';
import { CheckoutController } from './checkout.controller.js';
import { CheckoutRepository } from './checkout.repository.js';
import { CheckoutService } from './checkout.service.js';

/**
 * Checkout quote (T4.05). `OffersModule` supplies the shared
 * discount computation placement (T4.07) will reuse; `DbModule`
 * is global.
 */
@Module({
  imports: [OffersModule],
  controllers: [CheckoutController],
  providers: [CheckoutRepository, CheckoutService, CsrfGuard],
  exports: [CheckoutService],
})
export class CheckoutModule {}
