import { Module } from '@nestjs/common';
import { SessionModule } from '../../auth/session.module.js';
import { CsrfGuard } from '../../common/guards/csrf.guard.js';
import { UploadsModule } from '../uploads/uploads.module.js';
import { DispatchRepository } from './dispatch.repository.js';
import { DispatchService } from './dispatch.service.js';
import { RidersController } from './riders.controller.js';
import { RidersRepository } from './riders.repository.js';
import { RidersService } from './riders.service.js';

/**
 * Rider onboarding (T6.01) and dispatch (T6.04). `SessionModule`
 * supplies `AuditService`, `UploadsModule` the private-document
 * attach check; `DbModule`, `CryptoModule` and `ConfigModule`
 * are global. `RidersService` is exported for the KYC gate
 * (`requireKycApproved`) T6.02/T6.03 build on; `DispatchService`
 * is stateless, so the orders/admin/jobs modules provide their
 * own instance rather than importing this module's graph.
 */
@Module({
  imports: [SessionModule, UploadsModule],
  controllers: [RidersController],
  providers: [RidersRepository, RidersService, DispatchRepository, DispatchService, CsrfGuard],
  exports: [RidersService, DispatchService],
})
export class RidersModule {}
