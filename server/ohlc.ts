import { TIMEFRAME_SECONDS } from '../src/constants/symbols.ts';
import type { CandleBar, OverviewRange, Timeframe } from '../src/types/market.ts';

export type AggregationBucket =
  | { kind: 'seconds'; seconds: number }
  | { kind: 'calendar'; unit: 'W' | 'M' | '3M' | '6M' | '12M' };

// Live-series warm-up plan: aggregated timeframes (2m/4m/10m) are derived locally from a native base
// series (1m/5m) so that one base fetch serves several timeframes.
export interface BaseResolutionPlan {
  baseResolution: string;
  /** Non-null when multiple base bars must be rolled up into the target timeframe. */
  aggregateSeconds: number | null;
}

const BASE_RESOLUTION_PLAN: Record<Timeframe, BaseResolutionPlan> = {
  '1m': { baseResolution: '1', aggregateSeconds: null },
  '2m': { baseResolution: '1', aggregateSeconds: 120 },
  '3m': { baseResolution: '3', aggregateSeconds: null },
  '4m': { baseResolution: '1', aggregateSeconds: 240 },
  '5m': { baseResolution: '5', aggregateSeconds: null },
  '10m': { baseResolution: '5', aggregateSeconds: 600 },
  '15m': { baseResolution: '15', aggregateSeconds: null },
  '30m': { baseResolution: '30', aggregateSeconds: null },
  '1h': { baseResolution: '60', aggregateSeconds: null },
  '4h': { baseResolution: '240', aggregateSeconds: null },
  D: { baseResolution: '1D', aggregateSeconds: null },
  W: { baseResolution: '1W', aggregateSeconds: null },
  M: { baseResolution: '1M', aggregateSeconds: null },
  '3M': { baseResolution: '3M', aggregateSeconds: null },
  '6M': { baseResolution: '6M', aggregateSeconds: null },
  '12M': { baseResolution: '12M', aggregateSeconds: null },
};

export function getBaseResolutionPlan(timeframe: Timeframe): BaseResolutionPlan {
  return BASE_RESOLUTION_PLAN[timeframe];
}

export function getBucketTime(unixSec: number, bucket: AggregationBucket): number {
  if (bucket.kind === 'seconds') {
    return Math.floor(unixSec / bucket.seconds) * bucket.seconds;
  }
  const d = new Date(unixSec * 1000);
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth();
  switch (bucket.unit) {
    case 'W': {
      // Monday 00:00 UTC week bucket
      const dayOfWeek = (d.getUTCDay() + 6) % 7; // Mon=0 .. Sun=6
      const startOfDay = Date.UTC(year, month, d.getUTCDate());
      return Math.floor((startOfDay - dayOfWeek * 86400 * 1000) / 1000);
    }
    case 'M':
      return Math.floor(Date.UTC(year, month, 1) / 1000);
    case '3M':
      return Math.floor(Date.UTC(year, Math.floor(month / 3) * 3, 1) / 1000);
    case '6M':
      return Math.floor(Date.UTC(year, Math.floor(month / 6) * 6, 1) / 1000);
    case '12M':
      return Math.floor(Date.UTC(year, 0, 1) / 1000);
  }
}

export function sanitizeVolume(val: unknown): number | undefined {
  if (typeof val !== 'number' || !Number.isFinite(val) || val < 0 || val >= 1e50) {
    return undefined;
  }
  return val;
}

interface AggregatedBucketState {
  lastSubBarTime: number;
  subBarVolumes: Map<number, number>;
  hasAnyVolume: boolean;
}

// [SIM-HIGH-06, SIM-MED-05 | sim-2 F-4, F-8] Track latest constituent sub-bar timestamp and
// per-sub-bar volumes per aggregated bucket bar without breaking the CandleBar interface.
const aggregatedBucketState = new WeakMap<CandleBar, AggregatedBucketState>();

function recomputeAggregatedVolume(bar: CandleBar, state: AggregatedBucketState): void {
  if (!state.hasAnyVolume) return;
  let total = 0;
  for (const vol of state.subBarVolumes.values()) {
    total += vol;
  }
  bar.volume = total;
}

