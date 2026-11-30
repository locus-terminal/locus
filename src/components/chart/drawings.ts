import type {
  Coordinate,
  ISeriesApi,
  ITimeScaleApi,
  Logical,
  Time,
  UTCTimestamp,
} from 'lightweight-charts';
import { SYMBOL_MAP, TIMEFRAME_SECONDS } from '../../constants/symbols.ts';
import type {
  BrushDrawing,
  CandleBar,
  ChartDrawing,
  DrawingAnchorPoint,
  DrawingLineStyle,
  DrawingToolType,
  DrawingVisibilityConfig,
  FibDrawing,
  FibLevelConfig,
  HorizontalLineDrawing,
  PositionDrawing,
  RectangleDrawing,
  SymbolId,
  TextDrawing,
  ThemeMode,
  Timeframe,
  TrendLineDrawing,
  VerticalLineDrawing,
} from '../../types/market.ts';
import { getInstrumentMeta } from './chartSettings.ts';
import { formatPrice } from './chartTheme.ts';
// [SIM-HIGH-22/24 | SIM-MED-29] shared sanitizers
import { clampNumber, sanitizeCssColor, stripDangerousKeys } from './sanitize.ts';
import {
  isDrawingStackedBottom,
  loadDrawingToolDefault,
  TOOL_DEFAULT_EXCLUDED_KEYS,
} from './drawingToolDefaults.ts';
// [MAGNET-V2 | spec §1] TradingView 1:1 mıknatıs motoru (tek sütun kilidi + 1D dikey mesafe + ham fiyat).
import {
  DEFAULT_MAGNET_CONFIG,
  resolveMagnetPoint,
  type ChartCoordinateAdapter,
  type DisplayedBarData,
  type MagnetConfig,
  type PointerDeviceType,
} from './magnetResolver.ts';
import {
  clipLineToViewport,
  computeFibExtensionPrices,
  computeFibRetracementPrices,
  computeWrappedTextLayout,
  createTextLayoutCache,
  formatMeasureDuration,
  formatMeasureUnits,
  lockAngle45,
  lockSquareCorner,
  pointInBox,
  pointInRect,
  pointToSegmentDistance,
  positionsBox,
  positionsLine,
  type TextLayoutCache,
} from './geometryMath.ts';
import { appStorage } from '../../services/persist.ts';
import { fractionalLogicalToX } from './logicalCoord.ts';

export const DRAWING_COLORS = {
  hline: '#2962ff',
  vline: '#f59e0b',
  trendline: '#2962ff',
  ray: '#2962ff',
  hray: '#2962ff',
  fib: '#2962ff',
  // [TV-RECT-UX | kullanıcı geri bildirimi 2026-11-27] TradingView referans görüntüsündeki varsayılan kutu:
  // çok açık kırmızı dolgu (#F23645 ~%8), görünmez kenarlık.
  rectangleBorder: 'rgba(242, 54, 69, 0)',
  rectangleFill: 'rgba(242, 54, 69, 0.08)',
  brush: '#2962ff',
  text: '#d1d4dc',
  textLight: '#131722',
  selected: '#f23645',
  preview: '#2962ff',
  // [2026-11-29] Long/Short pozisyon: TradingView varsayılanları.
  positionProfit: 'rgba(8, 153, 129, 0.2)',
  positionLoss: 'rgba(242, 54, 69, 0.2)',
  positionLine: '#787b86',
} as const;

export const DEFAULT_FIB_LEVELS: readonly FibLevelConfig[] = [
  { ratio: 0, color: '#787b86', visible: true },
  { ratio: 0.236, color: '#f44336', visible: true },
  { ratio: 0.382, color: '#ff9800', visible: true },
  { ratio: 0.5, color: '#4caf50', visible: true },
  { ratio: 0.618, color: '#009688', visible: true },
  { ratio: 0.786, color: '#2196f3', visible: true },
  { ratio: 1, color: '#787b86', visible: true },
  { ratio: 1.618, color: '#2962ff', visible: true },
  { ratio: 0.25, color: '#e91e63', visible: false },
  { ratio: 0.75, color: '#00bcd4', visible: false },
  { ratio: -0.272, color: '#9c27b0', visible: false },
  { ratio: 0.9, color: '#673ab7', visible: false },
  { ratio: 0.875, color: '#3f51b5', visible: false },
  { ratio: 0.625, color: '#009688', visible: false },
  { ratio: 0.375, color: '#ff9800', visible: false },
  { ratio: 0.125, color: '#f44336', visible: false },
  { ratio: 2, color: '#607d8b', visible: false },
  { ratio: 2.618, color: '#9c27b0', visible: false },
  { ratio: 4, color: '#e91e63', visible: false },
  { ratio: 10, color: '#795548', visible: false },
  { ratio: 0.9375, color: '#5c6bc0', visible: false },
  { ratio: 0.8125, color: '#26a69a', visible: false },
  { ratio: 0.6875, color: '#26c6da', visible: false },
  { ratio: 0.5625, color: '#66bb6a', visible: false },
  { ratio: 0.4375, color: '#9ccc65', visible: false },
  { ratio: 0.3125, color: '#ffa726', visible: false },
  { ratio: 0.1875, color: '#ef5350', visible: false },
  { ratio: 0.0625, color: '#ab47bc', visible: false },
];

export const DEFAULT_FIB_EXTENSION_LEVELS: readonly FibLevelConfig[] = [
  { ratio: 0, color: '#787b86', visible: true },
  { ratio: 0.382, color: '#ff9800', visible: true },
  { ratio: 0.5, color: '#4caf50', visible: true },
  { ratio: 0.618, color: '#009688', visible: true },
  { ratio: 1, color: '#2962ff', visible: true },
  { ratio: 1.272, color: '#3f51b5', visible: true },
  { ratio: 1.618, color: '#e91e63', visible: true },
  { ratio: 2.618, color: '#9c27b0', visible: true },
];

const STORAGE_PREFIX = 'tv_chart_drawings_v1:';
const PERSISTENT_DRAWING_TYPES = new Set<string>([
  'hline',
  'vline',
  'hray',
  'trendline',
  'ray',
  'fib_retracement',
  'fib_extension',
  'rectangle',
  'brush',
  'text',
  'long_position',
  'short_position',
]);

const sharedTextLayoutCache: TextLayoutCache = createTextLayoutCache(160);

export function createDefaultVisibilityConfig(): DrawingVisibilityConfig {
  return {
    ticks: true,
    seconds: { enabled: true, min: 1, max: 59 },
    minutes: { enabled: true, min: 1, max: 59 },
    hours: { enabled: true, min: 1, max: 24 },
    days: { enabled: true, min: 1, max: 366 },
    weeks: { enabled: true, min: 1, max: 52 },
    months: { enabled: true, min: 1, max: 12 },
    ranges: true,
  };
}

const TIMEFRAME_VISIBILITY_UNIT: Record<
  Timeframe,
  { category: 'minutes' | 'hours' | 'days' | 'weeks' | 'months'; value: number }
> = {
  '1m': { category: 'minutes', value: 1 },
  '2m': { category: 'minutes', value: 2 },
  '3m': { category: 'minutes', value: 3 },
  '4m': { category: 'minutes', value: 4 },
  '5m': { category: 'minutes', value: 5 },
  '10m': { category: 'minutes', value: 10 },
  '15m': { category: 'minutes', value: 15 },
  '30m': { category: 'minutes', value: 30 },
  '1h': { category: 'hours', value: 1 },
  '4h': { category: 'hours', value: 4 },
  D: { category: 'days', value: 1 },
  W: { category: 'weeks', value: 1 },
  M: { category: 'months', value: 1 },
  '3M': { category: 'months', value: 3 },
  '6M': { category: 'months', value: 6 },
  '12M': { category: 'months', value: 12 },
};

export function isDrawingVisibleInTimeframe(
  drawing: ChartDrawing,
  timeframe?: Timeframe
): boolean {
  if (drawing.visible === false) return false;
  if (!drawing.visibility || !timeframe) return true;
  const unit = TIMEFRAME_VISIBILITY_UNIT[timeframe];
  if (!unit) return true;
  const range = drawing.visibility[unit.category];
  if (!range) return true;
  return range.enabled && unit.value >= range.min && unit.value <= range.max;
}

