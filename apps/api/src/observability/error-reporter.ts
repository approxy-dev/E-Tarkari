import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { scrubString, scrubValue } from './scrub.js';
import type { ParsedSentryDsn } from './sentry-dsn.js';

export { parseSentryDsn, type ParsedSentryDsn } from './sentry-dsn.js';

/**
 * Error reporting port + Sentry envelope adapter (T11.07).
 *
 * Why hand-rolled instead of `@sentry/node`: the package is not in
 * the workspace, and this environment cannot install into the repo
 * (pnpm install EPERMs on the lockfile; a scratch transplant was
 * possible for the mobile packages at T11.01, but the SDK pulls a
 * large transitive tree — OpenTelemetry instrumentation included —
 * for what this API needs: capture 5xx/unhandled errors with
 * redaction we control). The envelope wire format is Sentry's
 * documented, stable ingest protocol
 * (https://develop.sentry.dev/sdk/envelopes/): newline-delimited
 * JSON — one envelope header, then an item header + payload pair —
 * POSTed to `<dsn-host>/api/<project-id>/envelope/` with an
 * `X-Sentry-Auth` header carrying the DSN public key. That is the
 * whole contract implemented here, and it is proven against a fake
 * ingest server in `error-reporter.test.ts`. If the owner later
 * wants tracing/replay/session health, swapping this adapter for
 * the official SDK is a one-file change behind this port; the
 * redaction rules in `scrub.ts` must move into its `beforeSend`.
 *
 * Credential-gated: without `SENTRY_DSN` the factory returns the
 * no-op reporter and nothing is sent anywhere. With a DSN, every
 * event passes through `scrub.ts` (ADR 0009 extended to this sink)
 * and reporting never throws into the request/job path — a Sentry
 * outage must not become an API outage.
 */

/** Context a caller may attach. Ids, counts, codes, paths — never bodies. */
export interface ErrorContext {
  requestId?: string;
  method?: string;
  /** Path only; any query string is stripped before sending. */
  path?: string;
  statusCode?: number;
  /** Stable API error code (`INTERNAL_ERROR`, …) when known. */
  code?: string;
  tags?: Record<string, string>;
  extra?: Record<string, unknown>;
}

export type ErrorLevel = 'fatal' | 'error' | 'warning' | 'info';

export interface ErrorReporter {
  /** True when a DSN is configured and events actually leave. */
  readonly enabled: boolean;
  /**
   * Reports an exception. Returns the event id, or null when
   * disabled, sampled out, or backing off after a 429. Never throws.
   */
  captureException(error: unknown, context?: ErrorContext): string | null;
  /** Reports a message event (alerts, lifecycle). Same contract. */
  captureMessage(message: string, level?: ErrorLevel, context?: ErrorContext): string | null;
  /** Waits for in-flight sends, bounded. True when all landed. */
  flush(timeoutMs?: number): Promise<boolean>;
}

/** DI token for the active {@link ErrorReporter}. */
export const ERROR_REPORTER = Symbol('ERROR_REPORTER');

interface SentryFrame {
  filename: string;
  function?: string;
  lineno?: number;
  colno?: number;
  in_app: boolean;
}

/**
 * V8 stack lines → Sentry frames, oldest first (Sentry's order).
 * Filenames only — no source context lines, which can carry the
 * literal a secret was assigned from. Capped; scrubbed like
 * everything else.
 */
export function parseStackFrames(stack: string | undefined): SentryFrame[] {
  if (!stack) return [];
  const frames: SentryFrame[] = [];
  for (const line of stack.split('\n').slice(1)) {
    const match =
      /^\s*at\s+(?:(.+?)\s+\()?(.+?):(\d+):(\d+)\)?\s*$/.exec(line) ??
      /^\s*at\s+(.+?):(\d+):(\d+)\s*$/.exec(line);
    if (!match) continue;
    const [, fn, file, lineno, colno] =
      match.length === 5 ? match : [match[0], undefined, match[1], match[2], match[3]];
    if (!file) continue;
    frames.push({
      filename: scrubString(file),
      ...(fn ? { function: scrubString(fn) } : {}),
      lineno: Number(lineno),
      colno: Number(colno),
      in_app: !file.includes('node_modules') && !file.startsWith('node:'),
    });
    if (frames.length >= 50) break;
  }
  return frames.reverse();
}

