import type {
  CandlestickData,
  Coordinate,
  IChartApi,
  IChartApiBase,
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  ISeriesApi,
  ISeriesPrimitive,
  ISeriesPrimitiveAxisView,
  PrimitivePaneViewZOrder,
  SeriesAttachedParameter,
  SeriesType,
  Time,
  UTCTimestamp,
} from 'lightweight-charts';
import type { CanvasRenderingTarget2D } from 'fancy-canvas';
import { TIMEFRAME_SECONDS } from '../../constants/symbols.ts';
import { fractionalLogicalToX } from './logicalCoord.ts';
import { fetchCandlesWithCache } from '../../services/candleCache.ts';
import type {
  CandleBar,
  SymbolId,
  Timeframe,
  TimezoneId,
} from '../../types/market.ts';
import { formatCrosshairTime } from './chartTimezone.ts';
import { positionsLine } from './geometryMath.ts';

export type ReplayStatus = 'idle' | 'selecting' | 'paused' | 'playing';
export type ReplaySpeed = 0.5 | 1 | 2 | 3 | 5 | 10;

export const REPLAY_SPEEDS: readonly ReplaySpeed[] = [0.5, 1, 2, 3, 5, 10] as const;

const SPEED_INTERVAL_MS: Record<ReplaySpeed, number> = {
  0.5: 2000,
  1: 1000,
  2: 500,
  3: 333,
  5: 200,
  10: 100,
};

export interface ReplaySnapshot {
  status: ReplayStatus;
  active: boolean;
  symbol: SymbolId;
  timeframe: Timeframe;
  cutTime: number | null;
  currentTime: number | null;
  currentIndex: number;
  totalBars: number;
  canStepBackward: boolean;
  canStepForward: boolean;
  speed: ReplaySpeed;
  isLoading: boolean;
  liveQueueSize: number;
  earliestAvailableTime: number | null;
  latestAvailableTime: number | null;
}

export interface ReplayCutCursorOptions {
  timeframe: Timeframe;
  timezone: TimezoneId;
  lineColor?: string;
  curtainColor?: string;
  labelBgColor?: string;
  labelTextColor?: string;
}

function resolveTimeCoordWithBars(
  chart: IChartApiBase<Time>,
  bars: readonly CandleBar[],
  timeframe: Timeframe,
  timeSec: number
): number | null {
  const timeScale = chart.timeScale();
  const direct = timeScale.timeToCoordinate(timeSec as UTCTimestamp);
  if (direct !== null) return direct;
  if (bars.length === 0) return null;

  const tfSec = TIMEFRAME_SECONDS[timeframe];
  const first = bars[0];
  const last = bars[bars.length - 1];

  if (timeSec <= first.time) {
    return fractionalLogicalToX(timeScale, (timeSec - first.time) / tfSec);
  }
  if (timeSec >= last.time) {
    return fractionalLogicalToX(timeScale, bars.length - 1 + (timeSec - last.time) / tfSec);
  }

  let lo = 0;
  let hi = bars.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid].time <= timeSec) lo = mid;
    else hi = mid;
  }
  const span = bars[hi].time - bars[lo].time;
  const frac = span > 0 ? (timeSec - bars[lo].time) / span : 0;
  return fractionalLogicalToX(timeScale, lo + frac);
}

class ReplayCutCursorRenderer implements IPrimitivePaneRenderer {
  private _x: number | null = null;
  private _lineColor = '#2962ff';
  private _curtainColor = 'rgba(12, 16, 26, 0.46)';

  public setData(x: number | null, lineColor: string, curtainColor: string): void {
    this._x = x;
    this._lineColor = lineColor;
    this._curtainColor = curtainColor;
  }

  public draw(target: CanvasRenderingTarget2D): void {
    if (this._x === null) return;
    const xVal = this._x;

    target.useBitmapCoordinateSpace(
      ({ context: ctx, bitmapSize, horizontalPixelRatio, verticalPixelRatio }) => {
        const cssPaneW = bitmapSize.width / Math.max(1, horizontalPixelRatio);
        if (xVal < -2 || xVal > cssPaneW + 2) return;

        const line = positionsLine(xVal, horizontalPixelRatio, 1.5);
        const cx = line.position + line.length * 0.5;
        const curtainLeft = Math.max(0, Math.round(xVal * horizontalPixelRatio));

        ctx.save();

        // Dimming curtain shading future bars to the right of the cut line
        if (curtainLeft < bitmapSize.width) {
          ctx.fillStyle = this._curtainColor;
          ctx.fillRect(curtainLeft, 0, bitmapSize.width - curtainLeft, bitmapSize.height);
        }

        // Solid #2962FF vertical cut line
        ctx.strokeStyle = this._lineColor;
        ctx.lineWidth = Math.max(1, line.length);
        ctx.beginPath();
        ctx.moveTo(cx, 0);
        ctx.lineTo(cx, bitmapSize.height);
        ctx.stroke();

        // Top scissors badge drawn cleanly in vector canvas geometry
        const pr = Math.max(1, (horizontalPixelRatio + verticalPixelRatio) * 0.5);
        const badgeW = Math.round(24 * horizontalPixelRatio);
        const badgeH = Math.round(20 * verticalPixelRatio);
        const badgeTop = Math.round(6 * verticalPixelRatio);
        const badgeLeft = Math.max(
          Math.round(2 * horizontalPixelRatio),
          Math.min(
            bitmapSize.width - badgeW - Math.round(2 * horizontalPixelRatio),
            Math.round(cx - badgeW * 0.5)
          )
        );
        const radius = Math.round(4 * pr);

        ctx.fillStyle = this._lineColor;
        ctx.beginPath();
        ctx.roundRect(badgeLeft, badgeTop, badgeW, badgeH, radius);
        ctx.fill();

        const scx = badgeLeft + badgeW * 0.5;
        const scy = badgeTop + badgeH * 0.5;
        const s = 4.2 * pr;

        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = Math.max(1.2, 1.4 * pr);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';

        // Two crossing scissor blades
        ctx.beginPath();
        ctx.moveTo(scx - s * 0.55, scy + s * 0.65);
        ctx.lineTo(scx + s * 0.85, scy - s * 0.75);
        ctx.moveTo(scx - s * 0.55, scy - s * 0.65);
        ctx.lineTo(scx + s * 0.85, scy + s * 0.75);
        ctx.stroke();

        // Two finger loop rings on left side of scissors
        const r = 1.9 * pr;
        ctx.beginPath();
        ctx.arc(scx - s * 0.75, scy - s * 0.75, r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(scx - s * 0.75, scy + s * 0.75, r, 0, Math.PI * 2);
        ctx.stroke();

        ctx.restore();
      }
    );
  }
}

class ReplayCutCursorPaneView implements IPrimitivePaneView {
  private readonly _renderer = new ReplayCutCursorRenderer();

  public update(x: number | null, lineColor: string, curtainColor: string): void {
    this._renderer.setData(x, lineColor, curtainColor);
  }