/** Clones bars while preserving internal aggregated bucket tracking state for live merging. */
export function cloneBarsPreservingBucketState(bars: CandleBar[]): CandleBar[] {
  return bars.map((b) => {
    const cloned: CandleBar = { ...b };
    const state = aggregatedBucketState.get(b);
    if (state) {
      aggregatedBucketState.set(cloned, {
        lastSubBarTime: state.lastSubBarTime,
        subBarVolumes: new Map(state.subBarVolumes),
        hasAnyVolume: state.hasAnyVolume,
      });
    }
    return cloned;
  });
}

/**
 * Deterministically aggregates sorted or unsorted OHLCV bars into larger buckets.
 * Preserves gapless or session-gapped gaps naturally without inventing empty bars.
 */
export function aggregateBars(bars: CandleBar[], bucket: AggregationBucket): CandleBar[] {
  if (bars.length === 0) return [];
  const sorted = normalizeAndSortBars(bars);
  const grouped = new Map<number, CandleBar>();

  for (const bar of sorted) {
    const key = getBucketTime(bar.time, bucket);
    const existing = grouped.get(key);
    if (!existing) {
      const bucketBar: CandleBar = {
        time: key,
        open: bar.open,
        high: bar.high,
        low: bar.low,
        close: bar.close,
        ...(bar.volume !== undefined ? { volume: bar.volume } : {}),
      };
      const subBarVolumes = new Map<number, number>();
      if (bar.volume !== undefined) {
        subBarVolumes.set(bar.time, bar.volume);
      }
      aggregatedBucketState.set(bucketBar, {
        lastSubBarTime: bar.time,
        subBarVolumes,
        hasAnyVolume: bar.volume !== undefined,
      });
      grouped.set(key, bucketBar);
    } else {
      existing.high = Math.max(existing.high, bar.high);
      existing.low = Math.min(existing.low, bar.low);
      existing.close = bar.close;
      const state = aggregatedBucketState.get(existing);
      if (state) {
        if (bar.time > state.lastSubBarTime) {
          state.lastSubBarTime = bar.time;
        }
        if (bar.volume !== undefined) {
          state.subBarVolumes.set(bar.time, bar.volume);
          state.hasAnyVolume = true;
        }
        recomputeAggregatedVolume(existing, state);
      } else if (bar.volume !== undefined) {
        existing.volume = (existing.volume ?? 0) + bar.volume;
      }
    }
  }

  return Array.from(grouped.values()).sort((a, b) => a.time - b.time);
}

export function normalizeAndSortBars(bars: CandleBar[]): CandleBar[] {
  const byTime = new Map<number, CandleBar>();
  for (const b of bars) {
    if (
      !Number.isFinite(b.time) ||
      !Number.isFinite(b.open) ||
      !Number.isFinite(b.high) ||
      !Number.isFinite(b.low) ||
      !Number.isFinite(b.close)
    ) {
      continue;
    }
    const vol = sanitizeVolume(b.volume);
    byTime.set(b.time, {
      time: b.time,
      open: b.open,
      high: b.high,
      low: b.low,
      close: b.close,
      ...(vol !== undefined ? { volume: vol } : {}),
    });
  }
  return Array.from(byTime.values()).sort((a, b) => a.time - b.time);
}

// [MT5 | yasal veri kaynağı 2026-11-27] Hedef (çıktı) bar sayısı ayrı fonksiyona alındı; MT5
// sağlayıcısı aynı range/limit kuralını kendi (native M2/M4/M10, MN1->3M/6M/12M) planıyla kullanır.
export function getRequestedTargetBarCount(range?: OverviewRange, limit?: number): number {
  let targetBars = limit && limit > 0 ? Math.min(limit, 5000) : 500;

  if (range) {
    switch (range) {
      case '1D':
        targetBars = Math.max(targetBars, 320);
        break;
      case '5D':
        targetBars = Math.max(targetBars, 320);
        break;
      case '1M':
        targetBars = Math.max(targetBars, 750);
        break;
      case '3M':
        targetBars = Math.max(targetBars, 600);
        break;
      case '6M':
      case 'YTD':
      case '1Y':
      case '5Y':
        targetBars = Math.max(targetBars, 300);
        break;
      case '10Y':
        targetBars = Math.max(targetBars, 160);
        break;
      case 'ALL':
        targetBars = Math.max(targetBars, 600);
        break;
    }
  }
  return targetBars;
}

