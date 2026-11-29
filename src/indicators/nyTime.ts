// New York calendar helpers (fast, rule-based US DST — valid since 2007).
// Avoids Intl.formatToParts per bar. Shared by sessions, calendar, indicators and chart layers.

const DAY_MS = 86_400_000;
const dstCache = new Map<number, [number, number]>();

/** [dstStartUtcMs, dstEndUtcMs] for a year: 2nd Sun Mar 02:00 EST, 1st Sun Nov 02:00 EDT. */
function dstBounds(year: number): [number, number] {
  const cached = dstCache.get(year);
  if (cached) return cached;
  const mar1Dow = new Date(Date.UTC(year, 2, 1)).getUTCDay();
  const secondSundayMar = 1 + ((7 - mar1Dow) % 7) + 7;
  const nov1Dow = new Date(Date.UTC(year, 10, 1)).getUTCDay();
  const firstSundayNov = 1 + ((7 - nov1Dow) % 7);
  const bounds: [number, number] = [
    Date.UTC(year, 2, secondSundayMar, 7), // 02:00 EST = 07:00 UTC
    Date.UTC(year, 10, firstSundayNov, 6), // 02:00 EDT = 06:00 UTC
  ];
  dstCache.set(year, bounds);
  return bounds;
}

/** NY UTC offset in ms (negative) at a UTC instant. */
export function nyOffsetMs(utcMs: number): number {
  const year = new Date(utcMs).getUTCFullYear();
  const [start, end] = dstBounds(year);
  return utcMs >= start && utcMs < end ? -4 * 3_600_000 : -5 * 3_600_000;
}

export interface NyParts {
  /** Days since epoch of the NY calendar date (unique day key). */
  dayKey: number;
  /** 0 = Sunday … 6 = Saturday (NY). */
  weekday: number;
  year: number;
  month: number; // 0-based
  day: number;
}

export function nyParts(utcSec: number): NyParts {
  const local = utcSec * 1000 + nyOffsetMs(utcSec * 1000);
  const d = new Date(local);
  return {
    dayKey: Math.floor(local / DAY_MS),
    weekday: d.getUTCDay(),
    year: d.getUTCFullYear(),
    month: d.getUTCMonth(),
    day: d.getUTCDate(),
  };
}

/** UTC seconds of 00:00 NY on the given NY calendar date (day may overflow, like Pine timestamp()). */
export function nyMidnightUtcSec(year: number, month: number, day: number): number {
  const base = Date.UTC(year, month, day); // 00:00 "UTC" of the NY date
  // 05:00 UTC is always before the 02:00-local DST switch on that date → offset valid at midnight.
  const offset = nyOffsetMs(base + 5 * 3_600_000);
  return Math.floor((base - offset) / 1000);
}

/** Pine: next midnight after `midTime` (Friday → +3 days, else +1). */
export function nextNyMidnight(midTime: number): number {
  const p = nyParts(midTime);
  const add = p.weekday === 5 ? 3 : 1;
  return nyMidnightUtcSec(p.year, p.month, p.day + add);
}
