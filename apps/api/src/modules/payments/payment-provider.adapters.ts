import { Injectable } from '@nestjs/common';
// Value import: injected class, decorator metadata (ADR 0002).
import { AppConfig } from '../../config/config.module.js';
import { Errors } from '../../common/errors/app-error.js';
import type {
  PaymentProviderName,
  PaymentProviderPort,
  ProviderCallbackInput,
  ProviderInitiation,
  ProviderInitiationInput,
  ProviderRefund,
  ProviderRefundInput,
  VerifiedCallback,
} from './payment-provider.port.js';

/**
 * The eSewa/Khalti adapters, unimplemented on purpose (T5.03;
 * they go live at T11.05) — the SMS/S3 stub pattern.
 *
 * Every detail needed to move real money through either provider
 * is a value a human must supply from the merchant account: the
 * merchant id, the signing secret, the endpoint base URL, the
 * signature scheme, and the callback URLs to register. **Guessing
 * an endpoint or a signature scheme is how a service ends up
 * posting payment payloads — and signing them with a real secret —
 * to a host nobody in this project controls.** The request shape,
 * its authentication, its error codes and its callback contract
 * are all specific to the documentation that comes with the
 * account, and none of that can be derived from the provider's
 * name. So no endpoint, field name or algorithm is written here.
 *
 * Config validation already requires the full `ESEWA_*` /
 * `KHALTI_*` set before a provider can be enabled, and each
 * provider defaults to disabled. What remains is implementation
 * work only a human with the account can unblock, listed in
 * {@link ESEWA_REQUIREMENTS} / {@link KHALTI_REQUIREMENTS}. Every
 * operation — `initiate`, `verifyCallback`, `refund` — throws
 * `NOT_IMPLEMENTED` (501) naming that list, whether the provider
 * is disabled (the default) or enabled with credentials: enabled
 * changes the boot validation, not the honesty. COD and wallet
 * are unaffected and fully work.
 */

/** What a human must supply before the eSewa adapter can be implemented. */
export const ESEWA_REQUIREMENTS = [
  'ESEWA_ENABLED=true with ESEWA_MERCHANT_ID (the merchant/product id issued for this account), ESEWA_SECRET_KEY (the signing secret), ESEWA_BASE_URL and ESEWA_CALLBACK_URL — config refuses to boot enabled without all four',
  "the initiation contract from eSewa's documentation for this account: endpoint path, request fields, and whether the handoff is a signed-form POST or a redirect",
  'the signature scheme exactly as documented: algorithm, which fields are signed, in what order and encoding, for both initiation and callback verification',
  'the callback contract: which URLs to register (success, failure, server-to-server webhook), the payload fields carrying our payment id, the provider transaction id, the amount and the outcome, and the acknowledgement format eSewa expects',
  'the status-check/verification endpoint, if the documented flow requires confirming a callback server-to-server before marking paid',
  'the refund contract: endpoint, fields, signature, and whether refunds settle synchronously or asynchronously',
  'the error codes eSewa returns, so a permanent failure is distinguishable from an outage worth retrying',
  'sandbox credentials and a sandbox base URL, so the adapter is proven without real money',
] as const;

/** What a human must supply before the Khalti adapter can be implemented. */
export const KHALTI_REQUIREMENTS = [
  'KHALTI_ENABLED=true with KHALTI_MERCHANT_ID (the merchant id issued for this account), KHALTI_SECRET_KEY (the signing secret), KHALTI_BASE_URL and KHALTI_CALLBACK_URL — config refuses to boot enabled without all four',
  "the initiation contract from Khalti's documentation for this account: endpoint path, request fields, authentication header, and the redirect the customer pays on",
  'the signature scheme exactly as documented: algorithm, which fields are signed, in what order and encoding, for both initiation and callback verification (or the documented alternative if callbacks are authenticated another way)',
  'the callback contract: which URLs to register (return URL, server-to-server webhook), the payload fields carrying our payment id, the provider transaction id, the amount and the outcome, and the acknowledgement format Khalti expects',
  'the lookup/verification endpoint, if the documented flow requires confirming a callback server-to-server before marking paid',
  'the refund contract: endpoint, fields, signature, and whether refunds settle synchronously or asynchronously',
  'the error codes Khalti returns, so a permanent failure is distinguishable from an outage worth retrying',
  'sandbox credentials and a sandbox base URL, so the adapter is proven without real money',
] as const;

