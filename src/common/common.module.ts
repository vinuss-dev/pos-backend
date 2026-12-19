import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Store } from '../database/entities/store.entity';
import { TenantAccessService } from './tenant-access.service';

@Module({
  imports: [TypeOrmModule.forFeature([Store])],
  providers: [TenantAccessService],
  exports: [TenantAccessService],
})
export class CommonModule {}