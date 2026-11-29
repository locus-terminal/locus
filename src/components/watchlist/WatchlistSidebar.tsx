// [MT5 | yasal veri kaynağı 2026-11-27] gecikme etiketi kaynağa göre.
import { isQuoteDelayed } from '../../services/quoteStatus.ts';
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import { createPortal } from 'react-dom';
import {
  Activity,
  Bookmark,
  CalendarDays,
  CandlestickChart,
  Check,
  ChevronDown,
  ChevronRight,
  Flag,
  FlagOff,
  Layers,
  Plus,
  Search,
  X,
} from 'lucide-react';
import {
  ALL_SYMBOL_IDS,
  DEFAULT_TIMEZONE,
  DEFAULT_WATCHLISTS,
  SYMBOL_GROUPS,
  SYMBOL_MAP,
} from '../../constants/symbols.ts';
import { useThrottledQuotes } from '../../services/marketStore.ts';
import type {
  QuoteTick,
  SymbolGroupId,
  SymbolId,
  ThemeMode,
  TimezoneId,
  WatchlistColor,
  WatchlistList,
} from '../../types/market.ts';
import {
  formatPlainPrice,
  formatShortTime,
  formatSignedChange,
  formatSignedPercent,
} from '../layout/formatters.ts';
import { PriceDisplay, SymbolBadge } from '../layout/SymbolBadge.tsx';
// Optional extension: per-symbol badge + header filter toggle (git-ignored src/private).
import { ExtSymbolBadge, useWatchlistFilter } from '../../extensions/index.tsx';
// [W1-E | MT5 ekonomik takvim] Sağ panelde Takvim sekmesi (TradingView sağ kenar "Ekonomik takvim" gibi).
import { CalendarPanel } from '../calendar/CalendarPanel.tsx';
import { appStorage } from '../../services/persist.ts';

const RIGHT_PANEL_TAB_KEY = 'tv_right_panel_tab_v1';
function loadCalendarOpen(): boolean {
  try {
    return appStorage.getItem(RIGHT_PANEL_TAB_KEY) === 'calendar';
  } catch {
    return false;
  }
}

export interface WatchlistSidebarProps {
  quotes?: Partial<Record<SymbolId, QuoteTick>>;
  selectedSymbol: SymbolId;
  theme: ThemeMode;
  timezone?: TimezoneId;
  onSelectSymbol: (symbol: SymbolId) => void;
  onOpenChart: (symbol: SymbolId) => void;
  onVisibleSymbolsChange?: (symbols: SymbolId[]) => void;
}

// -----------------------------------------------------------------------------
// [SIM-NI-01 | sim-9 Feature-A] Watchlist symbol flags (right-click Flag / Unflag)
// -----------------------------------------------------------------------------

export const WATCHLIST_FLAGS_STORAGE_KEY = 'tv_watchlist_flags_v1';

export type WatchlistFlagColor =
  | 'red'
  | 'orange'
  | 'green'
  | 'blue'
  | 'purple'
  | 'cyan'
  | 'pink';

export type WatchlistFlags = Partial<Record<SymbolId, WatchlistFlagColor>>;

/** TradingView-style flag palette (order = menu order). */
export const WATCHLIST_FLAG_COLORS: Readonly<
  Record<WatchlistFlagColor, { label: string; hex: string }>
> = {
  red: { label: 'Red', hex: '#f23645' },
  orange: { label: 'Orange', hex: '#ff9800' },
  green: { label: 'Green', hex: '#089981' },
  blue: { label: 'Blue', hex: '#2962ff' },
  purple: { label: 'Purple', hex: '#9c27b0' },
  cyan: { label: 'Cyan', hex: '#00bcd4' },
  pink: { label: 'Pink', hex: '#e91e63' },
};

const FLAG_COLOR_ORDER = Object.keys(WATCHLIST_FLAG_COLORS) as WatchlistFlagColor[];
const DEFAULT_FLAG_COLOR: WatchlistFlagColor = 'red';
const ALLOWED_FLAG_SYMBOLS: ReadonlySet<string> = new Set<string>(ALL_SYMBOL_IDS);

function isWatchlistFlagColor(v: unknown): v is WatchlistFlagColor {
  return (
    typeof v === 'string' &&
    Object.prototype.hasOwnProperty.call(WATCHLIST_FLAG_COLORS, v)
  );
}

/**
 * Sanitizes persisted flags: only the 30 const.md symbols and known color keys survive;
 * prototype keys (`__proto__`, `constructor`, …), arrays and non-objects are rejected.
 */
export function sanitizeWatchlistFlags(raw: unknown): WatchlistFlags {
  const out: WatchlistFlags = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const key of Object.keys(raw)) {
    if (!ALLOWED_FLAG_SYMBOLS.has(key)) continue;
    const value = (raw as Record<string, unknown>)[key];
    if (isWatchlistFlagColor(value)) {
      out[key as SymbolId] = value;
    }
  }
  return out;
}

export function loadWatchlistFlags(): WatchlistFlags {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = appStorage.getItem(WATCHLIST_FLAGS_STORAGE_KEY);
    if (!raw) return {};
    return sanitizeWatchlistFlags(JSON.parse(raw));
  } catch {
    return {};
  }
}

function saveWatchlistFlags(flags: WatchlistFlags): void {
  try {
    if (typeof localStorage === 'undefined') return;
    appStorage.setItem(WATCHLIST_FLAGS_STORAGE_KEY, JSON.stringify(flags));
  } catch {
    // Ignore quota / security errors
  }
}

