import { Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CatalogService, sessionInclude } from '../catalog/catalog.service';
import { dateBand, localDateString } from '../common/time';
import { SessionWithRelations, sessionView, VenueWithFormats, venueView } from '../common/views';

type QueryBag = Record<string, unknown>;
const SORTS = new Set(['time_asc', 'time_desc', 'price_asc', 'price_desc', 'title_asc']);
const BANDS = new Set(['morning', 'afternoon', 'evening']);

function values(query: QueryBag, arrayKey: string, csvKey: string): string[] {
  const direct = query[arrayKey] ?? query[arrayKey.replace(/\[\]$/, '')];
  const list = Array.isArray(direct) ? direct : direct === undefined ? [] : [direct];
  const csv = query[csvKey];
  const entries = [...list, ...(typeof csv === 'string' ? csv.split(',') : [])];
  return [...new Set(entries.flatMap((item) => typeof item === 'string' ? item.split(',') : []).map((item) => item.trim()).filter(Boolean))];
}

function single(query: QueryBag, key: string) {
  const value = query[key];
  return typeof value === 'string' ? value : undefined;
}

@Injectable()
export class SessionsService {
  constructor(private readonly prisma: PrismaService, private readonly catalog: CatalogService) {}

  async list(query: QueryBag) {
    const date = single(query, 'date') ?? localDateString();
    const { start, end } = this.catalog.dayBounds(date);
    const search = single(query, 'search')?.trim();
    const sort = single(query, 'sort') ?? 'time_asc';
    const pageValue = Number(single(query, 'page') ?? 1);
    const page = Number.isInteger(pageValue) && pageValue > 0 ? pageValue : 1;
    const venues = values(query, 'venues[]', 'venue');
    const formats = values(query, 'formats[]', 'format');
    const languages = values(query, 'languages[]', 'language');
    const bands = values(query, 'bands[]', 'band');
    if (!SORTS.has(sort)) throw this.validation('sort', 'Unknown sort option');
    if (bands.some((band) => !BANDS.has(band))) throw this.validation('bands', 'Unknown time band');

    const where: Prisma.SessionWhereInput = {
      startsAt: { gte: start, lt: end },
      ...(search ? { movie: { title: { contains: search, mode: 'insensitive' } } } : {}),
      ...(venues.length ? { hall: { venue: { slug: { in: venues } } } } : {}),
      ...(formats.length ? { format: { slug: { in: formats } } } : {}),
      ...(languages.length ? { language: { slug: { in: languages } } } : {}),
    };
    const rows = await this.prisma.session.findMany({ where, include: sessionInclude, orderBy: { startsAt: 'asc' } });
    const filtered = rows.filter((row) => bands.length === 0 || bands.includes(dateBand(row.startsAt)));
    filtered.sort((a, b) => {
      switch (sort) {
        case 'time_desc': return b.startsAt.getTime() - a.startsAt.getTime();
        case 'price_asc': return a.priceCents - b.priceCents || a.startsAt.getTime() - b.startsAt.getTime();
        case 'price_desc': return b.priceCents - a.priceCents || a.startsAt.getTime() - b.startsAt.getTime();
        case 'title_asc': return a.movie.title.localeCompare(b.movie.title) || a.startsAt.getTime() - b.startsAt.getTime();
        default: return a.startsAt.getTime() - b.startsAt.getTime();
      }
    });

    const grouped = new Map<number, { movie: ReturnType<typeof sessionView>['movie']; sessions: ReturnType<typeof sessionView>[]; sortTitle: string }>();
    for (const row of filtered) {
      const view = sessionView(row as unknown as SessionWithRelations);
      const group = grouped.get(row.movieId) ?? { movie: view.movie, sessions: [], sortTitle: view.movie.title };
      group.sessions.push(view);
      grouped.set(row.movieId, group);
    }
    const groups = [...grouped.values()];
    if (sort === 'title_asc') groups.sort((a, b) => a.sortTitle.localeCompare(b.sortTitle));
    const perPage = 5;
    const totalMovies = groups.length;
    const lastPage = Math.max(1, Math.ceil(totalMovies / perPage));
    const data = groups.slice((page - 1) * perPage, page * perPage).map(({ movie, sessions }) => ({ movie, sessions }));
    return {
      data,
      meta: {
        currentPage: page,
        lastPage,
        perPage,
        totalSessions: filtered.length,
        totalMovies,
        date,
      },
    };
  }

  async session(id: number) {
    const session = await this.prisma.session.findUnique({ where: { id }, include: sessionInclude });
    if (!session) throw new NotFoundException('Session not found');
    return sessionView(session as unknown as SessionWithRelations);
  }

  async seatMap(sessionId: number, userId?: number) {
    const session = await this.prisma.session.findUnique({
      where: { id: sessionId },
      include: {
        hall: {
          include: {
            venue: { include: { formats: { include: { format: true } } } },
            seats: { orderBy: [{ sectionName: 'asc' }, { rowLabel: 'asc' }, { seatNumber: 'asc' }] },
          },
        },
        heldSeats: { include: { hold: { select: { userId: true, status: true, expiresAt: true } } } },
        tickets: { where: { status: 'ACTIVE' }, select: { seatId: true } },
      },
    });
    if (!session) throw new NotFoundException('Session not found');
    const now = new Date();
    const held = new Map(session.heldSeats
      .filter(({ hold }) => ['ACTIVE', 'PROCESSING'].includes(hold.status) && hold.expiresAt > now)
      .map(({ seatId, hold }) => [seatId, hold] as const));
    const sold = new Set(session.tickets.map((ticket) => ticket.seatId));
    const sections = new Map<string, Map<string, { id: number; code: string; label: string; state: string; isMine: boolean; aisleAfter: boolean }[]>>();
    for (const seat of session.hall.seats) {
      const hold = held.get(seat.id);
      const state = !seat.isAvailable ? 'unavailable' : sold.has(seat.id) ? 'sold' : hold ? 'held' : 'available';
      const rows = sections.get(seat.sectionName) ?? new Map();
      const row = rows.get(seat.rowLabel) ?? [];
      row.push({ id: seat.id, code: seat.code, label: seat.label, state, isMine: Boolean(hold && userId && hold.userId === userId), aisleAfter: seat.aisleAfter });
      rows.set(seat.rowLabel, row);
      sections.set(seat.sectionName, rows);
    }
    return {
      sessionId: session.id,
      hall: { id: session.hall.id, name: session.hall.name, venue: venueView(session.hall.venue as VenueWithFormats) },
      sections: [...sections.entries()].map(([name, rows]) => ({
        name,
        rows: [...rows.entries()].map(([label, seats]) => ({ label, seats })),
      })),
    };
  }

  private validation(field: string, message: string) {
    return new UnprocessableEntityException({ message: 'Validation failed', errors: { [field]: [message] } });
  }
}
