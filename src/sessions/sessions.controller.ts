import { Controller, Get, Param, ParseIntPipe, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { OptionalJwtAuthGuard } from '../common/jwt-auth.guard';
import { CurrentUser, type AuthenticatedUser } from '../common/current-user.decorator';
import { SessionsService } from './sessions.service';

@ApiTags('sessions')
@Controller('sessions')
export class SessionsController {
  constructor(private readonly sessions: SessionsService) {}

  @Get()
  async list(@Query() query: Record<string, unknown>) { return this.sessions.list(query); }

  @Get(':id/seats')
  @UseGuards(OptionalJwtAuthGuard)
  async seatMap(@Param('id', ParseIntPipe) id: number, @CurrentUser() user?: AuthenticatedUser) {
    return { data: await this.sessions.seatMap(id, user?.id) };
  }

  @Get(':id')
  async session(@Param('id', ParseIntPipe) id: number) { return { data: await this.sessions.session(id) }; }
}
