import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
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
  AttachRiderDocumentBodySchema,
  CreateRiderBodySchema,
  UpdateRiderBodySchema,
  type AttachRiderDocumentBody,
  type CreateRiderBody,
  type RiderProfile,
  type UpdateRiderBody,
} from '../../openapi/schemas/rider.schema.js';
import { RidersService } from './riders.service.js';

/**
 * `/me/rider` (T6.01): rider onboarding and the caller's own KYC
 * profile. Rider-only at the class level — the role is chosen at
 * OTP signup (T2.12) and onboarding does not grant it, so a
 * customer/store/admin caller is 403 here. Unsafe methods carry
 * `CsrfGuard` for cookie-authenticated callers; bearer callers are
 * exempt inside the guard. Identity numbers in bodies are
 * redacted from logs and never returned (masked last-4 only).
 */
@Controller('me/rider')
@Roles('rider')
export class RidersController {
  constructor(private readonly riders: RidersService) {}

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
}
