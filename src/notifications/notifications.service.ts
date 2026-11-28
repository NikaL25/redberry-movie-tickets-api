import { ConflictException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { localDateString, localMidnightUtc } from '../common/time';

@Injectable()
export class NotificationsService {
  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue('notifications') private readonly queue: Queue,
  ) {}

  async subscribe(userId: number, slug: string) {
    const movie = await this.prisma.movie.findUnique({ where: { slug }, select: { id: true, title: true, releaseDate: true } });
    if (!movie) throw new NotFoundException('Movie not found');
    const releaseDate = movie.releaseDate.toISOString().slice(0, 10);
    if (releaseDate <= localDateString()) throw new UnprocessableEntityException('Notifications are only available for upcoming movies');
    const scheduledAt = new Date(localMidnightUtc(releaseDate).getTime() + 9 * 60 * 60 * 1000);
    let subscription;
    try {
      subscription = await this.prisma.movieNotification.upsert({
        where: { userId_movieId: { userId, movieId: movie.id } },
        create: { userId, movieId: movie.id, scheduledAt },
        update: {},
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003') throw new NotFoundException('Account not found');
      throw error;
    }
    if (subscription.status === 'FAILED') {
      await this.queue.getJob(`movie-release-${subscription.id}`).then((job) => job?.remove()).catch(() => undefined);
      subscription = await this.prisma.movieNotification.update({
        where: { id: subscription.id },
        data: { status: 'SCHEDULED', scheduledAt, lastError: null },
      });
    }
    return { movieId: movie.id, subscribed: true };
  }

  @Cron(CronExpression.EVERY_MINUTE, { timeZone: 'Asia/Tbilisi' })
  async enqueueDueReminders() {
    const due = await this.prisma.movieNotification.findMany({
      where: { status: 'SCHEDULED', scheduledAt: { lte: new Date() } },
      select: { id: true },
      take: 200,
      orderBy: { scheduledAt: 'asc' },
    });
    await Promise.all(
      due.map((item) =>
        this.queue
          .add('send-release-reminder', { subscriptionId: item.id }, {
            jobId: `movie-release-${item.id}`,
            attempts: 5,
            backoff: { type: 'exponential', delay: 30_000 },
          })
          .catch(() => undefined),
      ),
    );
  }
}
