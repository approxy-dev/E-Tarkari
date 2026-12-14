import { Module } from '@nestjs/common';
import { CsrfGuard } from '../../common/guards/csrf.guard.js';
import { StorageModule } from '../../storage/storage.module.js';
import { CartController, CartsController } from './cart.controller.js';
import { CartRepository } from './cart.repository.js';
import { CartService } from './cart.service.js';

/**
 * Cart (T4.04). `StorageModule` supplies the port that derives
 * public image URLs; `DbModule` is global.
 */
@Module({
  imports: [StorageModule],
  controllers: [CartController, CartsController],
  providers: [CartRepository, CartService, CsrfGuard],
  exports: [CartService],
})
export class CartModule {}