  public zOrder(): PrimitivePaneViewZOrder {
    return 'top';
  }

  public renderer(): IPrimitivePaneRenderer | null {
    return this._renderer;
  }
}

class ReplayCutCursorTimeAxisView implements ISeriesPrimitiveAxisView {
  private _x: number | null = null;
  private _paneWidth = 0;
  private _text = '';
  private _textColor = '#ffffff';
  private _backColor = '#2962ff';

  public update(
    x: number | null,
    paneWidth: number,
    text: string,
    textColor: string,
    backColor: string
  ): void {
    this._x = x;
    this._paneWidth = paneWidth;
    this._text = text;
    this._textColor = textColor;
    this._backColor = backColor;
  }

  public visible(): boolean {
    return (
      this._x !== null &&
      this._text.length > 0 &&
      this._x >= 0 &&
      this._x <= this._paneWidth
    );
  }

  public tickVisible(): boolean {
    return this.visible();
  }

  public coordinate(): number {
    return this.visible() && this._x !== null ? (this._x as Coordinate) : -10000;
  }

  public fixedCoordinate(): number | undefined {
    return this.visible() && this._x !== null ? this._x : undefined;
  }

  public text(): string {
    return this._text;
  }

  public textColor(): string {
    return this._textColor;
  }

  public backColor(): string {
    return this._backColor;
  }
}

/**
 * Lightweight Charts v5.3.0 series primitive for Replay Phase A ("Select bar" mode).
 * Renders a `#2962FF` vertical cut line snapped to the nearest bar with a scissors
 * icon at the top and a dark curtain dimming all future bars to the right.
 */
export class ReplayCutCursorPrimitive implements ISeriesPrimitive<Time> {
  private _options: Required<ReplayCutCursorOptions>;
  private _active = false;
  private _bars: readonly CandleBar[] = [];
  private _hoverTimeSec: number | null = null;
  private _chart: IChartApiBase<Time> | null = null;
  private _requestUpdate: (() => void) | null = null;
  private readonly _paneView = new ReplayCutCursorPaneView();
  private readonly _paneViews: readonly IPrimitivePaneView[] = [this._paneView];
  private readonly _timeAxisView = new ReplayCutCursorTimeAxisView();
  private readonly _timeAxisViews: readonly ISeriesPrimitiveAxisView[] = [this._timeAxisView];

  constructor(options: ReplayCutCursorOptions) {
    this._options = {
      timeframe: options.timeframe,
      timezone: options.timezone,
      lineColor: options.lineColor ?? '#2962ff',
      curtainColor: options.curtainColor ?? 'rgba(12, 16, 26, 0.46)',
      labelBgColor: options.labelBgColor ?? '#2962ff',
      labelTextColor: options.labelTextColor ?? '#ffffff',
    };
  }

  public attached(param: SeriesAttachedParameter<Time, SeriesType>): void {
    this._chart = param.chart;
    this._requestUpdate = param.requestUpdate;
  }

  public detached(): void {
    this._chart = null;
    this._requestUpdate = null;
  }

  public applyOptions(partial: Partial<ReplayCutCursorOptions>): void {
    this._options = { ...this._options, ...partial };
    this._requestUpdate?.();
  }

  public setActive(active: boolean): void {
    if (this._active === active && (active || this._hoverTimeSec === null)) {
      return;
    }
    this._active = active;
    if (!active) {
      this._hoverTimeSec = null;
    }
    this._requestUpdate?.();
  }

  public isActive(): boolean {
    return this._active;
  }

  public setBars(bars: readonly CandleBar[], timeframe?: Timeframe): void {
    this._bars = bars;
    if (timeframe) {
      this._options.timeframe = timeframe;
    }
    if (this._active) {
      this._requestUpdate?.();
    }
  }

  public setHoverTime(timeSec: number | null): void {
    const normalized = timeSec !== null && Number.isFinite(timeSec) ? timeSec : null;
    if (this._hoverTimeSec === normalized) return;
    this._hoverTimeSec = normalized;
    this._requestUpdate?.();
  }

  /**
   * Snaps a CSS pixel X coordinate to the nearest bar in `_bars` and updates the cut cursor.
   * Returns the snapped bar timestamp (seconds) or `null`.
   */
  public snapToPointerX(x: number): number | null {
    if (!this._chart || this._bars.length === 0 || !Number.isFinite(x)) {
      this.setHoverTime(null);
      return null;
    }

    const logical = this._chart.timeScale().coordinateToLogical(x as Coordinate);
    if (logical === null) {
      this.setHoverTime(null);
      return null;
    }

    const idx = Math.max(0, Math.min(this._bars.length - 1, Math.round(logical)));
    const barTime = this._bars[idx]?.time ?? null;
    this.setHoverTime(barTime);
    return barTime;
  }

  public getHoverTime(): number | null {
    return this._hoverTimeSec;
  }

  public updateAllViews(): void {
    if (!this._chart || !this._active || this._hoverTimeSec === null) {
      this._paneView.update(null, this._options.lineColor, this._options.curtainColor);
      this._timeAxisView.update(
        null,
        0,
        '',
        this._options.labelTextColor,
        this._options.labelBgColor
      );
      return;
    }

    const paneWidth = this._chart.paneSize(0).width;
    const x = resolveTimeCoordWithBars(
      this._chart,
      this._bars,
      this._options.timeframe,
      this._hoverTimeSec
    );
    const label = formatCrosshairTime(
      this._hoverTimeSec as UTCTimestamp,
      this._options.timezone,
      this._options.timeframe
    );

    this._paneView.update(x, this._options.lineColor, this._options.curtainColor);
    this._timeAxisView.update(
      x,
      paneWidth,
      label,
      this._options.labelTextColor,
      this._options.labelBgColor
    );
  }

  public paneViews(): readonly IPrimitivePaneView[] {
    return this._paneViews;
  }

