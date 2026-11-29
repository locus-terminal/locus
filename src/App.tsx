import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
// [LAYOUT | spec §2] Çoklu grafik yerleşimi durumu (tv_chart_layout_v1): seçili sembol / TF aktif bölmeden türetilir.
import {
  applySymbolToPane,
  applyTimeframeToPane,
  getActivePane,
  parseChartLayoutState,
  resizePanesForLayout,
  saveChartLayoutState,
  setActivePane,
  toggleLayoutSync,
  type ChartLayoutId,
  type ChartLayoutState,
  type LayoutSyncOptions,
} from './components/chart/chartLayout.ts';
import { ALL_SYMBOL_IDS, DEFAULT_TIMEZONE } from './constants/symbols.ts';
// [SEKMELER | 2026-11-28] Grafik sekmeleri: her sekme kendi yerleşimini tutar.
import {
  closeTab,
  getActiveTab,
  loadChartTabsState,
  moveTab,
  openTabFrom,
  saveChartTabsState,
  setActiveTabWorkspace,
  updateActiveTabLayout,
  type ChartTabsState,
} from './components/chart/chartTabs.ts';
import {
  CHART_LAYOUT_STORAGE_KEY,
} from './components/chart/chartLayout.ts';
// [2026-11-28] Her sekme kendi layout'u: kapsam değişimi sayfa yenilemeden.
import {
  addWorkspace,
  flush,
  getScopedItem,
  removeWorkspace,
  setActiveScope,
} from './services/persist.ts';
import { publishTabWorkspaceState, registerTabWorkspaceApi } from './components/chart/tabWorkspace.ts';
import { ChartTabStrip } from './components/layout/ChartTabStrip.tsx';
import { prefetchAllSymbols } from './services/candleCache.ts';
import {
  initMarketStore,
  useConnectionStatus,
  useThrottledQuotes,
} from './services/marketStore.ts';
import { SymbolSearchModal, TopHeader } from './components/layout/TopHeader.tsx';
// [SAĞ PANEL | 2026-11-28] Yeni izleme listesi (çoklu liste, sürükle-bırak, başlıklar) + sağ ikon şeridi.
import { WatchlistPanel } from './components/watchlist/WatchlistPanel.tsx';
import { RightRail, type RightPanelId } from './components/layout/RightRail.tsx';
import { useBacktestUi } from './backtest/store.ts';

// [BACKTEST | 2026-11-29] Backtest/Live tam ekran sayfası, yalnız açılınca yüklenir.
const BacktestApp = lazy(() => import('./backtest/BacktestApp.tsx').then((m) => ({ default: m.BacktestApp })));
import { OPEN_CALENDAR_PANEL_EVENT } from './services/calendarOpen.ts';
import { AlertsPanel } from './components/layout/AlertsPanel.tsx';
import { OPEN_CHART_AFTER_RELOAD } from './components/layout/WorkspaceMenu.tsx';
import { OPEN_PINE_EDITOR_EVENT } from './pine/scriptsStore.ts';
import type {
  AppView,
  SymbolId,
  ThemeMode,
  Timeframe,
  TimezoneId,
} from './types/market.ts';
import { appStorage } from './services/persist.ts';

const MarketSummaryView = lazy(() =>
  import('./components/summary/MarketSummaryView.tsx').then((m) => ({
    default: m.MarketSummaryView,
  })),
);

const SymbolOverviewView = lazy(() =>
  import('./components/overview/SymbolOverviewView.tsx').then((m) => ({
    default: m.SymbolOverviewView,
  })),
);

// [LAYOUT | spec §2] Lazy chunk korunur: ChartLayoutGrid FullChartView'i statik içe aktarır (ayrı grafik chunk'ı).
const ChartLayoutGrid = lazy(() =>
  import('./components/chart/ChartLayoutGrid.tsx').then((m) => ({
    default: m.ChartLayoutGrid,
  })),
);

const THEME_STORAGE_KEY = 'tv_theme_mode';
const RIGHT_PANEL_KEY = 'tv_right_panel_v1';

const PineEditorPanel = lazy(() =>
  import('./pine/PineEditorPanel.tsx').then((m) => ({ default: m.PineEditorPanel })),
);

function getInitialRightPanel(): RightPanelId | null {
  try {
    const v = appStorage.getItem(RIGHT_PANEL_KEY);
    if (v === 'none') return null;
    if (v === 'watchlist' || v === 'alerts' || v === 'pine') return v;
  } catch {
    // yok say
  }
  return 'watchlist';
}

