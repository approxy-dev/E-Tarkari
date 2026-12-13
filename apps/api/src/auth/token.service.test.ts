import { beforeAll, describe, expect, it } from 'vitest';
import { SignJWT } from 'jose';
import type { AppConfig } from '../config/config.module.js';
import { TokenService } from './token.service.js';

/**
 * Access tokens.
 *
 * The interesting cases are all refusals. A token that verifies proves the happy
 * path works once; the tests below are mostly about what must *not* verify, since
 * that is where a JWT implementation is actually wrong.
 */

const SECRET = 'a'.repeat(64);
const OTHER_SECRET = 'b'.repeat(64);

function configFor(overrides: Partial<Record<string, unknown>> = {}): AppConfig {
  const base: Record<string, unknown> = {
    JWT_ACCESS_SECRET: SECRET,
    JWT_ACCESS_TTL_SECONDS: 900,
    JWT_ISSUER: 'etarkari-api',
    JWT_AUDIENCE: 'etarkari-clients',
    requireSecret(name: string) {
      const value = (this as unknown as Record<string, unknown>)[name];
      if (!value) throw new Error(`${name} is not set`);
      return value as string;
    },
    ...overrides,
  };
  return base as unknown as AppConfig;
}

const CLAIMS = {
  userId: '11111111-1111-4111-8111-111111111111',
  role: 'customer' as const,
  sessionId: '22222222-2222-4222-8222-222222222222',
};

/** Builds a token by hand, so a test can forge any header or claim it likes. */
async function craft(
  options: {
    secret?: string;
    alg?: string;
    issuer?: string;
    audience?: string;
    expiresIn?: number | string;
    payload?: Record<string, unknown>;
    jti?: string;
    omit?: Array<'sub' | 'role' | 'sid' | 'jti'>;
    /** Leaves the `exp` claim off entirely. */
    omitExpiry?: boolean;
  } = {},
): Promise<string> {
  const omit = new Set(options.omit ?? []);
  const payload: Record<string, unknown> = {
    ...(omit.has('sub') ? {} : { sub: CLAIMS.userId }),
    ...(omit.has('role') ? {} : { role: CLAIMS.role }),
    ...(omit.has('sid') ? {} : { sid: CLAIMS.sessionId }),
    ...options.payload,
  };

  let builder = new SignJWT(payload)
    .setProtectedHeader({ alg: options.alg ?? 'HS256', typ: 'JWT' })
    .setIssuer(options.issuer ?? 'etarkari-api')
    .setAudience(options.audience ?? 'etarkari-clients')
    .setIssuedAt();

  if (!omit.has('jti')) builder = builder.setJti(options.jti ?? 'jti-1');
  if (options.omitExpiry) {
    // Nothing: the point is a token with no `exp` claim.
  } else if (options.expiresIn !== undefined) {
    builder = builder.setExpirationTime(options.expiresIn);
  } else {
    builder = builder.setExpirationTime('15m');
  }

  return builder.sign(new TextEncoder().encode(options.secret ?? SECRET));
}

describe('TokenService.sign', () => {
  let service: TokenService;

  beforeAll(() => {
    service = new TokenService(configFor());
  });

  it('mints a token that verifies back to the same claims', async () => {
    const { token, expiresIn } = await service.sign(CLAIMS);
    expect(expiresIn).toBe(900);

    const verified = await service.verify(token);
    expect(verified.userId).toBe(CLAIMS.userId);
    expect(verified.role).toBe('customer');
    expect(verified.sessionId).toBe(CLAIMS.sessionId);
  });

  it('sets the claims the spec names, in the places a verifier reads them', async () => {
    const { token } = await service.sign(CLAIMS);
    const [, payloadPart] = token.split('.');
    const payload = JSON.parse(Buffer.from(payloadPart as string, 'base64url').toString()) as {
      sub: string;
      sid: string;
      role: string;
      iss: string;
      aud: string;
      iat: number;
      exp: number;
      jti: string;
    };

    expect(payload.sub).toBe(CLAIMS.userId);
    expect(payload.sid).toBe(CLAIMS.sessionId);
    expect(payload.role).toBe('customer');
    expect(payload.iss).toBe('etarkari-api');
    expect(payload.aud).toBe('etarkari-clients');
    expect(payload.exp - payload.iat).toBe(900);
    expect(payload.jti).toBeTruthy();
  });

  it('gives two tokens for the same user different ids', async () => {
    // A deny-list keyed by `jti` cannot work if two tokens share one.
    const a = await service.sign(CLAIMS);
    const b = await service.sign(CLAIMS);
    expect(a.token).not.toBe(b.token);

    const [verifiedA, verifiedB] = await Promise.all([
      service.verify(a.token),
      service.verify(b.token),
    ]);
    expect(verifiedA.jti).not.toBe(verifiedB.jti);
  });

  it('refuses to sign without a secret', async () => {
    // Signing with `undefined` would produce tokens signed with the literal
    // string "undefined", which anyone can reproduce.
    const broken = new TokenService(configFor({ JWT_ACCESS_SECRET: undefined }));
    await expect(broken.sign(CLAIMS)).rejects.toThrow(/JWT_ACCESS_SECRET/);
  });

  it('reports the TTL from configuration, so the response and the token agree', async () => {
    const shortLived = new TokenService(configFor({ JWT_ACCESS_TTL_SECONDS: 60 }));
    const { token, expiresIn } = await shortLived.sign(CLAIMS);
    expect(expiresIn).toBe(60);

    const verified = await shortLived.verify(token);
    expect(verified.expiresAt.getTime() - verified.issuedAt.getTime()).toBe(60_000);
  });
});