  public timeAxisViews(): readonly ISeriesPrimitiveAxisView[] {
    return this._timeAxisViews;
  }
}

// -----------------------------------------------------------------------------
// Zero-look-ahead multi-timeframe partial candle synthesis
// -----------------------------------------------------------------------------

function getBucketStartTime(timeSec: number, timeframe: Timeframe): number {
  const tfSec = TIMEFRAME_SECONDS[timeframe];
  if (tfSec < 86400) {
    return Math.floor(timeSec / tfSec) * tfSec;
  }

  const d = new Date(timeSec * 1000);
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth();
  const day = d.getUTCDate();

  switch (timeframe) {
    case 'D':
      return Math.floor(Date.UTC(year, month, day, 0, 0, 0) / 1000);
    case 'W': {
      const dow = d.getUTCDay(); // 0=Sun..6=Sat
      const diffToMonday = dow === 0 ? 6 : dow - 1;
      return Math.floor(Date.UTC(year, month, day - diffToMonday, 0, 0, 0) / 1000);
    }
    case 'M':
      return Math.floor(Date.UTC(year, month, 1, 0, 0, 0) / 1000);
    case '3M':
      return Math.floor(Date.UTC(year, Math.floor(month / 3) * 3, 1, 0, 0, 0) / 1000);
    case '6M':
      return Math.floor(Date.UTC(year, month < 6 ? 0 : 6, 1, 0, 0, 0) / 1000);
    case '12M':
      return Math.floor(Date.UTC(year, 0, 1, 0, 0, 0) / 1000);
    default:
      return Math.floor(timeSec / tfSec) * tfSec;
  }
}

function getBucketEndTimeExclusive(bucketStartSec: number, timeframe: Timeframe): number {
  const tfSec = TIMEFRAME_SECONDS[timeframe];
  if (tfSec < 86400) {
    return bucketStartSec + tfSec;
  }
  const d = new Date(bucketStartSec * 1000);
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth();
  const day = d.getUTCDate();

  switch (timeframe) {
    case 'D':
      return Math.floor(Date.UTC(year, month, day + 1, 0, 0, 0) / 1000);
    case 'W':
      return bucketStartSec + 604800;
    case 'M':
      return Math.floor(Date.UTC(year, month + 1, 1, 0, 0, 0) / 1000);
    case '3M':
      return Math.floor(Date.UTC(year, month + 3, 1, 0, 0, 0) / 1000);
    case '6M':
      return Math.floor(Date.UTC(year, month + 6, 1, 0, 0, 0) / 1000);
    case '12M':
      return Math.floor(Date.UTC(year + 1, 0, 1, 0, 0, 0) / 1000);
    default:
      return bucketStartSec + tfSec;
  }
}

function selectPreferredBaseTimeframe(targetTf: Timeframe): Timeframe {
  const sec = TIMEFRAME_SECONDS[targetTf];
  if (sec <= 3600) return '1m';
  if (sec <= 14400) return '5m';
  if (sec <= 86400) return '15m';
  return '1h';
}

function normalizeAndSortBars(raw: readonly CandleBar[]): CandleBar[] {
  const map = new Map<number, CandleBar>();
  for (let i = 0; i < raw.length; i++) {
    const b = raw[i];
    if (
      Number.isFinite(b.time) &&
      Number.isFinite(b.open) &&
      Number.isFinite(b.high) &&
      Number.isFinite(b.low) &&
      Number.isFinite(b.close)
    ) {
      map.set(b.time, b);
    }
  }
  return Array.from(map.values()).sort((a, b) => a.time - b.time);
}

/**
 * Synthesizes target-timeframe candles strictly from base bars at or before `maxBaseTimeSec`.
 * Never reads any base bar with `time > maxBaseTimeSec` (strict 0 look-ahead guarantee).
 */
export function synthesizeBarsUpToTime(params: {
  baseBars: readonly CandleBar[];
  targetTimeframe: Timeframe;
  maxBaseTimeSec: number;
  olderFallbackBars?: readonly CandleBar[];
}): CandleBar[] {
  const { baseBars, targetTimeframe, maxBaseTimeSec, olderFallbackBars } = params;
  const result: CandleBar[] = [];

  if (baseBars.length === 0) {
    if (!olderFallbackBars) return result;
    for (let i = 0; i < olderFallbackBars.length; i++) {
      const b = olderFallbackBars[i];
      if (b.time <= maxBaseTimeSec) {
        result.push(b);
      } else {
        break;
      }
    }
    return result;
  }

  const firstBaseBucket = getBucketStartTime(baseBars[0].time, targetTimeframe);
  const firstBaseBucketEnd = getBucketEndTimeExclusive(firstBaseBucket, targetTimeframe);
  // [SIM-HIGH-19 | sim-5 #3] Preserve complete olderFallbackBars candle when baseBars starts mid-bucket (e.g. D bar when 15m starts at 10:00) and the full bucket is revealed
  const hasMidBucketBaseStart = baseBars[0].time > firstBaseBucket;
  const hasFallbackFirstBucket =
    Boolean(olderFallbackBars) &&
    olderFallbackBars!.some((b) => b.time === firstBaseBucket);
  const useFallbackForFirstBucket =
    hasMidBucketBaseStart &&
    hasFallbackFirstBucket &&
    maxBaseTimeSec >= firstBaseBucketEnd - 1;

  if (olderFallbackBars && olderFallbackBars.length > 0) {
    for (let i = 0; i < olderFallbackBars.length; i++) {
      const b = olderFallbackBars[i];
      if (
        (b.time < firstBaseBucket ||
          (useFallbackForFirstBucket && b.time === firstBaseBucket)) &&
        b.time <= maxBaseTimeSec
      ) {
        result.push(b);
      } else if (
        b.time > firstBaseBucket ||
        (!useFallbackForFirstBucket && b.time >= firstBaseBucket)
      ) {
        break;
      }
    }
  }

  let currentBucket = -1;
  let open = 0;
  let high = -Infinity;
  let low = Infinity;
  let close = 0;
  let volume = 0;
  let hasVolume = false;

  for (let i = 0; i < baseBars.length; i++) {
    const b = baseBars[i];
    if (b.time > maxBaseTimeSec) break;

    const bucket = getBucketStartTime(b.time, targetTimeframe);
    if (useFallbackForFirstBucket && bucket === firstBaseBucket) {
      continue;
    }
    if (bucket !== currentBucket) {
      if (currentBucket !== -1) {
        result.push(
          hasVolume
            ? { time: currentBucket, open, high, low, close, volume }
            : { time: currentBucket, open, high, low, close }
        );
      }
      currentBucket = bucket;
      open = b.open;
      high = b.high;
      low = b.low;
      close = b.close;
      hasVolume = b.volume !== undefined && Number.isFinite(b.volume);
      volume = hasVolume ? (b.volume as number) : 0;
    } else {
      if (b.high > high) high = b.high;
      if (b.low < low) low = b.low;
      close = b.close;
      if (b.volume !== undefined && Number.isFinite(b.volume)) {
        volume += b.volume;
        hasVolume = true;
      }
    }
  }

  if (currentBucket !== -1) {
    result.push(
      hasVolume
        ? { time: currentBucket, open, high, low, close, volume }
        : { time: currentBucket, open, high, low, close }
    );
  }

  return result;
}

export interface BarReplayEngineOptions {
  symbol: SymbolId;
  timeframe: Timeframe;
  timezone?: TimezoneId;
  loadBaseCandles?: (
    symbol: SymbolId,
    timeframe: Timeframe,
    limit?: number
  ) => Promise<CandleBar[]>;
  formatSeriesData?: (
    bars: readonly CandleBar[]
  ) => CandlestickData<UTCTimestamp>[];
  onLiveFeedGateChange?: (gated: boolean) => void;
  onReplayDataApplied?: (visibleBars: readonly CandleBar[]) => void;
  onError?: (message: string) => void;
}

function defaultFormatSeriesData(
  bars: readonly CandleBar[]
): CandlestickData<UTCTimestamp>[] {
  return bars.map((b) => ({
    time: b.time as UTCTimestamp,
    open: b.open,
    high: b.high,
    low: b.low,
    close: b.close,
  }));
}

async function defaultLoadBaseCandles(
  symbol: SymbolId,
  timeframe: Timeframe,
  limit = 2000
): Promise<CandleBar[]> {
  const res = await fetchCandlesWithCache({ symbol, timeframe, limit });
  return res.bars;
}

/**
 * Stateful Bar Replay engine compatible with React `useSyncExternalStore`,
 * Lightweight Charts v5.3.0 `series.update(bar, historicalUpdate)` / `series.pop(1)`,
 * multi-timeframe zero-look-ahead partial candle synthesis, and live WS feed gating.
 */
export class BarReplayEngine {
  private _chart: IChartApi | null = null;
  private _series: ISeriesApi<'Candlestick', Time> | null = null;
  private _cutPrimitive: ReplayCutCursorPrimitive;

