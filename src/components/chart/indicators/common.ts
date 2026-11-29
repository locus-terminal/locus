// [W1-D | gösterge altyapısı] Yeni göstergelerin (Session Boxes, IPDA, Seasonal) paylaştığı grafik
// yardımcıları: zaman → x eşlemesi (grafik katmanlarıyla aynı kurallar: tam eşleşme, MTF enterpolasyon,
// gelecekte hafta sonu atlama), çizgi stili, sabit pane view ve bölme başına denetleyici tabanı
// (seri verisi aboneliği, canlı barda throttle, ayar store aboneliği, legend anlık görüntüsü).

import type {
  IChartApiBase,
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  ISeriesApi,
  ITimeScaleApi,
  PrimitivePaneViewZOrder,
  SeriesType,
  Time,
} from 'lightweight-charts';
import { TIMEFRAME_SECONDS } from '../../../constants/symbols.ts';
import type { CandleBar, SymbolId, ThemeMode, Timeframe } from '../../../types/market.ts';
import type { IndicatorLineStyle } from '../../../indicators/indicatorStore.ts';
import { candlesFromSeriesData, lineDash as baseLineDash, skipWeekendForward } from '../chartGeometry.ts';
import { resolveTimeToX } from '../drawings.ts';

export { candlesFromSeriesData };

export const INDICATOR_LIVE_THROTTLE_MS = 1000;

export function lineDash(style: IndicatorLineStyle, width: number): number[] {
  return baseLineDash(style, width);
}

export function upperBoundTime(bars: readonly CandleBar[], t: number): number {
  let lo = 0;
  let hi = bars.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid].time <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export interface TimeMapper {
  /** Zaman (UTC sn) → x (CSS px). Geçmiş: tam eşleşme ya da barlar arası enterpolasyon; gelecek: hafta sonu atlanır. */
  toX(t: number): number | null;
  /** Kesirli mantıksal dizin → x. */
  logicalX(logical: number): number | null;
  width: number;
}

export function createTimeMapper(
  timeScale: ITimeScaleApi<Time>,
  bars: readonly CandleBar[],
  timeframe: Timeframe
): TimeMapper {
  const lastBarTime = bars.length ? bars[bars.length - 1].time : null;
  const tfSec = TIMEFRAME_SECONDS[timeframe] ?? 60;
  const ctx = { timeScale, bars, timeframe };
  // lightweight-charts 5.3 kesirli logicalToCoordinate'e güvenilmez → iki tam sayı arasında enterpolasyon.
  const logicalX = (logical: number): number | null => {
    const lo = Math.floor(logical);
    const a = timeScale.logicalToCoordinate(lo as never);
    if (a === null) return null;
    const frac = logical - lo;
    if (frac < 1e-9) return a;
    const b = timeScale.logicalToCoordinate((lo + 1) as never);
    return b === null ? a : a + (b - a) * frac;
  };
  const toX = (t: number): number | null => {
    if (lastBarTime !== null && t > lastBarTime) {
      const adj = skipWeekendForward(lastBarTime, t);
      return logicalX(bars.length - 1 + (adj - lastBarTime) / tfSec);
    }
    const direct = timeScale.timeToCoordinate(t as never);
    if (direct !== null) return direct;
    if (bars.length > 1 && t > bars[0].time) {
      const hi = upperBoundTime(bars, t);
      const lo = hi - 1;
      if (hi >= bars.length || lo < 0) return resolveTimeToX(ctx as never, t);
      const span = bars[hi].time - bars[lo].time;
      return logicalX(lo + (span > 0 ? (t - bars[lo].time) / span : 0));
    }
    return resolveTimeToX(ctx as never, t);
  };
  return { toX, logicalX, width: timeScale.width() };
}

export class StaticPaneView implements IPrimitivePaneView {
  private readonly _z: PrimitivePaneViewZOrder;
  private readonly _renderer: IPrimitivePaneRenderer;
  constructor(z: PrimitivePaneViewZOrder, renderer: IPrimitivePaneRenderer) {
    this._z = z;
    this._renderer = renderer;
  }
  zOrder(): PrimitivePaneViewZOrder {
    return this._z;
  }
  renderer(): IPrimitivePaneRenderer {
    return this._renderer;
  }
}

export const CHART_FONT_FAMILY = '-apple-system, BlinkMacSystemFont, "Trebuchet MS", Roboto, Ubuntu, sans-serif';

/** Pine size.* → px. */
export function pineTextPx(size: 'tiny' | 'small' | 'normal' | 'large'): number {
  return size === 'tiny' ? 9 : size === 'small' ? 11 : size === 'normal' ? 13 : 16;
}

/** Koyu arka planda Pine siyahı (#000 / color.black #363A45) okunmaz → açık griye çevir. */
export function contrastColor(color: string, darkBackground: boolean): string {
  if (!darkBackground) return color;
  const c = color.replace(/\s+/g, '').toLowerCase();
  if (c === '#000000' || c === '#000' || c === 'black' || c === 'rgb(0,0,0)' || c === '#363a45') return '#b2b5be';
  return color;
}

// ---------------------------------------------------------------------------
// Bölme denetleyici tabanı
// ---------------------------------------------------------------------------

