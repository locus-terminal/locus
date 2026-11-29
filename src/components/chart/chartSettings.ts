import {
  ColorType,
  CrosshairMode,
  LineStyle,
  PriceScaleMode,
  type CandlestickData,
  type CandlestickSeriesPartialOptions,
  type ChartOptions,
  type DeepPartial,
  type LineWidth,
  type UTCTimestamp,
} from 'lightweight-charts';
import { SYMBOL_MAP, SYMBOLS } from '../../constants/symbols.ts';
import type {
  CandleBar,
  ChartPriceScaleMode,
  ChartSettingsTemplate,
  ChartSettingsV1,
  InstrumentSessionMeta,
  PrecisionOverrideValue,
  SettingLineStyle,
  SymbolId,
  ThemeColorOverrides,
  ThemeMode,
} from '../../types/market.ts';
import { getChartPalette, type ChartPalette } from './chartTheme.ts';
// [SIM-HIGH-23 | sim-10 XSS-01] shared sanitizers
import { clampNumber, sanitizeCssColor } from './sanitize.ts';
import { appStorage } from '../../services/persist.ts';

const SETTINGS_STORAGE_KEY = 'tv_chart_settings_v1';

// [W1-C | grafik türü] Çizgi grafik varsayılanları (TradingView: #2962FF, 2px).
export const DEFAULT_LINE_COLOR = '#2962FF';
export const DEFAULT_LINE_WIDTH: 1 | 2 | 3 | 4 = 2;

/** [W1-C | grafik türü] Çizgi grafik rengi/kalınlığı (eksik alanlar varsayılana düşer). */
export function resolveLineStyle(settings: ChartSettingsV1): { color: string; width: 1 | 2 | 3 | 4 } {
  return {
    color: sanitizeCssColor(settings.symbol.lineColor) ?? DEFAULT_LINE_COLOR,
    width: sanitizeLineWidth(settings.symbol.lineWidth, DEFAULT_LINE_WIDTH),
  };
}
const TEMPLATES_STORAGE_KEY = 'tv_chart_settings_templates_v1';

export interface ResolvedChartColors extends ChartPalette {
  backgroundGradientEnd: string;
  gridVert: string;
  gridHorz: string;
  crosshair: string;
  scaleText: string;
  scaleBorder: string;
  watermark: string;
  sessionBreak: string;
  ethShade: string;
}

/**
 * Returns a fresh default ChartSettingsV1 configuration matching TradingView Pro defaults.
 */
export function createDefaultChartSettings(): ChartSettingsV1 {
  return {
    version: 1,
    statusLineOhlcDefaultedV2: true,
    symbol: {
      bodyVisible: true,
      borderVisible: true,
      wickVisible: true,
      colorBasedOnPreviousClose: false,
      precisionOverride: 'default',
      showSessionBreaks: false,
      highlightExtendedHours: false,
      // [W1-C | grafik türü] TradingView Line varsayılanı: #2962FF, 2px.
      lineColor: DEFAULT_LINE_COLOR,
      lineWidth: DEFAULT_LINE_WIDTH,
    },
    statusLine: {
      showLogo: true,
      titleMode: 'tickerAndDescription',
      showOpenMarketStatus: true,
      showOhlcValues: false,
      showBarChangeValues: false,
      showVolume: false,
      showLastDayChange: false,
      backgroundOpacity: 75,
    },
    scalesAndLines: {
      showLastPriceLine: true,
      showLastPriceLabel: true,
      showCountdown: true,
      showHighLowLabels: false,
      showPrePostMarketLine: false,
      priceScaleMode: 'normal',
      invertScale: false,
      autoScale: true,
      alignLabels: true,
      showLeftAxis: false,
      showRightAxis: true,
      lockPriceToBarRatio: false,
      priceLineStyle: 'dashed',
      priceLineWidth: 1,
      timeScaleTicksVisible: true,
      priceScaleTicksVisible: false,
      secondsVisible: false,
    },
    canvas: {
      backgroundType: 'solid',
      gridMode: 'both',
      gridStyle: 'solid',
      crosshairStyle: 'dashed',
      crosshairWidth: 1,
      fontSize: 11,
      scaleBorderVisible: true,
      marginTopPercent: 10,
      marginBottomPercent: 14,
      rightMarginBars: 8,
      watermarkVisible: false,
      watermarkText: '',
      watermarkFontSize: 48,
      navigationButtonsVisible: true,
      kineticScrollEnabled: true,
    },
    colors: {
      light: {},
      dark: {},
    },
  };
}

