import { Controller, Param, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser, type AuthenticatedUser } from '../common/current-user.decorator';
import { JwtAuthGuard } from '../common/jwt-auth.guard';
import { NotificationsService } from './notifications.service';

@ApiTags('notifications')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('movies')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Post(':slug/notify')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  async subscribe(@CurrentUser() user: AuthenticatedUser, @Param('slug') slug: string) {
    return { data: await this.notifications.subscribe(user.id, slug) };
  }
}
