import type { OverviewRange, QuoteTick, SymbolId, Timeframe } from '../src/types/market.ts';

export type QuoteUpdateListener = (ticks: QuoteTick[]) => void;

export interface LiveBarEvent {
  symbol: SymbolId;
  baseResolution: string;
  bar: {
    time: number;
    open: number;
    high: number;
    low: number;
    close: number;
    volume?: number;
  };
}

export type BarUpdateListener = (event: LiveBarEvent) => void;

export interface CandleRequestOptions {
  symbol: SymbolId;
  timeframe: Timeframe;
  range?: OverviewRange;
  limit?: number;
}
