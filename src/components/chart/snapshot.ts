import type { IChartApi } from 'lightweight-charts';
import { SYMBOL_MAP } from '../../constants/symbols.ts';
import type {
  CandleBar,
  ChartDrawing,
  ChartSettingsV1,
  QuoteTick,
  SymbolId,
  ThemeMode,
  Timeframe,
  TimezoneId,
} from '../../types/market.ts';
import { formatPriceWithSettings, resolveChartColors } from './chartSettings.ts';
import { getChartPalette } from './chartTheme.ts';
import { formatSnapshotTimestamp } from './chartTimezone.ts';
import { renderDrawingsOnCanvas, type ChartGeometryContext } from './drawings.ts';

export type SnapshotExportMode = 'download' | 'copy' | 'both';

export interface SnapshotCaptureParams {
  chart: IChartApi;
  geometry: ChartGeometryContext;
  drawings: readonly ChartDrawing[];
  drawingsVisible: boolean;
  symbol: SymbolId;
  timeframe: Timeframe;
  timezone: TimezoneId;
  theme: ThemeMode;
  quote?: QuoteTick;
  latestBar?: CandleBar;
  settings?: ChartSettingsV1;
  useLogScale?: boolean;
  mode?: SnapshotExportMode;
}

export interface SnapshotResult {
  filename: string;
  copiedToClipboard: boolean;
}

export interface ComposedSnapshot {
  canvas: HTMLCanvasElement;
  filename: string;
  width: number;
  height: number;
  scaleX: number;
  scaleY: number;
}

function isHexOrCssColorLight(color: string): boolean {
  const c = color.trim().toLowerCase();
  let r = 255;
  let g = 255;
  let b = 255;
  if (c.startsWith('#')) {
    const hex = c.slice(1);
    if (hex.length === 3 || hex.length === 4) {
      r = parseInt(hex[0] + hex[0], 16);
      g = parseInt(hex[1] + hex[1], 16);
      b = parseInt(hex[2] + hex[2], 16);
    } else if (hex.length >= 6) {
      r = parseInt(hex.slice(0, 2), 16);
      g = parseInt(hex.slice(2, 4), 16);
      b = parseInt(hex.slice(4, 6), 16);
    }
  } else {
    const match = c.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
    if (match) {
      r = Number(match[1]);
      g = Number(match[2]);
      b = Number(match[3]);
    }
  }
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) {
    return true;
  }
  return 0.299 * r + 0.587 * g + 0.114 * b >= 128;
}

function buildSnapshotFilename(symbol: SymbolId, timeframe: Timeframe): string {
  const nowIso = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const safeSymbol = symbol.replace(/[^A-Za-z0-9_-]/g, '');
  return `${safeSymbol}_${timeframe}_${nowIso}.png`;
}

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Failed to encode PNG snapshot'));
    }, 'image/png');
  });
}

function triggerPngDownload(blob: Blob, filename: string): void {
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 10_000);
}

/**
 * Safari / Chrome / Firefox compatible 3-tier clipboard PNG writer:
 * 1. Synchronous `new ClipboardItem({ 'image/png': blobPromise })` inside user gesture (Safari + Chromium)
 * 2. Fallback awaiting resolved `Blob` for browsers (e.g. Firefox) that throw `TypeError` on Promise values
 * 3. Graceful `false` return without ever calling `navigator.permissions.query('clipboard-write')`
 */