/** Pure toggle used by Alt+Enter and the context menu (`color` omitted → toggle default). */
export function toggleWatchlistFlag(
  flags: WatchlistFlags,
  symbol: SymbolId,
  color?: WatchlistFlagColor | null
): WatchlistFlags {
  if (!ALLOWED_FLAG_SYMBOLS.has(symbol)) return flags;
  const next: WatchlistFlags = { ...flags };
  if (color === null || (color === undefined && next[symbol] !== undefined)) {
    delete next[symbol];
  } else {
    next[symbol] = color ?? DEFAULT_FLAG_COLOR;
  }
  return next;
}

interface FlagMenuState {
  symbol: SymbolId;
  clientX: number;
  clientY: number;
  trigger: HTMLElement | null;
}

interface WatchlistFlagMenuProps {
  state: FlagMenuState;
  currentColor?: WatchlistFlagColor;
  lastColor: WatchlistFlagColor;
  flaggedOnly: boolean;
  onSetFlag: (symbol: SymbolId, color: WatchlistFlagColor | null) => void;
  onToggleFlaggedOnly: () => void;
  onClose: (restoreFocus: boolean) => void;
}

/** Portal context menu for a watchlist row (`data-modal` + `role="menu"`, viewport-clamped). */
function WatchlistFlagMenu({
  state,
  currentColor,
  lastColor,
  flaggedOnly,
  onSetFlag,
  onToggleFlaggedOnly,
  onClose,
}: WatchlistFlagMenuProps) {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState({ left: state.clientX, top: state.clientY });
  const ticker = SYMBOL_MAP[state.symbol].ticker;
  const isFlagged = currentColor !== undefined;

  // Keep inside the viewport (8px margin), flipping to the left/top when needed
  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const margin = 8;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const rect = el.getBoundingClientRect();
    let left = state.clientX;
    let top = state.clientY;
    if (left + rect.width > vw - margin) left = state.clientX - rect.width;
    if (top + rect.height > vh - margin) top = state.clientY - rect.height;
    left = Math.max(margin, Math.min(left, Math.max(margin, vw - rect.width - margin)));
    top = Math.max(margin, Math.min(top, Math.max(margin, vh - rect.height - margin)));
    setPos({ left, top });
  }, [state.clientX, state.clientY, isFlagged]);

  // Focus first item on open
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      menuRef.current
        ?.querySelector<HTMLElement>('[role="menuitem"],[role="menuitemradio"]')
        ?.focus();
    });
    return () => cancelAnimationFrame(id);
  }, [state.symbol, state.clientX, state.clientY]);

  // Dismiss: Esc, outside pointerdown, any scroll, resize, window blur
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose(true);
      }
    };
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (menuRef.current && target && menuRef.current.contains(target)) return;
      onClose(false);
    };
    const handleScroll = (e: Event) => {
      const target = e.target as Node | null;
      if (menuRef.current && target && menuRef.current.contains(target)) return;
      onClose(false);
    };
    const handleDismiss = () => onClose(false);
    document.addEventListener('keydown', handleKey, true);
    window.addEventListener('pointerdown', handlePointerDown, true);
    window.addEventListener('scroll', handleScroll, true);
    window.addEventListener('wheel', handleScroll, { capture: true, passive: true });
    window.addEventListener('resize', handleDismiss);
    window.addEventListener('blur', handleDismiss);
    return () => {
      document.removeEventListener('keydown', handleKey, true);
      window.removeEventListener('pointerdown', handlePointerDown, true);
      window.removeEventListener('scroll', handleScroll, true);
      window.removeEventListener('wheel', handleScroll, { capture: true });
      window.removeEventListener('resize', handleDismiss);
      window.removeEventListener('blur', handleDismiss);
    };
  }, [onClose]);

  const handleMenuKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const items = Array.from(
      menuRef.current?.querySelectorAll<HTMLElement>(
        '[role="menuitem"],[role="menuitemradio"],[role="menuitemcheckbox"]'
      ) ?? []
    );
    if (items.length === 0) return;
    const idx = items.indexOf(document.activeElement as HTMLElement);
    let next = -1;
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') next = (idx + 1) % items.length;
    else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft')
      next = (idx - 1 + items.length) % items.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = items.length - 1;
    else if (e.key === 'Tab') {
      e.preventDefault();
      onClose(true);
      return;
    }
    if (next >= 0) {
      e.preventDefault();
      e.stopPropagation();
      items[next].focus();
    }
  };

  const itemClass =
    'flex w-full items-center gap-2.5 px-3 py-1.5 text-left text-xs transition-colors outline-none hover:bg-[var(--tv-elevated)] focus-visible:bg-[var(--tv-elevated)]';

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      aria-label={`${ticker} watchlist menu`}
      data-modal="true"
      tabIndex={-1}
      onKeyDown={handleMenuKeyDown}
      onContextMenu={(e) => e.preventDefault()}
      style={{ left: `${pos.left}px`, top: `${pos.top}px`, maxHeight: 'calc(100vh - 16px)' }}
      className="fixed z-[1000] min-w-[200px] overflow-y-auto rounded-md border border-[var(--tv-border)] bg-[var(--tv-panel)] py-1 text-[var(--tv-text)] shadow-2xl outline-none select-none"
    >
      <button
        type="button"
        role="menuitem"
        aria-keyshortcuts="Alt+Enter"
        onClick={() => {
          onSetFlag(state.symbol, isFlagged ? null : lastColor);
          onClose(true);
        }}
        className={itemClass}
      >
        {isFlagged ? (
          <FlagOff className="h-3.5 w-3.5 text-[var(--tv-text-muted)]" />
        ) : (
          <Flag
            className="h-3.5 w-3.5"
            style={{ color: WATCHLIST_FLAG_COLORS[lastColor].hex }}
            fill="currentColor"
          />
        )}
        <span className="flex-1 font-medium">
          {isFlagged ? `Unflag ${ticker}` : `Flag ${ticker}`}
        </span>
        <span className="text-[10px] tabular-nums text-[var(--tv-text-muted)]">Alt+Enter</span>
      </button>

      <div
        role="group"
        aria-label="Flag color"
        className="flex items-center gap-1.5 px-3 py-1.5"
      >
        {FLAG_COLOR_ORDER.map((color) => {
          const active = currentColor === color;
          const meta = WATCHLIST_FLAG_COLORS[color];
          return (
            <button
              key={color}
              type="button"
              role="menuitemradio"
              aria-checked={active}
              aria-label={`${meta.label} flag`}
              title={`${meta.label} flag`}
              onClick={() => {
                onSetFlag(state.symbol, color);
                onClose(true);
              }}
              className={`flex h-5 w-5 items-center justify-center rounded-full outline-none transition-transform hover:scale-110 focus-visible:ring-2 focus-visible:ring-[var(--tv-accent)] ${
                active ? 'ring-2 ring-[var(--tv-text)] ring-offset-1 ring-offset-[var(--tv-panel)]' : ''
              }`}
              style={{ backgroundColor: meta.hex }}
            >
              {active && <Check className="h-3 w-3 text-white" strokeWidth={3} />}
            </button>
          );
        })}
      </div>

      <div className="my-1 h-px bg-[var(--tv-border)]" />

      <button
        type="button"
        role="menuitemcheckbox"
        aria-checked={flaggedOnly}
        onClick={() => {
          onToggleFlaggedOnly();
          onClose(true);
        }}
        className={itemClass}
      >
        <span className="flex h-3.5 w-3.5 items-center justify-center">
          {flaggedOnly && <Check className="h-3.5 w-3.5 text-[var(--tv-accent)]" />}
        </span>
        <span className="flex-1">Show flagged only</span>
      </button>
    </div>,
    document.body
  );
}