// [SIM-HIGH-23 | sim-10 XSS-01] clampNumber now comes from the shared sanitize.ts helper
// (identical semantics: non-finite → fallback, otherwise clamped).

function sanitizeBool(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function sanitizeLineStyle(value: unknown, fallback: SettingLineStyle): SettingLineStyle {
  return value === 'solid' || value === 'dashed' || value === 'dotted' ? value : fallback;
}

function sanitizeLineWidth(value: unknown, fallback: 1 | 2 | 3 | 4): 1 | 2 | 3 | 4 {
  return value === 1 || value === 2 || value === 3 || value === 4 ? value : fallback;
}

function sanitizePrecisionOverride(
  value: unknown,
  fallback: PrecisionOverrideValue
): PrecisionOverrideValue {
  if (value === 'default') return 'default';
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 8) {
    return value as PrecisionOverrideValue;
  }
  return fallback;
}

function sanitizeColorOverrides(raw: unknown): ThemeColorOverrides {
  if (!raw || typeof raw !== 'object') return {};
  const src = raw as Record<string, unknown>;
  const keys: Array<keyof ThemeColorOverrides> = [
    'upBody',
    'downBody',
    'upBorder',
    'downBorder',
    'upWick',
    'downWick',
    'background',
    'backgroundGradientEnd',
    'gridVert',
    'gridHorz',
    'crosshair',
    'crosshairLabelBg',
    'scaleText',
    'scaleBorder',
    'watermark',
    'sessionBreak',
    'ethShade',
    'priceLineUp',
    'priceLineDown',
  ];
  const out: ThemeColorOverrides = {};
  for (const key of keys) {
    // [SIM-HIGH-23 | sim-10 XSS-01] Strict CSS color allow-list (hex / rgb() / rgba() / safe names).
    // Length-only checks let `#131722, url(https://evil/leak)` flow into style.background gradients.
    const val = sanitizeCssColor(src[key]);
    if (val !== undefined) {
      out[key] = val;
    }
  }
  return out;
}

/**
 * Merges a potentially partial/legacy settings object safely onto ChartSettingsV1 defaults.
 */
