#!/usr/bin/env node
/**
 * Production boot check (T11.03): proves the two halves of the
 * deployment contract against the built API (`apps/api/dist`):
 *
 *   1. Unsafe production config is refused loudly — the process exits
 *      non-zero naming every offending variable, and no secret value
 *      appears in the output.
 *   2. A complete, valid-shaped production environment boots against
 *      real PostgreSQL + Redis, /ready reports both up, Swagger is
 *      off, and the process shuts down cleanly on SIGTERM.
 *
 *   DATABASE_URL=postgres://app_backend:…@host:5432/etarkari \
 *   REDIS_URL=redis://…@host:6379 \
 *   pnpm smoke:prod-boot
 *
 * Secrets for the check are generated in-process and never printed;
 * provider values are dummy-shaped placeholders on reserved
 * `.invalid` hosts, so nothing external is contacted (the Sparrow/
 * Expo/eSewa/Khalti adapters are live since T11.05 but make no call
 * during boot, and payments stay disabled — the COD-only pilot). Point DATABASE_URL/REDIS_URL at staging or a local
 * stack — never at production data: the check boots a real API
 * process, and with PROD_CHECK_RUN_JOBS=true it would also register
 * job schedulers under REDIS_KEY_PREFIX.
 */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const entry = path.join(root, 'apps/api/dist/main.js');
const port = Number(process.env.PROD_CHECK_PORT ?? 4105);

if (!existsSync(entry)) {
  console.error(
    'FAIL  apps/api/dist/main.js missing — run `pnpm --filter @etarkari/api build` first',
  );
  process.exit(1);
}
for (const name of ['DATABASE_URL', 'REDIS_URL']) {
  if (!process.env[name]) {
    console.error(`FAIL  ${name} is required (see header)`);
    process.exit(1);
  }
}

const secrets = {
  JWT_ACCESS_SECRET: randomBytes(48).toString('base64url'),
  JWT_REFRESH_SECRET: randomBytes(48).toString('base64url'),
  ENCRYPTION_KEY: randomBytes(32).toString('base64'),
  HMAC_KEY: randomBytes(32).toString('hex'),
};

const baseEnv = {
  PATH: process.env.PATH,
  NODE_ENV: 'production',
  PORT: String(port),
  DATABASE_URL: process.env.DATABASE_URL,
  TZ: 'Asia/Kathmandu',
  ...secrets,
};

/** Runs the API with `env`; resolves {code, output} on exit, or kills after `timeoutMs`. */
function runApi(env, timeoutMs) {
  return new Promise((resolve) => {
    const child = spawn('node', [entry], { cwd: root, env });
    let output = '';
    child.stdout.on('data', (chunk) => (output += chunk));
    child.stderr.on('data', (chunk) => (output += chunk));
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, output, child });
    });
  });
}

