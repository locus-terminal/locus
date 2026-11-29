import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  CandlestickChart,
  Clock,
  RefreshCw,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import {
  ALL_SYMBOL_IDS,
  MAJOR_SUMMARY_SYMBOLS,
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
  formatShortTime,
  formatSignedChange,
  formatSignedPercent,
  getTimezoneMeta,
} from '../layout/formatters.ts';
import { PriceDisplay, SymbolBadge } from '../layout/SymbolBadge.tsx';
import { ExtSymbolBadge } from '../../extensions/index.tsx';

export interface MarketSummaryViewProps {
  quotes: Partial<Record<SymbolId, QuoteTick>>;
  selectedSymbol: SymbolId;
  theme: ThemeMode;
  timezone: TimezoneId;
  onSelectSymbol: (symbol: SymbolId) => void;
  onOpenChart: (symbol: SymbolId) => void;
}

const MAJOR_LABELS: Partial<Record<SymbolId, string>> = {
  'ES1!': 'S&P 500 E-mini',
  'NQ1!': 'Nasdaq 100 E-mini',
  'YM1!': 'Dow 30 E-mini',
  UK100: 'UK 100',
  GER40: 'Germany 40',
  EURUSD: 'Euro / USD',
};

const SUMMARY_RANGE_IDS: readonly OverviewRange[] = ['1D', '5D', '1M', '3M', '1Y'];

/**
 * TradingView-inspired Market Summary dashboard.
 * Features a large interactive AreaSeries chart for major indices/FX,
 * Major Indices & Key Markets table, Market Breadth / Top Movers,
 * and categorized FX & Index group cards across strictly the 30 const.md symbols.
 */
