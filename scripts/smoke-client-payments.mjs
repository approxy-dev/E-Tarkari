#!/usr/bin/env node
/**
 * Client payment handoff smoke (T11.06): proves the web/mobile
 * online-payment contract end to end against a locally spawned API
 * with dummy merchant credentials and stub provider servers on
 * loopback — never real money, never real credentials.
 *
 *   node --env-file=/tmp/api.env scripts/smoke-client-payments.mjs
 *   pnpm smoke:client-payments
 *
 * The script starts stub eSewa/Khalti endpoints (the documented
 * shapes: eSewa status check, Khalti initiate/lookup), spawns the
 * built API (`apps/api/dist/main.js`) with both providers enabled
 * against the stubs, and drives the exact calls the clients make:
 *
 *   1. public config reports esewaEnabled/khaltiEnabled;
 *   2. wallet top-up by Khalti → fieldless redirect → browser
 *      return → lookup-verified paid → 302 landing → ledger credit;
 *   3. wallet top-up by eSewa → signed form fields (HMAC verified
 *      independently) → API handoff page renders the auto-submit
 *      form (the mobile Linking path) → signed success return →
 *      status-check paid → ledger credit;
 *   4. eSewa failure landing judges nothing, credits nothing;
 *   5. Khalti cancelled return fails the attempt, credits nothing;
 *   6. order placed by eSewa (seeded demo store) → initiation →
 *      signed return → order paymentStatus paid.
 *
 * It creates one throwaway customer (and one order) in the dev
 * database. It refuses NODE_ENV=production and requires
 * DEV_FIXED_OTP, so it cannot run against a real deployment by
 * accident. Response bodies are shape-checked, never printed with
 * tokens or signatures.
 */
import { spawn } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const apiPort = Number(process.env.SMOKE_PAYMENTS_PORT ?? 4106);
const baseUrl = `http://127.0.0.1:${apiPort}`;
const timeoutMs = Number(process.env.SMOKE_TIMEOUT_MS ?? 10_000);

// Dummy merchant values, local to this script. The eSewa product
// code is eSewa's documented UAT code; the secrets are invented
// here and only ever sign stub traffic on loopback.
const ESEWA_PRODUCT = 'EPAYTEST';
const ESEWA_SECRET = 'smoke-esewa-secret-not-real';
const KHALTI_SECRET = 'smoke-khalti-secret-not-real';

const results = [];
function record(status, name, detail = '') {
  results.push(status);
  process.stdout.write(
    `${status === 'pass' ? 'PASS' : status === 'fail' ? 'FAIL' : 'SKIP'}  ${name}${detail ? ` — ${detail}` : ''}\n`,
  );
}
async function check(name, run) {
  try {
    record('pass', name, (await run()) ?? '');
  } catch (error) {
    record('fail', name, error instanceof Error ? error.message : String(error));
  }
}
function expect(condition, message) {
  if (!condition) throw new Error(message);
}
function expectStatus(actual, expected, what) {
  expect(actual === expected, `${what}: expected HTTP ${expected}, got ${actual}`);
}

// ---- stub providers ---------------------------------------------------------------

/** pidx -> { amountPaisa, purchaseOrderId, status } */
const khaltiPayments = new Map();
/** transaction_uuid -> { status, totalAmount } */
const esewaPayments = new Map();

function readBody(request) {
  return new Promise((resolve) => {
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
  });
}