function getInitialTheme(): ThemeMode {
  try {
    const saved = appStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // Ignore storage access errors
  }
  return 'dark';
}

function MarketSummaryContainer({
  selectedSymbol,
  theme,
  timezone,
  onSelectSymbol,
  onOpenChart,
}: {
  selectedSymbol: SymbolId;
  theme: ThemeMode;
  timezone: TimezoneId;
  onSelectSymbol: (symbol: SymbolId) => void;
  onOpenChart: (symbol: SymbolId) => void;
}) {
  const quotes = useThrottledQuotes(250);
  return (
    <MarketSummaryView
      quotes={quotes}
      selectedSymbol={selectedSymbol}
      theme={theme}
      timezone={timezone}
      onSelectSymbol={onSelectSymbol}
      onOpenChart={onOpenChart}
    />
  );
}

function SymbolOverviewContainer({
  symbol,
  theme,
  timezone,
  onOpenFullChart,
  onSelectSymbol,
  onBackToSummary,
}: {
  symbol: SymbolId;
  theme: ThemeMode;
  timezone: TimezoneId;
  onOpenFullChart: () => void;
  onSelectSymbol: (symbol: SymbolId) => void;
  onBackToSummary: () => void;
}) {
  const quotes = useThrottledQuotes(250);
  return (
    <SymbolOverviewView
      symbol={symbol}
      quote={quotes[symbol]}
      quotes={quotes}
      theme={theme}
      timezone={timezone}
      onOpenFullChart={onOpenFullChart}
      onSelectSymbol={onSelectSymbol}
      onBackToSummary={onBackToSummary}
    />
  );
}

