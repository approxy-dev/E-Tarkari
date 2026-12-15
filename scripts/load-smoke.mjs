#!/usr/bin/env node
/**
 * Load smoke (T11.10): concurrent placements, stock/wallet races and
 * dispatch contention against a running API + its PostgreSQL, with
 * invariants asserted, not just latencies printed.
 *
 *   LOAD_JWT_ACCESS_SECRET=<same secret the API booted with> \
 *     pnpm smoke:load
 *
 * What it does, in order (counts are env-tunable, defaults sized for
 * a pilot rehearsal on one small host, not a benchmark):
 *   1. LOAD_CUSTOMERS (50) distinct customers each build a cart, then
 *      all place a COD order in parallel. Every order's money must
 *      satisfy total = subtotal - discount + deliveryFee
 *      - deliveryDiscount + tax + packaging exactly (paisa), the DB
 *      sum of totals must equal the sum of response totals, and the
 *      reserved stock must equal the quantity sold.
 *   2. Stock race: LOAD_SCARCE_BUYERS (12) parallel placements for
 *      LOAD_SCARCE_STOCK (5) units. Exactly 5 win, the rest are
 *      OUT_OF_STOCK, reserved never exceeds on-hand (no oversell).
 *   3. Wallet race: one customer whose balance covers exactly 3
 *      orders fires LOAD_WALLET_RACERS (10) parallel wallet
 *      placements. Winners = floor(balance / order total), final
 *      balance = balance - winners * total, never negative, ledger
 *      debits sum to the same figure.
 *   4. Claim race: LOAD_CLAIM_ORDERS (5) ready orders with no offers
 *      (riders were offline at ready time), LOAD_RIDERS (20) riders
 *      claim in parallel. Exactly one winner per order (201), every
 *      loser 409 ASSIGNMENT_NOT_AVAILABLE, one accepted assignment
 *      per order in the DB.
 *   5. Dispatch offers: a fresh rider set is online before an order
 *      goes ready, so offers are created; offered riders read their
 *      assignments in parallel and accept in parallel — exactly one
 *      accept wins.
 * Each phase reports n, error rate and p50/p95/max latency. Exit 0
 * only when every invariant held.
 *
 * Fixtures are created directly in PostgreSQL (psql, app role) and
 * access tokens are minted with LOAD_JWT_ACCESS_SECRET, because OTP
 * sign-up for 70 actors would measure the OTP rate limiter, not
 * order placement. That makes this a rehearsal tool for a
 * development/staging database you own — it refuses
 * NODE_ENV=production and refuses a non-loopback API unless
 * LOAD_ALLOW_REMOTE=1 is set deliberately. Fixture rows are tagged
 * `load<token>`; on exit riders go offline, open offers are
 * cancelled, the store is closed/soft-deleted and fixture users are
 * soft-deleted. Orders/assignments/audit rows remain (they are
 * append-only evidence); run it against a scratch or staging DB,
 * never the pilot production DB.
 *
 * Simulated clients each send a distinct X-Forwarded-For, which the
 * API only honours when started with TRUST_PROXY_HOPS>=1 (the
 * rehearsal shape: a proxy that overwrites the header). Without it
 * every request shares one source IP and the global 120/min limit
 * correctly answers 429 — the script then fails loudly and says so,
 * because that ceiling is itself a launch fact: one NAT address
 * (a campus, an office) gets 120 requests/minute in total.
 *
 * Database connection mirrors scripts/db.mjs: PGHOST/PGPORT,
 * PGDATABASE (or LOAD_DATABASE), DB_APP_USER/DB_APP_PASSWORD.
 * The fixture pin is Pokhara, away from the Kathmandu demo riders,
 * so dispatch candidates are only this run's riders.
 */
import { spawnSync } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';

const baseUrl = (process.env.LOAD_API_BASE_URL ?? 'http://127.0.0.1:4000').replace(/\/+$/, '');
const secret = process.env.LOAD_JWT_ACCESS_SECRET;
const issuer = process.env.LOAD_JWT_ISSUER ?? 'etarkari-api';
const audience = process.env.LOAD_JWT_AUDIENCE ?? 'etarkari-clients';
const counts = {
  customers: intEnv('LOAD_CUSTOMERS', 50),
  riders: intEnv('LOAD_RIDERS', 20),
  claimOrders: intEnv('LOAD_CLAIM_ORDERS', 5),
  scarceStock: intEnv('LOAD_SCARCE_STOCK', 5),
  scarceBuyers: intEnv('LOAD_SCARCE_BUYERS', 12),
  walletRacers: intEnv('LOAD_WALLET_RACERS', 10),
};
const PIN = { lng: 83.9856, lat: 28.2096 }; // Pokhara — isolation, see header.
const PRICE = 100; // NPR per kg, main product
const FEE = 50; // delivery tier fee at the fixture pin
const token = `load${randomUUID().replace(/-/g, '').slice(0, 10)}`;

