// [W1-E | MT5 ekonomik takvim 2026-11-28] Ortak tel (wire) türleri + saf yardımcılar.
// Kaynak: kullanıcının kendi MT5 terminalindeki MetaQuotes ekonomik takvimi (scripts/mql5/TVCalendarExport.mq5
// → scripts/mt5_bridge.py `/calendar` → server `/api/calendar` + WS `{type:'calendar'}`). ForexFactory vb. üçüncü
// taraf içerik KULLANILMAZ (ToS). Server (server/calendar.ts) ve istemci aynı şekli içe aktarır; DOM yok.

import type { SymbolId } from '../types/market.ts';

export type CalendarImportance = 'none' | 'low' | 'moderate' | 'high';

export const CALENDAR_IMPORTANCE_RANK: Record<CalendarImportance, number> = {
  none: 0,
  low: 1,
  moderate: 2,
  high: 3,
};

/** 30 sembolün para birimleri (const.md). Endeks ülkeleri (US/GB/DE/EU) bu para birimlerine düşer. */
export const CALENDAR_CURRENCIES = ['USD', 'EUR', 'GBP', 'JPY', 'AUD', 'NZD', 'CAD', 'CHF'] as const;
export type CalendarCurrency = (typeof CALENDAR_CURRENCIES)[number];

export interface CalendarEvent {
  /** MqlCalendarValue.id (değer/yayın kimliği; tekil). */
  id: number;
  eventId: number | null;
  /** UTC saniye. Tüm gün olaylarında takvim tarihinin 12:00 UTC'si. */
  time: number;
  allDay: boolean;
  tentative: boolean;
  /** Yalnız tüm gün olaylarında: 'YYYY-MM-DD' (sunucu takvim tarihi). */
  date?: string;
  /** ISO 3166 alpha-2 (EU = Euro Bölgesi). */
  country: string;
  currency: string;
  name: string;
  code: string;
  importance: CalendarImportance;
  /** 'indicator' | 'event' | 'holiday' */
  type: string;
  /** MQL5 ENUM_CALENDAR_EVENT_UNIT (önek temizlenmiş, küçük harf): percent, job, currency, usd … */
  unit: string;
  /** none | thousands | millions | billions | trillions */
  multiplier: string;
  digits: number;
  impact: string;
  actual: number | null;
  forecast: number | null;
  previous: number | null;
  /** Önceki değerin revize hali (varsa). */
  revised: number | null;
}

export type CalendarStatus =
  | 'ok'
  | 'stale'
  | 'not-running'
  | 'compile-failed'
  | 'terminal-not-connected'
  | 'bridge-unreachable'
  | 'provider-disabled'
  | 'error';

export interface CalendarSetupInfo {
  autoInstall?: boolean;
  installedPath?: string | null;
  compiled?: boolean | null;
  compileError?: string | null;
  installError?: string | null;
  steps: string[];
}

export interface CalendarSnapshot {
  available: boolean;
  status: CalendarStatus;
  reason: string | null;
  stale: boolean;
  /** Dışa aktarıcının dosyayı yazdığı an (ms). */
  generatedAt: number | null;
  /** Sunucunun bu anlık görüntüyü oluşturduğu an (ms). */
  updatedAt: number;
  from: number;
  to: number;
  events: CalendarEvent[];
  setup: CalendarSetupInfo | null;
}

export interface CalendarWsMessage {
  type: 'calendar';
  data: CalendarSnapshot;
}

export const EMPTY_CALENDAR_SNAPSHOT: CalendarSnapshot = Object.freeze({
  available: false,
  status: 'error',
  reason: null,
  stale: false,
  generatedAt: null,
  updatedAt: 0,
  from: 0,
  to: 0,
  events: [],
  setup: null,
}) as CalendarSnapshot;

const IMPORTANCES = new Set<CalendarImportance>(['none', 'low', 'moderate', 'high']);
const STATUSES = new Set<CalendarStatus>([
  'ok',
  'stale',
  'not-running',
  'compile-failed',
  'terminal-not-connected',
  'bridge-unreachable',
  'provider-disabled',
  'error',
]);