export function createDrawingId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `drw_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

function isFiniteNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function sanitizeLineStyle(raw: unknown): DrawingLineStyle | undefined {
  return raw === 'solid' || raw === 'dashed' || raw === 'dotted' ? raw : undefined;
}

// [SIM-MED-22 | sim-7 C-02 | SIM-HIGH-24 | sim-10 XSS-02] Exported so clipboard / template paths
// share one level sanitizer: drops non-object / non-finite-ratio items, validates colors, strips
// prototype keys by rebuilding each level from scratch.
const MAX_FIB_LEVELS = 64;
const FIB_LEVEL_FALLBACK_COLOR = '#787b86';

export function sanitizeFibLevels(
  raw: unknown,
  fallback: readonly FibLevelConfig[]
): FibLevelConfig[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    return fallback.map((l) => ({ ...l }));
  }
  const clean: FibLevelConfig[] = [];
  for (const item of raw) {
    if (clean.length >= MAX_FIB_LEVELS) break;
    if (
      item &&
      typeof item === 'object' &&
      !Array.isArray(item) &&
      isFiniteNum((item as FibLevelConfig).ratio)
    ) {
      clean.push({
        ratio: (item as FibLevelConfig).ratio,
        color: sanitizeCssColor((item as FibLevelConfig).color, FIB_LEVEL_FALLBACK_COLOR),
        visible: (item as FibLevelConfig).visible !== false,
      });
    }
  }
  return clean.length > 0 ? clean : fallback.map((l) => ({ ...l }));
}

// [SIM-HIGH-22 | sim-10 PP-01] Rebuilds a visibility config from scratch (no prototype keys,
// finite integer min/max clamped to each unit's bounds, min <= max). Invalid input → undefined.
const VISIBILITY_UNIT_BOUNDS: ReadonlyArray<{
  key: 'seconds' | 'minutes' | 'hours' | 'days' | 'weeks' | 'months';
  max: number;
}> = [
  { key: 'seconds', max: 59 },
  { key: 'minutes', max: 59 },
  { key: 'hours', max: 24 },
  { key: 'days', max: 366 },
  { key: 'weeks', max: 52 },
  { key: 'months', max: 12 },
];

export function sanitizeDrawingVisibility(raw: unknown): DrawingVisibilityConfig | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const src = raw as Record<string, unknown>;
  const def = createDefaultVisibilityConfig();
  const out: DrawingVisibilityConfig = {
    ...def,
    ticks: src.ticks !== false,
    ranges: src.ranges !== false,
  };
  for (const { key, max } of VISIBILITY_UNIT_BOUNDS) {
    const r = src[key];
    if (!r || typeof r !== 'object' || Array.isArray(r)) continue;
    const rr = r as Record<string, unknown>;
    let lo = Math.round(clampNumber(rr.min, def[key].min, 1, max));
    let hi = Math.round(clampNumber(rr.max, def[key].max, 1, max));
    if (lo > hi) [lo, hi] = [hi, lo];
    out[key] = { enabled: rr.enabled !== false, min: lo, max: hi };
  }
  return out;
}

const OPTIONAL_COLOR_KEYS = [
  'profitColor',
  'lossColor',
  'textColor',
  'fillColor',
  'middleLineColor',
  'backgroundColor',
  'borderColor',
  'trendLineColor',
] as const;
const LINE_WIDTH_KEYS = ['lineWidth', 'middleLineWidth', 'trendLineWidth'] as const;
const FONT_SIZE_KEYS = ['fontSize', 'textFontSize'] as const;
const LINE_STYLE_KEYS = ['lineStyle', 'middleLineStyle', 'trendLineStyle'] as const;
const BOOLEAN_KEYS = [
  'showPriceLabel',
  'showTimeLabel',
  'borderVisible',
  'middleLineVisible',
  'backgroundVisible',
  'extendLeft',
  'extendRight',
  'showPriceRange',
  'showPercentChange',
  'showAngle',
  'showBarsCount',
  'bold',
  'italic',
  'textBold',
  'textItalic',
  'useOneColor',
  'reverse',
  'useLogScale',
  'showPrices',
  'showLevels',
  'showText',
  'trendLineVisible',
  'smooth',
  'showBackground',
  'showBorder',
  'locked',
  'visible',
] as const;
const ENUM_KEYS: ReadonlyArray<readonly [string, ReadonlySet<string>]> = [
  ['textAlign', new Set(['left', 'center', 'right'])],
  ['textVAlign', new Set(['top', 'middle', 'bottom', 'inside'])],
  ['labelsHorzAlign', new Set(['left', 'center', 'right'])],
  ['labelsVertAlign', new Set(['top', 'middle', 'bottom'])],
  ['levelLabelFormat', new Set(['values', 'percent'])],
  ['zLayer', new Set(['front', 'back'])],
];
const MAX_DRAWING_TEXT_LENGTH = 5000;

function defaultColorForDrawingType(type: unknown): string {
  switch (type) {
    case 'hline':
      return DRAWING_COLORS.hline;
    case 'vline':
      return DRAWING_COLORS.vline;
    case 'rectangle':
      return DRAWING_COLORS.rectangleBorder;
    case 'brush':
      return DRAWING_COLORS.brush;
    case 'text':
      return DRAWING_COLORS.text;
    case 'fib_retracement':
    case 'fib_extension':
      return DRAWING_COLORS.fib;
    default:
      return DRAWING_COLORS.trendline;
  }
}

/**
 * [SIM-HIGH-22 | SIM-HIGH-24 | SIM-MED-29 | sim-10 PP-01, PP-03, XSS-02 | sim-7 D-06]
 * Sanitizes the *style* surface of a drawing-like record coming from an untrusted source
 * (localStorage, clipboard, BroadcastChannel, template payload). Returns a brand-new object:
 * - `__proto__` / `constructor` / `prototype` own keys removed at every depth,
 * - every color field passes the strict `sanitizeCssColor` allow-list (required `color` falls back
 *   to the tool default, optional colors are dropped),
 * - widths / font sizes / opacity / wrap width / zIndex are finite and clamped,
 * - line styles, enums and booleans of the wrong type are dropped,
 * - `levels`, `points` and `visibility` are rebuilt from scratch.
 * Geometry (time/price) is NOT validated here; callers keep their own anchor checks.
 */
export function sanitizeDrawingStyleFields(raw: Record<string, unknown>): Record<string, unknown> {
  const out = stripDangerousKeys(raw);

  // `color` is required on every ChartDrawing type → always present after sanitizing
  out.color = sanitizeCssColor(out.color, defaultColorForDrawingType(out.type));
  for (const key of OPTIONAL_COLOR_KEYS) {
    if (!(key in out)) continue;
    const c = sanitizeCssColor(out[key]);
    if (c === undefined) delete out[key];
    else out[key] = c;
  }
  for (const key of LINE_WIDTH_KEYS) {
    if (!(key in out)) continue;
    const n = clampNumber(out[key], undefined, 0.5, 10);
    if (n === undefined) delete out[key];
    else out[key] = n;
  }
  for (const key of FONT_SIZE_KEYS) {
    if (!(key in out)) continue;
    const n = clampNumber(out[key], undefined, 6, 96);
    if (n === undefined) delete out[key];
    else out[key] = n;
  }
  for (const key of LINE_STYLE_KEYS) {
    if (!(key in out)) continue;
    const ls = sanitizeLineStyle(out[key]);
    if (ls === undefined) delete out[key];
    else out[key] = ls;
  }
  for (const key of BOOLEAN_KEYS) {
    if (key in out && typeof out[key] !== 'boolean') delete out[key];
  }
  for (const [key, allowed] of ENUM_KEYS) {
    if (key in out && (typeof out[key] !== 'string' || !allowed.has(out[key] as string))) {
      delete out[key];
    }
  }
  if ('backgroundOpacity' in out) {
    const n = clampNumber(out.backgroundOpacity, undefined, 0, 1);
    if (n === undefined) delete out.backgroundOpacity;
    else out.backgroundOpacity = n;
  }
  if ('wordWrapWidth' in out) {
    const n = clampNumber(out.wordWrapWidth, undefined, 60, 4000);
    if (n === undefined) delete out.wordWrapWidth;
    else out.wordWrapWidth = n;
  }
  if ('zIndex' in out) {
    const n = clampNumber(out.zIndex, undefined, -1_000_000, 1_000_000);
    if (n === undefined) delete out.zIndex;
    else out.zIndex = n;
  }
  for (const key of ['createdAt', 'updatedAt'] as const) {
    if (key in out && !isFiniteNum(out[key])) delete out[key];
  }
  if ('text' in out) {
    if (typeof out.text !== 'string') delete out.text;
    else if ((out.text as string).length > MAX_DRAWING_TEXT_LENGTH) {
      out.text = (out.text as string).slice(0, MAX_DRAWING_TEXT_LENGTH);
    }
  }
  if ('visibility' in out) {
    const vis = sanitizeDrawingVisibility(out.visibility);
    if (vis) out.visibility = vis;
    else delete out.visibility;
  }
  if ('levels' in out) {
    const fallback =
      out.type === 'fib_extension' ? DEFAULT_FIB_EXTENSION_LEVELS : DEFAULT_FIB_LEVELS;
    out.levels = sanitizeFibLevels(out.levels, fallback);
  }
  if (Array.isArray(out.points)) {
    out.points = (out.points as unknown[])
      .filter(
        (p): p is DrawingAnchorPoint =>
          Boolean(p) &&
          typeof p === 'object' &&
          isFiniteNum((p as DrawingAnchorPoint).time) &&
          isFiniteNum((p as DrawingAnchorPoint).price)
      )
      .map((p) => ({ time: p.time, price: p.price }));
  }
  for (const key of ['extTime', 'extPrice'] as const) {
    if (key in out && !isFiniteNum(out[key])) delete out[key];
  }
  return out;
}

function isValidPersistedDrawing(raw: unknown, symbol: SymbolId): raw is ChartDrawing {
  if (!raw || typeof raw !== 'object') return false;
  const d = raw as Record<string, unknown>;
  if (
    d.symbol !== symbol ||
    typeof d.id !== 'string' ||
    typeof d.type !== 'string' ||
    !PERSISTENT_DRAWING_TYPES.has(d.type)
  ) {
    return false;
  }

  switch (d.type) {
    case 'hline':
      return isFiniteNum(d.price);
    case 'vline':
      return isFiniteNum(d.time);
    case 'hray':
    case 'trendline':
    case 'ray':
    case 'rectangle':
      return (
        isFiniteNum(d.startTime) &&
        isFiniteNum(d.endTime) &&
        isFiniteNum(d.startPrice) &&
        isFiniteNum(d.endPrice)
      );
    case 'long_position':
    case 'short_position':
      return (
        isFiniteNum(d.startTime) &&
        isFiniteNum(d.endTime) &&
        isFiniteNum(d.entryPrice) &&
        isFiniteNum(d.targetPrice) &&
        isFiniteNum(d.stopPrice)
      );
    case 'fib_retracement':
    case 'fib_extension':
      return (
        isFiniteNum(d.startTime) &&
        isFiniteNum(d.endTime) &&
        isFiniteNum(d.startPrice) &&
        isFiniteNum(d.endPrice)
      );
    case 'brush':
      return (
        Array.isArray(d.points) &&
        d.points.length > 0 &&
        d.points.every(
          (p) =>
            Boolean(p) &&
            typeof p === 'object' &&
            isFiniteNum((p as DrawingAnchorPoint).time) &&
            isFiniteNum((p as DrawingAnchorPoint).price)
        )
      );
    case 'text':
      return isFiniteNum(d.time) && isFiniteNum(d.price) && typeof d.text === 'string';
    default:
      return false;
  }
}

// [SIM-MED-29 | sim-10 PP-03 | SIM-HIGH-24 | sim-10 XSS-02 | sim-7 D-06] Every persisted
// drawing (not only Fib) is rebuilt via sanitizeDrawingStyleFields: own `__proto__` keys are
// dropped and bad colors / lineWidth / fontSize no longer reach canvas or inline DOM styles.
function normalizeLoadedDrawing(raw: ChartDrawing): ChartDrawing {
  const clean = sanitizeDrawingStyleFields(raw as unknown as Record<string, unknown>);
  if (raw.type === 'fib_retracement' || raw.type === 'fib_extension') {
    const fallback =
      raw.type === 'fib_extension' ? DEFAULT_FIB_EXTENSION_LEVELS : DEFAULT_FIB_LEVELS;
    return {
      ...(clean as unknown as FibDrawing),
      lineStyle: sanitizeLineStyle(clean.lineStyle) ?? 'solid',
      levels: sanitizeFibLevels(clean.levels, fallback),
    };
  }
  return clean as unknown as ChartDrawing;
}

/** [BACKTEST | 2026-11-29] `ns` verilirse çizimler ayrı anahtarda tutulur (backtest oturumu ana grafiğe karışmasın). */
export function loadDrawingsForSymbol(symbol: SymbolId, ns?: string): ChartDrawing[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const key = `${STORAGE_PREFIX}${ns ? `${ns}:` : ''}${symbol}`;
    const raw = appStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out: ChartDrawing[] = [];
    for (const item of parsed) {
      if (isValidPersistedDrawing(item, symbol)) {
        out.push(normalizeLoadedDrawing(item));
      }
    }
    return migrateDrawingsToBackLayer(key, out);
  } catch {
    return [];
  }
}

// [LAYER-DEFAULT | 2026-11-30] Tek seferlik: eski kayıtlarda Visual order 'front' yazmış olabilir;
// hepsi mumların altına alınır (sıra korunur: eski back < front zIndex'leri zaten artan). İşaret anahtarı
// çizim önekini taşır ki layout kapsamında kalsın.
const LAYER_BACK_MIGRATION_MARK = '~layer-back-v1:';

function migrateDrawingsToBackLayer(key: string, drawings: ChartDrawing[]): ChartDrawing[] {
  const markKey = `${STORAGE_PREFIX}${LAYER_BACK_MIGRATION_MARK}${key.slice(STORAGE_PREFIX.length)}`;
  try {
    if (appStorage.getItem(markKey) === '1') return drawings;
    let changed = false;
    const next = drawings.map((d) => {
      if ((d as { zLayer?: DrawingZLayer }).zLayer !== 'front') return d;
      changed = true;
      return { ...d, zLayer: 'back' } as ChartDrawing;
    });
    if (changed) appStorage.setItem(key, JSON.stringify(next));
    appStorage.setItem(markKey, '1');
    return next;
  } catch {
    return drawings;
  }
}

export function saveDrawingsForSymbol(symbol: SymbolId, drawings: readonly ChartDrawing[], ns?: string): void {
  try {
    if (typeof localStorage === 'undefined') return;
    appStorage.setItem(`${STORAGE_PREFIX}${ns ? `${ns}:` : ''}${symbol}`, JSON.stringify(drawings));
  } catch {
    // Ignore storage quota/security errors
  }
}

export interface CreateDefaultDrawingParams {
  symbol: SymbolId;
  time: number;
  price: number;
  endTime?: number;
  endPrice?: number;
  extTime?: number;
  extPrice?: number;
  points?: DrawingAnchorPoint[];
  text?: string;
  theme?: ThemeMode;
  color?: string;
  /** [2026-11-29] Pozisyon aracı: hedef ve stop fiyatı (yoksa girişin ±%0,2'si). */
  targetPrice?: number;
  stopPrice?: number;
}

/**
 * Creates a fully-populated default drawing instance for any persistent drawing tool.
 * [TOOL-DEFAULTS | 2026-11-30] Fabrika stili + kullanıcının o araç için kaydettiği varsayılan
 * ("Varsayılan olarak kaydet" ya da en son seçilen şablon).
 */
export function createDefaultDrawing(
  type: ChartDrawing['type'],
  params: CreateDefaultDrawingParams
): ChartDrawing {
  const drawing = applyDrawingToolDefaults(createFactoryDrawing(type, params), params.color);
  // [STACK-PREF | 2026-11-30] Kullanıcı bu aracı geriye attıysa yeni çizim de en altta başlar
  // (zIndex en küçük; eşitlikte dizi sırası korunur). Aksi halde zIndex yok = en üst.
  if (isDrawingStackedBottom(type)) {
    return { ...drawing, zLayer: 'back', zIndex: DRAWING_BOTTOM_Z_INDEX } as ChartDrawing;
  }
  return drawing;
}

/** sanitize'ın izin verdiği en küçük zIndex: "en altta başla" tercihi için. */
export const DRAWING_BOTTOM_Z_INDEX = -1_000_000;

/**
 * Kayıtlı araç varsayılanını bir çizimin stiline uygular (konum/içerik alanlarına dokunmaz).
 * `explicitColor` verildiyse (ör. + menüsünden renkli yatay çizgi) renk o kalır.
 */
export function applyDrawingToolDefaults(
  drawing: ChartDrawing,
  explicitColor?: string
): ChartDrawing {
  const payload = loadDrawingToolDefault(drawing.type);
  if (!payload) return drawing;
  const next: Record<string, unknown> = { ...drawing };
  const isFib = drawing.type === 'fib_retracement' || drawing.type === 'fib_extension';
  for (const [k, v] of Object.entries(payload)) {
    if (v === undefined || TOOL_DEFAULT_EXCLUDED_KEYS.has(k)) continue;
    if (k === 'levels' && !isFib) continue;
    next[k] = v && typeof v === 'object' ? JSON.parse(JSON.stringify(v)) : v;
  }
  if (explicitColor !== undefined) next.color = explicitColor;
  return sanitizeDrawingStyleFields(next) as unknown as ChartDrawing;
}

/** Fabrika (kod içi) varsayılanlarıyla çizim; kullanıcı varsayılanı uygulanmaz. */
export function createFactoryDrawing(
  type: ChartDrawing['type'],
  params: CreateDefaultDrawingParams
): ChartDrawing {
  const now = Date.now();
  const id = createDrawingId();
  const endTime = params.endTime ?? params.time;
  const endPrice = params.endPrice ?? params.price;

  switch (type) {
    case 'hline': {
      const d: HorizontalLineDrawing = {
        id,
        type: 'hline',
        symbol: params.symbol,
        price: params.price,
        color: params.color ?? DRAWING_COLORS.hline,
        lineWidth: 1.5,
        lineStyle: 'solid',
        showPriceLabel: true,
        visible: true,
        locked: false,
        createdAt: now,
        updatedAt: now,
      };
      return d;
    }
    case 'vline': {
      const d: VerticalLineDrawing = {
        id,
        type: 'vline',
        symbol: params.symbol,
        time: params.time,
        color: params.color ?? DRAWING_COLORS.vline,
        lineWidth: 1.5,
        lineStyle: 'solid',
        showTimeLabel: true,
        visible: true,
        locked: false,
        createdAt: now,
        updatedAt: now,
      };
      return d;
    }
    case 'hray': {
      const d: TrendLineDrawing = {
        id,
        type: 'hray',
        symbol: params.symbol,
        startTime: params.time,
        endTime: Math.max(params.time + 1, endTime),
        startPrice: params.price,
        endPrice: params.price,
        color: params.color ?? DRAWING_COLORS.hray,
        lineWidth: 1.75,
        lineStyle: 'solid',
        extendRight: true,
        visible: true,
        locked: false,
        createdAt: now,
        updatedAt: now,
      };
      return d;
    }
    case 'trendline':
    case 'ray': {
      const d: TrendLineDrawing = {
        id,
        type,
        symbol: params.symbol,
        startTime: params.time,
        endTime,
        startPrice: params.price,
        endPrice,
        color: params.color ?? DRAWING_COLORS.trendline,
        lineWidth: 1.75,
        lineStyle: 'solid',
        extendLeft: false,
        extendRight: type === 'ray',
        visible: true,
        locked: false,
        createdAt: now,
        updatedAt: now,
      };
      return d;
    }
    case 'fib_retracement': {
      const d: FibDrawing = {
        id,
        type: 'fib_retracement',
        symbol: params.symbol,
        startTime: params.time,
        startPrice: params.price,
        endTime,
        endPrice,
        color: params.color ?? DRAWING_COLORS.fib,
        lineWidth: 1.25,
        lineStyle: 'solid',
        levels: DEFAULT_FIB_LEVELS.map((l) => ({ ...l })),
        useOneColor: false,
        extendLeft: false,
        extendRight: false,
        reverse: false,
        useLogScale: false,
        showPrices: true,
        showLevels: true,
        levelLabelFormat: 'values',
        labelsHorzAlign: 'left',
        labelsVertAlign: 'bottom',
        fontSize: 10,
        backgroundOpacity: 0.12,
        trendLineVisible: true,
        trendLineColor: '#787b86',
        trendLineStyle: 'dashed',
        trendLineWidth: 1,
        visible: true,
        locked: false,
        createdAt: now,
        updatedAt: now,
      };
      return d;
    }
    case 'fib_extension': {
      const d: FibDrawing = {
        id,
        type: 'fib_extension',
        symbol: params.symbol,
        startTime: params.time,
        startPrice: params.price,
        endTime,
        endPrice,
        extTime: params.extTime ?? endTime,
        extPrice: params.extPrice ?? endPrice,
        color: params.color ?? DRAWING_COLORS.fib,
        lineWidth: 1.25,
        lineStyle: 'solid',
        levels: DEFAULT_FIB_EXTENSION_LEVELS.map((l) => ({ ...l })),
        useOneColor: false,
        extendLeft: false,
        extendRight: false,
        reverse: false,
        useLogScale: false,
        showPrices: true,
        showLevels: true,
        levelLabelFormat: 'values',
        labelsHorzAlign: 'left',
        labelsVertAlign: 'bottom',
        fontSize: 10,
        backgroundOpacity: 0.1,
        trendLineVisible: true,
        trendLineColor: '#787b86',
        trendLineStyle: 'dashed',
        trendLineWidth: 1,
        visible: true,
        locked: false,
        createdAt: now,
        updatedAt: now,
      };
      return d;
    }
    case 'long_position':
    case 'short_position': {
      const isLong = type === 'long_position';
      const off = Math.abs(params.price) * 0.002 || 1;
      const d: PositionDrawing = {
        id,
        type,
        symbol: params.symbol,
        startTime: params.time,
        endTime,
        entryPrice: params.price,
        targetPrice: params.targetPrice ?? (isLong ? params.price + off * 2 : params.price - off * 2),
        stopPrice: params.stopPrice ?? (isLong ? params.price - off : params.price + off),
        color: params.color ?? DRAWING_COLORS.positionLine,
        profitColor: DRAWING_COLORS.positionProfit,
        lossColor: DRAWING_COLORS.positionLoss,
        lineWidth: 1,
        lineStyle: 'solid',
        visible: true,
        locked: false,
        createdAt: now,
        updatedAt: now,
      };
      return d;
    }
    case 'rectangle': {
      const d: RectangleDrawing = {
        id,
        type: 'rectangle',
        symbol: params.symbol,
        startTime: params.time,
        endTime,
        startPrice: params.price,
        endPrice,
        color: params.color ?? DRAWING_COLORS.rectangleBorder,
        fillColor: DRAWING_COLORS.rectangleFill,
        // [TV-RECT-UX | kullanıcı geri bildirimi 2026-11-27] TradingView varsayılan kalınlık 2px.
        lineWidth: 2,
        // [TV-RECT-UX] Kenarlık görünmez olduğu için yazı rengi ayrı: TradingView varsayılanı mavi.
        textColor: '#2962ff',
        lineStyle: 'solid',
        borderVisible: true,
        backgroundVisible: true,
        middleLineVisible: false,
        extendLeft: false,
        extendRight: false,
        visible: true,
        locked: false,
        createdAt: now,
        updatedAt: now,
      };
      return d;
    }
    case 'brush': {
      const pts =
        params.points && params.points.length > 0
          ? params.points.map((p) => ({ time: p.time, price: p.price }))
          : [{ time: params.time, price: params.price }];
      const d: BrushDrawing = {
        id,
        type: 'brush',
        symbol: params.symbol,
        points: pts,
        color: params.color ?? DRAWING_COLORS.brush,
        lineWidth: 2,
        lineStyle: 'solid',
        smooth: true,
        visible: true,
        locked: false,
        createdAt: now,
        updatedAt: now,
      };
      return d;
    }
    case 'text': {
      const defaultColor =
        params.color ??
        (params.theme === 'light' ? DRAWING_COLORS.textLight : DRAWING_COLORS.text);
      const d: TextDrawing = {
        id,
        type: 'text',
        symbol: params.symbol,
        time: params.time,
        price: params.price,
        text: params.text ?? 'Metin',
        color: defaultColor,
        fontSize: 13,
        bold: false,
        italic: false,
        showBackground: true,
        showBorder: true,
        wordWrapWidth: 260,
        textAlign: 'left',
        visible: true,
        locked: false,
        createdAt: now,
        updatedAt: now,
      };
      return d;
    }
  }
}

export interface ChartGeometryContext {
  timeScale: ITimeScaleApi<Time>;
  series: ISeriesApi<'Candlestick', Time>;
  bars: readonly CandleBar[];
  timeframe: Timeframe;
  symbol: SymbolId;
  theme: ThemeMode;
  paneWidth: number;
  paneHeight: number;
  /**
   * [TV-RECT-UX | kullanıcı geri bildirimi 2026-11-27] Grafik arka planı (ayarlardan çözülmüş). Tutamaç
   * dolgusu uygulama temasına değil grafiğin gerçek arka planına göre seçilir (beyaz grafikte beyaz tutamaç).
   */
  chartBackground?: string;
}

/**
 * Converts a UTC timestamp (seconds) to pane X coordinate, interpolating across
 * timeframes or extrapolating into future whitespace when exact bar time isn't in series.
 */
export function resolveTimeToX(
  ctx: Pick<ChartGeometryContext, 'timeScale' | 'bars' | 'timeframe'>,
  timeSec: number
): number | null {
  const direct = ctx.timeScale.timeToCoordinate(timeSec as UTCTimestamp);
  if (direct !== null) return direct;

  const bars = ctx.bars;
  if (bars.length === 0) return null;

  const tfSec = TIMEFRAME_SECONDS[ctx.timeframe];
  const firstBar = bars[0];
  const lastBar = bars[bars.length - 1];

  if (timeSec <= firstBar.time) {
    const offsetBars = (timeSec - firstBar.time) / tfSec;
    return fractionalLogicalToX(ctx.timeScale, offsetBars);
  }

  if (timeSec >= lastBar.time) {
    const offsetBars = (timeSec - lastBar.time) / tfSec;
    return fractionalLogicalToX(ctx.timeScale, bars.length - 1 + offsetBars);
  }

  // Binary search surrounding bars (MTF snap)
  let lo = 0;
  let hi = bars.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid].time <= timeSec) {
      lo = mid;
    } else {
      hi = mid;
    }
  }

  const left = bars[lo];
  const right = bars[hi];
  const span = right.time - left.time;
  const frac = span > 0 ? (timeSec - left.time) / span : 0;
  return fractionalLogicalToX(ctx.timeScale, lo + frac);
}

/**
 * Converts a pane X coordinate to a UTC timestamp (seconds), extrapolating cleanly
 * when pointing in right-offset whitespace or left of loaded bars.
 */
export function resolveXToTime(
  ctx: Pick<ChartGeometryContext, 'timeScale' | 'bars' | 'timeframe'>,
  x: number
): number | null {
  const direct = ctx.timeScale.coordinateToTime(x as Coordinate);
  if (typeof direct === 'number') return direct;

  const bars = ctx.bars;
  if (bars.length === 0) return null;

  const logical = ctx.timeScale.coordinateToLogical(x as Coordinate);
  if (logical === null) return null;

  const tfSec = TIMEFRAME_SECONDS[ctx.timeframe];
  if (logical <= 0) {
    return Math.round(bars[0].time + logical * tfSec);
  }
  if (logical >= bars.length - 1) {
    return Math.round(bars[bars.length - 1].time + (logical - (bars.length - 1)) * tfSec);
  }

  const idx = Math.max(0, Math.min(bars.length - 2, Math.floor(logical)));
  const frac = logical - idx;
  const left = bars[idx];
  const right = bars[Math.min(bars.length - 1, idx + 1)];
  return Math.round(left.time + frac * (right.time - left.time));
}

export type MagnetMode = 'off' | 'weak' | 'strong';

// [MAGNET-V2 | spec §1.1] Eşikler artık magnetResolver DEFAULT_MAGNET_CONFIG'ten gelir: Zayıf = 60px 1D dikey
// yakınlık (fare), Güçlü = imleç mum sütunundayken mesafe sınırı yok (Infinity). Geriye uyumlu export.
export const WEAK_MAGNET_PX_THRESHOLD = DEFAULT_MAGNET_CONFIG.weakMouseRadiusPx;
export const STRONG_MAGNET_PX_THRESHOLD = Number.POSITIVE_INFINITY;

// [MAGNET-V2 | spec §1.5] Ctrl/Cmd ters çevirme: açıkken geçici Kapalı, kapalıyken geçici GÜÇLÜ (TradingView).
export function getEffectiveMagnetMode(
  baseMode: MagnetMode,
  invertPressed: boolean
): MagnetMode {
  if (!invertPressed) return baseMode;
  return baseMode === 'off' ? 'strong' : 'off';
}

export function constrainSquarePoint(
  anchorX: number,
  anchorY: number,
  x: number,
  y: number,
  paneWidth: number,
  paneHeight: number
): { x: number; y: number } {
  return lockSquareCorner(anchorX, anchorY, x, y, paneWidth, paneHeight);
}

export function constrainAxisDelta(
  startX: number,
  startY: number,
  x: number,
  y: number
): { x: number; y: number } {
  if (Math.abs(x - startX) >= Math.abs(y - startY)) {
    return { x, y: startY };
  }
  return { x: startX, y };
}

export function constrainAngle45Point(
  anchorX: number,
  anchorY: number,
  x: number,
  y: number
): { x: number; y: number } {
  return lockAngle45(anchorX, anchorY, x, y);
}

export interface SnapResult {
  time: number;
  price: number;
  snappedX: number;
  snappedY: number;
  wasSnapped: boolean;
}

/** Optional v2 magnet parameters for {@link resolveChartPoint}. */
export interface ResolveChartPointOptions {
  pointerType?: PointerDeviceType;
  config?: MagnetConfig;
}

/**
 * [MAGNET-V2 | spec §1.1-1.3] ChartGeometryContext → ChartCoordinateAdapter köprüsü.
 * Seri her zaman Candlestick ve `geom.bars` ile birebir beslenir (`buildCandlestickData` yalnız renk
 * ekler; Heikin Ashi / dönüştürülmüş tip yok; replay de `barsRef`'i görünen barlarla değiştirir), bu yüzden
 * `bars[barIndex]` ekranda çizilen OHLC'dir. Kesin indeks: aralık dışı / gelecek boşluğu → null (NearestLeft YOK).
 */
export function createMagnetAdapter(
  geom: Pick<ChartGeometryContext, 'timeScale' | 'series' | 'bars'>
): ChartCoordinateAdapter {
  return {
    coordinateToLogical: (cssX) => geom.timeScale.coordinateToLogical(cssX as Coordinate),
    logicalToCoordinate: (barIndex) => geom.timeScale.logicalToCoordinate(barIndex as Logical),
    priceToCoordinate: (price) => geom.series.priceToCoordinate(price),
    coordinateToPrice: (cssY) => geom.series.coordinateToPrice(cssY as Coordinate),
    getDisplayedPrimaryBar: (_paneId, barIndex): DisplayedBarData | null => {
      if (!Number.isInteger(barIndex) || barIndex < 0 || barIndex >= geom.bars.length) {
        return null;
      }
      const b = geom.bars[barIndex];
      if (!b) return null;
      return { time: b.time, open: b.open, high: b.high, low: b.low, close: b.close };
    },
    // [MAGNET-V2 | spec §1.5] Projede indikatör serisi yok → aday listesi boş.
    getVisibleIndicatorValues: () => [],
  };
}

/**
 * [MAGNET-V2 | spec §1.7] Shift açı kilidi (0°/±45°/±90°) mıknatısa baskındır. Mevcut lockAngle45 /
 * lockSquareCorner geometrisi korunur; 0° yatayda `anchor.price`, 90° dikeyde `anchor.time` birebir
 * kopyalanır (coordinateToPrice round-trip sapması yok). Dikdörtgen kare kilidi değişmedi.
 */
export function resolveAngleLockedPoint(
  ctx: ChartGeometryContext,
  anchor: { time: number; price: number },
  x: number,
  y: number,
  lockKind: 'angle45' | 'square'
): SnapResult | null {
  const ax = resolveTimeToX(ctx, anchor.time);
  const ay = ctx.series.priceToCoordinate(anchor.price);
  if (ax === null || ay === null) return null;
  const constrained =
    lockKind === 'square'
      ? constrainSquarePoint(ax, ay, x, y, ctx.paneWidth, ctx.paneHeight)
      : constrainAngle45Point(ax, ay, x, y);
  const base = resolveChartPoint(ctx, constrained.x, constrained.y, 'off');
  if (!base || lockKind === 'square') return base;
  const horizontal = constrained.y === ay;
  const vertical = constrained.x === ax;
  return {
    ...base,
    time: vertical ? anchor.time : base.time,
    price: horizontal ? anchor.price : base.price,
    snappedX: vertical ? ax : base.snappedX,
    snappedY: horizontal ? ay : base.snappedY,
  };
}

/**
 * Resolves pointer (x, y) to chart (time, price), optionally magnet-snapping.
 * [MAGNET-V2 | spec §1.1-1.3] v2: X tek mum sütununa kilitlenir (round(logical)), yalnız o mumun OHLC'si
 * 1D dikey CSS-px mesafeyle kıyaslanır; yapışınca ham aday fiyatı ve barın tam `time`'ı döner. Gelecek
 * boşluğunda / aralık dışında yapışma yok: ham zaman (resolveXToTime extrapolasyonu) + ham fiyat.
 */
export function resolveChartPoint(
  ctx: ChartGeometryContext,
  x: number,
  y: number,
  magnet: boolean | MagnetMode,
  options?: ResolveChartPointOptions
): SnapResult | null {
  const mode: MagnetMode =
    typeof magnet === 'boolean' ? (magnet ? 'weak' : 'off') : magnet;
  const rawPrice = ctx.series.coordinateToPrice(y as Coordinate);
  const rawTime = resolveXToTime(ctx, x);
  if (rawPrice === null || rawTime === null) return null;

  const raw: SnapResult = {
    time: rawTime,
    price: rawPrice,
    snappedX: x,
    snappedY: y,
    wasSnapped: false,
  };
  if (mode === 'off' || ctx.bars.length === 0) return raw;

  const result = resolveMagnetPoint(
    createMagnetAdapter(ctx),
    { enabled: true, strength: mode, snapToIndicators: false },
    {
      paneId: 'main',
      toolKind: 'generic',
      interactionMode: 'place-point',
      cursorCssX: x,
      cursorCssY: y,
      pointerType: options?.pointerType ?? 'mouse',
      ctrlOrMetaKey: false,
      shiftKey: false,
    },
    options?.config ?? DEFAULT_MAGNET_CONFIG
  );
  if (!result || !result.snapped || typeof result.time !== 'number') return raw;

  return {
    time: result.time,
    price: result.price,
    snappedX: result.x,
    snappedY: result.y,
    wasSnapped: true,
  };
}

export const resolvePointerToChartPoint = resolveChartPoint;

export type RectHandle =
  | 'nw'
  | 'ne'
  | 'sw'
  | 'se'
  | 'n'
  | 's'
  | 'w'
  | 'e'
  | 'body';

export type TwoPointHandle = 'p1' | 'p2' | 'body';
export type ThreePointHandle = 'p1' | 'p2' | 'p3' | 'body';
/** [2026-11-29] Pozisyon tutamaçları: giriş (sol, giriş fiyatı), hedef, stop, sağ kenar, gövde. */
export type PositionHandle = 'entry' | 'target' | 'stop' | 'end' | 'body';

export type HitTestResult =
  | { id: string; type: 'hline'; handle: 'body'; cursor: string }
  | { id: string; type: 'vline'; handle: 'body'; cursor: string }
  | { id: string; type: 'hray'; handle: 'p1' | 'body'; cursor: string }
  | { id: string; type: 'trendline' | 'ray'; handle: TwoPointHandle; cursor: string }
  | { id: string; type: 'fib_retracement' | 'fib_extension'; handle: ThreePointHandle; cursor: string }
  | { id: string; type: 'rectangle'; handle: RectHandle; cursor: string }
  | { id: string; type: 'long_position' | 'short_position'; handle: PositionHandle; cursor: string }
  | { id: string; type: 'brush'; handle: 'body'; cursor: string }
  | { id: string; type: 'text'; handle: 'body'; cursor: string };

export interface HitTestOptions {
  selectedId?: string | null;
  includeLocked?: boolean;
  useLogScale?: boolean;
  timeframe?: Timeframe;
}

const LINE_HIT_TOLERANCE = 7;
const HANDLE_HIT_TOLERANCE = 8;

const TEXT_PADDING_X = 8;
const TEXT_PADDING_Y = 6;

let measureCtxSingleton: CanvasRenderingContext2D | null = null;
function getScratchMeasureCtx(): CanvasRenderingContext2D | null {
  if (measureCtxSingleton) return measureCtxSingleton;
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  measureCtxSingleton = c.getContext('2d');
  return measureCtxSingleton;
}

function buildTextFontString(d: TextDrawing): { font: string; fontSize: number; lineHeight: number } {
  const fontSize = Math.max(10, Math.min(36, d.fontSize ?? 13));
  const weight = d.bold ? '700' : '500';
  const style = d.italic ? 'italic ' : '';
  const font = `${style}${weight} ${fontSize}px -apple-system, BlinkMacSystemFont, "Trebuchet MS", sans-serif`;
  return {
    font,
    fontSize,
    lineHeight: Math.round(fontSize * 1.35),
  };
}

export interface TextDrawingBox {
  left: number;
  top: number;
  width: number;
  height: number;
  lines: readonly string[];
  lineWidths: readonly number[];
  lineHeight: number;
  font: string;
}

export function computeTextDrawingBox(
  d: TextDrawing,
  anchorX: number,
  anchorY: number,
  canvasCtx?: CanvasRenderingContext2D | null,
  cache: TextLayoutCache = sharedTextLayoutCache
): TextDrawingBox {
  const { font, fontSize, lineHeight } = buildTextFontString(d);
  const mctx = canvasCtx ?? getScratchMeasureCtx();
  if (mctx) {
    mctx.font = font;
  }
  const measureFn = (line: string): number =>
    mctx ? mctx.measureText(line).width : line.length * (fontSize * 0.56);

  const wrapW = Math.max(60, d.wordWrapWidth ?? 260);
  const layout = computeWrappedTextLayout(
    measureFn,
    d.text.length > 0 ? d.text : ' ',
    wrapW,
    lineHeight,
    cache,
    font
  );

  const boxW = Math.max(28, layout.maxLineWidth + TEXT_PADDING_X * 2);
  const boxH = Math.max(lineHeight + TEXT_PADDING_Y * 2, layout.totalHeightPx + TEXT_PADDING_Y * 2);
  const align = d.textAlign ?? 'left';
  let left = anchorX;
  if (align === 'center') left = anchorX - boxW * 0.5;
  else if (align === 'right') left = anchorX - boxW;

  return {
    left,
    top: anchorY,
    width: boxW,
    height: boxH,
    lines: layout.lines,
    lineWidths: layout.lineWidths,
    lineHeight: layout.lineHeightPx,
    font,
  };
}

function getFibAnchorCoords(
  geom: ChartGeometryContext,
  d: FibDrawing
): {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  x3: number;
  y3: number;
} | null {
  const x1 = resolveTimeToX(geom, d.startTime);
  const y1 = geom.series.priceToCoordinate(d.startPrice);
  const x2 = resolveTimeToX(geom, d.endTime);
  const y2 = geom.series.priceToCoordinate(d.endPrice);
  if (x1 === null || y1 === null || x2 === null || y2 === null) return null;

  if (d.type === 'fib_extension') {
    const extT = d.extTime ?? d.endTime;
    const extP = d.extPrice ?? d.endPrice;
    const x3 = resolveTimeToX(geom, extT);
    const y3 = geom.series.priceToCoordinate(extP);
    if (x3 === null || y3 === null) return null;
    return { x1, y1, x2, y2, x3, y3 };
  }
  return { x1, y1, x2, y2, x3: x2, y3: y2 };
}

function computeFibSpan(
  d: FibDrawing,
  coords: { x1: number; x2: number; x3: number },
  paneWidth: number
): [number, number] {
  let minX = d.type === 'fib_extension'
    ? Math.min(coords.x1, coords.x2, coords.x3)
    : Math.min(coords.x1, coords.x2);
  let maxX = d.type === 'fib_extension'
    ? Math.max(coords.x1, coords.x2, coords.x3)
    : Math.max(coords.x1, coords.x2);

  if (maxX - minX < 28) {
    maxX = minX + 120;
  }
  if (d.extendLeft) minX = 0;
  if (d.extendRight) maxX = paneWidth;
  return [Math.max(0, minX), Math.min(paneWidth, maxX)];
}

/**
 * 3-tier hit-test arbitration:
 * Tier 1 (8px handles) > Tier 2 (7px lines / Fib levels / Text box) > Tier 3 (Rectangle interior).
 */
export function hitTestDrawings(
  drawings: readonly ChartDrawing[],
  ctx: ChartGeometryContext,
  x: number,
  y: number,
  selectedIdOrOptions?: string | null | HitTestOptions
): HitTestResult | null {
  const opts: HitTestOptions =
    typeof selectedIdOrOptions === 'object' && selectedIdOrOptions !== null
      ? selectedIdOrOptions
      : { selectedId: selectedIdOrOptions ?? null, includeLocked: false };

  const selectedId = opts.selectedId ?? null;
  const includeLocked = opts.includeLocked ?? false;
  const useLogScale = opts.useLogScale ?? false;
  const effectiveTimeframe = opts.timeframe ?? ctx.timeframe;

  const visibleOrder: ChartDrawing[] = [];
  for (let i = 0; i < drawings.length; i++) {
    const d = drawings[i];
    if (!isDrawingVisibleInTimeframe(d, effectiveTimeframe)) continue;
    if (!includeLocked && d.locked) continue;
    visibleOrder.push(d);
  }

  visibleOrder.sort((a, b) => {
    const layerA = getDrawingZLayer(a) === 'back' ? 0 : 1;
    const layerB = getDrawingZLayer(b) === 'back' ? 0 : 1;
    if (layerA !== layerB) return layerA - layerB;
    const zDiff = drawingZIndex(a) - drawingZIndex(b);
    if (zDiff !== 0) return zDiff;
    if (a.id === selectedId) return 1;
    if (b.id === selectedId) return -1;
    return 0;
  });

  let tier1Hit: HitTestResult | null = null;
  let tier2Hit: HitTestResult | null = null;
  let tier3Hit: HitTestResult | null = null;

  for (let i = visibleOrder.length - 1; i >= 0; i--) {
    const d = visibleOrder[i];
    const isSelected = d.id === selectedId;

    if (d.type === 'hline') {
      const ly = ctx.series.priceToCoordinate(d.price);
      if (ly === null) continue;
      if (!tier1Hit && isSelected) {
        const hx1 = Math.min(ctx.paneWidth * 0.25, 140);
        const hx2 = Math.min(ctx.paneWidth * 0.75, ctx.paneWidth - 90);
        if (
          (Math.abs(x - hx1) <= HANDLE_HIT_TOLERANCE ||
            Math.abs(x - hx2) <= HANDLE_HIT_TOLERANCE) &&
          Math.abs(y - ly) <= HANDLE_HIT_TOLERANCE
        ) {
          tier1Hit = { id: d.id, type: 'hline', handle: 'body', cursor: 'ns-resize' };
        }
      }
      if (!tier2Hit && Math.abs(y - ly) <= LINE_HIT_TOLERANCE) {
        tier2Hit = { id: d.id, type: 'hline', handle: 'body', cursor: 'ns-resize' };
      }
    } else if (d.type === 'vline') {
      const lx = resolveTimeToX(ctx, d.time);
      if (lx === null) continue;
      if (!tier1Hit && isSelected) {
        const hy1 = ctx.paneHeight * 0.3;
        const hy2 = ctx.paneHeight * 0.7;
        if (
          Math.abs(x - lx) <= HANDLE_HIT_TOLERANCE &&
          (Math.abs(y - hy1) <= HANDLE_HIT_TOLERANCE ||
            Math.abs(y - hy2) <= HANDLE_HIT_TOLERANCE)
        ) {
          tier1Hit = { id: d.id, type: 'vline', handle: 'body', cursor: 'ew-resize' };
        }
      }
      if (!tier2Hit && Math.abs(x - lx) <= LINE_HIT_TOLERANCE) {
        tier2Hit = { id: d.id, type: 'vline', handle: 'body', cursor: 'ew-resize' };
      }
    } else if (d.type === 'hray') {
      const x1 = resolveTimeToX(ctx, d.startTime);
      const y1 = ctx.series.priceToCoordinate(d.startPrice);
      if (x1 === null || y1 === null) continue;
      if (!tier1Hit && Math.hypot(x - x1, y - y1) <= HANDLE_HIT_TOLERANCE) {
        tier1Hit = { id: d.id, type: 'hray', handle: 'p1', cursor: 'move' };
      }
      if (
        !tier2Hit &&
        x >= x1 - LINE_HIT_TOLERANCE &&
        Math.abs(y - y1) <= LINE_HIT_TOLERANCE
      ) {
        tier2Hit = { id: d.id, type: 'hray', handle: 'body', cursor: 'move' };
      }
    } else if (d.type === 'trendline' || d.type === 'ray') {
      const x1 = resolveTimeToX(ctx, d.startTime);
      const y1 = ctx.series.priceToCoordinate(d.startPrice);
      const x2 = resolveTimeToX(ctx, d.endTime);
      const y2 = ctx.series.priceToCoordinate(d.endPrice);
      if (x1 === null || y1 === null || x2 === null || y2 === null) continue;

      if (!tier1Hit) {
        if (Math.hypot(x - x1, y - y1) <= HANDLE_HIT_TOLERANCE) {
          tier1Hit = { id: d.id, type: d.type, handle: 'p1', cursor: 'pointer' };
        } else if (Math.hypot(x - x2, y - y2) <= HANDLE_HIT_TOLERANCE) {
          tier1Hit = { id: d.id, type: d.type, handle: 'p2', cursor: 'pointer' };
        }
      }

      if (!tier2Hit) {
        const clipped = clipLineToViewport(
          x1,
          y1,
          x2,
          y2,
          ctx.paneWidth,
          ctx.paneHeight,
          Boolean(d.extendLeft),
          d.type === 'ray' ? true : Boolean(d.extendRight)
        );
        if (
          clipped &&
          pointToSegmentDistance(
            x,
            y,
            clipped[0],
            clipped[1],
            clipped[2],
            clipped[3]
          ) <= LINE_HIT_TOLERANCE
        ) {
          tier2Hit = { id: d.id, type: d.type, handle: 'body', cursor: 'move' };
        }
      }
    } else if (d.type === 'fib_retracement' || d.type === 'fib_extension') {
      const coords = getFibAnchorCoords(ctx, d);
      if (!coords) continue;

      if (!tier1Hit) {
        if (Math.hypot(x - coords.x1, y - coords.y1) <= HANDLE_HIT_TOLERANCE) {
          tier1Hit = { id: d.id, type: d.type, handle: 'p1', cursor: 'pointer' };
        } else if (Math.hypot(x - coords.x2, y - coords.y2) <= HANDLE_HIT_TOLERANCE) {
          tier1Hit = { id: d.id, type: d.type, handle: 'p2', cursor: 'pointer' };
        } else if (
          d.type === 'fib_extension' &&
          Math.hypot(x - coords.x3, y - coords.y3) <= HANDLE_HIT_TOLERANCE
        ) {
          tier1Hit = { id: d.id, type: d.type, handle: 'p3', cursor: 'pointer' };
        }
      }

      if (!tier2Hit) {
        const trendClip = clipLineToViewport(
          coords.x1,
          coords.y1,
          coords.x2,
          coords.y2,
          ctx.paneWidth,
          ctx.paneHeight,
          false,
          false
        );
        let hitLine =
          trendClip !== null &&
          pointToSegmentDistance(
            x,
            y,
            trendClip[0],
            trendClip[1],
            trendClip[2],
            trendClip[3]
          ) <= LINE_HIT_TOLERANCE;

        if (!hitLine && d.type === 'fib_extension') {
          const extClip = clipLineToViewport(
            coords.x2,
            coords.y2,
            coords.x3,
            coords.y3,
            ctx.paneWidth,
            ctx.paneHeight,
            false,
            false
          );
          if (
            extClip &&
            pointToSegmentDistance(
              x,
              y,
              extClip[0],
              extClip[1],
              extClip[2],
              extClip[3]
            ) <= LINE_HIT_TOLERANCE
          ) {
            hitLine = true;
          }
        }

        if (!hitLine) {
          const [spanLeft, spanRight] = computeFibSpan(d, coords, ctx.paneWidth);
          // [SIM-MED-21 | sim-7 D-02/D-08] inverted off-screen span must not be hit-testable
          if (
            spanRight > spanLeft &&
            x >= spanLeft - LINE_HIT_TOLERANCE &&
            x <= spanRight + LINE_HIT_TOLERANCE
          ) {
            const fibLog = Boolean(d.useLogScale || useLogScale);
            const reverse = Boolean(d.reverse);
            for (const lvl of d.levels) {
              if (!lvl.visible) continue;
              const price =
                d.type === 'fib_extension'
                  ? computeFibExtensionPrices(
                      d.startPrice,
                      d.endPrice,
                      d.extPrice ?? d.endPrice,
                      lvl.ratio,
                      fibLog,
                      reverse
                    )
                  : computeFibRetracementPrices(
                      d.startPrice,
                      d.endPrice,
                      lvl.ratio,
                      fibLog,
                      reverse
                    );
              const ly = ctx.series.priceToCoordinate(price);
              if (ly !== null && Math.abs(y - ly) <= LINE_HIT_TOLERANCE) {
                hitLine = true;
                break;
              }
            }
          }
        }

        if (hitLine) {
          tier2Hit = { id: d.id, type: d.type, handle: 'body', cursor: 'move' };
        }
      }
    } else if (d.type === 'rectangle') {
      const x1 = resolveTimeToX(ctx, d.startTime);
      const x2 = resolveTimeToX(ctx, d.endTime);
      const y1 = ctx.series.priceToCoordinate(d.startPrice);
      const y2 = ctx.series.priceToCoordinate(d.endPrice);
      if (x1 === null || x2 === null || y1 === null || y2 === null) continue;

      const minX = Math.min(x1, x2);
      const maxX = Math.max(x1, x2);
      const minY = Math.min(y1, y2);
      const maxY = Math.max(y1, y2);
      const midX = (minX + maxX) * 0.5;
      const midY = (minY + maxY) * 0.5;

      if (!tier1Hit) {
        const handles: Array<{ handle: Exclude<RectHandle, 'body'>; cx: number; cy: number; cursor: string }> = [
          { handle: 'nw', cx: minX, cy: minY, cursor: 'nwse-resize' },
          { handle: 'ne', cx: maxX, cy: minY, cursor: 'nesw-resize' },
          { handle: 'sw', cx: minX, cy: maxY, cursor: 'nesw-resize' },
          { handle: 'se', cx: maxX, cy: maxY, cursor: 'nwse-resize' },
          { handle: 'n', cx: midX, cy: minY, cursor: 'ns-resize' },
          { handle: 's', cx: midX, cy: maxY, cursor: 'ns-resize' },
          { handle: 'w', cx: minX, cy: midY, cursor: 'ew-resize' },
          { handle: 'e', cx: maxX, cy: midY, cursor: 'ew-resize' },
        ];
        for (const h of handles) {
          if (
            Math.abs(x - h.cx) <= HANDLE_HIT_TOLERANCE &&
            Math.abs(y - h.cy) <= HANDLE_HIT_TOLERANCE
          ) {
            tier1Hit = { id: d.id, type: 'rectangle', handle: h.handle, cursor: h.cursor };
            break;
          }
        }
      }

      const drawLeft = d.extendLeft ? 0 : minX;
      const drawRight = d.extendRight ? ctx.paneWidth : maxX;

      if (!tier2Hit) {
        const onBorder =
          pointToSegmentDistance(x, y, drawLeft, minY, drawRight, minY) <= LINE_HIT_TOLERANCE ||
          pointToSegmentDistance(x, y, drawLeft, maxY, drawRight, maxY) <= LINE_HIT_TOLERANCE ||
          (!d.extendLeft &&
            pointToSegmentDistance(x, y, minX, minY, minX, maxY) <= LINE_HIT_TOLERANCE) ||
          (!d.extendRight &&
            pointToSegmentDistance(x, y, maxX, minY, maxX, maxY) <= LINE_HIT_TOLERANCE);
        if (onBorder) {
          tier2Hit = { id: d.id, type: 'rectangle', handle: 'body', cursor: 'move' };
        }
      }

      if (!tier3Hit && pointInBox(x, y, drawLeft, minY, drawRight, maxY, 0)) {
        tier3Hit = { id: d.id, type: 'rectangle', handle: 'body', cursor: 'move' };
      }
    } else if (d.type === 'long_position' || d.type === 'short_position') {
      const g = getPositionGeometry(ctx, d);
      if (!g) continue;
      if (!tier1Hit) {
        const handles: Array<{ handle: Exclude<PositionHandle, 'body'>; cx: number; cy: number; cursor: string }> = [
          { handle: 'target', cx: g.left, cy: g.yTarget, cursor: 'ns-resize' },
          { handle: 'stop', cx: g.left, cy: g.yStop, cursor: 'ns-resize' },
          { handle: 'entry', cx: g.left, cy: g.yEntry, cursor: 'move' },
          { handle: 'end', cx: g.right, cy: g.yEntry, cursor: 'ew-resize' },
        ];
        for (const h of handles) {
          if (
            Math.abs(x - h.cx) <= HANDLE_HIT_TOLERANCE &&
            Math.abs(y - h.cy) <= HANDLE_HIT_TOLERANCE
          ) {
            tier1Hit = { id: d.id, type: d.type, handle: h.handle, cursor: h.cursor };
            break;
          }
        }
      }
      if (!tier3Hit && pointInBox(x, y, g.left, g.top, g.right, g.bottom, 0)) {
        tier3Hit = { id: d.id, type: d.type, handle: 'body', cursor: 'move' };
      }
    } else if (d.type === 'brush') {
      if (!tier2Hit && d.points.length > 0) {
        let minX = Infinity;
        let maxX = -Infinity;
        let minY = Infinity;
        let maxY = -Infinity;
        const screenPts: Array<{ x: number; y: number }> = [];
        for (const pt of d.points) {
          const sx = resolveTimeToX(ctx, pt.time);
          const sy = ctx.series.priceToCoordinate(pt.price);
          if (sx === null || sy === null) continue;
          if (sx < minX) minX = sx;
          if (sx > maxX) maxX = sx;
          if (sy < minY) minY = sy;
          if (sy > maxY) maxY = sy;
          screenPts.push({ x: sx, y: sy });
        }
        if (
          screenPts.length > 0 &&
          pointInBox(x, y, minX, minY, maxX, maxY, LINE_HIT_TOLERANCE)
        ) {
          if (screenPts.length === 1) {
            if (Math.hypot(x - screenPts[0].x, y - screenPts[0].y) <= LINE_HIT_TOLERANCE) {
              tier2Hit = { id: d.id, type: 'brush', handle: 'body', cursor: 'move' };
            }
          } else {
            for (let k = 0; k < screenPts.length - 1; k++) {
              if (
                pointToSegmentDistance(
                  x,
                  y,
                  screenPts[k].x,
                  screenPts[k].y,
                  screenPts[k + 1].x,
                  screenPts[k + 1].y
                ) <= LINE_HIT_TOLERANCE
              ) {
                tier2Hit = { id: d.id, type: 'brush', handle: 'body', cursor: 'move' };
                break;
              }
            }
          }
        }
      }
    } else if (d.type === 'text') {
      if (!tier2Hit) {
        const ax = resolveTimeToX(ctx, d.time);
        const ay = ctx.series.priceToCoordinate(d.price);
        if (ax === null || ay === null) continue;
        const box = computeTextDrawingBox(d, ax, ay);
        if (pointInRect(x, y, box.left, box.top, box.width, box.height, 4)) {
          tier2Hit = { id: d.id, type: 'text', handle: 'body', cursor: 'move' };
        }
      }
    }

    if (tier1Hit && isSelected) break;
  }

  return tier1Hit ?? tier2Hit ?? tier3Hit ?? null;
}

export interface OverlayPreviewState {
  tool: DrawingToolType;
  x: number;
  y: number;
  price: number;
  time: number;
  wasSnapped: boolean;
  rectAnchor?: { time: number; price: number };
  anchor1?: DrawingAnchorPoint;
  anchor2?: DrawingAnchorPoint;
  brushPoints?: readonly DrawingAnchorPoint[];
  useLogScale?: boolean;
}

export interface MeasurePreviewState {
  startTime: number;
  startPrice: number;
  endTime: number;
  endPrice: number;
  startX?: number;
  startY?: number;
  endX?: number;
  endY?: number;
  barsCount?: number;
}

export interface ZoomPreviewState {
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  /** [SELECT-RECT | 2026-11-30] 'select' = Ctrl alan seçimi: ince düz mavi kenar, yazı yok. */
  variant?: 'zoom' | 'select';
}

export type DrawingZLayer = 'front' | 'back';

export type VisualOrderAction =
  | 'bring_to_front'
  | 'send_to_back'
  | 'bring_forward'
  | 'send_backward';

export interface VisualOrderState {
  canBringFront: boolean;
  canSendBack: boolean;
  canBringForward: boolean;
  canSendBackward: boolean;
}

// [VISUAL-ORDER | kullanıcı geri bildirimi 2026-11-27] zIndex'i olmayan çizim, son Visual order
// normalizasyonundan SONRA oluşturulmuştur; en üstte görünmesi için +∞ kabul edilir (sıralama kararlı,
// eşitlikte dizi sırası korunur). Aksi halde yeni çizim zIndex=0 ile eski çizimlerin altına düşüyordu.
function drawingZIndex(drawing: ChartDrawing): number {
  const z = drawing.zIndex;
  return typeof z === 'number' && Number.isFinite(z) ? z : Number.MAX_SAFE_INTEGER;
}

function getDrawingZLayer(drawing: ChartDrawing): DrawingZLayer {
  // [LAYER-DEFAULT | 2026-11-30] Burak: çizimler hep mumların altında olsun. Katmanı yazılı olmayan
  // çizim 'back' sayılır; yalnız kullanıcının bilerek öne getirdiği ('front') mumların üstünde çizilir.
  return (drawing as { zLayer?: DrawingZLayer }).zLayer === 'front' ? 'front' : 'back';
}

function partitionDrawingsByLayer<T extends ChartDrawing>(
  drawings: readonly T[]
): { back: T[]; front: T[] } {
  const ordered =
    drawings.length > 1
      ? [...drawings].sort((a, b) => {
          const layerA = getDrawingZLayer(a) === 'back' ? 0 : 1;
          const layerB = getDrawingZLayer(b) === 'back' ? 0 : 1;
          if (layerA !== layerB) return layerA - layerB;
          return drawingZIndex(a) - drawingZIndex(b);
        })
      : [...drawings];

  const back: T[] = [];
  const front: T[] = [];
  for (const d of ordered) {
    if (getDrawingZLayer(d) === 'back') back.push(d);
    else front.push(d);
  }
  return { back, front };
}

export function getVisualOrderState(
  drawings: readonly ChartDrawing[],
  targetIds: readonly string[]
): VisualOrderState {
  const targetSet = new Set(targetIds);
  if (targetSet.size === 0 || drawings.length === 0) {
    return {
      canBringFront: false,
      canSendBack: false,
      canBringForward: false,
      canSendBackward: false,
    };
  }

  const { back, front } = partitionDrawingsByLayer(drawings);
  const combined = [...back, ...front];
  let hasTargetInBack = false;
  let hasTargetInFront = false;
  let firstTargetIdx = -1;
  let lastTargetIdx = -1;

  for (let i = 0; i < combined.length; i++) {
    const d = combined[i];
    if (!targetSet.has(d.id)) continue;
    if (firstTargetIdx === -1) firstTargetIdx = i;
    lastTargetIdx = i;
    if (getDrawingZLayer(d) === 'back') hasTargetInBack = true;
    else hasTargetInFront = true;
  }

  if (firstTargetIdx === -1) {
    return {
      canBringFront: false,
      canSendBack: false,
      canBringForward: false,
      canSendBackward: false,
    };
  }

  // Any target in 'back' can always move forward to 'front' (even if it's the only drawing,
  // because moving between 'back' and 'front' crosses the candle series).
  const canBring =
    hasTargetInBack || lastTargetIdx < combined.length - 1;
  const canSend =
    hasTargetInFront || firstTargetIdx > 0;

  return {
    canBringFront: canBring,
    canBringForward: canBring,
    canSendBack: canSend,
    canSendBackward: canSend,
  };
}

export function applyVisualOrder<T extends ChartDrawing>(
  drawings: readonly T[],
  targetIds: readonly string[],
  action: VisualOrderAction
): T[] {
  const targetSet = new Set(targetIds);
  if (targetSet.size === 0 || drawings.length === 0) {
    return [...drawings];
  }

  const { back, front } = partitionDrawingsByLayer(drawings);

  const normalize = (backList: T[], frontList: T[]): T[] => {
    const result: T[] = [];
    for (let i = 0; i < backList.length; i++) {
      result.push({
        ...backList[i],
        zLayer: 'back',
        zIndex: i,
      } as T);
    }
    for (let i = 0; i < frontList.length; i++) {
      result.push({
        ...frontList[i],
        zLayer: 'front',
        zIndex: backList.length + i,
      } as T);
    }
    return result;
  };

  if (action === 'bring_to_front') {
    const targets: T[] = [];
    const nextBack: T[] = [];
    const nextFront: T[] = [];
    for (const d of back) {
      if (targetSet.has(d.id)) targets.push(d);
      else nextBack.push(d);
    }
    for (const d of front) {
      if (targetSet.has(d.id)) targets.push(d);
      else nextFront.push(d);
    }
    return normalize(nextBack, [...nextFront, ...targets]);
  }

  if (action === 'send_to_back') {
    const targets: T[] = [];
    const nextBack: T[] = [];
    const nextFront: T[] = [];
    for (const d of back) {
      if (targetSet.has(d.id)) targets.push(d);
      else nextBack.push(d);
    }
    for (const d of front) {
      if (targetSet.has(d.id)) targets.push(d);
      else nextFront.push(d);
    }
    return normalize([...targets, ...nextBack], nextFront);
  }

  if (action === 'bring_forward') {
    // Process front top-down so contiguous selections don't collide
    for (let i = front.length - 1; i >= 0; i--) {
      if (!targetSet.has(front[i].id)) continue;
      if (i < front.length - 1 && !targetSet.has(front[i + 1].id)) {
        const tmp = front[i + 1];
        front[i + 1] = front[i];
        front[i] = tmp;
      }
    }
    // Process back top-down; the top-most back item crosses into the bottom of front
    for (let i = back.length - 1; i >= 0; i--) {
      if (!targetSet.has(back[i].id)) continue;
      if (i === back.length - 1) {
        const [moved] = back.splice(i, 1);
        front.unshift(moved);
      } else if (!targetSet.has(back[i + 1].id)) {
        const tmp = back[i + 1];
        back[i + 1] = back[i];
        back[i] = tmp;
      }
    }
    return normalize(back, front);
  }

  // action === 'send_backward'
  // Process back bottom-up
  for (let i = 0; i < back.length; i++) {
    if (!targetSet.has(back[i].id)) continue;
    if (i > 0 && !targetSet.has(back[i - 1].id)) {
      const tmp = back[i - 1];
      back[i - 1] = back[i];
      back[i] = tmp;
    }
  }
  // Process front bottom-up; the bottom-most front item crosses into the top of back
  for (let i = 0; i < front.length; i++) {
    if (!targetSet.has(front[i].id)) continue;
    if (i === 0) {
      const [moved] = front.splice(i, 1);
      back.push(moved);
      i--;
    } else if (!targetSet.has(front[i - 1].id)) {
      const tmp = front[i - 1];
      front[i - 1] = front[i];
      front[i] = tmp;
    }
  }
  return normalize(back, front);
}

export interface RenderDrawingsOptions {
  selectedId: string | null;
  /** [2026-11-28] Ctrl ile çoklu seçim: bu kümedekiler de seçili çizilir. */
  selectedIds?: ReadonlySet<string>;
  hoveredId: string | null;
  preview: OverlayPreviewState | null;
  dpr: number;
  offsetX?: number;
  offsetY?: number;
  editingDrawingId?: string | null;
  drawingsVisible?: boolean;
  useLogScale?: boolean;
  timeframe?: Timeframe;
  textLayoutCache?: TextLayoutCache;
  layerFilter?: DrawingZLayer;
}

export function computeDrawingBoundingBox(
  drawing: ChartDrawing,
  geom: ChartGeometryContext,
  globalLogScale = false
): { left: number; top: number; right: number; bottom: number } | null {
  switch (drawing.type) {
    case 'hline': {
      const y = geom.series.priceToCoordinate(drawing.price);
      if (y === null) return null;
      return { left: 0, top: y - 4, right: geom.paneWidth, bottom: y + 4 };
    }
    case 'vline': {
      const x = resolveTimeToX(geom, drawing.time);
      if (x === null) return null;
      return { left: x - 4, top: 0, right: x + 4, bottom: geom.paneHeight };
    }
    case 'hray': {
      const x1 = resolveTimeToX(geom, drawing.startTime);
      const y1 = geom.series.priceToCoordinate(drawing.startPrice);
      if (x1 === null || y1 === null) return null;
      const left = Math.max(0, Math.min(geom.paneWidth, x1));
      const right = geom.paneWidth;
      return {
        left: Math.min(left, right),
        top: y1 - 4,
        right: Math.max(left, right),
        bottom: y1 + 4,
      };
    }
    case 'trendline':
    case 'ray': {
      const x1 = resolveTimeToX(geom, drawing.startTime);
      const y1 = geom.series.priceToCoordinate(drawing.startPrice);
      const x2 = resolveTimeToX(geom, drawing.endTime);
      const y2 = geom.series.priceToCoordinate(drawing.endPrice);
      if (x1 === null || y1 === null || x2 === null || y2 === null) return null;
      const clipped = clipLineToViewport(
        x1,
        y1,
        x2,
        y2,
        geom.paneWidth,
        geom.paneHeight,
        Boolean(drawing.extendLeft),
        drawing.type === 'ray' ? true : Boolean(drawing.extendRight)
      );
      if (!clipped) return null;
      return {
        left: Math.min(clipped[0], clipped[2]),
        top: Math.min(clipped[1], clipped[3]),
        right: Math.max(clipped[0], clipped[2]),
        bottom: Math.max(clipped[1], clipped[3]),
      };
    }
    case 'rectangle': {
      const x1 = resolveTimeToX(geom, drawing.startTime);
      const x2 = resolveTimeToX(geom, drawing.endTime);
      const y1 = geom.series.priceToCoordinate(drawing.startPrice);
      const y2 = geom.series.priceToCoordinate(drawing.endPrice);
      if (x1 === null || x2 === null || y1 === null || y2 === null) return null;
      const left = drawing.extendLeft ? 0 : Math.min(x1, x2);
      const right = drawing.extendRight ? geom.paneWidth : Math.max(x1, x2);
      const top = Math.min(y1, y2);
      const bottom = Math.max(y1, y2);
      return { left, top, right, bottom };
    }
    case 'long_position':
    case 'short_position': {
      const g = getPositionGeometry(geom, drawing);
      if (!g) return null;
      return { left: g.left, top: g.top, right: g.right, bottom: g.bottom };
    }
    case 'fib_retracement':
    case 'fib_extension': {
      const coords = getFibAnchorCoords(geom, drawing);
      if (!coords) return null;
      const [spanLeft, spanRight] = computeFibSpan(drawing, coords, geom.paneWidth);
      // [SIM-MED-21 | sim-7 D-02/D-08] Fully off-screen span is inverted (left > right): no box.
      if (spanRight <= spanLeft) return null;
      const useLog = Boolean(drawing.useLogScale || globalLogScale);
      const reverse = Boolean(drawing.reverse);
      let minY =
        drawing.type === 'fib_extension'
          ? Math.min(coords.y1, coords.y2, coords.y3)
          : Math.min(coords.y1, coords.y2);
      let maxY =
        drawing.type === 'fib_extension'
          ? Math.max(coords.y1, coords.y2, coords.y3)
          : Math.max(coords.y1, coords.y2);
      for (const lvl of drawing.levels) {
        if (!lvl.visible) continue;
        const price =
          drawing.type === 'fib_extension'
            ? computeFibExtensionPrices(
                drawing.startPrice,
                drawing.endPrice,
                drawing.extPrice ?? drawing.endPrice,
                lvl.ratio,
                useLog,
                reverse
              )
            : computeFibRetracementPrices(
                drawing.startPrice,
                drawing.endPrice,
                lvl.ratio,
                useLog,
                reverse
              );
        const ly = geom.series.priceToCoordinate(price);
        if (ly !== null) {
          if (ly < minY) minY = ly;
          if (ly > maxY) maxY = ly;
        }
      }
      return { left: spanLeft, top: minY, right: spanRight, bottom: maxY };
    }
    case 'brush': {
      if (drawing.points.length === 0) return null;
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const pt of drawing.points) {
        const sx = resolveTimeToX(geom, pt.time);
        const sy = geom.series.priceToCoordinate(pt.price);
        if (sx === null || sy === null) continue;
        if (sx < minX) minX = sx;
        if (sx > maxX) maxX = sx;
        if (sy < minY) minY = sy;
        if (sy > maxY) maxY = sy;
      }
      if (minX === Infinity) return null;
      return { left: minX, top: minY, right: maxX, bottom: maxY };
    }
    case 'text': {
      const ax = resolveTimeToX(geom, drawing.time);
      const ay = geom.series.priceToCoordinate(drawing.price);
      if (ax === null || ay === null) return null;
      const box = computeTextDrawingBox(drawing, ax, ay);
      return {
        left: box.left,
        top: box.top,
        right: box.left + box.width,
        bottom: box.top + box.height,
      };
    }
  }
}

export function renderDrawingsOnCanvas(
  canvasCtx: CanvasRenderingContext2D,
  geom: ChartGeometryContext,
  drawings: readonly ChartDrawing[],
  options: RenderDrawingsOptions
): void {
  if (options.drawingsVisible === false) return;
  const { paneWidth, paneHeight, symbol, theme } = geom;
  const {
    selectedId,
    selectedIds,
    hoveredId,
    preview,
    dpr,
    offsetX = 0,
    offsetY = 0,
    editingDrawingId = null,
    useLogScale = false,
    timeframe = geom.timeframe,
    textLayoutCache = sharedTextLayoutCache,
    layerFilter,
  } = options;

  const safeDpr = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;

  canvasCtx.save();
  canvasCtx.translate(offsetX * safeDpr, offsetY * safeDpr);
  canvasCtx.scale(safeDpr, safeDpr);
  canvasCtx.beginPath();
  canvasCtx.rect(0, 0, paneWidth, paneHeight);
  canvasCtx.clip();

  const filtered = layerFilter
    ? drawings.filter((d) => getDrawingZLayer(d) === layerFilter)
    : drawings;

  const sorted =
    filtered.length > 1
      ? [...filtered].sort((a, b) => {
          const layerA = getDrawingZLayer(a) === 'back' ? 0 : 1;
          const layerB = getDrawingZLayer(b) === 'back' ? 0 : 1;
          if (layerA !== layerB) return layerA - layerB;
          return drawingZIndex(a) - drawingZIndex(b);
        })
      : filtered;

  for (const drawing of sorted) {
    if (!isDrawingVisibleInTimeframe(drawing, timeframe)) continue;
    const isSelected = drawing.id === selectedId || (selectedIds?.has(drawing.id) ?? false);
    const isHovered = drawing.id === hoveredId;

    switch (drawing.type) {
      case 'hline':
        drawHLine(canvasCtx, geom, drawing, isSelected, isHovered, symbol, theme, safeDpr);
        break;
      case 'vline':
        drawVLine(canvasCtx, geom, drawing, isSelected, isHovered, safeDpr);
        break;
      case 'hray':
      case 'trendline':
      case 'ray':
        drawTrendOrRay(canvasCtx, geom, drawing, isSelected, isHovered, safeDpr);
        break;
      case 'fib_retracement':
      case 'fib_extension':
        drawFib(canvasCtx, geom, drawing, isSelected, isHovered, safeDpr, useLogScale);
        break;
      case 'rectangle':
        drawRectangle(canvasCtx, geom, drawing, isSelected, isHovered, safeDpr);
        break;
      case 'long_position':
      case 'short_position':
        drawPosition(canvasCtx, geom, drawing, isSelected, isHovered);
        break;
      case 'brush':
        drawBrush(canvasCtx, geom, drawing, isSelected, isHovered);
        break;
      case 'text':
        if (drawing.id !== editingDrawingId) {
          drawTextBox(canvasCtx, geom, drawing, isSelected, isHovered, textLayoutCache);
        }
        break;
    }
  }

  if (preview && layerFilter !== 'back') {
    drawPreview(canvasCtx, geom, preview, symbol, safeDpr);
  }

  canvasCtx.restore();
}

export function renderTransientOverlays(
  canvasCtx: CanvasRenderingContext2D,
  geom: ChartGeometryContext,
  options: {
    measurePreview?: MeasurePreviewState | null;
    zoomPreview?: ZoomPreviewState | null;
    dpr: number;
    offsetX?: number;
    offsetY?: number;
  }
): void {
  const { measurePreview, zoomPreview, dpr, offsetX = 0, offsetY = 0 } = options;
  if (!measurePreview && !zoomPreview) return;

  const safeDpr = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  canvasCtx.save();
  canvasCtx.translate(offsetX * safeDpr, offsetY * safeDpr);
  canvasCtx.scale(safeDpr, safeDpr);
  canvasCtx.beginPath();
  canvasCtx.rect(0, 0, geom.paneWidth, geom.paneHeight);
  canvasCtx.clip();

  if (measurePreview) {
    renderMeasureOverlay(canvasCtx, geom, measurePreview, safeDpr);
  }
  if (zoomPreview) {
    renderZoomOverlay(canvasCtx, geom, zoomPreview, safeDpr);
  }

  canvasCtx.restore();
}

function applyCanvasLineStyle(
  ctx: CanvasRenderingContext2D,
  style: DrawingLineStyle | undefined,
  lineWidth: number
): void {
  if (style === 'dashed') {
    ctx.setLineDash([Math.max(4, lineWidth * 3), Math.max(3, lineWidth * 2)]);
  } else if (style === 'dotted') {
    ctx.setLineDash([Math.max(1.5, lineWidth), Math.max(2.5, lineWidth * 2)]);
  } else {
    ctx.setLineDash([]);
  }
}

function alignedStrokeCenterMedia(mediaCoord: number, dpr: number, lineWidth: number): number {
  const span = positionsLine(mediaCoord, dpr, lineWidth);
  return (span.position + span.length * 0.5) / dpr;
}

// [TV-RECT-UX | kullanıcı geri bildirimi 2026-11-27] TradingView tutamaçları: çizim renginden bağımsız
// mavi (#2962FF) 1px kontur, grafik arka planı dolgu; köşe/uç noktalar daire, kenar ortaları yuvarlatılmış kare.
const TV_HANDLE_STROKE = '#2962ff';
const TV_HANDLE_RADIUS = 4.5;

function resolveHandleFill(geom: Pick<ChartGeometryContext, 'theme' | 'chartBackground'>): string {
  const bg = geom.chartBackground;
  if (bg) {
    const m = /^#([0-9a-f]{6})$/i.exec(bg.trim()) ?? /^#([0-9a-f]{6})[0-9a-f]{2}$/i.exec(bg.trim());
    if (m) return `#${m[1]}`;
    const rgb = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i.exec(bg.trim());
    if (rgb) return `rgb(${rgb[1]}, ${rgb[2]}, ${rgb[3]})`;
  }
  return geom.theme === 'light' ? '#ffffff' : '#131722';
}

