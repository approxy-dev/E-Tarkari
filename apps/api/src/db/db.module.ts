import { Global, Module } from '@nestjs/common';
import { ConfigModule } from '../config/config.module.js';
import { DbService } from './db.service.js';

/**
 * Exposes the pool to every feature module. Global because nearly every module
 * needs a connection and re-importing this in forty modules buys nothing.
 */
@Global()
@Module({
  imports: [ConfigModule],
  providers: [DbService],
  exports: [DbService],
})
export class DbModule {}
