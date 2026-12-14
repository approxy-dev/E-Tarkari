import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { Errors } from '../common/errors/app-error.js';
import {
  PROVIDER_FETCH,
  parseProviderJson,
  providerFetch,
  type ProviderFetch,
} from '../common/provider-http.js';
// Value import: injected class, decorator metadata (ADR 0002).
import { AppConfig } from '../config/config.module.js';
import type { SmsMessage, SmsProvider, SmsSendResult } from './sms-provider.js';

/**
 * The vendor SMS adapters. Sparrow is live (T11.05); Aakash
 * remains a fail-loud stub.
 *
 * ## Sparrow, from Sparrow's own public API guide
 *
 * Implemented only against what Sparrow documents publicly
 * (https://sparrowsms.com/blog/send-sms-with-sparrow-api/,
 * read 2026-12-14; citation in `docs/phase11-notes.md` §5):
 *
 *   - `POST http://api.sparrowsms.com/v2/sms/` (configurable via
 *     `SPARROW_BASE_URL` so an account with an HTTPS endpoint
 *     uses it), form-encoded body with mandatory `token`,
 *     `from` (the NTA-approved sender identity), `to` (a
 *     10-digit mobile number) and `text`.
 *   - Success: HTTP 200 with `{count, response_code: 200,
 *     response}` — queued for delivery. No provider message id
 *     is documented, so none is invented.
 *   - Errors: HTTP 403 with `response_code` 1002 (invalid
 *     token), 1008 (invalid sender), 1011 (no valid receiver),
 *     1013 (insufficient credits).
 *
 * No delivery-receipt contract for domestic SMS is documented
 * there (the documented webhook is for *incoming* SMS), so none
 * is implemented: a 200 means Sparrow queued the message, and
 * the runbook records delivery receipts as an account question.
 * The daily budget guard stays in `SmsService` ahead of this
 * adapter, exactly as for the console provider.
 *
 * Unconfigured (`SMS_PROVIDER=sparrow` without token/sender)
 * cannot boot — config validation refuses it — but the adapter
 * still fails loud with `NOT_IMPLEMENTED` if constructed
 * without credentials, so no code path can send to a guessed
 * account. Errors carry a stable code only: never the token,
 * phone or body (the body can be an OTP).
 */

/** What a human must supply before the Aakash adapter can be implemented. */
export const AAKASH_REQUIREMENTS = [
  'AAKASH_API_TOKEN: the token from the Aakash SMS console',
  'SMS_SENDER_ID: the sender id registered with Aakash',
  "the endpoint URL and its request/response contract, from Aakash's documentation for this account",
  'the error codes the gateway returns',
  'whether delivery receipts are pushed or polled, and where',
] as const;

/** Sparrow's documented error codes, mapped to stable log codes. */
const SPARROW_ERROR_CODES: Record<number, string> = {
  1002: 'sparrow_invalid_token',
  1008: 'sparrow_invalid_sender',
  1011: 'sparrow_no_valid_receiver',
  1013: 'sparrow_insufficient_credits',
};

@Injectable()
export class SparrowSmsProvider implements SmsProvider {
  readonly name = 'sparrow';
  private readonly logger = new Logger('Sms');
  private readonly fetchFn: ProviderFetch;

  constructor(
    private readonly config: AppConfig,
    @Optional() @Inject(PROVIDER_FETCH) fetchFn?: ProviderFetch,
  ) {
    this.fetchFn = fetchFn ?? fetch;
  }

  async send(message: SmsMessage): Promise<SmsSendResult> {
    const token = this.config.SMS_API_KEY;
    const senderId = this.config.SMS_SENDER_ID;
    if (!token || !senderId) {
      throw Errors.notImplemented(
        'The sparrow SMS provider is selected but not configured. A human must supply:\n' +
          '  - SMS_API_KEY: the API token from the Sparrow SMS dashboard\n' +
          '  - SMS_SENDER_ID: the NTA-approved sender identity registered with Sparrow\n' +
          'Config validation refuses to boot SMS_PROVIDER=sparrow without both; ' +
          'see docs/runbooks/providers.md.',
      );
    }

    // Sparrow documents `to` as a 10-digit mobile number. Our
    // numbers are E.164 (`+97798…`); strip the country code only
    // when the remainder is exactly the documented shape, and
    // refuse anything else rather than guessing a route.
    const to = sparrowRecipient(message.to);
    if (to === null) {
      throw Errors.internal('sparrow send refused: recipient is not a Nepali mobile number');
    }

    const body = new URLSearchParams({
      token,
      from: senderId,
      to,
      text: message.body,
    }).toString();

    let status: number;
    let text: string;
    try {
      ({ status, text } = await providerFetch(this.fetchFn, this.config.SPARROW_BASE_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body,
      }));
    } catch {
      // Transport failure: the error's cause chain can carry the
      // URL; log a stable code only. SmsService turns the throw
      // into the generic provider-failure outcome.
      this.logger.error('sparrow send failed: transport_error');
      throw Errors.internal('sparrow send failed: transport_error');
    }

    const payload = parseProviderJson(text);
    const responseCode =
      payload !== null && typeof payload.response_code === 'number' ? payload.response_code : null;

    if (status === 200 && responseCode === 200) {
      // Queued for delivery per Sparrow's guide. `count` is the
      // number queued; anything but exactly one for a single
      // recipient is a contract surprise worth a log line, but
      // the message was accepted either way.
      if (payload !== null && payload.count !== 1) {
        this.logger.warn('sparrow send accepted with unexpected count');
      }
      return {};
    }

    const code =
      (responseCode !== null && SPARROW_ERROR_CODES[responseCode]) || `sparrow_http_${status}`;
    this.logger.error(`sparrow send failed: ${code}`);
    throw Errors.internal(`sparrow send failed: ${code}`);
  }
}

/**
 * E.164 Nepali mobile (`+9779XXXXXXXXX`) to Sparrow's documented
 * 10-digit `to`. Null for anything else — a foreign or malformed
 * number must fail here, not be truncated into someone else's
 * phone.
 */
export function sparrowRecipient(to: string): string | null {
  const match = /^\+977(9\d{9})$/.exec(to);
  return match ? match[1]! : null;
}

/**
 * Aakash stays unimplemented on purpose: no documented contract
 * for an account exists in this project, and guessing an
 * endpoint is how OTPs and phone numbers end up posted to a
 * host nobody controls. Selecting it fails loudly at the first
 * send with the list of what a human must supply.
 */
@Injectable()
export class AakashSmsProvider implements SmsProvider {
  readonly name = 'aakash';
  protected readonly requirements = AAKASH_REQUIREMENTS;

  async send(_message: SmsMessage): Promise<SmsSendResult> {
    const missing = this.requirements.map((line) => `  - ${line}`).join('\n');
    throw Errors.notImplemented(
      `The ${this.name} SMS provider is not implemented. A human must supply:\n${missing}\n` +
        'Then implement src/sms/adapters.ts. Do not invent an endpoint: a wrong one sends ' +
        'OTP codes and phone numbers to a host nobody controls.',
    );
  }
}
