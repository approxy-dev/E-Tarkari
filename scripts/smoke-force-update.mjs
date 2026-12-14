#!/usr/bin/env node
/**
 * Force-update rehearsal (T11.06): proves the `min_app_version`
 * gate lever end to end against a locally spawned API —
 *
 *   node --env-file=/tmp/api.env scripts/smoke-force-update.mjs
 *   pnpm smoke:force-update
 *
 * The script creates a throwaway admin with the documented
 * `create-admin` CLI (password on stdin, never argv), signs in
 * through console login + TOTP enrollment, then through the real
 * admin settings API:
 *
 *   1. snapshots `min_app_version` + `maintenance_mode`;
 *   2. raises the minimum to 99.0.0 — public config must publish
 *      it immediately (the shipped app is 1.0.0, so the mobile
 *      gate decision is force-update; that decision itself is
 *      unit-proven in `foundation.test.ts`);
 *   3. flips maintenance on as well — config must publish both
 *      (the gate's maintenance-wins precedence is the same unit
 *      proof);
 *   4. restores the snapshot in a `finally`, whatever failed, and
 *      verifies the restore on the public config.
 *
 * It refuses NODE_ENV=production: flipping the gate on a real
 * deployment is an operator decision, not a smoke. The throwaway
 * admin row stays in the dev database (admins are never deleted
 * by design); its password and TOTP secret are generated here
 * and never printed.
 */
import { spawn } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const apiPort = Number(process.env.SMOKE_FORCE_UPDATE_PORT ?? 4107);
const baseUrl = `http://127.0.0.1:${apiPort}`;
const timeoutMs = Number(process.env.SMOKE_TIMEOUT_MS ?? 10_000);

const results = [];
function record(status, name, detail = '') {
  results.push(status);
  process.stdout.write(
    `${status === 'pass' ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}\n`,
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

async function request(pathname, { method = 'GET', body, cookie, csrf } = {}) {
  const response = await fetch(`${baseUrl}${pathname}`, {
    method,
    signal: AbortSignal.timeout(timeoutMs),
    headers: {
      accept: 'application/json',
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(cookie ? { cookie } : {}),
      ...(csrf ? { 'x-csrf-token': csrf } : {}),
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
  return { status: response.status, json, setCookie: response.headers.getSetCookie() };
}

/** Cookie header + CSRF value from a session response's Set-Cookie list. */
function sessionCookies(setCookie) {
  const pairs = setCookie.map((entry) => entry.split(';')[0]);
  const csrf = pairs.find((pair) => pair.startsWith('et_csrf='))?.slice('et_csrf='.length);
  return { cookie: pairs.join('; '), csrf: csrf ? decodeURIComponent(csrf) : null };
}

/** RFC 6238 TOTP (SHA-1, 30s, 6 digits) for the enrollment confirm. */
function totp(secretBase32, atMs = Date.now()) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0;
  let value = 0;
  const bytes = [];
  for (const char of secretBase32.replace(/=+$/, '').toUpperCase()) {
    value = (value << 5) | alphabet.indexOf(char);
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(atMs / 30_000)));
  const digest = createHmac('sha1', Buffer.from(bytes)).update(counter).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const code =
    ((digest[offset] & 0x7f) << 24) |
    (digest[offset + 1] << 16) |
    (digest[offset + 2] << 8) |
    digest[offset + 3];
  return String(code % 1_000_000).padStart(6, '0');
}

function run(command, args, { input, env } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: root, env: env ?? process.env });
    let output = '';
    child.stdout.on('data', (chunk) => {
      output += chunk;
    });
    child.stderr.on('data', (chunk) => {
      output += chunk;
    });
    child.on('error', reject);
    child.on('exit', (code) => resolve({ code, output }));
    if (input !== undefined) child.stdin.end(input);
    else child.stdin.end();
  });
}

