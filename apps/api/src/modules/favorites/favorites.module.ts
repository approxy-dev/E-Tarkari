import { Module } from '@nestjs/common';
import { CsrfGuard } from '../../common/guards/csrf.guard.js';
import { StorageModule } from '../../storage/storage.module.js';
import { FavoritesController } from './favorites.controller.js';
import { FavoritesRepository } from './favorites.repository.js';
import { FavoritesService } from './favorites.service.js';

/**
 * Favorites (T4.03). `StorageModule` supplies the port that derives
 * public image URLs; `DbModule` is global.
 */
@Module({
  imports: [StorageModule],
  controllers: [FavoritesController],
  providers: [FavoritesRepository, FavoritesService, CsrfGuard],
  exports: [FavoritesService],
})
export class FavoritesModule {}