export interface SentryEventOptions {
  environment: string;
  release?: string;
  /** Logical service name tag (`api`, `worker`, …). */
  service: string;
  now?: () => number;
  eventId?: string;
}

/** Builds one Sentry event payload. Pure; the sentinel tests read this. */
export function buildSentryEvent(
  input:
    { kind: 'exception'; error: unknown } | { kind: 'message'; message: string; level: ErrorLevel },
  context: ErrorContext,
  options: SentryEventOptions,
): Record<string, unknown> {
  const now = options.now ?? Date.now;
  const eventId = (options.eventId ?? randomUUID()).replace(/-/g, '');
  const tags: Record<string, string> = {
    service: options.service,
    ...(context.code ? { error_code: context.code } : {}),
    ...(context.statusCode ? { status_code: String(context.statusCode) } : {}),
    ...(context.tags ?? {}),
  };
  const extra = scrubValue({
    ...(context.requestId ? { requestId: context.requestId } : {}),
    ...(context.extra ?? {}),
  }) as Record<string, unknown>;

  const event: Record<string, unknown> = {
    event_id: eventId,
    timestamp: now() / 1000,
    platform: 'node',
    level: input.kind === 'message' ? input.level : 'error',
    logger: 'etarkari-api',
    environment: options.environment,
    ...(options.release ? { release: options.release } : {}),
    tags: scrubValue(tags),
    ...(Object.keys(extra).length > 0 ? { extra } : {}),
    // No `user` object: who hit the error is the audit trail's and
    // the request log's business (joined by requestId), not a
    // third-party sink's.
    ...(context.method || context.path
      ? {
          request: {
            ...(context.method ? { method: context.method } : {}),
            // Path only — query strings carry signed capabilities.
            ...(context.path ? { url: scrubString(context.path.split('?')[0] ?? '') } : {}),
          },
        }
      : {}),
  };

  if (input.kind === 'message') {
    event.message = { formatted: scrubString(input.message) };
  } else {
    const values: Array<Record<string, unknown>> = [];
    let current: unknown = input.error;
    // Cause chain, innermost last per Sentry convention is the
    // reverse of the walk; three deep is plenty for diagnosis.
    for (let depth = 0; depth < 3 && current !== undefined && current !== null; depth += 1) {
      if (current instanceof Error) {
        const frames = parseStackFrames(current.stack);
        values.push({
          type: current.name || 'Error',
          value: scrubString(current.message),
          ...(frames.length > 0 ? { stacktrace: { frames } } : {}),
        });
        current = (current as { cause?: unknown }).cause;
      } else {
        values.push({ type: 'NonError', value: scrubString(String(current)) });
        break;
      }
    }
    event.exception = { values: values.reverse() };
  }
  return event;
}

/**
 * Serializes one event as an envelope body: header line, item
 * header line (with byte length), payload line. See the module
 * comment for the protocol reference.
 */
export function serializeEnvelope(
  event: Record<string, unknown>,
  dsn: string,
  sentAt: Date,
): string {
  const payload = JSON.stringify(event);
  const header = JSON.stringify({
    event_id: event.event_id,
    dsn,
    sent_at: sentAt.toISOString(),
    sdk: { name: 'etarkari-envelope', version: '1.0.0' },
  });
  const itemHeader = JSON.stringify({
    type: 'event',
    length: Buffer.byteLength(payload, 'utf8'),
    content_type: 'application/json',
  });
  return `${header}\n${itemHeader}\n${payload}\n`;
}

export interface SentryReporterOptions extends SentryEventOptions {
  dsn: ParsedSentryDsn;
  /** 0..1; 1 captures everything (the pilot default). */
  sampleRate?: number;
  /** Injectable for tests; production uses the global fetch. */
  fetchFn?: typeof fetch;
  /** Injectable for deterministic sampling tests. */
  random?: () => number;
  /** Per-send timeout; error reporting never holds a request hostage. */
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 5_000;

/**
 * The live adapter. Sends are fire-and-forget from the caller's
 * point of view (tracked for `flush`), failures are counted and
 * logged once per backoff window without the DSN or response body,
 * and a 429's `Retry-After` / `X-Sentry-Rate-Limits` is honoured by
 * dropping (not queueing) until it passes — an error flood must not
 * turn into a retry flood.
 */
export class SentryEnvelopeReporter implements ErrorReporter {
  readonly enabled = true;
  private readonly logger = new Logger('ErrorReporter');
  private readonly pending = new Set<Promise<void>>();
  private backoffUntilMs = 0;
  private dropped = 0;