function drawHandle(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  _accent: string,
  fill: string,
  shape: 'circle' | 'square' = 'circle'
): void {
  ctx.save();
  ctx.setLineDash([]);
  ctx.fillStyle = fill;
  ctx.strokeStyle = TV_HANDLE_STROKE;
  ctx.lineWidth = 1;
  ctx.beginPath();
  if (shape === 'square') {
    const half = TV_HANDLE_RADIUS;
    ctx.roundRect(Math.round(x - half) + 0.5, Math.round(y - half) + 0.5, half * 2, half * 2, 2);
  } else {
    ctx.arc(x, y, TV_HANDLE_RADIUS, 0, Math.PI * 2);
  }
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function drawHLine(
  ctx: CanvasRenderingContext2D,
  geom: ChartGeometryContext,
  drawing: HorizontalLineDrawing,
  isSelected: boolean,
  isHovered: boolean,
  symbol: SymbolId,
  theme: ThemeMode,
  dpr: number
): void {
  const y = geom.series.priceToCoordinate(drawing.price);
  if (y === null || y < -20 || y > geom.paneHeight + 20) return;

  const strokeColor = drawing.color || DRAWING_COLORS.hline;
  const lw = isSelected || isHovered ? Math.max(2, drawing.lineWidth ?? 1.5) : drawing.lineWidth ?? 1.5;
  const alignedY = alignedStrokeCenterMedia(y, dpr, lw);

  ctx.save();
  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = lw;
  applyCanvasLineStyle(ctx, drawing.lineStyle, lw);
  ctx.beginPath();
  ctx.moveTo(0, alignedY);
  ctx.lineTo(geom.paneWidth, alignedY);
  ctx.stroke();

  if (drawing.showPriceLabel !== false) {
    ctx.setLineDash([]);
    const label = formatPrice(drawing.price, symbol);
    ctx.font = '600 10px -apple-system, BlinkMacSystemFont, "Trebuchet MS", sans-serif';
    const metrics = ctx.measureText(label);
    const tagW = metrics.width + 12;
    const tagH = 18;
    const tagX = Math.max(4, geom.paneWidth - tagW - 6);
    const tagY = Math.max(2, Math.min(geom.paneHeight - tagH - 2, y - tagH / 2));

    ctx.fillStyle = strokeColor;
    ctx.beginPath();
    ctx.roundRect(tagX, tagY, tagW, tagH, 3);
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, tagX + 6, tagY + tagH / 2 + 0.5);
  }

  if (drawing.text) {
    ctx.setLineDash([]);
    const fontSize = Math.max(9, Math.min(28, drawing.fontSize ?? 11));
    ctx.font = `600 ${fontSize}px -apple-system, BlinkMacSystemFont, "Trebuchet MS", sans-serif`;
    ctx.fillStyle = drawing.textColor || strokeColor;
    ctx.textBaseline = 'bottom';
    ctx.fillText(drawing.text, 12, Math.max(fontSize + 3, alignedY - 4));
  }

  if (isSelected) {
    const handleFill = resolveHandleFill({ theme, chartBackground: geom.chartBackground });
    drawHandle(ctx, Math.min(geom.paneWidth * 0.25, 140), alignedY, strokeColor, handleFill);
    drawHandle(ctx, Math.min(geom.paneWidth * 0.75, geom.paneWidth - 90), alignedY, strokeColor, handleFill);
  }
  ctx.restore();
}

