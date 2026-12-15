#!/usr/bin/env node
/**
 * E-Tarkari database CLI — one command per intent (Playbook 0.4 / 1.1).
 *
 *   pnpm db:up        create the database, roles and extensions
 *   pnpm db:status    prove the app role can connect
 *   pnpm db:migrate   apply db/migrations/*.sql in order (forward-only)
 *   pnpm db:seed      load db/seeds/*.sql demo data (refuses in production)
 *   pnpm db:seed-reference  production reference data only (T11.10):
 *                     categories + platform settings, idempotent,
 *                     refuses when demo-seed rows are present
 *   pnpm db:test      run every db/tests suite, fail unless "0 failed"
 *                     (needs a freshly reset DB: sql_tests_v5.sql is not re-runnable)
 *   pnpm db:reset     drop and rebuild schema, then migrate + seed
 *   pnpm db:verify    reset -> migrate -> seed -> all sql suites -> hardening -> concurrency
 *   pnpm db:test-create  create etarkari_test (schema only, no seed)
 *   pnpm db:test-drop    drop etarkari_test
 *   pnpm harden      least-privilege proof (app_backend cannot touch ledgers)
 *   pnpm concurrency  parallel-session race tests (needs bash: Git Bash on Windows)
 *   pnpm db:down      stop the container (no-op for a local server)
 *   pnpm db:logs      container logs (no-op for a local server)
 *
 * Runs on a local PostgreSQL when Docker is absent, which is the supported
 * path on this machine. No npm dependencies: it shells out to `psql`.
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const isWindows = process.platform === 'win32';
const isTTY = process.stdout.isTTY;

/** Minimal .env loader (root first, then apps/api) so scripts match the API config. */
function loadEnv() {
  for (const candidate of [path.join(root, '.env'), path.join(root, 'apps/api/.env')]) {
    if (!existsSync(candidate)) continue;
    for (const line of readFileSync(candidate, 'utf8').split(/\r?\n/)) {
      const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
      if (!match) continue;
      const [, key, rawValue] = match;
      let value = rawValue.trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      if (process.env[key] === undefined && key !== 'PATH') process.env[key] = value;
    }
    return candidate;
  }
  return null;
}

const envFile = loadEnv();

const cfg = {
  host: process.env.PGHOST ?? 'localhost',
  port: process.env.PGPORT ?? '5432',
  database: process.env.PGDATABASE ?? 'etarkari',
  ownerUser: process.env.DB_OWNER_USER ?? 'etarkari_owner',
  ownerPassword: process.env.DB_OWNER_PASSWORD ?? 'etarkari_owner_dev_pw',
  appUser: process.env.DB_APP_USER ?? 'app_backend',
  appPassword: process.env.DB_APP_PASSWORD ?? 'app_backend_dev_pw',
  superUser: process.env.PGSUPERUSER ?? 'postgres',
  superPassword: process.env.PGSUPERPASSWORD ?? '',
};

const c = {
  dim: (s) => (isTTY ? `\x1b[2m${s}\x1b[0m` : s),
  bold: (s) => (isTTY ? `\x1b[1m${s}\x1b[0m` : s),
  green: (s) => (isTTY ? `\x1b[32m${s}\x1b[0m` : s),
  red: (s) => (isTTY ? `\x1b[31m${s}\x1b[0m` : s),
  yellow: (s) => (isTTY ? `\x1b[33m${s}\x1b[0m` : s),
};

/** Finds psql: PATH first, then the usual Windows install location. */
function findPsql() {
  const probe = spawnSync(isWindows ? 'where' : 'which', ['psql'], { encoding: 'utf8' });
  if (probe.status === 0 && probe.stdout.trim()) {
    return probe.stdout.split(/\r?\n/)[0].trim();
  }
  if (isWindows) {
    const base = 'C:\\Program Files\\PostgreSQL';
    if (existsSync(base)) {
      const versions = readdirSync(base)
        .filter((name) => /^\d+$/.test(name))
        .sort((a, b) => Number(b) - Number(a));
      for (const version of versions) {
        const candidate = path.join(base, version, 'bin', 'psql.exe');
        if (existsSync(candidate)) return candidate;
      }
    }
  }
  return null;
}

const psqlBin = process.env.PSQL_BIN || findPsql();

