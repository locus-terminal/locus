// [W1-D | Session Boxes] Saf hesap motoru — kullanıcının Pine v6 "Session Boxes … Genesis [Clean]"
// göstergesinin (RTH / VWAP / NDOG / NWOG çıkarılmış) bar-bar karşılığı. DOM yok; birim testli.
//
// Pine semantiği:
//   • NYMO: `is_midnight = hour(time, NY) == 0 and minute(time, NY) == 0` (bar açılışı tam 00:00 NY).
//     Dikey çizgi: son `mid_count`; açılış fiyatı (yatay) çizgisi: her zaman son 3, x2 = bir sonraki
//     gece yarısı barı (o bar dahil — Pine set_x2 yeni çizgiden önce çalışır) ya da son bar.
//   • Session 1–7: `in_sess and not in_sess[1]` yeni kutu; seans içindeyken H/L ve sağ kenar güncellenir.
//     Her seans türü için son `global_sess_count` kutu tutulur. STDV: p = min + lvl × (max − min).
//   • Daily / Weekly Genesis: `timeframe.change("D"/"W")` → önceki işlem gününün/haftasının H/L'si ile
//     0 / 0.25 / 0.5 / 0.75 / 1 seviyeleri; çizgiler yeni günün ilk barından sağa uzar, etiketler son barda.
//     Gün = FOREX.com işlem günü (17:00 NY), bkz. tradingCalendar.ts.

import type { CandleBar } from '../types/market.ts';
import { inSession, nyMinuteOfDay, tradingDayKey, tradingWeekKey } from './tradingCalendar.ts';

/** Pine `stdv_levels` (oturum kutuları için sabit liste). */
export const SESSION_STDV_LEVELS: readonly number[] = [
  -5.0, -4.5, -4.0, -3.5, -3.0, -2.5, -2.0, -1.5, -1.0, -0.5, 1.5, 2.0, 2.5, 3.0, 3.5, 4.0, 4.5, 5.0,
];

/** Pine `lvl_col`: |lvl| > 3 → +25 şeffaflık, > 2 → +12 (en fazla 95). Girdi/çıktı opaklık 0..1. */
export function stdvLevelAlpha(baseAlpha: number, lvl: number): number {
  const a = Math.abs(lvl);
  const extra = a > 3 ? 25 : a > 2 ? 12 : 0;
  const transp = Math.min(95, (1 - baseAlpha) * 100 + extra);
  return Math.max(0, 1 - transp / 100);
}

export interface SessionBoxesParams {
  /** Seans aralıkları (dk); kapalı seans = null. Dizin = Session 1..7 − 1. */
  sessionRanges: ReadonlyArray<[number, number] | null>;
  sessionCount: number;
  midCount: number;
  dailyCount: number;
  weeklyCount: number;
}

export interface SessionBox {
  sessionIndex: number;
  startTime: number;
  /** Seanstaki son barın zamanı (Pine box.set_right(bar_index)). */
  endTime: number;
  high: number;
  low: number;
}

export interface MidnightMark {
  time: number;
  open: number;
  /** Açılış çizgisinin bittiği bar (sonraki gece yarısı barı ya da son bar). */
  endTime: number;
}

export interface GenesisLevels {
  /** Yeni günün/haftanın ilk barı (çizgi başlangıcı). */
  startTime: number;
  high: number;
  low: number;
}

export interface SessionBoxesResult {
  sessions: SessionBox[];
  /** Son max(midCount, 3) gece yarısı, eskiden yeniye. */
  midnights: MidnightMark[];
  daily: GenesisLevels[];
  weekly: GenesisLevels[];
  lastBarTime: number | null;
}

