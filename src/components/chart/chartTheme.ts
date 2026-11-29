import { ColorType, CrosshairMode, LineStyle, type DeepPartial, type ChartOptions, type CandlestickSeriesPartialOptions } from 'lightweight-charts';
import { SYMBOL_MAP } from '../../constants/symbols.ts';
import type { SymbolId, ThemeMode } from '../../types/market.ts';

export interface ChartPalette {
  background: string;
  panel: string;
  text: string;
  textMuted: string;
  grid: string;
  border: string;
  crosshairLine: string;
  crosshairLabelBg: string;
  upBody: string;
  downBody: string;
  upBorder: string;
  downBorder: string;
  upWick: string;
  downWick: string;
  priceLineUp: string;
  priceLineDown: string;
  countdownBgUp: string;
  countdownBgDown: string;
}

export const LIGHT_PALETTE: ChartPalette = {
  background: '#ffffff',
  panel: '#f8fafd',
  text: '#131722',
  textMuted: '#6a6d78',
  grid: '#eef1f6',
  border: '#e0e3eb',
  crosshairLine: '#787b86',
  crosshairLabelBg: '#131722',
  // Sage/mint bullish with crisp #131722 border/wick & solid #131722 bearish candles
  upBody: '#8fb996',
  downBody: '#131722',
  upBorder: '#131722',
  downBorder: '#131722',
  upWick: '#131722',
  downWick: '#131722',
  priceLineUp: '#089981',
  priceLineDown: '#131722',
  countdownBgUp: '#089981',
  countdownBgDown: '#131722',
};

export const DARK_PALETTE: ChartPalette = {
  ...LIGHT_PALETTE,
  panel: '#000000',
};

export function getChartPalette(theme: ThemeMode): ChartPalette {
  return theme === 'light' ? LIGHT_PALETTE : DARK_PALETTE;
}

export function buildChartOptions(
  theme: ThemeMode,
  crosshairEnabled: boolean,
  _magnetEnabled = false
): DeepPartial<ChartOptions> {
  const p = getChartPalette(theme);

  return {
    autoSize: true,
    layout: {
      background: { type: ColorType.Solid, color: p.background },
      textColor: p.text,
      fontFamily:
        '-apple-system, BlinkMacSystemFont, "Trebuchet MS", Roboto, Ubuntu, sans-serif',
      fontSize: 11,
      // [MT5 | yasal veri kaynağı 2026-11-27] Lightweight Charts (Apache-2.0) TradingView atfı zorunlu; logo açık.
      attributionLogo: true,
    },
    grid: {
      vertLines: { color: p.grid, style: LineStyle.Solid, visible: true },
      horzLines: { color: p.grid, style: LineStyle.Solid, visible: true },
    },
    crosshair: {
      mode: !crosshairEnabled
        ? CrosshairMode.Hidden
        : CrosshairMode.Normal,
      vertLine: {
        color: p.crosshairLine,
        width: 1,
        style: LineStyle.Dashed,
        visible: crosshairEnabled,
        labelVisible: crosshairEnabled,
        labelBackgroundColor: p.crosshairLabelBg,
      },
      horzLine: {
        color: p.crosshairLine,
        width: 1,
        style: LineStyle.Dashed,
        visible: crosshairEnabled,
        labelVisible: crosshairEnabled,
        labelBackgroundColor: p.crosshairLabelBg,
      },
    },
    rightPriceScale: {
      visible: true,
      borderVisible: true,
      borderColor: p.border,
      scaleMargins: { top: 0.1, bottom: 0.14 },
      autoScale: true,
    },
    leftPriceScale: {
      visible: false,
    },
    timeScale: {
      borderVisible: true,
      borderColor: p.border,
      rightOffset: 8,
      barSpacing: 8,
      minBarSpacing: 2,
      shiftVisibleRangeOnNewBar: true,
      ticksVisible: true,
      enableConflation: true,
    },
    kineticScroll: {
      mouse: true,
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

export function buildCandlestickOptions(
  theme: ThemeMode,
  symbol: SymbolId
): CandlestickSeriesPartialOptions {
  const p = getChartPalette(theme);
  const info = SYMBOL_MAP[symbol];
  const minMove =
    info.decimals === 0 ? 1 : Number(Math.pow(10, -info.decimals).toFixed(info.decimals));

  return {
    upColor: p.upBody,
    downColor: p.downBody,
    borderVisible: true,
    borderUpColor: p.upBorder,
    borderDownColor: p.downBorder,
    wickVisible: true,
    wickUpColor: p.upWick,
    wickDownColor: p.downWick,
    priceLineVisible: true,
    lastValueVisible: true,
    priceLineWidth: 1,
    priceLineStyle: LineStyle.Dashed,
    priceFormat: {
      type: 'price',
      precision: info.decimals,
      minMove,
    },
  };
}

export function formatPrice(price: number, symbol: SymbolId): string {
  const decimals = SYMBOL_MAP[symbol].decimals;
  return price.toFixed(decimals);
}
