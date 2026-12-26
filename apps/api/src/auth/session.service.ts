import { Inject, Injectable, Logger } from '@nestjs/common';
import { USER_ROLES, type UserRole } from '@etarkari/shared/enums';
import { AppConfig } from '../config/config.module.js';
import { CACHE_STORE, type CacheStore } from '../cache/cache-store.js';
import { AUDIT_ACTIONS, AuditService } from '../common/audit/audit.service.js';
import { Errors } from '../common/errors/app-error.js';
import { DbService, type TxClient } from '../db/db.service.js';
import { randomToken } from '../crypto/random.js';
import { SessionRepository, type AccountRow } from './session.repository.js';
import { TokenService } from './token.service.js';

/**
 * Issuing, rotating and revoking sessions.
 *
 * ## The one structural rule in this file
 *
 * Reuse detection **revokes and then fails**, and both must happen. That rules out
 * throwing inside the transaction: Nest's `withTx` rolls back on a thrown error,
 * so the revocation of the stolen family would be undone and the attacker's
 * session would survive the very detection that found it. So `rotate` runs the
 * transaction to a normal return that *describes* the outcome, commits, and only
 * then throws. Every branch below is written with that constraint in mind.
 *
 * ## Why the deny-list exists at all
 *
 * Access tokens are stateless and short-lived, which is what makes them cheap to
 * verify. The cost is that revoking a session cannot revoke tokens already
 * minted. `deny:sid:{family}` covers "this session was killed" — including
 * every family a revoke-all ended, enumerated individually (T3.03: a single
 * `deny:user:{id}` entry also denied the *next* login's fresh session for
 * the rest of the access TTL, which broke staff first-login after the
 * password-reset OTP flow). `isDenied` still reads `deny:user:{id}` so
 * entries written before that change keep working until they expire.
 * Entries expire with the access TTL, so the list can never grow beyond
 * one TTL's worth of live sessions, and a token that outlives its family
 * entry is already expired anyway.
 *
 * ## A cache that is down does not fail the request
 *
 * Writing a deny entry is best-effort and logged at `error`. The authoritative
 * revocation is the row in `refresh_tokens`, which is why a cache outage degrades
 * to "the stolen refresh token is dead, its access token lives until it expires"
 * rather than to "logout did not work".
 */

/** The pair a client receives. Never persisted in this shape. */
export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  /** Lifetime of `accessToken`, in seconds. The refresh lifetime is not sent. */
  expiresIn: number;
}

/** Where a session came from, as far as it can be known. */
export interface SessionContext {
  client: 'mobile' | 'web';
  deviceInfo?: string | null;
  ip?: string | null;
}

/** Cache key prefixes from §7.2. Written once so both files cannot drift. */
const DENY_USER_PREFIX = 'deny:user:';
const DENY_SID_PREFIX = 'deny:sid:';

/** The outcome of a rotation attempt, decided inside the transaction. */
type RotateOutcome =
  | { kind: 'rotated'; pair: TokenPair; userId: string; familyId: string }
  | { kind: 'reuse'; familyId: string; userId: string }
  | { kind: 'invalid' }
  | { kind: 'unavailable'; familyId: string; userId: string; status: string };

@Injectable()
export class SessionService {
  private readonly logger = new Logger('Session');

  constructor(
    private readonly db: DbService,
    private readonly repo: SessionRepository,
    private readonly tokens: TokenService,
    private readonly audit: AuditService,
    @Inject(CACHE_STORE) private readonly cache: CacheStore,
    private readonly config: AppConfig,
  ) {}

  /** Refresh tokens live far longer than access tokens; converted once, here. */
  private get refreshTtlSeconds(): number {
    return this.config.JWT_REFRESH_TTL_DAYS * 24 * 60 * 60;
  }

  /**
   * The refresh lifetime in seconds, for the console cookie's max-age.
   *
   * The cookie must not outlive the token it carries (a browser presenting
   * an expired refresh cookie earns a reuse-shaped failure) nor die before
   * it (a silent logout). Reading it from here keeps one conversion.
   */
  get refreshTokenTtlSeconds(): number {
    return this.refreshTtlSeconds;
  }

