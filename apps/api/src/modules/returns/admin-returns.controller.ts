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
  AdminReturnListQuerySchema,
  type AdminReturnListQuery,
  type ReturnSummary,
} from '../../openapi/schemas/returns.schema.js';
import { ReturnsService } from './returns.service.js';

/**
 * `/admin/returns` (T7.04): the global returns review queue,
 * oldest first — the drill-down behind the `returns` count in
 * `GET /admin/queues`, which previously had only per-store
 * lists behind it. Read-only: decisions stay on
 * `/stores/:id/returns/:returnId/*`, where the admin override
 * already lives, so there is one decision surface, not two.
 */
@Controller('admin/returns')
@Roles('admin')
export class AdminReturnsController {
  constructor(private readonly returns: ReturnsService) {}

  @Get()
  @RateLimit(RATE_LIMITS.adminReturnReads)
  list(
    @CurrentUser() caller: AuthenticatedUser,
    @Query(new ZodValidationPipe(AdminReturnListQuerySchema)) query: AdminReturnListQuery,
  ): Promise<CursorPage<ReturnSummary>> {
    return this.returns.listAdmin(caller, query);
  }
}
