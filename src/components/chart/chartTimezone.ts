import { TickMarkType, isBusinessDay, type Time } from 'lightweight-charts';
import { TIMEFRAME_SECONDS, TIMEZONE_OPTIONS } from '../../constants/symbols.ts';
import type { MarketStatus, Timeframe, TimezoneId } from '../../types/market.ts';

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function getFormatter(
  key: string,
  timezone: TimezoneId,
  options: Intl.DateTimeFormatOptions
): Intl.DateTimeFormat {
  const cacheKey = `${timezone}:${key}`;
  let fmt = formatterCache.get(cacheKey);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      ...options,
    });
    formatterCache.set(cacheKey, fmt);
  }
  return fmt;
}

export function timeToDate(time: Time): Date {
  if (typeof time === 'number') {
    return new Date(time * 1000);
  }
  if (isBusinessDay(time)) {
    return new Date(Date.UTC(time.year, time.month - 1, time.day, 0, 0, 0));
  }
  const parsed = Date.parse(time);
  return Number.isNaN(parsed) ? new Date(0) : new Date(parsed);
}

export function isIntradayTimeframe(timeframe: Timeframe): boolean {
  return TIMEFRAME_SECONDS[timeframe] < 86400;
}

/**
 * Formats the crosshair bottom-axis timestamp in the user-selected IANA timezone.
 */
export function formatCrosshairTime(
  time: Time,
  timezone: TimezoneId,
  timeframe: Timeframe
): string {
  const date = timeToDate(time);
  if (isIntradayTimeframe(timeframe)) {
    const dPart = getFormatter('crosshair-date', timezone, {
      weekday: 'short',
      day: '2-digit',
      month: 'short',
      year: '2-digit',
    }).format(date);
    const tPart = getFormatter('crosshair-hm', timezone, {
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(date);
    return `${dPart} ${tPart}`;
  }

  return getFormatter('crosshair-date-only', timezone, {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: '2-digit',
  }).format(date);
}

/**
 * Formats horizontal time-axis tick marks in the selected IANA timezone (<= 8 chars).
 */
export function formatTickMark(
  time: Time,
  tickMarkType: TickMarkType,
  timezone: TimezoneId
): string {
  const date = timeToDate(time);

  switch (tickMarkType) {
    case TickMarkType.Year:
      return getFormatter('tick-year', timezone, {
        year: 'numeric',
      }).format(date);
    case TickMarkType.Month:
      return getFormatter('tick-month', timezone, {
        month: 'short',
      }).format(date);
    case TickMarkType.DayOfMonth:
      return getFormatter('tick-day', timezone, {
        day: 'numeric',
        month: 'short',
      }).format(date);
    case TickMarkType.TimeWithSeconds:
      return getFormatter('tick-hms', timezone, {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23',
      }).format(date);
    case TickMarkType.Time:
    default:
      return getFormatter('tick-hm', timezone, {
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      }).format(date);
  }
}

export function formatLiveClock(nowMs: number, timezone: TimezoneId): string {
  return getFormatter('live-clock', timezone, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(nowMs));
}

export function formatSnapshotTimestamp(nowMs: number, timezone: TimezoneId): string {
  const dateStr = getFormatter('snap-dt', timezone, {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(nowMs));
  const tzOpt = TIMEZONE_OPTIONS.find((t) => t.id === timezone);
  return tzOpt ? `${dateStr} (${tzOpt.utcOffsetLabel})` : dateStr;
}

function pad2(n: number): string {
  return String(Math.max(0, Math.floor(n))).padStart(2, '0');
}

function formatDurationMs(remainingMs: number): string {
  const totalSeconds = Math.max(0, Math.ceil(remainingMs / 1000));
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  if (days > 0) {
    return `${days}d ${pad2(hours)}h`;
  }
  if (hours > 0) {
    return `${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)}`;
  }
  return `${pad2(minutes)}:${pad2(seconds)}`;
}

function getNextCalendarBoundaryMs(nowMs: number, timeframe: Timeframe): number {
  const now = new Date(nowMs);
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth();
  const d = now.getUTCDate();

  switch (timeframe) {
    case 'D':
      return Date.UTC(y, m, d + 1, 0, 0, 0);
    case 'W': {
      // Next UTC week rollover (Monday 00:00 UTC)
      const dayOfWeek = now.getUTCDay(); // 0=Sun..6=Sat
      const daysUntilMonday = dayOfWeek === 0 ? 1 : 8 - dayOfWeek;
      return Date.UTC(y, m, d + daysUntilMonday, 0, 0, 0);
    }
    case 'M':
      return Date.UTC(y, m + 1, 1, 0, 0, 0);
    case '3M': {
      const nextQMonth = Math.floor(m / 3) * 3 + 3;
      return Date.UTC(y, nextQMonth, 1, 0, 0, 0);
    }
    case '6M': {
      const nextHMonth = m < 6 ? 6 : 12;
      return Date.UTC(y, nextHMonth, 1, 0, 0, 0);
    }
    case '12M':
      return Date.UTC(y + 1, 0, 1, 0, 0, 0);
    default: {
      const periodMs = TIMEFRAME_SECONDS[timeframe] * 1000;
      return Math.floor(nowMs / periodMs) * periodMs + periodMs;
    }
  }
}

/**
 * Computes remaining time until the active candle closes.
 */
export function computeCandleCountdown(params: {
  timeframe: Timeframe;
  nowMs: number;
  lastBarTimeSec?: number;
  delayed?: boolean;
  marketStatus?: MarketStatus;
}): string {
  const { timeframe, nowMs, lastBarTimeSec, delayed, marketStatus } = params;

  if (marketStatus === 'closed') {
    return 'Closed';
  }

  // Adjust wall clock for 10-minute delayed futures feeds when estimating live bucket
  const effectiveNowMs = delayed ? nowMs - 600_000 : nowMs;

  if (!isIntradayTimeframe(timeframe)) {
    const nextBoundary = getNextCalendarBoundaryMs(effectiveNowMs, timeframe);
    return formatDurationMs(nextBoundary - effectiveNowMs);
  }

  const periodMs = TIMEFRAME_SECONDS[timeframe] * 1000;
  if (lastBarTimeSec !== undefined) {
    const barEndMs = lastBarTimeSec * 1000 + periodMs;
    if (effectiveNowMs < barEndMs && barEndMs - effectiveNowMs <= periodMs) {
      return formatDurationMs(barEndMs - effectiveNowMs);
    }
    // If bar hasn't rolled over on a live feed for > 2 periods (e.g. weekend pause)
    if (effectiveNowMs - barEndMs > periodMs * 2) {
      return 'Closed';
    }
  }

  const remainder = effectiveNowMs % periodMs;
  const remainingMs = periodMs - remainder;
  return formatDurationMs(remainingMs);
}