  /**
   * Starts a new session.
   *
   * ## The role is read here, never taken as an argument
   *
   * The obvious signature is `issue(userId, role, context)` — the login flow has
   * just loaded the user, so it already has the role. That signature is a
   * privilege-escalation path waiting to happen: the only thing standing between
   * a caller and an `admin` token would be that caller passing the right value,
   * and the argument for a role is not checked by any type. Reading the row
   * inside the same transaction costs one indexed lookup per login and makes the
   * class of bug impossible rather than unlikely.
   *
   * The account must be `active` and not deleted, for the same reason `rotate`
   * checks it: a session for a suspended account would be refused on its first
   * refresh anyway, and issuing one just moves the failure somewhere less obvious.
   */
  async issue(userId: string, context: SessionContext, familyId?: string): Promise<TokenPair> {
    const { pair } = await this.db.withTx(userId, async (client) => {
      const account = await this.repo.findAccount(client, userId);
      if (
        account === null ||
        account.deleted_at !== null ||
        account.status !== 'active' ||
        account.temporary_deleted_at != null
      ) {
        // Logged with the actual reason: "the app says my account is unavailable"
        // is answered differently for suspended than for deleted.
        const status = account === null || account.deleted_at !== null ? 'deleted' : account.status;
        this.logger.log(`Session issue refused for user ${userId}: account ${status}`);
        throw Errors.accountUnavailable();
      }
      return this.mint(client, { userId, role: this.roleOf(account), context, familyId });
    });
    return pair;
  }

  /**
   * Rotates a refresh token.
   *
   * `audience` binds the token to the surface presenting it (T8.02): the
   * stored `client` must match `context.client`, and when `audience.roles`
   * is given the account's role must be one of them. A mismatch answers
   * `REFRESH_INVALID` and revokes nothing — the token may be perfectly
   * legitimate on its own surface (a mobile refresh token presented to the
   * web endpoint, a console session presented to the customer-web one),
   * and killing the family would turn a wrong-door presentation into a
   * logout. The check runs inside the rotation transaction, after reuse
   * detection (a revoked token is theft evidence on any surface) and
   * before minting, so a refused rotation never retires the token.
   *
   * The spec's transaction, in order:
   *
   *   1. lock the row by token hash;
   *   2. not found → `REFRESH_INVALID`;
   *   3. found but revoked → **reuse**: revoke the whole family, deny the sid,
   *      audit `auth.refresh_reuse`, then `REFRESH_REUSED`;
   *   4. expired → `REFRESH_INVALID`;
   *   5. account not `active` (or deleted) → revoke the family,
   *      `ACCOUNT_UNAVAILABLE`;
   *   6. insert the successor in the same family, retire the old row, return.
   *
   * Step 3 is checked **before** step 4 deliberately. An attacker who steals a
   * token and sits on it past its expiry would otherwise get "invalid", leaving
   * the legitimate rotation chain intact and undetected; presenting a revoked
   * token is evidence of theft regardless of the expiry date on it.
   */
  async rotate(
    refreshToken: string,
    context: SessionContext,
    audience?: { roles: readonly UserRole[] },
  ): Promise<TokenPair> {
    const tokenHash = this.repo.hash(refreshToken);

    const outcome = await this.db.withTx(null, async (client) => {
      const row = await this.repo.lockByHash(client, tokenHash);
      if (row === null) return { kind: 'invalid' } satisfies RotateOutcome;

      // The account is needed in both the reuse and the success paths, so it is
      // read once. `FOR UPDATE` above already serialises two rotations of this
      // token; this read cannot race with them.
      const account = await this.repo.findAccount(client, row.user_id);

      if (row.revoked_at !== null) {
        // Reuse. Revoke everything descended from this login, then report.
        const revoked = await this.repo.revokeFamily(client, row.family_id);
        this.logger.warn(
          `Refresh token reuse detected for user ${row.user_id}: ` +
            `revoked ${revoked} token(s) in family ${row.family_id}`,
        );
        if (revoked === 0) {
          // Should be impossible: the row being revoked is in this family. If it
          // happens, the family column and the revoke disagree and the attacker
          // may still be live — worth an error, not a warning.
          this.logger.error(
            `Reuse detected but revokeFamily(${row.family_id}) touched 0 rows; ` +
              `token ${row.id} revokes nothing. Investigate before trusting the deny-list.`,
          );
        }
        await this.audit.record(client, {
          actorUserId: row.user_id,
          action: AUDIT_ACTIONS.refreshReuse,
          entityType: 'session',
          entityId: row.id,
          data: { familyId: row.family_id, revokedTokens: revoked },
          ip: context.ip ?? null,
        });
        return {
          kind: 'reuse',
          familyId: row.family_id,
          userId: row.user_id,
        } satisfies RotateOutcome;
      }

      // Wrong surface or wrong audience: refuse without revoking (see the
      // method doc). Role is read from the account row, never the token.
      if (row.client !== context.client) {
        return { kind: 'invalid' } satisfies RotateOutcome;
      }
      if (
        audience !== undefined &&
        account !== null &&
        !audience.roles.includes(account.role as UserRole)
      ) {
        return { kind: 'invalid' } satisfies RotateOutcome;
      }

      if (row.expires_at.getTime() <= Date.now()) {
        return { kind: 'invalid' } satisfies RotateOutcome;
      }

      if (
        account === null ||
        account.deleted_at !== null ||
        account.status !== 'active' ||
        account.temporary_deleted_at != null
      ) {
        // The session is valid but the account is not. Kill the family rather
        // than leaving a chain that can never succeed, and say so plainly: the
        // client's only useful next step is to log in again.
        await this.repo.revokeFamily(client, row.family_id);
        const status = account === null || account.deleted_at !== null ? 'deleted' : account.status;
        this.logger.log(`Rotation refused for user ${row.user_id}: account ${status}`);
        return {
          kind: 'unavailable',
          familyId: row.family_id,
          userId: row.user_id,
          status,
        } satisfies RotateOutcome;
      }

      // The role comes from the database, not from the old token: a role change
      // The role comes from the database, not from the old token: a role change
      // must take effect on the next rotation, and a token is not the authority
      // on what a user is.
      const role = this.roleOf(account);

      const { pair, rowId } = await this.mint(client, {
        userId: row.user_id,
        role,
        context,
        familyId: row.family_id,
      });

      // Retire the token that was just used. A false here means another request
      // rotated this row between the lock and now, which the lock makes
      // impossible; if it happens the successor has already been inserted, so
      // failing loudly is better than leaving two live tokens.
      const retired = await this.repo.markRotated(client, {
        oldId: row.id,
        newId: rowId,
      });
      if (!retired) {
        throw Errors.internal(
          `rotation of ${row.id} could not retire the old token; two live tokens may exist`,
        );
      }

      return {
        kind: 'rotated',
        pair,
        userId: row.user_id,
        familyId: row.family_id,
      } satisfies RotateOutcome;
    });

    // The transaction has committed. Only now may a failure be raised, because
    // only now is the revocation of the stolen family durable.
    switch (outcome.kind) {
      case 'rotated':
        return outcome.pair;
      case 'reuse':
        await this.denySession(outcome.familyId);
        throw Errors.refreshReused();
      case 'unavailable':
        await this.denySession(outcome.familyId);
        throw Errors.accountUnavailable();
      case 'invalid':
        throw Errors.refreshInvalid();
    }
  }

