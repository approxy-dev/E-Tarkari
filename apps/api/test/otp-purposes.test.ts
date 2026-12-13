import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { OTP_PURPOSES, PUBLIC_OTP_PURPOSES } from '@etarkari/shared/constants';

/**
 * The shared purpose list must equal the database's CHECK constraint.
 *
 * The two cannot be checked against each other at runtime without a database,
 * and the failure mode is silent until the first insert: a purpose the API
 * accepts and the CHECK rejects is a 500 on a signup, in production, for
 * whichever purpose was added. So the migration text is read here and the two
 * lists are compared as sets.
 *
 * This reads the SQL rather than querying `information_schema` deliberately: it
 * has to work on a checkout with no database, because that is the machine where
 * the mistake is made.
 */

const repoRoot = join(import.meta.dirname, '..', '..', '..');
const baseline = readFileSync(join(repoRoot, 'db', 'migrations', '0001_baseline.sql'), 'utf8');

/** The purposes named inside `CHECK (purpose IN (...))` on `otp_codes`. */
function purposesFromMigration(): string[] {
  // Anchored on the column so a future table with its own `purpose` column does
  // not silently contribute its values.
  const match =
    /purpose\s+VARCHAR\(\d+\)\s+NOT NULL\s+CHECK\s*\(\s*purpose\s+IN\s*\(([^)]*)\)/i.exec(baseline);
  if (!match?.[1]) {
    throw new Error(
      'Could not find the otp_codes.purpose CHECK in db/migrations/0001_baseline.sql. ' +
        'If the constraint was renamed, update this test rather than deleting it.',
    );
  }
  return [...match[1].matchAll(/'([^']+)'/g)].map((m) => m[1] as string);
}

describe('OTP purposes', () => {
  it('matches the database CHECK exactly', () => {
    const fromDb = purposesFromMigration();
    expect(fromDb.length).toBeGreaterThan(0);
    expect([...OTP_PURPOSES].sort()).toEqual([...fromDb].sort());
  });

  it('has no duplicates', () => {
    expect(new Set(OTP_PURPOSES).size).toBe(OTP_PURPOSES.length);
  });

  it('keeps every public purpose inside the full set', () => {
    // A public purpose the database rejects would be a 500, not a 422.
    for (const purpose of PUBLIC_OTP_PURPOSES) {
      expect(OTP_PURPOSES, purpose).toContain(purpose);
    }
  });

  it('withholds change_phone from the public surface', () => {
    // `change_phone` invalidates the live code for a phone. Reaching it
    // anonymously would let a stranger disrupt someone else's login.
    expect(OTP_PURPOSES).toContain('change_phone');
    expect(PUBLIC_OTP_PURPOSES as readonly string[]).not.toContain('change_phone');
  });

  it('uses the database spelling, not the English word order', () => {
    // `password_reset` / `phone_change` are the intuitive names and the wrong
    // ones: the CHECK says `reset_password` / `change_phone`.
    expect(OTP_PURPOSES).toContain('reset_password');
    expect(OTP_PURPOSES as readonly string[]).not.toContain('password_reset');
    expect(OTP_PURPOSES as readonly string[]).not.toContain('phone_change');
  });
});