export function normalizeChartSettings(raw: unknown): ChartSettingsV1 {
  const def = createDefaultChartSettings();
  if (!raw || typeof raw !== 'object') return def;

  const obj = raw as Record<string, unknown>;
  const rawSym = (obj.symbol && typeof obj.symbol === 'object' ? obj.symbol : {}) as Record<
    string,
    unknown
  >;
  const rawStatus = (
    obj.statusLine && typeof obj.statusLine === 'object' ? obj.statusLine : {}
  ) as Record<string, unknown>;
  const rawScales = (
    obj.scalesAndLines && typeof obj.scalesAndLines === 'object' ? obj.scalesAndLines : {}
  ) as Record<string, unknown>;
  const rawCanvas = (
    obj.canvas && typeof obj.canvas === 'object' ? obj.canvas : {}
  ) as Record<string, unknown>;
  const rawColors = (
    obj.colors && typeof obj.colors === 'object' ? obj.colors : {}
  ) as Record<string, unknown>;

  const hasStatusLineV2Migration = obj.statusLineOhlcDefaultedV2 === true;

  return {
    version: 1,
    statusLineOhlcDefaultedV2: true,
    symbol: {
      bodyVisible: sanitizeBool(rawSym.bodyVisible, def.symbol.bodyVisible),
      borderVisible: sanitizeBool(rawSym.borderVisible, def.symbol.borderVisible),
      wickVisible: sanitizeBool(rawSym.wickVisible, def.symbol.wickVisible),
      colorBasedOnPreviousClose: sanitizeBool(
        rawSym.colorBasedOnPreviousClose,
        def.symbol.colorBasedOnPreviousClose
      ),
      precisionOverride: sanitizePrecisionOverride(
        rawSym.precisionOverride,
        def.symbol.precisionOverride
      ),
      showSessionBreaks: sanitizeBool(rawSym.showSessionBreaks, def.symbol.showSessionBreaks),
      highlightExtendedHours: sanitizeBool(
        rawSym.highlightExtendedHours,
        def.symbol.highlightExtendedHours
      ),
      // [W1-C | grafik türü] Renk aynı CSS allow-list'inden geçer (XSS-01 ile aynı kural).
      lineColor: sanitizeCssColor(rawSym.lineColor) ?? DEFAULT_LINE_COLOR,
      lineWidth: sanitizeLineWidth(rawSym.lineWidth, DEFAULT_LINE_WIDTH),
    },
    statusLine: {
      showLogo: sanitizeBool(rawStatus.showLogo, def.statusLine.showLogo),
      titleMode:
        rawStatus.titleMode === 'ticker' ||
        rawStatus.titleMode === 'description' ||
        rawStatus.titleMode === 'tickerAndDescription'
          ? rawStatus.titleMode
          : def.statusLine.titleMode,
      showOpenMarketStatus: sanitizeBool(
        rawStatus.showOpenMarketStatus,
        def.statusLine.showOpenMarketStatus
      ),
      showOhlcValues: hasStatusLineV2Migration
        ? sanitizeBool(rawStatus.showOhlcValues, def.statusLine.showOhlcValues)
        : false,
      showBarChangeValues: hasStatusLineV2Migration
        ? sanitizeBool(rawStatus.showBarChangeValues, def.statusLine.showBarChangeValues)
        : false,
      showVolume: sanitizeBool(rawStatus.showVolume, def.statusLine.showVolume),
      showLastDayChange: hasStatusLineV2Migration
        ? sanitizeBool(rawStatus.showLastDayChange, def.statusLine.showLastDayChange)
        : false,
      backgroundOpacity: Math.round(
        clampNumber(rawStatus.backgroundOpacity, def.statusLine.backgroundOpacity, 0, 100)
      ),
    },
    scalesAndLines: {
      showLastPriceLine: sanitizeBool(
        rawScales.showLastPriceLine,
        def.scalesAndLines.showLastPriceLine
      ),
      showLastPriceLabel: sanitizeBool(
        rawScales.showLastPriceLabel,
        def.scalesAndLines.showLastPriceLabel
      ),
      showCountdown: sanitizeBool(rawScales.showCountdown, def.scalesAndLines.showCountdown),
      showHighLowLabels: sanitizeBool(
        rawScales.showHighLowLabels,
        def.scalesAndLines.showHighLowLabels
      ),
      showPrePostMarketLine: sanitizeBool(
        rawScales.showPrePostMarketLine,
        def.scalesAndLines.showPrePostMarketLine
      ),
      priceScaleMode:
        rawScales.priceScaleMode === 'normal' ||
        rawScales.priceScaleMode === 'logarithmic' ||
        rawScales.priceScaleMode === 'percent' ||
        rawScales.priceScaleMode === 'indexed100'
          ? rawScales.priceScaleMode
          : def.scalesAndLines.priceScaleMode,
      invertScale: sanitizeBool(rawScales.invertScale, def.scalesAndLines.invertScale),
      autoScale: sanitizeBool(rawScales.autoScale, def.scalesAndLines.autoScale),
      alignLabels: sanitizeBool(rawScales.alignLabels, def.scalesAndLines.alignLabels),
      showLeftAxis: sanitizeBool(rawScales.showLeftAxis, def.scalesAndLines.showLeftAxis),
      showRightAxis: sanitizeBool(rawScales.showRightAxis, def.scalesAndLines.showRightAxis),
      lockPriceToBarRatio: sanitizeBool(
        rawScales.lockPriceToBarRatio,
        def.scalesAndLines.lockPriceToBarRatio
      ),
      priceLineStyle: sanitizeLineStyle(
        rawScales.priceLineStyle,
        def.scalesAndLines.priceLineStyle
      ),
      priceLineWidth: sanitizeLineWidth(
        rawScales.priceLineWidth,
        def.scalesAndLines.priceLineWidth
      ),
      timeScaleTicksVisible: sanitizeBool(
        rawScales.timeScaleTicksVisible,
        def.scalesAndLines.timeScaleTicksVisible
      ),
      priceScaleTicksVisible: sanitizeBool(
        rawScales.priceScaleTicksVisible,
        def.scalesAndLines.priceScaleTicksVisible
      ),
      secondsVisible: sanitizeBool(rawScales.secondsVisible, def.scalesAndLines.secondsVisible),
    },
    canvas: {
      backgroundType:
        rawCanvas.backgroundType === 'solid' || rawCanvas.backgroundType === 'gradient'
          ? rawCanvas.backgroundType
          : def.canvas.backgroundType,
      gridMode:
        rawCanvas.gridMode === 'both' ||
        rawCanvas.gridMode === 'vert' ||
        rawCanvas.gridMode === 'horz' ||
        rawCanvas.gridMode === 'none'
          ? rawCanvas.gridMode
          : def.canvas.gridMode,
      gridStyle: sanitizeLineStyle(rawCanvas.gridStyle, def.canvas.gridStyle),
      crosshairStyle: sanitizeLineStyle(rawCanvas.crosshairStyle, def.canvas.crosshairStyle),
      crosshairWidth: sanitizeLineWidth(rawCanvas.crosshairWidth, def.canvas.crosshairWidth),
      fontSize: Math.round(clampNumber(rawCanvas.fontSize, def.canvas.fontSize, 9, 18)),
      scaleBorderVisible: sanitizeBool(
        rawCanvas.scaleBorderVisible,
        def.canvas.scaleBorderVisible
      ),
      marginTopPercent: Math.round(
        clampNumber(rawCanvas.marginTopPercent, def.canvas.marginTopPercent, 0, 45)
      ),
      marginBottomPercent: Math.round(
        clampNumber(rawCanvas.marginBottomPercent, def.canvas.marginBottomPercent, 0, 45)
      ),
      rightMarginBars: Math.round(
        clampNumber(rawCanvas.rightMarginBars, def.canvas.rightMarginBars, 0, 60)
      ),
      watermarkVisible: sanitizeBool(rawCanvas.watermarkVisible, def.canvas.watermarkVisible),
      watermarkText:
        typeof rawCanvas.watermarkText === 'string'
          ? rawCanvas.watermarkText.slice(0, 64)
          : def.canvas.watermarkText,
      watermarkFontSize: Math.round(
        clampNumber(rawCanvas.watermarkFontSize, def.canvas.watermarkFontSize, 16, 120)
      ),
      navigationButtonsVisible: sanitizeBool(
        rawCanvas.navigationButtonsVisible,
        def.canvas.navigationButtonsVisible
      ),
      kineticScrollEnabled: sanitizeBool(
        rawCanvas.kineticScrollEnabled,
        def.canvas.kineticScrollEnabled
      ),
    },
    colors: {
      light: sanitizeColorOverrides(rawColors.light),
      dark: sanitizeColorOverrides(rawColors.dark),
    },
  };
}

