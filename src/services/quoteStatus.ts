import type { QuoteTick } from '../types/market.ts';

/**
 * [MT5 | yasal veri kaynağı 2026-11-27] "10m D" (10 dakika gecikmeli) etiketi eskiden NQ1!/ES1!/YM1!
 * için sembolün statik `gapless=false` bilgisinden çıkarılıyordu (TradingView'deki CME vadeli akışı).
 * FOREX.com MT5 kaynağında bu semboller gerçek zamanlı endeks CFD'leridir; etiket yalnız gerçekten
 * gecikmeli kaynakta gösterilir. Eski TradingView modunda (source ≠ forexcom-mt5) davranış aynı kalır.
 */
export const MT5_QUOTE_SOURCE = 'forexcom-mt5';

export function isQuoteDelayed(
  info: { gapless: boolean },
  quote: Pick<QuoteTick, 'delayed' | 'source'> | null | undefined
): boolean {
  if (quote?.delayed === true) return true;
  if (quote?.source === MT5_QUOTE_SOURCE) return false;
  return !info.gapless;
}