interface WatchlistRowProps {
  symbol: SymbolId;
  quote?: QuoteTick;
  isSelected: boolean;
  flash?: 'up' | 'down';
  // [SIM-NI-01 | sim-9 Feature-A] Flag color (undefined = not flagged) + right-click handler
  flagColor?: WatchlistFlagColor;
  onSelectSymbol: (symbol: SymbolId) => void;
  onOpenChart: (symbol: SymbolId) => void;
  onRowContextMenu?: (
    symbol: SymbolId,
    e: ReactMouseEvent<HTMLButtonElement>
  ) => void;
}

const WatchlistRow = memo(function WatchlistRow({
  symbol,
  quote,
  isSelected,
  flash,
  flagColor,
  onSelectSymbol,
  onOpenChart,
  onRowContextMenu,
}: WatchlistRowProps) {
  const info = SYMBOL_MAP[symbol];
  const chg = quote?.change ?? 0;
  const chgPct = quote?.changePercent ?? 0;
  const isDelayed = isQuoteDelayed(info, quote);

  const dirColor =
    quote === undefined
      ? 'text-[var(--tv-text-muted)]'
      : chg > 0
        ? 'text-[var(--tv-up)]'
        : chg < 0
          ? 'text-[var(--tv-down)]'
          : 'text-[var(--tv-text-muted)]';

  const flashClass =
    flash === 'up'
      ? 'bg-[#089981]/20 text-[#089981]'
      : flash === 'down'
        ? 'bg-[#f23645]/20 text-[#f23645]'
        : '';

  return (
    <button
      type="button"
      data-watchlist-symbol={symbol}
      onClick={() => onSelectSymbol(symbol)}
      onDoubleClick={() => onOpenChart(symbol)}
      // [SIM-NI-01 | sim-9 Feature-A] Right-click opens the Flag / Unflag portal menu
      onContextMenu={
        onRowContextMenu
          ? (e) => {
              e.preventDefault();
              onRowContextMenu(symbol, e);
            }
          : undefined
      }
      title={`${info.name} (${info.exchange}) — Click: Overview / Switch · Double-click: Full Chart · Right-click / Alt+Enter: Flag`}
      className={`relative grid w-full grid-cols-[minmax(0,1.25fr)_minmax(0,0.9fr)_minmax(0,0.75fr)_minmax(0,0.7fr)] items-center gap-1 border-l-2 px-2 py-1.5 text-left text-xs transition-colors hover:bg-[var(--tv-elevated)]/75 ${
        isSelected
          ? 'border-l-[var(--tv-accent)] bg-[var(--tv-elevated)]'
          : 'border-l-transparent'
      }`}
    >
      {/* [SIM-NI-01 | sim-9 Feature-A] Colored left strip for flagged symbols */}
      {flagColor && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 left-0 w-[3px]"
          style={{ backgroundColor: WATCHLIST_FLAG_COLORS[flagColor].hex }}
        />
      )}
      {/* @container → extension badges can adapt to the cell width */}
      <div className="@container flex min-w-0 items-center gap-1.5">
        <SymbolBadge symbol={symbol} size="xs" />
        <span
          className={`truncate text-[11px] ${
            isSelected
              ? 'font-bold text-[var(--tv-text)]'
              : 'font-semibold text-[var(--tv-text)]'
          }`}
        >
          {info.ticker}
        </span>
        {/* [SIM-NI-01 | sim-9 Feature-A] Flag icon next to the ticker */}
        {flagColor && (
          <Flag
            aria-label={`${WATCHLIST_FLAG_COLORS[flagColor].label} flag`}
            className="h-3 w-3 shrink-0"
            style={{ color: WATCHLIST_FLAG_COLORS[flagColor].hex }}
            fill="currentColor"
          />
        )}
        <ExtSymbolBadge symbol={symbol} variant="auto" />
        {isDelayed && (
          <span
            title="10 minute delayed futures feed (session gaps permitted)"
            className="shrink-0 rounded bg-amber-500/15 px-1 py-0 text-[9px] font-bold text-amber-500"
          >
            10m D
          </span>
        )}
      </div>

      <div
        className={`rounded px-1 py-0.5 text-right text-[11px] font-medium transition-colors duration-300 ${
          flashClass || 'text-[var(--tv-text)]'
        }`}
      >
        <PriceDisplay price={quote?.price} info={info} />
      </div>

      <div
        className={`truncate text-right font-mono text-[11px] tabular-nums ${dirColor}`}
      >
        {quote ? formatSignedChange(quote.change, info.decimals) : '—'}
      </div>

      <div
        className={`truncate text-right font-mono text-[11px] font-medium tabular-nums ${dirColor}`}
      >
        {quote ? formatSignedPercent(chgPct) : '—'}
      </div>
    </button>
  );
});