/**
 * Determines whether a CSS hex or rgb()/rgba() color is perceptually light.
 */
export function isHexOrCssColorLight(color: string, fallback = true): boolean {
  const c = color.trim().toLowerCase();
  if (!c || c === 'transparent') return fallback;
  if (c === 'white') return true;
  if (c === 'black') return false;

  let r: number;
  let g: number;
  let b: number;

  if (c.startsWith('#')) {
    const hex = c.slice(1);
    if (hex.length === 3 || hex.length === 4) {
      r = parseInt(hex[0] + hex[0], 16);
      g = parseInt(hex[1] + hex[1], 16);
      b = parseInt(hex[2] + hex[2], 16);
    } else if (hex.length === 6 || hex.length === 8) {
      r = parseInt(hex.slice(0, 2), 16);
      g = parseInt(hex.slice(2, 4), 16);
      b = parseInt(hex.slice(4, 6), 16);
    } else {
      return fallback;
    }
  } else {
    const rgbMatch = c.match(/^rgba?\(\s*([0-9.]+)\s*[,\s]\s*([0-9.]+)\s*[,\s]\s*([0-9.]+)/);
    if (!rgbMatch) return fallback;
    r = Number(rgbMatch[1]);
    g = Number(rgbMatch[2]);
    b = Number(rgbMatch[3]);
  }

  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) {
    return fallback;
  }

  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance >= 0.5;
}

/**
 * Returns true if the resolved chart canvas background for the given theme is light.
 */
export function isChartCanvasLight(settings: ChartSettingsV1, theme: ThemeMode): boolean {
  const base = getChartPalette(theme);
  const bg = settings.colors[theme].background ?? base.background;
  return isHexOrCssColorLight(bg, true);
}

/**
 * Resolves effective chart & candlestick colors for the active theme by layering
 * user overrides over the theme defaults in chartTheme.ts.
 */
