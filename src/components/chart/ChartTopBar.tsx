import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  ChevronDown,
  Download,
  Copy,
  Maximize,
  Minimize,
  Moon,
  PanelRightClose,
  PanelRightOpen,
  Rewind,
  Search,
  Star,
  Sun,
} from 'lucide-react';
import { toggleTimeframeFavorite, useTimeframeFavorites } from '../../services/timeframeFavorites.ts';
import { SYMBOL_GROUPS, SYMBOL_MAP, TIMEFRAMES } from '../../constants/symbols.ts';
// [LAYOUT | spec §2] Yerleşim (çoklu grafik) seçici popover'ı + aktif düzen mini ikonu.
import { ChartLayoutMenu, LayoutMiniIcon, useSavedLayoutStatus } from './ChartLayoutMenu.tsx';
// "Göstergeler" (ƒx) menüsü: gösterge ekle/kaldır.
import { IndicatorsMenu } from './IndicatorsMenu.tsx';
// [LAYOUT'LAR | 2026-11-28] Layout (çalışma alanı) menüsü — her layout kendi çizimlerini tutar.
import { WorkspaceMenu } from '../layout/WorkspaceMenu.tsx';
import {
  getLayoutMeta,
  type ChartLayoutId,
  type ChartLayoutState,
  type ChartType,
  type LayoutSyncOptions,
} from './chartLayout.ts';
import type {
  ConnectionStatus,
  SymbolId,
  ThemeMode,
  Timeframe,
} from '../../types/market.ts';

export interface ChartTopBarProps {
  symbol: SymbolId;
  timeframe: Timeframe;
  /** @deprecated Countdown badge removed from top bar; kept optional for compatibility. */
  countdown?: string;
  /** @deprecated WS status badge removed from top bar; kept optional for compatibility. */
  wsStatus?: ConnectionStatus;
  isCapturingSnapshot: boolean;
  snapshotCopiedRecently: boolean;
  isReplayActive?: boolean;
  theme?: ThemeMode;
  isWatchlistOpen?: boolean;
  onTimeframeChange: (tf: Timeframe) => void;
  onSymbolChange: (symbol: SymbolId) => void;
  onOpenOverview: () => void;
  onBackToSummary: () => void;
  onTakeSnapshot?: () => void;
  onDownloadSnapshot?: () => void;
  onCopySnapshot?: () => void;
  onToggleReplay?: () => void;
  onOpenSearch?: () => void;
  onToggleTheme?: () => void;
  onToggleWatchlist?: () => void;
  /** [LAYOUT | spec §2] Verilirse üst barda Yerleşim butonu + popover gösterilir (geriye uyumlu, opsiyonel). */
  layoutState?: ChartLayoutState;
  onSelectLayout?: (id: ChartLayoutId) => void;
  onToggleLayoutSync?: (key: keyof LayoutSyncOptions) => void;
  /** [W1-C | grafik türü] Aktif bölmenin türü + değiştirici (verilmezse düğme gizli). */
  chartType?: ChartType;
  onChartTypeChange?: (chartType: ChartType) => void;
  /** [W1-C | kayıtlı yerleşimler] Verilirse Yerleşim popover'ında kayıtlı yerleşim bölümü gösterilir. */
  onApplyLayoutState?: (next: ChartLayoutState) => void;
}

// [W1-C | grafik türü] TradingView ikonlarına yakın küçük SVG'ler (mum / çizgi).
function CandlesIcon({ className = 'h-[18px] w-[18px]' }: { className?: string }) {
  return (
    <svg viewBox="0 0 18 18" className={className} fill="none" stroke="currentColor" strokeWidth="1.2" aria-hidden="true">
      <line x1="5.5" y1="2.5" x2="5.5" y2="15.5" strokeLinecap="round" />
      <rect x="3.5" y="5.5" width="4" height="7" rx="0.6" fill="var(--tv-panel)" />
      <line x1="12.5" y1="1.5" x2="12.5" y2="13.5" strokeLinecap="round" />
      <rect x="10.5" y="3.5" width="4" height="6.5" rx="0.6" fill="currentColor" />
    </svg>
  );
}

