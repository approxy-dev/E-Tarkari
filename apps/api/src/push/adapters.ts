import { Injectable } from '@nestjs/common';
import { Errors } from '../common/errors/app-error.js';
import type { PushMessage, PushProvider, PushSendResult } from './push-provider.js';

/**
 * The vendor push adapters, unimplemented on purpose (T7.07) —
 * the SMS adapters' rule: every detail needed to send a real
 * push is a value a human must supply from the actual provider
 * account, and guessing an endpoint or credential shape is how
 * device tokens and notification bodies end up posted to a host
 * nobody controls.
 *
 * The roadmap (T7.07, §4.5) leaves the route open — FCM/APNs via
 * Expo or direct — so both names exist in config and both are
 * stubs. Selecting one in production is still better than
 * `log` (which boot refuses there): the boot warning names the
 * gap, and each queued push parks `failed` with the redacted
 * `push_not_implemented` instead of pretending delivery. The
 * real adapter, its credential variables and the invalid-token
 * mapping land at T11.05.
 */

/** What a human must supply before the Expo adapter can be implemented. */
export const EXPO_REQUIREMENTS = [
  'the decision to route push through Expo (vs direct FCM/APNs) for the mobile apps',
  'EXPO_ACCESS_TOKEN: the access token for the Expo project, from the account that owns it',
  'the Expo project id the mobile builds register tokens under',
  "the endpoint URL and its request/response contract, from Expo's documentation for this account",
  'how delivery receipts are read back, and which receipt errors mean a token is dead ' +
    '(the invalid_token prune hook in push-provider.ts)',
] as const;

/** What a human must supply before the direct FCM/APNs adapter can be implemented. */
export const FCM_REQUIREMENTS = [
  'the decision to send direct (vs Expo) for the mobile apps',
  'the Firebase project and its service-account credential, from the account that owns it',
  'the APNs key/team/bundle identifiers for iOS, if APNs is sent direct rather than via FCM',
  "the endpoint URLs and request/response contracts, from the providers' documentation " +
    'for these accounts',
  'which provider error codes mean a token is dead (the invalid_token prune hook in ' +
    'push-provider.ts) versus transient',
] as const;

/**
 * Base for an adapter that cannot send yet; the message is
 * identical in shape for both vendors so switching the config
 * value cannot make an unimplemented route look configured.
 */
abstract class UnimplementedPushProvider implements PushProvider {
  abstract readonly name: string;
  protected abstract readonly requirements: readonly string[];

  async send(_message: PushMessage): Promise<PushSendResult> {
    const missing = this.requirements.map((line) => `  - ${line}`).join('\n');
    throw Errors.notImplemented(
      `The ${this.name} push provider is not implemented. A human must supply:\n${missing}\n` +
        'Then implement src/push/adapters.ts. Do not invent an endpoint: a wrong one sends ' +
        'device tokens and notification bodies to a host nobody controls.',
    );
  }
}

@Injectable()
export class ExpoPushProvider extends UnimplementedPushProvider {
  readonly name = 'expo';
  protected readonly requirements = EXPO_REQUIREMENTS;
}

@Injectable()
export class FcmPushProvider extends UnimplementedPushProvider {
  readonly name = 'fcm';
  protected readonly requirements = FCM_REQUIREMENTS;
}
