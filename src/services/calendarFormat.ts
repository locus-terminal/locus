// [W1-E | MT5 ekonomik takvim 2026-11-28] Saf biçimlendirme / süzme yardımcıları (panel + grafik tooltip).
// Saat dilimi uygulamanın saat dilimi ayarına uyar (varsayılan America/New_York, const.md).

import type { TimezoneId } from '../types/market.ts';
import {
  CALENDAR_IMPORTANCE_RANK,
  eventMatchesScope,
  type CalendarEvent,
  type CalendarImportance,
  type SymbolCalendarScope,
} from './calendarTypes.ts';
import type { CalendarPanelRange, CalendarSettings } from './calendarSettings.ts';

/** TradingView tonları: yüksek kırmızı, orta turuncu, düşük sarı, tatil/önemsiz gri. */
export const CALENDAR_IMPORTANCE_COLORS: Record<CalendarImportance, string> = {
  high: '#F23645',
  moderate: '#FF9800',
  low: '#F7C948',
  none: '#787B86',
};

export const CALENDAR_IMPORTANCE_LABELS: Record<CalendarImportance, string> = {
  high: 'Yüksek',
  moderate: 'Orta',
  low: 'Düşük',
  none: 'Tatil / bilgi',
};

const COUNTRY_NAMES: Record<string, string> = {
  US: 'ABD',
  EU: 'Euro Bölgesi',
  DE: 'Almanya',
  FR: 'Fransa',
  IT: 'İtalya',
  ES: 'İspanya',
  GB: 'Birleşik Krallık',
  JP: 'Japonya',
  AU: 'Avustralya',
  NZ: 'Yeni Zelanda',
  CA: 'Kanada',
  CH: 'İsviçre',
};

export function countryLabel(code: string): string {
  return COUNTRY_NAMES[code] ?? code;
}

// ---------------------------------------------------------------------------
// Değer biçimi (MQL5: değer zaten çarpan biriminde; THOUSANDS → "K" son eki)
// ---------------------------------------------------------------------------

const MULT_SUFFIX: Record<string, string> = {
  thousands: 'K',
  millions: 'M',
  billions: 'B',
  trillions: 'T',
};

export function formatCalendarValue(
  value: number | null,
  ev: Pick<CalendarEvent, 'unit' | 'multiplier' | 'digits'>
): string {
  if (value === null || !Number.isFinite(value)) return '—';
  const digits = Math.max(0, Math.min(6, ev.digits));
  let s = value.toFixed(digits);
  if (s === `-${(0).toFixed(digits)}`) s = s.slice(1);
  s += MULT_SUFFIX[ev.multiplier] ?? '';
  if (ev.unit === 'percent') s += '%';
  else if (ev.unit === 'usd') s = `$${s}`;
  else if (ev.unit === 'hour') s += ' sa';
  return s;
}

/** Gerçekleşen değerin beklentiye göre yönü (yeşil/kırmızı vurgusu için; impact yoksa sayısal). */
export function actualTone(ev: CalendarEvent): 'up' | 'down' | 'flat' | null {
  if (ev.actual === null) return null;
  if (ev.impact === 'positive') return 'up';
  if (ev.impact === 'negative') return 'down';
  const ref = ev.forecast ?? ev.previous;
  if (ref === null) return null;
  if (ev.actual > ref) return 'up';
  if (ev.actual < ref) return 'down';
  return 'flat';
}

// ---------------------------------------------------------------------------
// Saat dilimi yardımcıları (Intl; DOM yok)
// ---------------------------------------------------------------------------

const partsFmtCache = new Map<string, Intl.DateTimeFormat>();
function partsFmt(tz: TimezoneId): Intl.DateTimeFormat {
  let f = partsFmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    partsFmtCache.set(tz, f);
  }
  return f;
}

export interface TzParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}

export function tzParts(ms: number, tz: TimezoneId): TzParts {
  const out: Record<string, number> = {};
  for (const p of partsFmt(tz).formatToParts(new Date(ms))) {
    if (p.type !== 'literal') out[p.type] = Number(p.value);
  }
  return {
    year: out.year,
    month: out.month,
    day: out.day,
    hour: out.hour === 24 ? 0 : out.hour,
    minute: out.minute,
  };
}

const pad = (n: number) => String(n).padStart(2, '0');

