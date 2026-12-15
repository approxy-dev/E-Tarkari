import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { RATE_LIMITS } from '../../cache/rate-limit.rules.js';
import {
  CurrentUser,
  type AuthenticatedUser,
} from '../../common/decorators/current-user.decorator.js';
import { RateLimit } from '../../common/decorators/rate-limit.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { CsrfGuard } from '../../common/guards/csrf.guard.js';
import type { CursorPage } from '../../common/pagination/pagination.js';
import { clientIp } from '../../common/util/ip.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import {
  AttachRiderDocumentBodySchema,
  AvailableOrdersQuerySchema,
  CreateRiderBodySchema,
  CreateRiderPayoutBodySchema,
  DropOrderBodySchema,
  ReportDeliveryFailureBodySchema,
  RiderEarningsListQuerySchema,
  RiderLocationBodySchema,
  RiderOnlineBodySchema,
  RiderPayoutListQuerySchema,
  UpdateRiderBodySchema,
  VerifyDeliveryCodeBodySchema,
  type AttachRiderDocumentBody,
  type AvailableOrdersQuery,
  type CreateRiderBody,
  type CreateRiderPayoutBody,
  type DropOrderBody,
  type ReportDeliveryFailureBody,
  type RiderAvailability,
  type RiderBalance,
  type RiderCurrentOrder,
  type RiderDeliveryCompletion,
  type RiderEarning,
  type RiderEarningsListQuery,
  type RiderLocationBody,
  type RiderLocationResponse,
  type RiderAssignment,
  type RiderAssignmentOffers,
  type RiderAvailableOrders,
  type RiderOnlineBody,
  type RiderOrderDropResult,
  type RiderPayout,
  type RiderPayoutDetail,
  type RiderPayoutListQuery,
  type RiderProfile,
  type UpdateRiderBody,
  type VerifyDeliveryCodeBody,
} from '../../openapi/schemas/rider.schema.js';
import {
  AttachRegistrationDocumentBodySchema,
  CreateCodDepositBodySchema,
  SaveRegistrationDraftBodySchema,
  type AttachRegistrationDocumentBody,
  type AvailablePackages,
  type CodDeposit,
  type CodLedger,
  type CreateCodDepositBody,
  type PackageReservation,
  type RiderRegistration,
  type SaveRegistrationDraftBody,
} from '../../openapi/schemas/redesign.schema.js';
import { DeliveryService } from './delivery.service.js';
import { RiderRedesignService } from './redesign.service.js';
import { MoneyService } from './money.service.js';
import { DispatchService } from './dispatch.service.js';
import { RidersService } from './riders.service.js';

/**
 * `/me/rider` (T6.01, availability + location T6.03, dispatch
 * offers T6.04, pull listing T6.05, delivery execution T6.06):
 * rider onboarding, the caller's own KYC profile, going
 * online/offline with location pings, the open dispatch offers
 * made to the caller, the ready orders near the caller they
 * may claim, and the active delivery they are executing
 * (current/picked-up/verify-code/delivered/drop/failed).
 * Rider-only at the class level — the role is chosen at
 * OTP signup (T2.12) and onboarding does not grant it, so a
 * customer/store/admin caller is 403 here. Unsafe methods carry
 * `CsrfGuard` for cookie-authenticated callers; bearer callers are
 * exempt inside the guard. Identity numbers in bodies are
 * redacted from logs and never returned (masked last-4 only).
 */
@Controller('me/rider')
@Roles('rider')
export class RidersController {
  constructor(
    private readonly riders: RidersService,
    private readonly dispatch: DispatchService,
    private readonly delivery: DeliveryService,
    private readonly money: MoneyService,
    private readonly redesign: RiderRedesignService,
  ) {}

