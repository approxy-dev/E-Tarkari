import { Body, Controller, Get, Headers, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { RATE_LIMITS } from '../../cache/rate-limit.rules.js';
import {
  CurrentUser,
  type AuthenticatedUser,
} from '../../common/decorators/current-user.decorator.js';
import { RateLimit } from '../../common/decorators/rate-limit.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { CsrfGuard } from '../../common/guards/csrf.guard.js';
import { clientIp } from '../../common/util/ip.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import {
  WalletQuerySchema,
  WalletTopupRequestSchema,
  type WalletQuery,
  type WalletResponse,
  type WalletTopup,
  type WalletTopupRequest,
} from '../../openapi/schemas/wallet.schema.js';
import { WalletService } from './wallet.service.js';

/**
 * `/me/wallet` (T5.04 balance + ledger) and
 * `/me/wallet/topup` (top-up initiation). Customer-only (the
 * orders pattern), `CsrfGuard` on the write for
 * cookie-authenticated callers, rate-limited per user.
 *
 * The read creates nothing: a customer with no ledger entry
 * yet has no wallet row (the ledger trigger creates it lazily)
 * and reads balance `0.00` with an empty ledger.
 *
 * Top-up's status is the idempotency answer, as initiation's
 * is: 201 when this request created the pending top-up, 200
 * when the `Idempotency-Key` replayed the one it had already
 * created. The key is a header, validated by the service so a
 * missing/malformed key is the same 422 envelope as a body
 * failure. Until the provider adapters go live (T11.05) the
 * stub refuses 501 and the initiation rolls back whole — no
 * pending row is left behind. The wallet is credited only by
 * the verified provider callback, never here.
 */
@Controller('me/wallet')
@Roles('customer')
export class WalletController {
  constructor(private readonly wallet: WalletService) {}

  @Get()
  @RateLimit(RATE_LIMITS.walletReads)
  get(
    @CurrentUser() caller: AuthenticatedUser,
    @Query(new ZodValidationPipe(WalletQuerySchema)) query: WalletQuery,
  ): Promise<WalletResponse> {
    return this.wallet.get(caller, query);
  }

  @Post('topup')
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.walletTopup)
  async topup(
    @CurrentUser() caller: AuthenticatedUser,
    @Body(new ZodValidationPipe(WalletTopupRequestSchema)) body: WalletTopupRequest,
    @Headers('idempotency-key') idempotencyKey: string | string[] | undefined,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<WalletTopup> {
    const result = await this.wallet.topup(caller, body, idempotencyKey, {
      ip: clientIp(request),
    });
    response.status(result.created ? 201 : 200);
    return result.topup;
  }
}
