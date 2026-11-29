// [WATCHLIST-V2 | 2026-11-28] Yeni izleme listesi paneli (eski WatchlistSidebar'ın yerine).
// - Birden çok liste (oluştur / yeniden adlandır / sil / geç)
// - Sembol ekle (+) ve çıkar (sağ tık), sürükle-bırak ile sıralama
// - Sağ tık → araya başlık; başlıklar katlanabilir, yeniden adlandırılabilir
// - Alttaki sembol ayrıntı paneli kapatılabilir (tercih global saklanır)
import { memo, useEffect, useMemo, useRef, useState, type DragEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { OPEN_CALENDAR_PANEL_EVENT, consumeCalendarOpenPending } from '../../services/calendarOpen.ts';
import {
  Activity,
  CalendarDays,
  CandlestickChart,
  ChevronDown,
  ChevronRight,
  GripVertical,
  PanelBottomClose,
  PanelBottomOpen,
  Plus,
  X,
} from 'lucide-react';
import { ALL_SYMBOL_IDS, DEFAULT_TIMEZONE, SYMBOL_MAP } from '../../constants/symbols.ts';
import { useThrottledQuotes } from '../../services/marketStore.ts';
import { isQuoteDelayed } from '../../services/quoteStatus.ts';
import type { QuoteTick, SymbolId, ThemeMode, TimezoneId } from '../../types/market.ts';
import { formatPlainPrice, formatShortTime, formatSignedChange, formatSignedPercent } from '../layout/formatters.ts';
import { PriceDisplay, SymbolBadge } from '../layout/SymbolBadge.tsx';
import { ExtSymbolBadge } from '../../extensions/index.tsx';
import { CalendarPanel } from '../calendar/CalendarPanel.tsx';
import { appStorage } from '../../services/persist.ts';
import { getActiveList, listSymbols, useWatchlists, watchlistActions, type WatchItem } from './watchlists.ts';

const DETAILS_KEY = 'tv_watchlist_details_open_v1';
// [2026-11-28] İzleme listesi sol kenarından sürüklenerek genişletilir/daraltılır (çift tık: varsayılan).
const WIDTH_KEY = 'tv_watchlist_width_v1';
const DEFAULT_WIDTH = 320;
const MIN_WIDTH = 220;

function clampWidth(w: number): number {
  const max = Math.max(MIN_WIDTH, Math.min(900, window.innerWidth - 360));
  return Math.round(Math.min(max, Math.max(MIN_WIDTH, w)));
}

function readWidth(): number {
  try {
    const n = Number(appStorage.getItem(WIDTH_KEY));
    if (Number.isFinite(n) && n > 0) return clampWidth(n);
  } catch {
    // yok say
  }
  return DEFAULT_WIDTH;
}

export interface WatchlistPanelProps {
  selectedSymbol: SymbolId;
  theme: ThemeMode;
  timezone?: TimezoneId;
  onSelectSymbol: (symbol: SymbolId) => void;
  onOpenChart: (symbol: SymbolId) => void;
  onVisibleSymbolsChange?: (symbols: SymbolId[]) => void;
  /** [2026-11-28] Sağ tık → "Yeni sekmede aç": aynı yerleşimle yeni sekme, bu sembolle. */
  onOpenInNewTab?: (symbol: SymbolId) => void;
}

type Menu =
  | { kind: 'item'; x: number; y: number; item: WatchItem }
  | { kind: 'empty'; x: number; y: number };

type Prompt = { title: string; initial: string; onOk: (v: string) => void };

const btn =
  'flex h-7 w-7 items-center justify-center rounded text-[var(--tv-text-muted)] transition-colors hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)]';
const menuItem =
  'flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-[var(--tv-text)] hover:bg-[var(--tv-elevated)]';

function Popup({ x, y, onClose, children }: { x: number; y: number; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });
  useEffect(() => {
    const el = ref.current;
    if (el) {
      const r = el.getBoundingClientRect();
      setPos({
        left: Math.max(4, Math.min(x, window.innerWidth - r.width - 4)),
        top: Math.max(4, Math.min(y, window.innerHeight - r.height - 4)),
      });
    }
    const down = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('mousedown', down);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('mousedown', down);
      document.removeEventListener('keydown', key);
    };
  }, [x, y, onClose]);
  return createPortal(
    <div
      ref={ref}
      role="menu"
      data-modal="true"
      style={{ left: pos.left, top: pos.top }}
      className="fixed z-[200] min-w-48 rounded-md border border-[var(--tv-border)] bg-[var(--tv-panel)] py-1 shadow-2xl"
    >
      {children}
    </div>,
    document.body,
  );
}

