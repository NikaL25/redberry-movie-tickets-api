import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser, type AuthenticatedUser } from '../common/current-user.decorator';
import { JwtAuthGuard } from '../common/jwt-auth.guard';
import { CheckoutDto } from '../booking/booking.dto';
import { OrdersService } from './orders.service';

@ApiTags('orders and tickets')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller()
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Post('orders')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async create(@CurrentUser() user: AuthenticatedUser, @Body() dto: CheckoutDto) {
    return { data: await this.orders.create(user.id, dto) };
  }

  @Get('tickets')
  async tickets(@CurrentUser() user: AuthenticatedUser, @Query('filter') filter?: string) {
    return { data: await this.orders.tickets(user.id, filter) };
  }

  @Post('orders/:reference/refund')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async refund(@CurrentUser() user: AuthenticatedUser, @Param('reference') reference: string) {
    return { data: await this.orders.refund(user.id, reference) };
  }
}
