import { useEffect, useRef } from 'react';
import {
  AreaSeries,
  ColorType,
  CrosshairMode,
  createChart,
  type IChartApi,
  type ISeriesApi,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts';
import type { CandleBar, SymbolInfo, ThemeMode, TimezoneId } from '../../types/market.ts';
import {
  formatCrosshairTimeInTimezone,
  formatPlainPrice,
  formatTickMarkInTimezone,
} from './formatters.ts';

export interface AreaChartHoverData {
  price: number;
  timeLabel: string;
}

export interface AreaOverviewChartProps {
  bars: CandleBar[];
  symbolInfo: SymbolInfo;
  theme: ThemeMode;
  timezone: TimezoneId;
  isPositive: boolean;
  height?: number;
  livePrice?: number;
  liveTimestampMs?: number;
  timeframeSeconds?: number;
  intraday?: boolean;
  onHover?: (point: AreaChartHoverData | null) => void;
}

function getThemePalette(theme: ThemeMode, isPositive: boolean) {
  const isDark = theme === 'dark';
  const lineColor = isPositive ? '#089981' : '#f23645';
  const topColor = isPositive
    ? isDark
      ? 'rgba(8, 153, 129, 0.34)'
      : 'rgba(8, 153, 129, 0.24)'
    : isDark
      ? 'rgba(242, 54, 69, 0.34)'
      : 'rgba(242, 54, 69, 0.22)';
  const bottomColor = isPositive
    ? 'rgba(8, 153, 129, 0.01)'
    : 'rgba(242, 54, 69, 0.01)';

  return {
    background: isDark ? '#131722' : '#ffffff',
    textColor: isDark ? '#9598a1' : '#6a6d78',
    gridColor: isDark ? 'rgba(42, 46, 57, 0.55)' : 'rgba(224, 227, 235, 0.8)',
    borderColor: isDark ? '#2a2e39' : '#e0e3eb',
    crosshairColor: isDark ? '#5d606b' : '#9598a1',
    lineColor,
    topColor,
    bottomColor,
  };
}

function normalizeAreaPoints(bars: CandleBar[]): Array<{ time: UTCTimestamp; value: number }> {
  if (bars.length === 0) return [];
  const sorted = [...bars].sort((a, b) => a.time - b.time);
  const deduped: Array<{ time: UTCTimestamp; value: number }> = [];
  let lastTime = -Infinity;

  for (const bar of sorted) {
    if (!Number.isFinite(bar.time) || !Number.isFinite(bar.close)) continue;
    if (bar.time === lastTime && deduped.length > 0) {
      deduped[deduped.length - 1] = {
        time: bar.time as UTCTimestamp,
        value: bar.close,
      };
    } else if (bar.time > lastTime) {
      lastTime = bar.time;
      deduped.push({
        time: bar.time as UTCTimestamp,
        value: bar.close,
      });
    }
  }
  return deduped;
}

export function AreaOverviewChart({
  bars,
  symbolInfo,
  theme,
  timezone,
  isPositive,
  height = 300,
  livePrice,
  liveTimestampMs,
  timeframeSeconds = 300,
  intraday = true,
  onHover,
}: AreaOverviewChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<'Area'> | null>(null);
  const lastPointTimeRef = useRef<number | null>(null);
  const onHoverRef = useRef(onHover);
  const symbolInfoRef = useRef(symbolInfo);
  const timezoneRef = useRef(timezone);

  onHoverRef.current = onHover;
  symbolInfoRef.current = symbolInfo;
  timezoneRef.current = timezone;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const palette = getThemePalette(theme, isPositive);

    const chart = createChart(container, {
      width: container.clientWidth || 600,
      height,
      layout: {
        background: { type: ColorType.Solid, color: palette.background },
        textColor: palette.textColor,
        fontFamily:
          '-apple-system, BlinkMacSystemFont, "Trebuchet MS", Roboto, Ubuntu, sans-serif',
        fontSize: 11,
        // [MT5 | yasal veri kaynağı 2026-11-27] Lightweight Charts (Apache-2.0) TradingView atfı zorunlu; logo açık.
        attributionLogo: true,
      },
      grid: {
        vertLines: { color: palette.gridColor, visible: true },
        horzLines: { color: palette.gridColor, visible: true },
      },
      rightPriceScale: {
        borderColor: palette.borderColor,
        scaleMargins: { top: 0.12, bottom: 0.12 },
      },
      timeScale: {
        borderColor: palette.borderColor,
        timeVisible: intraday,
        secondsVisible: false,
        rightOffset: 3,
        tickMarkFormatter: (time: Time, tickMarkType: Parameters<typeof formatTickMarkInTimezone>[1]) =>
          formatTickMarkInTimezone(time, tickMarkType, timezoneRef.current),
      },
      crosshair: {
        mode: CrosshairMode.Magnet,
        vertLine: {
          color: palette.crosshairColor,
          width: 1,
          labelBackgroundColor: palette.lineColor,
        },
        horzLine: {
          color: palette.crosshairColor,
          width: 1,
          labelBackgroundColor: palette.lineColor,
        },
      },
      localization: {
        priceFormatter: (price: number) =>
          formatPlainPrice(price, symbolInfoRef.current),
        timeFormatter: (time: Time) =>
          formatCrosshairTimeInTimezone(time, timezoneRef.current),
      },
      handleScroll: {
        mouseWheel: true,
        pressedMouseMove: true,
        horzTouchDrag: true,
        vertTouchDrag: false,
      },
      handleScale: {
        axisPressedMouseMove: true,
        mouseWheel: true,
        pinch: true,
      },
    });

    const series = chart.addSeries(AreaSeries, {
      lineColor: palette.lineColor,
      topColor: palette.topColor,
      bottomColor: palette.bottomColor,
      lineWidth: 2,
      priceFormat: {
        type: 'price',
        precision: symbolInfoRef.current.decimals,
        minMove: symbolInfoRef.current.pipSize,
      },
      crosshairMarkerVisible: true,
      crosshairMarkerRadius: 4,
      lastValueVisible: true,
      priceLineVisible: true,
      priceLineWidth: 1,
    });

    chart.subscribeCrosshairMove((param) => {
      if (!param.time || !param.point) {
        onHoverRef.current?.(null);
        return;
      }
      const data = param.seriesData.get(series);
      if (data && 'value' in data && typeof data.value === 'number') {
        onHoverRef.current?.({
          price: data.value,
          timeLabel: formatCrosshairTimeInTimezone(param.time, timezoneRef.current),
        });
      } else {
        onHoverRef.current?.(null);
      }
    });

    chartRef.current = chart;
    seriesRef.current = series;

    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const w = Math.floor(entry.contentRect.width);
      const h = Math.floor(entry.contentRect.height);
      if (w > 0 && h > 0) {
        chart.applyOptions({ width: w, height: h });
      }
    });
    observer.observe(container);

    return () => {
      observer.disconnect();
      chart.remove();
      chartRef.current = null;
      seriesRef.current = null;
    };
  }, [height]);

  // Apply theme, timezone, symbol priceFormat, and direction colors dynamically
  useEffect(() => {
    const chart = chartRef.current;
    const series = seriesRef.current;
    if (!chart || !series) return;

    const palette = getThemePalette(theme, isPositive);

    chart.applyOptions({
      layout: {
        background: { type: ColorType.Solid, color: palette.background },
        textColor: palette.textColor,
      },
      grid: {
        vertLines: { color: palette.gridColor },
        horzLines: { color: palette.gridColor },
      },
      rightPriceScale: {
        borderColor: palette.borderColor,
      },
      timeScale: {
        borderColor: palette.borderColor,
        timeVisible: intraday,
        tickMarkFormatter: (time: Time, tickMarkType: Parameters<typeof formatTickMarkInTimezone>[1]) =>
          formatTickMarkInTimezone(time, tickMarkType, timezone),
      },
      crosshair: {
        vertLine: {
          color: palette.crosshairColor,
          labelBackgroundColor: palette.lineColor,
        },
        horzLine: {
          color: palette.crosshairColor,
          labelBackgroundColor: palette.lineColor,
        },
      },
      localization: {
        priceFormatter: (price: number) => formatPlainPrice(price, symbolInfo),
        timeFormatter: (time: Time) => formatCrosshairTimeInTimezone(time, timezone),
      },
    });

    series.applyOptions({
      lineColor: palette.lineColor,
      topColor: palette.topColor,
      bottomColor: palette.bottomColor,
      priceFormat: {
        type: 'price',
        precision: symbolInfo.decimals,
        minMove: symbolInfo.pipSize,
      },
    });
  }, [theme, timezone, isPositive, symbolInfo, intraday]);

  // Set historical area data whenever bars change
  useEffect(() => {
    const chart = chartRef.current;
    const series = seriesRef.current;
    if (!chart || !series) return;

    const points = normalizeAreaPoints(bars);
    series.setData(points);
    lastPointTimeRef.current =
      points.length > 0 ? (points[points.length - 1].time as number) : null;
    if (points.length > 0) {
      chart.timeScale().fitContent();
    }
  }, [bars]);

  // Apply gentle live tick updates onto the active bar without ever regressing timestamps
  useEffect(() => {
    const series = seriesRef.current;
    const lastTime = lastPointTimeRef.current;
    if (
      !series ||
      lastTime === null ||
      livePrice === undefined ||
      !Number.isFinite(livePrice)
    ) {
      return;
    }

    const tickSec =
      liveTimestampMs && Number.isFinite(liveTimestampMs)
        ? Math.floor(liveTimestampMs / 1000)
        : lastTime;

    let updateSec = lastTime;
    if (timeframeSeconds > 0 && timeframeSeconds < 86400) {
      const bucketSec =
        Math.floor(tickSec / timeframeSeconds) * timeframeSeconds;
      updateSec = bucketSec > lastTime ? bucketSec : lastTime;
    }

    try {
      series.update({
        time: updateSec as UTCTimestamp,
        value: livePrice,
      });
      lastPointTimeRef.current = updateSec;
    } catch {
      // Ignore out-of-order updates while timeframe/symbol is switching
    }
  }, [livePrice, liveTimestampMs, timeframeSeconds]);

  return (
    <div
      ref={containerRef}
      style={{ height: `${height}px` }}
      className="w-full select-none"
    />
  );
}