let failures = 0;
function record(ok, name, detail = '') {
  if (!ok) failures += 1;
  process.stdout.write(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}\n`);
}

// --- 1. Unsafe production config must be refused, naming variables. ---
const unsafe = {
  ...baseEnv,
  // REDIS_URL deliberately absent; every development adapter selected.
  APP_URL: 'http://localhost:4000',
  CORS_ORIGINS: '*',
  CONSOLE_ORIGINS: '*',
  WEB_ORIGINS: '*',
  SMS_PROVIDER: 'log',
  PUSH_PROVIDER: 'log',
  STORAGE_PROVIDER: 'local',
  SWAGGER_ENABLED: 'true',
  COOKIE_SECURE: 'false',
  DEV_FIXED_OTP: '123456',
  RUN_JOBS: 'false',
};
const refused = await runApi(unsafe, 30_000);
record(
  refused.code !== 0 && refused.code !== null,
  'unsafe production env exits non-zero',
  `exit ${refused.code}`,
);
for (const name of [
  'REDIS_URL',
  'SMS_PROVIDER',
  'PUSH_PROVIDER',
  'STORAGE_PROVIDER',
  'SWAGGER_ENABLED',
  'COOKIE_SECURE',
  'DEV_FIXED_OTP',
  'CORS_ORIGINS',
]) {
  record(refused.output.includes(name), `refusal names ${name}`);
}
for (const [name, value] of Object.entries(secrets)) {
  record(!refused.output.includes(value), `refusal does not leak ${name}`);
}

// --- 2. Complete production-shaped env boots and serves. ---
const safe = {
  ...baseEnv,
  APP_URL: 'https://api.example.invalid',
  REDIS_URL: process.env.REDIS_URL,
  REDIS_KEY_PREFIX: process.env.REDIS_KEY_PREFIX ?? 'etarkari:',
  CORS_ORIGINS: 'https://web.example.invalid,https://admin.example.invalid',
  CONSOLE_ORIGINS: 'https://admin.example.invalid',
  WEB_ORIGINS: 'https://web.example.invalid',
  COOKIE_SECURE: 'true',
  SWAGGER_ENABLED: 'false',
  TRUST_PROXY_HOPS: '1',
  SMS_PROVIDER: 'sparrow',
  SMS_API_KEY: 'prod-boot-check-dummy-placeholder',
  // Sparrow boot-requires token + sender id (T11.05); both dummy.
  SMS_SENDER_ID: 'DUMMYID',
  PUSH_PROVIDER: 'expo',
  STORAGE_PROVIDER: 's3',
  S3_ENDPOINT: 'https://storage.example.invalid',
  S3_REGION: 'dummy-region',
  S3_BUCKET: 'dummy-bucket',
  S3_ACCESS_KEY_ID: 'dummy-access-key',
  S3_SECRET_ACCESS_KEY: 'dummy-secret-placeholder',
  ESEWA_ENABLED: 'false',
  KHALTI_ENABLED: 'false',
  RUN_JOBS: process.env.PROD_CHECK_RUN_JOBS ?? 'false',
};

const child = spawn('node', [entry], { cwd: root, env: safe });
let bootOutput = '';
child.stdout.on('data', (chunk) => (bootOutput += chunk));
child.stderr.on('data', (chunk) => (bootOutput += chunk));
let exited = false;
let exitDetail = '';
child.on('close', (code, signal) => {
  exited = true;
  exitDetail = signal ? `signal ${signal}` : `exit ${code}`;
});

async function get(pathname) {
  const response = await fetch(`http://127.0.0.1:${port}${pathname}`, {
    signal: AbortSignal.timeout(5_000),
  });
  const text = await response.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = undefined;
  }
  return { status: response.status, json };
}

let ready;
for (let attempt = 0; attempt < 60 && !exited; attempt += 1) {
  try {
    ready = await get('/ready');
    if (ready.status === 200) break;
  } catch {
    // Not listening yet.
  }
  await new Promise((resolve) => setTimeout(resolve, 500));
}
record(!exited && ready?.status === 200, 'production-shaped env boots, /ready 200');
const checks = ready?.json?.checks ?? [];
record(
  checks.length >= 2 && checks.every((check) => check.status === 'up'),
  '/ready checks all up',
  checks.map((check) => `${check.name}=${check.status}`).join(' '),
);
if (!exited) {
  const health = await get('/health');
  record(health.status === 200 && health.json?.status === 'ok', 'GET /health 200');
  const config = await get('/api/v1/app/config');
  record(
    config.status === 200 &&
      config.json?.esewaEnabled === false &&
      config.json?.khaltiEnabled === false,
    'GET /api/v1/app/config 200, online payments disabled (COD-only pilot)',
    `codEnabled=${config.json?.codEnabled}`,
  );
  const docs = await get('/docs');
  record(docs.status === 404, 'Swagger off in production (/docs 404)', `got ${docs.status}`);
  for (const [name, value] of Object.entries(secrets)) {
    record(!bootOutput.includes(value), `boot log does not leak ${name}`);
  }
  const sigtermAt = Date.now();
  child.kill('SIGTERM');
  for (let attempt = 0; attempt < 40 && !exited; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  record(exited, 'SIGTERM shuts the API down', `${exitDetail} after ${Date.now() - sigtermAt}ms`);
  if (!exited) child.kill('SIGKILL');
} else {
  process.stdout.write(`boot output tail:\n${bootOutput.split('\n').slice(-15).join('\n')}\n`);
}

process.stdout.write(
  failures === 0
    ? 'prod-boot-check: all checks passed\n'
    : `prod-boot-check: ${failures} failure(s)\n`,
);
process.exit(failures === 0 ? 0 : 1);
