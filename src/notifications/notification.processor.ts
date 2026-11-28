import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import nodemailer, { Transporter } from 'nodemailer';
import { PrismaService } from '../prisma/prisma.service';

@Processor('notifications')
@Injectable()
export class NotificationProcessor extends WorkerHost {
  private readonly logger = new Logger(NotificationProcessor.name);
  private readonly transport?: Transporter;

  constructor(private readonly prisma: PrismaService, config: ConfigService) {
    super();
    const host = config.get<string>('SMTP_HOST');
    this.transport = host
      ? nodemailer.createTransport({
          host,
          port: config.get<number>('SMTP_PORT', 1025),
          secure: config.get<string>('SMTP_SECURE', 'false') === 'true',
          auth: config.get<string>('SMTP_USER') ? {
            user: config.get<string>('SMTP_USER'),
            pass: config.get<string>('SMTP_PASSWORD'),
          } : undefined,
        })
      : undefined;
  }

  async process(job: Job<{ subscriptionId: number }>) {
    if (job.name !== 'send-release-reminder') return;
    const subscription = await this.prisma.movieNotification.findUnique({
      where: { id: job.data.subscriptionId },
      include: { movie: true, user: { select: { email: true, username: true } } },
    });
    if (!subscription || subscription.status !== 'SCHEDULED') return;
    if (subscription.scheduledAt > new Date()) return;

    try {
      if (!this.transport) throw new Error('SMTP_HOST is not configured');
      const releaseDate = subscription.movie.releaseDate.toISOString().slice(0, 10);
      await this.transport.sendMail({
        from: process.env.SMTP_FROM ?? 'Kino XII <tickets@kinoxii.local>',
        to: subscription.user.email,
        subject: `${subscription.movie.title} is now showing at Kino XII`,
        text: `Hello ${subscription.user.username},\n\n${subscription.movie.title} is now showing from ${releaseDate}. Open Kino XII to choose a session and book your tickets.`,
        html: `<p>Hello ${this.escape(subscription.user.username)},</p><p><strong>${this.escape(subscription.movie.title)}</strong> is now showing from ${releaseDate}.</p><p>Open Kino XII to choose a session and book your tickets.</p>`,
      });
      await this.prisma.movieNotification.update({ where: { id: subscription.id }, data: { status: 'SENT', sentAt: new Date(), lastError: null } });
      this.logger.log(`Release reminder sent (subscription ${subscription.id})`);
    } catch (error) {
      const attempts = Number(job.opts.attempts ?? 1);
      if (job.attemptsMade + 1 >= attempts) {
        await this.prisma.movieNotification.update({ where: { id: subscription.id }, data: { status: 'FAILED', lastError: 'SMTP delivery failed' } });
      }
      throw error;
    }
  }

  private escape(value: string) {
    return value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char] ?? char);
  }
}
