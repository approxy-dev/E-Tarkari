import { Controller, Get, Query } from '@nestjs/common';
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
 * `/admin/audit` (T7.05): the whole audit trail, read-only,
 * newest first, filterable by entity, actor, action and time
 * window. Admin-only at the class level; a read, so no CSRF
 * guard, and no write route exists anywhere for these rows.
 */
@Controller('admin/audit')
@Roles('admin')
export class AdminAuditController {
  constructor(private readonly audit: AuditBrowsingService) {}

  @Get()
  @RateLimit(RATE_LIMITS.adminAuditReads)
  list(
    @CurrentUser() caller: AuthenticatedUser,
    @Query(new ZodValidationPipe(AuditListQuerySchema)) query: AuditListQuery,
  ): Promise<CursorPage<AuditEntry>> {
    return this.audit.listAdmin(caller, query);
  }
}