async function writePngPromiseToClipboard(blobPromise: Promise<Blob>): Promise<boolean> {
  // [SIM-MED-26 | sim-8 SN-07] Prevent UnhandledPromiseRejection when clipboard is unavailable or Tier 1 rejects before awaiting blobPromise
  blobPromise.catch(() => undefined);

  if (
    typeof navigator === 'undefined' ||
    !navigator.clipboard ||
    typeof navigator.clipboard.write !== 'function' ||
    typeof ClipboardItem === 'undefined'
  ) {
    return false;
  }

  // Tier 1: Synchronous ClipboardItem with Promise<Blob> (preserves Safari user activation)
  try {
    const item = new ClipboardItem({ 'image/png': blobPromise });
    await navigator.clipboard.write([item]);
    return true;
  } catch (err) {
    // Tier 2: Firefox / older engines reject Promise<Blob> with TypeError; retry with resolved Blob
    if (err instanceof TypeError || (err instanceof Error && err.name === 'TypeError')) {
      try {
        const resolvedBlob = await blobPromise;
        await navigator.clipboard.write([
          new ClipboardItem({ 'image/png': resolvedBlob }),
        ]);
        return true;
      } catch {
        return false;
      }
    }
    // Some browsers throw DOMException / NotAllowedError on Promise wrapper or denied gesture;
    // still attempt resolved Blob once if possible without querying permissions.
    try {
      const resolvedBlob = await blobPromise;
      await navigator.clipboard.write([
        new ClipboardItem({ 'image/png': resolvedBlob }),
      ]);
      return true;
    } catch {
      return false;
    }
  }
}

/**
 * Synchronously composes a fractional-HiDPI-accurate chart snapshot canvas
 * with an opaque background fill (preventing transparent corners), clean header strip
 * (symbol + TF + OHLC + price/change + timezone timestamp), Lightweight Charts bitmap,
 * and overlaid vector drawings aligned via `paneSize(0)` and `priceScale('left').width()`.
 */