  constructor(private readonly options: SentryReporterOptions) {}

  captureException(error: unknown, context: ErrorContext = {}): string | null {
    return this.capture(buildSentryEvent({ kind: 'exception', error }, context, this.options));
  }

  captureMessage(
    message: string,
    level: ErrorLevel = 'error',
    context: ErrorContext = {},
  ): string | null {
    return this.capture(
      buildSentryEvent({ kind: 'message', message, level }, context, this.options),
    );
  }

  private capture(event: Record<string, unknown>): string | null {
    const now = (this.options.now ?? Date.now)();
    if (now < this.backoffUntilMs) {
      this.dropped += 1;
      return null;
    }
    const sampleRate = this.options.sampleRate ?? 1;
    if (sampleRate < 1 && (this.options.random ?? Math.random)() >= sampleRate) {
      this.dropped += 1;
      return null;
    }
    const body = serializeEnvelope(event, this.options.dsn.dsn, new Date(now));
    const send = this.send(body).finally(() => {
      this.pending.delete(send);
    });
    this.pending.add(send);
    return String(event.event_id);
  }

  private async send(body: string): Promise<void> {
    const fetchFn = this.options.fetchFn ?? fetch;
    try {
      const response = await fetchFn(this.options.dsn.envelopeUrl, {
        method: 'POST',
        headers: {
          'content-type': 'application/x-sentry-envelope',
          'x-sentry-auth':
            `Sentry sentry_version=7, sentry_client=etarkari-envelope/1.0.0, ` +
            `sentry_key=${this.options.dsn.publicKey}`,
        },
        body,
        signal: AbortSignal.timeout(this.options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
        redirect: 'manual',
      });
      // Drain so the socket is reusable; the body is never logged
      // (it can echo project configuration).
      await response.text().catch(() => '');
      if (response.status === 429) {
        const retryAfter = parseRetryAfterSeconds(response.headers);
        const now = (this.options.now ?? Date.now)();
        this.backoffUntilMs = now + retryAfter * 1000;
        this.logger.warn(
          `Sentry ingest rate-limited this client; dropping events for ${retryAfter}s ` +
            `(dropped so far: ${this.dropped})`,
        );
      } else if (response.status >= 400) {
        this.logger.warn(
          `Sentry ingest refused an event (HTTP ${response.status}); ` +
            'check SENTRY_DSN project/key. The event was dropped.',
        );
      }
    } catch {
      // Transport failure: one line, no URL (the host is fine to
      // name but the error's cause chain can carry the full DSN).
      this.logger.warn('Sentry ingest unreachable; an error event was dropped.');
    }
  }

  async flush(timeoutMs = 2_000): Promise<boolean> {
    if (this.pending.size === 0) return true;
    let timer: NodeJS.Timeout | undefined;
    const bounded = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), timeoutMs);
      timer.unref?.();
    });
    const drained = Promise.allSettled([...this.pending]).then(() => true);
    const result = await Promise.race([drained, bounded]);
    if (timer) clearTimeout(timer);
    return result;
  }

  /** Events sampled out or dropped in backoff. For tests/ops reads. */
  get droppedCount(): number {
    return this.dropped;
  }
}

/** `Retry-After` seconds, else the first `X-Sentry-Rate-Limits` window, else 60. */
export function parseRetryAfterSeconds(headers: { get(name: string): string | null }): number {
  const retryAfter = Number(headers.get('retry-after'));
  if (Number.isFinite(retryAfter) && retryAfter > 0) return Math.min(retryAfter, 3600);
  const limits = headers.get('x-sentry-rate-limits');
  const first = limits ? Number(limits.split(':')[0]) : NaN;
  if (Number.isFinite(first) && first > 0) return Math.min(first, 3600);
  return 60;
}

/** The disabled reporter: no DSN, no sends, clean answers. */
export class NoopErrorReporter implements ErrorReporter {
  readonly enabled = false;
  captureException(): null {
    return null;
  }
  captureMessage(): null {
    return null;
  }
  async flush(): Promise<boolean> {
    return true;
  }
}
