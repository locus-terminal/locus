import type { Time } from 'lightweight-charts';
import { TickMarkType } from 'lightweight-charts';
import { SYMBOL_GROUPS, SYMBOL_MAP, SYMBOLS, TIMEZONE_OPTIONS } from '../../constants/symbols.ts';
import type { SymbolId, SymbolInfo, TimezoneId } from '../../types/market.ts';

export interface FormattedPriceParts {
  full: string;
  main: string;
  pipSup: string | null;
}

/**
 * Splits a formatted quote price into its main digits and optional
 * TradingView-style trailing fractional pip (pipette) superscript.
 */
export function formatPriceParts(price: number, info: SymbolInfo): FormattedPriceParts {
  if (!Number.isFinite(price)) {
    return { full: '—', main: '—', pipSup: null };
  }
  const fixed = price.toFixed(info.decimals);
  // Format large index/futures prices with thousand separators while keeping FX raw
  if (info.assetClass !== 'forex') {
    const [intPart, decPart] = fixed.split('.');
    const withCommas = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    const formatted = decPart !== undefined ? `${withCommas}.${decPart}` : withCommas;
    return { full: formatted, main: formatted, pipSup: null };
  }

  // 5-decimal and 3-decimal (JPY) FX pairs highlight the trailing pipette as superscript
  if (info.decimals === 5 || info.decimals === 3) {
    return {
      full: fixed,
      main: fixed.slice(0, -1),
      pipSup: fixed.slice(-1),
    };
  }

  return { full: fixed, main: fixed, pipSup: null };
}

export function formatPlainPrice(price: number, info: SymbolInfo): string {
  return formatPriceParts(price, info).full;
}

export function formatSignedChange(change: number, decimals: number): string {
  if (!Number.isFinite(change)) return '—';
  const sign = change > 0 ? '+' : change < 0 ? '−' : '';
  const abs = Math.abs(change);
  return `${sign}${abs.toFixed(decimals)}`;
}

export function formatSignedPercent(percent: number): string {
  if (!Number.isFinite(percent)) return '—';
  const sign = percent > 0 ? '+' : percent < 0 ? '−' : '';
  return `${sign}${Math.abs(percent).toFixed(2)}%`;
}

export function getTimezoneMeta(timezone: TimezoneId) {
  return (
    TIMEZONE_OPTIONS.find((tz) => tz.id === timezone) ?? TIMEZONE_OPTIONS[0]
  );
}

/**
 * Formats an epoch timestamp (ms) into an "As of ..." string in the user's selected IANA timezone.
 */
export function formatAsOfTimestamp(timestampMs: number, timezone: TimezoneId): string {
  if (!Number.isFinite(timestampMs) || timestampMs <= 0) {
    return `Awaiting live tick (${getTimezoneMeta(timezone).utcOffsetLabel})`;
  }
  try {
    const formatted = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(new Date(timestampMs));
    return `${formatted} (${getTimezoneMeta(timezone).utcOffsetLabel})`;
  } catch {
    return new Date(timestampMs).toISOString();
  }
}

export function formatShortTime(timestampMs: number, timezone: TimezoneId): string {
  if (!Number.isFinite(timestampMs) || timestampMs <= 0) return '—';
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(new Date(timestampMs));
  } catch {
    return new Date(timestampMs).toLocaleTimeString();
  }
}

function timeToDate(time: Time): Date {
  if (typeof time === 'number') {
    return new Date(time * 1000);
  }
  if (typeof time === 'string') {
    return new Date(`${time}T00:00:00Z`);
  }
  return new Date(Date.UTC(time.year, time.month - 1, time.day));
}

export function formatCrosshairTimeInTimezone(time: Time, timezone: TimezoneId): string {
  const date = timeToDate(time);
  if (Number.isNaN(date.getTime())) return '';
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(date);
  } catch {
    return date.toISOString();
  }
}

export function formatTickMarkInTimezone(
  time: Time,
  tickMarkType: TickMarkType,
  timezone: TimezoneId,
): string {
  const date = timeToDate(time);
  if (Number.isNaN(date.getTime())) return '';

  try {
    switch (tickMarkType) {
      case TickMarkType.Year:
        return new Intl.DateTimeFormat('en-US', {
          timeZone: timezone,
          year: 'numeric',
        }).format(date);
      case TickMarkType.Month:
        return new Intl.DateTimeFormat('en-US', {
          timeZone: timezone,
          month: 'short',
        }).format(date);
      case TickMarkType.DayOfMonth:
        return new Intl.DateTimeFormat('en-US', {
          timeZone: timezone,
          month: 'short',
          day: 'numeric',
        }).format(date);
      case TickMarkType.Time:
        return new Intl.DateTimeFormat('en-US', {
          timeZone: timezone,
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        }).format(date);
      case TickMarkType.TimeWithSeconds:
        return new Intl.DateTimeFormat('en-US', {
          timeZone: timezone,
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: false,
        }).format(date);
      default:
        return new Intl.DateTimeFormat('en-US', {
          timeZone: timezone,
          month: 'short',
          day: 'numeric',
        }).format(date);
    }
  } catch {
    return '';
  }
}

/**
 * Selects related peer symbols strictly from the 30 const.md symbols.
 */
export function getPeerSymbols(symbol: SymbolId, maxPeers = 6): SymbolId[] {
  const info = SYMBOL_MAP[symbol];
  const group = SYMBOL_GROUPS.find((g) => g.id === info.group);
  const peers: SymbolId[] = [];
  const seen = new Set<SymbolId>([symbol]);

  if (group) {
    for (const candidate of group.symbols) {
      if (!seen.has(candidate)) {
        seen.add(candidate);
        peers.push(candidate);
      }
    }
  }

  // Supplement smaller FX groups (like NZD or CAD-CHF) with shared base/quote currency pairs
  if (peers.length < maxPeers && info.assetClass === 'forex') {
    for (const candidate of SYMBOLS) {
      if (seen.has(candidate.id)) continue;
      if (
        candidate.baseCurrency === info.baseCurrency ||
        candidate.quoteCurrency === info.quoteCurrency ||
        candidate.baseCurrency === info.quoteCurrency ||
        candidate.quoteCurrency === info.baseCurrency
      ) {
        seen.add(candidate.id);
        peers.push(candidate.id);
        if (peers.length >= maxPeers) break;
      }
    }
  }

  return peers.slice(0, maxPeers);
}
