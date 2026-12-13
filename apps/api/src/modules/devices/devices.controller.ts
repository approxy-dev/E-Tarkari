import { Body, Controller, Delete, HttpCode, Put, UseGuards } from '@nestjs/common';
import { RATE_LIMITS } from '../../cache/rate-limit.rules.js';
import { RateLimit } from '../../common/decorators/rate-limit.decorator.js';
import { AnyRole } from '../../common/decorators/roles.decorator.js';
import {
  CurrentUser,
  type AuthenticatedUser,
} from '../../common/decorators/current-user.decorator.js';
import { CsrfGuard } from '../../common/guards/csrf.guard.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import {
  RegisterDeviceBodySchema,
  UnregisterDeviceBodySchema,
  type DeviceResponse,
  type RegisterDeviceBody,
  type UnregisterDeviceBody,
} from '../../openapi/schemas/devices.schema.js';
import { DevicesService } from './devices.service.js';

/**
 * `/me/devices` (T2.16): push-token registration for the signed-in user,
 * whatever their role.
 *
 * Both handlers are unsafe methods, so both carry `CsrfGuard` for
 * cookie-authenticated callers (the global auth guard accepts the `et_at`
 * cookie here too); bearer callers — the mobile apps that own push tokens
 * — are exempt inside the guard. Both share one per-user rate limit
 * (`RATE_LIMITS.devices`).
 *
 * Status codes, decided in `docs/phase2-notes.md` §21: `PUT` answers 200
 * for both a first registration and a refresh — the upsert cannot honestly
 * distinguish them without a second query whose answer could race, and
 * 201-vs-200 would leak whether the token was already registered (and, on
 * reassignment, that it belonged to someone). `DELETE` answers 204 whether
 * or not a row was removed, for the same no-existence-leak reason.
 */
@Controller('me/devices')
@AnyRole()
export class DevicesController {
  constructor(private readonly devices: DevicesService) {}

  @Put()
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.devices)
  register(
    @CurrentUser() caller: AuthenticatedUser,
    @Body(new ZodValidationPipe(RegisterDeviceBodySchema)) body: RegisterDeviceBody,
  ): Promise<DeviceResponse> {
    return this.devices.register(caller, body);
  }

  /**
   * The token travels in the request body, as the spec fixes it — never in
   * the path or query, where it would land in access logs and proxies. A
   * client whose stack cannot send a `DELETE` body can unregister through
   * `POST /auth/logout` with `pushToken` instead.
   */
  @Delete()
  @HttpCode(204)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.devices)
  async unregister(
    @CurrentUser() caller: AuthenticatedUser,
    @Body(new ZodValidationPipe(UnregisterDeviceBodySchema)) body: UnregisterDeviceBody,
  ): Promise<void> {
    await this.devices.unregister(caller, body);
  }
}
