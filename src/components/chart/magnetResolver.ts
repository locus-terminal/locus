/**
 * TradingView 1:1 Magnet & Angle-Lock Resolver Engine.
 *
 * Implements single-column bar locking with 1D vertical CSS-pixel distance
 * comparison against visible OHLC / value / indicator candidates, preserving
 * raw candidate prices without coordinate-to-price round-trip drift.
 */

/** User-selected magnet attraction strength. */
export type MagnetStrength = 'weak' | 'strong';

/** Effective magnet mode after applying tool exclusions, interaction mode, and modifier overrides. */
export type EffectiveMagnetMode = 'off' | 'weak' | 'strong';

/** Pointer input modality used to select the appropriate weak-magnet snap threshold. */
export type PointerDeviceType = 'mouse' | 'pen' | 'touch';

/** Drawing interaction phase currently in progress. */
export type InteractionMode = 'place-point' | 'drag-anchor' | 'drag-body';

/** Source series/field that produced a magnet snap candidate. */
export type SnapCandidateSource = 'high' | 'low' | 'close' | 'open' | 'value' | 'indicator';

/** Persistent magnet toolbar state (strength and indicator snapping remain independent of enabled). */
export interface MagnetState {
  enabled: boolean;
  strength: MagnetStrength;
  snapToIndicators: boolean;
}

/** Tunable thresholds and modifier behavior for magnet resolution. */
export interface MagnetConfig {
  weakMouseRadiusPx: number;
  weakTouchRadiusPx: number;
  shiftBodyLockDeadzonePx: number;
  ctrlActivatesStrongWhenOff: boolean;
}

/** Default TradingView-aligned magnet configuration. */
export const DEFAULT_MAGNET_CONFIG: MagnetConfig = {
  weakMouseRadiusPx: 60, // [2026-11-29] 20 → 60
  weakTouchRadiusPx: 60, // fareden küçük kalmasın
  shiftBodyLockDeadzonePx: 10,
  ctrlActivatesStrongWhenOff: true,
};

/** Visible bar values (OHLC for candlesticks/bars, or single value for line/area series). */
export interface DisplayedBarData {
  time: number | string;
  open?: number;
  high?: number;
  low?: number;
  close?: number;
  value?: number;
}

/** A single price snap candidate on the target bar column. */
export interface MagnetCandidate {
  price: number;
  source: SnapCandidateSource;
  label?: string;
}

/** Resolved chart anchor point in both logical/price and CSS pixel coordinates. */
export interface AnchorPoint {
  barIndex: number;
  time: number | string | null;
  futureBarDiff?: number;
  price: number;
  x: number;
  y: number;
}

/** Result returned by {@link resolveMagnetPoint} including snap metadata. */
export interface SnappedPointResult extends AnchorPoint {
  snapped: boolean;
  snapSource: SnapCandidateSource | 'shift-angle' | null;
  distancePx: number | null;
}

/** Adapter abstracting chart coordinate conversions and visible bar/indicator lookups. */
export interface ChartCoordinateAdapter {
  coordinateToLogical(cssX: number): number | null;
  logicalToCoordinate(barIndex: number): number | null;
  priceToCoordinate(price: number): number | null;
  coordinateToPrice(cssY: number): number | null;
  getDisplayedPrimaryBar(paneId: string, barIndex: number): DisplayedBarData | null;
  getVisibleIndicatorValues(paneId: string, barIndex: number): Array<{ value: number; label?: string }>;
}

/** Input parameters for resolving a pointer position against magnet and Shift angle-lock rules. */
export interface ResolveInput {
  paneId: string;
  toolKind: string;
  interactionMode: InteractionMode;
  cursorCssX: number;
  cursorCssY: number;
  pointerType: PointerDeviceType;
  ctrlOrMetaKey: boolean;
  shiftKey: boolean;
  shiftAngleOrigin?: AnchorPoint | null;
  supportsAngleLock?: boolean;
  isSinglePriceLineTool?: boolean;
}

