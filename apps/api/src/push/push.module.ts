import { Inject, Injectable, Logger, Module } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import { AppConfig, ConfigModule } from '../config/config.module.js';
import { ExpoPushProvider, FcmPushProvider } from './adapters.js';
import { LogPushProvider } from './log-push.provider.js';
import { PUSH_PROVIDER, type PushProvider } from './push-provider.js';
import { PushReceiptsService } from './push-receipts.service.js';

/**
 * Chooses the push provider from validated config (T7.07), the
 * SMS module's shape: consumers take `PUSH_PROVIDER`, never a
 * concrete class, and the factory maps the one validated enum
 * value to one registered instance (so the log provider's outbox
 * a test reads is the instance the dispatcher sends through).
 *
 * Boot warnings mirror SMS: `log` is refused in
 * production/staging by config validation, so the warning covers
 * the middle environments; a stub warns once at boot instead of
 * being discovered at the first queued push.
 */
@Injectable()
class PushProviderSelection implements OnModuleInit {
  private readonly logger = new Logger('Push');

  constructor(
    @Inject(PUSH_PROVIDER) private readonly provider: PushProvider,
    private readonly config: AppConfig,
  ) {}

  onModuleInit(): void {
    if (this.provider.name === 'log' && this.config.NODE_ENV !== 'development') {
      this.logger.warn(
        `PUSH_PROVIDER=log in ${this.config.NODE_ENV}: pushes are recorded in memory and ` +
          'never delivered. No device will be notified.',
      );
    }
    if (this.provider.name === 'fcm') {
      this.logger.warn(
        'PUSH_PROVIDER=fcm is not implemented: every push will park ' +
          'failed with push_not_implemented. Expo is the live route; see ' +
          'src/push/adapters.ts for what a human must supply for direct FCM/APNs.',
      );
    }
    if (this.provider.name === 'expo' && !this.config.EXPO_ACCESS_TOKEN) {
      // Not a failure: Expo's documented API needs no credential
      // until enhanced push security is enabled on the project.
      // Say so once so the operator makes that choice consciously
      // (docs/runbooks/providers.md §4).
      this.logger.warn(
        'PUSH_PROVIDER=expo without EXPO_ACCESS_TOKEN: sends rely on Expo ' +
          'enhanced push security being off for the project. Enable it and ' +
          'set the token before real devices register.',
      );
    }
  }
}

@Module({
  imports: [ConfigModule],
  providers: [
    PushProviderSelection,
    PushReceiptsService,
    LogPushProvider,
    ExpoPushProvider,
    FcmPushProvider,
    {
      provide: PUSH_PROVIDER,
      inject: [AppConfig, LogPushProvider, ExpoPushProvider, FcmPushProvider],
      useFactory: (
        config: AppConfig,
        log: LogPushProvider,
        expo: ExpoPushProvider,
        fcm: FcmPushProvider,
      ): PushProvider => {
        switch (config.PUSH_PROVIDER) {
          case 'expo':
            return expo;
          case 'fcm':
            return fcm;
          case 'log':
            return log;
        }
      },
    },
  ],
  exports: [PUSH_PROVIDER, LogPushProvider, PushReceiptsService],
})
export class PushModule {}
