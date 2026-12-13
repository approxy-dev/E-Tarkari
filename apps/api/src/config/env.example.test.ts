import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { envSchema, validateEnv } from './env.schema.js';

/**
 * `.env.example` is the file a new developer copies and the file the README
 * documents. If it drifts from the schema it teaches the wrong thing, and the
 * failure surfaces as a confusing boot error for someone who has not learned
 * the validator yet. These tests parse it exactly as a dotenv loader would.
 */

const examplePath = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  '.env.example',
);

/** Only these count as a variable line: NAME=..., optionally commented out. */
const VAR_LINE = /^(?:#\s*)?([A-Z][A-Z0-9_]*)=(.*)$/;

function parseDotenv(text: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const raw of text.split(/\r?\n/)) {
    const match = VAR_LINE.exec(raw.trim());
    if (!match) continue;
    // A commented-out line documents a variable without enabling it.
    if (raw.trim().startsWith('#')) continue;
    env[match[1]] = match[2].trim();
  }
  return env;
}

describe('.env.example', () => {
  const text = readFileSync(examplePath, 'utf8');
  const parsed = parseDotenv(text);

  it('is a valid development environment', () => {
    const env = validateEnv(parsed);
    expect(env.NODE_ENV).toBe('development');
  });

  it('documents every variable the schema accepts', () => {
    // The schema's key set is the contract. A variable that exists but is
    // undocumented is invisible to whoever has to deploy the service.
    // Optional variables may be commented out (`# SENTRY_DSN=`), which is how a
    // dotenv file expresses "supported but off", so both forms count.
    const documented = new Set<string>();
    for (const raw of text.split(/\r?\n/)) {
      const match = VAR_LINE.exec(raw.trim());
      if (match) documented.add(match[1]);
    }
    expect([...documented].sort()).toEqual(Object.keys(envSchema.shape).sort());
  });

  it('ships placeholders that are obviously not production secrets', () => {
    const dev = validateEnv(parsed);
    // A production boot from the example must fail, or a copy-paste deploy
    // would run with published credentials.
    expect(() => validateEnv({ ...parsed, NODE_ENV: 'production' })).toThrow();
    expect(dev.COOKIE_SECURE).toBe(false);
    expect(dev.SWAGGER_ENABLED).toBe(true);
    expect(dev.SMS_PROVIDER).toBe('log');
  });
});
