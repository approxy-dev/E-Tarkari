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
  StoreSettlementListQuerySchema,
  type Settlement,
  type SettlementDetail,
  type StoreSettlementListQuery,
} from '../../openapi/schemas/settlement.schema.js';
import { SettlementService } from '../settlements/settlement.service.js';

/**
 * `/stores/:id/settlements` (T6.09): the store's own settlement
 * batches, read-only. Financial visibility is owner + manager:
 * plain staff answer 403 (the store was listed to them), another
 * store's people the ownership 404 — both decided in the
 * service; the role list here admits staff so the service can
 * answer the clearer 403 instead of the guard's. Admins may
 * read here too, as with `GET /stores/:id`.
 */
@Controller('stores/:id/settlements')
@Roles('admin', 'store_owner', 'store_staff')
export class StoreSettlementsController {
  constructor(private readonly settlements: SettlementService) {}

  @Get()
  @RateLimit(RATE_LIMITS.storeSettlementReads)
  list(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Query(new ZodValidationPipe(StoreSettlementListQuerySchema))
    query: StoreSettlementListQuery,
  ): Promise<CursorPage<Settlement>> {
    return this.settlements.listStore(caller, id, query);
  }

  @Get(':settlementId')
  @RateLimit(RATE_LIMITS.storeSettlementReads)
  get(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Param('settlementId') settlementId: string,
  ): Promise<SettlementDetail> {
    return this.settlements.getStore(caller, id, settlementId);
  }
}