function PromptBox({ p, onClose }: { p: Prompt; onClose: () => void }) {
  const [v, setV] = useState(p.initial);
  return createPortal(
    <div className="fixed inset-0 z-[210] flex items-start justify-center bg-black/30 pt-40" data-modal="true" role="dialog" onMouseDown={onClose}>
      <form
        onMouseDown={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          if (v.trim()) p.onOk(v.trim());
          onClose();
        }}
        className="w-72 rounded-md border border-[var(--tv-border)] bg-[var(--tv-panel)] p-3 shadow-2xl"
      >
        <div className="mb-2 text-xs font-semibold text-[var(--tv-text)]">{p.title}</div>
        <input
          autoFocus
          value={v}
          maxLength={40}
          onChange={(e) => setV(e.target.value)}
          onKeyDown={(e) => e.key === 'Escape' && onClose()}
          className="w-full rounded border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2 py-1 text-xs text-[var(--tv-text)] outline-none focus:border-[var(--tv-accent)]"
        />
        <div className="mt-2 flex justify-end gap-1.5">
          <button type="button" onClick={onClose} className="rounded px-2 py-1 text-xs text-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)]">
            Vazgeç
          </button>
          <button type="submit" className="rounded bg-[var(--tv-accent)] px-2 py-1 text-xs font-medium text-white">
            Tamam
          </button>
        </div>
      </form>
    </div>,
    document.body,
  );
}

const SymbolRow = memo(function SymbolRow({
  symbol,
  quote,
  selected,
}: {
  symbol: SymbolId;
  quote?: QuoteTick;
  selected: boolean;
}) {
  const info = SYMBOL_MAP[symbol];
  const chg = quote?.change ?? 0;
  const dir =
    quote === undefined ? 'text-[var(--tv-text-muted)]' : chg > 0 ? 'text-[var(--tv-up)]' : chg < 0 ? 'text-[var(--tv-down)]' : 'text-[var(--tv-text-muted)]';
  return (
    <div
      className={`grid w-full grid-cols-[minmax(0,1.25fr)_minmax(0,0.9fr)_minmax(0,0.75fr)_minmax(0,0.7fr)] items-center gap-1 border-l-2 py-1.5 pr-2 pl-1 text-xs ${
        selected ? 'border-l-[var(--tv-accent)] bg-[var(--tv-elevated)]' : 'border-l-transparent'
      }`}
    >
      <div className="@container flex min-w-0 items-center gap-1.5">
        <SymbolBadge symbol={symbol} size="xs" />
        <span className={`truncate text-[11px] ${selected ? 'font-bold' : 'font-semibold'} text-[var(--tv-text)]`}>{info.ticker}</span>
        <ExtSymbolBadge symbol={symbol} variant="auto" />
        {isQuoteDelayed(info, quote) && (
          <span className="shrink-0 rounded bg-amber-500/15 px-1 text-[9px] font-bold text-amber-500">10m D</span>
        )}
      </div>
      <div className="truncate text-right text-[11px] font-medium text-[var(--tv-text)]">
        <PriceDisplay price={quote?.price} info={info} />
      </div>
      <div className={`truncate text-right font-mono text-[11px] tabular-nums ${dir}`}>
        {quote ? formatSignedChange(quote.change, info.decimals) : '—'}
      </div>
      <div className={`truncate text-right font-mono text-[11px] font-medium tabular-nums ${dir}`}>
        {quote ? formatSignedPercent(quote.changePercent ?? 0) : '—'}
      </div>
    </div>
  );
});