const FREEHAND_EXCLUDED_TOOLS = new Set([
  'brush',
  'highlighter',
  'anchored-text',
  'anchored-note',
]);

/**
 * Determines the effective magnet mode for the current tool, interaction phase, and Ctrl/Meta modifier.
 */
export function getEffectiveMagnetMode(
  state: MagnetState,
  input: Pick<ResolveInput, 'toolKind' | 'interactionMode' | 'ctrlOrMetaKey' | 'isSinglePriceLineTool'>,
  config: MagnetConfig = DEFAULT_MAGNET_CONFIG
): EffectiveMagnetMode {
  if (FREEHAND_EXCLUDED_TOOLS.has(input.toolKind)) return 'off';
  if (input.interactionMode === 'drag-body' && !input.isSinglePriceLineTool) return 'off';
  if (state.enabled) return input.ctrlOrMetaKey ? 'off' : state.strength;
  if (input.ctrlOrMetaKey) return config.ctrlActivatesStrongWhenOff ? 'strong' : state.strength;
  return 'off';
}

function collectBarCandidates(
  adapter: ChartCoordinateAdapter,
  paneId: string,
  barIndex: number,
  includeIndicators: boolean
): { bar: DisplayedBarData | null; candidates: MagnetCandidate[] } {
  const bar = adapter.getDisplayedPrimaryBar(paneId, barIndex);
  const candidates: MagnetCandidate[] = [];
  if (bar) {
    const isOhlc =
      Number.isFinite(bar.high) &&
      Number.isFinite(bar.low) &&
      Number.isFinite(bar.open) &&
      Number.isFinite(bar.close);
    if (isOhlc) {
      candidates.push(
        { price: bar.high as number, source: 'high' },
        { price: bar.low as number, source: 'low' },
        { price: bar.close as number, source: 'close' },
        { price: bar.open as number, source: 'open' }
      );
    } else if (Number.isFinite(bar.value)) {
      candidates.push({ price: bar.value as number, source: 'value' });
    } else if (Number.isFinite(bar.close)) {
      candidates.push({ price: bar.close as number, source: 'close' });
    }
  }
  if (includeIndicators) {
    for (const item of adapter.getVisibleIndicatorValues(paneId, barIndex)) {
      if (Number.isFinite(item.value)) {
        candidates.push({ price: item.value, source: 'indicator', label: item.label });
      }
    }
  }
  return { bar, candidates };
}

/**
 * Resolves the cursor CSS coordinates into a chart anchor point, applying Shift 45-degree
 * angle locking (when supported) or single-column 1D vertical OHLC/indicator magnet snapping.
 * Returns `null` when the chart coordinate adapter cannot map the cursor position.
 */
