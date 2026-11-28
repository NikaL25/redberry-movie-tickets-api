import { Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { dateBand, localDateTime, localMidnightUtc, addLocalDays, localDateString } from '../common/time';
import { MovieWithRelations, movieView, sessionView, SessionWithRelations, VenueWithFormats, venueView } from '../common/views';

export const movieInclude = {
  ageRating: true,
  genres: { include: { genre: true } },
  formats: { include: { format: true } },
} as const;

const movieWithPrices = {
  ...movieInclude,
  sessions: { where: { startsAt: { gt: new Date() } }, select: { priceCents: true, startsAt: true } },
} as const;

const venueInclude = { formats: { include: { format: true } } } as const;
export const sessionInclude = {
  movie: { include: movieInclude },
  hall: { include: { venue: { include: venueInclude }, seats: { select: { isAvailable: true } } } },
  format: true,
  language: true,
  tickets: { where: { status: 'ACTIVE' as const }, select: { id: true, status: true } },
  heldSeats: { include: { hold: { select: { status: true, expiresAt: true } } } },
} satisfies Prisma.SessionInclude;

@Injectable()
export class CatalogService {
  constructor(private readonly prisma: PrismaService) {}

  async filterOptions() {
    const [venues, formats, languages, ticketTypes, ageRatings] = await Promise.all([
      this.prisma.venue.findMany({ orderBy: [{ city: 'asc' }, { name: 'asc' }], include: venueInclude }),
      this.prisma.format.findMany({ orderBy: { name: 'asc' } }),
      this.prisma.language.findMany({ orderBy: { name: 'asc' } }),
      this.prisma.ticketType.findMany({ orderBy: { id: 'asc' } }),
      this.prisma.ageRating.findMany({ orderBy: { minAge: 'asc' } }),
    ]);
    return {
      venues: venues.map((venue) => venueView(venue as VenueWithFormats)),
      formats: formats.map((format) => ({ id: format.id, slug: format.slug, name: format.name, priceUplift: format.priceUpliftCents / 100 })),
      languages: languages.map((language) => ({ id: language.id, slug: language.slug, name: language.name, code: language.code ?? undefined })),
      timeBands: [
        { id: 'morning', label: 'Morning' },
        { id: 'afternoon', label: 'Afternoon' },
        { id: 'evening', label: 'Evening' },
      ],
      sorts: [
        { id: 'time_asc', label: 'Showtime: earliest first' },
        { id: 'time_desc', label: 'Showtime: latest first' },
        { id: 'price_asc', label: 'Price: low to high' },
        { id: 'price_desc', label: 'Price: high to low' },
        { id: 'title_asc', label: 'Title: A-Z' },
      ],
      ticketTypes: ticketTypes.map((type) => ({
        id: type.id,
        slug: type.slug,
        name: type.name,
        priceRatio: Number(type.priceRatio),
        note: type.note,
        blockedFromRatingAge: type.blockedFromRatingAge,
      })),
      ageRatings: ageRatings.map((rating) => ({ code: rating.code, minAge: rating.minAge, description: rating.description })),
      maxSeatsPerOrder: Number(process.env.MAX_SEATS_PER_ORDER ?? 8),
      holdMinutes: Number(process.env.HOLD_MINUTES ?? 10),
    };
  }

  async featured(userId?: number) {
    const movies = await this.prisma.movie.findMany({
      where: { isFeatured: true },
      orderBy: [{ status: 'asc' }, { releaseDate: 'asc' }],
      include: movieWithPrices,
    });
    return Promise.all(movies.map((movie) => this.withNotification(movie, userId)));
  }

  async nowPlaying(limitValue?: number, userId?: number) {
    const limit = this.limit(limitValue);
    const today = this.dateOnlyUtc(localDateString());
    const movies = await this.prisma.movie.findMany({
      where: { releaseDate: { lte: today } },
      orderBy: [{ isFeatured: 'desc' }, { releaseDate: 'desc' }, { title: 'asc' }],
      take: limit,
      include: movieWithPrices,
    });
    return Promise.all(movies.map((movie) => this.withNotification(movie, userId)));
  }

  async comingSoon(limitValue?: number, userId?: number) {
    const limit = this.limit(limitValue);
    const today = this.dateOnlyUtc(localDateString());
    const movies = await this.prisma.movie.findMany({
      where: { releaseDate: { gt: today } },
      orderBy: [{ releaseDate: 'asc' }, { title: 'asc' }],
      take: limit,
      include: movieWithPrices,
      ...(userId ? { } : {}),
    });
    return Promise.all(movies.map((movie) => this.withNotification(movie, userId)));
  }

  async search(query: string | undefined, userId?: number) {
    const term = query?.trim();
    if (!term) return [];
    const movies = await this.prisma.movie.findMany({
      where: { title: { contains: term, mode: 'insensitive' } },
      orderBy: [{ isFeatured: 'desc' }, { title: 'asc' }],
      take: 12,
      include: movieWithPrices,
    });
    return Promise.all(movies.map((movie) => this.withNotification(movie, userId)));
  }

  async movie(slug: string, userId?: number) {
    const movie = await this.prisma.movie.findUnique({
      where: { slug },
      include: { ...movieWithPrices, sessions: { where: { startsAt: { gt: new Date() } }, select: { startsAt: true, priceCents: true } } },
    });
    if (!movie) throw new NotFoundException('Movie not found');
    const view = await this.withNotification(movie, userId);
    const dates = [...new Set(movie.sessions.map((session) => localDateTime(session.startsAt).date))].sort();
    return { ...view, synopsis: movie.synopsis, director: movie.director, cast: movie.cast, availableDates: dates };
  }

  async movieSessions(slug: string, date?: string) {
    const movie = await this.prisma.movie.findUnique({ where: { slug }, select: { id: true } });
    if (!movie) throw new NotFoundException('Movie not found');
    const bounds = date ? this.dayBounds(date) : null;
    const sessions = await this.prisma.session.findMany({
      where: {
        movieId: movie.id,
        startsAt: bounds ? { gte: bounds.start, lt: bounds.end } : { gt: new Date() },
      },
      orderBy: { startsAt: 'asc' },
      include: sessionInclude,
    });
    const venues = new Map<number, { venue: ReturnType<typeof venueView>; sessions: ReturnType<typeof sessionView>[] }>();
    for (const session of sessions) {
      const item = sessionView(session as unknown as SessionWithRelations);
      const venueId = session.hall.venue.id;
      const group = venues.get(venueId) ?? { venue: venueView(session.hall.venue as VenueWithFormats), sessions: [] };
      group.sessions.push(item);
      venues.set(venueId, group);
    }
    return [...venues.values()];
  }

  async getMovieWithNotification(movie: MovieWithRelations, userId?: number) {
    return this.withNotification(movie, userId);
  }

  private async withNotification(movie: MovieWithRelations, userId?: number) {
    const isNotified = userId ? Boolean(await this.prisma.movieNotification.findUnique({
      where: { userId_movieId: { userId, movieId: movie.id } }, select: { id: true },
    })) : false;
    return movieView(movie, isNotified);
  }

  private limit(value?: number) {
    if (value === undefined) return 20;
    if (!Number.isInteger(value) || value < 1) throw new UnprocessableEntityException({ message: 'Validation failed', errors: { limit: ['Limit must be a positive integer'] } });
    return Math.min(value, 50);
  }

  private dateOnlyUtc(date: string) {
    return new Date(`${date}T00:00:00.000Z`);
  }

  dayBounds(date: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new UnprocessableEntityException({ message: 'Validation failed', errors: { date: ['Date must use YYYY-MM-DD'] } });
    const start = localMidnightUtc(date);
    if (Number.isNaN(start.getTime()) || localDateTime(start).date !== date) throw new UnprocessableEntityException({ message: 'Validation failed', errors: { date: ['Date is not valid'] } });
    return { start, end: addLocalDays(date, 1) };
  }
}