function str(v: unknown, max: number): string {
  return typeof v === 'string' ? v.slice(0, max) : '';
}
function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/** Tek olayı doğrula/temizle (köprü veya ağdan gelen bilinmeyen veri). Geçersizse null. */
export function sanitizeCalendarEvent(raw: unknown): CalendarEvent | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const id = num(r.id);
  const time = num(r.time);
  if (id === null || time === null) return null;
  const importance = IMPORTANCES.has(r.importance as CalendarImportance)
    ? (r.importance as CalendarImportance)
    : 'none';
  const digits = num(r.digits);
  const date = typeof r.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.date) ? r.date : undefined;
  return {
    id,
    eventId: num(r.eventId),
    time: Math.floor(time),
    allDay: r.allDay === true,
    tentative: r.tentative === true,
    ...(date ? { date } : {}),
    country: str(r.country, 3).toUpperCase(),
    currency: str(r.currency, 3).toUpperCase(),
    name: str(r.name, 200),
    code: str(r.code, 120),
    importance,
    type: str(r.type, 20) || 'indicator',
    unit: str(r.unit, 20) || 'none',
    multiplier: str(r.multiplier, 20) || 'none',
    digits: digits !== null && digits >= 0 && digits <= 8 ? Math.floor(digits) : 2,
    impact: str(r.impact, 20) || 'na',
    actual: num(r.actual),
    forecast: num(r.forecast),
    previous: num(r.previous),
    revised: num(r.revised),
  };
}

/** Anlık görüntüyü doğrula (bilinmeyen alanlar atılır, olaylar zamana göre sıralanır). */
export function sanitizeCalendarSnapshot(raw: unknown): CalendarSnapshot | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.available !== 'boolean' || !Array.isArray(r.events)) return null;
  const events: CalendarEvent[] = [];
  for (const e of r.events) {
    const ev = sanitizeCalendarEvent(e);
    if (ev) events.push(ev);
  }
  events.sort((a, b) => a.time - b.time || a.id - b.id);
  let setup: CalendarSetupInfo | null = null;
  if (r.setup && typeof r.setup === 'object') {
    const s = r.setup as Record<string, unknown>;
    setup = {
      autoInstall: s.autoInstall === true,
      installedPath: typeof s.installedPath === 'string' ? s.installedPath : null,
      compiled: typeof s.compiled === 'boolean' ? s.compiled : null,
      compileError: typeof s.compileError === 'string' ? s.compileError.slice(0, 300) : null,
      installError: typeof s.installError === 'string' ? s.installError.slice(0, 300) : null,
      steps: Array.isArray(s.steps) ? s.steps.filter((x): x is string => typeof x === 'string').slice(0, 8) : [],
    };
  }
  return {
    available: r.available,
    status: STATUSES.has(r.status as CalendarStatus) ? (r.status as CalendarStatus) : 'error',
    reason: typeof r.reason === 'string' ? r.reason.slice(0, 300) : null,
    stale: r.stale === true,
    generatedAt: num(r.generatedAt),
    updatedAt: num(r.updatedAt) ?? 0,
    from: num(r.from) ?? 0,
    to: num(r.to) ?? 0,
    events,
    setup,
  };
}

/** Sunucu tarafı içerik özeti (değişiklik algılama; generatedAt/updatedAt hariç). */
export function calendarContentKey(snap: Omit<CalendarSnapshot, 'updatedAt' | 'generatedAt'>): string {
  const parts: string[] = [snap.available ? '1' : '0', snap.status, snap.stale ? '1' : '0', snap.reason ?? ''];
  for (const e of snap.events) {
    parts.push(`${e.id}:${e.time}:${e.actual}:${e.forecast}:${e.previous}:${e.revised}:${e.importance}`);
  }
  if (snap.setup) parts.push(`${snap.setup.compiled}|${snap.setup.compileError ?? ''}`);
  return parts.join('|');
}

// ---------------------------------------------------------------------------
// Sembol → para birimi / ülke eşlemesi
// ---------------------------------------------------------------------------

export interface SymbolCalendarScope {
  currencies: string[];
  countries: string[];
}

/**
 * FX: iki para birimi (ör. EURUSD → EUR + USD). Endeksler: ülkesi (UK100 → GB, NQ1!/ES1!/YM1! → US,
 * GER40 → DE + EU; ECB kararları DAX için birincil olay olduğundan Euro Bölgesi de dahil).
 */
export function symbolCalendarScope(symbol: SymbolId): SymbolCalendarScope {
  switch (symbol) {
    case 'UK100':
      return { currencies: [], countries: ['GB'] };
    case 'GER40':
      return { currencies: [], countries: ['DE', 'EU'] };
    case 'NQ1!':
    case 'ES1!':
    case 'YM1!':
      return { currencies: [], countries: ['US'] };
    default: {
      const s = String(symbol);
      if (/^[A-Z]{6}$/.test(s)) return { currencies: [s.slice(0, 3), s.slice(3, 6)], countries: [] };
      return { currencies: [], countries: [] };
    }
  }
}

export function eventMatchesScope(ev: CalendarEvent, scope: SymbolCalendarScope): boolean {
  if (scope.currencies.length > 0 && scope.currencies.includes(ev.currency)) return true;
  if (scope.countries.length > 0 && scope.countries.includes(ev.country)) return true;
  return false;
}

export function meetsImportance(ev: CalendarEvent, min: CalendarImportance): boolean {
  return CALENDAR_IMPORTANCE_RANK[ev.importance] >= CALENDAR_IMPORTANCE_RANK[min];
}