/**
 * Filters bars to the requested OverviewRange anchored to the latest available bar timestamp
 * so weekend/holiday sessions still render rich trailing range data.
 */
export function applyRangeAndLimit(
  bars: CandleBar[],
  range?: OverviewRange,
  limit?: number
): CandleBar[] {
  let result = bars;
  if (range && result.length > 0 && range !== 'ALL') {
    const lastTime = result[result.length - 1].time;
    let cutoff = 0;
    switch (range) {
      case '1D':
        cutoff = lastTime - 86400;
        break;
      case '5D':
        cutoff = lastTime - 7 * 86400;
        break;
      case '1M':
        cutoff = lastTime - 31 * 86400;
        break;
      case '3M':
        cutoff = lastTime - 92 * 86400;
        break;
      case '6M':
        cutoff = lastTime - 184 * 86400;
        break;
      case 'YTD': {
        const year = new Date(lastTime * 1000).getUTCFullYear();
        cutoff = Math.floor(Date.UTC(year, 0, 1) / 1000);
        break;
      }
      case '1Y':
        cutoff = lastTime - 366 * 86400;
        break;
      case '5Y':
        cutoff = lastTime - 5 * 366 * 86400;
        break;
      case '10Y':
        cutoff = lastTime - 10 * 366 * 86400;
        break;
    }
    const filtered = result.filter((b) => b.time >= cutoff);
    if (filtered.length >= 2) {
      result = filtered;
    } else if (range === '1D' && result.length > 24) {
      result = result.slice(-48);
    }
  }

  if (limit && limit > 0 && result.length > limit) {
    result = result.slice(-limit);
  }
  return result;
}

// [SIM-MED-02 | sim-1 #5, sim-2 F-9] Shared finite-OHLC guard so NaN/Infinity inputs never
// produce `{ time: null, ... }` candles (JSON.stringify(NaN) === 'null').
export function isFiniteCandleBar(bar: CandleBar | null | undefined): bar is CandleBar {
  return (
    !!bar &&
    Number.isFinite(bar.time) &&
    Number.isFinite(bar.open) &&
    Number.isFinite(bar.high) &&
    Number.isFinite(bar.low) &&
    Number.isFinite(bar.close)
  );
}

function copyBar(bar: CandleBar): CandleBar {
  return {
    time: bar.time,
    open: bar.open,
    high: bar.high,
    low: bar.low,
    close: bar.close,
    ...(bar.volume !== undefined ? { volume: bar.volume } : {}),
  };
}

/**
 * Computes the next live candle bar given an incoming price tick and the current latest bar,
 * guaranteeing monotonic timestamps (never emits a bar older than lastBar.time).
 *
 * Invalid (non-finite) price/timestamp or stale (backwards) ticks return an unchanged copy of
 * `lastBar`. Throws RangeError only when the input is invalid AND there is no `lastBar`.
 */