export function computeSessionBoxes(bars: readonly CandleBar[], params: SessionBoxesParams): SessionBoxesResult {
  const n = bars.length;
  const sessCount = Math.max(1, params.sessionCount);
  const ranges = params.sessionRanges;
  const perSession: SessionBox[][] = ranges.map(() => []);
  const prevIn: boolean[] = ranges.map(() => false);
  const current: Array<SessionBox | null> = ranges.map(() => null);

  const midKeep = Math.max(params.midCount, 3);
  const midnights: MidnightMark[] = [];
  const daily: GenesisLevels[] = [];
  const weekly: GenesisLevels[] = [];

  let prevDay: number | null = null;
  let prevWeek: number | null = null;
  let dCurH = NaN;
  let dCurL = NaN;
  let wCurH = NaN;
  let wCurL = NaN;

  for (let i = 0; i < n; i++) {
    const bar = bars[i];
    const mod = nyMinuteOfDay(bar.time);

    // --- 00:00 (NYMO) — önce son açılış çizgisini bu bara uzat, sonra yenisini ekle.
    if (midnights.length > 0) midnights[midnights.length - 1].endTime = bar.time;
    if (mod === 0) {
      midnights.push({ time: bar.time, open: bar.open, endTime: bar.time });
      if (midnights.length > midKeep) midnights.shift();
    }

    // --- Session 1–7
    for (let s = 0; s < ranges.length; s++) {
      const r = ranges[s];
      if (!r) continue;
      const inS = inSession(mod, r);
      if (inS && !prevIn[s]) {
        const box: SessionBox = { sessionIndex: s, startTime: bar.time, endTime: bar.time, high: bar.high, low: bar.low };
        current[s] = box;
        perSession[s].push(box);
        if (perSession[s].length > sessCount) perSession[s].shift();
      } else if (inS && prevIn[s] && current[s]) {
        const box = current[s]!;
        if (bar.high > box.high) box.high = bar.high;
        if (bar.low < box.low) box.low = bar.low;
        box.endTime = bar.time;
      }
      prevIn[s] = inS;
    }

    // --- Genesis (Pine: isNewDayGen or na(d_cur_h))
    const day = tradingDayKey(bar.time);
    const week = tradingWeekKey(day);
    const newDay = prevDay !== null && day !== prevDay;
    const newWeek = prevWeek !== null && week !== prevWeek;
    prevDay = day;
    prevWeek = week;

    if (newDay || Number.isNaN(dCurH)) {
      const ph = dCurH;
      const pl = dCurL;
      dCurH = bar.high;
      dCurL = bar.low;
      if (!Number.isNaN(ph) && !Number.isNaN(pl)) {
        daily.push({ startTime: bar.time, high: ph, low: pl });
        if (daily.length > params.dailyCount) daily.shift();
      }
    } else {
      if (bar.high > dCurH) dCurH = bar.high;
      if (bar.low < dCurL) dCurL = bar.low;
    }

    if (newWeek || Number.isNaN(wCurH)) {
      const ph = wCurH;
      const pl = wCurL;
      wCurH = bar.high;
      wCurL = bar.low;
      if (!Number.isNaN(ph) && !Number.isNaN(pl)) {
        weekly.push({ startTime: bar.time, high: ph, low: pl });
        if (weekly.length > params.weeklyCount) weekly.shift();
      }
    } else {
      if (bar.high > wCurH) wCurH = bar.high;
      if (bar.low < wCurL) wCurL = bar.low;
    }
  }

  const sessions: SessionBox[] = [];
  for (const list of perSession) sessions.push(...list.map((b) => ({ ...b })));
  return {
    sessions,
    midnights: midnights.map((m) => ({ ...m })),
    daily,
    weekly,
    lastBarTime: n ? bars[n - 1].time : null,
  };
}

/** Genesis seviye fiyatları (Pine p0/p25/p50/p75/p1). */
export function genesisPrices(g: GenesisLevels): { p0: number; p25: number; p50: number; p75: number; p1: number } {
  const r = g.high - g.low;
  return { p0: g.low, p25: g.low + r * 0.25, p50: g.low + r * 0.5, p75: g.low + r * 0.75, p1: g.high };
}
