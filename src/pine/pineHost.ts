// [PINE] Grafik bölmesi başına Pine scriptlerini çalıştırıp çizen denetleyici.
// - Etkin scriptler her bölmede çalışır (göstergeler global).
// - Veri değişince en çok saniyede bir yeniden hesaplanır (canlı bar).
// - Çizimler: plot → çizgi/histogram serisi (overlay ise fiyat bölmesi, değilse alt bölme),
//   plotshape → ana seride işaretler, hline → fiyat çizgisi, box/line/bgcolor → kendi primitive'i.
import {
  createSeriesMarkers,
  HistogramSeries,
  LineSeries,
  LineStyle,
  type IChartApiBase,
  type IPrimitivePaneRenderer,
  type IPrimitivePaneView,
  type IPriceLine,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type ISeriesPrimitive,
  type SeriesAttachedParameter,
  type SeriesMarker,
  type SeriesType,
  type Time,
} from 'lightweight-charts';
import type { CanvasRenderingTarget2D } from 'fancy-canvas';
import { TIMEFRAME_SECONDS } from '../constants/symbols.ts';
import type { SymbolId, Timeframe } from '../types/market.ts';
import { candlesFromSeriesData, createTimeMapper, StaticPaneView } from '../components/chart/indicators/common.ts';
import type { PineBar, PineResult } from './runtime.ts';
import { getPineScripts, subscribePineScripts, type PineScript } from './scriptsStore.ts';

// ---------------------------------------------------------------------------
// Ortak Worker (tek iş parçacığı; işler sırayla)
// ---------------------------------------------------------------------------
let worker: Worker | null = null;
let jobSeq = 0;
const waiting = new Map<number, (r: PineResult) => void>();

function getWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL('./pineWorker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<{ id: number; result: PineResult }>) => {
      const cb = waiting.get(e.data.id);
      waiting.delete(e.data.id);
      cb?.(e.data.result);
    };
  }
  return worker;
}

/** Sonsuz döngüye giren script tüm göstergeleri kilitlemesin: 8 sn'de cevap yoksa Worker yeniden başlar. */
export function runInWorker(code: string, bars: PineBar[], inputs: Record<number, unknown>, meta: { ticker: string; timeframe: string; tfSeconds: number }): Promise<PineResult> {
  return new Promise((resolve) => {
    const id = ++jobSeq;
    const timer = setTimeout(() => {
      if (!waiting.has(id)) return;
      waiting.delete(id);
      worker?.terminate();
      worker = null;
      for (const [, cb] of waiting) cb(timeoutResult());
      waiting.clear();
      resolve(timeoutResult());
    }, 8000);
    waiting.set(id, (r) => {
      clearTimeout(timer);
      resolve(r);
    });
    getWorker().postMessage({ id, code, bars, inputs, meta });
  });
}

function timeoutResult(): PineResult {
  return {
    title: 'Script',
    shorttitle: '',
    overlay: true,
    plots: [],
    shapes: [],
    hlines: [],
    bgcolors: [],
    boxes: [],
    lines: [],
    inputs: [],
    error: 'Script 8 saniyede bitmedi (sonsuz döngü olabilir) ve durduruldu.',
    errorLine: null,
    ms: 8000,
  };
}

