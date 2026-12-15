import { Module } from '@nestjs/common';
import { SessionModule } from '../../auth/session.module.js';
import { CsrfGuard } from '../../common/guards/csrf.guard.js';
import { AdminFlashDealsController, HomeFeedController } from './home-feed.controller.js';
import { HomeFeedService } from './home-feed.service.js';

/** Home feed + flash deals (redesign Phase F, 0029). */
@Module({
  imports: [SessionModule],
  controllers: [HomeFeedController, AdminFlashDealsController],
  providers: [HomeFeedService, CsrfGuard],
})
export class HomeFeedModule {}
