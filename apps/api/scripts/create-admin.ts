/**
 * Entry point for `pnpm --filter @etarkari/api create-admin`.
 *
 * All logic lives in `create-admin-lib.ts` so tests can import it: under
 * `vite-node` there is no reliable argv marker distinguishing "run as the
 * script" from "imported" (measured — `argv[1]` is the vite-node binary and
 * the script path is consumed), so a main-guard in the same file either
 * never fires or fires inside the test runner. This file always runs.
 */
import { loadEnvFile } from '../src/config/load-env.js';
import {
  parseCreateAdminArgs,
  readPasswordFromTerminal,
  runCreateAdmin,
} from './create-admin-lib.js';

async function main(): Promise<void> {
  loadEnvFile();
  // A leading `--` from `pnpm ... create-admin -- --phone ...` is the
  // package manager's separator, not an argument.
  const argv = process.argv.slice(2).filter((arg, i) => !(i === 0 && arg === '--'));
  const parsed = parseCreateAdminArgs(argv);
  if (parsed === 'help') {
    process.stdout.write(
      'Usage: create-admin --phone +97798XXXXXXXX --email admin@example.com ' +
        '--name "Full Name" [--confirm-production]\n' +
        'Prompts for the password (no echo), or reads it from stdin when piped.\n',
    );
    return;
  }
  await runCreateAdmin(parsed, {
    env: process.env,
    readPassword: () => readPasswordFromTerminal(),
    print: (line) => process.stdout.write(`${line}\n`),
  });
}

main().catch((error: unknown) => {
  process.stderr.write(
    `create-admin failed: ${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exitCode = 1;
});
