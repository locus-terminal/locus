/**
 * Pure, 0-allocation-friendly 2D geometry, pixel-snapping, path simplification,
 * Fibonacci projection, measurement formatting, and canvas text layout helpers.
 *
 * Kept dependency-free so primitives, drawing engines, and tests can use it
 * without coupling to chart or market store modules.
 */

/** 2D point in CSS/media or generic numeric space. */
export interface Point2D {
  x: number;
  y: number;
}

/** Bitmap-space coordinate span matching Lightweight Charts' fillRect alignment. */
export interface BitmapPositionLength {
  /** Starting coordinate in device/bitmap pixels. */
  position: number;
  /** Span length in device/bitmap pixels. */
  length: number;
}

/** Clipped 2D segment coordinates `[cx0, cy0, cx1, cy1]`. */
export type LineSegmentTuple = [number, number, number, number];

/** Cached wrapped-text layout metrics for canvas rendering. */
export interface WrappedTextLayout {
  readonly lines: readonly string[];
  readonly lineWidths: readonly number[];
  readonly maxLineWidth: number;
  readonly lineHeightPx: number;
  readonly totalHeightPx: number;
}

/** Bounded LRU-style cache for wrapped canvas text layouts. */
export interface TextLayoutCache {
  getLayout(
    measureFn: (text: string) => number,
    text: string,
    maxWidthPx: number,
    lineHeightPx: number,
    fontKey?: string
  ): WrappedTextLayout;
  clear(): void;
}

const SQRT2_MINUS_1 = Math.SQRT2 - 1;
const MIN_TRIANGLE_AREA2 = 1e-9;
const ZERO_VEC_EPS_SQ = 1e-24;

// ---------------------------------------------------------------------------
// 1. Pixel-perfect HiDPI helpers (Lightweight Charts alignment)
// ---------------------------------------------------------------------------

/**
 * Computes pixel-aligned bitmap `{ position, length }` for a horizontal or
 * vertical line centered on `mediaCoord` (matching Lightweight Charts).
 */
export function positionsLine(
  mediaCoord: number,
  pixelRatio: number,
  widthMedia = 1,
  widthIsBitmap = false,
  out?: BitmapPositionLength
): BitmapPositionLength {
  const ratio = Number.isFinite(pixelRatio) && pixelRatio > 0 ? pixelRatio : 1;
  const scaledPosition = Math.round(ratio * mediaCoord);
  const rawWidth = widthIsBitmap
    ? widthMedia
    : Math.round(widthMedia * ratio);
  const lineBitmapWidth =
    widthMedia > 0 ? Math.max(1, rawWidth) : 0;
  const offset = Math.floor(lineBitmapWidth * 0.5);
  const position = scaledPosition - offset;

  if (out) {
    out.position = position;
    out.length = lineBitmapWidth;
    return out;
  }
  return { position, length: lineBitmapWidth };
}

/**
 * Computes pixel-aligned bitmap `{ position, length }` covering `[pos1Media, pos2Media]`
 * inclusively (matching Lightweight Charts' `positionsBox`).
 */
export function positionsBox(
  pos1Media: number,
  pos2Media: number,
  pixelRatio: number,
  out?: BitmapPositionLength
): BitmapPositionLength {
  const ratio = Number.isFinite(pixelRatio) && pixelRatio > 0 ? pixelRatio : 1;
  const scaled1 = Math.round(ratio * pos1Media);
  const scaled2 = Math.round(ratio * pos2Media);
  const position = scaled1 < scaled2 ? scaled1 : scaled2;
  const length = Math.abs(scaled2 - scaled1) + 1;

  if (out) {
    out.position = position;
    out.length = length;
    return out;
  }
  return { position, length };
}

// ---------------------------------------------------------------------------
// 2. Liang-Barsky 2D segment / ray / infinite-line viewport clipping
// ---------------------------------------------------------------------------

/**
 * Clips a segment, ray, or infinite line defined by `(x0, y0) -> (x1, y1)`
 * against viewport `[0, width] x [0, height]` using Liang-Barsky.
 *
 * Prevents Chromium/Skia Canvas dashed-line hangs and NaN slopes on extreme zoom.
 */
