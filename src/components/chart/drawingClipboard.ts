import { SYMBOL_MAP, TIMEFRAME_SECONDS } from '../../constants/symbols.ts';
import type {
  BrushDrawing,
  CandleBar,
  ChartDrawing,
  DrawingAnchorPoint,
  DrawingClipboardEnvelope,
  FibDrawing,
  HorizontalLineDrawing,
  PositionDrawing,
  RectangleDrawing,
  SymbolId,
  TextDrawing,
  Timeframe,
  TrendLineDrawing,
  VerticalLineDrawing,
} from '../../types/market.ts';
import {
  createDrawingId,
  DRAWING_COLORS,
  // [SIM-HIGH-24 | SIM-MED-22 | sim-10 XSS-02 | sim-7 C-02] shared style/levels sanitizer
  sanitizeDrawingStyleFields,
} from './drawings.ts';
import { appStorage } from '../../services/persist.ts';

export const CLIPBOARD_MAGIC_PREFIX = 'TVTERM_DRAWING_V1:';
export const CLIPBOARD_WEB_MIME = 'web application/x-tvterm-drawings+json';
const CLIPBOARD_STORAGE_KEY = 'tv_drawing_clipboard_v1';
const CLIPBOARD_CHANNEL_NAME = 'tv_drawing_clipboard_bc_v1';

let memoryEnvelope: DrawingClipboardEnvelope | null = null;
let pasteSequence = 0;
let broadcastChannel: BroadcastChannel | null = null;

function ensureBroadcastChannel(): BroadcastChannel | null {
  if (broadcastChannel) return broadcastChannel;
  if (typeof BroadcastChannel === 'undefined') return null;
  try {
    broadcastChannel = new BroadcastChannel(CLIPBOARD_CHANNEL_NAME);
    (broadcastChannel as unknown as { unref?: () => void }).unref?.();
    broadcastChannel.onmessage = (evt: MessageEvent) => {
      const data = evt.data as { type?: string; envelope?: unknown } | null;
      if (data && data.type === 'clipboard-set') {
        const valid = validateEnvelope(data.envelope);
        if (valid) {
          memoryEnvelope = cloneEnvelope(valid);
          pasteSequence = 0;
        }
      }
    };
  } catch {
    broadcastChannel = null;
  }
  return broadcastChannel;
}

function cloneAnchor(pt: DrawingAnchorPoint): DrawingAnchorPoint {
  return { time: pt.time, price: pt.price };
}

export function cloneDrawing(drawing: ChartDrawing): ChartDrawing {
  switch (drawing.type) {
    case 'fib_retracement':
    case 'fib_extension':
      return {
        ...drawing,
        levels: drawing.levels.map((l) => ({ ...l })),
      };
    case 'brush':
      return {
        ...drawing,
        points: drawing.points.map(cloneAnchor),
      };
    default:
      return { ...drawing };
  }
}

function cloneEnvelope(env: DrawingClipboardEnvelope): DrawingClipboardEnvelope {
  return {
    schema: 'tv-drawing-clipboard-v1',
    copiedAt: env.copiedAt,
    sourceSymbol: env.sourceSymbol,
    sourceTimeframe: env.sourceTimeframe,
    drawings: env.drawings.map(cloneDrawing),
  };
}

function isFiniteNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function isValidDrawingLike(raw: unknown): raw is ChartDrawing {
  if (!raw || typeof raw !== 'object') return false;
  const d = raw as Record<string, unknown>;
  if (typeof d.id !== 'string' || typeof d.type !== 'string' || typeof d.symbol !== 'string') {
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
      return (
        isFiniteNum(d.startTime) &&
        isFiniteNum(d.endTime) &&
        isFiniteNum(d.startPrice) &&
        isFiniteNum(d.endPrice) &&
        Array.isArray(d.levels)
      );
    case 'fib_extension':
      return (
        isFiniteNum(d.startTime) &&
        isFiniteNum(d.endTime) &&
        isFiniteNum(d.startPrice) &&
        isFiniteNum(d.endPrice) &&
        Array.isArray(d.levels)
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

export function validateEnvelope(raw: unknown): DrawingClipboardEnvelope | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (obj.schema !== 'tv-drawing-clipboard-v1') return null;
  if (typeof obj.sourceSymbol !== 'string') return null;
  if (!Array.isArray(obj.drawings) || obj.drawings.length === 0) return null;

  // [SIM-HIGH-24 | SIM-MED-22 | sim-10 XSS-02 | sim-7 C-02] Clipboard / BroadcastChannel /
  // localStorage payloads are untrusted: after the geometry check every drawing is rebuilt by
  // sanitizeDrawingStyleFields (CSS color allow-list, clamped lineWidth/fontSize, Fib `levels`
  // filtered → no `[{}, {ratio:"oops"}]` / NaN% labels, prototype keys stripped).
  const validDrawings = obj.drawings
    .filter(isValidDrawingLike)
    .map(
      (d) =>
        sanitizeDrawingStyleFields(d as unknown as Record<string, unknown>) as unknown as ChartDrawing
    )
    .map(cloneDrawing);
  if (validDrawings.length === 0) return null;

  return {
    schema: 'tv-drawing-clipboard-v1',
    copiedAt: isFiniteNum(obj.copiedAt) ? obj.copiedAt : Date.now(),
    sourceSymbol: obj.sourceSymbol as SymbolId,
    // [SIM-MED-23 | sim-7 C-03] unknown timeframe strings made TIMEFRAME_SECONDS[...] undefined → NaN times
    sourceTimeframe:
      typeof obj.sourceTimeframe === 'string' &&
      Object.prototype.hasOwnProperty.call(TIMEFRAME_SECONDS, obj.sourceTimeframe)
        ? (obj.sourceTimeframe as Timeframe)
        : undefined,
    drawings: validDrawings,
  };
}

export function serializeClipboardEnvelope(envelope: DrawingClipboardEnvelope): string {
  return `${CLIPBOARD_MAGIC_PREFIX}${JSON.stringify(envelope)}`;
}

export function parseClipboardTextEnvelope(text: string): DrawingClipboardEnvelope | null {
  const trimmed = text.trim();
  if (!trimmed) return null;

  let jsonText = trimmed;
  if (trimmed.startsWith(CLIPBOARD_MAGIC_PREFIX)) {
    jsonText = trimmed.slice(CLIPBOARD_MAGIC_PREFIX.length);
  } else if (!trimmed.startsWith('{')) {
    return null;
  }

  try {
    const parsed = JSON.parse(jsonText);
    return validateEnvelope(parsed);
  } catch {
    return null;
  }
}

function writeStorageEnvelope(envelope: DrawingClipboardEnvelope): void {
  try {
    if (typeof localStorage !== 'undefined') {
      appStorage.setItem(CLIPBOARD_STORAGE_KEY, JSON.stringify(envelope));
    }
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

function readStorageEnvelope(): DrawingClipboardEnvelope | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = appStorage.getItem(CLIPBOARD_STORAGE_KEY);
    if (!raw) return null;
    return validateEnvelope(JSON.parse(raw));
  } catch {
    return null;
  }
}

function legacyExecCommandCopy(text: string): boolean {
  if (typeof document === 'undefined' || !document.body) return false;
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.left = '-9999px';
  textarea.style.top = '-9999px';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);

  const selection = document.getSelection();
  const prevRange =
    selection && selection.rangeCount > 0 ? selection.getRangeAt(0) : null;

  textarea.focus();
  textarea.select();
  textarea.setSelectionRange(0, text.length);

  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }

  textarea.remove();
  if (selection && prevRange) {
    try {
      selection.removeAllRanges();
      selection.addRange(prevRange);
    } catch {
      // Ignore selection restoration failure
    }
  }
  return ok;
}

async function writePlainTextToOsClipboard(text: string): Promise<boolean> {
  try {
    if (
      typeof navigator !== 'undefined' &&
      navigator.clipboard &&
      typeof navigator.clipboard.writeText === 'function'
    ) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to execCommand fallback
  }
  return legacyExecCommandCopy(text);
}

/**
 * Copies a formatted price string to the OS clipboard with textarea fallback.
 */
export async function copyPriceToClipboard(formattedPrice: string): Promise<boolean> {
  if (!formattedPrice) return false;
  return writePlainTextToOsClipboard(formattedPrice);
}

