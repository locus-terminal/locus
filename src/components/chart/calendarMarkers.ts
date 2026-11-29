// [W1-E | MT5 ekonomik takvim 2026-11-28] Grafikte ekonomik olay işaretleri (TradingView "Ekonomik olaylar").
//
// Katmanlar:
//   1. Saf yardımcılar (DOM yok, birim testli): olay → bar zaman anahtarı (D/W/M'de NY 17:00 işlem günü),
//      bar indeksine eşleme (gelecek olaylar hafta sonu atlanarak), bar başına gruplama, replay kesimi.
//   2. `CalendarMarkersPrimitive` — lightweight-charts v5 series primitive; ana bölmenin ALT kenarında
//      (zaman ekseninin hemen üstü) önem rengine göre küçük yuvarlak işaretler, üzerine gelinen grubun dikey
//      kesikli çizgisi. Yalnız görünür aralık çizilir.
//   3. `CalendarMarkersController` — bölme başına: takvim store'u + ayarlar + seri verisini izler, yalnız sembolün
//      iki para birimini (endekslerde ülkesini) süzer, işaret üzerine gelince body-seviyesi tooltip gösterir.
//
// Grafik verisine, çizimlere, mıknatısa, replay motoruna dokunmaz; yalnız okur.

import type {
  IChartApi,
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  ISeriesApi,
  ISeriesPrimitive,
  PrimitivePaneViewZOrder,
  SeriesAttachedParameter,
  SeriesType,
  Time,
} from 'lightweight-charts';
import type { CanvasRenderingTarget2D } from 'fancy-canvas';
import { TIMEFRAME_SECONDS } from '../../constants/symbols.ts';
import { nyOffsetMs } from '../../indicators/nyTime.ts';
import type { SymbolId, ThemeMode, Timeframe, TimezoneId } from '../../types/market.ts';
import {
  CALENDAR_IMPORTANCE_RANK,
  eventMatchesScope,
  meetsImportance,
  symbolCalendarScope,
  type CalendarEvent,
  type CalendarImportance,
} from '../../services/calendarTypes.ts';
import {
  getCalendarSnapshot,
  retainCalendarTransport,
  subscribeCalendar,
} from '../../services/calendarStore.ts';
import {
  getCalendarSettings,
  subscribeCalendarSettings,
  type CalendarSettings,
} from '../../services/calendarSettings.ts';
import {
  CALENDAR_IMPORTANCE_COLORS,
  CALENDAR_IMPORTANCE_LABELS,
  actualTone,
  countryLabel,
  formatCalendarValue,
  formatEventDateTime,
} from '../../services/calendarFormat.ts';
import { skipWeekendForward } from './chartGeometry.ts';
// [2026-11-28] İşaretler TradingView gibi yuvarlak bayrak ikonu (çerçeve rengi = önem).
import { getFlagDataUrl, getFlagImage, onFlagImageLoaded } from '../layout/flagImages.ts';

import { requestOpenCalendarPanel } from '../../services/calendarOpen.ts';

// ---------------------------------------------------------------------------
// 1. Saf yardımcılar
// ---------------------------------------------------------------------------

export const CALENDAR_MARKER_RADIUS = 9;
/** İşaret merkezinin bölme alt kenarından uzaklığı (px). */
export const CALENDAR_MARKER_BOTTOM_OFFSET = 15;
const HIT_RADIUS = 11;
const DATA_THROTTLE_MS = 1000;

/**
 * Olayın bar zaman alanındaki anahtarı (UTC sn).
 * - Gün içi TF: olayın kendi zamanı (tüm gün olaylarında o günün NY 00:00'ı).
 * - D/W/M…: FOREX.com günlük barı NY 17:00'de açılır ve işlem günü tarihiyle 00:00 UTC etiketlenir
 *   (mt5_bridge `_rates_to_bars`); olay, NY saatine +7 saat eklenmiş tarihin barına düşer.
 */