export function MarketSummaryView({
  quotes,
  selectedSymbol,
  theme,
  timezone,
  onSelectSymbol,
  onOpenChart,
}: MarketSummaryViewProps) {
  const initialMajor: SymbolId = MAJOR_SUMMARY_SYMBOLS.includes(selectedSymbol)
    ? selectedSymbol
    : 'ES1!';

  const [featuredSymbol, setFeaturedSymbol] = useState<SymbolId>(initialMajor);
  const [rangeId, setRangeId] = useState<OverviewRange>('1D');
  const [bars, setBars] = useState<CandleBar[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [hoverPoint, setHoverPoint] = useState<AreaChartHoverData | null>(null);
  const [reloadNonce, setReloadNonce] = useState<number>(0);

  const activeRangeOption = useMemo(
    () =>
      OVERVIEW_RANGES.find((r) => r.id === rangeId) ?? OVERVIEW_RANGES[0],
    [rangeId],
  );

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setHoverPoint(null);

    fetchCandles({
      symbol: featuredSymbol,
      timeframe: activeRangeOption.timeframe,
      range: activeRangeOption.id,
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
          err instanceof Error ? err.message : 'Unable to load chart history',
        );
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [featuredSymbol, activeRangeOption, reloadNonce]);

  const featuredInfo = SYMBOL_MAP[featuredSymbol];
  const featuredQuote = quotes[featuredSymbol];

  const featuredIsPositive = useMemo(() => {
    if (featuredQuote) return featuredQuote.change >= 0;
    if (bars.length >= 2) {
      return bars[bars.length - 1].close >= bars[0].open;
    }
    return true;
  }, [featuredQuote, bars]);

  const rangePerf = useMemo(() => {
    if (bars.length < 2) return null;
    const start = bars[0].open || bars[0].close;
    const end = featuredQuote?.price ?? bars[bars.length - 1].close;
    if (!start) return null;
    const diff = end - start;
    const pct = (diff / start) * 100;
    return { diff, pct };
  }, [bars, featuredQuote]);

  const breadth = useMemo(() => {
    let up = 0;
    let down = 0;
    let flat = 0;
    const quoted: Array<{ symbol: SymbolId; quote: QuoteTick }> = [];

    for (const sym of ALL_SYMBOL_IDS) {
      const q = quotes[sym];
      if (!q) continue;
      quoted.push({ symbol: sym, quote: q });
      if (q.changePercent > 0.0001) up += 1;
      else if (q.changePercent < -0.0001) down += 1;
      else flat += 1;
    }

    const sortedDesc = [...quoted].sort(
      (a, b) => b.quote.changePercent - a.quote.changePercent,
    );
    const gainers = sortedDesc.filter((x) => x.quote.changePercent > 0).slice(0, 3);
    const losers = [...sortedDesc]
      .reverse()
      .filter((x) => x.quote.changePercent < 0)
      .slice(0, 3);

    return {
      total: quoted.length,
      up,
      down,
      flat,
      gainers,
      losers,
    };
  }, [quotes]);

  const tzMeta = getTimezoneMeta(timezone);
  const isIntraday = rangeId === '1D' || rangeId === '5D' || rangeId === '1M';

  const fxAndOtherGroups = useMemo(
    () => SYMBOL_GROUPS.filter((g) => g.id !== 'indices-futures'),
    [],
  );
  const indicesGroup = useMemo(
    () => SYMBOL_GROUPS.find((g) => g.id === 'indices-futures'),
    [],
  );

  return (
    <section
      className="flex-1 overflow-y-auto bg-[var(--tv-bg)] p-4 lg:p-6"
      data-theme={theme}
      data-timezone={timezone}
    >
      <div className="mx-auto max-w-7xl space-y-6">
        {/* Page Heading */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold tracking-tight text-[var(--tv-text)]">
              Market Summary
            </h1>
            <p className="mt-0.5 flex items-center gap-1.5 text-xs text-[var(--tv-text-muted)]">
              <Clock className="h-3.5 w-3.5" />
              <span>
                Global Indices, Futures &amp; FOREXCOM Currencies ·{' '}
                <strong className="font-medium text-[var(--tv-text)]">
                  {tzMeta.label}
                </strong>
              </span>
            </p>
          </div>

          <div className="flex items-center gap-2">
            <div className="hidden items-center gap-2 rounded-lg border border-[var(--tv-border)] bg-[var(--tv-panel)] px-3 py-1.5 text-xs sm:flex">
              <span className="text-[var(--tv-text-muted)]">Breadth (30):</span>
              <span className="font-semibold text-[var(--tv-up)]">
                {breadth.up} Up
              </span>
              <span className="text-[var(--tv-text-muted)]">/</span>
              <span className="font-semibold text-[var(--tv-down)]">
                {breadth.down} Down
              </span>
            </div>

            <button
              type="button"
              onClick={() => onOpenChart(featuredSymbol)}
              className="flex items-center gap-1.5 rounded-lg bg-[var(--tv-accent)] px-3 py-1.5 text-xs font-semibold text-white shadow-xs transition-opacity hover:opacity-90"
            >
              <CandlestickChart className="h-3.5 w-3.5" />
              <span>Open {featuredSymbol} Chart</span>
            </button>
          </div>
        </div>

        {/* Hero Row: Left Featured Interactive Chart + Right Major Indices & Key Markets */}
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
          {/* Featured Area Chart Card */}
          <div className="flex flex-col rounded-xl border border-[var(--tv-border)] bg-[var(--tv-panel)] p-4 xl:col-span-8">
            {/* Selector Pills across MAJOR_SUMMARY_SYMBOLS */}
            <div className="flex items-center gap-2 overflow-x-auto pb-2">
              {MAJOR_SUMMARY_SYMBOLS.map((sym) => {
                const info = SYMBOL_MAP[sym];
                const q = quotes[sym];
                const isActive = sym === featuredSymbol;
                const pct = q?.changePercent ?? 0;
                const pctClass =
                  q === undefined
                    ? 'text-[var(--tv-text-muted)]'
                    : pct >= 0
                      ? 'text-[var(--tv-up)]'
                      : 'text-[var(--tv-down)]';

                return (
                  <button
                    key={sym}
                    type="button"
                    onClick={() => setFeaturedSymbol(sym)}
                    className={`flex shrink-0 items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left transition-colors ${
                      isActive
                        ? 'border-[var(--tv-accent)] bg-[var(--tv-accent)]/10'
                        : 'border-[var(--tv-border)] bg-[var(--tv-bg)]/60 hover:bg-[var(--tv-elevated)]'
                    }`}
                  >
                    <SymbolBadge symbol={sym} size="xs" />
                    <div>
                      <div className="flex items-center gap-1">
                        <span className="text-xs font-bold text-[var(--tv-text)]">
                          {info.ticker}
                        </span>
                        <ExtSymbolBadge symbol={sym} variant="compact" />
                        {(!info.gapless || q?.delayed) && (
                          <span className="rounded bg-amber-500/15 px-1 text-[9px] font-bold text-amber-500">
                            10m D
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 text-[11px]">
                        <PriceDisplay
                          price={q?.price}
                          info={info}
                          className="text-[var(--tv-text)]"
                        />
                        <span className={`font-mono tabular-nums ${pctClass}`}>
                          {q ? formatSignedPercent(q.changePercent) : '—'}
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Active Symbol Readout */}
            <div className="mt-2 flex flex-wrap items-start justify-between gap-3 border-t border-[var(--tv-border)]/70 pt-3">
              <div className="flex items-center gap-3">
                <SymbolBadge symbol={featuredSymbol} size="md" />
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onSelectSymbol(featuredSymbol)}
                      className="text-base font-bold text-[var(--tv-text)] hover:text-[var(--tv-accent)]"
                    >
                      {featuredInfo.name}
                    </button>
                    <span className="rounded bg-[var(--tv-elevated)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--tv-text-muted)]">
                      {featuredInfo.ticker} · {featuredInfo.exchange}
                    </span>
                    <ExtSymbolBadge symbol={featuredSymbol} variant="full" />
                    {(!featuredInfo.gapless || featuredQuote?.delayed) ? (
                      <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-500">
                        10m Delayed · Session Gaps
                      </span>
                    ) : (
                      <span className="rounded-full bg-[var(--tv-up)]/15 px-2 py-0.5 text-[10px] font-semibold text-[var(--tv-up)]">
                        Real-time · Gapless
                      </span>
                    )}
                  </div>

                  <div className="mt-1 flex flex-wrap items-baseline gap-2.5">
                    <PriceDisplay
                      price={hoverPoint?.price ?? featuredQuote?.price ?? bars[bars.length - 1]?.close}
                      info={featuredInfo}
                      className="text-2xl font-bold text-[var(--tv-text)]"
                    />
                    {featuredQuote && !hoverPoint && (
                      <span
                        className={`inline-flex items-center gap-0.5 font-mono text-xs font-semibold tabular-nums ${
                          featuredQuote.change >= 0
                            ? 'text-[var(--tv-up)]'
                            : 'text-[var(--tv-down)]'
                        }`}
                      >
                        {featuredQuote.change >= 0 ? (
                          <ArrowUpRight className="h-3.5 w-3.5" />
                        ) : (
                          <ArrowDownRight className="h-3.5 w-3.5" />
                        )}
                        {formatSignedChange(
                          featuredQuote.change,
                          featuredInfo.decimals,
                        )}{' '}
                        ({formatSignedPercent(featuredQuote.changePercent)})
                      </span>
                    )}
                    {hoverPoint && (
                      <span className="text-xs text-[var(--tv-text-muted)]">
                        at {hoverPoint.timeLabel} ({tzMeta.utcOffsetLabel})
                      </span>
                    )}
                    {!hoverPoint && featuredQuote && (
                      <span className="text-[11px] text-[var(--tv-text-muted)]">
                        As of{' '}
                        {formatAsOfTimestamp(featuredQuote.timestamp, timezone)}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onSelectSymbol(featuredSymbol)}
                  className="flex items-center gap-1 rounded-md border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2.5 py-1 text-xs font-medium text-[var(--tv-text)] transition-colors hover:bg-[var(--tv-elevated)]"
                >
                  <Activity className="h-3.5 w-3.5 text-[var(--tv-accent)]" />
                  <span>Overview</span>
                </button>
                <button
                  type="button"
                  onClick={() => onOpenChart(featuredSymbol)}
                  className="flex items-center gap-1 rounded-md bg-[var(--tv-accent)] px-2.5 py-1 text-xs font-medium text-white transition-opacity hover:opacity-90"
                >
                  <CandlestickChart className="h-3.5 w-3.5" />
                  <span>Full chart</span>
                </button>
              </div>
            </div>

            {/* Interactive Lightweight-Charts AreaSeries */}
            <div className="relative mt-3 flex-1 overflow-hidden rounded-lg border border-[var(--tv-border)]/70 bg-[var(--tv-bg)]">
              <AreaOverviewChart
                bars={bars}
                symbolInfo={featuredInfo}
                theme={theme}
                timezone={timezone}
                isPositive={featuredIsPositive}
                height={300}
                livePrice={featuredQuote?.price}
                liveTimestampMs={featuredQuote?.timestamp}
                timeframeSeconds={TIMEFRAME_SECONDS[activeRangeOption.timeframe]}
                intraday={isIntraday}
                onHover={setHoverPoint}
              />

              {loading && (
                <div className="absolute inset-0 flex items-center justify-center bg-[var(--tv-bg)]/75 text-xs text-[var(--tv-text-muted)]">
                  Loading {featuredInfo.ticker} ({activeRangeOption.label})...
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
                  Awaiting historical candle feed for {featuredInfo.ticker}...
                </div>
              )}
            </div>

            {/* Chart Footer Range Switcher */}
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1">
                {SUMMARY_RANGE_IDS.map((id) => {
                  const opt = OVERVIEW_RANGES.find((r) => r.id === id);
                  if (!opt) return null;
                  const active = rangeId === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setRangeId(id)}
                      className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                        active
                          ? 'bg-[var(--tv-accent)] text-white'
                          : 'text-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-3 text-xs">
                {rangePerf && (
                  <span
                    className={`font-mono font-semibold tabular-nums ${
                      rangePerf.diff >= 0
                        ? 'text-[var(--tv-up)]'
                        : 'text-[var(--tv-down)]'
                    }`}
                  >
                    {rangeId}: {formatSignedPercent(rangePerf.pct)}
                  </span>
                )}
                <span className="text-[11px] text-[var(--tv-text-muted)]">
                  TF: {activeRangeOption.timeframe}
                </span>
              </div>
            </div>
          </div>

          {/* Right Column: Major Indices & Key Markets Table + Top Movers */}
          <div className="flex flex-col gap-4 xl:col-span-4">
            <div className="flex flex-1 flex-col rounded-xl border border-[var(--tv-border)] bg-[var(--tv-panel)]">
              <div className="flex items-center justify-between border-b border-[var(--tv-border)] px-4 py-3">
                <div>
                  <h2 className="text-sm font-bold text-[var(--tv-text)]">
                    Major Indices &amp; Key Markets
                  </h2>
                  <p className="text-[11px] text-[var(--tv-text-muted)]">
                    Click row for Overview · Chart icon for Full Chart
                  </p>
                </div>
              </div>

              <div className="divide-y divide-[var(--tv-border)]/50">
                {MAJOR_SUMMARY_SYMBOLS.map((sym) => {
                  const info = SYMBOL_MAP[sym];
                  const q = quotes[sym];
                  const isPos = (q?.change ?? 0) >= 0;
                  const dirColor =
                    q === undefined
                      ? 'text-[var(--tv-text-muted)]'
                      : isPos
                        ? 'text-[var(--tv-up)]'
                        : 'text-[var(--tv-down)]';

                  return (
                    <div
                      key={sym}
                      onClick={() => onSelectSymbol(sym)}
                      className="group flex cursor-pointer items-center justify-between gap-2 px-4 py-2.5 transition-colors hover:bg-[var(--tv-elevated)]/70"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <SymbolBadge symbol={sym} size="sm" />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs font-bold text-[var(--tv-text)] group-hover:text-[var(--tv-accent)]">
                              {info.ticker}
                            </span>
                            <ExtSymbolBadge symbol={sym} variant="full" />
                            {(!info.gapless || q?.delayed) && (
                              <span className="rounded bg-amber-500/15 px-1 text-[9px] font-bold text-amber-500">
                                10m D
                              </span>
                            )}
                          </div>
                          <div className="truncate text-[11px] text-[var(--tv-text-muted)]">
                            {MAJOR_LABELS[sym] ?? info.name}
                          </div>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-2.5">
                        <div className="text-right">
                          <div className="text-xs font-semibold text-[var(--tv-text)]">
                            <PriceDisplay price={q?.price} info={info} />
                          </div>
                          <div className={`font-mono text-[11px] tabular-nums ${dirColor}`}>
                            {q
                              ? `${formatSignedChange(q.change, info.decimals)} (${formatSignedPercent(q.changePercent)})`
                              : 'Awaiting feed'}
                          </div>
                        </div>

                        <button
                          type="button"
                          title={`Open ${info.ticker} Full Chart`}
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenChart(sym);
                          }}
                          className="rounded border border-transparent p-1 text-[var(--tv-text-muted)] transition-colors hover:border-[var(--tv-border)] hover:bg-[var(--tv-bg)] hover:text-[var(--tv-accent)]"
                        >
                          <CandlestickChart className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Top Movers Mini Panel */}
              {breadth.total > 0 && (
                <div className="mt-auto border-t border-[var(--tv-border)] bg-[var(--tv-bg)]/50 p-3">
                  <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--tv-text-muted)]">
                    Session Movers
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <div className="flex items-center gap-1 text-[10px] font-semibold text-[var(--tv-up)]">
                        <TrendingUp className="h-3 w-3" />
                        <span>Top Gainers</span>
                      </div>
                      {breadth.gainers.length === 0 ? (
                        <div className="text-[11px] text-[var(--tv-text-muted)]">—</div>
                      ) : (
                        breadth.gainers.map(({ symbol: s, quote: q }) => (
                          <button
                            key={s}
                            type="button"
                            onClick={() => onSelectSymbol(s)}
                            className="flex w-full items-center justify-between rounded px-1.5 py-0.5 text-[11px] hover:bg-[var(--tv-elevated)]"
                          >
                            <span className="font-semibold text-[var(--tv-text)]">
                              {s}
                            </span>
                            <span className="font-mono text-[var(--tv-up)] tabular-nums">
                              {formatSignedPercent(q.changePercent)}
                            </span>
                          </button>
                        ))
                      )}
                    </div>

                    <div className="space-y-1">
                      <div className="flex items-center gap-1 text-[10px] font-semibold text-[var(--tv-down)]">
                        <TrendingDown className="h-3 w-3" />
                        <span>Top Losers</span>
                      </div>
                      {breadth.losers.length === 0 ? (
                        <div className="text-[11px] text-[var(--tv-text-muted)]">—</div>
                      ) : (
                        breadth.losers.map(({ symbol: s, quote: q }) => (
                          <button
                            key={s}
                            type="button"
                            onClick={() => onSelectSymbol(s)}
                            className="flex w-full items-center justify-between rounded px-1.5 py-0.5 text-[11px] hover:bg-[var(--tv-elevated)]"
                          >
                            <span className="font-semibold text-[var(--tv-text)]">
                              {s}
                            </span>
                            <span className="font-mono text-[var(--tv-down)] tabular-nums">
                              {formatSignedPercent(q.changePercent)}
                            </span>
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Categorized Group Grid Cards (All 30 const.md Instruments) */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-[var(--tv-text)]">
                Forex &amp; Futures Markets
              </h2>
              <p className="text-xs text-[var(--tv-text-muted)]">
                All 30 instruments grouped per const.md · Click any symbol for Overview, double-click for Full Chart
              </p>
            </div>
            <span className="text-[11px] text-[var(--tv-text-muted)]">
              Timestamps formatted in {tzMeta.label}
            </span>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {[...(indicesGroup ? [indicesGroup] : []), ...fxAndOtherGroups].map(
              (group) => (
                <div
                  key={group.id}
                  className="flex flex-col overflow-hidden rounded-xl border border-[var(--tv-border)] bg-[var(--tv-panel)]"
                >
                  <div className="flex items-center justify-between border-b border-[var(--tv-border)] bg-[var(--tv-elevated)]/45 px-4 py-2.5">
                    <span className="text-xs font-bold uppercase tracking-wider text-[var(--tv-text)]">
                      {group.label}
                    </span>
                    <span className="rounded-full bg-[var(--tv-bg)] px-2 py-0.5 font-mono text-[10px] font-semibold text-[var(--tv-text-muted)]">
                      {group.symbols.length}
                    </span>
                  </div>

                  <div className="divide-y divide-[var(--tv-border)]/45">
                    {group.symbols.map((sym) => {
                      const info = SYMBOL_MAP[sym];
                      const q = quotes[sym];
                      const chg = q?.change ?? 0;
                      const dirColor =
                        q === undefined
                          ? 'text-[var(--tv-text-muted)]'
                          : chg > 0
                            ? 'text-[var(--tv-up)]'
                            : chg < 0
                              ? 'text-[var(--tv-down)]'
                              : 'text-[var(--tv-text-muted)]';

                      return (
                        <div
                          key={sym}
                          onClick={() => onSelectSymbol(sym)}
                          onDoubleClick={() => onOpenChart(sym)}
                          className="group flex cursor-pointer items-center justify-between gap-2 px-3.5 py-2 transition-colors hover:bg-[var(--tv-elevated)]/65"
                        >
                          <div className="flex min-w-0 items-center gap-2.5">
                            <SymbolBadge symbol={sym} size="sm" />
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="text-xs font-bold text-[var(--tv-text)] group-hover:text-[var(--tv-accent)]">
                                  {info.ticker}
                                </span>
                                <ExtSymbolBadge symbol={sym} variant="full" />
                                {(!info.gapless || q?.delayed) && (
                                  <span className="rounded bg-amber-500/15 px-1 text-[9px] font-bold text-amber-500">
                                    10m D
                                  </span>
                                )}
                              </div>
                              <div className="truncate text-[10px] text-[var(--tv-text-muted)]">
                                {q
                                  ? `${info.exchange} · ${formatShortTime(q.timestamp, timezone)}`
                                  : info.name}
                              </div>
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-2">
                            <div className="text-right">
                              <div className="text-xs font-semibold text-[var(--tv-text)]">
                                <PriceDisplay price={q?.price} info={info} />
                              </div>
                              <div
                                className={`font-mono text-[11px] tabular-nums ${dirColor}`}
                              >
                                {q
                                  ? `${formatSignedChange(q.change, info.decimals)} (${formatSignedPercent(q.changePercent)})`
                                  : '—'}
                              </div>
                            </div>

                            <button
                              type="button"
                              title={`Open ${info.ticker} Full Chart`}
                              onClick={(e) => {
                                e.stopPropagation();
                                onOpenChart(sym);
                              }}
                              className="rounded p-1 text-[var(--tv-text-muted)] opacity-60 transition-all group-hover:opacity-100 hover:bg-[var(--tv-bg)] hover:text-[var(--tv-accent)]"
                            >
                              <CandlestickChart className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ),
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