async function startApi() {
  const child = spawn('node', [path.join(root, 'apps/api/dist/main.js')], {
    cwd: root,
    env: {
      ...process.env,
      NODE_ENV: 'development',
      PORT: String(apiPort),
      RUN_JOBS: 'false',
      REDIS_KEY_PREFIX: `etarkari-smoke-force-${randomUUID().slice(0, 8)}:`,
      ESEWA_ENABLED: 'false',
      KHALTI_ENABLED: 'false',
    },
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
    if (child.exitCode !== null) throw new Error(`API exited during boot:\n${output.slice(-2000)}`);
    try {
      const response = await fetch(`${baseUrl}/health`, { signal: AbortSignal.timeout(2000) });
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

async function main() {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('refusing to run with NODE_ENV=production');
  }
  if (!process.env.DATABASE_URL || !process.env.MIGRATION_DATABASE_URL) {
    throw new Error('DATABASE_URL and MIGRATION_DATABASE_URL must be set');
  }

  const suffix = String(Date.now()).slice(-8);
  const phone = `+97797${suffix}`;
  const email = `smoke-admin-${suffix}@example.invalid`;
  const password = `Smoke-${randomUUID()}-Aa1!`;

  let api;
  let session = null;
  let snapshot = null;
  try {
    api = await startApi();

    await check('throwaway admin created via create-admin CLI', async () => {
      const { code, output } = await run(
        'npx',
        [
          'pnpm@9.12.0',
          '--filter',
          '@etarkari/api',
          'create-admin',
          '--',
          '--phone',
          phone,
          '--email',
          email,
          '--name',
          'Smoke Admin',
        ],
        { input: `${password}\n` },
      );
      expect(code === 0, `create-admin exited ${code}: ${output.slice(-500)}`);
      return 'admin row created';
    });

    await check('console login requires TOTP enrollment for the new admin', async () => {
      const login = await request('/api/v1/auth/console/login', {
        method: 'POST',
        body: { identifier: email, password },
      });
      expectStatus(login.status, 200, 'console login');
      expect(login.json.mfaEnrollmentRequired === true, 'login did not require enrollment');
      const enrollToken = login.json.enrollToken;
      const started = await request('/api/v1/auth/console/totp/enroll/start', {
        method: 'POST',
        body: { enrollToken },
      });
      expectStatus(started.status, 200, 'totp enroll start');
      const confirmed = await request('/api/v1/auth/console/totp/enroll/confirm', {
        method: 'POST',
        body: { enrollToken, code: totp(started.json.secretBase32) },
      });
      expectStatus(confirmed.status, 200, 'totp enroll confirm');
      session = sessionCookies(confirmed.setCookie);
      expect(session.csrf, 'no CSRF cookie issued');
      return 'enrolled + session issued';
    });
    if (!session) return;

    const patch = (body) =>
      request('/api/v1/admin/settings', {
        method: 'PATCH',
        body,
        cookie: session.cookie,
        csrf: session.csrf,
      });
    const publicConfig = async () => {
      const { status, json } = await request('/api/v1/app/config');
      expectStatus(status, 200, 'public config');
      return json;
    };

    await check('snapshot current gate settings via admin API', async () => {
      const { status, json } = await request('/api/v1/admin/settings', {
        cookie: session.cookie,
      });
      expectStatus(status, 200, 'admin settings read');
      const byKey = new Map(json.settings.map((setting) => [setting.key, setting.value]));
      snapshot = {
        min_app_version: byKey.get('min_app_version'),
        maintenance_mode: byKey.get('maintenance_mode'),
      };
      expect(snapshot.min_app_version, 'min_app_version missing from admin settings');
      return `min=${JSON.stringify(snapshot.min_app_version)} maintenance=${snapshot.maintenance_mode}`;
    });
    if (!snapshot) return;

    try {
      await check('raising min_app_version to 99.0.0 publishes immediately', async () => {
        const patched = await patch({ min_app_version: { android: '99.0.0', ios: '99.0.0' } });
        expectStatus(patched.status, 200, 'settings patch');
        const config = await publicConfig();
        expect(
          config.minAppVersion.android === '99.0.0' && config.minAppVersion.ios === '99.0.0',
          `config min is ${JSON.stringify(config.minAppVersion)}`,
        );
        // Shipped app version is 1.0.0 (apps/mobile/app.json): the
        // gate decision for it is force-update (unit-proven).
        return 'shipped 1.0.0 is below the published minimum on both platforms';
      });

      await check('maintenance publishes alongside the raised minimum', async () => {
        const patched = await patch({ maintenance_mode: true });
        expectStatus(patched.status, 200, 'maintenance patch');
        const config = await publicConfig();
        expect(config.maintenance === true && config.maintenanceMode === true, 'maintenance off');
        expect(config.minAppVersion.android === '99.0.0', 'minimum lost under maintenance');
        return 'both published; gate precedence is maintenance-first (unit-proven)';
      });
    } finally {
      await check('snapshot restored (finally) and verified on public config', async () => {
        const restored = await patch({
          min_app_version: snapshot.min_app_version,
          maintenance_mode: snapshot.maintenance_mode,
        });
        expectStatus(restored.status, 200, 'settings restore');
        const config = await publicConfig();
        expect(
          config.minAppVersion.android === snapshot.min_app_version.android &&
            config.minAppVersion.ios === snapshot.min_app_version.ios,
          `min not restored: ${JSON.stringify(config.minAppVersion)}`,
        );
        expect(config.maintenance === snapshot.maintenance_mode, 'maintenance not restored');
        return 'gate back to its pre-rehearsal state';
      });
    }
  } finally {
    if (api && api.exitCode === null) {
      api.kill('SIGTERM');
      await Promise.race([
        new Promise((resolve) => api.once('exit', resolve)),
        new Promise((resolve) => setTimeout(resolve, 5000)),
      ]);
      if (api.exitCode === null) api.kill('SIGKILL');
    }
  }

  const failed = results.filter((status) => status === 'fail').length;
  process.stdout.write(`\n${results.length - failed}/${results.length} checks passed\n`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
