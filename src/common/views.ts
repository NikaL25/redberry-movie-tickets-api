import type {
  AgeRating, Format, Genre, Language, Movie, MovieFormat, MovieGenre,
  Seat, Session, Ticket, TicketType, User, Venue, VenueFormat,
} from '../generated/prisma/client';
import { ageAt, localDateTime } from './time';

export type VenueWithFormats = Venue & { formats: (VenueFormat & { format: Format })[] };
export type UserWithVenue = User & { preferredVenue: VenueWithFormats | null };
export type MovieWithRelations = Movie & {
  ageRating: AgeRating;
  genres: (MovieGenre & { genre: Genre })[];
  formats: (MovieFormat & { format: Format })[];
  sessions?: Pick<Session, 'startsAt' | 'priceCents'>[];
};

export function formatView(format: Format) {
  return {
    id: format.id,
    slug: format.slug,
    name: format.name,
    priceUplift: format.priceUpliftCents / 100,
  };
}

export function venueView(venue: VenueWithFormats) {
  return {
    id: venue.id,
    slug: venue.slug,
    name: venue.name,
    city: venue.city,
    formats: venue.formats.map(({ format }) => formatView(format)),
  };
}

export function userView(user: UserWithVenue) {
  return {
    id: user.id,
    username: user.username,
    email: user.email,
    avatar: user.avatarUrl,
    fullName: user.fullName,
    mobileNumber: user.mobileNumber,
    dateOfBirth: user.dateOfBirth?.toISOString().slice(0, 10) ?? null,
    age: user.dateOfBirth ? ageAt(user.dateOfBirth) : null,
    preferredVenue: user.preferredVenue ? venueView(user.preferredVenue) : null,
    profileComplete: Boolean(user.fullName && user.mobileNumber && user.dateOfBirth),
  };
}

export function movieView(movie: MovieWithRelations, isNotified = false) {
  const livePrices = movie.sessions?.map((session) => session.priceCents) ?? [];
  const minPrice = livePrices.length ? Math.min(...livePrices) : movie.basePriceCents;
  const genres = movie.genres.map(({ genre }) => ({ id: genre.id, slug: genre.slug, name: genre.name }));
  const formats = movie.formats.map(({ format }) => formatView(format));
  return {
    id: movie.id,
    slug: movie.slug,
    title: movie.title,
    kind: movie.kind.toLowerCase() as 'film' | 'event',
    runtimeMinutes: movie.runtimeMinutes,
    posterUrl: movie.posterUrl,
    backdropUrl: movie.backdropUrl,
    releaseDate: movie.releaseDate.toISOString().slice(0, 10),
    isComingSoon: movie.status === 'COMING_SOON',
    isFeatured: movie.isFeatured,
    isNotified,
    fromPrice: minPrice / 100,
    ageRating: {
      code: movie.ageRating.code,
      minAge: movie.ageRating.minAge,
      description: movie.ageRating.description,
    },
    genres,
    formats,
  };
}

export type SessionWithRelations = Session & {
  movie: MovieWithRelations;
  hall: { id: number; name: string; seats?: Pick<Seat, 'isAvailable'>[]; capacity?: number; venue: VenueWithFormats };
  format: Format;
  language: Language;
  tickets?: (Ticket & { status: 'ACTIVE' | 'REFUNDED' })[];
  heldSeats?: { hold: { status: string; expiresAt: Date } }[];
};

export function sessionView(session: SessionWithRelations, now = new Date()) {
  const local = localDateTime(session.startsAt);
  const activeTickets = session.tickets?.filter((ticket) => ticket.status === 'ACTIVE').length ?? 0;
  const activeHolds = session.heldSeats?.filter(({ hold }) =>
    ['ACTIVE', 'PROCESSING'].includes(hold.status) && hold.expiresAt > now,
  ).length ?? 0;
  const capacity = session.hall.seats?.filter((seat) => seat.isAvailable).length ?? session.hall.capacity ?? 0;
  const seatsLeft = Math.max(0, capacity - activeTickets - activeHolds);
  return {
    id: session.id,
    startsAt: session.startsAt.toISOString(),
    date: local.date,
    time: local.time,
    timeBand: localTimeBand(session.startsAt),
    price: session.priceCents / 100,
    seatsLeft,
    isSoldOut: seatsLeft === 0,
    hall: { id: session.hall.id, name: session.hall.name },
    venue: venueView(session.hall.venue),
    format: formatView(session.format),
    language: { id: session.language.id, slug: session.language.slug, name: session.language.name, code: session.language.code ?? undefined },
    movie: movieView({
      ...session.movie,
      sessions: [{ startsAt: session.startsAt, priceCents: session.priceCents }],
    }),
  };
}

function localTimeBand(value: Date): 'morning' | 'afternoon' | 'evening' {
  const hour = Number(new Intl.DateTimeFormat('en-GB', {
    timeZone: process.env.APP_TIMEZONE ?? 'Asia/Tbilisi', hour: '2-digit', hourCycle: 'h23',
  }).format(value));
  return hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening';
}

export type OrderWithRelations = {
  id: number;
  reference: string;
  status: 'PAID' | 'REFUNDED';
  totalPriceCents: number;
  paidAt: Date;
  refundedAt: Date | null;
  cardLastFour: string;
  contactFullName: string;
  contactEmail: string;
  contactMobileNumber: string;
  session: SessionWithRelations & { tickets: (Ticket & { seat: Seat; ticketType: TicketType })[] };
  tickets: (Ticket & { seat: Seat; ticketType: TicketType })[];
};

export function orderView(order: OrderWithRelations, now = new Date()) {
  const session = sessionView(order.session, now);
  const isUpcoming = order.session.startsAt > now;
  const isRefundable = order.status === 'PAID' && order.session.startsAt.getTime() - now.getTime() > 2 * 60 * 60 * 1000;
  return {
    id: order.id,
    reference: order.reference,
    status: order.status.toLowerCase() as 'paid' | 'refunded',
    totalPrice: order.totalPriceCents / 100,
    paidAt: order.paidAt.toISOString(),
    refundedAt: order.refundedAt?.toISOString() ?? null,
    isUpcoming,
    isRefundable,
    cardLastFour: order.cardLastFour,
    contact: { fullName: order.contactFullName, email: order.contactEmail, mobileNumber: order.contactMobileNumber },
    session,
    tickets: order.tickets.map((ticket) => ({
      id: ticket.id,
      seatCode: ticket.seat.code,
      ticketType: { slug: ticket.ticketType.slug, name: ticket.ticketType.name },
      price: ticket.priceCents / 100,
    })),
  };
}