export function resolveChartColors(
  settings: ChartSettingsV1,
  theme: ThemeMode
): ResolvedChartColors {
  const base = getChartPalette(theme);
  const ov = settings.colors[theme];
  const background = ov.background ?? base.background;
  const isLightCanvas = isHexOrCssColorLight(background, true);
  const defaultGrid = isLightCanvas ? base.grid : '#1e222d';
  const defaultScaleText = isLightCanvas ? base.text : '#d1d4dc';
  const defaultScaleBorder = isLightCanvas ? base.border : '#2a2e39';
  const defaultCrosshairLabelBg = isLightCanvas ? base.crosshairLabelBg : '#2a2e39';

  return {
    ...base,
    background,
    backgroundGradientEnd:
      ov.backgroundGradientEnd ?? (isLightCanvas ? '#eef2f9' : '#0b0e14'),
    text: ov.scaleText ?? defaultScaleText,
    grid: ov.gridHorz ?? ov.gridVert ?? defaultGrid,
    gridVert: ov.gridVert ?? defaultGrid,
    gridHorz: ov.gridHorz ?? defaultGrid,
    border: ov.scaleBorder ?? defaultScaleBorder,
    crosshairLine: ov.crosshair ?? base.crosshairLine,
    crosshair: ov.crosshair ?? base.crosshairLine,
    crosshairLabelBg: ov.crosshairLabelBg ?? defaultCrosshairLabelBg,
    scaleText: ov.scaleText ?? defaultScaleText,
    scaleBorder: ov.scaleBorder ?? defaultScaleBorder,
    upBody: ov.upBody ?? base.upBody,
    downBody: ov.downBody ?? base.downBody,
    upBorder: ov.upBorder ?? base.upBorder,
    downBorder: ov.downBorder ?? base.downBorder,
    upWick: ov.upWick ?? base.upWick,
    downWick: ov.downWick ?? base.downWick,
    priceLineUp: ov.priceLineUp ?? base.priceLineUp,
    priceLineDown: ov.priceLineDown ?? base.priceLineDown,
    watermark:
      ov.watermark ??
      (isLightCanvas ? 'rgba(19, 23, 34, 0.06)' : 'rgba(209, 212, 220, 0.06)'),
    sessionBreak:
      ov.sessionBreak ??
      (isLightCanvas ? 'rgba(41, 98, 255, 0.24)' : 'rgba(120, 134, 150, 0.28)'),
    ethShade:
      ov.ethShade ??
      (isLightCanvas ? 'rgba(41, 98, 255, 0.045)' : 'rgba(41, 98, 255, 0.075)'),
  };
}

export function loadChartSettings(): ChartSettingsV1 {
  try {
    if (typeof localStorage === 'undefined') return createDefaultChartSettings();
    const raw = appStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return createDefaultChartSettings();
    const parsed = JSON.parse(raw) as Record<string, unknown> | null;
    const normalized = normalizeChartSettings(parsed);
    if (!parsed || typeof parsed !== 'object' || parsed.statusLineOhlcDefaultedV2 !== true) {
      saveChartSettings(normalized);
    }
    return normalized;
  } catch {
    return createDefaultChartSettings();
  }
}

export function saveChartSettings(settings: ChartSettingsV1): void {
  try {
    if (typeof localStorage === 'undefined') return;
    appStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota or private-mode restrictions
  }
}

export function loadSettingsTemplates(): ChartSettingsTemplate[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = appStorage.getItem(TEMPLATES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const result: ChartSettingsTemplate[] = [];
    for (const item of parsed) {
      if (
        !item ||
        typeof item !== 'object' ||
        typeof item.id !== 'string' ||
        // [SIM-HIGH-23 | sim-10 LS-01] bound template id length (rendered as React key / compared)
        item.id.length === 0 ||
        item.id.length > 128 ||
        typeof item.name !== 'string' ||
        item.name.trim().length === 0
      ) {
        continue;
      }
      const createdAt =
        typeof item.createdAt === 'number' && Number.isFinite(item.createdAt)
          ? item.createdAt
          : Date.now();
      const updatedAt =
        typeof item.updatedAt === 'number' && Number.isFinite(item.updatedAt)
          ? item.updatedAt
          : createdAt;
      result.push({
        id: item.id,
        name: item.name.trim().slice(0, 48),
        settings: normalizeChartSettings(item.settings),
        createdAt,
        updatedAt,
      });
    }
    return result;
  } catch {
    return [];
  }
}

export function saveSettingsTemplates(templates: readonly ChartSettingsTemplate[]): void {
  try {
    if (typeof localStorage === 'undefined') return;
    appStorage.setItem(TEMPLATES_STORAGE_KEY, JSON.stringify(templates));
  } catch {
    // Ignore storage quota or private-mode restrictions
  }
}