export function clipLineToViewport(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  width: number,
  height: number,
  extendLeft = false,
  extendRight = false,
  out?: LineSegmentTuple
): LineSegmentTuple | null {
  if (
    !Number.isFinite(x0) ||
    !Number.isFinite(y0) ||
    !Number.isFinite(x1) ||
    !Number.isFinite(y1) ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return null;
  }

  const dx = x1 - x0;
  const dy = y1 - y0;

  // Degenerate zero-length anchor pair cannot define a ray direction.
  if (dx * dx + dy * dy <= ZERO_VEC_EPS_SQ) {
    if (x0 >= 0 && x0 <= width && y0 >= 0 && y0 <= height) {
      if (out) {
        out[0] = x0;
        out[1] = y0;
        out[2] = x0;
        out[3] = y0;
        return out;
      }
      return [x0, y0, x0, y0];
    }
    return null;
  }

  let t0 = extendLeft ? -Infinity : 0;
  let t1 = extendRight ? Infinity : 1;

  // Inline 4-edge Liang-Barsky check (no edge-array allocations).
  for (let edge = 0; edge < 4; edge++) {
    let p: number;
    let q: number;
    if (edge === 0) {
      p = -dx;
      q = x0;
    } else if (edge === 1) {
      p = dx;
      q = width - x0;
    } else if (edge === 2) {
      p = -dy;
      q = y0;
    } else {
      p = dy;
      q = height - y0;
    }

    if (p === 0) {
      if (q < 0) return null;
      continue;
    }

    const r = q / p;
    if (p < 0) {
      if (r > t1) return null;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return null;
      if (r < t1) t1 = r;
    }
  }

  if (!Number.isFinite(t0) || !Number.isFinite(t1) || t0 > t1) {
    return null;
  }

  // Clamp tiny IEEE-754 boundary overshoot onto [0, width] x [0, height].
  let cx0 = x0 + t0 * dx;
  let cy0 = y0 + t0 * dy;
  let cx1 = x0 + t1 * dx;
  let cy1 = y0 + t1 * dy;

  if (cx0 < 0) cx0 = 0;
  else if (cx0 > width) cx0 = width;
  if (cy0 < 0) cy0 = 0;
  else if (cy0 > height) cy0 = height;
  if (cx1 < 0) cx1 = 0;
  else if (cx1 > width) cx1 = width;
  if (cy1 < 0) cy1 = 0;
  else if (cy1 > height) cy1 = height;

  if (out) {
    out[0] = cx0;
    out[1] = cy0;
    out[2] = cx1;
    out[3] = cy1;
    return out;
  }
  return [cx0, cy0, cx1, cy1];
}

// ---------------------------------------------------------------------------
// 3. Distance, box hit-test, and Safe Triangle checks
// ---------------------------------------------------------------------------

/**
 * Squared Euclidean distance from point `(px, py)` to segment `(x0, y0)-(x1, y1)`.
 */
export function pointToSegmentDistanceSq(
  px: number,
  py: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number
): number {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const lenSq = dx * dx + dy * dy;

  if (lenSq === 0) {
    const ex = px - x0;
    const ey = py - y0;
    return ex * ex + ey * ey;
  }

  if (!Number.isFinite(lenSq)) {
    const d = pointToSegmentDistance(px, py, x0, y0, x1, y1);
    return d * d;
  }

  let t = ((px - x0) * dx + (py - y0) * dy) / lenSq;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;

  const rx = px - (x0 + t * dx);
  const ry = py - (y0 + t * dy);
  return rx * rx + ry * ry;
}

/**
 * Perpendicular Euclidean distance from point `(px, py)` to segment `(x0, y0)-(x1, y1)`.
 */
export function pointToSegmentDistance(
  px: number,
  py: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number
): number {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const lenSq = dx * dx + dy * dy;

  if (lenSq === 0) {
    return Math.hypot(px - x0, py - y0);
  }

  if (!Number.isFinite(lenSq)) {
    // Scale down extreme coordinates to prevent Infinity / Infinity = NaN.
    const scale = Math.max(Math.abs(dx), Math.abs(dy));
    const sdx = dx / scale;
    const sdy = dy / scale;
    const sLenSq = sdx * sdx + sdy * sdy;
    let t = (((px - x0) / scale) * sdx + ((py - y0) / scale) * sdy) / sLenSq;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
    return Math.hypot(px - (x0 + t * dx), py - (y0 + t * dy));
  }

  let t = ((px - x0) * dx + (py - y0) * dy) / lenSq;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;

  return Math.hypot(px - (x0 + t * dx), py - (y0 + t * dy));
}

