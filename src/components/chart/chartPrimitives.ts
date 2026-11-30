import type {
  Coordinate,
  IChartApiBase,
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  ISeriesApi,
  ISeriesPrimitive,
  ISeriesPrimitiveAxisView,
  Logical,
  PrimitivePaneViewZOrder,
  SeriesAttachedParameter,
  SeriesType,
  Time,
  UTCTimestamp,
} from 'lightweight-charts';
import type { CanvasRenderingTarget2D } from 'fancy-canvas';
import { TIMEFRAME_SECONDS } from '../../constants/symbols.ts';
import { fractionalLogicalToX } from './logicalCoord.ts';
import type { CandleBar, ChartDrawing, SymbolId, Timeframe, TimezoneId } from '../../types/market.ts';
import { getInstrumentMeta } from './chartSettings.ts';
import { formatCrosshairTime, isIntradayTimeframe } from './chartTimezone.ts';
import { renderDrawingsOnCanvas, type ChartGeometryContext } from './drawings.ts';

interface BitmapPositionLength {
  position: number;
  length: number;
}

/**
 * Computes pixel-aligned bitmap coordinate & thickness for a 1D line (matching Lightweight Charts).
 */
function alignBitmapLine(
  mediaCoord: number,
  pixelRatio: number,
  widthMedia = 1
): BitmapPositionLength {
  const widthBitmap = Math.max(1, Math.floor(widthMedia * pixelRatio));
  const halfWidthBitmap = Math.floor(widthBitmap * 0.5);
  const centerBitmap = Math.round(mediaCoord * pixelRatio);
  return {
    position: centerBitmap - halfWidthBitmap,
    length: widthBitmap,
  };
}

/**
 * Computes integer bitmap start & width between two media coordinates.
 */
function alignBitmapBox(
  pos1Media: number,
  pos2Media: number,
  pixelRatio: number
): BitmapPositionLength {
  const p1 = Math.round(pos1Media * pixelRatio);
  const p2 = Math.round(pos2Media * pixelRatio);
  const left = Math.min(p1, p2);
  const right = Math.max(p1, p2);
  return {
    position: left,
    length: Math.max(0, right - left),
  };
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

// -----------------------------------------------------------------------------
// 1. ViewportSyncPrimitive
// -----------------------------------------------------------------------------

const EMPTY_PANE_VIEWS: readonly IPrimitivePaneView[] = [];

/**
 * Lightweight series primitive that triggers `onSync()` inside Lightweight Charts'
 * `updateAllViews()` phase so vertical price-scale drags, autoscale transitions,
 * kinetic scroll, and resize immediately re-align external canvas overlays and
 * inline editors in the very same frame.
 */
export class ViewportSyncPrimitive implements ISeriesPrimitive<Time> {
  private _onSync: () => void;
  private _attached = false;
  private _requestUpdate: (() => void) | null = null;

  constructor(onSync: () => void) {
    this._onSync = onSync;
  }

  public setOnSync(onSync: () => void): void {
    this._onSync = onSync;
  }

  public requestSync(): void {
    this._requestUpdate?.();
  }

  public attached(param: SeriesAttachedParameter<Time, SeriesType>): void {
    this._attached = true;
    this._requestUpdate = param.requestUpdate;
  }

  public detached(): void {
    this._attached = false;
    this._requestUpdate = null;
  }

  public updateAllViews(): void {
    if (!this._attached) return;
    this._onSync();
  }

  public paneViews(): readonly IPrimitivePaneView[] {
    return EMPTY_PANE_VIEWS;
  }
}

// -----------------------------------------------------------------------------
// 2. SessionHighlightPrimitive (zOrder: 'bottom')
// -----------------------------------------------------------------------------

export interface SessionHighlightOptions {
  symbol: SymbolId;
  timeframe: Timeframe;
  showSessionBreaks: boolean;
  highlightExtendedHours: boolean;
  ethShadeColor: string;
  sessionBreakColor: string;
}

interface EthBand {
  startX: number;
  endX: number;
}

interface LocalSessionParts {
  sessionDayKey: number;
  minuteOfDay: number;
}

const MAX_LOCAL_PARTS_CACHE = 12_000;
const exchangeFormatterCache = new Map<TimezoneId, Intl.DateTimeFormat>();

function getExchangeDateTimeFormatter(timezone: TimezoneId): Intl.DateTimeFormat {
  let fmt = exchangeFormatterCache.get(timezone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    exchangeFormatterCache.set(timezone, fmt);
  }
  return fmt;
}

function parseLocalSessionParts(
  timeSec: number,
  timezone: TimezoneId,
  sessionBreakMinute: number
): LocalSessionParts {
  const fmt = getExchangeDateTimeFormatter(timezone);
  const parts = fmt.formatToParts(new Date(timeSec * 1000));
  let year = 1970;
  let month = 1;
  let day = 1;
  let hour = 0;
  let minute = 0;

  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (p.type === 'year') year = Number(p.value);
    else if (p.type === 'month') month = Number(p.value);
    else if (p.type === 'day') day = Number(p.value);
    else if (p.type === 'hour') hour = Number(p.value) % 24;
    else if (p.type === 'minute') minute = Number(p.value);
  }

  const minuteOfDay = hour * 60 + minute;
  const daySerial = Math.floor(Date.UTC(year, month - 1, day) / 86_400_000);
  const sessionDayKey =
    sessionBreakMinute > 0 && minuteOfDay >= sessionBreakMinute
      ? daySerial + 1
      : daySerial;

  return { sessionDayKey, minuteOfDay };
}