function createInstrumentMeta(symbol: SymbolId): InstrumentSessionMeta {
  const info = SYMBOL_MAP[symbol];
  const precision = info.decimals;
  const priceBase = Math.pow(10, precision);
  const decimalMinMove =
    precision === 0 ? 1 : Number(Math.pow(10, -precision).toFixed(precision));

  if (symbol === 'NQ1!' || symbol === 'ES1!' || symbol === 'YM1!') {
    return {
      symbol,
      unitSize: 1,
      unitType: 'point',
      unitLabel: 'pt',
      minMove: info.pipSize,
      priceBase,
      precision,
      exchangeTimezone: 'America/New_York',
      sessionBreakMinute: 18 * 60, // 18:00 ET Globex trade-date open
      rthWindow: { startMinute: 9 * 60 + 30, endMinute: 16 * 60 }, // 09:30-16:00 ET
      maintenanceWindow: { startMinute: 17 * 60, endMinute: 18 * 60 }, // 17:00-18:00 ET
      is24x5: false,
      sessionDescription: 'CME/CBOT Globex · RTH 09:30–16:00 ET · Maint 17:00–18:00 ET',
    };
  }

  if (symbol === 'GER40') {
    return {
      symbol,
      unitSize: 1,
      unitType: 'point',
      unitLabel: 'pt',
      minMove: decimalMinMove,
      priceBase,
      precision,
      exchangeTimezone: 'Europe/Berlin',
      sessionBreakMinute: 0,
      rthWindow: { startMinute: 9 * 60, endMinute: 17 * 60 + 30 }, // Eurex 09:00-17:30 Berlin
      maintenanceWindow: null,
      is24x5: true,
      sessionDescription: 'Eurex / Xetra RTH 09:00–17:30 Berlin (Gapless CFD)',
    };
  }

  if (symbol === 'UK100') {
    return {
      symbol,
      unitSize: 1,
      unitType: 'point',
      unitLabel: 'pt',
      minMove: decimalMinMove,
      priceBase,
      precision,
      exchangeTimezone: 'Europe/London',
      sessionBreakMinute: 0,
      rthWindow: { startMinute: 8 * 60, endMinute: 16 * 60 + 30 }, // LSE 08:00-16:30 London
      maintenanceWindow: null,
      is24x5: true,
      sessionDescription: 'LSE Cash RTH 08:00–16:30 London (Gapless CFD)',
    };
  }

  // [2026-11-28] Kripto CFD: 7/24, nokta birimi, NY gün sonu ayrımı FX ile aynı tutuldu.
  if (info.assetClass === 'crypto') {
    return {
      symbol,
      unitSize: 1,
      unitType: 'point',
      unitLabel: 'pt',
      minMove: decimalMinMove,
      priceBase,
      precision,
      exchangeTimezone: 'America/New_York',
      sessionBreakMinute: 17 * 60,
      rthWindow: null,
      maintenanceWindow: null,
      is24x5: false,
      sessionDescription: '24/7 Kripto CFD',
    };
  }

  // Remaining 24/5 FX instruments (FOREX.com 17:00 ET daily rollover)
  return {
    symbol,
    unitSize: info.pipSize,
    unitType: 'pip',
    unitLabel: 'pip',
    minMove: decimalMinMove,
    priceBase,
    precision,
    exchangeTimezone: 'America/New_York',
    sessionBreakMinute: 17 * 60, // 17:00 ET NY close / FX daily rollover
    rthWindow: null,
    maintenanceWindow: null,
    is24x5: true,
    sessionDescription: '24/5 FX · Daily Rollover 17:00 ET (Gapless)',
  };
}

const INSTRUMENT_META_MAP: Record<SymbolId, InstrumentSessionMeta> = Object.fromEntries(
  SYMBOLS.map((s) => [s.id, createInstrumentMeta(s.id)])
) as Record<SymbolId, InstrumentSessionMeta>;

/**
 * Returns exchange session, pip/point unit, precision base, and RTH/ETH schedule metadata
 * for any of the 30 const.md symbols.
 */
export function getInstrumentMeta(symbol: SymbolId): InstrumentSessionMeta {
  return INSTRUMENT_META_MAP[symbol];
}

