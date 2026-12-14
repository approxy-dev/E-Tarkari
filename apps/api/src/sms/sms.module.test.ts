import { Test } from '@nestjs/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { AppConfig, ConfigModule } from '../config/config.module.js';
import { CacheModule } from '../cache/cache.module.js';
import { AakashSmsProvider, SparrowSmsProvider } from './adapters.js';
import { ConsoleSmsProvider } from './console-sms.provider.js';
import { SMS_PROVIDER, type SmsProvider } from './sms-provider.js';
import { SmsModule } from './sms.module.js';
import { SmsService } from './sms.service.js';

/**
 * The spec's acceptance criterion for T2.09: "DI swaps provider by SMS_PROVIDER".
 *
 * The config is overridden per test rather than set in `process.env`, because
 * `AppConfig` is built once from a validated environment and the provider
 * factory reads it — mutating `process.env` after `ConfigModule` is compiled
 * would change nothing and the test would pass for the wrong reason.
 */
async function bootWith(provider: 'log' | 'sparrow' | 'aakash') {
  const moduleRef = await Test.createTestingModule({ imports: [SmsModule] })
    .overrideProvider(AppConfig)
    .useValue({
      SMS_PROVIDER: provider,
      SMS_DAILY_BUDGET: 10,
      TZ: 'Asia/Kathmandu',
      OTP_TTL_SECONDS: 300,
      NODE_ENV: 'test',
      REDIS_URL: undefined,
      REDIS_KEY_PREFIX: '',
    })
    .compile();
  return moduleRef;
}

describe('SmsModule provider selection', () => {
  const opened: Array<{ close: () => Promise<void> }> = [];

  afterEach(async () => {
    // `CacheModule`'s memory store starts a sweeper interval; closing it is what
    // keeps the test process from hanging on exit.
    await Promise.all(opened.splice(0).map((m) => m.close()));
  });

  it('selects the console provider for SMS_PROVIDER=log', async () => {
    const moduleRef = await bootWith('log');
    opened.push({ close: () => moduleRef.close() });
    expect(moduleRef.get<SmsProvider>(SMS_PROVIDER)).toBeInstanceOf(ConsoleSmsProvider);
  });

  it('selects the Sparrow stub for SMS_PROVIDER=sparrow', async () => {
    const moduleRef = await bootWith('sparrow');
    opened.push({ close: () => moduleRef.close() });
    expect(moduleRef.get<SmsProvider>(SMS_PROVIDER)).toBeInstanceOf(SparrowSmsProvider);
  });

  it('selects the Aakash stub for SMS_PROVIDER=aakash', async () => {
    const moduleRef = await bootWith('aakash');
    opened.push({ close: () => moduleRef.close() });
    expect(moduleRef.get<SmsProvider>(SMS_PROVIDER)).toBeInstanceOf(AakashSmsProvider);
  });

  it('exposes the selected provider through SmsService, so callers never pick', async () => {
    const moduleRef = await bootWith('sparrow');
    opened.push({ close: () => moduleRef.close() });
    expect(moduleRef.get(SmsService).providerName).toBe('sparrow');
  });

  it('resolves the console provider as the same instance the token gives', async () => {
    // The factory returns the registered provider rather than constructing a
    // new one; otherwise the outbox a test reads would be an empty second copy.
    const moduleRef = await bootWith('log');
    opened.push({ close: () => moduleRef.close() });
    const viaToken = moduleRef.get<SmsProvider>(SMS_PROVIDER);
    const viaClass = moduleRef.get(ConsoleSmsProvider);
    expect(viaToken).toBe(viaClass);
  });
});

