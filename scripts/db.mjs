#!/usr/bin/env node
/**
 * E-Tarkari database CLI — one command per intent (Playbook 0.4 / 1.1).
 *
 *   pnpm db:up        create the database, roles and extensions
 *   pnpm db:status    prove the app role can connect
 *   pnpm db:migrate   apply db/migrations/*.sql in order (forward-only)
 *   pnpm db:seed      load db/seeds/*.sql (refuses in production)
 *   pnpm db:test      run db/tests/sql_tests_v5.sql, fail unless "0 failed"
 *   pnpm db:reset     drop and rebuild schema, then migrate + seed
 *   pnpm db:verify    migrate -> seed -> sql tests -> hardening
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
import { fileURLToPath } from 'node:url';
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

/** Runs psql. `asOwner` connects as the migration role, otherwise as the superuser. */
function psql(
  args,
  { asOwner = false, database = null, quiet = false, allowFailure = false } = {},
) {
  requirePsql();
  const user = asOwner ? cfg.ownerUser : cfg.superUser;
  const password = asOwner ? cfg.ownerPassword : cfg.superPassword;
  const target = database ?? (asOwner ? cfg.database : 'postgres');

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

const usingDocker = hasDocker() && composeFileExists();

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------
async function up() {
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
      "(SELECT CASE WHEN count(*) > 0 THEN extversion ELSE 'missing' END FROM pg_extension WHERE extname = 'postgis')",
    { asOwner: false, database: cfg.database, allowFailure: true },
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

function migrate() {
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
    { asOwner: true, database: cfg.database },
  );

  let appliedCount = 0;
  for (const file of files) {
    const version = file.replace(/\.sql$/, '');
    const already = query(`SELECT 1 FROM schema_migrations WHERE version = '${version}'`, {
      asOwner: true,
      database: cfg.database,
    });
    if (already === '1') {
      note(`skip ${version} (already applied)`);
      continue;
    }

    step(`applying ${version}`);
    psql(['-1', '-f', path.join(root, 'db', 'migrations', file)], {
      asOwner: true,
      database: cfg.database,
    });
    const checksum = createHash('sha256')
      .update(readFileSync(path.join(root, 'db', 'migrations', file)))
      .digest('hex');
    psql(
      [
        '-c',
        `INSERT INTO schema_migrations(version, checksum) VALUES ('${version}', '${checksum ?? 'n/a'}')`,
      ],
      { asOwner: true, database: cfg.database },
    );
    appliedCount += 1;
  }

  console.log(`\n${c.green('✔')} migrations: ${appliedCount} applied, ${files.length} total`);
}

function seed() {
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
    runSqlFile(path.join(root, 'db', 'seeds', file), { asOwner: true, database: cfg.database });
  }
  console.log(`\n${c.green('✔')} seeds loaded`);
}

function test() {
  const file = path.join(root, 'db', 'tests', 'sql_tests_v5.sql');
  if (!existsSync(file)) {
    note('db/tests/sql_tests_v5.sql not present yet — Phase 1 adds it.');
    return;
  }
  step('running the SQL test suite');
  const result = psql(['-f', file], {
    asOwner: true,
    database: cfg.database,
    quiet: true,
    allowFailure: true,
  });
  const output = `${result.stdout}\n${result.stderr}`;
  const summary = output.match(/(\d+)\s+passed,\s*(\d+)\s+failed,\s*(\d+)\s+total/i);
  const lines = output.trim().split('\n');
  const failures = lines.filter((line) => /^FAIL\b/.test(line.trim()));
  if (failures.length > 0) console.log(failures.join('\n'));
  console.log(summary ? summary[0] : lines.slice(-6).join('\n'));

  if (!result.ok || !summary) {
    fail('The SQL suite did not print a summary line (expected "N passed, M failed, T total").');
  }
  if (Number(summary[2]) !== 0) fail(`SQL tests failed: ${summary[2]} failures.`);
  console.log(`\n${c.green('✔')} SQL tests green (0 failed, ${summary[1]} passed)`);
}

function hardening() {
  const file = path.join(root, 'db', 'tests', 'hardening_check.sql');
  if (!existsSync(file)) {
    note('db/tests/hardening_check.sql not present yet — Phase 1 adds it.');
    return;
  }
  step('running the least-privilege check');
  const result = psql(['-f', file], {
    asOwner: true,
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
  console.log(`\n${c.green('✔')} hardening: ${pass} checks passed`);
}

function concurrency() {
  const script = path.join(root, 'db', 'tests', 'concurrency_tests.sh');
  if (!existsSync(script)) {
    note('db/tests/concurrency_tests.sh not present yet — Phase 1 adds it.');
    return;
  }
  const bash = isWindows ? 'C:\\Program Files\\Git\\bin\\bash.exe' : 'bash';
  if (isWindows && !existsSync(bash)) {
    fail('Git Bash is required to run the concurrency tests on Windows.');
  }
  step('running parallel-session race tests');
  const psqlCommand = `"${psqlBin}" -X -h ${cfg.host} -p ${cfg.port} -U ${cfg.ownerUser} -d ${cfg.database} -q -tA`;
  const result = spawnSync(bash, [script], {
    encoding: 'utf8',
    stdio: 'inherit',
    cwd: root,
    env: { ...process.env, PSQL: psqlCommand, PGPASSWORD: cfg.ownerPassword },
  });
  if (result.status !== 0) fail('concurrency tests failed');
  console.log(`\n${c.green('✔')} concurrency tests green`);
}

function reset() {
  if (process.env.NODE_ENV === 'production') {
    fail('Refusing to reset with NODE_ENV=production.');
  }
  step(`dropping schema public in ${cfg.database}`);
  psql(['-c', 'DROP SCHEMA public CASCADE; CREATE SCHEMA public;'], {
    asOwner: true,
    database: cfg.database,
  });
  psql(
    [
      '-c',
      `GRANT ALL ON SCHEMA public TO ${cfg.ownerUser};
       GRANT USAGE ON SCHEMA public TO ${cfg.appUser};`,
    ],
    { asOwner: true, database: cfg.database },
  );
  migrate();
  seed();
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

function verify() {
  migrate();
  seed();
  test();
  hardening();
  concurrency();
  console.log(`\n${c.bold(c.green('✔✔ Phase 1 exit checks complete'))}`);
}

const commands = {
  up,
  down,
  logs,
  status,
  migrate,
  seed,
  test,
  reset,
  verify,
  hardening: async () => hardening(),
  concurrency: async () => concurrency(),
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