// ---------------------------------------------------------------------------
// Kutu / çizgi / arka plan primitive'i
// ---------------------------------------------------------------------------
class ShapesRenderer implements IPrimitivePaneRenderer {
  rects: { x1: number; x2: number; y1: number; y2: number; fill: string; stroke: string; text: string }[] = [];
  segs: { x1: number; y1: number; x2: number; y2: number; color: string; width: number; dash: number[] }[] = [];
  bands: { x1: number; x2: number; color: string }[] = [];
  draw(target: CanvasRenderingTarget2D): void {
    target.useBitmapCoordinateSpace(({ context: ctx, horizontalPixelRatio: hpr, verticalPixelRatio: vpr, bitmapSize }) => {
      ctx.save();
      for (const b of this.bands) {
        ctx.fillStyle = b.color;
        ctx.fillRect(Math.round(b.x1 * hpr), 0, Math.max(1, Math.round((b.x2 - b.x1) * hpr)), bitmapSize.height);
      }
      for (const r of this.rects) {
        const x = Math.round(Math.min(r.x1, r.x2) * hpr);
        const y = Math.round(Math.min(r.y1, r.y2) * vpr);
        const w = Math.max(1, Math.round(Math.abs(r.x2 - r.x1) * hpr));
        const h = Math.max(1, Math.round(Math.abs(r.y2 - r.y1) * vpr));
        ctx.fillStyle = r.fill;
        ctx.fillRect(x, y, w, h);
        ctx.strokeStyle = r.stroke;
        ctx.lineWidth = Math.max(1, Math.round(hpr));
        ctx.strokeRect(x + 0.5, y + 0.5, w, h);
        if (r.text) {
          ctx.fillStyle = r.stroke;
          ctx.font = `${Math.round(11 * vpr)}px sans-serif`;
          ctx.fillText(r.text, x + 4 * hpr, y + 13 * vpr);
        }
      }
      for (const s of this.segs) {
        ctx.strokeStyle = s.color;
        ctx.lineWidth = Math.max(1, Math.round(s.width * hpr));
        ctx.setLineDash(s.dash.map((d) => d * hpr));
        ctx.beginPath();
        ctx.moveTo(s.x1 * hpr, s.y1 * vpr);
        ctx.lineTo(s.x2 * hpr, s.y2 * vpr);
        ctx.stroke();
      }
      ctx.restore();
    });
  }
}

class ScriptShapesPrimitive implements ISeriesPrimitive<Time> {
  private readonly _back = new ShapesRenderer();
  private readonly _front = new ShapesRenderer();
  private readonly _views: readonly IPrimitivePaneView[] = [new StaticPaneView('bottom', this._back), new StaticPaneView('normal', this._front)];
  private _chart: IChartApiBase<Time> | null = null;
  private _series: ISeriesApi<SeriesType, Time> | null = null;
  private _req: (() => void) | null = null;
  result: PineResult | null = null;
  bars: PineBar[] = [];
  timeframe: Timeframe = '15m';

  attached(p: SeriesAttachedParameter<Time, SeriesType>): void {
    this._chart = p.chart;
    this._series = p.series;
    this._req = p.requestUpdate;
  }
  detached(): void {
    this._chart = null;
    this._series = null;
    this._req = null;
  }
  paneViews(): readonly IPrimitivePaneView[] {
    return this._views;
  }
  requestUpdate(): void {
    this._req?.();
  }
  updateAllViews(): void {
    const back = this._back;
    const front = this._front;
    back.bands = [];
    back.rects = [];
    front.segs = [];
    const r = this.result;
    if (!r || !this._chart || !this._series || this.bars.length === 0) return;
    const ts = this._chart.timeScale();
    const bars = this.bars;
    const tm = createTimeMapper(ts, bars as never, this.timeframe);
    const tf = TIMEFRAME_SECONDS[this.timeframe] ?? 60;
    const last = bars.length - 1;
    const idxTime = (k: number) => (k <= last ? bars[Math.max(0, k)].time : bars[last].time + (k - last) * tf);
    const xOf = (k: number) => tm.toX(idxTime(k));
    const yOf = (p: number) => this._series!.priceToCoordinate(p);
    const half = (() => {
      const a = ts.logicalToCoordinate(0 as never);
      const b = ts.logicalToCoordinate(1 as never);
      return a !== null && b !== null ? Math.abs(b - a) / 2 : 3;
    })();
    for (const bg of r.bgcolors) {
      const x = tm.toX(bg.time);
      if (x === null) continue;
      back.bands.push({ x1: x - half, x2: x + half, color: bg.color });
    }
    for (const b of r.boxes) {
      const x1 = xOf(b.left);
      const x2 = xOf(b.right);
      const y1 = yOf(b.top);
      const y2 = yOf(b.bottom);
      if (x1 === null || x2 === null || y1 === null || y2 === null) continue;
      back.rects.push({ x1, x2, y1, y2, fill: b.bg, stroke: b.border, text: b.text });
    }
    for (const l of r.lines) {
      const cx1 = xOf(l.x1);
      const cx2 = xOf(l.x2);
      const cy1 = yOf(l.y1);
      const cy2 = yOf(l.y2);
      if (cx1 === null || cx2 === null || cy1 === null || cy2 === null) continue;
      let x1: number = cx1;
      let x2: number = cx2;
      const y1: number = cy1;
      let y2: number = cy2;
      const W = ts.width();
      if (l.extend === 'right' || l.extend === 'both') {
        const slope = x2 !== x1 ? (y2 - y1) / (x2 - x1) : 0;
        y2 = y2 + slope * (W - x2);
        x2 = W;
      }
      if (l.extend === 'left' || l.extend === 'both') {
        const slope = x2 !== x1 ? (y2 - y1) / (x2 - x1) : 0;
        const ny1 = y1 - slope * x1;
        front.segs.push({ x1: 0, y1: ny1, x2, y2, color: l.color, width: l.width, dash: dashOf(l.style) });
        continue;
      }
      x1 = Math.max(-10, x1);
      front.segs.push({ x1, y1, x2, y2, color: l.color, width: l.width, dash: dashOf(l.style) });
    }
  }
}

