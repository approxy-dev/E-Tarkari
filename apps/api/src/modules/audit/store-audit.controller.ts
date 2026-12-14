import { Controller, Get, Param, Query } from '@nestjs/common';
import { RATE_LIMITS } from '../../cache/rate-limit.rules.js';
import {
  CurrentUser,
  type AuthenticatedUser,
} from '../../common/decorators/current-user.decorator.js';
import { RateLimit } from '../../common/decorators/rate-limit.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import type { CursorPage } from '../../common/pagination/pagination.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import {
  AuditListQuerySchema,
  type AuditEntry,
  type AuditListQuery,
} from '../../openapi/schemas/audit.schema.js';
import { AuditBrowsingService } from './audit-browsing.service.js';

/**
 * `/stores/:id/audit` (T7.05): one store's audit trail,
 * read-only, newest first — the store itself and its
 * products, variants, batches, offers, orders (with their
 * payments, refunds, returns, reviews and assignments) and
 * settlements. Owner and managers only: plain staff answer
 * 403 in the service (the settlement-visibility rule), a
 * caller with no relationship to the store answers the
 * hide-existence 404, and an admin may read any store's
 * trail. The role declaration admits staff so the service can
 * answer that clearer 403 instead of the guard's.
 */
@Controller('stores/:id/audit')
@Roles('admin', 'store_owner', 'store_staff')
export class StoreAuditController {
  constructor(private readonly audit: AuditBrowsingService) {}

  @Get()
  @RateLimit(RATE_LIMITS.storeAuditReads)
  list(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Query(new ZodValidationPipe(AuditListQuerySchema)) query: AuditListQuery,
  ): Promise<CursorPage<AuditEntry>> {
    return this.audit.listStore(caller, id, query);
  }
}