const REQUIREMENTS: Record<PaymentProviderName, readonly string[]> = {
  esewa: ESEWA_REQUIREMENTS,
  khalti: KHALTI_REQUIREMENTS,
};

const DISPLAY_NAME: Record<PaymentProviderName, string> = {
  esewa: 'eSewa',
  khalti: 'Khalti',
};

/**
 * Base for an adapter that cannot move money yet. The refusal is
 * here rather than in each subclass so the message is identical
 * in shape for both providers and cannot drift: an operator who
 * enables one and reads a different error might think it is
 * configured.
 */
abstract class UnimplementedPaymentProvider implements PaymentProviderPort {
  abstract readonly name: PaymentProviderName;
  protected abstract readonly enabled: boolean;

  async initiate(_input: ProviderInitiationInput): Promise<ProviderInitiation> {
    throw this.notImplemented();
  }

  async verifyCallback(_input: ProviderCallbackInput): Promise<VerifiedCallback> {
    throw this.notImplemented();
  }

  async refund(_input: ProviderRefundInput): Promise<ProviderRefund> {
    throw this.notImplemented();
  }

  private notImplemented(): Error {
    const missing = REQUIREMENTS[this.name].map((line) => `  - ${line}`).join('\n');
    const state = this.enabled
      ? 'is enabled and configured, but the adapter is not implemented yet'
      : 'is not enabled and the adapter is not implemented yet';
    return Errors.notImplemented(
      `The ${DISPLAY_NAME[this.name]} payment provider ${state} (roadmap T11.05). ` +
        `A human must supply:\n${missing}\n` +
        'Then implement src/modules/payments/payment-provider.adapters.ts. Do not invent ' +
        'an endpoint, field name or signature scheme: a wrong one sends signed payment ' +
        'payloads to a host nobody controls.',
    );
  }
}

@Injectable()
export class EsewaPaymentProvider extends UnimplementedPaymentProvider {
  readonly name = 'esewa' as const;
  protected readonly enabled: boolean;

  constructor(config: AppConfig) {
    super();
    this.enabled = config.ESEWA_ENABLED;
  }
}

@Injectable()
export class KhaltiPaymentProvider extends UnimplementedPaymentProvider {
  readonly name = 'khalti' as const;
  protected readonly enabled: boolean;

  constructor(config: AppConfig) {
    super();
    this.enabled = config.KHALTI_ENABLED;
  }
}

/**
 * The bound `PAYMENT_PROVIDER`: dispatches each operation to the
 * named provider's adapter, so consumers inject the port and a
 * vendor name never reaches the initiation or webhook services
 * beyond the method/provider the customer chose. A test
 * substitutes the whole port with a simulated adapter (the
 * webhook acceptance shape) without touching this registry.
 */
@Injectable()
export class PaymentProviders implements PaymentProviderPort {
  private readonly adapters: Record<PaymentProviderName, PaymentProviderPort>;

  constructor(esewa: EsewaPaymentProvider, khalti: KhaltiPaymentProvider) {
    this.adapters = { esewa, khalti };
  }

  initiate(input: ProviderInitiationInput): Promise<ProviderInitiation> {
    return this.adapters[input.method].initiate(input);
  }

  verifyCallback(input: ProviderCallbackInput): Promise<VerifiedCallback> {
    return this.adapters[input.provider].verifyCallback(input);
  }

  refund(input: ProviderRefundInput): Promise<ProviderRefund> {
    return this.adapters[input.provider].refund(input);
  }
}
