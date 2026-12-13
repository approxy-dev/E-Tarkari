import { execFile } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PasswordService } from '../src/crypto/password.service.js';
import {
  databaseAvailable,
  openTestDb,
  releaseUsers,
  testOwnerDatabaseUrl,
  uniquePhone,
  type TestDb,
} from './db-test-helper.js';

/**
 * The create-admin CLI, spawned the way an operator runs it.
 *
 * Unit tests cover the refusals; this proves the whole path — pnpm alias,
 * vite-node entry, stdin password, owner-role connection, the inserted row
 * — against the real test database, and that production without
 * `--confirm-production` creates nothing. Skips cleanly without the
 * database.
 */

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

const here = path.dirname(fileURLToPath(import.meta.url));
const apiDir = path.resolve(here, '..');
const PASSWORD = 'cli-created-admin-password';

interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

function runCli(args: string[], env: NodeJS.ProcessEnv, stdin: string): Promise<RunResult> {
  return new Promise((resolve) => {
    const child = execFile(
      'pnpm',
      ['create-admin', '--', ...args],
      { cwd: apiDir, env, timeout: 60_000 },
      (error, stdout, stderr) => {
        resolve({
          code: error ? ((error as { code?: number }).code ?? 1) : 0,
          stdout,
          stderr,
        });
      },
    );
    child.stdin?.end(stdin);
  });
}

describeDb('create-admin CLI (e2e)', () => {
  // Each test spawns the real CLI through pnpm + vite-node (over a second
  // before any work happens), so the default 5s unit timeout is too tight
  // when this file runs under the unit config; the e2e config allows 30s.
  const CLI_TIMEOUT = 60_000;

  let helper: TestDb;
  const createdUsers: string[] = [];
  const phones: string[] = [];

  beforeAll(() => {
    helper = openTestDb();
  });

  afterAll(async () => {
    await releaseUsers(helper, createdUsers);
    await helper.close();
  });

  it(
    'creates an active admin from a stdin password, printing no secret',
    async () => {
      const phone = uniquePhone();
      phones.push(phone);
      const email = `cli-admin-${phone.slice(-6)}@example.com`;

      const result = await runCli(
        ['--phone', phone, '--email', email, '--name', 'CLI Admin'],
        {
          ...process.env,
          NODE_ENV: 'test',
          MIGRATION_DATABASE_URL: testOwnerDatabaseUrl,
        },
        `${PASSWORD}\n`,
      );

      expect(result.code).toBe(0);
      expect(result.stdout).toContain('Created admin');
      expect(result.stdout).not.toContain(PASSWORD);
      expect(result.stderr).not.toContain(PASSWORD);

      const rows = await helper.query<{
        id: string;
        role: string;
        status: string;
        phone_verified: boolean;
        password_hash: string;
      }>(
        `SELECT id, role, status, phone_verified_at IS NOT NULL AS phone_verified, password_hash
         FROM users WHERE phone = $1 AND deleted_at IS NULL`,
        [phone],
      );
      expect(rows).toHaveLength(1);
      const row = rows[0] as (typeof rows)[number];
      createdUsers.push(row.id);
      expect(row.role).toBe('admin');
      expect(row.status).toBe('active');
      expect(row.phone_verified).toBe(true);
      await expect(new PasswordService().verify(row.password_hash, PASSWORD)).resolves.toBe(true);

      const audits = await helper.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM audit_logs
        WHERE actor_user_id = $1 AND action = 'auth.admin_created'`,
        [row.id],
      );
      expect(Number(audits[0]?.count)).toBe(1);
    },
    CLI_TIMEOUT,
  );

  it(
    'refuses production without --confirm-production and creates nothing',
    async () => {
      const phone = uniquePhone();
      phones.push(phone);
      const result = await runCli(
        ['--phone', phone, '--email', 'prod-admin@example.com', '--name', 'Prod Admin'],
        {
          ...process.env,
          NODE_ENV: 'production',
          MIGRATION_DATABASE_URL: testOwnerDatabaseUrl,
        },
        `${PASSWORD}\n`,
      );

      expect(result.code).not.toBe(0);
      expect(result.stderr).toContain('NODE_ENV=production');
      const rows = await helper.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM users WHERE phone = $1 AND deleted_at IS NULL`,
        [phone],
      );
      expect(Number(rows[0]?.count)).toBe(0);
    },
    CLI_TIMEOUT,
  );

  it(
    'refuses a duplicate phone without creating a second admin',
    async () => {
      const phone = uniquePhone();
      phones.push(phone);
      const env = {
        ...process.env,
        NODE_ENV: 'test',
        MIGRATION_DATABASE_URL: testOwnerDatabaseUrl,
      };
      const first = await runCli(
        [
          '--phone',
          phone,
          '--email',
          `dup1-${phone.slice(-6)}@example.com`,
          '--name',
          'First Admin',
        ],
        env,
        `${PASSWORD}\n`,
      );
      expect(first.code).toBe(0);
      const rows = await helper.query<{ id: string }>(
        `SELECT id FROM users WHERE phone = $1 AND deleted_at IS NULL`,
        [phone],
      );
      if (rows[0]) createdUsers.push(rows[0].id);

      const second = await runCli(
        [
          '--phone',
          phone,
          '--email',
          `dup2-${phone.slice(-6)}@example.com`,
          '--name',
          'Second Admin',
        ],
        env,
        `${PASSWORD}\n`,
      );
      expect(second.code).not.toBe(0);
      expect(second.stderr).toContain('already uses that phone');
    },
    CLI_TIMEOUT,
  );
});