export function composeHiDPIChartSnapshot(
  params: SnapshotCaptureParams
): ComposedSnapshot {
  const {
    chart,
    geometry,
    drawings,
    drawingsVisible,
    symbol,
    timeframe,
    timezone,
    theme,
    quote,
    latestBar,
    settings,
    useLogScale,
  } = params;

  const info = SYMBOL_MAP[symbol];
  const palette = getChartPalette(theme);
  const resolved = settings ? resolveChartColors(settings, theme) : null;
  const bgPrimary = resolved?.background ?? palette.background;
  const bgSecondary = resolved?.backgroundGradientEnd ?? bgPrimary;
  const headerBg = palette.panel;
  const isLightHeader = isHexOrCssColorLight(headerBg);
  const headerBorder = isLightHeader
    ? (resolved?.scaleBorder ?? palette.border)
    : '#2a2e39';
  const headerTextColor = isLightHeader ? '#131722' : '#d1d4dc';
  const headerMutedColor = isLightHeader ? palette.textMuted : '#9598a1';
  const isGradient = settings?.canvas.backgroundType === 'gradient';

  const baseCanvas = chart.takeScreenshot(true, false);
  const chartEl = chart.chartElement();
  const rect = chartEl.getBoundingClientRect();
  const cssW = Math.max(1, chartEl.clientWidth || rect.width || baseCanvas.width);
  const cssH = Math.max(1, chartEl.clientHeight || rect.height || baseCanvas.height);

  const scaleX = baseCanvas.width / cssW;
  const scaleY = baseCanvas.height / cssH;

  const paneSize = chart.paneSize(0);
  const leftScaleOffset = chart.priceScale('left').width();

  const headerLogicalHeight = 52;
  const headerPixelHeight = Math.round(headerLogicalHeight * scaleY);
  const actualHeaderLogicalH = headerPixelHeight / scaleY;

  const outCanvas = document.createElement('canvas');
  outCanvas.width = baseCanvas.width;
  outCanvas.height = baseCanvas.height + headerPixelHeight;

  const ctx = outCanvas.getContext('2d');
  if (!ctx) {
    throw new Error('Failed to create offscreen 2D canvas context');
  }

  // 1. Solid full-canvas opaque base fill to prevent any transparent corners
  ctx.fillStyle = bgPrimary;
  ctx.fillRect(0, 0, outCanvas.width, outCanvas.height);

  if (isGradient) {
    const grad = ctx.createLinearGradient(0, headerPixelHeight, 0, outCanvas.height);
    grad.addColorStop(0, bgPrimary);
    grad.addColorStop(1, bgSecondary);
    ctx.fillStyle = grad;
    ctx.fillRect(
      0,
      headerPixelHeight,
      outCanvas.width,
      outCanvas.height - headerPixelHeight
    );
  }

  // 2. Top Composite Header scaled accurately with (scaleX, scaleY)
  ctx.save();
  ctx.scale(scaleX, scaleY);

  ctx.fillStyle = headerBg;
  ctx.fillRect(0, 0, cssW, actualHeaderLogicalH);

  ctx.strokeStyle = headerBorder;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, actualHeaderLogicalH - 0.5);
  ctx.lineTo(cssW, actualHeaderLogicalH - 0.5);
  ctx.stroke();

  // Measure right-side labels first so narrow canvases (<= 420px) can constrain left header texts via maxWidth
  // [SIM-LOW-08 | sim-8 SN-08] Prevent left OHLC/title text from overlapping right timestamp/price on narrow canvases
  const lastPrice = quote?.price ?? latestBar?.close;
  let rightText = '';
  let rightRow1W = 0;
  if (lastPrice !== undefined) {
    const priceStr = formatPriceWithSettings(lastPrice, symbol, settings);
    const chgPct = quote?.changePercent;
    const chgLabel =
      chgPct !== undefined
        ? `${chgPct >= 0 ? '+' : ''}${chgPct.toFixed(2)}%`
        : '';
    rightText = chgLabel ? `${priceStr}  (${chgLabel})` : priceStr;
    ctx.font = '700 14px -apple-system, BlinkMacSystemFont, "Trebuchet MS", sans-serif';
    rightRow1W = ctx.measureText(rightText).width ?? 0;
  }

  const stamp = formatSnapshotTimestamp(Date.now(), timezone);
  ctx.font = '400 11px -apple-system, BlinkMacSystemFont, "Trebuchet MS", sans-serif';
  const stampW = ctx.measureText(stamp).width ?? 0;

  // Left: Symbol + TF (no gapless badge, no MarketWatch branding)
  ctx.fillStyle = headerTextColor;
  ctx.font = '700 15px -apple-system, BlinkMacSystemFont, "Trebuchet MS", sans-serif';
  ctx.textBaseline = 'middle';
  const titleText = `${info.ticker} · ${timeframe}`;
  const maxRow1W = Math.max(40, cssW - rightRow1W - 40);
  if (cssW <= 420 || (ctx.measureText(titleText).width ?? 0) > maxRow1W) {
    ctx.fillText(titleText, 16, 18, maxRow1W);
  } else {
    ctx.fillText(titleText, 16, 18);
  }

  // Subtitle: Full instrument name + OHLC if available
  ctx.fillStyle = headerMutedColor;
  ctx.font = '400 11px -apple-system, BlinkMacSystemFont, "Trebuchet MS", sans-serif';
  const ohlcSummary = latestBar
    ? `${info.name} (${info.exchange})   O ${formatPriceWithSettings(latestBar.open, symbol, settings)}  H ${formatPriceWithSettings(latestBar.high, symbol, settings)}  L ${formatPriceWithSettings(latestBar.low, symbol, settings)}  C ${formatPriceWithSettings(latestBar.close, symbol, settings)}`
    : `${info.name} (${info.exchange})`;
  const maxRow2W = Math.max(40, cssW - stampW - 40);
  if (cssW <= 420 || (ctx.measureText(ohlcSummary).width ?? 0) > maxRow2W) {
    ctx.fillText(ohlcSummary, 16, 37, maxRow2W);
  } else {
    ctx.fillText(ohlcSummary, 16, 37);
  }

  // Right: Price + Change + Timezone Timestamp
  if (lastPrice !== undefined) {
    ctx.textAlign = 'right';
    ctx.fillStyle = headerTextColor;
    ctx.font = '700 14px -apple-system, BlinkMacSystemFont, "Trebuchet MS", sans-serif';
    ctx.fillText(rightText, cssW - 16, 18);
  }

  ctx.textAlign = 'right';
  ctx.fillStyle = headerMutedColor;
  ctx.font = '400 11px -apple-system, BlinkMacSystemFont, "Trebuchet MS", sans-serif';
  ctx.fillText(stamp, cssW - 16, 37);
  ctx.restore();

  // 3. Draw Lightweight-Charts Screenshot below header
  ctx.drawImage(baseCanvas, 0, headerPixelHeight);

  // 4. Composite ALL Drawing Types inside chart pane area with fractional HiDPI precision
  if (drawingsVisible && drawings.length > 0) {
    const alignedGeom: ChartGeometryContext = {
      ...geometry,
      paneWidth: paneSize.width > 0 ? paneSize.width : geometry.paneWidth,
      paneHeight: paneSize.height > 0 ? paneSize.height : geometry.paneHeight,
    };

    ctx.save();
    if (Math.abs(scaleY - scaleX) > 1e-6) {
      ctx.scale(1, scaleY / scaleX);
    }
    renderDrawingsOnCanvas(ctx, alignedGeom, drawings, {
      selectedId: null,
      hoveredId: null,
      preview: null,
      dpr: scaleX,
      offsetX: leftScaleOffset,
      offsetY: headerPixelHeight / scaleY,
      drawingsVisible: true,
      layerFilter: 'front',
      timeframe,
      useLogScale:
        useLogScale ??
        settings?.scalesAndLines.priceScaleMode === 'logarithmic',
    });
    ctx.restore();
  }

  return {
    canvas: outCanvas,
    filename: buildSnapshotFilename(symbol, timeframe),
    width: outCanvas.width,
    height: outCanvas.height,
    scaleX,
    scaleY,
  };
}

