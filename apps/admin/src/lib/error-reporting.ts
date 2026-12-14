/**
 * Client error reporting (T11.07): the browser/app counterpart of
 * the API's Sentry envelope adapter
 * (`apps/api/src/observability/error-reporter.ts`).
 *
 * Credential-gated by NEXT_PUBLIC_SENTRY_DSN (build-time public
 * env): unset, this is a no-op and the error boundary behaves
 * exactly as before. Set, a boundary crash POSTs one Sentry
 * envelope (documented ingest protocol:
 * https://develop.sentry.dev/sdk/envelopes/) with the error type,
 * scrubbed message and stack frames, environment/release tags and
 * the page path (query string stripped — signed links live there).
 * No user identity, no tokens, no form data: the scrub below is
 * the client half of ADR 0009, and the sentinel test beside this
 * file is its contract.
 *
 * Fire-and-forget and never throws: reporting must not break the
 * recovery screen it reports from. `keepalive` lets the send
 * survive the navigation a retry click triggers.
 */

const REDACTED = '[redacted]';

/** Scrubs the secret shapes a client error can carry. */
export function scrubClientString(input: string): string {
  let out = input;
  out = out.replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, `$1 ${REDACTED}`);
  out = out.replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, REDACTED);
  out = out.replace(/(https?:\/\/)[^/@\s:]+(?::[^/@\s]*)?@/gi, `$1${REDACTED}@`);
  out = out.replace(
    /([?&](?:signature|x-amz-signature|x-amz-credential|token|access_token|refresh_token|api_key|secret|password|otp|code|auth|key)=)[^&\s"']+/gi,
    `$1${REDACTED}`,
  );
  out = out.replace(
    /\b(password|otp|totp|refreshToken|accessToken|pushToken|api[_-]?key|secret|account[_-]?ref|token)\s*[:=]\s*("[^"]*"|'[^']*'|[^\s,;}\]]+)/gi,
    `$1=${REDACTED}`,
  );
  out = out.replace(/\+?977[\s-]?9\d{9}\b/g, REDACTED);
  out = out.replace(/\b9[678]\d{8}\b/g, REDACTED);
  return out;
}

interface ParsedDsn {
  publicKey: string;
  envelopeUrl: string;
  dsn: string;
}

/** `https://<public-key>@<host>/<project-id>` → envelope endpoint, or null. */
export function parseClientDsn(raw: string | undefined): ParsedDsn | null {
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  const loopback = ['localhost', '127.0.0.1', '::1'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) return null;
  const publicKey = decodeURIComponent(url.username);
  const segments = url.pathname.split('/').filter(Boolean);
  const projectId = segments[segments.length - 1];
  if (!publicKey || !projectId || !/^\d+$/.test(projectId)) return null;
  const prefix = segments.slice(0, -1).join('/');
  return {
    publicKey,
    envelopeUrl: `${url.origin}${prefix ? `/${prefix}` : ''}/api/${projectId}/envelope/`,
    dsn: raw,
  };
}

function stackFrames(stack: string | undefined): Array<Record<string, unknown>> {
  if (!stack) return [];
  const frames: Array<Record<string, unknown>> = [];
  for (const line of stack.split('\n').slice(1)) {
    const match = /^\s*at\s+(?:(.+?)\s+\()?(.+?):(\d+):(\d+)\)?\s*$/.exec(line);
    if (!match) continue;
    frames.push({
      filename: scrubClientString(match[2] ?? ''),
      ...(match[1] ? { function: scrubClientString(match[1]) } : {}),
      lineno: Number(match[3]),
      colno: Number(match[4]),
      in_app: !(match[2] ?? '').includes('node_modules'),
    });
    if (frames.length >= 50) break;
  }
  return frames.reverse();
}

export interface ClientErrorReportOptions {
  /** Override for tests; defaults to the build-time public env. */
  dsn?: string;
  environment?: string;
  release?: string;
  fetchFn?: typeof fetch;
  /** Page/screen path; query string is stripped before sending. */
  path?: string;
}

/**
 * Reports one boundary error. Returns true when a send was
 * attempted, false when reporting is disabled/misconfigured.
 */
export function reportClientError(
  error: unknown,
  source: string,
  options: ClientErrorReportOptions = {},
): boolean {
  const parsed = parseClientDsn(options.dsn ?? process.env.NEXT_PUBLIC_SENTRY_DSN);
  if (!parsed) return false;
  try {
    const eventId = Math.random().toString(16).slice(2).padEnd(32, '0').slice(0, 32);
    const err = error instanceof Error ? error : new Error(String(error));
    const frames = stackFrames(err.stack);
    const path =
      options.path ?? (typeof window === 'undefined' ? undefined : window.location.pathname);
    const event: Record<string, unknown> = {
      event_id: eventId,
      timestamp: Date.now() / 1000,
      platform: 'javascript',
      level: 'error',
      logger: 'etarkari-admin',
      environment:
        options.environment ?? process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT ?? 'production',
      ...((options.release ?? process.env.NEXT_PUBLIC_SENTRY_RELEASE)
        ? { release: options.release ?? process.env.NEXT_PUBLIC_SENTRY_RELEASE }
        : {}),
      tags: { service: 'admin', source },
      ...(path ? { request: { url: scrubClientString(path.split('?')[0] ?? '') } } : {}),
      exception: {
        values: [
          {
            type: err.name || 'Error',
            value: scrubClientString(err.message),
            ...(frames.length > 0 ? { stacktrace: { frames } } : {}),
          },
        ],
      },
    };
    const payload = JSON.stringify(event);
    const body =
      `${JSON.stringify({ event_id: eventId, dsn: parsed.dsn, sent_at: new Date().toISOString(), sdk: { name: 'etarkari-envelope', version: '1.0.0' } })}\n` +
      `${JSON.stringify({ type: 'event', length: new TextEncoder().encode(payload).length, content_type: 'application/json' })}\n` +
      `${payload}\n`;
    const fetchFn = options.fetchFn ?? fetch;
    void fetchFn(parsed.envelopeUrl, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-sentry-envelope',
        'x-sentry-auth': `Sentry sentry_version=7, sentry_client=etarkari-envelope/1.0.0, sentry_key=${parsed.publicKey}`,
      },
      body,
      keepalive: true,
    }).catch(() => undefined);
    return true;
  } catch {
    return false;
  }
}