  private _symbol: SymbolId;
  private _timeframe: Timeframe;
  private _timezone: TimezoneId;

  private _loadBaseCandles: (
    symbol: SymbolId,
    timeframe: Timeframe,
    limit?: number
  ) => Promise<CandleBar[]>;
  private _formatSeriesData: (
    bars: readonly CandleBar[]
  ) => CandlestickData<UTCTimestamp>[];
  private _onLiveFeedGateChange?: (gated: boolean) => void;
  private _onReplayDataApplied?: (visibleBars: readonly CandleBar[]) => void;
  private _onError?: (message: string) => void;

  private _status: ReplayStatus = 'idle';
  private _speed: ReplaySpeed = 1;
  private _isLoading = false;

  private _fullBarsByTf = new Map<Timeframe, CandleBar[]>();
  private _baseBars: CandleBar[] = [];
  private _baseTimeframe: Timeframe = '1m';
  private _visibleBars: CandleBar[] = [];
  private _futureTimelineBars: CandleBar[] = [];

  private _cutTime: number | null = null;
  private _revealCursorSec: number | null = null;

  private _liveQueue: Array<{ timeframe: Timeframe; bar: CandleBar }> = [];
  private _playTimer: number | null = null;
  private _wasGated = false;
  // [SIM-CRIT-03, SIM-CRIT-04 | sim-5 #1, sim-10 RACE-01] Monotonic sequence to invalidate stale in-flight async replay ops
  private _opSeq = 0;
  // [SIM-CRIT-03 | sim-5 #1] A TF change whose chart write was superseded by a newer switchTimeframe still owes one scroll reset; same-TF data refreshes (FullChartView re-calls switchTimeframe with cache/network bars) must preserve the user's scroll
  private _pendingTfScrollReset = false;

  private readonly _listeners = new Set<() => void>();
  private _snapshot: ReplaySnapshot;

  constructor(options: BarReplayEngineOptions) {
    this._symbol = options.symbol;
    this._timeframe = options.timeframe;
    this._timezone = options.timezone ?? 'America/New_York';
    this._loadBaseCandles = options.loadBaseCandles ?? defaultLoadBaseCandles;
    this._formatSeriesData = options.formatSeriesData ?? defaultFormatSeriesData;
    this._onLiveFeedGateChange = options.onLiveFeedGateChange;
    this._onReplayDataApplied = options.onReplayDataApplied;
    this._onError = options.onError;

    this._cutPrimitive = new ReplayCutCursorPrimitive({
      timeframe: this._timeframe,
      timezone: this._timezone,
    });

    this._snapshot = this.buildSnapshot();
  }

  public readonly subscribe = (listener: () => void): (() => void) => {
    this._listeners.add(listener);
    return () => {
      this._listeners.delete(listener);
    };
  };

  public readonly getSnapshot = (): ReplaySnapshot => {
    return this._snapshot;
  };

  public getCutCursorPrimitive(): ReplayCutCursorPrimitive {
    return this._cutPrimitive;
  }

  public getVisibleBars(): readonly CandleBar[] {
    return this._visibleBars;
  }

  public isReplayActive(): boolean {
    return this._status !== 'idle';
  }

  public isSelectingBar(): boolean {
    return this._status === 'selecting';
  }

  public setCallbacks(callbacks: {
    formatSeriesData?: BarReplayEngineOptions['formatSeriesData'];
    onLiveFeedGateChange?: BarReplayEngineOptions['onLiveFeedGateChange'];
    onReplayDataApplied?: BarReplayEngineOptions['onReplayDataApplied'];
    onError?: BarReplayEngineOptions['onError'];
  }): void {
    if (callbacks.formatSeriesData) {
      this._formatSeriesData = callbacks.formatSeriesData;
    }
    if (callbacks.onLiveFeedGateChange) {
      this._onLiveFeedGateChange = callbacks.onLiveFeedGateChange;
    }
    if (callbacks.onReplayDataApplied) {
      this._onReplayDataApplied = callbacks.onReplayDataApplied;
    }
    if (callbacks.onError) {
      this._onError = callbacks.onError;
    }
  }

  public attachChart(
    chart: IChartApi | null,
    series: ISeriesApi<'Candlestick', Time> | null
  ): void {
    if (this._series && this._series !== series) {
      try {
        this._series.detachPrimitive(this._cutPrimitive);
      } catch {
        // Series may already be removed
      }
    }
    this._chart = chart;
    this._series = series;
    if (series) {
      series.attachPrimitive(this._cutPrimitive);
      this._cutPrimitive.setBars(
        this._fullBarsByTf.get(this._timeframe) ?? this._visibleBars,
        this._timeframe
      );
    }
  }

  public setTimezone(timezone: TimezoneId): void {
    this._timezone = timezone;
    this._cutPrimitive.applyOptions({ timezone });
  }

  /**
   * Updates the engine's known full bars for the given symbol/timeframe.
   * When symbol changes while replay is active, exits replay cleanly first.
   */
  public setSeriesData(
    symbol: SymbolId,
    timeframe: Timeframe,
    fullBars: readonly CandleBar[]
  ): void {
    if (symbol !== this._symbol) {
      // [SIM-CRIT-03, SIM-CRIT-04 | sim-5 #1, sim-10 RACE-01] Invalidate in-flight replay ops and unlock live gate even if _status was still idle
      this._opSeq += 1;
      // [SIM-CRIT-04 | sim-10 RACE-01] Superseded op's finally will not clear the loading flag; clear it here even when idle & ungated (e.g. selectFirstAvailableDay in flight)
      this._isLoading = false;
      this._pendingTfScrollReset = false;
      if (this._status !== 'idle' || this._wasGated) {
        this.resetInternalState(true);
      }
      this._symbol = symbol;
      this._timeframe = timeframe;
      this._fullBarsByTf.clear();
      this._baseBars = [];
    } else {
      this._timeframe = timeframe;
    }

    const clean = normalizeAndSortBars(fullBars);
    this._fullBarsByTf.set(timeframe, clean);
    if (timeframe === this._baseTimeframe && clean.length >= this._baseBars.length) {
      this._baseBars = clean;
    }
    this._cutPrimitive.setBars(clean, timeframe);
    if (this._status === 'idle') {
      this._visibleBars = clean;
    }
    this.emitSnapshot();
  }

