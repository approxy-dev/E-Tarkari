#!/usr/bin/env node
/**
 * Postman-free API smoke (T7.10): plain Node (>= 20, global fetch), no
 * dependencies, against an already-running API.
 *
 *   pnpm smoke:api
 *   SMOKE_API_BASE_URL=https://staging.example.com pnpm smoke:api
 *
 * Public checks always run: health, readiness, app config, categories,
 * banners, support info, and — when SMOKE_STORE_SLUG names a store (the
 * demo seed's is `fresh-tarkari-dhangadhi`) — the public store page and
 * its catalog. That covers the Phase 3/4/7 public surface a client hits
 * before sign-in.
 *
 * The authenticated leg runs only when SMOKE_PHONE and SMOKE_OTP are
 * set: it requests an OTP, verifies it (SMOKE_OTP_PURPOSE=login by
 * default; `signup` also needs SMOKE_FULL_NAME and creates the account),
 * then reads profile, notifications unread count, cart, favorites,
 * orders and wallet with the bearer token, and logs out. Point it at a
 * development/staging API with DEV_FIXED_OTP set — never production:
 * the leg creates a real session, and `signup` a real account.
 *
 * Every check prints PASS/FAIL/SKIP with the reason; the exit code is 0
 * only when nothing failed, so CI and a human read the same verdict.
 * Response bodies are shape-checked, never printed: a smoke log should
 * not carry phone numbers or tokens.
 */

const baseUrl = (process.env.SMOKE_API_BASE_URL ?? 'http://localhost:4000').replace(/\/+$/, '');
const timeoutMs = Number(process.env.SMOKE_TIMEOUT_MS ?? 10_000);

const results = [];
/** Store discovered by the public leg; the cart read is per store. */
let discoveredStoreId;

function record(status, name, detail = '') {
  results.push({ status, name, detail });
  const label = status === 'pass' ? 'PASS' : status === 'fail' ? 'FAIL' : 'SKIP';
  process.stdout.write(`${label}  ${name}${detail ? ` — ${detail}` : ''}\n`);
}