/**
 * Stores drawings in the 3-layer hybrid clipboard:
 * (1) in-memory + BroadcastChannel, (2) localStorage, (3) OS clipboard (dual MIME when supported).
 */
export async function copyDrawingsToClipboard(
  drawings: ChartDrawing | readonly ChartDrawing[],
  ctx: { symbol: SymbolId; timeframe?: Timeframe }
): Promise<boolean> {
  const list = (Array.isArray(drawings) ? drawings : [drawings]).filter(isValidDrawingLike);
  if (list.length === 0) return false;

  const envelope: DrawingClipboardEnvelope = {
    schema: 'tv-drawing-clipboard-v1',
    copiedAt: Date.now(),
    sourceSymbol: ctx.symbol,
    sourceTimeframe: ctx.timeframe,
    drawings: list.map(cloneDrawing),
  };

  memoryEnvelope = cloneEnvelope(envelope);
  pasteSequence = 0;
  writeStorageEnvelope(envelope);

  const bc = ensureBroadcastChannel();
  if (bc) {
    try {
      bc.postMessage({ type: 'clipboard-set', envelope });
    } catch {
      // Ignore BroadcastChannel post failures
    }
  }

  const serializedText = serializeClipboardEnvelope(envelope);
  const jsonPayload = JSON.stringify(envelope);

  try {
    const canDualMime =
      typeof navigator !== 'undefined' &&
      navigator.clipboard &&
      typeof navigator.clipboard.write === 'function' &&
      typeof ClipboardItem !== 'undefined' &&
      typeof ClipboardItem.supports === 'function' &&
      ClipboardItem.supports(CLIPBOARD_WEB_MIME);

    if (canDualMime) {
      const item = new ClipboardItem({
        [CLIPBOARD_WEB_MIME]: new Blob([jsonPayload], { type: CLIPBOARD_WEB_MIME }),
        'text/plain': new Blob([serializedText], { type: 'text/plain' }),
      });
      await navigator.clipboard.write([item]);
      return true;
    }
  } catch {
    // Fall through to plain text / legacy copy
  }

  await writePlainTextToOsClipboard(serializedText);
  return true;
}

export function getClipboardEnvelopeSync(): DrawingClipboardEnvelope | null {
  ensureBroadcastChannel();
  if (memoryEnvelope) return cloneEnvelope(memoryEnvelope);
  const stored = readStorageEnvelope();
  if (stored) {
    memoryEnvelope = cloneEnvelope(stored);
    return stored;
  }
  return null;
}

export function hasClipboardDrawing(): boolean {
  return getClipboardEnvelopeSync() !== null;
}

export function nextPasteSequence(): number {
  pasteSequence += 1;
  return pasteSequence;
}

export function resetPasteSequence(): void {
  pasteSequence = 0;
}

export type PasteClipboardPayload =
  | { kind: 'drawings'; envelope: DrawingClipboardEnvelope }
  | { kind: 'text'; text: string };

/**
 * Extracts copied drawings or plain text from a native `paste` event without
 * triggering browser permission prompts, falling back to in-memory / localStorage.
 */
export function extractClipboardDataOnPaste(
  event: ClipboardEvent
): PasteClipboardPayload | null {
  const dt = event.clipboardData;

  if (dt) {
    try {
      const customRaw = dt.getData(CLIPBOARD_WEB_MIME);
      if (customRaw) {
        const parsed = validateEnvelope(JSON.parse(customRaw));
        if (parsed) {
          memoryEnvelope = cloneEnvelope(parsed);
          writeStorageEnvelope(parsed);
          return { kind: 'drawings', envelope: parsed };
        }
      }
    } catch {
      // Ignore malformed custom MIME payload
    }

    const plainText = dt.getData('text/plain');
    if (plainText) {
      const env = parseClipboardTextEnvelope(plainText);
      if (env) {
        memoryEnvelope = cloneEnvelope(env);
        writeStorageEnvelope(env);
        return { kind: 'drawings', envelope: env };
      }
      const trimmed = plainText.trim();
      if (trimmed.length > 0) {
        return { kind: 'text', text: trimmed };
      }
    }
  }

  const fallback = getClipboardEnvelopeSync();
  if (fallback) {
    return { kind: 'drawings', envelope: fallback };
  }
  return null;
}

