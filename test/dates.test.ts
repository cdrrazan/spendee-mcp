import { describe, expect, it } from 'vitest';
import { assertDate, periodWindow, today, toLocal, toStored, weekStart } from '../src/dates.js';

describe('dates', () => {
  it('shows UTC timestamps at the offset where they were recorded', () => {
    expect(toLocal('2019-11-24 13:59:07', '+09:00', 'UTC')).toBe('2019-11-24 22:59');
    expect(toLocal('2026-07-01 23:00:00', null, 'Europe/Prague')).toBe('2026-07-02 01:00');
  });

  it('stores local input as UTC, across clock changes', () => {
    expect(toStored('2026-01-10', 'Europe/Prague').start_date).toBe('2026-01-10 11:00:00');
    expect(toStored('2026-07-10 08:30', 'Asia/Kolkata')).toEqual({
      start_date: '2026-07-10 03:00:00',
      offset: '+05:30',
      timezone: 'Asia/Kolkata',
    });
    // Prague moves its clocks at 02:00 on 29 March 2026.
    expect(toStored('2026-03-29 01:30', 'Europe/Prague').start_date).toBe('2026-03-29 00:30:00');
    expect(toStored('2026-03-29 03:30', 'Europe/Prague').start_date).toBe('2026-03-29 01:30:00');
  });

  it('round-trips in every tested zone', () => {
    for (const zone of ['Pacific/Kiritimati', 'America/New_York', 'Asia/Kathmandu', 'UTC']) {
      const stored = toStored('2026-11-01 18:45', zone);
      expect(toLocal(stored.start_date, stored.offset, zone)).toBe('2026-11-01 18:45');
    }
  });

  it('rejects dates that do not exist', () => {
    for (const bad of ['2026-02-30', '2026-13-01', '01/02/2026', '']) {
      expect(() => assertDate(bad)).toThrow('not a valid date');
    }
    expect(() => toStored('2026-01-01 25:00', 'UTC')).toThrow('not a valid date');
  });

  it('knows today and the start of the week', () => {
    expect(today('Pacific/Kiritimati', new Date('2026-03-15T12:00:00Z'))).toBe('2026-03-16');
    expect(weekStart('2026-03-15')).toBe('2026-03-09');
    expect(weekStart('2026-03-16')).toBe('2026-03-16');
  });

  it('finds the current budget window', () => {
    expect(periodWindow('month', '2026-01-31', null, '2026-03-15')).toEqual({
      from: '2026-02-28',
      to: '2026-03-30',
    });
    expect(periodWindow('weekly', '2026-03-02', null, '2026-03-15')).toEqual({
      from: '2026-03-09',
      to: '2026-03-15',
    });
    expect(periodWindow('yearly', '2024-02-29', null, '2026-02-28')).toEqual({
      from: '2026-02-28',
      to: '2027-02-27',
    });
    expect(periodWindow('once', '2026-01-01', '2026-01-31', '2026-03-15')).toEqual({
      from: '2026-01-01',
      to: '2026-01-31',
    });
    expect(periodWindow('month', '2026-04-01', null, '2026-03-15')).toBeUndefined();
    expect(periodWindow('lunar', '2026-01-01', null, '2026-03-15')).toBeUndefined();
  });
});
