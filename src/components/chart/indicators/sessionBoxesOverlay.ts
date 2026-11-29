// [W1-D | Session Boxes] Grafik katmanı: seans kutuları (+ STDV seviyeleri), NYMO dikey / açılış fiyatı
// çizgileri, Daily / Weekly Genesis seviyeleri. Motor: src/indicators/sessionBoxes.ts (saf).
//
// Z-sırası (diğer katmanlarla aynı mantık): kutular + dikey gece yarısı çizgileri mumların ARKASINDA ('bottom'),
// STDV / açılış / Genesis çizgileri mumların üstünde ama çizim katmanının altında ('normal').
// TF kuralı: gün içi (< D) → her şey; D → yalnız Weekly Genesis; W ve üstü → çizim yok.
// Yalnız görünür aralıktaki nesneler çizilir; replay'de seri verisi = oynatılan barlar.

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
import { TIMEFRAME_SECONDS } from '../../../constants/symbols.ts';
import type { Timeframe } from '../../../types/market.ts';
import {
  computeSessionBoxes,
  genesisPrices,
  SESSION_STDV_LEVELS,
  stdvLevelAlpha,
  type SessionBoxesResult,
} from '../../../indicators/sessionBoxes.ts';
import {
  sessionBoxesStore,
  type GenesisDef,
  type SessionBoxesSettings,
} from '../../../indicators/sessionBoxesSettings.ts';
import { parseSessionSpec } from '../../../indicators/tradingCalendar.ts';
import { parseColorValue } from '../TradingViewColorPicker.tsx';
import {
  CHART_FONT_FAMILY,
  createTimeMapper,
  IndicatorControllerBase,
  lineDash,
  StaticPaneView,
  type IndicatorContext,
} from './common.ts';

export type SessionBoxesMode = 'full' | 'weeklyGenesis' | 'none';

/** TF → çizim kapsamı. */
export function sessionBoxesMode(timeframe: Timeframe): SessionBoxesMode {
  const sec = TIMEFRAME_SECONDS[timeframe] ?? 60;
  if (sec < 86_400) return 'full';
  if (sec === 86_400) return 'weeklyGenesis';
  return 'none';
}

function withAlpha(color: string, alpha: number): string {
  const p = parseColorValue(color, '#8a94a6');
  return `rgba(${p.r}, ${p.g}, ${p.b}, ${Number(alpha.toFixed(3))})`;
}

interface HLine {
  x1: number;
  x2: number;
  y: number;
  color: string;
  width: number;
  dash: number[];
}
interface VLine {
  x: number;
  color: string;
  width: number;
  dash: number[];
}
interface Rect {
  x1: number;
  x2: number;
  y1: number;
  y2: number;
  color: string;
}
interface Label {
  x: number;
  y: number;
  text: string;
  color: string;
}

class BackRenderer implements IPrimitivePaneRenderer {
  rects: Rect[] = [];
  vlines: VLine[] = [];
  draw(target: CanvasRenderingTarget2D): void {
    if (this.rects.length === 0 && this.vlines.length === 0) return;
    target.useBitmapCoordinateSpace(({ context: ctx, horizontalPixelRatio: hpr, verticalPixelRatio: vpr, bitmapSize }) => {
      ctx.save();
      for (const r of this.rects) {
        const x = Math.round(Math.min(r.x1, r.x2) * hpr);
        const w = Math.max(1, Math.round(Math.abs(r.x2 - r.x1) * hpr));
        const y = Math.round(Math.min(r.y1, r.y2) * vpr);
        const h = Math.max(1, Math.round(Math.abs(r.y2 - r.y1) * vpr));
        ctx.fillStyle = r.color;
        ctx.fillRect(x, y, w, h);
      }
      for (const l of this.vlines) {
        const w = Math.max(1, Math.round(l.width * hpr));
        const x = Math.round(l.x * hpr) + (w % 2 ? 0.5 : 0);
        ctx.strokeStyle = l.color;
        ctx.lineWidth = w;
        ctx.setLineDash(l.dash.map((d) => d * hpr));
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, bitmapSize.height);
        ctx.stroke();
      }
      ctx.restore();
    });
  }
}