function drawVLine(
  ctx: CanvasRenderingContext2D,
  geom: ChartGeometryContext,
  drawing: VerticalLineDrawing,
  isSelected: boolean,
  isHovered: boolean,
  dpr: number
): void {
  const x = resolveTimeToX(geom, drawing.time);
  if (x === null || x < -20 || x > geom.paneWidth + 20) return;

  const strokeColor = drawing.color || DRAWING_COLORS.vline;
  const lw = isSelected || isHovered ? Math.max(2, drawing.lineWidth ?? 1.5) : drawing.lineWidth ?? 1.5;
  const alignedX = alignedStrokeCenterMedia(x, dpr, lw);

  ctx.save();
  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = lw;
  applyCanvasLineStyle(ctx, drawing.lineStyle, lw);
  ctx.beginPath();
  ctx.moveTo(alignedX, 0);
  ctx.lineTo(alignedX, geom.paneHeight);
  ctx.stroke();

  if (drawing.text) {
    ctx.setLineDash([]);
    const fontSize = Math.max(9, Math.min(28, drawing.fontSize ?? 11));
    ctx.font = `600 ${fontSize}px -apple-system, BlinkMacSystemFont, "Trebuchet MS", sans-serif`;
    ctx.fillStyle = drawing.textColor || strokeColor;
    ctx.textBaseline = 'top';
    ctx.fillText(drawing.text, Math.min(geom.paneWidth - 60, alignedX + 6), 10);
  }

  if (isSelected) {
    const handleFill = resolveHandleFill(geom);
    drawHandle(ctx, alignedX, geom.paneHeight * 0.3, strokeColor, handleFill);
    drawHandle(ctx, alignedX, geom.paneHeight * 0.7, strokeColor, handleFill);
  }
  ctx.restore();
}