function requirePsql() {
  if (!psqlBin) {
    fail(
      'psql was not found.\n' +
        '  Install the PostgreSQL client (or Docker Desktop) and re-run.\n' +
        '  Windows: it ships with PostgreSQL (C:\\Program Files\\PostgreSQL\\<ver>\\bin).',
    );
  }
}

function fail(message) {
  console.error(`\n${c.red('✖')} ${message}\n`);
  process.exit(1);
}

function step(message) {
  console.log(`${c.green('▸')} ${message}`);
}

function note(message) {
  console.log(`  ${c.dim(message)}`);
}

/**
 * Runs psql.
 *
 * Three roles, deliberately: `asApp` exercises the least-privilege runtime role
 * the API actually uses, `asOwner` runs migrations, and the default is the
 * superuser, which is only needed to create databases, roles and extensions.
 */
function psql(
  args,
  { asOwner = false, asApp = false, database = null, quiet = false, allowFailure = false } = {},
) {
  requirePsql();
  const role = asApp ? 'app' : asOwner ? 'owner' : 'super';
  const user = role === 'app' ? cfg.appUser : role === 'owner' ? cfg.ownerUser : cfg.superUser;
  const password =
    role === 'app' ? cfg.appPassword : role === 'owner' ? cfg.ownerPassword : cfg.superPassword;
  const target = database ?? (role === 'super' ? 'postgres' : cfg.database);

  const finalArgs = [
    '-X',
    '-v',
    'ON_ERROR_STOP=1',
    '-h',
    cfg.host,
    '-p',
    cfg.port,
    '-U',
    user,
    '-d',
    target,
    ...args,
  ];

  const result = spawnSync(psqlBin, finalArgs, {
    encoding: 'utf8',
    env: { ...process.env, PGPASSWORD: password, PGCLIENTENCODING: 'UTF8' },
    stdio: quiet ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    maxBuffer: 64 * 1024 * 1024,
  });

  if (result.error) {
    if (allowFailure) return { ok: false, stdout: '', stderr: String(result.error) };
    fail(`Could not start psql: ${result.error.message}`);
  }
  const ok = result.status === 0;
  if (!ok && !allowFailure) {
    const detail = (result.stderr ?? '').trim();
    fail(
      `psql failed (exit ${result.status}).\n${detail ? `  ${detail.split('\n').join('\n  ')}\n` : ''}` +
        connectionHint(),
    );
  }
  return { ok, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
}

function query(sql, options = {}) {
  const result = psql(['-t', '-A', '-c', sql], { ...options, quiet: true, allowFailure: true });
  return result.ok ? result.stdout.trim() : null;
}

function connectionHint() {
  return (
    c.dim('  Check:\n') +
    c.dim(`    host ${cfg.host}:${cfg.port} · db ${cfg.database} · superuser ${cfg.superUser}\n`) +
    c.dim('    PGSUPERPASSWORD=<postgres password> pnpm db:up   (or set it in .env)\n')
  );
}

function migrations() {
  const dir = path.join(root, 'db', 'migrations');
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((file) => file.endsWith('.sql'))
    .sort();
}

function seeds() {
  const dir = path.join(root, 'db', 'seeds');
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((file) => file.endsWith('.sql'))
    .sort();
}

function runSqlFile(filePath, options = {}) {
  return psql(['-f', filePath], options);
}

// ---------------------------------------------------------------------------
// Docker detection (used when the developer has Docker Desktop; otherwise the
// local PostgreSQL server is used — the documented path for this machine).
// ---------------------------------------------------------------------------
function hasDocker() {
  const probe = spawnSync('docker', ['compose', 'version'], { encoding: 'utf8', shell: isWindows });
  return probe.status === 0;
}

function composeFileExists() {
  return (
    existsSync(path.join(root, 'infra', 'docker-compose.yml')) ||
    existsSync(path.join(root, 'docker-compose.yml'))
  );
}

function dockerCompose(args) {
  return new Promise((resolve) => {
    const child = spawn('docker', ['compose', ...args], {
      cwd: root,
      stdio: 'inherit',
      shell: isWindows,
    });
    child.on('close', (code) => resolve(code ?? 1));
  });
}

// ETARKARI_DB_NO_DOCKER=1 forces the local-server path even when Docker is
// present. CI needs it (T11.01): the runner has Docker and the repo has a
// compose file, so `db:verify` -> reset -> up would otherwise start a
// compose PostGIS competing with the CI service container for port 5432,
// and verify would test whichever database won the race.
const usingDocker = process.env.ETARKARI_DB_NO_DOCKER !== '1' && hasDocker() && composeFileExists();

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------
async function up() {
  assertProductionPasswords({ app: true, superuser: true });
  if (usingDocker) {
    step('Starting PostGIS container (docker compose)');
    const code = await dockerCompose(['up', '-d', 'db']);
    if (code !== 0) fail('docker compose up failed.');
    step('Waiting for the database to accept connections');
    for (let attempt = 0; attempt < 60; attempt += 1) {
      const ready = query('SELECT 1', { allowFailure: true });
      if (ready === '1') break;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    step('PostGIS container is up');
  } else if (hasDocker()) {
    note('Docker is installed but infra/docker-compose.yml was not found; using the local server.');
  }

  step(`Ensuring roles and database "${cfg.database}" on ${cfg.host}:${cfg.port}`);
  const ping = query('SELECT version()');
  if (!ping) fail(`Cannot reach PostgreSQL.${connectionHint()}`);
  note(ping.split(',')[0]);

  const postgisAvailable = query(
    "SELECT count(*) FROM pg_available_extensions WHERE name IN ('postgis','citext','pg_trgm')",
  );
  if (postgisAvailable !== '3') {
    fail(
      'PostGIS, citext and pg_trgm must be installed on this PostgreSQL server.\n' +
        c.dim('  Windows: re-run the PostgreSQL installer and tick PostGIS, or use Docker.'),
    );
  }

  // Roles: owner runs migrations, app_backend is least privilege (Rule R7).
  const roleSql = (role, password) => `
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${role}') THEN
        CREATE ROLE ${role} LOGIN PASSWORD '${password}' NOSUPERUSER NOCREATEDB NOCREATEROLE;
      ELSE
        ALTER ROLE ${role} WITH LOGIN PASSWORD '${password}';
      END IF;
    END $$;`;
  psql(['-c', roleSql(cfg.ownerUser, cfg.ownerPassword)]);
  psql(['-c', roleSql(cfg.appUser, cfg.appPassword)]);

  const databaseExists = query(`SELECT 1 FROM pg_database WHERE datname = '${cfg.database}'`);
  if (databaseExists !== '1') {
    psql(['-c', `CREATE DATABASE ${cfg.database} OWNER ${cfg.ownerUser}`]);
    note(`created database ${cfg.database}`);
  } else {
    psql(['-c', `ALTER DATABASE ${cfg.database} OWNER TO ${cfg.ownerUser}`]);
  }

  step('Installing extensions (owner role)');
  psql(
    [
      '-c',
      'CREATE EXTENSION IF NOT EXISTS postgis; CREATE EXTENSION IF NOT EXISTS citext; ' +
        'CREATE EXTENSION IF NOT EXISTS pg_trgm;',
    ],
    { database: cfg.database },
  );

  step('Granting schema access');
  psql(
    [
      '-c',
      `GRANT ALL ON SCHEMA public TO ${cfg.ownerUser};
       GRANT USAGE ON SCHEMA public TO ${cfg.appUser};
       ALTER DEFAULT PRIVILEGES FOR ROLE ${cfg.ownerUser} IN SCHEMA public
         GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${cfg.appUser};
       ALTER DEFAULT PRIVILEGES FOR ROLE ${cfg.ownerUser} IN SCHEMA public
         GRANT USAGE, SELECT ON SEQUENCES TO ${cfg.appUser};`,
    ],
    { database: cfg.database },
  );

  console.log(`\n${c.green('✔')} Database ready: ${cfg.database} (PostGIS, citext, pg_trgm)`);
  note(`owner=${cfg.ownerUser}  app=${cfg.appUser}  ${cfg.host}:${cfg.port}`);
  note('next: pnpm db:migrate && pnpm db:seed && pnpm db:test');
}

function status() {
  requirePsql();
  step(`Connecting as ${cfg.appUser} to ${cfg.database}`);
  const appCheck = query(
    "SELECT current_user || ' | ' || current_database() || ' | postgis ' || " +
      "COALESCE((SELECT extversion FROM pg_extension WHERE extname = 'postgis'), 'missing')",
    { asApp: true, database: cfg.database, allowFailure: true },
  );

  if (!appCheck) {
    // app role may not exist yet: report honestly instead of pretending.
    console.log(`${c.yellow('!')} app role cannot connect yet — run \`pnpm db:up\` first.`);
    console.log(connectionHint());
    process.exit(1);
  }
  console.log(`  ${appCheck}`);

  const applied = query('SELECT count(*) FROM schema_migrations', {
    database: cfg.database,
    asOwner: true,
  });
  console.log(`  migrations applied: ${applied ?? '0 (schema_migrations not created yet)'}`);

  const tables = query(
    "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'",
    { database: cfg.database, asOwner: true },
  );
  console.log(`  public tables: ${tables ?? '0'}`);
}

/**
 * Production guard (T11.03): the cfg defaults above are published
 * development passwords. Locally they are convenient; against a real
 * database they would create owner/app roles anyone can log in as.
 * Bootstrap and migrate therefore refuse to run in production/staging
 * unless the passwords were explicitly supplied via the environment.
 */
function assertProductionPasswords({ app = false, superuser = false } = {}) {
  if (process.env.NODE_ENV !== 'production' && process.env.NODE_ENV !== 'staging') return;
  const missing = [];
  // Unset, or set to the published development default (e.g. via a
  // stray repo .env the loader picked up): both are refused.
  if (!process.env.DB_OWNER_PASSWORD || process.env.DB_OWNER_PASSWORD === 'etarkari_owner_dev_pw') {
    missing.push('DB_OWNER_PASSWORD');
  }
  if (
    app &&
    (!process.env.DB_APP_PASSWORD || process.env.DB_APP_PASSWORD === 'app_backend_dev_pw')
  ) {
    missing.push('DB_APP_PASSWORD');
  }
  if (superuser && !process.env.PGSUPERPASSWORD) missing.push('PGSUPERPASSWORD');
  if (missing.length > 0) {
    fail(
      `Refusing to run with NODE_ENV=${process.env.NODE_ENV} and unset ${missing.join(', ')}: ` +
        'the built-in defaults are published development passwords.',
    );
  }
}

function migrate({ database = cfg.database } = {}) {
  assertProductionPasswords();
  const files = migrations();
  if (files.length === 0) {
    note('db/migrations is empty — Phase 1 adds 0001_baseline.sql.');
    return;
  }

  psql(
    [
      '-c',
      `CREATE TABLE IF NOT EXISTS schema_migrations (
         version    TEXT PRIMARY KEY,
         applied_at TIMESTAMPTZ NOT NULL DEFAULT now(),
         checksum   TEXT NOT NULL
       );`,
    ],
    { asOwner: true, database },
  );

  let appliedCount = 0;
  for (const file of files) {
    const version = file.replace(/\.sql$/, '');
    const already = query(`SELECT 1 FROM schema_migrations WHERE version = '${version}'`, {
      asOwner: true,
      database,
    });
    if (already === '1') {
      note(`skip ${version} (already applied)`);
      continue;
    }

    step(`applying ${version}`);
    psql(['-1', '-f', path.join(root, 'db', 'migrations', file)], {
      asOwner: true,
      database,
    });
    const checksum = createHash('sha256')
      .update(readFileSync(path.join(root, 'db', 'migrations', file)))
      .digest('hex');
    psql(
      [
        '-c',
        `INSERT INTO schema_migrations(version, checksum) VALUES ('${version}', '${checksum ?? 'n/a'}')`,
      ],
      { asOwner: true, database },
    );
    appliedCount += 1;
  }

  console.log(`\n${c.green('✔')} migrations: ${appliedCount} applied, ${files.length} total`);
}

/**
 * Production reference seed (T11.10): categories + platform settings
 * only, from db/seeds-reference/. Unlike `seed` this is *allowed* in
 * production — that is its whole purpose — so it carries the
 * production-password guard instead, and the SQL itself refuses when
 * demo-seed users/stores are present. Idempotent
 * (ON CONFLICT DO NOTHING): re-running restores missing reference
 * rows and never overwrites an admin-edited value.
 */
function seedReference({ database = cfg.database } = {}) {
  assertProductionPasswords();
  const dir = path.join(root, 'db', 'seeds-reference');
  const files = existsSync(dir)
    ? readdirSync(dir)
        .filter((file) => file.endsWith('.sql'))
        .sort()
    : [];
  if (files.length === 0) fail('db/seeds-reference is empty — nothing to seed.');
  for (const file of files) {
    step(`seeding reference ${file}`);
    runSqlFile(path.join(dir, file), { asOwner: true, database });
  }
  const categories = query('SELECT count(*) FROM categories', { asOwner: true, database });
  const settings = query('SELECT count(*) FROM platform_settings', {
    asOwner: true,
    database,
  });
  console.log(
    `\n${c.green('✔')} reference data present: ${categories} categories, ${settings} platform settings`,
  );
  note('no users, stores, riders, products or banners were seeded — by design');
}

function seed({ database = cfg.database } = {}) {
  if (process.env.NODE_ENV === 'production') {
    fail('Refusing to load seeds with NODE_ENV=production (Playbook 1.3).');
  }
  const files = seeds();
  if (files.length === 0) {
    note('db/seeds is empty — Phase 1 adds seed_demo.sql.');
    return;
  }
  for (const file of files) {
    step(`seeding ${file}`);
    runSqlFile(path.join(root, 'db', 'seeds', file), { asOwner: true, database });
  }
  // Demo rider KYC numbers are encrypted with the API's keyring
  // (scripts/seed-rider-kyc.mjs) so seeded riders decrypt like real
  // ones; dummy bytes in the SQL are only placeholders until here.
  step('encrypting demo rider KYC numbers');
  const kycEnv = { ...process.env };
  const apiEnv = path.join(root, 'apps/api/.env');
  if (existsSync(apiEnv)) {
    for (const line of readFileSync(apiEnv, 'utf8').split(/\r?\n/)) {
      const match = /^\s*(ENCRYPTION_KEY|ENCRYPTION_KEY_VERSION|HMAC_KEY)\s*=\s*(.*)$/.exec(line);
      if (match && kycEnv[match[1]] === undefined) kycEnv[match[1]] = match[2].trim();
    }
  }
  const kyc = spawnSync(process.execPath, [path.join(root, 'scripts/seed-rider-kyc.mjs')], {
    encoding: 'utf8',
    env: kycEnv,
  });
  if (kyc.status !== 0) fail(`seed-rider-kyc failed: ${(kyc.stderr ?? '').trim()}`);
  psql(['-c', kyc.stdout], { asOwner: true, database });
  console.log(`\n${c.green('✔')} seeds loaded`);
}

/**
 * Runs every SQL suite in db/tests.
 *
 * Each suite is a standalone psql script that prints its own
 *   "N passed, M failed, T total"
 * summary line (Phase 1 established that format; the Phase 2 suites reuse the
 * same harness rather than inventing a second one). Suites are independent
 * files, so one file having a bad day cannot hide another file's result: every
 * file is run, every summary is parsed, and the command fails if *any* file
 * fails or prints no summary.
 *
 * `sql_tests_v5.sql` writes test orders and payouts into the database it runs
 * against (see its header). That is why the e2e suite uses a separate database.
 */
function test() {
  const dir = path.join(root, 'db', 'tests');
  const files = existsSync(dir)
    ? readdirSync(dir)
        // Only the assertion suites belong here. hardening_check.sql and
        // concurrency.mjs are separate commands with their own reporting, so
        // they must not be pulled in by a blanket *.sql glob.
        .filter((file) => file === 'sql_tests_v5.sql' || file.endsWith('.test.sql'))
        // sql_tests_v5.sql is the Phase 1 suite; 000N_*.test.sql files are the
        // migration-specific suites added from Phase 2 onwards.
        .sort((a, b) => a.localeCompare(b))
    : [];

  if (files.length === 0) {
    note('db/tests is empty — Phase 1 adds sql_tests_v5.sql.');
    return;
  }

  let passed = 0;
  const problems = [];

  for (const name of files) {
    step(`running ${name}`);
    const result = psql(['-f', path.join(dir, name)], {
      asOwner: true,
      database: cfg.database,
      quiet: true,
      allowFailure: true,
    });
    const output = `${result.stdout}\n${result.stderr}`;
    const summary = output.match(/(\d+)\s+passed,\s*(\d+)\s+failed,\s*(\d+)\s+total/i);
    const lines = output.trim().split('\n');
    const failLines = lines.filter((line) => /^FAIL\b/.test(line.trim()));
    if (failLines.length > 0) {
      console.log(`${c.red(name)}`);
      console.log(failLines.join('\n'));
    }
    console.log(`  ${summary ? summary[0] : lines.slice(-6).join('\n')}`);

    if (!result.ok) {
      problems.push(`${name}: psql exited non-zero`);
    }
    if (!summary) {
      problems.push(`${name}: no summary line (expected "N passed, M failed, T total")`);
      continue;
    }
    passed += Number(summary[1]);
    if (Number(summary[2]) !== 0) problems.push(`${name}: ${summary[2]} failures`);
  }

  if (problems.length > 0) {
    fail(`SQL tests failed:\n  ${problems.join('\n  ')}`);
  }
  console.log(
    `\n${c.green('✔')} SQL tests green (0 failed, ${passed} passed across ${files.length} suites)`,
  );
}

function hardening() {
  const file = path.join(root, 'db', 'tests', 'hardening_check.sql');
  if (!existsSync(file)) {
    note('db/tests/hardening_check.sql not present yet — Phase 1 adds it.');
    return;
  }
  step('running the least-privilege check');
  // Run as the superuser: the script does `SET ROLE app_backend`, which only a
  // superuser (or a member of that role) may do. Wrapped in a transaction that
  // is always rolled back, so the checks cannot leave orders, wallet balances
  // or role grants behind in the working database.
  const result = psql(['-c', 'BEGIN', '-f', file, '-c', 'ROLLBACK'], {
    database: cfg.database,
    quiet: true,
    allowFailure: true,
  });
  const output = `${result.stdout}\n${result.stderr}`;
  const pass = (output.match(/^PASS\b/gm) ?? []).length;
  const failCount = (output.match(/^FAIL\b/gm) ?? []).length;
  console.log(
    output
      .trim()
      .split('\n')
      .filter((line) => /^(PASS|FAIL)/.test(line))
      .join('\n'),
  );
  if (failCount > 0) fail(`${failCount} hardening checks failed (${pass} passed).`);
  // An aborted script (mutated seed state, missing fixture) prints no FAIL
  // lines and would otherwise report "0 checks passed" with exit 0 — a green
  // gate that checked nothing. Zero passes is a failure, not a pass.
  if (pass === 0)
    fail('hardening check produced no PASS lines; the script aborted. See output above.');
  console.log(`\n${c.green('✔')} hardening: ${pass} checks passed`);
}

async function concurrency() {
  const script = path.join(root, 'db', 'tests', 'concurrency.mjs');
  if (!existsSync(script)) {
    note('db/tests/concurrency.mjs not present yet — Phase 1 adds it.');
    return;
  }
  step('running parallel-session race tests');
  const { runConcurrency } = await import(pathToFileURL(script).href);
  const result = await runConcurrency({
    psqlBin,
    host: cfg.host,
    port: cfg.port,
    user: cfg.ownerUser,
    password: cfg.ownerPassword,
    database: cfg.database,
  });
  console.log(result.lines.join('\n'));
  if (result.failed > 0) {
    fail(`${result.failed} concurrency checks failed (${result.passed} passed).`);
  }
  console.log(`\n${c.green('✔')} concurrency: ${result.passed} checks passed`);
}

async function reset() {
  if (process.env.NODE_ENV === 'production') {
    fail('Refusing to reset with NODE_ENV=production.');
  }
  step(`dropping schema public in ${cfg.database}`);
  psql(['-c', 'DROP SCHEMA public CASCADE; CREATE SCHEMA public;'], {
    asOwner: true,
    database: cfg.database,
  });
  // Dropping `public` also drops the extensions installed into it (PostGIS,
  // citext, pg_trgm), and only the superuser may reinstall them. `up` is
  // idempotent and restores the extensions and schema grants.
  await up();
  migrate();
  seed();
}

/**
 * Test database: `etarkari_test`.
 *
 * The e2e suite must never run against the development database. Two reasons,
 * both verified in T2.00:
 *   - `db/tests/sql_tests_v5.sql` permanently mutates whatever database it runs
 *     against (it approves a rider and suspends a store).
 *   - e2e specs truncate tables between cases, which would destroy seed data a
 *     human is looking at.
 *
 * Creating and dropping a database needs the superuser connection: neither
 * `etarkari_owner` nor `app_backend` has CREATEDB, which is deliberate.
 */
const testDatabase = process.env.TEST_DATABASE ?? 'etarkari_test';

async function testCreate() {
  if (process.env.NODE_ENV === 'production') {
    fail('Refusing to create a test database with NODE_ENV=production.');
  }
  if (testDatabase === cfg.database) {
    fail(
      `TEST_DATABASE (${testDatabase}) must differ from DATABASE (${cfg.database}); ` +
        'the e2e suite truncates tables.',
    );
  }

  step(`creating database "${testDatabase}"`);
  const exists = query(`SELECT 1 FROM pg_database WHERE datname = '${testDatabase}'`);
  if (exists === '1') {
    note('already exists - dropping it first so every run starts clean');
    psql(['-c', `DROP DATABASE IF EXISTS ${testDatabase} WITH (FORCE)`]);
  }
  // Owned by the migration role so migrations can create objects in it.
  psql(['-c', `CREATE DATABASE ${testDatabase} OWNER ${cfg.ownerUser}`]);

  step('installing extensions (superuser only)');
  psql(
    [
      '-c',
      'CREATE EXTENSION IF NOT EXISTS postgis',
      '-c',
      'CREATE EXTENSION IF NOT EXISTS citext',
      '-c',
      'CREATE EXTENSION IF NOT EXISTS pg_trgm',
    ],
    { database: testDatabase },
  );

  step('applying schema grants');
  psql(
    [
      '-c',
      `GRANT ALL ON SCHEMA public TO ${cfg.ownerUser};
       GRANT USAGE ON SCHEMA public TO ${cfg.appUser};
       ALTER DEFAULT PRIVILEGES FOR ROLE ${cfg.ownerUser} IN SCHEMA public
         GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${cfg.appUser};
       ALTER DEFAULT PRIVILEGES FOR ROLE ${cfg.ownerUser} IN SCHEMA public
         GRANT USAGE, SELECT ON SEQUENCES TO ${cfg.appUser};`,
    ],
    { database: testDatabase },
  );

  migrate({ database: testDatabase });

  console.log(`\n${c.green('OK')} test database ready: ${testDatabase} (schema only, no seed)`);
  note('point the e2e suite at it:');
  note(
    `  TEST_DATABASE_URL=postgres://${cfg.appUser}:<pw>@${cfg.host}:${cfg.port}/${testDatabase}`,
  );
  note(
    `  TEST_MIGRATION_DATABASE_URL=postgres://${cfg.ownerUser}:<pw>@${cfg.host}:${cfg.port}/${testDatabase}`,
  );
  note('the e2e helper seeds its own users through the owner connection.');
}

function testDrop() {
  if (process.env.NODE_ENV === 'production') {
    fail('Refusing to drop a test database with NODE_ENV=production.');
  }
  if (testDatabase === cfg.database) {
    fail(`TEST_DATABASE (${testDatabase}) must differ from DATABASE (${cfg.database}).`);
  }
  step(`dropping database "${testDatabase}"`);
  psql(['-c', `DROP DATABASE IF EXISTS ${testDatabase} WITH (FORCE)`]);
  console.log(`\n${c.green('OK')} test database dropped: ${testDatabase}`);
}

async function down() {
  if (usingDocker) {
    step('stopping the PostGIS container');
    const code = await dockerCompose(['down']);
    process.exit(code);
  }
  note('No Docker compose stack in use — your local PostgreSQL service is untouched.');
  note('Stop it with:  Get-Service postgresql* | Stop-Service   (Windows)');
}

async function logs() {
  if (usingDocker) {
    step('following container logs');
    await dockerCompose(['logs', '-f', 'postgres']);
    return;
  }
  note('Container logs are only available when running through Docker.');
  note('Local server log: C:\\Program Files\\PostgreSQL\\<ver>\\data\\log');
}

async function verify() {
  // A verification run has to start from a known state: the seed is not
  // idempotent, so re-seeding an existing database legitimately fails. Rebuild
  // instead of guessing what is already there (reset refuses in production).
  note('verify rebuilds the database from scratch: schema, migrations, seed — dev only');
  await reset();
  test();
  hardening();
  await concurrency();
  console.log(`\n${c.bold(c.green('✔✔ Phase 1 exit checks complete'))}`);
}

const commands = {
  up,
  down,
  logs,
  status,
  migrate,
  seed,
  'seed-reference': seedReference,
  test,
  reset,
  verify,
  hardening: async () => hardening(),
  concurrency: async () => concurrency(),
  'test-create': testCreate,
  'test-drop': testDrop,
  help: async () => {
    console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('*/')[0]);
  },
};

const command = process.argv[2] ?? 'help';
const handler = commands[command];
if (!handler) {
  console.error(`Unknown command: ${command}\n`);
  console.error(`Available: ${Object.keys(commands).join(', ')}`);
  process.exit(1);
}

if (envFile) note(`env: ${path.relative(root, envFile)}`);
try {
  await handler();
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}