/**
 * Checks whether `(px, py)` lies inside the box spanned by `(x0, y0)` and `(x1, y1)`,
 * expanded by `padding` pixels on all sides. Supports any corner ordering.
 */
export function pointInBox(
  px: number,
  py: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  padding = 0
): boolean {
  const minX = (x0 < x1 ? x0 : x1) - padding;
  const maxX = (x0 > x1 ? x0 : x1) + padding;
  const minY = (y0 < y1 ? y0 : y1) - padding;
  const maxY = (y0 > y1 ? y0 : y1) + padding;
  return px >= minX && px <= maxX && py >= minY && py <= maxY;
}

/**
 * Checks whether `(px, py)` lies inside rectangle `(left, top, width, height)`
 * expanded by `padding` pixels on all sides.
 */
export function pointInRect(
  px: number,
  py: number,
  left: number,
  top: number,
  width: number,
  height: number,
  padding = 0
): boolean {
  const right = left + width;
  const bottom = top + height;
  return pointInBox(px, py, left, top, right, bottom, padding);
}

/**
 * Safe Triangle point-in-triangle check for context submenu hover corridors.
 * Returns `false` for degenerate (zero-area/collinear) triangles.
 */
export function isPointInTriangle(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number
): boolean {
  const area2 = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  if (!(Math.abs(area2) > MIN_TRIANGLE_AREA2)) {
    return false;
  }

  const d1 = (px - bx) * (ay - by) - (ax - bx) * (py - by);
  const d2 = (px - cx) * (by - cy) - (bx - cx) * (py - cy);
  const d3 = (px - ax) * (cy - ay) - (cx - ax) * (py - ay);

  const hasNeg = d1 < 0 || d2 < 0 || d3 < 0;
  const hasPos = d1 > 0 || d2 > 0 || d3 > 0;
  return !(hasNeg && hasPos);
}

// ---------------------------------------------------------------------------
// 4. Pixel-space 45-degree angle lock & square lock
// ---------------------------------------------------------------------------

/**
 * Snaps `(x, y)` relative to `(anchorX, anchorY)` onto the nearest 45-degree
 * ray (0, 45, 90, 135, 180 deg) via orthogonal projection in pixel space.
 */
export function lockAngle45(
  anchorX: number,
  anchorY: number,
  x: number,
  y: number,
  out?: Point2D
): Point2D {
  const dx = x - anchorX;
  const dy = y - anchorY;
  const adx = Math.abs(dx);
  const ady = Math.abs(dy);

  let rx: number;
  let ry: number;

  if (adx === 0 && ady === 0) {
    rx = anchorX;
    ry = anchorY;
  } else if (ady <= adx * SQRT2_MINUS_1) {
    rx = x;
    ry = anchorY;
  } else if (adx <= ady * SQRT2_MINUS_1) {
    rx = anchorX;
    ry = y;
  } else {
    const proj = (adx + ady) * 0.5;
    rx = anchorX + (dx >= 0 ? proj : -proj);
    ry = anchorY + (dy >= 0 ? proj : -proj);
  }

  if (out) {
    out.x = rx;
    out.y = ry;
    return out;
  }
  return { x: rx, y: ry };
}

/**
 * Constrains `(x, y)` relative to `(anchorX, anchorY)` into a pixel-space square,
 * optionally clamped within `[0, maxWidth] x [0, maxHeight]`.
 */
export function lockSquareCorner(
  anchorX: number,
  anchorY: number,
  x: number,
  y: number,
  maxWidth?: number,
  maxHeight?: number,
  out?: Point2D
): Point2D {
  const dx = x - anchorX;
  const dy = y - anchorY;
  const dirX = dx >= 0 ? 1 : -1;
  const dirY = dy >= 0 ? 1 : -1;
  let side = Math.max(Math.abs(dx), Math.abs(dy));

  if (maxWidth !== undefined && Number.isFinite(maxWidth)) {
    const maxX = dirX > 0 ? maxWidth - anchorX : anchorX;
    side = Math.min(side, Math.max(0, maxX));
  }
  if (maxHeight !== undefined && Number.isFinite(maxHeight)) {
    const maxY = dirY > 0 ? maxHeight - anchorY : anchorY;
    side = Math.min(side, Math.max(0, maxY));
  }

  const rx = anchorX + dirX * side;
  const ry = anchorY + dirY * side;

  if (out) {
    out.x = rx;
    out.y = ry;
    return out;
  }
  return { x: rx, y: ry };
}

