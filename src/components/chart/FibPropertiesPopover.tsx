import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useDialogDrag } from './useDialogDrag.ts';
import { createPortal } from 'react-dom';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  BookmarkCheck,
  ChevronDown,
  Copy,
  Factory,
  Italic,
  Lock,
  LockOpen,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import { SYMBOL_MAP, TIMEFRAME_SECONDS } from '../../constants/symbols.ts';
import type {
  CandleBar,
  ChartDrawing,
  DrawingLineStyle,
  DrawingTimeframeRange,
  DrawingVisibilityConfig,
  FibDrawing,
  FibLevelConfig,
  HorizontalLineDrawing,
  PositionDrawing,
  RectangleDrawing,
  TextDrawing,
  ThemeMode,
  Timeframe,
  TrendLineDrawing,
  VerticalLineDrawing,
} from '../../types/market.ts';
import { parseCssColor } from './ChartSettingsModal.tsx';
import {
  clearDrawingToolDefault,
  hasDrawingToolDefault,
  saveDrawingToolDefault,
} from './drawingToolDefaults.ts';
import {
  applyDrawingToolDefaults,
  DEFAULT_FIB_EXTENSION_LEVELS,
  DEFAULT_FIB_LEVELS,
  // [SIM-HIGH-22 | sim-10 PP-01] shared drawing style sanitizers
  sanitizeDrawingStyleFields,
  sanitizeDrawingVisibility,
} from './drawings.ts';
import { isDangerousKey, stripDangerousKeys } from './sanitize.ts';
import { TradingViewColorPicker } from './TradingViewColorPicker.tsx';
import { appStorage } from '../../services/persist.ts';

export type DrawingPropertiesTab = 'style' | 'text' | 'coordinates' | 'visibility';

export interface FibPropertiesPopoverProps {
  open: boolean;
  drawing: ChartDrawing | null;
  anchorPoint?: { x: number; y: number } | null;
  theme?: ThemeMode;
  timeframe?: Timeframe;
  bars?: readonly CandleBar[];
  onUpdate: (updated: ChartDrawing) => void;
  onCommit?: (finalDrawing: ChartDrawing, initialDrawing: ChartDrawing) => void;
  onDelete?: (drawingId: string) => void;
  onDuplicate?: (drawing: ChartDrawing) => void;
  onClose: () => void;
}

export const DRAWING_TEMPLATE_STORAGE_KEY = 'tv_drawing_templates_v1';

export interface DrawingTemplateEntry {
  id: string;
  name: string;
  type: ChartDrawing['type'];
  payload: Record<string, unknown>;
  createdAt: number;
  updatedAt: number;
}

const DRAWING_TYPE_TITLES: Record<ChartDrawing['type'], string> = {
  hline: 'Yatay Çizgi',
  vline: 'Dikey Çizgi',
  trendline: 'Trend Çizgisi',
  ray: 'Işın',
  hray: 'Yatay Işın',
  rectangle: 'Dikdörtgen',
  long_position: 'Long Pozisyon',
  short_position: 'Short Pozisyon',
  fib_retracement: 'Fibonacci Düzeltme',
  fib_extension: 'Trend Bazlı Fib Uzatma',
  brush: 'Fırça',
  text: 'Metin',
};

const LINE_STYLE_OPTIONS: ReadonlyArray<{ value: DrawingLineStyle; label: string }> = [
  { value: 'solid', label: 'Düz' },
  { value: 'dashed', label: 'Kesikli' },
  { value: 'dotted', label: 'Noktalı' },
];

const TEXT_FONT_SIZES = [10, 11, 12, 14, 16, 20, 24, 28, 32] as const;
const FIB_FONT_SIZES = [8, 10, 11, 12, 14, 16, 20] as const;
const MAX_FIB_LEVELS = 24;

const VISIBILITY_ROWS: ReadonlyArray<{
  key: 'seconds' | 'minutes' | 'hours' | 'days' | 'weeks' | 'months';
  label: string;
  minBound: number;
  maxBound: number;
}> = [
  { key: 'seconds', label: 'Saniye', minBound: 1, maxBound: 59 },
  { key: 'minutes', label: 'Dakika', minBound: 1, maxBound: 59 },
  { key: 'hours', label: 'Saat', minBound: 1, maxBound: 24 },
  { key: 'days', label: 'Gün', minBound: 1, maxBound: 366 },
  { key: 'weeks', label: 'Hafta', minBound: 1, maxBound: 52 },
  { key: 'months', label: 'Ay', minBound: 1, maxBound: 12 },
];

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

function cloneVisibility(vis?: DrawingVisibilityConfig): DrawingVisibilityConfig {
  const def = createDefaultVisibilityConfig();
  if (!vis) return def;
  return {
    ticks: vis.ticks !== false,
    seconds: { ...def.seconds, ...vis.seconds },
    minutes: { ...def.minutes, ...vis.minutes },
    hours: { ...def.hours, ...vis.hours },
    days: { ...def.days, ...vis.days },
    weeks: { ...def.weeks, ...vis.weeks },
    months: { ...def.months, ...vis.months },
    ranges: vis.ranges !== false,
  };
}

export function cloneDrawing(d: ChartDrawing): ChartDrawing {
  const vis = d.visibility ? cloneVisibility(d.visibility) : undefined;
  if (d.type === 'fib_retracement' || d.type === 'fib_extension') {
    return {
      ...d,
      levels: d.levels.map((l) => ({ ...l })),
      ...(vis ? { visibility: vis } : {}),
    };
  }
  if (d.type === 'brush') {
    return {
      ...d,
      points: d.points.map((p) => ({ ...p })),
      ...(vis ? { visibility: vis } : {}),
    };
  }
  return {
    ...d,
    ...(vis ? { visibility: vis } : {}),
  };
}

function getTabsForDrawing(
  type: ChartDrawing['type']
): ReadonlyArray<{ id: DrawingPropertiesTab; label: string }> {
  switch (type) {
    case 'fib_retracement':
    case 'fib_extension':
      return [
        { id: 'style', label: 'Stil' },
        { id: 'coordinates', label: 'Koordinatlar' },
        { id: 'visibility', label: 'Görünürlük' },
      ];
    case 'brush':
      return [
        { id: 'style', label: 'Stil' },
        { id: 'visibility', label: 'Görünürlük' },
      ];
    case 'text':
      return [
        { id: 'text', label: 'Metin' },
        { id: 'coordinates', label: 'Koordinatlar' },
        { id: 'visibility', label: 'Görünürlük' },
      ];
    // [POSITION-SETTINGS | 2026-11-30] Pozisyonun metin alanı yok; Metin sekmesi boş kalıyordu.
    case 'long_position':
    case 'short_position':
      return [
        { id: 'style', label: 'Stil' },
        { id: 'coordinates', label: 'Koordinatlar' },
        { id: 'visibility', label: 'Görünürlük' },
      ];
    default:
      return [
        { id: 'style', label: 'Stil' },
        { id: 'text', label: 'Metin' },
        { id: 'coordinates', label: 'Koordinatlar' },
        { id: 'visibility', label: 'Görünürlük' },
      ];
  }
}

const NON_TEMPLATE_KEYS = new Set([
  'id',
  'type',
  'symbol',
  'price',
  'time',
  'startTime',
  'endTime',
  'startPrice',
  'endPrice',
  'extTime',
  'extPrice',
  'points',
  'text',
  'createdAt',
  'updatedAt',
  // [SIM-HIGH-22 | sim-10 PP-01] per-instance state must never be injected by a template
  'locked',
  'visible',
  'zIndex',
  // [VISUAL-ORDER | kullanıcı geri bildirimi 2026-11-27] Ön/arka katman çizime özeldir; şablon taşımamalı.
  'zLayer',
]);

const DRAWING_TEMPLATE_TYPES: ReadonlySet<string> = new Set([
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
]);

export function loadDrawingTemplates(
  type?: ChartDrawing['type']
): DrawingTemplateEntry[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = appStorage.getItem(DRAWING_TEMPLATE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    // [SIM-HIGH-22 | sim-10 PP-01, LS-01] Reject whitespace-only names, unknown types and
    // Array / non-object payloads; rebuild each entry with prototype keys stripped.
    const valid: DrawingTemplateEntry[] = [];
    for (const item of parsed) {
      if (
        !item ||
        typeof item !== 'object' ||
        Array.isArray(item) ||
        typeof item.id !== 'string' ||
        item.id.length === 0 ||
        item.id.length > 128 ||
        typeof item.name !== 'string' ||
        item.name.trim().length === 0 ||
        typeof item.type !== 'string' ||
        !DRAWING_TEMPLATE_TYPES.has(item.type) ||
        !item.payload ||
        typeof item.payload !== 'object' ||
        Array.isArray(item.payload)
      ) {
        continue;
      }
      const createdAt =
        typeof item.createdAt === 'number' && Number.isFinite(item.createdAt)
          ? item.createdAt
          : Date.now();
      valid.push({
        id: item.id,
        name: item.name.trim().slice(0, 48),
        type: item.type as ChartDrawing['type'],
        payload: stripDangerousKeys(item.payload as Record<string, unknown>),
        createdAt,
        updatedAt:
          typeof item.updatedAt === 'number' && Number.isFinite(item.updatedAt)
            ? item.updatedAt
            : createdAt,
      });
    }
    return type ? valid.filter((t) => t.type === type) : valid;
  } catch {
    return [];
  }
}

export function saveDrawingTemplates(allTemplates: readonly DrawingTemplateEntry[]): void {
  try {
    if (typeof localStorage === 'undefined') return;
    appStorage.setItem(DRAWING_TEMPLATE_STORAGE_KEY, JSON.stringify(allTemplates));
  } catch {
    // Ignore storage errors
  }
}

export function extractDrawingTemplatePayload(
  drawing: ChartDrawing
): Record<string, unknown> {
  const payload: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(drawing)) {
    if (NON_TEMPLATE_KEYS.has(k) || v === undefined) continue;
    if (k === 'levels' && Array.isArray(v)) {
      payload.levels = v.map((lvl) => ({ ...lvl }));
    } else if (k === 'visibility' && v && typeof v === 'object') {
      payload.visibility = cloneVisibility(v as DrawingVisibilityConfig);
    } else {
      payload[k] = v;
    }
  }
  return payload;
}

export function applyDrawingTemplatePayload(
  drawing: ChartDrawing,
  payload: Record<string, unknown>
): ChartDrawing {
  const next: Record<string, unknown> = { ...cloneDrawing(drawing) };
  // [SIM-HIGH-22 | sim-10 PP-01] Untrusted payload: ignore non-objects, skip `__proto__` /
  // `constructor` / `prototype` (a `next[k] = v` with k === '__proto__' swapped the prototype),
  // skip NON_TEMPLATE_KEYS (now incl. locked / visible / zIndex), and only accept `levels` on Fib.
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return drawing;
  }
  const isFib = drawing.type === 'fib_retracement' || drawing.type === 'fib_extension';
  for (const k of Object.keys(payload)) {
    if (isDangerousKey(k) || NON_TEMPLATE_KEYS.has(k)) continue;
    const v = payload[k];
    if (k === 'levels') {
      if (isFib && Array.isArray(v)) next.levels = stripDangerousKeys(v);
    } else if (k === 'visibility') {
      const vis = sanitizeDrawingVisibility(v);
      if (vis) next.visibility = vis;
    } else {
      next[k] = stripDangerousKeys(v);
    }
  }
  next.updatedAt = Date.now();
  // [SIM-HIGH-22 | SIM-HIGH-24 | sim-10 PP-01, XSS-02] validate colors / widths / font sizes
  // coming from the template before they reach canvas or inline DOM styles.
  return sanitizeDrawingStyleFields(next) as unknown as ChartDrawing;
}

