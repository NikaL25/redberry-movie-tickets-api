import { addLocalDays, ageAt, dateBand, localDateString, localDateTime, localMidnightUtc } from './time';

describe('cinema date helpers', () => {
  it('formats instants in the configured cinema timezone', () => {
    expect(localDateTime(new Date('2026-11-22T09:00:00.000Z'))).toEqual({ date: '2026-11-22', time: '13:00' });
    expect(dateBand(new Date('2026-11-22T09:00:00.000Z'))).toBe('afternoon');
  });

  it('builds local calendar-day bounds across UTC midnight', () => {
    const start = localMidnightUtc('2026-11-22');
    const end = addLocalDays('2026-11-22', 1);
    expect(localDateTime(start).date).toBe('2026-11-22');
    expect(localDateTime(end).date).toBe('2026-11-23');
    expect(end.getTime() - start.getTime()).toBe(24 * 60 * 60 * 1000);
  });

  it('calculates age before and after the birthday', () => {
    const birthDate = new Date('2000-12-10T00:00:00.000Z');
    expect(ageAt(birthDate, new Date('2026-12-09T00:00:00.000Z'))).toBe(25);
    expect(ageAt(birthDate, new Date('2026-12-10T00:00:00.000Z'))).toBe(26);
  });

  it('returns a cinema-local date string', () => {
    expect(localDateString(new Date('2026-11-21T22:00:00.000Z'))).toBe('2026-11-22');
  });
});