// ---------------------------------------------------------------------------
// 5. Two-stage Brush / Freehand path thinning
// ---------------------------------------------------------------------------

/**
 * Online brush point filter: accepts `(x, y)` only when its squared distance
 * from `(lastX, lastY)` is at least `minDistSq` (default `6.25` = `2.5^2` px).
 */
export function shouldAcceptBrushPoint(
  lastX: number,
  lastY: number,
  x: number,
  y: number,
  minDistSq = 6.25
): boolean {
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    return false;
  }
  if (!Number.isFinite(lastX) || !Number.isFinite(lastY)) {
    return true;
  }
  const dx = x - lastX;
  const dy = y - lastY;
  return dx * dx + dy * dy >= minDistSq;
}

/**
 * Iterative, stack-based Ramer-Douglas-Peucker path simplification.
 * Never uses recursion, preventing call-stack overflow on long freehand strokes.
 */
export function simplifyPointsRDP<T extends Point2D>(
  points: readonly T[],
  epsilon = 1.5
): T[] {
  const n = points.length;
  if (n <= 2 || !Number.isFinite(epsilon) || epsilon <= 0) {
    return points.slice();
  }

  const epsSq = epsilon * epsilon;
  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[n - 1] = 1;

  // Flat [start, end, ...] index stack avoids tuple allocation per push.
  const stack: number[] = [0, n - 1];

  while (stack.length > 0) {
    const end = stack.pop()!;
    const start = stack.pop()!;
    if (end - start <= 1) continue;

    const pStart = points[start];
    const pEnd = points[end];
    const dx = pEnd.x - pStart.x;
    const dy = pEnd.y - pStart.y;
    const lenSq = dx * dx + dy * dy;

    let maxDistSq = -1;
    let maxIdx = -1;

    if (lenSq <= ZERO_VEC_EPS_SQ) {
      for (let i = start + 1; i < end; i++) {
        const pt = points[i];
        const ex = pt.x - pStart.x;
        const ey = pt.y - pStart.y;
        const dSq = ex * ex + ey * ey;
        if (dSq > maxDistSq) {
          maxDistSq = dSq;
          maxIdx = i;
        }
      }
    } else {
      const invLenSq = 1 / lenSq;
      for (let i = start + 1; i < end; i++) {
        const pt = points[i];
        const px = pt.x - pStart.x;
        const py = pt.y - pStart.y;
        let t = (px * dx + py * dy) * invLenSq;
        if (t < 0) t = 0;
        else if (t > 1) t = 1;
        const rx = px - t * dx;
        const ry = py - t * dy;
        const dSq = rx * rx + ry * ry;
        if (dSq > maxDistSq) {
          maxDistSq = dSq;
          maxIdx = i;
        }
      }
    }

    if (maxIdx !== -1 && maxDistSq > epsSq) {
      keep[maxIdx] = 1;
      if (maxIdx - start > 1) {
        stack.push(start, maxIdx);
      }
      if (end - maxIdx > 1) {
        stack.push(maxIdx, end);
      }
    }
  }

  const simplified: T[] = [];
  for (let i = 0; i < n; i++) {
    if (keep[i] === 1) {
      simplified.push(points[i]);
    }
  }
  return simplified;
}

// ---------------------------------------------------------------------------
// 6. Fibonacci Retracement & Trend-Based Extension price projections
// ---------------------------------------------------------------------------

function interpolateFibLinear(
  start: number,
  end: number,
  ratio: number
): number {
  if (ratio === 0) return start;
  if (ratio === 1) return end;
  if (start === end) return start;
  return start + ratio * (end - start);
}

