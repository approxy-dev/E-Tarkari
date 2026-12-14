/**
 * Sentry DSN parsing/validation (T11.07), kept dependency-free so
 * the env schema can validate `SENTRY_DSN` at boot without pulling
 * the reporter (and Nest) into config. The envelope adapter in
 * `error-reporter.ts` consumes the parsed shape.
 */

/** A parsed Sentry DSN: `https://<public-key>@<host>[:port]/<project-id>`. */
export interface ParsedSentryDsn {
  publicKey: string;
  projectId: string;
  /** `<origin>/api/<project-id>/envelope/` — the documented ingest URL. */
  envelopeUrl: string;
  /** The DSN as configured (envelope header field; never logged). */
  dsn: string;
}

/**
 * Parses and validates a DSN, or returns null. The env schema uses
 * this so a malformed DSN (a pasted project URL, a missing key)
 * refuses the boot naming `SENTRY_DSN` instead of silently dropping
 * every event in production. Loopback http is allowed so the fake
 * ingest proof (and a local GlitchTip) needs no certificate; any
 * other host must be https — events carry stack traces.
 */
export function parseSentryDsn(raw: string): ParsedSentryDsn | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  const loopback = ['localhost', '127.0.0.1', '::1'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) return null;
  const publicKey = decodeURIComponent(url.username);
  if (!publicKey) return null;
  // Path is `/<project-id>` (self-hosted may prefix a path segment
  // before it; the project id is the last segment and must be digits).
  const segments = url.pathname.split('/').filter(Boolean);
  const projectId = segments[segments.length - 1];
  if (!projectId || !/^\d+$/.test(projectId)) return null;
  const prefix = segments.slice(0, -1).join('/');
  const envelopeUrl = `${url.origin}${prefix ? `/${prefix}` : ''}/api/${projectId}/envelope/`;
  return { publicKey, projectId, envelopeUrl, dsn: raw };
}