async function request(path, { method = 'GET', token, body } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    signal: AbortSignal.timeout(timeoutMs),
    headers: {
      accept: 'application/json',
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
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
  return { status: response.status, json };
}

/** Runs one check; `assert` throws with the reason when the shape is off. */
async function check(name, run) {
  try {
    const detail = await run();
    record('pass', name, detail ?? '');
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

async function publicChecks() {
  await check('GET /health', async () => {
    const { status, json } = await request('/health');
    expectStatus(status, 200, 'health');
    expect(json?.status === 'ok', 'health body has no status:"ok"');
    return `uptime ${json.uptimeSeconds}s`;
  });

  await check('GET /ready', async () => {
    const { status, json } = await request('/ready');
    expectStatus(status, 200, 'ready');
    expect(Array.isArray(json?.checks), 'ready body has no checks array');
    const down = json.checks.filter((entry) => entry.status !== 'up');
    expect(down.length === 0, `checks down: ${down.map((entry) => entry.name).join(', ')}`);
    return json.checks.map((entry) => `${entry.name} up`).join(', ');
  });

  await check('GET /api/v1/app/config', async () => {
    const { status, json } = await request('/api/v1/app/config');
    expectStatus(status, 200, 'app config');
    expect(typeof json?.maintenanceMode === 'boolean', 'config has no maintenanceMode boolean');
    expect(typeof json?.codEnabled === 'boolean', 'config has no codEnabled boolean');
    expect(typeof json?.supportPhone === 'string', 'config has no supportPhone string');
    return `maintenanceMode=${json.maintenanceMode} codEnabled=${json.codEnabled}`;
  });

  await check('GET /api/v1/categories', async () => {
    const { status, json } = await request('/api/v1/categories');
    expectStatus(status, 200, 'categories');
    expect(Array.isArray(json), 'categories body is not an array');
    for (const category of json) {
      expect(
        typeof category.nameEn === 'string' && typeof category.nameNe === 'string',
        'a category lacks its bilingual names',
      );
    }
    return `${json.length} top-level categories`;
  });

  await check('GET /api/v1/banners', async () => {
    const { status, json } = await request('/api/v1/banners');
    expectStatus(status, 200, 'banners');
    expect(Array.isArray(json), 'banners body is not an array');
    return `${json.length} active banners`;
  });

  await check('GET /api/v1/app/support', async () => {
    const { status, json } = await request('/api/v1/app/support');
    expectStatus(status, 200, 'support');
    expect(typeof json?.supportPhone === 'string', 'support body has no supportPhone string');
    return json.supportPhone === '' ? 'no support phone configured' : 'support phone published';
  });

  const slug = process.env.SMOKE_STORE_SLUG;
  if (!slug) {
    record('skip', 'public store + catalog', 'set SMOKE_STORE_SLUG to run');
    return;
  }
  let storeId;
  await check(`GET /api/v1/stores/${slug}`, async () => {
    const { status, json } = await request(`/api/v1/stores/${encodeURIComponent(slug)}`);
    expectStatus(status, 200, 'public store');
    expect(typeof json?.id === 'string', 'store body has no id');
    storeId = json.id;
    discoveredStoreId = json.id;
    return json.nameEn ?? '';
  });
  if (storeId) {
    await check('GET /api/v1/stores/{id}/catalog', async () => {
      const { status, json } = await request(`/api/v1/stores/${storeId}/catalog?limit=5`);
      expectStatus(status, 200, 'catalog');
      const items = Array.isArray(json) ? json : json?.items;
      expect(Array.isArray(items), 'catalog body has no items array');
      return `${items.length} catalog entries (first page)`;
    });
  }
}

async function authenticatedChecks() {
  const phone = process.env.SMOKE_PHONE;
  const otp = process.env.SMOKE_OTP;
  if (!phone || !otp) {
    record('skip', 'authenticated leg', 'set SMOKE_PHONE and SMOKE_OTP to run');
    return;
  }
  const purpose = process.env.SMOKE_OTP_PURPOSE ?? 'login';
  let token;

  await check('POST /api/v1/auth/otp/request', async () => {
    const { status, json } = await request('/api/v1/auth/otp/request', {
      method: 'POST',
      body: { phone, purpose },
    });
    expectStatus(status, 200, 'otp request');
    expect(json?.ok === true, 'otp request body is not { ok: true, … }');
  });

  await check('POST /api/v1/auth/otp/verify', async () => {
    const body = { phone, purpose, code: otp };
    if (purpose === 'signup') {
      body.fullName = process.env.SMOKE_FULL_NAME ?? 'Smoke Test';
      body.role = 'customer';
    }
    const { status, json } = await request('/api/v1/auth/otp/verify', { method: 'POST', body });
    expectStatus(status, 200, 'otp verify');
    expect(typeof json?.accessToken === 'string', 'verify body has no accessToken');
    token = json.accessToken;
    return `signed in as ${json.user?.role ?? 'unknown role'}`;
  });
  if (!token) return;

  const reads = [
    ['GET /api/v1/me', '/api/v1/me', (json) => typeof json?.id === 'string'],
    [
      'GET /api/v1/me/notifications/unread-count',
      '/api/v1/me/notifications/unread-count',
      (json) => typeof json?.unreadCount === 'number',
    ],
    ...(discoveredStoreId &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      discoveredStoreId,
    )
      ? [
          [
            'GET /api/v1/me/cart',
            `/api/v1/me/cart?storeId=${discoveredStoreId}`,
            (json) => Array.isArray(json?.items),
          ],
        ]
      : []),
    [
      'GET /api/v1/me/favorites',
      '/api/v1/me/favorites',
      (json) => Array.isArray(json?.items ?? json),
    ],
    ['GET /api/v1/me/orders', '/api/v1/me/orders', (json) => Array.isArray(json?.items ?? json)],
    ['GET /api/v1/me/wallet', '/api/v1/me/wallet', (json) => typeof json?.balance === 'string'],
  ];
  if (!discoveredStoreId) {
    record('skip', 'GET /api/v1/me/cart', 'needs SMOKE_STORE_SLUG (carts are per store)');
  } else if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      discoveredStoreId,
    )
  ) {
    // The demo seed's fixed store ids are not RFC 4122 UUIDs and the
    // cart query validates the format, so the seeded store cannot be
    // cart-read. A real store (API-created) passes this check.
    record('skip', 'GET /api/v1/me/cart', 'seed store id is not an RFC 4122 UUID');
  }
  for (const [name, path, shape] of reads) {
    await check(name, async () => {
      const { status, json } = await request(path, { token });
      expectStatus(status, 200, name);
      expect(shape(json), `${name}: unexpected body shape`);
    });
  }

  await check('POST /api/v1/auth/logout', async () => {
    const { status } = await request('/api/v1/auth/logout', { method: 'POST', token, body: {} });
    expect(status === 200 || status === 204, `logout: expected 200/204, got ${status}`);
  });
}

async function main() {
  if (process.argv.includes('--help') || process.argv.includes('-h')) {
    process.stdout.write(
      'Usage: SMOKE_API_BASE_URL=http://localhost:4000 node scripts/smoke-api.mjs\n' +
        'Optional: SMOKE_STORE_SLUG, SMOKE_PHONE + SMOKE_OTP (+ SMOKE_OTP_PURPOSE, SMOKE_FULL_NAME),\n' +
        'SMOKE_TIMEOUT_MS. See the header of scripts/smoke-api.mjs.\n',
    );
    return;
  }
  process.stdout.write(`Smoke against ${baseUrl}\n`);
  await publicChecks();
  await authenticatedChecks();
  const failed = results.filter((result) => result.status === 'fail');
  const passed = results.filter((result) => result.status === 'pass');
  const skipped = results.filter((result) => result.status === 'skip');
  process.stdout.write(
    `\n${passed.length} passed, ${failed.length} failed, ${skipped.length} skipped\n`,
  );
  if (failed.length > 0) process.exitCode = 1;
}

main().catch((error) => {
  process.stderr.write(
    `smoke-api failed: ${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exitCode = 1;
});