  /**
   * Ends one session.
   *
   * Used by logout. Revoking only this family is deliberate: logging out one
   * device must not log out the others. An unknown or already-revoked token is
   * not an error — logout answers the same either way, and a client that retries
   * a logout after a dropped response must not get a failure.
   */
  async revokeFamily(refreshToken: string, context: SessionContext): Promise<void> {
    const tokenHash = this.repo.hash(refreshToken);

    const revoked = await this.db.withTx(null, async (client) => {
      const familyId = await this.repo.findFamily(client, tokenHash);
      if (familyId === null) return null;

      const count = await this.repo.revokeFamily(client, familyId);
      await this.audit.record(client, {
        actorUserId: null,
        action: AUDIT_ACTIONS.logout,
        entityType: 'session',
        entityId: familyId,
        data: { revokedTokens: count },
        ip: context.ip ?? null,
      });
      return familyId;
    });

    if (revoked !== null) await this.denySession(revoked);
  }

  /**
   * Ends the session an access token belongs to (`sid` = family id).
   *
   * This is the logout path when the client presents no refresh token, or a
   * stale one: the access token it authenticated with names the session to
   * end, and ending only a presented refresh token's family would leave this
   * session's refresh chain alive whenever the two disagreed. The deny entry
   * is written even when no row changed, because the access token that named
   * this family may still be live after its refresh rows were revoked by an
   * earlier rotation or reuse response.
   */
  async revokeSessionForUser(
    userId: string,
    familyId: string,
    context: SessionContext,
  ): Promise<void> {
    await this.db.withTx(userId, async (client) => {
      const count = await this.repo.revokeFamilyForUser(client, familyId, userId);
      await this.audit.record(client, {
        actorUserId: userId,
        action: AUDIT_ACTIONS.logout,
        entityType: 'session',
        entityId: familyId,
        data: { revokedTokens: count, scope: 'current_session' },
        ip: context.ip ?? null,
      });
    });

    await this.denySession(familyId);
  }