const LIST_COLOR_CLASS: Record<WatchlistColor, string> = {
  red: 'text-[#f23645]',
  blue: 'text-[#2962ff]',
  green: 'text-[#089981]',
  orange: 'text-amber-500',
  purple: 'text-purple-500',
  none: 'text-[var(--tv-text-muted)]',
};

const LIST_DOT_CLASS: Record<WatchlistColor, string> = {
  red: 'bg-[#f23645]',
  blue: 'bg-[#2962ff]',
  green: 'bg-[#089981]',
  orange: 'bg-amber-500',
  purple: 'bg-purple-500',
  none: 'bg-[var(--tv-text-muted)]',
};

/**
 * TradingView-inspired collapsible Watchlist Sidebar.
 * Displays strictly the 30 const.md symbols across the 6 canonical groups.
 */
export const WatchlistSidebar = memo(function WatchlistSidebar({
  quotes: quotesOverride,
  selectedSymbol,
  theme,
  timezone = DEFAULT_TIMEZONE,
  onSelectSymbol,
  onOpenChart,
  onVisibleSymbolsChange,
}: WatchlistSidebarProps) {
  const storeQuotes = useThrottledQuotes(250);
  const quotes = quotesOverride ?? storeQuotes;
  // [W1-E | MT5 ekonomik takvim] Takvim paneli izleme listesinin üstüne açılır; liste durumu korunur (unmount yok).
  const [calendarOpen, setCalendarOpen] = useState<boolean>(loadCalendarOpen);
  useEffect(() => {
    try {
      appStorage.setItem(RIGHT_PANEL_TAB_KEY, calendarOpen ? 'calendar' : 'watchlist');
    } catch {
      // depolama kapalı
    }
  }, [calendarOpen]);

  const [lists, setLists] = useState<WatchlistList[]>(() =>
    DEFAULT_WATCHLISTS.map((list) => ({
      ...list,
      symbols: [...list.symbols],
    })),
  );
  const [activeListId, setActiveListId] = useState<string>(
    DEFAULT_WATCHLISTS[0].id,
  );
  const [showAll30, setShowAll30] = useState<boolean>(false);
  const [isListMenuOpen, setIsListMenuOpen] = useState<boolean>(false);
  const [isAddPickerOpen, setIsAddPickerOpen] = useState<boolean>(false);
  const [filterQuery, setFilterQuery] = useState<string>('');
  const [isFilterVisible, setIsFilterVisible] = useState<boolean>(false);
  const [collapsedGroups, setCollapsedGroups] = useState<
    Partial<Record<SymbolGroupId, boolean>>
  >({});

  // [SIM-NI-01 | sim-9 Feature-A] Persistent (localStorage) symbol flags + flagged-only filter
  const [flags, setFlags] = useState<WatchlistFlags>(() => loadWatchlistFlags());
  const [flaggedOnly, setFlaggedOnly] = useState<boolean>(false);
  const [lastFlagColor, setLastFlagColor] =
    useState<WatchlistFlagColor>(DEFAULT_FLAG_COLOR);
  const [flagMenu, setFlagMenu] = useState<FlagMenuState | null>(null);
  // Optional extension filter (header toggle).
  const extFilter = useWatchlistFilter();
  const extFilterOn = extFilter.visible && extFilter.active;
  const extAllowed = extFilter.allowed;
  const flagsRef = useRef(flags);
  flagsRef.current = flags;
  const lastFlagColorRef = useRef(lastFlagColor);
  lastFlagColorRef.current = lastFlagColor;
  const selectedSymbolRef = useRef(selectedSymbol);
  selectedSymbolRef.current = selectedSymbol;
  const skipNextFlagSaveRef = useRef(true);

  // Track live tick flashes (up/down) per symbol
  const listMenuRef = useRef<HTMLDivElement | null>(null);
  const prevPricesRef = useRef<Partial<Record<SymbolId, number>>>({});
  const flashTimersRef = useRef<Partial<Record<SymbolId, number>>>({});
  const [flashDir, setFlashDir] = useState<
    Partial<Record<SymbolId, 'up' | 'down'>>
  >({});

  useEffect(() => {
    const updates: Partial<Record<SymbolId, 'up' | 'down'>> = {};
    let hasUpdates = false;

    for (const sym of ALL_SYMBOL_IDS) {
      const nextPrice = quotes[sym]?.price;
      const prevPrice = prevPricesRef.current[sym];
      if (nextPrice !== undefined && Number.isFinite(nextPrice)) {
        if (prevPrice !== undefined && nextPrice !== prevPrice) {
          updates[sym] = nextPrice > prevPrice ? 'up' : 'down';
          hasUpdates = true;
          const existingTimer = flashTimersRef.current[sym];
          if (existingTimer !== undefined) {
            window.clearTimeout(existingTimer);
          }
          flashTimersRef.current[sym] = window.setTimeout(() => {
            setFlashDir((curr) => {
              if (!curr[sym]) return curr;
              const copy = { ...curr };
              delete copy[sym];
              return copy;
            });
          }, 480);
        }
        prevPricesRef.current[sym] = nextPrice;
      }
    }

    if (hasUpdates) {
      setFlashDir((curr) => ({ ...curr, ...updates }));
    }
  }, [quotes]);

  useEffect(() => {
    if (!isListMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (
        listMenuRef.current &&
        !listMenuRef.current.contains(e.target as Node)
      ) {
        setIsListMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [isListMenuOpen]);

  // [SIM-NI-01 | sim-9 Feature-A] Persist flags (skip the initial load echo)
  useEffect(() => {
    if (skipNextFlagSaveRef.current) {
      skipNextFlagSaveRef.current = false;
      return;
    }
    saveWatchlistFlags(flags);
  }, [flags]);

  // [SIM-NI-01 | sim-9 Feature-A] Cross-tab sync
  useEffect(() => {
    const handleStorage = (e: StorageEvent) => {
      if (e.key !== WATCHLIST_FLAGS_STORAGE_KEY) return;
      skipNextFlagSaveRef.current = true;
      setFlags(loadWatchlistFlags());
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, []);

  const setSymbolFlag = useCallback(
    (sym: SymbolId, color: WatchlistFlagColor | null) => {
      if (color !== null) setLastFlagColor(color);
      setFlags((prev) => toggleWatchlistFlag(prev, sym, color));
    },
    []
  );

  const handleRowContextMenu = useCallback(
    (sym: SymbolId, e: ReactMouseEvent<HTMLButtonElement>) => {
      let { clientX, clientY } = e;
      // Keyboard-invoked context menu (Shift+F10 / Menu key) reports 0,0 → anchor to row
      if (clientX === 0 && clientY === 0) {
        const rect = e.currentTarget.getBoundingClientRect();
        clientX = rect.left + 24;
        clientY = rect.bottom;
      }
      setFlagMenu({ symbol: sym, clientX, clientY, trigger: e.currentTarget });
    },
    []
  );

  const flagMenuRef = useRef(flagMenu);
  flagMenuRef.current = flagMenu;
  const closeFlagMenu = useCallback((restoreFocus: boolean) => {
    const trigger = flagMenuRef.current?.trigger ?? null;
    setFlagMenu(null);
    if (restoreFocus && trigger?.isConnected) {
      requestAnimationFrame(() => trigger.focus());
    }
  }, []);

  // [SIM-NI-01 | sim-9 Feature-A] Alt+Enter flags / unflags the focused row (else the selected symbol)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        e.key !== 'Enter' ||
        !e.altKey ||
        e.ctrlKey ||
        e.metaKey ||
        e.shiftKey ||
        e.repeat
      ) {
        return;
      }
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable ||
          target.closest('[role="dialog"]') ||
          // Our own flag menu handles its items; other modals keep their keys
          target.closest('[data-modal="true"]'))
      ) {
        return;
      }
      const rowSymbol = target
        ?.closest<HTMLElement>('[data-watchlist-symbol]')
        ?.getAttribute('data-watchlist-symbol');
      const sym =
        rowSymbol && ALLOWED_FLAG_SYMBOLS.has(rowSymbol)
          ? (rowSymbol as SymbolId)
          : selectedSymbolRef.current;
      e.preventDefault();
      const isFlagged = flagsRef.current[sym] !== undefined;
      setSymbolFlag(sym, isFlagged ? null : lastFlagColorRef.current);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [setSymbolFlag]);

  useEffect(() => {
    return () => {
      for (const id of Object.values(flashTimersRef.current)) {
        if (id !== undefined) window.clearTimeout(id);
      }
    };
  }, []);

  const activeList = useMemo(
    () => lists.find((l) => l.id === activeListId) ?? lists[0],
    [lists, activeListId],
  );

  const visibleSymbolSet = useMemo(() => {
    const listBase = showAll30 ? ALL_SYMBOL_IDS : activeList.symbols;
    // [SIM-NI-01 | sim-9 Feature-A] "Flagged only" filter
    const flaggedBase = flaggedOnly
      ? listBase.filter((sym) => flags[sym] !== undefined)
      : listBase;
    const base = extFilterOn
      ? flaggedBase.filter((sym) => extAllowed.has(sym))
      : flaggedBase;
    const q = filterQuery.trim().toLowerCase();
    if (!q) return new Set<SymbolId>(base);

    return new Set<SymbolId>(
      base.filter((sym) => {
        const info = SYMBOL_MAP[sym];
        return (
          info.ticker.toLowerCase().includes(q) ||
          info.name.toLowerCase().includes(q)
        );
      }),
    );
  }, [activeList, showAll30, filterQuery, flaggedOnly, flags, extFilterOn, extAllowed]);

  const orderedVisibleSymbols = useMemo(() => {
    const out: SymbolId[] = [];
    for (const group of SYMBOL_GROUPS) {
      for (const sym of group.symbols) {
        if (visibleSymbolSet.has(sym)) {
          out.push(sym);
        }
      }
    }
    return out;
  }, [visibleSymbolSet]);

  useEffect(() => {
    onVisibleSymbolsChange?.(orderedVisibleSymbols);
  }, [orderedVisibleSymbols, onVisibleSymbolsChange]);

  const toggleGroup = (groupId: SymbolGroupId) => {
    setCollapsedGroups((prev) => ({
      ...prev,
      [groupId]: !prev[groupId],
    }));
  };

  const toggleSymbolInActiveList = (sym: SymbolId) => {
    setLists((prev) =>
      prev.map((list) => {
        if (list.id !== activeList.id) return list;
        const exists = list.symbols.includes(sym);
        return {
          ...list,
          symbols: exists
            ? list.symbols.filter((s) => s !== sym)
            : [...list.symbols, sym],
        };
      }),
    );
  };

  const activeInfo = SYMBOL_MAP[selectedSymbol];
  const activeQuote = quotes[selectedSymbol];
  const activeChange = activeQuote?.change ?? 0;
  const activeChangeColor =
    activeQuote === undefined
      ? 'text-[var(--tv-text-muted)]'
      : activeChange > 0
        ? 'text-[var(--tv-up)]'
        : activeChange < 0
          ? 'text-[var(--tv-down)]'
          : 'text-[var(--tv-text-muted)]';

  // Day range progress bar calculation for bottom quick-stats
  const dayLow = activeQuote?.low;
  const dayHigh = activeQuote?.high;
  const dayRangePct =
    activeQuote &&
    dayLow !== undefined &&
    dayHigh !== undefined &&
    dayHigh > dayLow
      ? Math.max(
          0,
          Math.min(100, ((activeQuote.price - dayLow) / (dayHigh - dayLow)) * 100),
        )
      : null;

  return (
    <aside
      data-theme={theme}
      className="relative flex w-80 shrink-0 flex-col border-l border-[var(--tv-border)] bg-[var(--tv-panel)] select-none"
    >
      {/* [W1-E | MT5 ekonomik takvim] Takvim paneli (liste üstünde tam yükseklik katman) */}
      {calendarOpen && (
        <div className="absolute inset-0 z-40 flex flex-col">
          <CalendarPanel
            timezone={timezone}
            selectedSymbol={selectedSymbol}
            onClose={() => setCalendarOpen(false)}
          />
        </div>
      )}
      {/* Top Watchlist Bar */}
      <div className="flex h-10 shrink-0 items-center justify-between gap-1 border-b border-[var(--tv-border)] px-2.5">
        <div ref={listMenuRef} className="relative">
          <button
            type="button"
            onClick={() => {
              setIsListMenuOpen((prev) => !prev);
              setIsAddPickerOpen(false);
            }}
            className="flex items-center gap-1.5 rounded px-1.5 py-1 text-xs font-semibold text-[var(--tv-text)] transition-colors hover:bg-[var(--tv-elevated)]"
          >
            <Bookmark
              className={`h-3.5 w-3.5 fill-current ${LIST_COLOR_CLASS[activeList.color]}`}
            />
            <span className="max-w-[110px] truncate">{activeList.name}</span>
            <ChevronDown className="h-3 w-3 text-[var(--tv-text-muted)]" />
          </button>

          {isListMenuOpen && (
            <div className="absolute top-9 left-0 z-30 w-52 rounded-lg border border-[var(--tv-border)] bg-[var(--tv-panel)] py-1 shadow-xl">
              <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--tv-text-muted)]">
                Watchlists
              </div>
              {lists.map((list) => {
                const isActive = list.id === activeList.id && !showAll30;
                return (
                  <button
                    key={list.id}
                    type="button"
                    onClick={() => {
                      setActiveListId(list.id);
                      setShowAll30(false);
                      setIsListMenuOpen(false);
                    }}
                    className={`flex w-full items-center justify-between px-3 py-1.5 text-left text-xs transition-colors hover:bg-[var(--tv-elevated)] ${
                      isActive ? 'bg-[var(--tv-elevated)] font-semibold' : ''
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <span
                        className={`h-2 w-2 rounded-full ${LIST_DOT_CLASS[list.color]}`}
                      />
                      <span>{list.name}</span>
                    </span>
                    <span className="font-mono text-[11px] text-[var(--tv-text-muted)]">
                      {list.symbols.length}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex items-center gap-1">
          {/* [W1-E | MT5 ekonomik takvim] Takvim panelini aç */}
          <button
            type="button"
            onClick={() => setCalendarOpen(true)}
            title="Ekonomik takvim (MT5)"
            aria-label="Ekonomik takvim"
            className="rounded p-1 text-[var(--tv-text-muted)] transition-colors hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)]"
          >
            <CalendarDays className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setShowAll30((prev) => !prev)}
            title="Toggle showing all 30 const.md symbols or current list"
            className={`flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold transition-colors ${
              showAll30 || activeList.symbols.length === 30
                ? 'bg-[var(--tv-accent)]/15 text-[var(--tv-accent)]'
                : 'border border-[var(--tv-border)] text-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)]'
            }`}
          >
            <Layers className="h-3 w-3" />
            <span>{showAll30 ? 'All 30' : `${visibleSymbolSet.size}/30`}</span>
          </button>

          {/* [SIM-NI-01 | sim-9 Feature-A] Flagged-only filter toggle */}
          <button
            type="button"
            onClick={() => setFlaggedOnly((prev) => !prev)}
            aria-pressed={flaggedOnly}
            title={
              flaggedOnly
                ? 'Show all symbols'
                : 'Show flagged symbols only (right-click a row or Alt+Enter to flag)'
            }
            className={`rounded p-1 transition-colors ${
              flaggedOnly
                ? 'bg-[var(--tv-elevated)] text-[var(--tv-accent)]'
                : 'text-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)]'
            }`}
          >
            <Flag
              className="h-3.5 w-3.5"
              fill={flaggedOnly ? 'currentColor' : 'none'}
            />
          </button>

          <button
            type="button"
            onClick={() => {
              setIsFilterVisible((prev) => !prev);
              setIsListMenuOpen(false);
              setIsAddPickerOpen(false);
            }}
            title="Filter watchlist symbols"
            className={`rounded p-1 transition-colors ${
              isFilterVisible || filterQuery
                ? 'bg-[var(--tv-elevated)] text-[var(--tv-accent)]'
                : 'text-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)]'
            }`}
          >
            <Search className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={() => {
              setIsAddPickerOpen((prev) => !prev);
              setIsListMenuOpen(false);
            }}
            title="Manage symbols in active list (strictly 30 const.md symbols)"
            className={`rounded p-1 transition-colors ${
              isAddPickerOpen
                ? 'bg-[var(--tv-elevated)] text-[var(--tv-accent)]'
                : 'text-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)]'
            }`}
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Inline Filter Bar */}
      {isFilterVisible && (
        <div className="flex items-center gap-1.5 border-b border-[var(--tv-border)] bg-[var(--tv-bg)]/60 px-2.5 py-1.5">
          <Search className="h-3 w-3 text-[var(--tv-text-muted)]" />
          <input
            type="text"
            value={filterQuery}
            onChange={(e) => setFilterQuery(e.target.value)}
            placeholder="Filter symbols..."
            className="flex-1 bg-transparent text-xs text-[var(--tv-text)] placeholder-[var(--tv-text-muted)] outline-none"
          />
          {filterQuery && (
            <button
              type="button"
              onClick={() => setFilterQuery('')}
              className="text-[var(--tv-text-muted)] hover:text-[var(--tv-text)]"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
      )}

      {/* Quick Symbol Toggle Popover (Strictly 30 symbols) */}
      {isAddPickerOpen && (
        <div className="border-b border-[var(--tv-border)] bg-[var(--tv-bg)] p-2">
          <div className="mb-1.5 flex items-center justify-between text-[11px]">
            <span className="font-semibold text-[var(--tv-text)]">
              Edit {activeList.name} (30 symbols)
            </span>
            <button
              type="button"
              onClick={() => setIsAddPickerOpen(false)}
              className="text-[var(--tv-text-muted)] hover:text-[var(--tv-text)]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="grid max-h-40 grid-cols-3 gap-1 overflow-y-auto">
            {ALL_SYMBOL_IDS.map((sym) => {
              const inList = activeList.symbols.includes(sym);
              return (
                <button
                  key={sym}
                  type="button"
                  onClick={() => toggleSymbolInActiveList(sym)}
                  className={`rounded border px-1.5 py-1 text-left text-[10px] font-medium transition-colors ${
                    inList
                      ? 'border-[var(--tv-accent)]/60 bg-[var(--tv-accent)]/15 text-[var(--tv-accent)]'
                      : 'border-[var(--tv-border)] text-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)]'
                  }`}
                >
                  {sym}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Column Headers */}
      <div className="grid grid-cols-[minmax(0,1.25fr)_minmax(0,0.9fr)_minmax(0,0.75fr)_minmax(0,0.7fr)] border-b border-[var(--tv-border)] px-2.5 py-1.5 text-[10px] font-semibold uppercase tracking-wide text-[var(--tv-text-muted)]">
        <span className="flex items-center gap-1.5 whitespace-nowrap">
          <span>Symbol</span>
          {extFilter.visible && (
            <button
              type="button"
              aria-pressed={extFilterOn}
              onClick={extFilter.toggle}
              title={extFilterOn ? 'Tüm sembolleri göster' : extFilter.title}
              className={`relative z-10 rounded px-1 py-[1px] text-[9px] font-bold tracking-normal normal-case transition-colors ${
                extFilterOn
                  ? 'bg-[var(--tv-accent)] text-white'
                  : extAllowed.size > 0
                    ? 'bg-[var(--tv-accent)]/12 text-[var(--tv-accent)] hover:bg-[var(--tv-accent)]/20'
                    : 'text-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)]'
              }`}
            >
              {extFilter.label}
            </button>
          )}
        </span>
        <span className="text-right">Last</span>
        <span className="text-right">Chg</span>
        <span className="text-right">Chg%</span>
      </div>

      {/* Categorized Watchlist Rows */}
      <div className="flex-1 overflow-y-auto">
        {visibleSymbolSet.size === 0 ? (
          <div className="px-3 py-8 text-center text-xs text-[var(--tv-text-muted)]">
            {/* [SIM-NI-01 | sim-9 Feature-A] Empty state for the flagged-only filter */}
            {extFilterOn && !filterQuery.trim()
              ? extFilter.emptyText
              : flaggedOnly && !filterQuery.trim()
                ? 'No flagged symbols. Right-click a row or press Alt+Enter to flag.'
                : 'No symbols match filter.'}
          </div>
        ) : (
          SYMBOL_GROUPS.map((group) => {
            const groupSymbols = group.symbols.filter((sym) =>
              visibleSymbolSet.has(sym),
            );
            if (groupSymbols.length === 0) return null;

            const isCollapsed = Boolean(collapsedGroups[group.id]);

            return (
              <div key={group.id} className="border-b border-[var(--tv-border)]/40">
                <button
                  type="button"
                  onClick={() => toggleGroup(group.id)}
                  className="flex w-full items-center justify-between bg-[var(--tv-elevated)]/55 px-2.5 py-1 text-left text-[10px] font-bold uppercase tracking-wider text-[var(--tv-text-muted)] transition-colors hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)]"
                >
                  <span className="flex items-center gap-1">
                    {isCollapsed ? (
                      <ChevronRight className="h-3 w-3" />
                    ) : (
                      <ChevronDown className="h-3 w-3" />
                    )}
                    <span>{group.label}</span>
                  </span>
                  <span className="font-mono text-[10px] opacity-75">
                    {groupSymbols.length}
                  </span>
                </button>

                {!isCollapsed &&
                  groupSymbols.map((sym) => (
                    <WatchlistRow
                      key={sym}
                      symbol={sym}
                      quote={quotes[sym]}
                      isSelected={sym === selectedSymbol}
                      flash={flashDir[sym]}
                      flagColor={flags[sym]}
                      onSelectSymbol={onSelectSymbol}
                      onOpenChart={onOpenChart}
                      onRowContextMenu={handleRowContextMenu}
                    />
                  ))}
              </div>
            );
          })
        )}
      </div>

      {/* Bottom Active Symbol Quick-Stats Footer */}
      <div className="shrink-0 border-t border-[var(--tv-border)] bg-[var(--tv-bg)]/80 p-3">
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <SymbolBadge symbol={selectedSymbol} size="sm" />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-bold text-[var(--tv-text)]">
                  {activeInfo.ticker}
                </span>
                <span className="text-[10px] text-[var(--tv-text-muted)]">
                  {activeInfo.exchange}
                </span>
                {isQuoteDelayed(activeInfo, activeQuote) && (
                  <span className="rounded bg-amber-500/15 px-1 py-0 text-[9px] font-bold text-amber-500">
                    10m D
                  </span>
                )}
              </div>
              <p className="truncate text-[11px] text-[var(--tv-text-muted)]">
                {activeInfo.name}
              </p>
            </div>
          </div>

          <span
            className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
              activeQuote?.marketStatus === 'closed'
                ? 'bg-[var(--tv-elevated)] text-[var(--tv-text-muted)]'
                : 'bg-[var(--tv-up)]/15 text-[var(--tv-up)]'
            }`}
          >
            {activeQuote?.marketStatus === 'closed' ? 'Closed' : 'Open'}
          </span>
        </div>

        <div className="mt-2 flex items-baseline justify-between gap-2">
          <PriceDisplay
            price={activeQuote?.price}
            info={activeInfo}
            className="text-lg font-bold text-[var(--tv-text)]"
          />
          <div className={`font-mono text-xs font-medium tabular-nums ${activeChangeColor}`}>
            {activeQuote ? (
              <>
                {formatSignedChange(activeQuote.change, activeInfo.decimals)}{' '}
                ({formatSignedPercent(activeQuote.changePercent)})
              </>
            ) : (
              'Awaiting quote'
            )}
          </div>
        </div>

        {/* Day's Range Mini Meter */}
        {dayRangePct !== null && dayLow !== undefined && dayHigh !== undefined && (
          <div className="mt-2 space-y-1">
            <div className="flex items-center justify-between text-[10px] text-[var(--tv-text-muted)]">
              <span className="font-mono tabular-nums">
                L: {formatPlainPrice(dayLow, activeInfo)}
              </span>
              <span>Day&apos;s Range</span>
              <span className="font-mono tabular-nums">
                H: {formatPlainPrice(dayHigh, activeInfo)}
              </span>
            </div>
            <div className="relative h-1.5 w-full rounded-full bg-[var(--tv-elevated)]">
              <div
                className="h-full rounded-full bg-[var(--tv-accent)]/40"
                style={{ width: `${dayRangePct}%` }}
              />
              <span
                className="absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[var(--tv-panel)] bg-[var(--tv-accent)]"
                style={{ left: `${dayRangePct}%` }}
              />
            </div>
          </div>
        )}

        <div className="mt-2.5 grid grid-cols-2 gap-x-3 gap-y-1 text-[10px]">
          <div className="flex items-center justify-between text-[var(--tv-text-muted)]">
            <span>Prev Close</span>
            <span className="font-mono text-[var(--tv-text)] tabular-nums">
              {activeQuote
                ? formatPlainPrice(activeQuote.prevClose, activeInfo)
                : '—'}
            </span>
          </div>
          <div className="flex items-center justify-between text-[var(--tv-text-muted)]">
            <span>Updated</span>
            <span className="font-mono text-[var(--tv-text)] tabular-nums">
              {activeQuote
                ? formatShortTime(activeQuote.timestamp, timezone)
                : '—'}
            </span>
          </div>
          {activeQuote?.bid !== undefined && activeQuote?.ask !== undefined && (
            <>
              <div className="flex items-center justify-between text-[var(--tv-text-muted)]">
                <span>Bid</span>
                <span className="font-mono text-[var(--tv-text)] tabular-nums">
                  {formatPlainPrice(activeQuote.bid, activeInfo)}
                </span>
              </div>
              <div className="flex items-center justify-between text-[var(--tv-text-muted)]">
                <span>Ask</span>
                <span className="font-mono text-[var(--tv-text)] tabular-nums">
                  {formatPlainPrice(activeQuote.ask, activeInfo)}
                </span>
              </div>
            </>
          )}
        </div>

        <div className="mt-2.5 grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => onSelectSymbol(selectedSymbol)}
            className="flex items-center justify-center gap-1 rounded border border-[var(--tv-border)] bg-[var(--tv-panel)] py-1 text-[11px] font-medium text-[var(--tv-text)] transition-colors hover:bg-[var(--tv-elevated)]"
          >
            <Activity className="h-3 w-3 text-[var(--tv-accent)]" />
            <span>Overview</span>
          </button>
          <button
            type="button"
            onClick={() => onOpenChart(selectedSymbol)}
            className="flex items-center justify-center gap-1 rounded bg-[var(--tv-accent)] py-1 text-[11px] font-medium text-white transition-opacity hover:opacity-90"
          >
            <CandlestickChart className="h-3 w-3" />
            <span>Full Chart</span>
          </button>
        </div>
      </div>

      {/* [SIM-NI-01 | sim-9 Feature-A] Row Flag / Unflag context menu */}
      {flagMenu && (
        <WatchlistFlagMenu
          state={flagMenu}
          currentColor={flags[flagMenu.symbol]}
          lastColor={lastFlagColor}
          flaggedOnly={flaggedOnly}
          onSetFlag={setSymbolFlag}
          onToggleFlaggedOnly={() => setFlaggedOnly((prev) => !prev)}
          onClose={closeFlagMenu}
        />
      )}
    </aside>
  );
});