export interface IndicatorContext {
  symbol: SymbolId;
  timeframe: Timeframe;
  theme: ThemeMode;
  darkBackground: boolean;
}

export interface ControllerSettingsSource<S extends { enabled: boolean; hidden: boolean }> {
  get(): S;
  subscribe(listener: () => void): () => void;
}

export abstract class IndicatorControllerBase<S extends { enabled: boolean; hidden: boolean }, Snap> {
  protected _ctx: IndicatorContext;
  protected _settings: S;
  protected _series: ISeriesApi<SeriesType, Time> | null = null;
  protected _chart: IChartApiBase<Time> | null = null;
  protected _chartBars: CandleBar[] = [];
  protected _snapshot: Snap;
  private readonly _store: ControllerSettingsSource<S>;
  private _unsubSettings: (() => void) | null = null;
  private _throttleTimer: ReturnType<typeof setTimeout> | null = null;
  private _lastComputeAt = -Infinity;
  private readonly _listeners = new Set<() => void>();
  protected readonly _throttleMs: number;
  /** Test/teşhis: motorun gerçekten çalıştığı sayı. */
  computeCount = 0;

  constructor(ctx: IndicatorContext, store: ControllerSettingsSource<S>, throttleMs = INDICATOR_LIVE_THROTTLE_MS) {
    this._ctx = ctx;
    this._store = store;
    this._settings = store.get();
    this._throttleMs = throttleMs;
    // Alt sınıf alanları super() sonrasında kurulur → anlık görüntüyü alt sınıf kurucusu `initSnapshot()` ile üretir.
    this._snapshot = undefined as unknown as Snap;
  }

  protected initSnapshot(): void {
    this._snapshot = this.buildSnapshot();
  }

  // --- alt sınıf kancaları
  protected abstract buildSnapshot(): Snap;
  protected abstract sameSnapshot(a: Snap, b: Snap): boolean;
  /** Verilen barlar ve ayarlarla modeli yeniden kur (memo alt sınıfta). */
  protected abstract recompute(): void;
  /** Primitive'lere yeniden çizim isteği. */
  protected abstract requestRedraw(): void;
  protected onAttach(): void {}
  protected onDetach(): void {}
  protected onContextChanged(_prev: IndicatorContext): void {}
  protected onSettingsChanged(_prev: S): void {}

  get settings(): S {
    return this._settings;
  }
  get context(): IndicatorContext {
    return this._ctx;
  }
  getChartBars(): readonly CandleBar[] {
    return this._chartBars;
  }

  subscribe = (listener: () => void): (() => void) => {
    this._listeners.add(listener);
    return () => this._listeners.delete(listener);
  };
  getSnapshot = (): Snap => this._snapshot;

  attach(chart: IChartApiBase<Time>, series: ISeriesApi<SeriesType, Time>): void {
    this.detach();
    this._chart = chart;
    this._series = series;
    series.subscribeDataChanged(this._onDataChanged);
    this._unsubSettings = this._store.subscribe(this._onSettings);
    this._settings = this._store.get();
    this.onAttach();
    this.recomputeNow();
  }

  detach(): void {
    if (this._series) {
      try {
        this._series.unsubscribeDataChanged(this._onDataChanged);
      } catch {
        /* seri kaldırılmış olabilir */
      }
    }
    if (this._chart) this.onDetach();
    this._series = null;
    this._chart = null;
    this._unsubSettings?.();
    this._unsubSettings = null;
    if (this._throttleTimer !== null) {
      clearTimeout(this._throttleTimer);
      this._throttleTimer = null;
    }
  }

  dispose(): void {
    this.detach();
  }

  setContext(next: IndicatorContext): void {
    const prev = this._ctx;
    this._ctx = next;
    if (
      prev.symbol === next.symbol &&
      prev.timeframe === next.timeframe &&
      prev.theme === next.theme &&
      prev.darkBackground === next.darkBackground
    ) {
      return;
    }
    this.onContextChanged(prev);
    this.recomputeNow();
  }

  private _onDataChanged = (scope: 'full' | 'update'): void => {
    if (scope === 'full') {
      this.recomputeNow();
      return;
    }
    if (this._throttleTimer !== null) return;
    const wait = Math.max(0, this._throttleMs - (Date.now() - this._lastComputeAt));
    this._throttleTimer = setTimeout(() => {
      this._throttleTimer = null;
      this.recomputeNow();
    }, wait);
  };

  private _onSettings = (): void => {
    const prev = this._settings;
    this._settings = this._store.get();
    this.onSettingsChanged(prev);
    this.recomputeNow();
  };

  /** Senkron yeniden hesap (testlerden de çağrılabilir). */
  recomputeNow(): void {
    if (this._throttleTimer !== null) {
      clearTimeout(this._throttleTimer);
      this._throttleTimer = null;
    }
    this._lastComputeAt = Date.now();
    if (this._series) this._chartBars = candlesFromSeriesData(this._series.data());
    try {
      this.recompute();
    } catch (err) {
      if (typeof console !== 'undefined') console.warn('[indicator] hesap atlandı', err);
    }
    this.publish();
    this.requestRedraw();
  }

  protected publish(): void {
    const next = this.buildSnapshot();
    if (this.sameSnapshot(this._snapshot, next)) return;
    this._snapshot = next;
    this._listeners.forEach((l) => l());
  }
}
