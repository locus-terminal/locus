// [MT5 | yasal veri kaynağı 2026-11-27] gecikme etiketi kaynağa göre.
import { isQuoteDelayed } from '../../services/quoteStatus.ts';
import { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownRight,
  ArrowLeft,
  ArrowUpRight,
  ChevronRight,
  Clock,
  Maximize2,
  RefreshCw,
} from 'lucide-react';
import {
  OVERVIEW_RANGES,
  SYMBOL_GROUPS,
  SYMBOL_MAP,
  TIMEFRAME_SECONDS,
} from '../../constants/symbols.ts';
import { fetchCandles } from '../../services/marketApi.ts';
import type {
  CandleBar,
  OverviewRange,
  QuoteTick,
  SymbolId,
  ThemeMode,
  TimezoneId,
} from '../../types/market.ts';
import {
  AreaOverviewChart,
  type AreaChartHoverData,
} from '../layout/AreaOverviewChart.tsx';
import {
  formatAsOfTimestamp,
  formatPlainPrice,
  formatSignedChange,
  formatSignedPercent,
  getPeerSymbols,
  getTimezoneMeta,
} from '../layout/formatters.ts';
import { PriceDisplay, SymbolBadge } from '../layout/SymbolBadge.tsx';
import { ExtSymbolBadge } from '../../extensions/index.tsx';

export interface SymbolOverviewViewProps {
  symbol: SymbolId;
  quote?: QuoteTick;
  quotes: Partial<Record<SymbolId, QuoteTick>>;
  theme: ThemeMode;
  timezone: TimezoneId;
  onOpenFullChart: () => void;
  onSelectSymbol: (symbol: SymbolId) => void;
  onBackToSummary: () => void;
}

/**
 * TradingView-inspired Symbol Overview screen.
 * Displays symbol header, live price & timezone-formatted status,
 * interactive AreaSeries chart across all 10 OVERVIEW_RANGES,
 * key quote metrics, and Peers for comparison strictly within the 30 const.md symbols.
 */
