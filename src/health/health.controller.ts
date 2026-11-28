import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { ApiTags } from '@nestjs/swagger';
import { Queue } from 'bullmq';
import { PrismaService } from '../prisma/prisma.service';

@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue('maintenance') private readonly maintenance: Queue,
  ) {}

  @Get()
  async health() {
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      const redisOk = await this.maintenance
        .getWaitingCount()
        .then(() => true)
        .catch(() => false);
      return { data: { status: 'ok', database: 'ok', redis: redisOk ? 'ok' : 'unavailable' } };
    } catch {
      throw new ServiceUnavailableException('Backend dependencies are not ready');
    }
  }
}
