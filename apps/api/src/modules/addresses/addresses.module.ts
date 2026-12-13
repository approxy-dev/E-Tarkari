import { Module } from '@nestjs/common';
import { CsrfGuard } from '../../common/guards/csrf.guard.js';
import { AddressesController } from './addresses.controller.js';
import { AddressesRepository } from './addresses.repository.js';
import { AddressesService } from './addresses.service.js';

/** The customer address book (T2.15). `DbModule` is global. */
@Module({
  controllers: [AddressesController],
  providers: [AddressesRepository, AddressesService, CsrfGuard],
  exports: [AddressesService],
})
export class AddressesModule {}
