// [BACKTEST | 2026-11-29] Seans için mum verisi: geçmiş (başlangıca kadar) ve gelecek tamponu.
import { TIMEFRAME_SECONDS } from '../constants/symbols.ts';
import type { CandleBar, SymbolId, Timeframe } from '../types/market.ts';

async function fetchBefore(symbol: SymbolId, tf: Timeframe, to: number, count: number): Promise<CandleBar[]> {
  const q = new URLSearchParams({ symbol, timeframe: tf, to: String(Math.floor(to)), count: String(count) });
  const res = await fetch(`/api/backtest/candles?${q.toString()}`);
  if (!res.ok) {
    let msg = `Veri alınamadı (${res.status})`;
    try {
      const j = (await res.json()) as { error?: string };
      if (j.error) msg = j.error;
    } catch {
      /* yok */
    }
    throw new Error(msg);
  }
  const j = (await res.json()) as { bars?: CandleBar[] };
  const bars = Array.isArray(j.bars) ? j.bars : [];
  return bars
    .filter((b) => Number.isFinite(b.time) && Number.isFinite(b.open) && Number.isFinite(b.close))
    .sort((a, b) => a.time - b.time);
}

/** `now` anına kadar KAPANMIŞ son `count` mum (bar.time + tf <= now). */
export async function loadHistory(symbol: SymbolId, tf: Timeframe, now: number, count = 1500): Promise<CandleBar[]> {
  const sec = TIMEFRAME_SECONDS[tf];
  const bars = await fetchBefore(symbol, tf, now, count);
  return bars.filter((b) => b.time + sec <= now);
}

/** `from` anından sonra açılan mumlar (bar.time >= from), en fazla ~4000 mum ileriye. */
export async function loadFuture(symbol: SymbolId, tf: Timeframe, from: number): Promise<CandleBar[]> {
  const sec = TIMEFRAME_SECONDS[tf];
  const nowSec = Math.floor(Date.now() / 1000);
  // Hafta sonu/tatil boşlukları yüzünden aralık geniş tutulur; köprü `to`dan geriye en çok 5000 verir.
  const to = Math.min(nowSec, from + sec * 4000);
  if (to <= from) return [];
  const bars = await fetchBefore(symbol, tf, to, 5000);
  // Köprü, istenen tarihte veri yoksa DAHA YENİ mumlar döndürebilir: aralık dışını at (geleceği gösterme).
  return bars.filter((b) => b.time >= from && b.time <= to);
}

/**
 * [ölçüm 2026-11-29, FOREX.com MT5] Zaman dilimine göre geçmişin yaklaşık başlangıcı. Daha eskisi istenirse
 * köprü boş/yeni veri döner. Terminal zamanla daha fazla indirebilir; bu yalnız uyarı içindir.
 */
export const APPROX_DATA_START: Partial<Record<Timeframe, string>> = {
  '1m': 'Ağustos 2026',
  '5m': 'Temmuz 2025',
  '15m': 'Kasım 2022',
  '30m': '2019 civarı (ölçülmedi)',
  '1h': '2012',
  '4h': '2012',
  D: '2012',
};

export function barEnd(bar: CandleBar, tf: Timeframe): number {
  return bar.time + TIMEFRAME_SECONDS[tf];
}
