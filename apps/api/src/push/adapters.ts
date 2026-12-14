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
import type { PushMessage, PushProvider, PushReceipt, PushSendResult } from './push-provider.js';

/**
 * The vendor push adapters. Expo is live (T11.05) — the chosen
 * route, since the mobile apps register Expo push tokens;
 * direct FCM/APNs remains a fail-loud stub.
 *
 * ## Expo, from Expo's own documentation
 *
 * Implemented only against Expo's documented public Push API
 * (https://docs.expo.dev/push-notifications/faq/ and the
 * sending-notifications guide it links; citations in
 * `docs/phase11-notes.md` §5):
 *
 *   - `POST https://exp.host/--/api/v2/push/send`, JSON body of
 *     one message or an array of up to **100** messages
 *     (`{to, title, body, data}`), 600 notifications/second per
 *     project. The answer is one **ticket** per message, in
 *     order: `{status: 'ok', id}` or `{status: 'error', message,
 *     details: {error}}`, wrapped in `{data: [...]}`.
 *   - `POST https://exp.host/--/api/v2/push/getReceipts` with
 *     `{ids: [...]}` (up to **1000** ids) returns `{data:
 *     {<ticketId>: receipt}}`; Expo recommends checking about
 *     **15 minutes** after sending and clears receipts after
 *     **24 hours**. A receipt `details.error` of
 *     `DeviceNotRegistered` means stop sending to that token —
 *     the dispatcher's prune hook.
 *   - No credential is required by default. With enhanced push
 *     security enabled on the project, every request must carry
 *     `Authorization: Bearer <access token>`; `EXPO_ACCESS_TOKEN`
 *     is sent whenever configured.
 *
 * A ticket `ok` means Expo accepted the message, not that a
 * phone received it; the receipt job (`push-receipts` in
 * `maintenance-jobs.ts`) reads receipts back and prunes dead
 * device rows. Tokens, titles and bodies are never logged;
 * provider error messages are mapped to their stable
 * `details.error` code only.
 *
 * What this adapter cannot do without the owner: deliver to a
 * real device. That needs the EAS project (`extra.eas.projectId`,
 * T11.06), APNs/FCM credentials uploaded to Expo, and a
 * development/production build registering tokens. Until then
 * `PUSH_PROVIDER=expo` sends only to tokens that exist in
 * `device_tokens`, and an unregistered token answers
 * `DeviceNotRegistered` and is pruned.
 */

/** Documented Expo Push API endpoints (see header). */
export const EXPO_PUSH_SEND_URL = 'https://exp.host/--/api/v2/push/send';
export const EXPO_PUSH_RECEIPTS_URL = 'https://exp.host/--/api/v2/push/getReceipts';
/** Documented per-request limits. */
export const EXPO_MAX_MESSAGES_PER_REQUEST = 100;
export const EXPO_MAX_RECEIPT_IDS_PER_REQUEST = 1000;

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

interface ExpoTicket {
  status?: unknown;
  id?: unknown;
  details?: { error?: unknown } | null;
}

@Injectable()
export class ExpoPushProvider implements PushProvider {
  readonly name = 'expo';
  private readonly logger = new Logger('Push');
  private readonly fetchFn: ProviderFetch;

  constructor(
    private readonly config: AppConfig,
    @Optional() @Inject(PROVIDER_FETCH) fetchFn?: ProviderFetch,
  ) {
    this.fetchFn = fetchFn ?? fetch;
  }

  async send(message: PushMessage): Promise<PushSendResult> {
    const [result] = await this.sendBatch([message]);
    return result!;
  }

  async sendBatch(messages: readonly PushMessage[]): Promise<PushSendResult[]> {
    const results: PushSendResult[] = [];
    for (let start = 0; start < messages.length; start += EXPO_MAX_MESSAGES_PER_REQUEST) {
      const chunk = messages.slice(start, start + EXPO_MAX_MESSAGES_PER_REQUEST);
      results.push(...(await this.sendChunk(chunk)));
    }
    return results;
  }

