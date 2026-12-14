import { Injectable, Logger, Module, type OnModuleInit } from '@nestjs/common';
import { AppConfig } from '../config/config.module.js';
import { LocalStorageAdapter } from './local-storage.adapter.js';
import { S3StorageAdapter } from './s3-storage.adapter.js';
import { STORAGE_PORT, type StoragePort } from './storage.port.js';

/**
 * Chooses the storage adapter from validated config (T3.02), exactly
 * as `SmsModule` chooses the SMS provider: consumers inject
 * `STORAGE_PORT` and never a concrete class, so a test can substitute
 * a fake and a vendor name never reaches the uploads service.
 *
 * The boot line mirrors SMS: `local` is refused in
 * production/staging by the schema, so the reachable surprise is a
 * development/test process whose uploads live on this disk — worth
 * one warning, because a confirmed file that vanishes with the
 * container otherwise looks like data loss. `s3` logs the endpoint
 * host and bucket layout (never credentials) so an operator can
 * confirm which storage a process is talking to from its first log
 * lines.
 */
@Injectable()
class StorageSelection implements OnModuleInit {
  private readonly logger = new Logger('Storage');

  constructor(
    private readonly config: AppConfig,
    private readonly s3: S3StorageAdapter,
  ) {}

  onModuleInit(): void {
    if (this.config.STORAGE_PROVIDER === 'local') {
      this.logger.warn(
        `STORAGE_PROVIDER=local in ${this.config.NODE_ENV}: uploads are stored on this ` +
          `machine's disk under ${this.config.STORAGE_LOCAL_DIR} and served by the API. ` +
          'Development only; production/staging refuse this adapter.',
      );
    } else {
      this.logger.log(`STORAGE_PROVIDER=s3: ${this.s3.describe()}`);
    }
  }
}

@Module({
  providers: [
    StorageSelection,
    LocalStorageAdapter,
    S3StorageAdapter,
    {
      provide: STORAGE_PORT,
      inject: [AppConfig, LocalStorageAdapter, S3StorageAdapter],
      useFactory: (
        config: AppConfig,
        local: LocalStorageAdapter,
        s3: S3StorageAdapter,
      ): StoragePort => (config.STORAGE_PROVIDER === 's3' ? s3 : local),
    },
  ],
  exports: [STORAGE_PORT],
})
export class StorageModule {}
