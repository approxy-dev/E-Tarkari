import { Controller, Get } from '@nestjs/common';
import { RATE_LIMITS } from '../../cache/rate-limit.rules.js';
import { RateLimit } from '../../common/decorators/rate-limit.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import type { AdminQueuesResponse } from '../../openapi/schemas/admin-queues.schema.js';
import { AdminQueuesService } from './admin-queues.service.js';

/**
 * `/admin/queues` (T7.04): the approval-queue summary — counts
 * and oldest waits for every back-office queue, one snapshot.
 * Admin-only at the class level; a read, so no CSRF guard.
 */
@Controller('admin/queues')
@Roles('admin')
export class AdminQueuesController {
  constructor(private readonly queues: AdminQueuesService) {}

  @Get()
  @RateLimit(RATE_LIMITS.adminQueueReads)
  summary(): Promise<AdminQueuesResponse> {
    return this.queues.summary();
  }
}
