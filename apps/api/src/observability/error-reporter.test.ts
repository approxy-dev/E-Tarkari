import { createServer, type Server } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import {
  NoopErrorReporter,
  SentryEnvelopeReporter,
  buildSentryEvent,
  parseSentryDsn,
  serializeEnvelope,
} from './error-reporter.js';

/**
 * The envelope adapter against a fake ingest server (T11.07): the
 * acceptance proof that an induced error arrives in Sentry shape
 * without secrets, runnable without a Sentry account. The fake
 * speaks just enough of the documented protocol to assert the
 * request the real ingest would receive.
 */

interface CapturedRequest {
  url: string;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

async function fakeIngest(
  respond: (req: CapturedRequest) => { status: number; headers?: Record<string, string> } = () => ({
    status: 200,
  }),
): Promise<{ server: Server; port: number; requests: CapturedRequest[] }> {
  const requests: CapturedRequest[] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const captured: CapturedRequest = {
        url: req.url ?? '',
        headers: req.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      };
      requests.push(captured);
      const { status, headers } = respond(captured);
      res.writeHead(status, headers ?? {});
      res.end('{}');
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('no port');
  return { server, port: address.port, requests };
}

let open: Server[] = [];
afterEach(async () => {
  await Promise.all(open.map((server) => new Promise((resolve) => server.close(resolve))));
  open = [];
});

function reporterFor(port: number, overrides = {}): SentryEnvelopeReporter {
  const dsn = parseSentryDsn(`http://testpublickey@127.0.0.1:${port}/42`);
  if (!dsn) throw new Error('test DSN did not parse');
  return new SentryEnvelopeReporter({
    dsn,
    environment: 'test',
    release: 'test-release-1',
    service: 'api',
    ...overrides,
  });
}

describe('parseSentryDsn', () => {
  it('derives the documented envelope endpoint', () => {
    const parsed = parseSentryDsn('https://abc123@o42.ingest.us.sentry.io/4501');
    expect(parsed?.publicKey).toBe('abc123');
    expect(parsed?.projectId).toBe('4501');
    expect(parsed?.envelopeUrl).toBe('https://o42.ingest.us.sentry.io/api/4501/envelope/');
  });

  it('rejects project URLs, missing keys and plaintext non-loopback', () => {
    expect(parseSentryDsn('https://sentry.io/organizations/acme/projects/api/')).toBeNull();
    expect(parseSentryDsn('https://o42.ingest.sentry.io/4501')).toBeNull();
    expect(parseSentryDsn('http://abc123@o42.ingest.sentry.io/4501')).toBeNull();
    expect(parseSentryDsn('not a url')).toBeNull();
    expect(parseSentryDsn('http://abc123@127.0.0.1:9000/1')).not.toBeNull();
  });
});

describe('SentryEnvelopeReporter against fake ingest', () => {
  it('delivers an induced error as an envelope, redacted, tagged', async () => {
    const ingest = await fakeIngest();
    open.push(ingest.server);
    const reporter = reporterFor(ingest.port);

    const induced = new Error(
      'induced failure: Bearer SENTINEL-access-token for +9779812345678 ' +
        'at https://bucket.example.invalid/kyc.pdf?signature=SENTINEL-signature',
    );
    const eventId = reporter.captureException(induced, {
      requestId: 'req-abc-123',
      method: 'POST',
      path: '/api/v1/orders?signature=SENTINEL-signature',
      statusCode: 500,
      code: 'INTERNAL_ERROR',
      extra: {
        password: 'SENTINEL-password-value',
        otp: 'SENTINEL-otp-code',
        accountRef: 'SENTINEL-account-ref',
        orderId: 'order-123',
      },
    });
    expect(eventId).toMatch(/^[0-9a-f]{32}$/);
    await expect(reporter.flush(2_000)).resolves.toBe(true);

    expect(ingest.requests).toHaveLength(1);
    const request = ingest.requests[0] as CapturedRequest;
    expect(request.url).toBe('/api/42/envelope/');
    expect(request.headers['content-type']).toBe('application/x-sentry-envelope');
    expect(request.headers['x-sentry-auth']).toContain('sentry_version=7');
    expect(request.headers['x-sentry-auth']).toContain('sentry_key=testpublickey');

    const [headerLine, itemLine, payloadLine] = request.body.split('\n');
    const header = JSON.parse(headerLine as string) as Record<string, unknown>;
    const item = JSON.parse(itemLine as string) as Record<string, unknown>;
    const event = JSON.parse(payloadLine as string) as {
      environment: string;
      release: string;
      tags: Record<string, string>;
      request: { method: string; url: string };
      extra: Record<string, unknown>;
      exception: {
        values: Array<{ type: string; stacktrace: { frames: unknown[] } }>;
      };
    };
    expect(header.event_id).toBe(eventId);
    expect(item.type).toBe('event');
    expect(item.length).toBe(Buffer.byteLength(payloadLine as string, 'utf8'));

    expect(event.environment).toBe('test');
    expect(event.release).toBe('test-release-1');
    expect(event.tags).toMatchObject({
      service: 'api',
      error_code: 'INTERNAL_ERROR',
      status_code: '500',
    });
    expect(event.request).toEqual({ method: 'POST', url: '/api/v1/orders' });
    expect(event.extra.requestId).toBe('req-abc-123');
    expect(event.extra.orderId).toBe('order-123');
    expect(event.exception.values[0].type).toBe('Error');
    expect(event.exception.values[0].stacktrace.frames.length).toBeGreaterThan(0);

    // The acceptance assertion: no sentinel anywhere in the bytes
    // that left the process (the DSN key in the auth header is the
    // ingest credential itself, asserted separately above).
    for (const sentinel of [
      'SENTINEL-access-token',
      'SENTINEL-signature',
      'SENTINEL-password-value',
      'SENTINEL-otp-code',
      'SENTINEL-account-ref',
      '+9779812345678',
    ]) {
      expect(request.body, `${sentinel} leaked to ingest`).not.toContain(sentinel);
    }
  });

  it('honours 429 backoff by dropping, then recovers', async () => {
    let calls = 0;
    const ingest = await fakeIngest(() => {
      calls += 1;
      return calls === 1 ? { status: 429, headers: { 'retry-after': '30' } } : { status: 200 };
    });
    open.push(ingest.server);
    let now = 1_700_000_000_000;
    const reporter = reporterFor(ingest.port, { now: () => now });

    expect(reporter.captureMessage('first')).not.toBeNull();
    await reporter.flush(2_000);
    // Inside the Retry-After window: dropped, not queued.
    expect(reporter.captureMessage('second')).toBeNull();
    expect(reporter.droppedCount).toBe(1);
    now += 31_000;
    expect(reporter.captureMessage('third')).not.toBeNull();
    await reporter.flush(2_000);
    expect(ingest.requests).toHaveLength(2);
  });

  it('samples out at the configured rate and never throws on transport failure', async () => {
    const sampled = reporterFor(9, { sampleRate: 0, random: () => 0.5 });
    expect(sampled.captureException(new Error('x'))).toBeNull();
    expect(sampled.droppedCount).toBe(1);

    // Port 9 (discard) on loopback: connection refused, swallowed.
    const refused = reporterFor(9, { timeoutMs: 500 });
    expect(refused.captureException(new Error('boom'))).not.toBeNull();
    await expect(refused.flush(2_000)).resolves.toBe(true);
  });
});

describe('disabled reporter and event building', () => {
  it('no-op reporter answers cleanly', async () => {
    const noop = new NoopErrorReporter();
    expect(noop.enabled).toBe(false);
    expect(noop.captureException(new Error('x'))).toBeNull();
    expect(noop.captureMessage('x')).toBeNull();
    await expect(noop.flush()).resolves.toBe(true);
  });

  it('serializes a well-formed envelope and walks the cause chain', () => {
    const cause = new Error('root cause password=SENTINEL-password-value');
    const error = new Error('wrapper', { cause });
    const event = buildSentryEvent(
      { kind: 'exception', error },
      {},
      { environment: 'test', service: 'api', eventId: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee' },
    );
    const body = serializeEnvelope(event, 'https://key@host.invalid/1', new Date());
    const lines = body.trimEnd().split('\n');
    expect(lines).toHaveLength(3);
    const payload = JSON.parse(lines[2] as string) as {
      event_id: string;
      exception: { values: Array<{ value: string }> };
    };
    expect(payload.event_id).toBe('aaaaaaaabbbbccccddddeeeeeeeeeeee');
    // Innermost cause first per Sentry convention.
    expect(payload.exception.values[0].value).toContain('root cause');
    expect(body).not.toContain('SENTINEL-password-value');
  });
});
