import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DbService } from '../src/db/db.service.js';
import { OtpRepository, type OtpPurpose } from '../src/auth/otp.repository.js';
import {
  databaseAvailable,
  openTestDb,
  releaseUsers,
  testDatabaseUrl,
  uniquePhone,
  type TestDb,
} from './db-test-helper.js';

/**
 * T2.10 acceptance, against a real database.
 *
 * Everything here is a claim the unit tests cannot make, because the fake
 * repository in `otp.service.test.ts` reimplements the guards it is supposed to
 * be checking. The real questions are:
 *
 *   - does `UPDATE … WHERE id = (SELECT … LIMIT 1)` actually spend one attempt
 *     per call, atomically, under concurrency?
 *   - does `attempts < $3` really make an exhausted code indistinguishable from
 *     one that never existed?
 *   - do two parallel correct verifies really yield exactly one success?
 *   - does `make_interval(secs => $4)` produce the expiry the service expects?
 *
 * A mock would answer "the code calls the function I wrote", which is not the
 * question. These run against `etarkari_test` and skip when it is absent.
 */

const available = await databaseAvailable();
const describeDb = available ? describe : describe.skip;

/** A minimal AppConfig stand-in: DbService only reads these. */
function configFor(connectionString: string) {
  return {
    DATABASE_URL: connectionString,
    DB_POOL_MAX: 6, // enough for the parallel-verify test
    DB_SSL: false,
    DB_STATEMENT_TIMEOUT_MS: 10_000,
    DB_IDLE_TX_TIMEOUT_MS: 15_000,
  } as unknown as ConstructorParameters<typeof DbService>[0];
}