/**
 * Reads clipboard for context-menu "Yapıştır": checks in-memory and localStorage first
 * so Firefox/Safari never show intrusive permission popups, only touching `readText()` if empty.
 */
export async function readClipboardOnMenuPaste(): Promise<PasteClipboardPayload | null> {
  const localEnv = getClipboardEnvelopeSync();
  if (localEnv) {
    return { kind: 'drawings', envelope: localEnv };
  }

  try {
    if (
      typeof navigator !== 'undefined' &&
      navigator.clipboard &&
      typeof navigator.clipboard.readText === 'function'
    ) {
      const rawText = await navigator.clipboard.readText();
      if (rawText) {
        const env = parseClipboardTextEnvelope(rawText);
        if (env) {
          memoryEnvelope = cloneEnvelope(env);
          writeStorageEnvelope(env);
          return { kind: 'drawings', envelope: env };
        }
        const trimmed = rawText.trim();
        if (trimmed.length > 0) {
          return { kind: 'text', text: trimmed };
        }
      }
    }
  } catch {
    // Clipboard read permission denied or unsupported
  }

  return null;
}

export interface PasteTargetContext {
  targetSymbol: SymbolId;
  targetTimeframe: Timeframe;
  targetBars: readonly CandleBar[];
  /** Logical bar index at paste anchor (cursor or viewport center). */
  targetLogical?: number | null;
  /** Price at paste anchor (cursor or visible center price). */
  targetPrice?: number | null;
  /** Visible price span (max - min) in the target chart pane. */
  visiblePriceSpan?: number;
  /** Target chart pane height in CSS pixels (used to scale +16px offsets). */
  paneHeight?: number;
  /** Whether target right price scale uses logarithmic mode. */
  isLogScale?: boolean;
  /** 0 for context-menu cursor placement; 1, 2, ... for consecutive Ctrl+V cascades. */
  pasteSeq?: number;
}

function logicalToTargetTime(
  bars: readonly CandleBar[],
  timeframe: Timeframe,
  logical: number
): number {
  const tfSec = TIMEFRAME_SECONDS[timeframe];
  if (bars.length === 0) {
    return Math.round(Date.now() / 1000 + logical * tfSec);
  }
  if (logical <= 0) {
    return Math.round(bars[0].time + logical * tfSec);
  }
  if (logical >= bars.length - 1) {
    return Math.round(
      bars[bars.length - 1].time + (logical - (bars.length - 1)) * tfSec
    );
  }
  const idx = Math.floor(logical);
  const frac = logical - idx;
  const left = bars[idx];
  const right = bars[Math.min(bars.length - 1, idx + 1)];
  return Math.round(left.time + frac * (right.time - left.time));
}

function timeToTargetLogical(
  bars: readonly CandleBar[],
  timeframe: Timeframe,
  timeSec: number
): number {
  const tfSec = TIMEFRAME_SECONDS[timeframe];
  if (bars.length === 0) return 0;
  if (timeSec <= bars[0].time) {
    return (timeSec - bars[0].time) / tfSec;
  }
  if (timeSec >= bars[bars.length - 1].time) {
    return bars.length - 1 + (timeSec - bars[bars.length - 1].time) / tfSec;
  }
  let lo = 0;
  let hi = bars.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid].time <= timeSec) lo = mid;
    else hi = mid;
  }
  const span = bars[hi].time - bars[lo].time;
  return span > 0 ? lo + (timeSec - bars[lo].time) / span : lo;
}