export function toLightweightLineStyle(style: SettingLineStyle): LineStyle {
  switch (style) {
    case 'dashed':
      return LineStyle.Dashed;
    case 'dotted':
      return LineStyle.Dotted;
    case 'solid':
    default:
      return LineStyle.Solid;
  }
}

export function toLightweightPriceScaleMode(mode: ChartPriceScaleMode): PriceScaleMode {
  switch (mode) {
    case 'logarithmic':
      return PriceScaleMode.Logarithmic;
    case 'percent':
      return PriceScaleMode.Percentage;
    case 'indexed100':
      return PriceScaleMode.IndexedTo100;
    case 'normal':
    default:
      return PriceScaleMode.Normal;
  }
}

export function getEffectivePrecision(
  symbol: SymbolId,
  settings?: ChartSettingsV1
): number {
  const info = SYMBOL_MAP[symbol];
  if (!settings || settings.symbol.precisionOverride === 'default') {
    return info.decimals;
  }
  return settings.symbol.precisionOverride;
}

export function formatPriceWithSettings(
  price: number,
  symbol: SymbolId,
  settings?: ChartSettingsV1
): string {
  return price.toFixed(getEffectivePrecision(symbol, settings));
}

/**
 * Builds Lightweight Charts ChartOptions from persisted ChartSettingsV1, active theme,
 * crosshair visibility, and magnet state.
 */
export function buildChartOptionsFromSettings(
  settings: ChartSettingsV1,
  theme: ThemeMode,
  crosshairActive: boolean,
  magnetActive = false
): DeepPartial<ChartOptions> {
  const c = resolveChartColors(settings, theme);
  const { canvas, scalesAndLines } = settings;

  const rawTop = clampNumber(canvas.marginTopPercent / 100, 0.1, 0, 0.45);
  const rawBottom = clampNumber(canvas.marginBottomPercent / 100, 0.14, 0, 0.45);
  const scaleMargins =
    rawTop + rawBottom >= 0.9 ? { top: 0.45, bottom: 0.44 } : { top: rawTop, bottom: rawBottom };

  const priceScaleShared = {
    borderVisible: canvas.scaleBorderVisible,
    borderColor: c.scaleBorder,
    mode: toLightweightPriceScaleMode(scalesAndLines.priceScaleMode),
    invertScale: scalesAndLines.invertScale,
    autoScale: scalesAndLines.autoScale,
    alignLabels: scalesAndLines.alignLabels,
    ticksVisible: scalesAndLines.priceScaleTicksVisible,
    scaleMargins,
  };

  const gridStyle = toLightweightLineStyle(canvas.gridStyle);
  const crosshairStyle = toLightweightLineStyle(canvas.crosshairStyle);
  const crosshairWidth = canvas.crosshairWidth as LineWidth;

  return {
    autoSize: true,
    layout: {
      background:
        canvas.backgroundType === 'gradient'
          ? {
              type: ColorType.VerticalGradient,
              topColor: c.background,
              bottomColor: c.backgroundGradientEnd,
            }
          : {
              type: ColorType.Solid,
              color: c.background,
            },
      textColor: c.scaleText,
      fontFamily:
        '-apple-system, BlinkMacSystemFont, "Trebuchet MS", Roboto, Ubuntu, sans-serif',
      fontSize: canvas.fontSize,
      // [MT5 | yasal veri kaynağı 2026-11-27] Lightweight Charts (Apache-2.0) TradingView atfı zorunlu; logo açık.
      attributionLogo: true,
    },
    grid: {
      vertLines: {
        color: c.gridVert,
        style: gridStyle,
        visible: canvas.gridMode === 'both' || canvas.gridMode === 'vert',
      },
      horzLines: {
        color: c.gridHorz,
        style: gridStyle,
        visible: canvas.gridMode === 'both' || canvas.gridMode === 'horz',
      },
    },
    crosshair: {
      // [2026-11-28] Çizim aracı + mıknatıs: crosshair'in kendisi mumun en yakın OHLC'sine oturur
      // (lightweight-charts MagnetOHLC; titremesiz, imleçle aynı karede çizilir).
      mode: !crosshairActive
        ? CrosshairMode.Hidden
        : magnetActive
          ? CrosshairMode.MagnetOHLC
          : CrosshairMode.Normal,
      vertLine: {
        color: c.crosshair,
        width: crosshairWidth,
        style: crosshairStyle,
        visible: crosshairActive,
        labelVisible: crosshairActive,
        labelBackgroundColor: c.crosshairLabelBg,
      },
      horzLine: {
        color: c.crosshair,
        width: crosshairWidth,
        style: crosshairStyle,
        visible: crosshairActive,
        labelVisible: crosshairActive,
        labelBackgroundColor: c.crosshairLabelBg,
      },
    },
    rightPriceScale: {
      visible: scalesAndLines.showRightAxis,
      ...priceScaleShared,
    },
    leftPriceScale: {
      visible: scalesAndLines.showLeftAxis,
      ...priceScaleShared,
    },
    timeScale: {
      borderVisible: canvas.scaleBorderVisible,
      borderColor: c.scaleBorder,
      rightOffset: canvas.rightMarginBars,
      barSpacing: 8,
      minBarSpacing: 2,
      shiftVisibleRangeOnNewBar: true,
      ticksVisible: scalesAndLines.timeScaleTicksVisible,
      secondsVisible: scalesAndLines.secondsVisible,
      enableConflation: true,
    },
    kineticScroll: {
      mouse: canvas.kineticScrollEnabled,
      touch: true,
    },
    handleScroll: {
      mouseWheel: true,
      pressedMouseMove: true,
      horzTouchDrag: true,
      vertTouchDrag: true,
    },
    handleScale: {
      mouseWheel: true,
      pinch: true,
      axisPressedMouseMove: { time: true, price: true },
      axisDoubleClickReset: { time: true, price: true },
    },
  };
}

