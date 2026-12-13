import { describe, expect, it, vi } from 'vitest';
import {
  parseCreateAdminArgs,
  runCreateAdmin,
  type CreateAdminArgs,
} from '../scripts/create-admin-lib.js';

/**
 * The create-admin CLI's refusals.
 *
 * Creating an admin is the most privileged operator action in the system;
 * the tests pin the ways it must refuse — password on argv, production
 * without confirmation, missing owner connection, weak password — and that
 * every refusal happens before a password is read or a connection opened.
 * The happy path against a real database is in `create-admin.e2e.test.ts`.
 */

const ARGS: CreateAdminArgs = {
  phone: '+9779812345678',
  email: 'admin@example.com',
  name: 'Site Admin',
  confirmProduction: false,
};

describe('parseCreateAdminArgs', () => {
  it('parses the documented invocation and normalizes the phone', () => {
    expect(
      parseCreateAdminArgs([
        '--phone',
        '09812345678',
        '--email',
        'admin@example.com',
        '--name',
        'Site Admin',
      ]),
    ).toEqual(ARGS);
  });

  it('accepts --flag=value and --confirm-production', () => {
    expect(
      parseCreateAdminArgs([
        '--phone=+9779812345678',
        '--email=admin@example.com',
        '--name=Site Admin',
        '--confirm-production',
      ]),
    ).toEqual({ ...ARGS, confirmProduction: true });
  });

  it('refuses a password argument with an exposure warning', () => {
    expect(() =>
      parseCreateAdminArgs([
        '--phone',
        '+9779812345678',
        '--email',
        'admin@example.com',
        '--name',
        'Site Admin',
        '--password',
        'hunter2hunter2',
      ]),
    ).toThrow(/Refusing --password/);
  });

  it('refuses unknown arguments, missing values and invalid fields', () => {
    expect(() => parseCreateAdminArgs(['--role', 'admin'])).toThrow(/Unknown argument/);
    expect(() => parseCreateAdminArgs(['--phone'])).toThrow(/needs a value/);
    expect(() =>
      parseCreateAdminArgs(['--phone', '123', '--email', 'a@b.example', '--name', 'Site Admin']),
    ).toThrow(/not a valid Nepali mobile/);
    expect(() =>
      parseCreateAdminArgs([
        '--phone',
        '+9779812345678',
        '--email',
        'not-an-email',
        '--name',
        'Site Admin',
      ]),
    ).toThrow(/not a valid email/);
    expect(() => parseCreateAdminArgs(['--phone', '+9779812345678'])).toThrow(/all required/);
  });

  it('answers --help without requiring the other arguments', () => {
    expect(parseCreateAdminArgs(['--help'])).toBe('help');
  });
});

describe('runCreateAdmin refusals', () => {
  function deps(env: NodeJS.ProcessEnv) {
    return {
      env,
      readPassword: vi.fn(async () => 'a-strong-password'),
      print: vi.fn(),
    };
  }

  it('refuses production without --confirm-production, before reading a password', async () => {
    const d = deps({ NODE_ENV: 'production', MIGRATION_DATABASE_URL: 'postgres://x' });
    await expect(runCreateAdmin(ARGS, d)).rejects.toThrow(/NODE_ENV=production/);
    expect(d.readPassword).not.toHaveBeenCalled();
  });

  it('refuses without MIGRATION_DATABASE_URL and never falls back to DATABASE_URL', async () => {
    const d = deps({ NODE_ENV: 'development', DATABASE_URL: 'postgres://app' });
    await expect(runCreateAdmin(ARGS, d)).rejects.toThrow(/MIGRATION_DATABASE_URL is not set/);
    expect(d.readPassword).not.toHaveBeenCalled();
  });

  it('refuses a weak password before opening a connection', async () => {
    const d = deps({ NODE_ENV: 'development', MIGRATION_DATABASE_URL: 'postgres://invalid' });
    d.readPassword = vi.fn(async () => 'password123');
    await expect(runCreateAdmin(ARGS, d)).rejects.toThrow(/does not meet the policy/);
    expect(d.print).not.toHaveBeenCalled();
  });

  it('refuses a password containing the admin phone', async () => {
    const d = deps({ NODE_ENV: 'development', MIGRATION_DATABASE_URL: 'postgres://invalid' });
    d.readPassword = vi.fn(async () => 'x9812345678y!');
    await expect(runCreateAdmin(ARGS, d)).rejects.toThrow(/password_contains_phone/);
  });
});
