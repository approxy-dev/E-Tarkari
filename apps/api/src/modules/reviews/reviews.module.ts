import { Module } from '@nestjs/common';
import { SessionModule } from '../../auth/session.module.js';
import { CsrfGuard } from '../../common/guards/csrf.guard.js';
import { ReviewsController } from './reviews.controller.js';
import { ReviewsRepository } from './reviews.repository.js';
import { ReviewsService } from './reviews.service.js';
import { StoreReviewsController } from './store-reviews.controller.js';

/**
 * Reviews (T5.08): the customer's create/list under `/me` and the
 * public store list under `/stores/:id/reviews`. `SessionModule`
 * supplies the audit service; `DbModule` is global. Rating
 * aggregates are maintained by the 0011 trigger, not here.
 */
@Module({
  imports: [SessionModule],
  controllers: [ReviewsController, StoreReviewsController],
  providers: [ReviewsRepository, ReviewsService, CsrfGuard],
})
export class ReviewsModule {}