/** 'YYYY-MM-DD' (uygulama saat diliminde). */
export function dayKeyOf(ms: number, tz: TimezoneId): string {
  const p = tzParts(ms, tz);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

export function eventDayKey(ev: CalendarEvent, tz: TimezoneId): string {
  return ev.allDay && ev.date ? ev.date : dayKeyOf(ev.time * 1000, tz);
}

export function addDays(dayKey: string, days: number): string {
  const [y, m, d] = dayKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

/** 0 = Pazar … 6 = Cumartesi. */
export function weekdayOf(dayKey: string): number {
  const [y, m, d] = dayKey.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/** Panel aralığı → [ilk gün, son gün] (dahil). "Bu hafta" = Pazartesi–Pazar. */
export function panelRangeDays(range: CalendarPanelRange, nowMs: number, tz: TimezoneId): [string, string] {
  const today = dayKeyOf(nowMs, tz);
  if (range === 'today') return [today, today];
  if (range === 'tomorrow') {
    const t = addDays(today, 1);
    return [t, t];
  }
  const monday = addDays(today, -((weekdayOf(today) + 6) % 7));
  return [monday, addDays(monday, 6)];
}

export function formatEventTime(ev: CalendarEvent, tz: TimezoneId): string {
  if (ev.allDay) return 'Tüm gün';
  const p = tzParts(ev.time * 1000, tz);
  const hm = `${pad(p.hour)}:${pad(p.minute)}`;
  return ev.tentative ? `~${hm}` : hm;
}

const TR_MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
const TR_DAYS = ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'];

export function formatDayHeader(dayKey: string, todayKey: string): string {
  const [, m, d] = dayKey.split('-').map(Number);
  const base = `${TR_DAYS[weekdayOf(dayKey)]}, ${d} ${TR_MONTHS[m - 1]}`;
  if (dayKey === todayKey) return `Bugün · ${base}`;
  if (dayKey === addDays(todayKey, 1)) return `Yarın · ${base}`;
  if (dayKey === addDays(todayKey, -1)) return `Dün · ${base}`;
  return base;
}

/** Tooltip: "Cuma 28 Kas 08:30 (New York)". */
export function formatEventDateTime(ev: CalendarEvent, tz: TimezoneId): string {
  const key = eventDayKey(ev, tz);
  const [, m, d] = key.split('-').map(Number);
  const day = `${TR_DAYS[weekdayOf(key)]} ${d} ${TR_MONTHS[m - 1].slice(0, 3)}`;
  return `${day} ${formatEventTime(ev, tz)}`;
}

export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(total / 86_400);
  const h = Math.floor((total % 86_400) / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (d > 0) return `${d} g ${h} sa`;
  if (h > 0) return `${h} sa ${pad(m)} dk`;
  if (m > 0) return `${m} dk ${pad(s)} sn`;
  return `${s} sn`;
}

// ---------------------------------------------------------------------------
// Süzme
// ---------------------------------------------------------------------------

export function isEventPast(ev: CalendarEvent, nowMs: number, tz: TimezoneId): boolean {
  if (ev.allDay) return eventDayKey(ev, tz) < dayKeyOf(nowMs, tz);
  return ev.time * 1000 <= nowMs;
}

export interface PanelFilterInput {
  settings: Pick<CalendarSettings, 'panelRange' | 'panelImportances' | 'panelCurrencies' | 'panelSymbolOnly'>;
  scope: SymbolCalendarScope | null;
  nowMs: number;
  tz: TimezoneId;
}

export function filterPanelEvents(events: readonly CalendarEvent[], input: PanelFilterInput): CalendarEvent[] {
  const { settings, scope, nowMs, tz } = input;
  const [first, last] = panelRangeDays(settings.panelRange, nowMs, tz);
  const imps = new Set<string>(settings.panelImportances);
  const curs = settings.panelCurrencies.length > 0 ? new Set(settings.panelCurrencies) : null;
  return events.filter((ev) => {
    const key = eventDayKey(ev, tz);
    if (key < first || key > last) return false;
    // Tatiller (önem 'none') en az bir düzey seçiliyse gösterilir (TradingView'de de listede kalır).
    if (ev.importance === 'none' ? imps.size === 0 : !imps.has(ev.importance)) return false;
    if (curs && !curs.has(ev.currency)) return false;
    if (settings.panelSymbolOnly && scope && !eventMatchesScope(ev, scope)) return false;
    return true;
  });
}

export function groupByDay(events: readonly CalendarEvent[], tz: TimezoneId): Array<{ day: string; events: CalendarEvent[] }> {
  const out: Array<{ day: string; events: CalendarEvent[] }> = [];
  for (const ev of events) {
    const day = eventDayKey(ev, tz);
    const last = out[out.length - 1];
    if (last && last.day === day) last.events.push(ev);
    else out.push({ day, events: [ev] });
  }
  return out;
}

/** Sıradaki (saati belli) olay; aynı dakikadaki diğerleri de döner. */
export function nextUpcoming(events: readonly CalendarEvent[], nowMs: number): CalendarEvent[] {
  let first: CalendarEvent | null = null;
  for (const ev of events) {
    if (ev.allDay || ev.time * 1000 <= nowMs) continue;
    if (!first || ev.time < first.time) first = ev;
  }
  if (!first) return [];
  const t = first.time;
  return events
    .filter((e) => !e.allDay && e.time === t)
    .sort((a, b) => CALENDAR_IMPORTANCE_RANK[b.importance] - CALENDAR_IMPORTANCE_RANK[a.importance]);
}
