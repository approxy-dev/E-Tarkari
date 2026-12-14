import { Controller, Get, HttpCode, Param, Post, Query, UseGuards } from '@nestjs/common';
import { RATE_LIMITS } from '../../cache/rate-limit.rules.js';
import {
  CurrentUser,
  type AuthenticatedUser,
} from '../../common/decorators/current-user.decorator.js';
import { RateLimit } from '../../common/decorators/rate-limit.decorator.js';
import { AnyRole } from '../../common/decorators/roles.decorator.js';
import { CsrfGuard } from '../../common/guards/csrf.guard.js';
import type { CursorPage } from '../../common/pagination/pagination.js';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe.js';
import {
  NotificationsQuerySchema,
  type MarkAllReadResponse,
  type NotificationItem,
  type NotificationsQuery,
  type UnreadCountResponse,
} from '../../openapi/schemas/notifications.schema.js';
import { NotificationsService } from './notifications.service.js';

/**
 * `/me/notifications` (T7.07): the signed-in user's inbox,
 * whatever their role — customers, riders, store staff and
 * admins all accumulate `in_app` rows (admins get none in the
 * pilot, T7.06, but the surface is theirs too).
 *
 * Route order matters: `unread-count` and `read-all` are
 * declared before `:id/read` so the literal segments are never
 * read as an id. The read marks are unsafe methods, so both
 * carry `CsrfGuard` for cookie-authenticated callers; bearer
 * callers are exempt inside the guard.
 */
@Controller('me/notifications')
@AnyRole()
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  @RateLimit(RATE_LIMITS.notificationReads)
  list(
    @CurrentUser() caller: AuthenticatedUser,
    @Query(new ZodValidationPipe(NotificationsQuerySchema)) query: NotificationsQuery,
  ): Promise<CursorPage<NotificationItem>> {
    return this.notifications.list(caller, query);
  }

  @Get('unread-count')
  @RateLimit(RATE_LIMITS.notificationReads)
  unreadCount(@CurrentUser() caller: AuthenticatedUser): Promise<UnreadCountResponse> {
    return this.notifications.unreadCount(caller);
  }

  @Post('read-all')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.notificationMutations)
  markAllRead(@CurrentUser() caller: AuthenticatedUser): Promise<MarkAllReadResponse> {
    return this.notifications.markAllRead(caller);
  }

  @Post(':id/read')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @RateLimit(RATE_LIMITS.notificationMutations)
  markRead(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('id') id: string,
  ): Promise<NotificationItem> {
    return this.notifications.markRead(caller, id);
  }
}
