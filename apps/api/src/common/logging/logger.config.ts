import type { IncomingMessage, ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';
import type { Params } from 'nestjs-pino';

/**
 * Fields whose values must never reach a log line.
 *
 * `*` matches one level, so the paths are listed explicitly rather than
 * relying on a deep wildcard: pino's `redact` does not support `**`, and a
 * pattern that silently matches nothing is worse than no pattern at all.
 */
const REDACT_PATHS = [
  // Credentials travelling in headers.
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-api-key"]',
  'req.headers["x-csrf-token"]',
  // A referer can carry a signed download URL (T6.02) or another
  // capability link the browser followed; the path alone is kept
  // by the request serializer below, headers get no such surgery.
  'req.headers.referer',
  'req.headers.referrer',
  'res.headers["set-cookie"]',

  // Request bodies. These arrive on the auth routes and are the highest-risk
  // values in the system.
  'req.body.phone',
  // Login accepts an email or a phone; either one identifies a person.
  'req.body.identifier',
  'req.body.recipientPhone',
  'req.body.password',
  'req.body.currentPassword',
  'req.body.newPassword',
  'req.body.code',
  'req.body.otp',
  'req.body.totp',
  'req.body.recoveryCode',
  'req.body.refreshToken',
  'req.body.accessToken',
  // A push token can send notifications to a person's device; T2.16.
  'req.body.pushToken',
  'req.body.secretBase32',
  // Rider KYC identity numbers (T6.01): secrets, like passwords.
  'req.body.citizenshipNumber',
  'req.body.licenseNumber',
  'req.body.vehicleNumber',
  // A payout account reference (T6.08): financial PII, stored
  // encrypted, answered masked — never a log line.
  'req.body.accountRef',
  // Precise coordinates (T6.03): a rider's live pin, home pin or
  // delivery pin is location history, and logs are kept longer
  // than the history table's retention. The history table is the
  // record; a log line never carries a pin.
  'req.body.latitude',
  'req.body.longitude',

  // Nested shapes: pino serializes a value under the key it was logged with, so
  // these cover `{ user: { password } }` and similar.
  '*.password',
  '*.currentPassword',
  '*.newPassword',
  '*.code',
  '*.otp',
  '*.totp',
  '*.recoveryCode',
  '*.refreshToken',
  '*.accessToken',
  '*.pushToken',
  '*.secret',
  '*.secretBase32',
  '*.token',

  // PII that must not sit in logs: identity documents and the raw phone.
  '*.nid',
  '*.citizenshipNo',
  '*.citizenshipNumber',
  '*.accountRef',
  '*.licenseNumber',
  '*.vehicleNumber',
  '*.latitude',
  '*.longitude',
  '*.phone',
  // The rider current-order answer (T6.06) carries the customer
  // phone (masked until pickup, full after); a service logging
  // that shape must not put the full number in a log line.
  '*.customerPhone',
  '*.recipientPhone',
  // Signed private-document URLs are bearer capabilities (T6.02):
  // a service logging a response shape must not mint a log line
  // that can fetch a KYC document for five minutes.
  // Presigned upload URLs (T11.04) are the same shape in the
  // other direction: whoever holds one may PUT bytes under
  // the grant's key until it expires.
  '*.signedUrl',
  '*.uploadUrl',
  '*.signature',

  // Observability sink credentials (T11.07): a DSN public key and
  // an alert-webhook URL/token are write capabilities for their
  // bridges; a config object logged whole must not hand them out.
  '*.dsn',
  '*.sentryDsn',
  '*.webhookUrl',
  '*.alertWebhookUrl',
  '*.alertWebhookToken',
  '*.authorization',
  'req.headers["x-sentry-auth"]',
];

/**
 * The request as it may appear in a log line: id, method, path,
 * headers, remote address — with the query string stripped from
 * the URL. Query strings carry capabilities and personal data in
 * this API (signed download signatures, T6.02; search terms;
 * cursors), and pino's default serializer logs `req.url`
 * verbatim, so redaction paths alone cannot keep a signed URL
 * out of the log. The path is the diagnostically useful part;
 * parameters are the caller's business. Exported for the test.
 */
export function serializeRequestForLog(req: {
  id?: unknown;
  method?: string;
  url?: string;
  headers?: Record<string, unknown>;
  remoteAddress?: string;
  remotePort?: number;
  socket?: { remoteAddress?: string; remotePort?: number };
}): Record<string, unknown> {
  const url = typeof req.url === 'string' ? req.url.split('?')[0] : req.url;
  return {
    id: req.id,
    method: req.method,
    url,
    headers: req.headers,
    remoteAddress: req.remoteAddress ?? req.socket?.remoteAddress,
    remotePort: req.remotePort ?? req.socket?.remotePort,
  };
}

/**
 * pino log configuration. Redaction is mandatory (Playbook 2.2 #2): tokens,
 * cookies, authorization headers and phone numbers never reach the logs.
 *
 * Built from validated config rather than `process.env`, so the log level and
 * the pretty-printing decision come from the same place as every other setting
 * and cannot drift from the schema.
 */
export function buildLoggerConfig(options: {
  level: string;
  pretty: boolean;
  /** Environment tag on every line (T11.07 log shipping). */
  environment?: string;
  /** Release tag on every line, when the deploy names one. */
  release?: string;
}): Params {
  return {
    pinoHttp: {
      serializers: { req: serializeRequestForLog },
      level: options.level,
      // One JSON object per line on stdout is the shipping contract
      // (docs/runbooks/observability.md): the platform collector
      // reads stdout, no log files exist in the container. `base`
      // stamps the fields a collector filters on — service, env,
      // release — beside pino's level/time/msg and the request id
      // from customProps. Hostname is omitted: in a container it is
      // a random id that only adds cardinality.
      base: {
        pid: process.pid,
        service: 'etarkari-api',
        ...(options.environment ? { env: options.environment } : {}),
        ...(options.release ? { release: options.release } : {}),
      },
      genReqId: (req: IncomingMessage, res: ServerResponse) => {
        // An inbound id is honoured only if it is safe to echo into a header
        // and into every log line; anything else is replaced.
        const existing = req.headers['x-request-id'];
        const id =
          typeof existing === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(existing)
            ? existing
            : randomUUID();
        res.setHeader('x-request-id', id);
        return id;
      },
      redact: {
        paths: REDACT_PATHS,
        censor: '[redacted]',
        remove: false,
      },
      customProps: (req: IncomingMessage) => ({
        requestId: (req as IncomingMessage & { id?: string }).id,
      }),
      // Pretty output is a developer convenience and must never be used where
      // logs are collected: it is not one JSON object per line there.
      transport: options.pretty
        ? { target: 'pino-pretty', options: { singleLine: true, colorize: true } }
        : undefined,
      autoLogging: {
        ignore: (req: IncomingMessage) => req.url === '/health' || req.url === '/ready',
      },
    },
  };
}

/** Exported for the redaction test, so the test and the runtime cannot drift. */
export const redactPaths = REDACT_PATHS;