function dashOf(style: 'solid' | 'dashed' | 'dotted'): number[] {
  return style === 'dashed' ? [6, 4] : style === 'dotted' ? [2, 3] : [];
}

// ---------------------------------------------------------------------------
// Script başına çizim durumu
// ---------------------------------------------------------------------------
interface Rendered {
  overlay: boolean;
  plotSeries: Map<number, ISeriesApi<SeriesType, Time>>;
  priceLines: { series: ISeriesApi<SeriesType, Time>; line: IPriceLine }[];
  markers: ISeriesMarkersPluginApi<Time> | null;
  shapes: ScriptShapesPrimitive;
  shapesHost: ISeriesApi<SeriesType, Time> | null;
}

export interface PineScriptStatus {
  id: string;
  title: string;
  error: string | null;
  errorLine: number | null;
  ms: number;
  inputs: PineResult['inputs'];
}

const statusListeners = new Set<() => void>();
const lastStatus = new Map<string, PineScriptStatus>();
/** Editör, son çalıştırmanın hatasını/sürelerini buradan gösterir (etkin bölmeden). */
export function getPineStatus(id: string): PineScriptStatus | undefined {
  return lastStatus.get(id);
}
export function subscribePineStatus(l: () => void): () => void {
  statusListeners.add(l);
  return () => statusListeners.delete(l);
}
function publishStatus(s: PineScriptStatus): void {
  lastStatus.set(s.id, s);
  statusListeners.forEach((l) => l());
}

export class PineHost {
  private _chart: IChartApiBase<Time> | null = null;
  private _series: ISeriesApi<SeriesType, Time> | null = null;
  private _symbol: SymbolId;
  private _timeframe: Timeframe;
  private _rendered = new Map<string, Rendered>();
  private _unsub: (() => void) | null = null;
  private _timer: ReturnType<typeof setTimeout> | null = null;
  private _lastRun = 0;
  private _runSeq = 0;
  private _codeKey = new Map<string, string>();

  constructor(symbol: SymbolId, timeframe: Timeframe) {
    this._symbol = symbol;
    this._timeframe = timeframe;
  }

  attach(chart: IChartApiBase<Time>, series: ISeriesApi<SeriesType, Time>): void {
    this.detach();
    this._chart = chart;
    this._series = series;
    series.subscribeDataChanged(this._onData);
    this._unsub = subscribePineScripts(this._onScripts);
    this._schedule(0);
  }

