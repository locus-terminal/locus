// [W1-D | IPDA] Saf hesap: IPDA 20/40/60 veri aralıkları (günlük — ya da ayardan haftalık — barlarla,
// grafik TF'sinden bağımsız). Referans: w1/ipda_ref.pine (ta.highest/lowest + time[lookback-1]) ve
// kullanıcının hedef görseli w1/ipda_target.png:
//   • Üç bitişik bölüm: [60 → 40 gün önce] = IPDA60 (son 60 günün H/L), [40 → 20] = IPDA40 (son 40 gün),
//     [20 → son tamamlanan gün] = IPDA20 (son 20 gün). Her bölüm orta noktada (EQ) premium/discount'a bölünür.
//   • Hedef görselde içinde bulunulan (son) gün kutuların DIŞINDA kalır ve aralıklar ona göre hesaplanır;
//     yani pencere son barın bir öncesinde (E = L − 1) biter. Gün sayımı işlem günüdür (D barları).

import type { CandleBar } from '../types/market.ts';

export const IPDA_LENGTHS = [20, 40, 60] as const;
export type IpdaLength = (typeof IPDA_LENGTHS)[number];

export interface IpdaSegment {
  length: IpdaLength;
  /** Bölümün ilk ve son barı (HTF bar dizini). */
  leftIndex: number;
  rightIndex: number;
  leftTime: number;
  rightTime: number;
  high: number;
  low: number;
  eq: number;
}

export interface IpdaResult {
  /** IPDA60, IPDA40, IPDA20 sırasıyla (soldan sağa); yetersiz veri olanlar yok. */
  segments: IpdaSegment[];
  /** Pencerenin bittiği bar (son tamamlanan bar) dizini. */
  endIndex: number;
  /** Güncel (son) bar zamanı. */
  currentTime: number | null;
}

/**
 * @param bars HTF barları (artan zaman). Son bar içinde bulunulan gündür (canlı olabilir).
 */
export function computeIpda(bars: readonly CandleBar[]): IpdaResult {
  const L = bars.length - 1;
  const E = L - 1;
  const out: IpdaSegment[] = [];
  if (E < 0) return { segments: out, endIndex: E, currentTime: L >= 0 ? bars[L].time : null };
  // Bölüm sınırları: IPDA60 [E-59, E-39], IPDA40 [E-39, E-19], IPDA20 [E-19, E].
  const bounds: Array<[IpdaLength, number, number]> = [
    [60, E - 59, E - 39],
    [40, E - 39, E - 19],
    [20, E - 19, E],
  ];
  for (const [len, left, right] of bounds) {
    const from = E - len + 1;
    if (from < 0) continue;
    let hi = -Infinity;
    let lo = Infinity;
    for (let i = from; i <= E; i++) {
      if (bars[i].high > hi) hi = bars[i].high;
      if (bars[i].low < lo) lo = bars[i].low;
    }
    out.push({
      length: len,
      leftIndex: left,
      rightIndex: right,
      leftTime: bars[left].time,
      rightTime: bars[right].time,
      high: hi,
      low: lo,
      eq: (hi + lo) / 2,
    });
  }
  return { segments: out, endIndex: E, currentTime: bars[L].time };
}