  /**
   * Gates live WebSocket bar updates during active replay so they are buffered
   * in the background queue instead of being written to the chart.
   */
  public enqueueLiveBar(
    symbol: SymbolId,
    timeframe: Timeframe,
    bar: CandleBar
  ): boolean {
    if (this._status === 'idle') return false;
    if (symbol !== this._symbol) return false;

    const lastIdx = this._liveQueue.length - 1;
    if (
      lastIdx >= 0 &&
      this._liveQueue[lastIdx].timeframe === timeframe &&
      this._liveQueue[lastIdx].bar.time === bar.time
    ) {
      this._liveQueue[lastIdx] = { timeframe, bar };
    } else {
      this._liveQueue.push({ timeframe, bar });
    }
    this.emitSnapshot();
    return true;
  }

  /**
   * Phase A: enters bar selection mode (`selecting`), showing the blue vertical
   * cut line + scissors icon + right-side dimmed future curtain.
   */
  public enterSelectBarMode(): void {
    // [SIM-CRIT-03 | sim-5 #1] Bump opSeq so prior in-flight cut/switch ops do not overwrite selecting state
    this._opSeq += 1;
    // [SIM-CRIT-03 | sim-5 #1] Superseded op's finally skips _isLoading reset (seq mismatch), so clear it here
    this._isLoading = false;
    this.stopPlayTimer();
    const activeBars = this._fullBarsByTf.get(this._timeframe) ?? [];

    // Restore full bars while user chooses a cut point so all history is visible
    if (this._series && activeBars.length > 0 && this._visibleBars.length !== activeBars.length) {
      this._series.setData(this._formatSeriesData(activeBars));
      this._onReplayDataApplied?.(activeBars);
    }

    this._status = 'selecting';
    this.setLiveFeedGate(true);
    this._cutPrimitive.setBars(activeBars, this._timeframe);
    this._cutPrimitive.setActive(true);
    this.emitSnapshot();
  }

  public cancelSelectBarMode(): void {
    if (this._status !== 'selecting') return;
    if (this._cutTime !== null && this._revealCursorSec !== null) {
      // [SIM-HIGH-18 | sim-5 #2] Recompute slices for active timeframe before restoring paused state
      this.recomputeReplaySlices();
      this._cutPrimitive.setActive(false);
      this._status = 'paused';
      this.applyVisibleBarsToChart(false);
      this.emitSnapshot();
      return;
    }
    this.exitToRealTime();
  }

  /**
   * Phase B: cuts chart history at `ts` (Unix seconds) with 0 look-ahead.
   */
  public async cutAtTimestamp(ts: number): Promise<void> {
    // [SIM-CRIT-04 | sim-10 RACE-01] Capture opSeq & symbol to abort stale async completions
    const mySeq = ++this._opSeq;
    const mySymbol = this._symbol;
    // [SIM-CRIT-04 | sim-10 RACE-01] Also capture TF: an idle-mode setSeriesData(sameSymbol, otherTf) does not bump opSeq
    const myTf = this._timeframe;
    this.stopPlayTimer();
    this._isLoading = true;
    this.emitSnapshot();

    try {
      this.setLiveFeedGate(true);
      this._cutPrimitive.setActive(false);

      await this.ensureBarsForTimeframe(myTf, mySeq, mySymbol);
      if (this.isStaleOp(mySeq, mySymbol)) return;
      await this.ensureBaseBarsForTimeframe(myTf, mySeq, mySymbol);
      if (this.isStaleOp(mySeq, mySymbol)) return;
      if (this._timeframe !== myTf) {
        // [SIM-CRIT-04 | sim-10 RACE-01] TF changed under us without a newer op taking ownership: abort and release the gate if replay never started
        if (this._status === 'idle') this.setLiveFeedGate(false);
        return;
      }

      const fullTfBars = this._fullBarsByTf.get(this._timeframe) ?? [];
      if (fullTfBars.length === 0 && this._baseBars.length === 0) {
        // [SIM-MED-16 | sim-5 #4] Empty dataset: fully reset (status, cut primitive, gate) instead of a partial idle flip
        this.resetInternalState(true);
        this._visibleBars = fullTfBars;
        this.emitSnapshot();
        return;
      }

      const earliest = this.getEarliestTime(fullTfBars);
      const latest = this.getLatestTime(fullTfBars);
      const clampedTs =
        earliest !== null && latest !== null
          ? Math.max(earliest, Math.min(latest, ts))
          : ts;

      // Align cut cursor to the end of the selected bar (or exact timestamp for finer base bars)
      const matchedTfBar = this.findNearestBarAtOrBefore(fullTfBars, clampedTs);
      const cutBarTime = matchedTfBar ? matchedTfBar.time : clampedTs;
      const revealEnd =
        this._baseBars.length > 0
          ? getBucketEndTimeExclusive(cutBarTime, this._timeframe) - 1
          : cutBarTime;

      this._cutTime = cutBarTime;
      this._revealCursorSec = Math.max(cutBarTime, revealEnd);

      this.recomputeReplaySlices();

      if (this._chart) {
        this._chart.timeScale().applyOptions({
          shiftVisibleRangeOnNewBar: true,
        });
      }

      this._status = 'paused';
      this.applyVisibleBarsToChart(true);
      this.emitSnapshot();
    } catch (err) {
      if (this.isStaleOp(mySeq, mySymbol)) return;
      this._onError?.(
        err instanceof Error ? err.message : 'Failed to initialize bar replay'
      );
      this.emitSnapshot();
    } finally {
      if (this._opSeq === mySeq && this._symbol === mySymbol) {
        this._isLoading = false;
        this.emitSnapshot();
      }
    }
  }

  /**
   * Jumps directly to the earliest available historical day in the loaded dataset.
   */
  public async selectFirstAvailableDay(): Promise<void> {
    // [SIM-CRIT-04 | sim-10 RACE-01] Capture opSeq & symbol before async fetches
    const mySeq = ++this._opSeq;
    const mySymbol = this._symbol;
    this._isLoading = true;
    this.emitSnapshot();
    try {
      const myTf = this._timeframe;
      await this.ensureBarsForTimeframe(myTf, mySeq, mySymbol);
      if (this.isStaleOp(mySeq, mySymbol)) return;
      await this.ensureBaseBarsForTimeframe(myTf, mySeq, mySymbol);
      if (this.isStaleOp(mySeq, mySymbol)) return;
      const fullTfBars = this._fullBarsByTf.get(this._timeframe) ?? [];
      const earliest = this.getEarliestTime(fullTfBars);
      if (earliest === null) {
        // [SIM-MED-16 | sim-5 #4] Exit selecting mode cleanly when dataset is empty
        this.resetInternalState(true);
        this.emitSnapshot();
        return;
      }
      // Keep at least a handful of initial bars if possible, or the very first bar
      const targetBar =
        fullTfBars.length > 10 ? fullTfBars[Math.min(10, fullTfBars.length - 1)] : fullTfBars[0];
      await this.cutAtTimestamp(targetBar ? targetBar.time : earliest);
    } finally {
      if (this._opSeq === mySeq && this._symbol === mySymbol) {
        this._isLoading = false;
        this.emitSnapshot();
      }
    }
  }

