import { SpendeeError } from './errors.js';

/** Spendee stores timestamps as "YYYY-MM-DD HH:mm:ss" in UTC, next to the local UTC offset. */

const DAY_MS = 86_400_000;

const pad = (n: number) => String(n).padStart(2, '0');

function offsetMinutes(offset: string | null | undefined): number | undefined {
  const match = /^([+-])(\d{2}):?(\d{2})$/.exec(offset ?? '');
  if (!match) return undefined;
  return (match[1] === '-' ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3]));
}

function parseUtc(timestamp: string): number {
  return Date.parse(`${timestamp.slice(0, 19).replace(' ', 'T')}Z`);
}

/** The "+hh:mm" offset of a time zone at an instant. */
export function zoneOffset(instant: Date, timezone: string): string {
  const name = new Intl.DateTimeFormat('en-US', { timeZone: timezone, timeZoneName: 'longOffset' })
    .formatToParts(instant)
    .find((part) => part.type === 'timeZoneName')?.value;
  return /[+-]\d{2}:\d{2}/.exec(name ?? '')?.[0] ?? '+00:00';
}

/** Converts a stored timestamp to the local "YYYY-MM-DD HH:mm" at which it was recorded. */
export function toLocal(timestamp: string, offset: string | null | undefined, timezone: string) {
  const utc = parseUtc(timestamp);
  if (Number.isNaN(utc)) return timestamp.slice(0, 16);
  const minutes = offsetMinutes(offset) ?? offsetMinutes(zoneOffset(new Date(utc), timezone)) ?? 0;
  return new Date(utc + minutes * 60_000).toISOString().slice(0, 16).replace('T', ' ');
}

export function today(timezone: string, now = new Date()): string {
  return toLocal(now.toISOString(), undefined, timezone).slice(0, 10);
}

export function assertDate(value: string): string {
  const time = Date.parse(`${value}T00:00:00Z`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    Number.isNaN(time) ||
    new Date(time).toISOString().slice(0, 10) !== value
  ) {
    throw new SpendeeError(`"${value}" is not a valid date. Use YYYY-MM-DD.`);
  }
  return value;
}

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** The Monday of the week that holds the date. */
export function weekStart(date: string): string {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  return addDays(date, -((weekday + 6) % 7));
}

/**
 * Builds the timestamp fields of a new record. Without a date it is now. A date without a time
 * becomes local noon, which keeps the calendar day stable across nearby time zones.
 */
export function toStored(input: string | undefined, timezone: string, now = new Date()) {
  let instant = now;
  if (input) {
    const match = /^(\d{4}-\d{2}-\d{2})(?:[ T]([01]\d|2[0-3]):([0-5]\d))?$/.exec(input);
    if (!match?.[1])
      throw new SpendeeError(`"${input}" is not a valid date. Use YYYY-MM-DD or YYYY-MM-DD HH:mm.`);
    assertDate(match[1]);
    const wall = Date.parse(`${match[1]}T${match[2] ?? '12'}:${match[3] ?? '00'}:00Z`);
    // Two passes settle the offset when the first guess falls across a clock change.
    let utc = wall;
    for (let i = 0; i < 2; i++) {
      utc = wall - (offsetMinutes(zoneOffset(new Date(utc), timezone)) ?? 0) * 60_000;
    }
    instant = new Date(utc);
  }
  return {
    start_date: instant.toISOString().slice(0, 19).replace('T', ' '),
    offset: zoneOffset(instant, timezone),
    timezone,
  };
}

function addMonths(date: string, months: number): string {
  const [year = 0, month = 1, day = 1] = date.split('-').map(Number);
  const index = year * 12 + (month - 1) + months;
  const y = Math.floor(index / 12);
  const m = (index % 12) + 1;
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${y}-${pad(m)}-${pad(Math.min(day, lastDay))}`;
}

/** The budget window that holds `day`, or undefined when the period is unknown or not running. */
export function periodWindow(
  period: string,
  start: string,
  end: string | null | undefined,
  day: string,
): { from: string; to: string } | undefined {
  if (period === 'once') return end ? { from: start, to: end } : undefined;
  if (day < start || (end && day > end)) return undefined;

  const days = { day: 1, daily: 1, week: 7, weekly: 7, biweek: 14, biweekly: 14 }[period];
  if (days) {
    const elapsed = (Date.parse(day) - Date.parse(start)) / DAY_MS;
    const from = addDays(start, Math.floor(elapsed / days) * days);
    return { from, to: addDays(from, days - 1) };
  }
  const months = { month: 1, monthly: 1, year: 12, yearly: 12 }[period];
  if (!months) return undefined;
  let step = 0;
  while (addMonths(start, (step + 1) * months) <= day) step++;
  return {
    from: addMonths(start, step * months),
    to: addDays(addMonths(start, (step + 1) * months), -1),
  };
}