  detach(): void {
    if (this._series) {
      try {
        this._series.unsubscribeDataChanged(this._onData);
      } catch {
        /* kaldırılmış */
      }
    }
    for (const id of [...this._rendered.keys()]) this._clear(id);
    this._unsub?.();
    this._unsub = null;
    if (this._timer) clearTimeout(this._timer);
    this._timer = null;
    this._chart = null;
    this._series = null;
  }

  setContext(symbol: SymbolId, timeframe: Timeframe): void {
    if (symbol === this._symbol && timeframe === this._timeframe) return;
    this._symbol = symbol;
    this._timeframe = timeframe;
    this._schedule(0);
  }

  private _onData = () => this._schedule(1000);
  private _onScripts = () => {
    this._codeKey.clear();
    this._schedule(0);
  };

  private _schedule(minGapMs: number): void {
    if (this._timer) return;
    const wait = Math.max(0, this._lastRun + minGapMs - Date.now());
    this._timer = setTimeout(() => {
      this._timer = null;
      void this._runAll();
    }, wait);
  }

  private async _runAll(): Promise<void> {
    const chart = this._chart;
    const series = this._series;
    if (!chart || !series) return;
    this._lastRun = Date.now();
    const seq = ++this._runSeq;
    const scripts = getPineScripts();
    const active = scripts.filter((s) => s.enabled && !s.hidden);
    for (const id of [...this._rendered.keys()]) {
      if (!active.some((s) => s.id === id)) this._clear(id);
    }
    if (active.length === 0) return;
    const candles = candlesFromSeriesData(series.data() as unknown[]);
    const bars: PineBar[] = candles.map((c) => ({ ...c, volume: Number((c as { volume?: number }).volume) || 0 }));
    if (bars.length === 0) return;
    const meta = { ticker: this._symbol, timeframe: this._timeframe, tfSeconds: TIMEFRAME_SECONDS[this._timeframe] ?? 60 };
    for (const s of active) {
      const result = await runInWorker(s.code, bars, s.inputs, meta);
      if (seq !== this._runSeq || this._chart !== chart) return; // daha yeni çalıştırma başladı
      publishStatus({ id: s.id, title: result.title, error: result.error, errorLine: result.errorLine, ms: result.ms, inputs: result.inputs });
      this._render(s, result, bars);
    }
  }

  private _clear(id: string): void {
    const r = this._rendered.get(id);
    const chart = this._chart;
    if (!r) return;
    this._rendered.delete(id);
    for (const pl of r.priceLines) {
      try {
        pl.series.removePriceLine(pl.line);
      } catch {
        /* */
      }
    }
    try {
      r.markers?.detach();
    } catch {
      /* */
    }
    try {
      r.shapesHost?.detachPrimitive(r.shapes);
    } catch {
      /* */
    }
    if (chart) {
      for (const s of r.plotSeries.values()) {
        try {
          chart.removeSeries(s);
        } catch {
          /* */
        }
      }
    }
  }

