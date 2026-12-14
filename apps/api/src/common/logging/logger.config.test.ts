import { Writable } from 'node:stream';
import pino from 'pino';
import { describe, expect, it } from 'vitest';
import { buildLoggerConfig, redactPaths, serializeRequestForLog } from './logger.config.js';

/**
 * These tests run a real pino instance with the real redaction configuration and
 * inspect what it emits. Asserting on the configuration object instead would
 * pass even if a path were misspelled, because a pattern that matches nothing
 * is indistinguishable from a pattern that works until something is logged.
 */

/** Collects everything the logger writes so a test can inspect it. */
function captureStream(): { stream: Writable; text: () => string } {
  let buffer = '';
  const stream = new Writable({
    write(chunk, _encoding, callback) {
      buffer += chunk.toString();
      callback();
    },
  });
  return { stream, text: () => buffer };
}

function makeLogger() {
  const captured = captureStream();
  // Take the redaction rules from the production config, so the test and the
  // application cannot drift apart.
  const config = buildLoggerConfig({ level: 'info', pretty: false });
  const logger = pino(
    {
      level: 'info',
      redact: config.pinoHttp.redact,
    },
    captured.stream,
  );
  return { logger, text: captured.text };
}

describe('log redaction', () => {
  it('removes an authorization header and a cookie', () => {
    const { logger, text } = makeLogger();

    logger.info(
      {
        req: {
          method: 'POST',
          url: '/api/v1/auth/login',
          headers: {
            authorization: 'Bearer SENTINEL-access-token-value',
            cookie: 'et_rt=SENTINEL-refresh-cookie-value',
            'x-api-key': 'SENTINEL-api-key-value',
            'content-type': 'application/json',
          },
        },
      },
      'request',
    );

    const output = text();
    expect(output).not.toContain('SENTINEL-access-token-value');
    expect(output).not.toContain('SENTINEL-refresh-cookie-value');
    expect(output).not.toContain('SENTINEL-api-key-value');
    // The useful, non-secret parts must survive, or the log is worthless.
    expect(output).toContain('/api/v1/auth/login');
    expect(output).toContain('application/json');
  });

  it('removes passwords, OTP codes and tokens from a request body', () => {
    const { logger, text } = makeLogger();

    logger.info(
      {
        req: {
          url: '/api/v1/auth/otp/verify',
          body: {
            phone: '+9779812345678',
            password: 'SENTINEL-password-value',
            code: 'SENTINEL-otp-code',
            refreshToken: 'SENTINEL-refresh-token',
            accessToken: 'SENTINEL-access-token',
            pushToken: 'SENTINEL-push-token',
            totp: 'SENTINEL-totp',
            recoveryCode: 'SENTINEL-recovery-code',
            fullName: 'Sita Sharma',
          },
        },
      },
      'request',
    );

    const output = text();
    for (const secret of [
      'SENTINEL-password-value',
      'SENTINEL-otp-code',
      'SENTINEL-refresh-token',
      'SENTINEL-access-token',
      'SENTINEL-push-token',
      'SENTINEL-totp',
      'SENTINEL-recovery-code',
      '+9779812345678',
    ]) {
      expect(output, `${secret} leaked into the log`).not.toContain(secret);
    }
    expect(output).toContain('Sita Sharma');
  });

  it('removes secrets nested one level down, where services usually log them', () => {
    const { logger, text } = makeLogger();

    // A service logging its own inputs is the realistic leak: it is not the
    // request body, so the `req.body.*` paths do not apply.
    logger.info(
      {
        user: { id: 'u1', password: 'SENTINEL-nested-password' },
        session: { refreshToken: 'SENTINEL-nested-refresh' },
        device: { pushToken: 'SENTINEL-nested-push' },
        result: { token: 'SENTINEL-nested-token' },
      },
      'service call',
    );

    const output = text();
    expect(output).not.toContain('SENTINEL-nested-password');
    expect(output).not.toContain('SENTINEL-nested-refresh');
    expect(output).not.toContain('SENTINEL-nested-token');
    expect(output).not.toContain('SENTINEL-nested-push');
  });

  it('redacts set-cookie on the response', () => {
    const { logger, text } = makeLogger();

    logger.info(
      { res: { statusCode: 200, headers: { 'set-cookie': 'et_at=SENTINEL-session-cookie' } } },
      'response',
    );

    expect(text()).not.toContain('SENTINEL-session-cookie');
  });

  it('strips query strings (signed URLs) from the logged request', () => {
    // The signed-download capability lives in the query string
    // (T6.02); pino's default serializer would log it verbatim.
    const serialized = serializeRequestForLog({
      id: 'req-1',
      method: 'GET',
      url: '/api/v1/uploads/signed/rider_document/abc.pdf?expires=1&actor=u1&signature=SENTINEL-signature',
      headers: { referer: 'https://console.example.invalid/x?signature=SENTINEL-signature' },
      socket: { remoteAddress: '198.51.100.1', remotePort: 443 },
    });
    expect(serialized.url).toBe('/api/v1/uploads/signed/rider_document/abc.pdf');
    expect(JSON.stringify(serialized)).not.toContain('expires=');
    // And through the real logger, redaction still covers the
    // referer header and any signedUrl a service might log.
    const { logger, text } = makeLogger();
    logger.info(
      {
        req: {
          url: '/api/v1/uploads/signed/rider_document/abc.pdf',
          headers: { referer: 'https://x.invalid/?signature=SENTINEL-signature' },
        },
        document: { signedUrl: '/api/v1/uploads/signed/x?signature=SENTINEL-signature' },
        grant: {
          uploadUrl:
            'https://bucket.example.invalid/rider_document/x.pdf?X-Amz-Signature=SENTINEL-signature',
        },
      },
      'request',
    );
    expect(text()).not.toContain('SENTINEL-signature');
  });

  it('removes precise coordinates from bodies and nested shapes (T6.03)', () => {
    const { logger, text } = makeLogger();
    logger.info(
      {
        req: { body: { latitude: 28.687123, longitude: 80.589456 } },
        rider: { latitude: 28.687123, longitude: 80.589456 },
      },
      'location ping',
    );
    expect(text()).not.toContain('28.687123');
    expect(text()).not.toContain('80.589456');
  });

  it('covers the fields the auth endpoints actually receive', () => {
    // Guards against someone adding a field to a DTO and forgetting the logger.
    const required = [
      'req.headers.authorization',
      'req.headers.cookie',
      'req.body.password',
      'req.body.code',
      'req.body.refreshToken',
      'req.body.accessToken',
      'req.body.pushToken',
      'req.body.newPassword',
      'req.body.currentPassword',
      'req.body.totp',
      'req.body.recoveryCode',
      'req.body.accountRef',
    ];
    for (const path of required) {
      expect(redactPaths, `${path} is not redacted`).toContain(path);
    }
  });
});