export function calendarEventBarKey(ev: Pick<CalendarEvent, 'time' | 'allDay' | 'date'>, timeframe: Timeframe): number {
  const tfSec = TIMEFRAME_SECONDS[timeframe] ?? 60;
  const dateMidnight = ev.allDay && ev.date ? Date.parse(`${ev.date}T00:00:00Z`) / 1000 : null;
  if (tfSec >= 86_400) {
    if (dateMidnight !== null && Number.isFinite(dateMidnight)) return dateMidnight;
    const ms = ev.time * 1000;
    return Math.floor((ms + nyOffsetMs(ms) + 7 * 3_600_000) / 86_400_000) * 86_400;
  }
  if (dateMidnight !== null && Number.isFinite(dateMidnight)) {
    // NY gece yarısı (UTC): yerel 00:00 - ofset.
    return dateMidnight - nyOffsetMs(dateMidnight * 1000 + 5 * 3_600_000) / 1000;
  }
  return ev.time;
}

function upperBound(times: readonly number[], t: number): number {
  let lo = 0;
  let hi = times.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Bar anahtarını mantıksal bar indeksine çevir (olayı içeren bar). Veriden önceyse null.
 * Son barın ötesi: hafta sonu kapanışı atlanarak gelecek bar yuvası (TradingView gelecek ekseni gibi).
 */
export function calendarLogicalIndex(key: number, times: readonly number[], timeframe: Timeframe): number | null {
  const n = times.length;
  if (n === 0 || key < times[0]) return null;
  const i = upperBound(times, key) - 1;
  if (i < n - 1) return i;
  const tfSec = TIMEFRAME_SECONDS[timeframe] ?? 60;
  const last = times[n - 1];
  if (key < last + tfSec) return n - 1;
  const adj = skipWeekendForward(last, key);
  return n - 1 + Math.max(1, Math.floor((adj - last) / tfSec));
}

export interface CalendarMarkerGroup {
  logical: number;
  importance: CalendarImportance;
  events: CalendarEvent[];
}

export interface BuildGroupsOptions {
  timeframe: Timeframe;
  /** Replay: kesimden (son oynatılan barın sonundan) sonraki olaylar gizlenir. */
  replayActive: boolean;
}

/** Olayları bar başına grupla (grup rengi = en yüksek önem). Olaylar zamana göre sıralı kalır. */
export function buildCalendarMarkerGroups(
  events: readonly CalendarEvent[],
  times: readonly number[],
  opts: BuildGroupsOptions
): CalendarMarkerGroup[] {
  if (times.length === 0 || events.length === 0) return [];
  const tfSec = TIMEFRAME_SECONDS[opts.timeframe] ?? 60;
  const cutoff = opts.replayActive ? times[times.length - 1] + tfSec : Infinity;
  const byLogical = new Map<number, CalendarMarkerGroup>();
  for (const ev of events) {
    const key = calendarEventBarKey(ev, opts.timeframe);
    if (key >= cutoff) continue;
    const logical = calendarLogicalIndex(key, times, opts.timeframe);
    if (logical === null) continue;
    let g = byLogical.get(logical);
    if (!g) {
      g = { logical, importance: ev.importance, events: [] };
      byLogical.set(logical, g);
    }
    g.events.push(ev);
    if (CALENDAR_IMPORTANCE_RANK[ev.importance] > CALENDAR_IMPORTANCE_RANK[g.importance]) g.importance = ev.importance;
  }
  return Array.from(byLogical.values()).sort((a, b) => a.logical - b.logical);
}

/** Sembol + ayar süzgeci (grafik işaretleri). */
export function selectChartEvents(
  events: readonly CalendarEvent[],
  symbol: SymbolId,
  settings: Pick<CalendarSettings, 'chartMarkers' | 'chartMinImportance'>
): CalendarEvent[] {
  if (!settings.chartMarkers) return [];
  const scope = symbolCalendarScope(symbol);
  return events.filter((ev) => meetsImportance(ev, settings.chartMinImportance) && eventMatchesScope(ev, scope));
}

// ---------------------------------------------------------------------------
// 2. Primitive
// ---------------------------------------------------------------------------

interface PaintedMarker {
  x: number;
  color: string;
  hovered: boolean;
  /** Bayrağı çizilecek para birimi (gruptaki en önemli olay). */
  code: string;
  /** Aynı bardaki olay sayısı (>1 ise sayı gösterilir). */
  count: number;
}

class MarkersRenderer implements IPrimitivePaneRenderer {
  markers: PaintedMarker[] = [];
  ring = '#131722';
  onPaneHeight: ((h: number) => void) | null = null;
  draw(target: CanvasRenderingTarget2D): void {
    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      this.onPaneHeight?.(mediaSize.height);
      if (this.markers.length === 0) return;
      const y = mediaSize.height - CALENDAR_MARKER_BOTTOM_OFFSET;
      ctx.save();
      for (const m of this.markers) {
        if (!m.hovered) continue;
        ctx.strokeStyle = m.color;
        ctx.globalAlpha = 0.65;
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(Math.round(m.x) + 0.5, 0);
        ctx.lineTo(Math.round(m.x) + 0.5, y - CALENDAR_MARKER_RADIUS - 2);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      ctx.setLineDash([]);
      for (const m of this.markers) {
        const r = m.hovered ? CALENDAR_MARKER_RADIUS + 1.5 : CALENDAR_MARKER_RADIUS;
        // dış halka: önem rengi
        ctx.beginPath();
        ctx.arc(m.x, y, r, 0, Math.PI * 2);
        ctx.fillStyle = m.color;
        ctx.fill();
        const inner = r - 2;
        if (m.count > 1) {
          // birden çok olay: koyu daire + sayı
          ctx.beginPath();
          ctx.arc(m.x, y, inner, 0, Math.PI * 2);
          ctx.fillStyle = this.ring;
          ctx.fill();
          ctx.fillStyle = m.color;
          ctx.font = `700 ${m.count > 9 ? 9 : 10}px -apple-system, BlinkMacSystemFont, "Trebuchet MS", Roboto, sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(String(m.count), m.x, y + 0.5);
        } else {
          const img = getFlagImage(m.code);
          ctx.save();
          ctx.beginPath();
          ctx.arc(m.x, y, inner, 0, Math.PI * 2);
          ctx.clip();
          if (img) ctx.drawImage(img, m.x - inner, y - inner, inner * 2, inner * 2);
          else {
            ctx.fillStyle = this.ring;
            ctx.fill();
          }
          ctx.restore();
        }
      }
      ctx.restore();
    });
  }
}

class MarkersPaneView implements IPrimitivePaneView {
  private readonly _r: IPrimitivePaneRenderer;
  constructor(r: IPrimitivePaneRenderer) {
    this._r = r;
  }
  zOrder(): PrimitivePaneViewZOrder {
    return 'top';
  }
  renderer(): IPrimitivePaneRenderer {
    return this._r;
  }
}

export interface CalendarMarkersSource {
  getGroups(): readonly CalendarMarkerGroup[];
  getHoveredLogical(): number | null;
  getRingColor(): string;
  /** Primitive her güncellemede çizilen grupların x konumlarını bildirir (hit-test için). */
  setPainted(painted: Array<{ x: number; group: CalendarMarkerGroup }>): void;
  setPaneHeight(h: number): void;
}

export class CalendarMarkersPrimitive implements ISeriesPrimitive<Time> {
  private readonly _source: CalendarMarkersSource;
  private readonly _renderer = new MarkersRenderer();
  private readonly _views: readonly IPrimitivePaneView[];
  private _chart: SeriesAttachedParameter<Time, SeriesType>['chart'] | null = null;
  private _requestUpdate: (() => void) | null = null;

  constructor(source: CalendarMarkersSource) {
    this._source = source;
    this._renderer.onPaneHeight = (h) => source.setPaneHeight(h);
    this._views = [new MarkersPaneView(this._renderer)];
  }

  private _offFlag: (() => void) | null = null;

  attached(param: SeriesAttachedParameter<Time, SeriesType>): void {
    this._chart = param.chart;
    this._requestUpdate = param.requestUpdate;
    this._offFlag = onFlagImageLoaded(() => this._requestUpdate?.());
  }

  detached(): void {
    this._offFlag?.();
    this._offFlag = null;
    this._chart = null;
    this._requestUpdate = null;
    this._renderer.markers = [];
  }

  requestUpdate(): void {
    this._requestUpdate?.();
  }

  paneViews(): readonly IPrimitivePaneView[] {
    return this._views;
  }

  updateAllViews(): void {
    // Takvim katmanındaki bir hata grafiğin kendi render geçişini asla bozmasın.
    try {
      this._update();
    } catch (err) {
      this._renderer.markers = [];
      this._source.setPainted([]);
      if (typeof console !== 'undefined') console.warn('[calendar] işaret çizimi atlandı', err);
    }
  }

  private _update(): void {
    const chart = this._chart;
    const groups = this._source.getGroups();
    if (!chart || groups.length === 0) {
      this._renderer.markers = [];
      this._source.setPainted([]);
      return;
    }
    const ts = chart.timeScale();
    const width = ts.width();
    const hovered = this._source.getHoveredLogical();
    const markers: PaintedMarker[] = [];
    const painted: Array<{ x: number; group: CalendarMarkerGroup }> = [];
    const range = ts.getVisibleLogicalRange();
    for (const g of groups) {
      if (range && (g.logical < range.from - 2 || g.logical > range.to + 2)) continue;
      const x = ts.logicalToCoordinate(g.logical as never);
      if (x === null || x < -HIT_RADIUS || x > width + HIT_RADIUS) continue;
      const top = g.events.reduce((a, b) => (CALENDAR_IMPORTANCE_RANK[b.importance] > CALENDAR_IMPORTANCE_RANK[a.importance] ? b : a));
      markers.push({
        x,
        color: CALENDAR_IMPORTANCE_COLORS[g.importance],
        hovered: g.logical === hovered,
        code: top.currency || top.country,
        count: g.events.length,
      });
      painted.push({ x, group: g });
    }
    this._renderer.ring = this._source.getRingColor();
    this._renderer.markers = markers;
    this._source.setPainted(painted);
  }
}

// ---------------------------------------------------------------------------
// 3. Controller
// ---------------------------------------------------------------------------

export interface CalendarMarkersContext {
  symbol: SymbolId;
  timeframe: Timeframe;
  timezone: TimezoneId;
  theme: ThemeMode;
  replayActive: boolean;
}

const TZ_LABELS: Partial<Record<TimezoneId, string>> = {
  'America/New_York': 'New York',
  UTC: 'UTC',
  'Europe/London': 'Londra',
  'Europe/Berlin': 'Berlin',
  'Europe/Istanbul': 'İstanbul',
  'Asia/Tokyo': 'Tokyo',
  'Asia/Singapore': 'Singapur',
  'Australia/Sydney': 'Sidney',
  'America/Chicago': 'Chicago',
};

export class CalendarMarkersController implements CalendarMarkersSource {
  private _ctx: CalendarMarkersContext;
  readonly primitive: CalendarMarkersPrimitive;
  private _chart: IChartApi | null = null;
  private _series: ISeriesApi<'Candlestick', Time> | null = null;
  private _times: number[] = [];
  private _events: CalendarEvent[] = [];
  private _groups: CalendarMarkerGroup[] = [];
  private _painted: Array<{ x: number; group: CalendarMarkerGroup }> = [];
  private _paneHeight = 0;
  private _hovered: number | null = null;
  private _tooltip: HTMLDivElement | null = null;
  private _el: HTMLElement | null = null;
  private _unsubs: Array<() => void> = [];
  private _throttle: ReturnType<typeof setTimeout> | null = null;

  constructor(ctx: CalendarMarkersContext) {
    this._ctx = ctx;
    this.primitive = new CalendarMarkersPrimitive(this);
  }

  // --- Source ---
  getGroups(): readonly CalendarMarkerGroup[] {
    return this._groups;
  }
  getHoveredLogical(): number | null {
    return this._hovered;
  }
  getRingColor(): string {
    // İşaret halkası grafik arka planıyla aynı renkte (kullanıcı kanvas rengini değiştirmiş olabilir).
    try {
      const bg = this._chart?.options().layout.background as
        | { type?: string; color?: string; bottomColor?: string }
        | undefined;
      const c = bg?.color ?? bg?.bottomColor;
      if (typeof c === 'string' && c.length > 0) return c;
    } catch {
      /* grafik kaldırılmış olabilir */
    }
    return this._ctx.theme === 'dark' ? '#131722' : '#ffffff';
  }
  setPainted(painted: Array<{ x: number; group: CalendarMarkerGroup }>): void {
    this._painted = painted;
  }
  setPaneHeight(h: number): void {
    this._paneHeight = h;
  }

  /** Grafik + seri hazır olunca (FullChartView mount efekti; primitive'i çağıran bağlar). */
  attach(chart: IChartApi, series: ISeriesApi<'Candlestick', Time>): void {
    this.detach();
    this._chart = chart;
    this._series = series;
    series.subscribeDataChanged(this._onData);
    this._unsubs.push(retainCalendarTransport());
    this._unsubs.push(subscribeCalendar(this._onInputs));
    this._unsubs.push(subscribeCalendarSettings(this._onInputs));
    const el = chart.chartElement();
    el.addEventListener('pointermove', this._onPointerMove, { passive: true });
    el.addEventListener('pointerleave', this._onPointerLeave, { passive: true });
    el.addEventListener('pointerdown', this._onPointerLeave, { passive: true });
    this._el = el;
    this._readTimes();
    this._recompute();
  }

  detach(): void {
    try {
      this._series?.unsubscribeDataChanged(this._onData);
    } catch {
      /* seri kaldırılmış olabilir */
    }
    if (this._el) {
      this._el.removeEventListener('pointermove', this._onPointerMove);
      this._el.removeEventListener('pointerleave', this._onPointerLeave);
      this._el.removeEventListener('pointerdown', this._onPointerLeave);
    }
    this._el = null;
    this._unsubs.forEach((u) => u());
    this._unsubs = [];
    if (this._throttle !== null) clearTimeout(this._throttle);
    this._throttle = null;
    this._series = null;
    this._chart = null;
    this._hideTooltip();
  }

  setContext(next: CalendarMarkersContext): void {
    const prev = this._ctx;
    this._ctx = next;
    if (
      prev.symbol !== next.symbol ||
      prev.timeframe !== next.timeframe ||
      prev.replayActive !== next.replayActive ||
      prev.theme !== next.theme
    ) {
      this._hideTooltip();
      this._hovered = null;
      if (prev.symbol !== next.symbol || prev.timeframe !== next.timeframe) this._times = [];
      this._readTimes();
      this._recompute();
    }
  }

  dispose(): void {
    this.detach();
    this._tooltip?.remove();
    this._tooltip = null;
  }

  /** Test/teşhis. */
  getEvents(): readonly CalendarEvent[] {
    return this._events;
  }

  private _onInputs = (): void => {
    this._recompute();
  };

  private _onData = (scope: 'full' | 'update'): void => {
    if (scope === 'full') {
      this._readTimes();
      this._recompute();
      return;
    }
    if (this._throttle !== null) return;
    this._throttle = setTimeout(() => {
      this._throttle = null;
      const before = this._times.length;
      const lastBefore = this._times[before - 1];
      this._readTimes();
      if (this._times.length !== before || this._times[this._times.length - 1] !== lastBefore) this._recompute();
    }, DATA_THROTTLE_MS);
  };

  private _readTimes(): void {
    const s = this._series;
    if (!s) return;
    const data = s.data();
    const out = new Array<number>(data.length);
    let k = 0;
    for (const d of data) {
      const t = (d as { time?: unknown }).time;
      if (typeof t === 'number') out[k++] = t;
    }
    out.length = k;
    this._times = out;
  }

  private _recompute(): void {
    const snap = getCalendarSnapshot();
    const settings = getCalendarSettings();
    this._events = snap.available ? selectChartEvents(snap.events, this._ctx.symbol, settings) : [];
    this._groups = buildCalendarMarkerGroups(this._events, this._times, {
      timeframe: this._ctx.timeframe,
      replayActive: this._ctx.replayActive,
    });
    if (this._hovered !== null && !this._groups.some((g) => g.logical === this._hovered)) {
      this._hovered = null;
      this._hideTooltip();
    }
    this.primitive.requestUpdate();
  }

  // --- hover / tooltip ---

  private _onPointerMove = (e: PointerEvent): void => {
    const chart = this._chart;
    const el = this._el;
    if (!chart || !el || this._painted.length === 0 || e.buttons !== 0) {
      if (this._hovered !== null) this._setHovered(null, e);
      return;
    }
    const rect = el.getBoundingClientRect();
    let left = 0;
    try {
      left = chart.priceScale('left').width();
    } catch {
      left = 0;
    }
    const x = e.clientX - rect.left - left;
    const y = e.clientY - rect.top;
    const cy = this._paneHeight - CALENDAR_MARKER_BOTTOM_OFFSET;
    let hit: CalendarMarkerGroup | null = null;
    if (this._paneHeight > 0 && Math.abs(y - cy) <= HIT_RADIUS + 2) {
      let best = HIT_RADIUS + 1;
      for (const p of this._painted) {
        const d = Math.abs(p.x - x);
        if (d < best) {
          best = d;
          hit = p.group;
        }
      }
    }
    this._setHovered(hit, e);
  };

  private _onPointerLeave = (e: PointerEvent): void => {
    this._setHovered(null, e);
  };

  private _setHovered(group: CalendarMarkerGroup | null, e: PointerEvent): void {
    const logical = group ? group.logical : null;
    if (logical !== this._hovered) {
      this._hovered = logical;
      this.primitive.requestUpdate();
    }
    if (!group) {
      this._hideTooltip();
      return;
    }
    this._showTooltip(group, e.clientX, e.clientY);
  }

  private _hideTimer: ReturnType<typeof setTimeout> | null = null;
  private _overTip = false;

  private _hideTooltip(): void {
    // Kart tıklanabilir (düğme var): fare karta geçerken hemen kapanmasın.
    if (this._hideTimer) clearTimeout(this._hideTimer);
    this._hideTimer = setTimeout(() => {
      this._hideTimer = null;
      if (!this._overTip && this._tooltip) this._tooltip.style.display = 'none';
    }, 220);
  }

  private _showTooltip(group: CalendarMarkerGroup, clientX: number, clientY: number): void {
    if (typeof document === 'undefined') return;
    if (this._hideTimer) {
      clearTimeout(this._hideTimer);
      this._hideTimer = null;
    }
    let tip = this._tooltip;
    if (!tip) {
      tip = document.createElement('div');
      tip.setAttribute('data-calendar-tooltip', 'true');
      tip.setAttribute('role', 'tooltip');
      Object.assign(tip.style, {
        position: 'fixed',
        zIndex: '1200',
        pointerEvents: 'auto',
        width: '300px',
        padding: '14px 16px 14px 18px',
        borderRadius: '10px',
        border: '1px solid var(--tv-border)',
        background: 'var(--tv-panel)',
        color: 'var(--tv-text)',
        boxShadow: '0 10px 30px rgba(0,0,0,0.45)',
        overflow: 'hidden',
        font: '12px -apple-system, BlinkMacSystemFont, "Trebuchet MS", Roboto, Ubuntu, sans-serif',
        lineHeight: '1.35',
      } satisfies Partial<CSSStyleDeclaration>);
      tip.addEventListener('pointerenter', () => {
        this._overTip = true;
        if (this._hideTimer) clearTimeout(this._hideTimer);
      });
      tip.addEventListener('pointerleave', () => {
        this._overTip = false;
        this._hideTooltip();
      });
      // grafiğe olay sızmasın (çizim/kaydırma başlamasın)
      tip.addEventListener('pointerdown', (e) => e.stopPropagation());
      tip.addEventListener('wheel', (e) => e.stopPropagation());
      document.body.appendChild(tip);
      this._tooltip = tip;
    }
    if (tip.dataset.key !== `${group.logical}|${group.events.map((e) => `${e.id}:${e.actual}`).join(',')}|${this._ctx.timezone}`) {
      tip.dataset.key = `${group.logical}|${group.events.map((e) => `${e.id}:${e.actual}`).join(',')}|${this._ctx.timezone}`;
      renderTooltipContent(tip, group.events, this._ctx.timezone);
    }
    tip.style.display = 'block';
    const w = tip.offsetWidth;
    const h = tip.offsetHeight;
    const vw = window.innerWidth;
    // Kart işaretin hemen üstünde: fare ikondan karta boşluksuz geçebilsin.
    let left = clientX - 24;
    if (left + w > vw - 8) left = Math.max(8, vw - w - 8);
    const top = Math.max(8, clientY - h - 6);
    tip.style.left = `${left}px`;
    tip.style.top = `${top}px`;
  }
}

/** Açılır kart (TradingView "Economic events" kartı gibi). Yalnız textContent; olay adları HTML olarak yorumlanmaz. */
export function renderTooltipContent(tip: HTMLElement, events: readonly CalendarEvent[], tz: TimezoneId): void {
  tip.replaceChildren();
  const top = events.reduce((a, b) => (CALENDAR_IMPORTANCE_RANK[b.importance] > CALENDAR_IMPORTANCE_RANK[a.importance] ? b : a));
  const accent = document.createElement('div');
  accent.style.cssText = `position:absolute;left:0;top:0;bottom:0;width:5px;background:${CALENDAR_IMPORTANCE_COLORS[top.importance]}`;
  tip.appendChild(accent);
  const title = document.createElement('div');
  title.style.cssText = 'font-size:15px;font-weight:600;margin-bottom:10px';
  title.textContent = 'Ekonomik olaylar';
  tip.appendChild(title);
  const max = 4;
  events.slice(0, max).forEach((ev, i) => {
    const box = document.createElement('div');
    if (i > 0) box.style.cssText = 'margin-top:12px;padding-top:12px;border-top:1px solid var(--tv-border)';
    // tarih · saat + önem çubukları
    const meta = document.createElement('div');
    meta.style.cssText = 'display:flex;align-items:center;justify-content:space-between;color:var(--tv-text-muted);font-size:12px';
    const when = document.createElement('span');
    when.textContent = `${formatEventDateTime(ev, tz)} (${TZ_LABELS[tz] ?? tz})${ev.tentative ? ' · saat kesin değil' : ''}`;
    const bars = document.createElement('span');
    bars.title = `Önem: ${CALENDAR_IMPORTANCE_LABELS[ev.importance]}`;
    bars.style.cssText = 'display:inline-flex;align-items:flex-end;gap:2px;height:12px';
    const level = CALENDAR_IMPORTANCE_RANK[ev.importance];
    for (let k = 1; k <= 3; k++) {
      const b = document.createElement('span');
      b.style.cssText = `width:3px;height:${3 + k * 3}px;border-radius:1px;background:${k <= level ? '#2962ff' : 'var(--tv-border)'}`;
      bars.appendChild(b);
    }
    meta.append(when, bars);
    box.appendChild(meta);
    // bayrak + ad
    const head = document.createElement('div');
    head.style.cssText = 'display:flex;align-items:center;gap:8px;margin-top:8px;font-size:14px;font-weight:600';
    const flag = document.createElement('img');
    flag.src = getFlagDataUrl(ev.currency || ev.country);
    flag.alt = '';
    flag.title = countryLabel(ev.country);
    flag.style.cssText = 'width:20px;height:20px;border-radius:50%;flex:none';
    const name = document.createElement('span');
    name.textContent = ev.name;
    head.append(flag, name);
    box.appendChild(head);
    // değerler
    const grid = document.createElement('div');
    grid.style.cssText = 'display:grid;grid-template-columns:repeat(3,1fr);gap:2px 10px;margin-top:10px;font-variant-numeric:tabular-nums';
    const tone = actualTone(ev);
    const vals: Array<[string, number | null, string | undefined]> = [
      ['Gerçekleşen', ev.actual, tone === 'up' ? 'var(--tv-up)' : tone === 'down' ? 'var(--tv-down)' : undefined],
      ['Beklenti', ev.forecast, undefined],
      ['Önceki', ev.revised ?? ev.previous, undefined],
    ];
    for (const [l] of vals) {
      const c = document.createElement('span');
      c.style.cssText = 'color:var(--tv-text-muted);font-size:12px';
      c.textContent = l;
      grid.appendChild(c);
    }
    for (const [, v, color] of vals) {
      const c = document.createElement('span');
      c.style.cssText = `font-size:14px;font-weight:600${color ? `;color:${color}` : ''}`;
      c.textContent = v === null ? '—' : formatCalendarValue(v, ev);
      grid.appendChild(c);
    }
    box.appendChild(grid);
    tip.appendChild(box);
  });
  if (events.length > max) {
    const more = document.createElement('div');
    more.style.cssText = 'margin-top:8px;font-size:12px;color:var(--tv-text-muted)';
    more.textContent = `+${events.length - max} olay daha`;
    tip.appendChild(more);
  }
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.textContent = 'Tüm ekonomik olayları gör';
  btn.style.cssText =
    'margin-top:14px;padding:7px 12px;border-radius:8px;border:1px solid var(--tv-border);background:transparent;color:var(--tv-text);font:inherit;font-size:13px;cursor:pointer';
  btn.addEventListener('mouseenter', () => (btn.style.background = 'var(--tv-elevated)'));
  btn.addEventListener('mouseleave', () => (btn.style.background = 'transparent'));
  btn.addEventListener('click', () => {
    tip.style.display = 'none';
    requestOpenCalendarPanel();
  });
  tip.appendChild(btn);
}