class SessionHighlightRenderer implements IPrimitivePaneRenderer {
  private _ethBands: EthBand[] = [];
  private _breakXs: number[] = [];
  private _ethColor = 'rgba(41, 98, 255, 0.06)';
  private _breakColor = 'rgba(120, 134, 150, 0.28)';

  public setData(
    ethBands: EthBand[],
    breakXs: number[],
    ethColor: string,
    breakColor: string
  ): void {
    this._ethBands = ethBands;
    this._breakXs = breakXs;
    this._ethColor = ethColor;
    this._breakColor = breakColor;
  }

  public draw(target: CanvasRenderingTarget2D): void {
    if (this._ethBands.length === 0 && this._breakXs.length === 0) return;

    target.useBitmapCoordinateSpace(({ context: ctx, bitmapSize, horizontalPixelRatio }) => {
      const h = bitmapSize.height;
      if (h <= 0) return;

      if (this._ethBands.length > 0) {
        ctx.fillStyle = this._ethColor;
        for (let i = 0; i < this._ethBands.length; i++) {
          const band = this._ethBands[i];
          const box = alignBitmapBox(band.startX, band.endX, horizontalPixelRatio);
          if (box.length > 0) {
            ctx.fillRect(box.position, 0, box.length, h);
          }
        }
      }

      if (this._breakXs.length > 0) {
        ctx.save();
        ctx.strokeStyle = this._breakColor;
        const dashOn = Math.max(2, Math.round(4 * horizontalPixelRatio));
        ctx.setLineDash([dashOn, dashOn]);
        for (let i = 0; i < this._breakXs.length; i++) {
          const line = alignBitmapLine(this._breakXs[i], horizontalPixelRatio, 1);
          const cx = line.position + line.length * 0.5;
          ctx.lineWidth = line.length;
          ctx.beginPath();
          ctx.moveTo(cx, 0);
          ctx.lineTo(cx, h);
          ctx.stroke();
        }
        ctx.restore();
      }
    });
  }
}

class SessionHighlightPaneView implements IPrimitivePaneView {
  private readonly _renderer = new SessionHighlightRenderer();