function drawTrendOrRay(
  ctx: CanvasRenderingContext2D,
  geom: ChartGeometryContext,
  drawing: TrendLineDrawing,
  isSelected: boolean,
  isHovered: boolean,
  dpr: number
): void {
  const x1 = resolveTimeToX(geom, drawing.startTime);
  const y1 = geom.series.priceToCoordinate(drawing.startPrice);
  const isHRay = drawing.type === 'hray';
  const x2 = isHRay ? Math.max(x1 !== null ? x1 + 100 : 100, geom.paneWidth) : resolveTimeToX(geom, drawing.endTime);
  const y2 = isHRay ? y1 : geom.series.priceToCoordinate(drawing.endPrice);

  if (x1 === null || y1 === null || x2 === null || y2 === null) return;

  const clipped = clipLineToViewport(
    x1,
    y1,
    x2,
    y2,
    geom.paneWidth,
    geom.paneHeight,
    Boolean(drawing.extendLeft),
    isHRay || drawing.type === 'ray' ? true : Boolean(drawing.extendRight)
  );
  if (!clipped) return;

  const strokeColor = drawing.color || DRAWING_COLORS.trendline;
  const lw = isSelected || isHovered ? Math.max(2, drawing.lineWidth ?? 1.75) : drawing.lineWidth ?? 1.75;

  ctx.save();
  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = lw;
  applyCanvasLineStyle(ctx, drawing.lineStyle, lw);

  const cy0 = isHRay ? alignedStrokeCenterMedia(clipped[1], dpr, lw) : clipped[1];
  const cy1 = isHRay ? cy0 : clipped[3];

  ctx.beginPath();
  ctx.moveTo(clipped[0], cy0);
  ctx.lineTo(clipped[2], cy1);
  ctx.stroke();

  if (drawing.text || drawing.showPriceRange || drawing.showPercentChange || drawing.showAngle) {
    ctx.setLineDash([]);
    const parts: string[] = [];
    if (drawing.text) parts.push(drawing.text);
    if (drawing.showPriceRange && !isHRay) {
      const dp = drawing.endPrice - drawing.startPrice;
      parts.push(`${dp >= 0 ? '+' : ''}${formatPrice(dp, geom.symbol)}`);
    }
    if (drawing.showPercentChange && !isHRay && drawing.startPrice !== 0) {
      const pct = ((drawing.endPrice - drawing.startPrice) / Math.abs(drawing.startPrice)) * 100;
      parts.push(`${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%`);
    }
    if (drawing.showAngle && !isHRay) {
      const deg = (-Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI;
      parts.push(`${deg.toFixed(1)}°`);
    }
    if (parts.length > 0) {
      const label = parts.join(' · ');
      const midX = (clipped[0] + clipped[2]) * 0.5;
      const midY = (cy0 + cy1) * 0.5;
      const fontSize = Math.max(9, Math.min(28, drawing.fontSize ?? 10));
      const weight = drawing.bold ? '700' : '600';
      const italic = drawing.italic ? 'italic ' : '';
      ctx.font = `${italic}${weight} ${fontSize}px -apple-system, BlinkMacSystemFont, "Trebuchet MS", sans-serif`;
      const tw = ctx.measureText(label).width + 10;
      const pillH = Math.max(17, fontSize + 7);
      const lx = Math.max(4, Math.min(geom.paneWidth - tw - 4, midX - tw * 0.5));
      const ly = Math.max(4, Math.min(geom.paneHeight - pillH - 2, midY - pillH - 5));
      ctx.fillStyle =
        geom.theme === 'light' ? 'rgba(255,255,255,0.88)' : 'rgba(19,23,34,0.88)';
      ctx.beginPath();
      ctx.roundRect(lx, ly, tw, pillH, 3);
      ctx.fill();
      ctx.fillStyle = drawing.textColor || strokeColor;
      ctx.textBaseline = 'middle';
      ctx.fillText(label, lx + 5, ly + pillH * 0.5 + 0.5);
    }
  }

  if (isSelected || isHovered) {
    const handleFill = resolveHandleFill(geom);
    drawHandle(ctx, x1, isHRay ? cy0 : y1, strokeColor, handleFill);
    if (!isHRay) {
      drawHandle(ctx, x2, y2, strokeColor, handleFill);
    }
  }
  ctx.restore();
}

function drawFib(
  ctx: CanvasRenderingContext2D,
  geom: ChartGeometryContext,
  drawing: FibDrawing,
  isSelected: boolean,
  isHovered: boolean,
  dpr: number,
  globalLogScale: boolean
): void {
  const coords = getFibAnchorCoords(geom, drawing);
  if (!coords) return;

  const [spanLeft, spanRight] = computeFibSpan(drawing, coords, geom.paneWidth);
  const spanW = spanRight - spanLeft;
  if (spanW <= 0) return;

  const useLog = Boolean(drawing.useLogScale || globalLogScale);
  const reverse = Boolean(drawing.reverse);
  const lw = drawing.lineWidth ?? 1.25;
  const bgOpacity = Math.max(0, Math.min(1, drawing.backgroundOpacity ?? 0.12));
  const oneColor = drawing.useOneColor ? (drawing.color || DRAWING_COLORS.fib) : null;

  const visibleLevels: Array<{ cfg: FibLevelConfig; price: number; y: number }> = [];
  for (const cfg of drawing.levels) {
    if (!cfg.visible) continue;
    const price =
      drawing.type === 'fib_extension'
        ? computeFibExtensionPrices(
            drawing.startPrice,
            drawing.endPrice,
            drawing.extPrice ?? drawing.endPrice,
            cfg.ratio,
            useLog,
            reverse
          )
        : computeFibRetracementPrices(
            drawing.startPrice,
            drawing.endPrice,
            cfg.ratio,
            useLog,
            reverse
          );
    const ly = geom.series.priceToCoordinate(price);
    if (ly === null) continue;
    visibleLevels.push({ cfg, price, y: ly });
  }

  visibleLevels.sort((a, b) => a.y - b.y);

  ctx.save();

  // Translucent bands between adjacent visible Fib levels using pixel-perfect box spans
  if (bgOpacity > 0 && visibleLevels.length > 1) {
    const xBox = positionsBox(spanLeft, spanRight, dpr);
    const bx = xBox.position / dpr;
    const bw = Math.max(1, (xBox.length - 1) / dpr);
    for (let i = 0; i < visibleLevels.length - 1; i++) {
      const topL = visibleLevels[i];
      const botL = visibleLevels[i + 1];
      if (botL.y < -10 || topL.y > geom.paneHeight + 10) continue;
      const yTop = Math.max(0, topL.y);
      const yBot = Math.min(geom.paneHeight, botL.y);
      if (yBot <= yTop) continue;
      ctx.globalAlpha = bgOpacity;
      ctx.fillStyle = oneColor ?? (topL.cfg.color || drawing.color);
      ctx.fillRect(bx, yTop, bw, yBot - yTop);
    }
    ctx.globalAlpha = 1;
  }

  // Diagonal trend anchor guide line(s)
  if (drawing.trendLineVisible !== false) {
    const tlWidth = Math.max(0.5, drawing.trendLineWidth ?? 1);
    ctx.strokeStyle = drawing.trendLineColor || '#787b86';
    ctx.lineWidth = tlWidth;
    applyCanvasLineStyle(ctx, drawing.trendLineStyle ?? 'dashed', tlWidth);
    const c1 = clipLineToViewport(
      coords.x1,
      coords.y1,
      coords.x2,
      coords.y2,
      geom.paneWidth,
      geom.paneHeight,
      false,
      false
    );
    if (c1) {
      ctx.beginPath();
      ctx.moveTo(c1[0], c1[1]);
      ctx.lineTo(c1[2], c1[3]);
      ctx.stroke();
    }
    if (drawing.type === 'fib_extension') {
      const c2 = clipLineToViewport(
        coords.x2,
        coords.y2,
        coords.x3,
        coords.y3,
        geom.paneWidth,
        geom.paneHeight,
        false,
        false
      );
      if (c2) {
        ctx.beginPath();
        ctx.moveTo(c2[0], c2[1]);
        ctx.lineTo(c2[2], c2[3]);
        ctx.stroke();
      }
    }
  }

  // Horizontal level lines + labels
  const labelFontSize = Math.max(8, Math.min(28, drawing.fontSize ?? 10));
  const hAlign = drawing.labelsHorzAlign ?? 'left';
  const vAlign = drawing.labelsVertAlign ?? 'bottom';
  ctx.font = `600 ${labelFontSize}px -apple-system, BlinkMacSystemFont, "Trebuchet MS", sans-serif`;

  for (const lvl of visibleLevels) {
    if (lvl.y < -15 || lvl.y > geom.paneHeight + 15) continue;
    const alignedY = alignedStrokeCenterMedia(lvl.y, dpr, lw);
    const col = oneColor ?? (lvl.cfg.color || drawing.color);
    ctx.strokeStyle = col;
    ctx.lineWidth = isSelected || isHovered ? Math.max(1.5, lw) : lw;
    applyCanvasLineStyle(ctx, drawing.lineStyle, lw);
    ctx.beginPath();
    ctx.moveTo(spanLeft, alignedY);
    ctx.lineTo(spanRight, alignedY);
    ctx.stroke();

    const showLv = drawing.showLevels !== false;
    const showPr = drawing.showPrices !== false;
    if (showLv || showPr) {
      ctx.setLineDash([]);
      const ratioStr =
        drawing.levelLabelFormat === 'percent'
          ? `${(lvl.cfg.ratio * 100).toFixed(1)}%`
          : `${lvl.cfg.ratio}`;
      const priceStr = formatPrice(lvl.price, geom.symbol);
      const label =
        showLv && showPr ? `${ratioStr} (${priceStr})` : showLv ? ratioStr : priceStr;
      ctx.fillStyle = col;
      const textW = ctx.measureText(label).width;

      ctx.textAlign = hAlign;
      let lx: number;
      if (hAlign === 'center') {
        lx = Math.max(
          textW * 0.5 + 4,
          Math.min(geom.paneWidth - textW * 0.5 - 4, (spanLeft + spanRight) * 0.5)
        );
      } else if (hAlign === 'right') {
        // [FIB-LABEL | 2026-11-30] Sağ + orta: TradingView gibi etiket çizginin bitişinin SAĞINDA (çizginin
        // içinde değil). Ekrana sığmazsa (ör. sağa uzatılmış çizgi) eski iç konuma döner.
        if (vAlign === 'middle' && spanRight + 6 + textW <= geom.paneWidth - 2) {
          ctx.textAlign = 'left';
          lx = spanRight + 6;
        } else {
          lx = Math.min(geom.paneWidth - 6, Math.max(textW + 6, spanRight - 6));
        }
      } else if (vAlign === 'middle' && spanLeft - 6 - textW >= 2) {
        // Sol + orta: etiket çizginin başlangıcının SOLUNDA.
        ctx.textAlign = 'right';
        lx = spanLeft - 6;
      } else {
        lx = Math.max(4, Math.min(geom.paneWidth - textW - 6, spanLeft + 6));
      }

      let ly: number;
      if (vAlign === 'top') {
        ctx.textBaseline = 'bottom';
        ly = Math.max(labelFontSize + 2, alignedY - 2);
      } else if (vAlign === 'middle') {
        ctx.textBaseline = 'middle';
        ly = alignedY;
      } else {
        ctx.textBaseline = 'top';
        ly = Math.min(geom.paneHeight - labelFontSize - 2, alignedY + 3);
      }
      ctx.fillText(label, lx, ly);
    }
  }

  if (drawing.showText && drawing.text) {
    ctx.save();
    ctx.setLineDash([]);
    const textFontSize = Math.max(9, Math.min(28, drawing.fontSize ?? 11));
    ctx.font = `600 ${textFontSize}px -apple-system, BlinkMacSystemFont, "Trebuchet MS", sans-serif`;
    ctx.fillStyle =
      drawing.textColor || oneColor || drawing.color || DRAWING_COLORS.fib;
    const tAlign = drawing.textAlign ?? 'center';
    const tVAlign = drawing.textVAlign ?? 'middle';
    ctx.textAlign = tAlign;
    ctx.textBaseline = 'top';
    const tx =
      tAlign === 'left'
        ? spanLeft + 8
        : tAlign === 'right'
          ? spanRight - 8
          : (spanLeft + spanRight) * 0.5;
    const minLevelY =
      visibleLevels.length > 0
        ? visibleLevels[0].y
        : Math.min(coords.y1, coords.y2);
    const maxLevelY =
      visibleLevels.length > 0
        ? visibleLevels[visibleLevels.length - 1].y
        : Math.max(coords.y1, coords.y2);
    const lines = drawing.text.split(/\r?\n/);
    const lineH = Math.round(textFontSize * 1.3);
    const totalH = lines.length * lineH;
    let startY = (minLevelY + maxLevelY) * 0.5 - totalH * 0.5;
    if (tVAlign === 'top') {
      startY = Math.max(4, minLevelY + 6);
    } else if (tVAlign === 'bottom') {
      startY = Math.min(geom.paneHeight - totalH - 4, maxLevelY - totalH - 6);
    }
    for (let i = 0; i < lines.length; i++) {
      ctx.fillText(lines[i], tx, startY + i * lineH);
    }
    ctx.restore();
  }

  if (isSelected || isHovered) {
    const handleFill = resolveHandleFill(geom);
    const accent = drawing.color || DRAWING_COLORS.fib;
    drawHandle(ctx, coords.x1, coords.y1, accent, handleFill);
    drawHandle(ctx, coords.x2, coords.y2, accent, handleFill);
    if (drawing.type === 'fib_extension') {
      drawHandle(ctx, coords.x3, coords.y3, accent, handleFill);
    }
  }

  ctx.restore();
}

/** [2026-11-29] Pozisyon kutusunun ekran geometrisi. */
export function getPositionGeometry(
  geom: Pick<ChartGeometryContext, 'timeScale' | 'bars' | 'timeframe' | 'series'>,
  d: PositionDrawing
): {
  left: number;
  right: number;
  top: number;
  bottom: number;
  yEntry: number;
  yTarget: number;
  yStop: number;
} | null {
  const x1 = resolveTimeToX(geom, d.startTime);
  const x2 = resolveTimeToX(geom, d.endTime);
  const yEntry = geom.series.priceToCoordinate(d.entryPrice);
  const yTarget = geom.series.priceToCoordinate(d.targetPrice);
  const yStop = geom.series.priceToCoordinate(d.stopPrice);
  if (x1 === null || x2 === null || yEntry === null || yTarget === null || yStop === null) return null;
  return {
    left: Math.min(x1, x2),
    right: Math.max(x1, x2),
    top: Math.min(yEntry, yTarget, yStop),
    bottom: Math.max(yEntry, yTarget, yStop),
    yEntry,
    yTarget,
    yStop,
  };
}

/** Pozisyonun sonucu: giriş mumundan sonra hedef/stopa ilk hangisi değdi (yoksa son mumun kapanışı). */
export function computePositionOutcome(
  bars: readonly CandleBar[],
  d: PositionDrawing
): { exitTime: number; exitPrice: number; result: 'target' | 'stop' | 'open' } | null {
  const isLong = d.type === 'long_position';
  const from = Math.min(d.startTime, d.endTime);
  const to = Math.max(d.startTime, d.endTime);
  let last: CandleBar | null = null;
  for (const b of bars) {
    const t = Number(b.time);
    if (t <= from) continue;
    if (t > to) break;
    last = b;
    const hitStop = isLong ? b.low <= d.stopPrice : b.high >= d.stopPrice;
    const hitTarget = isLong ? b.high >= d.targetPrice : b.low <= d.targetPrice;
    // Aynı mumda ikisi birden: kötü senaryo (stop) varsayılır.
    if (hitStop) return { exitTime: t, exitPrice: d.stopPrice, result: 'stop' };
    if (hitTarget) return { exitTime: t, exitPrice: d.targetPrice, result: 'target' };
  }
  if (!last) return null;
  return { exitTime: Number(last.time), exitPrice: last.close, result: 'open' };
}

function positionPriceDecimals(symbol: SymbolId): number {
  const meta = SYMBOL_MAP[symbol] as { pipSize?: number; decimals?: number } | undefined;
  if (meta && typeof meta.decimals === 'number') return meta.decimals;
  const pip = meta?.pipSize ?? 0.0001;
  return Math.max(0, Math.min(8, Math.round(-Math.log10(pip)) + 1));
}

export function formatPositionDistance(symbol: SymbolId, entry: number, other: number): string {
  const meta = SYMBOL_MAP[symbol] as { pipSize?: number } | undefined;
  const pip = meta?.pipSize ?? 0.0001;
  const diff = Math.abs(other - entry);
  const pct = entry !== 0 ? (diff / Math.abs(entry)) * 100 : 0;
  const pips = diff / pip;
  return `${diff.toFixed(positionPriceDecimals(symbol))} (${pct.toFixed(2)}%) ${pips.toFixed(1)} pip`;
}

function drawPositionLabel(
  ctx: CanvasRenderingContext2D,
  text: string,
  cx: number,
  cy: number,
  bg: string
): void {
  ctx.save();
  ctx.font = '11px -apple-system, BlinkMacSystemFont, "Trebuchet MS", Roboto, Ubuntu, sans-serif';
  const w = ctx.measureText(text).width + 12;
  const h = 18;
  const x = Math.round(cx - w / 2);
  const y = Math.round(cy - h / 2);
  ctx.setLineDash([]);
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 3);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x + w / 2, y + h / 2 + 0.5);
  ctx.restore();
}

