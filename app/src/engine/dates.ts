import type { ISODate, Weekday } from './types';

// All calendar maths is done in UTC on date-only values so daylight-saving
// changes can never shift a workout to another day.

const DAY_MS = 86_400_000;

function toUTC(date: ISODate): number {
  const [y, m, d] = date.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

function fromUTC(ms: number): ISODate {
  const dt = new Date(ms);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Local calendar date of a JS Date. */
export function toISODate(d: Date): ISODate {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function todayISO(): ISODate {
  return toISODate(new Date());
}

export function addDays(date: ISODate, n: number): ISODate {
  return fromUTC(toUTC(date) + n * DAY_MS);
}

/** Number of days from a to b (b - a). */
export function diffDays(a: ISODate, b: ISODate): number {
  return Math.round((toUTC(b) - toUTC(a)) / DAY_MS);
}

/** 0 = Monday ... 6 = Sunday */
export function weekdayOf(date: ISODate): Weekday {
  const js = new Date(toUTC(date)).getUTCDay(); // 0 = Sunday
  return ((js + 6) % 7) as Weekday;
}

export function startOfWeek(date: ISODate): ISODate {
  return addDays(date, -weekdayOf(date));
}

export function startOfMonth(date: ISODate): ISODate {
  return date.slice(0, 8) + '01';
}

export function addMonths(date: ISODate, n: number): ISODate {
  const [y, m] = date.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + n, 1));
  return fromUTC(dt.getTime());
}

export function daysInMonth(date: ISODate): number {
  const [y, m] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export const WEEKDAY_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
export const WEEKDAY_LONG = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
export const MONTH_LONG = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
export const MONTH_SHORT = MONTH_LONG.map((m) => m.slice(0, 3));

/** "Tuesday 8 December" */
export function formatLongDate(date: ISODate): string {
  const [, m, d] = date.split('-').map(Number);
  return `${WEEKDAY_LONG[weekdayOf(date)]} ${d} ${MONTH_LONG[m - 1]}`;
}

/** "Tue 8 Dec" */
export function formatShortDate(date: ISODate): string {
  const [, m, d] = date.split('-').map(Number);
  return `${WEEKDAY_SHORT[weekdayOf(date)]} ${d} ${MONTH_SHORT[m - 1]}`;
}

/** "8 Dec" */
export function formatDayMonth(date: ISODate): string {
  const [, m, d] = date.split('-').map(Number);
  return `${d} ${MONTH_SHORT[m - 1]}`;
}

export function dayOfMonth(date: ISODate): number {
  return Number(date.slice(8, 10));
}