function interpolateFibLog(
  logStart: number,
  logEnd: number,
  startPrice: number,
  endPrice: number,
  ratio: number
): number {
  if (!Number.isFinite(ratio)) return startPrice;
  if (ratio === 0) return startPrice;
  if (ratio === 1) return endPrice;
  if (startPrice === endPrice) return startPrice;
  // [SIM-LOW-06 | sim-7 G-08] Clamp Math.exp exponent to [-50, 50] to keep log-scale Fib prices finite
  const rawExp = logStart + ratio * (logEnd - logStart);
  const clampedExp = Number.isFinite(rawExp)
    ? Math.max(-50, Math.min(50, rawExp))
    : rawExp > 0
      ? 50
      : -50;
  const result = Math.exp(clampedExp);
  return Number.isFinite(result) ? result : startPrice;
}

/**
 * Computes Fibonacci Retracement level price(s) between anchor prices `p1` and `p2`.
 * When `reverse` is false, level `0` sits at `p2` and level `1` sits at `p1`.
 * Log-scale requires `p1 > 0 && p2 > 0`; otherwise falls back to linear scale.
 */
export function computeFibRetracementPrices(
  p1: number,
  p2: number,
  ratio: number,
  useLogScale?: boolean,
  reverse?: boolean
): number;
export function computeFibRetracementPrices(
  p1: number,
  p2: number,
  ratios: readonly number[],
  useLogScale?: boolean,
  reverse?: boolean
): number[];
export function computeFibRetracementPrices(
  p1: number,
  p2: number,
  ratioOrRatios: number | readonly number[],
  useLogScale = false,
  reverse = false
): number | number[] {
  const start = reverse ? p1 : p2;
  const end = reverse ? p2 : p1;
  const canUseLog =
    useLogScale &&
    Number.isFinite(p1) &&
    Number.isFinite(p2) &&
    p1 > 0 &&
    p2 > 0;

  if (typeof ratioOrRatios === 'number') {
    if (!canUseLog) {
      return interpolateFibLinear(start, end, ratioOrRatios);
    }
    return interpolateFibLog(
      Math.log(start),
      Math.log(end),
      start,
      end,
      ratioOrRatios
    );
  }

  const count = ratioOrRatios.length;
  const out = new Array<number>(count);
  if (!canUseLog) {
    for (let i = 0; i < count; i++) {
      out[i] = interpolateFibLinear(start, end, ratioOrRatios[i]);
    }
    return out;
  }

  const logStart = Math.log(start);
  const logEnd = Math.log(end);
  for (let i = 0; i < count; i++) {
    out[i] = interpolateFibLog(logStart, logEnd, start, end, ratioOrRatios[i]);
  }
  return out;
}

/**
 * Computes Trend-Based Fibonacci Extension level price(s) projecting wave `p1 -> p2`
 * from retracement anchor `p3`.
 * Log-scale requires `p1 > 0 && p2 > 0 && p3 > 0`; otherwise falls back to linear.
 */
export function computeFibExtensionPrices(
  p1: number,
  p2: number,
  p3: number,
  ratio: number,
  useLogScale?: boolean,
  reverse?: boolean
): number;
export function computeFibExtensionPrices(
  p1: number,
  p2: number,
  p3: number,
  ratios: readonly number[],
  useLogScale?: boolean,
  reverse?: boolean
): number[];
export function computeFibExtensionPrices(
  p1: number,
  p2: number,
  p3: number,
  ratioOrRatios: number | readonly number[],
  useLogScale = false,
  reverse = false
): number | number[] {
  const canUseLog =
    useLogScale &&
    Number.isFinite(p1) &&
    Number.isFinite(p2) &&
    Number.isFinite(p3) &&
    p1 > 0 &&
    p2 > 0 &&
    p3 > 0;

  if (!canUseLog) {
    const base0 = p3;
    const base1 = p3 + (p2 - p1);
    const start = reverse ? base1 : base0;
    const end = reverse ? base0 : base1;

    if (typeof ratioOrRatios === 'number') {
      return interpolateFibLinear(start, end, ratioOrRatios);
    }

    const count = ratioOrRatios.length;
    const out = new Array<number>(count);
    for (let i = 0; i < count; i++) {
      out[i] = interpolateFibLinear(start, end, ratioOrRatios[i]);
    }
    return out;
  }

  const lp1 = Math.log(p1);
  const lp2 = Math.log(p2);
  const lp3 = Math.log(p3);
  const lBase0 = lp3;
  const lBase1 = lp3 + (lp2 - lp1);
  const base0 = p3;
  // [SIM-LOW-06 | sim-7 G-08] Clamp exponent to [-50, 50] for finite base1 in log-scale Fib extension
  const base1 =
    p1 === p2
      ? p3
      : Math.exp(Math.max(-50, Math.min(50, lBase1)));
  const logStart = reverse ? lBase1 : lBase0;
  const logEnd = reverse ? lBase0 : lBase1;
  const startPrice = reverse ? base1 : base0;
  const endPrice = reverse ? base0 : base1;

  if (typeof ratioOrRatios === 'number') {
    return interpolateFibLog(
      logStart,
      logEnd,
      startPrice,
      endPrice,
      ratioOrRatios
    );
  }

  const count = ratioOrRatios.length;
  const out = new Array<number>(count);
  for (let i = 0; i < count; i++) {
    out[i] = interpolateFibLog(
      logStart,
      logEnd,
      startPrice,
      endPrice,
      ratioOrRatios[i]
    );
  }
  return out;
}

