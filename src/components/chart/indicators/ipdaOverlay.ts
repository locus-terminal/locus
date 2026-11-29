// [W1-D | IPDA] Grafik katmanı: IPDA 60 / 40 / 20 bitişik kutuları (premium üst yarı / discount alt yarı),
// isteğe bağlı EQ çizgisi, bölüm ayırıcıları ve üst/alt ortada "IPDA60" etiketleri. Motor: indicators/ipda.ts.
//
// Veri: günlük (ayardan haftalık) barlar grafik TF'sinden bağımsızdır. Grafik TF'si = IPDA TF'si ise grafiğin
// kendi barları; değilse mevcut istemci veri katmanı (candleCache → /api/candles, MT5) ile çekilir ve
// grafiğin son (replay'de oynatılan) barına kırpılır. Tüm TF'lerde çizilir.
// Konumlama: D/W+ grafiklerde bar merkezleri (Pine box xloc=bar_index gibi, hedef görsel); gün içi
// grafiklerde işlem günü sınırları (17:00 NY).

import type {
  IChartApiBase,
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  ISeriesApi,
  ISeriesPrimitive,
  SeriesAttachedParameter,
  SeriesType,
  Time,
} from 'lightweight-charts';
import type { CanvasRenderingTarget2D } from 'fancy-canvas';
import { SYMBOL_MAP, TIMEFRAME_SECONDS } from '../../../constants/symbols.ts';
import { fetchCandlesWithCache } from '../../../services/candleCache.ts';
import type { CandleBar, SymbolId, Timeframe } from '../../../types/market.ts';
import { computeIpda, type IpdaResult, type IpdaSegment } from '../../../indicators/ipda.ts';
import { ipdaStore, type IpdaSettings, type IpdaTimeframe } from '../../../indicators/ipdaSettings.ts';
import { tradingDayStartUtcSec } from '../../../indicators/tradingCalendar.ts';
import {
  CHART_FONT_FAMILY,
  createTimeMapper,
  IndicatorControllerBase,
  pineTextPx,
  StaticPaneView,
  upperBoundTime,
  type IndicatorContext,
} from './common.ts';

export const IPDA_REFRESH_MS = 60_000;

function isIntraday(tf: Timeframe): boolean {
  return (TIMEFRAME_SECONDS[tf] ?? 60) < 86_400;
}

/** HTF barlarını grafiğin son barının kapsadığı zamana kırp (replay paritesi). */
export function clipHtfToChart(
  htf: readonly CandleBar[],
  lastChartBarTime: number | null,
  chartTf: Timeframe
): CandleBar[] {
  if (lastChartBarTime === null) return htf.slice();
  if (isIntraday(chartTf)) {
    let n = htf.length;
    while (n > 0 && tradingDayStartUtcSec(htf[n - 1].time) > lastChartBarTime) n--;
    return htf.slice(0, n);
  }
  const end = lastChartBarTime + (TIMEFRAME_SECONDS[chartTf] ?? 86_400);
  return htf.slice(0, upperBoundTime(htf, end - 1));
}

/** Bölümün yatay sınır zamanları (grafik TF'sine göre). */
export function segmentEdgeTimes(seg: IpdaSegment, result: IpdaResult, chartTf: Timeframe): [number, number] {
  if (!isIntraday(chartTf)) return [seg.leftTime, seg.rightTime];
  const left = tradingDayStartUtcSec(seg.leftTime);
  // IPDA20 son tamamlanan günün sonuna (= içinde bulunulan günün başına) kadar; diğerleri komşu bölümün başına.
  const right =
    seg.length === 20 && result.currentTime !== null
      ? tradingDayStartUtcSec(result.currentTime)
      : tradingDayStartUtcSec(seg.rightTime);
  return [left, right];
}

interface Rect {
  x1: number;
  x2: number;
  y1: number;
  y2: number;
  color: string;
}
interface Seg {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  width: number;
}
interface Text {
  x: number;
  y: number;
  text: string;
  color: string;
  px: number;
  baseline: CanvasTextBaseline;
}

class IpdaRenderer implements IPrimitivePaneRenderer {
  rects: Rect[] = [];
  segs: Seg[] = [];
  texts: Text[] = [];
  draw(target: CanvasRenderingTarget2D): void {
    if (!this.rects.length && !this.segs.length && !this.texts.length) return;
    target.useBitmapCoordinateSpace(({ context: ctx, horizontalPixelRatio: hpr, verticalPixelRatio: vpr }) => {
      ctx.save();
      for (const r of this.rects) {
        const x = Math.round(Math.min(r.x1, r.x2) * hpr);
        const w = Math.max(1, Math.round(Math.abs(r.x2 - r.x1) * hpr));
        const y = Math.round(Math.min(r.y1, r.y2) * vpr);
        const h = Math.max(1, Math.round(Math.abs(r.y2 - r.y1) * vpr));
        ctx.fillStyle = r.color;
        ctx.fillRect(x, y, w, h);
      }
      for (const s of this.segs) {
        const w = Math.max(1, Math.round(s.width * hpr));
        const off = w % 2 ? 0.5 : 0;
        ctx.strokeStyle = s.color;
        ctx.lineWidth = w;
        ctx.beginPath();
        if (s.x1 === s.x2) {
          const x = Math.round(s.x1 * hpr) + off;
          ctx.moveTo(x, Math.round(s.y1 * vpr));
          ctx.lineTo(x, Math.round(s.y2 * vpr));
        } else {
          const y = Math.round(s.y1 * vpr) + off;
          ctx.moveTo(Math.round(s.x1 * hpr), y);
          ctx.lineTo(Math.round(s.x2 * hpr), y);
        }
        ctx.stroke();
      }
      ctx.textAlign = 'center';
      for (const t of this.texts) {
        ctx.font = `${Math.round(t.px * vpr)}px ${CHART_FONT_FAMILY}`;
        ctx.textBaseline = t.baseline;
        ctx.fillStyle = t.color;
        ctx.fillText(t.text, Math.round(t.x * hpr), Math.round(t.y * vpr));
      }
      ctx.restore();
    });
  }
}