export function resetDrawingToStyleDefaults(
  drawing: ChartDrawing,
  theme: ThemeMode = 'dark'
): ChartDrawing {
  const now = Date.now();
  const vis = createDefaultVisibilityConfig();

  switch (drawing.type) {
    case 'long_position':
    case 'short_position':
      return {
        ...drawing,
        color: '#787b86',
        profitColor: 'rgba(8, 153, 129, 0.2)',
        lossColor: 'rgba(242, 54, 69, 0.2)',
        lineWidth: 1,
        lineStyle: 'solid',
        visibility: vis,
        visible: true,
        updatedAt: now,
      };
    case 'rectangle': {
      const base: RectangleDrawing = {
        id: drawing.id,
        type: 'rectangle',
        symbol: drawing.symbol,
        startTime: drawing.startTime,
        endTime: drawing.endTime,
        startPrice: drawing.startPrice,
        endPrice: drawing.endPrice,
        color: '#2962ff',
        fillColor: 'rgba(41, 98, 255, 0.14)',
        lineWidth: 1.5,
        lineStyle: 'solid',
        borderVisible: true,
        middleLineVisible: false,
        middleLineColor: '#2962ff',
        middleLineStyle: 'dashed',
        middleLineWidth: 1,
        backgroundVisible: true,
        extendLeft: false,
        extendRight: false,
        text: drawing.text,
        textColor: '#2962ff',
        textFontSize: 14,
        textBold: false,
        textItalic: false,
        textAlign: 'center',
        textVAlign: 'inside',
        visibility: vis,
        locked: drawing.locked,
        visible: true,
        zIndex: drawing.zIndex,
        createdAt: drawing.createdAt,
        updatedAt: now,
      };
      return base;
    }
    case 'fib_retracement':
    case 'fib_extension': {
      const levels = (
        drawing.type === 'fib_extension'
          ? DEFAULT_FIB_EXTENSION_LEVELS
          : DEFAULT_FIB_LEVELS
      ).map((l) => ({ ...l }));
      const base: FibDrawing = {
        id: drawing.id,
        type: drawing.type,
        symbol: drawing.symbol,
        startTime: drawing.startTime,
        startPrice: drawing.startPrice,
        endTime: drawing.endTime,
        endPrice: drawing.endPrice,
        extTime: drawing.extTime,
        extPrice: drawing.extPrice,
        color: '#2962ff',
        lineWidth: 1.25,
        lineStyle: 'solid',
        levels,
        useOneColor: false,
        extendLeft: false,
        extendRight: false,
        reverse: false,
        useLogScale: false,
        showPrices: true,
        showLevels: true,
        levelLabelFormat: 'values',
        labelsHorzAlign: 'left',
        labelsVertAlign: 'middle',
        fontSize: 11,
        showText: false,
        text: drawing.text,
        textColor: '#2962ff',
        textAlign: 'center',
        textVAlign: 'top',
        backgroundOpacity: drawing.type === 'fib_extension' ? 0.1 : 0.12,
        trendLineVisible: true,
        trendLineColor: '#787b86',
        trendLineStyle: 'dashed',
        trendLineWidth: 1,
        visibility: vis,
        locked: drawing.locked,
        visible: true,
        zIndex: drawing.zIndex,
        createdAt: drawing.createdAt,
        updatedAt: now,
      };
      return base;
    }
    case 'trendline':
    case 'ray':
    case 'hray': {
      const base: TrendLineDrawing = {
        id: drawing.id,
        type: drawing.type,
        symbol: drawing.symbol,
        startTime: drawing.startTime,
        endTime: drawing.endTime,
        startPrice: drawing.startPrice,
        endPrice: drawing.endPrice,
        color: '#2962ff',
        lineWidth: 1.75,
        lineStyle: 'solid',
        extendLeft: false,
        extendRight: drawing.type === 'ray' || drawing.type === 'hray',
        showPriceRange: false,
        showPercentChange: false,
        showAngle: false,
        showBarsCount: false,
        text: drawing.text,
        textColor: '#2962ff',
        fontSize: 12,
        bold: false,
        italic: false,
        textAlign: 'center',
        textVAlign: 'top',
        visibility: vis,
        locked: drawing.locked,
        visible: true,
        zIndex: drawing.zIndex,
        createdAt: drawing.createdAt,
        updatedAt: now,
      };
      return base;
    }
    case 'hline': {
      const base: HorizontalLineDrawing = {
        id: drawing.id,
        type: 'hline',
        symbol: drawing.symbol,
        price: drawing.price,
        color: '#2962ff',
        lineWidth: 1.5,
        lineStyle: 'solid',
        showPriceLabel: true,
        text: drawing.text,
        textColor: '#2962ff',
        fontSize: 12,
        visibility: vis,
        locked: drawing.locked,
        visible: true,
        zIndex: drawing.zIndex,
        createdAt: drawing.createdAt,
        updatedAt: now,
      };
      return base;
    }
    case 'vline': {
      const base: VerticalLineDrawing = {
        id: drawing.id,
        type: 'vline',
        symbol: drawing.symbol,
        time: drawing.time,
        color: '#f59e0b',
        lineWidth: 1.5,
        lineStyle: 'solid',
        showTimeLabel: true,
        text: drawing.text,
        textColor: '#f59e0b',
        fontSize: 12,
        visibility: vis,
        locked: drawing.locked,
        visible: true,
        zIndex: drawing.zIndex,
        createdAt: drawing.createdAt,
        updatedAt: now,
      };
      return base;
    }
    case 'brush':
      return {
        ...drawing,
        color: '#2962ff',
        lineWidth: 2,
        lineStyle: 'solid',
        fillColor: undefined,
        smooth: true,
        visibility: vis,
        visible: true,
        updatedAt: now,
      };
    case 'text': {
      const base: TextDrawing = {
        id: drawing.id,
        type: 'text',
        symbol: drawing.symbol,
        time: drawing.time,
        price: drawing.price,
        text: drawing.text,
        color: theme === 'light' ? '#131722' : '#d1d4dc',
        fontSize: 14,
        bold: false,
        italic: false,
        backgroundColor: theme === 'light' ? '#ffffff' : '#1e222d',
        showBackground: false,
        borderColor: theme === 'light' ? '#d1d4dc' : '#363a45',
        showBorder: false,
        textAlign: 'left',
        visibility: vis,
        locked: drawing.locked,
        visible: true,
        zIndex: drawing.zIndex,
        createdAt: drawing.createdAt,
        updatedAt: now,
      };
      return base;
    }
  }
}

function getStepSeconds(timeframe?: Timeframe, bars?: readonly CandleBar[]): number {
  if (timeframe && TIMEFRAME_SECONDS[timeframe]) {
    return TIMEFRAME_SECONDS[timeframe];
  }
  if (bars && bars.length >= 2) {
    const diff = bars[bars.length - 1].time - bars[bars.length - 2].time;
    if (diff > 0) return diff;
  }
  return 60;
}

function timestampToBarIndex(
  time: number,
  bars?: readonly CandleBar[],
  timeframe?: Timeframe
): number {
  const step = getStepSeconds(timeframe, bars);
  if (!bars || bars.length === 0) {
    return Math.round(time / step);
  }
  if (time <= bars[0].time) {
    return Math.round((time - bars[0].time) / step);
  }
  const lastIdx = bars.length - 1;
  if (time >= bars[lastIdx].time) {
    return lastIdx + Math.round((time - bars[lastIdx].time) / step);
  }

  let lo = 0;
  let hi = lastIdx;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const midTime = bars[mid].time;
    if (midTime === time) return mid;
    if (midTime < time) lo = mid + 1;
    else hi = mid - 1;
  }
  if (lo >= bars.length) return lastIdx;
  if (hi < 0) return 0;
  return Math.abs(bars[lo].time - time) < Math.abs(time - bars[hi].time) ? lo : hi;
}

function barIndexToTimestamp(
  index: number,
  bars?: readonly CandleBar[],
  timeframe?: Timeframe
): number {
  const idx = Math.round(index);
  const step = getStepSeconds(timeframe, bars);
  if (!bars || bars.length === 0) {
    return idx * step;
  }
  if (idx < 0) {
    return bars[0].time + idx * step;
  }
  const lastIdx = bars.length - 1;
  if (idx > lastIdx) {
    return bars[lastIdx].time + (idx - lastIdx) * step;
  }
  return bars[idx].time;
}

function formatUtcTimestampHint(ts: number): string {
  try {
    const d = new Date(ts * 1000);
    if (!Number.isFinite(d.getTime())) return '';
    return d.toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
  } catch {
    return '';
  }
}

function ColorInput({
  value,
  ariaLabel,
  onChange,
  alpha,
  onAlphaChange,
  showOpacity = true,
  maxOpacity = 1,
  opacityLabel,
  disabled = false,
}: {
  value: string;
  ariaLabel: string;
  onChange: (color: string, nextAlpha: number) => void;
  alpha?: number;
  onAlphaChange?: (nextAlpha: number) => void;
  showOpacity?: boolean;
  maxOpacity?: number;
  opacityLabel?: string;
  disabled?: boolean;
}) {
  return (
    <TradingViewColorPicker
      value={value}
      alpha={alpha}
      onAlphaChange={onAlphaChange}
      showOpacity={showOpacity}
      maxOpacity={maxOpacity}
      opacityLabel={opacityLabel}
      disabled={disabled}
      ariaLabel={ariaLabel}
      onChange={onChange}
    />
  );
}

function NumericInput({
  value,
  ariaLabel,
  step = 'any',
  integer = false,
  onCommitValue,
  className,
}: {
  value: number;
  ariaLabel: string;
  step?: string;
  integer?: boolean;
  onCommitValue: (num: number) => void;
  className?: string;
}) {
  const [text, setText] = useState<string>(() =>
    Number.isFinite(value) ? String(value) : '0'
  );
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused && Number.isFinite(value)) {
      setText(String(value));
    }
  }, [value, focused]);

  return (
    <input
      type="number"
      step={step}
      aria-label={ariaLabel}
      value={text}
      onFocus={() => setFocused(true)}
      onBlur={() => {
        setFocused(false);
        const parsed = Number(text);
        if (text.trim() !== '' && Number.isFinite(parsed)) {
          const finalVal = integer ? Math.round(parsed) : parsed;
          onCommitValue(finalVal);
          setText(String(finalVal));
        } else {
          setText(Number.isFinite(value) ? String(value) : '0');
        }
      }}
      onChange={(e) => {
        const raw = e.target.value;
        setText(raw);
        if (raw.trim() === '' || raw === '-' || raw.endsWith('.')) return;
        const parsed = Number(raw);
        if (Number.isFinite(parsed)) {
          onCommitValue(integer ? Math.round(parsed) : parsed);
        }
      }}
      className={
        className ??
        'w-full rounded border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2.5 py-1 text-xs tabular-nums text-[var(--tv-text)] outline-none focus:border-[var(--tv-accent)]'
      }
    />
  );
}

