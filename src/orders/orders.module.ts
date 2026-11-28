import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';
import { PaymentGatewayService } from './payment-gateway.service';

@Module({ imports: [AuthModule], controllers: [OrdersController], providers: [OrdersService, PaymentGatewayService], exports: [OrdersService, PaymentGatewayService] })
export class OrdersModule {}
