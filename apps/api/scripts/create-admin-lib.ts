/**
 * Creates an admin account — the only way one comes to exist (spec D11).
 *
 * Usage:
 *   pnpm --filter @etarkari/api create-admin -- \
 *     --phone +9779812345678 --email admin@example.com --name "Site Admin"
 *
 * The password is prompted for with echo disabled (and confirmed), or read
 * as the first line of stdin when stdin is not a terminal, for provisioning
 * automation: `printf '%s' "$PW" | pnpm ... create-admin -- ...`. It is
 * never accepted as an argument — argv is visible in `ps` output and shell
 * history — and never read from an environment variable, which leaks through
 * `/proc/<pid>/environ` and child processes. It is never printed.
 *
 * The script connects with `MIGRATION_DATABASE_URL` (the owner role) and
 * nothing else: creating the first admin is an operator action, and the
 * runtime `app_backend` role must not be the one performing it. It refuses
 * to run with `NODE_ENV=production` unless `--confirm-production` is passed,
 * so a copied command cannot silently create an admin in production.
 */
import { randomUUID } from 'node:crypto';
import { normalizeNepaliPhone } from '@etarkari/shared/constants';
import pg from 'pg';
import type { AuditAction } from '../src/common/audit/audit.service.js';
import { maskPhone } from '../src/common/logging/mask.js';
import { checkPasswordPolicy } from '../src/crypto/password-policy.js';
import { PasswordService } from '../src/crypto/password.service.js';

export interface CreateAdminArgs {
  phone: string;
  email: string;
  name: string;
  confirmProduction: boolean;
}

const USAGE = [
  'Usage: create-admin --phone +97798XXXXXXXX --email admin@example.com --name "Full Name"',
  '                     [--confirm-production]',
  '',
  'Prompts for the password (no echo), or reads it from stdin when piped.',
  'The password is never accepted as an argument.',
].join('\n');

/**
 * Parses the arguments, rejecting anything unrecognized.
 *
 * A `--password` flag gets its own refusal rather than the generic unknown
 * argument: the operator who typed it has already put the password in shell
 * history, and the message should say so plainly enough that they rotate it.
 */
export function parseCreateAdminArgs(argv: string[]): CreateAdminArgs | 'help' {
  const values = new Map<string, string>();
  let confirmProduction = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] as string;
    if (arg === '--help' || arg === '-h') return 'help';
    if (arg === '--confirm-production') {
      confirmProduction = true;
      continue;
    }
    if (arg === '--password' || arg.startsWith('--password=')) {
      throw new Error(
        'Refusing --password: arguments are visible in process listings and shell history. ' +
          'Run without it and use the prompt, or pipe the password on stdin. ' +
          'If that password was real, treat it as exposed and choose another.',
      );
    }
    const match = /^--(phone|email|name)(?:=(.*))?$/.exec(arg);
    if (!match) throw new Error(`Unknown argument: ${arg}\n${USAGE}`);
    const key = match[1] as string;
    const value = match[2] ?? argv[i + 1];
    if (value === undefined || value.startsWith('--')) {
      throw new Error(`--${key} needs a value.\n${USAGE}`);
    }
    if (match[2] === undefined) i += 1;
    values.set(key, value);
  }

  const phoneRaw = values.get('phone');
  const email = values.get('email')?.trim();
  const name = values.get('name')?.trim();
  if (!phoneRaw || !email || !name) {
    throw new Error(`--phone, --email and --name are all required.\n${USAGE}`);
  }

  const phone = normalizeNepaliPhone(phoneRaw);
  if (phone === null) {
    throw new Error(`--phone ${JSON.stringify(phoneRaw)} is not a valid Nepali mobile number.`);
  }
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error(`--email ${JSON.stringify(email)} is not a valid email address.`);
  }
  if (name.length < 2 || name.length > 100) {
    throw new Error('--name must be 2–100 characters.');
  }

  return { phone, email, name, confirmProduction };
}

/** What the runner needs from its environment; injected so tests can fake it. */
export interface CreateAdminDeps {
  env: NodeJS.ProcessEnv;
  /** Reads the password (prompt or stdin). Called only after all refusals. */
  readPassword: (phone: string) => Promise<string>;
  /** Writes one line of operator output. Never receives the password. */
  print: (line: string) => void;
}

/**
 * Runs the creation. Returns the new admin's id.
 *
 * Every refusal that can happen before the password is read does: an
 * operator who is about to be refused should not have typed a password into
 * a terminal for nothing.
 */
