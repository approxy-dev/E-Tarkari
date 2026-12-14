/**
 * The push port (T7.07), the SMS port's sibling.
 *
 * One method, one device: the dispatcher fans a notification row
 * out to the recipient's registered devices itself, so an adapter
 * never decides who gets notified, and a per-device answer (sent /
 * token dead) stays attributable to the device that produced it.
 *
 * ## The result type is the prune hook
 *
 * `invalid_token` is a *result*, not an exception: every real
 * provider (Expo receipts, FCM/APNs error codes) reports dead
 * tokens in-band, and the dispatcher's job on hearing it is to
 * delete that `device_tokens` row so the next notification does
 * not pay to reach a device that no longer exists. A thrown error
 * means the opposite — transient or provider-wide trouble where
 * the token may still be good — and the dispatcher retries the
 * row with backoff instead of pruning anything. The log adapter
 * and the fail-loud stubs never return `invalid_token`; the
 * simulated adapter in the dispatch e2e proves the prune.
 *
 * ## Bounds an implementation must honour
 *
 * `send` must bound its own duration (a provider HTTP timeout
 * well under the dispatcher's claim lease) and must never log
 * the token, title or body: a token is a credential for reaching
 * a person's phone, and the body can carry names and amounts.
 * Throwing `NOT_IMPLEMENTED` (the stubs) is terminal for the
 * row — the dispatcher parks it `failed` instead of retrying an
 * adapter that cannot succeed.
 */

/** One push to one device installation. */
export interface PushMessage {
  /** Provider-issued device token. A secret: never logged or echoed. */
  token: string;
  /** The platform the token was registered for (T2.16). */
  platform: 'ios' | 'android' | 'web';
  /** Rendered snapshot title (recipient's language, T7.06). */
  title: string;
  /** Rendered snapshot body. Never logged. */
  body: string;
  /** Deep-link ids only (the T7.06 allowlist); ids, never PII. */
  data: Readonly<Record<string, string>>;
}

export type PushSendResult =
  | {
      status: 'sent';
      /** The provider's own id, when it returns one. */
      providerMessageId?: string;
    }
  | {
      /** The provider says this token is dead; the dispatcher prunes it. */
      status: 'invalid_token';
    }
  | {
      /**
       * The provider refused this one message for a reason that
       * is not a dead token (Expo ticket errors such as
       * `MessageTooBig` or `InvalidCredentials`, T11.05). The
       * dispatcher counts it transient — retry with backoff,
       * prune nothing — and logs only the stable `code`.
       */
      status: 'error';
      code: string;
    };

/**
 * One delivery receipt, read back after the send (Expo: about
 * 15 minutes later, cleared after 24 hours). `ok` means the
 * underlying service (FCM/APNs) accepted the handoff;
 * `invalid_token` is the same prune signal as on send;
 * `error` is any other provider verdict (bad credentials,
 * oversized payload) — logged by stable code, never pruned.
 */
export type PushReceipt =
  { status: 'ok' } | { status: 'invalid_token' } | { status: 'error'; code: string };

export interface PushProvider {
  /** A short name for logs. Never the vendor's brand alone. */
  readonly name: string;

  /**
   * Sends one push to one device.
   *
   * Returns `invalid_token` for a dead token (prune, do not
   * retry that device), throws for everything else that failed.
   */
  send(message: PushMessage): Promise<PushSendResult>;

  /**
   * Optional batch send (T11.05): one result per message, in
   * order, chunking internally to the provider's documented
   * per-request limit (Expo: 100 messages). The dispatcher uses
   * it for the per-user device fan-out when present and falls
   * back to `send` per device otherwise. A throw means the
   * whole batch's outcome is unknown (transport/provider-wide);
   * per-device verdicts are results, never throws.
   */
  sendBatch?(messages: readonly PushMessage[]): Promise<PushSendResult[]>;

  /**
   * Optional receipt read-back (T11.05): ticket ids in, a map of
   * the receipts the provider has ready. Ids with no receipt
   * yet are absent from the map (not an error). The receipt job
   * prunes `device_tokens` rows whose receipt says the token is
   * dead — the send-time ticket alone cannot know that.
   */
  checkReceipts?(ticketIds: readonly string[]): Promise<ReadonlyMap<string, PushReceipt>>;
}

/** Token that injects the active `PushProvider`. */
export const PUSH_PROVIDER = Symbol('PUSH_PROVIDER');

/**
 * One push the log provider accepted, for tests. In-memory only,
 * held by the provider instance — not a table, not a log line,
 * not an endpoint (the console SMS outbox rule). The token is
 * deliberately absent: a test proves fan-out by platform/count,
 * and a value never stored cannot leak.
 */
export interface PushOutboxEntry {
  platform: PushMessage['platform'];
  title: string;
  body: string;
  data: Readonly<Record<string, string>>;
  sentAt: Date;
  providerMessageId: string;
}
