import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { AuthModule } from '../auth/auth.module';
import { BookingController } from './booking.controller';
import { BookingService } from './booking.service';
import { HoldCleanupProcessor } from './hold-cleanup.processor';
import { HoldCleanupScheduler } from './hold-cleanup.scheduler';

@Module({
  imports: [AuthModule, BullModule.registerQueue({ name: 'maintenance' })],
  controllers: [BookingController],
  providers: [BookingService, HoldCleanupProcessor, HoldCleanupScheduler],
  exports: [BookingService],
})
export class BookingModule {}
