import express from 'express';
import type { Server } from 'node:http';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { clientIp } from './ip.js';

/**
 * `TRUST_PROXY_HOPS` is the only switch for whether `X-Forwarded-For` is
 * believed, and the consequence is not subtle: with trust enabled and no proxy
 * in front, a caller rotates the header and never meets a per-IP limit.
 *
 * These tests exercise Express's own resolution (`req.ip`) rather than the util,
 * because the util deliberately does not read the header itself — the decision
 * belongs to the one `app.set('trust proxy', …)` call.
 */

let server: Server | undefined;

afterEach(async () => {
  if (server) {
    await new Promise<void>((resolve) => server?.close(() => resolve()));
    server = undefined;
  }
});

/** A one-route app that reports the IP the limiter would key on. */
async function bootApp(trustProxy: number | false): Promise<express.Express> {
  const app = express();
  if (trustProxy !== false) app.set('trust proxy', trustProxy);
  app.get('/ip', (req, res) => {
    res.json({ ip: clientIp(req) });
  });

  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => resolve());
  });
  return app;
}

describe('clientIp under TRUST_PROXY_HOPS', () => {
  it('ignores X-Forwarded-For when trust proxy is off', async () => {
    // The default (TRUST_PROXY_HOPS=0). A spoofed header must not change the key,
    // or every per-IP limit is one looped header away from being useless.
    const app = await bootApp(false);
    const response = await request(app).get('/ip').set('X-Forwarded-For', '1.2.3.4');
    expect(response.body.ip).toBe('127.0.0.1');
  });

  it('uses the last hop when exactly one proxy is trusted', async () => {
    // With one hop, Express takes the rightmost entry: the one the trusted proxy
    // appended. A client-prepended address to its left is ignored.
    const app = await bootApp(1);
    const response = await request(app).get('/ip').set('X-Forwarded-For', '9.9.9.9, 203.0.113.7');
    expect(response.body.ip).toBe('203.0.113.7');
  });

  it('cannot be spoofed by prepending an address the proxy did not send', async () => {
    // The attack: the client sends its own X-Forwarded-For, the real proxy
    // appends the actual source. Only the appended value is trusted, so rotating
    // the client part gains nothing.
    const app = await bootApp(1);
    const first = await request(app).get('/ip').set('X-Forwarded-For', '1.1.1.1, 203.0.113.7');
    const second = await request(app).get('/ip').set('X-Forwarded-For', '2.2.2.2, 203.0.113.7');

    expect(first.body.ip).toBe('203.0.113.7');
    expect(second.body.ip).toBe(first.body.ip);
  });

  it('normalizes the mapped form of the reported address', async () => {
    const app = await bootApp(false);
    const response = await request(app).get('/ip');
    // Either form must produce one key, never two.
    expect(response.body.ip).toBe('127.0.0.1');
  });
});