function DualRangeSlider({
  label,
  minBound,
  maxBound,
  minVal,
  maxVal,
  disabled,
  onChange,
}: {
  label: string;
  minBound: number;
  maxBound: number;
  minVal: number;
  maxVal: number;
  disabled: boolean;
  onChange: (nextMin: number, nextMax: number) => void;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const span = Math.max(1, maxBound - minBound);
  const clampedMin = Math.max(minBound, Math.min(maxVal, minVal));
  const clampedMax = Math.min(maxBound, Math.max(clampedMin, maxVal));
  const leftPct = ((clampedMin - minBound) / span) * 100;
  const rightPct = ((clampedMax - minBound) / span) * 100;

  const valueFromClientX = (clientX: number): number => {
    const track = trackRef.current;
    if (!track) return clampedMin;
    const rect = track.getBoundingClientRect();
    if (rect.width <= 0) return clampedMin;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return Math.round(minBound + ratio * span);
  };

  const startThumbDrag = (thumb: 'min' | 'max', startX: number) => {
    if (disabled) return;
    const updateAt = (clientX: number) => {
      const next = valueFromClientX(clientX);
      if (thumb === 'min') {
        onChange(Math.max(minBound, Math.min(clampedMax, next)), clampedMax);
      } else {
        onChange(clampedMin, Math.min(maxBound, Math.max(clampedMin, next)));
      }
    };
    updateAt(startX);

    const onMove = (ev: PointerEvent) => {
      updateAt(ev.clientX);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  return (
    <div
      ref={trackRef}
      onPointerDown={(e) => {
        if (disabled) return;
        e.preventDefault();
        const clickVal = valueFromClientX(e.clientX);
        const distMin = Math.abs(clickVal - clampedMin);
        const distMax = Math.abs(clickVal - clampedMax);
        const targetThumb =
          distMin < distMax
            ? 'min'
            : distMax < distMin
              ? 'max'
              : clickVal < clampedMin
                ? 'min'
                : 'max';
        startThumbDrag(targetThumb, e.clientX);
      }}
      className={`relative flex h-6 flex-1 touch-none items-center select-none ${
        disabled ? 'cursor-not-allowed opacity-40' : 'cursor-pointer'
      }`}
    >
      <div className="h-1 w-full rounded-full bg-[var(--tv-border)]" />
      <div
        className="absolute h-1 rounded-full bg-[var(--tv-accent)]"
        style={{
          left: `${leftPct}%`,
          width: `${Math.max(0, rightPct - leftPct)}%`,
        }}
      />
      <button
        type="button"
        disabled={disabled}
        aria-label={`${label} minimum değer`}
        onPointerDown={(e) => {
          e.stopPropagation();
          startThumbDrag('min', e.clientX);
        }}
        style={{ left: `${leftPct}%` }}
        className="absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[var(--tv-accent)] bg-white shadow transition-transform hover:scale-110 focus:outline-none"
      />
      <button
        type="button"
        disabled={disabled}
        aria-label={`${label} maksimum değer`}
        onPointerDown={(e) => {
          e.stopPropagation();
          startThumbDrag('max', e.clientX);
        }}
        style={{ left: `${rightPct}%` }}
        className="absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[var(--tv-accent)] bg-white shadow transition-transform hover:scale-110 focus:outline-none"
      />
    </div>
  );
}

function SettingRow({
  label,
  children,
}: {
  label: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="grid grid-cols-[136px_1fr] items-center gap-3 py-1.5">
      <div className="min-w-0 text-xs text-[var(--tv-text)]">{label}</div>
      <div className="flex min-w-0 items-center justify-start gap-2">{children}</div>
    </div>
  );
}

export function FibPropertiesPopover({
  open,
  drawing,
  anchorPoint = null,
  theme = 'dark',
  timeframe,
  bars,
  onUpdate,
  onCommit,
  onDelete,
  onDuplicate,
  onClose,
}: FibPropertiesPopoverProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const templateMenuRef = useRef<HTMLDivElement>(null);
  const openingSnapshotRef = useRef<ChartDrawing | null>(null);
  const wasOpenIdRef = useRef<string | null>(null);
  const lastNonZeroFibBgRef = useRef<number>(0.12);

  const [draft, setDraft] = useState<ChartDrawing | null>(() =>
    drawing ? cloneDrawing(drawing) : null
  );
  const [activeTab, setActiveTab] = useState<DrawingPropertiesTab>(() =>
    drawing ? getTabsForDrawing(drawing.type)[0].id : 'style'
  );
  const [newFibRatio, setNewFibRatio] = useState('');
  const [coords, setCoords] = useState<{ left: number; top: number } | null>(null);
  // [2026-11-28] Başlıktan tutup sürükle.
  const dialogDrag = useDialogDrag(dialogRef);

  const [templateMenuOpen, setTemplateMenuOpen] = useState(false);
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [templateName, setTemplateName] = useState('');
  const [allTemplates, setAllTemplates] = useState<DrawingTemplateEntry[]>(() =>
    loadDrawingTemplates()
  );

  // Capture initial drawing snapshot when opening or switching drawing id
  useEffect(() => {
    const activeKey = open && drawing ? drawing.id : null;
    if (activeKey && activeKey !== wasOpenIdRef.current && drawing) {
      const cloned = cloneDrawing(drawing);
      openingSnapshotRef.current = cloned;
      setDraft(cloneDrawing(cloned));
      setActiveTab(getTabsForDrawing(drawing.type)[0].id);
      dialogDrag.reset();
      setNewFibRatio('');
      setTemplateMenuOpen(false);
      setSavingTemplate(false);
      setTemplateName('');
      setAllTemplates(loadDrawingTemplates());
      if (
        (drawing.type === 'fib_retracement' || drawing.type === 'fib_extension') &&
        (drawing.backgroundOpacity ?? 0.12) > 0
      ) {
        lastNonZeroFibBgRef.current = drawing.backgroundOpacity ?? 0.12;
      }
    } else if (!open) {
      openingSnapshotRef.current = null;
      setDraft(null);
      setTemplateMenuOpen(false);
      setSavingTemplate(false);
    }
    wasOpenIdRef.current = activeKey;
  }, [open, drawing]);

  // Close template menu when clicking outside
  useEffect(() => {
    if (!templateMenuOpen) return;
    const handleOutside = (e: PointerEvent) => {
      if (templateMenuRef.current && !templateMenuRef.current.contains(e.target as Node)) {
        setTemplateMenuOpen(false);
        setSavingTemplate(false);
      }
    };
    document.addEventListener('pointerdown', handleOutside, { capture: true });
    return () =>
      document.removeEventListener('pointerdown', handleOutside, { capture: true });
  }, [templateMenuOpen]);

  // Viewport clamping when positioned near anchorPoint
  useLayoutEffect(() => {
    if (!open || !anchorPoint) {
      setCoords(null);
      return;
    }
    const el = dialogRef.current;
    if (!el) return;
    const margin = 8;
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let left = anchorPoint.x + 12;
    let top = anchorPoint.y - 24;
    if (left + rect.width > vw - margin) {
      left = anchorPoint.x - rect.width - 12;
    }
    left = Math.max(margin, Math.min(left, Math.max(margin, vw - rect.width - margin)));
    top = Math.max(margin, Math.min(top, Math.max(margin, vh - rect.height - margin)));

    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
    setCoords({ left, top });
  }, [open, anchorPoint, draft?.type, activeTab]);

  const handleCancel = () => {
    if (openingSnapshotRef.current) {
      onUpdate(openingSnapshotRef.current);
    }
    setTemplateMenuOpen(false);
    onClose();
  };

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (document.querySelector('[data-tv-color-picker="true"]')) return;
      e.preventDefault();
      e.stopPropagation();
      if (templateMenuOpen) {
        setTemplateMenuOpen(false);
        setSavingTemplate(false);
      } else {
        handleCancel();
      }
    };
    document.addEventListener('keydown', handleKeyDown, { capture: true });
    return () => document.removeEventListener('keydown', handleKeyDown, { capture: true });
  });

  const typeTemplates = useMemo(
    () => (draft ? allTemplates.filter((t) => t.type === draft.type) : []),
    [allTemplates, draft]
  );

  if (!open || !draft || typeof document === 'undefined') {
    return null;
  }

  const tabs = getTabsForDrawing(draft.type);
  const resolvedActiveTab = tabs.some((t) => t.id === activeTab) ? activeTab : tabs[0].id;

  const applyDraftUpdate = (updater: (prev: ChartDrawing) => ChartDrawing) => {
    setDraft((prev) => {
      if (!prev) return prev;
      const next = {
        ...updater(prev),
        updatedAt: Date.now(),
      };
      onUpdate(next);
      return next;
    });
  };

  const handleConfirm = () => {
    if (openingSnapshotRef.current) {
      onCommit?.(draft, openingSnapshotRef.current);
    }
    onClose();
  };

  const handleApplyDefaults = () => {
    applyDraftUpdate((prev) => applyDrawingToolDefaults(resetDrawingToStyleDefaults(prev, theme)));
    setTemplateMenuOpen(false);
    setSavingTemplate(false);
  };

  // [TOOL-DEFAULTS | 2026-11-30] Penceredeki o anki stil, aracın bundan sonraki varsayılanı olur.
  const handleSaveAsToolDefault = () => {
    saveDrawingToolDefault(draft.type, extractDrawingTemplatePayload(draft));
    setTemplateMenuOpen(false);
    setSavingTemplate(false);
  };

  const handleFactoryReset = () => {
    clearDrawingToolDefault(draft.type);
    applyDraftUpdate((prev) => resetDrawingToStyleDefaults(prev, theme));
    setTemplateMenuOpen(false);
    setSavingTemplate(false);
  };

  const handleSaveTemplate = () => {
    const trimmed = templateName.trim().slice(0, 48);
    if (!trimmed) return;
    const now = Date.now();
    const payload = extractDrawingTemplatePayload(draft);
    const currentAll = loadDrawingTemplates();
    const idx = currentAll.findIndex(
      (t) => t.type === draft.type && t.name.toLowerCase() === trimmed.toLowerCase()
    );
    const nextList = [...currentAll];
    if (idx >= 0) {
      nextList[idx] = {
        ...nextList[idx],
        name: trimmed,
        payload,
        updatedAt: now,
      };
    } else {
      nextList.unshift({
        id: `dtpl_${now}_${Math.random().toString(36).slice(2, 7)}`,
        name: trimmed,
        type: draft.type,
        payload,
        createdAt: now,
        updatedAt: now,
      });
    }
    saveDrawingTemplates(nextList);
    setAllTemplates(nextList);
    // [TOOL-DEFAULTS | 2026-11-30] Son seçilen/kaydedilen şablon yeni çizimlerde de kalır.
    saveDrawingToolDefault(draft.type, payload);
    setTemplateName('');
    setSavingTemplate(false);
    setTemplateMenuOpen(false);
  };

  const handleApplyTemplate = (tpl: DrawingTemplateEntry) => {
    applyDraftUpdate((prev) => applyDrawingTemplatePayload(prev, tpl.payload));
    saveDrawingToolDefault(draft.type, tpl.payload);
    setTemplateMenuOpen(false);
  };

  const handleDeleteTemplate = (tplId: string) => {
    const nextList = loadDrawingTemplates().filter((t) => t.id !== tplId);
    saveDrawingTemplates(nextList);
    setAllTemplates(nextList);
  };

  const selectClass =
    'h-7 rounded border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2 text-xs text-[var(--tv-text)] outline-none focus:border-[var(--tv-accent)]';
  const checkboxClass =
    'flex cursor-pointer items-center gap-2 text-xs text-[var(--tv-text)] select-none';

  const isFib = draft.type === 'fib_retracement' || draft.type === 'fib_extension';
  const isTrend =
    draft.type === 'trendline' || draft.type === 'ray' || draft.type === 'hray';
  const isRect = draft.type === 'rectangle';
  const isText = draft.type === 'text';
  const isBrush = draft.type === 'brush';

  const updateFib = (updater: (prev: FibDrawing) => FibDrawing) => {
    applyDraftUpdate((prev) =>
      prev.type === 'fib_retracement' || prev.type === 'fib_extension'
        ? updater(prev)
        : prev
    );
  };

  const handleAddFibLevel = () => {
    const num = Number(newFibRatio);
    if (!newFibRatio.trim() || !Number.isFinite(num)) return;
    updateFib((prev) => {
      if (prev.levels.length >= MAX_FIB_LEVELS) return prev;
      return {
        ...prev,
        levels: [
          ...prev.levels,
          { ratio: num, color: prev.color || '#2962ff', visible: true },
        ].sort((a, b) => a.ratio - b.ratio),
      };
    });
    setNewFibRatio('');
  };

  const rectFillParsed = isRect
    ? parseCssColor(draft.fillColor ?? 'rgba(41, 98, 255, 0.14)', '#2962ff')
    : null;

  const textBgDefault = theme === 'light' ? '#ffffff' : '#1e222d';
  const textBorderDefault = theme === 'light' ? '#d1d4dc' : '#363a45';

  const extendModeValue = (extendLeft?: boolean, extendRight?: boolean): string => {
    if (extendLeft && extendRight) return 'both';
    if (extendLeft) return 'left';
    if (extendRight) return 'right';
    return 'none';
  };

  const visibility = cloneVisibility(draft.visibility);

  const updateVisibilityRange = (
    key: 'seconds' | 'minutes' | 'hours' | 'days' | 'weeks' | 'months',
    patch: Partial<DrawingTimeframeRange>
  ) => {
    applyDraftUpdate((prev) => {
      const cur = cloneVisibility(prev.visibility);
      return {
        ...prev,
        visibility: {
          ...cur,
          [key]: {
            ...cur[key],
            ...patch,
          },
        },
      };
    });
  };

  const renderStyleTab = () => {
    // [POSITION-SETTINGS | 2026-11-30] Burak: pozisyon ayar penceresi boştu. Giriş çizgisi + hedef/stop bölge renkleri.
    if (draft.type === 'long_position' || draft.type === 'short_position') {
      const profit = draft.profitColor ?? 'rgba(8, 153, 129, 0.2)';
      const loss = draft.lossColor ?? 'rgba(242, 54, 69, 0.2)';
      const updatePos = (patch: Partial<PositionDrawing>) =>
        applyDraftUpdate((prev) =>
          prev.type === 'long_position' || prev.type === 'short_position'
            ? { ...prev, ...patch }
            : prev
        );
      return (
        <div className="space-y-2">
          <SettingRow label="Giriş çizgisi">
            <ColorInput
              value={draft.color}
              ariaLabel="Giriş çizgisi rengi"
              onChange={(hex) => updatePos({ color: hex })}
            />
            <select
              aria-label="Giriş çizgisi kalınlığı"
              value={draft.lineWidth ?? 1}
              onChange={(e) => updatePos({ lineWidth: Number(e.target.value) })}
              className={selectClass}
            >
              <option value={1}>1px</option>
              <option value={1.5}>1.5px</option>
              <option value={2}>2px</option>
              <option value={3}>3px</option>
              <option value={4}>4px</option>
            </select>
            <select
              aria-label="Giriş çizgisi stili"
              value={draft.lineStyle ?? 'solid'}
              onChange={(e) => updatePos({ lineStyle: e.target.value as DrawingLineStyle })}
              className={selectClass}
            >
              {LINE_STYLE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </SettingRow>
          <SettingRow label="Hedef bölgesi">
            <ColorInput
              value={profit}
              ariaLabel="Hedef bölgesi rengi"
              opacityLabel="Hedef bölgesi opaklığı"
              maxOpacity={0.85}
              onChange={(nextColor) => updatePos({ profitColor: nextColor })}
            />
            <span className="text-[11px] tabular-nums text-[var(--tv-text-muted)]">
              {Math.round(parseCssColor(profit, '#089981').alpha * 100)}%
            </span>
          </SettingRow>
          <SettingRow label="Stop bölgesi">
            <ColorInput
              value={loss}
              ariaLabel="Stop bölgesi rengi"
              opacityLabel="Stop bölgesi opaklığı"
              maxOpacity={0.85}
              onChange={(nextColor) => updatePos({ lossColor: nextColor })}
            />
            <span className="text-[11px] tabular-nums text-[var(--tv-text-muted)]">
              {Math.round(parseCssColor(loss, '#f23645').alpha * 100)}%
            </span>
          </SettingRow>
        </div>
      );
    }

    if (isRect && rectFillParsed) {
      return (
        <div className="space-y-1.5">
          <SettingRow label="Uzat">
            <select
              aria-label="Dikdörtgen uzatma yönü"
              value={extendModeValue(draft.extendLeft, draft.extendRight)}
              onChange={(e) => {
                const v = e.target.value;
                applyDraftUpdate((prev) =>
                  prev.type === 'rectangle'
                    ? {
                        ...prev,
                        extendLeft: v === 'left' || v === 'both',
                        extendRight: v === 'right' || v === 'both',
                      }
                    : prev
                );
              }}
              className={`${selectClass} w-44`}
            >
              <option value="none">Uzatma</option>
              <option value="left">Sola uzat</option>
              <option value="right">Sağa uzat</option>
              <option value="both">Her iki yöne</option>
            </select>
          </SettingRow>

          <SettingRow
            label={
              <label className={checkboxClass}>
                <input
                  type="checkbox"
                  checked={draft.borderVisible !== false}
                  onChange={(e) =>
                    applyDraftUpdate((prev) =>
                      prev.type === 'rectangle'
                        ? { ...prev, borderVisible: e.target.checked }
                        : prev
                    )
                  }
                  className="h-3.5 w-3.5 accent-[var(--tv-accent)]"
                />
                <span>Kenarlık</span>
              </label>
            }
          >
            <ColorInput
              value={draft.color}
              disabled={draft.borderVisible === false}
              ariaLabel="Kenarlık rengi"
              onChange={(hex) =>
                applyDraftUpdate((prev) => ({ ...prev, color: hex }))
              }
            />
            <select
              aria-label="Kenarlık kalınlığı"
              disabled={draft.borderVisible === false}
              value={draft.lineWidth ?? 1.5}
              onChange={(e) =>
                applyDraftUpdate((prev) => ({
                  ...prev,
                  lineWidth: Number(e.target.value),
                }))
              }
              className={selectClass}
            >
              <option value={1}>1px</option>
              <option value={1.5}>1.5px</option>
              <option value={2}>2px</option>
              <option value={3}>3px</option>
              <option value={4}>4px</option>
            </select>
            <select
              aria-label="Kenarlık çizgi stili"
              disabled={draft.borderVisible === false}
              value={draft.lineStyle ?? 'solid'}
              onChange={(e) =>
                applyDraftUpdate((prev) => ({
                  ...prev,
                  lineStyle: e.target.value as DrawingLineStyle,
                }))
              }
              className={selectClass}
            >
              {LINE_STYLE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </SettingRow>

          <SettingRow
            label={
              <label className={checkboxClass}>
                <input
                  type="checkbox"
                  checked={Boolean(draft.middleLineVisible)}
                  onChange={(e) =>
                    applyDraftUpdate((prev) =>
                      prev.type === 'rectangle'
                        ? { ...prev, middleLineVisible: e.target.checked }
                        : prev
                    )
                  }
                  className="h-3.5 w-3.5 accent-[var(--tv-accent)]"
                />
                <span>Orta çizgi</span>
              </label>
            }
          >
            <ColorInput
              value={draft.middleLineColor ?? draft.color}
              disabled={!draft.middleLineVisible}
              ariaLabel="Orta çizgi rengi"
              onChange={(hex) =>
                applyDraftUpdate((prev) =>
                  prev.type === 'rectangle'
                    ? { ...prev, middleLineColor: hex }
                    : prev
                )
              }
            />
            <select
              aria-label="Orta çizgi kalınlığı"
              disabled={!draft.middleLineVisible}
              value={draft.middleLineWidth ?? 1}
              onChange={(e) =>
                applyDraftUpdate((prev) =>
                  prev.type === 'rectangle'
                    ? { ...prev, middleLineWidth: Number(e.target.value) }
                    : prev
                )
              }
              className={selectClass}
            >
              <option value={1}>1px</option>
              <option value={1.5}>1.5px</option>
              <option value={2}>2px</option>
              <option value={3}>3px</option>
            </select>
            <select
              aria-label="Orta çizgi stili"
              disabled={!draft.middleLineVisible}
              value={draft.middleLineStyle ?? 'dashed'}
              onChange={(e) =>
                applyDraftUpdate((prev) =>
                  prev.type === 'rectangle'
                    ? {
                        ...prev,
                        middleLineStyle: e.target.value as DrawingLineStyle,
                      }
                    : prev
                )
              }
              className={selectClass}
            >
              {LINE_STYLE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </SettingRow>

          <SettingRow
            label={
              <label className={checkboxClass}>
                <input
                  type="checkbox"
                  checked={draft.backgroundVisible !== false}
                  onChange={(e) =>
                    applyDraftUpdate((prev) =>
                      prev.type === 'rectangle'
                        ? { ...prev, backgroundVisible: e.target.checked }
                        : prev
                    )
                  }
                  className="h-3.5 w-3.5 accent-[var(--tv-accent)]"
                />
                <span>Arka plan</span>
              </label>
            }
          >
            <ColorInput
              value={draft.fillColor ?? 'rgba(41, 98, 255, 0.14)'}
              disabled={draft.backgroundVisible === false}
              ariaLabel="Dikdörtgen arka plan rengi"
              opacityLabel="Arka plan opaklığı"
              maxOpacity={0.85}
              onChange={(nextColor, nextAlpha) =>
                applyDraftUpdate((prev) =>
                  prev.type === 'rectangle'
                    ? {
                        ...prev,
                        backgroundVisible: nextAlpha > 0 ? true : prev.backgroundVisible,
                        fillColor: nextColor,
                      }
                    : prev
                )
              }
            />
            <span className="text-[11px] tabular-nums text-[var(--tv-text-muted)]">
              {Math.round(rectFillParsed.alpha * 100)}%
            </span>
          </SettingRow>
        </div>
      );
    }

    if (isFib) {
      const bgOpacity = draft.backgroundOpacity ?? 0.12;
      const bgEnabled = bgOpacity > 0;
      return (
        <div className="space-y-1.5">
          {/* Trend çizgisi */}
          <SettingRow
            label={
              <label className={checkboxClass}>
                <input
                  type="checkbox"
                  checked={draft.trendLineVisible !== false}
                  onChange={(e) =>
                    updateFib((prev) => ({
                      ...prev,
                      trendLineVisible: e.target.checked,
                    }))
                  }
                  className="h-3.5 w-3.5 accent-[var(--tv-accent)]"
                />
                <span>Trend çizgisi</span>
              </label>
            }
          >
            <ColorInput
              value={draft.trendLineColor ?? '#787b86'}
              disabled={draft.trendLineVisible === false}
              ariaLabel="Trend çizgisi rengi"
              onChange={(hex) =>
                updateFib((prev) => ({ ...prev, trendLineColor: hex }))
              }
            />
            <select
              aria-label="Trend çizgisi stili"
              disabled={draft.trendLineVisible === false}
              value={draft.trendLineStyle ?? 'dashed'}
              onChange={(e) =>
                updateFib((prev) => ({
                  ...prev,
                  trendLineStyle: e.target.value as DrawingLineStyle,
                }))
              }
              className={selectClass}
            >
              {LINE_STYLE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </SettingRow>

          {/* Seviye çizgileri */}
          <SettingRow label="Seviye çizgileri">
            <select
              aria-label="Seviye çizgileri stili"
              value={draft.lineStyle ?? 'solid'}
              onChange={(e) =>
                updateFib((prev) => ({
                  ...prev,
                  lineStyle: e.target.value as DrawingLineStyle,
                }))
              }
              className={selectClass}
            >
              {LINE_STYLE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            <select
              aria-label="Seviye çizgileri kalınlığı"
              value={draft.lineWidth ?? 1.25}
              onChange={(e) =>
                updateFib((prev) => ({
                  ...prev,
                  lineWidth: Number(e.target.value),
                }))
              }
              className={selectClass}
            >
              <option value={1}>1px</option>
              <option value={1.25}>1.25px</option>
              <option value={1.5}>1.5px</option>
              <option value={2}>2px</option>
              <option value={3}>3px</option>
              <option value={4}>4px</option>
            </select>
          </SettingRow>

          {/* Uzat */}
          <SettingRow label="Uzat">
            <select
              aria-label="Fibonacci uzatma"
              value={extendModeValue(draft.extendLeft, draft.extendRight)}
              onChange={(e) => {
                const v = e.target.value;
                updateFib((prev) => ({
                  ...prev,
                  extendLeft: v === 'left' || v === 'both',
                  extendRight: v === 'right' || v === 'both',
                }));
              }}
              className={`${selectClass} w-44`}
            >
              <option value="none">Uzatma</option>
              <option value="right">Çizgileri sağa uzat</option>
              <option value="left">Çizgileri sola uzat</option>
              <option value="both">Her iki yöne uzat</option>
            </select>
          </SettingRow>

          {/* 2-column Fibonacci Levels Grid */}
          <div className="my-1.5 border-y border-[var(--tv-border)] py-2.5">
            <div className="grid max-h-52 grid-cols-2 gap-x-3 gap-y-1.5 overflow-y-auto overscroll-contain pr-1">
              {draft.levels.map((lvl, idx) => (
                <div
                  key={idx}
                  className="flex items-center justify-between gap-1.5 rounded border border-[var(--tv-border)]/80 bg-[var(--tv-bg)]/60 px-2 py-1"
                >
                  <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={lvl.visible}
                      onChange={(e) =>
                        updateFib((prev) => ({
                          ...prev,
                          levels: prev.levels.map((item, itemIdx) =>
                            itemIdx === idx
                              ? { ...item, visible: e.target.checked }
                              : item
                          ),
                        }))
                      }
                      className="h-3.5 w-3.5 shrink-0 accent-[var(--tv-accent)]"
                    />
                    <input
                      type="number"
                      step="0.001"
                      aria-label={`Seviye ${idx + 1} oranı`}
                      value={lvl.ratio}
                      onChange={(e) => {
                        const num = Number(e.target.value);
                        if (!Number.isFinite(num)) return;
                        updateFib((prev) => ({
                          ...prev,
                          levels: prev.levels.map((item, itemIdx) =>
                            itemIdx === idx ? { ...item, ratio: num } : item
                          ),
                        }));
                      }}
                      className="w-16 rounded border border-transparent bg-transparent px-1 py-0.5 text-xs tabular-nums text-[var(--tv-text)] outline-none focus:border-[var(--tv-accent)] focus:bg-[var(--tv-bg)]"
                    />
                  </label>
                  <div className="flex items-center gap-1">
                    <ColorInput
                      value={draft.useOneColor ? draft.color : lvl.color}
                      disabled={Boolean(draft.useOneColor)}
                      ariaLabel={`Seviye ${lvl.ratio} rengi`}
                      onChange={(hex) =>
                        updateFib((prev) => ({
                          ...prev,
                          levels: prev.levels.map((item, itemIdx) =>
                            itemIdx === idx ? { ...item, color: hex } : item
                          ),
                        }))
                      }
                    />
                    {draft.levels.length > 2 && (
                      <button
                        type="button"
                        onClick={() =>
                          updateFib((prev) => ({
                            ...prev,
                            levels: prev.levels.filter((_, itemIdx) => itemIdx !== idx),
                          }))
                        }
                        aria-label={`Seviye ${lvl.ratio} sil`}
                        className="flex h-5 w-5 items-center justify-center rounded text-[var(--tv-text-muted)] hover:bg-[#f23645]/15 hover:text-[#f23645]"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {/* Compact level footer: Reset + Add */}
            <div className="mt-2 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  const baseLevels: readonly FibLevelConfig[] =
                    draft.type === 'fib_extension'
                      ? DEFAULT_FIB_EXTENSION_LEVELS
                      : DEFAULT_FIB_LEVELS;
                  updateFib((prev) => ({
                    ...prev,
                    levels: baseLevels.map((l) => ({ ...l })),
                  }));
                }}
                className="inline-flex h-6 shrink-0 items-center gap-1 rounded border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2 text-[11px] text-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)]"
              >
                <RotateCcw className="h-3 w-3" />
                <span>Sıfırla</span>
              </button>

              <div className="flex items-center gap-1">
                <input
                  type="number"
                  step="0.001"
                  value={newFibRatio}
                  onChange={(e) => setNewFibRatio(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddFibLevel();
                    }
                  }}
                  placeholder="Yeni oran (0.886)"
                  className="h-6 w-28 rounded border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2 text-[11px] text-[var(--tv-text)] outline-none focus:border-[var(--tv-accent)]"
                />
                <button
                  type="button"
                  onClick={handleAddFibLevel}
                  disabled={
                    draft.levels.length >= MAX_FIB_LEVELS ||
                    !newFibRatio.trim() ||
                    !Number.isFinite(Number(newFibRatio))
                  }
                  className="inline-flex h-6 items-center gap-1 rounded border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2 text-[11px] font-medium text-[var(--tv-text)] hover:bg-[var(--tv-elevated)] disabled:opacity-40"
                >
                  <Plus className="h-3 w-3" />
                  <span>Ekle</span>
                </button>
              </div>
            </div>
          </div>

          {/* Tek renk kullan */}
          <SettingRow
            label={
              <label className={checkboxClass}>
                <input
                  type="checkbox"
                  checked={Boolean(draft.useOneColor)}
                  onChange={(e) =>
                    updateFib((prev) => ({ ...prev, useOneColor: e.target.checked }))
                  }
                  className="h-3.5 w-3.5 accent-[var(--tv-accent)]"
                />
                <span>Tek renk kullan</span>
              </label>
            }
          >
            <ColorInput
              value={draft.color}
              disabled={!draft.useOneColor}
              ariaLabel="Fibonacci tek renk"
              onChange={(hex) => updateFib((prev) => ({ ...prev, color: hex }))}
            />
          </SettingRow>

          {/* Arka plan */}
          <SettingRow
            label={
              <label className={checkboxClass}>
                <input
                  type="checkbox"
                  checked={bgEnabled}
                  onChange={(e) => {
                    if (e.target.checked) {
                      const restore =
                        lastNonZeroFibBgRef.current > 0
                          ? lastNonZeroFibBgRef.current
                          : 0.12;
                      updateFib((prev) => ({ ...prev, backgroundOpacity: restore }));
                    } else {
                      if (bgOpacity > 0) {
                        lastNonZeroFibBgRef.current = bgOpacity;
                      }
                      updateFib((prev) => ({ ...prev, backgroundOpacity: 0 }));
                    }
                  }}
                  className="h-3.5 w-3.5 accent-[var(--tv-accent)]"
                />
                <span>Arka plan</span>
              </label>
            }
          >
            <input
              type="range"
              aria-label="Fibonacci arka plan opaklığı"
              min={0}
              max={60}
              value={Math.round(bgOpacity * 100)}
              onWheel={(e) => {
                e.preventDefault();
                const delta = e.deltaY < 0 ? 5 : -5;
                const nextPct = Math.max(0, Math.min(60, Math.round(bgOpacity * 100) + delta));
                const nextOpacity = nextPct / 100;
                if (nextOpacity > 0) {
                  lastNonZeroFibBgRef.current = nextOpacity;
                }
                updateFib((prev) => ({ ...prev, backgroundOpacity: nextOpacity }));
              }}
              onChange={(e) => {
                const nextOpacity = Number(e.target.value) / 100;
                if (nextOpacity > 0) {
                  lastNonZeroFibBgRef.current = nextOpacity;
                }
                updateFib((prev) => ({ ...prev, backgroundOpacity: nextOpacity }));
              }}
              className="w-32 cursor-pointer accent-[var(--tv-accent)]"
            />
            <span className="w-8 text-right text-[11px] tabular-nums text-[var(--tv-text-muted)]">
              {Math.round(bgOpacity * 100)}%
            </span>
          </SettingRow>

          {/* Ters çevir */}
          <div className="py-1">
            <label className={checkboxClass}>
              <input
                type="checkbox"
                checked={Boolean(draft.reverse)}
                onChange={(e) =>
                  updateFib((prev) => ({ ...prev, reverse: e.target.checked }))
                }
                className="h-3.5 w-3.5 accent-[var(--tv-accent)]"
              />
              <span>Ters çevir</span>
            </label>
          </div>

          {/* Fiyatlar */}
          <div className="py-1">
            <label className={checkboxClass}>
              <input
                type="checkbox"
                checked={draft.showPrices !== false}
                onChange={(e) =>
                  updateFib((prev) => ({ ...prev, showPrices: e.target.checked }))
                }
                className="h-3.5 w-3.5 accent-[var(--tv-accent)]"
              />
              <span>Fiyatlar</span>
            </label>
          </div>

          {/* Seviyeler + Format */}
          <SettingRow
            label={
              <label className={checkboxClass}>
                <input
                  type="checkbox"
                  checked={draft.showLevels !== false}
                  onChange={(e) =>
                    updateFib((prev) => ({ ...prev, showLevels: e.target.checked }))
                  }
                  className="h-3.5 w-3.5 accent-[var(--tv-accent)]"
                />
                <span>Seviyeler</span>
              </label>
            }
          >
            <select
              aria-label="Seviye formatı"
              disabled={draft.showLevels === false}
              value={draft.levelLabelFormat ?? 'values'}
              onChange={(e) =>
                updateFib((prev) => ({
                  ...prev,
                  levelLabelFormat: e.target.value as 'values' | 'percent',
                }))
              }
              className={`${selectClass} w-32`}
            >
              <option value="values">Değerler</option>
              <option value="percent">Yüzde</option>
            </select>
          </SettingRow>

          {/* Etiketler */}
          <SettingRow label="Etiketler">
            <select
              aria-label="Etiketler yatay hizalama"
              value={draft.labelsHorzAlign ?? 'left'}
              onChange={(e) =>
                updateFib((prev) => ({
                  ...prev,
                  labelsHorzAlign: e.target.value as 'left' | 'center' | 'right',
                }))
              }
              className={selectClass}
            >
              <option value="left">Sol</option>
              <option value="center">Orta</option>
              <option value="right">Sağ</option>
            </select>
            <select
              aria-label="Etiketler dikey hizalama"
              value={draft.labelsVertAlign ?? 'middle'}
              onChange={(e) =>
                updateFib((prev) => ({
                  ...prev,
                  labelsVertAlign: e.target.value as 'top' | 'middle' | 'bottom',
                }))
              }
              className={selectClass}
            >
              <option value="top">Üst</option>
              <option value="middle">Orta</option>
              <option value="bottom">Alt</option>
            </select>
          </SettingRow>

          {/* Metin */}
          <SettingRow
            label={
              <label className={checkboxClass}>
                <input
                  type="checkbox"
                  checked={Boolean(draft.showText)}
                  onChange={(e) =>
                    updateFib((prev) => ({ ...prev, showText: e.target.checked }))
                  }
                  className="h-3.5 w-3.5 accent-[var(--tv-accent)]"
                />
                <span>Metin</span>
              </label>
            }
          >
            <select
              aria-label="Fibonacci metin yatay hizalama"
              disabled={!draft.showText}
              value={draft.textAlign ?? 'center'}
              onChange={(e) =>
                updateFib((prev) => ({
                  ...prev,
                  textAlign: e.target.value as 'left' | 'center' | 'right',
                }))
              }
              className={selectClass}
            >
              <option value="left">Sol</option>
              <option value="center">Orta</option>
              <option value="right">Sağ</option>
            </select>
            <select
              aria-label="Fibonacci metin dikey hizalama"
              disabled={!draft.showText}
              value={draft.textVAlign ?? 'top'}
              onChange={(e) =>
                updateFib((prev) => ({
                  ...prev,
                  textVAlign: e.target.value as 'top' | 'middle' | 'bottom',
                }))
              }
              className={selectClass}
            >
              <option value="top">Üst</option>
              <option value="middle">Orta</option>
              <option value="bottom">Alt</option>
            </select>
          </SettingRow>

          {draft.showText && (
            <div className="flex items-center gap-2 pl-5">
              <input
                type="text"
                value={draft.text ?? ''}
                onChange={(e) =>
                  updateFib((prev) => ({ ...prev, text: e.target.value }))
                }
                placeholder="Metin ekle"
                className="h-7 min-w-0 flex-1 rounded border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2.5 text-xs text-[var(--tv-text)] outline-none focus:border-[var(--tv-accent)]"
              />
              <ColorInput
                value={draft.textColor ?? draft.color}
                ariaLabel="Fibonacci metin rengi"
                onChange={(hex) =>
                  updateFib((prev) => ({ ...prev, textColor: hex }))
                }
              />
            </div>
          )}

          {/* Yazı boyutu */}
          <SettingRow label="Yazı boyutu">
            <select
              aria-label="Fibonacci yazı boyutu"
              value={draft.fontSize ?? 11}
              onChange={(e) =>
                updateFib((prev) => ({ ...prev, fontSize: Number(e.target.value) }))
              }
              className={`${selectClass} w-20`}
            >
              {FIB_FONT_SIZES.map((sz) => (
                <option key={sz} value={sz}>
                  {sz}
                </option>
              ))}
            </select>
          </SettingRow>

          {/* Log ölçeğine göre Fib seviyeleri */}
          <div className="py-1">
            <label className={checkboxClass}>
              <input
                type="checkbox"
                checked={Boolean(draft.useLogScale)}
                onChange={(e) =>
                  updateFib((prev) => ({ ...prev, useLogScale: e.target.checked }))
                }
                className="h-3.5 w-3.5 accent-[var(--tv-accent)]"
              />
              <span>Log ölçeğine göre Fib seviyeleri</span>
            </label>
          </div>
        </div>
      );
    }

    if (isTrend) {
      return (
        <div className="space-y-2">
          <SettingRow label="Çizgi">
            <ColorInput
              value={draft.color}
              ariaLabel="Çizgi rengi"
              onChange={(hex) =>
                applyDraftUpdate((prev) => ({ ...prev, color: hex }))
              }
            />
            <select
              aria-label="Çizgi kalınlığı"
              value={draft.lineWidth ?? 1.75}
              onChange={(e) =>
                applyDraftUpdate((prev) => ({
                  ...prev,
                  lineWidth: Number(e.target.value),
                }))
              }
              className={selectClass}
            >
              <option value={1}>1px</option>
              <option value={1.5}>1.5px</option>
              <option value={1.75}>1.75px</option>
              <option value={2}>2px</option>
              <option value={3}>3px</option>
              <option value={4}>4px</option>
            </select>
            <select
              aria-label="Çizgi stili"
              value={draft.lineStyle ?? 'solid'}
              onChange={(e) =>
                applyDraftUpdate((prev) => ({
                  ...prev,
                  lineStyle: e.target.value as DrawingLineStyle,
                }))
              }
              className={selectClass}
            >
              {LINE_STYLE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </SettingRow>

          <SettingRow label="Uzat">
            <div className="flex items-center gap-3">
              <label className={checkboxClass}>
                <input
                  type="checkbox"
                  checked={Boolean(draft.extendLeft)}
                  onChange={(e) =>
                    applyDraftUpdate((prev) =>
                      prev.type === 'trendline' ||
                      prev.type === 'ray' ||
                      prev.type === 'hray'
                        ? { ...prev, extendLeft: e.target.checked }
                        : prev
                    )
                  }
                  className="h-3.5 w-3.5 accent-[var(--tv-accent)]"
                />
                <span>Sola uzat</span>
              </label>

              {draft.type === 'trendline' && (
                <label className={checkboxClass}>
                  <input
                    type="checkbox"
                    checked={Boolean(draft.extendRight)}
                    onChange={(e) =>
                      applyDraftUpdate((prev) =>
                        prev.type === 'trendline'
                          ? { ...prev, extendRight: e.target.checked }
                          : prev
                      )
                    }
                    className="h-3.5 w-3.5 accent-[var(--tv-accent)]"
                  />
                  <span>Sağa uzat</span>
                </label>
              )}
            </div>
          </SettingRow>

          {draft.type !== 'hray' && (
            <div className="border-t border-[var(--tv-border)] pt-2">
              <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--tv-text-muted)]">
                İstatistikler
              </div>
              <div className="grid grid-cols-2 gap-x-3 gap-y-1.5">
                <label className={checkboxClass}>
                  <input
                    type="checkbox"
                    checked={Boolean(draft.showPriceRange)}
                    onChange={(e) =>
                      applyDraftUpdate((prev) =>
                        prev.type === 'trendline' || prev.type === 'ray'
                          ? { ...prev, showPriceRange: e.target.checked }
                          : prev
                      )
                    }
                    className="h-3.5 w-3.5 accent-[var(--tv-accent)]"
                  />
                  <span>Fiyat aralığı</span>
                </label>
                <label className={checkboxClass}>
                  <input
                    type="checkbox"
                    checked={Boolean(draft.showPercentChange)}
                    onChange={(e) =>
                      applyDraftUpdate((prev) =>
                        prev.type === 'trendline' || prev.type === 'ray'
                          ? { ...prev, showPercentChange: e.target.checked }
                          : prev
                      )
                    }
                    className="h-3.5 w-3.5 accent-[var(--tv-accent)]"
                  />
                  <span>% değişim</span>
                </label>
                <label className={checkboxClass}>
                  <input
                    type="checkbox"
                    checked={Boolean(draft.showAngle)}
                    onChange={(e) =>
                      applyDraftUpdate((prev) =>
                        prev.type === 'trendline' || prev.type === 'ray'
                          ? { ...prev, showAngle: e.target.checked }
                          : prev
                      )
                    }
                    className="h-3.5 w-3.5 accent-[var(--tv-accent)]"
                  />
                  <span>Açı (°)</span>
                </label>
                <label className={checkboxClass}>
                  <input
                    type="checkbox"
                    checked={Boolean(draft.showBarsCount)}
                    onChange={(e) =>
                      applyDraftUpdate((prev) =>
                        prev.type === 'trendline' || prev.type === 'ray'
                          ? { ...prev, showBarsCount: e.target.checked }
                          : prev
                      )
                    }
                    className="h-3.5 w-3.5 accent-[var(--tv-accent)]"
                  />
                  <span>Çubuk sayısı</span>
                </label>
              </div>
            </div>
          )}
        </div>
      );
    }

    if (draft.type === 'hline' || draft.type === 'vline') {
      return (
        <div className="space-y-2">
          <SettingRow label="Çizgi">
            <ColorInput
              value={draft.color}
              ariaLabel="Çizgi rengi"
              onChange={(hex) =>
                applyDraftUpdate((prev) => ({ ...prev, color: hex }))
              }
            />
            <select
              aria-label="Çizgi kalınlığı"
              value={draft.lineWidth ?? 1.5}
              onChange={(e) =>
                applyDraftUpdate((prev) => ({
                  ...prev,
                  lineWidth: Number(e.target.value),
                }))
              }
              className={selectClass}
            >
              <option value={1}>1px</option>
              <option value={1.5}>1.5px</option>
              <option value={2}>2px</option>
              <option value={3}>3px</option>
              <option value={4}>4px</option>
            </select>
            <select
              aria-label="Çizgi stili"
              value={draft.lineStyle ?? 'solid'}
              onChange={(e) =>
                applyDraftUpdate((prev) => ({
                  ...prev,
                  lineStyle: e.target.value as DrawingLineStyle,
                }))
              }
              className={selectClass}
            >
              {LINE_STYLE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </SettingRow>

          {draft.type === 'hline' && (
            <div className="py-1">
              <label className={checkboxClass}>
                <input
                  type="checkbox"
                  checked={draft.showPriceLabel !== false}
                  onChange={(e) =>
                    applyDraftUpdate((prev) =>
                      prev.type === 'hline'
                        ? { ...prev, showPriceLabel: e.target.checked }
                        : prev
                    )
                  }
                  className="h-3.5 w-3.5 accent-[var(--tv-accent)]"
                />
                <span>Fiyat etiketini göster</span>
              </label>
            </div>
          )}

          {draft.type === 'vline' && (
            <div className="py-1">
              <label className={checkboxClass}>
                <input
                  type="checkbox"
                  checked={draft.showTimeLabel !== false}
                  onChange={(e) =>
                    applyDraftUpdate((prev) =>
                      prev.type === 'vline'
                        ? { ...prev, showTimeLabel: e.target.checked }
                        : prev
                    )
                  }
                  className="h-3.5 w-3.5 accent-[var(--tv-accent)]"
                />
                <span>Zaman etiketini göster</span>
              </label>
            </div>
          )}
        </div>
      );
    }

    if (isBrush) {
      return (
        <div className="space-y-2">
          <SettingRow label="Çizgi">
            <ColorInput
              value={draft.color}
              ariaLabel="Fırça rengi"
              onChange={(hex) =>
                applyDraftUpdate((prev) => ({ ...prev, color: hex }))
              }
            />
            <select
              aria-label="Fırça kalınlığı"
              value={draft.lineWidth ?? 2}
              onChange={(e) =>
                applyDraftUpdate((prev) => ({
                  ...prev,
                  lineWidth: Number(e.target.value),
                }))
              }
              className={selectClass}
            >
              <option value={1}>1px</option>
              <option value={1.5}>1.5px</option>
              <option value={2}>2px</option>
              <option value={3}>3px</option>
              <option value={4}>4px</option>
            </select>
            <select
              aria-label="Fırça çizgi stili"
              value={draft.lineStyle ?? 'solid'}
              onChange={(e) =>
                applyDraftUpdate((prev) => ({
                  ...prev,
                  lineStyle: e.target.value as DrawingLineStyle,
                }))
              }
              className={selectClass}
            >
              {LINE_STYLE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </SettingRow>

          <div className="py-1">
            <label className={checkboxClass}>
              <input
                type="checkbox"
                checked={draft.smooth !== false}
                onChange={(e) =>
                  applyDraftUpdate((prev) =>
                    prev.type === 'brush' ? { ...prev, smooth: e.target.checked } : prev
                  )
                }
                className="h-3.5 w-3.5 accent-[var(--tv-accent)]"
              />
              <span>Yumuşak eğri (Quadratic Bezier)</span>
            </label>
          </div>
        </div>
      );
    }

    return null;
  };

  const renderTextTab = () => {
    if (isRect) {
      return (
        <div className="space-y-3">
          <div className="flex items-center gap-2">
            <ColorInput
              value={draft.textColor ?? draft.color}
              ariaLabel="Dikdörtgen metin rengi"
              onChange={(hex) =>
                applyDraftUpdate((prev) =>
                  prev.type === 'rectangle' ? { ...prev, textColor: hex } : prev
                )
              }
            />
            <select
              aria-label="Dikdörtgen metin boyutu"
              value={draft.textFontSize ?? 14}
              onChange={(e) =>
                applyDraftUpdate((prev) =>
                  prev.type === 'rectangle'
                    ? { ...prev, textFontSize: Number(e.target.value) }
                    : prev
                )
              }
              className={selectClass}
            >
              {TEXT_FONT_SIZES.map((sz) => (
                <option key={sz} value={sz}>
                  {sz}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() =>
                applyDraftUpdate((prev) =>
                  prev.type === 'rectangle'
                    ? { ...prev, textBold: !prev.textBold }
                    : prev
                )
              }
              aria-label="Kalın"
              aria-pressed={Boolean(draft.textBold)}
              className={`flex h-7 w-7 items-center justify-center rounded border text-xs font-bold transition-colors ${
                draft.textBold
                  ? 'border-[var(--tv-accent)] bg-[var(--tv-accent)]/20 text-[var(--tv-accent)]'
                  : 'border-[var(--tv-border)] bg-[var(--tv-bg)] text-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)]'
              }`}
            >
              B
            </button>
            <button
              type="button"
              onClick={() =>
                applyDraftUpdate((prev) =>
                  prev.type === 'rectangle'
                    ? { ...prev, textItalic: !prev.textItalic }
                    : prev
                )
              }
              aria-label="İtalik"
              aria-pressed={Boolean(draft.textItalic)}
              className={`flex h-7 w-7 items-center justify-center rounded border transition-colors ${
                draft.textItalic
                  ? 'border-[var(--tv-accent)] bg-[var(--tv-accent)]/20 text-[var(--tv-accent)]'
                  : 'border-[var(--tv-border)] bg-[var(--tv-bg)] text-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)]'
              }`}
            >
              <Italic className="h-3.5 w-3.5" />
            </button>
          </div>

          <textarea
            rows={4}
            placeholder="Metin ekle"
            value={draft.text ?? ''}
            onChange={(e) =>
              applyDraftUpdate((prev) =>
                prev.type === 'rectangle' ? { ...prev, text: e.target.value } : prev
              )
            }
            className="w-full resize-y rounded border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2.5 py-2 text-xs text-[var(--tv-text)] outline-none focus:border-[var(--tv-accent)]"
          />

          <SettingRow label="Metin hizalaması">
            <select
              aria-label="Dikey metin hizalaması"
              value={draft.textVAlign ?? 'inside'}
              onChange={(e) =>
                applyDraftUpdate((prev) =>
                  prev.type === 'rectangle'
                    ? {
                        ...prev,
                        textVAlign: e.target.value as 'top' | 'inside' | 'bottom',
                      }
                    : prev
                )
              }
              className={selectClass}
            >
              <option value="top">Üstte</option>
              <option value="inside">İçeride</option>
              <option value="bottom">Altta</option>
            </select>
            <select
              aria-label="Yatay metin hizalaması"
              value={draft.textAlign ?? 'center'}
              onChange={(e) =>
                applyDraftUpdate((prev) =>
                  prev.type === 'rectangle'
                    ? {
                        ...prev,
                        textAlign: e.target.value as 'left' | 'center' | 'right',
                      }
                    : prev
                )
              }
              className={selectClass}
            >
              <option value="left">Sol</option>
              <option value="center">Orta</option>
              <option value="right">Sağ</option>
            </select>
          </SettingRow>
        </div>
      );
    }

    if (isTrend) {
      return (
        <div className="space-y-3">
          <div className="flex items-center gap-2">
            <ColorInput
              value={draft.textColor ?? draft.color}
              ariaLabel="Çizgi metin rengi"
              onChange={(hex) =>
                applyDraftUpdate((prev) =>
                  prev.type === 'trendline' ||
                  prev.type === 'ray' ||
                  prev.type === 'hray'
                    ? { ...prev, textColor: hex }
                    : prev
                )
              }
            />
            <select
              aria-label="Çizgi yazı boyutu"
              value={draft.fontSize ?? 12}
              onChange={(e) =>
                applyDraftUpdate((prev) =>
                  prev.type === 'trendline' ||
                  prev.type === 'ray' ||
                  prev.type === 'hray'
                    ? { ...prev, fontSize: Number(e.target.value) }
                    : prev
                )
              }
              className={selectClass}
            >
              {TEXT_FONT_SIZES.map((sz) => (
                <option key={sz} value={sz}>
                  {sz}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() =>
                applyDraftUpdate((prev) =>
                  prev.type === 'trendline' ||
                  prev.type === 'ray' ||
                  prev.type === 'hray'
                    ? { ...prev, bold: !prev.bold }
                    : prev
                )
              }
              aria-label="Kalın"
              aria-pressed={Boolean(draft.bold)}
              className={`flex h-7 w-7 items-center justify-center rounded border text-xs font-bold transition-colors ${
                draft.bold
                  ? 'border-[var(--tv-accent)] bg-[var(--tv-accent)]/20 text-[var(--tv-accent)]'
                  : 'border-[var(--tv-border)] bg-[var(--tv-bg)] text-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)]'
              }`}
            >
              B
            </button>
            <button
              type="button"
              onClick={() =>
                applyDraftUpdate((prev) =>
                  prev.type === 'trendline' ||
                  prev.type === 'ray' ||
                  prev.type === 'hray'
                    ? { ...prev, italic: !prev.italic }
                    : prev
                )
              }
              aria-label="İtalik"
              aria-pressed={Boolean(draft.italic)}
              className={`flex h-7 w-7 items-center justify-center rounded border transition-colors ${
                draft.italic
                  ? 'border-[var(--tv-accent)] bg-[var(--tv-accent)]/20 text-[var(--tv-accent)]'
                  : 'border-[var(--tv-border)] bg-[var(--tv-bg)] text-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)]'
              }`}
            >
              <Italic className="h-3.5 w-3.5" />
            </button>
          </div>

          <textarea
            rows={4}
            placeholder="Metin ekle"
            value={draft.text ?? ''}
            onChange={(e) =>
              applyDraftUpdate((prev) =>
                prev.type === 'trendline' ||
                prev.type === 'ray' ||
                prev.type === 'hray'
                  ? { ...prev, text: e.target.value }
                  : prev
              )
            }
            className="w-full resize-y rounded border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2.5 py-2 text-xs text-[var(--tv-text)] outline-none focus:border-[var(--tv-accent)]"
          />

          <SettingRow label="Metin hizalaması">
            <select
              aria-label="Dikey metin hizalaması"
              value={draft.textVAlign ?? 'top'}
              onChange={(e) =>
                applyDraftUpdate((prev) =>
                  prev.type === 'trendline' ||
                  prev.type === 'ray' ||
                  prev.type === 'hray'
                    ? {
                        ...prev,
                        textVAlign: e.target.value as 'top' | 'middle' | 'bottom',
                      }
                    : prev
                )
              }
              className={selectClass}
            >
              <option value="top">Üstte</option>
              <option value="middle">Orta</option>
              <option value="bottom">Altta</option>
            </select>
            <select
              aria-label="Yatay metin hizalaması"
              value={draft.textAlign ?? 'center'}
              onChange={(e) =>
                applyDraftUpdate((prev) =>
                  prev.type === 'trendline' ||
                  prev.type === 'ray' ||
                  prev.type === 'hray'
                    ? {
                        ...prev,
                        textAlign: e.target.value as 'left' | 'center' | 'right',
                      }
                    : prev
                )
              }
              className={selectClass}
            >
              <option value="left">Sol</option>
              <option value="center">Orta</option>
              <option value="right">Sağ</option>
            </select>
          </SettingRow>
        </div>
      );
    }

    if (draft.type === 'hline' || draft.type === 'vline') {
      return (
        <div className="space-y-3">
          <div className="flex items-center gap-2">
            <ColorInput
              value={draft.textColor ?? draft.color}
              ariaLabel="Etiket metin rengi"
              onChange={(hex) =>
                applyDraftUpdate((prev) =>
                  prev.type === 'hline' || prev.type === 'vline'
                    ? { ...prev, textColor: hex }
                    : prev
                )
              }
            />
            <select
              aria-label="Etiket yazı boyutu"
              value={draft.fontSize ?? 12}
              onChange={(e) =>
                applyDraftUpdate((prev) =>
                  prev.type === 'hline' || prev.type === 'vline'
                    ? { ...prev, fontSize: Number(e.target.value) }
                    : prev
                )
              }
              className={selectClass}
            >
              {TEXT_FONT_SIZES.map((sz) => (
                <option key={sz} value={sz}>
                  {sz}
                </option>
              ))}
            </select>
          </div>

          <textarea
            rows={4}
            placeholder="Metin ekle"
            value={draft.text ?? ''}
            onChange={(e) =>
              applyDraftUpdate((prev) =>
                prev.type === 'hline' || prev.type === 'vline'
                  ? { ...prev, text: e.target.value }
                  : prev
              )
            }
            className="w-full resize-y rounded border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2.5 py-2 text-xs text-[var(--tv-text)] outline-none focus:border-[var(--tv-accent)]"
          />
        </div>
      );
    }

    if (isText) {
      return (
        <div className="space-y-3">
          <div className="flex items-center gap-2">
            <ColorInput
              value={draft.color}
              ariaLabel="Metin rengi"
              onChange={(hex) =>
                applyDraftUpdate((prev) =>
                  prev.type === 'text' ? { ...prev, color: hex } : prev
                )
              }
            />
            <select
              aria-label="Yazı boyutu"
              value={draft.fontSize ?? 14}
              onChange={(e) =>
                applyDraftUpdate((prev) =>
                  prev.type === 'text'
                    ? { ...prev, fontSize: Number(e.target.value) }
                    : prev
                )
              }
              className={selectClass}
            >
              {TEXT_FONT_SIZES.map((sz) => (
                <option key={sz} value={sz}>
                  {sz}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() =>
                applyDraftUpdate((prev) =>
                  prev.type === 'text' ? { ...prev, bold: !prev.bold } : prev
                )
              }
              aria-label="Kalın"
              aria-pressed={Boolean(draft.bold)}
              className={`flex h-7 w-7 items-center justify-center rounded border text-xs font-bold transition-colors ${
                draft.bold
                  ? 'border-[var(--tv-accent)] bg-[var(--tv-accent)]/20 text-[var(--tv-accent)]'
                  : 'border-[var(--tv-border)] bg-[var(--tv-bg)] text-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)]'
              }`}
            >
              B
            </button>
            <button
              type="button"
              onClick={() =>
                applyDraftUpdate((prev) =>
                  prev.type === 'text' ? { ...prev, italic: !prev.italic } : prev
                )
              }
              aria-label="İtalik"
              aria-pressed={Boolean(draft.italic)}
              className={`flex h-7 w-7 items-center justify-center rounded border transition-colors ${
                draft.italic
                  ? 'border-[var(--tv-accent)] bg-[var(--tv-accent)]/20 text-[var(--tv-accent)]'
                  : 'border-[var(--tv-border)] bg-[var(--tv-bg)] text-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)]'
              }`}
            >
              <Italic className="h-3.5 w-3.5" />
            </button>
          </div>

          <textarea
            rows={4}
            placeholder="Metin ekle"
            value={draft.text}
            onChange={(e) =>
              applyDraftUpdate((prev) =>
                prev.type === 'text' ? { ...prev, text: e.target.value } : prev
              )
            }
            className="w-full resize-y rounded border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2.5 py-2 text-xs text-[var(--tv-text)] outline-none focus:border-[var(--tv-accent)]"
          />

          <SettingRow label="Hizalama">
            <div className="inline-flex overflow-hidden rounded border border-[var(--tv-border)] bg-[var(--tv-bg)]">
              {(
                [
                  { value: 'left', icon: AlignLeft, label: 'Sola hizala' },
                  { value: 'center', icon: AlignCenter, label: 'Ortala' },
                  { value: 'right', icon: AlignRight, label: 'Sağa hizala' },
                ] as const
              ).map((opt) => {
                const Icon = opt.icon;
                const active = (draft.textAlign ?? 'left') === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() =>
                      applyDraftUpdate((prev) =>
                        prev.type === 'text' ? { ...prev, textAlign: opt.value } : prev
                      )
                    }
                    aria-label={opt.label}
                    className={`px-2 py-1 ${
                      active
                        ? 'bg-[var(--tv-accent)] text-white'
                        : 'text-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)]'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                  </button>
                );
              })}
            </div>
          </SettingRow>

          <SettingRow
            label={
              <label className={checkboxClass}>
                <input
                  type="checkbox"
                  checked={draft.showBackground !== false}
                  onChange={(e) =>
                    applyDraftUpdate((prev) =>
                      prev.type === 'text'
                        ? { ...prev, showBackground: e.target.checked }
                        : prev
                    )
                  }
                  className="h-3.5 w-3.5 accent-[var(--tv-accent)]"
                />
                <span>Arka plan</span>
              </label>
            }
          >
            <ColorInput
              value={draft.backgroundColor ?? textBgDefault}
              disabled={draft.showBackground === false}
              ariaLabel="Metin arka plan rengi"
              onChange={(hex) =>
                applyDraftUpdate((prev) =>
                  prev.type === 'text' ? { ...prev, backgroundColor: hex } : prev
                )
              }
            />
          </SettingRow>

          <SettingRow
            label={
              <label className={checkboxClass}>
                <input
                  type="checkbox"
                  checked={draft.showBorder !== false}
                  onChange={(e) =>
                    applyDraftUpdate((prev) =>
                      prev.type === 'text'
                        ? { ...prev, showBorder: e.target.checked }
                        : prev
                    )
                  }
                  className="h-3.5 w-3.5 accent-[var(--tv-accent)]"
                />
                <span>Kenarlık</span>
              </label>
            }
          >
            <ColorInput
              value={draft.borderColor ?? textBorderDefault}
              disabled={draft.showBorder === false}
              ariaLabel="Metin kenarlık rengi"
              onChange={(hex) =>
                applyDraftUpdate((prev) =>
                  prev.type === 'text' ? { ...prev, borderColor: hex } : prev
                )
              }
            />
          </SettingRow>
        </div>
      );
    }

    return null;
  };

  const renderCoordPairRow = (
    label: string,
    priceValue: number,
    timeValue: number,
    onPriceChange: (p: number) => void,
    onTimeChange: (t: number) => void
  ) => {
    const barIdx = timestampToBarIndex(timeValue, bars, timeframe);
    const timeHint = formatUtcTimestampHint(timeValue);
    return (
      <div className="space-y-1">
        <div className="flex items-center justify-between gap-3 py-1">
          <span className="shrink-0 text-xs text-[var(--tv-text)]">{label}</span>
          <div className="grid grid-cols-2 gap-2">
            <NumericInput
              value={priceValue}
              ariaLabel={`${label} fiyat`}
              onCommitValue={onPriceChange}
              className="h-7 w-28 rounded border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2 text-xs tabular-nums text-[var(--tv-text)] outline-none focus:border-[var(--tv-accent)]"
            />
            <NumericInput
              value={barIdx}
              integer
              step="1"
              ariaLabel={`${label} çubuk indeksi`}
              onCommitValue={(idx) =>
                onTimeChange(barIndexToTimestamp(idx, bars, timeframe))
              }
              className="h-7 w-24 rounded border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2 text-xs tabular-nums text-[var(--tv-text)] outline-none focus:border-[var(--tv-accent)]"
            />
          </div>
        </div>
        {timeHint && (
          <div className="text-right text-[10px] tabular-nums text-[var(--tv-text-muted)]">
            {timeHint}
          </div>
        )}
      </div>
    );
  };

  const renderCoordinatesTab = () => {
    // [POSITION-SETTINGS | 2026-11-30] Giriş / hedef / stop fiyatları ve kutunun çubukları elle yazılabilir.
    if (draft.type === 'long_position' || draft.type === 'short_position') {
      const updatePos = (patch: Partial<PositionDrawing>) =>
        applyDraftUpdate((prev) =>
          prev.type === 'long_position' || prev.type === 'short_position'
            ? { ...prev, ...patch }
            : prev
        );
      const decimals = SYMBOL_MAP[draft.symbol]?.decimals ?? 5;
      const roundPx = (v: number) => Number(v.toFixed(decimals));
      const priceRow = (label: string, value: number, onChange: (p: number) => void) => (
        <div className="flex items-center justify-between gap-3 py-1">
          <span className="shrink-0 text-xs text-[var(--tv-text)]">{label}</span>
          <NumericInput
            value={roundPx(value)}
            ariaLabel={label}
            onCommitValue={onChange}
            className="h-7 w-28 rounded border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2 text-xs tabular-nums text-[var(--tv-text)] outline-none focus:border-[var(--tv-accent)]"
          />
        </div>
      );
      return (
        <div className="space-y-2">
          {renderCoordPairRow(
            'Giriş (fiyat, çubuk)',
            draft.entryPrice,
            draft.startTime,
            (p) => updatePos({ entryPrice: p }),
            (t) => updatePos({ startTime: t })
          )}
          {priceRow('Hedef fiyatı', draft.targetPrice, (p) => updatePos({ targetPrice: p }))}
          {priceRow('Stop fiyatı', draft.stopPrice, (p) => updatePos({ stopPrice: p }))}
          <div className="space-y-1">
            <div className="flex items-center justify-between gap-3 py-1">
              <span className="shrink-0 text-xs text-[var(--tv-text)]">Bitiş (çubuk)</span>
              <NumericInput
                value={timestampToBarIndex(draft.endTime, bars, timeframe)}
                integer
                step="1"
                ariaLabel="Bitiş çubuk indeksi"
                onCommitValue={(idx) =>
                  updatePos({ endTime: barIndexToTimestamp(idx, bars, timeframe) })
                }
                className="h-7 w-24 rounded border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2 text-xs tabular-nums text-[var(--tv-text)] outline-none focus:border-[var(--tv-accent)]"
              />
            </div>
            <div className="text-right text-[10px] text-[var(--tv-text-muted)]">
              {formatUtcTimestampHint(draft.endTime)}
            </div>
          </div>
        </div>
      );
    }

    if (
      draft.type === 'rectangle' ||
      draft.type === 'trendline' ||
      draft.type === 'ray' ||
      draft.type === 'hray' ||
      draft.type === 'fib_retracement' ||
      draft.type === 'fib_extension'
    ) {
      return (
        <div className="space-y-2">
          <div className="flex justify-end gap-2 pr-0.5 text-[10px] font-medium uppercase tracking-wider text-[var(--tv-text-muted)]">
            <span className="w-28 text-center">Fiyat</span>
            <span className="w-24 text-center">Çubuk</span>
          </div>

          {renderCoordPairRow(
            '#1 (fiyat, çubuk)',
            draft.startPrice,
            draft.startTime,
            (p) =>
              applyDraftUpdate((prev) =>
                'startPrice' in prev
                  ? {
                      ...prev,
                      startPrice: p,
                      ...(prev.type === 'hray' ? { endPrice: p } : {}),
                    }
                  : prev
              ),
            (t) =>
              applyDraftUpdate((prev) =>
                'startTime' in prev ? { ...prev, startTime: t } : prev
              )
          )}

          {renderCoordPairRow(
            '#2 (fiyat, çubuk)',
            draft.endPrice,
            draft.endTime,
            (p) =>
              applyDraftUpdate((prev) =>
                'endPrice' in prev
                  ? {
                      ...prev,
                      endPrice: p,
                      ...(prev.type === 'hray' ? { startPrice: p } : {}),
                    }
                  : prev
              ),
            (t) =>
              applyDraftUpdate((prev) =>
                'endTime' in prev ? { ...prev, endTime: t } : prev
              )
          )}

          {draft.type === 'fib_extension' &&
            renderCoordPairRow(
              '#3 (fiyat, çubuk)',
              draft.extPrice ?? draft.endPrice,
              draft.extTime ?? draft.endTime,
              (p) =>
                updateFib((prev) => ({
                  ...prev,
                  extPrice: p,
                })),
              (t) =>
                updateFib((prev) => ({
                  ...prev,
                  extTime: t,
                }))
            )}
        </div>
      );
    }

    if (draft.type === 'hline') {
      return (
        <div className="space-y-2">
          <SettingRow label="#1 (fiyat)">
            <NumericInput
              value={draft.price}
              ariaLabel="#1 fiyat"
              onCommitValue={(p) =>
                applyDraftUpdate((prev) =>
                  prev.type === 'hline' ? { ...prev, price: p } : prev
                )
              }
              className="h-7 w-32 rounded border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2 text-xs tabular-nums text-[var(--tv-text)] outline-none focus:border-[var(--tv-accent)]"
            />
          </SettingRow>
        </div>
      );
    }

    if (draft.type === 'vline') {
      const barIdx = timestampToBarIndex(draft.time, bars, timeframe);
      const timeHint = formatUtcTimestampHint(draft.time);
      return (
        <div className="space-y-1.5">
          <SettingRow label="#1 (çubuk)">
            <NumericInput
              value={barIdx}
              integer
              step="1"
              ariaLabel="#1 çubuk indeksi"
              onCommitValue={(idx) =>
                applyDraftUpdate((prev) =>
                  prev.type === 'vline'
                    ? { ...prev, time: barIndexToTimestamp(idx, bars, timeframe) }
                    : prev
                )
              }
              className="h-7 w-32 rounded border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2 text-xs tabular-nums text-[var(--tv-text)] outline-none focus:border-[var(--tv-accent)]"
            />
          </SettingRow>
          {timeHint && (
            <div className="text-right text-[10px] tabular-nums text-[var(--tv-text-muted)]">
              {timeHint}
            </div>
          )}
        </div>
      );
    }

    if (draft.type === 'text') {
      return (
        <div className="space-y-2">
          <div className="flex justify-end gap-2 pr-0.5 text-[10px] font-medium uppercase tracking-wider text-[var(--tv-text-muted)]">
            <span className="w-28 text-center">Fiyat</span>
            <span className="w-24 text-center">Çubuk</span>
          </div>
          {renderCoordPairRow(
            '#1 (fiyat, çubuk)',
            draft.price,
            draft.time,
            (p) =>
              applyDraftUpdate((prev) =>
                prev.type === 'text' ? { ...prev, price: p } : prev
              ),
            (t) =>
              applyDraftUpdate((prev) =>
                prev.type === 'text' ? { ...prev, time: t } : prev
              )
          )}
        </div>
      );
    }

    return null;
  };

  const renderVisibilityTab = () => (
    <div className="space-y-2">
      <div className="py-1">
        <label className={checkboxClass}>
          <input
            type="checkbox"
            checked={visibility.ticks}
            onChange={(e) =>
              applyDraftUpdate((prev) => ({
                ...prev,
                visibility: {
                  ...cloneVisibility(prev.visibility),
                  ticks: e.target.checked,
                },
              }))
            }
            className="h-3.5 w-3.5 accent-[var(--tv-accent)]"
          />
          <span>Tikler</span>
        </label>
      </div>

      {VISIBILITY_ROWS.map((row) => {
        const range = visibility[row.key];
        return (
          <div key={row.key} className="flex items-center gap-2.5 py-1">
            <label className="flex w-20 shrink-0 cursor-pointer items-center gap-2 text-xs text-[var(--tv-text)] select-none">
              <input
                type="checkbox"
                checked={range.enabled}
                onChange={(e) =>
                  updateVisibilityRange(row.key, { enabled: e.target.checked })
                }
                className="h-3.5 w-3.5 accent-[var(--tv-accent)]"
              />
              <span>{row.label}</span>
            </label>

            <input
              type="number"
              min={row.minBound}
              max={range.max}
              disabled={!range.enabled}
              aria-label={`${row.label} minimum`}
              value={range.min}
              onChange={(e) => {
                const val = Math.round(Number(e.target.value));
                if (!Number.isFinite(val)) return;
                updateVisibilityRange(row.key, {
                  min: Math.max(row.minBound, Math.min(range.max, val)),
                });
              }}
              className="h-7 w-12 shrink-0 rounded border border-[var(--tv-border)] bg-[var(--tv-bg)] px-1.5 text-center text-xs tabular-nums text-[var(--tv-text)] outline-none focus:border-[var(--tv-accent)] disabled:opacity-45"
            />

            <DualRangeSlider
              label={row.label}
              minBound={row.minBound}
              maxBound={row.maxBound}
              minVal={range.min}
              maxVal={range.max}
              disabled={!range.enabled}
              onChange={(nextMin, nextMax) =>
                updateVisibilityRange(row.key, { min: nextMin, max: nextMax })
              }
            />

            <input
              type="number"
              min={range.min}
              max={row.maxBound}
              disabled={!range.enabled}
              aria-label={`${row.label} maksimum`}
              value={range.max}
              onChange={(e) => {
                const val = Math.round(Number(e.target.value));
                if (!Number.isFinite(val)) return;
                updateVisibilityRange(row.key, {
                  max: Math.min(row.maxBound, Math.max(range.min, val)),
                });
              }}
              className="h-7 w-12 shrink-0 rounded border border-[var(--tv-border)] bg-[var(--tv-bg)] px-1.5 text-center text-xs tabular-nums text-[var(--tv-text)] outline-none focus:border-[var(--tv-accent)] disabled:opacity-45"
            />
          </div>
        );
      })}

      <div className="py-1">
        <label className={checkboxClass}>
          <input
            type="checkbox"
            checked={visibility.ranges}
            onChange={(e) =>
              applyDraftUpdate((prev) => ({
                ...prev,
                visibility: {
                  ...cloneVisibility(prev.visibility),
                  ranges: e.target.checked,
                },
              }))
            }
            className="h-3.5 w-3.5 accent-[var(--tv-accent)]"
          />
          <span>Aralıklar</span>
        </label>
      </div>
    </div>
  );

  const content = (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={DRAWING_TYPE_TITLES[draft.type]}
      data-modal="true"
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      style={
        anchorPoint
          ? {
              position: 'fixed',
              left: `${coords?.left ?? anchorPoint.x}px`,
              top: `${coords?.top ?? anchorPoint.y}px`,
              ...dialogDrag.dragStyle,
            }
          : dialogDrag.dragStyle
      }
      className={`flex max-h-[min(600px,88vh)] flex-col overflow-hidden rounded-lg border border-[var(--tv-border)] bg-[var(--tv-panel)] text-[var(--tv-text)] shadow-2xl dark:bg-[#1e222d] ${
        isFib || resolvedActiveTab === 'visibility'
          ? 'w-[min(430px,95vw)]'
          : 'w-[min(390px,95vw)]'
      }`}
    >
      {/* Header (tutup sürükle) */}
      <div
        {...dialogDrag.headerProps}
        className="flex shrink-0 select-none items-center justify-between px-5 pt-4 pb-2.5"
      >
        <div className="flex items-center gap-2">
          <h3 className="text-[15px] font-semibold tracking-tight text-[var(--tv-text)]">
            {DRAWING_TYPE_TITLES[draft.type]}
          </h3>
          <button
            type="button"
            onClick={() =>
              applyDraftUpdate((prev) => ({ ...prev, locked: !prev.locked }))
            }
            title={draft.locked ? 'Çizimin kilidini aç' : 'Çizimi kilitle'}
            aria-label={draft.locked ? 'Çizimin kilidini aç' : 'Çizimi kilitle'}
            aria-pressed={Boolean(draft.locked)}
            className={`flex h-6 w-6 items-center justify-center rounded transition-colors ${
              draft.locked
                ? 'bg-amber-500/20 text-amber-500'
                : 'text-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)]'
            }`}
          >
            {draft.locked ? (
              <Lock className="h-3.5 w-3.5" />
            ) : (
              <LockOpen className="h-3.5 w-3.5" />
            )}
          </button>
        </div>

        <button
          type="button"
          onClick={handleCancel}
          aria-label="Kapat"
          className="flex h-7 w-7 items-center justify-center rounded text-[var(--tv-text-muted)] transition-colors hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)]"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Tab Bar */}
      <div
        role="tablist"
        aria-label="Çizim ayar sekmeleri"
        className="flex shrink-0 items-center gap-5 border-b border-[var(--tv-border)] px-5"
      >
        {tabs.map((tab) => {
          const selected = resolvedActiveTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => setActiveTab(tab.id)}
              className={`relative py-2.5 text-xs font-medium transition-colors ${
                selected
                  ? 'font-semibold text-[var(--tv-text)]'
                  : 'text-[var(--tv-text-muted)] hover:text-[var(--tv-text)]'
              }`}
            >
              <span>{tab.label}</span>
              {selected && (
                <span className="absolute right-0 bottom-0 left-0 h-[2px] rounded-full bg-[var(--tv-text)]" />
              )}
            </button>
          );
        })}
      </div>

      {/* Tab Panel Body */}
      <div
        role="tabpanel"
        aria-label={tabs.find((t) => t.id === resolvedActiveTab)?.label}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-3.5 text-xs"
      >
        {resolvedActiveTab === 'style' && renderStyleTab()}
        {resolvedActiveTab === 'text' && renderTextTab()}
        {resolvedActiveTab === 'coordinates' && renderCoordinatesTab()}
        {resolvedActiveTab === 'visibility' && renderVisibilityTab()}
      </div>

      {/* Footer: Şablon + Kaldır | İptal + Tamam */}
      <div className="flex shrink-0 items-center justify-between border-t border-[var(--tv-border)] bg-[var(--tv-bg)]/45 px-5 py-3">
        <div className="flex items-center gap-1.5">
          <div ref={templateMenuRef} className="relative">
            <button
              type="button"
              onClick={() => setTemplateMenuOpen((v) => !v)}
              aria-haspopup="menu"
              aria-expanded={templateMenuOpen}
              className="inline-flex h-8 items-center gap-1.5 rounded border border-[var(--tv-border)] bg-[var(--tv-panel)] px-2.5 text-xs font-medium text-[var(--tv-text)] transition-colors hover:bg-[var(--tv-elevated)] dark:bg-[#1e222d]"
            >
              <span>Şablon</span>
              <ChevronDown className="h-3.5 w-3.5 text-[var(--tv-text-muted)]" />
            </button>

            {templateMenuOpen && (
              <div
                role="menu"
                aria-label="Çizim şablonları"
                className="absolute bottom-full left-0 z-20 mb-1.5 w-64 rounded-md border border-[var(--tv-border)] bg-[var(--tv-panel)] py-1.5 text-xs shadow-2xl dark:bg-[#1e222d]"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={handleApplyDefaults}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[var(--tv-text)] transition-colors hover:bg-[var(--tv-elevated)]"
                >
                  <RotateCcw className="h-3.5 w-3.5 text-[var(--tv-text-muted)]" />
                  <span>Varsayılanı Uygula</span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={handleSaveAsToolDefault}
                  title="Bu aracın yeni çizimleri bundan sonra bu stille başlar"
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[var(--tv-text)] transition-colors hover:bg-[var(--tv-elevated)]"
                >
                  <BookmarkCheck className="h-3.5 w-3.5 text-[var(--tv-text-muted)]" />
                  <span>Varsayılan Olarak Kaydet</span>
                </button>

                {hasDrawingToolDefault(draft.type) && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={handleFactoryReset}
                    title="Kayıtlı varsayılanı siler; bu çizim ve yeni çizimler fabrika stiline döner"
                    className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[var(--tv-text)] transition-colors hover:bg-[var(--tv-elevated)]"
                  >
                    <Factory className="h-3.5 w-3.5 text-[var(--tv-text-muted)]" />
                    <span>Fabrika Ayarına Dön</span>
                  </button>
                )}

                {!savingTemplate ? (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => setSavingTemplate(true)}
                    className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[var(--tv-text)] transition-colors hover:bg-[var(--tv-elevated)]"
                  >
                    <Save className="h-3.5 w-3.5 text-[var(--tv-text-muted)]" />
                    <span>Farklı Kaydet...</span>
                  </button>
                ) : (
                  <div className="border-y border-[var(--tv-border)] bg-[var(--tv-bg)]/60 px-2.5 py-2">
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        autoFocus
                        value={templateName}
                        onChange={(e) => setTemplateName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleSaveTemplate();
                          }
                        }}
                        placeholder="Şablon adı..."
                        className="min-w-0 flex-1 rounded border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2 py-1 text-xs text-[var(--tv-text)] outline-none focus:border-[var(--tv-accent)]"
                      />
                      <button
                        type="button"
                        onClick={handleSaveTemplate}
                        disabled={!templateName.trim()}
                        className="rounded bg-[var(--tv-accent)] px-2.5 py-1 text-[11px] font-semibold text-white hover:opacity-90 disabled:opacity-45"
                      >
                        Kaydet
                      </button>
                    </div>
                  </div>
                )}

                {typeTemplates.length > 0 && (
                  <>
                    <div className="my-1 h-px bg-[var(--tv-border)]" />
                    <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--tv-text-muted)]">
                      Kayıtlı Şablonlar
                    </div>
                    <div className="max-h-40 overflow-y-auto">
                      {typeTemplates.map((tpl) => (
                        <div
                          key={tpl.id}
                          className="flex items-center justify-between gap-1 px-2 py-0.5 hover:bg-[var(--tv-elevated)]"
                        >
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => handleApplyTemplate(tpl)}
                            className="min-w-0 flex-1 truncate rounded px-1.5 py-1 text-left text-[var(--tv-text)]"
                          >
                            {tpl.name}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteTemplate(tpl.id)}
                            title="Şablonu sil"
                            aria-label={`${tpl.name} şablonunu sil`}
                            className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-[var(--tv-text-muted)] hover:bg-[#f23645]/15 hover:text-[#f23645]"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </div>
            )}
          </div>

          {onDuplicate && (
            <button
              type="button"
              onClick={() => {
                onDuplicate(draft);
                onClose();
              }}
              title="Çoğalt"
              aria-label="Çizimi çoğalt"
              className="flex h-8 w-8 items-center justify-center rounded border border-[var(--tv-border)] bg-[var(--tv-panel)] text-[var(--tv-text-muted)] transition-colors hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)] dark:bg-[#1e222d]"
            >
              <Copy className="h-3.5 w-3.5" />
            </button>
          )}

          {onDelete && (
            <button
              type="button"
              onClick={() => {
                onDelete(draft.id);
                onClose();
              }}
              title="Çizimi kaldır"
              aria-label="Kaldır"
              className="flex h-8 w-8 items-center justify-center rounded border border-[var(--tv-border)] bg-[var(--tv-panel)] text-[var(--tv-text-muted)] transition-colors hover:border-[#f23645]/40 hover:bg-[#f23645]/15 hover:text-[#f23645] dark:bg-[#1e222d]"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleCancel}
            className="h-8 rounded border border-[var(--tv-border)] bg-transparent px-3.5 text-xs font-medium text-[var(--tv-text)] transition-colors hover:bg-[var(--tv-elevated)]"
          >
            İptal
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            className="h-8 rounded bg-[#131722] px-4 text-xs font-semibold text-white transition-opacity hover:opacity-90 dark:bg-white dark:text-[#131722]"
          >
            Tamam
          </button>
        </div>
      </div>
    </div>
  );

  if (anchorPoint) {
    return createPortal(
      <div
        className="fixed inset-0 z-[1040]"
        onPointerDown={(e) => {
          if (
            e.target === e.currentTarget &&
            !document.querySelector('[data-tv-color-picker="true"]')
          ) {
            handleCancel();
          }
        }}
      >
        {content}
      </div>,
      document.body
    );
  }

  return createPortal(
    <div
      className="fixed inset-0 z-[1040] flex items-center justify-center bg-black/45 p-3 backdrop-blur-[1px]"
      onPointerDown={(e) => {
        if (
          e.target === e.currentTarget &&
          !document.querySelector('[data-tv-color-picker="true"]')
        ) {
          handleCancel();
        }
      }}
    >
      {content}
    </div>,
    document.body
  );
}

export { FibPropertiesPopover as DrawingPropertiesModal };