async function startStub() {
  const server = createServer(async (request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    const json = (status, body) => {
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(body));
    };
    try {
      if (request.method === 'POST' && url.pathname === '/api/v2/epayment/initiate/') {
        if (request.headers.authorization !== `Key ${KHALTI_SECRET}`) {
          return json(401, { detail: 'bad key' });
        }
        const body = JSON.parse(await readBody(request));
        const pidx = `pidx-${randomUUID()}`;
        khaltiPayments.set(pidx, {
          amountPaisa: body.amount,
          purchaseOrderId: body.purchase_order_id,
          status: 'Completed',
        });
        return json(200, {
          pidx,
          payment_url: `http://127.0.0.1:${server.address().port}/pay?pidx=${pidx}`,
          expires_at: new Date(Date.now() + 3_600_000).toISOString(),
          expires_in: 3600,
        });
      }
      if (request.method === 'POST' && url.pathname === '/api/v2/epayment/lookup/') {
        if (request.headers.authorization !== `Key ${KHALTI_SECRET}`) {
          return json(401, { detail: 'bad key' });
        }
        const body = JSON.parse(await readBody(request));
        const payment = khaltiPayments.get(body.pidx);
        if (!payment) return json(400, { pidx: body.pidx, status: 'Expired', total_amount: 0 });
        const cancelled = payment.status === 'User canceled';
        return json(cancelled ? 400 : 200, {
          pidx: body.pidx,
          total_amount: payment.amountPaisa,
          status: payment.status,
          transaction_id: cancelled ? null : `txn-${body.pidx}`,
          fee: 0,
          refunded: false,
        });
      }
      if (request.method === 'GET' && url.pathname === '/api/epay/transaction/status/') {
        const uuid = url.searchParams.get('transaction_uuid');
        const payment = esewaPayments.get(uuid) ?? {
          status: 'COMPLETE',
          totalAmount: url.searchParams.get('total_amount'),
        };
        return json(200, {
          product_code: url.searchParams.get('product_code'),
          transaction_uuid: uuid,
          total_amount: Number(payment.totalAmount),
          status: payment.status,
          ref_id: `ref-${uuid}`,
        });
      }
      return json(404, { detail: 'stub: no such route' });
    } catch {
      return json(500, { detail: 'stub error' });
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, origin: `http://127.0.0.1:${server.address().port}` };
}

// ---- API child ----------------------------------------------------------------------

async function startApi(stubOrigin) {
  const env = {
    ...process.env,
    NODE_ENV: 'development',
    PORT: String(apiPort),
    RUN_JOBS: 'false',
    REDIS_KEY_PREFIX: `etarkari-smoke-payments-${randomUUID().slice(0, 8)}:`,
    ESEWA_ENABLED: 'true',
    ESEWA_MERCHANT_ID: ESEWA_PRODUCT,
    ESEWA_SECRET_KEY: ESEWA_SECRET,
    ESEWA_FORM_URL: `${stubOrigin}/api/epay/main/v2/form`,
    ESEWA_STATUS_URL: `${stubOrigin}/api/epay/transaction/status/`,
    ESEWA_CALLBACK_URL: `${baseUrl}/api/v1/webhooks/payments/esewa/return`,
    KHALTI_ENABLED: 'true',
    KHALTI_SECRET_KEY: KHALTI_SECRET,
    KHALTI_BASE_URL: `${stubOrigin}/api/v2`,
    KHALTI_CALLBACK_URL: `${baseUrl}/api/v1/webhooks/payments/khalti/return`,
    KHALTI_WEBSITE_URL: 'http://127.0.0.1:3000',
    PAYMENT_RETURN_REDIRECT_URL: 'http://127.0.0.1:3000/en/payments/return',
  };
  const child = spawn('node', [path.join(root, 'apps/api/dist/main.js')], {
    cwd: root,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', (chunk) => {
    output += chunk;
  });
  child.stderr.on('data', (chunk) => {
    output += chunk;
  });
  const deadline = Date.now() + 60_000;
  for (;;) {
    if (child.exitCode !== null) {
      throw new Error(`API exited during boot:\n${output.slice(-2000)}`);
    }
    try {
      const response = await fetch(`${baseUrl}/health`, {
        signal: AbortSignal.timeout(2000),
      });
      if (response.ok) return child;
    } catch {
      // Not up yet.
    }
    if (Date.now() > deadline) {
      child.kill('SIGKILL');
      throw new Error(`API did not become healthy:\n${output.slice(-2000)}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

// ---- HTTP helpers -------------------------------------------------------------------

async function request(pathname, { method = 'GET', token, body, headers = {}, redirect } = {}) {
  const response = await fetch(`${baseUrl}${pathname}`, {
    method,
    redirect: redirect ?? 'follow',
    signal: AbortSignal.timeout(timeoutMs),
    headers: {
      accept: 'application/json',
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  let json;
  try {
    json = text === '' ? undefined : JSON.parse(text);
  } catch {
    json = undefined;
  }
  return { status: response.status, json, text, headers: response.headers };
}

function esewaSignature(fields, names) {
  const message = names.map((name) => `${name}=${fields[name]}`).join(',');
  return createHmac('sha256', ESEWA_SECRET).update(message).digest('base64');
}

/** The signed success payload eSewa redirects with (`?data=<base64>`). */
function esewaSuccessData(paymentId, totalAmount) {
  const payload = {
    transaction_code: `code-${paymentId}`,
    status: 'COMPLETE',
    total_amount: totalAmount,
    transaction_uuid: paymentId,
    product_code: ESEWA_PRODUCT,
    signed_field_names: 'transaction_code,status,total_amount,transaction_uuid,product_code',
  };
  payload.signature = esewaSignature(payload, payload.signed_field_names.split(','));
  return Buffer.from(JSON.stringify(payload)).toString('base64');
}

async function main() {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('refusing to run with NODE_ENV=production');
  }
  const otp = process.env.DEV_FIXED_OTP;
  if (!otp) throw new Error('DEV_FIXED_OTP must be set (source the dev env file first)');
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL must be set');

  const stub = await startStub();
  let api;
  try {
    api = await startApi(stub.origin);
    const phone = `+97798${String(Date.now()).slice(-8)}`;
    let token;

    await check('GET /app/config reports both providers enabled', async () => {
      const { status, json } = await request('/api/v1/app/config');
      expectStatus(status, 200, 'app config');
      expect(json.esewaEnabled === true, 'esewaEnabled is not true');
      expect(json.khaltiEnabled === true, 'khaltiEnabled is not true');
      expect(json.maintenance === false, 'maintenance is on — placement would refuse');
      return `cod=${json.codEnabled}`;
    });

    await check('throwaway customer signs up (fixed dev OTP)', async () => {
      const asked = await request('/api/v1/auth/otp/request', {
        method: 'POST',
        body: { phone, purpose: 'signup' },
      });
      expectStatus(asked.status, 200, 'otp request');
      const verified = await request('/api/v1/auth/otp/verify', {
        method: 'POST',
        body: { phone, purpose: 'signup', code: otp, fullName: 'Smoke Payer', role: 'customer' },
      });
      expectStatus(verified.status, 200, 'otp verify');
      token = verified.json.accessToken;
      expect(typeof token === 'string', 'no access token');
      return 'signed in';
    });
    if (!token) return;

    const topup = (method, amount) =>
      request('/api/v1/me/wallet/topup', {
        method: 'POST',
        token,
        headers: { 'idempotency-key': `smoke-${randomUUID()}` },
        body: { amount, method },
      });
    const wallet = async () => {
      const { status, json } = await request('/api/v1/me/wallet?limit=20', { token });
      expectStatus(status, 200, 'wallet read');
      return json;
    };

    await check(
      'Khalti top-up: redirect handoff, return judges paid, wallet credited',
      async () => {
        const initiated = await topup('khalti', '500.00');
        expectStatus(initiated.status, 201, 'khalti topup initiation');
        const redirect = initiated.json.redirect;
        expect(redirect && redirect.fields === null, 'khalti handoff is not fieldless');
        const pidx = new URL(redirect.url).searchParams.get('pidx');
        expect(pidx, 'payment_url carries no pidx');
        const returned = await request(
          `/api/v1/webhooks/payments/khalti/return?pidx=${encodeURIComponent(pidx)}` +
            `&purchase_order_id=${initiated.json.id}&status=Completed`,
          { redirect: 'manual' },
        );
        expectStatus(returned.status, 302, 'khalti return');
        const landing = new URL(returned.headers.get('location'));
        expect(landing.pathname === '/en/payments/return', 'landing is not the return page');
        expect(landing.searchParams.get('outcome') === 'paid', 'landing outcome is not paid');
        expect(
          landing.searchParams.get('paymentId') === initiated.json.id,
          'landing paymentId mismatch',
        );
        const after = await wallet();
        expect(after.balance === '500.00', `balance is ${after.balance}, expected 500.00`);
        expect(
          after.ledger.items.some(
            (entry) => entry.reason === 'topup' && entry.paymentId === initiated.json.id,
          ),
          'ledger has no topup credit for the payment',
        );
        return 'balance 500.00';
      },
    );

    await check('eSewa top-up: signed form, handoff page, return judges paid', async () => {
      const initiated = await topup('esewa', '300.00');
      expectStatus(initiated.status, 201, 'esewa topup initiation');
      const fields = initiated.json.redirect?.fields;
      expect(fields, 'esewa handoff carries no form fields');
      expect(fields.transaction_uuid === initiated.json.id, 'transaction_uuid is not the payment');
      expect(fields.total_amount === '300.00', 'total_amount mismatch');
      const expected = esewaSignature(fields, ['total_amount', 'transaction_uuid', 'product_code']);
      expect(fields.signature === expected, 'form signature does not verify independently');

      const handoff = await request(
        `/api/v1/webhooks/payments/esewa/handoff?paymentId=${initiated.json.id}` +
          `&signature=${encodeURIComponent(fields.signature)}`,
      );
      expectStatus(handoff.status, 200, 'esewa handoff page');
      expect(handoff.text.includes('method="post"'), 'handoff page has no POST form');
      expect(
        handoff.text.includes(`name="transaction_uuid" value="${initiated.json.id}"`),
        'handoff form lacks the transaction_uuid field',
      );
      expect(
        (handoff.headers.get('cache-control') ?? '').includes('no-store'),
        'handoff page is cacheable',
      );
      const forged = await request(
        `/api/v1/webhooks/payments/esewa/handoff?paymentId=${initiated.json.id}&signature=forged`,
      );
      expectStatus(forged.status, 401, 'forged handoff signature');

      esewaPayments.set(initiated.json.id, { status: 'COMPLETE', totalAmount: '300.00' });
      const data = esewaSuccessData(initiated.json.id, '300.00');
      const returned = await request(
        `/api/v1/webhooks/payments/esewa/return?data=${encodeURIComponent(data)}`,
        { redirect: 'manual' },
      );
      expectStatus(returned.status, 302, 'esewa return');
      const landing = new URL(returned.headers.get('location'));
      expect(landing.searchParams.get('outcome') === 'paid', 'landing outcome is not paid');
      const after = await wallet();
      expect(after.balance === '800.00', `balance is ${after.balance}, expected 800.00`);
      return 'balance 800.00';
    });

    await check('eSewa failure landing judges nothing and credits nothing', async () => {
      const initiated = await topup('esewa', '100.00');
      expectStatus(initiated.status, 201, 'esewa topup initiation');
      const returned = await request('/api/v1/webhooks/payments/esewa/return/failure', {
        redirect: 'manual',
      });
      expectStatus(returned.status, 302, 'esewa failure return');
      const landing = new URL(returned.headers.get('location'));
      expect(landing.searchParams.get('outcome') === 'failed', 'landing outcome is not failed');
      const after = await wallet();
      expect(after.balance === '800.00', `balance moved to ${after.balance}`);
      return 'balance unchanged';
    });

    await check('Khalti cancelled return fails the attempt, credits nothing', async () => {
      const initiated = await topup('khalti', '100.00');
      expectStatus(initiated.status, 201, 'khalti topup initiation');
      const pidx = new URL(initiated.json.redirect.url).searchParams.get('pidx');
      khaltiPayments.get(pidx).status = 'User canceled';
      const returned = await request(
        `/api/v1/webhooks/payments/khalti/return?pidx=${encodeURIComponent(pidx)}` +
          `&purchase_order_id=${initiated.json.id}&status=User%20canceled`,
        { redirect: 'manual' },
      );
      expectStatus(returned.status, 302, 'khalti cancelled return');
      const landing = new URL(returned.headers.get('location'));
      expect(landing.searchParams.get('outcome') === 'failed', 'landing outcome is not failed');
      const after = await wallet();
      expect(after.balance === '800.00', `balance moved to ${after.balance}`);
      return 'balance unchanged';
    });

    await check('order by eSewa: placement, initiation, return, paid', async () => {
      // The seeded demo ids are not versioned UUIDs, so cart
      // writes against the seeded store 422 on format_uuid
      // (phase8-notes §5.4 — browsable, not orderable). Clone a
      // real-UUID fixture store (same pin/tiers/tomato) through
      // the owner connection, as earlier phase smokes did; it
      // remains in the dev DB as a fixture.
      expect(process.env.MIGRATION_DATABASE_URL, 'MIGRATION_DATABASE_URL must be set');
      const require = createRequire(path.join(root, 'apps/api/package.json'));
      const pg = require('pg');
      const owner = new pg.Client({ connectionString: process.env.MIGRATION_DATABASE_URL });
      await owner.connect();
      let storeId;
      let variantId;
      try {
        const seeded = await owner.query(
          `SELECT owner_id FROM stores WHERE slug = 'fresh-tarkari-dhangadhi'`,
        );
        expect(seeded.rows[0], 'demo store not seeded');
        const category = await owner.query(`SELECT id FROM categories WHERE slug = 'tomato-chili'`);
        storeId = randomUUID();
        const productId = randomUUID();
        variantId = randomUUID();
        await owner.query(
          `INSERT INTO stores (id, owner_id, name_en, name_ne, slug, phone, address_text,
             district, municipality, ward_no, location, status, is_open, commission_rate,
             free_delivery_above, max_delivery_distance_m)
           VALUES ($1, $2, 'Smoke Fixture Store', 'स्मोक पसल', $3, '+9779800000002',
             'Main Road, Dhangadhi', 'Kailali', 'Dhangadhi Sub-Metropolitan City', 1,
             ST_SetSRID(ST_MakePoint(80.5890, 28.6870), 4326)::geography,
             'approved', true, 10.00, 1000, 5000)`,
          [storeId, seeded.rows[0].owner_id, `smoke-payments-${randomUUID().slice(0, 8)}`],
        );
        await owner.query(
          `INSERT INTO delivery_fee_tiers (store_id, up_to_distance_m, fee)
           VALUES ($1, 2000, 30), ($1, 5000, 60)`,
          [storeId],
        );
        await owner.query(
          `INSERT INTO products (id, store_id, category_id, name_en, name_ne,
             search_keywords, base_unit, is_organic, origin, shelf_life_days,
             is_refundable, is_returnable, return_window_hours)
           VALUES ($1, $2, $3, 'Tomato', 'गोलभेडा', 'golbheda tomato', 'kg',
             false, 'Kailali', 5, true, false, 24)`,
          [productId, storeId, category.rows[0]?.id ?? null],
        );
        await owner.query(
          `INSERT INTO product_variants (id, product_id, name_en, name_ne, unit,
             base_qty, price, allow_fractional, qty_step, min_order_qty, max_order_qty)
           VALUES ($1, $2, 'Per kg', 'प्रति केजी', 'kg', 1, 100, true, 0.25, 0.25, 10)`,
          [variantId, productId],
        );
        await owner.query(
          `INSERT INTO inventory_movements (product_id, reason, qty_change, note)
           VALUES ($1, 'restock', 100, 'smoke fixture opening stock')`,
          [productId],
        );
      } finally {
        await owner.end();
      }
      const quantity = '1.000';
      const address = await request('/api/v1/me/addresses', {
        method: 'POST',
        token,
        body: {
          addressText: 'Main Road, Dhangadhi',
          latitude: 28.687,
          longitude: 80.589,
          isDefault: true,
        },
      });
      expectStatus(address.status, 201, 'address create');
      const cart = await request('/api/v1/me/cart/items', {
        method: 'POST',
        token,
        body: { storeId, variantId, quantity },
      });
      expect(
        cart.status === 200 || cart.status === 201,
        `cart add: HTTP ${cart.status} ${cart.json?.code ?? ''}`,
      );
      const cartId = cart.json.cart?.id ?? cart.json.id;
      expect(cartId, 'cart response carries no cart id');
      const placed = await request('/api/v1/me/orders', {
        method: 'POST',
        token,
        headers: { 'idempotency-key': `smoke-${randomUUID()}` },
        body: { storeId, cartId, addressId: address.json.id, paymentMethod: 'esewa' },
      });
      expectStatus(placed.status, 201, 'order placement');
      expect(placed.json.paymentStatus !== 'paid', 'order is paid before initiation');
      const initiated = await request(`/api/v1/me/orders/${placed.json.id}/payments`, {
        method: 'POST',
        token,
        headers: { 'idempotency-key': `smoke-${randomUUID()}` },
        body: { method: 'esewa' },
      });
      expect(initiated.status === 200 || initiated.status === 201, 'order payment initiation');
      const fields = initiated.json.redirect?.fields;
      expect(fields?.transaction_uuid === initiated.json.id, 'form names another payment');
      expect(
        fields.total_amount === placed.json.total,
        `form total ${fields.total_amount} != order total ${placed.json.total}`,
      );
      esewaPayments.set(initiated.json.id, {
        status: 'COMPLETE',
        totalAmount: placed.json.total,
      });
      const data = esewaSuccessData(initiated.json.id, placed.json.total);
      const returned = await request(
        `/api/v1/webhooks/payments/esewa/return?data=${encodeURIComponent(data)}`,
        { redirect: 'manual' },
      );
      expectStatus(returned.status, 302, 'order payment return');
      const order = await request(`/api/v1/me/orders/${placed.json.id}`, { token });
      expectStatus(order.status, 200, 'order read');
      expect(order.json.paymentStatus === 'paid', `paymentStatus is ${order.json.paymentStatus}`);
      const payments = await request(`/api/v1/me/orders/${placed.json.id}/payments`, { token });
      expect(
        payments.json.items.some((item) => item.id === initiated.json.id && item.status === 'paid'),
        'payments list does not show the attempt paid',
      );
      return `order total ${placed.json.total} paid`;
    });
  } finally {
    if (api && api.exitCode === null) {
      api.kill('SIGTERM');
      await Promise.race([
        new Promise((resolve) => api.once('exit', resolve)),
        new Promise((resolve) => setTimeout(resolve, 5000)),
      ]);
      if (api.exitCode === null) api.kill('SIGKILL');
    }
    stub.server.close();
  }

  const failed = results.filter((status) => status === 'fail').length;
  process.stdout.write(`\n${results.length - failed}/${results.length} checks passed\n`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