class FrontRenderer implements IPrimitivePaneRenderer {
  lines: HLine[] = [];
  labels: Label[] = [];
  draw(target: CanvasRenderingTarget2D): void {
    if (this.lines.length === 0 && this.labels.length === 0) return;
    target.useBitmapCoordinateSpace(({ context: ctx, horizontalPixelRatio: hpr, verticalPixelRatio: vpr }) => {
      ctx.save();
      for (const l of this.lines) {
        const w = Math.max(1, Math.round(l.width * vpr));
        const y = Math.round(l.y * vpr) + (w % 2 ? 0.5 : 0);
        ctx.strokeStyle = l.color;
        ctx.lineWidth = w;
        ctx.setLineDash(l.dash.map((d) => d * hpr));
        ctx.beginPath();
        ctx.moveTo(Math.round(l.x1 * hpr), y);
        ctx.lineTo(Math.round(l.x2 * hpr), y);
        ctx.stroke();
      }
      ctx.setLineDash([]);
      if (this.labels.length) {
        ctx.font = `${Math.round(11 * vpr)}px ${CHART_FONT_FAMILY}`;
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'left';
        for (const lb of this.labels) {
          ctx.fillStyle = lb.color;
          ctx.fillText(lb.text, Math.round(lb.x * hpr), Math.round(lb.y * vpr));
        }
      }
      ctx.restore();
    });
  }
}

export interface SessionBoxesLegendSnapshot {
  enabled: boolean;
  hidden: boolean;
  mode: SessionBoxesMode;
  activeSessions: number;
}