describe('buildLoggerConfig', () => {
  it('pretty-prints only when asked, which is development only', () => {
    expect(buildLoggerConfig({ level: 'info', pretty: true }).pinoHttp.transport).toBeDefined();
    expect(buildLoggerConfig({ level: 'info', pretty: false }).pinoHttp.transport).toBeUndefined();
  });

  it('ignores health checks so they do not drown the log', () => {
    const autoLogging = buildLoggerConfig({ level: 'info', pretty: false }).pinoHttp
      .autoLogging as { ignore: (req: { url?: string }) => boolean };
    expect(autoLogging.ignore({ url: '/health' })).toBe(true);
    expect(autoLogging.ignore({ url: '/ready' })).toBe(true);
    expect(autoLogging.ignore({ url: '/api/v1/orders' })).toBe(false);
  });
});

describe('structured log shipping shape (T11.07)', () => {
  it('emits one JSON object per line with service/env/release and request id', () => {
    const captured = captureStream();
    const config = buildLoggerConfig({
      level: 'info',
      pretty: false,
      environment: 'production',
      release: 'v1.2.3',
    });
    const logger = pino(
      {
        level: 'info',
        redact: config.pinoHttp.redact,
        base: config.pinoHttp.base,
      },
      captured.stream,
    );
    logger.info({ requestId: 'req-123' }, 'job drift-check finished rows=0');
    const lines = captured.text().trimEnd().split('\n');
    expect(lines).toHaveLength(1);
    const line = JSON.parse(lines[0] as string) as Record<string, unknown>;
    expect(line.level).toBe(30);
    expect(typeof line.time).toBe('number');
    expect(line.service).toBe('etarkari-api');
    expect(line.env).toBe('production');
    expect(line.release).toBe('v1.2.3');
    expect(line.requestId).toBe('req-123');
    expect(line.msg).toContain('drift-check');
    // No pretty transport in the shipping shape: stdout JSON is the contract.
    expect(config.pinoHttp.transport).toBeUndefined();
  });

  it('redacts observability sink credentials logged in a config shape', () => {
    const { logger, text } = makeLogger();
    logger.info(
      {
        config: {
          sentryDsn: 'https://SENTINEL-dsn-key@o42.ingest.example.invalid/4501',
          alertWebhookUrl: 'https://bridge.example.invalid/hook/SENTINEL-webhook-token',
          alertWebhookToken: 'SENTINEL-webhook-token',
          authorization: 'Bearer SENTINEL-access-token',
        },
        req: { headers: { 'x-sentry-auth': 'Sentry sentry_key=SENTINEL-dsn-key' } },
      },
      'boot config',
    );
    const output = text();
    for (const sentinel of [
      'SENTINEL-dsn-key',
      'SENTINEL-webhook-token',
      'SENTINEL-access-token',
    ]) {
      expect(output, `${sentinel} leaked into the log`).not.toContain(sentinel);
    }
  });
});
