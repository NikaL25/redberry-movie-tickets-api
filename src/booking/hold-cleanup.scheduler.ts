import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Queue } from 'bullmq';
import { BookingService } from './booking.service';

@Injectable()
export class HoldCleanupScheduler implements OnModuleInit {
  private readonly logger = new Logger(HoldCleanupScheduler.name);

  constructor(
    @InjectQueue('maintenance') private readonly queue: Queue,
    private readonly booking: BookingService,
  ) {}

  onModuleInit() {
    this.queue
      .add('expire-holds', {}, {
        repeat: { every: 60_000 },
        jobId: 'expire-stale-seat-holds',
      })
      .catch((error) => {
        this.logger.warn(
          `Redis queue unavailable for hold cleanup scheduler (falling back to in-process cron): ${error instanceof Error ? error.message : 'unknown error'}`,
        );
      });
  }

  @Cron(CronExpression.EVERY_MINUTE)
  async handleInProcessCleanup() {
    try {
      const count = await this.booking.expireStale();
      if (count) this.logger.log(`Expired ${count} stale seat holds`);
    } catch (error) {
      this.logger.warn(`Hold cleanup tick failed: ${error instanceof Error ? error.message : 'unknown error'}`);
    }
  }
}