describe('TokenService.verify', () => {
  let service: TokenService;

  beforeAll(() => {
    service = new TokenService(configFor());
  });

  it('accepts a token minted by sign', async () => {
    const { token } = await service.sign(CLAIMS);
    await expect(service.verify(token)).resolves.toMatchObject({ userId: CLAIMS.userId });
  });

  it('rejects a token signed with a different secret', async () => {
    const forged = await craft({ secret: OTHER_SECRET });
    await expect(service.verify(forged)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('rejects a token whose payload was edited after signing', async () => {
    // The classic tamper: keep the signature, change the subject.
    const { token } = await service.sign(CLAIMS);
    const [header, , signature] = token.split('.');
    const payload = JSON.parse(
      Buffer.from(token.split('.')[1] as string, 'base64url').toString(),
    ) as Record<string, unknown>;
    payload.role = 'admin';
    const tampered = `${header}.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.${signature}`;

    await expect(service.verify(tampered)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('rejects an expired token', async () => {
    // `-1h` rather than waiting: the clock is what expires it, not a sleep.
    const expired = await craft({ expiresIn: Math.floor(Date.now() / 1000) - 3600 });
    await expect(service.verify(expired)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('rejects a token with no expiry at all', async () => {
    // A token that never expires is a permanent credential. Measured: `jose`
    // verifies one happily when no `exp` claim is present, so `requiredClaims`
    // in `verify` is what refuses it — this is the test for that option.
    const noExp = await craft({ omitExpiry: true });
    const [, payloadPart] = noExp.split('.');
    expect(
      JSON.parse(Buffer.from(payloadPart as string, 'base64url').toString()),
    ).not.toHaveProperty('exp');

    await expect(service.verify(noExp)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('rejects `alg: none`', async () => {
    // The unsigned-token attack: a header claiming no algorithm and an empty
    // signature. A verifier that trusts the header accepts it.
    const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    const payload = Buffer.from(
      JSON.stringify({
        sub: CLAIMS.userId,
        role: 'admin',
        sid: CLAIMS.sessionId,
        jti: 'x',
        iss: 'etarkari-api',
        aud: 'etarkari-clients',
        iat: Math.floor(Date.now() / 1000),
        exp: Math.floor(Date.now() / 1000) + 3600,
      }),
    ).toString('base64url');
    await expect(service.verify(`${header}.${payload}.`)).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
  });

  it('rejects a different algorithm even when the secret is right', async () => {
    // HS512 with the correct secret is still not this deployment's algorithm.
    const hs512 = await craft({ alg: 'HS512', secret: SECRET });
    await expect(service.verify(hs512)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('rejects a token for a different issuer', async () => {
    const wrongIssuer = await craft({ issuer: 'some-other-api' });
    await expect(service.verify(wrongIssuer)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('rejects a token for a different audience', async () => {
    const wrongAudience = await craft({ audience: 'some-other-client' });
    await expect(service.verify(wrongAudience)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('rejects a correctly signed token that is missing a required claim', async () => {
    // The signature is genuine, so only the claim check can catch this. It is
    // what happens if another service shares the secret.
    for (const claim of ['sub', 'role', 'sid', 'jti'] as const) {
      const incomplete = await craft({ omit: [claim] });
      await expect(service.verify(incomplete), claim).rejects.toMatchObject({
        code: 'UNAUTHORIZED',
      });
    }
  });

  it('rejects nonsense and empty input without throwing anything else', async () => {
    for (const bad of ['', 'not-a-token', 'a.b', 'a.b.c', '....']) {
      await expect(service.verify(bad), JSON.stringify(bad)).rejects.toMatchObject({
        code: 'UNAUTHORIZED',
      });
    }
  });

  it('tolerates a few seconds of clock skew', async () => {
    // Two instances a second apart must not disagree about a valid token.
    const justExpired = await craft({ expiresIn: Math.floor(Date.now() / 1000) - 2 });
    await expect(service.verify(justExpired)).resolves.toMatchObject({ userId: CLAIMS.userId });
  });

  it('gives every rejection the same answer', async () => {
    // Nothing distinguishes the failures on the wire.
    const failures = await Promise.all(
      [
        await craft({ secret: OTHER_SECRET }),
        await craft({ issuer: 'other' }),
        await craft({ audience: 'other' }),
        'garbage',
      ].map((token) =>
        service.verify(token).then(
          () => 'accepted',
          (error: { code: string; statusCode: number; message: string }) => ({
            code: error.code,
            statusCode: error.statusCode,
          }),
        ),
      ),
    );

    for (const failure of failures) {
      expect(failure).toEqual({ code: 'UNAUTHORIZED', statusCode: 401 });
    }
  });

  it('keeps the reason for the log but not in the message the client sees', async () => {
    const expired = await craft({ expiresIn: Math.floor(Date.now() / 1000) - 3600 });
    const error = (await service.verify(expired).catch((e: unknown) => e)) as {
      message: string;
      cause?: unknown;
    };
    // The message is the code, and the client renders `errors.UNAUTHORIZED`.
    expect(error.message).toBe('UNAUTHORIZED');
    expect(String(error.cause)).toMatch(/expired/);
  });
});

describe('TokenService purpose tokens (T2.13 MFA / enrollment)', () => {
  const service = new TokenService(configFor());

  it('mints an mfa token that verifies for exactly that purpose', async () => {
    const { token, expiresIn } = await service.signPurposeToken({
      userId: CLAIMS.userId,
      purpose: 'mfa',
      ttlSeconds: 300,
    });
    expect(expiresIn).toBe(300);
    const verified = await service.verifyPurposeToken(token, 'mfa');
    expect(verified.userId).toBe(CLAIMS.userId);
    expect(verified.purpose).toBe('mfa');
  });

  it('refuses an mfa token presented as an enroll token, and vice versa', async () => {
    const mfa = await service.signPurposeToken({
      userId: CLAIMS.userId,
      purpose: 'mfa',
      ttlSeconds: 300,
    });
    const enroll = await service.signPurposeToken({
      userId: CLAIMS.userId,
      purpose: 'mfa_enroll',
      ttlSeconds: 600,
    });
    await expect(service.verifyPurposeToken(mfa.token, 'mfa_enroll')).rejects.toMatchObject({
      code: 'MFA_INVALID',
      statusCode: 401,
    });
    await expect(service.verifyPurposeToken(enroll.token, 'mfa')).rejects.toMatchObject({
      code: 'MFA_INVALID',
    });
  });

  it('refuses a purpose token presented as an access token', async () => {
    // The escalation this prevents: a five-minute MFA token, issued after
    // only a password, must never authenticate a request by itself.
    const { token } = await service.signPurposeToken({
      userId: CLAIMS.userId,
      purpose: 'mfa',
      ttlSeconds: 300,
    });
    await expect(service.verify(token)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('refuses an access token presented as a purpose token', async () => {
    const { token } = await service.sign(CLAIMS);
    await expect(service.verifyPurposeToken(token, 'mfa')).rejects.toMatchObject({
      code: 'MFA_INVALID',
    });
    await expect(service.verifyPurposeToken(token, 'mfa_enroll')).rejects.toMatchObject({
      code: 'MFA_INVALID',
    });
  });

  it('refuses a forged purpose token that also carries role and sid', async () => {
    // Correctly signed (the test knows the secret), with every access claim
    // plus a purpose: the explicit purpose check in verify() is what refuses
    // it, not the missing-claims check.
    const forged = await craft({ payload: { purpose: 'mfa' } });
    await expect(service.verify(forged)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('refuses an expired purpose token with the same MFA_INVALID', async () => {
    const { token } = await service.signPurposeToken({
      userId: CLAIMS.userId,
      purpose: 'mfa',
      ttlSeconds: -60,
    });
    await expect(service.verifyPurposeToken(token, 'mfa')).rejects.toMatchObject({
      code: 'MFA_INVALID',
    });
  });

  it('refuses garbage and wrong-secret purpose tokens identically', async () => {
    const other = new TokenService(configFor({ JWT_ACCESS_SECRET: OTHER_SECRET }));
    const { token } = await other.signPurposeToken({
      userId: CLAIMS.userId,
      purpose: 'mfa',
      ttlSeconds: 300,
    });
    await expect(service.verifyPurposeToken(token, 'mfa')).rejects.toMatchObject({
      code: 'MFA_INVALID',
    });
    await expect(service.verifyPurposeToken('garbage', 'mfa')).rejects.toMatchObject({
      code: 'MFA_INVALID',
    });
  });
});
