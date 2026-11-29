// [W1-E | MT5 ekonomik takvim 2026-11-28] Takvim ayarları (localStorage `tv_calendar_settings_v1`):
// grafikte olay işaretleri aç/kapa + minimum önem (tüm bölmelere anında yansır), panel filtreleri.

import { useSyncExternalStore } from 'react';
import {
  CALENDAR_CURRENCIES,
  type CalendarImportance,
} from './calendarTypes.ts';
import { appStorage } from './persist.ts';

export type CalendarPanelRange = 'today' | 'tomorrow' | 'week';

export interface CalendarSettings {
  /** Grafikte ekonomik olay işaretleri (TradingView "Ekonomik olaylar"). */
  chartMarkers: boolean;
  chartMinImportance: Exclude<CalendarImportance, 'none'>;
  panelRange: CalendarPanelRange;
  /** Panelde gösterilecek önem düzeyleri (TradingView: önem filtresi). */
  panelImportances: Array<Exclude<CalendarImportance, 'none'>>;
  /** Boş = tümü. */
  panelCurrencies: string[];
  /** Yalnız seçili sembolün para birimleri / ülkesi. */
  panelSymbolOnly: boolean;
}

export const CALENDAR_SETTINGS_KEY = 'tv_calendar_settings_v1';

export const DEFAULT_CALENDAR_SETTINGS: CalendarSettings = Object.freeze({
  chartMarkers: true,
  chartMinImportance: 'moderate',
  panelRange: 'today',
  panelImportances: ['low', 'moderate', 'high'],
  panelCurrencies: [],
  panelSymbolOnly: false,
}) as CalendarSettings;

const IMP = new Set(['low', 'moderate', 'high']);
const RANGES = new Set(['today', 'tomorrow', 'week']);
const CURS = new Set<string>(CALENDAR_CURRENCIES);

export function normalizeCalendarSettings(raw: unknown): CalendarSettings {
  const d = DEFAULT_CALENDAR_SETTINGS;
  if (!raw || typeof raw !== 'object') return { ...d, panelImportances: [...d.panelImportances], panelCurrencies: [] };
  const r = raw as Record<string, unknown>;
  const imps = Array.isArray(r.panelImportances)
    ? (r.panelImportances.filter((x) => typeof x === 'string' && IMP.has(x)) as CalendarSettings['panelImportances'])
    : [...d.panelImportances];
  return {
    chartMarkers: typeof r.chartMarkers === 'boolean' ? r.chartMarkers : d.chartMarkers,
    chartMinImportance:
      typeof r.chartMinImportance === 'string' && IMP.has(r.chartMinImportance)
        ? (r.chartMinImportance as CalendarSettings['chartMinImportance'])
        : d.chartMinImportance,
    panelRange:
      typeof r.panelRange === 'string' && RANGES.has(r.panelRange)
        ? (r.panelRange as CalendarPanelRange)
        : d.panelRange,
    panelImportances: Array.from(new Set(imps)),
    panelCurrencies: Array.isArray(r.panelCurrencies)
      ? Array.from(new Set(r.panelCurrencies.filter((x): x is string => typeof x === 'string' && CURS.has(x))))
      : [],
    panelSymbolOnly: r.panelSymbolOnly === true,
  };
}

function load(): CalendarSettings {
  try {
    const raw = appStorage.getItem(CALENDAR_SETTINGS_KEY);
    return normalizeCalendarSettings(raw ? JSON.parse(raw) : null);
  } catch {
    return normalizeCalendarSettings(null);
  }
}

let current: CalendarSettings | null = null;
const listeners = new Set<() => void>();

export function getCalendarSettings(): CalendarSettings {
  if (!current) current = load();
  return current;
}

export function updateCalendarSettings(patch: Partial<CalendarSettings>): void {
  current = normalizeCalendarSettings({ ...getCalendarSettings(), ...patch });
  try {
    appStorage.setItem(CALENDAR_SETTINGS_KEY, JSON.stringify(current));
  } catch {
    // depolama kapalı: oturum içinde yine çalışır
  }
  listeners.forEach((l) => l());
}

export function subscribeCalendarSettings(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

// Başka sekmede değişirse uygula.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key !== CALENDAR_SETTINGS_KEY) return;
    current = load();
    listeners.forEach((l) => l());
  });
}

export function useCalendarSettings(): CalendarSettings {
  return useSyncExternalStore(subscribeCalendarSettings, getCalendarSettings, getCalendarSettings);
}
