import { Injectable, Logger, Module, type OnModuleInit } from '@nestjs/common';
import { SessionModule } from '../../auth/session.module.js';
// Value import: injected class, decorator metadata (ADR 0002).
import { AppConfig } from '../../config/config.module.js';
import { CsrfGuard } from '../../common/guards/csrf.guard.js';
import {
  EsewaPaymentProvider,
  KhaltiPaymentProvider,
  PaymentProviders,
} from './payment-provider.adapters.js';
import { PAYMENT_PROVIDER } from './payment-provider.port.js';
import { PaymentWebhookController } from './payment-webhook.controller.js';
import { PaymentWebhookService } from './payment-webhook.service.js';
import { PaymentsController } from './payments.controller.js';
import { PaymentsRepository } from './payments.repository.js';
import { PaymentsService } from './payments.service.js';
import { WalletController } from './wallet.controller.js';
import { WalletRepository } from './wallet.repository.js';
import { WalletService } from './wallet.service.js';

/**
 * Payments (T5.02 initiation, T5.03 providers + webhook,
 * T5.04 wallet): `POST/GET /me/orders/:id/payments`, the
 * public, signature-gated `POST /webhooks/payments/:provider`,
 * and `GET /me/wallet` + `POST /me/wallet/topup` — the webhook
 * credits a paid top-up in the transaction that marks it paid.
 * `SessionModule` supplies the audit service; `DbModule` and
 * config are global.
 *
 * The provider port is bound to the dispatching registry over the
 * eSewa/Khalti stub adapters: initiation by either provider
 * answers 501 `NOT_IMPLEMENTED` and rolls back whole, and the
 * webhook refuses the same way, until merchant credentials exist
 * and T11.05 implements the adapters. Consumers inject the port,
 * never a concrete adapter, so a test substitutes a simulated
 * provider for the whole seam.
 *
 * The boot warning mirrors storage/SMS: a deployment whose online
 * payments cannot work should say so once at boot, not leave the
 * first customer to discover it at checkout. Enabling a provider
 * without credentials never reaches here — config refuses boot.
 */
@Injectable()
class PaymentProviderSelection implements OnModuleInit {
  private readonly logger = new Logger('Payments');

  constructor(private readonly config: AppConfig) {}

  onModuleInit(): void {
    const states = [
      `eSewa ${this.config.ESEWA_ENABLED ? 'enabled' : 'disabled'}`,
      `Khalti ${this.config.KHALTI_ENABLED ? 'enabled' : 'disabled'}`,
    ].join(', ');
    this.logger.warn(
      `Online payment providers are not implemented (${states}): esewa/khalti ` +
        'initiation, wallet top-ups and webhooks will fail with ' +
        'NOT_IMPLEMENTED until T11.05. COD and paying by wallet are ' +
        'unaffected. See ' +
        'src/modules/payments/payment-provider.adapters.ts.',
    );
  }
}

@Module({
  imports: [SessionModule],
  controllers: [PaymentsController, PaymentWebhookController, WalletController],
  providers: [
    PaymentsRepository,
    PaymentsService,
    WalletRepository,
    WalletService,
    PaymentWebhookService,
    PaymentProviderSelection,
    EsewaPaymentProvider,
    KhaltiPaymentProvider,
    PaymentProviders,
    { provide: PAYMENT_PROVIDER, useExisting: PaymentProviders },
    CsrfGuard,
  ],
  exports: [PaymentsService],
})
export class PaymentsModule {}
