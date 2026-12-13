import { Module } from '@nestjs/common';
import { CsrfGuard } from '../../common/guards/csrf.guard.js';
import { DevicesController } from './devices.controller.js';
import { DevicesRepository } from './devices.repository.js';
import { DevicesService } from './devices.service.js';

/** Push-token registration (T2.16). `DbModule` is global. */
@Module({
  controllers: [DevicesController],
  providers: [DevicesRepository, DevicesService, CsrfGuard],
  exports: [DevicesService],
})
export class DevicesModule {}