function drawPosition(
  ctx: CanvasRenderingContext2D,
  geom: ChartGeometryContext,
  d: PositionDrawing,
  isSelected: boolean,
  isHovered: boolean
): void {
  const g = getPositionGeometry(geom, d);
  if (!g) return;
  const { left, right, yEntry, yTarget, yStop } = g;
  if (right < -2 || left > geom.paneWidth + 2) return;
  const width = Math.max(1, right - left);
  const profitFill = d.profitColor || DRAWING_COLORS.positionProfit;
  const lossFill = d.lossColor || DRAWING_COLORS.positionLoss;

  ctx.save();
  // Hedef ve stop alanları
  ctx.fillStyle = profitFill;
  ctx.fillRect(left, Math.min(yEntry, yTarget), width, Math.abs(yTarget - yEntry));
  ctx.fillStyle = lossFill;
  ctx.fillRect(left, Math.min(yEntry, yStop), width, Math.abs(yStop - yEntry));

  // Sonuç: girişten çıkışa kadar koyu alan + kesikli yol
  const outcome = computePositionOutcome(geom.bars, d);
  if (outcome) {
    const xExit = resolveTimeToX(geom, outcome.exitTime);
    const yExit = geom.series.priceToCoordinate(outcome.exitPrice);
    if (xExit !== null && yExit !== null) {
      const xe = Math.min(Math.max(xExit, left), right);
      const inProfit =
        d.type === 'long_position' ? outcome.exitPrice >= d.entryPrice : outcome.exitPrice <= d.entryPrice;
      ctx.fillStyle = inProfit ? profitFill : lossFill;
      ctx.fillRect(left, Math.min(yEntry, yExit), Math.max(0, xe - left), Math.abs(yExit - yEntry));
      ctx.strokeStyle = d.color || DRAWING_COLORS.positionLine;
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(left, yEntry);
      ctx.lineTo(xe, yExit);
      ctx.stroke();
    }
  }

  // Giriş çizgisi
  ctx.setLineDash([]);
  ctx.strokeStyle = d.color || DRAWING_COLORS.positionLine;
  ctx.lineWidth = isSelected || isHovered ? 2 : Math.max(1, d.lineWidth ?? 1);
  applyCanvasLineStyle(ctx, d.lineStyle, ctx.lineWidth);
  ctx.beginPath();
  ctx.moveTo(left, Math.round(yEntry) + 0.5);
  ctx.lineTo(right, Math.round(yEntry) + 0.5);
  ctx.stroke();
  ctx.setLineDash([]);

  // Etiketler (seçili/üstünde iken, TradingView gibi)
  if (isSelected || isHovered) {
    const cx = left + width / 2;
    const above = (y: number, other: number) => (y < other ? y - 13 : y + 13);
    const risk = Math.abs(d.entryPrice - d.stopPrice);
    const reward = Math.abs(d.targetPrice - d.entryPrice);
    const rr = risk > 0 ? reward / risk : 0;
    drawPositionLabel(
      ctx,
      `Hedef: ${formatPositionDistance(geom.symbol, d.entryPrice, d.targetPrice)}`,
      cx,
      above(yTarget, yEntry),
      '#089981'
    );
    drawPositionLabel(
      ctx,
      `Stop: ${formatPositionDistance(geom.symbol, d.entryPrice, d.stopPrice)}`,
      cx,
      above(yStop, yEntry),
      '#f23645'
    );
    let mid = `R:R ${rr.toFixed(2)}`;
    if (outcome) {
      const sign = d.type === 'long_position' ? 1 : -1;
      const pnl = (outcome.exitPrice - d.entryPrice) * sign;
      const meta = SYMBOL_MAP[geom.symbol] as { pipSize?: number } | undefined;
      const pips = pnl / (meta?.pipSize ?? 0.0001);
      const tag = outcome.result === 'target' ? 'Hedef' : outcome.result === 'stop' ? 'Stop' : 'Açık';
      mid += ` · ${tag} ${pips >= 0 ? '+' : ''}${pips.toFixed(1)} pip`;
    }
    const yMid = yEntry + (yTarget < yEntry ? 14 : -14);
    drawPositionLabel(ctx, mid, cx, yMid, d.type === 'long_position' ? '#2962ff' : '#7e57c2');

    const fill = resolveHandleFill(geom);
    drawHandle(ctx, left, yTarget, TV_HANDLE_STROKE, fill, 'square');
    drawHandle(ctx, left, yStop, TV_HANDLE_STROKE, fill, 'square');
    drawHandle(ctx, left, yEntry, TV_HANDLE_STROKE, fill);
    drawHandle(ctx, right, yEntry, TV_HANDLE_STROKE, fill, 'square');
  }
  ctx.restore();
}

