import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client';
import { addLocalDays, localDateString, localMidnightUtc, localDateTime } from '../src/common/time';

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error('DATABASE_URL is required');
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

function dateOnly(value: string) { return new Date(`${value}T00:00:00.000Z`); }

async function main() {
  const ratingValues = [
    { code: 'G', minAge: 0, description: 'Suitable for general audiences.' },
    { code: 'PG', minAge: 8, description: 'Parental guidance is recommended.' },
    { code: '12+', minAge: 12, description: 'Suitable for viewers aged 12 and over.' },
    { code: '16+', minAge: 16, description: 'Suitable for viewers aged 16 and over.' },
    { code: '18+', minAge: 18, description: 'Suitable for adults aged 18 and over.' },
  ];
  const ratings = new Map<string, { id: number; code: string; minAge: number }>();
  for (const rating of ratingValues) {
    const value = await prisma.ageRating.upsert({ where: { code: rating.code }, create: rating, update: rating });
    ratings.set(value.code, value);
  }

  const genreValues = [
    ['adventure', 'Adventure'], ['animation', 'Animation'], ['drama', 'Drama'], ['science-fiction', 'Science Fiction'], ['family', 'Family'],
  ] as const;
  const genres = new Map<string, { id: number; slug: string }>();
  for (const [slug, name] of genreValues) {
    const value = await prisma.genre.upsert({ where: { slug }, create: { slug, name }, update: { name } });
    genres.set(slug, value);
  }

  const formatValues = [
    { slug: '2d', name: '2D', priceUpliftCents: 0 },
    { slug: 'imax', name: 'IMAX', priceUpliftCents: 800 },
    { slug: '3d', name: '3D', priceUpliftCents: 500 },
  ];
  const formats = new Map<string, { id: number; slug: string }>();
  for (const format of formatValues) {
    const value = await prisma.format.upsert({ where: { slug: format.slug }, create: format, update: format });
    formats.set(value.slug, value);
  }

  const languagesValues = [
    { slug: 'georgian', name: 'Georgian', code: 'ka' },
    { slug: 'english', name: 'English', code: 'en' },
    { slug: 'russian', name: 'Russian', code: 'ru' },
  ];
  const languages = new Map<string, { id: number; slug: string }>();
  for (const language of languagesValues) {
    const value = await prisma.language.upsert({ where: { slug: language.slug }, create: language, update: language });
    languages.set(value.slug, value);
  }

  const venuesInput = [
    { slug: 'tbilisi-central', name: 'Kino XII Tbilisi Central', city: 'Tbilisi', address: 'Rustaveli Avenue' },
    { slug: 'batumi-grand-mall', name: 'Kino XII Batumi', city: 'Batumi', address: 'Grand Mall' },
    { slug: 'kutaisi-city', name: 'Kino XII Kutaisi', city: 'Kutaisi', address: 'City Centre' },
  ];
  const venues: { id: number; slug: string; name: string; formats: { id: number; slug: string }[]; hallId: number }[] = [];
  for (const input of venuesInput) {
    const venue = await prisma.venue.upsert({ where: { slug: input.slug }, create: input, update: input });
    const availableFormats = input.slug === 'tbilisi-central' ? ['2d', 'imax', '3d'] : ['2d', '3d'];
    for (const slug of availableFormats) {
      const format = formats.get(slug)!;
      await prisma.venueFormat.upsert({ where: { venueId_formatId: { venueId: venue.id, formatId: format.id } }, create: { venueId: venue.id, formatId: format.id }, update: {} });
    }
    const hall = await prisma.hall.upsert({ where: { venueId_name: { venueId: venue.id, name: 'Hall 1' } }, create: { venueId: venue.id, name: 'Hall 1' }, update: {} });
    for (const section of ['Stalls', 'Balcony']) {
      for (const row of ['A', 'B', 'C', 'D']) {
        for (let number = 1; number <= 8; number += 1) {
          const code = `${section === 'Balcony' ? 'B' : ''}${row}${number}`;
          await prisma.seat.upsert({
            where: { hallId_code: { hallId: hall.id, code } },
            create: { hallId: hall.id, code, sectionName: section, rowLabel: row, label: String(number), seatNumber: number, aisleAfter: number === 4 },
            update: { sectionName: section, rowLabel: row, label: String(number), seatNumber: number, aisleAfter: number === 4, isAvailable: true },
          });
        }
      }
    }
    venues.push({ ...venue, formats: availableFormats.map((slug) => formats.get(slug)!), hallId: hall.id });
  }

  const ticketTypes = [
    { slug: 'adult', name: 'Adult', priceRatio: '1.0000', note: null, blockedFromRatingAge: null },
    { slug: 'child', name: 'Child', priceRatio: '0.6500', note: 'Unavailable for 16+ and 18+ titles', blockedFromRatingAge: 16 },
    { slug: 'student', name: 'Student', priceRatio: '0.8000', note: 'Student identification may be requested at entry', blockedFromRatingAge: null },
  ];
  for (const type of ticketTypes) {
    await prisma.ticketType.upsert({ where: { slug: type.slug }, create: type, update: type });
  }

  const today = localDateString();
  const currentDate = addLocalDays(today, -12);
  const upcomingDate = addLocalDays(today, 18);
  const moviePosters = {
    'the-wild-horizon': '/posters/the-wild-horizon.jpg',
    'orbit-of-silence': '/posters/orbit-of-silence.jpg',
    'old-town-stories': '/posters/old-town-stories.jpg',
    'the-glass-harbor': '/posters/the-glass-harbor.jpg',
  };

  const movieInput = [
    { slug: 'the-wild-horizon', title: 'The Wild Horizon', kind: 'FILM' as const, release: currentDate, rating: 'PG', runtimeMinutes: 112, featured: true, genres: ['adventure', 'family'], formats: ['2d', 'imax'], synopsis: 'A family adventure unfolds as a young explorer returns to the mountain valley where her story began.', director: 'Mariam Kapanadze', cast: 'Nino Kvaratskhelia, Giorgi Chikovani', basePriceCents: 2600 },
    { slug: 'orbit-of-silence', title: 'Orbit of Silence', kind: 'FILM' as const, release: addLocalDays(today, -24), rating: '12+', runtimeMinutes: 128, featured: true, genres: ['science-fiction', 'drama'], formats: ['2d', 'imax'], synopsis: 'A remote station crew must decide what to bring home after a signal arrives from beyond the solar system.', director: 'Luka Beridze', cast: 'Ana Maisuradze, David Japaridze', basePriceCents: 2800 },
    { slug: 'old-town-stories', title: 'Old Town Stories', kind: 'EVENT' as const, release: addLocalDays(today, -45), rating: 'G', runtimeMinutes: 96, featured: false, genres: ['drama'], formats: ['2d'], synopsis: 'A collection of stories about neighbors, memory, and the changing streets of Tbilisi.', director: 'Tamar Gelashvili', cast: 'Ensemble cast', basePriceCents: 2200 },
    { slug: 'the-glass-harbor', title: 'The Glass Harbor', kind: 'FILM' as const, release: upcomingDate, rating: '16+', runtimeMinutes: 121, featured: false, genres: ['adventure', 'drama'], formats: ['2d', '3d'], synopsis: 'A cartographer discovers that the harbor on her newest map appears only during the winter tide.', director: 'Sandro Kandelaki', cast: 'Elene Dolidze, Irakli Nadiradze', basePriceCents: 3000 },
  ];
  const movies: { id: number; slug: string; release: Date; status: 'NOW_PLAYING' | 'COMING_SOON'; formats: string[] }[] = [];
  for (const input of movieInput) {
    const rating = ratings.get(input.rating)!;
    const releaseIso = localDateTime(input.release).date;
    const releaseDate = dateOnly(releaseIso);
    const status = releaseIso > today ? 'COMING_SOON' : 'NOW_PLAYING';
    const movie = await prisma.movie.upsert({
      where: { slug: input.slug },
      create: {
        slug: input.slug, title: input.title, kind: input.kind, status, runtimeMinutes: input.runtimeMinutes,
        posterUrl: moviePosters[input.slug as keyof typeof moviePosters] ?? null, backdropUrl: null, releaseDate, isFeatured: input.featured,
        synopsis: input.synopsis, director: input.director, cast: input.cast,
        basePriceCents: input.basePriceCents, ageRatingId: rating.id,
      },
      update: {
        title: input.title, kind: input.kind, status, runtimeMinutes: input.runtimeMinutes,
        releaseDate, isFeatured: input.featured, synopsis: input.synopsis,
        director: input.director, cast: input.cast, basePriceCents: input.basePriceCents, ageRatingId: rating.id,
      },
    });
    for (const slug of input.genres) {
      const genre = genres.get(slug)!;
      await prisma.movieGenre.upsert({ where: { movieId_genreId: { movieId: movie.id, genreId: genre.id } }, create: { movieId: movie.id, genreId: genre.id }, update: {} });
    }
    for (const slug of input.formats) {
      const format = formats.get(slug)!;
      await prisma.movieFormat.upsert({ where: { movieId_formatId: { movieId: movie.id, formatId: format.id } }, create: { movieId: movie.id, formatId: format.id }, update: {} });
    }
    movies.push({ id: movie.id, slug: movie.slug, release: releaseDate, status, formats: input.formats });
  }

  for (const venue of venues) {
    for (let day = 1; day <= 7; day += 1) {
      const date = addLocalDays(today, day);
      for (let slot = 0; slot < 3; slot += 1) {
        const movie = movies[(day + slot + venues.indexOf(venue)) % 3]!;
        const formatSlug = movie.formats.find((slug) => venue.formats.some((format) => format.slug === slug)) ?? '2d';
        const format = formats.get(formatSlug)!;
        const language = languages.get(slot === 1 ? 'english' : 'georgian')!;
        const startsAt = new Date(localMidnightUtc(localDateTime(date).date).getTime() + [13, 17, 20][slot]! * 60 * 60 * 1000);
        await prisma.session.upsert({
          where: { hallId_startsAt: { hallId: venue.hallId, startsAt } },
          create: { movieId: movie.id, hallId: venue.hallId, formatId: format.id, languageId: language.id, startsAt, priceCents: 2500 + slot * 300 + format.id * 100 },
          update: { movieId: movie.id, formatId: format.id, languageId: language.id, priceCents: 2500 + slot * 300 + format.id * 100 },
        });
      }
    }
  }

  console.log('Seeded Kino XII demo catalog and future sessions.');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
}).finally(async () => {
  await prisma.$disconnect();
});
