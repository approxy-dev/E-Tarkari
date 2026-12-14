import { createHmac, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
// Value import: injected class, decorator metadata (ADR 0002).
import { AppConfig } from '../../config/config.module.js';
import { AppError, Errors } from '../../common/errors/app-error.js';
import {
  PROVIDER_FETCH,
  parseProviderJson,
  providerFetch,
  type ProviderFetch,
} from '../../common/provider-http.js';
import { moneyToPaisa } from '../products/variant-rules.js';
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
 * The eSewa/Khalti adapters, live at T11.05 against each
 * provider's public documented contract — and only that.
 * Citations (read 2026-12-14) are recorded in
 * `docs/phase11-notes.md` §5; the owner steps to obtain
 * credentials and go from sandbox to production are
 * `docs/runbooks/providers.md`.
 *
 * ## eSewa ePay v2 (developer.esewa.com.np/pages/Epay)
 *
 * Initiation is a signed form the customer's browser POSTs:
 * `amount`, `tax_amount`, `total_amount`, `transaction_uuid`
 * (alphanumeric + hyphen, unique per request — our payment id),
 * `product_code`, `product_service_charge`,
 * `product_delivery_charge`, `success_url`, `failure_url`,
 * `signed_field_names=total_amount,transaction_uuid,product_code`
 * and `signature` = base64(HMAC-SHA256(secret,
 * `total_amount=<v>,transaction_uuid=<v>,product_code=<v>`)).
 * No server call is made, so initiation cannot fail on provider
 * latency.
 *
 * On success eSewa redirects to `success_url?data=<base64 JSON>`
 * carrying `transaction_code`, `status`, `total_amount`,
 * `transaction_uuid`, `product_code`, `signed_field_names` and
 * `signature` over the named fields. Verification is both
 * halves eSewa documents: the HMAC signature over the signed
 * fields, then the transaction-status API
 * (`GET <status-url>?product_code&total_amount&transaction_uuid`)
 * whose `COMPLETE` is the only paid verdict. The failure
 * redirect carries no documented signed payload, so it never
 * judges a payment (the return route just lands the customer);
 * an abandoned attempt stays `pending` until superseded.
 *
 * No refund API is documented on the ePay page, so eSewa
 * refunds refuse `NOT_IMPLEMENTED` and stay `pending` for the
 * merchant-dashboard refund + manual reconciliation — inventing
 * a refund endpoint would risk moving money twice.
 *
 * ## Khalti ePayment (docs.khalti.com)
 *
 * Server-side JSON with `Authorization: Key <secret>`:
 * `POST <base>/epayment/initiate/` (`return_url`,
 * `website_url`, `amount` in paisa, `purchase_order_id`,
 * `purchase_order_name`) answers `{pidx, payment_url, …}`; the
 * customer pays on `payment_url` and is redirected to
 * `return_url` with query parameters. Those parameters are
 * **not** signed, so they authenticate nothing: verification is
 * `POST <base>/epayment/lookup/` with the `pidx`, judged
 * against the `pidx` stored at initiation
 * (`payments.provider_ref`), and only lookup status `Completed`
 * is paid. Refund is
 * `POST <origin>/api/merchant-transaction/<transaction_id>/refund/`
 * with `{amount}` in paisa (docs.khalti.com/api/refund/).
 *
 * ## Disabled means fail-loud, unchanged
 *
 * With no merchant credentials configured both providers
 * default to disabled: `isEnabled` is false, initiation refuses
 * before writing state, and every operation throws
 * `NOT_IMPLEMENTED` naming what a human must supply. COD and
 * wallet are unaffected — the COD-only pilot is valid.
 * Provider HTTP failures are `PAYMENT_PROVIDER_UNAVAILABLE`
 * (502, retryable) with a stable reason; secrets, signatures
 * and payloads are never logged.
 */

/** What a human must supply before eSewa can be enabled. */
export const ESEWA_REQUIREMENTS = [
  'an eSewa merchant account (product code + secret key issued by eSewa; sandbox uses the documented EPAYTEST product code)',
  'ESEWA_ENABLED=true with ESEWA_MERCHANT_ID (product_code), ESEWA_SECRET_KEY, ESEWA_FORM_URL, ESEWA_STATUS_URL and ESEWA_CALLBACK_URL — config refuses to boot enabled without all five',
  'the callback return route reachable over https at ESEWA_CALLBACK_URL (GET /api/v1/webhooks/payments/esewa/return)',
  'a sandbox payment proven end to end before production credentials are used (docs/runbooks/providers.md)',
  'the merchant-dashboard refund process: no ePay refund API is documented, so provider refunds are manual until eSewa documents one for this account',
] as const;

/** What a human must supply before Khalti can be enabled. */
export const KHALTI_REQUIREMENTS = [
  'a Khalti merchant account (live secret key from the merchant dashboard; sandbox key from the test dashboard)',
  'KHALTI_ENABLED=true with KHALTI_SECRET_KEY, KHALTI_BASE_URL, KHALTI_CALLBACK_URL and KHALTI_WEBSITE_URL — config refuses to boot enabled without all four',
  'the callback return route reachable over https at KHALTI_CALLBACK_URL (GET /api/v1/webhooks/payments/khalti/return)',
  'a sandbox payment, lookup and partial refund proven end to end before production credentials are used (docs/runbooks/providers.md)',
] as const;

const REQUIREMENTS: Record<PaymentProviderName, readonly string[]> = {
  esewa: ESEWA_REQUIREMENTS,
  khalti: KHALTI_REQUIREMENTS,
};

const DISPLAY_NAME: Record<PaymentProviderName, string> = {
  esewa: 'eSewa',
  khalti: 'Khalti',
};

/** The refusal a disabled provider answers, identical in shape for both. */
function notEnabled(provider: PaymentProviderName): Error {
  const missing = REQUIREMENTS[provider].map((line) => `  - ${line}`).join('\n');
  return Errors.notImplemented(
    `The ${DISPLAY_NAME[provider]} payment provider is not enabled (no merchant ` +
      `credentials configured). A human must supply:\n${missing}\n` +
      'COD and wallet payments are unaffected. See docs/runbooks/providers.md.',
  );
}

function providerUnavailable(provider: PaymentProviderName, reason: string): AppError {
  return new AppError('PAYMENT_PROVIDER_UNAVAILABLE', { provider, reason });
}

/** Paisa (bigint) to the NPR decimal string the wire and DB use. */
export function formatPaisa(paisa: bigint): string {
  const sign = paisa < 0n ? '-' : '';
  const abs = paisa < 0n ? -paisa : paisa;
  return `${sign}${abs / 100n}.${String(abs % 100n).padStart(2, '0')}`;
}

/**
 * A provider amount (decimal string or JSON number, NPR) to
 * exact paisa. Null when it is not a non-negative amount with
 * at most two decimal places — a provider amount that cannot
 * be represented exactly must never be rounded into a payment.
 */
export function providerAmountToPaisa(value: unknown): bigint | null {
  const text =
    typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : null;
  if (text === null || !/^\d+(\.\d{1,2})?$/.test(text)) return null;
  return moneyToPaisa(text);
}

/** base64(HMAC-SHA256(secret, `name=value,…`)) — eSewa's documented signature. */
export function esewaSignature(
  secret: string,
  fields: Readonly<Record<string, string>>,
  signedFieldNames: readonly string[],
): string {
  const message = signedFieldNames.map((name) => `${name}=${fields[name] ?? ''}`).join(',');
  return createHmac('sha256', secret).update(message).digest('base64');
}

function signatureMatches(expected: string, actual: string): boolean {
  const a = Buffer.from(expected);
  const b = Buffer.from(actual);
  return a.length === b.length && timingSafeEqual(a, b);
}

@Injectable()
export class EsewaPaymentProvider implements PaymentProviderPort {
  readonly name = 'esewa' as const;
  private readonly logger = new Logger('Payments');
  private readonly fetchFn: ProviderFetch;

  constructor(
    private readonly config: AppConfig,
    @Optional() @Inject(PROVIDER_FETCH) fetchFn?: ProviderFetch,
  ) {
    this.fetchFn = fetchFn ?? fetch;
  }

  isEnabled(method: PaymentProviderName): boolean {
    return method === 'esewa' && this.config.ESEWA_ENABLED;
  }

  async initiate(input: ProviderInitiationInput): Promise<ProviderInitiation> {
    const settings = this.requireSettings();
    // The amount string is signed exactly as sent; normalising
    // through paisa keeps `total_amount` the 2dp string the
    // status check later repeats.
    const totalAmount = formatPaisa(moneyToPaisa(input.amount));
    const callback = settings.callbackUrl.replace(/\/+$/, '');
    const fields: Record<string, string> = {
      amount: totalAmount,
      tax_amount: '0',
      total_amount: totalAmount,
      transaction_uuid: input.paymentId,
      product_code: settings.merchantId,
      product_service_charge: '0',
      product_delivery_charge: '0',
      success_url: callback,
      failure_url: `${callback}/failure`,
      signed_field_names: 'total_amount,transaction_uuid,product_code',
    };
    fields.signature = esewaSignature(settings.secretKey, fields, [
      'total_amount',
      'transaction_uuid',
      'product_code',
    ]);
    return {
      redirect: { url: settings.formUrl, fields },
      providerRef: input.paymentId,
    };
  }

  async verifyCallback(input: ProviderCallbackInput): Promise<VerifiedCallback> {
    const settings = this.requireSettings();
    const payload = decodeEsewaCallback(input);
    if (payload === null) {
      throw new AppError('VALIDATION_ERROR', { reason: 'malformed_esewa_callback' });
    }

    const productCode = stringField(payload, 'product_code');
    const transactionUuid = stringField(payload, 'transaction_uuid');
    const transactionCode = stringField(payload, 'transaction_code');
    const signedFieldNames = stringField(payload, 'signed_field_names');
    const signature = stringField(payload, 'signature');
    const totalPaisa = providerAmountToPaisa(payload.total_amount);
    if (
      productCode !== settings.merchantId ||
      !transactionUuid ||
      !transactionCode ||
      !signedFieldNames ||
      !signature ||
      totalPaisa === null
    ) {
      throw Errors.unauthorized();
    }

    // Verify the HMAC over exactly the fields eSewa names, in
    // its order. Numeric values lose their JSON representation
    // (`1000.0` parses to `1000`), so for `total_amount` every
    // documented-shape rendering is tried; the secret key is
    // what makes a match meaningful, not the rendering.
    const names = signedFieldNames.split(',').map((name) => name.trim());
    const required = [
      'transaction_code',
      'status',
      'total_amount',
      'transaction_uuid',
      'product_code',
    ];
    if (!required.every((name) => names.includes(name))) throw Errors.unauthorized();
    const baseFields: Record<string, string> = {};
    for (const name of names) {
      const value = payload[name];
      baseFields[name] =
        typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '';
    }
    const totalCandidates = [
      baseFields.total_amount!,
      formatPaisa(totalPaisa),
      `${totalPaisa / 100n}.0`,
      String(totalPaisa / 100n),
    ];
    const verified = [...new Set(totalCandidates)].some((total) =>
      signatureMatches(
        esewaSignature(settings.secretKey, { ...baseFields, total_amount: total }, names),
        signature,
      ),
    );
    if (!verified) throw Errors.unauthorized();

    // Signature alone is not the verdict: eSewa documents the
    // status-check API as the confirmation, and only COMPLETE
    // is paid.
    const status = await this.checkStatus(settings, transactionUuid, totalPaisa);
    const amount = formatPaisa(totalPaisa);
    const evidence = {
      transaction_code: transactionCode,
      status: status.status,
      total_amount: amount,
      transaction_uuid: transactionUuid,
      product_code: productCode,
      ...(status.refId ? { ref_id: status.refId } : {}),
    };
    if (status.status === 'COMPLETE') {
      return {
        paymentId: transactionUuid,
        providerTxnId: status.refId ?? transactionCode,
        outcome: 'paid',
        amount,
        payload: evidence,
        providerRef: transactionUuid,
      };
    }
    if (['CANCELED', 'NOT_FOUND', 'FULL_REFUND', 'PARTIAL_REFUND'].includes(status.status)) {
      return {
        paymentId: transactionUuid,
        providerTxnId: transactionCode,
        outcome: 'failed',
        amount: null,
        payload: evidence,
        providerRef: transactionUuid,
      };
    }
    // PENDING / AMBIGUOUS / anything undocumented: not decided.
    // The payment stays pending; a later callback or a fresh
    // initiation (superseding this attempt) resolves it.
    this.logger.warn(`esewa status check not final: ${status.status}`);
    throw providerUnavailable('esewa', `status_${status.status.toLowerCase()}`);
  }

  async refund(_input: ProviderRefundInput): Promise<ProviderRefund> {
    this.requireSettings();
    throw Errors.notImplemented(
      'eSewa refunds are not implemented: the ePay documentation for this ' +
        'integration documents no refund API, so the refund stays pending ' +
        'for the merchant-dashboard refund and manual reconciliation ' +
        '(docs/runbooks/providers.md). Do not invent a refund endpoint.',
    );
  }

  private async checkStatus(
    settings: EsewaSettings,
    transactionUuid: string,
    totalPaisa: bigint,
  ): Promise<{ status: string; refId: string | null }> {
    const url = new URL(settings.statusUrl);
    url.searchParams.set('product_code', settings.merchantId);
    url.searchParams.set('total_amount', formatPaisa(totalPaisa));
    url.searchParams.set('transaction_uuid', transactionUuid);
    let status: number;
    let text: string;
    try {
      ({ status, text } = await providerFetch(this.fetchFn, url.toString(), {
        method: 'GET',
        headers: { accept: 'application/json' },
      }));
    } catch {
      this.logger.error('esewa status check failed: transport_error');
      throw providerUnavailable('esewa', 'transport_error');
    }
    const payload = parseProviderJson(text);
    if (status < 200 || status >= 300 || payload === null) {
      this.logger.error(`esewa status check failed: http_${status}`);
      throw providerUnavailable('esewa', `http_${status}`);
    }
    const reportedStatus = stringField(payload, 'status');
    const reportedUuid = stringField(payload, 'transaction_uuid');
    const reportedProduct = stringField(payload, 'product_code');
    const reportedPaisa = providerAmountToPaisa(payload.total_amount);
    if (
      !reportedStatus ||
      reportedUuid !== transactionUuid ||
      reportedProduct !== settings.merchantId ||
      reportedPaisa !== totalPaisa
    ) {
      this.logger.error('esewa status check failed: mismatched_response');
      throw providerUnavailable('esewa', 'mismatched_response');
    }
    return { status: reportedStatus, refId: stringField(payload, 'ref_id') };
  }

  private requireSettings(): EsewaSettings {
    const {
      ESEWA_ENABLED,
      ESEWA_MERCHANT_ID,
      ESEWA_SECRET_KEY,
      ESEWA_FORM_URL,
      ESEWA_STATUS_URL,
      ESEWA_CALLBACK_URL,
    } = this.config;
    if (
      !ESEWA_ENABLED ||
      !ESEWA_MERCHANT_ID ||
      !ESEWA_SECRET_KEY ||
      !ESEWA_FORM_URL ||
      !ESEWA_STATUS_URL ||
      !ESEWA_CALLBACK_URL
    ) {
      throw notEnabled('esewa');
    }
    return {
      merchantId: ESEWA_MERCHANT_ID,
      secretKey: ESEWA_SECRET_KEY,
      formUrl: ESEWA_FORM_URL,
      statusUrl: ESEWA_STATUS_URL,
      callbackUrl: ESEWA_CALLBACK_URL,
    };
  }
}

interface EsewaSettings {
  merchantId: string;
  secretKey: string;
  formUrl: string;
  statusUrl: string;
  callbackUrl: string;
}

/**
 * The `data` parameter of the success redirect: base64 JSON.
 * Accepted from the parsed body (GET query or POST form/JSON)
 * or, failing that, the raw bytes as a form body — never from
 * a shape we have to guess at beyond those.
 */
function decodeEsewaCallback(input: ProviderCallbackInput): Record<string, unknown> | null {
  const fromBody = (body: unknown): string | null => {
    if (body !== null && typeof body === 'object' && !Array.isArray(body)) {
      const data = (body as Record<string, unknown>).data;
      if (typeof data === 'string' && data.length > 0) return data;
    }
    return null;
  };
  let data = fromBody(input.body);
  if (data === null && input.rawBody.length > 0) {
    const raw = input.rawBody.toString('utf8');
    data = fromBody(parseProviderJson(raw)) ?? new URLSearchParams(raw).get('data');
  }
  if (data === null) return null;
  try {
    const decoded: unknown = JSON.parse(Buffer.from(data, 'base64').toString('utf8'));
    return decoded !== null && typeof decoded === 'object' && !Array.isArray(decoded)
      ? (decoded as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function stringField(payload: Record<string, unknown>, name: string): string | null {
  const value = payload[name];
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/** Khalti's documented minimum initiation amount: Rs 10. */
export const KHALTI_MINIMUM_PAISA = 1000n;

@Injectable()
export class KhaltiPaymentProvider implements PaymentProviderPort {
  readonly name = 'khalti' as const;
  private readonly logger = new Logger('Payments');
  private readonly fetchFn: ProviderFetch;

  constructor(
    private readonly config: AppConfig,
    @Optional() @Inject(PROVIDER_FETCH) fetchFn?: ProviderFetch,
  ) {
    this.fetchFn = fetchFn ?? fetch;
  }

  isEnabled(method: PaymentProviderName): boolean {
    return method === 'khalti' && this.config.KHALTI_ENABLED;
  }

  async initiate(input: ProviderInitiationInput): Promise<ProviderInitiation> {
    const settings = this.requireSettings();
    const amountPaisa = moneyToPaisa(input.amount);
    if (amountPaisa < KHALTI_MINIMUM_PAISA) {
      throw providerUnavailable('khalti', 'amount_below_provider_minimum');
    }
    const payload = await this.post(
      `${settings.baseUrl}/epayment/initiate/`,
      {
        return_url: settings.callbackUrl,
        website_url: settings.websiteUrl,
        amount: Number(amountPaisa),
        purchase_order_id: input.paymentId,
        purchase_order_name:
          input.purpose === 'wallet_topup' ? 'E-Tarkari wallet top-up' : 'E-Tarkari order payment',
      },
      settings,
      'initiate',
    );
    const pidx = stringField(payload, 'pidx');
    const paymentUrl = stringField(payload, 'payment_url');
    if (!pidx || !paymentUrl || !isHttpsUrl(paymentUrl)) {
      this.logger.error('khalti initiate failed: malformed_response');
      throw providerUnavailable('khalti', 'malformed_response');
    }
    return { redirect: { url: paymentUrl, fields: null }, providerRef: pidx };
  }

  async verifyCallback(input: ProviderCallbackInput): Promise<VerifiedCallback> {
    const settings = this.requireSettings();
    const body =
      input.body !== null && typeof input.body === 'object' && !Array.isArray(input.body)
        ? (input.body as Record<string, unknown>)
        : {};
    const pidx = stringField(body, 'pidx');
    const purchaseOrderId = stringField(body, 'purchase_order_id');
    if (!pidx || !purchaseOrderId) {
      throw new AppError('VALIDATION_ERROR', { reason: 'malformed_khalti_callback' });
    }

    // The return parameters are unsigned and authenticate
    // nothing; the lookup, authenticated with the secret key,
    // is the verdict. Expired/canceled lookups answer HTTP 400
    // with the same JSON shape, so the body is judged either
    // way (see `post`).
    const lookup = await this.post(
      `${settings.baseUrl}/epayment/lookup/`,
      { pidx },
      settings,
      'lookup',
      { allowErrorBody: true },
    );
    if (stringField(lookup, 'pidx') !== pidx) {
      throw new AppError('VALIDATION_ERROR', { reason: 'khalti_lookup_mismatch' });
    }
    const status = stringField(lookup, 'status');
    // Khalti amounts are paisa integers, unlike eSewa's NPR
    // decimals — the two parsers must never be swapped.
    const totalPaisa = khaltiAmountToPaisa(lookup.total_amount);
    const transactionId = stringField(lookup, 'transaction_id');
    const evidence = {
      pidx,
      status,
      total_amount: totalPaisa === null ? null : Number(totalPaisa),
      transaction_id: transactionId,
      purchase_order_id: purchaseOrderId,
    };
    if (status === 'Completed') {
      if (!transactionId || totalPaisa === null) {
        throw providerUnavailable('khalti', 'malformed_lookup');
      }
      return {
        paymentId: purchaseOrderId,
        providerTxnId: transactionId,
        outcome: 'paid',
        amount: formatPaisa(totalPaisa),
        payload: evidence,
        providerRef: pidx,
      };
    }
    if (status === 'User canceled' || status === 'Expired') {
      return {
        paymentId: purchaseOrderId,
        // No transaction id exists for a payment that never
        // completed; the pidx is the attempt's unique reference.
        providerTxnId: pidx,
        outcome: 'failed',
        amount: null,
        payload: evidence,
        providerRef: pidx,
      };
    }
    // Pending / Initiated / Refunded / Partially refunded /
    // undocumented: not a paid verdict and not a clean failure.
    // The payment stays pending for a later callback or manual
    // reconciliation; only Completed may mark it paid.
    this.logger.warn(`khalti lookup not final: ${status ?? 'unknown'}`);
    throw providerUnavailable(
      'khalti',
      `lookup_${(status ?? 'unknown').toLowerCase().replaceAll(' ', '_')}`,
    );
  }

  async refund(input: ProviderRefundInput): Promise<ProviderRefund> {
    const settings = this.requireSettings();
    const amountPaisa = moneyToPaisa(input.amount);
    // The refund endpoint lives outside /api/v2 on the same
    // origin (docs.khalti.com/api/refund/). Amount is paisa per
    // the docs text; their example shows a decimal, so a
    // partial refund must be proven in sandbox before
    // production use (runbook). Bank refunds additionally need
    // the payer mobile, which lookup does not return — such a
    // refund answers an error here and stays pending for the
    // dashboard.
    await this.post(
      `${settings.origin}/api/merchant-transaction/${encodeURIComponent(input.providerTxnId)}/refund/`,
      { amount: Number(amountPaisa) },
      settings,
      'refund',
    );
    return { providerRefundId: null, status: 'processed' };
  }

  private async post(
    url: string,
    body: Record<string, unknown>,
    settings: KhaltiSettings,
    operation: 'initiate' | 'lookup' | 'refund',
    options: { allowErrorBody?: boolean } = {},
  ): Promise<Record<string, unknown>> {
    let status: number;
    let text: string;
    try {
      ({ status, text } = await providerFetch(this.fetchFn, url, {
        method: 'POST',
        headers: {
          authorization: `Key ${settings.secretKey}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify(body),
      }));
    } catch {
      this.logger.error(`khalti ${operation} failed: transport_error`);
      throw providerUnavailable('khalti', 'transport_error');
    }
    const payload = parseProviderJson(text);
    if (payload === null || ((status < 200 || status >= 300) && !options.allowErrorBody)) {
      // Only the HTTP status is logged: error bodies can echo
      // the request. A 401 here means the secret key is wrong
      // for this environment — an operator fix, still a 502 to
      // the customer.
      this.logger.error(`khalti ${operation} failed: http_${status}`);
      throw providerUnavailable('khalti', `http_${status}`);
    }
    if (options.allowErrorBody && status >= 500) {
      this.logger.error(`khalti ${operation} failed: http_${status}`);
      throw providerUnavailable('khalti', `http_${status}`);
    }
    return payload;
  }

  private requireSettings(): KhaltiSettings {
    const {
      KHALTI_ENABLED,
      KHALTI_SECRET_KEY,
      KHALTI_BASE_URL,
      KHALTI_CALLBACK_URL,
      KHALTI_WEBSITE_URL,
    } = this.config;
    if (
      !KHALTI_ENABLED ||
      !KHALTI_SECRET_KEY ||
      !KHALTI_BASE_URL ||
      !KHALTI_CALLBACK_URL ||
      !KHALTI_WEBSITE_URL
    ) {
      throw notEnabled('khalti');
    }
    const base = KHALTI_BASE_URL.replace(/\/+$/, '');
    return {
      secretKey: KHALTI_SECRET_KEY,
      baseUrl: base,
      origin: new URL(base).origin,
      callbackUrl: KHALTI_CALLBACK_URL,
      websiteUrl: KHALTI_WEBSITE_URL,
    };
  }
}

interface KhaltiSettings {
  secretKey: string;
  baseUrl: string;
  origin: string;
  callbackUrl: string;
  websiteUrl: string;
}

/** A Khalti paisa amount (integer) to exact paisa; null otherwise. */
export function khaltiAmountToPaisa(value: unknown): bigint | null {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) {
    return BigInt(value);
  }
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
    return BigInt(value.trim());
  }
  return null;
}

function isHttpsUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      url.protocol === 'https:' ||
      (url.protocol === 'http:' && ['localhost', '127.0.0.1', '::1'].includes(url.hostname))
    );
  } catch {
    return false;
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

  isEnabled(method: PaymentProviderName): boolean {
    return this.adapters[method].isEnabled(method);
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