  private _render(script: PineScript, res: PineResult, bars: PineBar[]): void {
    const chart = this._chart;
    const main = this._series;
    if (!chart || !main) return;
    let r = this._rendered.get(script.id);
    if (r && r.overlay !== res.overlay) {
      this._clear(script.id);
      r = undefined;
    }
    if (!r) {
      r = { overlay: res.overlay, plotSeries: new Map(), priceLines: [], markers: null, shapes: new ScriptShapesPrimitive(), shapesHost: null };
      this._rendered.set(script.id, r);
    }
    // Hata varsa önceki çizim kalır, editör hatayı gösterir.
    if (res.error) return;

    const paneIndex = res.overlay ? 0 : this._paneFor(r);

    // plot'lar
    const seen = new Set<number>();
    for (const p of res.plots) {
      seen.add(p.slot);
      let s = r.plotSeries.get(p.slot);
      const isHist = p.style === 'histogram' || p.style === 'columns';
      if (!s) {
        s = isHist
          ? chart.addSeries(HistogramSeries, { color: p.color, priceLineVisible: false, lastValueVisible: !res.overlay, title: '' }, paneIndex)
          : chart.addSeries(
              LineSeries,
              {
                color: p.color,
                lineWidth: p.linewidth as 1 | 2 | 3 | 4,
                lineType: p.style === 'stepline' ? 1 : 0,
                lineVisible: p.style !== 'circles' && p.style !== 'cross',
                pointMarkersVisible: p.style === 'circles' || p.style === 'cross',
                priceLineVisible: false,
                lastValueVisible: !res.overlay,
                crosshairMarkerVisible: false,
                title: '',
              },
              paneIndex,
            );
        r.plotSeries.set(p.slot, s);
      }
      const data = bars.map((b, k) => {
        const v = p.values[k];
        if (v === null) return { time: b.time as Time };
        const c = p.colors[k];
        return c ? { time: b.time as Time, value: v, color: c } : { time: b.time as Time, value: v };
      });
      s.setData(data as never);
    }
    for (const [slot, s] of [...r.plotSeries]) {
      if (!seen.has(slot)) {
        try {
          chart.removeSeries(s);
        } catch {
          /* */
        }
        r.plotSeries.delete(slot);
      }
    }

    // hline'lar: overlay → ana seri, değilse ilk plot serisi
    const hostForLines = res.overlay ? main : [...r.plotSeries.values()][0] ?? null;
    for (const pl of r.priceLines) {
      try {
        pl.series.removePriceLine(pl.line);
      } catch {
        /* */
      }
    }
    r.priceLines = [];
    if (hostForLines) {
      for (const h of res.hlines) {
        if (!Number.isFinite(h.price)) continue;
        const line = hostForLines.createPriceLine({
          price: h.price,
          color: h.color,
          lineWidth: h.linewidth as 1 | 2 | 3 | 4,
          lineStyle: h.linestyle === 'solid' ? LineStyle.Solid : h.linestyle === 'dotted' ? LineStyle.Dotted : LineStyle.Dashed,
          axisLabelVisible: false,
          title: h.title,
        });
        r.priceLines.push({ series: hostForLines, line });
      }
    }

    // plotshape işaretleri (ana seride, mumun üstü/altı)
    const markerHost = res.overlay ? main : hostForLines;
    if (markerHost) {
      const markers: SeriesMarker<Time>[] = res.shapes.map((sh) => ({
        time: sh.time as Time,
        position: sh.location === 'belowbar' ? 'belowBar' : sh.location === 'absolute' ? 'inBar' : 'aboveBar',
        shape:
          sh.shape === 'arrowup' || sh.shape === 'triangleup' || sh.shape === 'labelup'
            ? 'arrowUp'
            : sh.shape === 'arrowdown' || sh.shape === 'triangledown' || sh.shape === 'labeldown'
              ? 'arrowDown'
              : sh.shape === 'square'
                ? 'square'
                : 'circle',
        color: sh.color,
        text: sh.text,
      }));
      if (!r.markers) r.markers = createSeriesMarkers(markerHost, markers);
      else r.markers.setMarkers(markers);
    }

    // kutu / çizgi / arka plan
    const shapesHost = res.overlay ? main : hostForLines;
    if (shapesHost && r.shapesHost !== shapesHost) {
      try {
        r.shapesHost?.detachPrimitive(r.shapes);
      } catch {
        /* */
      }
      shapesHost.attachPrimitive(r.shapes);
      r.shapesHost = shapesHost;
    }
    r.shapes.result = res;
    r.shapes.bars = bars;
    r.shapes.timeframe = this._timeframe;
    r.shapes.requestUpdate();
  }

  /** Alt bölmeli script: varsa kendi bölmesi, yoksa yeni bölme. */
  private _paneFor(r: Rendered): number {
    const first = [...r.plotSeries.values()][0];
    if (first) {
      try {
        return first.getPane().paneIndex();
      } catch {
        /* */
      }
    }
    return this._chart ? this._chart.panes().length : 1;
  }
}