export function synthesizeBarFromTick(
  lastBar: CandleBar | undefined,
  price: number,
  tickTimestampMs: number,
  timeframe: Timeframe
): CandleBar {
  // [SIM-MED-02 | sim-1 #5, sim-2 F-9] Reject NaN/Infinity price or timestamp before any math.
  if (!Number.isFinite(price) || !Number.isFinite(tickTimestampMs)) {
    if (lastBar) return copyBar(lastBar);
    throw new RangeError('synthesizeBarFromTick: non-finite price/timestamp without lastBar');
  }

  const tickSec = Math.floor(tickTimestampMs / 1000);
  const tfSeconds = TIMEFRAME_SECONDS[timeframe];

  if (!lastBar) {
    const initialBucket = getInitialTickBucket(tickSec, timeframe);
    return {
      time: initialBucket,
      open: price,
      high: price,
      low: price,
      close: price,
    };
  }

  let bucketSec: number;
  if (
    timeframe === 'M' ||
    timeframe === '3M' ||
    timeframe === '6M' ||
    timeframe === '12M'
  ) {
    // [SIM-HIGH-07 | sim-2 F-5] A tick more than one full period older than the current bar is
    // stale; keep the tolerance window for session-shifted calendar labels.
    if (tickSec < lastBar.time - tfSeconds) return copyBar(lastBar);
    // M, 3M, 6M, 12M: align to calendar bucket if >= lastBar.time, else keep lastBar.time
    const calBucket = getBucketTime(tickSec, { kind: 'calendar', unit: timeframe });
    bucketSec = Math.max(lastBar.time, calBucket);
  } else if (timeframe === '4h' || timeframe === 'D' || timeframe === 'W') {
    // [SIM-HIGH-07 | sim-2 F-5] Same stale-tick rejection; ticks within one period before the
    // bar label still belong to it (session-aligned 22:00 UTC daily / 4h phase).
    if (tickSec < lastBar.time - tfSeconds) return copyBar(lastBar);
    // Preserve session-aligned phase (e.g. 22:00 UTC daily / 4h offsets)
    if (tickSec <= lastBar.time) {
      bucketSec = lastBar.time;
    } else {
      const elapsedBuckets = Math.floor((tickSec - lastBar.time) / tfSeconds);
      bucketSec = lastBar.time + elapsedBuckets * tfSeconds;
    }
  } else {
    bucketSec = Math.floor(tickSec / tfSeconds) * tfSeconds;
    // [SIM-HIGH-07 | sim-2 F-5] Intraday tick from an older bucket must not rewrite the current
    // candle's close/high/low; return it unchanged.
    if (bucketSec < lastBar.time) return copyBar(lastBar);
  }

  // Never go backwards relative to lastBar.time
  if (bucketSec <= lastBar.time) {
    return {
      time: lastBar.time,
      open: lastBar.open,
      high: Math.max(lastBar.high, price),
      low: Math.min(lastBar.low, price),
      close: price,
      ...(lastBar.volume !== undefined ? { volume: lastBar.volume } : {}),
    };
  }

  return {
    time: bucketSec,
    open: price,
    high: price,
    low: price,
    close: price,
  };
}

function getInitialTickBucket(tickSec: number, timeframe: Timeframe): number {
  const tfSeconds = TIMEFRAME_SECONDS[timeframe];
  if (tfSeconds <= 86400) {
    return Math.floor(tickSec / tfSeconds) * tfSeconds;
  }
  return getBucketTime(tickSec, {
    kind: 'calendar',
    unit: timeframe as 'W' | 'M' | '3M' | '6M' | '12M',
  });
}

// ---------------------------------------------------------------------------
// [GAPLESS | const.md §2 "Gapsız Grafik Kuralı", kullanıcı geri bildirimi 2026-11-27]
// TradingView FOREXCOM grafikleri gapsızdır: her mum bir önceki mumun kapanışından açılır. MT5 (bid)
// verisinde günlük devir (17:00 NY) ve hafta açılışında açılış fiyatı önceki kapanıştan sıçrayabiliyor.
// Gapsız sembollerde (NQ1!/ES1!/YM1! hariç) açılış = önceki kapanış yapılır; yüksek/düşük açılışı
// kapsayacak şekilde genişletilir. Kapanış ve diğer değerlere dokunulmaz.
// ---------------------------------------------------------------------------
export function applyGaplessOpen(bar: CandleBar, prevClose: number | undefined): CandleBar {
  if (prevClose === undefined || !Number.isFinite(prevClose) || bar.open === prevClose) return bar;
  return {
    ...bar,
    open: prevClose,
    high: Math.max(bar.high, prevClose),
    low: Math.min(bar.low, prevClose),
  };
}

export function stitchGaplessBars(bars: readonly CandleBar[]): CandleBar[] {
  const out: CandleBar[] = new Array(bars.length);
  for (let i = 0; i < bars.length; i += 1) {
    out[i] = i === 0 ? bars[0] : applyGaplessOpen(bars[i], out[i - 1].close);
  }
  return out;
}
