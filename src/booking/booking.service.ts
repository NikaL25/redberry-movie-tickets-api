import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CreateHoldDto } from './booking.dto';
import { ageAt } from '../common/time';

const holdInclude = {
  seats: { include: { seat: true, ticketType: true } },
} as const;

@Injectable()
export class BookingService {
  constructor(private readonly prisma: PrismaService) {}

  async createHold(userId: number, sessionId: number, dto: CreateHoldDto) {
    const maxSeats = Number(process.env.MAX_SEATS_PER_ORDER ?? 8);
    if (dto.seats.length > maxSeats) throw this.validation('seats', `You can select at most ${maxSeats} seats per order`);
    const ids = dto.seats.map((item) => item.seatId);
    if (new Set(ids).size !== ids.length) throw this.validation('seats', 'Seat selections must be unique');

    try {
      const hold = await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "Session" WHERE "id" = ${sessionId} FOR UPDATE`;
        const session = await tx.session.findUnique({
          where: { id: sessionId },
          include: { movie: { include: { ageRating: true } }, hall: { include: { seats: { where: { isAvailable: true }, select: { id: true } } } } },
        });
        if (!session) throw new NotFoundException('Session not found');
        if (session.startsAt <= new Date()) throw new UnprocessableEntityException('This session has already started.');

        const user = await tx.user.findUnique({ where: { id: userId }, select: { dateOfBirth: true, fullName: true, mobileNumber: true } });
        if (!user) throw new ForbiddenException('Account no longer exists');
        if (!user.fullName || !user.mobileNumber || !user.dateOfBirth) throw new ForbiddenException('Please complete your profile before buying tickets');
        if (ageAt(user.dateOfBirth) < session.movie.ageRating.minAge) throw new ForbiddenException(`This film is rated ${session.movie.ageRating.code}. Your account does not meet the age requirement.`);

        await this.expireStaleInTransaction(tx, sessionId);
        const requestedSeats = await tx.seat.findMany({ where: { id: { in: ids }, hallId: session.hallId } });
        if (requestedSeats.length !== ids.length) throw this.validation('seats', 'One or more seats do not belong to this session');
        const ticketTypes = await tx.ticketType.findMany({ where: { slug: { in: dto.seats.map((item) => item.ticketType) } } });
        const ticketBySlug = new Map(ticketTypes.map((type) => [type.slug, type]));
        for (const selection of dto.seats) {
          const ticketType = ticketBySlug.get(selection.ticketType);
          if (!ticketType) throw this.validation('seats', 'Choose a valid ticket type');
          if (ticketType.blockedFromRatingAge !== null && session.movie.ageRating.minAge >= ticketType.blockedFromRatingAge) {
            throw this.validation('seats', `${ticketType.name} tickets are not available for this movie rating`);
          }
        }

        const now = new Date();
        const soldTickets = await tx.ticket.findMany({
          where: { sessionId, status: 'ACTIVE', seatId: { in: ids } },
          include: { seat: { select: { code: true } } },
        });
        const heldSeats = await tx.heldSeat.findMany({
          where: { sessionId, seatId: { in: ids }, hold: { status: { in: ['ACTIVE', 'PROCESSING'] }, expiresAt: { gt: now } } },
          include: { seat: { select: { code: true } } },
        });
        const contested = [...new Set([...soldTickets.map(({ seat }) => seat.code), ...heldSeats.map(({ seat }) => seat.code)])];
        if (contested.length) throw new ConflictException({ message: 'Some seats are no longer available', contested });
        const unavailable = requestedSeats.filter((seat) => !seat.isAvailable);
        if (unavailable.length) throw new ConflictException({
          message: 'Some seats are no longer available',
          contested: unavailable.map((seat) => seat.code),
        });

        const expiresAt = new Date(now.getTime() + Number(process.env.HOLD_MINUTES ?? 10) * 60_000);
        const created = await tx.seatHold.create({
          data: {
            userId,
            sessionId,
            expiresAt,
            seats: {
              create: dto.seats.map((selection) => {
                const ticketType = ticketBySlug.get(selection.ticketType)!;
                return {
                  sessionId,
                  seatId: selection.seatId,
                  ticketTypeId: ticketType.id,
                  priceCents: Math.round(session.priceCents * Number(ticketType.priceRatio)),
                };
              }),
            },
          },
          include: holdInclude,
        });
        return created;
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 10_000 });
      return this.holdView(hold);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const seats = await this.prisma.seat.findMany({ where: { id: { in: ids } }, select: { code: true } });
        throw new ConflictException({ message: 'Some seats are no longer available', contested: seats.map((seat) => seat.code) });
      }
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') {
        throw new ConflictException({ message: 'Some seats are no longer available', contested: [] });
      }
      throw error;
    }
  }

  async getHold(userId: number, id: string): Promise<ReturnType<BookingService['holdView']>> {
    const hold = await this.prisma.seatHold.findFirst({ where: { id, userId }, include: holdInclude });
    if (!hold) throw new NotFoundException('Hold not found');
    if (hold.status === 'ACTIVE' && hold.expiresAt <= new Date()) {
      await this.prisma.$transaction(async (tx) => {
        await tx.seatHold.updateMany({ where: { id, status: 'ACTIVE' }, data: { status: 'EXPIRED' } });
        await tx.heldSeat.deleteMany({ where: { holdId: id } });
      });
      return this.getHold(userId, id);
    }
    return this.holdView(hold);
  }

  async releaseHold(userId: number, id: string) {
    const hold = await this.prisma.seatHold.findFirst({ where: { id, userId }, select: { id: true, status: true } });
    if (!hold) throw new NotFoundException('Hold not found');
    if (hold.status === 'ACTIVE') {
      await this.prisma.$transaction(async (tx) => {
        await tx.seatHold.updateMany({ where: { id, userId, status: 'ACTIVE' }, data: { status: 'RELEASED' } });
        await tx.heldSeat.deleteMany({ where: { holdId: id } });
      });
    }
    return { released: true };
  }

  async expireStale(sessionId?: number) {
    return this.prisma.$transaction((tx) => this.expireStaleInTransaction(tx, sessionId));
  }

  private async expireStaleInTransaction(tx: Prisma.TransactionClient, sessionId?: number) {
    const now = new Date();
    const stale = await tx.seatHold.findMany({
      where: { status: 'ACTIVE', expiresAt: { lte: now }, ...(sessionId ? { sessionId } : {}) },
      select: { id: true },
    });
    if (!stale.length) return 0;
    const ids = stale.map((hold) => hold.id);
    await tx.seatHold.updateMany({ where: { id: { in: ids } }, data: { status: 'EXPIRED' } });
    await tx.heldSeat.deleteMany({ where: { holdId: { in: ids } } });
    return ids.length;
  }

  holdView(hold: Prisma.SeatHoldGetPayload<{ include: typeof holdInclude }>) {
    const now = new Date();
    const isLive = hold.status === 'ACTIVE' && hold.expiresAt > now;
    const seats = hold.seats.map((seat) => ({
      seatId: seat.seatId,
      code: seat.seat.code,
      ticketType: { slug: seat.ticketType.slug, name: seat.ticketType.name },
      price: seat.priceCents / 100,
    }));
    return {
      holdId: hold.id,
      sessionId: hold.sessionId,
      expiresAt: hold.expiresAt.toISOString(),
      secondsRemaining: isLive ? Math.max(0, Math.floor((hold.expiresAt.getTime() - now.getTime()) / 1000)) : 0,
      isLive,
      subtotal: hold.seats.reduce((sum, seat) => sum + seat.priceCents, 0) / 100,
      seats,
    };
  }

  private validation(field: string, message: string) {
    return new UnprocessableEntityException({ message: 'Validation failed', errors: { [field]: [message] } });
  }
}