  public update(
    ethBands: EthBand[],
    breakXs: number[],
    ethColor: string,
    breakColor: string
  ): void {
    this._renderer.setData(ethBands, breakXs, ethColor, breakColor);
  }

  public zOrder(): PrimitivePaneViewZOrder {
    return 'bottom';
  }

  public renderer(): IPrimitivePaneRenderer | null {
    return this._renderer;
  }
}

/**
 * Renders Extended Trading Hours (ETH) shaded background bands (run-length merged into
 * integer bitmap `fillRect` spans) and daily session break lines on intraday timeframes.
 */
export class SessionHighlightPrimitive implements ISeriesPrimitive<Time> {
  private _options: SessionHighlightOptions;
  private _chart: IChartApiBase<Time> | null = null;
  private _series: ISeriesApi<SeriesType, Time> | null = null;
  private _requestUpdate: (() => void) | null = null;
  private _bars: readonly CandleBar[] | null = null;
  private readonly _paneView = new SessionHighlightPaneView();
  private readonly _paneViews: readonly IPrimitivePaneView[] = [this._paneView];
  private readonly _partsCache = new Map<number, LocalSessionParts>();
  private _partsCacheKey = '';

  constructor(options: SessionHighlightOptions) {
    this._options = { ...options };
  }

  public attached(param: SeriesAttachedParameter<Time, SeriesType>): void {
    this._chart = param.chart;
    this._series = param.series;
    this._requestUpdate = param.requestUpdate;
  }

  public detached(): void {
    this._chart = null;
    this._series = null;
    this._requestUpdate = null;
    this._partsCache.clear();
  }

  public applyOptions(partial: Partial<SessionHighlightOptions>): void {
    const prevSymbol = this._options.symbol;
    this._options = { ...this._options, ...partial };
    if (partial.symbol && partial.symbol !== prevSymbol) {
      this._partsCache.clear();
    }
    this._requestUpdate?.();
  }

  public setBars(bars: readonly CandleBar[]): void {
    this._bars = bars;
    this._requestUpdate?.();
  }

  private getSessionParts(
    timeSec: number,
    timezone: TimezoneId,
    sessionBreakMinute: number
  ): LocalSessionParts {
    const cacheKey = `${timezone}:${sessionBreakMinute}`;
    if (this._partsCacheKey !== cacheKey) {
      this._partsCache.clear();
      this._partsCacheKey = cacheKey;
    }
    const cached = this._partsCache.get(timeSec);
    if (cached) return cached;

    if (this._partsCache.size >= MAX_LOCAL_PARTS_CACHE) {
      this._partsCache.clear();
    }
    const computed = parseLocalSessionParts(timeSec, timezone, sessionBreakMinute);
    this._partsCache.set(timeSec, computed);
    return computed;
  }