export function SymbolOverviewView({
  symbol,
  quote,
  quotes,
  theme,
  timezone,
  onOpenFullChart,
  onSelectSymbol,
  onBackToSummary,
}: SymbolOverviewViewProps) {
  const info = SYMBOL_MAP[symbol];
  const group = SYMBOL_GROUPS.find((g) => g.id === info.group);
  const [selectedRange, setSelectedRange] = useState<OverviewRange>('1D');
  const [bars, setBars] = useState<CandleBar[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [hoverPoint, setHoverPoint] = useState<AreaChartHoverData | null>(null);
  const [reloadNonce, setReloadNonce] = useState<number>(0);

  const rangeOption = useMemo(
    () =>
      OVERVIEW_RANGES.find((r) => r.id === selectedRange) ?? OVERVIEW_RANGES[0],
    [selectedRange],
  );

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setHoverPoint(null);

    fetchCandles({
      symbol,
      timeframe: rangeOption.timeframe,
      range: rangeOption.id,
    })
      .then((res) => {
        if (cancelled) return;
        setBars(res.bars ?? []);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setBars([]);
        setError(
          err instanceof Error
            ? err.message
            : 'Unable to fetch historical data',
        );
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [symbol, rangeOption, reloadNonce]);

  const isPositive = useMemo(() => {
    if (quote) return quote.change >= 0;
    if (bars.length >= 2) {
      return bars[bars.length - 1].close >= bars[0].open;
    }
    return true;
  }, [quote, bars]);

  const rangePerformance = useMemo(() => {
    if (bars.length < 2) return null;
    const base = bars[0].open || bars[0].close;
    const last = quote?.price ?? bars[bars.length - 1].close;
    if (!base) return null;
    const diff = last - base;
    const pct = (diff / base) * 100;
    return { diff, pct };
  }, [bars, quote]);

  const peers = useMemo(() => getPeerSymbols(symbol, 6), [symbol]);

  const tzMeta = getTimezoneMeta(timezone);
  const lastCandleMs =
    bars.length > 0 ? bars[bars.length - 1].time * 1000 : 0;
  const asOfTimestampMs = quote?.timestamp ?? lastCandleMs;
  const isDelayed = isQuoteDelayed(info, quote);
  const isClosed = quote?.marketStatus === 'closed';
  const isIntraday =
    selectedRange === '1D' ||
    selectedRange === '5D' ||
    selectedRange === '1M' ||
    selectedRange === '3M';

  const dayLow = quote?.low;
  const dayHigh = quote?.high;
  const dayRangePct =
    quote && dayLow !== undefined && dayHigh !== undefined && dayHigh > dayLow
      ? Math.max(
          0,
          Math.min(100, ((quote.price - dayLow) / (dayHigh - dayLow)) * 100),
        )
      : null;

  const spreadPips =
    quote?.bid !== undefined && quote?.ask !== undefined && info.pipSize > 0
      ? ((quote.ask - quote.bid) / info.pipSize).toFixed(1)
      : null;

  return (
    <section
      className="flex-1 overflow-y-auto bg-[var(--tv-bg)] p-4 lg:p-6"
      data-theme={theme}
      data-timezone={timezone}
    >
      <div className="mx-auto max-w-6xl space-y-5">
        {/* Top Breadcrumb & Feed Rule Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs text-[var(--tv-text-muted)]">
            <button
              type="button"
              onClick={onBackToSummary}
              className="flex items-center gap-1 rounded px-1.5 py-0.5 transition-colors hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Market Summary</span>
            </button>
            <ChevronRight className="h-3.5 w-3.5 opacity-50" />
            <span>{group?.label ?? info.group}</span>
            <ChevronRight className="h-3.5 w-3.5 opacity-50" />
            <span className="font-semibold text-[var(--tv-text)]">
              {info.ticker}
            </span>
          </div>

          <div className="flex items-center gap-2 text-[11px]">
            <span
              className={`rounded-full px-2.5 py-0.5 font-semibold ${
                info.gapless
                  ? 'bg-[var(--tv-up)]/12 text-[var(--tv-up)]'
                  : 'bg-amber-500/15 text-amber-500'
              }`}
            >
              {info.gapless
                ? 'FOREXCOM · Gapless Feed'
                : `${info.exchange} · Session Gaps Permitted`}
            </span>
          </div>
        </div>

        {/* Symbol Overview Hero Header */}
        <div className="rounded-xl border border-[var(--tv-border)] bg-[var(--tv-panel)] p-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            {/* Left: Badge, Name, Exchange, Status, Large Price */}
            <div className="flex items-start gap-4">
              <SymbolBadge symbol={symbol} size="lg" />

              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="text-xl font-bold tracking-tight text-[var(--tv-text)] sm:text-2xl">
                    {info.name}
                  </h1>
                  <span className="rounded-md border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2 py-0.5 font-mono text-xs font-bold text-[var(--tv-text)]">
                    {info.ticker}
                  </span>
                  <span className="rounded-md bg-[var(--tv-elevated)] px-2 py-0.5 text-xs font-semibold text-[var(--tv-text-muted)]">
                    {info.exchange}
                  </span>
                  <ExtSymbolBadge symbol={symbol} variant="full" size="md" />
                </div>

                {/* Live Price + Chg + Chg% */}
                <div className="flex flex-wrap items-baseline gap-3">
                  <PriceDisplay
                    price={
                      hoverPoint?.price ??
                      quote?.price ??
                      bars[bars.length - 1]?.close
                    }
                    info={info}
                    className="text-3xl font-bold tracking-tight text-[var(--tv-text)]"
                  />

                  {quote && !hoverPoint && (
                    <div
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-mono text-sm font-semibold tabular-nums ${
                        quote.change >= 0
                          ? 'bg-[var(--tv-up)]/12 text-[var(--tv-up)]'
                          : 'bg-[var(--tv-down)]/12 text-[var(--tv-down)]'
                      }`}
                    >
                      {quote.change >= 0 ? (
                        <ArrowUpRight className="h-4 w-4" />
                      ) : (
                        <ArrowDownRight className="h-4 w-4" />
                      )}
                      <span>
                        {formatSignedChange(quote.change, info.decimals)}
                      </span>
                      <span>
                        ({formatSignedPercent(quote.changePercent)})
                      </span>
                    </div>
                  )}

                  {hoverPoint && (
                    <span className="text-xs font-medium text-[var(--tv-text-muted)]">
                      Crosshair: {hoverPoint.timeLabel} ({tzMeta.utcOffsetLabel})
                    </span>
                  )}
                </div>

                {/* Status & As-Of Timezone Line */}
                <div className="flex flex-wrap items-center gap-2.5 text-xs">
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 font-semibold ${
                      isClosed
                        ? 'bg-[var(--tv-elevated)] text-[var(--tv-text-muted)]'
                        : 'bg-[var(--tv-up)]/15 text-[var(--tv-up)]'
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        isClosed
                          ? 'bg-[var(--tv-text-muted)]'
                          : 'bg-[var(--tv-up)]'
                      }`}
                    />
                    <span>{isClosed ? 'Market Closed' : 'Open'}</span>
                  </span>

                  {isDelayed && (
                    <span className="rounded-full bg-amber-500/15 px-2 py-0.5 font-semibold text-amber-500">
                      10m Delayed
                    </span>
                  )}

                  <span className="flex items-center gap-1 text-[var(--tv-text-muted)]">
                    <Clock className="h-3.5 w-3.5" />
                    <span>
                      As of {formatAsOfTimestamp(asOfTimestampMs, timezone)}
                    </span>
                  </span>
                </div>
              </div>
            </div>

            {/* Right: Prominent Full Chart CTA (NO Buy/Sell buttons per const.md) */}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onOpenFullChart}
                className="flex items-center gap-2 rounded-lg bg-[#2962ff] px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-[#1e53e5]"
              >
                <Maximize2 className="h-4 w-4" />
                <span>Full chart</span>
              </button>
            </div>
          </div>

          {/* Interactive Overview AreaSeries Chart */}
          <div className="relative mt-5 overflow-hidden rounded-lg border border-[var(--tv-border)] bg-[var(--tv-bg)]">
            <AreaOverviewChart
              bars={bars}
              symbolInfo={info}
              theme={theme}
              timezone={timezone}
              isPositive={isPositive}
              height={340}
              livePrice={quote?.price}
              liveTimestampMs={quote?.timestamp}
              timeframeSeconds={TIMEFRAME_SECONDS[rangeOption.timeframe]}
              intraday={isIntraday}
              onHover={setHoverPoint}
            />

            {loading && (
              <div className="absolute inset-0 flex items-center justify-center bg-[var(--tv-bg)]/75 text-xs text-[var(--tv-text-muted)]">
                Loading {info.ticker} · {rangeOption.label} ({rangeOption.timeframe})...
              </div>
            )}

            {!loading && error && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[var(--tv-bg)]/85 p-4 text-center text-xs text-[var(--tv-text-muted)]">
                <span>{error}</span>
                <button
                  type="button"
                  onClick={() => setReloadNonce((n) => n + 1)}
                  className="flex items-center gap-1 rounded border border-[var(--tv-border)] bg-[var(--tv-panel)] px-2.5 py-1 text-xs font-medium text-[var(--tv-text)] hover:bg-[var(--tv-elevated)]"
                >
                  <RefreshCw className="h-3 w-3" />
                  <span>Retry</span>
                </button>
              </div>
            )}

            {!loading && !error && bars.length === 0 && (
              <div className="absolute inset-0 flex items-center justify-center bg-[var(--tv-bg)]/75 text-xs text-[var(--tv-text-muted)]">
                No historical bars available yet for {info.ticker}.
              </div>
            )}
          </div>

          {/* All 10 OVERVIEW_RANGES Buttons (1 day .. All time) */}
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1">
              {OVERVIEW_RANGES.map((range) => {
                const isActive = range.id === selectedRange;
                return (
                  <button
                    key={range.id}
                    type="button"
                    onClick={() => setSelectedRange(range.id)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                      isActive
                        ? 'bg-[var(--tv-accent)] text-white shadow-xs'
                        : 'border border-transparent text-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)]'
                    }`}
                  >
                    {range.label}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-3 text-xs">
              {rangePerformance && (
                <span
                  className={`font-mono font-semibold tabular-nums ${
                    rangePerformance.diff >= 0
                      ? 'text-[var(--tv-up)]'
                      : 'text-[var(--tv-down)]'
                  }`}
                >
                  {rangeOption.label}:{' '}
                  {formatSignedChange(rangePerformance.diff, info.decimals)} (
                  {formatSignedPercent(rangePerformance.pct)})
                </span>
              )}
              <span className="rounded bg-[var(--tv-bg)] px-2 py-0.5 font-mono text-[11px] text-[var(--tv-text-muted)]">
                Interval: {rangeOption.timeframe}
              </span>
            </div>
          </div>
        </div>

        {/* Key Quote & Session Metrics */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <div className="rounded-xl border border-[var(--tv-border)] bg-[var(--tv-panel)] p-3">
            <div className="text-[11px] text-[var(--tv-text-muted)]">Open</div>
            <div className="mt-1 font-mono text-sm font-semibold text-[var(--tv-text)] tabular-nums">
              {quote?.open !== undefined
                ? formatPlainPrice(quote.open, info)
                : '—'}
            </div>
          </div>

          <div className="rounded-xl border border-[var(--tv-border)] bg-[var(--tv-panel)] p-3">
            <div className="text-[11px] text-[var(--tv-text-muted)]">
              Prev Close
            </div>
            <div className="mt-1 font-mono text-sm font-semibold text-[var(--tv-text)] tabular-nums">
              {quote ? formatPlainPrice(quote.prevClose, info) : '—'}
            </div>
          </div>

          <div className="rounded-xl border border-[var(--tv-border)] bg-[var(--tv-panel)] p-3">
            <div className="text-[11px] text-[var(--tv-text-muted)]">
              Day&apos;s Low / High
            </div>
            <div className="mt-1 font-mono text-xs font-semibold text-[var(--tv-text)] tabular-nums">
              {dayLow !== undefined && dayHigh !== undefined
                ? `${formatPlainPrice(dayLow, info)} – ${formatPlainPrice(dayHigh, info)}`
                : '—'}
            </div>
            {dayRangePct !== null && (
              <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--tv-elevated)]">
                <div
                  className="h-full rounded-full bg-[var(--tv-accent)]"
                  style={{ width: `${dayRangePct}%` }}
                />
              </div>
            )}
          </div>

          <div className="rounded-xl border border-[var(--tv-border)] bg-[var(--tv-panel)] p-3">
            <div className="text-[11px] text-[var(--tv-text-muted)]">
              Bid / Ask
            </div>
            <div className="mt-1 font-mono text-xs font-semibold text-[var(--tv-text)] tabular-nums">
              {quote?.bid !== undefined && quote?.ask !== undefined
                ? `${formatPlainPrice(quote.bid, info)} / ${formatPlainPrice(quote.ask, info)}`
                : '—'}
            </div>
            {spreadPips !== null && (
              <div className="mt-0.5 text-[10px] text-[var(--tv-text-muted)]">
                Spread: {spreadPips} pips
              </div>
            )}
          </div>

          <div className="rounded-xl border border-[var(--tv-border)] bg-[var(--tv-panel)] p-3">
            <div className="text-[11px] text-[var(--tv-text-muted)]">
              Pip Size / Decimals
            </div>
            <div className="mt-1 font-mono text-sm font-semibold text-[var(--tv-text)] tabular-nums">
              {info.pipSize} ({info.decimals}d)
            </div>
          </div>

          <div className="rounded-xl border border-[var(--tv-border)] bg-[var(--tv-panel)] p-3">
            <div className="text-[11px] text-[var(--tv-text-muted)]">
              Data Source
            </div>
            <div className="mt-1 truncate text-xs font-semibold text-[var(--tv-text)]">
              {quote?.source ?? info.exchange}
            </div>
            <div className="mt-0.5 text-[10px] text-[var(--tv-text-muted)]">
              {info.gapless ? '24/5 Continuous' : 'Exchange Session'}
            </div>
          </div>
        </div>

        {/* Peers for comparison (Strictly from our 30 const.md symbols) */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-base font-bold text-[var(--tv-text)]">
                Peers for comparison
              </h2>
              <p className="text-xs text-[var(--tv-text-muted)]">
                Related instruments from the 30 tracked symbols · Click any card to inspect
              </p>
            </div>
          </div>

          <div className="flex gap-3 overflow-x-auto pb-2">
            {peers.map((peerId) => {
              const peerInfo = SYMBOL_MAP[peerId];
              const peerQuote = quotes[peerId];
              const peerChg = peerQuote?.change ?? 0;
              const peerPos = peerChg >= 0;
              const peerColor =
                peerQuote === undefined
                  ? 'text-[var(--tv-text-muted)]'
                  : peerPos
                    ? 'text-[var(--tv-up)]'
                    : 'text-[var(--tv-down)]';

              return (
                <button
                  key={peerId}
                  type="button"
                  onClick={() => onSelectSymbol(peerId)}
                  className="group flex w-56 shrink-0 flex-col justify-between rounded-xl border border-[var(--tv-border)] bg-[var(--tv-panel)] p-3.5 text-left transition-all hover:border-[var(--tv-accent)]/60 hover:bg-[var(--tv-elevated)]/65"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <SymbolBadge symbol={peerId} size="sm" />
                      <div>
                        <div className="flex items-center gap-1">
                          <span className="text-xs font-bold text-[var(--tv-text)] group-hover:text-[var(--tv-accent)]">
                            {peerInfo.ticker}
                          </span>
                          <ExtSymbolBadge symbol={peerId} variant="full" />
                          {isQuoteDelayed(peerInfo, peerQuote) && (
                            <span className="rounded bg-amber-500/15 px-1 text-[9px] font-bold text-amber-500">
                              10m D
                            </span>
                          )}
                        </div>
                        <div className="text-[10px] text-[var(--tv-text-muted)]">
                          {peerInfo.exchange}
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="mt-2 truncate text-[11px] text-[var(--tv-text-muted)]">
                    {peerInfo.name}
                  </div>

                  <div className="mt-3 flex items-baseline justify-between gap-2">
                    <PriceDisplay
                      price={peerQuote?.price}
                      info={peerInfo}
                      className="text-sm font-bold text-[var(--tv-text)]"
                    />
                    <span
                      className={`font-mono text-[11px] font-semibold tabular-nums ${peerColor}`}
                    >
                      {peerQuote
                        ? formatSignedPercent(peerQuote.changePercent)
                        : '—'}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