function collectDrawingBounds(drawings: readonly ChartDrawing[]): {
  minTime: number;
  minPrice: number;
  maxPrice: number;
  hasPrice: boolean;
} {
  let minTime = Infinity;
  let minPrice = Infinity;
  let maxPrice = -Infinity;
  let hasPrice = false;

  const pushTime = (t: number) => {
    if (Number.isFinite(t) && t < minTime) minTime = t;
  };
  const pushPrice = (p: number) => {
    if (Number.isFinite(p)) {
      hasPrice = true;
      if (p < minPrice) minPrice = p;
      if (p > maxPrice) maxPrice = p;
    }
  };

  for (const d of drawings) {
    switch (d.type) {
      case 'hline':
        pushPrice(d.price);
        break;
      case 'vline':
        pushTime(d.time);
        break;
      case 'hray':
      case 'trendline':
      case 'ray':
      case 'rectangle':
        pushTime(d.startTime);
        pushTime(d.endTime);
        pushPrice(d.startPrice);
        pushPrice(d.endPrice);
        break;
      case 'long_position':
      case 'short_position':
        pushTime(d.startTime);
        pushTime(d.endTime);
        pushPrice(d.entryPrice);
        pushPrice(d.targetPrice);
        pushPrice(d.stopPrice);
        break;
      case 'fib_retracement':
        pushTime(d.startTime);
        pushTime(d.endTime);
        pushPrice(d.startPrice);
        pushPrice(d.endPrice);
        break;
      case 'fib_extension':
        pushTime(d.startTime);
        pushTime(d.endTime);
        if (isFiniteNum(d.extTime)) pushTime(d.extTime);
        pushPrice(d.startPrice);
        pushPrice(d.endPrice);
        if (isFiniteNum(d.extPrice)) pushPrice(d.extPrice);
        break;
      case 'brush':
        for (const pt of d.points) {
          pushTime(pt.time);
          pushPrice(pt.price);
        }
        break;
      case 'text':
        pushTime(d.time);
        pushPrice(d.price);
        break;
    }
  }

  return {
    minTime: Number.isFinite(minTime) ? minTime : Math.round(Date.now() / 1000),
    minPrice: hasPrice ? minPrice : 0,
    maxPrice: hasPrice ? maxPrice : 0,
    hasPrice,
  };
}

/**
 * Materializes copied drawings onto a target chart/location:
 * - Translates to `(targetLogical, targetPrice)` when provided
 * - Applies `+5 * pasteSeq` bars and `+16 * pasteSeq` px cascade offset for repeated Ctrl+V
 * - Proportionally scales price spans when pasting across different symbols
 * - Assigns fresh drawing IDs and `targetSymbol`
 */