/**
 * Downloads a crisp PNG snapshot of the chart (`Ctrl+Alt+S`).
 */
export async function downloadChartPng(
  params: SnapshotCaptureParams
): Promise<SnapshotResult> {
  const { canvas, filename } = composeHiDPIChartSnapshot(params);
  const blob = await canvasToPngBlob(canvas);
  triggerPngDownload(blob, filename);
  return { filename, copiedToClipboard: false };
}

/**
 * Copies the composed chart snapshot PNG to the system clipboard (`Ctrl+Shift+S`)
 * using the Safari/Chrome/Firefox 3-tier strategy without calling `permissions.query`.
 */
export async function copyChartImageToClipboard(
  params: SnapshotCaptureParams
): Promise<SnapshotResult> {
  const { canvas, filename } = composeHiDPIChartSnapshot(params);
  const blobPromise = canvasToPngBlob(canvas);
  const copiedToClipboard = await writePngPromiseToClipboard(blobPromise);
  return { filename, copiedToClipboard };
}

/**
 * Backward-compatible unified snapshot export supporting `mode: 'download' | 'copy' | 'both'`
 * (defaults to `'both'`).
 */
export async function captureAndExportChartSnapshot(
  params: SnapshotCaptureParams
): Promise<SnapshotResult> {
  const mode = params.mode ?? 'both';
  if (mode === 'download') {
    return downloadChartPng(params);
  }
  if (mode === 'copy') {
    return copyChartImageToClipboard(params);
  }

  const { canvas, filename } = composeHiDPIChartSnapshot(params);
  const blobPromise = canvasToPngBlob(canvas);

  // Start clipboard write synchronously before awaiting blob for download so Safari preserves gesture
  const clipboardPromise = writePngPromiseToClipboard(blobPromise);
  const [blob, copiedToClipboard] = await Promise.all([
    blobPromise,
    clipboardPromise,
  ]);
  triggerPngDownload(blob, filename);

  return { filename, copiedToClipboard };
}