function DetailsPanel({
  symbol,
  quote,
  timezone,
  onClose,
  onSelectSymbol,
  onOpenChart,
}: {
  symbol: SymbolId;
  quote?: QuoteTick;
  timezone: TimezoneId;
  onClose: () => void;
  onSelectSymbol: (s: SymbolId) => void;
  onOpenChart: (s: SymbolId) => void;
}) {
  const info = SYMBOL_MAP[symbol];
  const chgColor =
    !quote || quote.change === 0 ? 'text-[var(--tv-text-muted)]' : quote.change > 0 ? 'text-[var(--tv-up)]' : 'text-[var(--tv-down)]';
  const lo = quote?.low;
  const hi = quote?.high;
  const pct = quote && lo !== undefined && hi !== undefined && hi > lo ? Math.max(0, Math.min(100, ((quote.price - lo) / (hi - lo)) * 100)) : null;
  return (
    <div className="relative shrink-0 border-t border-[var(--tv-border)] p-3">
      <button type="button" onClick={onClose} title="Ayrıntı panelini kapat" className={`${btn} absolute top-1.5 right-1.5 h-6 w-6`}>
        <X className="h-3.5 w-3.5" />
      </button>
      <div className="flex min-w-0 items-center gap-2 pr-6">
        <SymbolBadge symbol={symbol} size="sm" />
        <div className="min-w-0">
          <div className="text-xs font-bold text-[var(--tv-text)]">
            {info.ticker} <span className="text-[10px] font-normal text-[var(--tv-text-muted)]">{info.exchange}</span>
          </div>
          <p className="truncate text-[11px] text-[var(--tv-text-muted)]">{info.name}</p>
        </div>
      </div>
      <div className="mt-2 flex items-baseline justify-between gap-2">
        <PriceDisplay price={quote?.price} info={info} className="text-lg font-bold text-[var(--tv-text)]" />
        <div className={`font-mono text-xs tabular-nums ${chgColor}`}>
          {quote ? `${formatSignedChange(quote.change, info.decimals)} (${formatSignedPercent(quote.changePercent)})` : 'Fiyat bekleniyor'}
        </div>
      </div>
      {pct !== null && lo !== undefined && hi !== undefined && (
        <div className="mt-2 space-y-1">
          <div className="flex justify-between text-[10px] text-[var(--tv-text-muted)]">
            <span className="font-mono">L: {formatPlainPrice(lo, info)}</span>
            <span>Günlük aralık</span>
            <span className="font-mono">H: {formatPlainPrice(hi, info)}</span>
          </div>
          <div className="relative h-1.5 w-full rounded-full bg-[var(--tv-elevated)]">
            <div className="h-full rounded-full bg-[var(--tv-accent)]/40" style={{ width: `${pct}%` }} />
          </div>
        </div>
      )}
      <div className="mt-2 grid grid-cols-2 gap-x-3 text-[10px] text-[var(--tv-text-muted)]">
        <div className="flex justify-between">
          <span>Önceki kapanış</span>
          <span className="font-mono text-[var(--tv-text)]">{quote ? formatPlainPrice(quote.prevClose, info) : '—'}</span>
        </div>
        <div className="flex justify-between">
          <span>Güncelleme</span>
          <span className="font-mono text-[var(--tv-text)]">{quote ? formatShortTime(quote.timestamp, timezone) : '—'}</span>
        </div>
      </div>
      <div className="mt-2.5 grid grid-cols-2 gap-1.5">
        <button
          type="button"
          onClick={() => onSelectSymbol(symbol)}
          className="flex items-center justify-center gap-1 rounded border border-[var(--tv-border)] py-1 text-[11px] text-[var(--tv-text)] hover:bg-[var(--tv-elevated)]"
        >
          <Activity className="h-3 w-3 text-[var(--tv-accent)]" /> Genel bakış
        </button>
        <button
          type="button"
          onClick={() => onOpenChart(symbol)}
          className="flex items-center justify-center gap-1 rounded bg-[var(--tv-accent)] py-1 text-[11px] text-white hover:opacity-90"
        >
          <CandlestickChart className="h-3 w-3" /> Grafik
        </button>
      </div>
    </div>
  );
}