export function materializePastedDrawings(
  envelope: DrawingClipboardEnvelope,
  target: PasteTargetContext
): ChartDrawing[] {
  const valid = validateEnvelope(envelope);
  if (!valid) return [];

  const {
    targetSymbol,
    targetTimeframe,
    targetBars,
    targetLogical,
    targetPrice,
    visiblePriceSpan,
    paneHeight = 480,
    isLogScale = false,
    pasteSeq = 0,
  } = target;

  const seq = Math.max(0, Math.trunc(pasteSeq));
  const barStepOffset = 5 * seq;
  const pxOffsetY = 16 * seq;
  const tfSec = TIMEFRAME_SECONDS[targetTimeframe];
  const lastBar = targetBars[targetBars.length - 1];

  const bounds = collectDrawingBounds(valid.drawings);
  const srcCenterPrice = bounds.hasPrice
    ? (bounds.minPrice + bounds.maxPrice) * 0.5
    : 0;
  const srcSpan = bounds.hasPrice ? bounds.maxPrice - bounds.minPrice : 0;

  const fallbackPrice = lastBar ? lastBar.close : srcCenterPrice || 1;
  const dstBasePrice =
    targetPrice !== undefined && targetPrice !== null && Number.isFinite(targetPrice)
      ? targetPrice
      : fallbackPrice;

  const safeSpan =
    visiblePriceSpan !== undefined &&
    Number.isFinite(visiblePriceSpan) &&
    visiblePriceSpan > 0
      ? visiblePriceSpan
      : Math.max(Math.abs(dstBasePrice) * 0.02, SYMBOL_MAP[targetSymbol].pipSize * 40);

  const safePaneH = paneHeight > 0 && Number.isFinite(paneHeight) ? paneHeight : 480;
  const priceCascadeDelta = (pxOffsetY / safePaneH) * safeSpan;
  const isCrossSymbol = valid.sourceSymbol !== targetSymbol;

  const mapTime = (srcTime: number): number => {
    const relTime = srcTime - bounds.minTime;
    const srcTfSec = valid.sourceTimeframe
      ? TIMEFRAME_SECONDS[valid.sourceTimeframe]
      : tfSec;
    const relBars = srcTfSec > 0 ? relTime / srcTfSec : relTime / tfSec;

    if (targetLogical !== undefined && targetLogical !== null && Number.isFinite(targetLogical)) {
      return logicalToTargetTime(
        targetBars,
        targetTimeframe,
        targetLogical + barStepOffset + relBars
      );
    }

    if (isCrossSymbol) {
      const anchorLogical = Math.max(0, targetBars.length - 18);
      return logicalToTargetTime(
        targetBars,
        targetTimeframe,
        anchorLogical + barStepOffset + relBars
      );
    }

    // [SIM-MED-23 | sim-7 C-03] Same-symbol paste with no loaded bars: timeToTargetLogical()
    // returns 0 for every anchor, collapsing the time span (startTime === endTime). Keep the
    // original absolute times (+ cascade offset) instead.
    if (targetBars.length === 0) {
      return Math.round(srcTime + barStepOffset * tfSec);
    }
    const origLogical = timeToTargetLogical(targetBars, targetTimeframe, srcTime);
    return logicalToTargetTime(targetBars, targetTimeframe, origLogical + barStepOffset);
  };

  const mapPrice = (srcPrice: number): number => {
    const decimals = SYMBOL_MAP[targetSymbol].decimals;
    let mapped: number;

    if (isCrossSymbol) {
      if (srcSpan <= 1e-12) {
        mapped = dstBasePrice - priceCascadeDelta;
      } else {
        const targetDrawingSpan = safeSpan * 0.32;
        if (isLogScale && srcPrice > 0 && srcCenterPrice > 0 && dstBasePrice > 0) {
          const logSpanRatio = Math.log(Math.max(1e-9, bounds.maxPrice) / Math.max(1e-9, bounds.minPrice));
          const normalized =
            logSpanRatio > 1e-12
              ? (Math.log(srcPrice) - Math.log(srcCenterPrice)) / logSpanRatio
              : 0;
          const targetCenter = Math.max(1e-9, dstBasePrice - priceCascadeDelta);
          const halfRatio = Math.max(1e-6, targetDrawingSpan / Math.max(targetCenter, 1e-9));
          mapped = targetCenter * Math.exp(normalized * Math.log(1 + halfRatio));
        } else {
          const normalized = (srcPrice - srcCenterPrice) / srcSpan;
          mapped = dstBasePrice - priceCascadeDelta + normalized * targetDrawingSpan;
        }
      }
    } else if (
      targetPrice !== undefined &&
      targetPrice !== null &&
      Number.isFinite(targetPrice) &&
      bounds.hasPrice
    ) {
      if (isLogScale && srcPrice > 0 && srcCenterPrice > 0 && dstBasePrice > 0) {
        const targetCenter = Math.max(1e-9, dstBasePrice - priceCascadeDelta);
        mapped = targetCenter * (srcPrice / srcCenterPrice);
      } else {
        mapped = dstBasePrice - priceCascadeDelta + (srcPrice - srcCenterPrice);
      }
    } else {
      if (isLogScale && srcPrice > 0 && dstBasePrice > 0 && safeSpan > 0) {
        const shiftFactor = Math.exp(-pxOffsetY / safePaneH * 0.2);
        mapped = srcPrice * shiftFactor;
      } else {
        mapped = srcPrice - priceCascadeDelta;
      }
    }

    const factor = Math.pow(10, Math.min(8, decimals + 1));
    return Math.round(mapped * factor) / factor;
  };

  const now = Date.now();
  // [VISUAL-ORDER | kullanıcı geri bildirimi 2026-11-27] Yapıştırılan kopya kaynağın eski zIndex'ini
  // taşırsa diğer çizimlerin altına gömülebilir; zIndex atılır → yeni çizim gibi en üstte görünür.
  return valid.drawings.map((rawOrig): ChartDrawing => {
    const { zIndex: _droppedZIndex, ...origRest } = rawOrig as ChartDrawing & { zIndex?: number };
    void _droppedZIndex;
    const orig = origRest as typeof rawOrig;
    const id = createDrawingId();
    switch (orig.type) {
      case 'hline': {
        const next: HorizontalLineDrawing = {
          ...orig,
          id,
          symbol: targetSymbol,
          price: mapPrice(orig.price),
          createdAt: now,
          updatedAt: now,
        };
        return next;
      }
      case 'vline': {
        const next: VerticalLineDrawing = {
          ...orig,
          id,
          symbol: targetSymbol,
          time: mapTime(orig.time),
          createdAt: now,
          updatedAt: now,
        };
        return next;
      }
      case 'hray':
      case 'trendline':
      case 'ray': {
        const startPrice = mapPrice(orig.startPrice);
        const endPrice = orig.type === 'hray' ? startPrice : mapPrice(orig.endPrice);
        const next: TrendLineDrawing = {
          ...orig,
          id,
          symbol: targetSymbol,
          startTime: mapTime(orig.startTime),
          endTime: mapTime(orig.endTime),
          startPrice,
          endPrice,
          createdAt: now,
          updatedAt: now,
        };
        return next;
      }
      case 'rectangle': {
        const next: RectangleDrawing = {
          ...orig,
          id,
          symbol: targetSymbol,
          startTime: mapTime(orig.startTime),
          endTime: mapTime(orig.endTime),
          startPrice: mapPrice(orig.startPrice),
          endPrice: mapPrice(orig.endPrice),
          createdAt: now,
          updatedAt: now,
        };
        return next;
      }
      case 'long_position':
      case 'short_position': {
        const next: PositionDrawing = {
          ...orig,
          id,
          symbol: targetSymbol,
          startTime: mapTime(orig.startTime),
          endTime: mapTime(orig.endTime),
          entryPrice: mapPrice(orig.entryPrice),
          targetPrice: mapPrice(orig.targetPrice),
          stopPrice: mapPrice(orig.stopPrice),
          createdAt: now,
          updatedAt: now,
        };
        return next;
      }
      case 'fib_retracement':
      case 'fib_extension': {
        const next: FibDrawing = {
          ...orig,
          id,
          symbol: targetSymbol,
          startTime: mapTime(orig.startTime),
          endTime: mapTime(orig.endTime),
          startPrice: mapPrice(orig.startPrice),
          endPrice: mapPrice(orig.endPrice),
          extTime: isFiniteNum(orig.extTime) ? mapTime(orig.extTime) : undefined,
          extPrice: isFiniteNum(orig.extPrice) ? mapPrice(orig.extPrice) : undefined,
          levels: orig.levels.map((l) => ({ ...l })),
          createdAt: now,
          updatedAt: now,
        };
        return next;
      }
      case 'brush': {
        const next: BrushDrawing = {
          ...orig,
          id,
          symbol: targetSymbol,
          points: orig.points.map((pt) => ({
            time: mapTime(pt.time),
            price: mapPrice(pt.price),
          })),
          createdAt: now,
          updatedAt: now,
        };
        return next;
      }
      case 'text': {
        const next: TextDrawing = {
          ...orig,
          id,
          symbol: targetSymbol,
          time: mapTime(orig.time),
          price: mapPrice(orig.price),
          createdAt: now,
          updatedAt: now,
        };
        return next;
      }
    }
  });
}