  public updateAllViews(): void {
    if (!this._chart || !this._series) {
      this._paneView.update([], [], this._options.ethShadeColor, this._options.sessionBreakColor);
      return;
    }

    const { symbol, timeframe, showSessionBreaks, highlightExtendedHours } = this._options;
    if (!isIntradayTimeframe(timeframe) || (!showSessionBreaks && !highlightExtendedHours)) {
      this._paneView.update([], [], this._options.ethShadeColor, this._options.sessionBreakColor);
      return;
    }

    const bars = this._bars;
    const len = bars?.length ?? 0;
    if (!bars || len === 0) {
      this._paneView.update([], [], this._options.ethShadeColor, this._options.sessionBreakColor);
      return;
    }

    const timeScale = this._chart.timeScale();
    const visibleRange = timeScale.getVisibleLogicalRange();
    const paneWidth = this._chart.paneSize(0).width;
    if (!visibleRange || paneWidth <= 0) {
      this._paneView.update([], [], this._options.ethShadeColor, this._options.sessionBreakColor);
      return;
    }

    const meta = getInstrumentMeta(symbol);
    const drawEth = highlightExtendedHours && meta.rthWindow !== null;
    if (!drawEth && !showSessionBreaks) {
      this._paneView.update([], [], this._options.ethShadeColor, this._options.sessionBreakColor);
      return;
    }

    const startIdx = Math.max(0, Math.floor(visibleRange.from) - 1);
    const endIdx = Math.min(len - 1, Math.ceil(visibleRange.to) + 1);
    if (endIdx < startIdx) {
      this._paneView.update([], [], this._options.ethShadeColor, this._options.sessionBreakColor);
      return;
    }

    const barSpacing = Math.max(1, timeScale.options().barSpacing || 6);
    const halfSpacing = barSpacing * 0.5;
    const ethBands: EthBand[] = [];
    const breakXs: number[] = [];

    let activeRun: EthBand | null = null;
    let prevSessionDay: number | null = null;
    let prevX: number | null = null;

    if (startIdx > 0) {
      const prevParts = this.getSessionParts(
        bars[startIdx - 1].time,
        meta.exchangeTimezone,
        meta.sessionBreakMinute
      );
      prevSessionDay = prevParts.sessionDayKey;
      prevX = timeScale.logicalToCoordinate((startIdx - 1) as Logical);
    }

    for (let i = startIdx; i <= endIdx; i++) {
      const bar = bars[i];
      const cx = timeScale.logicalToCoordinate(i as Logical);
      if (cx === null) {
        prevX = null;
        continue;
      }

      const parts = this.getSessionParts(
        bar.time,
        meta.exchangeTimezone,
        meta.sessionBreakMinute
      );

      if (showSessionBreaks && prevSessionDay !== null && parts.sessionDayKey !== prevSessionDay) {
        const breakX =
          prevX !== null && Math.abs(cx - prevX) <= barSpacing * 2.5
            ? (prevX + cx) * 0.5
            : cx - halfSpacing;
        if (breakX >= -2 && breakX <= paneWidth + 2) {
          breakXs.push(breakX);
        }
      }
      prevSessionDay = parts.sessionDayKey;
      prevX = cx;

      if (drawEth && meta.rthWindow !== null) {
        const isEth =
          parts.minuteOfDay < meta.rthWindow.startMinute ||
          parts.minuteOfDay >= meta.rthWindow.endMinute;

        if (isEth) {
          const left = Math.max(0, cx - halfSpacing);
          const right = Math.min(paneWidth, cx + halfSpacing);
          if (right > left) {
            if (activeRun && left <= activeRun.endX + 1) {
              activeRun.endX = Math.max(activeRun.endX, right);
            } else {
              if (activeRun) ethBands.push(activeRun);
              activeRun = { startX: left, endX: right };
            }
          }
        } else if (activeRun) {
          ethBands.push(activeRun);
          activeRun = null;
        }
      }
    }

    if (activeRun) {
      ethBands.push(activeRun);
    }

    this._paneView.update(
      ethBands,
      breakXs,
      this._options.ethShadeColor,
      this._options.sessionBreakColor
    );
  }

  public paneViews(): readonly IPrimitivePaneView[] {
    return this._paneViews;
  }
}

// -----------------------------------------------------------------------------
// 3. LockedCursorPrimitive (zOrder: 'top')
// -----------------------------------------------------------------------------

export interface LockedCursorOptions {
  timezone: TimezoneId;
  timeframe: Timeframe;
  lineColor: string;
  labelBgColor: string;
  labelTextColor: string;
}

class LockedCursorPaneRenderer implements IPrimitivePaneRenderer {
  private _x: number | null = null;
  private _lineColor = '#2962ff';

  public setData(x: number | null, lineColor: string): void {
    this._x = x;
    this._lineColor = lineColor;
  }