function intEnv(name, fallback) {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isInteger(value) || value < 1) throw new Error(`${name} must be a positive integer`);
  return value;
}

function fail(message) {
  process.stderr.write(`load-smoke: ${message}\n`);
  process.exit(1);
}

if (process.env.NODE_ENV === 'production') fail('refusing to run with NODE_ENV=production');
if (!secret) fail('LOAD_JWT_ACCESS_SECRET must be set (the secret the API booted with)');
const host = new URL(baseUrl).hostname;
if (!['127.0.0.1', 'localhost', '::1'].includes(host) && process.env.LOAD_ALLOW_REMOTE !== '1') {
  fail(`refusing non-loopback API ${host} without LOAD_ALLOW_REMOTE=1 (staging only, never prod)`);
}

// --- psql fixture access (values are script-generated; q() escapes) ---
const pg = {
  host: process.env.PGHOST ?? '127.0.0.1',
  port: process.env.PGPORT ?? '5432',
  database: process.env.LOAD_DATABASE ?? process.env.PGDATABASE ?? 'etarkari',
  user: process.env.DB_APP_USER ?? 'app_backend',
  password: process.env.DB_APP_PASSWORD ?? 'app_backend_dev_pw',
};
function sql(text) {
  const result = spawnSync(
    process.env.PSQL_BIN || 'psql',
    [
      '-X',
      '-v',
      'ON_ERROR_STOP=1',
      '-t',
      '-A',
      '-F',
      '|',
      '-h',
      pg.host,
      '-p',
      pg.port,
      '-U',
      pg.user,
      '-d',
      pg.database,
      '-c',
      text,
    ],
    {
      encoding: 'utf8',
      env: { ...process.env, PGPASSWORD: pg.password, PGCLIENTENCODING: 'UTF8' },
    },
  );
  if (result.status !== 0) fail(`psql failed: ${(result.stderr || '').trim().split('\n')[0]}`);
  return result.stdout
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((line) => line.split('|'));
}
const q = (value) => `'${String(value).replace(/'/g, "''")}'`;
const one = (text) => sql(text)[0]?.[0];
const phone = () => `+97798${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;

// --- JWT minting (HS256, same claims TokenService signs) ---
function mint(userId, role) {
  const now = Math.floor(Date.now() / 1000);
  const enc = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  const head = enc({ alg: 'HS256', typ: 'JWT' });
  const body = enc({
    sub: userId,
    role,
    sid: randomUUID(),
    jti: randomUUID(),
    iss: issuer,
    aud: audience,
    iat: now,
    exp: now + 3600,
  });
  const sig = createHmac('sha256', secret).update(`${head}.${body}`).digest('base64url');
  return `${head}.${body}.${sig}`;
}

// --- HTTP with timing; one simulated client IP per actor ---
let ipCounter = 0;
async function call(method, path, { auth, body, headers = {}, ip } = {}) {
  const started = performance.now();
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    signal: AbortSignal.timeout(30_000),
    headers: {
      accept: 'application/json',
      'x-forwarded-for': ip ?? `198.51.100.${(ipCounter++ % 250) + 1}`,
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(auth ? { authorization: `Bearer ${auth}` } : {}),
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
  return { status: response.status, json, ms: performance.now() - started };
}

const checks = [];
function check(name, condition, detail = '') {
  checks.push({ name, ok: Boolean(condition), detail });
  process.stdout.write(`${condition ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}\n`);
  return condition;
}
function reportPhase(name, results) {
  const lat = results.map((r) => r.ms).sort((a, b) => a - b);
  const pct = (p) =>
    lat.length ? lat[Math.min(lat.length - 1, Math.floor((p / 100) * lat.length))] : 0;
  const errors = results.filter((r) => r.status >= 500).length;
  process.stdout.write(
    `  [${name}] n=${results.length} 5xx=${errors} (${((errors / results.length) * 100).toFixed(1)}%) ` +
      `p50=${pct(50).toFixed(0)}ms p95=${pct(95).toFixed(0)}ms max=${lat[lat.length - 1].toFixed(0)}ms\n`,
  );
  return { p95: pct(95), errors };
}
const paisa = (decimal) => Math.round(Number(decimal) * 100);

// --- fixtures ---
const fixtureUsers = [];
function makeUser(role) {
  const id = one(
    `INSERT INTO users (phone, full_name, role, status) VALUES (${q(phone())}, ${q(`Load ${token}`)}, ${q(role)}, 'active') RETURNING id`,
  );
  fixtureUsers.push(id);
  return { id, token: mint(id, role), ip: `198.51.100.${(ipCounter++ % 250) + 1}` };
}
function makeCustomer() {
  const user = makeUser('customer');
  const addressId = one(
    `INSERT INTO addresses (user_id, label, recipient_name, recipient_phone, address_text, location)
     VALUES (${q(user.id)}, 'Home', 'Load Customer', ${q(phone())}, 'Load fixture, Pokhara',
             ST_SetSRID(ST_MakePoint(${PIN.lng}, ${PIN.lat}), 4326)::geography) RETURNING id`,
  );
  return { ...user, addressId };
}
function makeRider(online) {
  const user = makeUser('rider');
  const riderId = one(
    `INSERT INTO riders (user_id, address_text, home_location, citizenship_no_enc, citizenship_no_hash,
                         license_no_enc, license_no_hash, license_expiry, vehicle_type, vehicle_number,
                         kyc_status, status, current_location, location_updated_at)
     VALUES (${q(user.id)}, 'Pokhara', ST_SetSRID(ST_MakePoint(${PIN.lng}, ${PIN.lat}), 4326)::geography,
             '\\x1101', decode(md5(${q(user.id)}), 'hex'), '\\x1201', decode(md5(${q(user.id + 'lic')}), 'hex'),
             '2030-01-15', 'motorcycle', ${q(`LD${Math.floor(Math.random() * 1e8)}`)}, 'approved',
             ${q(online ? 'online' : 'offline')},
             ST_SetSRID(ST_MakePoint(${PIN.lng}, ${PIN.lat + 0.001}), 4326)::geography, now())
     RETURNING id`,
  );
  return { ...user, riderId };
}

let storeId;
let variantId;
let scarceVariantId;
let scarceProductId;
let mainProductId;
let owner;

function setup() {
  owner = makeUser('store_owner');
  storeId = one(
    `INSERT INTO stores (owner_id, name_en, name_ne, slug, phone, address_text, location, status,
                         is_open, min_order_amount, max_delivery_distance_m)
     VALUES (${q(owner.id)}, ${q(`Load Store ${token}`)}, 'लोड पसल', ${q(`${token}-store`)}, ${q(phone())},
             'Load fixture, Pokhara', ST_SetSRID(ST_MakePoint(${PIN.lng}, ${PIN.lat}), 4326)::geography,
             'approved', true, 0, 5000) RETURNING id`,
  );
  sql(
    `INSERT INTO delivery_fee_tiers (store_id, up_to_distance_m, fee) VALUES (${q(storeId)}, 3000, ${FEE})`,
  );
  const product = (name, stock, price) => {
    const productId = one(
      `INSERT INTO products (store_id, name_en, name_ne, base_unit, is_active)
       VALUES (${q(storeId)}, ${q(`${name} ${token}`)}, 'तरकारी', 'kg', true) RETURNING id`,
    );
    sql(
      `INSERT INTO inventory_movements (product_id, reason, qty_change) VALUES (${q(productId)}, 'restock', ${stock})`,
    );
    const variant = one(
      `INSERT INTO product_variants (product_id, name_en, name_ne, unit, base_qty, price,
                                     allow_fractional, qty_step, min_order_qty, is_active)
       VALUES (${q(productId)}, 'Per kg', 'प्रति केजी', 'kg', 1, ${price}, true, 0.25, 0.5, true) RETURNING id`,
    );
    return { productId, variantId: variant };
  };
  ({ productId: mainProductId, variantId } = product('Load Tomato', 100000, PRICE));
  ({ productId: scarceProductId, variantId: scarceVariantId } = product(
    'Load Scarce',
    counts.scarceStock,
    250,
  ));
}

async function place(customer, body, key) {
  return call('POST', '/api/v1/me/orders', {
    auth: customer.token,
    ip: customer.ip,
    body,
    headers: { 'idempotency-key': key },
  });
}
const orderBody = (customer, variant, paymentMethod = 'cod') => ({
  storeId,
  items: [{ variantId: variant, quantity: '1' }],
  addressId: customer.addressId,
  paymentMethod,
});

async function walkToReady(orderId) {
  for (const action of ['accept', 'preparing']) {
    const res = await call('POST', `/api/v1/stores/${storeId}/orders/${orderId}/${action}`, {
      auth: owner.token,
      ip: owner.ip,
      body: {},
    });
    if (res.status !== 200)
      fail(`walkToReady ${action}: HTTP ${res.status} ${res.json?.code ?? ''}`);
  }
  const itemId = one(`SELECT id FROM order_items WHERE order_id = ${q(orderId)} LIMIT 1`);
  const weighed = await call(
    'PATCH',
    `/api/v1/stores/${storeId}/orders/${orderId}/items/${itemId}`,
    { auth: owner.token, ip: owner.ip, body: { quantityFulfilled: '1' } },
  );
  if (weighed.status !== 200) fail(`walkToReady weigh: HTTP ${weighed.status}`);
  const ready = await call('POST', `/api/v1/stores/${storeId}/orders/${orderId}/ready`, {
    auth: owner.token,
    ip: owner.ip,
    body: {},
  });
  if (ready.status !== 200)
    fail(`walkToReady ready: HTTP ${ready.status} ${ready.json?.code ?? ''}`);
}

function cleanup() {
  try {
    if (fixtureUsers.length) {
      const ids = fixtureUsers.map(q).join(',');
      sql(`UPDATE rider_assignments SET status='cancelled', responded_at=now()
            WHERE status='offered' AND rider_id IN (SELECT id FROM riders WHERE user_id IN (${ids}))`);
      sql(`UPDATE riders SET status='offline' WHERE user_id IN (${ids})`);
      sql(
        `UPDATE users SET deleted_at=now(), status='deleted' WHERE id IN (${ids}) AND deleted_at IS NULL`,
      );
    }
    if (storeId) sql(`UPDATE stores SET is_open=false, deleted_at=now() WHERE id=${q(storeId)}`);
  } catch {
    /* cleanup is best-effort; the verdict is already printed */
  }
}

async function main() {
  const health = await call('GET', '/health');
  if (health.status !== 200) fail(`API not healthy at ${baseUrl} (HTTP ${health.status})`);
  process.stdout.write(
    `Load smoke vs ${baseUrl} db=${pg.database} customers=${counts.customers} riders=${counts.riders} ` +
      `claimOrders=${counts.claimOrders} scarce=${counts.scarceBuyers} buyers/${counts.scarceStock} units ` +
      `walletRacers=${counts.walletRacers}\n`,
  );
  setup();
  const customers = Array.from({ length: counts.customers }, makeCustomer);

  // 1. Parallel carts, then parallel COD placements from those carts.
  const carts = await Promise.all(
    customers.map((c) =>
      call('POST', '/api/v1/me/cart/items', {
        auth: c.token,
        ip: c.ip,
        body: { storeId, variantId, quantity: '1' },
      }),
    ),
  );
  reportPhase('cart adds', carts);
  check(
    'all carts built',
    carts.every((r) => r.status === 200 && r.json?.cart?.id),
    `${carts.filter((r) => r.status === 200).length}/${carts.length} HTTP 200`,
  );
  const placed = await Promise.all(
    customers.map((c, i) =>
      place(
        c,
        { storeId, cartId: carts[i].json.cart.id, addressId: c.addressId, paymentMethod: 'cod' },
        `${token}-cod-${i}`,
      ),
    ),
  );
  reportPhase('COD placements', placed);
  const placedOk = placed.filter((r) => r.status === 201);
  check(
    'all COD placements succeed',
    placedOk.length === counts.customers,
    `${placedOk.length}/${counts.customers} HTTP 201` +
      (placed.some((r) => r.status === 429)
        ? ' — 429s present: TRUST_PROXY_HOPS>=1 not set on the API?'
        : ''),
  );
  check(
    'every total is exact paisa arithmetic',
    placedOk.every(
      (r) =>
        paisa(r.json.total) ===
          paisa(r.json.subtotal) -
            paisa(r.json.discount) +
            paisa(r.json.deliveryFee) -
            paisa(r.json.deliveryDiscount) +
            paisa(r.json.taxTotal) +
            paisa(r.json.packagingFee) &&
        paisa(r.json.subtotal) === PRICE * 100 &&
        paisa(r.json.deliveryFee) === FEE * 100,
    ),
  );
  const orderIds = placedOk.map((r) => r.json.id);
  const dbSum = Number(
    one(
      `SELECT COALESCE(sum(total),0)::text FROM orders WHERE id IN (${orderIds.map(q).join(',')})`,
    ),
  );
  check(
    'DB sum of totals equals response sum',
    paisa(dbSum) === placedOk.reduce((sum, r) => sum + paisa(r.json.total), 0),
    `Rs ${dbSum}`,
  );
  const reserved = Number(
    one(`SELECT reserved_qty::text FROM inventory WHERE product_id = ${q(mainProductId)}`),
  );
  check(
    'reserved stock equals quantity sold',
    reserved === counts.customers,
    `reserved=${reserved} sold=${counts.customers}`,
  );

  // 2. Stock race on the last units.
  const buyers = customers.slice(0, counts.scarceBuyers);
  const scarce = await Promise.all(
    buyers.map((c, i) => place(c, orderBody(c, scarceVariantId), `${token}-scarce-${i}`)),
  );
  reportPhase('stock race', scarce);
  const scarceOk = scarce.filter((r) => r.status === 201);
  const scarceOut = scarce.filter((r) => r.json?.code === 'OUT_OF_STOCK');
  check(
    'exactly the available units sell',
    scarceOk.length === counts.scarceStock,
    `${scarceOk.length} sold of ${counts.scarceStock}`,
  );
  check(
    'every loser is OUT_OF_STOCK, nothing else',
    scarceOut.length === counts.scarceBuyers - counts.scarceStock,
    `${scarceOut.length} OUT_OF_STOCK of ${counts.scarceBuyers - counts.scarceStock} losers`,
  );
  const scarceInv = sql(
    `SELECT quantity_on_hand::text, reserved_qty::text FROM inventory WHERE product_id = ${q(scarceProductId)}`,
  )[0];
  check(
    'no oversell in inventory',
    Number(scarceInv[1]) <= Number(scarceInv[0]),
    `on_hand=${scarceInv[0]} reserved=${scarceInv[1]}`,
  );

  // 3. Wallet debit race: balance covers exactly 3 orders at list total.
  const walletCustomer = makeCustomer();
  const listTotal = PRICE + FEE;
  sql(`INSERT INTO wallet_transactions (user_id, amount, reason, created_by)
       VALUES (${q(walletCustomer.id)}, ${listTotal * 3}, 'adjustment', ${q(walletCustomer.id)})`);
  const wallet = await Promise.all(
    Array.from({ length: counts.walletRacers }, (_, i) =>
      place(walletCustomer, orderBody(walletCustomer, variantId, 'wallet'), `${token}-wallet-${i}`),
    ),
  );
  reportPhase('wallet race', wallet);
  const walletOk = wallet.filter((r) => r.status === 201);
  const orderTotal = walletOk.length ? paisa(walletOk[0].json.total) : listTotal * 100;
  const expectedWins = Math.floor((listTotal * 300) / orderTotal);
  check(
    'wallet winners are exactly what the balance covers',
    walletOk.length === expectedWins,
    `${walletOk.length} winners, expected ${expectedWins}`,
  );
  check(
    'wallet losers place nothing (insufficient balance)',
    wallet
      .filter((r) => r.status !== 201)
      .every((r) => r.json?.code === 'INSUFFICIENT_WALLET_BALANCE'),
  );
  const balance = Number(
    one(`SELECT balance::text FROM wallets WHERE user_id = ${q(walletCustomer.id)}`),
  );
  check(
    'final balance exact and never negative',
    paisa(balance) === listTotal * 300 - walletOk.length * orderTotal && balance >= 0,
    `balance=Rs ${balance}`,
  );
  const debitSum = Number(
    one(
      `SELECT COALESCE(sum(amount),0)::text FROM wallet_transactions
      WHERE user_id = ${q(walletCustomer.id)} AND reason = 'order_payment'`,
    ),
  );
  check(
    'ledger debits equal winners × total',
    paisa(-debitSum) === walletOk.length * orderTotal,
    `debits=Rs ${-debitSum}`,
  );

  // 4. Claim race: ready orders, riders offline at ready (no offers),
  //    then every rider claims in parallel.
  const claimRiders = Array.from({ length: counts.riders }, () => makeRider(false));
  const claimOrderIds = orderIds.slice(0, counts.claimOrders);
  for (const orderId of claimOrderIds) await walkToReady(orderId);
  const offersBefore = Number(
    one(
      `SELECT count(*) FROM rider_assignments WHERE order_id IN (${claimOrderIds.map(q).join(',')}) AND status='offered'`,
    ),
  );
  check('no offers while riders offline (claim path is what is raced)', offersBefore === 0);
  sql(`UPDATE riders SET status='online', location_updated_at=now()
        WHERE id IN (${claimRiders.map((r) => q(r.riderId)).join(',')})`);
  const claims = await Promise.all(
    claimRiders.map((rider, i) =>
      call(
        'POST',
        `/api/v1/me/rider/available-orders/${claimOrderIds[i % counts.claimOrders]}/claim`,
        { auth: rider.token, ip: rider.ip, body: {} },
      ),
    ),
  );
  reportPhase('claims', claims);
  const claimWins = claims.filter((r) => r.status === 201);
  check(
    'exactly one claim winner per order',
    claimWins.length === counts.claimOrders,
    `${claimWins.length} winners for ${counts.claimOrders} orders`,
  );
  check(
    'every claim loser is 409 ASSIGNMENT_NOT_AVAILABLE',
    claims
      .filter((r) => r.status !== 201)
      .every((r) => r.status === 409 && r.json?.code === 'ASSIGNMENT_NOT_AVAILABLE'),
  );
  const acceptedPerOrder = sql(
    `SELECT count(*) FROM rider_assignments
      WHERE order_id IN (${claimOrderIds.map(q).join(',')}) AND status='accepted' GROUP BY order_id`,
  );
  check(
    'one accepted assignment per claimed order in DB',
    acceptedPerOrder.length === counts.claimOrders &&
      acceptedPerOrder.every((row) => row[0] === '1'),
  );

  // 5. Dispatch offers: fresh riders online before ready. The
  // claim-phase riders go offline first, or the offers go to them
  // (they share the fixture pin) and nobody here can accept.
  sql(`UPDATE riders SET status='offline'
        WHERE id IN (${claimRiders.map((r) => q(r.riderId)).join(',')}) AND status='online'`);
  const offerRiders = Array.from({ length: 6 }, () => makeRider(true));
  const offerOrderId = orderIds[counts.claimOrders];
  await walkToReady(offerOrderId);
  const offered = sql(
    `SELECT rider_id FROM rider_assignments WHERE order_id = ${q(offerOrderId)} AND status='offered'`,
  );
  check(
    'dispatch offers created for online riders',
    offered.length >= 1,
    `${offered.length} offers`,
  );
  const reads = await Promise.all(
    offerRiders.map((rider) =>
      call('GET', '/api/v1/me/rider/assignments', { auth: rider.token, ip: rider.ip }),
    ),
  );
  reportPhase('assignment reads', reads);
  check(
    'assignment reads all succeed',
    reads.every((r) => r.status === 200),
  );
  const offeredIds = new Set(offered.map((row) => row[0]));
  const contenders = offerRiders.filter((r) => offeredIds.has(r.riderId));
  const assignmentOf = (riderId) =>
    one(
      `SELECT id FROM rider_assignments WHERE order_id=${q(offerOrderId)} AND rider_id=${q(riderId)} AND status='offered'`,
    );
  const accepts = await Promise.all(
    contenders.map((rider) =>
      call('POST', `/api/v1/me/rider/assignments/${assignmentOf(rider.riderId)}/accept`, {
        auth: rider.token,
        ip: rider.ip,
        body: {},
      }),
    ),
  );
  reportPhase('offer accepts', accepts);
  check(
    'exactly one offer accept wins',
    accepts.filter((r) => r.status === 200).length === 1 &&
      accepts.filter((r) => r.status !== 200).every((r) => r.status === 409),
    `${accepts.filter((r) => r.status === 200).length} winner of ${contenders.length} contenders`,
  );
  const acceptedOffers = Number(
    one(
      `SELECT count(*) FROM rider_assignments WHERE order_id=${q(offerOrderId)} AND status='accepted'`,
    ),
  );
  check('one accepted assignment for the offered order in DB', acceptedOffers === 1);
}

main()
  .catch((error) => {
    process.stderr.write(
      `load-smoke failed: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
  })
  .finally(() => {
    cleanup();
    const failed = checks.filter((c) => !c.ok);
    process.stdout.write(`\n${checks.length - failed.length}/${checks.length} invariants held\n`);
    if (failed.length > 0) process.exitCode = 1;
  });
