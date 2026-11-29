// [LAYOUT | spec §2] Çoklu grafik yerleşimi ızgarası.
// - CSS grid (`layout.cols/rows/areas`) ile N adet FullChartView; her bölmeye kendi sembolünün quote'u.
// - Ortak slotlar (üst bar / sol araç çubuğu / alt bar): aktif bölme chrome'unu createPortal ile buraya render eder,
//   böylece üst bar ve araç çubuğu sabit yerde kalıp aktif bölmeyi kontrol eder.
// - 1x1'de slot verilmez → FullChartView chrome'u eskisi gibi inline render eder, kenarlık yok.
// - Ağaç yapısı tüm düzenlerde aynıdır (koşullu kardeşler yer tutucu bırakır): 1x1 ↔ çoklu geçişte mevcut
//   bölmeler (key = pane.id) yeniden mount edilmez; grafik, replay ve undo durumu korunur.
// - Paylaşılan PriceAlertEngine (global alarmlar) burada yaşar; canlı tick'ler bir kez değerlendirilir,
//   replay izolasyonu "herhangi bir bölme replay'de" birleşimiyle uygulanır.
import { setCurrentAlertEngine } from '../layout/AlertsPanel.tsx';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { subscribeQuoteUpdates, useSymbolQuote } from '../../services/marketStore.ts';
import type { SymbolId, ThemeMode, Timeframe, TimezoneId } from '../../types/market.ts';
import {
  applyChartTypeToPane,
  type ChartType,
  getLayoutMeta,
  type ChartLayoutId,
  type ChartLayoutState,
  type ChartPaneConfig,
  type LayoutGridArea,
  type LayoutSyncOptions,
} from './chartLayout.ts';
import {
  FullChartView,
  type FullChartChromeSlots,
  type FullChartLayoutControls,
  type FullChartLayoutLink,
} from './FullChartView.tsx';
import { createLayoutSyncBus, type LayoutSyncBus } from './layoutSyncBus.ts';
import { AlertSoundPlayer, PriceAlertEngine } from './priceAlerts.ts';

export interface ChartLayoutGridProps {
  layoutState: ChartLayoutState;
  timezone: TimezoneId;
  theme: ThemeMode;
  onToggleTheme?: () => void;
  isWatchlistOpen?: boolean;
  onToggleWatchlist?: () => void;
  onOpenSearch?: () => void;
  onTimezoneChange: (timezone: TimezoneId) => void;
  onOpenOverview: () => void;
  onBackToSummary: () => void;
  onActivatePane: (paneId: string) => void;
  onPaneSymbolChange: (paneId: string, symbol: SymbolId) => void;
  onPaneTimeframeChange: (paneId: string, timeframe: Timeframe) => void;
  onSelectLayout: (id: ChartLayoutId) => void;
  onToggleSync: (key: keyof LayoutSyncOptions) => void;
  /**
   * [W1-C | grafik türü + kayıtlı yerleşimler] Layout durumunu işlevsel güncelleyici ile değiştirir
   * (App `setLayoutState`). Verilmezse grafik türü düğmesi ve kayıtlı yerleşim uygulama devre dışı.
   */
  onLayoutStateChange?: (updater: (prev: ChartLayoutState) => ChartLayoutState) => void;
}

interface PaneCellProps {
  pane: ChartPaneConfig;
  area: LayoutGridArea;
  isMulti: boolean;
  isActive: boolean;
  chromeSlots: FullChartChromeSlots | undefined;
  layoutLink: FullChartLayoutLink;
  layoutControls: FullChartLayoutControls;
  timezone: TimezoneId;
  theme: ThemeMode;
  onToggleTheme?: () => void;
  isWatchlistOpen?: boolean;
  onToggleWatchlist?: () => void;
  onOpenSearch?: () => void;
  onTimezoneChange: (timezone: TimezoneId) => void;
  onOpenOverview: () => void;
  onBackToSummary: () => void;
  onActivatePane: (paneId: string) => void;
  onPaneSymbolChange: (paneId: string, symbol: SymbolId) => void;
  onPaneTimeframeChange: (paneId: string, timeframe: Timeframe) => void;
}