  public draw(target: CanvasRenderingTarget2D): void {
    if (this._x === null) return;
    const xVal = this._x;

    target.useBitmapCoordinateSpace(
      ({ context: ctx, bitmapSize, horizontalPixelRatio, verticalPixelRatio }) => {
        if (xVal < 0 || xVal > bitmapSize.width / Math.max(1, horizontalPixelRatio)) {
          return;
        }
        const line = alignBitmapLine(xVal, horizontalPixelRatio, 1.5);
        const cx = line.position + line.length * 0.5;
        const dashOn = Math.max(3, Math.round(5 * verticalPixelRatio));
        const dashOff = Math.max(2, Math.round(4 * verticalPixelRatio));

        ctx.save();
        ctx.strokeStyle = this._lineColor;
        ctx.lineWidth = line.length;
        ctx.setLineDash([dashOn, dashOff]);
        ctx.beginPath();
        ctx.moveTo(cx, 0);
        ctx.lineTo(cx, bitmapSize.height);
        ctx.stroke();

        // Top anchor diamond indicating pinned vertical cursor
        ctx.setLineDash([]);
        ctx.fillStyle = this._lineColor;
        const r = Math.max(3, Math.round(4 * horizontalPixelRatio));
        ctx.beginPath();
        ctx.moveTo(cx, 0);
        ctx.lineTo(cx + r, r);
        ctx.lineTo(cx, r * 2);
        ctx.lineTo(cx - r, r);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
    );
  }
}

class LockedCursorPaneView implements IPrimitivePaneView {
  private readonly _renderer = new LockedCursorPaneRenderer();

  public update(x: number | null, lineColor: string): void {
    this._renderer.setData(x, lineColor);
  }

  public zOrder(): PrimitivePaneViewZOrder {
    return 'top';
  }

  public renderer(): IPrimitivePaneRenderer | null {
    return this._renderer;
  }
}

class LockedCursorTimeAxisView implements ISeriesPrimitiveAxisView {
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

  /**
   * Note: In lightweight-charts@5.3.0, TimeAxisViewRenderer reads `_internal_coordinate`
   * directly (unlike PriceAxisViewRenderer which prefers `_internal_fixedCoordinate`).
   * Returning the active pinned coordinate when visible and `-10000` when hidden keeps
   * both renderers working accurately while also exposing `fixedCoordinate()`.
   */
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
 * Draws a pinned vertical cursor line and matching time-axis pill anchored to a
 * fixed UTC timestamp ("Dikey imleç çizgisini zamana göre sabitle").
 */
export class LockedCursorPrimitive implements ISeriesPrimitive<Time> {
  private _options: LockedCursorOptions;
  private _pinnedTime: number | null = null;
  private _customLabel: string | undefined;
  private _bars: readonly CandleBar[] = [];
  private _chart: IChartApiBase<Time> | null = null;
  private _requestUpdate: (() => void) | null = null;
  private readonly _paneView = new LockedCursorPaneView();
  private readonly _paneViews: readonly IPrimitivePaneView[] = [this._paneView];
  private readonly _timeAxisView = new LockedCursorTimeAxisView();
  private readonly _timeAxisViews: readonly ISeriesPrimitiveAxisView[] = [this._timeAxisView];

  constructor(options: LockedCursorOptions) {
    this._options = { ...options };
  }

  public attached(param: SeriesAttachedParameter<Time, SeriesType>): void {
    this._chart = param.chart;
    this._requestUpdate = param.requestUpdate;
  }

  public detached(): void {
    this._chart = null;
    this._requestUpdate = null;
  }

  public setPinnedTime(timeSec: number | null, customLabel?: string): void {
    this._pinnedTime = timeSec !== null && Number.isFinite(timeSec) ? timeSec : null;
    this._customLabel = customLabel;
    this._requestUpdate?.();
  }

  public getPinnedTime(): number | null {
    return this._pinnedTime;
  }

  public setBars(bars: readonly CandleBar[]): void {
    this._bars = bars;
    if (this._pinnedTime !== null) {
      this._requestUpdate?.();
    }
  }

  public applyOptions(partial: Partial<LockedCursorOptions>): void {
    this._options = { ...this._options, ...partial };
    this._requestUpdate?.();
  }

