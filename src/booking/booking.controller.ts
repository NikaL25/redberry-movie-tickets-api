import { Body, Controller, Delete, Get, Param, ParseIntPipe, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser, type AuthenticatedUser } from '../common/current-user.decorator';
import { JwtAuthGuard } from '../common/jwt-auth.guard';
import { BookingService } from './booking.service';
import { CreateHoldDto } from './booking.dto';

@ApiTags('booking')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller()
export class BookingController {
  constructor(private readonly booking: BookingService) {}

  @Post('sessions/:id/holds')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  async createHold(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseIntPipe) sessionId: number, @Body() dto: CreateHoldDto) {
    return { data: await this.booking.createHold(user.id, sessionId, dto) };
  }

  @Get('holds/:holdId')
  async getHold(@CurrentUser() user: AuthenticatedUser, @Param('holdId', ParseUUIDPipe) id: string) {
    return { data: await this.booking.getHold(user.id, id) };
  }

  @Delete('holds/:holdId')
  async releaseHold(@CurrentUser() user: AuthenticatedUser, @Param('holdId', ParseUUIDPipe) id: string) {
    return { data: await this.booking.releaseHold(user.id, id) };
  }
}
