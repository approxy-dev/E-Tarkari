import { Injectable, Logger } from '@nestjs/common';
import type { OutboxEntry, SmsMessage, SmsProvider, SmsSendResult } from './sms-provider.js';
import { billedLength } from './sms.templates.js';

/**
 * The development provider: logs that a message *would* have been sent.
 *
 * ## What it deliberately does not do
 *
 * **It never logs the body.** A log line is the easiest place for an OTP to
 * leak: application logs are shipped to a collector, kept for weeks, readable by
 * anyone with log access, and often pasted into an issue. The line says who,
 * what purpose, and a masked number; the code never appears in it, not in
 * development and not in a test run that someone later greps.
 *
 * ## How a test reads the code
 *
 * Through `outbox`, an in-memory array on this instance. Only a test holds a
 * reference to the provider, so only a test can read it. There is no HTTP
 * endpoint, no file and no log line that exposes a code — the three ways this
 * mechanism usually becomes a production vulnerability.
 *
 * The outbox is bounded. A long-running development server that sends thousands
 * of messages must not grow an array without limit, and the last 50 is more than
 * any test needs.
 */

/** How many sent messages the in-memory outbox keeps. */
const OUTBOX_LIMIT = 50;

/** Digits of the country code kept visible, so an operator can tell markets apart. */
const COUNTRY_CODE_DIGITS = 3;

/** Digits kept visible at the end, so an operator can tell numbers apart. */
const VISIBLE_TAIL_DIGITS = 4;

/**
 * Masks all but the last four digits: `+9779812345678` → `+977******5678`.
 *
 * The country code stays visible because it says which market a message went to
 * and identifies nobody. Everything between it and the last four digits is
 * replaced, including any separator: the output is always `+<3><stars><4>`.
 *
 * ## Why the short cases are handled explicitly
 *
 * The first version sliced `digits.slice(0, 3)` and `digits.slice(-4)` for every
 * input. For a 4-digit value those windows overlap, so the "masked" result was
 * `+1231234` — all four digits visible and repeated. A number shorter than
 * `COUNTRY_CODE_DIGITS + VISIBLE_TAIL_DIGITS` has too little entropy to hide
 * anything, so it is masked completely.
 */
export function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length <= COUNTRY_CODE_DIGITS + VISIBLE_TAIL_DIGITS) {
    return '*'.repeat(digits.length);
  }
  const country = digits.slice(0, COUNTRY_CODE_DIGITS);
  const visible = digits.slice(-VISIBLE_TAIL_DIGITS);
  const hidden = '*'.repeat(digits.length - COUNTRY_CODE_DIGITS - VISIBLE_TAIL_DIGITS);
  return `+${country}${hidden}${visible}`;
}

@Injectable()
export class ConsoleSmsProvider implements SmsProvider {
  readonly name = 'console';

  private readonly logger = new Logger('SMS');
  private readonly sent: OutboxEntry[] = [];
  /** Monotonic per process, so two messages never share an id. */
  private sequence = 0;

  /**
   * Every message accepted, most recent last.
   *
   * Returned as a copy so a caller cannot mutate the provider's history, and
   * typed `readonly` so the intent is visible at the use site.
   */
  get outbox(): readonly OutboxEntry[] {
    return [...this.sent];
  }

  /** The most recent message, or undefined. Convenience for a test. */
  get lastMessage(): OutboxEntry | undefined {
    return this.sent[this.sent.length - 1];
  }

  /** Clears the outbox. A test that sends in several cases calls this between them. */
  clearOutbox(): void {
    this.sent.length = 0;
  }

  async send(message: SmsMessage): Promise<SmsSendResult> {
    this.sequence += 1;
    const entry: OutboxEntry = {
      ...message,
      sentAt: new Date(),
      providerMessageId: `console-${this.sequence}`,
    };

    this.sent.push(entry);
    if (this.sent.length > OUTBOX_LIMIT) this.sent.shift();

    // Length and purpose, never the text. `chars` is useful when diagnosing a
    // template that started billing as two segments.
    this.logger.log(
      `[SMS] to=${maskPhone(message.to)} purpose=${message.purpose} ` +
        `lang=${message.language ?? 'en'} chars=${billedLength(message.body)} (not sent: console provider)`,
    );

    return { providerMessageId: entry.providerMessageId };
  }
}
