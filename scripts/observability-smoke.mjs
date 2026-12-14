#!/usr/bin/env node
/**
 * Observability smoke (T11.07): the credential-free acceptance
 * proof, runnable by the owner before/after creating the real
 * Sentry project and alert bridge (docs/runbooks/observability.md):
 *
 *   1. an induced error carrying sentinel secrets is captured
 *      through the real envelope reporter (`apps/api/dist`) to a
 *      fake Sentry ingest — asserting the documented envelope
 *      shape, auth header, tags, and that no sentinel left;
 *   2. a seeded drift signal is judged by the real alert rules and
 *      delivered to a fake webhook exactly once per cooldown,
 *      then resolved when the signal clears;
 *   3. with no DSN/webhook the same code disables cleanly.
 *
 * Usage: pnpm --filter @etarkari/api build && pnpm smoke:observability
 * No credentials, no network beyond loopback.
 */
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'apps/api/dist/observability');
if (!existsSync(path.join(dist, 'error-reporter.js'))) {
  console.error('FAIL  apps/api/dist missing — run `pnpm --filter @etarkari/api build` first');
  process.exit(1);
}

const { SentryEnvelopeReporter, NoopErrorReporter, parseSentryDsn } = await import(
  path.join(dist, 'error-reporter.js')
);
const { AlertDispatcher, evaluateSignals, DEFAULT_ALERT_THRESHOLDS } = await import(
  path.join(dist, 'alerts.js')
);

let failures = 0;
function check(name, condition, detail = '') {
  if (condition) {
    console.log(`PASS  ${name}`);
  } else {
    failures += 1;
    console.log(`FAIL  ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

function fakeServer() {
  const requests = [];
  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      requests.push({
        url: req.url,
        headers: req.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{}');
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port, requests }));
  });
}

const ingest = await fakeServer();
const webhook = await fakeServer();

try {
  // 1. Induced error → fake Sentry ingest, redacted.
  const dsn = parseSentryDsn(`http://smokepublickey@127.0.0.1:${ingest.port}/42`);
  const reporter = new SentryEnvelopeReporter({
    dsn,
    environment: 'smoke',
    release: 'observability-smoke',
    service: 'api',
  });
  const induced = new Error(
    'induced smoke failure: Bearer SENTINEL-access-token, otp=SENTINEL-otp-code, ' +
      'phone +9779812345678, doc https://bucket.example.invalid/kyc.pdf?signature=SENTINEL-signature',
  );
  const eventId = reporter.captureException(induced, {
    requestId: 'smoke-request-1',
    method: 'POST',
    path: '/api/v1/orders?signature=SENTINEL-signature',
    statusCode: 500,
    code: 'INTERNAL_ERROR',
    extra: {
      password: 'SENTINEL-password-value',
      accountRef: 'SENTINEL-account-ref',
      orderId: 'order-smoke-1',
    },
  });
  check('induced error captured with an event id', /^[0-9a-f]{32}$/.test(eventId ?? ''));
  check('reporter flush landed the event', await reporter.flush(2_000));
  check('exactly one envelope reached ingest', ingest.requests.length === 1);
  const envelope = ingest.requests[0];
  check('envelope POSTed to the documented endpoint', envelope?.url === '/api/42/envelope/');
  check(
    'X-Sentry-Auth carries version + public key',
    String(envelope?.headers['x-sentry-auth']).includes('sentry_version=7') &&
      String(envelope?.headers['x-sentry-auth']).includes('sentry_key=smokepublickey'),
  );
  const [headerLine, itemLine, payloadLine] = (envelope?.body ?? '').split('\n');
  const event = JSON.parse(payloadLine);
  check(
    'envelope header/item/event ids agree',
    JSON.parse(headerLine).event_id === eventId && JSON.parse(itemLine).type === 'event',
  );
  check(
    'event carries environment/release/service/code tags',
    event.environment === 'smoke' &&
      event.release === 'observability-smoke' &&
      event.tags.service === 'api' &&
      event.tags.error_code === 'INTERNAL_ERROR',
  );
  check('request path kept, query stripped', event.request.url === '/api/v1/orders');
  for (const sentinel of [
    'SENTINEL-access-token',
    'SENTINEL-otp-code',
    'SENTINEL-signature',
    'SENTINEL-password-value',
    'SENTINEL-account-ref',
    '+9779812345678',
  ]) {
    check(`no ${sentinel} in the envelope bytes`, !envelope.body.includes(sentinel));
  }

  // 2. Seeded drift → fake webhook, exactly once per cooldown.
  let now = Date.now();
  const dispatcher = new AlertDispatcher({
    webhookUrl: `http://127.0.0.1:${webhook.port}/hook`,
    webhookToken: 'smoke-webhook-token',
    environment: 'smoke',
    cooldownMs: 60 * 60_000,
    now: () => now,
  });
  const signals = {
    driftedProducts: 2,
    stalePendingRefunds: 0,
    oldestStaleRefundAgeSeconds: null,
    lowStockProducts: 0,
    staleReadyOrders: 0,
    queueDepths: {},
    readiness: { database: true, redis: true },
    jobFailures: [],
  };
  const driftAlerts = evaluateSignals(signals, DEFAULT_ALERT_THRESHOLDS);
  check('drift signal judges to one critical alert', driftAlerts.length === 1);
  await dispatcher.dispatch(driftAlerts);
  now += 5 * 60_000;
  await dispatcher.dispatch(driftAlerts);
  now += 5 * 60_000;
  const third = await dispatcher.dispatch(driftAlerts);
  check(
    'drift alert delivered exactly once inside the cooldown',
    webhook.requests.length === 1 && third[0]?.delivery === 'suppressed-cooldown',
  );
  const delivered = JSON.parse(webhook.requests[0].body);
  check(
    'webhook payload is the documented v1 shape',
    delivered.version === 1 &&
      delivered.event === 'firing' &&
      delivered.alert.key === 'inventory_drift' &&
      delivered.text.includes('[critical] Inventory drift detected'),
  );
  check(
    'webhook token in header only',
    webhook.requests[0].headers.authorization === 'Bearer smoke-webhook-token' &&
      !webhook.requests[0].body.includes('smoke-webhook-token'),
  );
  await dispatcher.dispatch([]);
  check(
    'clearing the signal sends one resolved event',
    webhook.requests.length === 2 && JSON.parse(webhook.requests[1].body).event === 'resolved',
  );

  // 3. Disabled cleanly without credentials.
  const noop = new NoopErrorReporter();
  check(
    'no-DSN reporter is disabled and silent',
    noop.enabled === false && noop.captureException(new Error('x')) === null,
  );
} finally {
  ingest.server.close();
  webhook.server.close();
}

console.log(
  failures === 0
    ? '\nObservability smoke: ALL PASS'
    : `\nObservability smoke: ${failures} FAILURE(S)`,
);
process.exit(failures === 0 ? 0 : 1);