/**
 * Builds CandlestickSeriesPartialOptions from ChartSettingsV1, supporting transparent
 * hollow/wireframe bodies (`bodyVisible: false`), border/wick toggles, price line style,
 * and `precisionOverride` with exact integer `base = 10 ** p`.
 */
export function buildCandlestickOptionsFromSettings(
  settings: ChartSettingsV1,
  theme: ThemeMode,
  symbol: SymbolId
): CandlestickSeriesPartialOptions {
  const c = resolveChartColors(settings, theme);
  const p = getEffectivePrecision(symbol, settings);
  const base = Math.pow(10, p);
  const minMove = p === 0 ? 1 : Number(Math.pow(10, -p).toFixed(p));
  const bodyVisible = settings.symbol.bodyVisible;

  return {
    upColor: bodyVisible ? c.upBody : 'transparent',
    downColor: bodyVisible ? c.downBody : 'transparent',
    borderVisible: settings.symbol.borderVisible,
    borderUpColor: c.upBorder,
    borderDownColor: c.downBorder,
    wickVisible: settings.symbol.wickVisible,
    wickUpColor: c.upWick,
    wickDownColor: c.downWick,
    priceLineVisible: settings.scalesAndLines.showLastPriceLine,
    lastValueVisible: settings.scalesAndLines.showLastPriceLabel,
    priceLineWidth: settings.scalesAndLines.priceLineWidth as LineWidth,
    priceLineStyle: toLightweightLineStyle(settings.scalesAndLines.priceLineStyle),
    priceFormat: {
      type: 'price',
      precision: p,
      minMove,
      base,
    },
  };
}

/**
 * Converts CandleBar[] into Lightweight Charts CandlestickData[], honoring
 * `colorBasedOnPreviousClose` and `bodyVisible: false` (transparent bodies).
 */
export function buildCandlestickData(
  bars: readonly CandleBar[],
  settings: ChartSettingsV1,
  theme: ThemeMode
): CandlestickData<UTCTimestamp>[] {
  const { colorBasedOnPreviousClose, bodyVisible } = settings.symbol;
  if (!colorBasedOnPreviousClose) {
    return bars.map((b) => ({
      time: b.time as UTCTimestamp,
      open: b.open,
      high: b.high,
      low: b.low,
      close: b.close,
    }));
  }

  const c = resolveChartColors(settings, theme);
  const out: CandlestickData<UTCTimestamp>[] = new Array(bars.length);
  for (let i = 0; i < bars.length; i++) {
    const bar = bars[i];
    const refClose = i > 0 ? bars[i - 1].close : bar.open;
    const isUp = bar.close >= refClose;
    out[i] = {
      time: bar.time as UTCTimestamp,
      open: bar.open,
      high: bar.high,
      low: bar.low,
      close: bar.close,
      color: bodyVisible ? (isUp ? c.upBody : c.downBody) : 'transparent',
      borderColor: isUp ? c.upBorder : c.downBorder,
      wickColor: isUp ? c.upWick : c.downWick,
    };
  }
  return out;
}