// ---------------------------------------------------------------------------
// 7. Ruler / Measure formatting helpers
// ---------------------------------------------------------------------------

/**
 * Formats an elapsed duration in seconds into compact TradingView Ruler text
 * (e.g. `45s`, `15m`, `4h 30m`, `3d 4h`, `1y 2M`).
 */
export function formatMeasureDuration(seconds: number): string {
  if (!Number.isFinite(seconds)) return '0s';
  const total = Math.abs(Math.round(seconds));
  if (total < 60) return `${total}s`;

  if (total < 3600) {
    const mins = Math.floor(total / 60);
    const secs = total % 60;
    return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;
  }

  if (total < 86400) {
    const hours = Math.floor(total / 3600);
    const mins = Math.floor((total % 3600) / 60);
    return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
  }

  const totalDays = Math.floor(total / 86400);
  if (totalDays < 365) {
    const hours = Math.floor((total % 86400) / 3600);
    return hours > 0 ? `${totalDays}d ${hours}h` : `${totalDays}d`;
  }

  const years = Math.floor(totalDays / 365);
  const remDays = totalDays % 365;
  const months = Math.floor(remDays / 30);
  if (months > 0) return `${years}y ${months}M`;
  return remDays > 0 ? `${years}y ${remDays}d` : `${years}y`;
}

/**
 * Formats a signed price difference in instrument units (`pips`, `ticks`, `pts`)
 * using `unitSize` and decimal `precision`, suppressing `-0` artifacts.
 */
export function formatMeasureUnits(
  deltaPrice: number,
  unitSize: number,
  unitType = 'pips',
  precision = 1
): string {
  const safePrecision = Number.isFinite(precision)
    ? Math.max(0, Math.min(8, Math.trunc(precision)))
    : 1;
  const safeUnit = Number.isFinite(unitSize) && unitSize > 0 ? unitSize : 1;
  const rawUnits = Number.isFinite(deltaPrice) ? deltaPrice / safeUnit : 0;
  const absRounded = Math.abs(rawUnits).toFixed(safePrecision);
  const isZero = Number(absRounded) === 0;
  const sign = isZero ? '' : rawUnits > 0 ? '+' : '-';
  const suffix = unitType ? ` ${unitType}` : '';
  return `${sign}${absRounded}${suffix}`;
}

// ---------------------------------------------------------------------------
// 8. Canvas text wrapping & cached layout computation
// ---------------------------------------------------------------------------

function adjustSurrogateBoundary(text: string, start: number, end: number): number {
  if (end <= start + 1 || end >= text.length) return end;
  const code = text.charCodeAt(end - 1);
  if (code >= 0xd800 && code <= 0xdbff) {
    return end - 1;
  }
  return end;
}

/**
 * Wraps `text` into lines that fit within `maxWidthPx` using `measureFn`,
 * preserving explicit newlines and breaking oversized tokens via binary search.
 */