  @Post()
  @HttpCode(201)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.riderProfileMutations)
  onboard(
    @CurrentUser() caller: AuthenticatedUser,
    @Body(new ZodValidationPipe(CreateRiderBodySchema)) body: CreateRiderBody,
    @Req() request: Request,
  ): Promise<RiderProfile> {
    return this.riders.onboard(caller, body, { ip: clientIp(request) });
  }

  @Get()
  @RateLimit(RATE_LIMITS.riderProfileReads)
  getMine(@CurrentUser() caller: AuthenticatedUser): Promise<RiderProfile> {
    return this.riders.getMine(caller);
  }

  @Patch()
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.riderProfileMutations)
  updateMine(
    @CurrentUser() caller: AuthenticatedUser,
    @Body(new ZodValidationPipe(UpdateRiderBodySchema)) body: UpdateRiderBody,
    @Req() request: Request,
  ): Promise<RiderProfile> {
    return this.riders.updateMine(caller, body, { ip: clientIp(request) });
  }

  @Put('documents/:docType')
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.riderProfileMutations)
  attachDocument(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('docType') docType: string,
    @Body(new ZodValidationPipe(AttachRiderDocumentBodySchema)) body: AttachRiderDocumentBody,
    @Req() request: Request,
  ): Promise<RiderProfile> {
    return this.riders.attachDocument(caller, docType, body, { ip: clientIp(request) });
  }

  @Post('online')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.riderAvailabilityMutations)
  goOnline(
    @CurrentUser() caller: AuthenticatedUser,
    @Body(new ZodValidationPipe(RiderOnlineBodySchema)) body: RiderOnlineBody,
    @Req() request: Request,
  ): Promise<RiderAvailability> {
    return this.riders.goOnline(caller, body, { ip: clientIp(request) });
  }

  @Post('offline')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.riderAvailabilityMutations)
  goOffline(
    @CurrentUser() caller: AuthenticatedUser,
    @Req() request: Request,
  ): Promise<RiderAvailability> {
    return this.riders.goOffline(caller, { ip: clientIp(request) });
  }

  @Post('location')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.riderLocationPings)
  recordLocation(
    @CurrentUser() caller: AuthenticatedUser,
    @Body(new ZodValidationPipe(RiderLocationBodySchema)) body: RiderLocationBody,
  ): Promise<RiderLocationResponse> {
    return this.riders.recordLocation(caller, body);
  }

  @Get('assignments')
  @RateLimit(RATE_LIMITS.riderAssignmentReads)
  listAssignments(@CurrentUser() caller: AuthenticatedUser): Promise<RiderAssignmentOffers> {
    return this.dispatch.listMine(caller);
  }

  @Post('assignments/:id/accept')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.riderAssignmentMutations)
  acceptAssignment(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Req() request: Request,
  ): Promise<RiderAssignment> {
    return this.dispatch.accept(caller, id, { ip: clientIp(request) });
  }

  @Get('available-orders')
  @RateLimit(RATE_LIMITS.riderAvailableOrderReads)
  listAvailableOrders(
    @CurrentUser() caller: AuthenticatedUser,
    @Query(new ZodValidationPipe(AvailableOrdersQuerySchema)) query: AvailableOrdersQuery,
  ): Promise<RiderAvailableOrders> {
    return this.dispatch.listAvailable(caller, query);
  }

  @Post('available-orders/:orderId/claim')
  @HttpCode(201)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.riderAvailableOrderClaims)
  claimAvailableOrder(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('orderId') orderId: string,
    @Req() request: Request,
  ): Promise<RiderAssignment> {
    return this.dispatch.claim(caller, orderId, { ip: clientIp(request) });
  }

  @Post('assignments/:id/reject')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.riderAssignmentMutations)
  rejectAssignment(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Req() request: Request,
  ): Promise<RiderAssignment> {
    return this.dispatch.reject(caller, id, { ip: clientIp(request) });
  }

  @Get('orders/current')
  @RateLimit(RATE_LIMITS.riderCurrentOrderReads)
  currentOrder(@CurrentUser() caller: AuthenticatedUser): Promise<RiderCurrentOrder> {
    return this.delivery.current(caller);
  }

  @Post('orders/:id/picked-up')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.riderDeliveryMutations)
  pickedUp(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Req() request: Request,
  ): Promise<RiderCurrentOrder> {
    return this.delivery.pickedUp(caller, id, { ip: clientIp(request) });
  }

  @Post('orders/:id/verify-code')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.riderDeliveryCodeVerify)
  verifyCode(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(VerifyDeliveryCodeBodySchema)) body: VerifyDeliveryCodeBody,
    @Req() request: Request,
  ): Promise<RiderCurrentOrder> {
    return this.delivery.verifyCode(caller, id, body, { ip: clientIp(request) });
  }

  @Post('orders/:id/delivered')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.riderDeliveryMutations)
  delivered(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Req() request: Request,
  ): Promise<RiderDeliveryCompletion> {
    return this.delivery.delivered(caller, id, { ip: clientIp(request) });
  }

  @Post('orders/:id/drop')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.riderDeliveryMutations)
  dropOrder(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(DropOrderBodySchema)) body: DropOrderBody,
    @Req() request: Request,
  ): Promise<RiderOrderDropResult> {
    return this.delivery.drop(caller, id, body, { ip: clientIp(request) });
  }

  @Post('orders/:id/failed')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.riderDeliveryMutations)
  reportFailedDelivery(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(ReportDeliveryFailureBodySchema))
    body: ReportDeliveryFailureBody,
    @Req() request: Request,
  ): Promise<RiderCurrentOrder> {
    return this.delivery.reportFailure(caller, id, body, { ip: clientIp(request) });
  }

  @Get('balance')
  @RateLimit(RATE_LIMITS.riderMoneyReads)
  balance(@CurrentUser() caller: AuthenticatedUser): Promise<RiderBalance> {
    return this.money.balance(caller);
  }

  @Get('earnings')
  @RateLimit(RATE_LIMITS.riderMoneyReads)
  listEarnings(
    @CurrentUser() caller: AuthenticatedUser,
    @Query(new ZodValidationPipe(RiderEarningsListQuerySchema))
    query: RiderEarningsListQuery,
  ): Promise<CursorPage<RiderEarning>> {
    return this.money.listEarnings(caller, query);
  }

  @Post('payouts')
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.riderPayoutRequests)
  async requestPayout(
    @CurrentUser() caller: AuthenticatedUser,
    @Body(new ZodValidationPipe(CreateRiderPayoutBodySchema)) body: CreateRiderPayoutBody,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<RiderPayout> {
    const result = await this.money.requestPayout(caller, body, {
      ip: clientIp(request),
    });
    response.status(result.created ? 201 : 200);
    return result.payout;
  }

  @Get('payouts')
  @RateLimit(RATE_LIMITS.riderMoneyReads)
  listPayouts(
    @CurrentUser() caller: AuthenticatedUser,
    @Query(new ZodValidationPipe(RiderPayoutListQuerySchema)) query: RiderPayoutListQuery,
  ): Promise<CursorPage<RiderPayout>> {
    return this.money.listPayouts(caller, query);
  }

  // ---- Redesign Phase F: registration, packages, COD ledger ----

  @Get('registration')
  @RateLimit(RATE_LIMITS.riderProfileReads)
  getRegistration(@CurrentUser() caller: AuthenticatedUser): Promise<RiderRegistration> {
    return this.redesign.getRegistration(caller);
  }

  @Put('registration/draft')
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.riderProfileMutations)
  saveRegistrationDraft(
    @CurrentUser() caller: AuthenticatedUser,
    @Body(new ZodValidationPipe(SaveRegistrationDraftBodySchema))
    body: SaveRegistrationDraftBody,
  ): Promise<RiderRegistration> {
    return this.redesign.saveDraft(caller, body);
  }

  @Put('registration/documents/:docType')
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.riderProfileMutations)
  attachRegistrationDocument(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('docType') docType: string,
    @Body(new ZodValidationPipe(AttachRegistrationDocumentBodySchema))
    body: AttachRegistrationDocumentBody,
  ): Promise<RiderRegistration> {
    return this.redesign.attachDocument(caller, docType, body);
  }

  @Post('registration/submit')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.riderProfileMutations)
  submitRegistration(
    @CurrentUser() caller: AuthenticatedUser,
    @Req() request: Request,
  ): Promise<RiderRegistration> {
    return this.redesign.submitRegistration(caller, { ip: clientIp(request) });
  }

  @Post('registration/resubmit')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.riderProfileMutations)
  resubmitRegistration(
    @CurrentUser() caller: AuthenticatedUser,
    @Req() request: Request,
  ): Promise<RiderRegistration> {
    return this.redesign.submitRegistration(caller, { ip: clientIp(request) });
  }

  @Get('packages/available')
  @RateLimit(RATE_LIMITS.riderAvailableOrderReads)
  listPackages(@CurrentUser() caller: AuthenticatedUser): Promise<AvailablePackages> {
    return this.redesign.listPackages(caller);
  }

  @Post('packages/:orderId/reserve')
  @HttpCode(201)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.riderAvailableOrderClaims)
  reservePackage(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('orderId') orderId: string,
    @Req() request: Request,
  ): Promise<PackageReservation> {
    return this.redesign.reservePackage(caller, orderId, { ip: clientIp(request) });
  }

  @Post('packages/:orderId/confirm')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.riderAvailableOrderClaims)
  confirmPackage(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('orderId') orderId: string,
    @Req() request: Request,
  ): Promise<PackageReservation> {
    return this.redesign.confirmPackage(caller, orderId, { ip: clientIp(request) });
  }

  @Delete('packages/:orderId/reservation')
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.riderAvailableOrderClaims)
  releasePackage(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('orderId') orderId: string,
    @Req() request: Request,
  ): Promise<PackageReservation> {
    return this.redesign.releasePackage(caller, orderId, { ip: clientIp(request) });
  }

  @Get('cod-ledger')
  @RateLimit(RATE_LIMITS.riderMoneyReads)
  codLedger(@CurrentUser() caller: AuthenticatedUser): Promise<CodLedger> {
    return this.redesign.codLedger(caller);
  }

  @Post('cod-deposits')
  @HttpCode(201)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.riderPayoutRequests)
  submitCodDeposit(
    @CurrentUser() caller: AuthenticatedUser,
    @Body(new ZodValidationPipe(CreateCodDepositBodySchema)) body: CreateCodDepositBody,
    @Req() request: Request,
  ): Promise<CodDeposit> {
    return this.redesign.submitCodDeposit(caller, body, { ip: clientIp(request) });
  }

  @Get('payouts/:id')
  @RateLimit(RATE_LIMITS.riderMoneyReads)
  getPayout(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
  ): Promise<RiderPayoutDetail> {
    return this.money.getPayout(caller, id);
  }
}