  /**
   * Ends the session a presented refresh token belongs to, if it is the
   * caller's. Returns the family id revoked, or null when the token is
   * unknown or belongs to another user — the two are indistinguishable to
   * the caller, and neither is an error, because logout is idempotent.
   *
   * Returning the family lets the caller tell whether the presented token
   * *was* the current session, so it does not revoke (and audit) the same
   * family twice.
   */
  async revokeRefreshTokenForUser(
    userId: string,
    refreshToken: string,
    context: SessionContext,
  ): Promise<string | null> {
    const tokenHash = this.repo.hash(refreshToken);

    const revoked = await this.db.withTx(userId, async (client) => {
      const familyId = await this.repo.findFamilyForUser(client, tokenHash, userId);
      if (familyId === null) return null;

      const count = await this.repo.revokeFamilyForUser(client, familyId, userId);
      await this.audit.record(client, {
        actorUserId: userId,
        action: AUDIT_ACTIONS.logout,
        entityType: 'session',
        entityId: familyId,
        data: { revokedTokens: count, scope: 'presented_refresh_token' },
        ip: context.ip ?? null,
      });
      return familyId;
    });

    if (revoked !== null) await this.denySession(revoked);
    return revoked;
  }

  /**
   * Ends every session of a user.
   *
   * The ended families are deny-listed individually, not via one
   * `deny:user:{id}` entry: password reset and logout-all are routinely
   * followed by an immediate fresh login (staff first login, T3.03), and
   * a user-level entry would deny that new session's access token for
   * the rest of the access TTL. Every live access token belongs to a
   * family whose refresh row this call revoked — or to one an earlier
   * revocation already deny-listed — so per-family entries lose nothing.
   */
  async revokeAllForUser(userId: string, context: SessionContext): Promise<number> {
    const { count, familyIds } = await this.db.withTx(userId, async (client) => {
      const { revokedTokens, familyIds } = await this.repo.revokeAllForUser(client, userId);
      await this.audit.record(client, {
        actorUserId: userId,
        action: AUDIT_ACTIONS.logoutAll,
        entityType: 'session',
        entityId: userId,
        data: { revokedTokens },
        ip: context.ip ?? null,
      });
      return { count: revokedTokens, familyIds };
    });

    await this.denySessions(familyIds);
    return count;
  }

  /**
   * Revokes every live session of a user inside the caller's transaction.
   *
   * Account deletion and admin suspend (T2.15) must commit — or roll back —
   * as one unit with the status change, the address anonymisation and the
   * audit row, so they cannot call `revokeAllForUser`, which opens its own
   * transaction and audits `auth.logout_all`. This variant writes no audit
   * row (the caller's `user.delete_account` / `user.status_change` row is
   * the record, and it carries the revoked count) and writes no deny entry:
   * the cache is not transactional, so deny-listing before commit could
   * deny a user whose deletion then rolled back, and deny-listing is only
   * meaningful once the revocation is durable. The caller passes the
   * returned families to `denySessions` after its transaction commits,
   * before it answers — so by the time the client sees the response, the
   * next request with an old access token is a 401.
   */
  async revokeAllForUserInTx(
    client: TxClient,
    userId: string,
  ): Promise<{ revokedTokens: number; familyIds: string[] }> {
    return this.repo.revokeAllForUser(client, userId);
  }

  /**
   * Deny-lists each named family. Call only after the revoking transaction
   * has committed (see `revokeAllForUserInTx`).
   *
   * Per-family entries, not one `deny:user` entry: a suspended account that
   * an admin reactivates must be able to sign in again immediately, and a
   * `deny:user` entry would block the fresh session's access token for the
   * rest of the access TTL — while clearing it on reactivation would
   * resurrect every access token minted before the suspension. Denying the
   * ended families individually avoids both.
   */
  async denySessions(familyIds: readonly string[]): Promise<void> {
    for (const familyId of familyIds) {
      await this.denySession(familyId);
    }
  }