export function wrapCanvasTextLines(
  measureFn: (text: string) => number,
  text: string,
  maxWidthPx: number
): string[] {
  const normalized = text.replace(/\r\n?/g, '\n');
  const paragraphs = normalized.split('\n');

  if (!Number.isFinite(maxWidthPx) || maxWidthPx <= 0) {
    return paragraphs;
  }

  const lines: string[] = [];

  for (let p = 0; p < paragraphs.length; p++) {
    const paragraph = paragraphs[p];
    if (paragraph.length === 0) {
      lines.push('');
      continue;
    }

    const words = paragraph.split(' ');
    let currentLine = '';

    for (let w = 0; w < words.length; w++) {
      const word = words[w];
      const candidate =
        currentLine.length === 0 ? word : `${currentLine} ${word}`;

      if (measureFn(candidate) <= maxWidthPx) {
        currentLine = candidate;
        continue;
      }

      if (currentLine.length > 0) {
        lines.push(currentLine);
        currentLine = '';
      }

      if (word.length === 0 || measureFn(word) <= maxWidthPx) {
        currentLine = word;
        continue;
      }

      // Single token exceeds maxWidthPx: split by character using binary search.
      let offset = 0;
      while (offset < word.length) {
        let lo = offset + 1;
        let hi = word.length;
        let fitEnd = offset + 1;

        while (lo <= hi) {
          const mid = (lo + hi) >> 1;
          if (measureFn(word.slice(offset, mid)) <= maxWidthPx) {
            fitEnd = mid;
            lo = mid + 1;
          } else {
            hi = mid - 1;
          }
        }

        fitEnd = adjustSurrogateBoundary(word, offset, fitEnd);
        if (fitEnd < word.length) {
          lines.push(word.slice(offset, fitEnd));
          offset = fitEnd;
        } else {
          currentLine = word.slice(offset);
          break;
        }
      }
    }

    lines.push(currentLine);
  }

  return lines;
}

/**
 * Computes wrapped lines and bounding box metrics (`maxLineWidth`, `totalHeightPx`),
 * optionally caching the result in `cache` to avoid per-frame `measureText` churn.
 */
export function computeWrappedTextLayout(
  measureFn: (text: string) => number,
  text: string,
  maxWidthPx: number,
  lineHeightPx: number,
  cache?: TextLayoutCache,
  fontKey?: string
): WrappedTextLayout {
  if (cache) {
    return cache.getLayout(measureFn, text, maxWidthPx, lineHeightPx, fontKey);
  }

  const lines = wrapCanvasTextLines(measureFn, text, maxWidthPx);
  const lineWidths = new Array<number>(lines.length);
  let maxLineWidth = 0;
  for (let i = 0; i < lines.length; i++) {
    const w = measureFn(lines[i]);
    lineWidths[i] = w;
    if (w > maxLineWidth) maxLineWidth = w;
  }

  const safeLineHeight =
    Number.isFinite(lineHeightPx) && lineHeightPx > 0 ? lineHeightPx : 16;

  return {
    lines,
    lineWidths,
    maxLineWidth,
    lineHeightPx: safeLineHeight,
    totalHeightPx: lines.length * safeLineHeight,
  };
}

/**
 * Creates a bounded cache for `computeWrappedTextLayout` keyed by font, wrap width,
 * line height, and text content.
 */
export function createTextLayoutCache(maxEntries = 128): TextLayoutCache {
  const map = new Map<string, WrappedTextLayout>();
  const limit = Math.max(8, Math.trunc(maxEntries));

  return {
    getLayout(measureFn, text, maxWidthPx, lineHeightPx, fontKey = '') {
      const widthKey = Number.isFinite(maxWidthPx) ? Math.round(maxWidthPx) : -1;
      const key = `${fontKey}\0${widthKey}\0${lineHeightPx}\0${text}`;
      const existing = map.get(key);
      if (existing) {
        // Refresh insertion order for simple LRU eviction.
        map.delete(key);
        map.set(key, existing);
        return existing;
      }

      const layout = computeWrappedTextLayout(
        measureFn,
        text,
        maxWidthPx,
        lineHeightPx
      );
      if (map.size >= limit) {
        const oldestKey = map.keys().next().value;
        if (oldestKey !== undefined) {
          map.delete(oldestKey);
        }
      }
      map.set(key, layout);
      return layout;
    },
    clear() {
      map.clear();
    },
  };
}