export function App() {
  const [theme, setTheme] = useState<ThemeMode>(getInitialTheme);
  const [activeView, setActiveView] = useState<AppView>(() => {
    try {
      if (sessionStorage.getItem(OPEN_CHART_AFTER_RELOAD) === '1') {
        sessionStorage.removeItem(OPEN_CHART_AFTER_RELOAD);
        return 'chart';
      }
    } catch {
      // yok say
    }
    return 'summary';
  });
  // [LAYOUT | spec §2] Yerleşim durumu tek doğruluk kaynağı; selectedSymbol / timeframe aktif bölmeden türetilir
  // (watchlist seçimi, arama, Space döngüsü, prefetch ve overview aktif bölmeyi etkiler).
  const [tabsState, setTabsState] = useState<ChartTabsState>(() => {
    const s = loadChartTabsState('EURUSD', '15m');
    // Etkin sekmenin layout'u kapsam olur (grafik bileşenleri ilk okumadan önce).
    setActiveScope(getActiveTab(s).workspaceId);
    return s;
  });
  const tabsRef = useRef(tabsState);
  tabsRef.current = tabsState;
  const activeTab = getActiveTab(tabsState);
  const layoutState: ChartLayoutState = activeTab.layout;
  // Mevcut tüm yerleşim işlemleri etkin sekmeye uygulanır.
  const setLayoutState = useCallback(
    (next: ChartLayoutState | ((prev: ChartLayoutState) => ChartLayoutState)) => {
      setTabsState((prev) =>
        updateActiveTabLayout(prev, typeof next === 'function' ? next : () => next),
      );
    },
    [],
  );
  useEffect(() => {
    saveChartTabsState(tabsState);
  }, [tabsState]);

  // [2026-11-28] Layout kaydı (TradingView "Save"): sekmenin canlı yerleşimi her zaman sekmede saklanır;
  // layout'un kayıtlı yerleşimi Kaydet'e basınca, 60 sn'de bir ve sekme/layout değişirken güncellenir.
  // Çizimler ve gösterge ayarları zaten anında o layout'a yazılır.
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [savedJson, setSavedJson] = useState<string | null>(() =>
    getScopedItem(getActiveTab(tabsRef.current).workspaceId, CHART_LAYOUT_STORAGE_KEY),
  );
  const saveActiveLayout = useCallback(() => {
    const tab = getActiveTab(tabsRef.current);
    saveChartLayoutState(tab.layout); // kapsam = bu sekmenin layout'u
    setSavedJson(JSON.stringify(tab.layout));
    setSavedAt(Date.now());
    void flush();
  }, []);
  /** Sekme durumunu değiştir; etkin layout değişiyorsa önce eskisini kaydet, sonra kapsamı çevir. */
  const applyTabs = useCallback(
    (fn: (prev: ChartTabsState) => ChartTabsState) => {
      const prev = tabsRef.current;
      const next = fn(prev);
      if (next === prev) return;
      const before = getActiveTab(prev);
      const after = getActiveTab(next);
      if (before.id !== after.id || before.workspaceId !== after.workspaceId) {
        if (prev.tabs.some((t) => t.id === before.id)) saveChartLayoutState(before.layout);
        setActiveScope(after.workspaceId);
        setSavedJson(getScopedItem(after.workspaceId, CHART_LAYOUT_STORAGE_KEY));
      }
      tabsRef.current = next;
      setTabsState(next);
    },
    [],
  );
  useEffect(() => {
    const t = window.setInterval(() => {
      const tab = getActiveTab(tabsRef.current);
      if (JSON.stringify(tab.layout) !== savedJsonRef.current) saveActiveLayout();
    }, 60_000);
    return () => window.clearInterval(t);
  }, [saveActiveLayout]);
  const savedJsonRef = useRef(savedJson);
  savedJsonRef.current = savedJson;
  const dirty = JSON.stringify(activeTab.layout) !== savedJson;
  useEffect(() => {
    publishTabWorkspaceState({ workspaceId: activeTab.workspaceId, dirty, savedAt });
  }, [activeTab.workspaceId, dirty, savedAt]);
  useEffect(() => {
    registerTabWorkspaceApi({
      save: saveActiveLayout,
      switchTo: (wsId) => {
        const tab = getActiveTab(tabsRef.current);
        if (wsId === tab.workspaceId) return;
        const raw = getScopedItem(wsId, CHART_LAYOUT_STORAGE_KEY);
        let layout = tab.layout;
        if (raw) {
          try {
            const pane = getActivePane(tab.layout);
            layout = parseChartLayoutState(JSON.parse(raw) as unknown, pane.symbol, pane.timeframe);
          } catch {
            // bozuk kayıt: mevcut yerleşimle devam
          }
        }
        applyTabs((prev) => setActiveTabWorkspace(prev, wsId, layout));
      },
      create: (name, copy) => {
        const tab = getActiveTab(tabsRef.current);
        if (copy) saveChartLayoutState(tab.layout);
        const id = addWorkspace(name, copy ? tab.workspaceId : null);
        // Yeni boş layout bu sekmenin yerleşimiyle başlar (çizim / gösterge yok); kopya her şeyi alır.
        applyTabs((prev) => setActiveTabWorkspace(prev, id, tab.layout));
        saveChartLayoutState(tab.layout);
        setSavedJson(JSON.stringify(tab.layout));
      },
      remove: (wsId) => {
        const fallback = removeWorkspace(wsId);
        if (!fallback) return;
        applyTabs((prev) => ({
          ...prev,
          tabs: prev.tabs.map((t) => (t.workspaceId === wsId ? { ...t, workspaceId: fallback } : t)),
        }));
      },
    });
    return () => registerTabWorkspaceApi(null);
  }, [applyTabs, saveActiveLayout]);

  const handleActivateTab = useCallback((tabId: string) => {
    applyTabs((prev) => (prev.activeTabId === tabId ? prev : { ...prev, activeTabId: tabId }));
  }, [applyTabs]);
  const handleCloseTab = useCallback((tabId: string) => {
    applyTabs((prev) => closeTab(prev, tabId));
  }, [applyTabs]);
  const handleDuplicateTab = useCallback((tabId: string) => {
    applyTabs((prev) => openTabFrom(prev, tabId));
  }, [applyTabs]);
  const handleCloseOtherTabs = useCallback((tabId: string) => {
    applyTabs((prev) => {
      const keep = prev.tabs.find((t) => t.id === tabId);
      return keep ? { activeTabId: keep.id, tabs: [keep] } : prev;
    });
  }, [applyTabs]);
  const handleMoveTab = useCallback((tabId: string, beforeTabId: string | null) => {
    setTabsState((prev) => moveTab(prev, tabId, beforeTabId));
  }, []);
  const activePane = getActivePane(layoutState);
  const selectedSymbol: SymbolId = activePane.symbol;
  const timeframe: Timeframe = activePane.timeframe;


  const setSelectedSymbol = useCallback((symbol: SymbolId) => {
    setLayoutState((prev) => applySymbolToPane(prev, getActivePane(prev).id, symbol));
  }, [setLayoutState]);
  const handleActivatePane = useCallback((paneId: string) => {
    setLayoutState((prev) => setActivePane(prev, paneId));
  }, [setLayoutState]);
  const handlePaneSymbolChange = useCallback((paneId: string, symbol: SymbolId) => {
    setLayoutState((prev) => applySymbolToPane(prev, paneId, symbol));
  }, [setLayoutState]);
  const handlePaneTimeframeChange = useCallback((paneId: string, tf: Timeframe) => {
    setLayoutState((prev) => applyTimeframeToPane(prev, paneId, tf));
  }, [setLayoutState]);
  const handleSelectLayout = useCallback((id: ChartLayoutId) => {
    setLayoutState((prev) => {
      // Yeni açılan bölmeler aktif bölmenin sembol/TF'si ile başlar (TradingView davranışı).
      const active = getActivePane(prev);
      return resizePanesForLayout(prev, id, active.symbol, active.timeframe);
    });
  }, [setLayoutState]);
  const handleToggleLayoutSync = useCallback((key: keyof LayoutSyncOptions) => {
    setLayoutState((prev) => toggleLayoutSync(prev, key));
  }, [setLayoutState]);
  const [timezone, setTimezone] = useState<TimezoneId>(DEFAULT_TIMEZONE);
  const [rightPanel, setRightPanel] = useState<RightPanelId | null>(getInitialRightPanel);
  const backtestUi = useBacktestUi();
  const [pineScriptId, setPineScriptId] = useState<string | undefined>(undefined);
  const isWatchlistOpen = rightPanel === 'watchlist';
  // Olay kartındaki "Tüm ekonomik olayları gör": takvim izleme listesi panelinde, panel kapalıysa aç.
  useEffect(() => {
    const open = () => setRightPanel('watchlist');
    window.addEventListener(OPEN_CALENDAR_PANEL_EVENT, open);
    return () => window.removeEventListener(OPEN_CALENDAR_PANEL_EVENT, open);
  }, []);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  // [2026-11-28] Grafikteyken harf yazınca sembol araması o harfle açılır (TradingView gibi).
  const [searchInitial, setSearchInitial] = useState('');
  const connectionStatus = useConnectionStatus();

  const watchlistOrderRef = useRef<readonly SymbolId[]>(ALL_SYMBOL_IDS);
  const selectedSymbolRef = useRef(selectedSymbol);
  selectedSymbolRef.current = selectedSymbol;

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    try {
      appStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Ignore storage access errors
    }
  }, [theme]);

  // Initialize singleton WebSocket + quote store once
  useEffect(() => initMarketStore(), []);

  // Idle-prefetch all 30 const.md symbols for instant chart switching
  useEffect(
    () =>
      prefetchAllSymbols(timeframe, {
        activeSymbol: selectedSymbolRef.current,
      }),
    [timeframe],
  );

  // TradingView-style Space / Shift+Space watchlist symbol cycling
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.ctrlKey || e.metaKey || e.altKey || e.repeat) {
        return;
      }
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable ||
          target.closest('[data-modal="true"]') ||
          target.closest('[role="dialog"]') ||
          // [SIM-MED-28 | sim-9 #13] Guard Space watchlist cycling when focus is inside dropdown menus
          target.closest('[role="menu"]') ||
          // [SIM-MED-28 | sim-9 #13] Also ignore Space on the toggle button of an open dropdown (native click would close it while symbol cycles behind)
          target.closest('[aria-haspopup][aria-expanded="true"]'))
      ) {
        return;
      }

      const list =
        watchlistOrderRef.current.length > 0
          ? watchlistOrderRef.current
          : ALL_SYMBOL_IDS;
      if (list.length === 0) return;

      e.preventDefault();
      const idx = list.indexOf(selectedSymbolRef.current);
      const step = e.shiftKey ? -1 : 1;
      const nextIdx =
        idx === -1 ? 0 : (idx + step + list.length) % list.length;
      // [LAYOUT | spec §2] Aktif bölmeye uygulanır (sembol senkronu açıksa tümüne).
      setSelectedSymbol(list[nextIdx]);
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [setSelectedSymbol]);

  useEffect(() => {
    try {
      appStorage.setItem(RIGHT_PANEL_KEY, rightPanel ?? 'none');
    } catch {
      // yok say
    }
  }, [rightPanel]);

  // Legend'de Pine scriptine çift tık / dişli → editör o scriptle açılır.
  useEffect(() => {
    const onOpen = (e: Event) => {
      const id = (e as CustomEvent<{ scriptId?: string }>).detail?.scriptId;
      setPineScriptId(id);
      setRightPanel('pine');
    };
    window.addEventListener(OPEN_PINE_EDITOR_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_PINE_EDITOR_EVENT, onOpen);
  }, []);

  // Harf / rakam yazınca sembol araması (yazı alanında, menüde ya da açık pencerede değilken).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Rakamlar ve d/w/M grafiğin zaman dilimi kısayolu (FullChartView işler, preventDefault eder).
      if (isSearchOpen || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      if (e.key.length !== 1 || !/[a-z]/i.test(e.key)) return;
      const t = e.target as HTMLElement | null;
      if (
        t &&
        (t.tagName === 'INPUT' ||
          t.tagName === 'TEXTAREA' ||
          t.tagName === 'SELECT' ||
          t.isContentEditable ||
          t.closest('[data-modal="true"]') ||
          t.closest('[role="dialog"]') ||
          t.closest('[role="menu"]'))
      ) {
        return;
      }
      if (document.querySelector('[role="dialog"]')) return;
      // Grafik (sonradan yüklenir, dinleyicisi bundan sonra çalışır) tuşu zaman dilimi için kullandıysa arama açılmaz.
      const key = e.key;
      window.setTimeout(() => {
        if (e.defaultPrevented) return;
        setSearchInitial(key);
        setIsSearchOpen(true);
      }, 0);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isSearchOpen]);

  // Global Ctrl+K / Cmd+K symbol search shortcut across all views
  useEffect(() => {
    const handleSearchShortcut = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchInitial('');
        setIsSearchOpen((prev) => !prev);
      } else if (e.key === 'Escape' && isSearchOpen) {
        e.preventDefault();
        setIsSearchOpen(false);
      }
    };
    window.addEventListener('keydown', handleSearchShortcut);
    return () => window.removeEventListener('keydown', handleSearchShortcut);
  }, [isSearchOpen]);

  const handleToggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  const handleToggleWatchlist = useCallback(() => {
    setRightPanel((prev) => (prev === 'watchlist' ? null : 'watchlist'));
  }, []);
  const handleSelectRightPanel = useCallback((p: RightPanelId) => {
    setRightPanel((prev) => (prev === p ? null : p));
  }, []);

  const handleVisibleSymbolsChange = useCallback((symbols: SymbolId[]) => {
    watchlistOrderRef.current =
      symbols.length > 0 ? symbols : ALL_SYMBOL_IDS;
  }, []);

  /**
   * Clicking a symbol from Watchlist, Market Summary, or Search:
   * - When on 'summary' or 'overview', navigates to/updates 'overview'
   * - When on 'chart', switches the active chart symbol without leaving 'chart'
   */
  const handleSelectSymbol = useCallback((symbol: SymbolId) => {
    setSelectedSymbol(symbol);
    setActiveView((prev) =>
      prev === 'summary' || prev === 'overview' ? 'overview' : prev,
    );
  }, [setSelectedSymbol]);

  const handleOpenChart = useCallback((symbol: SymbolId) => {
    setSelectedSymbol(symbol);
    setActiveView('chart');
  }, [setSelectedSymbol]);

  // [SEKMELER | 2026-11-28] İzleme listesinde sağ tık → "Yeni sekmede aç": etkin sekmenin yerleşimiyle.
  const handleOpenInNewTab = useCallback((symbol: SymbolId) => {
    applyTabs((prev) => openTabFrom(prev, prev.activeTabId, symbol));
    setActiveView('chart');
  }, [applyTabs]);

  const handleOpenFullChartFromOverview = useCallback(() => {
    setActiveView('chart');
  }, []);

  const handleOpenOverviewFromChart = useCallback(() => {
    setActiveView('overview');
  }, []);

  const handleBackToSummary = useCallback(() => {
    setActiveView('summary');
  }, []);

  const handleOpenSearch = useCallback(() => {
    setSearchInitial('');
    setIsSearchOpen(true);
  }, []);

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[var(--tv-bg)] text-[var(--tv-text)]">
      {activeView !== 'chart' && (
        <TopHeader
          theme={theme}
          onToggleTheme={handleToggleTheme}
          activeView={activeView}
          onChangeView={setActiveView}
          selectedSymbol={selectedSymbol}
          connectionStatus={connectionStatus}
          isWatchlistOpen={isWatchlistOpen}
          onToggleWatchlist={handleToggleWatchlist}
          onSelectSymbol={handleSelectSymbol}
          onOpenChart={handleOpenChart}
          onOpenSearch={() => setIsSearchOpen(true)}
        />
      )}

      {activeView === 'chart' && (
        <ChartTabStrip
          tabs={tabsState.tabs}
          activeTabId={activeTab.id}
          onActivate={handleActivateTab}
          onClose={handleCloseTab}
          onDuplicate={handleDuplicateTab}
          onCloseOthers={handleCloseOtherTabs}
          onMove={handleMoveTab}
        />
      )}

      <main className="flex flex-1 overflow-hidden">
        <Suspense
          fallback={
            <div className="flex flex-1 items-center justify-center bg-[var(--tv-bg)] text-xs text-[var(--tv-text-muted)]">
              Loading market view...
            </div>
          }
        >
          {activeView === 'summary' && (
            <MarketSummaryContainer
              selectedSymbol={selectedSymbol}
              theme={theme}
              timezone={timezone}
              onSelectSymbol={handleSelectSymbol}
              onOpenChart={handleOpenChart}
            />
          )}

          {activeView === 'overview' && (
            <SymbolOverviewContainer
              symbol={selectedSymbol}
              theme={theme}
              timezone={timezone}
              onOpenFullChart={handleOpenFullChartFromOverview}
              onSelectSymbol={setSelectedSymbol}
              onBackToSummary={handleBackToSummary}
            />
          )}

          {activeView === 'chart' && (
            // [LAYOUT | spec §2] 1x1'de tek FullChartView (inline chrome, eski düzen); çoklu düzende CSS grid + ortak slotlar.
            <ChartLayoutGrid
              // Sekme değişince grafikler temiz kurulur (önbellekten anında dolar).
              key={`${activeTab.id}:${activeTab.workspaceId}`}
              layoutState={layoutState}
              timezone={timezone}
              theme={theme}
              onToggleTheme={handleToggleTheme}
              isWatchlistOpen={isWatchlistOpen}
              onToggleWatchlist={handleToggleWatchlist}
              onOpenSearch={handleOpenSearch}
              onTimezoneChange={setTimezone}
              onOpenOverview={handleOpenOverviewFromChart}
              onBackToSummary={handleBackToSummary}
              onActivatePane={handleActivatePane}
              onPaneSymbolChange={handlePaneSymbolChange}
              onPaneTimeframeChange={handlePaneTimeframeChange}
              onSelectLayout={handleSelectLayout}
              onToggleSync={handleToggleLayoutSync}
              // [W1-C | grafik türü + kayıtlı yerleşimler] Bölme türü / kayıtlı yerleşim uygulama için.
              onLayoutStateChange={setLayoutState}
            />
          )}
        </Suspense>

        {rightPanel === 'watchlist' && (
          <WatchlistPanel
            selectedSymbol={selectedSymbol}
            theme={theme}
            timezone={timezone}
            onSelectSymbol={handleSelectSymbol}
            onOpenChart={handleOpenChart}
            onVisibleSymbolsChange={handleVisibleSymbolsChange}
            onOpenInNewTab={handleOpenInNewTab}
          />
        )}
        {rightPanel === 'alerts' && <AlertsPanel onClose={() => setRightPanel(null)} onOpenSymbol={handleOpenChart} />}
        {rightPanel === 'pine' && (
          <Suspense fallback={<div className="w-[520px] shrink-0 border-l border-[var(--tv-border)] bg-[var(--tv-panel)]" />}>
            <PineEditorPanel initialScriptId={pineScriptId} onClose={() => setRightPanel(null)} />
          </Suspense>
        )}
        <RightRail panel={rightPanel} onSelect={handleSelectRightPanel} />
        {backtestUi.open && (
          <Suspense fallback={null}>
            <BacktestApp />
          </Suspense>
        )}
      </main>

      {isSearchOpen && (
        <SymbolSearchModal
          initialQuery={searchInitial}
          onClose={() => setIsSearchOpen(false)}
          onSelectSymbol={handleSelectSymbol}
          onOpenChart={handleOpenChart}
        />
      )}
    </div>
  );
}

export default App;
