// [MT5 | yasal veri kaynağı 2026-11-27] gecikme etiketi kaynağa göre.
import { isQuoteDelayed } from '../../services/quoteStatus.ts';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  CandlestickChart,
  Globe,
  Moon,
  PanelRightClose,
  PanelRightOpen,
  Search,
  Sun,
  X,
} from 'lucide-react';
import {
  SYMBOL_GROUPS,
  SYMBOL_MAP,
  SYMBOLS,
} from '../../constants/symbols.ts';
import { useThrottledQuotes } from '../../services/marketStore.ts';
import type {
  AppView,
  ConnectionStatus,
  QuoteTick,
  SymbolGroupId,
  SymbolId,
  ThemeMode,
} from '../../types/market.ts';
import { formatSignedPercent } from './formatters.ts';
import { PriceDisplay, SymbolBadge } from './SymbolBadge.tsx';
import { ExtSymbolBadge } from '../../extensions/index.tsx';

export interface TopHeaderProps {
  theme: ThemeMode;
  onToggleTheme: () => void;
  activeView: AppView;
  onChangeView: (view: AppView) => void;
  selectedSymbol: SymbolId;
  quotes?: Partial<Record<SymbolId, QuoteTick>>;
  connectionStatus: ConnectionStatus;
  isWatchlistOpen: boolean;
  onToggleWatchlist: () => void;
  onSelectSymbol: (symbol: SymbolId) => void;
  onOpenChart: (symbol: SymbolId) => void;
  onOpenSearch?: () => void;
}

export interface SymbolSearchModalProps {
  quotesOverride?: Partial<Record<SymbolId, QuoteTick>>;
  onClose: () => void;
  onSelectSymbol: (symbol: SymbolId) => void;
  onOpenChart: (symbol: SymbolId) => void;
  /** [2026-11-28] Grafikte yazılan ilk harf. */
  initialQuery?: string;
}