function LineChartIcon({ className = 'h-[18px] w-[18px]' }: { className?: string }) {
  return (
    <svg viewBox="0 0 18 18" className={className} fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
      <polyline points="2,13.5 6,8.5 9.5,11 15.5,4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

const CHART_TYPE_OPTIONS: readonly { id: ChartType; label: string; Icon: typeof CandlesIcon }[] = [
  { id: 'candles', label: 'Mumlar', Icon: CandlesIcon },
  { id: 'line', label: 'Çizgi', Icon: LineChartIcon },
];

/** [W1-C | grafik türü] TradingView tarzı grafik türü düğmesi + açılır menü. */
function ChartTypeButton({
  value,
  onChange,
}: {
  value: ChartType;
  onChange: (t: ChartType) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  const current = CHART_TYPE_OPTIONS.find((o) => o.id === value) ?? CHART_TYPE_OPTIONS[0];
  const CurrentIcon = current.Icon;
  return (
    <div ref={ref} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        title={`Grafik türü: ${current.label}`}
        aria-label="Grafik türü"
        data-chart-type-button={value}
        className={`flex h-7 items-center rounded px-1.5 transition-colors ${
          open
            ? 'bg-[var(--tv-elevated)] text-[var(--tv-text)]'
            : 'text-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)]'
        }`}
      >
        <CurrentIcon />
      </button>
      {open && (
        <div
          role="menu"
          aria-label="Grafik türü"
          data-modal="true"
          className="absolute top-full left-0 z-50 mt-1 w-44 rounded-md border border-[var(--tv-border)] bg-[var(--tv-panel)] py-1.5 text-xs shadow-2xl"
        >
          {CHART_TYPE_OPTIONS.map(({ id, label, Icon }) => {
            const selected = id === value;
            return (
              <button
                key={id}
                type="button"
                role="menuitemradio"
                aria-checked={selected}
                data-chart-type-option={id}
                onClick={() => {
                  onChange(id);
                  setOpen(false);
                }}
                className={`flex w-full items-center gap-2.5 px-3 py-1.5 text-left transition-colors ${
                  selected
                    ? 'bg-[var(--tv-accent)]/12 text-[var(--tv-accent)]'
                    : 'text-[var(--tv-text)] hover:bg-[var(--tv-elevated)]'
                }`}
              >
                <Icon />
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

const TF_GROUPS: readonly { id: string; label: string }[] = [
  { id: 'minutes', label: 'DAKİKA' },
  { id: 'hours', label: 'SAAT' },
  { id: 'days', label: 'GÜN' },
];

/**
 * [2026-11-28] Zaman dilimi düğmesi: açılır listede tüm zaman dilimleri, yanlarında yıldız.
 * Yıldızlananlar üst çubukta düğme olarak görünür; düğmenin kendisi seçili zaman dilimini gösterir.
 */
function TimeframeMenuButton({
  value,
  favorites,
  onChange,
}: {
  value: Timeframe;
  favorites: readonly Timeframe[];
  onChange: (tf: Timeframe) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  const current = TIMEFRAMES.find((t) => t.id === value);
  const favSet = new Set(favorites);
  // Seçili zaman dilimi yıldızlı değilse düğmede adı yazar (TradingView gibi); yıldızlıysa yalnız ok.
  const showLabel = !favSet.has(value);
  return (
    <div ref={ref} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        title="Zaman dilimi"
        aria-label="Zaman dilimi seç"
        data-timeframe-menu-button="true"
        className={`flex h-7 items-center gap-0.5 rounded px-1.5 text-[11px] font-semibold transition-colors ${
          open
            ? 'bg-[var(--tv-elevated)] text-[var(--tv-text)]'
            : showLabel
              ? 'text-[var(--tv-accent)] hover:bg-[var(--tv-elevated)]'
              : 'text-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)]'
        }`}
      >
        {showLabel && <span>{current?.label ?? value}</span>}
        <ChevronDown className="h-3.5 w-3.5 opacity-80" />
      </button>
      {open && (
        <div
          role="menu"
          aria-label="Zaman dilimleri"
          data-modal="true"
          className="absolute top-full left-0 z-50 mt-1 max-h-[70vh] w-48 overflow-y-auto rounded-md border border-[var(--tv-border)] bg-[var(--tv-panel)] py-1 text-xs shadow-2xl [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {TF_GROUPS.map((g) => {
            const items = TIMEFRAMES.filter((t) => t.category === g.id);
            if (items.length === 0) return null;
            return (
              <div key={g.id}>
                <div className="px-3 pt-1.5 pb-0.5 text-[10px] font-semibold tracking-wider text-[var(--tv-text-muted)]">
                  {g.label}
                </div>
                {items.map((t) => {
                  const selected = t.id === value;
                  const fav = favSet.has(t.id);
                  return (
                    <div
                      key={t.id}
                      className={`flex items-center justify-between pr-1.5 ${
                        selected ? 'bg-[var(--tv-accent)]/12' : 'hover:bg-[var(--tv-elevated)]'
                      }`}
                    >
                      <button
                        type="button"
                        role="menuitemradio"
                        aria-checked={selected}
                        onClick={() => {
                          onChange(t.id);
                          setOpen(false);
                        }}
                        className={`flex-1 px-3 py-1.5 text-left ${
                          selected ? 'text-[var(--tv-accent)]' : 'text-[var(--tv-text)]'
                        }`}
                      >
                        {t.label}
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleTimeframeFavorite(t.id)}
                        title={fav ? 'Üst çubuktan kaldır' : 'Üst çubuğa ekle'}
                        aria-label={fav ? `${t.label} favoriden çıkar` : `${t.label} favorilere ekle`}
                        aria-pressed={fav}
                        className="flex h-6 w-6 items-center justify-center rounded hover:bg-[var(--tv-bg)]"
                      >
                        <Star
                          className={`h-3.5 w-3.5 ${
                            fav ? 'fill-amber-400 text-amber-400' : 'text-[var(--tv-text-muted)]'
                          }`}
                        />
                      </button>
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function ChartTopBar({
  symbol,
  timeframe,
  isCapturingSnapshot,
  snapshotCopiedRecently,
  isReplayActive = false,
  theme = 'dark',
  isWatchlistOpen = true,
  onTimeframeChange,
  onSymbolChange,
  onOpenOverview,
  onBackToSummary,
  onTakeSnapshot,
  onDownloadSnapshot,
  onCopySnapshot,
  onToggleReplay,
  onOpenSearch,
  onToggleTheme,
  onToggleWatchlist,
  layoutState,
  onSelectLayout,
  onToggleLayoutSync,
  chartType = 'candles',
  onChartTypeChange,
  onApplyLayoutState,
}: ChartTopBarProps) {
  const info = SYMBOL_MAP[symbol];
  const tfFavorites = useTimeframeFavorites();
  const [symbolMenuOpen, setSymbolMenuOpen] = useState(false);
  const [symbolFilter, setSymbolFilter] = useState('');
  const [snapshotMenuOpen, setSnapshotMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const snapshotMenuRef = useRef<HTMLDivElement>(null);
  // [LAYOUT | spec §2] Yerleşim popover durumu (dış tıklama / Esc kapanışı ChartLayoutMenu içinde).
  const [layoutMenuOpen, setLayoutMenuOpen] = useState(false);
  const layoutButtonRef = useRef<HTMLButtonElement>(null);
  const closeLayoutMenu = useCallback(() => setLayoutMenuOpen(false), []);
  const layoutEnabled = Boolean(layoutState && onSelectLayout && onToggleLayoutSync);
  // [W1-C | kayıtlı yerleşimler] Etkin kayıt adı + kaydedilmemiş değişiklik (Yerleşim düğmesi ipucu/nokta).
  // [2026-11-28] Arkadaşın "kayıtlı yerleşimler"i yerine WorkspaceMenu kullanılıyor (çizimler de layout'a
  // bağlı); eski bölüm gizli. Geri açmak için aşağıdaki `savedLayoutsApply` = onApplyLayoutState yapılır.
  const savedLayoutsApply: typeof onApplyLayoutState = undefined;
  void onApplyLayoutState;
  const savedStatus = useSavedLayoutStatus(savedLayoutsApply ? layoutState : undefined);
  // [2026-11-28] Tam ekran düğmesi (ekran görüntüsünün yanında).
  const [isFullscreen, setIsFullscreen] = useState(() => typeof document !== 'undefined' && Boolean(document.fullscreenElement));
  useEffect(() => {
    const on = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', on);
    return () => document.removeEventListener('fullscreenchange', on);
  }, []);
  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    else void document.documentElement.requestFullscreen().catch(() => {});
  }, []);

  useEffect(() => {
    if (!symbolMenuOpen && !snapshotMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (symbolMenuOpen && menuRef.current && !menuRef.current.contains(target)) {
        setSymbolMenuOpen(false);
      }
      if (
        snapshotMenuOpen &&
        snapshotMenuRef.current &&
        !snapshotMenuRef.current.contains(target)
      ) {
        setSnapshotMenuOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSymbolMenuOpen(false);
        setSnapshotMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [symbolMenuOpen, snapshotMenuOpen]);

  const query = symbolFilter.trim().toUpperCase();

  const handleDownloadSnapshot = () => {
    setSnapshotMenuOpen(false);
    if (onDownloadSnapshot) {
      onDownloadSnapshot();
    } else {
      onTakeSnapshot?.();
    }
  };

  const handleCopySnapshot = () => {
    setSnapshotMenuOpen(false);
    if (onCopySnapshot) {
      onCopySnapshot();
    } else {
      onTakeSnapshot?.();
    }
  };

  return (
    <header className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-[var(--tv-border)] bg-[var(--tv-panel)] px-2.5 select-none">
      <div className="flex min-w-0 shrink items-center gap-1.5">
        {/* Summary shortcut */}
        <button
          type="button"
          onClick={onBackToSummary}
          title="Back to Market Summary"
          className="hidden shrink-0 rounded px-1.5 py-1 text-[11px] font-medium text-[var(--tv-text-muted)] transition-colors hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)] md:inline-flex"
        >
          Summary
        </button>

        {/* Symbol info + Overview click + quick 30-symbol jumper */}
        <div ref={menuRef} className="relative flex shrink-0 items-center">
          {/* [2026-11-28] TradingView tarzı sembol hapı: tıkla → sembol arama (grafikte harf yazmak da açar). */}
          <button
            type="button"
            onClick={() => (onOpenSearch ? onOpenSearch() : onOpenOverview?.())}
            onDoubleClick={onOpenOverview}
            title={`${info.ticker} · sembol değiştir (ya da grafikte yazmaya başla)`}
            className="flex h-7 items-center gap-1.5 rounded-full border border-[var(--tv-border)] bg-[var(--tv-elevated)]/60 py-1 pr-3 pl-2 text-xs font-bold text-[var(--tv-text)] transition-colors hover:border-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)]"
          >
            <Search className="h-3.5 w-3.5 text-[var(--tv-text-muted)]" />
            <span>{info.ticker}</span>
            {/* [W1-C | grafik türü] Grafik türü düğmesine yer açmak için borsa etiketi ≥2xl'de (16 TF 1500px'te sığsın). */}
            <span className="hidden text-[11px] font-normal text-[var(--tv-text-muted)] 2xl:inline">
              · {info.exchange}
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              setSnapshotMenuOpen(false);
              setSymbolMenuOpen((v) => !v);
            }}
            aria-haspopup="menu"
            aria-expanded={symbolMenuOpen}
            title="Switch chart symbol"
            aria-label="Switch chart symbol"
            className="flex h-6 items-center rounded-r px-1 text-[var(--tv-text-muted)] transition-colors hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)]"
          >
            <ChevronDown className="h-3.5 w-3.5" />
          </button>

          {symbolMenuOpen && (
            // [SIM-MED-28 | sim-9 #13] Mark symbol switcher dropdown with data-modal & role="menu" so global Space shortcut ignores it
            <div
              role="menu"
              aria-label="Switch chart symbol"
              data-modal="true"
              className="absolute top-full left-0 z-50 mt-1 w-72 rounded-md border border-[var(--tv-border)] bg-[var(--tv-panel)] p-2 shadow-xl"
            >
              <input
                type="text"
                autoFocus
                value={symbolFilter}
                onChange={(e) => setSymbolFilter(e.target.value)}
                placeholder="Search 30 symbols..."
                className="mb-2 w-full rounded border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2 py-1 text-xs text-[var(--tv-text)] outline-none focus:border-[var(--tv-accent)]"
              />
              <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
                {SYMBOL_GROUPS.map((group) => {
                  const matching = group.symbols.filter((s) => {
                    if (!query) return true;
                    const symInfo = SYMBOL_MAP[s];
                    return (
                      s.includes(query) ||
                      symInfo.name.toUpperCase().includes(query)
                    );
                  });
                  if (matching.length === 0) return null;
                  return (
                    <div key={group.id}>
                      <div className="px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--tv-text-muted)]">
                        {group.label}
                      </div>
                      <div className="mt-0.5 space-y-0.5">
                        {matching.map((sym) => {
                          const symInfo = SYMBOL_MAP[sym];
                          const active = sym === symbol;
                          return (
                            <button
                              key={sym}
                              type="button"
                              onClick={() => {
                                onSymbolChange(sym);
                                setSymbolMenuOpen(false);
                                setSymbolFilter('');
                              }}
                              className={`flex w-full items-center justify-between rounded px-2 py-1 text-left text-xs transition-colors ${
                                active
                                  ? 'bg-[var(--tv-accent)] text-white'
                                  : 'text-[var(--tv-text)] hover:bg-[var(--tv-elevated)]'
                              }`}
                            >
                              <span className="font-semibold">{symInfo.ticker}</span>
                              <span
                                className={`truncate pl-2 text-[10px] ${
                                  active ? 'text-white/80' : 'text-[var(--tv-text-muted)]'
                                }`}
                              >
                                {symInfo.name}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        <div className="mx-0.5 h-4 w-px shrink-0 bg-[var(--tv-border)]" />

        {/* [2026-11-28] Yalnız yıldızlanan zaman dilimleri + zaman dilimi açılır düğmesi. */}
        <div
          className="flex min-w-0 items-center gap-0.5 overflow-x-auto py-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          // [2026-11-28] Dar ekranda kaydırma çubuğu yerine fare tekerleğiyle yatay kaydırma.
          onWheel={(e) => {
            if (e.deltaY !== 0) e.currentTarget.scrollLeft += e.deltaY;
          }}
          role="tablist"
          aria-label="Chart timeframes"
        >
          {TIMEFRAMES.filter((tf) => tfFavorites.includes(tf.id)).map((tf) => {
            const isActive = timeframe === tf.id;
            return (
              <button
                key={tf.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => onTimeframeChange(tf.id)}
                className={`shrink-0 rounded px-1.5 py-0.5 text-[11px] font-medium transition-colors ${
                  isActive
                    ? 'bg-[var(--tv-accent)] font-semibold text-white'
                    : 'text-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)]'
                }`}
              >
                {tf.label}
              </button>
            );
          })}
        </div>
        <TimeframeMenuButton value={timeframe} favorites={tfFavorites} onChange={onTimeframeChange} />

        {/* [2026-11-28] Mum türü + göstergeler + replay solda, zaman dilimlerinin hemen yanında. */}
        <div className="mx-0.5 h-4 w-px shrink-0 bg-[var(--tv-border)]" />
        {/* [W1-C | grafik türü] TradingView sırası: zaman dilimleri → grafik türü → göstergeler. */}
        {onChartTypeChange && (
          <>
            <ChartTypeButton value={chartType} onChange={onChartTypeChange} />
            <div className="mx-0.5 h-4 w-px shrink-0 bg-[var(--tv-border)]" />
          </>
        )}

        {/* Göstergeler menüsü (zaman dilimleri ile Replay arasında). */}
        <IndicatorsMenu />

        {/* Bar Replay Toggle ([BACKTEST] işleyici verilmezse gizli) */}
        {onToggleReplay && (
        <button
          type="button"
          onClick={() => onToggleReplay?.()}
          aria-pressed={isReplayActive}
          title="Bar Replay"
          className={`flex h-7 shrink-0 items-center gap-1 rounded px-2 text-xs font-medium whitespace-nowrap transition-colors ${
            isReplayActive
              ? 'bg-[var(--tv-accent)]/15 text-[var(--tv-accent)] ring-1 ring-[var(--tv-accent)]/40'
              : 'text-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)]'
          }`}
        >
          <Rewind className="h-3.5 w-3.5" />
          <span>Replay</span>
        </button>
        )}
      </div>

      <div className="flex-1" />


      {/* Right actions: Snapshot Dropdown + Search + Icon-Only Theme + Watchlist */}
      <div className="flex shrink-0 items-center justify-end gap-1.5">
        {/* [LAYOUT | spec §2] Yerleşim butonu: aktif düzenin mini ikonu + ChartLayoutMenu popover'ı */}
        {layoutEnabled && layoutState && (
          <>
            <button
              ref={layoutButtonRef}
              type="button"
              onClick={() => {
                setSymbolMenuOpen(false);
                setSnapshotMenuOpen(false);
                setLayoutMenuOpen((v) => !v);
              }}
              aria-haspopup="dialog"
              aria-expanded={layoutMenuOpen}
              title={`Yerleşim: ${getLayoutMeta(layoutState.layoutId).label}${
                savedStatus.activeName ? ` · ${savedStatus.activeName}${savedStatus.dirty ? ' (değişti)' : ''}` : ''
              }`}
              aria-label="Yerleşim seçici"
              className={`flex h-7 items-center gap-0.5 rounded px-1.5 transition-colors ${
                layoutMenuOpen
                  ? 'bg-[var(--tv-elevated)] text-[var(--tv-text)]'
                  : 'text-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)]'
              }`}
            >
              <LayoutMiniIcon layout={getLayoutMeta(layoutState.layoutId)} isSelected={false} />
              {/* [W1-C | kayıtlı yerleşimler] Kayıtlı yerleşimde kaydedilmemiş değişiklik noktası. */}
              {savedStatus.dirty && (
                <span className="-ml-1 h-1.5 w-1.5 self-start rounded-full bg-[var(--tv-accent)]" data-layout-dirty-dot="true" />
              )}
              <ChevronDown className="h-3 w-3 opacity-75" />
            </button>
            <ChartLayoutMenu
              isOpen={layoutMenuOpen}
              onClose={closeLayoutMenu}
              anchorRef={layoutButtonRef}
              layoutState={layoutState}
              onSelectLayout={(id) => onSelectLayout?.(id)}
              onToggleSync={(key) => onToggleLayoutSync?.(key)}
              onApplyLayoutState={savedLayoutsApply}
            />
          </>
        )}

        <WorkspaceMenu />

        {/* CHART SNAPSHOT Dropdown */}
        <div ref={snapshotMenuRef} className="relative">
          <button
            type="button"
            disabled={isCapturingSnapshot}
            onClick={() => {
              setSymbolMenuOpen(false);
              setSnapshotMenuOpen((v) => !v);
            }}
            aria-haspopup="menu"
            aria-expanded={snapshotMenuOpen}
            title="Grafik Ekran Görüntüsü (Snapshot)"
            aria-label="Grafik ekran görüntüsü menüsü"
            className={`flex h-7 items-center gap-1 rounded px-2 text-xs font-medium transition-colors disabled:opacity-60 ${
              snapshotCopiedRecently
                ? 'bg-[#089981]/15 text-[#089981]'
                : snapshotMenuOpen
                  ? 'bg-[var(--tv-elevated)] text-[var(--tv-text)]'
                  : 'text-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)]'
            }`}
          >
            {snapshotCopiedRecently ? (
              <Check className="h-4 w-4" />
            ) : (
              <Camera className="h-4 w-4" />
            )}
            <ChevronDown className="h-3 w-3 opacity-75" />
          </button>

          {snapshotMenuOpen && (
            // [SIM-MED-28 | sim-9 #13] Snapshot dropdown also carries role="menu" + data-modal so the global Space shortcut ignores it
            <div
              role="menu"
              aria-label="CHART SNAPSHOT"
              data-modal="true"
              className="absolute top-full right-0 z-50 mt-1.5 w-60 rounded-md border border-[var(--tv-border)] bg-[var(--tv-panel)] py-1.5 text-xs shadow-2xl"
            >
              <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--tv-text-muted)]">
                CHART SNAPSHOT
              </div>
              <button
                type="button"
                role="menuitem"
                onClick={handleDownloadSnapshot}
                className="flex w-full items-center justify-between gap-3 px-3 py-1.5 text-left text-[var(--tv-text)] transition-colors hover:bg-[var(--tv-elevated)]"
              >
                <span className="flex items-center gap-2">
                  <Download className="h-3.5 w-3.5 text-[var(--tv-text-muted)]" />
                  <span>Resmi indir</span>
                </span>
                <span className="text-[10px] tabular-nums text-[var(--tv-text-muted)]">
                  Ctrl+Alt+S
                </span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={handleCopySnapshot}
                className="flex w-full items-center justify-between gap-3 px-3 py-1.5 text-left text-[var(--tv-text)] transition-colors hover:bg-[var(--tv-elevated)]"
              >
                <span className="flex items-center gap-2">
                  <Copy className="h-3.5 w-3.5 text-[var(--tv-text-muted)]" />
                  <span>Resmi kopyala</span>
                </span>
                <span className="text-[10px] tabular-nums text-[var(--tv-text-muted)]">
                  Ctrl+Shift+S
                </span>
              </button>
            </div>
          )}
        </div>

        {/* [2026-11-28] Tam ekran */}
        <button
          type="button"
          onClick={toggleFullscreen}
          title={isFullscreen ? 'Tam ekrandan çık' : 'Tam ekran'}
          aria-label="Tam ekran"
          className="flex h-7 w-7 items-center justify-center rounded text-[var(--tv-text-muted)] transition-colors hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)]"
        >
          {isFullscreen ? <Minimize className="h-4 w-4" /> : <Maximize className="h-4 w-4" />}
        </button>

        {/* Quick Search Button */}
        <button
          type="button"
          onClick={() => onOpenSearch?.()}
          title="Ara (Ctrl+K)"
          aria-label="Sembol veya araç ara"
          className="flex h-7 w-7 items-center justify-center rounded text-[var(--tv-text-muted)] transition-colors hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)]"
        >
          <Search className="h-4 w-4" />
        </button>

        {/* Icon-Only Theme Toggle */}
        <button
          type="button"
          onClick={() => onToggleTheme?.()}
          title={
            theme === 'dark' ? 'Switch to Light theme' : 'Switch to Dark theme'
          }
          aria-label="Toggle color theme"
          className="flex h-7 w-7 items-center justify-center rounded text-[var(--tv-text-muted)] transition-colors hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)]"
        >
          {theme === 'dark' ? (
            <Sun className="h-4 w-4 text-amber-400" />
          ) : (
            <Moon className="h-4 w-4 text-indigo-500" />
          )}
        </button>

        {/* Watchlist Toggle Icon */}
        <button
          type="button"
          onClick={() => onToggleWatchlist?.()}
          title={isWatchlistOpen ? 'Hide Watchlist' : 'Show Watchlist'}
          aria-label="Toggle Watchlist sidebar"
          className={`flex h-7 w-7 items-center justify-center rounded transition-colors ${
            isWatchlistOpen
              ? 'bg-[var(--tv-accent)]/15 text-[var(--tv-accent)]'
              : 'text-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)]'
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
  );
}