  public updateAllViews(): void {
    if (!this._chart || this._pinnedTime === null) {
      this._paneView.update(null, this._options.lineColor);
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
      this._pinnedTime
    );
    const label =
      this._customLabel ??
      formatCrosshairTime(this._pinnedTime as UTCTimestamp, this._options.timezone, this._options.timeframe);

    this._paneView.update(x, this._options.lineColor);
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
// 4. DrawingsBackPrimitive (zOrder: 'bottom')
// -----------------------------------------------------------------------------

export interface DrawingsBackRenderParams {
  geom: ChartGeometryContext;
  drawings: readonly ChartDrawing[];
  selectedId: string | null;
  hoveredId: string | null;
  editingDrawingId: string | null;
  drawingsVisible: boolean;
  useLogScale: boolean;
  timeframe: Timeframe;
}

class DrawingsBackRenderer implements IPrimitivePaneRenderer {
  private _params: DrawingsBackRenderParams | null = null;

  public setParams(params: DrawingsBackRenderParams | null): void {
    this._params = params;
  }

  public draw(target: CanvasRenderingTarget2D): void {
    const params = this._params;
    if (!params || !params.drawingsVisible || params.drawings.length === 0) return;

    let hasBackDrawing = false;
    for (let i = 0; i < params.drawings.length; i++) {
      if (params.drawings[i].zLayer !== 'front') {
        hasBackDrawing = true;
        break;
      }
    }
    if (!hasBackDrawing) return;

    target.useBitmapCoordinateSpace(({ context: ctx, horizontalPixelRatio, verticalPixelRatio }) => {
      ctx.save();
      if (Math.abs(verticalPixelRatio - horizontalPixelRatio) > 1e-6) {
        ctx.scale(1, verticalPixelRatio / horizontalPixelRatio);
      }
      renderDrawingsOnCanvas(ctx, params.geom, params.drawings, {
        selectedId: params.selectedId,
        hoveredId: params.hoveredId,
        preview: null,
        dpr: horizontalPixelRatio,
        editingDrawingId: params.editingDrawingId,
        drawingsVisible: true,
        useLogScale: params.useLogScale,
        timeframe: params.timeframe,
        layerFilter: 'back',
      });
      ctx.restore();
    });
  }
}

class DrawingsBackPaneView implements IPrimitivePaneView {
  private readonly _renderer = new DrawingsBackRenderer();

  public update(params: DrawingsBackRenderParams | null): void {
    this._renderer.setParams(params);
  }

  public zOrder(): PrimitivePaneViewZOrder {
    return 'bottom';
  }

  public renderer(): IPrimitivePaneRenderer | null {
    return this._renderer;
  }
}

/**
 * Renders drawings with `zLayer === 'back'` underneath the candlestick series
 * (`zOrder: 'bottom'`), synchronized with Lightweight Charts' pane render pass.
 */
export class DrawingsBackPrimitive implements ISeriesPrimitive<Time> {
  private readonly _getRenderParams: () => DrawingsBackRenderParams | null;
  private readonly _paneView = new DrawingsBackPaneView();
  private readonly _paneViews: readonly IPrimitivePaneView[] = [this._paneView];
  private _requestUpdate: (() => void) | null = null;

  constructor(getRenderParams: () => DrawingsBackRenderParams | null) {
    this._getRenderParams = getRenderParams;
  }

  public attached(param: SeriesAttachedParameter<Time, SeriesType>): void {
    this._requestUpdate = param.requestUpdate;
  }

  public detached(): void {
    this._requestUpdate = null;
    this._paneView.update(null);
  }

  public requestUpdate(): void {
    this._requestUpdate?.();
  }

  public updateAllViews(): void {
    this._paneView.update(this._getRenderParams());
  }

  public paneViews(): readonly IPrimitivePaneView[] {
    return this._paneViews;
  }
}