function drawRectangle(
  ctx: CanvasRenderingContext2D,
  geom: ChartGeometryContext,
  drawing: RectangleDrawing,
  isSelected: boolean,
  isHovered: boolean,
  dpr: number
): void {
  const x1 = resolveTimeToX(geom, drawing.startTime);
  const x2 = resolveTimeToX(geom, drawing.endTime);
  const y1 = geom.series.priceToCoordinate(drawing.startPrice);
  const y2 = geom.series.priceToCoordinate(drawing.endPrice);
  if (x1 === null || x2 === null || y1 === null || y2 === null) return;

  const anchorLeft = Math.min(x1, x2);
  const anchorRight = Math.max(x1, x2);
  const rawLeft = drawing.extendLeft ? 0 : anchorLeft;
  const rawRight = drawing.extendRight ? geom.paneWidth : anchorRight;

  const drawLeft = Math.max(-2, rawLeft);
  const drawRight = Math.min(geom.paneWidth + 2, rawRight);
  const top = Math.min(y1, y2);
  const bottom = Math.max(y1, y2);

  if (drawRight < 0 || drawLeft > geom.paneWidth || bottom < 0 || top > geom.paneHeight) {
    return;
  }

  const clampedTop = Math.max(-2, top);
  const clampedBottom = Math.min(geom.paneHeight + 2, bottom);
  const width = Math.max(0, drawRight - drawLeft);
  const height = Math.max(0, clampedBottom - clampedTop);

  const borderColor = drawing.color || DRAWING_COLORS.rectangleBorder;
  const fillColor = drawing.fillColor || DRAWING_COLORS.rectangleFill;
  const lw = isSelected || isHovered ? Math.max(2, drawing.lineWidth ?? 1.5) : drawing.lineWidth ?? 1.5;

  ctx.save();
  if (drawing.backgroundVisible !== false) {
    ctx.fillStyle = fillColor;
    ctx.fillRect(drawLeft, clampedTop, width, height);
  }

  // Border (open left/right when extended so extended edges feel infinite)
  if (drawing.borderVisible !== false) {
    ctx.strokeStyle = borderColor;
    ctx.lineWidth = lw;
    applyCanvasLineStyle(ctx, drawing.lineStyle, lw);

    const yTop = alignedStrokeCenterMedia(top, dpr, lw);
    const yBot = alignedStrokeCenterMedia(bottom, dpr, lw);
    const xL = alignedStrokeCenterMedia(anchorLeft, dpr, lw);
    const xR = alignedStrokeCenterMedia(anchorRight, dpr, lw);

    ctx.beginPath();
    if (top >= -2 && top <= geom.paneHeight + 2) {
      ctx.moveTo(drawLeft, yTop);
      ctx.lineTo(drawRight, yTop);
    }
    if (bottom >= -2 && bottom <= geom.paneHeight + 2) {
      ctx.moveTo(drawLeft, yBot);
      ctx.lineTo(drawRight, yBot);
    }
    if (!drawing.extendLeft && anchorLeft >= -2 && anchorLeft <= geom.paneWidth + 2) {
      ctx.moveTo(xL, clampedTop);
      ctx.lineTo(xL, clampedBottom);
    }
    if (!drawing.extendRight && anchorRight >= -2 && anchorRight <= geom.paneWidth + 2) {
      ctx.moveTo(xR, clampedTop);
      ctx.lineTo(xR, clampedBottom);
    }
    ctx.stroke();
  }

  // 50% horizontal midline (explicit opt-in only)
  if (drawing.middleLineVisible === true) {
    const midLw = Math.max(0.5, drawing.middleLineWidth ?? 1);
    const midY = alignedStrokeCenterMedia((top + bottom) * 0.5, dpr, midLw);
    if (midY >= 0 && midY <= geom.paneHeight && height >= 8) {
      ctx.save();
      ctx.strokeStyle = drawing.middleLineColor || borderColor;
      ctx.lineWidth = midLw;
      applyCanvasLineStyle(ctx, drawing.middleLineStyle ?? 'dotted', midLw);
      ctx.beginPath();
      ctx.moveTo(drawLeft, midY);
      ctx.lineTo(drawRight, midY);
      ctx.stroke();
      ctx.restore();
    }
  }

  if (drawing.text && drawing.text.length > 0 && width >= 8) {
    ctx.save();
    ctx.setLineDash([]);
    const fontSize = Math.max(8, Math.min(48, drawing.textFontSize ?? 12));
    const weight = drawing.textBold ? '700' : '500';
    const style = drawing.textItalic ? 'italic ' : '';
    ctx.font = `${style}${weight} ${fontSize}px -apple-system, BlinkMacSystemFont, "Trebuchet MS", sans-serif`;
    ctx.fillStyle = drawing.textColor || borderColor;

    const hAlign = drawing.textAlign ?? 'center';
    const vAlign = drawing.textVAlign ?? 'inside';
    ctx.textAlign = hAlign;
    ctx.textBaseline = 'top';

    const padX = 8;
    const padY = 6;
    const tx =
      hAlign === 'left'
        ? drawLeft + padX
        : hAlign === 'right'
          ? drawRight - padX
          : (drawLeft + drawRight) * 0.5;

    const lines = drawing.text.split(/\r?\n/);
    const lineH = Math.round(fontSize * 1.3);
    const totalH = lines.length * lineH;

    let startY: number;
    if (vAlign === 'top') {
      startY =
        height >= totalH + padY * 2
          ? top + padY
          : Math.max(2, top - totalH - 3);
    } else if (vAlign === 'bottom') {
      startY =
        height >= totalH + padY * 2
          ? bottom - padY - totalH
          : Math.min(geom.paneHeight - totalH - 2, bottom + 3);
    } else {
      startY = (top + bottom) * 0.5 - totalH * 0.5;
    }

    for (let i = 0; i < lines.length; i++) {
      ctx.fillText(lines[i], tx, startY + i * lineH);
    }
    ctx.restore();
  }

  // 8 resize handles when selected or hovered
  if (isSelected || isHovered) {
    const handleFill = resolveHandleFill(geom);
    const midX = (anchorLeft + anchorRight) * 0.5;
    const midHandleY = (top + bottom) * 0.5;
    drawHandle(ctx, anchorLeft, top, borderColor, handleFill);
    drawHandle(ctx, anchorRight, top, borderColor, handleFill);
    drawHandle(ctx, anchorLeft, bottom, borderColor, handleFill);
    drawHandle(ctx, anchorRight, bottom, borderColor, handleFill);
    drawHandle(ctx, midX, top, borderColor, handleFill, 'square');
    drawHandle(ctx, midX, bottom, borderColor, handleFill, 'square');
    drawHandle(ctx, anchorLeft, midHandleY, borderColor, handleFill, 'square');
    drawHandle(ctx, anchorRight, midHandleY, borderColor, handleFill, 'square');
  }
  ctx.restore();
}