export function resolveMagnetPoint(
  adapter: ChartCoordinateAdapter,
  state: MagnetState,
  input: ResolveInput,
  config: MagnetConfig = DEFAULT_MAGNET_CONFIG
): SnappedPointResult | null {
  const rawLogical = adapter.coordinateToLogical(input.cursorCssX);
  if (rawLogical === null || !Number.isFinite(rawLogical)) return null;

  const barIndex = Math.round(rawLogical);
  const barCenterX = adapter.logicalToCoordinate(barIndex) ?? input.cursorCssX;
  const fallbackPrice = adapter.coordinateToPrice(input.cursorCssY);
  if (fallbackPrice === null || !Number.isFinite(fallbackPrice)) return null;

  if (
    input.shiftKey &&
    input.supportsAngleLock &&
    input.shiftAngleOrigin &&
    input.interactionMode !== 'drag-body'
  ) {
    const origin = input.shiftAngleOrigin;
    const dx = barCenterX - origin.x;
    const dy = input.cursorCssY - origin.y;
    const step = Math.PI / 4;
    const snappedAngle = Math.round(Math.atan2(dy, dx) / step) * step;
    const snappedDeg = ((Math.round((snappedAngle * 180) / Math.PI) % 180) + 180) % 180;

    if (snappedDeg === 0) {
      const barAtX = adapter.getDisplayedPrimaryBar(input.paneId, barIndex);
      return {
        barIndex,
        time: barAtX?.time ?? null,
        price: origin.price,
        x: barCenterX,
        y: origin.y,
        snapped: true,
        snapSource: 'shift-angle',
        distancePx: Math.abs(input.cursorCssY - origin.y),
      };
    }
    if (snappedDeg === 90) {
      return {
        barIndex: origin.barIndex,
        time: origin.time,
        price: fallbackPrice,
        x: origin.x,
        y: input.cursorCssY,
        snapped: true,
        snapSource: 'shift-angle',
        distancePx: Math.abs(barCenterX - origin.x),
      };
    }
    const targetY = origin.y + dx * Math.tan(snappedAngle);
    const diagPrice = adapter.coordinateToPrice(targetY) ?? fallbackPrice;
    const barAtX = adapter.getDisplayedPrimaryBar(input.paneId, barIndex);
    return {
      barIndex,
      time: barAtX?.time ?? null,
      price: diagPrice,
      x: barCenterX,
      y: targetY,
      snapped: true,
      snapSource: 'shift-angle',
      distancePx: Math.abs(input.cursorCssY - targetY),
    };
  }

  const effectiveMode = getEffectiveMagnetMode(state, input, config);
  const { bar, candidates } = collectBarCandidates(
    adapter,
    input.paneId,
    barIndex,
    state.snapToIndicators || input.paneId !== 'main'
  );

  if (effectiveMode === 'off' || candidates.length === 0) {
    return {
      barIndex,
      time: bar?.time ?? null,
      price: fallbackPrice,
      x: barCenterX,
      y: input.cursorCssY,
      snapped: false,
      snapSource: null,
      distancePx: null,
    };
  }

  let bestCandidate: MagnetCandidate | null = null;
  let bestY = input.cursorCssY;
  let bestDistPx = Infinity;
  for (const cand of candidates) {
    const candY = adapter.priceToCoordinate(cand.price);
    if (candY === null || !Number.isFinite(candY)) continue;
    const distPx = Math.abs(candY - input.cursorCssY);
    if (distPx < bestDistPx) {
      bestDistPx = distPx;
      bestCandidate = cand;
      bestY = candY;
    }
  }

  if (!bestCandidate) {
    return {
      barIndex,
      time: bar?.time ?? null,
      price: fallbackPrice,
      x: barCenterX,
      y: input.cursorCssY,
      snapped: false,
      snapSource: null,
      distancePx: null,
    };
  }

  const thresholdPx =
    input.pointerType === 'touch' ? config.weakTouchRadiusPx : config.weakMouseRadiusPx;
  const shouldSnap = effectiveMode === 'strong' || bestDistPx <= thresholdPx;

  if (!shouldSnap) {
    return {
      barIndex,
      time: bar?.time ?? null,
      price: fallbackPrice,
      x: barCenterX,
      y: input.cursorCssY,
      snapped: false,
      snapSource: null,
      distancePx: bestDistPx,
    };
  }

  return {
    barIndex,
    time: bar?.time ?? null,
    price: bestCandidate.price,
    x: barCenterX,
    y: bestY,
    snapped: true,
    snapSource: bestCandidate.source,
    distancePx: bestDistPx,
  };
}

/**
 * Constrains body-drag translation delta to a single axis (horizontal or vertical)
 * when `Shift` is held beyond the configured deadzone.
 */
export function constrainBodyDragDelta(
  deltaCssX: number,
  deltaCssY: number,
  shiftKey: boolean,
  deadzonePx: number = DEFAULT_MAGNET_CONFIG.shiftBodyLockDeadzonePx
): { dx: number; dy: number } {
  if (!shiftKey) return { dx: deltaCssX, dy: deltaCssY };
  if (Math.hypot(deltaCssX, deltaCssY) < deadzonePx) return { dx: deltaCssX, dy: deltaCssY };
  return Math.abs(deltaCssX) >= Math.abs(deltaCssY)
    ? { dx: deltaCssX, dy: 0 }
    : { dx: 0, dy: deltaCssY };
}
