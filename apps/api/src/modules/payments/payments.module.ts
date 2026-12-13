import { Module } from '@nestjs/common';
import { SessionModule } from '../../auth/session.module.js';
import { CsrfGuard } from '../../common/guards/csrf.guard.js';
import { LocalPaymentProvider, PAYMENT_PROVIDER } from './payment-provider.port.js';
import { PaymentsController } from './payments.controller.js';
import { PaymentsRepository } from './payments.repository.js';
import { PaymentsService } from './payments.service.js';

/**
 * Customer payment initiation (T5.02): `POST/GET
 * /me/orders/:id/payments`. `SessionModule` supplies the audit
 * service; `DbModule` is global. The provider port is bound to the
 * local no-traffic implementation until T5.03's eSewa/Khalti
 * adapters replace it — initiation creates the pending payment
 * and answers `redirect: null` meanwhile.
 */
@Module({
  imports: [SessionModule],
  controllers: [PaymentsController],
  providers: [
    PaymentsRepository,
    PaymentsService,
    { provide: PAYMENT_PROVIDER, useClass: LocalPaymentProvider },
    CsrfGuard,
  ],
  exports: [PaymentsService],
})
export class PaymentsModule {}