function drawBrush(
  ctx: CanvasRenderingContext2D,
  geom: ChartGeometryContext,
  drawing: BrushDrawing,
  isSelected: boolean,
  isHovered: boolean
): void {
  if (drawing.points.length === 0) return;

  const pts: Array<{ x: number; y: number }> = [];
  for (const pt of drawing.points) {
    const sx = resolveTimeToX(geom, pt.time);
    const sy = geom.series.priceToCoordinate(pt.price);
    if (sx !== null && sy !== null) {
      pts.push({ x: sx, y: sy });
    }
  }
  if (pts.length === 0) return;

  const strokeColor = drawing.color || DRAWING_COLORS.brush;
  const lw = isSelected || isHovered ? Math.max(2.5, drawing.lineWidth ?? 2) : drawing.lineWidth ?? 2;

  ctx.save();
  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = lw;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  applyCanvasLineStyle(ctx, drawing.lineStyle, lw);

  if (pts.length === 1) {
    ctx.fillStyle = strokeColor;
    ctx.beginPath();
    ctx.arc(pts[0].x, pts[0].y, lw * 0.75, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);

  if (drawing.smooth !== false && pts.length >= 3) {
    for (let i = 1; i < pts.length - 1; i++) {
      const midX = (pts[i].x + pts[i + 1].x) * 0.5;
      const midY = (pts[i].y + pts[i + 1].y) * 0.5;
      ctx.quadraticCurveTo(pts[i].x, pts[i].y, midX, midY);
    }
    const last = pts[pts.length - 1];
    ctx.lineTo(last.x, last.y);
  } else {
    for (let i = 1; i < pts.length; i++) {
      ctx.lineTo(pts[i].x, pts[i].y);
    }
  }

  if (drawing.fillColor) {
    ctx.fillStyle = drawing.fillColor;
    ctx.fill();
  }
  ctx.stroke();

  if (isSelected) {
    const handleFill = resolveHandleFill(geom);
    drawHandle(ctx, pts[0].x, pts[0].y, strokeColor, handleFill);
    drawHandle(ctx, pts[pts.length - 1].x, pts[pts.length - 1].y, strokeColor, handleFill);
  }
  ctx.restore();
}

function drawTextBox(
  ctx: CanvasRenderingContext2D,
  geom: ChartGeometryContext,
  drawing: TextDrawing,
  isSelected: boolean,
  isHovered: boolean,
  cache: TextLayoutCache
): void {
  const ax = resolveTimeToX(geom, drawing.time);
  const ay = geom.series.priceToCoordinate(drawing.price);
  if (ax === null || ay === null) return;

  const box = computeTextDrawingBox(drawing, ax, ay, ctx, cache);
  if (
    box.left + box.width < -10 ||
    box.left > geom.paneWidth + 10 ||
    box.top + box.height < -10 ||
    box.top > geom.paneHeight + 10
  ) {
    return;
  }

  const textColor =
    drawing.color ||
    (geom.theme === 'light' ? DRAWING_COLORS.textLight : DRAWING_COLORS.text);
  const bgColor =
    drawing.backgroundColor ||
    (geom.theme === 'light' ? 'rgba(255, 255, 255, 0.9)' : 'rgba(30, 34, 45, 0.9)');
  // [TEXT-BORDER | arkadaş geri bildirimi 2026-11-29] Seçiliyken kenarlık artık sabit kırmızıya zorlanmaz:
  // kenarlık açıksa kullanıcının rengi; kapalıysa seçili/üstündeyken yalnız ince kesikli mavi sınır
  // (kutunun nerede olduğu görünsün), aksi halde hiç çizilmez.
  const userBorderColor =
    drawing.borderColor || (geom.theme === 'light' ? '#d1d4dc' : '#363a45');
  const borderOn = drawing.showBorder !== false;
  const borderColor = borderOn ? userBorderColor : '#2962ff';

  ctx.save();
  ctx.setLineDash([]);

  if (drawing.showBackground !== false || isSelected || isHovered) {
    ctx.fillStyle = bgColor;
    ctx.beginPath();
    ctx.roundRect(box.left, box.top, box.width, box.height, 4);
    ctx.fill();
  }

  if (borderOn || isSelected || isHovered) {
    ctx.strokeStyle = borderColor;
    ctx.lineWidth = borderOn && isSelected ? 1.5 : 1;
    if (!borderOn) ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.roundRect(box.left, box.top, box.width, box.height, 4);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  ctx.font = box.font;
  ctx.fillStyle = textColor;
  ctx.textBaseline = 'top';
  const align = drawing.textAlign ?? 'left';

  for (let i = 0; i < box.lines.length; i++) {
    const line = box.lines[i];
    const lineW = box.lineWidths[i] ?? 0;
    let lx = box.left + TEXT_PADDING_X;
    if (align === 'center') {
      lx = box.left + (box.width - lineW) * 0.5;
    } else if (align === 'right') {
      lx = box.left + box.width - TEXT_PADDING_X - lineW;
    }
    const ly = box.top + TEXT_PADDING_Y + i * box.lineHeight;
    ctx.fillText(line, lx, ly);
  }

  if (isSelected) {
    const handleFill = resolveHandleFill(geom);
    drawHandle(ctx, box.left, box.top, '#2962ff', handleFill);
    drawHandle(ctx, box.left + box.width, box.top + box.height, '#2962ff', handleFill);
  }

  ctx.restore();
}

function drawPreview(
  ctx: CanvasRenderingContext2D,
  geom: ChartGeometryContext,
  preview: OverlayPreviewState,
  symbol: SymbolId,
  dpr: number
): void {
  ctx.save();
  ctx.setLineDash([5, 4]);
  ctx.lineWidth = 1.25;

  if (preview.tool === 'hline') {
    const y = geom.series.priceToCoordinate(preview.price) ?? preview.y;
    const alignedY = alignedStrokeCenterMedia(y, dpr, 1.25);
    ctx.strokeStyle = DRAWING_COLORS.hline;
    ctx.beginPath();
    ctx.moveTo(0, alignedY);
    ctx.lineTo(geom.paneWidth, alignedY);
    ctx.stroke();

    ctx.setLineDash([]);
    const txt = formatPrice(preview.price, symbol);
    ctx.font = '600 10px -apple-system, BlinkMacSystemFont, "Trebuchet MS", sans-serif';
    const w = ctx.measureText(txt).width + 10;
    const tagX = Math.max(4, geom.paneWidth - w - 6);
    const tagY = Math.max(2, Math.min(geom.paneHeight - 20, y - 9));
    ctx.fillStyle = 'rgba(41, 98, 255, 0.85)';
    ctx.beginPath();
    ctx.roundRect(tagX, tagY, w, 18, 3);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.textBaseline = 'middle';
    ctx.fillText(txt, tagX + 5, tagY + 9.5);
  } else if (preview.tool === 'vline') {
    const x = resolveTimeToX(geom, preview.time) ?? preview.x;
    const alignedX = alignedStrokeCenterMedia(x, dpr, 1.25);
    ctx.strokeStyle = DRAWING_COLORS.vline;
    ctx.beginPath();
    ctx.moveTo(alignedX, 0);
    ctx.lineTo(alignedX, geom.paneHeight);
    ctx.stroke();
  } else if (preview.tool === 'hray') {
    const x = resolveTimeToX(geom, preview.time) ?? preview.x;
    const y = geom.series.priceToCoordinate(preview.price) ?? preview.y;
    const alignedY = alignedStrokeCenterMedia(y, dpr, 1.25);
    ctx.strokeStyle = DRAWING_COLORS.hray;
    ctx.beginPath();
    ctx.moveTo(x, alignedY);
    ctx.lineTo(geom.paneWidth, alignedY);
    ctx.stroke();
  } else if (preview.tool === 'rectangle') {
    // [TV-RECT-UX | kullanıcı geri bildirimi 2026-11-27] TradingView gibi: 1. köşe tıklandıktan sonra kutu,
    // kaydedilecek varsayılan stille (dolgu/kenarlık) ve seçili tutamaçlarıyla imleci canlı takip eder.
    if (preview.rectAnchor) {
      const draftRect = createDefaultDrawing('rectangle', {
        symbol,
        time: preview.rectAnchor.time,
        price: preview.rectAnchor.price,
        endTime: preview.time,
        endPrice: preview.price,
        theme: geom.theme,
      });
      ctx.save();
      ctx.setLineDash([]);
      if (draftRect.type === 'rectangle') {
        drawRectangle(ctx, geom, { ...draftRect, id: '__preview_rect__' }, true, false, dpr);
      }
      ctx.restore();
    }
  } else if (
    (preview.tool === 'trendline' || preview.tool === 'ray') &&
    preview.anchor1
  ) {
    // [TV-RECT-UX | kullanıcı geri bildirimi 2026-11-27] TradingView gibi: kesikli taslak yerine gerçek
    // çizgi (varsayılan stil) + uç tutamaçları canlı çizilir.
    const draftLine = createDefaultDrawing(preview.tool, {
      symbol,
      time: preview.anchor1.time,
      price: preview.anchor1.price,
      endTime: preview.time,
      endPrice: preview.price,
      theme: geom.theme,
    });
    if (draftLine.type === 'trendline' || draftLine.type === 'ray') {
      ctx.save();
      ctx.setLineDash([]);
      drawTrendOrRay(ctx, geom, { ...draftLine, id: '__preview_line__' }, true, false, dpr);
      ctx.restore();
    }
  } else if (
    (preview.tool === 'fib_retracement' || preview.tool === 'fib_extension') &&
    preview.anchor1
  ) {
    // [TOOL-DEFAULTS | 2026-11-30] Önizleme de aracın kayıtlı varsayılanıyla (ör. çeyreklik seviyeler).
    const draftFib: FibDrawing = {
      ...(createDefaultDrawing(preview.tool, {
        symbol,
        time: preview.anchor1.time,
        price: preview.anchor1.price,
        theme: geom.theme,
      }) as FibDrawing),
      id: '__preview__',
      startTime: preview.anchor1.time,
      startPrice: preview.anchor1.price,
      endTime: preview.anchor2 ? preview.anchor2.time : preview.time,
      endPrice: preview.anchor2 ? preview.anchor2.price : preview.price,
      extTime: preview.anchor2 ? preview.time : undefined,
      extPrice: preview.anchor2 ? preview.price : undefined,
      useLogScale: preview.useLogScale,
    };
    drawFib(ctx, geom, draftFib, false, false, dpr, Boolean(preview.useLogScale));
  } else if (
    preview.tool === 'brush' &&
    preview.brushPoints &&
    preview.brushPoints.length > 0
  ) {
    // [BRUSH-PREVIEW | 2026-11-30] Önizleme kalıcı çizimle aynı stil (kullanıcı varsayılanı dahil):
    // sabit mavi 2px yerine çizim bitince nasıl görünecekse öyle.
    const draftBrush: BrushDrawing = {
      ...(createDefaultDrawing('brush', {
        symbol,
        time: preview.brushPoints[0].time,
        price: preview.brushPoints[0].price,
        points: [...preview.brushPoints],
        theme: geom.theme,
      }) as BrushDrawing),
      id: '__preview_brush__',
      points: [...preview.brushPoints],
    };
    drawBrush(ctx, geom, draftBrush, false, false);
  }

  // [TV-MAGNET-UX | kullanıcı geri bildirimi 2026-11-27] Turuncu halka + fiyat etiketi kaldırıldı:
  // TradingView'deki gibi yapışma, crosshair'in OHLC noktasına zıplamasıyla gösterilir (FullChartView).

  ctx.restore();
}

function countBarsBetweenTimes(
  bars: readonly CandleBar[],
  timeframe: Timeframe,
  t1: number,
  t2: number
): number {
  const minT = Math.min(t1, t2);
  const maxT = Math.max(t1, t2);
  if (bars.length >= 2) {
    const tfSec = TIMEFRAME_SECONDS[timeframe];
    const indexOfTime = (t: number): number => {
      if (t <= bars[0].time) return (t - bars[0].time) / tfSec;
      if (t >= bars[bars.length - 1].time) {
        return bars.length - 1 + (t - bars[bars.length - 1].time) / tfSec;
      }
      let lo = 0;
      let hi = bars.length - 1;
      while (lo + 1 < hi) {
        const mid = (lo + hi) >> 1;
        if (bars[mid].time <= t) lo = mid;
        else hi = mid;
      }
      const span = bars[hi].time - bars[lo].time;
      return span > 0 ? lo + (t - bars[lo].time) / span : lo;
    };
    return Math.abs(Math.round(indexOfTime(maxT) - indexOfTime(minT)));
  }
  return Math.abs(Math.round((maxT - minT) / TIMEFRAME_SECONDS[timeframe]));
}

function renderMeasureOverlay(
  ctx: CanvasRenderingContext2D,
  geom: ChartGeometryContext,
  m: MeasurePreviewState,
  dpr: number
): void {
  const x1 = resolveTimeToX(geom, m.startTime) ?? m.startX;
  const y1 = geom.series.priceToCoordinate(m.startPrice) ?? m.startY;
  const x2 = resolveTimeToX(geom, m.endTime) ?? m.endX;
  const y2 = geom.series.priceToCoordinate(m.endPrice) ?? m.endY;
  if (
    x1 === undefined ||
    x1 === null ||
    y1 === undefined ||
    y1 === null ||
    x2 === undefined ||
    x2 === null ||
    y2 === undefined ||
    y2 === null
  ) {
    return;
  }

  const isUp = m.endPrice >= m.startPrice;
  const accent = isUp ? '#2962ff' : '#f23645';
  const fill = isUp ? 'rgba(41, 98, 255, 0.16)' : 'rgba(242, 54, 69, 0.16)';

  const left = Math.min(x1, x2);
  const right = Math.max(x1, x2);
  const top = Math.min(y1, y2);
  const bottom = Math.max(y1, y2);
  const width = Math.max(1, right - left);
  const height = Math.max(1, bottom - top);

  ctx.save();
  ctx.fillStyle = fill;
  ctx.strokeStyle = accent;
  ctx.lineWidth = 1;
  ctx.fillRect(left, top, width, height);
  ctx.strokeRect(left, top, width, height);

  // Center axis guide lines inside measurement box
  const midX = alignedStrokeCenterMedia((left + right) * 0.5, dpr, 1);
  const midY = alignedStrokeCenterMedia((top + bottom) * 0.5, dpr, 1);
  ctx.setLineDash([3, 3]);
  ctx.beginPath();
  ctx.moveTo(left, midY);
  ctx.lineTo(right, midY);
  ctx.moveTo(midX, top);
  ctx.lineTo(midX, bottom);
  ctx.stroke();

  // Compute Ruler metrics
  const deltaPrice = m.endPrice - m.startPrice;
  const pct = m.startPrice !== 0 ? (deltaPrice / Math.abs(m.startPrice)) * 100 : 0;
  const info = SYMBOL_MAP[geom.symbol];
  const meta = getInstrumentMeta(geom.symbol);
  const unitPrec =
    meta.unitType === 'pip'
      ? Math.max(0, info.decimals - Math.round(Math.max(0, -Math.log10(meta.unitSize))))
      : info.decimals > 0
        ? Math.min(2, info.decimals)
        : 0;
  const unitSuffix = meta.unitSize === 1 ? 'pts' : 'pips';

  const priceStr = `${deltaPrice > 0 ? '+' : deltaPrice < 0 ? '-' : ''}${formatPrice(
    Math.abs(deltaPrice),
    geom.symbol
  )}`;
  const pctStr = `${pct > 0 ? '+' : ''}${pct.toFixed(2)}%`;
  const unitsStr = formatMeasureUnits(deltaPrice, meta.unitSize, unitSuffix, unitPrec);
  const bars =
    m.barsCount ?? countBarsBetweenTimes(geom.bars, geom.timeframe, m.startTime, m.endTime);
  const durStr = formatMeasureDuration(m.endTime - m.startTime);

  const line1 = `${priceStr} (${pctStr}) · ${unitsStr}`;
  const line2 = `${bars} bar · ${durStr}`;

  ctx.setLineDash([]);
  ctx.font = '600 11px -apple-system, BlinkMacSystemFont, "Trebuchet MS", sans-serif';
  const w1 = ctx.measureText(line1).width;
  ctx.font = '500 10px -apple-system, BlinkMacSystemFont, "Trebuchet MS", sans-serif';
  const w2 = ctx.measureText(line2).width;

  const cardW = Math.max(w1, w2) + 20;
  const cardH = 42;
  const rawCardX = (left + right) * 0.5 - cardW * 0.5;
  const rawCardY = isUp ? top - cardH - 8 : bottom + 8;

  // Viewport clamping so label never leaves pane
  const cardX = Math.max(8, Math.min(geom.paneWidth - cardW - 8, rawCardX));
  let cardY = rawCardY;
  if (cardY < 8) cardY = Math.min(geom.paneHeight - cardH - 8, bottom + 8);
  if (cardY + cardH > geom.paneHeight - 8) {
    cardY = Math.max(8, top - cardH - 8);
  }
  cardY = Math.max(8, Math.min(geom.paneHeight - cardH - 8, cardY));

  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.roundRect(cardX, cardY, cardW, cardH, 5);
  ctx.fill();

  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.font = '600 11px -apple-system, BlinkMacSystemFont, "Trebuchet MS", sans-serif';
  ctx.fillText(line1, cardX + cardW * 0.5, cardY + 7);
  ctx.font = '500 10px -apple-system, BlinkMacSystemFont, "Trebuchet MS", sans-serif';
  ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
  ctx.fillText(line2, cardX + cardW * 0.5, cardY + 23);

  ctx.restore();
}

function renderZoomOverlay(
  ctx: CanvasRenderingContext2D,
  geom: ChartGeometryContext,
  z: ZoomPreviewState,
  dpr: number
): void {
  const x0 = Math.max(0, Math.min(geom.paneWidth, z.startX));
  const y0 = Math.max(0, Math.min(geom.paneHeight, z.startY));
  const x1 = Math.max(0, Math.min(geom.paneWidth, z.endX));
  const y1 = Math.max(0, Math.min(geom.paneHeight, z.endY));

  const left = Math.min(x0, x1);
  const top = Math.min(y0, y1);
  const width = Math.abs(x1 - x0);
  const height = Math.abs(y1 - y0);

  ctx.save();
  // [SELECT-RECT | 2026-11-30] Burak: Ctrl alan seçimi yakınlaştırma değil; 1px düz mavi kenar, "Yakınlaştır" yazısı yok.
  if (z.variant === 'select') {
    ctx.fillStyle = 'rgba(41, 98, 255, 0.08)';
    ctx.strokeStyle = '#2962ff';
    ctx.lineWidth = 1;
    ctx.setLineDash([]);
    ctx.fillRect(left, top, width, height);
    ctx.strokeRect(
      alignedStrokeCenterMedia(left, dpr, 1),
      alignedStrokeCenterMedia(top, dpr, 1),
      width,
      height
    );
    ctx.restore();
    return;
  }
  ctx.fillStyle = 'rgba(41, 98, 255, 0.12)';
  ctx.strokeStyle = '#2962ff';
  ctx.lineWidth = 1.5;
  ctx.setLineDash([5, 4]);
  ctx.fillRect(left, top, width, height);

  const alignedTop = alignedStrokeCenterMedia(top, dpr, 1.5);
  const alignedLeft = alignedStrokeCenterMedia(left, dpr, 1.5);
  ctx.strokeRect(alignedLeft, alignedTop, width, height);

  if (width >= 76 && height >= 26) {
    ctx.setLineDash([]);
    ctx.font = '600 10px -apple-system, BlinkMacSystemFont, "Trebuchet MS", sans-serif';
    const txt = 'Yakınlaştır';
    const tw = ctx.measureText(txt).width + 12;
    const bx = Math.max(4, Math.min(geom.paneWidth - tw - 4, left + (width - tw) * 0.5));
    const by = Math.max(4, Math.min(geom.paneHeight - 22, top + (height - 18) * 0.5));
    ctx.fillStyle = 'rgba(41, 98, 255, 0.9)';
    ctx.beginPath();
    ctx.roundRect(bx, by, tw, 18, 4);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.textBaseline = 'middle';
    ctx.fillText(txt, bx + 6, by + 9.5);
  }

  ctx.restore();
}

/** [2026-11-28] Çoklu seçimde birlikte taşıma: tüm zaman alanlarına dt (sn), fiyat alanlarına dp ekler. */
export function shiftDrawing<T extends ChartDrawing>(d: T, dt: number, dp: number): T {
  const o = { ...d } as Record<string, unknown>;
  for (const k of ['time', 'startTime', 'endTime', 'extTime']) if (typeof o[k] === 'number') o[k] = (o[k] as number) + dt;
  for (const k of ['price', 'startPrice', 'endPrice', 'extPrice', 'entryPrice', 'targetPrice', 'stopPrice']) if (typeof o[k] === 'number') o[k] = (o[k] as number) + dp;
  if (Array.isArray(o.points)) {
    o.points = (o.points as Array<{ time: number; price: number }>).map((p) => ({ ...p, time: p.time + dt, price: p.price + dp }));
  }
  return o as T;
}

/**
 * [ARROW-NUDGE | 2026-11-30] Bir zamanı n mum ileri/geri kaydırır. Saniye eklemek yerine mum sırasına
 * göre gider: hafta sonu / seans boşluğunda çizim "takılmaz", her basışta bir mum ilerler.
 */
export function shiftTimeByBars(
  t: number,
  n: number,
  bars: readonly { time: number }[],
  tfSec: number
): number {
  if (bars.length < 2) return t + n * tfSec;
  const last = bars.length - 1;
  let logical: number;
  if (t <= bars[0].time) logical = (t - bars[0].time) / tfSec;
  else if (t >= bars[last].time) logical = last + (t - bars[last].time) / tfSec;
  else {
    let lo = 0;
    let hi = last;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (bars[mid].time <= t) lo = mid;
      else hi = mid;
    }
    const span = bars[hi].time - bars[lo].time;
    logical = lo + (span > 0 ? (t - bars[lo].time) / span : 0);
  }
  const target = logical + n;
  if (target <= 0) return Math.round(bars[0].time + target * tfSec);
  if (target >= last) return Math.round(bars[last].time + (target - last) * tfSec);
  const i = Math.floor(target);
  const f = target - i;
  return Math.round(bars[i].time + f * (bars[i + 1].time - bars[i].time));
}

/** [ARROW-NUDGE | 2026-11-30] Çizimin tüm zaman noktalarını n mum kaydırır (fiyat değişmez). */
export function shiftDrawingByBars<T extends ChartDrawing>(
  d: T,
  n: number,
  bars: readonly { time: number }[],
  tfSec: number
): T {
  const o = { ...d } as Record<string, unknown>;
  for (const k of ['time', 'startTime', 'endTime', 'extTime']) {
    if (typeof o[k] === 'number') o[k] = shiftTimeByBars(o[k] as number, n, bars, tfSec);
  }
  if (Array.isArray(o.points)) {
    o.points = (o.points as Array<{ time: number; price: number }>).map((p) => ({
      ...p,
      time: shiftTimeByBars(p.time, n, bars, tfSec),
    }));
  }
  o.updatedAt = Date.now();
  return o as T;
}

/** Çizimin ekran noktaları (alan seçimi için). hline yalnız y, vline yalnız x verir. */
export function drawingScreenPoints(
  d: ChartDrawing,
  toX: (t: number) => number | null,
  toY: (p: number) => number | null
): Array<{ x: number | null; y: number | null }> {
  if (d.type === 'long_position' || d.type === 'short_position') {
    const xl = toX(d.startTime);
    const xr = toX(d.endTime);
    return [
      { x: xl, y: toY(d.entryPrice) },
      { x: xl, y: toY(d.targetPrice) },
      { x: xl, y: toY(d.stopPrice) },
      { x: xr, y: toY(d.entryPrice) },
    ];
  }
  const o = d as unknown as Record<string, unknown>;
  const out: Array<{ x: number | null; y: number | null }> = [];
  const num = (k: string) => (typeof o[k] === 'number' ? (o[k] as number) : null);
  const pairs: Array<[string, string]> = [['time', 'price'], ['startTime', 'startPrice'], ['endTime', 'endPrice'], ['extTime', 'extPrice']];
  for (const [tk, pk] of pairs) {
    const t = num(tk);
    const p = num(pk);
    if (t === null && p === null) continue;
    out.push({ x: t === null ? null : toX(t), y: p === null ? null : toY(p) });
  }
  if (Array.isArray(o.points)) {
    for (const p of o.points as Array<{ time: number; price: number }>) out.push({ x: toX(p.time), y: toY(p.price) });
  }
  return out;
}
