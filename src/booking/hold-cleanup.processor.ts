import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { BookingService } from './booking.service';

@Processor('maintenance')
@Injectable()
export class HoldCleanupProcessor extends WorkerHost {
  private readonly logger = new Logger(HoldCleanupProcessor.name);

  constructor(private readonly booking: BookingService) { super(); }

  async process(job: Job) {
    if (job.name !== 'expire-holds') return;
    const count = await this.booking.expireStale();
    if (count) this.logger.log(`Expired ${count} stale seat holds`);
  }
}