export async function runCreateAdmin(
  args: CreateAdminArgs,
  deps: CreateAdminDeps,
): Promise<string> {
  if (deps.env.NODE_ENV === 'production' && !args.confirmProduction) {
    throw new Error(
      'Refusing to create an admin with NODE_ENV=production. ' +
        'Pass --confirm-production if this is really the production database.',
    );
  }
  const connectionString = deps.env.MIGRATION_DATABASE_URL;
  if (!connectionString) {
    throw new Error(
      'MIGRATION_DATABASE_URL is not set. This script connects as the owner role only; ' +
        'it deliberately never falls back to DATABASE_URL (app_backend).',
    );
  }

  const password = await deps.readPassword(args.phone);
  const failures = checkPasswordPolicy(password, { phone: args.phone });
  if (failures.length > 0) {
    throw new Error(
      `Password does not meet the policy: ${failures.join(', ')}. ` +
        'Choose a longer, less guessable password and run again.',
    );
  }

  const passwordHash = await new PasswordService().hash(password);
  const id = randomUUID();
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    await client.query('BEGIN');
    // The audit trigger attributes the insert to the new admin themself.
    await client.query("SELECT set_config('app.user_id', $1, true)", [id]);
    await client.query(
      `INSERT INTO users
              (id, phone, email, password_hash, full_name, role, status,
               phone_verified_at, failed_login_count)
       VALUES ($1, $2, $3, $4, $5, 'admin', 'active', now(), 0)`,
      [id, args.phone, args.email, passwordHash, args.name],
    );
    // The action is checked against the T2.18 catalog at compile time; the
    // value import is avoided so the CLI does not load the Nest module graph
    // for one string.
    const adminCreated: AuditAction = 'auth.admin_created';
    await client.query(
      `INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, new_data)
       VALUES ($1, $2, 'user', $1, $3::jsonb)`,
      [id, adminCreated, JSON.stringify({ method: 'cli', role: 'admin' })],
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw describeDbError(error);
  } finally {
    await client.end().catch(() => undefined);
  }

  deps.print(
    `Created admin ${id} (${args.name}, ${maskPhone(args.phone)}, ${args.email}). ` +
      'They must enroll TOTP at first console login; no session exists until then.',
  );
  return id;
}

/** Turns a database failure into an operator sentence, without the SQL. */
function describeDbError(error: unknown): Error {
  const code = (error as { code?: string }).code;
  const constraint = (error as { constraint?: string }).constraint ?? '';
  if (code === '23505' && /phone/.test(constraint)) {
    return new Error('A live account already uses that phone number. No admin was created.');
  }
  if (code === '23505' && /email/.test(constraint)) {
    return new Error('A live account already uses that email address. No admin was created.');
  }
  return error instanceof Error ? error : new Error(String(error));
}

/**
 * Reads a password from the terminal without echo, twice, or from stdin.
 *
 * The confirmation prompt exists because a mistyped password with no echo
 * creates an admin nobody can sign in as, and the recovery path is this
 * script again with a different phone number. Piped stdin is not confirmed:
 * automation supplies the exact bytes.
 */
export async function readPasswordFromTerminal(): Promise<string> {
  if (!process.stdin.isTTY) {
    const chunks: Buffer[] = [];
    for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
    const text = Buffer.concat(chunks).toString('utf8');
    const firstLine = text.split('\n')[0]?.replace(/\r$/, '') ?? '';
    if (!firstLine) throw new Error('No password received on stdin.');
    return firstLine;
  }

  const password = await promptHidden('Admin password: ');
  const confirmation = await promptHidden('Confirm password: ');
  if (password !== confirmation) {
    throw new Error('Passwords do not match. No admin was created.');
  }
  if (!password) throw new Error('Password must not be empty.');
  return password;
}

/** One hidden prompt: raw mode, no echo, terminal restored on every exit. */
function promptHidden(label: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const stdin = process.stdin;
    process.stdout.write(label);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');

    let value = '';
    const cleanup = () => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.removeListener('data', onData);
      process.stdout.write('\n');
    };
    const onData = (chunk: string) => {
      for (const char of chunk) {
        if (char === '\r' || char === '\n') {
          cleanup();
          resolve(value);
          return;
        }
        if (char === '\u0003') {
          // Ctrl-C: restore the terminal before dying, or the operator's
          // shell is left with echo disabled.
          cleanup();
          reject(new Error('Aborted. No admin was created.'));
          return;
        }
        if (char === '\u007f' || char === '\b') {
          value = value.slice(0, -1);
        } else {
          value += char;
        }
      }
    };
    stdin.on('data', onData);
  });
}
