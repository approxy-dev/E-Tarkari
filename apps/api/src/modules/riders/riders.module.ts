import { Module } from '@nestjs/common';
import { SessionModule } from '../../auth/session.module.js';
import { CsrfGuard } from '../../common/guards/csrf.guard.js';
import { UploadsModule } from '../uploads/uploads.module.js';
import { RidersController } from './riders.controller.js';
import { RidersRepository } from './riders.repository.js';
import { RidersService } from './riders.service.js';

/**
 * Rider onboarding (T6.01). `SessionModule` supplies `AuditService`,
 * `UploadsModule` the private-document attach check; `DbModule`,
 * `CryptoModule` and `ConfigModule` are global. The service is
 * exported for the KYC gate (`requireKycApproved`) T6.02/T6.03
 * build on.
 */
@Module({
  imports: [SessionModule, UploadsModule],
  controllers: [RidersController],
  providers: [RidersRepository, RidersService, CsrfGuard],
  exports: [RidersService],
})
export class RidersModule {}