  /**
   * Switches active replay timeframe while reconstructing partial forming candles
   * strictly from revealed base bars (zero look-ahead).
   */
  public async switchTimeframe(
    tf: Timeframe,
    preloadedFullBars?: readonly CandleBar[]
  ): Promise<void> {
    if (tf === this._timeframe && !preloadedFullBars) return;

    // [SIM-CRIT-03 | sim-5 #1] Bump opSeq and capture symbol so exit/symbol-change/newer-switch cancels stale awaits
    const mySeq = ++this._opSeq;
    const mySymbol = this._symbol;
    const wasPlaying = this._status === 'playing';
    // [SIM-CRIT-03 | sim-5 #1] Reset scroll only on a real TF change (or one still owed by a superseded call), not on same-TF bar refreshes
    if (tf !== this._timeframe) {
      this._pendingTfScrollReset = true;
    }
    this.stopPlayTimer();

    if (preloadedFullBars) {
      this._fullBarsByTf.set(tf, normalizeAndSortBars(preloadedFullBars));
    }

    this._timeframe = tf;

    if (this._status === 'idle') {
      // [SIM-CRIT-04 | sim-10 RACE-01] Bumping opSeq aborted any idle in-flight cut; clear its loading flag and live gate so they are not left stuck
      this._isLoading = false;
      this._pendingTfScrollReset = false;
      this.setLiveFeedGate(false);
      this.emitSnapshot();
      return;
    }

    this._isLoading = true;
    this.emitSnapshot();

    try {
      await this.ensureBarsForTimeframe(tf, mySeq, mySymbol);
      if (this.isStaleOp(mySeq, mySymbol)) return;
      await this.ensureBaseBarsForTimeframe(tf, mySeq, mySymbol);
      if (this.isStaleOp(mySeq, mySymbol)) return;

      const resetScroll = this._pendingTfScrollReset;
      if (this._status === 'selecting') {
        const tfBars = this._fullBarsByTf.get(tf) ?? [];
        this._cutPrimitive.setBars(tfBars, tf);
        this.applySeriesBars(tfBars, resetScroll);
        this._onReplayDataApplied?.(tfBars);
        this._pendingTfScrollReset = false;
      } else if (this._revealCursorSec !== null) {
        this.recomputeReplaySlices();
        this.applyVisibleBarsToChart(resetScroll);
        this._pendingTfScrollReset = false;
      }

      // [SIM-CRIT-03 | sim-5 #1] Only resume playback if pause()/exitToRealTime() did not change _status during await
      if (wasPlaying && this._status === 'playing') {
        this._status = 'playing';
        this.startPlayTimer();
      }
    } catch (err) {
      if (this.isStaleOp(mySeq, mySymbol)) return;
      // [SIM-CRIT-03 | sim-5 #1] Timer was stopped above; do not leave a timer-less 'playing' status behind
      if (this._status === 'playing') {
        this._status = 'paused';
      }
      this._onError?.(
        err instanceof Error ? err.message : 'Failed to switch replay timeframe'
      );
    } finally {
      if (this._opSeq === mySeq && this._symbol === mySymbol) {
        this._isLoading = false;
        this.emitSnapshot();
      }
    }
  }

  /**
   * Advances replay by 1 bar using Lightweight Charts v5.3.0 `series.update(bar, historicalUpdate)`
   * and preserves/tracks viewport position via `scrollPosition` / `scrollToPosition`.
   */
  public stepForward(): boolean {
    if (this._status === 'idle' || this._status === 'selecting') return false;
    if (this._futureTimelineBars.length === 0) {
      if (this._status === 'playing') {
        this.pause();
      }
      return false;
    }

    const nextBar = this._futureTimelineBars.shift()!;
    const prevLast =
      this._visibleBars.length > 0
        ? this._visibleBars[this._visibleBars.length - 1]
        : null;

    const isPartialCompletion =
      prevLast !== null && nextBar.time === prevLast.time;

    if (isPartialCompletion) {
      this._visibleBars[this._visibleBars.length - 1] = nextBar;
    } else {
      this._visibleBars.push(nextBar);
    }

    this._revealCursorSec = Math.max(
      this._revealCursorSec ?? nextBar.time,
      getBucketEndTimeExclusive(nextBar.time, this._timeframe) - 1
    );

    if (this._series && this._chart) {
      const timeScale = this._chart.timeScale();
      const prevScrollPos = timeScale.scrollPosition();
      const formatted = this._formatSeriesData(
        isPartialCompletion && this._visibleBars.length >= 2
          ? [this._visibleBars[this._visibleBars.length - 2], nextBar]
          : [nextBar]
      );
      const point = formatted[formatted.length - 1];
      if (point) {
        // v5.3.0 `series.update(bar, historicalUpdate)`
        this._series.update(point, isPartialCompletion);
      }
      if (Number.isFinite(prevScrollPos) && prevScrollPos < -2) {
        timeScale.scrollToPosition(prevScrollPos, false);
      }
    }

    this._onReplayDataApplied?.(this._visibleBars);

    if (this._futureTimelineBars.length === 0 && this._status === 'playing') {
      this._status = 'paused';
      this.stopPlayTimer();
    }

    this.emitSnapshot();
    return true;
  }

  /**
   * Steps backward by 1 bar using Lightweight Charts v5.3.0 `series.pop(1)`.
   */
  public stepBackward(): boolean {
    if (this._status === 'idle' || this._status === 'selecting') return false;
    if (this._visibleBars.length <= 1) return false;

    this.pause();

    const removed = this._visibleBars.pop()!;
    this._futureTimelineBars.unshift(removed);

    const newLast = this._visibleBars[this._visibleBars.length - 1];
    this._revealCursorSec = newLast
      ? getBucketEndTimeExclusive(newLast.time, this._timeframe) - 1
      : null;

    if (this._series && this._chart) {
      const timeScale = this._chart.timeScale();
      const prevScrollPos = timeScale.scrollPosition();
      this._series.pop(1);
      if (Number.isFinite(prevScrollPos) && prevScrollPos < -1) {
        timeScale.scrollToPosition(prevScrollPos, false);
      }
    }

    this._onReplayDataApplied?.(this._visibleBars);
    this.emitSnapshot();
    return true;
  }