function PaneCell({
  pane,
  area,
  isMulti,
  isActive,
  chromeSlots,
  layoutLink,
  layoutControls,
  timezone,
  theme,
  onToggleTheme,
  isWatchlistOpen,
  onToggleWatchlist,
  onOpenSearch,
  onTimezoneChange,
  onOpenOverview,
  onBackToSummary,
  onActivatePane,
  onPaneSymbolChange,
  onPaneTimeframeChange,
}: PaneCellProps) {
  // Her bölme kendi sembolünün quote'una abone (eski FullChartContainer ile aynı 500ms throttle).
  const quote = useSymbolQuote(pane.symbol, 500);
  const paneId = pane.id;

  return (
    <div
      data-layout-pane={paneId}
      data-active-pane={isMulti ? String(isActive) : undefined}
      // Bölme üzerinde (portal edilmiş chrome dahil — React olayları portal üzerinden kabarır) pointerdown → aktif.
      onPointerDownCapture={isActive ? undefined : () => onActivatePane(paneId)}
      style={{
        gridColumn: `${area.colStart} / span ${area.colSpan}`,
        gridRow: `${area.rowStart} / span ${area.rowSpan}`,
      }}
      className={`relative flex min-h-0 min-w-0 overflow-hidden ${
        isMulti
          ? isActive
            ? 'border border-[var(--tv-accent)]'
            : 'border border-[var(--tv-border)]'
          : ''
      }`}
    >
      <FullChartView
        paneId={paneId}
        isActive={isActive}
        chromeSlots={chromeSlots}
        layoutSync={layoutLink}
        layoutControls={layoutControls}
        symbol={pane.symbol}
        quote={quote}
        timeframe={pane.timeframe}
        timezone={timezone}
        theme={theme}
        onToggleTheme={onToggleTheme}
        isWatchlistOpen={isWatchlistOpen}
        onToggleWatchlist={onToggleWatchlist}
        onOpenSearch={onOpenSearch}
        onTimeframeChange={(tf) => onPaneTimeframeChange(paneId, tf)}
        onTimezoneChange={onTimezoneChange}
        onSymbolChange={(sym) => onPaneSymbolChange(paneId, sym)}
        onOpenOverview={onOpenOverview}
        onBackToSummary={onBackToSummary}
      />
    </div>
  );
}

/** StrictMode güvenli paylaşılan alarm motoru (FullChartView'deki eski yaşam döngüsü kalıbının aynısı). */
function useSharedAlertEngine(replayPanesRef: { current: Set<string> }): PriceAlertEngine {
  const soundPlayerRef = useRef<AlertSoundPlayer | null>(null);
  const [engine, setEngine] = useState<PriceAlertEngine>(() => {
    const sp = new AlertSoundPlayer();
    soundPlayerRef.current = sp;
    return new PriceAlertEngine(sp);
  });
  const disposedRef = useRef(false);

  useEffect(() => {
    if (disposedRef.current) {
      disposedRef.current = false;
      const sp = new AlertSoundPlayer();
      soundPlayerRef.current = sp;
      setEngine(new PriceAlertEngine(sp));
      return;
    }
    const current = engine;
    const sp = soundPlayerRef.current;
    current.setReplayActive(replayPanesRef.current.size > 0);
    return () => {
      disposedRef.current = true;
      current.dispose();
      sp?.dispose();
    };
  }, [engine, replayPanesRef]);

  // Canlı WebSocket tick'leri tüm alarmlara karşı BİR KEZ değerlendirilir (replay sırasında izole).
  useEffect(() => {
    return subscribeQuoteUpdates((updates) => {
      if (engine.isReplayActive()) return;
      for (const q of updates) {
        engine.evaluateTick(q.symbol, q.price, q.timestamp || Date.now());
      }
    });
  }, [engine]);

  return engine;
}

