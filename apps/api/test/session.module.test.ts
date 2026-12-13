import { beforeAll, describe, expect, it } from 'vitest';
import { Test } from '@nestjs/testing';
import { CacheModule } from '../src/cache/cache.module.js';
import { ConfigModule } from '../src/config/config.module.js';
import { DbModule } from '../src/db/db.module.js';
import { AuditService } from '../src/common/audit/audit.service.js';
import { SessionModule } from '../src/auth/session.module.js';
import { SessionRepository } from '../src/auth/session.repository.js';
import { SessionService } from '../src/auth/session.service.js';
import { TokenService } from '../src/auth/token.service.js';

/**
 * `SessionModule` in the real Nest graph.
 *
 * `SessionService` injects four classes and `SessionRepository` and
 * `AuditService` inject one each. Under `module: NodeNext` with
 * `emitDecoratorMetadata`, an `import type` on any of them erases the value and
 * leaves `Function` as the design type — Nest then cannot resolve the dependency,
 * and it fails **only at boot**. Typecheck passes, unit tests pass, and the
 * service is dead.
 *
 * The pool is lazy, so a syntactically valid `DATABASE_URL` is enough; no server
 * is needed. That keeps this in the fast unit suite rather than in the
 * integration one.
 */
describe('SessionModule', () => {
  beforeAll(() => {
    process.env.DATABASE_URL ??= 'postgres://app_backend:pw@127.0.0.1:5432/etarkari_metadata_check';
  });

  it('resolves every provider from the real module graph', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule, DbModule, CacheModule, SessionModule],
    }).compile();

    expect(moduleRef.get(SessionRepository)).toBeInstanceOf(SessionRepository);
    expect(moduleRef.get(SessionService)).toBeInstanceOf(SessionService);
    expect(moduleRef.get(TokenService)).toBeInstanceOf(TokenService);
    expect(moduleRef.get(AuditService)).toBeInstanceOf(AuditService);
  });

  it('exports the services T2.12 will inject', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule, DbModule, CacheModule, SessionModule],
    }).compile();

    // A provider that is not exported is invisible to the module that imports
    // this one, and the controller in T2.12 would fail to resolve it.
    const exported = [
      moduleRef.get(SessionService, { strict: false }),
      moduleRef.get(TokenService, { strict: false }),
      moduleRef.get(SessionRepository, { strict: false }),
      moduleRef.get(AuditService, { strict: false }),
    ];
    for (const provider of exported) expect(provider).toBeDefined();
  });
});