const NUMERIC_PRICE_PATTERN = /^[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/;

/**
 * Fallback helper converting plain clipboard text into either an H-Line (if numeric price)
 * or a Text note drawing at `(targetTime, targetPrice)`.
 */
export function createDrawingFromPlainClipboardText(
  rawText: string,
  ctx: {
    symbol: SymbolId;
    time: number;
    price: number;
  }
): ChartDrawing | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  const candidate = trimmed.replace(/\s+/g, '');
  if (NUMERIC_PRICE_PATTERN.test(candidate)) {
    const parsedPrice = Number(candidate.replace(/,/g, ''));
    if (Number.isFinite(parsedPrice) && parsedPrice > 0) {
      const hline: HorizontalLineDrawing = {
        id: createDrawingId(),
        type: 'hline',
        symbol: ctx.symbol,
        price: parsedPrice,
        color: DRAWING_COLORS.hline,
        lineWidth: 1.5,
        lineStyle: 'solid',
        showPriceLabel: true,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      return hline;
    }
  }

  const note: TextDrawing = {
    id: createDrawingId(),
    type: 'text',
    symbol: ctx.symbol,
    time: ctx.time,
    price: ctx.price,
    text: trimmed.slice(0, 500),
    color: DRAWING_COLORS.text,
    fontSize: 13,
    showBackground: true,
    showBorder: true,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  return note;
}