describeDb('OtpRepository (integration)', () => {
  let db: DbService;
  let repo: OtpRepository;
  let helper: TestDb;
  const createdUsers: string[] = [];
  const phones: string[] = [];

  /** A fresh phone per test, so tests never see each other's rows. */
  function freshPhone(): string {
    const phone = uniquePhone();
    phones.push(phone);
    return phone;
  }

  beforeAll(() => {
    helper = openTestDb();
    db = new DbService(configFor(testDatabaseUrl));
    repo = new OtpRepository(db);
  });

  afterAll(async () => {
    // `otp_codes` has no foreign key to `users`, so its rows are deletable. They
    // are removed for the same reason users are released: a re-run must start
    // from a known state.
    for (const phone of phones) {
      await helper.query('DELETE FROM otp_codes WHERE phone = $1', [phone]);
    }
    await releaseUsers(helper, createdUsers);
    await db.onApplicationShutdown();
    await helper.close();
  });

  beforeEach(async () => {
    // Every test gets an empty slate for its own phone; nothing global to reset.
  });

  it('inserts a code with the expiry the TTL asks for', async () => {
    const phone = freshPhone();
    const { id } = await repo.replaceActive({
      phone,
      purpose: 'login',
      codeHash: 'hash-1',
      ttlSeconds: 300,
    });

    const rows = await helper.query<{ expires_at: Date; created_at: Date; attempts: number }>(
      'SELECT expires_at, created_at, attempts FROM otp_codes WHERE id = $1',
      [id],
    );
    const row = rows[0];
    expect(row).toBeDefined();
    expect(row!.attempts).toBe(0);
    // Within a second of 300 s: `now()` is the database clock.
    const ttlMs = row!.expires_at.getTime() - row!.created_at.getTime();
    expect(Math.abs(ttlMs - 300_000)).toBeLessThan(1000);
  });

  it('invalidates the previous code for the same phone and purpose', async () => {
    const phone = freshPhone();
    await repo.replaceActive({ phone, purpose: 'login', codeHash: 'old', ttlSeconds: 300 });
    await repo.replaceActive({ phone, purpose: 'login', codeHash: 'new', ttlSeconds: 300 });

    const live = await helper.query<{ code_hash: string }>(
      'SELECT code_hash FROM otp_codes WHERE phone = $1 AND purpose = $2 AND consumed_at IS NULL',
      [phone, 'login'],
    );
    expect(live).toHaveLength(1);
    expect(live[0]?.code_hash).toBe('new');
  });

  it('leaves a code for a different purpose alone', async () => {
    const phone = freshPhone();
    await repo.replaceActive({ phone, purpose: 'login', codeHash: 'login', ttlSeconds: 300 });
    await repo.replaceActive({
      phone,
      purpose: 'reset_password',
      codeHash: 'reset',
      ttlSeconds: 300,
    });

    const live = await helper.query<{ purpose: string }>(
      'SELECT purpose FROM otp_codes WHERE phone = $1 AND consumed_at IS NULL ORDER BY purpose',
      [phone],
    );
    expect(live.map((r) => r.purpose)).toEqual(['login', 'reset_password']);
  });

  it('spends exactly one attempt per call', async () => {
    const phone = freshPhone();
    await repo.replaceActive({ phone, purpose: 'login', codeHash: 'h', ttlSeconds: 300 });

    const first = await repo.takeAttempt({ phone, purpose: 'login', maxAttempts: 5 });
    expect(first).not.toBeNull();
    const second = await repo.takeAttempt({ phone, purpose: 'login', maxAttempts: 5 });
    expect(second?.id).toBe(first?.id);

    const rows = await helper.query<{ attempts: number }>(
      'SELECT attempts FROM otp_codes WHERE id = $1',
      [first!.id],
    );
    expect(rows[0]?.attempts).toBe(2);
  });

  it('stops returning a row once attempts are exhausted', async () => {
    const phone = freshPhone();
    await repo.replaceActive({ phone, purpose: 'login', codeHash: 'h', ttlSeconds: 300 });

    // `maxAttempts: 1` means the first call is the only one allowed.
    expect(await repo.takeAttempt({ phone, purpose: 'login', maxAttempts: 1 })).not.toBeNull();
    expect(await repo.takeAttempt({ phone, purpose: 'login', maxAttempts: 1 })).toBeNull();
  });

  it('returns null for a code that has expired', async () => {
    const phone = freshPhone();
    const { id } = await repo.replaceActive({
      phone,
      purpose: 'login',
      codeHash: 'h',
      ttlSeconds: 300,
    });
    // `make_interval` with a negative value is valid PostgreSQL and moves the
    // expiry into the past, which is how this avoids sleeping.
    await helper.query(
      'UPDATE otp_codes SET expires_at = now() - make_interval(secs => $2) WHERE id = $1',
      [id, 1],
    );

    expect(await repo.takeAttempt({ phone, purpose: 'login', maxAttempts: 5 })).toBeNull();
  });

  it('returns null for a code that has already been consumed', async () => {
    const phone = freshPhone();
    const { id } = await repo.replaceActive({
      phone,
      purpose: 'login',
      codeHash: 'h',
      ttlSeconds: 300,
    });
    expect(await repo.consume(id)).toBe(true);
    expect(await repo.takeAttempt({ phone, purpose: 'login', maxAttempts: 5 })).toBeNull();
  });

  it('consumes exactly once', async () => {
    const phone = freshPhone();
    const { id } = await repo.replaceActive({
      phone,
      purpose: 'login',
      codeHash: 'h',
      ttlSeconds: 300,
    });
    expect(await repo.consume(id)).toBe(true);
    expect(await repo.consume(id)).toBe(false);
  });

  it('produces a row that is not selectable after invalidate', async () => {
    const phone = freshPhone();
    const { id } = await repo.replaceActive({
      phone,
      purpose: 'login',
      codeHash: 'h',
      ttlSeconds: 300,
    });
    await repo.invalidate(id);
    expect(await repo.takeAttempt({ phone, purpose: 'login', maxAttempts: 5 })).toBeNull();
  });

  it('selects the newest code when two exist', async () => {
    // Only possible if the older row escaped `replaceActive`, which can happen
    // across two purposes or a manual insert. The `ORDER BY created_at DESC` is
    // what makes the newest win rather than an arbitrary row.
    const phone = freshPhone();
    await helper.query(
      `INSERT INTO otp_codes (phone, purpose, code_hash, expires_at, created_at)
       VALUES ($1, 'login', 'older', now() + interval '5 minutes', now() - interval '1 minute'),
              ($1, 'login', 'newer', now() + interval '5 minutes', now())`,
      [phone],
    );

    const taken = await repo.takeAttempt({ phone, purpose: 'login', maxAttempts: 5 });
    expect(taken?.code_hash).toBe('newer');
  });

  it('counts the codes issued to one phone since a boundary', async () => {
    const phone = freshPhone();
    const other = freshPhone();
    for (let i = 0; i < 3; i += 1) {
      await repo.replaceActive({ phone, purpose: 'login', codeHash: `h${i}`, ttlSeconds: 300 });
    }
    await repo.replaceActive({ phone: other, purpose: 'login', codeHash: 'x', ttlSeconds: 300 });

    const since = new Date(Date.now() - 60 * 60 * 1000);
    expect(await repo.countSince(phone, since)).toBe(3);
    expect(await repo.countSince(other, since)).toBe(1);

    // A boundary in the future counts nothing: the same query is what enforces
    // "since local midnight", and an off-by-one there would either disable the
    // cap or lock the phone out.
    const future = new Date(Date.now() + 60 * 60 * 1000);
    expect(await repo.countSince(phone, future)).toBe(0);
  });

  it('rolls back both the invalidation and the insert when the insert fails', async () => {
    // The transaction exists so a failed insert cannot leave the user with no
    // valid code. Force a failure with an over-long purpose, which violates the
    // CHECK constraint.
    const phone = freshPhone();
    await repo.replaceActive({ phone, purpose: 'login', codeHash: 'survivor', ttlSeconds: 300 });

    await expect(
      repo.replaceActive({
        phone,
        purpose: 'not_a_real_purpose' as OtpPurpose,
        codeHash: 'x',
        ttlSeconds: 300,
      }),
    ).rejects.toThrow();

    // The original code survived.
    const taken = await repo.takeAttempt({ phone, purpose: 'login', maxAttempts: 5 });
    expect(taken?.code_hash).toBe('survivor');
  });

  it('gives exactly one winner when two verifies race on the same code', async () => {
    // The double-submit case. Both requests can read the same `code_hash` and
    // both can pass the comparison; only one may consume.
    const phone = freshPhone();
    await repo.replaceActive({ phone, purpose: 'login', codeHash: 'race', ttlSeconds: 300 });

    async function attempt(): Promise<boolean> {
      const row = await repo.takeAttempt({ phone, purpose: 'login', maxAttempts: 5 });
      if (!row) return false;
      if (row.code_hash !== 'race') return false;
      return repo.consume(row.id);
    }

    const results = await Promise.all([attempt(), attempt()]);
    expect(results.filter(Boolean)).toHaveLength(1);
  });

  it('spends both attempts when two wrong verifies race', async () => {
    // The mirror of the test above: a race must not let two guesses share one
    // attempt. Without the atomic `SET attempts = attempts + 1 … RETURNING`,
    // both would read 0 and write 1.
    const phone = freshPhone();
    const { id } = await repo.replaceActive({
      phone,
      purpose: 'login',
      codeHash: 'h',
      ttlSeconds: 300,
    });

    await Promise.all([
      repo.takeAttempt({ phone, purpose: 'login', maxAttempts: 5 }),
      repo.takeAttempt({ phone, purpose: 'login', maxAttempts: 5 }),
    ]);

    const rows = await helper.query<{ attempts: number }>(
      'SELECT attempts FROM otp_codes WHERE id = $1',
      [id],
    );
    expect(rows[0]?.attempts).toBe(2);
  });
});