  public play(): void {
    if (this._status === 'idle') {
      this.enterSelectBarMode();
      return;
    }
    if (this._status === 'selecting') return;
    if (this._futureTimelineBars.length === 0) return;
    if (this._status === 'playing') return;

    this._status = 'playing';
    this.startPlayTimer();
    this.emitSnapshot();
  }

  public pause(): void {
    this.stopPlayTimer();
    if (this._status === 'playing') {
      this._status = 'paused';
      this.emitSnapshot();
    }
  }

  public togglePlay(): void {
    if (this._status === 'playing') {
      this.pause();
    } else {
      this.play();
    }
  }

  public setSpeed(speed: ReplaySpeed): void {
    if (this._speed === speed) return;
    this._speed = speed;
    if (this._status === 'playing') {
      this.stopPlayTimer();
      this.startPlayTimer();
    }
    this.emitSnapshot();
  }

  /**
   * Exits Bar Replay, flushes queued live WS bars onto the chart dataset,
   * restores `shiftVisibleRangeOnNewBar`, and reopens the live WS feed gate.
   */
  public exitToRealTime(): void {
    // [SIM-CRIT-03 | sim-5 #1] Bump opSeq so any in-flight switchTimeframe/cutAtTimestamp cannot resurrect replay
    this._opSeq += 1;
    this._isLoading = false;
    this._pendingTfScrollReset = false;
    this.stopPlayTimer();
    this._cutPrimitive.setActive(false);

    // Flush buffered live WS updates accumulated during replay
    if (this._liveQueue.length > 0) {
      for (let i = 0; i < this._liveQueue.length; i++) {
        const queued = this._liveQueue[i];
        const existing = this._fullBarsByTf.get(queued.timeframe);
        if (existing) {
          this.mergeBarIntoList(existing, queued.bar);
        }
        if (queued.timeframe === this._baseTimeframe) {
          this.mergeBarIntoList(this._baseBars, queued.bar);
        }
      }
      this._liveQueue = [];
    }

    const restoredBars = this._fullBarsByTf.get(this._timeframe) ?? [];
    this._visibleBars = restoredBars.slice();
    this._futureTimelineBars = [];
    this._cutTime = null;
    this._revealCursorSec = null;
    this._status = 'idle';

    if (this._chart && this._series) {
      this._series.setData(this._formatSeriesData(restoredBars));
      const timeScale = this._chart.timeScale();
      timeScale.applyOptions({ shiftVisibleRangeOnNewBar: true });
      timeScale.scrollToRealTime();
    }

    this._onReplayDataApplied?.(restoredBars);
    this.setLiveFeedGate(false);
    this.emitSnapshot();
  }

  public dispose(): void {
    this._opSeq += 1;
    this.stopPlayTimer();
    this._cutPrimitive.setActive(false);
    if (this._series) {
      try {
        this._series.detachPrimitive(this._cutPrimitive);
      } catch {
        // Ignore cleanup errors
      }
    }
    this._listeners.clear();
  }

  // ---------------------------------------------------------------------------
  // Internals
  // ---------------------------------------------------------------------------

  private resetInternalState(notifyGate: boolean): void {
    this.stopPlayTimer();
    this._isLoading = false;
    this._cutPrimitive.setActive(false);
    this._liveQueue = [];
    this._visibleBars = [];
    this._futureTimelineBars = [];
    this._cutTime = null;
    this._revealCursorSec = null;
    this._status = 'idle';
    if (notifyGate) {
      this.setLiveFeedGate(false);
    }
  }

  private setLiveFeedGate(gated: boolean): void {
    if (this._wasGated === gated) return;
    this._wasGated = gated;
    this._onLiveFeedGateChange?.(gated);
  }

  private startPlayTimer(): void {
    this.stopPlayTimer();
    const interval = SPEED_INTERVAL_MS[this._speed] ?? 1000;
    this._playTimer = window.setInterval(() => {
      if (this._status !== 'playing') {
        this.stopPlayTimer();
        return;
      }
      const advanced = this.stepForward();
      if (!advanced) {
        this.pause();
      }
    }, interval);
  }

  private stopPlayTimer(): void {
    if (this._playTimer !== null) {
      window.clearInterval(this._playTimer);
      this._playTimer = null;
    }
  }

  // [SIM-CRIT-03, SIM-CRIT-04 | sim-5 #1, sim-10 RACE-01] True when a newer op (exit, select, switch, cut, symbol change) superseded this one
  private isStaleOp(seq: number, symbol: SymbolId): boolean {
    return this._opSeq !== seq || this._symbol !== symbol;
  }

  private async ensureBarsForTimeframe(
    tf: Timeframe,
    seq: number,
    symbol: SymbolId
  ): Promise<void> {
    const existing = this._fullBarsByTf.get(tf);
    if (existing && existing.length > 0) return;
    try {
      const bars = await this._loadBaseCandles(symbol, tf, 2000);
      // [SIM-CRIT-04 | sim-10 RACE-01] Never write another symbol's bars into the (cleared) cache after a symbol switch
      if (this._symbol !== symbol) return;
      const current = this._fullBarsByTf.get(tf);
      if (current && current.length > 0) return; // setSeriesData/preload delivered fresher bars meanwhile
      this._fullBarsByTf.set(tf, normalizeAndSortBars(bars));
    } catch (err) {
      // [SIM-MED-17 | sim-5 #5] Surface loadBaseCandles errors (only for the op still in charge) instead of silently swallowing
      if (this.isStaleOp(seq, symbol)) return;
      this._onError?.(
        err instanceof Error ? err.message : 'Failed to load replay candles'
      );
    }
  }

  private async ensureBaseBarsForTimeframe(
    targetTf: Timeframe,
    seq: number,
    symbol: SymbolId
  ): Promise<void> {
    const preferred = selectPreferredBaseTimeframe(targetTf);
    if (
      this._baseBars.length > 0 &&
      TIMEFRAME_SECONDS[this._baseTimeframe] <= TIMEFRAME_SECONDS[preferred]
    ) {
      return;
    }

    const cachedSame = this._fullBarsByTf.get(preferred);
    if (cachedSame && cachedSame.length > 0) {
      this._baseTimeframe = preferred;
      this._baseBars = cachedSame;
      return;
    }

    try {
      const bars = await this._loadBaseCandles(symbol, preferred, 3000);
      // [SIM-CRIT-04 | sim-10 RACE-01] Discard base bars that resolve after a symbol switch
      if (this._symbol !== symbol) return;
      const clean = normalizeAndSortBars(bars);
      if (this.isStaleOp(seq, symbol)) {
        // [SIM-CRIT-03 | sim-5 #1] A superseded switch must not replace the base chosen by the newer op; keep it only as cache
        if (clean.length > 0 && !(this._fullBarsByTf.get(preferred)?.length)) {
          this._fullBarsByTf.set(preferred, clean);
        }
        return;
      }
      if (clean.length > 0) {
        this._baseTimeframe = preferred;
        this._baseBars = clean;
        this._fullBarsByTf.set(preferred, clean);
        return;
      }
    } catch (err) {
      // [SIM-MED-17 | sim-5 #5] Report base timeframe fetch failure while still allowing targetTf fallback
      if (this.isStaleOp(seq, symbol)) return;
      this._onError?.(
        err instanceof Error ? err.message : 'Failed to load replay base candles'
      );
    }

    const fallback = this._fullBarsByTf.get(targetTf) ?? [];
    if (fallback.length > 0 && this._baseBars.length === 0) {
      this._baseTimeframe = targetTf;
      this._baseBars = fallback;
    }
  }