export const WatchlistPanel = memo(function WatchlistPanel({
  selectedSymbol,
  theme,
  timezone = DEFAULT_TIMEZONE,
  onSelectSymbol,
  onOpenChart,
  onVisibleSymbolsChange,
  onOpenInNewTab,
}: WatchlistPanelProps) {
  const [width, setWidth] = useState<number>(readWidth);
  const widthRef = useRef(width);
  widthRef.current = width;
  useEffect(() => {
    const onResize = () => setWidth((w) => clampWidth(w));
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  const startResize = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const startX = e.clientX;
    const startW = widthRef.current;
    const prevCursor = document.body.style.cursor;
    document.body.style.cursor = 'col-resize';
    const move = (ev: PointerEvent) => setWidth(clampWidth(startW + (startX - ev.clientX)));
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      document.body.style.cursor = prevCursor;
      try {
        appStorage.setItem(WIDTH_KEY, String(widthRef.current));
      } catch {
        // yok say
      }
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };
  const resetWidth = () => {
    setWidth(DEFAULT_WIDTH);
    try {
      appStorage.setItem(WIDTH_KEY, String(DEFAULT_WIDTH));
    } catch {
      // yok say
    }
  };
  const quotes = useThrottledQuotes(250);
  const wl = useWatchlists();
  const list = getActiveList(wl);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [listMenu, setListMenu] = useState<{ x: number; y: number } | null>(null);
  const [addOpen, setAddOpen] = useState<{ x: number; y: number } | null>(null);
  const [addQuery, setAddQuery] = useState('');
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  // Grafikteki olay kartında "Tüm ekonomik olayları gör" → takvim paneli.
  const [calendarOpen, setCalendarOpen] = useState(() => consumeCalendarOpenPending());
  useEffect(() => {
    const open = () => {
      consumeCalendarOpenPending();
      setCalendarOpen(true);
    };
    window.addEventListener(OPEN_CALENDAR_PANEL_EVENT, open);
    return () => window.removeEventListener(OPEN_CALENDAR_PANEL_EVENT, open);
  }, []);
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropBefore, setDropBefore] = useState<string | null | undefined>(undefined);
  const [detailsOpen, setDetailsOpen] = useState<boolean>(() => appStorage.getItem(DETAILS_KEY) !== '0');

  useEffect(() => {
    appStorage.setItem(DETAILS_KEY, detailsOpen ? '1' : '0');
  }, [detailsOpen]);

  const symbols = useMemo(() => listSymbols(list), [list]);
  useEffect(() => {
    onVisibleSymbolsChange?.(symbols);
  }, [symbols, onVisibleSymbolsChange]);

  // Katlanmış başlıkların altındaki semboller gizlenir.
  const rows = useMemo(() => {
    const out: { item: WatchItem; hidden: boolean }[] = [];
    let collapsed = false;
    for (const item of list.items) {
      if (item.kind === 'section') {
        collapsed = Boolean(item.collapsed);
        out.push({ item, hidden: false });
      } else out.push({ item, hidden: collapsed });
    }
    return out;
  }, [list]);

  const notInList = ALL_SYMBOL_IDS.filter((s) => !symbols.includes(s)).filter((s) => {
    const q = addQuery.trim().toUpperCase();
    return !q || s.includes(q) || SYMBOL_MAP[s].name.toUpperCase().includes(q);
  });

  const onDrop = () => {
    if (dragId && dropBefore !== undefined && dragId !== dropBefore) watchlistActions.moveItem(dragId, dropBefore);
    setDragId(null);
    setDropBefore(undefined);
  };

  return (
    <aside
      data-theme={theme}
      style={{ width }}
      className="relative flex h-full shrink-0 flex-col border-l border-[var(--tv-border)] bg-[var(--tv-panel)] select-none"
    >
      {/* Genişlik tutamacı (sol kenar) */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="İzleme listesi genişliği"
        title="Sürükle: genişlet / daralt · çift tık: varsayılan"
        onPointerDown={startResize}
        onDoubleClick={resetWidth}
        className="absolute inset-y-0 -left-1 z-50 w-2 cursor-col-resize transition-colors hover:bg-[var(--tv-accent)]/40 active:bg-[var(--tv-accent)]/60"
      />
      {calendarOpen && (
        <div className="absolute inset-0 z-40 flex flex-col">
          <CalendarPanel timezone={timezone} selectedSymbol={selectedSymbol} onClose={() => setCalendarOpen(false)} />
        </div>
      )}

      {/* Üst çubuk: liste adı ▾ · + · takvim · ayrıntı paneli */}
      <div className="flex h-10 shrink-0 items-center justify-between gap-1 border-b border-[var(--tv-border)] px-2">
        <button
          type="button"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setListMenu({ x: r.left, y: r.bottom + 4 });
          }}
          className="flex min-w-0 items-center gap-1 rounded px-1.5 py-1 text-xs font-semibold text-[var(--tv-text)] hover:bg-[var(--tv-elevated)]"
          title="Listeler"
        >
          <span className="truncate">{list.name}</span>
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--tv-text-muted)]" />
        </button>
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            className={btn}
            title="Sembol ekle"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              setAddQuery('');
              setAddOpen({ x: r.right - 256, y: r.bottom + 4 });
            }}
          >
            <Plus className="h-4 w-4" />
          </button>
          <button type="button" className={btn} title="Ekonomik takvim" onClick={() => setCalendarOpen(true)}>
            <CalendarDays className="h-4 w-4" />
          </button>
          <button
            type="button"
            className={btn}
            title={detailsOpen ? 'Alttaki ayrıntı panelini kapat' : 'Alttaki ayrıntı panelini aç'}
            onClick={() => setDetailsOpen((v) => !v)}
          >
            {detailsOpen ? <PanelBottomClose className="h-4 w-4" /> : <PanelBottomOpen className="h-4 w-4" />}
          </button>
        </div>
      </div>

      <div className="grid shrink-0 grid-cols-[minmax(0,1.25fr)_minmax(0,0.9fr)_minmax(0,0.75fr)_minmax(0,0.7fr)] gap-1 border-b border-[var(--tv-border)] py-1 pr-2 pl-3 text-[10px] font-semibold text-[var(--tv-text-muted)]">
        <span>Sembol</span>
        <span className="text-right">Son</span>
        <span className="text-right">Değ.</span>
        <span className="text-right">Değ.%</span>
      </div>

      {/* Liste gövdesi */}
      <div
        className="min-h-0 flex-1 overflow-y-auto"
        onContextMenu={(e) => {
          if (e.target === e.currentTarget) {
            e.preventDefault();
            setMenu({ kind: 'empty', x: e.clientX, y: e.clientY });
          }
        }}
        onDragOver={(e) => {
          if (!dragId) return;
          e.preventDefault();
          if (e.target === e.currentTarget) setDropBefore(null);
        }}
        onDrop={onDrop}
      >
        {rows.map(({ item, hidden }) => {
          if (hidden) return null;
          const isDropTarget = dragId !== null && dropBefore === item.id && dragId !== item.id;
          const common = {
            draggable: true,
            onDragStart: (e: DragEvent) => {
              setDragId(item.id);
              e.dataTransfer.effectAllowed = 'move';
            },
            onDragEnd: () => {
              setDragId(null);
              setDropBefore(undefined);
            },
            onDragOver: (e: DragEvent) => {
              if (!dragId) return;
              e.preventDefault();
              e.stopPropagation();
              const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
              const below = e.clientY > r.top + r.height / 2;
              if (!below) setDropBefore(item.id);
              else {
                const idx = list.items.findIndex((i) => i.id === item.id);
                const next = list.items[idx + 1];
                setDropBefore(next ? next.id : null);
              }
            },
            onDrop: (e: DragEvent) => {
              e.stopPropagation();
              onDrop();
            },
            onContextMenu: (e: ReactMouseEvent) => {
              e.preventDefault();
              setMenu({ kind: 'item', x: e.clientX, y: e.clientY, item });
            },
          };
          const line = isDropTarget ? <div className="pointer-events-none absolute inset-x-0 top-0 h-0.5 bg-[var(--tv-accent)]" /> : null;
          if (item.kind === 'section') {
            return (
              <div
                key={item.id}
                {...common}
                onClick={() => watchlistActions.toggleSection(item.id)}
                className={`group relative flex cursor-pointer items-center gap-1 bg-[var(--tv-bg)]/40 px-1.5 py-1 text-[11px] font-semibold tracking-wide text-[var(--tv-text-muted)] uppercase hover:text-[var(--tv-text)] ${
                  dragId === item.id ? 'opacity-40' : ''
                }`}
              >
                {line}
                <GripVertical className="h-3 w-3 opacity-0 group-hover:opacity-60" />
                {item.collapsed ? <ChevronRight className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                <span className="truncate">{item.title}</span>
              </div>
            );
          }
          return (
            <div
              key={item.id}
              {...common}
              onClick={() => onSelectSymbol(item.symbol)}
              onDoubleClick={() => onOpenChart(item.symbol)}
              className={`group relative flex cursor-pointer items-center hover:bg-[var(--tv-elevated)]/75 ${dragId === item.id ? 'opacity-40' : ''}`}
              title={`${SYMBOL_MAP[item.symbol].name} — tıkla: seç · çift tıkla: grafik · sürükle: sırala · sağ tık: menü`}
            >
              {line}
              <GripVertical className="h-3 w-3 shrink-0 text-[var(--tv-text-muted)] opacity-0 group-hover:opacity-60" />
              <div className="min-w-0 flex-1">
                <SymbolRow symbol={item.symbol} quote={quotes[item.symbol]} selected={item.symbol === selectedSymbol} />
              </div>
            </div>
          );
        })}
        {dragId && dropBefore === null && <div className="h-0.5 bg-[var(--tv-accent)]" />}
        {list.items.length === 0 && (
          <div className="px-3 py-6 text-center text-xs text-[var(--tv-text-muted)]">
            Liste boş. Sağ üstteki + ile sembol ekle.
          </div>
        )}
      </div>

      {detailsOpen && (
        <DetailsPanel
          symbol={selectedSymbol}
          quote={quotes[selectedSymbol]}
          timezone={timezone}
          onClose={() => setDetailsOpen(false)}
          onSelectSymbol={onSelectSymbol}
          onOpenChart={onOpenChart}
        />
      )}

      {/* Liste menüsü */}
      {listMenu && (
        <Popup x={listMenu.x} y={listMenu.y} onClose={() => setListMenu(null)}>
          {wl.lists.map((l) => (
            <button
              key={l.id}
              type="button"
              className={`${menuItem} ${l.id === list.id ? 'font-semibold text-[var(--tv-accent)]' : ''}`}
              onClick={() => {
                watchlistActions.setActive(l.id);
                setListMenu(null);
              }}
            >
              {l.name}
            </button>
          ))}
          <div className="my-1 h-px bg-[var(--tv-border)]" />
          <button
            type="button"
            className={menuItem}
            onClick={() => {
              setListMenu(null);
              setPrompt({ title: 'Yeni liste adı', initial: '', onOk: (v) => watchlistActions.createList(v) });
            }}
          >
            Yeni liste oluştur…
          </button>
          <button
            type="button"
            className={menuItem}
            onClick={() => {
              setListMenu(null);
              setPrompt({ title: 'Listeyi yeniden adlandır', initial: list.name, onOk: (v) => watchlistActions.renameList(list.id, v) });
            }}
          >
            Yeniden adlandır…
          </button>
          {wl.lists.length > 1 && (
            <button
              type="button"
              className={`${menuItem} text-[var(--tv-down)]`}
              onClick={() => {
                setListMenu(null);
                watchlistActions.deleteList(list.id);
              }}
            >
              Bu listeyi sil
            </button>
          )}
        </Popup>
      )}

      {/* Sembol ekle */}
      {addOpen && (
        <Popup x={addOpen.x} y={addOpen.y} onClose={() => setAddOpen(null)}>
          <div className="w-64 px-2 pb-1">
            <input
              autoFocus
              value={addQuery}
              onChange={(e) => setAddQuery(e.target.value)}
              placeholder="Sembol ara…"
              className="mb-1 w-full rounded border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2 py-1 text-xs text-[var(--tv-text)] outline-none focus:border-[var(--tv-accent)]"
            />
            <div className="max-h-72 overflow-y-auto">
              {notInList.length === 0 && <div className="px-1 py-2 text-xs text-[var(--tv-text-muted)]">Eklenecek sembol kalmadı.</div>}
              {notInList.map((s) => (
                <button key={s} type="button" className={`${menuItem} px-1`} onClick={() => watchlistActions.addSymbol(s)}>
                  <SymbolBadge symbol={s} size="xs" />
                  <span className="font-semibold">{SYMBOL_MAP[s].ticker}</span>
                  <span className="truncate text-[10px] text-[var(--tv-text-muted)]">{SYMBOL_MAP[s].name}</span>
                </button>
              ))}
            </div>
          </div>
        </Popup>
      )}

      {/* Sağ tık menüsü */}
      {menu && (
        <Popup x={menu.x} y={menu.y} onClose={() => setMenu(null)}>
          {menu.kind === 'item' && menu.item.kind === 'symbol' && (
            <>
              <button
                type="button"
                className={menuItem}
                onClick={() => {
                  onOpenChart((menu.item as Extract<WatchItem, { kind: 'symbol' }>).symbol);
                  setMenu(null);
                }}
              >
                Grafiği aç
              </button>
              {onOpenInNewTab && (
                <button
                  type="button"
                  className={menuItem}
                  onClick={() => {
                    onOpenInNewTab((menu.item as Extract<WatchItem, { kind: 'symbol' }>).symbol);
                    setMenu(null);
                  }}
                >
                  Yeni sekmede aç
                </button>
              )}
              <button
                type="button"
                className={menuItem}
                onClick={() => {
                  const before = menu.item.id;
                  setMenu(null);
                  setPrompt({ title: 'Başlık ekle (bu satırın üstüne)', initial: '', onOk: (v) => watchlistActions.addSection(v, before) });
                }}
              >
                Üstüne başlık ekle…
              </button>
              <button
                type="button"
                className={`${menuItem} text-[var(--tv-down)]`}
                onClick={() => {
                  watchlistActions.removeItem(menu.item.id);
                  setMenu(null);
                }}
              >
                Listeden çıkar
              </button>
            </>
          )}
          {menu.kind === 'item' && menu.item.kind === 'section' && (
            <>
              <button
                type="button"
                className={menuItem}
                onClick={() => {
                  const it = menu.item as Extract<WatchItem, { kind: 'section' }>;
                  setMenu(null);
                  setPrompt({ title: 'Başlığı yeniden adlandır', initial: it.title, onOk: (v) => watchlistActions.renameSection(it.id, v) });
                }}
              >
                Yeniden adlandır…
              </button>
              <button
                type="button"
                className={menuItem}
                onClick={() => {
                  const before = menu.item.id;
                  setMenu(null);
                  setPrompt({ title: 'Başlık ekle (bunun üstüne)', initial: '', onOk: (v) => watchlistActions.addSection(v, before) });
                }}
              >
                Üstüne başlık ekle…
              </button>
              <button
                type="button"
                className={`${menuItem} text-[var(--tv-down)]`}
                onClick={() => {
                  watchlistActions.removeItem(menu.item.id);
                  setMenu(null);
                }}
              >
                Başlığı sil (semboller kalır)
              </button>
            </>
          )}
          {menu.kind === 'empty' && (
            <button
              type="button"
              className={menuItem}
              onClick={() => {
                setMenu(null);
                setPrompt({ title: 'Başlık ekle (listenin sonuna)', initial: '', onOk: (v) => watchlistActions.addSection(v, null) });
              }}
            >
              Başlık ekle…
            </button>
          )}
        </Popup>
      )}

      {prompt && <PromptBox p={prompt} onClose={() => setPrompt(null)} />}
    </aside>
  );
});