export function SymbolSearchModal({
  quotesOverride,
  initialQuery = '',
  onClose,
  onSelectSymbol,
  onOpenChart,
}: SymbolSearchModalProps) {
  const storeQuotes = useThrottledQuotes(250);
  const quotes = quotesOverride ?? storeQuotes;
  const [searchQuery, setSearchQuery] = useState(initialQuery);
  const [groupFilter, setGroupFilter] = useState<'all' | SymbolGroupId>('all');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 15);
    return () => window.clearTimeout(timer);
  }, []);

  const filteredSymbols = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return SYMBOLS.filter((item) => {
      if (groupFilter !== 'all' && item.group !== groupFilter) {
        return false;
      }
      if (!q) return true;
      return (
        item.ticker.toLowerCase().includes(q) ||
        item.name.toLowerCase().includes(q) ||
        item.exchange.toLowerCase().includes(q) ||
        item.group.toLowerCase().includes(q)
      );
    });
  }, [searchQuery, groupFilter]);

  useEffect(() => {
    setActiveIndex(0);
  }, [searchQuery, groupFilter]);

  const handleChooseFromSearch = (symbol: SymbolId, openChart = false) => {
    onClose();
    if (openChart) {
      onOpenChart(symbol);
    } else {
      onSelectSymbol(symbol);
    }
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (filteredSymbols.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (prev + 1) % filteredSymbols.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex(
        (prev) => (prev - 1 + filteredSymbols.length) % filteredSymbols.length,
      );
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = filteredSymbols[activeIndex];
      if (target) {
        handleChooseFromSearch(target.id, e.shiftKey);
      }
    }
  };

  return (
    <div
      data-modal="true"
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/55 pt-16 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <div
        className="mx-3 flex w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-[var(--tv-border)] bg-[var(--tv-panel)] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Search Input */}
        <div className="flex items-center gap-2.5 border-b border-[var(--tv-border)] px-4 py-3">
          <Search className="h-4 w-4 shrink-0 text-[var(--tv-text-muted)]" />
          <input
            ref={inputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={handleSearchKeyDown}
            placeholder="Search symbol or name across 30 tracked instruments..."
            className="flex-1 bg-transparent text-sm text-[var(--tv-text)] placeholder-[var(--tv-text-muted)] outline-none"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="rounded p-1 text-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="rounded border border-[var(--tv-border)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--tv-text-muted)] hover:text-[var(--tv-text)]"
          >
            ESC
          </button>
        </div>

        {/* Category Pills */}
        <div className="flex flex-wrap items-center gap-1 border-b border-[var(--tv-border)] bg-[var(--tv-bg)]/60 px-3 py-2">
          <button
            type="button"
            onClick={() => setGroupFilter('all')}
            className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
              groupFilter === 'all'
                ? 'bg-[var(--tv-accent)] text-white'
                : 'text-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)]'
            }`}
          >
            All (30)
          </button>
          {SYMBOL_GROUPS.map((g) => (
            <button
              key={g.id}
              type="button"
              onClick={() => setGroupFilter(g.id)}
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                groupFilter === g.id
                  ? 'bg-[var(--tv-accent)] text-white'
                  : 'text-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)]'
              }`}
            >
              {g.id === 'indices-futures' ? 'Indices & Futures' : g.label}
            </button>
          ))}
        </div>

        {/* Results List */}
        <div className="max-h-96 overflow-y-auto divide-y divide-[var(--tv-border)]/40">
          {filteredSymbols.length === 0 ? (
            <div className="px-4 py-10 text-center text-xs text-[var(--tv-text-muted)]">
              No matching instrument among the 30 supported const.md symbols.
            </div>
          ) : (
            filteredSymbols.map((item, idx) => {
              const q = quotes[item.id];
              const isHighlighted = idx === activeIndex;
              const pct = q?.changePercent ?? 0;
              const pctColor =
                q === undefined
                  ? 'text-[var(--tv-text-muted)]'
                  : pct > 0
                    ? 'text-[var(--tv-up)]'
                    : pct < 0
                      ? 'text-[var(--tv-down)]'
                      : 'text-[var(--tv-text-muted)]';

              return (
                <div
                  key={item.id}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => handleChooseFromSearch(item.id, false)}
                  className={`flex cursor-pointer items-center justify-between gap-3 px-4 py-2.5 transition-colors ${
                    isHighlighted
                      ? 'bg-[var(--tv-elevated)]'
                      : 'hover:bg-[var(--tv-elevated)]/60'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <SymbolBadge symbol={item.id} size="sm" />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-bold text-[var(--tv-text)]">
                          {item.ticker}
                        </span>
                        <ExtSymbolBadge symbol={item.id} variant="full" />
                        <span className="rounded bg-[var(--tv-bg)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--tv-text-muted)]">
                          {item.exchange}
                        </span>
                        {isQuoteDelayed(item, q) && (
                          <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-500">
                            10m D
                          </span>
                        )}
                      </div>
                      <div className="truncate text-[11px] text-[var(--tv-text-muted)]">
                        {item.name}
                      </div>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-3">
                    <div className="text-right">
                      <div className="text-xs font-semibold text-[var(--tv-text)]">
                        <PriceDisplay price={q?.price} info={item} />
                      </div>
                      <div className={`font-mono text-[11px] tabular-nums ${pctColor}`}>
                        {q ? formatSignedPercent(q.changePercent) : '—'}
                      </div>
                    </div>

                    <button
                      type="button"
                      title={`Open ${item.ticker} Full Chart`}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleChooseFromSearch(item.id, true);
                      }}
                      className="flex items-center gap-1 rounded border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2 py-1 text-[11px] font-medium text-[var(--tv-text-muted)] transition-colors hover:border-[var(--tv-accent)] hover:text-[var(--tv-accent)]"
                    >
                      <CandlestickChart className="h-3 w-3" />
                      <span>Chart</span>
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="flex items-center justify-between border-t border-[var(--tv-border)] bg-[var(--tv-bg)]/70 px-4 py-2 text-[11px] text-[var(--tv-text-muted)]">
          <span>
            Click or <kbd className="font-mono">Enter</kbd> to open symbol ·{' '}
            <kbd className="font-mono">Shift+Enter</kbd> for Full Chart
          </span>
          <span>{filteredSymbols.length} / 30 instruments</span>
        </div>
      </div>
    </div>
  );
}

/**
 * Global TradingView-style application header.
 * Strictly excludes Buy/Sell or Paper Trading controls per const.md.
 */
export const TopHeader = memo(function TopHeader({
  theme,
  onToggleTheme,
  activeView,
  onChangeView,
  selectedSymbol,
  quotes,
  connectionStatus,
  isWatchlistOpen,
  onToggleWatchlist,
  onSelectSymbol,
  onOpenChart,
  onOpenSearch,
}: TopHeaderProps) {
  const symbolInfo = SYMBOL_MAP[selectedSymbol];
  const [isSearchOpen, setIsSearchOpen] = useState(false);

  // Global Ctrl+K / Cmd+K fallback when TopHeader manages search locally
  useEffect(() => {
    if (onOpenSearch) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsSearchOpen((prev) => !prev);
      } else if (e.key === 'Escape' && isSearchOpen) {
        e.preventDefault();
        setIsSearchOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isSearchOpen, onOpenSearch]);

  const statusConfig = {
    connected: {
      dot: 'bg-[var(--tv-up)]',
      ping: true,
      label: 'Live',
      text: 'text-[var(--tv-up)]',
    },
    connecting: {
      dot: 'bg-amber-500',
      ping: true,
      label: 'Connecting',
      text: 'text-amber-500',
    },
    reconnecting: {
      dot: 'bg-amber-500',
      ping: true,
      label: 'Reconnecting',
      text: 'text-amber-500',
    },
    disconnected: {
      dot: 'bg-[var(--tv-down)]',
      ping: false,
      label: 'Offline',
      text: 'text-[var(--tv-down)]',
    },
  }[connectionStatus];

  return (
    <>
      <header
        className={`flex shrink-0 items-center justify-between gap-2 border-b border-[var(--tv-border)] bg-[var(--tv-panel)] px-3 select-none ${
          activeView === 'chart' ? 'h-10' : 'h-12'
        }`}
      >
        {/* Left: Clean spacer in Full Chart, compact view switcher otherwise */}
        {activeView === 'chart' ? (
          <div className="flex-1" />
        ) : (
          <nav className="flex min-w-0 items-center gap-1 text-xs font-medium">
            <button
              type="button"
              onClick={() => onChangeView('summary')}
              className={`flex items-center gap-1.5 rounded-md px-2.5 py-1.5 transition-colors ${
                activeView === 'summary'
                  ? 'bg-[var(--tv-accent)] text-white shadow-xs'
                  : 'text-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)]'
              }`}
            >
              <Globe className="h-3.5 w-3.5" />
              <span className="whitespace-nowrap">Summary</span>
            </button>

            <button
              type="button"
              onClick={() => onChangeView('overview')}
              className={`flex items-center gap-1.5 rounded-md px-2.5 py-1.5 transition-colors ${
                activeView === 'overview'
                  ? 'bg-[var(--tv-accent)] text-white shadow-xs'
                  : 'text-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)]'
              }`}
            >
              <Activity className="h-3.5 w-3.5" />
              <span className="whitespace-nowrap">
                Overview ({symbolInfo.ticker})
              </span>
            </button>

            <button
              type="button"
              onClick={() => onChangeView('chart')}
              className="flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[var(--tv-text-muted)] transition-colors hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)]"
            >
              <CandlestickChart className="h-3.5 w-3.5" />
              <span className="whitespace-nowrap">Full Chart</span>
            </button>
          </nav>
        )}

        {/* Center/Right: Symbol Search (Ctrl+K) + WS Status + Theme + Watchlist */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => (onOpenSearch ? onOpenSearch() : setIsSearchOpen(true))}
            title="Quick Symbol Search (Ctrl+K)"
            className="flex h-8 items-center gap-2 rounded-md border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2.5 text-xs text-[var(--tv-text-muted)] transition-colors hover:border-[var(--tv-accent)]/60 hover:text-[var(--tv-text)] md:w-56 lg:w-64"
          >
            <Search className="h-3.5 w-3.5 shrink-0" />
            <span className="hidden flex-1 truncate text-left sm:inline">
              Search 30 symbols...
            </span>
            <kbd className="hidden rounded border border-[var(--tv-border)] bg-[var(--tv-elevated)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--tv-text-muted)] md:inline">
              Ctrl+K
            </kbd>
          </button>

          {/* Live WS Connection Indicator */}
          <div
            title={`WebSocket status: ${connectionStatus}`}
            className="flex h-8 items-center gap-1.5 rounded-md border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2.5 text-xs"
          >
            <span className="relative flex h-2 w-2">
              {statusConfig.ping && (
                <span
                  className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-75 ${statusConfig.dot}`}
                />
              )}
              <span
                className={`relative inline-flex h-2 w-2 rounded-full ${statusConfig.dot}`}
              />
            </span>
            <span className={`hidden font-medium lg:inline ${statusConfig.text}`}>
              {statusConfig.label}
            </span>
          </div>

          {/* Dark/Light Theme Toggle */}
          <button
            type="button"
            onClick={onToggleTheme}
            title={
              theme === 'dark' ? 'Switch to Light theme' : 'Switch to Dark theme'
            }
            aria-label="Toggle color theme"
            className="flex h-8 items-center gap-1.5 rounded-md border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2.5 text-xs font-medium text-[var(--tv-text)] transition-colors hover:bg-[var(--tv-elevated)]"
          >
            {theme === 'dark' ? (
              <>
                <Sun className="h-3.5 w-3.5 text-amber-400" />
                <span className="hidden sm:inline">Light</span>
              </>
            ) : (
              <>
                <Moon className="h-3.5 w-3.5 text-indigo-500" />
                <span className="hidden sm:inline">Dark</span>
              </>
            )}
          </button>

          {/* Watchlist Toggle Button */}
          <button
            type="button"
            onClick={onToggleWatchlist}
            title={isWatchlistOpen ? 'Hide Watchlist' : 'Show Watchlist'}
            aria-label="Toggle Watchlist sidebar"
            className={`flex h-8 w-8 items-center justify-center rounded-md border transition-colors ${
              isWatchlistOpen
                ? 'border-[var(--tv-accent)]/50 bg-[var(--tv-accent)]/10 text-[var(--tv-accent)]'
                : 'border-[var(--tv-border)] bg-[var(--tv-bg)] text-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)]'
            }`}
          >
            {isWatchlistOpen ? (
              <PanelRightClose className="h-4 w-4" />
            ) : (
              <PanelRightOpen className="h-4 w-4" />
            )}
          </button>
        </div>
      </header>

      {/* Quick Symbol Search Modal (Strictly the 30 const.md symbols) */}
      {!onOpenSearch && isSearchOpen && (
        <SymbolSearchModal
          quotesOverride={quotes}
          onClose={() => setIsSearchOpen(false)}
          onSelectSymbol={onSelectSymbol}
          onOpenChart={onOpenChart}
        />
      )}
    </>
  );
});