  /**
   * Ends every session of a user except the named one.
   *
   * The password-change semantic: the caller proved the current password
   * from `keepFamilyId`, so that session continues; every other family is
   * revoked and deny-listed individually. A single `deny:user:{id}` entry
   * cannot express this — it would deny the surviving session too — so the
   * repository reports which families it ended and each gets its own
   * `deny:sid:{family}` entry.
   */
  async revokeOthersForUser(
    userId: string,
    keepFamilyId: string,
    context: SessionContext,
  ): Promise<number> {
    const { revokedTokens, familyIds } = await this.db.withTx(userId, async (client) => {
      const result = await this.repo.revokeAllExceptFamily(client, userId, keepFamilyId);
      await this.audit.record(client, {
        actorUserId: userId,
        action: AUDIT_ACTIONS.logoutAll,
        entityType: 'session',
        entityId: userId,
        data: { revokedTokens: result.revokedTokens, scope: 'other_sessions' },
        ip: context.ip ?? null,
      });
      return result;
    });

    for (const familyId of familyIds) {
      await this.denySession(familyId);
    }
    return revokedTokens;
  }

  /**
   * Whether an access token has been revoked out from under itself.
   *
   * One round trip for both keys, because this runs on every authenticated
   * request: two `get`s would double the cache traffic for a check whose whole
   * value is being cheap.
   *
   * Fails **open** on a cache error, consistent with every other cache read in
   * this codebase: an outage must not log everyone out. The window is bounded by
   * the access TTL, and the refresh token behind the token is already revoked in
   * the database, so the exposure is at most one access-token lifetime.
   */
  async isDenied(userId: string, sessionId: string): Promise<boolean> {
    try {
      const [userDenied, sessionDenied] = await this.cache.mget([
        `${DENY_USER_PREFIX}${userId}`,
        `${DENY_SID_PREFIX}${sessionId}`,
      ]);
      return userDenied !== null || sessionDenied !== null;
    } catch (error) {
      this.logger.warn(`Deny-list unreadable, allowing request: ${(error as Error).message}`);
      return false;
    }
  }

  /**
   * Inserts a refresh token and signs an access token for it.
   *
   * The refresh token is generated, hashed and stored — and only the raw value
   * leaves. The inserted row id is returned alongside the pair because a rotation
   * needs it to fill `replaced_by`. It is a return value rather than an instance
   * field on purpose: this service is a singleton, so two concurrent rotations
   * would otherwise read each other's row id and one of them would mark the wrong
   * token as replaced.
   */
  private async mint(
    client: TxClient,
    input: {
      userId: string;
      role: UserRole;
      context: SessionContext;
      familyId?: string;
    },
  ): Promise<{ pair: TokenPair; rowId: string }> {
    const refreshToken = randomToken(32);
    const { id, familyId } = await this.repo.insert(client, {
      userId: input.userId,
      tokenHash: this.repo.hash(refreshToken),
      familyId: input.familyId ?? null,
      context: input.context,
      ttlSeconds: this.refreshTtlSeconds,
    });

    const { token, expiresIn } = await this.tokens.sign({
      userId: input.userId,
      role: input.role,
      sessionId: familyId,
    });

    return { pair: { accessToken: token, refreshToken, expiresIn }, rowId: id };
  }

  /**
   * The user's role, checked against the enum before it reaches a token.
   *
   * The database constrains `users.role` to the enum, so a value outside it means
   * the enum and the schema have drifted. Refusing here names the problem;
   * casting would put an unmatched role into a token, and the authorization guard
   * would then deny everything for that user — a permissions bug that is really a
   * data bug.
   */
  private roleOf(account: AccountRow): UserRole {
    if (!USER_ROLES.includes(account.role as UserRole)) {
      throw Errors.internal(
        `user ${account.id} has role ${JSON.stringify(account.role)}, which is not in USER_ROLES`,
      );
    }
    return account.role as UserRole;
  }

  /** Writes `deny:sid:{family}`, expiring with the access token it must outlive. */
  private async denySession(familyId: string): Promise<void> {
    await this.writeDeny(`${DENY_SID_PREFIX}${familyId}`, `family ${familyId}`);
  }

  private async writeDeny(key: string, subject: string): Promise<void> {
    try {
      // TTL is the access TTL: a token minted a second before this entry is
      // written expires no later than the entry does, so one TTL is exactly
      // long enough and never longer.
      await this.cache.set(key, '1', this.config.JWT_ACCESS_TTL_SECONDS);
    } catch (error) {
      // The row revocation already committed, so the refresh token is dead. Only
      // the access token's remaining lifetime is exposed. Logged at error because
      // an operator should know the deny-list is not being written.
      this.logger.error(
        `Could not deny ${subject} in the cache; its access token stays valid ` +
          `for up to ${this.config.JWT_ACCESS_TTL_SECONDS}s: ${(error as Error).message}`,
      );
    }
  }
}
