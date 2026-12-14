import { Test } from '@nestjs/testing';
import { describe, expect, it } from 'vitest';
import { AppConfig } from '../config/config.module.js';
import { DbModule } from '../db/db.module.js';
import { DbService } from '../db/db.service.js';
import { ExpoPushProvider, FcmPushProvider } from './adapters.js';
import { LogPushProvider } from './log-push.provider.js';
import { PUSH_PROVIDER, type PushProvider } from './push-provider.js';
import { PushModule } from './push.module.js';

/**
 * DI swaps the push provider by `PUSH_PROVIDER` (T7.07), the SMS
 * module test's shape: config is overridden per test because
 * `AppConfig` is built once from a validated environment.
 */
async function bootWith(provider: 'log' | 'expo' | 'fcm') {
  return (
    Test.createTestingModule({ imports: [PushModule, DbModule] })
      .overrideProvider(AppConfig)
      .useValue({ PUSH_PROVIDER: provider, NODE_ENV: 'test' })
      // PushReceiptsService reads push_tickets; DbModule is global
      // in the app, a stub suffices for provider selection.
      .overrideProvider(DbService)
      .useValue({ query: async () => [], withTx: async () => undefined })
      .compile()
  );
}

describe('PushModule provider selection', () => {
  it('selects the log provider for PUSH_PROVIDER=log, same instance as the class', async () => {
    const moduleRef = await bootWith('log');
    const viaToken = moduleRef.get<PushProvider>(PUSH_PROVIDER);
    expect(viaToken).toBeInstanceOf(LogPushProvider);
    // The factory returns the registered provider, so the outbox a
    // test reads is the one the dispatcher sends through.
    expect(viaToken).toBe(moduleRef.get(LogPushProvider));
    await moduleRef.close();
  });

  it('selects the live Expo adapter for PUSH_PROVIDER=expo', async () => {
    const moduleRef = await bootWith('expo');
    expect(moduleRef.get<PushProvider>(PUSH_PROVIDER)).toBeInstanceOf(ExpoPushProvider);
    await moduleRef.close();
  });

  it('selects the FCM stub for PUSH_PROVIDER=fcm', async () => {
    const moduleRef = await bootWith('fcm');
    expect(moduleRef.get<PushProvider>(PUSH_PROVIDER)).toBeInstanceOf(FcmPushProvider);
    await moduleRef.close();
  });
});