export function ChartLayoutGrid({
  layoutState,
  timezone,
  theme,
  onToggleTheme,
  isWatchlistOpen,
  onToggleWatchlist,
  onOpenSearch,
  onTimezoneChange,
  onOpenOverview,
  onBackToSummary,
  onActivatePane,
  onPaneSymbolChange,
  onPaneTimeframeChange,
  onSelectLayout,
  onToggleSync,
  onLayoutStateChange,
}: ChartLayoutGridProps) {
  const meta = getLayoutMeta(layoutState.layoutId);
  const isMulti = meta.paneCount > 1;

  const [bus] = useState<LayoutSyncBus>(() => createLayoutSyncBus());
  const replayPanesRef = useRef<Set<string>>(new Set());
  const alertEngine = useSharedAlertEngine(replayPanesRef);
  const alertEngineRef = useRef(alertEngine);
  alertEngineRef.current = alertEngine;
  // [SAĞ PANEL] Alarmlar paneli aynı motoru kullanır.
  useEffect(() => {
    setCurrentAlertEngine(alertEngine);
    return () => setCurrentAlertEngine(null);
  }, [alertEngine]);

  const handleReplayActiveChange = useCallback((paneId: string, active: boolean) => {
    const set = replayPanesRef.current;
    if (active) set.add(paneId);
    else set.delete(paneId);
    alertEngineRef.current.setReplayActive(set.size > 0);
  }, []);

  const layoutLink = useMemo<FullChartLayoutLink>(
    () => ({
      bus,
      syncCrosshair: isMulti && layoutState.sync.crosshair,
      syncTimeRange: isMulti && layoutState.sync.timeRange,
      alertEngine,
      onReplayActiveChange: handleReplayActiveChange,
    }),
    [
      bus,
      isMulti,
      layoutState.sync.crosshair,
      layoutState.sync.timeRange,
      alertEngine,
      handleReplayActiveChange,
    ]
  );

  // [W1-C | grafik türü + kayıtlı yerleşimler] Bölme türü ve kayıtlı yerleşim uygulama işleyicileri.
  const onSetPaneChartType = useMemo(
    () =>
      onLayoutStateChange
        ? (paneId: string, chartType: ChartType) =>
            onLayoutStateChange((prev) => applyChartTypeToPane(prev, paneId, chartType))
        : undefined,
    [onLayoutStateChange]
  );
  const onApplyLayoutState = useMemo(
    () => (onLayoutStateChange ? (next: ChartLayoutState) => onLayoutStateChange(() => next) : undefined),
    [onLayoutStateChange]
  );

  const layoutControls = useMemo<FullChartLayoutControls>(
    () => ({ state: layoutState, onSelectLayout, onToggleSync, onSetPaneChartType, onApplyLayoutState }),
    [layoutState, onSelectLayout, onToggleSync, onSetPaneChartType, onApplyLayoutState]
  );

  // Ortak chrome slotları (yalnız çoklu düzende).
  const [topSlot, setTopSlot] = useState<HTMLDivElement | null>(null);
  const [leftSlot, setLeftSlot] = useState<HTMLDivElement | null>(null);
  const [bottomSlot, setBottomSlot] = useState<HTMLDivElement | null>(null);
  const chromeSlots = useMemo<FullChartChromeSlots | undefined>(
    () =>
      isMulti ? { topBar: topSlot, leftToolbar: leftSlot, bottomBar: bottomSlot } : undefined,
    [isMulti, topSlot, leftSlot, bottomSlot]
  );

  const activePaneId = layoutState.panes.some((p) => p.id === layoutState.activePaneId)
    ? layoutState.activePaneId
    : layoutState.panes[0]?.id;

  return (
    <div
      className="flex min-w-0 flex-1 flex-col overflow-hidden"
      data-chart-layout={layoutState.layoutId}
    >
      {isMulti && <div ref={setTopSlot} data-layout-slot="top" className="shrink-0" />}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {isMulti && <div ref={setLeftSlot} data-layout-slot="left" className="flex shrink-0" />}
        <div
          className="grid min-h-0 min-w-0 flex-1 overflow-hidden bg-[var(--tv-bg)]"
          style={{
            gridTemplateColumns: `repeat(${meta.cols}, minmax(0, 1fr))`,
            gridTemplateRows: `repeat(${meta.rows}, minmax(0, 1fr))`,
          }}
        >
          {layoutState.panes.map((pane, idx) => (
            <PaneCell
              key={pane.id}
              pane={pane}
              area={meta.areas[idx] ?? meta.areas[0]}
              isMulti={isMulti}
              isActive={pane.id === activePaneId}
              chromeSlots={chromeSlots}
              layoutLink={layoutLink}
              layoutControls={layoutControls}
              timezone={timezone}
              theme={theme}
              onToggleTheme={onToggleTheme}
              isWatchlistOpen={isWatchlistOpen}
              onToggleWatchlist={onToggleWatchlist}
              onOpenSearch={onOpenSearch}
              onTimezoneChange={onTimezoneChange}
              onOpenOverview={onOpenOverview}
              onBackToSummary={onBackToSummary}
              onActivatePane={onActivatePane}
              onPaneSymbolChange={onPaneSymbolChange}
              onPaneTimeframeChange={onPaneTimeframeChange}
            />
          ))}
        </div>
      </div>
      {isMulti && <div ref={setBottomSlot} data-layout-slot="bottom" className="shrink-0" />}
    </div>
  );
}

export default ChartLayoutGrid;
