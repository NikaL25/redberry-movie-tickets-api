import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';

@Injectable()
export class HoldCleanupScheduler implements OnModuleInit {
  private readonly logger = new Logger(HoldCleanupScheduler.name);

  constructor(@InjectQueue('maintenance') private readonly queue: Queue) {}

  async onModuleInit() {
    try {
      await this.queue.add('expire-holds', {}, {
        repeat: { every: 60_000 },
        jobId: 'expire-stale-seat-holds',
      });
    } catch (error) {
      this.logger.error(`Could not schedule hold cleanup: ${error instanceof Error ? error.message : 'unknown error'}`);
      throw error;
    }
  }
}
