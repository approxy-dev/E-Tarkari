import { createServer, type Server } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import {
  AlertDispatcher,
  DEFAULT_ALERT_THRESHOLDS,
  evaluateSignals,
  type AlertSignals,
} from './alerts.js';

/**
 * Alert rules + dispatcher (T11.07): threshold judgement is pure;
 * delivery is proven against a fake webhook — the acceptance
 * shape "seed drift → alert fires exactly once per cooldown".
 */

function healthySignals(overrides: Partial<AlertSignals> = {}): AlertSignals {
  return {
    driftedProducts: 0,
    stalePendingRefunds: 0,
    oldestStaleRefundAgeSeconds: null,
    lowStockProducts: 0,
    staleReadyOrders: 0,
    queueDepths: { refundsPending: 2, returnsRequested: 0 },
    readiness: { database: true, redis: true },
    jobFailures: [],
    smsAttempts1h: 0,
    smsProviderFailures1h: 0,
    ...overrides,
  };
}

describe('evaluateSignals', () => {
  it('healthy signals fire nothing', () => {
    expect(evaluateSignals(healthySignals(), DEFAULT_ALERT_THRESHOLDS)).toEqual([]);
  });

  it('drift, stale refunds and stale-ready are critical at any non-zero count', () => {
    const alerts = evaluateSignals(
      healthySignals({
        driftedProducts: 3,
        stalePendingRefunds: 2,
        oldestStaleRefundAgeSeconds: 72 * 3600,
        staleReadyOrders: 1,
      }),
      DEFAULT_ALERT_THRESHOLDS,
    );
    expect(alerts.map((a) => [a.key, a.severity])).toEqual([
      ['inventory_drift', 'critical'],
      ['refunds_pending_stale', 'critical'],
      ['stale_ready_orders', 'critical'],
    ]);
    expect(alerts[1]?.detail).toContain('oldest 72h');
  });

  it('low stock and queue depth respect their thresholds', () => {
    const below = evaluateSignals(
      healthySignals({ lowStockProducts: 9, queueDepths: { refundsPending: 49 } }),
      DEFAULT_ALERT_THRESHOLDS,
    );
    expect(below).toEqual([]);
    const at = evaluateSignals(
      healthySignals({ lowStockProducts: 10, queueDepths: { refundsPending: 50 } }),
      DEFAULT_ALERT_THRESHOLDS,
    );
    expect(at.map((a) => a.key)).toEqual(['low_stock', 'queue_depth:refundsPending']);
    expect(at.every((a) => a.severity === 'warning')).toBe(true);
  });

  it('SMS provider failure rate alerts critical; blips and low rates do not', () => {
    // Sparrow outage shape: every OTP failing, silent to users.
    const outage = evaluateSignals(
      healthySignals({ smsAttempts1h: 6, smsProviderFailures1h: 6 }),
      DEFAULT_ALERT_THRESHOLDS,
    );
    expect(outage.map((a) => [a.key, a.severity])).toEqual([['sms_provider_failures', 'critical']]);
    // Below the count floor.
    expect(
      evaluateSignals(
        healthySignals({ smsAttempts1h: 4, smsProviderFailures1h: 4 }),
        DEFAULT_ALERT_THRESHOLDS,
      ),
    ).toEqual([]);
    // Enough failures but a low rate (bad numbers in healthy traffic).
    expect(
      evaluateSignals(
        healthySignals({ smsAttempts1h: 100, smsProviderFailures1h: 6 }),
        DEFAULT_ALERT_THRESHOLDS,
      ),
    ).toEqual([]);
  });

  it('readiness and job failures alert; unconfigured Redis does not', () => {
    const alerts = evaluateSignals(
      healthySignals({
        readiness: { database: false, redis: null },
        jobFailures: [
          { job: 'drift-check', failedAt: '2026-12-14T00:00:00.000Z', message: 'conn refused' },
        ],
      }),
      DEFAULT_ALERT_THRESHOLDS,
    );
    expect(alerts.map((a) => a.key)).toEqual(['readiness_database', 'job_failure:drift-check']);
  });
});

interface WebhookBody {
  version: number;
  event: string;
  text: string;
  alert: { key: string; severity: string; value: number; threshold: number };
}

interface CapturedWebhook {
  headers: Record<string, string | string[] | undefined>;
  body: WebhookBody;
}

async function fakeWebhook(status = 200): Promise<{
  server: Server;
  url: string;
  requests: CapturedWebhook[];
}> {
  const requests: CapturedWebhook[] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      requests.push({
        headers: req.headers,
        body: JSON.parse(Buffer.concat(chunks).toString('utf8')) as WebhookBody,
      });
      res.writeHead(status);
      res.end('{}');
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('no port');
  return { server, url: `http://127.0.0.1:${address.port}/hook`, requests };
}

