import { Injectable, Logger } from '@nestjs/common';
import type {
  PushMessage,
  PushOutboxEntry,
  PushProvider,
  PushSendResult,
} from './push-provider.js';

/**
 * The development push provider: logs that a push *would* have
 * been sent (T7.07), the console SMS provider's sibling.
 *
 * It never logs the token (a credential for reaching a phone),
 * the title or the body (names, amounts) — platform and lengths
 * only. It never returns `invalid_token`: it has no provider to
 * learn a token is dead from, and pruning on a guess would
 * delete real registrations in development.
 *
 * The bounded in-memory outbox is how a test reads what was
 * fanned out; only a test holds a reference to this instance.
 * Entries carry no token, so even the outbox cannot leak one.
 */

/** How many sent pushes the in-memory outbox keeps. */
const OUTBOX_LIMIT = 50;

@Injectable()
export class LogPushProvider implements PushProvider {
  readonly name = 'log';

  private readonly logger = new Logger('Push');
  private readonly sent: PushOutboxEntry[] = [];
  /** Monotonic per process, so two pushes never share an id. */
  private sequence = 0;

  /** Every push accepted, most recent last. A copy, like the SMS outbox. */
  get outbox(): readonly PushOutboxEntry[] {
    return [...this.sent];
  }

  /** Clears the outbox. A test that sends in several cases calls this between them. */
  clearOutbox(): void {
    this.sent.length = 0;
  }

  async send(message: PushMessage): Promise<PushSendResult> {
    this.sequence += 1;
    const entry: PushOutboxEntry = {
      platform: message.platform,
      title: message.title,
      body: message.body,
      data: message.data,
      sentAt: new Date(),
      providerMessageId: `log-${this.sequence}`,
    };
    this.sent.push(entry);
    if (this.sent.length > OUTBOX_LIMIT) this.sent.shift();

    this.logger.log(
      `[PUSH] platform=${message.platform} titleChars=${message.title.length} ` +
        `bodyChars=${message.body.length} (not sent: log provider)`,
    );
    return { status: 'sent', providerMessageId: entry.providerMessageId };
  }
}