describe('SmsService', () => {
  it('sends through the console provider and exposes the code only via the outbox', async () => {
    const moduleRef = await Test.createTestingModule({ imports: [SmsModule] })
      .overrideProvider(AppConfig)
      .useValue({
        SMS_PROVIDER: 'log',
        SMS_DAILY_BUDGET: 10,
        TZ: 'Asia/Kathmandu',
        OTP_TTL_SECONDS: 300,
        NODE_ENV: 'test',
        REDIS_URL: undefined,
        REDIS_KEY_PREFIX: '',
      })
      .compile();

    const sms = moduleRef.get(SmsService);
    const consoleProvider = moduleRef.get(ConsoleSmsProvider);
    const outcome = await sms.sendOtp({
      phone: '+9779812345678',
      code: '654321',
      purpose: 'login',
      language: 'en',
    });

    expect(outcome).toEqual({ sent: true, providerMessageId: 'console-1' });
    expect(consoleProvider.outbox).toHaveLength(1);
    expect(consoleProvider.outbox[0]?.body).toContain('654321');
    // The body promised the TTL the row actually has.
    expect(consoleProvider.outbox[0]?.body).toContain('5 minutes');

    await moduleRef.close();
  });

  it('reports a budget refusal without sending and without throwing', async () => {
    const moduleRef = await Test.createTestingModule({ imports: [SmsModule] })
      .overrideProvider(AppConfig)
      .useValue({
        SMS_PROVIDER: 'log',
        SMS_DAILY_BUDGET: 1,
        TZ: 'Asia/Kathmandu',
        OTP_TTL_SECONDS: 300,
        NODE_ENV: 'test',
        REDIS_URL: undefined,
        REDIS_KEY_PREFIX: '',
      })
      .compile();

    const sms = moduleRef.get(SmsService);
    const consoleProvider = moduleRef.get(ConsoleSmsProvider);

    expect(
      (
        await sms.sendOtp({
          phone: '+9779812345678',
          code: '111111',
          purpose: 'login',
          language: 'en',
        })
      ).sent,
    ).toBe(true);

    const second = await sms.sendOtp({
      phone: '+9779812345678',
      code: '222222',
      purpose: 'login',
      language: 'en',
    });

    expect(second).toEqual({ sent: false, reason: 'budget' });
    // Exactly one message left the process.
    expect(consoleProvider.outbox).toHaveLength(1);

    await moduleRef.close();
  });

  it('reports a provider failure as not sent instead of throwing', async () => {
    // The route above this returns the same success either way; the boolean is
    // what lets the OTP service delete the row so an undelivered code cannot be
    // guessed later.
    const moduleRef = await Test.createTestingModule({ imports: [SmsModule] })
      .overrideProvider(AppConfig)
      .useValue({
        SMS_PROVIDER: 'sparrow',
        SMS_DAILY_BUDGET: 10,
        TZ: 'Asia/Kathmandu',
        OTP_TTL_SECONDS: 300,
        NODE_ENV: 'test',
        REDIS_URL: undefined,
        REDIS_KEY_PREFIX: '',
      })
      .compile();

    const outcome = await moduleRef.get(SmsService).sendOtp({
      phone: '+9779812345678',
      code: '999999',
      purpose: 'login',
      language: 'en',
    });

    // The stub is distinguished from a transient provider failure
    // (T7.07): the OTP caller ignores the distinction, the
    // notification dispatcher parks the row on it.
    expect(outcome).toEqual({ sent: false, reason: 'not_implemented' });
    await moduleRef.close();
  });

  it('sends a notification through the console provider under the same budget', async () => {
    const moduleRef = await Test.createTestingModule({ imports: [SmsModule] })
      .overrideProvider(AppConfig)
      .useValue({
        SMS_PROVIDER: 'log',
        SMS_DAILY_BUDGET: 1,
        TZ: 'Asia/Kathmandu',
        OTP_TTL_SECONDS: 300,
        NODE_ENV: 'test',
        REDIS_URL: undefined,
        REDIS_KEY_PREFIX: '',
      })
      .compile();

    const sms = moduleRef.get(SmsService);
    const consoleProvider = moduleRef.get(ConsoleSmsProvider);
    const outcome = await sms.sendNotification({
      phone: '+9779812345678',
      body: 'New delivery offer: 1.2 km away',
      language: 'en',
    });
    expect(outcome.sent).toBe(true);
    expect(consoleProvider.outbox[0]?.purpose).toBe('notification');

    // The budget is one counter: the notification spent it, so the
    // next send — OTP or notification — is suppressed.
    expect(
      await sms.sendNotification({
        phone: '+9779812345678',
        body: 'again',
        language: 'en',
      }),
    ).toEqual({ sent: false, reason: 'budget' });
    expect(consoleProvider.outbox).toHaveLength(1);

    await moduleRef.close();
  });

  it('reports a stub gateway as not_implemented for notifications', async () => {
    const moduleRef = await Test.createTestingModule({ imports: [SmsModule] })
      .overrideProvider(AppConfig)
      .useValue({
        SMS_PROVIDER: 'aakash',
        SMS_DAILY_BUDGET: 10,
        TZ: 'Asia/Kathmandu',
        OTP_TTL_SECONDS: 300,
        NODE_ENV: 'test',
        REDIS_URL: undefined,
        REDIS_KEY_PREFIX: '',
      })
      .compile();

    expect(
      await moduleRef.get(SmsService).sendNotification({
        phone: '+9779812345678',
        body: 'New delivery offer',
        language: 'ne',
      }),
    ).toEqual({ sent: false, reason: 'not_implemented' });
    await moduleRef.close();
  });
});

// `ConfigModule` and `CacheModule` are imported by `SmsModule`; referencing them
// here keeps the import list honest if the module's own imports change.
void ConfigModule;
void CacheModule;