  async checkReceipts(ticketIds: readonly string[]): Promise<ReadonlyMap<string, PushReceipt>> {
    const receipts = new Map<string, PushReceipt>();
    for (let start = 0; start < ticketIds.length; start += EXPO_MAX_RECEIPT_IDS_PER_REQUEST) {
      const chunk = ticketIds.slice(start, start + EXPO_MAX_RECEIPT_IDS_PER_REQUEST);
      const payload = await this.post(EXPO_PUSH_RECEIPTS_URL, { ids: chunk }, 'receipts');
      const data = payload?.data;
      if (data === null || typeof data !== 'object' || Array.isArray(data)) {
        throw Errors.internal('expo receipts failed: malformed_response');
      }
      for (const [ticketId, raw] of Object.entries(data as Record<string, unknown>)) {
        receipts.set(ticketId, toReceipt(raw));
      }
    }
    return receipts;
  }

  private async sendChunk(chunk: readonly PushMessage[]): Promise<PushSendResult[]> {
    const payload = await this.post(
      EXPO_PUSH_SEND_URL,
      chunk.map((message) => ({
        to: message.token,
        title: message.title,
        body: message.body,
        data: message.data,
      })),
      'send',
    );
    const tickets = payload?.data;
    if (!Array.isArray(tickets) || tickets.length !== chunk.length) {
      // A ticket count that does not match the message count
      // cannot be attributed per device; treating the batch as
      // a transient provider failure retries the row instead of
      // pruning or crediting the wrong device.
      throw Errors.internal('expo send failed: malformed_response');
    }
    return tickets.map((ticket) => toSendResult(ticket as ExpoTicket));
  }

  /**
   * One documented Expo POST. Transport failures and non-2xx
   * answers throw a redacted internal error (the dispatcher
   * retries with backoff); the provider's `errors` array is
   * never echoed — it can embed the token it rejected.
   */
  private async post(
    url: string,
    body: unknown,
    operation: 'send' | 'receipts',
  ): Promise<Record<string, unknown> | null> {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (this.config.EXPO_ACCESS_TOKEN) {
      headers.authorization = `Bearer ${this.config.EXPO_ACCESS_TOKEN}`;
    }
    let status: number;
    let text: string;
    try {
      ({ status, text } = await providerFetch(this.fetchFn, url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      }));
    } catch {
      this.logger.error(`expo ${operation} failed: transport_error`);
      throw Errors.internal(`expo ${operation} failed: transport_error`);
    }
    if (status < 200 || status >= 300) {
      this.logger.error(`expo ${operation} failed: http_${status}`);
      throw Errors.internal(`expo ${operation} failed: http_${status}`);
    }
    return parseProviderJson(text);
  }
}

function toSendResult(ticket: ExpoTicket): PushSendResult {
  if (ticket.status === 'ok') {
    return {
      status: 'sent',
      ...(typeof ticket.id === 'string' && ticket.id.length > 0
        ? { providerMessageId: ticket.id }
        : {}),
    };
  }
  if (ticket.details?.error === 'DeviceNotRegistered') {
    return { status: 'invalid_token' };
  }
  // Any other ticket error (MessageTooBig, InvalidCredentials,
  // MessageRateExceeded, …) is not proof the token is dead:
  // a per-device error result, counted transient by the
  // dispatcher, with only the stable code carried.
  return {
    status: 'error',
    code: typeof ticket.details?.error === 'string' ? ticket.details.error : 'unknown',
  };
}

function toReceipt(raw: unknown): PushReceipt {
  if (raw === null || typeof raw !== 'object') return { status: 'error', code: 'malformed' };
  const receipt = raw as ExpoTicket;
  if (receipt.status === 'ok') return { status: 'ok' };
  if (receipt.details?.error === 'DeviceNotRegistered') return { status: 'invalid_token' };
  return {
    status: 'error',
    code: typeof receipt.details?.error === 'string' ? receipt.details.error : 'unknown',
  };
}

/**
 * Direct FCM/APNs stays unimplemented on purpose: Expo is the
 * chosen route (the apps register Expo tokens), and the direct
 * route needs a Firebase project + APNs key from accounts that
 * do not exist yet. Selecting it fails loudly with the list of
 * what a human must supply instead of guessing a credential
 * shape.
 */
@Injectable()
export class FcmPushProvider implements PushProvider {
  readonly name = 'fcm';
  protected readonly requirements = FCM_REQUIREMENTS;

  async send(_message: PushMessage): Promise<PushSendResult> {
    const missing = this.requirements.map((line) => `  - ${line}`).join('\n');
    throw Errors.notImplemented(
      `The ${this.name} push provider is not implemented. A human must supply:\n${missing}\n` +
        'Then implement src/push/adapters.ts. Do not invent an endpoint: a wrong one sends ' +
        'device tokens and notification bodies to a host nobody controls.',
    );
  }
}
