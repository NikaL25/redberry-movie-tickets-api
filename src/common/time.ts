const CINEMA_TIME_ZONE = process.env.APP_TIMEZONE ?? 'Asia/Tbilisi';

export function localDateTime(value: Date): { date: string; time: string } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: CINEMA_TIME_ZONE,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(value);
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? '';
  return { date: `${part('year')}-${part('month')}-${part('day')}`, time: `${part('hour')}:${part('minute')}` };
}

export function dateBand(value: Date): 'morning' | 'afternoon' | 'evening' {
  const hour = Number(new Intl.DateTimeFormat('en-GB', {
    timeZone: CINEMA_TIME_ZONE, hour: '2-digit', hourCycle: 'h23',
  }).format(value));
  if (hour < 12) return 'morning';
  if (hour < 17) return 'afternoon';
  return 'evening';
}

export function localMidnightUtc(date: string): Date {
  const [year, month, day] = date.split('-').map(Number);
  // Georgia is UTC+4 and does not observe daylight saving time.
  return new Date(Date.UTC(year, month - 1, day, -4));
}

export function addLocalDays(date: string, count: number): Date {
  const [year, month, day] = date.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + count, -4));
}

export function ageAt(dateOfBirth: Date, on = new Date()): number {
  let age = on.getUTCFullYear() - dateOfBirth.getUTCFullYear();
  const monthDelta = on.getUTCMonth() - dateOfBirth.getUTCMonth();
  if (monthDelta < 0 || (monthDelta === 0 && on.getUTCDate() < dateOfBirth.getUTCDate())) age -= 1;
  return age;
}

export function localDateString(date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: CINEMA_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(date);
}