let open: Server[] = [];
afterEach(async () => {
  await Promise.all(open.map((server) => new Promise((resolve) => server.close(resolve))));
  open = [];
});

describe('AlertDispatcher against a fake webhook', () => {
  it('drift alert fires exactly once per cooldown, then resolves', async () => {
    const webhook = await fakeWebhook();
    open.push(webhook.server);
    let now = 1_700_000_000_000;
    const dispatcher = new AlertDispatcher({
      webhookUrl: webhook.url,
      webhookToken: 'SENTINEL-webhook-token',
      environment: 'test',
      cooldownMs: 60 * 60_000,
      now: () => now,
    });
    const drift = evaluateSignals(healthySignals({ driftedProducts: 2 }), DEFAULT_ALERT_THRESHOLDS);

    // Three evaluations inside the cooldown: one delivery.
    const first = await dispatcher.dispatch(drift);
    now += 5 * 60_000;
    const second = await dispatcher.dispatch(drift);
    now += 5 * 60_000;
    const third = await dispatcher.dispatch(drift);
    expect(first).toEqual([{ key: 'inventory_drift', event: 'firing', delivery: 'webhook' }]);
    expect(second[0]?.delivery).toBe('suppressed-cooldown');
    expect(third[0]?.delivery).toBe('suppressed-cooldown');
    expect(webhook.requests).toHaveLength(1);

    const delivered = webhook.requests[0] as CapturedWebhook;
    expect(delivered.headers.authorization).toBe('Bearer SENTINEL-webhook-token');
    expect(delivered.headers['x-etarkari-alert-key']).toBe('inventory_drift');
    expect(delivered.body.version).toBe(1);
    expect(delivered.body.event).toBe('firing');
    expect(delivered.body.alert).toMatchObject({
      key: 'inventory_drift',
      severity: 'critical',
      value: 2,
      threshold: 1,
    });
    expect(delivered.body.text).toContain('[critical] Inventory drift detected');
    // The token travels in the header only, never the body.
    expect(JSON.stringify(delivered.body)).not.toContain('SENTINEL-webhook-token');

    // Past the cooldown a standing alert re-fires once.
    now += 61 * 60_000;
    await dispatcher.dispatch(drift);
    expect(webhook.requests).toHaveLength(2);

    // Clearing sends one resolved event; clearing again sends none.
    const resolved = await dispatcher.dispatch([]);
    expect(resolved).toEqual([{ key: 'inventory_drift', event: 'resolved', delivery: 'webhook' }]);
    expect(webhook.requests).toHaveLength(3);
    expect(webhook.requests[2]?.body.event).toBe('resolved');
    await dispatcher.dispatch([]);
    expect(webhook.requests).toHaveLength(3);

    const snapshot = dispatcher.snapshot();
    expect(snapshot.webhookConfigured).toBe(true);
    expect(snapshot.active).toEqual([]);
    expect(JSON.stringify(snapshot)).not.toContain('SENTINEL');
  });

  it('without a webhook, delivery is the log fallback and still deduped', async () => {
    const dispatcher = new AlertDispatcher({
      environment: 'test',
      cooldownMs: 60_000,
      now: () => 1_700_000_000_000,
    });
    const drift = evaluateSignals(healthySignals({ driftedProducts: 1 }), DEFAULT_ALERT_THRESHOLDS);
    expect((await dispatcher.dispatch(drift))[0]?.delivery).toBe('log');
    expect((await dispatcher.dispatch(drift))[0]?.delivery).toBe('suppressed-cooldown');
    expect(dispatcher.snapshot().webhookConfigured).toBe(false);
  });

  it('a refusing webhook falls back to the log and retries next cycle', async () => {
    const webhook = await fakeWebhook(500);
    open.push(webhook.server);
    const dispatcher = new AlertDispatcher({
      webhookUrl: webhook.url,
      environment: 'test',
      cooldownMs: 60 * 60_000,
      now: () => 1_700_000_000_000,
    });
    const drift = evaluateSignals(healthySignals({ driftedProducts: 1 }), DEFAULT_ALERT_THRESHOLDS);
    expect((await dispatcher.dispatch(drift))[0]?.delivery).toBe('webhook-failed-logged');
    // Not marked fired: the next evaluation tries the webhook again
    // instead of suppressing into silence.
    expect((await dispatcher.dispatch(drift))[0]?.delivery).toBe('webhook-failed-logged');
    expect(webhook.requests).toHaveLength(2);
  });
});
