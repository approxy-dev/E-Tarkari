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
import { PaymentsReportController } from './payments-report.controller.js';
import { PaymentsReportRepository } from './payments-report.repository.js';
import { PaymentsReportService } from './payments-report.service.js';
import { RefundsController } from './refunds.controller.js';
import { RefundsRepository } from './refunds.repository.js';
import { RefundsService } from './refunds.service.js';
import { WalletController } from './wallet.controller.js';
import { WalletRepository } from './wallet.repository.js';
import { WalletService } from './wallet.service.js';

/**
 * Payments (T5.02 initiation, T5.03 providers + webhook,
 * T5.04 wallet, T5.05 refunds): `POST/GET
 * /me/orders/:id/payments`, the public, signature-gated
 * `POST /webhooks/payments/:provider`, `GET /me/wallet` +
 * `POST /me/wallet/topup` — the webhook credits a paid top-up
 * in the transaction that marks it paid — and the admin
 * refund queue `GET/POST /admin/refunds…` and the payments
 * report `GET /admin/reports/payments` (T5.09), which live here
 * rather than in the admin module because processing drives
 * the provider port. `SessionModule` supplies the audit
 * service; `DbModule` and config are global.
 *
 * The provider port is bound to the dispatching registry over the
 * eSewa/Khalti adapters (T11.05: signed ePay form + status check,
 * Khalti initiate/lookup/refund). A provider stays disabled —
 * initiation and callbacks refuse 501 `NOT_IMPLEMENTED` before
 * writing anything — until merchant credentials are configured
 * (docs/runbooks/providers.md); the COD-only pilot is valid.
 * Consumers inject the port, never a concrete adapter, so a test
 * substitutes a simulated provider for the whole seam.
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
    const disabled = !this.config.ESEWA_ENABLED || !this.config.KHALTI_ENABLED;
    const message =
      `Online payment providers: ${states}.` +
      (disabled
        ? ' A disabled provider refuses initiation/callbacks with ' +
          'NOT_IMPLEMENTED before writing anything (COD-only pilot); ' +
          'enable it only with merchant credentials — see ' +
          'docs/runbooks/providers.md.'
        : ' eSewa refunds have no documented API and stay pending ' +
          'for manual dashboard refund (docs/runbooks/providers.md).') +
      ' COD and paying by wallet — and their refunds — are unaffected.';
    if (disabled) this.logger.warn(message);
    else this.logger.log(message);
  }
}

@Module({
  imports: [SessionModule],
  controllers: [
    PaymentsController,
    PaymentWebhookController,
    WalletController,
    RefundsController,
    PaymentsReportController,
  ],
  providers: [
    PaymentsRepository,
    PaymentsService,
    WalletRepository,
    WalletService,
    RefundsRepository,
    RefundsService,
    PaymentsReportRepository,
    PaymentsReportService,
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