export class SessionBoxesController
  extends IndicatorControllerBase<SessionBoxesSettings, SessionBoxesLegendSnapshot>
  implements ISeriesPrimitive<Time>
{
  private readonly _back = new BackRenderer();
  private readonly _front = new FrontRenderer();
  private readonly _views: readonly IPrimitivePaneView[] = [
    new StaticPaneView('bottom', this._back),
    new StaticPaneView('normal', this._front),
  ];
  private _primChart: IChartApiBase<Time> | null = null;
  private _primSeries: ISeriesApi<SeriesType, Time> | null = null;
  private _requestUpdate: (() => void) | null = null;
  private _result: SessionBoxesResult | null = null;
  private _key = '';

  constructor(ctx: IndicatorContext) {
    super(ctx, sessionBoxesStore);
    this.initSnapshot();
  }

  /** Primitive bu denetleyicinin kendisidir. */
  get primitive(): ISeriesPrimitive<Time> {
    return this;
  }

  getResult(): SessionBoxesResult | null {
    return this._result;
  }

  // --- ISeriesPrimitive
  attached(param: SeriesAttachedParameter<Time, SeriesType>): void {
    this._primChart = param.chart;
    this._primSeries = param.series;
    this._requestUpdate = param.requestUpdate;
  }
  detached(): void {
    this._primChart = null;
    this._primSeries = null;
    this._requestUpdate = null;
    this._clearPaint();
  }
  paneViews(): readonly IPrimitivePaneView[] {
    return this._views;
  }
  updateAllViews(): void {
    try {
      this._paint();
    } catch (err) {
      this._clearPaint();
      if (typeof console !== 'undefined') console.warn('[Session Boxes] render atlandı', err);
    }
  }

  protected requestRedraw(): void {
    this._requestUpdate?.();
  }

  protected buildSnapshot(): SessionBoxesLegendSnapshot {
    const s = this._settings;
    return {
      enabled: s.enabled,
      hidden: s.hidden,
      mode: sessionBoxesMode(this._ctx.timeframe),
      activeSessions: s.sessions.filter((x) => x.enabled).length,
    };
  }
  protected sameSnapshot(a: SessionBoxesLegendSnapshot, b: SessionBoxesLegendSnapshot): boolean {
    return a.enabled === b.enabled && a.hidden === b.hidden && a.mode === b.mode && a.activeSessions === b.activeSessions;
  }

  protected onContextChanged(prev: IndicatorContext): void {
    if (prev.symbol !== this._ctx.symbol || prev.timeframe !== this._ctx.timeframe) {
      this._result = null;
      this._key = '';
    }
  }

  protected recompute(): void {
    const s = this._settings;
    const bars = this._chartBars;
    if (!s.enabled || sessionBoxesMode(this._ctx.timeframe) === 'none' || bars.length === 0) {
      this._result = null;
      this._key = '';
      return;
    }
    const ranges = s.sessions.map((d) => (d.enabled ? parseSessionSpec(d.time) : null));
    const first = bars[0];
    const last = bars[bars.length - 1];
    const key = [
      this._ctx.symbol,
      this._ctx.timeframe,
      bars.length,
      first.time,
      last.time,
      last.high,
      last.low,
      last.open,
      s.sessionCount,
      s.midCount,
      s.daily.count,
      s.weekly.count,
      ranges.map((r) => (r ? r.join('-') : 'x')).join(','),
    ].join('|');
    if (key === this._key) return;
    this._key = key;
    this._result = computeSessionBoxes(bars, {
      sessionRanges: ranges,
      sessionCount: s.sessionCount,
      midCount: s.midCount,
      dailyCount: s.daily.count,
      weeklyCount: s.weekly.count,
    });
    this.computeCount++;
  }

  private _clearPaint(): void {
    this._back.rects = [];
    this._back.vlines = [];
    this._front.lines = [];
    this._front.labels = [];
  }

  private _paint(): void {
    this._clearPaint();
    const chart = this._primChart;
    const series = this._primSeries;
    const s = this._settings;
    const r = this._result;
    if (!chart || !series || !s.enabled || s.hidden || !r) return;
    const bars = this._chartBars;
    if (bars.length === 0) return;
    const mode = sessionBoxesMode(this._ctx.timeframe);
    const map = createTimeMapper(chart.timeScale(), bars, this._ctx.timeframe);
    const width = map.width;
    const toY = (p: number) => series.priceToCoordinate(p);
    const lastX = map.toX(bars[bars.length - 1].time);

    if (mode === 'full') {
      // --- Seans kutuları + STDV
      if (s.masterSessions) {
        for (const box of r.sessions) {
          const def = s.sessions[box.sessionIndex];
          if (!def?.enabled) continue;
          const x1 = map.toX(box.startTime);
          const x2 = map.toX(box.endTime);
          if (x1 === null || x2 === null || x2 < 0 || x1 > width) continue;
          const yTop = toY(box.high);
          const yBot = toY(box.low);
          if (yTop !== null && yBot !== null) this._back.rects.push({ x1, x2, y1: yTop, y2: yBot, color: def.bgColor });
          if (s.masterStdvs && def.stdvEnabled) {
            const base = parseColorValue(def.stdvColor, '#5b8def');
            const rng = box.high - box.low;
            const dash = lineDash(def.stdvStyle, def.stdvWidth);
            for (const lvl of SESSION_STDV_LEVELS) {
              const y = toY(box.low + lvl * rng);
              if (y === null) continue;
              this._front.lines.push({
                x1,
                x2: Math.max(x1 + 1, x2),
                y,
                color: withAlpha(def.stdvColor, stdvLevelAlpha(base.alpha, lvl)),
                width: def.stdvWidth,
                dash,
              });
            }
          }
        }
      }

      // --- NYMO
      if (s.masterNymo) {
        if (s.showMidVLine) {
          const dash = lineDash(s.midVStyle, s.midVWidth);
          for (const m of r.midnights.slice(-s.midCount)) {
            const x = map.toX(m.time);
            if (x === null || x < -s.midVWidth || x > width + s.midVWidth) continue;
            this._back.vlines.push({ x, color: s.midVColor, width: s.midVWidth, dash });
          }
        }
        if (s.showMidHLine) {
          const dash = lineDash(s.midHStyle, s.midHWidth);
          for (const m of r.midnights.slice(-3)) {
            const x1 = map.toX(m.time);
            const x2 = map.toX(m.endTime);
            const y = toY(m.open);
            if (x1 === null || x2 === null || y === null || x2 < 0 || x1 > width) continue;
            this._front.lines.push({ x1, x2: Math.max(x1 + 1, x2), y, color: s.midHColor, width: s.midHWidth, dash });
          }
        }
      }

      if (s.masterDailyGenesis && s.daily.enabled) this._paintGenesis(r.daily, s.daily, 'D', map, width, lastX, toY);
    }

    if (mode !== 'none' && s.masterWeeklyGenesis && s.weekly.enabled) {
      this._paintGenesis(r.weekly, s.weekly, 'W', map, width, lastX, toY);
    }
  }

  private _paintGenesis(
    list: SessionBoxesResult['daily'],
    def: GenesisDef,
    prefix: 'D' | 'W',
    map: ReturnType<typeof createTimeMapper>,
    width: number,
    lastX: number | null,
    toY: (p: number) => number | null
  ): void {
    const dash = lineDash(def.style, def.width);
    for (const g of list) {
      const x1 = map.toX(g.startTime);
      if (x1 === null || x1 > width) continue;
      const p = genesisPrices(g);
      const levels: Array<[number, string, string]> = [
        [p.p0, def.lowColor, `${prefix}-Low`],
        [p.p25, def.q25Color, `${prefix}-0.25`],
        [p.p50, def.midColor, `${prefix}-Mid`],
        [p.p75, def.q75Color, `${prefix}-0.75`],
        [p.p1, def.highColor, `${prefix}-High`],
      ];
      for (const [price, color, text] of levels) {
        const y = toY(price);
        if (y === null) continue;
        // extend.right → sağ kenara kadar.
        this._front.lines.push({ x1: Math.max(-2, x1), x2: width + 2, y, color, width: def.width, dash });
        // label.style_label_left @ son bar: metin son barın sağında.
        if (lastX !== null && lastX >= -40 && lastX <= width) this._front.labels.push({ x: lastX + 8, y, text, color });
      }
    }
  }
}
