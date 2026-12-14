/**
 * The SMS port.
 *
 * One method, because there is one thing every provider can do. A vendor SDK
 * that also offers delivery receipts, templates and scheduling would push those
 * into this interface byte-for-byte, and every adapter would then have to stub
 * the ones it does not support. Delivery status is a later feature with its own
 * design; it does not belong in the send path.
 *
 * ## Why `meta` rather than a formatted message body
 *
 * The caller says *what kind of message this is* and the provider layer decides
 * how to render it. That keeps the templates in one place (bilingual, reviewed)
 * rather than spread across the services that send OTPs, and it means a log line
 * can name the purpose without the message body having been assembled yet.
 */

/** What kind of message is being sent. Drives the template and the log line. */
export type SmsPurpose =
  | 'login'
  | 'signup'
  | 'reset_password'
  | 'change_phone'
  | 'order'
  | 'delivery'
  // A queued notification row dispatched by T7.07 (today only the
  // rider assignment offer queues an SMS channel, T7.06).
  | 'notification';

export interface SmsMessage {
  /** E.164, e.g. `+9779812345678`. Normalised by the caller, not here. */
  to: string;
  /** Rendered body. The provider never re-templates. */
  body: string;
  /** What this message is for. Used for logging and budgets, never sent. */
  purpose: SmsPurpose;
  /**
   * Language the body was rendered in, so a provider that needs a route
   * (Devanagari vs Latin transliteration) can choose one.
   */
  language?: 'en' | 'ne';
}

export interface SmsSendResult {
  /** The provider's own id, when it returns one. Used to reconcile a bill. */
  providerMessageId?: string;
}

export interface SmsProvider {
  /** A short name for logs and the `/health` detail. Never the vendor's brand alone. */
  readonly name: string;

  /**
   * Sends one message.
   *
   * Throws on failure. The caller decides what a failure means: for an OTP it
   * must still return the generic success to the user (anti-enumeration) but
   * must not leave a usable code behind, so the distinction between "sent" and
   * "not sent" stays inside the service.
   */
  send(message: SmsMessage): Promise<SmsSendResult>;
}

/** Token that injects the active `SmsProvider`. */
export const SMS_PROVIDER = Symbol('SMS_PROVIDER');

/**
 * One message the console provider accepted.
 *
 * This exists so a test can read the OTP it just triggered. It is deliberately
 * an in-memory list held by the provider instance, not a table, not a log line
 * and not an endpoint: the only way to read a code is to hold a reference to the
 * provider, which only a test has.
 */
export interface OutboxEntry extends SmsMessage {
  sentAt: Date;
  providerMessageId?: string;
}
