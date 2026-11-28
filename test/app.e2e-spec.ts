import { randomUUID } from 'node:crypto';
import { INestApplication, UnprocessableEntityException, ValidationError, ValidationPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { HttpExceptionFilter } from '../src/common/http-exception.filter';
import { PrismaService } from '../src/prisma/prisma.service';

type AuthResult = { data: { user: { id: number; email: string }; token: string } };

function errorsFrom(validationErrors: ValidationError[]) {
  const errors: Record<string, string[]> = {};
  for (const error of validationErrors) {
    const messages = Object.values(error.constraints ?? {});
    if (messages.length) errors[error.property] = messages;
  }
  return errors;
}

describe('frontend API contract (e2e)', () => {
  let app: INestApplication | undefined;
  let prisma: PrismaService | undefined;
  const createdUserIds: number[] = [];

  beforeAll(async () => {
    process.env.PAYMENT_MODE = 'demo';
    const moduleRef: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
      stopAtFirstError: true,
      exceptionFactory: (validationErrors) => new UnprocessableEntityException({
        message: 'Validation failed',
        errors: errorsFrom(validationErrors),
      }),
    }));
    app.useGlobalFilters(new HttpExceptionFilter());
    prisma = moduleRef.get(PrismaService);
    await app.init();
  });

  afterAll(async () => {
    if (prisma && createdUserIds.length) {
      await prisma.movieNotification.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.order.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.seatHold.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.authSession.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await app?.close();
  });

  it('serves the frontend contracts and completes the hold, checkout, ticket, refund, and notification flows', async () => {
    const base = request(app!.getHttpServer());

    const optionsResponse = await base.get('/api/filter-options').expect(200);
    expect(optionsResponse.body.data.maxSeatsPerOrder).toBe(8);
    expect(optionsResponse.body.data.ticketTypes.map((item: { slug: string }) => item.slug)).toEqual(expect.arrayContaining(['adult', 'child', 'student']));

    const featured = await base.get('/api/movies/featured').expect(200);
    expect(featured.body.data.length).toBeGreaterThan(0);
    const nowPlaying = await base.get('/api/movies/now-playing?limit=6').expect(200);
    expect(nowPlaying.body.data.length).toBeGreaterThan(0);
    const comingSoon = await base.get('/api/movies/coming-soon?limit=6').expect(200);
    expect(comingSoon.body.data.length).toBeGreaterThan(0);
    const search = await base.get('/api/search?q=Wild').expect(200);
    expect(search.body.data.some((item: { slug: string }) => item.slug === 'the-wild-horizon')).toBe(true);

    const movie = (await base.get('/api/movies/the-wild-horizon').expect(200)).body.data;
    expect(movie.availableDates.length).toBeGreaterThan(0);
    const date = movie.availableDates[0] as string;
    const movieSessions = await base.get(`/api/movies/${movie.slug}/sessions`).query({ date }).expect(200);
    expect(movieSessions.body.data.length).toBeGreaterThan(0);
    const session = movieSessions.body.data[0].sessions[0];
    const sessionList = await base.get('/api/sessions').query({
      date,
      search: 'Wild',
      sort: 'time_asc',
      page: 1,
      'venues[]': 'tbilisi-central',
      'formats[]': '2d',
      'languages[]': 'georgian',
      'bands[]': 'evening',
    }).expect(200);
    expect(sessionList.body.meta.date).toBe(date);
    expect(sessionList.body.data.length).toBeGreaterThan(0);
    expect(sessionList.body.data[0].movie.slug).toBe('the-wild-horizon');
    const sessionDetail = await base.get(`/api/sessions/${session.id}`).expect(200);
    expect(sessionDetail.body.data.id).toBe(session.id);
    const seatMap = await base.get(`/api/sessions/${session.id}/seats`).expect(200);
    const availableSeats = seatMap.body.data.sections
      .flatMap((section: { rows: { seats: { id: number; state: string }[] }[] }) => section.rows.flatMap((row) => row.seats))
      .filter((seat: { state: string }) => seat.state === 'available');
    expect(availableSeats.length).toBeGreaterThan(1);

    const unique = randomUUID().slice(0, 8);
    const createAccount = async (suffix: string): Promise<AuthResult> => {
      const result = await base.post('/api/register')
        .field('username', `e2e_${unique}_${suffix}`)
        .field('email', `e2e_${unique}_${suffix}@example.test`)
        .field('password', 'Safe-pass-123')
        .field('password_confirmation', 'Safe-pass-123')
        .expect(201);
      createdUserIds.push(result.body.data.user.id);
      await base.put('/api/profile')
        .set('Authorization', `Bearer ${result.body.data.token}`)
        .field('fullName', `E2E User ${suffix}`)
        .field('mobileNumber', suffix === 'a' ? '555123456' : '555654321')
        .field('dateOfBirth', '1990-01-01')
        .field('preferredVenueId', '1')
        .expect(200);
      return result.body;
    };

    const [accountA, accountB] = await Promise.all([createAccount('a'), createAccount('b')]);
    const me = await base.get('/api/me').set('Authorization', `Bearer ${accountA.data.token}`).expect(200);
    expect(me.body.data.profileComplete).toBe(true);
    const login = await base.post('/api/login').send({ email: accountA.data.user.email, password: 'Safe-pass-123' }).expect(201);
    expect(login.body.data.user.id).toBe(accountA.data.user.id);

    const seatId = availableSeats[0].id as number;
    const seatPayload = { seats: [{ seatId, ticketType: 'adult' }] };
    const competingHolds = await Promise.all([
      base.post(`/api/sessions/${session.id}/holds`).set('Authorization', `Bearer ${accountA.data.token}`).send(seatPayload),
      base.post(`/api/sessions/${session.id}/holds`).set('Authorization', `Bearer ${accountB.data.token}`).send(seatPayload),
    ]);
    expect(competingHolds.map((response) => response.status).sort()).toEqual([201, 409]);
    const winnerIndex = competingHolds.findIndex((response) => response.status === 201);
    const winner = winnerIndex === 0 ? accountA : accountB;
    const loser = winnerIndex === 0 ? accountB : accountA;
    const hold = competingHolds[winnerIndex].body.data;
    expect(hold.isLive).toBe(true);
    expect(hold.secondsRemaining).toBeGreaterThan(0);
    await base.get(`/api/holds/${hold.holdId}`).set('Authorization', `Bearer ${winner.data.token}`).expect(200);

    const otherSeat = availableSeats.find((seat: { id: number }) => seat.id !== seatId) as { id: number };
    const releasableHold = await base.post(`/api/sessions/${session.id}/holds`)
      .set('Authorization', `Bearer ${loser.data.token}`)
      .send({ seats: [{ seatId: otherSeat.id, ticketType: 'adult' }] })
      .expect(201);
    await base.delete(`/api/holds/${releasableHold.body.data.holdId}`).set('Authorization', `Bearer ${loser.data.token}`).expect(200);

    const winnerSuffix = winnerIndex === 0 ? 'a' : 'b';
    const checkout = {
      holdId: hold.holdId,
      fullName: `E2E User ${winnerSuffix}`,
      email: winner.data.user.email,
      mobileNumber: winnerSuffix === 'a' ? '555123456' : '555654321',
      cardNumber: '4000000000000002',
      expiry: '12/99',
      cvv: '123',
    };
    await base.post('/api/orders').set('Authorization', `Bearer ${winner.data.token}`).send(checkout).expect(402);
    checkout.cardNumber = '4242424242424242';
    const order = await base.post('/api/orders').set('Authorization', `Bearer ${winner.data.token}`).send(checkout).expect(201);
    expect(order.body.data.status).toBe('paid');
    expect(order.body.data.cardLastFour).toBe('4242');
    expect(order.body.data.tickets).toHaveLength(1);

    const tickets = await base.get('/api/tickets?filter=upcoming').set('Authorization', `Bearer ${winner.data.token}`).expect(200);
    expect(tickets.body.data.some((item: { reference: string }) => item.reference === order.body.data.reference)).toBe(true);
    await base.get('/api/tickets?filter=past').set('Authorization', `Bearer ${winner.data.token}`).expect(200);
    const refund = await base.post(`/api/orders/${order.body.data.reference}/refund`).set('Authorization', `Bearer ${winner.data.token}`).expect(201);
    expect(refund.body.data.status).toBe('refunded');

    const notify = await base.post('/api/movies/the-glass-harbor/notify').set('Authorization', `Bearer ${accountA.data.token}`).expect(201);
    expect(notify.body.data).toEqual({ movieId: expect.any(Number), subscribed: true });
    const refreshedComingSoon = await base.get('/api/movies/coming-soon').set('Authorization', `Bearer ${accountA.data.token}`).expect(200);
    expect(refreshedComingSoon.body.data.find((item: { slug: string }) => item.slug === 'the-glass-harbor').isNotified).toBe(true);

    await base.post('/api/logout').set('Authorization', `Bearer ${accountA.data.token}`).expect(201);
    await base.get('/api/me').set('Authorization', `Bearer ${accountA.data.token}`).expect(401);
  });
});
