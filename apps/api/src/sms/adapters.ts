import { Injectable } from '@nestjs/common';
import { Errors } from '../common/errors/app-error.js';
import type { SmsMessage, SmsProvider, SmsSendResult } from './sms-provider.js';

/**
 * The vendor adapters, unimplemented on purpose.
 *
 * ## Why they are stubs and not implementations
 *
 * Every detail needed to send a real SMS through a Nepali gateway is a value a
 * human must supply: the API token, the sender id registered with the operator,
 * and the endpoint. **Guessing an endpoint is how a service ends up posting OTPs
 * and phone numbers to a domain nobody controls.** The shape of the request, its
 * authentication, its error codes and its delivery receipts are all specific to
 * the contract a commercial account comes with, and none of that can be derived
 * from the provider's name.
 *
 * So the adapter exists, wires into the same interface, and throws
 * `NOT_IMPLEMENTED` (501) with the list of what is missing. `SMS_PROVIDER=sparrow`
 * therefore fails loudly at the first send rather than silently doing nothing.
 *
 * In config validation, production already refuses `SMS_PROVIDER=log` for the
 * same reason: a deployment that cannot deliver an OTP must fail visibly.
 */

/** What a human must supply before this adapter can be implemented. */
export const SPARROW_REQUIREMENTS = [
  'SPARROW_API_TOKEN: the token from the Sparrow SMS console',
  'SMS_SENDER_ID: the sender id registered with Sparrow (identity)',
  "the endpoint URL and its request/response contract, from Sparrow's documentation for this account",
  'the error codes the gateway returns, so a permanent failure is not retried forever',
  'whether delivery receipts are pushed or polled, and where',
] as const;

export const AAKASH_REQUIREMENTS = [
  'AAKASH_API_TOKEN: the token from the Aakash SMS console',
  'SMS_SENDER_ID: the sender id registered with Aakash',
  "the endpoint URL and its request/response contract, from Aakash's documentation for this account",
  'the error codes the gateway returns',
  'whether delivery receipts are pushed or polled, and where',
] as const;

/**
 * Base for an adapter that cannot send yet.
 *
 * The `send` implementation is here rather than in each subclass so the message
 * is identical in both and cannot drift: an operator who switches vendor and
 * reads a different error might think one of them is configured.
 */
abstract class UnimplementedSmsProvider implements SmsProvider {
  abstract readonly name: string;
  protected abstract readonly requirements: readonly string[];

  async send(_message: SmsMessage): Promise<SmsSendResult> {
    const missing = this.requirements.map((line) => `  - ${line}`).join('\n');
    throw Errors.notImplemented(
      `The ${this.name} SMS provider is not implemented. A human must supply:\n${missing}\n` +
        'Then implement src/sms/adapters.ts. Do not invent an endpoint: a wrong one sends ' +
        'OTP codes and phone numbers to a host nobody controls.',
    );
  }
}

@Injectable()
export class SparrowSmsProvider extends UnimplementedSmsProvider {
  readonly name = 'sparrow';
  protected readonly requirements = SPARROW_REQUIREMENTS;
}

@Injectable()
export class AakashSmsProvider extends UnimplementedSmsProvider {
  readonly name = 'aakash';
  protected readonly requirements = AAKASH_REQUIREMENTS;
}