export interface IpdaLegendSnapshot {
  enabled: boolean;
  hidden: boolean;
  timeframe: IpdaTimeframe;
  loading: boolean;
  error: string | null;
  /** Görünen bölümlerin [uzunluk, EQ] çifti (legend değeri için). */
  eq20: number | null;
  decimals: number;
}

type HtfFetcher = (symbol: SymbolId, tf: IpdaTimeframe) => Promise<readonly CandleBar[]>;

const defaultFetcher: HtfFetcher = async (symbol, tf) => {
  const res = await fetchCandlesWithCache({ symbol, timeframe: tf, limit: 300, maxAgeMs: IPDA_REFRESH_MS });
  return res.bars;
};

export class IpdaController
  extends IndicatorControllerBase<IpdaSettings, IpdaLegendSnapshot>
  implements ISeriesPrimitive<Time>
{
  private readonly _renderer = new IpdaRenderer();
  private readonly _views: readonly IPrimitivePaneView[] = [new StaticPaneView('bottom', this._renderer)];
  private _primChart: IChartApiBase<Time> | null = null;
  private _primSeries: ISeriesApi<SeriesType, Time> | null = null;
  private _requestUpdate: (() => void) | null = null;
  private _htf: { symbol: SymbolId; tf: IpdaTimeframe; bars: readonly CandleBar[] } | null = null;
  private _timer: ReturnType<typeof setInterval> | null = null;
  private _seq = 0;
  private _loading = false;
  private _error: string | null = null;
  private _result: IpdaResult | null = null;
  private _key = '';
  private readonly _fetch: HtfFetcher;

  constructor(ctx: IndicatorContext, options: { fetchHtf?: HtfFetcher } = {}) {
    super(ctx, ipdaStore);
    this._fetch = options.fetchHtf ?? defaultFetcher;
    this.initSnapshot();
  }

  get primitive(): ISeriesPrimitive<Time> {
    return this;
  }
  getResult(): IpdaResult | null {
    return this._result;
  }

  attached(param: SeriesAttachedParameter<Time, SeriesType>): void {
    this._primChart = param.chart;
    this._primSeries = param.series;
    this._requestUpdate = param.requestUpdate;
  }
  detached(): void {
    this._primChart = null;
    this._primSeries = null;
    this._requestUpdate = null;
    this._clear();
  }
  paneViews(): readonly IPrimitivePaneView[] {
    return this._views;
  }
  updateAllViews(): void {
    try {
      this._paint();
    } catch (err) {
      this._clear();
      if (typeof console !== 'undefined') console.warn('[IPDA] render atlandı', err);
    }
  }
  protected requestRedraw(): void {
    this._requestUpdate?.();
  }

  private _usesChartBars(): boolean {
    return this._settings.timeframe === this._ctx.timeframe;
  }

  protected onAttach(): void {
    this._syncLoop();
  }
  protected onDetach(): void {
    this._stopLoop();
  }
  protected onContextChanged(prev: IndicatorContext): void {
    if (prev.symbol !== this._ctx.symbol || prev.timeframe !== this._ctx.timeframe) {
      this._result = null;
      this._key = '';
      if (prev.symbol !== this._ctx.symbol) this._htf = null;
    }
    this._syncLoop();
  }
  protected onSettingsChanged(prev: IpdaSettings): void {
    if (prev.timeframe !== this._settings.timeframe) this._htf = null;
    if (prev.enabled !== this._settings.enabled || prev.timeframe !== this._settings.timeframe) this._syncLoop();
  }

  private _syncLoop(): void {
    const need = this._chart !== null && this._settings.enabled && !this._usesChartBars();
    if (!need) {
      this._stopLoop();
      return;
    }
    if (this._timer === null) this._timer = setInterval(() => void this._load(), IPDA_REFRESH_MS);
    const h = this._htf;
    if (!h || h.symbol !== this._ctx.symbol || h.tf !== this._settings.timeframe) void this._load();
  }

  private _stopLoop(): void {
    if (this._timer !== null) {
      clearInterval(this._timer);
      this._timer = null;
    }
    this._seq++;
    this._loading = false;
  }

  private async _load(): Promise<void> {
    const seq = ++this._seq;
    const symbol = this._ctx.symbol;
    const tf = this._settings.timeframe;
    this._loading = !this._htf || this._htf.symbol !== symbol || this._htf.tf !== tf;
    this.publish();
    try {
      const bars = await this._fetch(symbol, tf);
      if (seq !== this._seq || symbol !== this._ctx.symbol || tf !== this._settings.timeframe) return;
      this._htf = { symbol, tf, bars: [...bars].sort((a, b) => a.time - b.time) };
      this._error = null;
    } catch (err) {
      if (seq !== this._seq) return;
      this._error = err instanceof Error ? err.message : 'Günlük veri alınamadı';
    } finally {
      if (seq === this._seq) this._loading = false;
    }
    this.recomputeNow();
  }

  protected recompute(): void {
    const s = this._settings;
    if (!s.enabled) {
      this._result = null;
      this._key = '';
      return;
    }
    const chartBars = this._chartBars;
    let htf: readonly CandleBar[];
    if (this._usesChartBars()) htf = chartBars;
    else {
      const h = this._htf && this._htf.symbol === this._ctx.symbol && this._htf.tf === s.timeframe ? this._htf.bars : null;
      htf = h ? clipHtfToChart(h, chartBars.length ? chartBars[chartBars.length - 1].time : null, this._ctx.timeframe) : [];
    }
    const last = htf[htf.length - 1];
    const prev = htf[htf.length - 2];
    const key = last
      ? `${this._ctx.symbol}|${s.timeframe}|${htf.length}|${last.time}|${prev?.high}|${prev?.low}|${htf[0].time}`
      : 'empty';
    if (key === this._key) return;
    this._key = key;
    this._result = last ? computeIpda(htf) : null;
    this.computeCount++;
  }

  protected buildSnapshot(): IpdaLegendSnapshot {
    const s = this._settings;
    const seg20 = this._result?.segments.find((x) => x.length === 20) ?? null;
    return {
      enabled: s.enabled,
      hidden: s.hidden,
      timeframe: s.timeframe,
      loading: this._loading,
      error: this._error,
      eq20: seg20 ? seg20.eq : null,
      decimals: SYMBOL_MAP[this._ctx.symbol]?.decimals ?? 5,
    };
  }
  protected sameSnapshot(a: IpdaLegendSnapshot, b: IpdaLegendSnapshot): boolean {
    return (
      a.enabled === b.enabled &&
      a.hidden === b.hidden &&
      a.timeframe === b.timeframe &&
      a.loading === b.loading &&
      a.error === b.error &&
      a.eq20 === b.eq20 &&
      a.decimals === b.decimals
    );
  }

  private _clear(): void {
    this._renderer.rects = [];
    this._renderer.segs = [];
    this._renderer.texts = [];
  }

  private _paint(): void {
    this._clear();
    const chart = this._primChart;
    const series = this._primSeries;
    const s = this._settings;
    const r = this._result;
    if (!chart || !series || !s.enabled || s.hidden || !r || this._chartBars.length === 0) return;
    const map = createTimeMapper(chart.timeScale(), this._chartBars, this._ctx.timeframe);
    const width = map.width;
    const shown = r.segments.filter((g) => (g.length === 20 ? s.show20 : g.length === 40 ? s.show40 : s.show60));
    const px = pineTextPx(s.textSize);
    shown.forEach((seg, idx) => {
      const [tl, tr] = segmentEdgeTimes(seg, r, this._ctx.timeframe);
      const x1 = map.toX(tl);
      const x2 = map.toX(tr);
      if (x1 === null || x2 === null || x2 < 0 || x1 > width) return;
      const yH = series.priceToCoordinate(seg.high);
      const yL = series.priceToCoordinate(seg.low);
      const yE = series.priceToCoordinate(seg.eq);
      if (yH === null || yL === null || yE === null) return;
      if (s.coloring === 'box') {
        this._renderer.rects.push({ x1, x2, y1: yH, y2: yE, color: s.premiumColor });
        this._renderer.rects.push({ x1, x2, y1: yE, y2: yL, color: s.discountColor });
      }
      // Ayırıcılar: bölümün sol kenarı (en sağdaki bölümün sağ kenarı çizilmez — hedef görsel).
      this._renderer.segs.push({ x1, x2: x1, y1: yH, y2: yL, color: s.lineColor, width: s.lineWidth });
      if (idx < shown.length - 1) {
        this._renderer.segs.push({ x1: x2, x2, y1: yH, y2: yL, color: s.lineColor, width: s.lineWidth });
      }
      if (s.showEq) this._renderer.segs.push({ x1, x2, y1: yE, y2: yE, color: s.lineColor, width: s.lineWidth });
      if (s.showTexts) {
        const top = s.textPosition === 'top';
        this._renderer.texts.push({
          x: (x1 + x2) / 2,
          y: top ? yH + 4 : yL - 4,
          text: `IPDA${seg.length}`,
          color: s.labelColor,
          px,
          baseline: top ? 'top' : 'bottom',
        });
      }
    });
  }
}
