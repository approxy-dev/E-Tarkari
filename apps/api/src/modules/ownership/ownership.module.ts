import { Module } from '@nestjs/common';
import { OwnershipService } from './ownership.service.js';

/**
 * Object-level authorization (T2.14): whether this caller may touch that
 * store or that user's data, as opposed to `RolesGuard`'s route-level
 * "what kind of caller may reach this".
 *
 * A module of its own (spec §5) so feature modules import exactly this
 * and nothing else; `DbModule` is global, so there is nothing to wire.
 * `AppModule` imports it so the provider is in the real graph — and its
 * DI metadata is exercised at boot — before the first route needs it.
 */
@Module({
  providers: [OwnershipService],
  exports: [OwnershipService],
})
export class OwnershipModule {}
