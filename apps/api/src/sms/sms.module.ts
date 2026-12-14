import { Inject, Injectable, Logger, Module } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import { AppConfig, ConfigModule } from '../config/config.module.js';
import { CacheModule } from '../cache/cache.module.js';
import { AakashSmsProvider, SparrowSmsProvider } from './adapters.js';
import { ConsoleSmsProvider } from './console-sms.provider.js';
import { SmsBudgetService } from './sms-budget.service.js';
import { SMS_PROVIDER, type SmsProvider } from './sms-provider.js';
import { SmsService } from './sms.service.js';

/**
 * Chooses the SMS provider from validated config.
 *
 * The provider is a *port*, so every consumer takes `SMS_PROVIDER` and never a
 * concrete class. That is what lets a test substitute a recording fake, and what
 * keeps a vendor name out of the OTP service.
 *
 * ## Why a factory and not three conditionally-registered providers
 *
 * `SMS_PROVIDER` is validated as an enum, so a typo stops the boot. The factory
 * then maps that one value to one instance. Registering all three and selecting
 * at call time would mean every provider is constructed on every boot — and the
 * unimplemented ones log their requirements even when unused.
 *
 * ## The boot warning
 *
 * `log` is refused in production by config validation, so reaching production
 * with it is impossible. This warns for the middle cases: staging on `log`
 * cannot deliver an OTP to anyone, and an operator who set it to test a flow
 * needs to be told that no message will arrive.
 */
@Injectable()
class SmsProviderSelection implements OnModuleInit {
  private readonly logger = new Logger('Sms');

  constructor(
    @Inject(SMS_PROVIDER) private readonly provider: SmsProvider,
    private readonly config: AppConfig,
  ) {}

  onModuleInit(): void {
    if (this.provider.name === 'console' && this.config.NODE_ENV !== 'development') {
      this.logger.warn(
        `SMS_PROVIDER=log in ${this.config.NODE_ENV}: messages are recorded in memory and ` +
          'never delivered. OTPs will not reach a phone.',
      );
    }
    if (this.provider.name === 'aakash') {
      // The stub throws on send with the list of what is missing. Saying so
      // once at boot is better than discovering it at the first login.
      this.logger.warn(
        'SMS_PROVIDER=aakash is not implemented: every send will fail. ' +
          'See src/sms/adapters.ts for what a human must supply.',
      );
    }
    if (
      this.provider.name === 'sparrow' &&
      this.config.isProductionLike &&
      this.config.SPARROW_BASE_URL.startsWith('http://')
    ) {
      // Sparrow's public guide documents plain HTTP. OTPs and the
      // API token travelling plaintext is a decision an operator
      // must make consciously (docs/runbooks/providers.md §1):
      // confirm an HTTPS endpoint with Sparrow and set
      // SPARROW_BASE_URL to it.
      this.logger.warn(
        'SPARROW_BASE_URL is http: OTPs and the Sparrow token will travel ' +
          'plaintext. Confirm an HTTPS endpoint with Sparrow if the account ' +
          'has one (docs/runbooks/providers.md).',
      );
    }
  }
}

@Module({
  imports: [ConfigModule, CacheModule],
  providers: [
    SmsBudgetService,
    SmsService,
    SmsProviderSelection,
    ConsoleSmsProvider,
    SparrowSmsProvider,
    AakashSmsProvider,
    {
      // The public seams are the token and `SmsService`; the three concrete
      // providers are registered so the factory can return one of them (Nest
      // would otherwise instantiate it again outside the container and the
      // console provider's outbox would not be the one a test reads).
      provide: SMS_PROVIDER,
      inject: [AppConfig, ConsoleSmsProvider, SparrowSmsProvider, AakashSmsProvider],
      useFactory: (
        config: AppConfig,
        consoleProvider: ConsoleSmsProvider,
        sparrow: SparrowSmsProvider,
        aakash: AakashSmsProvider,
      ): SmsProvider => {
        switch (config.SMS_PROVIDER) {
          case 'sparrow':
            return sparrow;
          case 'aakash':
            return aakash;
          case 'log':
            return consoleProvider;
        }
      },
    },
  ],
  exports: [SMS_PROVIDER, SmsService, SmsBudgetService, ConsoleSmsProvider],
})
export class SmsModule {}