  private recomputeReplaySlices(): void {
    const tf = this._timeframe;
    const fullTfBars = this._fullBarsByTf.get(tf) ?? [];
    const cursor = this._revealCursorSec ?? Number.MAX_SAFE_INTEGER;

    const canSynthesizeFromBase =
      this._baseBars.length > 0 &&
      TIMEFRAME_SECONDS[this._baseTimeframe] < TIMEFRAME_SECONDS[tf];

    if (canSynthesizeFromBase) {
      const partialVisible = synthesizeBarsUpToTime({
        baseBars: this._baseBars,
        targetTimeframe: tf,
        maxBaseTimeSec: cursor,
        olderFallbackBars: fullTfBars,
      });

      const fullMerged = synthesizeBarsUpToTime({
        baseBars: this._baseBars,
        targetTimeframe: tf,
        maxBaseTimeSec: Number.MAX_SAFE_INTEGER,
        olderFallbackBars: fullTfBars,
      });

      const lastVis = partialVisible[partialVisible.length - 1];
      const future: CandleBar[] = [];
      for (let i = 0; i < fullMerged.length; i++) {
        const b = fullMerged[i];
        if (!lastVis || b.time > lastVis.time) {
          future.push(b);
        } else if (
          b.time === lastVis.time &&
          (b.high !== lastVis.high ||
            b.low !== lastVis.low ||
            b.close !== lastVis.close ||
            b.open !== lastVis.open ||
            // [SIM-LOW-04 | sim-5 #6] Detect volume-only partial candle updates
            b.volume !== lastVis.volume)
        ) {
          // Next step completes the partial forming bar before moving forward
          future.push(b);
        }
      }

      this._visibleBars = partialVisible;
      this._futureTimelineBars = future;
      return;
    }

    // Direct timeframe slicing when baseTF == targetTF or finer base data not needed
    const source =
      fullTfBars.length > 0
        ? fullTfBars
        : synthesizeBarsUpToTime({
            baseBars: this._baseBars,
            targetTimeframe: tf,
            maxBaseTimeSec: Number.MAX_SAFE_INTEGER,
          });

    const visible: CandleBar[] = [];
    const future: CandleBar[] = [];
    for (let i = 0; i < source.length; i++) {
      const b = source[i];
      if (b.time <= cursor) {
        visible.push(b);
      } else {
        future.push(b);
      }
    }

    if (visible.length === 0 && future.length > 0) {
      visible.push(future.shift()!);
    }

    this._visibleBars = visible;
    this._futureTimelineBars = future;
  }

  private applyVisibleBarsToChart(resetScroll: boolean): void {
    this.applySeriesBars(this._visibleBars, resetScroll);
    this._onReplayDataApplied?.(this._visibleBars);
  }

  private applySeriesBars(bars: readonly CandleBar[], resetScroll: boolean): void {
    if (!this._series || !this._chart) return;
    const prevScrollPos = this._chart.timeScale().scrollPosition();
    this._series.setData(this._formatSeriesData(bars));
    if (resetScroll) {
      this._chart.timeScale().scrollToPosition(0, false);
    } else if (Number.isFinite(prevScrollPos)) {
      this._chart.timeScale().scrollToPosition(prevScrollPos, false);
    }
  }

  private mergeBarIntoList(list: CandleBar[], bar: CandleBar): void {
    if (list.length === 0) {
      list.push(bar);
      return;
    }
    const last = list[list.length - 1];
    if (bar.time === last.time) {
      list[list.length - 1] = bar;
    } else if (bar.time > last.time) {
      list.push(bar);
    }
  }

  private findNearestBarAtOrBefore(
    bars: readonly CandleBar[],
    ts: number
  ): CandleBar | null {
    if (bars.length === 0) return null;
    if (ts <= bars[0].time) return bars[0];
    if (ts >= bars[bars.length - 1].time) return bars[bars.length - 1];

    let lo = 0;
    let hi = bars.length - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (bars[mid].time <= ts) lo = mid;
      else hi = mid;
    }
    return bars[lo];
  }

  private getEarliestTime(fullTfBars: readonly CandleBar[]): number | null {
    const tfMin = fullTfBars.length > 0 ? fullTfBars[0].time : null;
    const baseMin = this._baseBars.length > 0 ? this._baseBars[0].time : null;
    if (tfMin !== null && baseMin !== null) return Math.min(tfMin, baseMin);
    return tfMin ?? baseMin;
  }

  private getLatestTime(fullTfBars: readonly CandleBar[]): number | null {
    const tfMax =
      fullTfBars.length > 0 ? fullTfBars[fullTfBars.length - 1].time : null;
    const baseMax =
      this._baseBars.length > 0
        ? this._baseBars[this._baseBars.length - 1].time
        : null;
    if (tfMax !== null && baseMax !== null) return Math.max(tfMax, baseMax);
    return tfMax ?? baseMax;
  }

  private buildSnapshot(): ReplaySnapshot {
    const fullTfBars = this._fullBarsByTf.get(this._timeframe) ?? [];
    const totalBars = this._visibleBars.length + this._futureTimelineBars.length;
    const currentIndex =
      this._status === 'idle' ? -1 : Math.max(0, this._visibleBars.length - 1);
    const currentTime =
      this._status !== 'idle' && this._visibleBars.length > 0
        ? this._visibleBars[this._visibleBars.length - 1].time
        : null;

    return {
      status: this._status,
      active: this._status !== 'idle',
      symbol: this._symbol,
      timeframe: this._timeframe,
      cutTime: this._cutTime,
      currentTime,
      currentIndex,
      totalBars,
      canStepBackward:
        (this._status === 'paused' || this._status === 'playing') &&
        this._visibleBars.length > 1,
      canStepForward:
        (this._status === 'paused' || this._status === 'playing') &&
        this._futureTimelineBars.length > 0,
      speed: this._speed,
      isLoading: this._isLoading,
      liveQueueSize: this._liveQueue.length,
      earliestAvailableTime: this.getEarliestTime(fullTfBars),
      latestAvailableTime: this.getLatestTime(fullTfBars),
    };
  }

  private emitSnapshot(): void {
    this._snapshot = this.buildSnapshot();
    for (const listener of this._listeners) {
      listener();
    }
  }
}
