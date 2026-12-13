import { existsSync } from 'node:fs';
import path from 'node:path';

/**
 * Loads `apps/api/.env` for local development.
 *
 * Nothing did this before: the process only ever saw variables that were
 * already exported in the shell, so a developer who copied `.env.example` and
 * filled it in got a boot error telling them the values were missing. That is
 * a confusing first experience and it teaches the wrong lesson about where
 * configuration comes from.
 *
 * Three deliberate restrictions:
 *
 *   1. **Never in production or test.** Production reads the secret manager;
 *      test supplies its own values per suite. A stray `.env` must not be able
 *      to change a production boot.
 *   2. **Never overrides an existing variable.** `process.loadEnvFile` already
 *      behaves this way, which is what makes `FOO=bar pnpm dev` work.
 *   3. **A missing file is fine.** The example is documented as optional when
 *      the variables are exported some other way.
 */
export function loadEnvFile(directory: string = process.cwd()): void {
  const nodeEnv = process.env.NODE_ENV;
  if (nodeEnv === 'production' || nodeEnv === 'test') return;

  const file = path.join(directory, '.env');
  if (!existsSync(file)) return;

  process.loadEnvFile(file);
}
