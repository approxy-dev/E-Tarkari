import { Module } from '@nestjs/common';
import { SessionModule } from '../../auth/session.module.js';
import { CsrfGuard } from '../../common/guards/csrf.guard.js';
import { CartModule } from '../cart/cart.module.js';
import { CheckoutModule } from '../checkout/checkout.module.js';
import { OffersModule } from '../offers/offers.module.js';
import { DeliveryRepository } from '../riders/delivery.repository.js';
import { DeliveryService } from '../riders/delivery.service.js';
import { DispatchRepository } from '../riders/dispatch.repository.js';
import { DispatchService } from '../riders/dispatch.service.js';
import { OrdersController } from './orders.controller.js';
import { OrdersRepository } from './orders.repository.js';
import { OrdersService } from './orders.service.js';
import { StoreOrdersController } from './store-orders.controller.js';
import { StoreOrdersRepository } from './store-orders.repository.js';
import { StoreOrdersService } from './store-orders.service.js';
import { TrackingRepository } from './tracking.repository.js';
import { TrackingService } from './tracking.service.js';

/**
 * Customer orders (T4.07 placement, T4.08 reads + cancel,
 * T5.07 reorder + payment summary, T6.07 live tracking) and
 * store order operations (T4.09 queue/detail/accept/reject/
 * preparing/weigh/ready). `CheckoutModule` supplies the shared
 * line/store reads placement re-validates inside its transaction,
 * `OffersModule` the discount computation, `SessionModule` the
 * audit service; `DbModule` and `ConfigModule` are global. The
 * store service reuses `OrdersRepository`'s item/refund reads so
 * both details render the same snapshot rows. `CartModule`
 * supplies the cart mechanics reorder's fresh cart is built with
 * (replace/abandon, envelope rendering) inside the reorder
 * transaction. The stateless `DispatchService` (T6.04) is
 * provided here directly so the store `ready` transition can
 * dispatch synchronously inside its transaction, and the
 * stateless `DeliveryService` (T6.06) for the store's
 * failed-delivery confirm route.
 */
@Module({
  imports: [CartModule, CheckoutModule, OffersModule, SessionModule],
  controllers: [OrdersController, StoreOrdersController],
  providers: [
    OrdersRepository,
    OrdersService,
    TrackingRepository,
    TrackingService,
    StoreOrdersRepository,
    StoreOrdersService,
    DispatchRepository,
    DispatchService,
    DeliveryRepository,
    DeliveryService,
    CsrfGuard,
  ],
  exports: [OrdersService],
})
export class OrdersModule {}
