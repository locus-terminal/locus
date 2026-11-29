// Shared chart geometry helpers: weekend-aware future time, canvas dash patterns, series → candles.

import { nyOffsetMs } from '../../indicators/nyTime.ts';
import type { CandleBar } from '../../types/market.ts';

export type LineStyleName = 'solid' | 'dashed' | 'dotted';

const WEEK_SEC = 7 * 86_400;
/** NY saatiyle Cuma 17:00 → Pazar 17:00 (FX/CFD hafta sonu kapanışı). */
function weekendClosures(fromSec: number, toSec: number): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  // fromSec'in NY yerel haftasının Cuma 17:00'ını bul, bir hafta geriden başla.
  const localMs = fromSec * 1000 + nyOffsetMs(fromSec * 1000);
  const local = new Date(localMs);
  const dow = local.getUTCDay();
  const daysToFri = (5 - dow + 7) % 7;
  let friLocalMs = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + daysToFri - 7, 17);
  for (let guard = 0; guard < 520; guard++) {
    const startUtc = Math.floor((friLocalMs - nyOffsetMs(friLocalMs + 5 * 3_600_000)) / 1000);
    const sunLocalMs = friLocalMs + 2 * 86_400_000;
    const endUtc = Math.floor((sunLocalMs - nyOffsetMs(sunLocalMs)) / 1000);
    if (startUtc > toSec) break;
    if (endUtc > fromSec) out.push([startUtc, endUtc]);
    friLocalMs += WEEK_SEC * 1000;
  }
  return out;
}

/**
 * Gelecek boşlukta bir zamanı (ör. Cuma → Pazartesi gece yarısı) bar akışına göre konumlamak için,
 * `fromSec`→`toSec` arasındaki hafta sonu kapanışını çıkarır. TradingView'in gelecek zaman ekseni de
 * seans dışı saatleri atlar; aksi halde Pazartesi çizgisi ~48 saatlik boş bar kadar sağa kayardı.
 */
export function skipWeekendForward(fromSec: number, toSec: number): number {
  if (!(toSec > fromSec)) return toSec;
  let closed = 0;
  for (const [s, e] of weekendClosures(fromSec, toSec)) {
    const a = Math.max(s, fromSec);
    const b = Math.min(e, toSec);
    if (b > a) closed += b - a;
  }
  return toSec - closed;
}

/** Canvas dash deseni (genişliğe göre ölçekli; TradingView/Pine görünümüne yakın). */
export function lineDash(style: LineStyleName, width: number): number[] {
  const w = Math.max(1, width);
  if (style === 'dotted') return [w, Math.max(2, w * 1.5)];
  if (style === 'dashed') return [Math.max(4, w * 4), Math.max(3, w * 3)];
  return [];
}

/** Grafik serisi verisinden mum barları (whitespace öğeleri atlanır). */
export function candlesFromSeriesData(data: readonly unknown[]): CandleBar[] {
  const out: CandleBar[] = [];
  for (const raw of data) {
    const d = raw as { time?: unknown; open?: unknown; high?: unknown; low?: unknown; close?: unknown };
    if (typeof d.time !== 'number' || typeof d.open !== 'number') continue;
    out.push({
      time: d.time,
      open: d.open,
      high: d.high as number,
      low: d.low as number,
      close: d.close as number,
    });
  }
  return out;
}
