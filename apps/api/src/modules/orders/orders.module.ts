import { Module } from '@nestjs/common';
import { SessionModule } from '../../auth/session.module.js';
import { CsrfGuard } from '../../common/guards/csrf.guard.js';
import { CheckoutModule } from '../checkout/checkout.module.js';
import { OffersModule } from '../offers/offers.module.js';
import { OrdersController } from './orders.controller.js';
import { OrdersRepository } from './orders.repository.js';
import { OrdersService } from './orders.service.js';

/**
 * Customer orders (T4.07 placement, T4.08 reads + cancel).
 * `CheckoutModule` supplies the shared
 * line/store reads placement re-validates inside its transaction,
 * `OffersModule` the discount computation, `SessionModule` the
 * audit service; `DbModule` and `ConfigModule` are global.
 */
@Module({
  imports: [CheckoutModule, OffersModule, SessionModule],
  controllers: [OrdersController],
  providers: [OrdersRepository, OrdersService, CsrfGuard],
  exports: [OrdersService],
})
export class OrdersModule {}
