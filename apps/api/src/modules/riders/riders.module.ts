import { Module } from '@nestjs/common';
import { SessionModule } from '../../auth/session.module.js';
import { CsrfGuard } from '../../common/guards/csrf.guard.js';
import { UploadsModule } from '../uploads/uploads.module.js';
import { DeliveryRepository } from './delivery.repository.js';
import { MoneyRepository } from './money.repository.js';
import { MoneyService } from './money.service.js';
import { DeliveryService } from './delivery.service.js';
import { DispatchRepository } from './dispatch.repository.js';
import { DispatchService } from './dispatch.service.js';
import { RidersController } from './riders.controller.js';
import { RidersRepository } from './riders.repository.js';
import { RiderRedesignService } from './redesign.service.js';
import { RidersService } from './riders.service.js';

/**
 * Rider onboarding (T6.01), dispatch (T6.04), delivery
 * execution (T6.06) and rider money (T6.08). `SessionModule` supplies `AuditService`,
 * `UploadsModule` the private-document attach check; `DbModule`,
 * `CryptoModule`, `ConfigModule` and `CacheModule` (the
 * verify-code limiter) are global. `RidersService` is exported
 * for the KYC gate (`requireKycApproved`) T6.02/T6.03 build on;
 * `DispatchService`/`DeliveryService` are stateless, so the
 * orders/admin/jobs modules provide their own instances rather
 * than importing this module's graph.
 */
@Module({
  imports: [SessionModule, UploadsModule],
  controllers: [RidersController],
  providers: [
    RidersRepository,
    RidersService,
    DispatchRepository,
    DispatchService,
    DeliveryRepository,
    DeliveryService,
    MoneyRepository,
    MoneyService,
    RiderRedesignService,
    CsrfGuard,
  ],
  exports: [RidersService, DispatchService, DeliveryService],
})
export class RidersModule {}
