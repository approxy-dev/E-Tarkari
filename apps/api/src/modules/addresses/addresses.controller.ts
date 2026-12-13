import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { Roles } from '../../common/decorators/roles.decorator.js';
import {
  CurrentUser,
  type AuthenticatedUser,
} from '../../common/decorators/current-user.decorator.js';
import { CsrfGuard } from '../../common/guards/csrf.guard.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import {
  CreateAddressBodySchema,
  UpdateAddressBodySchema,
  type AddressResponse,
  type CreateAddressBody,
  type UpdateAddressBody,
} from '../../openapi/schemas/addresses.schema.js';
import { AddressesService } from './addresses.service.js';

/**
 * `/me/addresses` (T2.15): the customer's address book.
 *
 * Customer-only at the class level, so a handler added later inherits the
 * audience instead of forgetting it. Unsafe methods carry `CsrfGuard` for
 * cookie-authenticated callers; bearer callers are exempt inside the
 * guard. The `:id` is passed through unvalidated — the service answers a
 * malformed or foreign id with the same 404, so existence is never leaked
 * through a validation error.
 */
@Controller('me/addresses')
@Roles('customer')
export class AddressesController {
  constructor(private readonly addresses: AddressesService) {}

  @Post()
  @HttpCode(201)
  @UseGuards(CsrfGuard)
  create(
    @CurrentUser() caller: AuthenticatedUser,
    @Body(new ZodValidationPipe(CreateAddressBodySchema)) body: CreateAddressBody,
  ): Promise<AddressResponse> {
    return this.addresses.create(caller, body);
  }

  @Get()
  list(@CurrentUser() caller: AuthenticatedUser): Promise<AddressResponse[]> {
    return this.addresses.list(caller);
  }

  @Get(':id')
  get(@CurrentUser() caller: AuthenticatedUser, @Param('id') id: string): Promise<AddressResponse> {
    return this.addresses.get(caller, id);
  }

  @Patch(':id')
  @UseGuards(CsrfGuard)
  update(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(UpdateAddressBodySchema)) body: UpdateAddressBody,
  ): Promise<AddressResponse> {
    return this.addresses.update(caller, id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @UseGuards(CsrfGuard)
  async remove(@CurrentUser() caller: AuthenticatedUser, @Param('id') id: string): Promise<void> {
    await this.addresses.remove(caller, id);
  }
}
