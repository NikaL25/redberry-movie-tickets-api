import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { orderView, OrderWithRelations, SessionWithRelations } from '../common/views';
import { ageAt } from '../common/time';
import { CheckoutDto } from '../booking/booking.dto';
import { PaymentGatewayService } from './payment-gateway.service';
import { sessionInclude } from '../catalog/catalog.service';

const orderInclude = {
  tickets: { include: { seat: true, ticketType: true } },
  session: { include: sessionInclude },
} as const;

@Injectable()
export class OrdersService {
  constructor(private readonly prisma: PrismaService, private readonly payments: PaymentGatewayService) {}

  async create(userId: number, dto: CheckoutDto) {
    const holdSummary = await this.prisma.seatHold.findFirst({ where: { id: dto.holdId, userId }, select: { id: true, sessionId: true } });
    if (!holdSummary) throw new NotFoundException('Hold not found');
    try {
      const order = await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "Session" WHERE "id" = ${holdSummary.sessionId} FOR UPDATE`;
        const prior = await tx.order.findUnique({ where: { holdId: dto.holdId }, select: { id: true, userId: true } });
        if (prior) {
          if (prior.userId !== userId) throw new NotFoundException('Hold not found');
          return prior.id;
        }
        const hold = await tx.seatHold.findFirst({ where: { id: dto.holdId, userId }, include: { seats: true } });
        if (!hold) throw new NotFoundException('Hold not found');
        const now = new Date();
        if (hold.status !== 'ACTIVE' || hold.expiresAt <= now) {
          await tx.seatHold.updateMany({ where: { id: hold.id, status: 'ACTIVE' }, data: { status: 'EXPIRED' } });
          await tx.heldSeat.deleteMany({ where: { holdId: hold.id } });
          throw new UnprocessableEntityException('Your seat hold has expired. Please select seats again.');
        }
        const session = await tx.session.findUnique({
          where: { id: hold.sessionId },
          include: { movie: { include: { ageRating: true } } },
        });
        const user = await tx.user.findUnique({
          where: { id: userId },
          select: { email: true, fullName: true, mobileNumber: true, dateOfBirth: true },
        });
        if (!session || !user) throw new NotFoundException('Session or account not found');
        if (session.startsAt <= now) throw new UnprocessableEntityException('This session has already started.');
        if (!user.fullName || !user.mobileNumber || !user.dateOfBirth) throw new ForbiddenException('Please complete your profile before buying tickets');
        if (ageAt(user.dateOfBirth) < session.movie.ageRating.minAge) throw new ForbiddenException('Your account does not meet the age requirement for this movie');

        const errors = this.checkoutErrors(dto, user.email);
        if (Object.keys(errors).length) throw new UnprocessableEntityException({ message: 'Validation failed', errors });
        if (!hold.seats.length) throw new UnprocessableEntityException('Your hold has no seats');
        const totalCents = hold.seats.reduce((sum, seat) => sum + seat.priceCents, 0);
        const cardNumber = dto.cardNumber.replace(/\D/g, '');
        const payment = await this.payments.charge(cardNumber, dto.expiry, dto.cvv, totalCents, hold.id);
        const reference = `KX-${randomBytes(6).toString('hex').toUpperCase()}`;
        const created = await tx.order.create({
          data: {
            reference,
            userId,
            sessionId: hold.sessionId,
            holdId: hold.id,
            totalPriceCents: totalCents,
            cardLastFour: payment.lastFour,
            paymentTransactionId: payment.transactionId,
            contactFullName: dto.fullName.trim(),
            contactEmail: dto.email.trim().toLowerCase(),
            contactMobileNumber: dto.mobileNumber,
            tickets: {
              create: hold.seats.map((seat) => ({
                sessionId: hold.sessionId,
                seatId: seat.seatId,
                ticketTypeId: seat.ticketTypeId,
                priceCents: seat.priceCents,
              })),
            },
          },
        });
        await tx.seatHold.update({ where: { id: hold.id }, data: { status: 'CONVERTED' } });
        await tx.heldSeat.deleteMany({ where: { holdId: hold.id } });
        return created.id;
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 10_000 });
      const result = await this.prisma.order.findUniqueOrThrow({ where: { id: order }, include: orderInclude });
      return orderView(result as unknown as OrderWithRelations);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const existing = await this.prisma.order.findUnique({ where: { holdId: dto.holdId }, include: orderInclude });
        if (existing?.userId === userId) return orderView(existing as unknown as OrderWithRelations);
        throw new ConflictException('A ticket for one of these seats has already been issued');
      }
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') {
        throw new ConflictException({ message: 'Some seats are no longer available', contested: [] });
      }
      throw error;
    }
  }

  async tickets(userId: number, filter?: string) {
    if (filter && filter !== 'upcoming' && filter !== 'past') {
      throw new UnprocessableEntityException({ message: 'Validation failed', errors: { filter: ['Filter must be upcoming or past'] } });
    }
    const now = new Date();
    const orders = await this.prisma.order.findMany({
      where: {
        userId,
        ...(filter === 'upcoming' ? { session: { startsAt: { gt: now } } } : {}),
        ...(filter === 'past' ? { session: { startsAt: { lte: now } } } : {}),
      },
      include: orderInclude,
      orderBy: [{ paidAt: 'desc' }, { id: 'desc' }],
    });
    return orders.map((order) => orderView(order as unknown as OrderWithRelations, now));
  }

  async refund(userId: number, reference: string) {
    const summary = await this.prisma.order.findFirst({ where: { reference, userId }, select: { id: true, sessionId: true } });
    if (!summary) throw new NotFoundException('Order not found');
    const orderId = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Session" WHERE "id" = ${summary.sessionId} FOR UPDATE`;
      const current = await tx.order.findFirst({
        where: { id: summary.id, userId },
        select: { id: true, status: true, paymentTransactionId: true, sessionId: true },
      });
      if (!current) throw new NotFoundException('Order not found');
      if (current.status === 'REFUNDED') return current.id;
      const session = await tx.session.findUnique({ where: { id: current.sessionId }, select: { startsAt: true } });
      if (!session) throw new NotFoundException('Session not found');
      const cutoff = session.startsAt.getTime() - 2 * 60 * 60 * 1000;
      if (cutoff <= Date.now()) throw new UnprocessableEntityException('Refunds close 2 hours before the session starts.');
      await this.payments.refund(current.paymentTransactionId);
      await tx.order.update({ where: { id: current.id }, data: { status: 'REFUNDED', refundedAt: new Date() } });
      await tx.ticket.updateMany({ where: { orderId: current.id, status: 'ACTIVE' }, data: { status: 'REFUNDED' } });
      return current.id;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 10_000 });
    const order = await this.prisma.order.findUniqueOrThrow({ where: { id: orderId }, include: orderInclude });
    return orderView(order as unknown as OrderWithRelations);
  }

  private checkoutErrors(dto: CheckoutDto, userEmail: string) {
    const errors: Record<string, string[]> = {};
    const set = (field: string, message: string) => { errors[field] = [message]; };
    if (dto.fullName.trim().length < 3 || dto.fullName.trim().length > 80) set('fullName', 'Full name must contain 3 to 80 characters');
    if (dto.email.trim().toLowerCase() !== userEmail.toLowerCase()) set('email', 'Checkout email must match your account email');
    if (!/^5\d{8}$/.test(dto.mobileNumber.replace(/\D/g, ''))) set('mobileNumber', 'Georgian mobile numbers must contain 9 digits and start with 5');
    if (!/^\d{16}$/.test(dto.cardNumber.replace(/\D/g, ''))) set('cardNumber', 'Card number must be 16 digits');
    const expiryClean = dto.expiry.replace(/\D/g, '');
    const expiry = /^(0[1-9]|1[0-2])\/(\d{2})$/.test(dto.expiry);
    if (!expiry) set('expiry', 'Expiry must use MM/YY format');
    else {
      const month = Number(expiryClean.slice(0, 2));
      const year = 2000 + Number(expiryClean.slice(2));
      if (new Date(year, month, 0, 23, 59, 59) < new Date()) set('expiry', 'Expiry date must be in the future');
    }
    if (!/^\d{3}$/.test(dto.cvv)) set('cvv', 'CVV must be 3 digits');
    if (!dto.holdId) set('holdId', 'Hold ID is required');
    return errors;
  }
}
