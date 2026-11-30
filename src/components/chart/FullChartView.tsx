// [MT5 | yasal veri kaynağı 2026-11-27] gecikme etiketi kaynağa göre.
import { isQuoteDelayed } from '../../services/quoteStatus.ts';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  type ReactNode,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
// [LAYOUT | spec §2] Aktif bölme üst bar / sol araç çubuğu / alt barı yerleşimin ortak slotlarına portal eder.
import { createPortal } from 'react-dom';
import {
  CandlestickSeries,
  TickMarkType,
  createChart,
  createTextWatermark,
  type CandlestickData,
  type Coordinate,
  type DeepPartial,
  type IChartApi,
  type ISeriesApi,
  type ITextWatermarkPluginApi,
  type MouseEventParams,
  type Time,
  type TimeScaleOptions,
  type UTCTimestamp,
} from 'lightweight-charts';
import { AlertCircle, Check, ChevronLeft, ChevronRight, Magnet, Minus, Plus, RefreshCw, RotateCcw } from 'lucide-react';
import { SYMBOL_MAP, TIMEFRAME_SECONDS } from '../../constants/symbols.ts';
import {
  appendOrUpdateCachedBar,
  fetchCandlesWithCache,
  getCachedCandlesSync,
} from '../../services/candleCache.ts';
import {
  subscribeBarUpdates,
  subscribeQuoteUpdates,
} from '../../services/marketStore.ts';
import type {
  CandleBar,
  ChartDrawing,
  ChartSettingsV1,
  ContextMenuPayload,
  ContextMenuTargetKind,
  DrawingAnchorPoint,
  DrawingToolType,
  MarketStatus,
  QuoteTick,
  SymbolId,
  TextDrawing,
  ThemeMode,
  Timeframe,
  TimezoneId,
} from '../../types/market.ts';
import { ChartContextMenu } from './ChartContextMenu.tsx';
import { ChartSettingsModal, parseCssColor, type ChartSettingsTab } from './ChartSettingsModal.tsx';
import { ChartTopBar } from './ChartTopBar.tsx';
import { CreateAlertModal } from './CreateAlertModal.tsx';
import { PriceAxisPlusButton } from './PriceAxisPlusButton.tsx';
import { getAlertSettings, useAlertSettings } from '../../services/alertSettings.ts';
import { DrawingFloatingToolbar } from './DrawingFloatingToolbar.tsx';
import { DrawingsPanelToggle, DrawingToolbar } from './DrawingToolbar.tsx';
import { FibPropertiesPopover } from './FibPropertiesPopover.tsx';
import { FloatingFavoritesPill } from './FloatingFavoritesPill.tsx';
import { ReplayControls } from './ReplayControls.tsx';
import { TimezoneSelector } from './TimezoneSelector.tsx';
import {
  DrawingsBackPrimitive,
  LockedCursorPrimitive,
  SessionHighlightPrimitive,
  ViewportSyncPrimitive,
} from './chartPrimitives.ts';
import {
  buildCandlestickData,
  buildCandlestickOptionsFromSettings,
  buildChartOptionsFromSettings,
  formatPriceWithSettings,
  loadChartSettings,
  resolveChartColors,
  saveChartSettings,
  toLightweightPriceScaleMode,
} from './chartSettings.ts';
import {
  computeCandleCountdown,
  formatCrosshairTime,
  formatLiveClock,
  formatTickMark,
  isIntradayTimeframe,
} from './chartTimezone.ts';
import {
  copyDrawingsToClipboard,
  copyPriceToClipboard,
  createDrawingFromPlainClipboardText,
  extractClipboardDataOnPaste,
  hasClipboardDrawing,
  materializePastedDrawings,
  nextPasteSequence,
  readClipboardOnMenuPaste,
  resetPasteSequence,
  type PasteClipboardPayload,
} from './drawingClipboard.ts';
import {
  applyVisualOrder,
  computeDrawingBoundingBox,
  constrainAxisDelta,
  createDefaultDrawing,
  getEffectiveMagnetMode,
  getVisualOrderState,
  hitTestDrawings,
  isDrawingVisibleInTimeframe,
  loadDrawingsForSymbol,
  renderDrawingsOnCanvas,
  renderTransientOverlays,
  resolveAngleLockedPoint,
  resolveChartPoint,
  resolveTimeToX,
  getPositionGeometry,
  resolveXToTime,
  shiftDrawing,
  shiftDrawingByBars,
  drawingScreenPoints,
  saveDrawingsForSymbol,
  type ChartGeometryContext,
  type HitTestResult,
  type MagnetMode,
  type MeasurePreviewState,
  type OverlayPreviewState,
  type VisualOrderAction,
  type ZoomPreviewState,
} from './drawings.ts';
import { useDrawingsToolbarStore } from './drawingsToolbarStore.ts';
// [MAGNET-V2 | spec §1.5] Durum hafızası + öncelik hiyerarşisi + gövde sürükleme Shift deadzone motoru.
import {
  constrainBodyDragDelta,
  getEffectiveMagnetMode as resolveEffectiveMagnetMode,
  type InteractionMode,
  type MagnetState,
  type MagnetStrength,
  type PointerDeviceType,
} from './magnetResolver.ts';
import { shouldAcceptBrushPoint, simplifyPointsRDP } from './geometryMath.ts';
import {
  AlertSoundPlayer,
  PriceAlertEngine,
  PriceAlertsPrimitive,
  type CreateAlertInput,
  type PriceAlert,
  type TriggeredAlertEvent,
} from './priceAlerts.ts';
import { BarReplayEngine } from './replayEngine.ts';
import { sanitizeCssColor } from './sanitize.ts';
import { SymbolBadge } from '../layout/SymbolBadge.tsx';
// Optional chart layers from local extensions (git-ignored src/private): primitive, legend, settings dialog.
import { ext } from '../../extensions/index.tsx';
// [W1-E | MT5 ekonomik takvim] Zaman ekseni üstünde ekonomik olay işaretleri + tooltip.
import { CalendarMarkersController } from './calendarMarkers.ts';
import { LegendCollapse } from './indicators/LegendCollapse.tsx';
// [W1-D | göstergeler] Session Boxes / IPDA / Seasonal: denetleyiciler, legend, diyaloglar tek kancada.
import { subPanesHeight, useChartIndicators, type ChartIndicatorsHost } from './indicators/useChartIndicators.tsx';
import type { ChartLayoutId, ChartLayoutState, LayoutSyncOptions } from './chartLayout.ts';
// [W1-C | grafik türü + Object Tree + kayıtlı yerleşimler] Mantık ayrı dosyalarda; burada yalnız bağlantı.
import { getPaneChartType, type ChartType } from './chartLayout.ts';
import { ChartTypeController } from './chartTypeController.ts';
import { resolveLineStyle } from './chartSettings.ts';
import { ObjectTreePanel, useObjectTreeOpen, toggleObjectTree } from './ObjectTreePanel.tsx';
import type { LayoutSyncBus, LayoutSyncEvent } from './layoutSyncBus.ts';
import {
  captureAndExportChartSnapshot,
  copyChartImageToClipboard,
  downloadChartPng,
} from './snapshot.ts';
import { appStorage } from '../../services/persist.ts';
import { setDrawingStackPref } from './drawingToolDefaults.ts';

export interface FullChartViewProps {
  symbol: SymbolId;
  quote?: QuoteTick;
  timeframe: Timeframe;
  timezone: TimezoneId;
  theme: ThemeMode;
  onToggleTheme?: () => void;
  isWatchlistOpen?: boolean;
  onToggleWatchlist?: () => void;
  onOpenSearch?: () => void;
  onTimeframeChange: (timeframe: Timeframe) => void;
  onTimezoneChange: (timezone: TimezoneId) => void;
  onSymbolChange: (symbol: SymbolId) => void;
  onOpenOverview: () => void;
  onBackToSummary: () => void;
  // [LAYOUT | spec §2] Çoklu grafik yerleşimi (hepsi opsiyonel; verilmezse tek grafik davranışı birebir korunur).
  /** Bölme kimliği (senkron veri yolunda kaynak). Varsayılan 'pane-1'. */
  paneId?: string;
  /** Aktif bölme mi? Varsayılan true. Pasif bölme chrome/klavye kısayolu/global paste işlemez. */
  isActive?: boolean;
  /**
   * Verilirse (çoklu düzen) aktif bölme üst bar / sol araç çubuğu / alt barı bu DOM slotlarına
   * `createPortal` ile render eder; slot elemanı henüz null ise hiç render etmez. Verilmezse inline (eski düzen).
   */
  chromeSlots?: FullChartChromeSlots;
  /** Bölmeler arası senkron (crosshair / tarih aralığı / araç / çizim) + paylaşılan alarm motoru. */
  layoutSync?: FullChartLayoutLink;
  /** Üst bardaki Yerleşim butonu için durum + işleyiciler. */
  layoutControls?: FullChartLayoutControls;
  /**
   * [BACKTEST | 2026-11-29] Verilirse grafik MT5 canlı akışı yerine bu kaynaktan beslenir (backtest
   * oturumu). Önbelleğe yazılmaz, sola kaydırınca geçmiş yüklenmez, Replay düğmesi gizlenir, çizimler
   * `key` altında ayrı saklanır.
   */
  externalFeed?: ChartExternalFeed;
}

/** [BACKTEST | 2026-11-29] Grafiğin dış veri kaynağı (bkz. FullChartViewProps.externalFeed). */
export interface ChartExternalFeed {
  /** Çizimlerin saklandığı ad alanı (ör. oturum kimliği). Oturum boyunca sabit kalmalı. */
  key: string;
  /** Sembol/TF için başlangıç mumları. */
  load: (symbol: SymbolId, timeframe: Timeframe) => Promise<CandleBar[]>;
  /** Yeni/güncellenen mumlar. Dönüş: aboneliği bırak. */
  subscribe: (symbol: SymbolId, timeframe: Timeframe, cb: (bar: CandleBar) => void) => () => void;
  /** Grafik ve mum serisi hazır olunca (fiyat çizgisi, tıklama vb. için). */
  onChartReady?: (chart: IChartApi, series: ISeriesApi<'Candlestick', Time>) => void;
  /** Seçili çizim değişince (pozisyon aracından emir vermek için). */
  onSelectedDrawingChange?: (drawing: ChartDrawing | null) => void;
}

// [LAYOUT | spec §2] Çoklu grafik bağlantı tipleri.
export interface FullChartChromeSlots {
  topBar: HTMLElement | null;
  leftToolbar: HTMLElement | null;
  bottomBar?: HTMLElement | null;
}

export interface FullChartLayoutLink {
  bus: LayoutSyncBus;
  syncCrosshair: boolean;
  syncTimeRange: boolean;
  /**
   * Paylaşılan (global) alarm motoru: N bölmede N motor olsaydı her biri ayrı localStorage kopyası tutar,
   * canlı tick'i N kez değerlendirir (çift tetik/ses) ve birbirinin yazdığını ezerdi. Tick değerlendirmesi
   * motorun sahibi (ChartLayoutGrid) tarafından bir kez yapılır; bölme yalnız primitive + modal sahibidir.
   */
  alertEngine: PriceAlertEngine;
  /** Bölmenin replay durumu (alarm replay izolasyonu tüm bölmelerin birleşimiyle hesaplanır). */
  onReplayActiveChange?: (paneId: string, active: boolean) => void;
}

export interface FullChartLayoutControls {
  state: ChartLayoutState;
  onSelectLayout: (id: ChartLayoutId) => void;
  onToggleSync: (key: keyof LayoutSyncOptions) => void;
  /** [W1-C | grafik türü] Bölmenin grafik türünü değiştirir (verilmezse tür düğmesi gizli). */
  onSetPaneChartType?: (paneId: string, chartType: ChartType) => void;
  /** [W1-C | kayıtlı yerleşimler] Kayıtlı yerleşimi uygular (tüm layout durumu). */
  onApplyLayoutState?: (next: ChartLayoutState) => void;
}

/** [LAYOUT | spec §2] Uzak bölmeden gelen tarih aralığı uygulandıktan sonra bu bölmenin geri yayınını bastırma süresi. */
const LAYOUT_REMOTE_RANGE_SUPPRESS_MS = 150;

interface ToastState {
  id: number;
  message: string;
  tone: 'success' | 'error';
}

interface ZoomHistoryEntry {
  logicalRange: { from: number; to: number };
  priceRange: { from: number; to: number } | null;
  wasAutoScale: boolean;
}

interface MultiPointAnchorState {
  tool: 'trendline' | 'ray' | 'fib_retracement' | 'fib_extension' | 'rectangle';
  anchor1: DrawingAnchorPoint & { startX: number; startY: number };
  anchor2?: DrawingAnchorPoint & { startX: number; startY: number };
}

interface BrushSessionState {
  rawPixelPoints: Array<{ x: number; y: number; time: number; price: number }>;
  anchorPoints: DrawingAnchorPoint[];
  lastX: number;
  lastY: number;
}

interface MeasureSessionState {
  mode: 'tool' | 'shift-drag';
  startTime: number;
  startPrice: number;
  startX: number;
  startY: number;
}

interface ZoomSessionState {
  startX: number;
  startY: number;
  endX: number;
  endY: number;
}

interface InlineTextEditorState {
  mode: 'create' | 'edit';
  drawing: TextDrawing;
  draftText: string;
}

type DragSession =
  | {
      kind: 'hline';
      drawingId: string;
      initialSnapshot: ChartDrawing[];
      didMove: boolean;
    }
  | {
      kind: 'vline';
      drawingId: string;
      initialSnapshot: ChartDrawing[];
      didMove: boolean;
    }
  | {
      kind: 'hray';
      drawingId: string;
      initialSnapshot: ChartDrawing[];
      didMove: boolean;
      startMouseX: number;
      startMouseY: number;
    }
  | {
      kind: 'two-point-handle';
      drawingId: string;
      handle: 'p1' | 'p2';
      initialSnapshot: ChartDrawing[];
      didMove: boolean;
      fixedTime: number;
      fixedPrice: number;
    }
  | {
      // [2026-11-28] Ctrl ile seçilmiş çizimleri birlikte taşı.
      kind: 'group-body';
      drawingId: string;
      ids: ReadonlySet<string>;
      initialSnapshot: ChartDrawing[];
      didMove: boolean;
      startMouseX: number;
      startMouseY: number;
      startTime: number;
      startPrice: number;
    }
  | {
      kind: 'two-point-body';
      drawingId: string;
      initialSnapshot: ChartDrawing[];
      didMove: boolean;
      startMouseX: number;
      startMouseY: number;
      origX1: number;
      origY1: number;
      origX2: number;
      origY2: number;
    }
  | {
      kind: 'fib-handle';
      drawingId: string;
      handle: 'p1' | 'p2' | 'p3';
      initialSnapshot: ChartDrawing[];
      didMove: boolean;
    }
  | {
      kind: 'fib-body';
      drawingId: string;
      initialSnapshot: ChartDrawing[];
      didMove: boolean;
      startMouseX: number;
      startMouseY: number;
      origX1: number;
      origY1: number;
      origX2: number;
      origY2: number;
      origX3?: number;
      origY3?: number;
    }
  | {
      kind: 'rect-body';
      drawingId: string;
      initialSnapshot: ChartDrawing[];
      didMove: boolean;
      startMouseX: number;
      startMouseY: number;
      origX1: number;
      origY1: number;
      origX2: number;
      origY2: number;
    }
  | {
      kind: 'rect-edge-or-corner';
      drawingId: string;
      handle: 'nw' | 'ne' | 'sw' | 'se' | 'n' | 's' | 'w' | 'e';
      initialSnapshot: ChartDrawing[];
      didMove: boolean;
      leftTime: number;
      rightTime: number;
      topPrice: number;
      bottomPrice: number;
    }
  | {
      // [2026-11-29] Long/Short pozisyon tutamaçları.
      kind: 'position-handle';
      drawingId: string;
      handle: 'entry' | 'target' | 'stop' | 'end';
      initialSnapshot: ChartDrawing[];
      didMove: boolean;
    }
  | {
      kind: 'position-body';
      drawingId: string;
      initialSnapshot: ChartDrawing[];
      didMove: boolean;
      startMouseX: number;
      startMouseY: number;
      origXL: number;
      origXR: number;
      origYEntry: number;
      origYTarget: number;
      origYStop: number;
    }
  | {
      kind: 'brush-body';
      drawingId: string;
      initialSnapshot: ChartDrawing[];
      didMove: boolean;
      startMouseX: number;
      startMouseY: number;
      origPoints: Array<{ x: number; y: number }>;
    }
  | {
      kind: 'text-body';
      drawingId: string;
      initialSnapshot: ChartDrawing[];
      didMove: boolean;
      startMouseX: number;
      startMouseY: number;
      origX: number;
      origY: number;
    }
  // [SIM-NI-03 | sim-6 H1, sim-9 Feature-C] Fiyat alarmı çizgisini sürükleyerek hedef fiyatı değiştirme oturumu.
  // Çizim oturumlarından farklı olarak drawingId/initialSnapshot yoktur; önizleme PriceAlertsPrimitive'te tutulur,
  // kalıcılaştırma yalnızca pointerup'ta alertEngine.updateAlert ile yapılır.
  | {
      kind: 'price-alert';
      alertId: string;
      startY: number;
      origPrice: number;
      didMove: boolean;
    };

/** Çizim (drawing) sürükleme oturumları — 'price-alert' hariç tüm DragSession türleri. */
type DrawingDragSession = Exclude<DragSession, { kind: 'price-alert' }>;

// [SIM-NI-03 | sim-6 H1] Alarm çizgisi sürüklemesinin tıklamadan ayrılma eşiği (px).
const ALERT_DRAG_THRESHOLD_PX = 3;

const MAX_UNDO_HISTORY = 80;
const MAX_ZOOM_HISTORY = 16;
const DEFAULT_HISTORY_LIMIT = 500;
const MAX_HISTORY_LIMIT = 5000;
// [SIM-HIGH-14 | sim-3 HIGH-5] Sol kenar geçmiş isteği ağ hatasıyla bittiğinde yeniden deneme beklemesi.
const HISTORY_RETRY_COOLDOWN_MS = 3000;
const STAY_IN_DRAWING_STORAGE_KEY = 'tv_stay_in_drawing_v1';
// [MAGNET-PERSIST | 2026-11-30] Mıknatıs durumu sekme/bölme değişince sıfırlanmasın; kullanıcı değiştirene kadar kalır.
const MAGNET_STATE_STORAGE_KEY = 'tv_magnet_state_v1';

// [SIM-HIGH-23 | sim-10 XSS-01, security-colors rapor] Kanvas arka planı (düz / gradyan) için güvenli CSS değeri.
// Geçersiz renkte (ör. `url(...)`, `;` enjeksiyonu) güvenli varsayılana düşülür.
// Tema bağımsız nötr varsayılan: sarmalayıcı arka planı boş kalır, grafik kendi layout arka planını çizer.
const SAFE_CANVAS_BG_FALLBACK = 'transparent';
function buildSafeCanvasBackground(
  type: 'solid' | 'gradient',
  background: unknown,
  gradientEnd: unknown
): string {
  const bg = sanitizeCssColor(background, SAFE_CANVAS_BG_FALLBACK);
  if (type !== 'gradient') return bg;
  const end = sanitizeCssColor(gradientEnd, bg);
  return `linear-gradient(to bottom, ${bg}, ${end})`;
}

// [MAGNET-V2 | spec §1.1] PointerEvent.pointerType → mıknatıs eşiği giriş türü.
function toPointerDeviceType(pointerType: string | undefined): PointerDeviceType {
  return pointerType === 'touch' ? 'touch' : pointerType === 'pen' ? 'pen' : 'mouse';
}

function loadStayInDrawingPref(): boolean {
  try {
    if (typeof localStorage === 'undefined') return false;
    return appStorage.getItem(STAY_IN_DRAWING_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

function saveStayInDrawingPref(val: boolean): void {
  try {
    if (typeof localStorage === 'undefined') return;
    appStorage.setItem(STAY_IN_DRAWING_STORAGE_KEY, val ? 'true' : 'false');
  } catch {
    // Ignore storage errors
  }
}

function loadMagnetStatePref(): MagnetState {
  const fallback: MagnetState = { enabled: false, strength: 'weak', snapToIndicators: false };
  try {
    const raw = appStorage.getItem(MAGNET_STATE_STORAGE_KEY);
    if (!raw) return fallback;
    const p = JSON.parse(raw) as Partial<MagnetState> | null;
    if (!p || typeof p !== 'object') return fallback;
    return {
      enabled: p.enabled === true,
      strength: p.strength === 'strong' ? 'strong' : 'weak',
      snapToIndicators: p.snapToIndicators === true,
    };
  } catch {
    return fallback;
  }
}

function saveMagnetStatePref(val: MagnetState): void {
  try {
    appStorage.setItem(MAGNET_STATE_STORAGE_KEY, JSON.stringify(val));
  } catch {
    // Ignore storage errors
  }
}

function parseQuickTimeframeInput(raw: string): Timeframe | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();

  switch (lower) {
    case '1':
    case '1m':
      return '1m';
    case '2':
    case '2m':
      return '2m';
    case '3':
    case '3m':
      return '3m';
    case '4':
    case '4m':
      return '4m';
    case '5':
    case '5m':
      return '5m';
    case '10':
    case '10m':
      return '10m';
    case '15':
    case '15m':
      return '15m';
    case '30':
    case '30m':
      return '30m';
    case '60':
    case '1h':
      return '1h';
    case '240':
    case '4h':
      return '4h';
    case 'd':
    case '1d':
      return 'D';
    case 'w':
    case '1w':
      return 'W';
    case 'mo':
    case '1mo':
      return 'M';
    case '3mo':
      return '3M';
    case '6mo':
      return '6M';
    case '12mo':
      return '12M';
    default:
      break;
  }

  if (trimmed === 'M' || trimmed === '1M') return 'M';
  if (trimmed === '3M') return '3M';
  if (trimmed === '6M') return '6M';
  if (trimmed === '12M') return '12M';
  return null;
}

function normalizeBars(rawBars: readonly CandleBar[]): CandleBar[] {
  const byTime = new Map<number, CandleBar>();
  for (const bar of rawBars) {
    if (
      Number.isFinite(bar.time) &&
      Number.isFinite(bar.open) &&
      Number.isFinite(bar.high) &&
      Number.isFinite(bar.low) &&
      Number.isFinite(bar.close)
    ) {
      byTime.set(bar.time, bar);
    }
  }
  return Array.from(byTime.values()).sort((a, b) => a.time - b.time);
}

function isModalOrInputTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  return Boolean(
    el.tagName === 'INPUT' ||
      el.tagName === 'TEXTAREA' ||
      el.tagName === 'SELECT' ||
      el.isContentEditable ||
      el.closest('[data-modal="true"]') ||
      el.closest('[role="dialog"]') ||
      el.closest('[role="menu"]')
  );
}

function formatMarketStatusLabel(status: MarketStatus | undefined): string {
  switch (status) {
    case 'open':
      return 'Açık';
    case 'closed':
      return 'Kapalı';
    case 'pre':
      return 'Seans Öncesi';
    case 'post':
      return 'Seans Sonrası';
    default:
      return 'Canlı';
  }
}

/** [2026-11-28] Mıknatısın 'tam' çalıştığı (crosshair'in de yapıştığı) çizim araçları. */
const MAGNET_DRAWING_TOOLS: ReadonlySet<string> = new Set([
  'trendline', 'ray', 'hray', 'hline', 'vline', 'fib_retracement', 'fib_extension', 'rectangle', 'measure',
  'long_position', 'short_position',
]);

export function FullChartView({
  symbol,
  quote,
  timeframe,
  timezone,
  theme,
  onToggleTheme,
  isWatchlistOpen = true,
  onToggleWatchlist,
  onOpenSearch,
  onTimeframeChange,
  onTimezoneChange,
  onSymbolChange,
  onOpenOverview,
  onBackToSummary,
  paneId = 'pane-1',
  isActive = true,
  chromeSlots,
  layoutSync,
  layoutControls,
  externalFeed,
}: FullChartViewProps) {
  const externalFeedRef = useRef(externalFeed);
  externalFeedRef.current = externalFeed;
  const info = SYMBOL_MAP[symbol];
  const { panelCollapsed } = useDrawingsToolbarStore();
  // [LAYOUT | spec §2] Pencere seviyesindeki dinleyiciler (klavye, paste) yalnız aktif bölmede çalışsın.
  const isActiveRef = useRef(isActive);
  isActiveRef.current = isActive;
  const paneIdRef = useRef(paneId);
  paneIdRef.current = paneId;
  const layoutSyncRef = useRef(layoutSync);
  layoutSyncRef.current = layoutSync;
  const sharedAlertEngine = layoutSync?.alertEngine ?? null;
  // [LAYOUT | spec §2] Senkron yayın yardımcıları (grafik mount efektinden çağrılır; en güncel kapanışlar ref'te).
  const pointerInsideRef = useRef(false);
  const publishedCrosshairRef = useRef(false);
  const rangeSuppressUntilRef = useRef(0);
  const rangePublishRafRef = useRef<number | null>(null);
  const layoutCrosshairPublishRef = useRef<((param: MouseEventParams<Time>) => void) | null>(null);
  const layoutRangePublishRef = useRef<(() => void) | null>(null);

  // Bar Replay & Price Alert engines (StrictMode-safe lifecycle)
  const [replayEngine, setReplayEngine] = useState<BarReplayEngine>(
    () =>
      new BarReplayEngine({
        symbol,
        timeframe,
        timezone,
      })
  );
  const replayEngineRef = useRef(replayEngine);
  replayEngineRef.current = replayEngine;
  const replayDisposedRef = useRef(false);
  const replayLiveGateRef = useRef(false);

  const soundPlayerRef = useRef<AlertSoundPlayer | null>(null);
  // [LAYOUT | spec §2] Paylaşılan motor verilmişse kendi motor/ses oynatıcısı hiç oluşturulmaz.
  const [ownAlertEngine, setAlertEngine] = useState<PriceAlertEngine | null>(() => {
    if (sharedAlertEngine) return null;
    const sp = new AlertSoundPlayer();
    soundPlayerRef.current = sp;
    return new PriceAlertEngine(sp);
  });
  // Paylaşılan motor sonradan kaldırılırsa (bu uygulamada olmaz) efekt kendi motorunu kurana dek geçici motor.
  const fallbackAlertEngineRef = useRef<PriceAlertEngine | null>(null);
  if (!sharedAlertEngine && !ownAlertEngine && !fallbackAlertEngineRef.current) {
    fallbackAlertEngineRef.current = new PriceAlertEngine();
  }
  const alertEngine: PriceAlertEngine =
    sharedAlertEngine ?? ownAlertEngine ?? (fallbackAlertEngineRef.current as PriceAlertEngine);
  const alertEngineRef = useRef(alertEngine);
  alertEngineRef.current = alertEngine;
  const alertDisposedRef = useRef(false);

  // [SIM-HIGH-21 | sim-9 #11, sim-5 #7] 3. parametre getServerSnapshot: SSR (renderToStaticMarkup)
  // "Missing getServerSnapshot" ile çökmesin; istemci snapshot'ı ile aynı kaynak kullanılır.
  const replaySnapshot = useSyncExternalStore(
    replayEngine.subscribe,
    replayEngine.getSnapshot,
    replayEngine.getSnapshot
  );
  const alertSnapshot = useSyncExternalStore(
    alertEngine.subscribe,
    alertEngine.getSnapshot,
    alertEngine.getSnapshot
  );

  // Persisted Pro Chart Settings
  const [committedSettings, setCommittedSettings] = useState<ChartSettingsV1>(() =>
    loadChartSettings()
  );
  const activeSettingsRef = useRef<ChartSettingsV1>(committedSettings);
  const settingsPreviewRafRef = useRef<number | null>(null);
  const dataRebuildTimerRef = useRef<number | null>(null);
  const prevDataColorModeRef = useRef<{
    colorBasedOnPreviousClose: boolean;
    bodyVisible: boolean;
    upBody?: string;
    downBody?: string;
    upBorder?: string;
    downBorder?: string;
    upWick?: string;
    downWick?: string;
    theme: ThemeMode;
  }>({
    colorBasedOnPreviousClose: committedSettings.symbol.colorBasedOnPreviousClose,
    bodyVisible: committedSettings.symbol.bodyVisible,
    upBody: committedSettings.colors[theme].upBody,
    downBody: committedSettings.colors[theme].downBody,
    upBorder: committedSettings.colors[theme].upBorder,
    downBorder: committedSettings.colors[theme].downBorder,
    upWick: committedSettings.colors[theme].upWick,
    downWick: committedSettings.colors[theme].downWick,
    theme,
  });
  const prevRightMarginBarsRef = useRef<number>(
    committedSettings.canvas.rightMarginBars
  );
  const prevSettingsAutoScaleRef = useRef<boolean>(
    committedSettings.scalesAndLines.autoScale
  );

  // Refs for chart engine, primitives, overlay canvas, and transient DOM updates (zero 60-120 FPS re-renders)
  const chartWrapperRef = useRef<HTMLDivElement>(null);
  const chartHostRef = useRef<HTMLDivElement>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<'Candlestick', Time> | null>(null);
  const viewportSyncPrimitiveRef = useRef<ViewportSyncPrimitive | null>(null);
  const backDrawingsPrimitiveRef = useRef<DrawingsBackPrimitive | null>(null);
  const sessionHighlightPrimitiveRef = useRef<SessionHighlightPrimitive | null>(null);
  const lockedCursorPrimitiveRef = useRef<LockedCursorPrimitive | null>(null);
  const priceAlertsPrimitiveRef = useRef<PriceAlertsPrimitive | null>(null);
  const textWatermarkRef = useRef<ITextWatermarkPluginApi<Time> | null>(null);
  const barsRef = useRef<CandleBar[]>([]);
  const fetchSeqRef = useRef(0);
  // [UNABLE | 2026-11-28] Mum yükleme hatasında otomatik yeniden deneme sayacı (sembol:TF başına).
  const autoRetryRef = useRef<{ key: string; n: number }>({ key: '', n: 0 });
  const autoRetryTimerRef = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (autoRetryTimerRef.current !== null) window.clearTimeout(autoRetryTimerRef.current);
    },
    [],
  );
  const rafRedrawRef = useRef<number | null>(null);

  // Transient DOM refs for Status Line, OHLC, live clock, and countdown badge
  const statusContainerRef = useRef<HTMLDivElement>(null);
  const statusLogoRef = useRef<HTMLSpanElement>(null);
  const statusTitleRef = useRef<HTMLSpanElement>(null);
  const statusMarketRef = useRef<HTMLSpanElement>(null);
  const statusMarketDotRef = useRef<HTMLSpanElement>(null);
  const statusMarketTextRef = useRef<HTMLSpanElement>(null);
  const ohlcRef = useRef<HTMLDivElement>(null);
  const ohlcValuesGroupRef = useRef<HTMLSpanElement>(null);
  const ohlcORef = useRef<HTMLSpanElement>(null);
  const ohlcHRef = useRef<HTMLSpanElement>(null);
  const ohlcLRef = useRef<HTMLSpanElement>(null);
  const ohlcCRef = useRef<HTMLSpanElement>(null);
  const ohlcDeltaRef = useRef<HTMLSpanElement>(null);
  const lastDayChangeRef = useRef<HTMLSpanElement>(null);
  const countdownRef = useRef<HTMLDivElement>(null);
  const topBarHostRef = useRef<HTMLDivElement>(null);
  const clockHostRef = useRef<HTMLDivElement>(null);
  const clockRef = useRef<HTMLSpanElement | null>(null);

  // Live bar rAF coalescing buffer
  const pendingLiveBarsRef = useRef<Map<number, CandleBar>>(new Map());
  const liveBarRafRef = useRef<number | null>(null);
  const lastPriceLineUpRef = useRef<boolean | null>(null);

  // Left-edge infinite history expansion state
  const historyLimitRef = useRef<number>(DEFAULT_HISTORY_LIMIT);
  const loadingMoreHistoryRef = useRef<boolean>(false);
  const historyExhaustedRef = useRef<boolean>(false);
  // [SIM-HIGH-14 | sim-3 HIGH-5] Başarısız sol kenar geçmiş isteğinden sonra yeniden deneme zamanı (ms epoch).
  const historyRetryAfterRef = useRef<number>(0);

  // Quick numeric+Enter timeframe input buffer
  const [tfInput, setTfInput] = useState<string>('');
  const tfInputRef = useRef<string>('');
  tfInputRef.current = tfInput;
  const tfInputTimerRef = useRef<number | null>(null);
  const onTimeframeChangeRef = useRef(onTimeframeChange);
  onTimeframeChangeRef.current = onTimeframeChange;

  // Transient bar & cursor refs
  const latestBarRef = useRef<CandleBar | undefined>(undefined);
  const hoveredBarRef = useRef<CandleBar | null>(null);
  const cursorRef = useRef<string>('crosshair');
  const [initialClockMs] = useState<number>(() => Date.now());

  // Live prop refs for synchronous access in event callbacks
  const symbolRef = useRef(symbol);
  const timeframeRef = useRef(timeframe);
  const timezoneRef = useRef(timezone);
  const themeRef = useRef(theme);
  const quoteRef = useRef(quote);
  symbolRef.current = symbol;
  timeframeRef.current = timeframe;
  timezoneRef.current = timezone;
  themeRef.current = theme;
  quoteRef.current = quote;

  // Genuine UI state only
  const [loading, setLoading] = useState<boolean>(true);
  const [hasBars, setHasBars] = useState<boolean>(false);
  const hasBarsRef = useRef(hasBars);
  hasBarsRef.current = hasBars;
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [isLogScale, setIsLogScale] = useState<boolean>(
    () => committedSettings.scalesAndLines.priceScaleMode === 'logarithmic'
  );
  const isLogScaleRef = useRef(isLogScale);
  isLogScaleRef.current = isLogScale;
  const prevNonLogModeRef = useRef<'normal' | 'percent' | 'indexed100'>(
    committedSettings.scalesAndLines.priceScaleMode !== 'logarithmic'
      ? committedSettings.scalesAndLines.priceScaleMode
      : 'normal'
  );

  // Drawing states
  const [activeTool, setActiveTool] = useState<DrawingToolType>('crosshair');
  // [2026-11-28] Fiyat ekseni "+" düğmesi Ayarlar → Alarmlar'dan açılıp kapanır.
  const axisPlusVisible = useAlertSettings().axisPlusButton;
  // [MAGNET-V2 | spec §1.5] enabled + strength + snapToIndicators ayrı tutulur; kapatıp açınca son güç korunur.
  const [magnetState, setMagnetState] = useState<MagnetState>(loadMagnetStatePref);
  useEffect(() => {
    saveMagnetStatePref(magnetState);
  }, [magnetState]);
  const magnetMode: MagnetMode = magnetState.enabled ? magnetState.strength : 'off';
  const [stayInDrawingMode, setStayInDrawingMode] = useState<boolean>(
    loadStayInDrawingPref
  );
  const [drawingsLocked, setDrawingsLocked] = useState<boolean>(false);
  const [drawingsHidden, setDrawingsHidden] = useState<boolean>(false);
  const [drawings, setDrawings] = useState<ChartDrawing[]>(() =>
    loadDrawingsForSymbol(symbol, externalFeed?.key)
  );
  // [LAYOUT | spec §2] Aynı sembollü bölmeler arası çizim senkronu: bu referansa eşit durum yeniden yayınlanmaz
  // (yükleme / dış kaynaktan yeniden yükleme döngü oluşturmasın).
  const drawingsSyncBaselineRef = useRef<ChartDrawing[]>(drawings);
  const [selectedDrawingId, setSelectedDrawingId] = useState<string | null>(null);
  // [BACKTEST | 2026-11-29] Seçili çizimi (ve sürüklenince güncel hâlini) dış kaynağa bildir.
  useEffect(() => {
    const cb = externalFeedRef.current?.onSelectedDrawingChange;
    if (!cb) return;
    cb(selectedDrawingId ? drawings.find((d) => d.id === selectedDrawingId) ?? null : null);
  }, [selectedDrawingId, drawings]);
  const [floatingToolbarAnchor, setFloatingToolbarAnchor] = useState<{
    left: number;
    top: number;
    right: number;
    bottom: number;
  } | null>(null);
  // [DRAG-PERF | arkadaş geri bildirimi 2026-11-29] Seçili çizim varken grafiği kaydırmak / çizimi sürüklemek
  // her karede araç çubuğu konumunu state'e yazıyor ve bu dev bileşeni her karede yeniden render ediyordu
  // (ölçüm: 80 fare hareketinde 104 render → takılma). Araç çubuğu ilk görünüşte hemen, hareket sürerken
  // ise hareket durduktan ~150 ms sonra yerine taşınır.
  const toolbarAnchorShownRef = useRef(false);
  const pendingToolbarAnchorRef = useRef<{ left: number; top: number; right: number; bottom: number } | null>(null);
  const toolbarAnchorTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toolbarAnchorIdRef = useRef<string | null>(null);
  const applyToolbarAnchor = useCallback(
    (next: { left: number; top: number; right: number; bottom: number } | null) => {
      toolbarAnchorShownRef.current = next !== null;
      setFloatingToolbarAnchor((prev) => {
        if (prev === next) return prev;
        if (
          prev &&
          next &&
          Math.abs(prev.left - next.left) < 1 &&
          Math.abs(prev.top - next.top) < 1 &&
          Math.abs(prev.right - next.right) < 1 &&
          Math.abs(prev.bottom - next.bottom) < 1
        ) {
          return prev;
        }
        return next;
      });
    },
    []
  );
  const scheduleToolbarAnchor = useCallback(
    (next: { left: number; top: number; right: number; bottom: number } | null, drawingId: string | null = null) => {
      const selectionChanged = drawingId !== toolbarAnchorIdRef.current;
      toolbarAnchorIdRef.current = next === null ? null : drawingId;
      if (next === null || !toolbarAnchorShownRef.current || selectionChanged) {
        if (toolbarAnchorTimerRef.current !== null) {
          clearTimeout(toolbarAnchorTimerRef.current);
          toolbarAnchorTimerRef.current = null;
        }
        applyToolbarAnchor(next);
        return;
      }
      pendingToolbarAnchorRef.current = next;
      if (toolbarAnchorTimerRef.current !== null) clearTimeout(toolbarAnchorTimerRef.current);
      toolbarAnchorTimerRef.current = setTimeout(() => {
        toolbarAnchorTimerRef.current = null;
        if (toolbarAnchorShownRef.current) applyToolbarAnchor(pendingToolbarAnchorRef.current);
      }, 150);
    },
    [applyToolbarAnchor]
  );
  useEffect(
    () => () => {
      if (toolbarAnchorTimerRef.current !== null) clearTimeout(toolbarAnchorTimerRef.current);
    },
    []
  );
  const [paneRectState, setPaneRectState] = useState<{
    width: number;
    height: number;
  }>({ width: 0, height: 0 });
  // [TV-NAV | kullanıcı geri bildirimi 2026-11-27] TradingView gibi: imleç grafiğin alt bandına
  // (zaman ekseninin hemen üstü) gelince − + ‹ › ↺ gezinme butonları görünür.
  const [navPill, setNavPill] = useState<{ visible: boolean; cx: number; top: number }>({
    visible: false,
    cx: 0,
    top: 0,
  });
  const navPillRef = useRef(navPill);
  const updateNavPill = useCallback((visible: boolean, cx: number, top: number) => {
    const prev = navPillRef.current;
    const rcx = Math.round(cx);
    const rtop = Math.round(top);
    if (prev.visible === visible && (!visible || (prev.cx === rcx && prev.top === rtop))) return;
    const next = visible ? { visible, cx: rcx, top: rtop } : { ...prev, visible: false };
    navPillRef.current = next;
    setNavPill(next);
  }, []);
  const [canUndo, setCanUndo] = useState<boolean>(false);
  const [canRedo, setCanRedo] = useState<boolean>(false);
  const [canZoomOut, setCanZoomOut] = useState<boolean>(false);

  // Modal, Context Menu, Popover & Inline Text Editor states
  const [settingsModal, setSettingsModal] = useState<{
    open: boolean;
    initialTab: ChartSettingsTab;
  }>({ open: false, initialTab: 'symbol' });
  const [contextMenu, setContextMenu] = useState<{
    open: boolean;
    payload: ContextMenuPayload | null;
  }>({ open: false, payload: null });
  const [propertiesPopover, setPropertiesPopover] = useState<{
    drawingId: string;
    anchorPoint: { x: number; y: number } | null;
  } | null>(null);
  const [inlineEditor, setInlineEditor] = useState<InlineTextEditorState | null>(null);
  const inlineEditorRef = useRef<InlineTextEditorState | null>(null);
  inlineEditorRef.current = inlineEditor;
  const inlineTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const inlineEditorCommittingRef = useRef(false);

  const settingsModalOpenRef = useRef(settingsModal.open);
  settingsModalOpenRef.current = settingsModal.open;
  const contextMenuOpenRef = useRef(contextMenu.open);
  contextMenuOpenRef.current = contextMenu.open;
  const propertiesPopoverOpenRef = useRef(Boolean(propertiesPopover));
  propertiesPopoverOpenRef.current = Boolean(propertiesPopover);
  // [SIM-NI-03 | sim-6 H1] editingAlertId: null = yeni alarm; dolu = mevcut alarmı düzenleme modu.
  const [createAlertModal, setCreateAlertModal] = useState<{
    open: boolean;
    initialPrice: number;
    editingAlertId: string | null;
  }>({ open: false, initialPrice: 0, editingAlertId: null });
  const createAlertModalOpenRef = useRef(createAlertModal.open);
  createAlertModalOpenRef.current = createAlertModal.open;
  // [SIM-NI-03 / SIM-MED-18 | sim-6 H1, G4] Grafik üzerindeki alarm çizgisi/kapsülüne tıklayınca düzenleme modu.
  const openEditAlert = useCallback((alert: PriceAlert) => {
    setCreateAlertModal({
      open: true,
      initialPrice: alert.targetPrice,
      editingAlertId: alert.id,
    });
  }, []);
  const openEditAlertRef = useRef(openEditAlert);
  openEditAlertRef.current = openEditAlert;

  // Snapshot & toast states
  const [isCapturingSnapshot, setIsCapturingSnapshot] = useState(false);
  const isCapturingSnapshotRef = useRef(isCapturingSnapshot);
  isCapturingSnapshotRef.current = isCapturingSnapshot;
  const handleDownloadSnapshotRef = useRef<() => Promise<void>>(async () => {});
  const handleCopySnapshotRef = useRef<() => Promise<void>>(async () => {});
  const [snapshotCopiedRecently, setSnapshotCopiedRecently] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);
  // Extension chart layers, one controller per pane (StrictMode-safe: attach/detach in the mount effect).
  const [chartLayers] = useState(() =>
    (ext.chartLayers ?? []).map((plugin) => ({ plugin, layer: plugin.create({ symbol, timeframe, theme }) }))
  );
  const chartLayersRef = useRef(chartLayers);
  chartLayersRef.current = chartLayers;
  // [W1-E | MT5 ekonomik takvim] Bölme başına işaret denetleyicisi (attach/detach mount efektinde).
  const [calendarMarkers] = useState(
    () => new CalendarMarkersController({ symbol, timeframe, timezone, theme, replayActive: false })
  );
  const calendarMarkersRef = useRef(calendarMarkers);
  calendarMarkersRef.current = calendarMarkers;
  const [layerSettingsOpen, setLayerSettingsOpen] = useState<string | null>(null);
  // [W1-D | göstergeler] Kanca aşağıda (grafik arka planı hesaplandıktan sonra); mount efekti ref'i kullanır.
  const chartIndicatorsHostRef = useRef<ChartIndicatorsHost | null>(null);
  // [W1-C | grafik türü] Bölme başına Mum/Çizgi denetleyicisi (mum serisi korunur, çizgi aynı veriyle beslenir).
  const [chartTypeCtl] = useState(() => new ChartTypeController());
  const chartType: ChartType = getPaneChartType(layoutControls?.state, paneId);
  // [W1-C | Object Tree] Panel açık/kapalı global (aktif bölme değişince aynı kalır).
  const objectTreeOpen = useObjectTreeOpen();
  const lastPointerPaneYRef = useRef<number | null>(null);

  // Mutable drawing interaction, zoom & history refs
  const activeToolRef = useRef(activeTool);
  const magnetModeRef = useRef(magnetMode);
  const magnetStateRef = useRef(magnetState);
  // [MAGNET-V2 | spec §1.4] Son imleç konumu (pane-local CSS + client) ve modifier'lar: klavye ile
  // fareyi oynatmadan önizlemeyi yeniden hesaplamak için.
  const lastPointerCss = useRef<{
    x: number;
    y: number;
    clientX: number;
    clientY: number;
  } | null>(null);
  const lastPointerTypeRef = useRef<PointerDeviceType>('mouse');
  const shiftPressedRef = useRef(false);
  const refreshPointerPreviewRef = useRef<(() => void) | null>(null);
  const stayInDrawingModeRef = useRef(stayInDrawingMode);
  const invertMagnetRef = useRef(false);
  const lockedRef = useRef(drawingsLocked);
  const hiddenRef = useRef(drawingsHidden);
  const drawingsRef = useRef(drawings);
  const selectedIdRef = useRef(selectedDrawingId);
  const hoveredIdRef = useRef<string | null>(null);
  const previewRef = useRef<OverlayPreviewState | null>(null);
  const measurePreviewRef = useRef<MeasurePreviewState | null>(null);
  const measureFrozenRef = useRef<boolean>(false);
  const zoomPreviewRef = useRef<ZoomPreviewState | null>(null);

  const multiAnchorRef = useRef<MultiPointAnchorState | null>(null);
  const brushSessionRef = useRef<BrushSessionState | null>(null);
  const measureSessionRef = useRef<MeasureSessionState | null>(null);
  const zoomSessionRef = useRef<ZoomSessionState | null>(null);
  const dragSessionRef = useRef<DragSession | null>(null);
  const zoomHistoryStackRef = useRef<ZoomHistoryEntry[]>([]);
  const pinnedCursorTimeRef = useRef<number | null>(null);

  const undoStackRef = useRef<ChartDrawing[][]>([]);
  const redoStackRef = useRef<ChartDrawing[][]>([]);

  const interceptedMouseDownRef = useRef<boolean>(false);
  const rightPointerDownRef = useRef<{ x: number; y: number } | null>(null);
  const handledNativePasteRef = useRef<boolean>(false);
  const pasteFallbackTimerRef = useRef<number | null>(null);

  activeToolRef.current = activeTool;
  magnetModeRef.current = magnetMode;
  magnetStateRef.current = magnetState;
  stayInDrawingModeRef.current = stayInDrawingMode;
  lockedRef.current = drawingsLocked;
  hiddenRef.current = drawingsHidden;
  // [2026-11-29] Sürükleme sürerken React yeniden çizimi canlı sürüklemeyi eski kayda döndürmesin
  // ("geri ışınlanma"); sürükleme bitince commitDrawings state'i günceller.
  if (!dragSessionRef.current || dragSessionRef.current.kind === 'price-alert') {
    drawingsRef.current = drawings;
  }
  selectedIdRef.current = selectedDrawingId;
  // [2026-11-28] Ctrl + tık / Ctrl + sürükle (alan) ile çoklu seçim. Ref: çizim kanvası React'siz yeniden çizilir.
  const multiSelRef = useRef<Set<string>>(new Set());
  const selectRectRef = useRef<{ startX: number; startY: number; endX: number; endY: number } | null>(null);
  if (selectedDrawingId === null && multiSelRef.current.size > 0 && !selectRectRef.current) {
    multiSelRef.current = new Set();
  }

  const showToast = useCallback((message: string, tone: 'success' | 'error') => {
    const id = Date.now() + Math.random();
    setToast({ id, message, tone });
    window.setTimeout(() => {
      setToast((curr) => (curr?.id === id ? null : curr));
    }, 3200);
  }, []);
  const showToastRef = useRef(showToast);
  showToastRef.current = showToast;

  // [SIM-NI-03 | sim-6 H1] Devam eden alarm sürüklemesini GÜNCELLEME YAPMADAN iptal eder (Esc / pointercancel /
  // pencere blur / sembol değişimi). Önizleme temizlenir, alarm kalıcı targetPrice'ında kalır.
  const cancelAlertDrag = useCallback((): boolean => {
    const session = dragSessionRef.current;
    if (!session || session.kind !== 'price-alert') return false;
    priceAlertsPrimitiveRef.current?.setDragPreview(session.alertId, null);
    dragSessionRef.current = null;
    interceptedMouseDownRef.current = false;
    return true;
  }, []);
  const cancelAlertDragRef = useRef(cancelAlertDrag);
  cancelAlertDragRef.current = cancelAlertDrag;

  const syncHistoryFlags = useCallback(() => {
    setCanUndo(undoStackRef.current.length > 0);
    setCanRedo(redoStackRef.current.length > 0);
  }, []);

  const commitDrawings = useCallback(
    (nextDrawings: ChartDrawing[], prevSnapshot?: ChartDrawing[]) => {
      const before = prevSnapshot ?? drawingsRef.current;
      undoStackRef.current.push([...before]);
      if (undoStackRef.current.length > MAX_UNDO_HISTORY) {
        undoStackRef.current.shift();
      }
      redoStackRef.current = [];
      drawingsRef.current = nextDrawings;
      setDrawings(nextDrawings);
      syncHistoryFlags();
    },
    [syncHistoryFlags]
  );

  const finishDrawingToolUse = useCallback(() => {
    if (!stayInDrawingModeRef.current) {
      setActiveTool('crosshair');
    }
  }, []);

  const setCursorDirect = useCallback((nextCursor: string) => {
    if (cursorRef.current === nextCursor) return;
    cursorRef.current = nextCursor;
    if (chartWrapperRef.current) {
      chartWrapperRef.current.style.cursor = nextCursor;
    }
    if (overlayCanvasRef.current) {
      overlayCanvasRef.current.style.cursor = nextCursor;
    }
  }, []);

  const getGeometryContext = useCallback((): ChartGeometryContext | null => {
    const chart = chartRef.current;
    const series = seriesRef.current;
    if (!chart || !series) return null;

    const paneSize = chart.paneSize(0);
    const timeScaleWidth = chart.timeScale().width();
    const paneWidth = Math.max(0, paneSize.width || timeScaleWidth);
    const paneHeight = Math.max(0, paneSize.height);
    if (paneWidth === 0 || paneHeight === 0) return null;

    return {
      timeScale: chart.timeScale(),
      series,
      bars: barsRef.current,
      timeframe: timeframeRef.current,
      symbol: symbolRef.current,
      theme: themeRef.current,
      paneWidth,
      paneHeight,
      // [TV-RECT-UX | kullanıcı geri bildirimi 2026-11-27] Tutamaç dolgusu grafiğin gerçek arka planından.
      chartBackground: resolveChartColors(activeSettingsRef.current, themeRef.current).background,
    };
  }, []);

  const syncInlineTextEditorPosition = useCallback(() => {
    const ed = inlineEditorRef.current;
    const el = inlineTextareaRef.current;
    const chart = chartRef.current;
    const geom = getGeometryContext();
    if (!ed || !el || !chart || !geom) return;

    const leftW = chart.priceScale('left').width();
    const ax = resolveTimeToX(geom, ed.drawing.time);
    const ay = geom.series.priceToCoordinate(ed.drawing.price);
    if (ax === null || ay === null) {
      el.style.transform = 'translate3d(-9999px, -9999px, 0)';
      return;
    }

    const boxW = Math.min(
      Math.max(160, ed.drawing.wordWrapWidth ?? 260),
      Math.max(120, geom.paneWidth - 16)
    );
    const align = ed.drawing.textAlign ?? 'left';
    let posX = leftW + ax;
    if (align === 'center') posX -= boxW * 0.5;
    else if (align === 'right') posX -= boxW;

    const minX = leftW + 4;
    const maxX = Math.max(minX, leftW + geom.paneWidth - boxW - 4);
    posX = Math.max(minX, Math.min(maxX, posX));
    const posY = Math.max(4, Math.min(Math.max(4, geom.paneHeight - 44), ay));

    el.style.width = `${Math.round(boxW)}px`;
    el.style.transform = `translate3d(${Math.round(posX)}px, ${Math.round(posY)}px, 0)`;
  }, [getGeometryContext]);

  const applyStatusLineSettingsToDom = useCallback(
    (settings: ChartSettingsV1, activeTheme: ThemeMode) => {
      const sl = settings.statusLine;
      const symInfo = SYMBOL_MAP[symbolRef.current];

      const colors = resolveChartColors(settings, activeTheme);
      if (statusContainerRef.current) {
        const parsedBg = parseCssColor(
          colors.background,
          activeTheme === 'light' ? '#ffffff' : '#131722'
        );
        const alpha = Math.max(0, Math.min(1, sl.backgroundOpacity / 100));
        statusContainerRef.current.style.backgroundColor =
          alpha > 0
            ? `rgba(${parsedBg.r}, ${parsedBg.g}, ${parsedBg.b}, ${alpha.toFixed(2)})`
            : 'transparent';
        statusContainerRef.current.style.color = colors.scaleText;
      }

      if (statusLogoRef.current) {
        statusLogoRef.current.style.display = sl.showLogo ? 'inline-flex' : 'none';
      }

      if (statusTitleRef.current) {
        statusTitleRef.current.style.color = colors.scaleText;
        let titleText = symInfo.ticker as string;
        if (sl.titleMode === 'description') {
          titleText = `${symInfo.name} · ${symInfo.exchange}`;
        } else if (sl.titleMode === 'tickerAndDescription') {
          titleText = `${symInfo.ticker} · ${symInfo.name} · ${symInfo.exchange}`;
        }
        if (statusTitleRef.current.textContent !== titleText) {
          statusTitleRef.current.textContent = titleText;
        }
      }

      if (statusMarketRef.current) {
        statusMarketRef.current.style.display = sl.showOpenMarketStatus
          ? 'inline-flex'
          : 'none';
      }

      const q = quoteRef.current;
      if (statusMarketTextRef.current && statusMarketDotRef.current) {
        const mStatus = q?.marketStatus;
        statusMarketTextRef.current.textContent = formatMarketStatusLabel(mStatus);
        statusMarketDotRef.current.style.backgroundColor =
          mStatus === 'closed'
            ? '#f23645'
            : mStatus === 'pre' || mStatus === 'post'
              ? '#f59e0b'
              : '#089981';
      }

      if (ohlcValuesGroupRef.current) {
        ohlcValuesGroupRef.current.style.display = sl.showOhlcValues
          ? 'inline-flex'
          : 'none';
      }
      if (ohlcDeltaRef.current) {
        ohlcDeltaRef.current.style.display = sl.showBarChangeValues ? 'inline' : 'none';
      }
      if (lastDayChangeRef.current) {
        if (sl.showLastDayChange && q) {
          const sign = q.change >= 0 ? '+' : '';
          const pctSign = q.changePercent >= 0 ? '+' : '';
          lastDayChangeRef.current.textContent = `Gün ${sign}${formatPriceWithSettings(
            q.change,
            symbolRef.current,
            settings
          )} (${pctSign}${q.changePercent.toFixed(2)}%)`;
          lastDayChangeRef.current.style.color =
            q.change >= 0 ? '#089981' : '#f23645';
          lastDayChangeRef.current.style.display = 'inline';
        } else {
          lastDayChangeRef.current.style.display = 'none';
        }
      }
    },
    []
  );

  const updateOhlcDom = useCallback((bar: CandleBar | undefined | null) => {
    const container = ohlcRef.current;
    if (!container) return;

    const settings = activeSettingsRef.current;
    const sl = settings.statusLine;
    const showAnyRow =
      sl.showOhlcValues ||
      sl.showBarChangeValues ||
      (sl.showLastDayChange && Boolean(quoteRef.current));

    if (!bar || !showAnyRow) {
      container.style.display = 'none';
      return;
    }

    container.style.display = 'flex';
    const sym = symbolRef.current;
    const colors = resolveChartColors(settings, themeRef.current);
    const delta = bar.close - bar.open;
    const deltaPct = bar.open !== 0 ? (delta / bar.open) * 100 : 0;
    const color = delta >= 0 ? colors.upBody : colors.downBody;

    if (ohlcORef.current) {
      ohlcORef.current.textContent = formatPriceWithSettings(bar.open, sym, settings);
      ohlcORef.current.style.color = color;
    }
    if (ohlcHRef.current) {
      ohlcHRef.current.textContent = formatPriceWithSettings(bar.high, sym, settings);
      ohlcHRef.current.style.color = color;
    }
    if (ohlcLRef.current) {
      ohlcLRef.current.textContent = formatPriceWithSettings(bar.low, sym, settings);
      ohlcLRef.current.style.color = color;
    }
    if (ohlcCRef.current) {
      ohlcCRef.current.textContent = formatPriceWithSettings(bar.close, sym, settings);
      ohlcCRef.current.style.color = color;
    }
    if (ohlcDeltaRef.current) {
      ohlcDeltaRef.current.textContent = `${delta >= 0 ? '+' : ''}${formatPriceWithSettings(
        delta,
        sym,
        settings
      )} (${deltaPct >= 0 ? '+' : ''}${deltaPct.toFixed(2)}%)`;
      ohlcDeltaRef.current.style.color = color;
    }
  }, []);

  const syncClockAndCountdown = useCallback(() => {
    const now = Date.now();
    const symInfo = SYMBOL_MAP[symbolRef.current];
    const q = quoteRef.current;
    const cd = computeCandleCountdown({
      timeframe: timeframeRef.current,
      nowMs: now,
      lastBarTimeSec: latestBarRef.current?.time,
      delayed: isQuoteDelayed(symInfo, q),
      marketStatus: q?.marketStatus,
    });

    if (countdownRef.current && countdownRef.current.textContent !== cd) {
      countdownRef.current.textContent = cd;
    }

    if (topBarHostRef.current) {
      const topCdEl = topBarHostRef.current.querySelector(
        '[title="Time remaining until current candle closes"] > span.font-medium'
      );
      if (topCdEl && topCdEl.textContent !== cd) {
        topCdEl.textContent = cd;
      }
    }

    // [LAYOUT | spec §2] Alt bar portal/inline arasında taşınınca önbellekteki span kopuk kalmasın.
    if ((!clockRef.current || !clockRef.current.isConnected) && clockHostRef.current) {
      clockRef.current = clockHostRef.current.querySelector('span.tabular-nums');
    }
    if (clockRef.current) {
      const nextTime = formatLiveClock(now, timezoneRef.current);
      if (clockRef.current.textContent !== nextTime) {
        clockRef.current.textContent = nextTime;
      }
    }
  }, []);

  /** Crosshair MagnetOHLC modunda mı olmalı: Güçlü'de hep, Zayıf'ta yalnız yakın (yapışmış) iken. */
  const crosshairMagnetActive = (mode: 'off' | 'weak' | 'strong') =>
    MAGNET_DRAWING_TOOLS.has(activeToolRef.current) &&
    (mode === 'strong' || (mode === 'weak' && weakCrosshairSnapRef.current));
  const snapCrosshairRafRef = useRef<number | null>(null);
  const snapCursorHiddenRef = useRef(false);
  // [2026-11-28/29] Çizim aracı elde + mıknatıs açık → LWC crosshair'i MagnetOHLC modunda (kendisi yapışır).
  // 'strong': her zaman; 'weak': yalnız imleç mumun OHLC'sine 60px yakınken (yakın değilken Normal).
  const magnetCrosshairRef = useRef<'off' | 'weak' | 'strong'>('off');
  const weakCrosshairSnapRef = useRef(false);
  const redrawOverlayNow = useCallback(() => {
    if (rafRedrawRef.current !== null) {
      window.cancelAnimationFrame(rafRedrawRef.current);
      rafRedrawRef.current = null;
    }

    const canvas = overlayCanvasRef.current;
    const geom = getGeometryContext();
    const chart = chartRef.current;
    const series = seriesRef.current;

    if (!canvas || !geom || !chart || !series) return;

    // [TV-MAGNET-UX | kullanıcı geri bildirimi 2026-11-27] TradingView gibi: mıknatıs yapıştığında turuncu
    // halka yerine crosshair'in kendisi OHLC noktasına zıplar ve sistem imleci gizlenir (imleç "oraya oturur").
    // rAF ile uygulanır ki aynı pointermove'da LWC'nin kendi crosshair güncellemesinden SONRA çalışsın.
    if (snapCrosshairRafRef.current !== null) {
      window.cancelAnimationFrame(snapCrosshairRafRef.current);
    }
    snapCrosshairRafRef.current = window.requestAnimationFrame(() => {
      snapCrosshairRafRef.current = null;
      const pv = previewRef.current;
      const c = chartRef.current;
      const sr = seriesRef.current;
      if (!c || !sr) return;
      if (
        magnetCrosshairRef.current === 'strong' ||
        (magnetCrosshairRef.current === 'weak' && weakCrosshairSnapRef.current)
      ) {
        // Crosshair'i LWC zaten mum OHLC'sine oturtuyor; ayrıca konum zorlamak titremeye yol açıyordu.
        // Sistem imleci gizli: ekranda tek artı (yapışmış crosshair) kalsın.
        snapCursorHiddenRef.current = true;
        setCursorDirect('none');
      } else if (
        magnetCrosshairRef.current === 'off' &&
        pv &&
        pv.wasSnapped &&
        Number.isFinite(pv.price) &&
        Number.isFinite(pv.time)
      ) {
        c.setCrosshairPosition(pv.price, pv.time as UTCTimestamp, sr);
        snapCursorHiddenRef.current = true;
        setCursorDirect('none');
      } else if (snapCursorHiddenRef.current) {
        snapCursorHiddenRef.current = false;
        setCursorDirect(activeToolRef.current === 'cursor' ? 'default' : 'crosshair');
      }
    });

    const leftW = chart.priceScale('left').width();
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    const targetW = Math.round(geom.paneWidth * dpr);
    const targetH = Math.round(geom.paneHeight * dpr);

    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
      canvas.style.width = `${geom.paneWidth}px`;
      canvas.style.height = `${geom.paneHeight}px`;
    }
    const desiredLeft = `${leftW}px`;
    if (canvas.style.left !== desiredLeft) {
      canvas.style.left = desiredLeft;
    }

    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, targetW, targetH);
      if (!hiddenRef.current) {
        const editingId =
          inlineEditorRef.current?.mode === 'edit'
            ? inlineEditorRef.current.drawing.id
            : null;
        renderDrawingsOnCanvas(ctx, geom, drawingsRef.current, {
          selectedId: selectedIdRef.current,
          selectedIds: multiSelRef.current,
          hoveredId: hoveredIdRef.current,
          preview: previewRef.current,
          dpr,
          editingDrawingId: editingId,
          drawingsVisible: true,
          useLogScale: isLogScaleRef.current,
          timeframe: timeframeRef.current,
          layerFilter: 'front',
        });
      }
      renderTransientOverlays(ctx, geom, {
        measurePreview: measurePreviewRef.current,
        zoomPreview: zoomPreviewRef.current,
        dpr,
      });
    }

    // Sync floating toolbar anchor box only when a drawing is selected (zero React updates otherwise)
    if (selectedIdRef.current !== null && !hiddenRef.current) {
      const sel = drawingsRef.current.find((d) => d.id === selectedIdRef.current);
      if (sel && isDrawingVisibleInTimeframe(sel, timeframeRef.current)) {
        const box = computeDrawingBoundingBox(sel, geom, isLogScaleRef.current);
        if (box) {
          const nextAnchor = {
            left: box.left + leftW,
            top: box.top,
            right: box.right + leftW,
            bottom: box.bottom,
          };
          scheduleToolbarAnchor(nextAnchor, sel.id);
          const nextW = leftW + geom.paneWidth;
          const nextH = geom.paneHeight;
          setPaneRectState((prev) =>
            Math.abs(prev.width - nextW) < 1 && Math.abs(prev.height - nextH) < 1
              ? prev
              : { width: nextW, height: nextH }
          );
        } else {
          scheduleToolbarAnchor(null);
        }
      } else {
        scheduleToolbarAnchor(null);
      }
    } else if (toolbarAnchorShownRef.current || toolbarAnchorIdRef.current !== null) {
      // Seçim kalktı: bir sonraki seçimde araç çubuğu eski konumda belirmesin.
      scheduleToolbarAnchor(null);
    }

    // Sync price-scale countdown badge position directly in DOM under last price label
    const badge = countdownRef.current;
    if (!badge) return;
    if (!activeSettingsRef.current.scalesAndLines.showCountdown) {
      badge.style.display = 'none';
      return;
    }
    const bars = barsRef.current;
    const last = bars[bars.length - 1];
    if (last && geom.paneHeight > 40) {
      const y = series.priceToCoordinate(last.close);
      const rightW = chart.priceScale('right').width();
      if (y !== null && rightW > 20) {
        const clampedTop = Math.max(4, Math.min(geom.paneHeight - 20, y + 11));
        const c = resolveChartColors(activeSettingsRef.current, themeRef.current);
        badge.style.display = 'flex';
        badge.style.top = `${clampedTop}px`;
        badge.style.left = `${leftW + geom.paneWidth + 2}px`;
        badge.style.width = `${Math.max(46, rightW - 4)}px`;
        badge.style.backgroundColor =
          last.close >= last.open ? c.countdownBgUp : c.countdownBgDown;
      } else {
        badge.style.display = 'none';
      }
    } else {
      badge.style.display = 'none';
    }
  }, [getGeometryContext]);

  const scheduleOverlayRedraw = useCallback(() => {
    backDrawingsPrimitiveRef.current?.requestUpdate();
    if (rafRedrawRef.current !== null) return;
    rafRedrawRef.current = window.requestAnimationFrame(() => {
      rafRedrawRef.current = null;
      redrawOverlayNow();
      syncInlineTextEditorPosition();
    });
  }, [redrawOverlayNow, syncInlineTextEditorPosition]);

  const applyCrosshairOptions = useCallback(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const effective = getEffectiveMagnetMode(
      magnetModeRef.current,
      invertMagnetRef.current
    );
    const fullOpts = buildChartOptionsFromSettings(
      activeSettingsRef.current,
      themeRef.current,
      activeToolRef.current !== 'cursor',
      crosshairMagnetActive(effective)
    );
    magnetCrosshairRef.current = MAGNET_DRAWING_TOOLS.has(activeToolRef.current) ? effective : 'off';
    chart.applyOptions({ crosshair: fullOpts.crosshair });
  }, []);

  const applySettingsToChartNow = useCallback(
    (
      settings: ChartSettingsV1,
      activeTheme: ThemeMode,
      opts?: { resetBarSpacing?: boolean; forceAutoScale?: boolean }
    ) => {
      const chart = chartRef.current;
      const series = seriesRef.current;
      if (!chart || !series) return;

      const effectiveMagnet = getEffectiveMagnetMode(
        magnetModeRef.current,
        invertMagnetRef.current
      );
      const fullOpts = buildChartOptionsFromSettings(
        settings,
        activeTheme,
        activeToolRef.current !== 'cursor',
        crosshairMagnetActive(effectiveMagnet)
      );
      magnetCrosshairRef.current = MAGNET_DRAWING_TOOLS.has(activeToolRef.current)
        ? effectiveMagnet
        : 'off';

      const timeScaleOpts: DeepPartial<TimeScaleOptions> = {
        borderVisible: fullOpts.timeScale?.borderVisible,
        borderColor: fullOpts.timeScale?.borderColor,
        ticksVisible: fullOpts.timeScale?.ticksVisible,
        secondsVisible: fullOpts.timeScale?.secondsVisible,
        enableConflation: true,
      };
      if (
        opts?.resetBarSpacing ||
        prevRightMarginBarsRef.current !== settings.canvas.rightMarginBars
      ) {
        timeScaleOpts.rightOffset = settings.canvas.rightMarginBars;
        prevRightMarginBarsRef.current = settings.canvas.rightMarginBars;
      }
      if (opts?.resetBarSpacing) {
        timeScaleOpts.barSpacing = 8;
      }

      const rightPriceScaleOpts = { ...fullOpts.rightPriceScale };
      if (
        !opts?.forceAutoScale &&
        prevSettingsAutoScaleRef.current === settings.scalesAndLines.autoScale
      ) {
        delete rightPriceScaleOpts.autoScale;
      } else {
        prevSettingsAutoScaleRef.current = settings.scalesAndLines.autoScale;
      }

      chart.applyOptions({
        layout: fullOpts.layout,
        grid: fullOpts.grid,
        crosshair: fullOpts.crosshair,
        rightPriceScale: rightPriceScaleOpts,
        leftPriceScale: fullOpts.leftPriceScale,
        timeScale: timeScaleOpts,
        kineticScroll: fullOpts.kineticScroll,
        handleScroll: fullOpts.handleScroll,
        handleScale: fullOpts.handleScale,
      });

      const candleOpts = buildCandlestickOptionsFromSettings(
        settings,
        activeTheme,
        symbolRef.current
      );
      const colors = resolveChartColors(settings, activeTheme);
      const last = latestBarRef.current;
      if (last) {
        const isUp = last.close >= last.open;
        lastPriceLineUpRef.current = isUp;
        candleOpts.priceLineColor = isUp ? colors.priceLineUp : colors.priceLineDown;
      }
      series.applyOptions(candleOpts);
      // [W1-C | grafik türü] Çizgi rengi/kalınlığı ayarlardan (taslak önizleme dahil).
      const lineStyle = resolveLineStyle(settings);
      chartTypeCtl.setLineStyle(lineStyle.color, lineStyle.width);

      if (chartWrapperRef.current) {
        if (settings.canvas.backgroundType === 'gradient') {
          // [SIM-HIGH-23 | sim-10 XSS-01, security-colors rapor] Ek savunma: normalize edilmemiş ayar gelirse CSS enjeksiyonu yok.
          chartWrapperRef.current.style.background = buildSafeCanvasBackground(
            'gradient',
            colors.background,
            colors.backgroundGradientEnd
          );
        } else {
          chartWrapperRef.current.style.background = buildSafeCanvasBackground(
            'solid',
            colors.background,
            colors.backgroundGradientEnd
          );
        }
      }

      sessionHighlightPrimitiveRef.current?.applyOptions({
        symbol: symbolRef.current,
        timeframe: timeframeRef.current,
        showSessionBreaks: settings.symbol.showSessionBreaks,
        highlightExtendedHours: settings.symbol.highlightExtendedHours,
        ethShadeColor: colors.ethShade,
        sessionBreakColor: colors.sessionBreak,
      });

      lockedCursorPrimitiveRef.current?.applyOptions({
        timezone: timezoneRef.current,
        timeframe: timeframeRef.current,
        lineColor: colors.crosshair,
        labelBgColor: colors.crosshairLabelBg,
        labelTextColor: '#ffffff',
      });

      priceAlertsPrimitiveRef.current?.setOptions({
        symbol: symbolRef.current,
        settings,
      });

      textWatermarkRef.current?.applyOptions({
        visible: settings.canvas.watermarkVisible,
        lines: [
          {
            text:
              settings.canvas.watermarkText ||
              `${symbolRef.current} · ${timeframeRef.current}`,
            color: colors.watermark,
            fontSize: settings.canvas.watermarkFontSize,
          },
        ],
      });

      applyStatusLineSettingsToDom(settings, activeTheme);
      updateOhlcDom(hoveredBarRef.current ?? latestBarRef.current);
      redrawOverlayNow();
      syncInlineTextEditorPosition();
    },
    [
      applyStatusLineSettingsToDom,
      redrawOverlayNow,
      syncInlineTextEditorPosition,
      updateOhlcDom,
    ]
  );

  const rebuildSeriesDataIfNeeded = useCallback(
    (settings: ChartSettingsV1, activeTheme: ThemeMode, force = false) => {
      const ov = settings.colors[activeTheme];
      const prev = prevDataColorModeRef.current;
      const wasActive = prev.colorBasedOnPreviousClose;
      const isActive = settings.symbol.colorBasedOnPreviousClose;
      const styleChangedWhileActive =
        isActive &&
        (prev.bodyVisible !== settings.symbol.bodyVisible ||
          prev.upBody !== ov.upBody ||
          prev.downBody !== ov.downBody ||
          prev.upBorder !== ov.upBorder ||
          prev.downBorder !== ov.downBorder ||
          prev.upWick !== ov.upWick ||
          prev.downWick !== ov.downWick ||
          prev.theme !== activeTheme);

      if (!force && wasActive === isActive && !styleChangedWhileActive) {
        return;
      }

      prevDataColorModeRef.current = {
        colorBasedOnPreviousClose: isActive,
        bodyVisible: settings.symbol.bodyVisible,
        upBody: ov.upBody,
        downBody: ov.downBody,
        upBorder: ov.upBorder,
        downBorder: ov.downBorder,
        upWick: ov.upWick,
        downWick: ov.downWick,
        theme: activeTheme,
      };

      const series = seriesRef.current;
      if (!series || barsRef.current.length === 0) return;
      series.setData(buildCandlestickData(barsRef.current, settings, activeTheme));
    },
    []
  );

  const scheduleDraftSettingsPreview = useCallback(
    (draft: ChartSettingsV1) => {
      activeSettingsRef.current = draft;

      const nextLog = draft.scalesAndLines.priceScaleMode === 'logarithmic';
      if (isLogScaleRef.current !== nextLog) {
        isLogScaleRef.current = nextLog;
        setIsLogScale(nextLog);
      }

      if (settingsPreviewRafRef.current === null) {
        settingsPreviewRafRef.current = window.requestAnimationFrame(() => {
          settingsPreviewRafRef.current = null;
          applySettingsToChartNow(activeSettingsRef.current, themeRef.current);
        });
      }

      const prev = prevDataColorModeRef.current;
      const ov = draft.colors[themeRef.current];
      const needsDataRebuild =
        prev.colorBasedOnPreviousClose !== draft.symbol.colorBasedOnPreviousClose ||
        (draft.symbol.colorBasedOnPreviousClose &&
          (prev.bodyVisible !== draft.symbol.bodyVisible ||
            prev.upBody !== ov.upBody ||
            prev.downBody !== ov.downBody ||
            prev.upBorder !== ov.upBorder ||
            prev.downBorder !== ov.downBorder ||
            prev.upWick !== ov.upWick ||
            prev.downWick !== ov.downWick ||
            prev.theme !== themeRef.current));

      if (needsDataRebuild) {
        if (dataRebuildTimerRef.current !== null) {
          window.clearTimeout(dataRebuildTimerRef.current);
        }
        dataRebuildTimerRef.current = window.setTimeout(() => {
          dataRebuildTimerRef.current = null;
          rebuildSeriesDataIfNeeded(activeSettingsRef.current, themeRef.current);
        }, 100);
      }
    },
    [applySettingsToChartNow, rebuildSeriesDataIfNeeded]
  );

  // Sync Status Line immediately when throttled quote prop updates
  useEffect(() => {
    applyStatusLineSettingsToDom(activeSettingsRef.current, theme);
    updateOhlcDom(hoveredBarRef.current ?? latestBarRef.current);
  }, [quote, symbol, theme, applyStatusLineSettingsToDom, updateOhlcDom]);

  // Reset per-symbol drawings, overlays, modals, and zoom stack on symbol change
  useEffect(() => {
    const loaded = loadDrawingsForSymbol(symbol, externalFeedRef.current?.key);
    drawingsRef.current = loaded;
    drawingsSyncBaselineRef.current = loaded;
    setDrawings(loaded);
    setSelectedDrawingId(null);
    hoveredIdRef.current = null;
    multiAnchorRef.current = null;
    brushSessionRef.current = null;
    measureSessionRef.current = null;
    measurePreviewRef.current = null;
    measureFrozenRef.current = false;
    zoomSessionRef.current = null;
    zoomPreviewRef.current = null;
    previewRef.current = null;
    // [SIM-NI-03 | sim-6 H1] Sembol değişiminde alarm sürüklemesi kaydedilmeden iptal edilir.
    cancelAlertDragRef.current();
    dragSessionRef.current = null;
    undoStackRef.current = [];
    redoStackRef.current = [];
    zoomHistoryStackRef.current = [];
    setCanZoomOut(false);
    setPropertiesPopover(null);
    setContextMenu({ open: false, payload: null });
    setCreateAlertModal({ open: false, initialPrice: 0, editingAlertId: null });
    setInlineEditor(null);
    syncHistoryFlags();
  }, [symbol, syncHistoryFlags]);

  // StrictMode-safe BarReplayEngine & PriceAlertEngine lifecycle
  useEffect(() => {
    if (replayDisposedRef.current) {
      replayDisposedRef.current = false;
      setReplayEngine(
        new BarReplayEngine({
          symbol: symbolRef.current,
          timeframe: timeframeRef.current,
          timezone: timezoneRef.current,
        })
      );
      return;
    }
    const engine = replayEngine;
    engine.attachChart(chartRef.current, seriesRef.current);
    if (barsRef.current.length > 0 && !engine.isReplayActive()) {
      engine.setSeriesData(symbolRef.current, timeframeRef.current, barsRef.current);
    }
    return () => {
      replayDisposedRef.current = true;
      engine.dispose();
    };
  }, [replayEngine]);

  useEffect(() => {
    // [LAYOUT | spec §2] Paylaşılan motorun yaşam döngüsü sahibinde (ChartLayoutGrid); burada dispose edilmez.
    if (sharedAlertEngine) return;
    if (alertDisposedRef.current || !ownAlertEngine) {
      alertDisposedRef.current = false;
      const sp = new AlertSoundPlayer();
      soundPlayerRef.current = sp;
      setAlertEngine(new PriceAlertEngine(sp));
      return;
    }
    const engine = ownAlertEngine;
    const sp = soundPlayerRef.current;
    return () => {
      alertDisposedRef.current = true;
      engine.dispose();
      sp?.dispose();
    };
  }, [ownAlertEngine, sharedAlertEngine]);

  // Keep replay engine callbacks, timezone, theme, and alert isolation in sync
  useEffect(() => {
    replayEngine.setTimezone(timezone);
    replayEngine.getCutCursorPrimitive().applyOptions({
      lineColor: '#2962ff',
      curtainColor:
        theme === 'light' ? 'rgba(15, 23, 42, 0.24)' : 'rgba(12, 16, 26, 0.46)',
      labelBgColor: '#2962ff',
      labelTextColor: '#ffffff',
    });
  }, [replayEngine, timezone, theme]);

  useEffect(() => {
    replayEngine.setCallbacks({
      formatSeriesData: (bars) =>
        buildCandlestickData(bars, activeSettingsRef.current, themeRef.current),
      onLiveFeedGateChange: (gated) => {
        replayLiveGateRef.current = gated;
        // [LAYOUT | spec §2] Paylaşılan motorda izolasyon tüm bölmelerin birleşimi (sahip hesaplar).
        const link = layoutSyncRef.current;
        if (link) {
          link.onReplayActiveChange?.(paneIdRef.current, gated);
        } else {
          alertEngineRef.current.setReplayActive(gated);
        }
      },
      onReplayDataApplied: (visibleBars) => {
        const copy = visibleBars.slice();
        barsRef.current = copy;
        const newest = copy[copy.length - 1];
        latestBarRef.current = newest;
        setHasBars(copy.length > 0);
        sessionHighlightPrimitiveRef.current?.setBars(copy);
        lockedCursorPrimitiveRef.current?.setBars(copy);
        if (newest && seriesRef.current) {
          const isUp = newest.close >= newest.open;
          if (lastPriceLineUpRef.current !== isUp) {
            lastPriceLineUpRef.current = isUp;
            const c = resolveChartColors(activeSettingsRef.current, themeRef.current);
            seriesRef.current.applyOptions({
              priceLineColor: isUp ? c.priceLineUp : c.priceLineDown,
            });
          }
        }
        if (!hoveredBarRef.current) {
          updateOhlcDom(newest);
        }
        syncClockAndCountdown();
        redrawOverlayNow();
        syncInlineTextEditorPosition();
      },
      onError: (msg) => {
        showToastRef.current(msg, 'error');
      },
    });
  }, [
    replayEngine,
    redrawOverlayNow,
    syncClockAndCountdown,
    syncInlineTextEditorPosition,
    updateOhlcDom,
  ]);

  useEffect(() => {
    replayLiveGateRef.current = replaySnapshot.active;
    // [LAYOUT | spec §2] Paylaşılan motor: bölme kendi replay durumunu bildirir; başka bölmenin replay'i
    // bu bölmenin setReplayActive(false) çağrısıyla ezilmesin.
    if (sharedAlertEngine) {
      layoutSyncRef.current?.onReplayActiveChange?.(paneIdRef.current, replaySnapshot.active);
      return;
    }
    alertEngine.setReplayActive(replaySnapshot.active);
  }, [alertEngine, sharedAlertEngine, replaySnapshot.active]);

  // [LAYOUT | spec §2] Bölme kaldırılırken (yerleşim küçülünce) replay bildirimi temizlensin.
  useEffect(() => {
    if (!sharedAlertEngine) return;
    const id = paneId;
    return () => {
      layoutSyncRef.current?.onReplayActiveChange?.(id, false);
    };
  }, [sharedAlertEngine, paneId]);

  // Sync PriceAlertsPrimitive whenever symbol, settings, or active alerts change
  useEffect(() => {
    const primitive = priceAlertsPrimitiveRef.current;
    if (!primitive) return;
    primitive.setOptions({
      symbol,
      settings: activeSettingsRef.current,
    });
    primitive.setAlerts(alertEngine.getActiveAlertsForSymbol(symbol));
  }, [alertEngine, symbol, committedSettings, alertSnapshot.alerts]);

  // [SIM-NI-03 | sim-6 H1] Düzenleme modalı açıkken alarm silinirse modal kapanır (aksi halde existingAlert null
  // olur ve form sessizce "yeni alarm oluştur" moduna düşerdi).
  useEffect(() => {
    const editingId = createAlertModal.editingAlertId;
    if (!createAlertModal.open || !editingId) return;
    if (!alertEngine.getAlertById(editingId)) {
      setCreateAlertModal({ open: false, initialPrice: 0, editingAlertId: null });
    }
  }, [alertEngine, alertSnapshot.alerts, createAlertModal.open, createAlertModal.editingAlertId]);

  // Handle triggered price alerts (toast + optional browser Notification; sound handled by PriceAlertEngine)
  useEffect(() => {
    return alertEngine.onAlertTriggered((event: TriggeredAlertEvent) => {
      // [LAYOUT | spec §2] Paylaşılan motorda toast/Notification yalnız aktif bölmede (N kez değil, 1 kez).
      if (sharedAlertEngine && !isActiveRef.current) return;
      const { alert, triggerPrice } = event;
      const symInfo = SYMBOL_MAP[alert.symbol];
      const formattedPrice = formatPriceWithSettings(
        triggerPrice,
        alert.symbol,
        activeSettingsRef.current
      );
      const globalAlertSettings = getAlertSettings();
      if (alert.notifications.inApp && globalAlertSettings.toast) {
        showToastRef.current(
          `Alarm tetiklendi: ${symInfo.ticker} ${formattedPrice} · ${alert.message}`,
          'success'
        );
      }
      if (
        alert.notifications.popup &&
        globalAlertSettings.desktop &&
        typeof window !== 'undefined' &&
        'Notification' in window &&
        Notification.permission === 'granted'
      ) {
        try {
          new Notification(`${symInfo.ticker} Fiyat Alarmı`, {
            body: `${alert.message} (${formattedPrice})`,
          });
        } catch {
          // Ignore browser notification errors
        }
      }
    });
  }, [alertEngine, sharedAlertEngine]);

  // Evaluate live WebSocket quote updates against all price alerts (strictly isolated during Replay)
  useEffect(() => {
    // [LAYOUT | spec §2] Paylaşılan motorda tick değerlendirmesini sahip (ChartLayoutGrid) bir kez yapar.
    if (sharedAlertEngine) return;
    return subscribeQuoteUpdates((updates) => {
      if (replayLiveGateRef.current || alertEngine.isReplayActive()) return;
      for (const q of updates) {
        alertEngine.evaluateTick(q.symbol, q.price, q.timestamp || Date.now());
      }
    });
  }, [alertEngine, sharedAlertEngine]);

  // Clear zoom history stack on timeframe change
  useEffect(() => {
    zoomHistoryStackRef.current = [];
    setCanZoomOut(false);
  }, [timeframe]);

  // Persist drawings for current symbol
  useEffect(() => {
    // [LAYOUT | spec §2] Sembol değişiminde bu efekt, yükleme efektiyle aynı commit'te ESKİ sembolün çizim
    // dizisiyle (state henüz güncellenmemiş) çalışıp onu yeni sembolün anahtarına yazıyordu (bir sonraki render
    // düzeltiyordu). Çoklu bölmede aynı sembolü gösteren bölme bu ara yazımı okuyabileceği için atlanır:
    // yükleme efekti drawingsRef'i zaten yeni diziye çekmiştir.
    if (drawings !== drawingsRef.current) return;
    saveDrawingsForSymbol(symbol, drawings, externalFeedRef.current?.key);
    const bus = layoutSyncRef.current?.bus;
    if (bus && drawings !== drawingsSyncBaselineRef.current) {
      drawingsSyncBaselineRef.current = drawings;
      bus.publish({ type: 'drawings', source: paneIdRef.current, symbol });
    }
  }, [symbol, drawings]);

  // 1-second imperative clock & candle close countdown ticker (zero React re-renders)
  useEffect(() => {
    syncClockAndCountdown();
    const timer = window.setInterval(syncClockAndCountdown, 1000);
    return () => window.clearInterval(timer);
  }, [syncClockAndCountdown]);

  // Re-sync clock/countdown text immediately when timezone/symbol/timeframe/quote metadata changes
  useEffect(() => {
    syncClockAndCountdown();
  }, [symbol, timeframe, timezone, quote?.delayed, quote?.marketStatus, syncClockAndCountdown]);

  // Trigger overlay redraw when React-managed drawing state changes
  useEffect(() => {
    scheduleOverlayRedraw();
  }, [
    drawings,
    selectedDrawingId,
    drawingsHidden,
    theme,
    timeframe,
    inlineEditor,
    scheduleOverlayRedraw,
  ]);

  // Mount lightweight-charts v5 instance + 3 ISeriesPrimitives once
  useEffect(() => {
    const host = chartHostRef.current;
    if (!host) return;

    const initialSettings = activeSettingsRef.current;
    const initialTheme = themeRef.current;
    const initialColors = resolveChartColors(initialSettings, initialTheme);

    const chart = createChart(
      host,
      buildChartOptionsFromSettings(
        initialSettings,
        initialTheme,
        activeToolRef.current !== 'cursor',
        getEffectiveMagnetMode(magnetModeRef.current, invertMagnetRef.current) !== 'off'
      )
    );
    const series = chart.addSeries(
      CandlestickSeries,
      buildCandlestickOptionsFromSettings(
        initialSettings,
        initialTheme,
        symbolRef.current
      )
    );

    chartRef.current = chart;
    seriesRef.current = series;
    // [W1-C | grafik türü] İlk setData'dan önce bağlanır (seri yöntemleri sarılır, çizgi modu geri yüklenir).
    const initialLineStyle = resolveLineStyle(initialSettings);
    chartTypeCtl.setLineStyle(initialLineStyle.color, initialLineStyle.width);
    chartTypeCtl.attach(chart, series);

    const viewportSync = new ViewportSyncPrimitive(() => {
      redrawOverlayNow();
      syncInlineTextEditorPosition();
    });
    const backDrawingsPrimitive = new DrawingsBackPrimitive(() => {
      const geom = getGeometryContext();
      if (!geom) return null;
      const editingId =
        inlineEditorRef.current?.mode === 'edit'
          ? inlineEditorRef.current.drawing.id
          : null;
      return {
        geom,
        drawings: drawingsRef.current,
        selectedId: selectedIdRef.current,
        hoveredId: hoveredIdRef.current,
        editingDrawingId: editingId,
        drawingsVisible: !hiddenRef.current,
        useLogScale: isLogScaleRef.current,
        timeframe: timeframeRef.current,
      };
    });
    const sessionHighlight = new SessionHighlightPrimitive({
      symbol: symbolRef.current,
      timeframe: timeframeRef.current,
      showSessionBreaks: initialSettings.symbol.showSessionBreaks,
      highlightExtendedHours: initialSettings.symbol.highlightExtendedHours,
      ethShadeColor: initialColors.ethShade,
      sessionBreakColor: initialColors.sessionBreak,
    });
    const lockedCursor = new LockedCursorPrimitive({
      timezone: timezoneRef.current,
      timeframe: timeframeRef.current,
      lineColor: initialColors.crosshair,
      labelBgColor: initialColors.crosshairLabelBg,
      labelTextColor: '#ffffff',
    });
    const priceAlertsPrimitive = new PriceAlertsPrimitive({
      symbol: symbolRef.current,
      settings: initialSettings,
      onDeleteAlert: (alertId) => {
        const deleted = alertEngineRef.current.deleteAlert(alertId);
        if (deleted) {
          showToastRef.current('Fiyat alarmı silindi', 'success');
        }
      },
      // [SIM-MED-18 / SIM-NI-03 | sim-6 G4, H1] Kapsül/çizgi tıklaması düzenleme modalını açar (bağlıyken tüketilir).
      onSelectAlert: (alert) => openEditAlertRef.current(alert),
    });

    const firstPane = chart.panes()[0];
    const watermark = firstPane
      ? createTextWatermark(firstPane, {
          visible: initialSettings.canvas.watermarkVisible,
          horzAlign: 'center',
          vertAlign: 'center',
          lines: [
            {
              text:
                initialSettings.canvas.watermarkText ||
                `${symbolRef.current} · ${timeframeRef.current}`,
              color: initialColors.watermark,
              fontSize: initialSettings.canvas.watermarkFontSize,
            },
          ],
        })
      : null;

    viewportSyncPrimitiveRef.current = viewportSync;
    backDrawingsPrimitiveRef.current = backDrawingsPrimitive;
    sessionHighlightPrimitiveRef.current = sessionHighlight;
    lockedCursorPrimitiveRef.current = lockedCursor;
    priceAlertsPrimitiveRef.current = priceAlertsPrimitive;
    textWatermarkRef.current = watermark;

    series.attachPrimitive(sessionHighlight);
    // Extension layers: above the session highlight, below back drawings.
    for (const { layer } of chartLayersRef.current) {
      series.attachPrimitive(layer.primitive);
      layer.attach(series);
    }
    series.attachPrimitive(calendarMarkersRef.current.primitive); // [W1-E]
    calendarMarkersRef.current.attach(chart, series); // [W1-E]
    // [W1-D | göstergeler] Grafik katmanlarının üstünde, çizim primitive'lerinin altında.
    chartIndicatorsHostRef.current?.attach(chart, series);
    series.attachPrimitive(backDrawingsPrimitive);
    series.attachPrimitive(lockedCursor);
    series.attachPrimitive(priceAlertsPrimitive);
    series.attachPrimitive(viewportSync);
    priceAlertsPrimitive.setAlerts(
      alertEngineRef.current.getActiveAlertsForSymbol(symbolRef.current)
    );
    replayEngineRef.current.attachChart(chart, series);
    externalFeedRef.current?.onChartReady?.(chart, series);

    applyStatusLineSettingsToDom(initialSettings, initialTheme);

    // [FUTURE-TIME-LABEL | 2026-11-30] Veri olmayan bölgede (son mumun sağı / ilk mumun solu) LWC zaman
    // etiketini göstermiyor. TradingView gibi: mum aralığıyla zaman üretilir ve saat ekseninde gösterilir.
    let futureTimeLabel: HTMLDivElement | null = null;
    const hideFutureTimeLabel = () => {
      if (futureTimeLabel) futureTimeLabel.style.display = 'none';
    };
    const showFutureTimeLabel = (x: number) => {
      const bars = barsRef.current;
      if (bars.length === 0) return hideFutureTimeLabel();
      const ts = chart.timeScale();
      const logicalRaw = ts.coordinateToLogical(x as Coordinate);
      if (logicalRaw === null) return hideFutureTimeLabel();
      const logical = Math.round(logicalRaw);
      const last = bars.length - 1;
      const tfSec = TIMEFRAME_SECONDS[timeframeRef.current];
      let t: number;
      if (logical > last) t = bars[last].time + (logical - last) * tfSec;
      else if (logical < 0) t = bars[0].time + logical * tfSec;
      else return hideFutureTimeLabel();
      if (!futureTimeLabel) {
        futureTimeLabel = document.createElement('div');
        futureTimeLabel.style.cssText =
          'position:absolute;z-index:3;pointer-events:none;white-space:nowrap;transform:translateX(-50%);' +
          'padding:0 8px;border-radius:2px;color:#fff;box-sizing:border-box;';
        if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
        host.appendChild(futureTimeLabel);
      }
      const opts = chart.options();
      const tsH = ts.height();
      futureTimeLabel.textContent = formatCrosshairTime(
        t as UTCTimestamp,
        timezoneRef.current,
        timeframeRef.current
      );
      futureTimeLabel.style.background = opts.crosshair.vertLine.labelBackgroundColor;
      futureTimeLabel.style.font = `${opts.layout.fontSize}px ${opts.layout.fontFamily}`;
      futureTimeLabel.style.lineHeight = `${Math.max(18, Math.min(tsH - 4, opts.layout.fontSize + 10))}px`;
      futureTimeLabel.style.left = `${chart.priceScale('left').width() + x}px`;
      futureTimeLabel.style.top = `${host.clientHeight - tsH}px`;
      futureTimeLabel.style.display = 'block';
    };

    const onCrosshairMove = (param: MouseEventParams<Time>) => {
      // [LAYOUT | spec §2] Crosshair senkron yayını (yalnız imleç bu bölmedeyken; sentetik konumlar olay üretmez).
      layoutCrosshairPublishRef.current?.(param);
      if (param.point && !param.time) showFutureTimeLabel(param.point.x);
      else hideFutureTimeLabel();
      if (!param.point || !param.time) {
        if (hoveredBarRef.current !== null) {
          hoveredBarRef.current = null;
          updateOhlcDom(latestBarRef.current);
        }
        return;
      }
      const data = param.seriesData.get(series);
      if (data && 'open' in data && 'high' in data && 'low' in data && 'close' in data) {
        const nextBar: CandleBar = {
          time: typeof data.time === 'number' ? data.time : Number(param.time),
          open: data.open,
          high: data.high,
          low: data.low,
          close: data.close,
        };
        hoveredBarRef.current = nextBar;
        updateOhlcDom(nextBar);
      } else if (hoveredBarRef.current !== null) {
        hoveredBarRef.current = null;
        updateOhlcDom(latestBarRef.current);
      }
    };

    const loadMoreHistoryIfNeeded = () => {
      if (
        externalFeedRef.current ||
        replayEngineRef.current.isReplayActive() ||
        loadingMoreHistoryRef.current ||
        historyExhaustedRef.current ||
        barsRef.current.length < 150 ||
        historyLimitRef.current >= MAX_HISTORY_LIMIT ||
        // [SIM-HIGH-14 | sim-3 HIGH-5] Ağ hatasından sonra kısa bekleme: her kaydırma olayında başarısız isteği yeniden tetikleme.
        Date.now() < historyRetryAfterRef.current
      ) {
        return;
      }
      const range = chart.timeScale().getVisibleLogicalRange();
      if (!range || range.from > 25) return;

      const reqSeq = fetchSeqRef.current;
      const targetSymbol = symbolRef.current;
      const targetTimeframe = timeframeRef.current;
      const nextLimit = Math.min(
        MAX_HISTORY_LIMIT,
        Math.max(barsRef.current.length * 2, historyLimitRef.current * 2, 1500)
      );

      loadingMoreHistoryRef.current = true;
      fetchCandlesWithCache({
        symbol: targetSymbol,
        timeframe: targetTimeframe,
        limit: nextLimit,
        maxAgeMs: -1,
      })
        .then((res) => {
          if (
            reqSeq !== fetchSeqRef.current ||
            targetSymbol !== symbolRef.current ||
            targetTimeframe !== timeframeRef.current
          ) {
            return;
          }

          historyLimitRef.current = nextLimit;
          const fetched = normalizeBars(res.bars);
          const currentBars = barsRef.current;
          const oldFirstTime = currentBars[0]?.time;

          // Merge fetched history with any newer live tail bars already on chart
          const mergedMap = new Map<number, CandleBar>();
          for (const b of fetched) mergedMap.set(b.time, b);
          for (const b of currentBars) {
            if (!mergedMap.has(b.time) || b.time >= (fetched[fetched.length - 1]?.time ?? 0)) {
              mergedMap.set(b.time, b);
            }
          }
          const merged = Array.from(mergedMap.values()).sort((a, b) => a.time - b.time);

          let addedLeft = 0;
          if (oldFirstTime !== undefined) {
            for (const b of merged) {
              if (b.time < oldFirstTime) addedLeft += 1;
              else break;
            }
          }

          if (addedLeft === 0 || nextLimit >= MAX_HISTORY_LIMIT) {
            historyExhaustedRef.current = true;
          }

          if (addedLeft > 0) {
            const prevRange = chart.timeScale().getVisibleLogicalRange();
            barsRef.current = merged;
            series.setData(
              buildCandlestickData(merged, activeSettingsRef.current, themeRef.current)
            );
            sessionHighlightPrimitiveRef.current?.setBars(merged);
            lockedCursorPrimitiveRef.current?.setBars(merged);
            if (prevRange) {
              chart.timeScale().setVisibleLogicalRange({
                from: prevRange.from + addedLeft,
                to: prevRange.to + addedLeft,
              });
            }
            const newest = merged[merged.length - 1];
            latestBarRef.current = newest;
            redrawOverlayNow();
            syncInlineTextEditorPosition();
          }
        })
        .catch(() => {
          // Keep existing bars intact if left-edge history load fails
          // [SIM-HIGH-14 | sim-3 HIGH-5] candleCache artık maxAgeMs<0 iken ağ hatasını fırlatıyor (bayat önbellek
          // başarı gibi dönmüyor). Burada historyLimitRef ARTIRILMAZ ve historyExhausted işaretlenmez; yalnızca
          // aynı istek bağlamındaysak kısa bir yeniden deneme beklemesi konur.
          if (reqSeq === fetchSeqRef.current) {
            historyRetryAfterRef.current = Date.now() + HISTORY_RETRY_COOLDOWN_MS;
          }
        })
        .finally(() => {
          // [SIM-HIGH-26 | sim-10 RACE-02] Yalnızca hâlâ güncel istek bağlamındaysak kilidi aç; sembol/TF değişimi
          // sonrası biten eski istek, yeni bağlamda başlamış geçmiş isteğinin kilidini bozup çift istek açtırmasın.
          if (reqSeq === fetchSeqRef.current) {
            loadingMoreHistoryRef.current = false;
          }
        });
    };

    const onVisibleChange = () => {
      scheduleOverlayRedraw();
      loadMoreHistoryIfNeeded();
    };

    const onSizeChange = () => {
      scheduleOverlayRedraw();
    };

    // [LAYOUT | spec §2] Tarih aralığı senkron yayını (programatik geri yayın bastırılır; bkz. layoutRangePublishRef).
    const onVisibleTimeRangeChange = () => {
      layoutRangePublishRef.current?.();
    };

    chart.subscribeCrosshairMove(onCrosshairMove);
    chart.timeScale().subscribeVisibleLogicalRangeChange(onVisibleChange);
    chart.timeScale().subscribeVisibleTimeRangeChange(onVisibleTimeRangeChange);
    chart.timeScale().subscribeSizeChange(onSizeChange);

    const resizeObserver = new ResizeObserver(() => {
      scheduleOverlayRedraw();
    });
    resizeObserver.observe(host);

    return () => {
      resizeObserver.disconnect();
      chart.unsubscribeCrosshairMove(onCrosshairMove);
      futureTimeLabel?.remove();
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(onVisibleChange);
      chart.timeScale().unsubscribeVisibleTimeRangeChange(onVisibleTimeRangeChange);
      if (rangePublishRafRef.current !== null) {
        window.cancelAnimationFrame(rangePublishRafRef.current);
        rangePublishRafRef.current = null;
      }
      chart.timeScale().unsubscribeSizeChange(onSizeChange);
      if (rafRedrawRef.current !== null) {
        window.cancelAnimationFrame(rafRedrawRef.current);
        rafRedrawRef.current = null;
      }
      if (liveBarRafRef.current !== null) {
        window.cancelAnimationFrame(liveBarRafRef.current);
        liveBarRafRef.current = null;
      }
      if (settingsPreviewRafRef.current !== null) {
        window.cancelAnimationFrame(settingsPreviewRafRef.current);
        settingsPreviewRafRef.current = null;
      }
      if (dataRebuildTimerRef.current !== null) {
        window.clearTimeout(dataRebuildTimerRef.current);
        dataRebuildTimerRef.current = null;
      }
      replayEngineRef.current.attachChart(null, null);
      series.detachPrimitive(viewportSync);
      series.detachPrimitive(priceAlertsPrimitive);
      series.detachPrimitive(lockedCursor);
      series.detachPrimitive(backDrawingsPrimitive);
      for (const { layer } of chartLayersRef.current) {
        layer.detach();
        series.detachPrimitive(layer.primitive);
      }
      calendarMarkersRef.current.detach(); // [W1-E]
      series.detachPrimitive(calendarMarkersRef.current.primitive); // [W1-E]
      // [W1-D | göstergeler] Primitive'ler + Seasonal alt pane serisi chart.remove()'dan önce bırakılır.
      chartIndicatorsHostRef.current?.detach();
      series.detachPrimitive(sessionHighlight);
      watermark?.detach();
      viewportSyncPrimitiveRef.current = null;
      backDrawingsPrimitiveRef.current = null;
      sessionHighlightPrimitiveRef.current = null;
      lockedCursorPrimitiveRef.current = null;
      priceAlertsPrimitiveRef.current = null;
      textWatermarkRef.current = null;
      chartTypeCtl.detach(); // [W1-C | grafik türü]
      chart.remove();
      chartRef.current = null;
      seriesRef.current = null;
    };
  }, [
    applyStatusLineSettingsToDom,
    redrawOverlayNow,
    scheduleOverlayRedraw,
    syncInlineTextEditorPosition,
    updateOhlcDom,
  ]);

  // Apply committed settings, theme, symbol, and timeframe options
  useEffect(() => {
    const targetSettings = settingsModalOpenRef.current
      ? activeSettingsRef.current
      : committedSettings;
    activeSettingsRef.current = targetSettings;
    const nextLog = targetSettings.scalesAndLines.priceScaleMode === 'logarithmic';
    if (isLogScaleRef.current !== nextLog) {
      isLogScaleRef.current = nextLog;
      setIsLogScale(nextLog);
    }
    applySettingsToChartNow(targetSettings, theme);
    rebuildSeriesDataIfNeeded(targetSettings, theme);
  }, [
    committedSettings,
    theme,
    symbol,
    timeframe,
    applySettingsToChartNow,
    rebuildSeriesDataIfNeeded,
  ]);

  // Apply only crosshair/magnet mode options on tool or magnet change (preserves zoom/price range)
  useEffect(() => {
    applyCrosshairOptions();
  }, [activeTool, magnetMode, applyCrosshairOptions]);

  // Apply IANA timezone formatters & intraday time visibility
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;

    chart.applyOptions({
      localization: {
        timeFormatter: (time: Time) =>
          formatCrosshairTime(time, timezone, timeframe),
      },
      timeScale: {
        timeVisible: isIntradayTimeframe(timeframe),
        secondsVisible: activeSettingsRef.current.scalesAndLines.secondsVisible,
        tickMarkFormatter: (time: Time, tickMarkType: TickMarkType) =>
          formatTickMark(time, tickMarkType, timezone),
      },
    });
    lockedCursorPrimitiveRef.current?.applyOptions({
      timezone,
      timeframe,
    });
    scheduleOverlayRedraw();
  }, [timezone, timeframe, scheduleOverlayRedraw]);

  // Cache-first historical candle loading on symbol / timeframe change (zero blank flash)
  useEffect(() => {
    const series = seriesRef.current;
    const chart = chartRef.current;
    if (!series || !chart) return;

    const reqId = ++fetchSeqRef.current;
    hoveredBarRef.current = null;
    lastPriceLineUpRef.current = null;
    historyLimitRef.current = DEFAULT_HISTORY_LIMIT;
    loadingMoreHistoryRef.current = false;
    historyExhaustedRef.current = false;
    // [SIM-HIGH-14 | sim-3 HIGH-5] Yeni sembol/TF bağlamında önceki geçmiş hatasının beklemesi taşınmasın.
    historyRetryAfterRef.current = 0;
    let didInitialViewport = false;
    // [SIM-CRIT-03 | sim-5 #1] Replay dalında son uygulanan bar setinin imzası: aynı veri ikinci kez
    // gelirse (sync hit -> IDB -> network) gereksiz switchTimeframe çağrısı yapılmaz.
    let lastReplayApplied: { len: number; time: number; close: number; high: number; low: number } | null =
      null;

    const applyBarsToChart = (rawBars: readonly CandleBar[], isFreshNetwork: boolean) => {
      const normalized = normalizeBars(rawBars);
      const engine = replayEngineRef.current;
      if (engine.isReplayActive() && engine.getSnapshot().symbol === symbol) {
        // [SIM-CRIT-03 | sim-5 #1] Replay aktifken aynı sembolde TF değişimi YALNIZCA
        // switchTimeframe ile yapılır (setSeriesData(sameSymbol, otherTf) çağrılmaz). didInitialViewport'u
        // burada işaretleyerek onCacheHit'in ikinci kez switchTimeframe tetiklemesini önle; aynı imzalı bar seti
        // tekrar gelirse çağrıyı atla.
        const tip = normalized[normalized.length - 1];
        const sig = tip
          ? { len: normalized.length, time: tip.time, close: tip.close, high: tip.high, low: tip.low }
          : null;
        const sameReplayTip =
          sig !== null &&
          lastReplayApplied !== null &&
          lastReplayApplied.len === sig.len &&
          lastReplayApplied.time === sig.time &&
          lastReplayApplied.close === sig.close &&
          lastReplayApplied.high === sig.high &&
          lastReplayApplied.low === sig.low;
        if (!sameReplayTip) {
          void engine.switchTimeframe(timeframe, normalized);
          lastReplayApplied = sig;
        }
        if (normalized.length > 0) {
          didInitialViewport = true;
        }
        if (isFreshNetwork || normalized.length > 0) {
          setLoading(false);
          setErrorMsg(null);
        }
        return;
      }

      const prevBars = barsRef.current;
      const sameTip =
        didInitialViewport &&
        prevBars.length === normalized.length &&
        normalized.length > 0 &&
        prevBars[prevBars.length - 1]?.time === normalized[normalized.length - 1]?.time &&
        prevBars[prevBars.length - 1]?.close === normalized[normalized.length - 1]?.close &&
        prevBars[prevBars.length - 1]?.high === normalized[normalized.length - 1]?.high &&
        prevBars[prevBars.length - 1]?.low === normalized[normalized.length - 1]?.low;

      if (!sameTip || !didInitialViewport) {
        barsRef.current = normalized;
        series.setData(
          buildCandlestickData(normalized, activeSettingsRef.current, themeRef.current)
        );
        sessionHighlightPrimitiveRef.current?.setBars(normalized);
        lockedCursorPrimitiveRef.current?.setBars(normalized);
      }

      engine.setSeriesData(symbol, timeframe, normalized);

      const last = normalized[normalized.length - 1];
      latestBarRef.current = last;
      setHasBars(normalized.length > 0);
      updateOhlcDom(hoveredBarRef.current ?? last);

      if (last) {
        const isUp = last.close >= last.open;
        if (lastPriceLineUpRef.current !== isUp) {
          lastPriceLineUpRef.current = isUp;
          const c = resolveChartColors(activeSettingsRef.current, themeRef.current);
          series.applyOptions({
            priceLineColor: isUp ? c.priceLineUp : c.priceLineDown,
          });
        }
      }

      if (!didInitialViewport && normalized.length > 0) {
        didInitialViewport = true;
        const rightMargin = activeSettingsRef.current.canvas.rightMarginBars;
        if (normalized.length > 120) {
          chart.timeScale().setVisibleLogicalRange({
            from: normalized.length - 120,
            to: normalized.length + rightMargin,
          });
        } else {
          chart.timeScale().fitContent();
        }
        chart.priceScale('right').setAutoScale(activeSettingsRef.current.scalesAndLines.autoScale);
      }

      if (isFreshNetwork || normalized.length > 0) {
        setLoading(false);
        setErrorMsg(null);
      }

      syncClockAndCountdown();
      redrawOverlayNow();
      syncInlineTextEditorPosition();
    };

    // [BACKTEST | 2026-11-29] Dış kaynak: önbellek/MT5 akışı yerine verilen mumlar.
    const feed = externalFeedRef.current;
    if (feed) {
      barsRef.current = [];
      latestBarRef.current = undefined;
      historyExhaustedRef.current = true;
      setLoading(true);
      setErrorMsg(null);
      feed
        .load(symbol, timeframe)
        .then((bars) => {
          if (reqId !== fetchSeqRef.current) return;
          applyBarsToChart(bars, true);
        })
        .catch((err: unknown) => {
          if (reqId !== fetchSeqRef.current) return;
          setLoading(false);
          setErrorMsg(err instanceof Error ? err.message : 'Mumlar yüklenemedi');
        });
      return;
    }

    // 1. Instant synchronous RAM TypedArray cache hit (zero blank flash)
    const syncHit = getCachedCandlesSync(symbol, timeframe);
    const isSameSymbolReplay =
      replayEngineRef.current.isReplayActive() &&
      replayEngineRef.current.getSnapshot().symbol === symbol;
    if (syncHit && syncHit.bars.length > 0) {
      applyBarsToChart(syncHit.bars, false);
    } else if (isSameSymbolReplay) {
      void replayEngineRef.current.switchTimeframe(timeframe);
    } else {
      barsRef.current = [];
      latestBarRef.current = undefined;
      sessionHighlightPrimitiveRef.current?.setBars([]);
      lockedCursorPrimitiveRef.current?.setBars([]);
      replayEngineRef.current.setSeriesData(symbol, timeframe, []);
      setHasBars(false);
      updateOhlcDom(null);
      setLoading(true);
      setErrorMsg(null);
    }

    // 2. IndexedDB cache hit + background network revalidation
    fetchCandlesWithCache({
      symbol,
      timeframe,
      onCacheHit: (cached) => {
        if (reqId !== fetchSeqRef.current) return;
        if (!didInitialViewport && cached.bars.length > 0) {
          applyBarsToChart(cached.bars, false);
        }
      },
    })
      .then((res) => {
        if (reqId !== fetchSeqRef.current) return;
        autoRetryRef.current.n = 0;
        applyBarsToChart(res.bars, true);
      })
      .catch((err: unknown) => {
        if (reqId !== fetchSeqRef.current) return;
        // [UNABLE | 2026-11-28] Geçici hatalarda (MT5 açılıyor / geçmiş iniyor) hata kutusunu hemen gösterme:
        // 3 kez artan aralıkla (1,5 / 3 / 4,5 sn) kendiliğinden yeniden dene, yükleniyor göstergesi kalsın.
        const retryKey = `${symbol}:${timeframe}`;
        const ar = autoRetryRef.current;
        if (ar.key !== retryKey) {
          ar.key = retryKey;
          ar.n = 0;
        }
        if (barsRef.current.length === 0 && ar.n < 3) {
          ar.n += 1;
          if (autoRetryTimerRef.current !== null) window.clearTimeout(autoRetryTimerRef.current);
          autoRetryTimerRef.current = window.setTimeout(() => {
            autoRetryTimerRef.current = null;
            if (reqId === fetchSeqRef.current) setReloadToken((n) => n + 1);
          }, 1500 * ar.n);
          return;
        }
        setLoading(false);
        if (barsRef.current.length === 0) {
          setErrorMsg(
            err instanceof Error ? err.message : 'Unable to load chart candles'
          );
        }
      });
  }, [
    symbol,
    timeframe,
    reloadToken,
    redrawOverlayNow,
    syncClockAndCountdown,
    syncInlineTextEditorPosition,
    updateOhlcDom,
  ]);

  // Subscribe to live bar updates via shared singleton marketStore (rAF-coalesced)
  useEffect(() => {
    const flushLiveBars = () => {
      liveBarRafRef.current = null;
      const series = seriesRef.current;
      const pending = pendingLiveBarsRef.current;
      if (!series || pending.size === 0) {
        pending.clear();
        return;
      }

      if (replayLiveGateRef.current) {
        for (const incoming of pending.values()) {
          replayEngineRef.current.enqueueLiveBar(
            symbolRef.current,
            timeframeRef.current,
            incoming
          );
        }
        pending.clear();
        return;
      }

      const batch = Array.from(pending.values()).sort((a, b) => a.time - b.time);
      pending.clear();

      const bars = barsRef.current;
      const s = activeSettingsRef.current;
      const t = themeRef.current;
      const colorByPrev = s.symbol.colorBasedOnPreviousClose;
      const bodyVisible = s.symbol.bodyVisible;
      const colors = colorByPrev ? resolveChartColors(s, t) : null;

      const toSeriesPoint = (bar: CandleBar, idx: number): CandlestickData<UTCTimestamp> => {
        if (!colorByPrev || !colors) {
          return bar as CandlestickData<UTCTimestamp>;
        }
        const refClose = idx > 0 ? bars[idx - 1].close : bar.open;
        const isUp = bar.close >= refClose;
        return {
          time: bar.time as UTCTimestamp,
          open: bar.open,
          high: bar.high,
          low: bar.low,
          close: bar.close,
          color: bodyVisible ? (isUp ? colors.upBody : colors.downBody) : 'transparent',
          borderColor: isUp ? colors.upBorder : colors.downBorder,
          wickColor: isUp ? colors.upWick : colors.downWick,
        };
      };

      for (const incoming of batch) {
        const last = bars[bars.length - 1];
        if (!last || incoming.time > last.time) {
          bars.push(incoming);
          series.update(toSeriesPoint(incoming, bars.length - 1));
        } else if (incoming.time === last.time) {
          const idx = bars.length - 1;
          bars[idx] = incoming;
          series.update(toSeriesPoint(incoming, idx));
        } else {
          const idx = bars.findIndex((b) => b.time === incoming.time);
          if (idx >= 0) {
            bars[idx] = incoming;
            series.update(toSeriesPoint(incoming, idx), true);
            if (colorByPrev && idx + 1 < bars.length) {
              series.update(toSeriesPoint(bars[idx + 1], idx + 1), true);
            }
          }
        }
        if (!externalFeedRef.current) appendOrUpdateCachedBar(symbolRef.current, timeframeRef.current, incoming);
      }

      sessionHighlightPrimitiveRef.current?.setBars(bars);
      lockedCursorPrimitiveRef.current?.setBars(bars);

      const newest = bars[bars.length - 1];
      latestBarRef.current = newest;
      if (!hasBarsRef.current && bars.length > 0) {
        setHasBars(true);
      }

      if (newest) {
        const isUp = newest.close >= newest.open;
        if (lastPriceLineUpRef.current !== isUp) {
          lastPriceLineUpRef.current = isUp;
          const c = resolveChartColors(s, t);
          series.applyOptions({
            priceLineColor: isUp ? c.priceLineUp : c.priceLineDown,
          });
        }
      }

      if (!hoveredBarRef.current) {
        updateOhlcDom(newest);
      }
      syncClockAndCountdown();
      redrawOverlayNow();
      syncInlineTextEditorPosition();
    };

    const subscribeFn = externalFeedRef.current ? externalFeedRef.current.subscribe : subscribeBarUpdates;
    const unsubscribe = subscribeFn(symbol, timeframe, (incoming) => {
      if (
        !Number.isFinite(incoming.time) ||
        !Number.isFinite(incoming.open) ||
        !Number.isFinite(incoming.high) ||
        !Number.isFinite(incoming.low) ||
        !Number.isFinite(incoming.close)
      ) {
        return;
      }

      if (replayLiveGateRef.current) {
        replayEngineRef.current.enqueueLiveBar(
          symbolRef.current,
          timeframeRef.current,
          incoming
        );
        return;
      }

      // [SIM-EK-02 | sim-6 Ek Not] rAF flushLiveBars öncesinde barsRef henüz yeni barı içermeyebilir;
      // sabit `length - 2` okuması 2 bar geriden prevClose verebiliyordu. incoming.time'dan önceki EN YENİ barı
      // (önce henüz flush edilmemiş pending tampon, sonra barsRef) zamana göre bul.
      let prevClose: number | undefined;
      let prevTime = -Infinity;
      for (const pb of pendingLiveBarsRef.current.values()) {
        if (pb.time < incoming.time && pb.time > prevTime) {
          prevTime = pb.time;
          prevClose = pb.close;
        }
      }
      const committedBars = barsRef.current;
      for (let i = committedBars.length - 1; i >= 0; i--) {
        const b = committedBars[i];
        if (b.time < incoming.time) {
          if (b.time > prevTime) {
            prevTime = b.time;
            prevClose = b.close;
          }
          break;
        }
      }
      alertEngineRef.current.evaluateBar(
        symbolRef.current,
        incoming,
        prevClose,
        Date.now(),
        false
      );

      const pending = pendingLiveBarsRef.current;
      const existing = pending.get(incoming.time);
      if (existing) {
        pending.set(incoming.time, {
          time: incoming.time,
          open: existing.open,
          high: Math.max(existing.high, incoming.high),
          low: Math.min(existing.low, incoming.low),
          close: incoming.close,
          volume: incoming.volume ?? existing.volume,
        });
      } else {
        pending.set(incoming.time, incoming);
      }

      if (liveBarRafRef.current === null) {
        liveBarRafRef.current = window.requestAnimationFrame(flushLiveBars);
      }
    });

    return () => {
      unsubscribe();
      pendingLiveBarsRef.current.clear();
      if (liveBarRafRef.current !== null) {
        window.cancelAnimationFrame(liveBarRafRef.current);
        liveBarRafRef.current = null;
      }
    };
  }, [
    symbol,
    timeframe,
    redrawOverlayNow,
    syncClockAndCountdown,
    syncInlineTextEditorPosition,
    updateOhlcDom,
  ]);

  const handleResetView = useCallback(() => {
    const chart = chartRef.current;
    if (!chart) return;
    zoomHistoryStackRef.current = [];
    setCanZoomOut(false);
    chart.timeScale().applyOptions({
      barSpacing: 8,
      rightOffset: activeSettingsRef.current.canvas.rightMarginBars,
    });
    chart.timeScale().resetTimeScale();
    chart.priceScale('right').setAutoScale(true);
    scheduleOverlayRedraw();
  }, [scheduleOverlayRedraw]);

  const handleResetViewRef = useRef(handleResetView);
  handleResetViewRef.current = handleResetView;
  // [TV-NAV | kullanıcı geri bildirimi 2026-11-27] Fiyat eksenine art arda iki sağ tık zamanlaması.
  const lastPriceAxisRightClickRef = useRef(0);

  // [TV-NAV | kullanıcı geri bildirimi 2026-11-27] Alt gezinme butonları: TradingView gibi sağ kenar
  // sabit kalarak yakınlaş/uzaklaş (barSpacing), sola/sağa kaydırma görünür barların ~%10'u kadar.
  const handleNavZoom = useCallback(
    (direction: 1 | -1) => {
      const chart = chartRef.current;
      if (!chart) return;
      const ts = chart.timeScale();
      const current = ts.options().barSpacing;
      const next = direction > 0 ? current * 1.25 : current / 1.25;
      ts.applyOptions({ barSpacing: Math.max(0.5, Math.min(60, next)) });
      scheduleOverlayRedraw();
    },
    [scheduleOverlayRedraw]
  );

  const handleNavScroll = useCallback(
    (direction: 1 | -1) => {
      const chart = chartRef.current;
      if (!chart) return;
      const ts = chart.timeScale();
      const range = ts.getVisibleLogicalRange();
      const visibleBars = range ? Math.max(1, range.to - range.from) : 50;
      const step = Math.max(1, Math.round(visibleBars * 0.1));
      // direction -1 = sola (geçmiş), +1 = sağa (yakın zaman)
      ts.scrollToPosition(ts.scrollPosition() + direction * step, true);
      scheduleOverlayRedraw();
    },
    [scheduleOverlayRedraw]
  );

  const handleZoomOut = useCallback(() => {
    const chart = chartRef.current;
    const entry = zoomHistoryStackRef.current.pop();
    setCanZoomOut(zoomHistoryStackRef.current.length > 0);
    if (!chart || !entry) return;

    chart.timeScale().setVisibleLogicalRange(entry.logicalRange);
    const rightScale = chart.priceScale('right');
    if (entry.wasAutoScale || !entry.priceRange) {
      rightScale.setAutoScale(true);
    } else {
      rightScale.setAutoScale(false);
      rightScale.setVisibleRange(entry.priceRange);
    }
    scheduleOverlayRedraw();
  }, [scheduleOverlayRedraw]);

  const handleToggleLogScale = useCallback(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const currentMode = activeSettingsRef.current.scalesAndLines.priceScaleMode;
    if (currentMode !== 'logarithmic') {
      prevNonLogModeRef.current = currentMode;
    }
    const nextMode =
      currentMode === 'logarithmic' ? prevNonLogModeRef.current : 'logarithmic';
    const nextLog = nextMode === 'logarithmic';
    isLogScaleRef.current = nextLog;
    setIsLogScale(nextLog);

    const nextSettings: ChartSettingsV1 = {
      ...activeSettingsRef.current,
      scalesAndLines: {
        ...activeSettingsRef.current.scalesAndLines,
        priceScaleMode: nextMode,
      },
    };
    activeSettingsRef.current = nextSettings;
    setCommittedSettings(nextSettings);
    saveChartSettings(nextSettings);

    chart.priceScale('right').applyOptions({
      mode: toLightweightPriceScaleMode(nextMode),
    });
    scheduleOverlayRedraw();
  }, [scheduleOverlayRedraw]);

  const handleUndo = useCallback(() => {
    if (lockedRef.current || undoStackRef.current.length === 0) return;
    // [SIM-MED-31 | sim-10 UNDO-02] Çizimler gizliyken geri alma görünmeyen çizimleri sessizce silip/geri
    // yüklüyordu; gizliyken engelle ve kullanıcıyı bilgilendir.
    if (hiddenRef.current) {
      showToastRef.current('Çizimler gizli; geri almak için önce çizimleri gösterin', 'error');
      return;
    }
    const prevSnapshot = undoStackRef.current.pop();
    if (!prevSnapshot) return;
    redoStackRef.current.push([...drawingsRef.current]);
    drawingsRef.current = prevSnapshot;
    setDrawings(prevSnapshot);
    if (
      selectedIdRef.current &&
      !prevSnapshot.some((d) => d.id === selectedIdRef.current)
    ) {
      setSelectedDrawingId(null);
    }
    multiAnchorRef.current = null;
    previewRef.current = null;
    syncHistoryFlags();
  }, [syncHistoryFlags]);

  const handleRedo = useCallback(() => {
    if (lockedRef.current || redoStackRef.current.length === 0) return;
    // [SIM-MED-31 | sim-10 UNDO-02] Gizliyken yineleme de sessiz mutasyon yapmasın.
    if (hiddenRef.current) {
      showToastRef.current('Çizimler gizli; yinelemek için önce çizimleri gösterin', 'error');
      return;
    }
    const nextSnapshot = redoStackRef.current.pop();
    if (!nextSnapshot) return;
    undoStackRef.current.push([...drawingsRef.current]);
    drawingsRef.current = nextSnapshot;
    setDrawings(nextSnapshot);
    if (
      selectedIdRef.current &&
      !nextSnapshot.some((d) => d.id === selectedIdRef.current)
    ) {
      setSelectedDrawingId(null);
    }
    multiAnchorRef.current = null;
    previewRef.current = null;
    syncHistoryFlags();
  }, [syncHistoryFlags]);

  const handleRemoveDrawingById = useCallback(
    (drawingId: string) => {
      if (lockedRef.current) {
        showToast('Çizimler kilitli; kaldırmak için kilidi açın', 'error');
        return;
      }
      const target = drawingsRef.current.find((d) => d.id === drawingId);
      if (!target) return;
      if (target.locked) {
        showToast('Bu çizim kilitli; önce kilidini açın', 'error');
        return;
      }
      const next = drawingsRef.current.filter((d) => d.id !== drawingId);
      commitDrawings(next);
      if (selectedIdRef.current === drawingId) {
        setSelectedDrawingId(null);
      }
      if (propertiesPopover?.drawingId === drawingId) {
        setPropertiesPopover(null);
      }
      showToast('Çizim kaldırıldı', 'success');
    },
    [commitDrawings, propertiesPopover?.drawingId, showToast]
  );

  const handleRemoveAllDrawings = useCallback(() => {
    if (lockedRef.current) {
      showToast('Çizimler kilitli; kaldırmak için kilidi açın', 'error');
      return;
    }
    const current = drawingsRef.current;
    if (current.length === 0) return;

    const lockedOnly = current.filter((d) => Boolean(d.locked));
    const removedCount = current.length - lockedOnly.length;
    if (removedCount === 0) {
      showToast('Tüm çizimler kilitli; kaldırmak için kilitlerini açın', 'error');
      return;
    }

    commitDrawings(lockedOnly);
    if (
      selectedIdRef.current &&
      !lockedOnly.some((d) => d.id === selectedIdRef.current)
    ) {
      setSelectedDrawingId(null);
    }
    multiAnchorRef.current = null;
    previewRef.current = null;
    setPropertiesPopover(null);

    showToast(
      lockedOnly.length > 0
        ? `${removedCount} çizim kaldırıldı (${lockedOnly.length} kilitli korundu)`
        : `${removedCount} çizim kaldırıldı`,
      'success'
    );
  }, [commitDrawings, showToast]);

  const handleCopyDrawingById = useCallback(
    async (drawingId: string) => {
      const target = drawingsRef.current.find((d) => d.id === drawingId);
      if (!target) return;
      const ok = await copyDrawingsToClipboard(target, {
        symbol: symbolRef.current,
        timeframe: timeframeRef.current,
      });
      if (ok) {
        resetPasteSequence();
        showToast('Çizim panoya kopyalandı', 'success');
      } else {
        showToast('Çizim kopyalanamadı', 'error');
      }
    },
    [showToast]
  );

  const handleCloneDrawingById = useCallback(
    (drawingId: string) => {
      const target = drawingsRef.current.find((d) => d.id === drawingId);
      const geom = getGeometryContext();
      const chart = chartRef.current;
      if (!target || !geom || !chart) return;

      const pRange = chart.priceScale('right').getVisibleRange();
      const visiblePriceSpan = pRange ? Math.abs(pRange.to - pRange.from) : undefined;
      const cloned = materializePastedDrawings(
        {
          schema: 'tv-drawing-clipboard-v1',
          copiedAt: Date.now(),
          sourceSymbol: symbolRef.current,
          sourceTimeframe: timeframeRef.current,
          drawings: [target],
        },
        {
          targetSymbol: symbolRef.current,
          targetTimeframe: timeframeRef.current,
          targetBars: barsRef.current,
          visiblePriceSpan,
          paneHeight: geom.paneHeight,
          isLogScale: isLogScaleRef.current,
          pasteSeq: 1,
        }
      );
      if (cloned.length > 0) {
        commitDrawings([...drawingsRef.current, ...cloned]);
        setSelectedDrawingId(cloned[0].id);
        showToast('Çizim klonlandı', 'success');
      }
    },
    [commitDrawings, getGeometryContext, showToast]
  );

  const handleToggleLockDrawingById = useCallback(
    (drawingId: string) => {
      const target = drawingsRef.current.find((d) => d.id === drawingId);
      if (!target) return;
      const nextLocked = !target.locked;
      const next = drawingsRef.current.map((d) =>
        d.id === drawingId
          ? { ...d, locked: nextLocked, updatedAt: Date.now() }
          : d
      );
      commitDrawings(next);
      showToast(
        nextLocked ? 'Çizim kilitlendi' : 'Çizimin kilidi açıldı',
        'success'
      );
    },
    [commitDrawings, showToast]
  );

  const handleVisualOrder = useCallback(
    (action: VisualOrderAction) => {
      const drawingId = contextMenu.payload?.drawingId;
      if (!drawingId) return;
      if (lockedRef.current) {
        showToast('Çizimler kilitli', 'error');
        return;
      }
      const target = drawingsRef.current.find((d) => d.id === drawingId);
      if (!target) return;
      if (target.locked) {
        showToast('Bu çizim kilitli; önce kilidi açın', 'error');
        return;
      }
      const next = applyVisualOrder(drawingsRef.current, [drawingId], action);
      if (next === drawingsRef.current) return;
      // [STACK-PREF | 2026-11-30] Geriye atılan aracın yeni çizimleri de altta başlar; öne getirmek tercihi siler.
      setDrawingStackPref(
        target.type,
        action === 'send_to_back' || action === 'send_backward'
      );
      commitDrawings(next);
      saveDrawingsForSymbol(symbolRef.current, next, externalFeedRef.current?.key);
      backDrawingsPrimitiveRef.current?.requestUpdate();
      scheduleOverlayRedraw();
    },
    [commitDrawings, contextMenu.payload?.drawingId, scheduleOverlayRedraw, showToast]
  );

  const handleDrawingLiveUpdate = useCallback(
    (updated: ChartDrawing) => {
      // [SIM-HIGH-27 | sim-10 UNDO-03] Global kilit açıkken popover üzerinden mutasyon yok.
      if (lockedRef.current) return;
      const next = drawingsRef.current.map((d) =>
        d.id === updated.id ? updated : d
      );
      drawingsRef.current = next;
      setDrawings(next);
      scheduleOverlayRedraw();
    },
    [scheduleOverlayRedraw]
  );

  const handleDrawingCommit = useCallback(
    (finalDrawing: ChartDrawing, initialDrawing: ChartDrawing) => {
      // [SIM-HIGH-27 | sim-10 UNDO-03] Kilitliyken undoStack'e yazılmasın (aksi halde handleUndo kilit nedeniyle
      // engellendiğinden geri alınamayan bir değişiklik oluşur).
      if (lockedRef.current) return;
      const prevSnapshot = drawingsRef.current.map((d) =>
        d.id === initialDrawing.id ? initialDrawing : d
      );
      const nextSnapshot = drawingsRef.current.map((d) =>
        d.id === finalDrawing.id ? finalDrawing : d
      );
      if (JSON.stringify(prevSnapshot) !== JSON.stringify(nextSnapshot)) {
        commitDrawings(nextSnapshot, prevSnapshot);
      }
    },
    [commitDrawings]
  );

  const pastePayloadIntoChart = useCallback(
    (
      payload: PasteClipboardPayload,
      anchor?: {
        localX: number;
        price: number | null;
        time: number | null;
        pasteSeq: number;
      }
    ): boolean => {
      const geom = getGeometryContext();
      const chart = chartRef.current;
      if (!geom || !chart) return false;

      const pRange = chart.priceScale('right').getVisibleRange();
      const visiblePriceSpan = pRange ? Math.abs(pRange.to - pRange.from) : undefined;

      if (payload.kind === 'drawings') {
        const clampedLocalX =
          anchor !== undefined
            ? Math.max(0, Math.min(geom.paneWidth, anchor.localX))
            : null;
        const targetLogical =
          clampedLocalX !== null
            ? chart.timeScale().coordinateToLogical(clampedLocalX as Coordinate)
            : undefined;

        const created = materializePastedDrawings(payload.envelope, {
          targetSymbol: symbolRef.current,
          targetTimeframe: timeframeRef.current,
          targetBars: barsRef.current,
          targetLogical,
          targetPrice: anchor?.price ?? undefined,
          visiblePriceSpan,
          paneHeight: geom.paneHeight,
          isLogScale: isLogScaleRef.current,
          pasteSeq: anchor !== undefined ? anchor.pasteSeq : nextPasteSequence(),
        });

        if (created.length === 0) return false;
        commitDrawings([...drawingsRef.current, ...created]);
        setSelectedDrawingId(created[created.length - 1].id);
        showToast(
          created.length === 1
            ? 'Çizim yapıştırıldı'
            : `${created.length} çizim yapıştırıldı`,
          'success'
        );
        return true;
      }

      // Plain clipboard text -> H-Line (if numeric price) or Text note
      const fallbackX = geom.paneWidth * 0.5;
      const fallbackY = geom.paneHeight * 0.5;
      const targetTime =
        anchor?.time ??
        resolveXToTime(geom, fallbackX) ??
        latestBarRef.current?.time ??
        Math.round(Date.now() / 1000);
      const targetPrice =
        anchor?.price ??
        (geom.series.coordinateToPrice(fallbackY as Coordinate) as number | null) ??
        latestBarRef.current?.close ??
        1;

      const created = createDrawingFromPlainClipboardText(payload.text, {
        symbol: symbolRef.current,
        time: targetTime,
        price: targetPrice,
      });
      if (!created) return false;

      const themed =
        created.type === 'text' && themeRef.current === 'light'
          ? { ...created, color: '#131722' }
          : created;
      commitDrawings([...drawingsRef.current, themed]);
      setSelectedDrawingId(themed.id);
      showToast(
        themed.type === 'hline'
          ? 'Fiyat yatay çizgi olarak yapıştırıldı'
          : 'Metin notu yapıştırıldı',
        'success'
      );
      return true;
    },
    [commitDrawings, getGeometryContext, showToast]
  );

  const handleMenuPaste = useCallback(async () => {
    const payload = await readClipboardOnMenuPaste();
    if (!payload) {
      showToast('Panoda yapıştırılacak çizim veya metin bulunamadı', 'error');
      return;
    }
    const ctxPayload = contextMenu.payload;
    pastePayloadIntoChart(
      payload,
      ctxPayload
        ? {
            localX: ctxPayload.localX,
            price: ctxPayload.price,
            time: ctxPayload.time,
            pasteSeq: 0,
          }
        : undefined
    );
  }, [contextMenu.payload, pastePayloadIntoChart, showToast]);

  const handleTogglePinVerticalCursor = useCallback(() => {
    const primitive = lockedCursorPrimitiveRef.current;
    if (!primitive) return;

    if (pinnedCursorTimeRef.current !== null) {
      pinnedCursorTimeRef.current = null;
      primitive.setPinnedTime(null);
      showToast('Sabit dikey imleç kaldırıldı', 'success');
      return;
    }

    const targetTime =
      contextMenu.payload?.time ?? latestBarRef.current?.time ?? null;
    if (targetTime === null) {
      showToast('Sabitlenecek zaman noktası bulunamadı', 'error');
      return;
    }
    pinnedCursorTimeRef.current = targetTime;
    primitive.setPinnedTime(targetTime);
    showToast('Dikey imleç çizgisi zamana sabitlendi', 'success');
  }, [contextMenu.payload?.time, showToast]);

  // Inline <textarea> lifecycle helpers
  const commitInlineTextEditor = useCallback(() => {
    if (inlineEditorCommittingRef.current) return;
    const ed = inlineEditorRef.current;
    if (!ed) return;
    inlineEditorCommittingRef.current = true;

    const trimmed = ed.draftText.trim();
    if (ed.mode === 'create') {
      if (trimmed.length > 0) {
        const created: TextDrawing = {
          ...ed.drawing,
          text: ed.draftText.replace(/\s+$/, ''),
          updatedAt: Date.now(),
        };
        commitDrawings([...drawingsRef.current, created]);
        setSelectedDrawingId(created.id);
        finishDrawingToolUse();
      }
    } else if (
      trimmed.length > 0 &&
      ed.draftText !== ed.drawing.text &&
      // [SIM-HIGH-27 | sim-10 UNDO-03] Global kilit açıkken mevcut metin çizimi düzenlenmesin (yeni oluşturma serbest).
      !lockedRef.current
    ) {
      const next = drawingsRef.current.map((d) =>
        d.id === ed.drawing.id && d.type === 'text'
          ? { ...d, text: ed.draftText.replace(/\s+$/, ''), updatedAt: Date.now() }
          : d
      );
      commitDrawings(next);
    }

    inlineEditorRef.current = null;
    setInlineEditor(null);
    window.setTimeout(() => {
      inlineEditorCommittingRef.current = false;
    }, 0);
  }, [commitDrawings, finishDrawingToolUse]);

  const cancelInlineTextEditor = useCallback(() => {
    inlineEditorCommittingRef.current = true;
    inlineEditorRef.current = null;
    setInlineEditor(null);
    window.setTimeout(() => {
      inlineEditorCommittingRef.current = false;
    }, 0);
  }, []);

  useLayoutEffect(() => {
    if (!inlineEditor) return;
    syncInlineTextEditorPosition();
    const el = inlineTextareaRef.current;
    if (el) {
      el.focus();
      el.style.height = 'auto';
      el.style.height = `${Math.max(36, el.scrollHeight + 2)}px`;
      if (inlineEditor.mode === 'edit') {
        const len = el.value.length;
        el.setSelectionRange(len, len);
      }
    }
  }, [inlineEditor?.drawing.id, inlineEditor?.mode, syncInlineTextEditorPosition]);

  // [SIM-HIGH-27 | sim-10 UNDO-03] Global kilit açıldığında açık FibPropertiesPopover ve mevcut çizimi düzenleyen
  // InlineTextEditor kapatılır (kilitli çizim bu yüzeylerden değiştirilip undoStack'e yazılamasın). Kilit butonuna
  // basarken textarea blur'u commit'i zaten kilitten önce yapar; burada kalan taslak atılır. Yeni metin oluşturma
  // ('create') mevcut bir çizimi değiştirmediği için açık bırakılır.
  useEffect(() => {
    if (!drawingsLocked) return;
    setPropertiesPopover(null);
    if (inlineEditorRef.current?.mode === 'edit') {
      cancelInlineTextEditor();
    }
  }, [drawingsLocked, cancelInlineTextEditor]);

  // Keyboard shortcuts + native paste + Ctrl/Cmd temporary magnet inversion
  useEffect(() => {
    const updateInvertMagnet = (pressed: boolean) => {
      if (invertMagnetRef.current === pressed) return;
      invertMagnetRef.current = pressed;
      applyCrosshairOptions();
    };

    // [MAGNET-V2 | spec §1.4] Control/Meta/Shift basılıp bırakılınca son imleç konumundan önizlemeyi
    // fareyi kıpırdatmadan yeniden hesapla (snap halkası / açı kilidi anında güncellenir).
    const syncModifierPreview = (e: KeyboardEvent) => {
      if (e.key !== 'Control' && e.key !== 'Meta' && e.key !== 'Shift') return;
      if (isModalOrInputTarget(e.target)) return;
      // [MAGNET-V2 | final-review-2 #5] Basılı tutulan tuşun auto-repeat keydown'ları sentetik pointermove
      // üretip fare oynamadan gövde sürüklemesini "hareket etti" sayıyordu; yalnız ilk basış/bırakış işlenir.
      if (e.type === 'keydown' && e.repeat) return;
      invertMagnetRef.current = e.ctrlKey || e.metaKey;
      shiftPressedRef.current = e.shiftKey;
      refreshPointerPreviewRef.current?.();
    };

    const handleNativePaste = (e: ClipboardEvent) => {
      // [LAYOUT | spec §2] Yapıştırma yalnız aktif bölmeye (N bölmeye N kopya olmasın).
      if (!isActiveRef.current) return;
      if (
        settingsModalOpenRef.current ||
        contextMenuOpenRef.current ||
        propertiesPopoverOpenRef.current ||
        createAlertModalOpenRef.current ||
        inlineEditorRef.current ||
        isModalOrInputTarget(e.target)
      ) {
        return;
      }

      if (pasteFallbackTimerRef.current !== null) {
        window.clearTimeout(pasteFallbackTimerRef.current);
        pasteFallbackTimerRef.current = null;
      }
      handledNativePasteRef.current = true;

      const payload = extractClipboardDataOnPaste(e);
      if (payload) {
        e.preventDefault();
        pastePayloadIntoChart(payload);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      // [LAYOUT | spec §2] Pencere seviyesindeki tüm kısayollar (undo/redo, delete, Alt+A, Esc, Ctrl/Shift
      // mıknatıs önizlemesi, snapshot, hızlı TF girişi) yalnız aktif bölmede.
      if (!isActiveRef.current) return;
      updateInvertMagnet(e.ctrlKey || e.metaKey);
      syncModifierPreview(e);

      if (
        settingsModalOpenRef.current ||
        contextMenuOpenRef.current ||
        propertiesPopoverOpenRef.current ||
        createAlertModalOpenRef.current ||
        inlineEditorRef.current ||
        isModalOrInputTarget(e.target)
      ) {
        return;
      }

      const lower = e.key.toLowerCase();

      // Ctrl+Alt+S -> Download PNG Snapshot
      if ((e.ctrlKey || e.metaKey) && e.altKey && !e.shiftKey && lower === 's') {
        e.preventDefault();
        void handleDownloadSnapshotRef.current();
        return;
      }

      // Ctrl+Shift+S or Alt+S -> Copy Chart Snapshot Image to Clipboard
      if (
        (((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey) ||
          (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey)) &&
        lower === 's'
      ) {
        e.preventDefault();
        void handleCopySnapshotRef.current();
        return;
      }

      // Alt+A -> Create Price Alert at last pointer Y (or latest price)
      if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && lower === 'a') {
        e.preventDefault();
        const series = seriesRef.current;
        const pointerPrice =
          series && lastPointerPaneYRef.current !== null
            ? (series.coordinateToPrice(
                lastPointerPaneYRef.current as Coordinate
              ) as number | null)
            : null;
        const targetPrice =
          pointerPrice !== null && Number.isFinite(pointerPrice)
            ? pointerPrice
            : (quoteRef.current?.price ?? latestBarRef.current?.close ?? null);
        if (targetPrice !== null && Number.isFinite(targetPrice)) {
          setCreateAlertModal({ open: true, initialPrice: targetPrice, editingAlertId: null });
        } else {
          showToastRef.current('Alarm fiyatı için grafik verisi bekleniyor', 'error');
        }
        return;
      }

      // Ctrl+Alt+H -> Toggle Hide Drawings
      if ((e.ctrlKey || e.metaKey) && e.altKey && lower === 'h') {
        e.preventDefault();
        setDrawingsHidden((v) => {
          const next = !v;
          if (next) setSelectedDrawingId(null);
          return next;
        });
        return;
      }

      // Ctrl/Cmd shortcuts: Undo, Redo, Copy, Paste
      if ((e.ctrlKey || e.metaKey) && !e.altKey) {
        if (lower === 'z' && !e.shiftKey) {
          e.preventDefault();
          handleUndo();
          return;
        }
        if (lower === 'y' || (lower === 'z' && e.shiftKey)) {
          e.preventDefault();
          handleRedo();
          return;
        }
        if (lower === 'c' && selectedIdRef.current) {
          const selection = window.getSelection();
          if (!selection || selection.toString().length === 0) {
            e.preventDefault();
            void handleCopyDrawingById(selectedIdRef.current);
            return;
          }
        }
        if (lower === 'v') {
          // Allow native paste event to fire first; fallback if synthetic keydown had no paste event
          handledNativePasteRef.current = false;
          if (pasteFallbackTimerRef.current !== null) {
            window.clearTimeout(pasteFallbackTimerRef.current);
          }
          pasteFallbackTimerRef.current = window.setTimeout(() => {
            pasteFallbackTimerRef.current = null;
            if (!handledNativePasteRef.current) {
              void readClipboardOnMenuPaste().then((payload) => {
                if (payload) pastePayloadIntoChart(payload);
              });
            }
          }, 25);
          return;
        }
      }

      // Alt + Shift + R -> Rectangle
      if (e.altKey && e.shiftKey && lower === 'r') {
        e.preventDefault();
        multiAnchorRef.current = null;
        previewRef.current = null;
        setActiveTool('rectangle');
        scheduleOverlayRedraw();
        return;
      }

      // Alt + T -> Trendline
      if (e.altKey && !e.shiftKey && lower === 't') {
        e.preventDefault();
        multiAnchorRef.current = null;
        previewRef.current = null;
        setActiveTool('trendline');
        scheduleOverlayRedraw();
        return;
      }

      // Alt + H -> Horizontal Line
      if (e.altKey && !e.shiftKey && lower === 'h') {
        e.preventDefault();
        multiAnchorRef.current = null;
        previewRef.current = null;
        setActiveTool('hline');
        scheduleOverlayRedraw();
        return;
      }

      // Alt + V -> Vertical Line
      if (e.altKey && !e.shiftKey && lower === 'v') {
        e.preventDefault();
        multiAnchorRef.current = null;
        previewRef.current = null;
        setActiveTool('vline');
        scheduleOverlayRedraw();
        return;
      }

      // Alt + F -> Fib Retracement
      if (e.altKey && !e.shiftKey && lower === 'f') {
        e.preventDefault();
        multiAnchorRef.current = null;
        previewRef.current = null;
        setActiveTool('fib_retracement');
        scheduleOverlayRedraw();
        return;
      }

      // Alt + L -> Toggle Log Scale
      if (e.altKey && !e.shiftKey && lower === 'l') {
        e.preventDefault();
        handleToggleLogScale();
        return;
      }

      // Alt + R -> Reset View
      if (e.altKey && !e.shiftKey && lower === 'r') {
        e.preventDefault();
        handleResetView();
        return;
      }

      if (e.key === 'Escape') {
        // [SIM-NI-03 | sim-6 H1] Esc alarm sürüklemesini iptal eder (alarm eski fiyatında kalır).
        if (cancelAlertDragRef.current()) {
          setCursorDirect(activeToolRef.current === 'cursor' ? 'default' : 'crosshair');
          return;
        }
        if (replayEngineRef.current.isSelectingBar()) {
          replayEngineRef.current.cancelSelectBarMode();
          return;
        }
        if (tfInputRef.current) {
          if (tfInputTimerRef.current !== null) {
            window.clearTimeout(tfInputTimerRef.current);
            tfInputTimerRef.current = null;
          }
          setTfInput('');
          return;
        }
        if (measureSessionRef.current || measurePreviewRef.current) {
          measureSessionRef.current = null;
          measurePreviewRef.current = null;
          measureFrozenRef.current = false;
          scheduleOverlayRedraw();
          return;
        }
        if (zoomSessionRef.current || zoomPreviewRef.current) {
          zoomSessionRef.current = null;
          zoomPreviewRef.current = null;
          scheduleOverlayRedraw();
          return;
        }
        if (brushSessionRef.current) {
          brushSessionRef.current = null;
          previewRef.current = null;
          scheduleOverlayRedraw();
          return;
        }
        if (multiAnchorRef.current) {
          multiAnchorRef.current = null;
          previewRef.current = null;
          scheduleOverlayRedraw();
          return;
        }
        if (
          activeToolRef.current !== 'cursor' &&
          activeToolRef.current !== 'crosshair'
        ) {
          previewRef.current = null;
          setActiveTool('crosshair');
          scheduleOverlayRedraw();
          return;
        }
        if (selectedIdRef.current) {
          setSelectedDrawingId(null);
        }
        return;
      }

      // Unmodified 'T' -> Text tool
      if (!e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && lower === 't') {
        e.preventDefault();
        multiAnchorRef.current = null;
        previewRef.current = null;
        setActiveTool('text');
        scheduleOverlayRedraw();
        return;
      }

      // Numeric + Enter quick timeframe switching
      if (!e.ctrlKey && !e.metaKey && !e.altKey) {
        if (e.key === 'Enter' && tfInputRef.current) {
          e.preventDefault();
          const parsedTf = parseQuickTimeframeInput(tfInputRef.current);
          if (tfInputTimerRef.current !== null) {
            window.clearTimeout(tfInputTimerRef.current);
            tfInputTimerRef.current = null;
          }
          setTfInput('');
          if (parsedTf && parsedTf !== timeframeRef.current) {
            onTimeframeChangeRef.current(parsedTf);
          }
          return;
        }

        if (e.key === 'Backspace' && tfInputRef.current) {
          e.preventDefault();
          const nextBuf = tfInputRef.current.slice(0, -1);
          setTfInput(nextBuf);
          if (tfInputTimerRef.current !== null) {
            window.clearTimeout(tfInputTimerRef.current);
            tfInputTimerRef.current = null;
          }
          if (nextBuf) {
            tfInputTimerRef.current = window.setTimeout(() => {
              tfInputTimerRef.current = null;
              setTfInput('');
            }, 2500);
          }
          return;
        }

        const isDigit = /^[0-9]$/.test(e.key);
        const isTfSuffix =
          tfInputRef.current.length > 0 && /^[mhdw]$/i.test(e.key);
        const isStandaloneLetter =
          tfInputRef.current.length === 0 &&
          (e.key === 'd' ||
            e.key === 'D' ||
            e.key === 'w' ||
            e.key === 'W' ||
            e.key === 'M');

        if (isDigit || isTfSuffix || isStandaloneLetter) {
          e.preventDefault();
          const nextBuf = (tfInputRef.current + e.key).slice(0, 6);
          setTfInput(nextBuf);
          if (tfInputTimerRef.current !== null) {
            window.clearTimeout(tfInputTimerRef.current);
          }
          tfInputTimerRef.current = window.setTimeout(() => {
            tfInputTimerRef.current = null;
            setTfInput('');
          }, 2500);
          return;
        }
      }

      // [ARROW-NUDGE | 2026-11-30] Burak: sol/sağ ok, seçili çizimi (çoklu seçimde hepsini) birer mum
      // kaydırır. Kilitli çizimler yerinde kalır. Seçim yoksa oklar eskisi gibi hiçbir şey yapmaz.
      if (
        (e.key === 'ArrowLeft' || e.key === 'ArrowRight') &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        !e.shiftKey
      ) {
        const ids =
          multiSelRef.current.size > 1
            ? multiSelRef.current
            : selectedIdRef.current
              ? new Set([selectedIdRef.current])
              : null;
        if (ids && ids.size > 0) {
          e.preventDefault();
          const step = e.key === 'ArrowRight' ? 1 : -1;
          const tfSec = TIMEFRAME_SECONDS[timeframeRef.current] ?? 60;
          const bars = barsRef.current;
          const before = drawingsRef.current;
          let changed = false;
          const next = before.map((d) => {
            if (!ids.has(d.id) || d.locked) return d;
            changed = true;
            return shiftDrawingByBars(d, step, bars, tfSec);
          });
          if (changed) {
            commitDrawings(next, before);
            scheduleOverlayRedraw();
          }
          return;
        }
      }

      if ((e.key === 'Delete' || e.key === 'Backspace') && multiSelRef.current.size > 1) {
        // [2026-11-28] Çoklu seçimi tek geri-al adımıyla sil.
        e.preventDefault();
        const ids = multiSelRef.current;
        const before = drawingsRef.current;
        multiSelRef.current = new Set();
        commitDrawings(before.filter((d) => !ids.has(d.id) || d.locked), before);
        setSelectedDrawingId(null);
        return;
      }
      if (
        (e.key === 'Delete' || e.key === 'Backspace') &&
        selectedIdRef.current
      ) {
        e.preventDefault();
        handleRemoveDrawingById(selectedIdRef.current);
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (!isActiveRef.current) return;
      updateInvertMagnet(e.ctrlKey || e.metaKey);
      syncModifierPreview(e);
    };

    const handleBlur = () => {
      updateInvertMagnet(false);
      // [MAGNET-V2 | spec §1.4] Odak kaybında modifier durumu sıfırlanır (keyup kaçabilir).
      shiftPressedRef.current = false;
      // [SIM-NI-03 | sim-6 H1] Pencere odağı kaybolursa (pointerup kaçabilir) alarm sürüklemesi iptal.
      cancelAlertDragRef.current();
    };

    window.addEventListener('paste', handleNativePaste);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', handleBlur);
    return () => {
      window.removeEventListener('paste', handleNativePaste);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleBlur);
      if (tfInputTimerRef.current !== null) {
        window.clearTimeout(tfInputTimerRef.current);
        tfInputTimerRef.current = null;
      }
      if (pasteFallbackTimerRef.current !== null) {
        window.clearTimeout(pasteFallbackTimerRef.current);
        pasteFallbackTimerRef.current = null;
      }
    };
  }, [
    applyCrosshairOptions,
    handleCopyDrawingById,
    handleRedo,
    handleRemoveDrawingById,
    handleResetView,
    handleToggleLogScale,
    handleUndo,
    pastePayloadIntoChart,
    scheduleOverlayRedraw,
  ]);

  // Capture-phase Pointer/Mouse/ContextMenu/DoubleClick interaction on chart wrapper
  useEffect(() => {
    const wrapper = chartWrapperRef.current;
    if (!wrapper) return;

    const getPaneLocalCoords = (clientX: number, clientY: number) => {
      const rect = wrapper.getBoundingClientRect();
      const leftW = chartRef.current?.priceScale('left').width() ?? 0;
      return {
        x: clientX - rect.left - leftW,
        y: clientY - rect.top,
      };
    };

    const isInsidePane = (
      geom: ChartGeometryContext,
      x: number,
      y: number
    ): boolean => {
      return x >= 0 && x <= geom.paneWidth && y >= 0 && y <= geom.paneHeight;
    };

    // [MAGNET-V2 | spec §1.5] Öncelik: brush/serbest el → off; çok noktalı gövde sürükleme → off (hline
    // istisna); Ctrl/Cmd ters çevirme (kapalıysa geçici Güçlü). Çözümleme v2 motoruyla (resolveChartPoint).
    const resolveWithModifiers = (
      geom: ChartGeometryContext,
      x: number,
      y: number,
      invertMagnet: boolean,
      magnetCtx?: {
        toolKind?: string;
        interactionMode?: InteractionMode;
        isSinglePriceLineTool?: boolean;
      }
    ) => {
      const effectiveMode = resolveEffectiveMagnetMode(magnetStateRef.current, {
        toolKind: magnetCtx?.toolKind ?? activeToolRef.current,
        interactionMode: magnetCtx?.interactionMode ?? 'place-point',
        ctrlOrMetaKey: invertMagnet,
        isSinglePriceLineTool: magnetCtx?.isSinglePriceLineTool,
      });
      // [2026-11-29] Zayıf = yalnız 60px yakınken yapışır (Güçlü'ye çevrilmez).
      const finalMode = effectiveMode;
      // [W1-C | mıknatıs] Çizgi modunda yalnız kapanışa yapışır (TradingView).
      return resolveChartPoint(chartTypeCtl.magnetGeometry(geom), x, y, finalMode, {
        pointerType: lastPointerTypeRef.current,
      });
    };

    const resolveConstrainedSecondPoint = (
      geom: ChartGeometryContext,
      tool: MultiPointAnchorState['tool'],
      anchor: DrawingAnchorPoint,
      x: number,
      y: number,
      shiftKey: boolean,
      invertMagnet: boolean
    ) => {
      // [MAGNET-V2 | spec §1.5/§1.7] Shift açı/kare kilidi mıknatısa baskın; 0°'de anchor.price birebir.
      if (shiftKey) {
        const locked = resolveAngleLockedPoint(
          geom,
          anchor,
          x,
          y,
          tool === 'rectangle' ? 'square' : 'angle45'
        );
        if (locked) return locked;
      }
      return resolveWithModifiers(geom, x, y, invertMagnet);
    };

    const commitTwoPointDrawing = (
      tool: 'trendline' | 'ray' | 'fib_retracement' | 'rectangle',
      anchor1: DrawingAnchorPoint,
      anchor2: DrawingAnchorPoint
    ) => {
      const created = createDefaultDrawing(tool, {
        symbol: symbolRef.current,
        time: anchor1.time,
        price: anchor1.price,
        endTime: anchor2.time,
        endPrice: anchor2.price,
        theme: themeRef.current,
      });
      if (
        (created.type === 'fib_retracement' || created.type === 'fib_extension') &&
        isLogScaleRef.current
      ) {
        created.useLogScale = true;
      }
      multiAnchorRef.current = null;
      previewRef.current = null;
      commitDrawings([...drawingsRef.current, created]);
      setSelectedDrawingId(created.id);
      finishDrawingToolUse();
    };

    const commitThreePointFibExt = (
      a1: DrawingAnchorPoint,
      a2: DrawingAnchorPoint,
      a3: DrawingAnchorPoint
    ) => {
      const created = createDefaultDrawing('fib_extension', {
        symbol: symbolRef.current,
        time: a1.time,
        price: a1.price,
        endTime: a2.time,
        endPrice: a2.price,
        extTime: a3.time,
        extPrice: a3.price,
        theme: themeRef.current,
      });
      if (created.type === 'fib_extension' && isLogScaleRef.current) {
        created.useLogScale = true;
      }
      multiAnchorRef.current = null;
      previewRef.current = null;
      commitDrawings([...drawingsRef.current, created]);
      setSelectedDrawingId(created.id);
      finishDrawingToolUse();
    };

    const startDragFromHit = (
      geom: ChartGeometryContext,
      hit: HitTestResult,
      x: number,
      y: number
    ) => {
      const snapshot = [...drawingsRef.current];
      const target = snapshot.find((d) => d.id === hit.id);
      if (!target) return;

      if (hit.type === 'hline' && target.type === 'hline') {
        dragSessionRef.current = {
          kind: 'hline',
          drawingId: target.id,
          initialSnapshot: snapshot,
          didMove: false,
        };
      } else if (hit.type === 'vline' && target.type === 'vline') {
        dragSessionRef.current = {
          kind: 'vline',
          drawingId: target.id,
          initialSnapshot: snapshot,
          didMove: false,
        };
      } else if (hit.type === 'hray' && target.type === 'hray') {
        dragSessionRef.current = {
          kind: 'hray',
          drawingId: target.id,
          initialSnapshot: snapshot,
          didMove: false,
          startMouseX: x,
          startMouseY: y,
        };
      } else if (
        (hit.type === 'trendline' || hit.type === 'ray') &&
        (target.type === 'trendline' || target.type === 'ray')
      ) {
        if (hit.handle === 'p1' || hit.handle === 'p2') {
          dragSessionRef.current = {
            kind: 'two-point-handle',
            drawingId: target.id,
            handle: hit.handle,
            initialSnapshot: snapshot,
            didMove: false,
            fixedTime: hit.handle === 'p1' ? target.endTime : target.startTime,
            fixedPrice: hit.handle === 'p1' ? target.endPrice : target.startPrice,
          };
        } else {
          const origX1 = resolveTimeToX(geom, target.startTime);
          const origX2 = resolveTimeToX(geom, target.endTime);
          const origY1 = geom.series.priceToCoordinate(target.startPrice);
          const origY2 = geom.series.priceToCoordinate(target.endPrice);
          if (origX1 === null || origX2 === null || origY1 === null || origY2 === null) {
            return;
          }
          dragSessionRef.current = {
            kind: 'two-point-body',
            drawingId: target.id,
            initialSnapshot: snapshot,
            didMove: false,
            startMouseX: x,
            startMouseY: y,
            origX1,
            origY1,
            origX2,
            origY2,
          };
        }
      } else if (
        (hit.type === 'fib_retracement' || hit.type === 'fib_extension') &&
        (target.type === 'fib_retracement' || target.type === 'fib_extension')
      ) {
        if (hit.handle === 'p1' || hit.handle === 'p2' || hit.handle === 'p3') {
          dragSessionRef.current = {
            kind: 'fib-handle',
            drawingId: target.id,
            handle: hit.handle,
            initialSnapshot: snapshot,
            didMove: false,
          };
        } else {
          const origX1 = resolveTimeToX(geom, target.startTime);
          const origX2 = resolveTimeToX(geom, target.endTime);
          const origY1 = geom.series.priceToCoordinate(target.startPrice);
          const origY2 = geom.series.priceToCoordinate(target.endPrice);
          if (origX1 === null || origX2 === null || origY1 === null || origY2 === null) {
            return;
          }
          let origX3: number | undefined;
          let origY3: number | undefined;
          if (target.type === 'fib_extension') {
            origX3 = resolveTimeToX(geom, target.extTime ?? target.endTime) ?? undefined;
            origY3 =
              geom.series.priceToCoordinate(target.extPrice ?? target.endPrice) ??
              undefined;
          }
          dragSessionRef.current = {
            kind: 'fib-body',
            drawingId: target.id,
            initialSnapshot: snapshot,
            didMove: false,
            startMouseX: x,
            startMouseY: y,
            origX1,
            origY1,
            origX2,
            origY2,
            origX3,
            origY3,
          };
        }
      } else if (
        (hit.type === 'long_position' || hit.type === 'short_position') &&
        (target.type === 'long_position' || target.type === 'short_position')
      ) {
        if (hit.handle === 'body') {
          const g = getPositionGeometry(geom, target);
          if (!g) return;
          const xl = resolveTimeToX(geom, target.startTime);
          const xr = resolveTimeToX(geom, target.endTime);
          if (xl === null || xr === null) return;
          dragSessionRef.current = {
            kind: 'position-body',
            drawingId: target.id,
            initialSnapshot: snapshot,
            didMove: false,
            startMouseX: x,
            startMouseY: y,
            origXL: xl,
            origXR: xr,
            origYEntry: g.yEntry,
            origYTarget: g.yTarget,
            origYStop: g.yStop,
          };
        } else {
          dragSessionRef.current = {
            kind: 'position-handle',
            drawingId: target.id,
            handle: hit.handle,
            initialSnapshot: snapshot,
            didMove: false,
          };
        }
      } else if (hit.type === 'rectangle' && target.type === 'rectangle') {
        const origX1 = resolveTimeToX(geom, target.startTime);
        const origX2 = resolveTimeToX(geom, target.endTime);
        const origY1 = geom.series.priceToCoordinate(target.startPrice);
        const origY2 = geom.series.priceToCoordinate(target.endPrice);
        if (origX1 === null || origX2 === null || origY1 === null || origY2 === null) {
          return;
        }
        if (hit.handle === 'body') {
          dragSessionRef.current = {
            kind: 'rect-body',
            drawingId: target.id,
            initialSnapshot: snapshot,
            didMove: false,
            startMouseX: x,
            startMouseY: y,
            origX1,
            origY1,
            origX2,
            origY2,
          };
        } else {
          const leftTime = origX1 <= origX2 ? target.startTime : target.endTime;
          const rightTime = origX1 <= origX2 ? target.endTime : target.startTime;
          const topPrice = origY1 <= origY2 ? target.startPrice : target.endPrice;
          const bottomPrice = origY1 <= origY2 ? target.endPrice : target.startPrice;
          dragSessionRef.current = {
            kind: 'rect-edge-or-corner',
            drawingId: target.id,
            handle: hit.handle,
            initialSnapshot: snapshot,
            didMove: false,
            leftTime,
            rightTime,
            topPrice,
            bottomPrice,
          };
        }
      } else if (hit.type === 'brush' && target.type === 'brush') {
        const origPoints: Array<{ x: number; y: number }> = [];
        for (const pt of target.points) {
          const px = resolveTimeToX(geom, pt.time);
          const py = geom.series.priceToCoordinate(pt.price);
          if (px === null || py === null) return;
          origPoints.push({ x: px, y: py });
        }
        dragSessionRef.current = {
          kind: 'brush-body',
          drawingId: target.id,
          initialSnapshot: snapshot,
          didMove: false,
          startMouseX: x,
          startMouseY: y,
          origPoints,
        };
      } else if (hit.type === 'text' && target.type === 'text') {
        const origX = resolveTimeToX(geom, target.time);
        const origY = geom.series.priceToCoordinate(target.price);
        if (origX === null || origY === null) return;
        dragSessionRef.current = {
          kind: 'text-body',
          drawingId: target.id,
          initialSnapshot: snapshot,
          didMove: false,
          startMouseX: x,
          startMouseY: y,
          origX,
          origY,
        };
      }
    };

    const isUiOverlayTarget = (targetEl: HTMLElement | null): boolean =>
      Boolean(
        targetEl?.closest('[data-inline-editor="true"]') ||
          targetEl?.closest('[role="toolbar"]') ||
          targetEl?.closest('[data-floating-favorites="true"]') ||
          targetEl?.closest('[data-drawings-toggle="true"]') ||
          targetEl?.closest('[data-modal="true"]') ||
          targetEl?.closest('[role="dialog"]')
      );

    const handlePointerDownCapture = (e: PointerEvent) => {
      if (e.button === 2) {
        rightPointerDownRef.current = { x: e.clientX, y: e.clientY };
        return;
      }
      if (e.button !== 0) return;

      // Ignore clicks on inline textarea, floating favorites, replay controls, modals, or toolbars
      const targetEl = e.target as HTMLElement | null;
      if (isUiOverlayTarget(targetEl)) {
        return;
      }
      if (
        settingsModalOpenRef.current ||
        contextMenuOpenRef.current ||
        propertiesPopoverOpenRef.current ||
        createAlertModalOpenRef.current
      ) {
        return;
      }
      if (inlineEditorRef.current) {
        // Blur handler on textarea commits/closes it; don't start a new tool on the dismiss click
        return;
      }

      const geom = getGeometryContext();
      if (!geom) return;

      const { x, y } = getPaneLocalCoords(e.clientX, e.clientY);
      if (!isInsidePane(geom, x, y)) {
        // Never block price scale / time scale interactions
        return;
      }

      // Bar Replay Phase A ("Select bar"): click cuts chart at snapped bar timestamp without pan/drawing conflict
      if (replayEngineRef.current.isSelectingBar()) {
        interceptedMouseDownRef.current = true;
        e.stopPropagation();
        const snappedTs = replayEngineRef.current
          .getCutCursorPrimitive()
          .snapToPointerX(x);
        if (snappedTs !== null) {
          void replayEngineRef.current.cutAtTimestamp(snappedTs);
        }
        return;
      }

      // Clear any frozen measure card on next click
      if (measureFrozenRef.current) {
        measurePreviewRef.current = null;
        measureFrozenRef.current = false;
        scheduleOverlayRedraw();
      }

      const invertMagnet = e.ctrlKey || e.metaKey;
      const tool = activeToolRef.current;
      // [MAGNET-V2 | spec §1.1] Dokunmatik girişte zayıf mıknatıs eşiği weakTouchRadiusPx.
      lastPointerTypeRef.current = toPointerDeviceType(e.pointerType);

      // [SIM-NI-03 | sim-6 H1, sim-9 Feature-C] Alarm çizgisi/kapsülü üzerinde basış: sürükleme oturumu başlat
      // (handleChartClick'ten ÖNCE). `×` üzerinde hitTestAlertLine null döner → aşağıdaki silme yolu çalışır.
      // Hareketsiz bırakma = tıklama → düzenleme modalı (pointerup'ta). LWC pan'i mousedown engellenerek durdurulur.
      if (tool === 'cursor' || tool === 'crosshair') {
        const alertPrim = priceAlertsPrimitiveRef.current;
        const alertHit = alertPrim?.hitTestAlertLine(x, y) ?? null;
        if (alertHit) {
          dragSessionRef.current = {
            kind: 'price-alert',
            alertId: alertHit.alertId,
            startY: y,
            origPrice: alertHit.targetPrice,
            didMove: false,
          };
          interceptedMouseDownRef.current = true;
          e.stopPropagation();
          e.preventDefault();
          return;
        }
      }

      // Interactive Price Alert single-click delete (`×`) / capsule click in cursor/crosshair mode
      if (
        (tool === 'cursor' || tool === 'crosshair') &&
        priceAlertsPrimitiveRef.current?.handleChartClick(x, y)
      ) {
        interceptedMouseDownRef.current = true;
        e.stopPropagation();
        return;
      }

      // Area Zoom Tool
      if (tool === 'zoom') {
        interceptedMouseDownRef.current = true;
        e.stopPropagation();
        zoomSessionRef.current = { startX: x, startY: y, endX: x, endY: y };
        zoomPreviewRef.current = { startX: x, startY: y, endX: x, endY: y };
        scheduleOverlayRedraw();
        return;
      }

      // Ruler / Measure Tool
      if (tool === 'measure') {
        interceptedMouseDownRef.current = true;
        e.stopPropagation();
        if (!measureSessionRef.current) {
          const snapped = resolveWithModifiers(geom, x, y, invertMagnet);
          if (!snapped) return;
          measureSessionRef.current = {
            mode: 'tool',
            startTime: snapped.time,
            startPrice: snapped.price,
            startX: snapped.snappedX,
            startY: snapped.snappedY,
          };
          measurePreviewRef.current = {
            startTime: snapped.time,
            startPrice: snapped.price,
            endTime: snapped.time,
            endPrice: snapped.price,
            startX: snapped.snappedX,
            startY: snapped.snappedY,
            endX: snapped.snappedX,
            endY: snapped.snappedY,
          };
          scheduleOverlayRedraw();
        } else {
          // 2nd click freezes measurement card
          measureSessionRef.current = null;
          measureFrozenRef.current = true;
          finishDrawingToolUse();
          scheduleOverlayRedraw();
        }
        return;
      }

      // Brush Freehand Tool
      if (tool === 'brush') {
        interceptedMouseDownRef.current = true;
        e.stopPropagation();
        const pt = resolveChartPoint(geom, x, y, 'off');
        if (!pt) return;
        setSelectedDrawingId(null);
        const firstAnchor: DrawingAnchorPoint = { time: pt.time, price: pt.price };
        brushSessionRef.current = {
          rawPixelPoints: [{ x, y, time: pt.time, price: pt.price }],
          anchorPoints: [firstAnchor],
          lastX: x,
          lastY: y,
        };
        previewRef.current = {
          tool: 'brush',
          x,
          y,
          time: pt.time,
          price: pt.price,
          wasSnapped: false,
          brushPoints: [firstAnchor],
        };
        scheduleOverlayRedraw();
        return;
      }

      // Text Tool -> Open inline <textarea>
      if (tool === 'text') {
        interceptedMouseDownRef.current = true;
        e.stopPropagation();
        const pt = resolveChartPoint(geom, x, y, 'off');
        if (!pt) return;
        const draftTextDrawing = createDefaultDrawing('text', {
          symbol: symbolRef.current,
          time: pt.time,
          price: pt.price,
          text: '',
          theme: themeRef.current,
        }) as TextDrawing;
        setSelectedDrawingId(null);
        setInlineEditor({
          mode: 'create',
          drawing: draftTextDrawing,
          draftText: '',
        });
        return;
      }

      // [2026-11-29] Long/Short pozisyon: tek tık. Giriş = tıklanan fiyat; stop pencere yüksekliğinin
      // ~%8'i kadar uzakta, hedef bunun 2 katı (R:R 2); genişlik 25 mum.
      if (tool === 'long_position' || tool === 'short_position') {
        interceptedMouseDownRef.current = true;
        e.stopPropagation();
        const snapped = resolveWithModifiers(geom, x, y, invertMagnet);
        if (!snapped) return;
        const yEntry = geom.series.priceToCoordinate(snapped.price);
        if (yEntry === null) return;
        const isLong = tool === 'long_position';
        const stopPx = Math.max(12, geom.paneHeight * 0.08);
        const stopPrice = geom.series.coordinateToPrice(
          (yEntry + (isLong ? stopPx : -stopPx)) as Coordinate
        );
        const targetPrice = geom.series.coordinateToPrice(
          (yEntry + (isLong ? -2 * stopPx : 2 * stopPx)) as Coordinate
        );
        if (stopPrice === null || targetPrice === null) return;
        const barSec = TIMEFRAME_SECONDS[geom.timeframe] ?? 60;
        const created = createDefaultDrawing(tool, {
          symbol: symbolRef.current,
          time: snapped.time,
          price: snapped.price,
          endTime: snapped.time + barSec * 25,
          targetPrice,
          stopPrice,
          theme: themeRef.current,
        });
        commitDrawings([...drawingsRef.current, created]);
        setSelectedDrawingId(created.id);
        previewRef.current = null;
        finishDrawingToolUse();
        return;
      }

      // 1-Click Line Tools (HLine, VLine, HRay)
      if (tool === 'hline' || tool === 'vline' || tool === 'hray') {
        interceptedMouseDownRef.current = true;
        e.stopPropagation();
        const snapped = resolveWithModifiers(geom, x, y, invertMagnet);
        if (!snapped) return;
        const created = createDefaultDrawing(tool, {
          symbol: symbolRef.current,
          time: snapped.time,
          price: snapped.price,
          theme: themeRef.current,
        });
        commitDrawings([...drawingsRef.current, created]);
        setSelectedDrawingId(created.id);
        previewRef.current = null;
        finishDrawingToolUse();
        return;
      }

      // 2-Point Tools (Trendline, Ray, Fib Retracement, Rectangle)
      if (
        tool === 'trendline' ||
        tool === 'ray' ||
        tool === 'fib_retracement' ||
        tool === 'rectangle'
      ) {
        interceptedMouseDownRef.current = true;
        e.stopPropagation();
        const existing = multiAnchorRef.current;
        if (!existing || existing.tool !== tool) {
          const snapped = resolveWithModifiers(geom, x, y, invertMagnet);
          if (!snapped) return;
          multiAnchorRef.current = {
            tool,
            anchor1: {
              time: snapped.time,
              price: snapped.price,
              startX: x,
              startY: y,
            },
          };
          previewRef.current = {
            tool,
            x: snapped.snappedX,
            y: snapped.snappedY,
            time: snapped.time,
            price: snapped.price,
            wasSnapped: snapped.wasSnapped,
            anchor1: { time: snapped.time, price: snapped.price },
            rectAnchor:
              tool === 'rectangle'
                ? { time: snapped.time, price: snapped.price }
                : undefined,
            useLogScale: isLogScaleRef.current,
          };
          scheduleOverlayRedraw();
        } else {
          const snapped = resolveConstrainedSecondPoint(
            geom,
            tool,
            existing.anchor1,
            x,
            y,
            e.shiftKey,
            invertMagnet
          );
          if (!snapped) return;
          commitTwoPointDrawing(tool, existing.anchor1, {
            time: snapped.time,
            price: snapped.price,
          });
        }
        return;
      }

      // 3-Point Trend-Based Fib Extension (A -> B -> C)
      if (tool === 'fib_extension') {
        interceptedMouseDownRef.current = true;
        e.stopPropagation();
        const existing = multiAnchorRef.current;
        if (!existing || existing.tool !== 'fib_extension') {
          const snapped = resolveWithModifiers(geom, x, y, invertMagnet);
          if (!snapped) return;
          multiAnchorRef.current = {
            tool: 'fib_extension',
            anchor1: {
              time: snapped.time,
              price: snapped.price,
              startX: x,
              startY: y,
            },
          };
          previewRef.current = {
            tool: 'fib_extension',
            x: snapped.snappedX,
            y: snapped.snappedY,
            time: snapped.time,
            price: snapped.price,
            wasSnapped: snapped.wasSnapped,
            anchor1: { time: snapped.time, price: snapped.price },
            useLogScale: isLogScaleRef.current,
          };
          scheduleOverlayRedraw();
        } else if (!existing.anchor2) {
          const snapped = resolveWithModifiers(geom, x, y, invertMagnet);
          if (!snapped) return;
          const anchor2 = {
            time: snapped.time,
            price: snapped.price,
            startX: x,
            startY: y,
          };
          multiAnchorRef.current = { ...existing, anchor2 };
          previewRef.current = {
            tool: 'fib_extension',
            x: snapped.snappedX,
            y: snapped.snappedY,
            time: snapped.time,
            price: snapped.price,
            wasSnapped: snapped.wasSnapped,
            anchor1: { time: existing.anchor1.time, price: existing.anchor1.price },
            anchor2: { time: anchor2.time, price: anchor2.price },
            useLogScale: isLogScaleRef.current,
          };
          scheduleOverlayRedraw();
        } else {
          const snapped = resolveWithModifiers(geom, x, y, invertMagnet);
          if (!snapped) return;
          commitThreePointFibExt(existing.anchor1, existing.anchor2, {
            time: snapped.time,
            price: snapped.price,
          });
        }
        return;
      }

      // [2026-11-28] Ctrl basılı: çizime tık → çoklu seçime ekle/çıkar; boş alanda sürükle → alan seçimi.
      if ((e.ctrlKey || e.metaKey) && !hiddenRef.current) {
        interceptedMouseDownRef.current = true;
        e.stopPropagation();
        const hitC = hitTestDrawings(drawingsRef.current, geom, x, y, {
          selectedId: selectedIdRef.current,
          includeLocked: true,
          useLogScale: isLogScaleRef.current,
          timeframe: timeframeRef.current,
        });
        if (hitC) {
          const set = new Set(multiSelRef.current);
          if (selectedIdRef.current) set.add(selectedIdRef.current);
          if (set.has(hitC.id)) set.delete(hitC.id);
          else set.add(hitC.id);
          multiSelRef.current = set;
          const primary = set.has(hitC.id) ? hitC.id : ([...set].pop() ?? null);
          selectedIdRef.current = primary;
          setSelectedDrawingId(primary);
          scheduleOverlayRedraw();
          return;
        }
        selectRectRef.current = { startX: x, startY: y, endX: x, endY: y };
        zoomPreviewRef.current = { startX: x, startY: y, endX: x, endY: y, variant: 'select' };
        scheduleOverlayRedraw();
        return;
      }

      // Cursor or Crosshair mode: check drawing hit first (unless hidden/locked)
      if (!hiddenRef.current && !lockedRef.current) {
        const hit = hitTestDrawings(drawingsRef.current, geom, x, y, {
          selectedId: selectedIdRef.current,
          includeLocked: false,
          useLogScale: isLogScaleRef.current,
          timeframe: timeframeRef.current,
        });
        if (hit) {
          interceptedMouseDownRef.current = true;
          e.stopPropagation();
          const group = multiSelRef.current;
          if (group.size >= 2 && group.has(hit.id)) {
            // Seçili grubu birlikte taşı.
            const t0 = resolveXToTime(geom, x);
            const p0 = geom.series.coordinateToPrice(y as Coordinate);
            if (t0 !== null && p0 !== null) {
              dragSessionRef.current = {
                kind: 'group-body',
                drawingId: hit.id,
                ids: new Set(group),
                initialSnapshot: [...drawingsRef.current],
                didMove: false,
                startMouseX: x,
                startMouseY: y,
                startTime: t0,
                startPrice: p0,
              };
            }
            return;
          }
          multiSelRef.current = new Set();
          setSelectedDrawingId(hit.id);
          startDragFromHit(geom, hit, x, y);
          return;
        }
      }

      // Global Shift + Left-Drag Quick Measure when clicking empty chart in Cursor/Crosshair mode
      if (e.shiftKey) {
        const snapped = resolveWithModifiers(geom, x, y, invertMagnet);
        if (snapped) {
          interceptedMouseDownRef.current = true;
          e.stopPropagation();
          measureSessionRef.current = {
            mode: 'shift-drag',
            startTime: snapped.time,
            startPrice: snapped.price,
            startX: snapped.snappedX,
            startY: snapped.snappedY,
          };
          measurePreviewRef.current = {
            startTime: snapped.time,
            startPrice: snapped.price,
            endTime: snapped.time,
            endPrice: snapped.price,
            startX: snapped.snappedX,
            startY: snapped.snappedY,
            endX: snapped.snappedX,
            endY: snapped.snappedY,
          };
          scheduleOverlayRedraw();
          return;
        }
      }

      // Check if clicking a locked drawing (select it without dragging so user sees it's selected)
      if (!hiddenRef.current) {
        const lockedHit = hitTestDrawings(drawingsRef.current, geom, x, y, {
          selectedId: selectedIdRef.current,
          includeLocked: true,
          useLogScale: isLogScaleRef.current,
          timeframe: timeframeRef.current,
        });
        if (lockedHit) {
          setSelectedDrawingId(lockedHit.id);
          return;
        }
      }

      // Empty space click: clear selection and let lightweight-charts pan
      if (multiSelRef.current.size > 0) {
        multiSelRef.current = new Set();
        scheduleOverlayRedraw();
      }
      if (selectedIdRef.current !== null) {
        setSelectedDrawingId(null);
      }
    };

    // Lightweight Charts v5 listens to mousedown (not pointerdown), so block mousedown when pointerdown intercepted
    const handleMouseDownCapture = (e: MouseEvent) => {
      if (e.button === 2) {
        rightPointerDownRef.current = { x: e.clientX, y: e.clientY };
        return;
      }
      if (e.button === 0 && interceptedMouseDownRef.current) {
        interceptedMouseDownRef.current = false;
        e.stopPropagation();
        e.preventDefault();
      }
    };

    const handlePointerMove = (e: PointerEvent) => {
      const invertMagnet = e.ctrlKey || e.metaKey;
      if (invertMagnetRef.current !== invertMagnet) {
        invertMagnetRef.current = invertMagnet;
        applyCrosshairOptions();
      }

      const geom = getGeometryContext();
      if (!geom) return;

      const { x, y } = getPaneLocalCoords(e.clientX, e.clientY);
      const clampedX = Math.max(0, Math.min(geom.paneWidth, x));
      const clampedY = Math.max(0, Math.min(geom.paneHeight, y));
      lastPointerPaneYRef.current = isInsidePane(geom, x, y) ? y : null;
      // [TV-NAV] Alt bant (zaman ekseninin üstündeki ~110px) → gezinme butonlarını göster.
      // [TV-NAV | kullanıcı geri bildirimi 2026-11-27] Butonlar yalnız imleç alttaki tarih (zaman ekseni)
      // şeridine girince çıkar; şeritten butonlara çıkarken kaybolmasın diye buton bandı da sayılır.
      {
        const navTimeAxisH = chartRef.current?.timeScale().height() ?? 28;
        const navTop = geom.paneHeight - 46;
        const navCx = (chartRef.current?.priceScale('left').width() ?? 0) + geom.paneWidth / 2;
        // [W1-D | alt pane] Seasonal gibi alt bölmeler varsa zaman ekseni onların altındadır.
        const navAxisTop = geom.paneHeight + subPanesHeight(chartRef.current);
        const inTimeAxis =
          x >= 0 && x <= geom.paneWidth && y > navAxisTop && y <= navAxisTop + navTimeAxisH;
        const overPillBand =
          navPillRef.current.visible &&
          y >= navTop - 6 &&
          y <= geom.paneHeight &&
          Math.abs(x + (chartRef.current?.priceScale('left').width() ?? 0) - navCx) <= 120;
        updateNavPill(isActiveRef.current !== false && (inTimeAxis || overPillBand), navCx, navTop);
      }
      // [MAGNET-V2 | spec §1.4] Son imleç konumu + modifier'lar (klavye ile önizleme yenileme için).
      lastPointerCss.current = isInsidePane(geom, x, y)
        ? { x, y, clientX: e.clientX, clientY: e.clientY }
        : null;
      shiftPressedRef.current = e.shiftKey;
      if (e.pointerType) lastPointerTypeRef.current = toPointerDeviceType(e.pointerType);

      // 0. Bar Replay Phase A ("Select bar") cut-cursor snapping
      if (replayEngineRef.current.isSelectingBar()) {
        priceAlertsPrimitiveRef.current?.handlePointerMove(-10000, -10000);
        if (isInsidePane(geom, x, y)) {
          replayEngineRef.current.getCutCursorPrimitive().snapToPointerX(x);
          setCursorDirect('crosshair');
        } else {
          replayEngineRef.current.getCutCursorPrimitive().setHoverTime(null);
          setCursorDirect('default');
        }
        return;
      }

      // [SIM-NI-03 | sim-6 H1] Alarm çizgisi sürükleme: canlı önizleme (kalıcılaştırma pointerup'ta).
      const alertDrag = dragSessionRef.current;
      if (alertDrag && alertDrag.kind === 'price-alert') {
        const alertPrim = priceAlertsPrimitiveRef.current;
        if (!alertPrim) return;
        if (!alertDrag.didMove && Math.abs(y - alertDrag.startY) < ALERT_DRAG_THRESHOLD_PX) {
          return; // tıklama eşiği
        }
        alertDrag.didMove = true;
        const previewPrice = alertPrim.priceAtY(clampedY);
        if (previewPrice !== null) {
          alertPrim.setDragPreview(alertDrag.alertId, previewPrice);
        }
        setCursorDirect('ns-resize');
        return;
      }

      // 1. Active Brush Stroke (getCoalescedEvents + shouldAcceptBrushPoint)
      const brushSession = brushSessionRef.current;
      if (brushSession) {
        const coalesced =
          typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [];
        const events = coalesced.length > 0 ? coalesced : [e];
        let added = false;

        for (const ev of events) {
          const local = getPaneLocalCoords(ev.clientX, ev.clientY);
          const cx = Math.max(0, Math.min(geom.paneWidth, local.x));
          const cy = Math.max(0, Math.min(geom.paneHeight, local.y));
          if (!shouldAcceptBrushPoint(brushSession.lastX, brushSession.lastY, cx, cy, 6.25)) {
            continue;
          }
          const pt = resolveChartPoint(geom, cx, cy, 'off');
          if (!pt) continue;
          brushSession.rawPixelPoints.push({ x: cx, y: cy, time: pt.time, price: pt.price });
          brushSession.anchorPoints.push({ time: pt.time, price: pt.price });
          brushSession.lastX = cx;
          brushSession.lastY = cy;
          added = true;
        }

        if (added) {
          const lastAnchor =
            brushSession.anchorPoints[brushSession.anchorPoints.length - 1];
          previewRef.current = {
            tool: 'brush',
            x: brushSession.lastX,
            y: brushSession.lastY,
            time: lastAnchor.time,
            price: lastAnchor.price,
            wasSnapped: false,
            // [BRUSH-PREVIEW | 2026-11-30] Önizleme, bırakınca oluşacak çizimle aynı noktaları kullanır
            // (aynı RDP sadeleştirmesi); ham noktalar dalgalı/kırık görünüyordu.
            brushPoints: simplifyPointsRDP(brushSession.rawPixelPoints, 1.5).map((p) => ({
              time: p.time,
              price: p.price,
            })),
          };
          scheduleOverlayRedraw();
        }
        return;
      }

      // [2026-11-28] Ctrl + sürükle alan seçimi
      const selRect = selectRectRef.current;
      if (selRect) {
        selRect.endX = clampedX;
        selRect.endY = clampedY;
        zoomPreviewRef.current = { ...selRect, variant: 'select' };
        scheduleOverlayRedraw();
        return;
      }

      // 2. Active Area Zoom Selection
      const zoomSession = zoomSessionRef.current;
      if (zoomSession) {
        zoomSession.endX = clampedX;
        zoomSession.endY = clampedY;
        zoomPreviewRef.current = { ...zoomSession };
        setCursorDirect('crosshair');
        scheduleOverlayRedraw();
        return;
      }

      // 3. Active Ruler / Measure Drag or Tool Preview
      const measureSession = measureSessionRef.current;
      if (measureSession) {
        const snapped = resolveWithModifiers(geom, clampedX, clampedY, invertMagnet);
        if (snapped) {
          measurePreviewRef.current = {
            startTime: measureSession.startTime,
            startPrice: measureSession.startPrice,
            endTime: snapped.time,
            endPrice: snapped.price,
            startX: measureSession.startX,
            startY: measureSession.startY,
            endX: snapped.snappedX,
            endY: snapped.snappedY,
          };
          setCursorDirect('crosshair');
          scheduleOverlayRedraw();
        }
        return;
      }

      // 4. Active Drawing Repositioning / Resizing (zero React re-renders during drag)
      // [SIM-NI-03] 'price-alert' oturumu yukarıda ele alındı; burada yalnızca çizim oturumları.
      const drag = dragSessionRef.current as DrawingDragSession | null;
      if (drag) {
        let nextDrawings: ChartDrawing[] | null = null;

        if (drag.kind === 'hline') {
          // [MAGNET-V2 | spec §1.5] Yatay çizgi tek fiyat çapası: gövde sürüklemesinde mıknatıs açık kalır.
          const snapped = resolveWithModifiers(geom, clampedX, clampedY, invertMagnet, {
            toolKind: 'hline',
            interactionMode: 'drag-body',
            isSinglePriceLineTool: true,
          });
          if (!snapped) return;
          nextDrawings = drawingsRef.current.map((d) =>
            d.id === drag.drawingId && d.type === 'hline'
              ? { ...d, price: snapped.price }
              : d
          );
        } else if (drag.kind === 'vline') {
          const snapped = resolveWithModifiers(geom, clampedX, clampedY, invertMagnet);
          if (!snapped) return;
          nextDrawings = drawingsRef.current.map((d) =>
            d.id === drag.drawingId && d.type === 'vline'
              ? { ...d, time: snapped.time }
              : d
          );
        } else if (drag.kind === 'hray') {
          const targetCoords = e.shiftKey
            ? constrainAxisDelta(drag.startMouseX, drag.startMouseY, clampedX, clampedY)
            : { x: clampedX, y: clampedY };
          const snapped = resolveWithModifiers(
            geom,
            targetCoords.x,
            targetCoords.y,
            invertMagnet
          );
          if (!snapped) return;
          const tfSec = TIMEFRAME_SECONDS[timeframeRef.current];
          nextDrawings = drawingsRef.current.map((d) =>
            d.id === drag.drawingId && d.type === 'hray'
              ? {
                  ...d,
                  startTime: snapped.time,
                  endTime: snapped.time + tfSec,
                  startPrice: snapped.price,
                  endPrice: snapped.price,
                }
              : d
          );
        } else if (drag.kind === 'two-point-handle') {
          let snapped = resolveWithModifiers(geom, clampedX, clampedY, invertMagnet, {
            interactionMode: 'drag-anchor',
          });
          // [MAGNET-V2 | spec §1.5/§1.7] Tutamaç sürüklemede Shift açı kilidi mıknatısa baskın.
          if (e.shiftKey) {
            const locked = resolveAngleLockedPoint(
              geom,
              { time: drag.fixedTime, price: drag.fixedPrice },
              clampedX,
              clampedY,
              'angle45'
            );
            if (locked) snapped = locked;
          }
          if (!snapped) return;
          nextDrawings = drawingsRef.current.map((d) => {
            if (
              d.id !== drag.drawingId ||
              (d.type !== 'trendline' && d.type !== 'ray')
            ) {
              return d;
            }
            return drag.handle === 'p1'
              ? { ...d, startTime: snapped.time, startPrice: snapped.price }
              : { ...d, endTime: snapped.time, endPrice: snapped.price };
          });
        } else if (drag.kind === 'group-body') {
          const t1 = resolveXToTime(geom, clampedX);
          const p1 = geom.series.coordinateToPrice(clampedY as Coordinate);
          if (t1 === null || p1 === null) return;
          const dt = t1 - drag.startTime;
          const dp = p1 - drag.startPrice;
          nextDrawings = drag.initialSnapshot.map((d) => (drag.ids.has(d.id) && !d.locked ? shiftDrawing(d, dt, dp) : d));
        } else if (drag.kind === 'two-point-body') {
          // [MAGNET-V2 | spec §1.5] Gövde sürükleme: katı öteleme (mıknatıs yok); Shift + 10px deadzone → tek eksen.
          const { dx, dy } = constrainBodyDragDelta(
            clampedX - drag.startMouseX,
            clampedY - drag.startMouseY,
            e.shiftKey
          );
          const newStartTime = resolveXToTime(geom, drag.origX1 + dx);
          const newEndTime = resolveXToTime(geom, drag.origX2 + dx);
          const newStartPrice = geom.series.coordinateToPrice((drag.origY1 + dy) as Coordinate);
          const newEndPrice = geom.series.coordinateToPrice((drag.origY2 + dy) as Coordinate);
          if (
            newStartTime === null ||
            newEndTime === null ||
            newStartPrice === null ||
            newEndPrice === null
          ) {
            return;
          }
          nextDrawings = drawingsRef.current.map((d) =>
            d.id === drag.drawingId && (d.type === 'trendline' || d.type === 'ray')
              ? {
                  ...d,
                  startTime: newStartTime,
                  endTime: newEndTime,
                  startPrice: newStartPrice,
                  endPrice: newEndPrice,
                }
              : d
          );
        } else if (drag.kind === 'fib-handle') {
          const snapped = resolveWithModifiers(geom, clampedX, clampedY, invertMagnet);
          if (!snapped) return;
          nextDrawings = drawingsRef.current.map((d) => {
            if (
              d.id !== drag.drawingId ||
              (d.type !== 'fib_retracement' && d.type !== 'fib_extension')
            ) {
              return d;
            }
            if (drag.handle === 'p1') {
              return { ...d, startTime: snapped.time, startPrice: snapped.price };
            }
            if (drag.handle === 'p2') {
              return { ...d, endTime: snapped.time, endPrice: snapped.price };
            }
            return { ...d, extTime: snapped.time, extPrice: snapped.price };
          });
        } else if (drag.kind === 'fib-body') {
          // [MAGNET-V2 | spec §1.5] Gövde sürükleme: katı öteleme (mıknatıs yok); Shift + 10px deadzone → tek eksen.
          const { dx, dy } = constrainBodyDragDelta(
            clampedX - drag.startMouseX,
            clampedY - drag.startMouseY,
            e.shiftKey
          );
          const newStartTime = resolveXToTime(geom, drag.origX1 + dx);
          const newEndTime = resolveXToTime(geom, drag.origX2 + dx);
          const newStartPrice = geom.series.coordinateToPrice((drag.origY1 + dy) as Coordinate);
          const newEndPrice = geom.series.coordinateToPrice((drag.origY2 + dy) as Coordinate);
          if (
            newStartTime === null ||
            newEndTime === null ||
            newStartPrice === null ||
            newEndPrice === null
          ) {
            return;
          }
          let newExtTime: number | undefined;
          let newExtPrice: number | undefined;
          if (drag.origX3 !== undefined && drag.origY3 !== undefined) {
            const et = resolveXToTime(geom, drag.origX3 + dx);
            const ep = geom.series.coordinateToPrice((drag.origY3 + dy) as Coordinate);
            if (et === null || ep === null) return;
            newExtTime = et;
            newExtPrice = ep;
          }
          nextDrawings = drawingsRef.current.map((d) =>
            d.id === drag.drawingId &&
            (d.type === 'fib_retracement' || d.type === 'fib_extension')
              ? {
                  ...d,
                  startTime: newStartTime,
                  endTime: newEndTime,
                  startPrice: newStartPrice,
                  endPrice: newEndPrice,
                  ...(d.type === 'fib_extension' &&
                  newExtTime !== undefined &&
                  newExtPrice !== undefined
                    ? { extTime: newExtTime, extPrice: newExtPrice }
                    : {}),
                }
              : d
          );
        } else if (drag.kind === 'rect-body') {
          // [MAGNET-V2 | spec §1.5] Gövde sürükleme: katı öteleme (mıknatıs yok); Shift + 10px deadzone → tek eksen.
          const { dx, dy } = constrainBodyDragDelta(
            clampedX - drag.startMouseX,
            clampedY - drag.startMouseY,
            e.shiftKey
          );
          const newStart = resolveXToTime(geom, drag.origX1 + dx);
          const newEnd = resolveXToTime(geom, drag.origX2 + dx);
          const newStartPrice = geom.series.coordinateToPrice((drag.origY1 + dy) as Coordinate);
          const newEndPrice = geom.series.coordinateToPrice((drag.origY2 + dy) as Coordinate);
          if (
            newStart === null ||
            newEnd === null ||
            newStartPrice === null ||
            newEndPrice === null
          ) {
            return;
          }
          nextDrawings = drawingsRef.current.map((d) =>
            d.id === drag.drawingId && d.type === 'rectangle'
              ? {
                  ...d,
                  startTime: newStart,
                  endTime: newEnd,
                  startPrice: newStartPrice,
                  endPrice: newEndPrice,
                }
              : d
          );
        } else if (drag.kind === 'rect-edge-or-corner') {
          const h = drag.handle;
          if (h === 'n' || h === 's') {
            const snapped = resolveWithModifiers(geom, clampedX, clampedY, invertMagnet);
            if (!snapped) return;
            nextDrawings = drawingsRef.current.map((d) =>
              d.id === drag.drawingId && d.type === 'rectangle'
                ? {
                    ...d,
                    startTime: drag.leftTime,
                    endTime: drag.rightTime,
                    startPrice: h === 'n' ? drag.bottomPrice : drag.topPrice,
                    endPrice: snapped.price,
                  }
                : d
            );
          } else if (h === 'w' || h === 'e') {
            const snapped = resolveWithModifiers(geom, clampedX, clampedY, invertMagnet);
            if (!snapped) return;
            nextDrawings = drawingsRef.current.map((d) =>
              d.id === drag.drawingId && d.type === 'rectangle'
                ? {
                    ...d,
                    startTime: h === 'w' ? drag.rightTime : drag.leftTime,
                    endTime: snapped.time,
                    startPrice: drag.topPrice,
                    endPrice: drag.bottomPrice,
                  }
                : d
            );
          } else {
            const fixedTime =
              h === 'nw' || h === 'sw' ? drag.rightTime : drag.leftTime;
            const fixedPrice =
              h === 'nw' || h === 'ne' ? drag.bottomPrice : drag.topPrice;
            const snapped = resolveConstrainedSecondPoint(
              geom,
              'rectangle',
              { time: fixedTime, price: fixedPrice },
              clampedX,
              clampedY,
              e.shiftKey,
              invertMagnet
            );
            if (!snapped) return;
            nextDrawings = drawingsRef.current.map((d) =>
              d.id === drag.drawingId && d.type === 'rectangle'
                ? {
                    ...d,
                    startTime: fixedTime,
                    startPrice: fixedPrice,
                    endTime: snapped.time,
                    endPrice: snapped.price,
                  }
                : d
            );
          }
        } else if (drag.kind === 'position-body') {
          const { dx, dy } = constrainBodyDragDelta(
            clampedX - drag.startMouseX,
            clampedY - drag.startMouseY,
            e.shiftKey
          );
          const newStart = resolveXToTime(geom, drag.origXL + dx);
          const newEnd = resolveXToTime(geom, drag.origXR + dx);
          const pE = geom.series.coordinateToPrice((drag.origYEntry + dy) as Coordinate);
          const pT = geom.series.coordinateToPrice((drag.origYTarget + dy) as Coordinate);
          const pS = geom.series.coordinateToPrice((drag.origYStop + dy) as Coordinate);
          if (newStart === null || newEnd === null || pE === null || pT === null || pS === null) return;
          nextDrawings = drawingsRef.current.map((d) =>
            d.id === drag.drawingId && (d.type === 'long_position' || d.type === 'short_position')
              ? { ...d, startTime: newStart, endTime: newEnd, entryPrice: pE, targetPrice: pT, stopPrice: pS }
              : d
          );
        } else if (drag.kind === 'position-handle') {
          const snapped = resolveWithModifiers(geom, clampedX, clampedY, invertMagnet);
          if (!snapped) return;
          const h = drag.handle;
          nextDrawings = drawingsRef.current.map((d) => {
            if (d.id !== drag.drawingId || (d.type !== 'long_position' && d.type !== 'short_position')) {
              return d;
            }
            const isLong = d.type === 'long_position';
            const above = (a: number, b: number) => (isLong ? a > b : a < b);
            if (h === 'target') {
              return above(snapped.price, d.entryPrice) ? { ...d, targetPrice: snapped.price } : d;
            }
            if (h === 'stop') {
              return above(d.entryPrice, snapped.price) ? { ...d, stopPrice: snapped.price } : d;
            }
            if (h === 'end') {
              return snapped.time > d.startTime ? { ...d, endTime: snapped.time } : d;
            }
            // entry: giriş fiyatı ve zamanı; hedef/stop yerinde kalır
            const okPrice =
              above(d.targetPrice, snapped.price) && above(snapped.price, d.stopPrice);
            return {
              ...d,
              entryPrice: okPrice ? snapped.price : d.entryPrice,
              startTime: snapped.time < d.endTime ? snapped.time : d.startTime,
            };
          });
        } else if (drag.kind === 'brush-body') {
          // [MAGNET-V2 | spec §1.5] Gövde sürükleme: katı öteleme (mıknatıs yok); Shift + 10px deadzone → tek eksen.
          const { dx, dy } = constrainBodyDragDelta(
            clampedX - drag.startMouseX,
            clampedY - drag.startMouseY,
            e.shiftKey
          );
          const newPts: DrawingAnchorPoint[] = [];
          for (const op of drag.origPoints) {
            const nt = resolveXToTime(geom, op.x + dx);
            const np = geom.series.coordinateToPrice((op.y + dy) as Coordinate);
            if (nt === null || np === null) return;
            newPts.push({ time: nt, price: np });
          }
          nextDrawings = drawingsRef.current.map((d) =>
            d.id === drag.drawingId && d.type === 'brush'
              ? { ...d, points: newPts }
              : d
          );
        } else if (drag.kind === 'text-body') {
          // [MAGNET-V2 | spec §1.5] Gövde sürükleme: katı öteleme (mıknatıs yok); Shift + 10px deadzone → tek eksen.
          const { dx, dy } = constrainBodyDragDelta(
            clampedX - drag.startMouseX,
            clampedY - drag.startMouseY,
            e.shiftKey
          );
          const nt = resolveXToTime(geom, drag.origX + dx);
          const np = geom.series.coordinateToPrice((drag.origY + dy) as Coordinate);
          if (nt === null || np === null) return;
          nextDrawings = drawingsRef.current.map((d) =>
            d.id === drag.drawingId && d.type === 'text'
              ? { ...d, time: nt, price: np }
              : d
          );
        }

        if (nextDrawings) {
          drag.didMove = true;
          drawingsRef.current = nextDrawings;
          scheduleOverlayRedraw();
        }
        return;
      }

      // Live drawing preview while an armed drawing tool is active
      const tool = activeToolRef.current;
      const isArmedTool =
        tool === 'hline' ||
        tool === 'vline' ||
        tool === 'hray' ||
        tool === 'trendline' ||
        tool === 'ray' ||
        tool === 'fib_retracement' ||
        tool === 'fib_extension' ||
        tool === 'rectangle' ||
        tool === 'long_position' ||
        tool === 'short_position' ||
        tool === 'brush' ||
        tool === 'text' ||
        tool === 'measure' ||
        tool === 'zoom';

      if (isArmedTool) {
        if (!isInsidePane(geom, x, y)) {
          if (previewRef.current) {
            previewRef.current = null;
            scheduleOverlayRedraw();
          }
          setCursorDirect('default');
          return;
        }
        setCursorDirect(tool === 'text' ? 'text' : 'crosshair');

        if (tool === 'zoom' || tool === 'measure' || tool === 'brush' || tool === 'text') {
          if (previewRef.current) {
            previewRef.current = null;
            scheduleOverlayRedraw();
          }
          return;
        }

        // [MAGNET-V2 | spec §1.4, QA #2] Dikdörtgen dahil ilk tık öncesi de önizleme hesaplanır: snap
        // halkası + fiyat etiketi görünür (drawPreview ilk köşeden önce kutu çizmez).
        const anchorState = multiAnchorRef.current;
        let snapped: ReturnType<typeof resolveChartPoint> = null;
        if (
          anchorState &&
          anchorState.tool === tool &&
          !anchorState.anchor2 &&
          (tool === 'trendline' || tool === 'ray' || tool === 'rectangle')
        ) {
          snapped = resolveConstrainedSecondPoint(
            geom,
            anchorState.tool,
            anchorState.anchor1,
            x,
            y,
            e.shiftKey,
            invertMagnet
          );
        } else {
          snapped = resolveWithModifiers(geom, x, y, invertMagnet);
        }

        if (snapped) {
          previewRef.current = {
            tool,
            x: snapped.snappedX,
            y: snapped.snappedY,
            time: snapped.time,
            price: snapped.price,
            wasSnapped: snapped.wasSnapped,
            anchor1:
              anchorState && anchorState.tool === tool
                ? {
                    time: anchorState.anchor1.time,
                    price: anchorState.anchor1.price,
                  }
                : undefined,
            anchor2:
              anchorState && anchorState.tool === tool && anchorState.anchor2
                ? {
                    time: anchorState.anchor2.time,
                    price: anchorState.anchor2.price,
                  }
                : undefined,
            rectAnchor:
              tool === 'rectangle' && anchorState?.tool === 'rectangle'
                ? {
                    time: anchorState.anchor1.time,
                    price: anchorState.anchor1.price,
                  }
                : undefined,
            useLogScale: isLogScaleRef.current,
          };
          scheduleOverlayRedraw();
        }
        return;
      }

      if (previewRef.current) {
        previewRef.current = null;
        scheduleOverlayRedraw();
      }

      // Hover hit-testing in cursor/crosshair mode (zero React re-renders!)
      const alertHoverHit = isInsidePane(geom, x, y)
        ? (priceAlertsPrimitiveRef.current?.handlePointerMove(x, y) ?? null)
        : (priceAlertsPrimitiveRef.current?.handlePointerMove(-10000, -10000), null);

      if (alertHoverHit?.overDelete) {
        if (hoveredIdRef.current !== null) {
          hoveredIdRef.current = null;
          scheduleOverlayRedraw();
        }
        setCursorDirect('pointer');
        return;
      }

      if (isInsidePane(geom, x, y) && !hiddenRef.current && !lockedRef.current) {
        const hit = hitTestDrawings(drawingsRef.current, geom, x, y, {
          selectedId: selectedIdRef.current,
          includeLocked: false,
          useLogScale: isLogScaleRef.current,
          timeframe: timeframeRef.current,
        });
        if (hit) {
          if (hoveredIdRef.current !== hit.id) {
            hoveredIdRef.current = hit.id;
            scheduleOverlayRedraw();
          }
          setCursorDirect(hit.cursor);
          return;
        }
      }

      if (hoveredIdRef.current !== null) {
        hoveredIdRef.current = null;
        scheduleOverlayRedraw();
      }
      if (alertHoverHit) {
        // [SIM-NI-03 | sim-6 H1] Çizgi gövdesinde 'ns-resize' (sürüklenebilir), kapsülde 'pointer'.
        setCursorDirect(alertHoverHit.cursor);
        return;
      }
      setCursorDirect(tool === 'cursor' ? 'default' : 'crosshair');
    };

    const handlePointerUp = (e: PointerEvent) => {
      // [2026-11-29] Sağ tuşun bırakılması çizimi tamamlamasın (sağ tık = iptal, contextmenu'de).
      if (e.button === 2) return;
      interceptedMouseDownRef.current = false;

      // [SIM-NI-03 | sim-6 H1, sim-9 Feature-C] Alarm sürüklemesini bitir: hareket varsa updateAlert ile kalıcılaştır,
      // yoksa tıklama = düzenleme modalı.
      const alertDrag = dragSessionRef.current;
      if (alertDrag && alertDrag.kind === 'price-alert') {
        const alertPrim = priceAlertsPrimitiveRef.current;
        const preview = alertPrim?.getDragPreview() ?? null;
        alertPrim?.setDragPreview(alertDrag.alertId, null);
        dragSessionRef.current = null;
        if (alertDrag.didMove) {
          // Sürükleme sırasında alarm silinir/tetiklenirse setAlerts önizlemeyi temizler → preview null → kaydetme yok.
          if (
            preview &&
            preview.alertId === alertDrag.alertId &&
            preview.price !== alertDrag.origPrice
          ) {
            const updated = alertEngineRef.current.updateAlert(alertDrag.alertId, {
              targetPrice: preview.price,
            });
            // Aynı tick'te senkron yeniden besle → eski fiyata bir kare geri sıçrama olmaz.
            alertPrim?.setAlerts(
              alertEngineRef.current.getActiveAlertsForSymbol(symbolRef.current)
            );
            if (updated) {
              showToastRef.current(
                `Alarm ${formatPriceWithSettings(
                  preview.price,
                  updated.symbol,
                  activeSettingsRef.current
                )} seviyesine taşındı`,
                'success'
              );
            } else {
              showToastRef.current('Alarm güncellenemedi', 'error');
            }
          }
        } else {
          const alert = alertPrim?.getAlertById(alertDrag.alertId) ?? null;
          if (alert) openEditAlertRef.current(alert);
        }
        const tool = activeToolRef.current;
        setCursorDirect(tool === 'cursor' ? 'default' : 'crosshair');
        return;
      }

      // 1. Finish Brush stroke via RDP simplification
      const brushSession = brushSessionRef.current;
      if (brushSession) {
        brushSessionRef.current = null;
        previewRef.current = null;
        const simplified = simplifyPointsRDP(brushSession.rawPixelPoints, 1.5);
        const anchorPoints = simplified.map((p) => ({ time: p.time, price: p.price }));
        if (anchorPoints.length >= 1) {
          const created = createDefaultDrawing('brush', {
            symbol: symbolRef.current,
            time: anchorPoints[0].time,
            price: anchorPoints[0].price,
            points: anchorPoints,
            theme: themeRef.current,
          });
          commitDrawings([...drawingsRef.current, created]);
          setSelectedDrawingId(created.id);
        }
        finishDrawingToolUse();
        scheduleOverlayRedraw();
        return;
      }

      // 2. Finish Area Zoom (>= 12x12 px selection + >= 8px vertical price lock)
      const zoomSession = zoomSessionRef.current;
      if (zoomSession) {
        zoomSessionRef.current = null;
        zoomPreviewRef.current = null;

        const geom = getGeometryContext();
        const chart = chartRef.current;
        if (geom && chart) {
          const { x, y } = getPaneLocalCoords(e.clientX, e.clientY);
          const endX = Math.max(0, Math.min(geom.paneWidth, x));
          const endY = Math.max(0, Math.min(geom.paneHeight, y));
          const dx = Math.abs(endX - zoomSession.startX);
          const dy = Math.abs(endY - zoomSession.startY);

          if (dx >= 12 && dy >= 12) {
            const timeScale = chart.timeScale();
            const rightScale = chart.priceScale('right');
            const prevLogical = timeScale.getVisibleLogicalRange();
            const prevAutoScale = rightScale.options().autoScale;
            const prevPriceRange = rightScale.getVisibleRange();

            const minX = Math.min(zoomSession.startX, endX);
            const maxX = Math.max(zoomSession.startX, endX);
            const lFrom = timeScale.coordinateToLogical(minX as Coordinate);
            const lTo = timeScale.coordinateToLogical(maxX as Coordinate);

            if (lFrom !== null && lTo !== null && lTo > lFrom) {
              if (prevLogical) {
                zoomHistoryStackRef.current.push({
                  logicalRange: { from: prevLogical.from, to: prevLogical.to },
                  priceRange: prevPriceRange
                    ? { from: prevPriceRange.from, to: prevPriceRange.to }
                    : null,
                  wasAutoScale: prevAutoScale,
                });
                if (zoomHistoryStackRef.current.length > MAX_ZOOM_HISTORY) {
                  zoomHistoryStackRef.current.shift();
                }
                setCanZoomOut(zoomHistoryStackRef.current.length > 0);
              }

              timeScale.setVisibleLogicalRange({ from: lFrom, to: lTo });

              if (dy >= 8) {
                const topY = Math.min(zoomSession.startY, endY);
                const botY = Math.max(zoomSession.startY, endY);
                const pTop = geom.series.coordinateToPrice(topY as Coordinate);
                const pBot = geom.series.coordinateToPrice(botY as Coordinate);
                if (pTop !== null && pBot !== null && Math.abs(pTop - pBot) > 0) {
                  rightScale.setAutoScale(false);
                  rightScale.setVisibleRange({
                    from: Math.min(pTop, pBot),
                    to: Math.max(pTop, pBot),
                  });
                }
              }
              finishDrawingToolUse();
            }
          }
        }
        scheduleOverlayRedraw();
        return;
      }

      // 3. Finish Ruler / Measure drag
      const measureSession = measureSessionRef.current;
      if (measureSession) {
        const { x, y } = getPaneLocalCoords(e.clientX, e.clientY);
        const dragDist = Math.hypot(
          x - measureSession.startX,
          y - measureSession.startY
        );
        if (measureSession.mode === 'shift-drag') {
          measureSessionRef.current = null;
          if (dragDist >= 4) {
            measureFrozenRef.current = true;
          } else {
            measurePreviewRef.current = null;
            measureFrozenRef.current = false;
          }
          scheduleOverlayRedraw();
          return;
        }
        if (measureSession.mode === 'tool' && dragDist >= 6) {
          measureSessionRef.current = null;
          measureFrozenRef.current = true;
          finishDrawingToolUse();
          scheduleOverlayRedraw();
          return;
        }
      }

      // [2026-11-28] Alan seçimini bitir. [SELECT-RECT | 2026-11-30] Burak: alanın içindeki her şey seçilsin.
      // Önceden yalnız uç noktası kutuda olan çizim seçiliyordu (sağa uzayan bölge/çizgi kutudan geçse de
      // seçilmiyordu). Artık çizimin ekrandaki kapladığı alan (uzatmalar dahil) kutuyla kesişiyorsa seçilir.
      const selRectUp = selectRectRef.current;
      if (selRectUp) {
        selectRectRef.current = null;
        zoomPreviewRef.current = null;
        const geomS = getGeometryContext();
        const x1 = Math.min(selRectUp.startX, selRectUp.endX);
        const x2 = Math.max(selRectUp.startX, selRectUp.endX);
        const y1 = Math.min(selRectUp.startY, selRectUp.endY);
        const y2 = Math.max(selRectUp.startY, selRectUp.endY);
        const picked = new Set<string>();
        if (geomS && (x2 - x1 > 3 || y2 - y1 > 3)) {
          for (const d of drawingsRef.current) {
            if (!isDrawingVisibleInTimeframe(d, timeframeRef.current)) continue;
            const pts = drawingScreenPoints(
              d,
              (t) => resolveTimeToX(geomS, t),
              (p) => geomS.series.priceToCoordinate(p)
            );
            const xs = pts.map((p) => p.x).filter((v): v is number => v !== null && Number.isFinite(v));
            const ys = pts.map((p) => p.y).filter((v): v is number => v !== null && Number.isFinite(v));
            if (xs.length === 0 && ys.length === 0) continue;
            const ext = d as { extendLeft?: boolean; extendRight?: boolean };
            // hline: x yok → tüm genişlik; vline: y yok → tüm yükseklik.
            const minX = ext.extendLeft || xs.length === 0 ? 0 : Math.min(...xs);
            const maxX = ext.extendRight || xs.length === 0 ? geomS.paneWidth : Math.max(...xs);
            const minY = ys.length === 0 ? 0 : Math.min(...ys);
            const maxY = ys.length === 0 ? geomS.paneHeight : Math.max(...ys);
            const intersects = minX <= x2 && maxX >= x1 && minY <= y2 && maxY >= y1;
            if (intersects) picked.add(d.id);
          }
        }
        multiSelRef.current = picked;
        const primary = [...picked].pop() ?? null;
        selectedIdRef.current = primary;
        setSelectedDrawingId(primary);
        scheduleOverlayRedraw();
        return;
      }

      // 4. Commit completed drag edit
      // [SIM-NI-03] 'price-alert' oturumu yukarıda bitirildi; burada yalnızca çizim oturumları.
      const drag = dragSessionRef.current as DrawingDragSession | null;
      if (drag) {
        dragSessionRef.current = null;
        if (drag.didMove) {
          const updated = drawingsRef.current.map((d) =>
            d.id === drag.drawingId ? { ...d, updatedAt: Date.now() } : d
          );
          commitDrawings(updated, drag.initialSnapshot);
        }
        return;
      }

      // 5. Support drag-release completion for 2-point & A->B fib_extension tools
      const anchorState = multiAnchorRef.current;
      if (anchorState && activeToolRef.current === anchorState.tool) {
        const geom = getGeometryContext();
        if (!geom) return;
        const { x, y } = getPaneLocalCoords(e.clientX, e.clientY);
        const clampedX = Math.max(0, Math.min(geom.paneWidth, x));
        const clampedY = Math.max(0, Math.min(geom.paneHeight, y));
        const invertMagnet = e.ctrlKey || e.metaKey;

        if (!anchorState.anchor2) {
          const dragDist = Math.hypot(
            clampedX - anchorState.anchor1.startX,
            clampedY - anchorState.anchor1.startY
          );
          const minDragDist = anchorState.tool === 'rectangle' ? 24 : 6;
          if (dragDist >= minDragDist) {
            if (anchorState.tool === 'fib_extension') {
              const snapped = resolveWithModifiers(
                geom,
                clampedX,
                clampedY,
                invertMagnet
              );
              if (snapped) {
                const anchor2 = {
                  time: snapped.time,
                  price: snapped.price,
                  startX: clampedX,
                  startY: clampedY,
                };
                multiAnchorRef.current = { ...anchorState, anchor2 };
                previewRef.current = {
                  tool: 'fib_extension',
                  x: snapped.snappedX,
                  y: snapped.snappedY,
                  time: snapped.time,
                  price: snapped.price,
                  wasSnapped: snapped.wasSnapped,
                  anchor1: {
                    time: anchorState.anchor1.time,
                    price: anchorState.anchor1.price,
                  },
                  anchor2: { time: anchor2.time, price: anchor2.price },
                  useLogScale: isLogScaleRef.current,
                };
                scheduleOverlayRedraw();
              }
            } else {
              const snapped = resolveConstrainedSecondPoint(
                geom,
                anchorState.tool,
                anchorState.anchor1,
                clampedX,
                clampedY,
                e.shiftKey,
                invertMagnet
              );
              if (snapped) {
                commitTwoPointDrawing(anchorState.tool, anchorState.anchor1, {
                  time: snapped.time,
                  price: snapped.price,
                });
              }
            }
          }
        }
      }
    };

    const handlePointerCancel = () => {
      // [SIM-NI-03 | sim-6 H1] pointercancel alarm sürüklemesini güncelleme yapmadan iptal eder.
      cancelAlertDragRef.current();
      interceptedMouseDownRef.current = false;
      brushSessionRef.current = null;
      zoomSessionRef.current = null;
      zoomPreviewRef.current = null;
      if (measureSessionRef.current?.mode === 'shift-drag') {
        measureSessionRef.current = null;
        measurePreviewRef.current = null;
      }
      const cancelledDrag = dragSessionRef.current;
      if (cancelledDrag && cancelledDrag.kind !== 'price-alert') {
        drawingsRef.current = cancelledDrag.initialSnapshot;
        dragSessionRef.current = null;
      }
      scheduleOverlayRedraw();
    };

    const handleDoubleClickCapture = (e: MouseEvent) => {
      const targetEl = e.target as HTMLElement | null;
      if (
        isUiOverlayTarget(targetEl) ||
        createAlertModalOpenRef.current ||
        replayEngineRef.current.isSelectingBar()
      ) {
        return;
      }
      const geom = getGeometryContext();
      if (!geom) {
        scheduleOverlayRedraw();
        return;
      }

      const { x, y } = getPaneLocalCoords(e.clientX, e.clientY);
      // [TV-NAV | kullanıcı geri bildirimi 2026-11-27] Fiyat eksenine çift tık: TradingView gibi fiyat
      // ölçeği otomatiğe döner, grafik dikeyde kendini ortalar (manuel fiyat zoom geçmişi temizlenir).
      if ((x > geom.paneWidth || x < 0) && y >= 0 && y <= geom.paneHeight) {
        e.stopPropagation();
        e.preventDefault();
        // [TV-NAV | kullanıcı isteği 2026-11-27] Çift tık doğrudan "Grafik görünümünü sıfırla" (Alt+R).
        handleResetViewRef.current();
        return;
      }
      if (isInsidePane(geom, x, y) && !hiddenRef.current) {
        const hit = hitTestDrawings(drawingsRef.current, geom, x, y, {
          selectedId: selectedIdRef.current,
          includeLocked: true,
          useLogScale: isLogScaleRef.current,
          timeframe: timeframeRef.current,
        });
        if (hit) {
          const drawing = drawingsRef.current.find((d) => d.id === hit.id);
          if (drawing) {
            e.stopPropagation();
            e.preventDefault();
            setSelectedDrawingId(drawing.id);

            if (drawing.type === 'text' && !drawing.locked && !lockedRef.current) {
              setPropertiesPopover(null);
              setInlineEditor({
                mode: 'edit',
                drawing,
                draftText: drawing.text,
              });
            } else {
              setPropertiesPopover({
                drawingId: drawing.id,
                anchorPoint: { x: e.clientX, y: e.clientY },
              });
            }
            return;
          }
        }
      }

      scheduleOverlayRedraw();
    };

    const handleContextMenuCapture = (e: MouseEvent) => {
      const targetEl = e.target as HTMLElement | null;
      if (isUiOverlayTarget(targetEl)) {
        if (
          targetEl?.closest('[role="toolbar"]') ||
          targetEl?.closest('[data-floating-favorites="true"]') ||
          targetEl?.closest('[data-drawings-toggle="true"]') ||
          targetEl?.closest('[data-modal="true"]')
        ) {
          e.preventDefault();
        }
        e.stopPropagation();
        return;
      }
      e.preventDefault();
      e.stopPropagation();

      const downPt = rightPointerDownRef.current;
      rightPointerDownRef.current = null;
      if (downPt && Math.hypot(e.clientX - downPt.x, e.clientY - downPt.y) >= 4) {
        return;
      }

      // [2026-11-29] Elde çizim aracı varken (ya da çizim sürerken) sağ tık menü açmaz: yarım çizimi
      // iptal eder ve aracı bırakır (artı imlece döner).
      const toolInHand = activeToolRef.current !== 'cursor' && activeToolRef.current !== 'crosshair';
      if (
        toolInHand ||
        multiAnchorRef.current ||
        brushSessionRef.current ||
        measureSessionRef.current ||
        zoomSessionRef.current
      ) {
        if (toolInHand) setActiveTool('crosshair');
        multiAnchorRef.current = null;
        brushSessionRef.current = null;
        measureSessionRef.current = null;
        measurePreviewRef.current = null;
        measureFrozenRef.current = false;
        zoomSessionRef.current = null;
        zoomPreviewRef.current = null;
        previewRef.current = null;
        scheduleOverlayRedraw();
        return;
      }

      const geom = getGeometryContext();
      if (!geom) return;

      const { x, y } = getPaneLocalCoords(e.clientX, e.clientY);
      let targetKind: ContextMenuTargetKind = 'pane';
      let hitDrawing: ChartDrawing | undefined;

      if (y > geom.paneHeight) {
        targetKind = 'time-scale';
      } else if (x < 0 || x > geom.paneWidth) {
        targetKind = 'price-scale';
        // [TV-NAV | kullanıcı isteği 2026-11-27] Fiyat eksenine art arda iki sağ tık (≤450ms) →
        // menü açılmadan "Grafik görünümünü sıfırla".
        const nowMs = performance.now();
        if (nowMs - lastPriceAxisRightClickRef.current <= 450) {
          lastPriceAxisRightClickRef.current = 0;
          setContextMenu((prev) => (prev.open ? { ...prev, open: false } : prev));
          handleResetViewRef.current();
          return;
        }
        lastPriceAxisRightClickRef.current = nowMs;
      } else if (!hiddenRef.current) {
        const hit = hitTestDrawings(drawingsRef.current, geom, x, y, {
          selectedId: selectedIdRef.current,
          includeLocked: true,
          useLogScale: isLogScaleRef.current,
          timeframe: timeframeRef.current,
        });
        if (hit) {
          hitDrawing = drawingsRef.current.find((d) => d.id === hit.id);
          if (hitDrawing) {
            targetKind = 'drawing';
            setSelectedDrawingId(hitDrawing.id);
          }
        }
      }

      const clampedX = Math.max(0, Math.min(geom.paneWidth, x));
      const clampedY = Math.max(0, Math.min(geom.paneHeight, y));
      const rawPrice =
        targetKind === 'time-scale'
          ? null
          : (geom.series.coordinateToPrice(clampedY as Coordinate) as number | null);
      const formattedPrice =
        rawPrice !== null && Number.isFinite(rawPrice)
          ? formatPriceWithSettings(
              rawPrice,
              symbolRef.current,
              activeSettingsRef.current
            )
          : null;

      const resolvedTime =
        targetKind === 'price-scale' ? null : resolveXToTime(geom, clampedX);
      const formattedTime =
        resolvedTime !== null
          ? formatCrosshairTime(
              resolvedTime as UTCTimestamp,
              timezoneRef.current,
              timeframeRef.current
            )
          : null;

      setPropertiesPopover(null);
      setContextMenu({
        open: true,
        payload: {
          clientX: e.clientX,
          clientY: e.clientY,
          localX: clampedX,
          localY: clampedY,
          targetKind,
          price: rawPrice,
          formattedPrice,
          time: resolvedTime,
          formattedTime,
          drawingId: hitDrawing?.id ?? null,
          drawingType: hitDrawing?.type ?? null,
          drawingLocked: Boolean(hitDrawing?.locked),
          drawingsCount: drawingsRef.current.length,
          hasClipboardDrawing: hasClipboardDrawing(),
          isVerticalCursorPinned: pinnedCursorTimeRef.current !== null,
        },
      });
    };

    const handleWheelPassive = () => {
      scheduleOverlayRedraw();
    };

    const handleMouseLeave = () => {
      lastPointerPaneYRef.current = null;
      priceAlertsPrimitiveRef.current?.handlePointerMove(-10000, -10000);
      if (replayEngineRef.current.isSelectingBar()) {
        replayEngineRef.current.getCutCursorPrimitive().setHoverTime(null);
      }
      if (previewRef.current && !multiAnchorRef.current && !brushSessionRef.current) {
        previewRef.current = null;
        scheduleOverlayRedraw();
      }
      if (hoveredIdRef.current !== null) {
        hoveredIdRef.current = null;
        scheduleOverlayRedraw();
      }
    };

    wrapper.addEventListener('pointerdown', handlePointerDownCapture, {
      capture: true,
    });
    wrapper.addEventListener('mousedown', handleMouseDownCapture, { capture: true });
    wrapper.addEventListener('dblclick', handleDoubleClickCapture, { capture: true });
    wrapper.addEventListener('contextmenu', handleContextMenuCapture, {
      capture: true,
    });
    wrapper.addEventListener('wheel', handleWheelPassive, { passive: true });
    wrapper.addEventListener('mouseleave', handleMouseLeave);
    // [2026-11-29] Zayıf mıknatıs: önizleme yapıştıysa crosshair'i MagnetOHLC'ye, değilse Normal'e al.
    // pointermove, LWC'nin mousemove'undan önce gelir → aynı karede doğru konumda çizilir (titreme yok).
    const handlePointerMoveWithMagnet = (e: PointerEvent) => {
      handlePointerMove(e);
      if (magnetCrosshairRef.current !== 'weak') {
        weakCrosshairSnapRef.current = false;
        return;
      }
      const snapped = Boolean(previewRef.current?.wasSnapped);
      if (snapped !== weakCrosshairSnapRef.current) {
        weakCrosshairSnapRef.current = snapped;
        applyCrosshairOptions();
      }
    };
    window.addEventListener('pointermove', handlePointerMoveWithMagnet);
    // [MAGNET-V2 | spec §1.4] Klavye (Ctrl/Meta/Shift) değişince son imleç konumundan sentetik pointermove.
    refreshPointerPreviewRef.current = () => {
      const last = lastPointerCss.current;
      if (!last) return;
      handlePointerMove({
        clientX: last.clientX,
        clientY: last.clientY,
        ctrlKey: invertMagnetRef.current,
        metaKey: false,
        shiftKey: shiftPressedRef.current,
        pointerType: lastPointerTypeRef.current,
      } as unknown as PointerEvent);
    };
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerCancel);

    return () => {
      wrapper.removeEventListener('pointerdown', handlePointerDownCapture, {
        capture: true,
      });
      wrapper.removeEventListener('mousedown', handleMouseDownCapture, {
        capture: true,
      });
      wrapper.removeEventListener('dblclick', handleDoubleClickCapture, {
        capture: true,
      });
      wrapper.removeEventListener('contextmenu', handleContextMenuCapture, {
        capture: true,
      });
      wrapper.removeEventListener('wheel', handleWheelPassive);
      wrapper.removeEventListener('mouseleave', handleMouseLeave);
      window.removeEventListener('pointermove', handlePointerMoveWithMagnet);
      refreshPointerPreviewRef.current = null;
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerCancel);
    };
  }, [
    applyCrosshairOptions,
    commitDrawings,
    finishDrawingToolUse,
    getGeometryContext,
    scheduleOverlayRedraw,
    setCursorDirect,
  ]);

  // [TV-NAV | kullanıcı geri bildirimi 2026-11-27] TradingView gibi grafik fareyle DİKEYDE de sürüklenebilir:
  // lightweight-charts otomatik ölçekteyken dikey sürüklemeyi yok sayıyor (PriceScale.startScroll isAutoScale
  // ise döner). Boş alanda sol tuşla basılınca ölçek manuele alınır, LWC dikey kaydırmayı kendisi yapar.
  // Hareket olmadan/çok küçük dikey hareketle bırakılırsa otomatik ölçek geri açılır (tık durumu bozmasın).
  // Fiyat eksenine çift tık otomatiğe döndürüp grafiği yeniden ortalar (TradingView "Auto fit").
  useEffect(() => {
    const wrapper = chartWrapperRef.current;
    if (!wrapper) return;
    let armed: { startY: number; side: 'right' } | null = null;

    const handleDown = (e: PointerEvent) => {
      armed = null;
      if (e.button !== 0 || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.defaultPrevented || interceptedMouseDownRef.current || dragSessionRef.current) return;
      const tool = activeToolRef.current;
      if (tool !== 'cursor' && tool !== 'crosshair') return;
      const targetEl = e.target as HTMLElement | null;
      if (targetEl?.closest('[role="toolbar"], [data-modal="true"], [role="dialog"], [data-inline-editor="true"]')) {
        return;
      }
      const chart = chartRef.current;
      const geom = getGeometryContext();
      if (!chart || !geom) return;
      const rect = wrapper.getBoundingClientRect();
      const leftW = chart.priceScale('left').width();
      const x = e.clientX - rect.left - leftW;
      const y = e.clientY - rect.top;
      if (x < 0 || x > geom.paneWidth || y < 0 || y > geom.paneHeight) return;
      const scale = chart.priceScale('right');
      if (!scale.options().autoScale) return; // zaten manuel: LWC dikey kaydırıyor
      scale.setAutoScale(false);
      armed = { startY: e.clientY, side: 'right' };
    };

    const handleUp = (e: PointerEvent) => {
      if (!armed) return;
      const moved = Math.abs(e.clientY - armed.startY);
      if (moved < 4) {
        chartRef.current?.priceScale(armed.side).setAutoScale(true);
      }
      armed = null;
      scheduleOverlayRedraw();
    };

    wrapper.addEventListener('pointerdown', handleDown, { capture: true });
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
    return () => {
      wrapper.removeEventListener('pointerdown', handleDown, { capture: true });
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
    };
  }, [getGeometryContext, scheduleOverlayRedraw]);

  // ---------------------------------------------------------------------------
  // [LAYOUT | spec §2] Çoklu grafik: aktif/pasif geçişi, araç + çizim + crosshair + tarih aralığı senkronu
  // ---------------------------------------------------------------------------

  // Pasif olan bölmede yarım kalmış etkileşimler / açık popover'lar kapatılır (önizleme takılı kalmasın).
  useEffect(() => {
    if (isActive) return;
    multiAnchorRef.current = null;
    brushSessionRef.current = null;
    measureSessionRef.current = null;
    measurePreviewRef.current = null;
    measureFrozenRef.current = false;
    zoomSessionRef.current = null;
    zoomPreviewRef.current = null;
    previewRef.current = null;
    invertMagnetRef.current = false;
    shiftPressedRef.current = false;
    cancelAlertDragRef.current();
    if (tfInputTimerRef.current !== null) {
      window.clearTimeout(tfInputTimerRef.current);
      tfInputTimerRef.current = null;
    }
    setTfInput('');
    setContextMenu((prev) => (prev.open ? { ...prev, open: false } : prev));
    setPropertiesPopover(null);
    // [LAYOUT | final-review-2 #4] Pasif bölmede seçili çizim ve yüzen araç çubuğu açık kalmasın.
    setSelectedDrawingId(null);
    scheduleOverlayRedraw();
  }, [isActive, scheduleOverlayRedraw]);

  // İmleç bu bölmede mi? (yalnız kullanıcı etkileşimi yayınlanır; uzak uygulamalar geri yayılmaz)
  useEffect(() => {
    const wrapper = chartWrapperRef.current;
    if (!wrapper) return;
    const handleEnter = () => {
      pointerInsideRef.current = true;
    };
    const handleLeave = () => {
      pointerInsideRef.current = false;
      updateNavPill(false, 0, 0);
      if (publishedCrosshairRef.current) {
        publishedCrosshairRef.current = false;
        layoutSyncRef.current?.bus.publish({ type: 'crosshair-clear', source: paneIdRef.current });
      }
    };
    wrapper.addEventListener('pointerenter', handleEnter);
    wrapper.addEventListener('pointerleave', handleLeave);
    return () => {
      wrapper.removeEventListener('pointerenter', handleEnter);
      wrapper.removeEventListener('pointerleave', handleLeave);
    };
  }, []);

  // Yayın tarafı (grafik mount efektindeki aboneliklerden çağrılır).
  layoutCrosshairPublishRef.current = (param: MouseEventParams<Time>) => {
    const link = layoutSyncRef.current;
    if (!link || !link.syncCrosshair) return;
    if (param.point && param.time !== undefined && pointerInsideRef.current) {
      const series = seriesRef.current;
      const rawPrice = series
        ? (series.coordinateToPrice(param.point.y as Coordinate) as number | null)
        : null;
      publishedCrosshairRef.current = true;
      link.bus.publish({
        type: 'crosshair',
        source: paneIdRef.current,
        symbol: symbolRef.current,
        time: Number(param.time),
        price: rawPrice !== null && Number.isFinite(rawPrice) ? rawPrice : null,
      });
    } else if (publishedCrosshairRef.current) {
      publishedCrosshairRef.current = false;
      link.bus.publish({ type: 'crosshair-clear', source: paneIdRef.current });
    }
  };

  layoutRangePublishRef.current = () => {
    const link = layoutSyncRef.current;
    if (!link || !link.syncTimeRange) return;
    // Kullanıcının sürüklediği/yakınlaştırdığı bölme (imleç içeride) veya aktif bölme (Auto Fit, Alt+R, yeni veri).
    if (!pointerInsideRef.current && !isActiveRef.current) return;
    if (performance.now() < rangeSuppressUntilRef.current) return;
    if (rangePublishRafRef.current !== null) return;
    rangePublishRafRef.current = window.requestAnimationFrame(() => {
      rangePublishRafRef.current = null;
      const current = layoutSyncRef.current;
      const chart = chartRef.current;
      if (!current || !current.syncTimeRange || !chart) return;
      if (performance.now() < rangeSuppressUntilRef.current) return;
      const range = chart.timeScale().getVisibleRange();
      if (!range) return;
      const from = Number(range.from);
      const to = Number(range.to);
      if (!Number.isFinite(from) || !Number.isFinite(to)) return;
      current.bus.publish({ type: 'time-range', source: paneIdRef.current, from, to });
    });
  };

  // Aktif bölme araç / mıknatıs / çizim modunda kal durumunu yayınlar (TradingView gibi araç tüm bölmelerde geçerli).
  const layoutBus = layoutSync?.bus ?? null;
  useEffect(() => {
    if (!layoutBus || !isActive) return;
    layoutBus.publish({
      type: 'tool',
      source: paneId,
      tool: activeTool,
      magnet: magnetState,
      stayInDrawing: stayInDrawingMode,
    });
  }, [layoutBus, isActive, paneId, activeTool, magnetState, stayInDrawingMode]);

  // Alıcı taraf.
  useEffect(() => {
    if (!layoutBus) return;
    let crosshairRaf: number | null = null;
    let pendingCrosshair: LayoutSyncEvent | null = null;
    let rangeRaf: number | null = null;
    let pendingRange: { from: number; to: number } | null = null;
    let drawingsRaf: number | null = null;
    let drawingsRetries = 0;

    const clearRemoteCrosshair = () => {
      chartRef.current?.clearCrosshairPosition();
      if (hoveredBarRef.current !== null && !pointerInsideRef.current) {
        hoveredBarRef.current = null;
        updateOhlcDom(latestBarRef.current);
      }
    };

    const applyCrosshair = () => {
      crosshairRaf = null;
      const ev = pendingCrosshair;
      pendingCrosshair = null;
      const chart = chartRef.current;
      const series = seriesRef.current;
      if (!ev || !chart || !series) return;
      if (!layoutSyncRef.current?.syncCrosshair) return;
      // Kullanıcı bu bölmede geziniyorsa kendi crosshair'i önceliklidir.
      if (pointerInsideRef.current) return;
      if (ev.type === 'crosshair-clear') {
        clearRemoteCrosshair();
        return;
      }
      if (ev.type !== 'crosshair') return;
      const bars = barsRef.current;
      if (bars.length === 0) return;
      const tfSec = TIMEFRAME_SECONDS[timeframeRef.current] ?? 60;
      const t = ev.time;
      // LWC görünür aralık dışındaki zamanı kenara kıstırır (yanıltıcı) → aralık dışıysa temizle.
      const visible = chart.timeScale().getVisibleRange();
      if (
        t < bars[0].time ||
        t > bars[bars.length - 1].time + tfSec ||
        (visible && (t < Number(visible.from) - tfSec || t > Number(visible.to) + tfSec))
      ) {
        clearRemoteCrosshair();
        return;
      }
      // Bu bölmenin zaman aralığındaki, t'yi içeren bar (time <= t olan son bar).
      let lo = 0;
      let hi = bars.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (bars[mid].time <= t) lo = mid;
        else hi = mid - 1;
      }
      const bar = bars[lo];
      // Aynı sembol: fiyat da eşlenir. Farklı sembol: yalnız zaman (dikey çizgi) → yatay çizgi pane dışına.
      const price =
        ev.symbol === symbolRef.current && ev.price !== null
          ? ev.price
          : (series.coordinateToPrice(-1000 as Coordinate) as number | null);
      if (price === null || !Number.isFinite(price)) return;
      try {
        chart.setCrosshairPosition(price, bar.time as UTCTimestamp, series);
      } catch {
        return;
      }
      hoveredBarRef.current = bar;
      updateOhlcDom(bar);
    };

    const applyRange = () => {
      rangeRaf = null;
      const r = pendingRange;
      pendingRange = null;
      const chart = chartRef.current;
      if (!r || !chart || !layoutSyncRef.current?.syncTimeRange) return;
      if (pointerInsideRef.current) return;
      if (barsRef.current.length === 0) return;
      rangeSuppressUntilRef.current = performance.now() + LAYOUT_REMOTE_RANGE_SUPPRESS_MS;
      try {
        chart.timeScale().setVisibleRange({
          from: r.from as UTCTimestamp,
          to: r.to as UTCTimestamp,
        });
      } catch {
        // Boş zaman ölçeği vb. durumlarda yok say
      }
    };

    const reloadDrawings = () => {
      drawingsRaf = null;
      // Sürükleme / fırça / metin düzenleme sürerken ezme; kısa süre sonra yeniden dene.
      if (dragSessionRef.current || brushSessionRef.current || inlineEditorRef.current) {
        if (drawingsRetries < 600) {
          drawingsRetries += 1;
          drawingsRaf = window.requestAnimationFrame(reloadDrawings);
        }
        return;
      }
      drawingsRetries = 0;
      const loaded = loadDrawingsForSymbol(symbolRef.current, externalFeedRef.current?.key);
      if (JSON.stringify(loaded) === JSON.stringify(drawingsRef.current)) return;
      drawingsSyncBaselineRef.current = loaded;
      drawingsRef.current = loaded;
      setDrawings(loaded);
      // Başka bölmenin değişikliğinden sonra eski anlık görüntülere geri dönüş onu ezerdi.
      undoStackRef.current = [];
      redoStackRef.current = [];
      syncHistoryFlags();
      const sel = selectedIdRef.current;
      if (sel && !loaded.some((d) => d.id === sel)) {
        setSelectedDrawingId(null);
      }
      scheduleOverlayRedraw();
    };

    const applyTool = (ev: Extract<LayoutSyncEvent, { type: 'tool' }>) => {
      if (isActiveRef.current) return;
      if (activeToolRef.current !== ev.tool) {
        multiAnchorRef.current = null;
        brushSessionRef.current = null;
        measureSessionRef.current = null;
        zoomSessionRef.current = null;
        zoomPreviewRef.current = null;
        previewRef.current = null;
        setActiveTool(ev.tool);
        setCursorDirect(
          ev.tool === 'cursor' ? 'default' : ev.tool === 'text' ? 'text' : 'crosshair'
        );
        scheduleOverlayRedraw();
      }
      setMagnetState((prev) =>
        prev.enabled === ev.magnet.enabled &&
        prev.strength === ev.magnet.strength &&
        prev.snapToIndicators === ev.magnet.snapToIndicators
          ? prev
          : { ...ev.magnet }
      );
      setStayInDrawingMode((prev) => (prev === ev.stayInDrawing ? prev : ev.stayInDrawing));
    };

    const unsubscribe = layoutBus.subscribe(paneId, (ev) => {
      switch (ev.type) {
        case 'crosshair':
        case 'crosshair-clear':
          pendingCrosshair = ev;
          if (crosshairRaf === null) crosshairRaf = window.requestAnimationFrame(applyCrosshair);
          break;
        case 'time-range':
          pendingRange = { from: ev.from, to: ev.to };
          if (rangeRaf === null) rangeRaf = window.requestAnimationFrame(applyRange);
          break;
        case 'drawings':
          if (ev.symbol !== symbolRef.current) break;
          drawingsRetries = 0;
          if (drawingsRaf === null) drawingsRaf = window.requestAnimationFrame(reloadDrawings);
          break;
        case 'tool':
          applyTool(ev);
          break;
      }
    });

    // Yeni açılan bölme aktif bölmenin araç durumunu devralır.
    const lastTool = layoutBus.getLast('tool');
    if (lastTool && lastTool.source !== paneId) applyTool(lastTool);

    return () => {
      unsubscribe();
      if (crosshairRaf !== null) window.cancelAnimationFrame(crosshairRaf);
      if (rangeRaf !== null) window.cancelAnimationFrame(rangeRaf);
      if (drawingsRaf !== null) window.cancelAnimationFrame(drawingsRaf);
    };
  }, [layoutBus, paneId, scheduleOverlayRedraw, setCursorDirect, syncHistoryFlags, updateOhlcDom]);

  // Crosshair senkronu kapatılınca uzak crosshair temizlenir.
  const syncCrosshairEnabled = layoutSync?.syncCrosshair ?? false;
  useEffect(() => {
    if (syncCrosshairEnabled || !layoutBus) return;
    if (!pointerInsideRef.current) chartRef.current?.clearCrosshairPosition();
  }, [syncCrosshairEnabled, layoutBus]);

  const handleSelectTool = (tool: DrawingToolType) => {
    multiAnchorRef.current = null;
    brushSessionRef.current = null;
    measureSessionRef.current = null;
    zoomSessionRef.current = null;
    zoomPreviewRef.current = null;
    previewRef.current = null;
    setActiveTool(tool);
    setCursorDirect(
      tool === 'cursor' ? 'default' : tool === 'text' ? 'text' : 'crosshair'
    );
    scheduleOverlayRedraw();
  };

  // [MAGNET-V2 | spec §1.5] Toolbar: buton = aç/kapat (son güç korunur), güç seçimi ayrı.
  // handleCycleMagnet geriye uyumlu döngü (off→weak→strong→off) olarak kalır.
  const handleCycleMagnet = () => {
    setMagnetState((prev) =>
      !prev.enabled
        ? { ...prev, enabled: true, strength: 'weak' }
        : prev.strength === 'weak'
          ? { ...prev, strength: 'strong' }
          : { ...prev, enabled: false }
    );
  };
  const handleToggleMagnet = () => {
    setMagnetState((prev) => ({ ...prev, enabled: !prev.enabled }));
  };
  const handleSetMagnetStrength = (strength: MagnetStrength) => {
    setMagnetState((prev) => ({ ...prev, enabled: true, strength }));
  };

  const handleToggleStayInDrawing = () => {
    setStayInDrawingMode((prev) => {
      const next = !prev;
      saveStayInDrawingPref(next);
      return next;
    });
  };

  const handleDeleteSelected = () => {
    if (!selectedDrawingId) return;
    handleRemoveDrawingById(selectedDrawingId);
  };

  const handleClearAll = () => {
    handleRemoveAllDrawings();
  };

  const handleOpenSettingsModal = useCallback((tab: ChartSettingsTab) => {
    setContextMenu({ open: false, payload: null });
    setPropertiesPopover(null);
    setSettingsModal({ open: true, initialTab: tab });
  }, []);

  // [2026-11-28] Alarmlar panelindeki dişli → Ayarlar'ın Alarmlar sekmesi (yalnız aktif bölme açar).
  useEffect(() => {
    const onOpen = (e: Event) => {
      if (!isActiveRef.current) return;
      const tab = (e as CustomEvent<string>).detail;
      handleOpenSettingsModal(tab === 'alerts' ? 'alerts' : 'symbol');
    };
    window.addEventListener('chart:open-settings', onOpen);
    return () => window.removeEventListener('chart:open-settings', onOpen);
  }, [handleOpenSettingsModal]);

  const handleToggleReplay = useCallback(() => {
    if (replayEngine.isReplayActive()) {
      replayEngine.exitToRealTime();
    } else {
      multiAnchorRef.current = null;
      brushSessionRef.current = null;
      measureSessionRef.current = null;
      zoomSessionRef.current = null;
      zoomPreviewRef.current = null;
      previewRef.current = null;
      replayEngine.enterSelectBarMode();
    }
  }, [replayEngine]);

  const buildSnapshotParams = useCallback(() => {
    const chart = chartRef.current;
    const geom = getGeometryContext();
    if (!chart || !geom) return null;
    return {
      chart,
      geometry: geom,
      drawings: drawingsRef.current,
      drawingsVisible: !hiddenRef.current,
      symbol: symbolRef.current,
      timeframe: timeframeRef.current,
      timezone: timezoneRef.current,
      theme: themeRef.current,
      quote: quoteRef.current,
      latestBar: latestBarRef.current,
      settings: activeSettingsRef.current,
      useLogScale: isLogScaleRef.current,
    };
  }, [getGeometryContext]);

  const handleDownloadSnapshot = useCallback(async () => {
    const params = buildSnapshotParams();
    if (!params || isCapturingSnapshotRef.current) return;

    setIsCapturingSnapshot(true);
    try {
      const result = await downloadChartPng(params);
      showToast(`Grafik PNG indirildi: ${result.filename}`, 'success');
    } catch (err: unknown) {
      showToast(
        err instanceof Error ? err.message : 'Grafik resmi indirilemedi',
        'error'
      );
    } finally {
      setIsCapturingSnapshot(false);
    }
  }, [buildSnapshotParams, showToast]);
  handleDownloadSnapshotRef.current = handleDownloadSnapshot;

  const handleCopySnapshot = useCallback(async () => {
    const params = buildSnapshotParams();
    if (!params || isCapturingSnapshotRef.current) return;

    setIsCapturingSnapshot(true);
    try {
      const result = await copyChartImageToClipboard(params);
      if (result.copiedToClipboard) {
        setSnapshotCopiedRecently(true);
        window.setTimeout(() => setSnapshotCopiedRecently(false), 2500);
        showToast('Grafik resmi panoya kopyalandı', 'success');
      } else {
        await downloadChartPng(params);
        showToast(
          `Pano erişimi engellendi; fallback olarak indirildi (${result.filename})`,
          'success'
        );
      }
    } catch (err: unknown) {
      showToast(
        err instanceof Error ? err.message : 'Grafik resmi kopyalanamadı',
        'error'
      );
    } finally {
      setIsCapturingSnapshot(false);
    }
  }, [buildSnapshotParams, showToast]);
  handleCopySnapshotRef.current = handleCopySnapshot;

  const handleTakeSnapshot = async () => {
    const params = buildSnapshotParams();
    if (!params || isCapturingSnapshot) return;

    setIsCapturingSnapshot(true);
    try {
      const result = await captureAndExportChartSnapshot(params);

      setSnapshotCopiedRecently(true);
      window.setTimeout(() => setSnapshotCopiedRecently(false), 2500);

      showToast(
        result.copiedToClipboard
          ? `Saved ${result.filename} & copied image to clipboard`
          : `Saved ${result.filename}`,
        'success'
      );
    } catch (err: unknown) {
      showToast(
        err instanceof Error ? err.message : 'Failed to capture chart snapshot',
        'error'
      );
    } finally {
      setIsCapturingSnapshot(false);
    }
  };

  const selectedDrawing = useMemo(() => {
    if (!selectedDrawingId) return null;
    const found = drawings.find((d) => d.id === selectedDrawingId) ?? null;
    if (!found || !isDrawingVisibleInTimeframe(found, timeframe)) return null;
    return found;
  }, [drawings, selectedDrawingId, timeframe]);

  const propertiesDrawing = useMemo(() => {
    if (!propertiesPopover) return null;
    return drawings.find((d) => d.id === propertiesPopover.drawingId) ?? null;
  }, [drawings, propertiesPopover]);

  // [SIM-NI-03 | sim-6 H1] Düzenlenen alarm (alertSnapshot her değiştiğinde güncel nesne).
  const editingAlert = createAlertModal.editingAlertId
    ? alertEngine.getAlertById(createAlertModal.editingAlertId)
    : null;

  // Symbol / TF / theme / chart background changes -> update extension layers (clear + recompute).
  const chartDarkBg = useMemo(() => {
    const bg = parseCssColor(resolveChartColors(committedSettings, theme).background, theme === 'dark' ? '#131722' : '#ffffff');
    return 0.2126 * bg.r + 0.7152 * bg.g + 0.0722 * bg.b < 128;
  }, [committedSettings, theme]);
  useEffect(() => {
    for (const { layer } of chartLayers) layer.setContext({ symbol, timeframe, theme, darkBackground: chartDarkBg });
  }, [chartLayers, symbol, timeframe, theme, chartDarkBg]);
  useEffect(() => () => chartLayers.forEach(({ layer }) => layer.dispose()), [chartLayers]);
  // [W1-E | MT5 ekonomik takvim] Sembol / TF / saat dilimi / tema / replay değişince işaretleri güncelle.
  const calendarReplayActive = replaySnapshot.status === 'paused' || replaySnapshot.status === 'playing';
  useEffect(() => {
    calendarMarkers.setContext({ symbol, timeframe, timezone, theme, replayActive: calendarReplayActive });
  }, [calendarMarkers, symbol, timeframe, timezone, theme, calendarReplayActive]);
  useEffect(() => () => calendarMarkers.dispose(), [calendarMarkers]);
  // [W1-D | göstergeler] Yeni göstergeler + registry ayar olayı (paneId / aktif bölme).
  const chartIndicators = useChartIndicators({
    symbol,
    timeframe,
    theme,
    darkBackground: chartDarkBg,
    paneId,
    isActive,
    onOpenLayerSettings: (id) => {
      if (!chartLayers.some(({ plugin }) => plugin.id === id)) return false;
      setLayerSettingsOpen(id);
      return true;
    },
  });
  chartIndicatorsHostRef.current = chartIndicators.host;
  // [W1-C | grafik türü] Bölmenin türü (layout'tan) denetleyiciye; değişince anında uygulanır.
  useEffect(() => {
    chartTypeCtl.setType(chartType);
    scheduleOverlayRedraw();
  }, [chartTypeCtl, chartType, scheduleOverlayRedraw]);

  const resolvedCanvasBg = useMemo(() => {
    const colors = resolveChartColors(committedSettings, theme);
    // [SIM-HIGH-23 | sim-10 XSS-01, security-colors rapor] Renkler sanitizeCssColor'dan geçirilerek kurulur.
    return buildSafeCanvasBackground(
      committedSettings.canvas.backgroundType === 'gradient' ? 'gradient' : 'solid',
      colors.background,
      colors.backgroundGradientEnd
    );
  }, [committedSettings, theme]);

  // [LAYOUT | spec §2] Chrome (üst bar / sol araç çubuğu / alt bar) yerleşimi:
  // - slot verilmemiş (tek grafik): aktif bölmede inline → eski DOM düzeni birebir.
  // - slot verilmiş (çoklu düzen): yalnız aktif bölme, ortak slota createPortal ile; slot henüz yoksa hiç.
  // - pasif bölme: chrome render etmez (yalnız grafik + durum çizgisi).
  const renderChrome = (node: ReactNode, slot: HTMLElement | null | undefined): ReactNode => {
    if (!isActive) return null;
    if (!chromeSlots || slot === undefined) return node;
    return slot ? createPortal(node, slot) : null;
  };

  return (
    <section
      className="flex flex-1 flex-col overflow-hidden bg-[var(--tv-bg)] text-[var(--tv-text)]"
      data-theme={theme}
      data-pane-id={chromeSlots ? paneId : undefined}
    >
      {/* Top Bar */}
      {renderChrome(
      <div ref={topBarHostRef}>
        <ChartTopBar
          symbol={symbol}
          timeframe={timeframe}
          isCapturingSnapshot={isCapturingSnapshot}
          snapshotCopiedRecently={snapshotCopiedRecently}
          isReplayActive={replaySnapshot.active}
          theme={theme}
          isWatchlistOpen={isWatchlistOpen}
          onTimeframeChange={onTimeframeChange}
          onSymbolChange={onSymbolChange}
          onOpenOverview={onOpenOverview}
          onBackToSummary={onBackToSummary}
          onTakeSnapshot={() => {
            void handleTakeSnapshot();
          }}
          onDownloadSnapshot={() => {
            void handleDownloadSnapshot();
          }}
          onCopySnapshot={() => {
            void handleCopySnapshot();
          }}
          onToggleReplay={externalFeed ? undefined : handleToggleReplay}
          onOpenSearch={onOpenSearch}
          onToggleTheme={onToggleTheme}
          onToggleWatchlist={onToggleWatchlist}
          layoutState={layoutControls?.state}
          onSelectLayout={layoutControls?.onSelectLayout}
          onToggleLayoutSync={layoutControls?.onToggleSync}
          // [W1-C | grafik türü + kayıtlı yerleşimler]
          chartType={chartType}
          onChartTypeChange={
            layoutControls?.onSetPaneChartType
              ? (t) => layoutControls.onSetPaneChartType?.(paneId, t)
              : undefined
          }
          onApplyLayoutState={layoutControls?.onApplyLayoutState}
        />
      </div>,
      chromeSlots?.topBar
      )}

      {/* Main Chart Body: Left Drawing Toolbar + Chart Canvas */}
      <div className="flex flex-1 overflow-hidden">
        {!panelCollapsed && renderChrome(
          <DrawingToolbar
            activeTool={activeTool}
            magnetMode={magnetMode}
            magnetStrength={magnetState.strength}
            drawingsLocked={drawingsLocked}
            drawingsHidden={drawingsHidden}
            stayInDrawingMode={stayInDrawingMode}
            hasSelection={selectedDrawingId !== null}
            drawingsCount={drawings.length}
            // [SIM-MED-31 | sim-10 UNDO-02] Gizliyken Geri Al / Yinele düğmeleri de pasif.
            canUndo={canUndo && !drawingsHidden}
            canRedo={canRedo && !drawingsHidden}
            canZoomOut={canZoomOut}
            collapsed={panelCollapsed}
            hideCollapsedSwitch={true}
            onSelectTool={handleSelectTool}
            onCycleMagnet={handleCycleMagnet}
            onToggleMagnet={handleToggleMagnet}
            onSetMagnetStrength={handleSetMagnetStrength}
            onToggleStayInDrawing={handleToggleStayInDrawing}
            onToggleLock={() => {
              setDrawingsLocked((v) => {
                const next = !v;
                if (next) setSelectedDrawingId(null);
                return next;
              });
            }}
            onToggleHide={() => {
              setDrawingsHidden((v) => {
                const next = !v;
                if (next) setSelectedDrawingId(null);
                return next;
              });
            }}
            onUndo={handleUndo}
            onRedo={handleRedo}
            onZoomOut={handleZoomOut}
            onDeleteSelected={handleDeleteSelected}
            onClearAll={handleClearAll}
            onOpenSettings={() => handleOpenSettingsModal('canvas')}
            // [W1-C | Object Tree] Sol araç çubuğunun altındaki düğme.
            objectTreeOpen={objectTreeOpen}
            onToggleObjectTree={toggleObjectTree}
          />,
          chromeSlots?.leftToolbar
        )}

        {/* Chart Area + Drawing Overlay + Legends */}
        <div
          ref={chartWrapperRef}
          style={{ cursor: 'crosshair', background: resolvedCanvasBg }}
          className="relative flex-1 overflow-hidden"
        >
          {/* lightweight-charts mount target */}
          <div ref={chartHostRef} className="h-full w-full" />

          {/* [2026-11-28] Fiyat ekseni yanında "+" → alarm ekle / yatay çizgi (Ayarlar → Alarmlar'dan açılıp kapanır) */}
          {axisPlusVisible && <PriceAxisPlusButton
            chartRef={chartRef}
            seriesRef={seriesRef}
            hostRef={chartHostRef}
            symbolLabel={SYMBOL_MAP[symbol]?.ticker ?? String(symbol)}
            formatPrice={(p) => formatPriceWithSettings(p, symbol, activeSettingsRef.current)}
            disabled={activeTool !== 'cursor' && activeTool !== 'crosshair'}
            onAddAlert={(price) => {
              // [2026-11-28] "+" menüsünden alarm penceresiz, doğrudan kurulur (TradingView gibi).
              // Varsayılanlar: kesişme, bir kez, 30 gün; bildirimler Ayarlar > Alarmlar'dan. Düzenlemek için
              // grafikteki alarm etiketine tıklanır.
              const info = SYMBOL_MAP[symbol];
              const decimals = info?.decimals ?? 5;
              const target = Number(price.toFixed(decimals));
              const ga = getAlertSettings();
              let created: PriceAlert;
              try {
                created = alertEngine.createAlert({
                  symbol,
                  condition: 'crossing',
                  targetPrice: target,
                  triggerMode: 'only_once',
                  expiresAt: Date.now() + 30 * 24 * 60 * 60 * 1000,
                  notifications: { inApp: ga.toast, popup: ga.desktop, sound: ga.sound !== 'none' },
                });
              } catch (err) {
                showToast(
                  err instanceof RangeError ? `Alarm oluşturulamadı: ${err.message}` : 'Alarm oluşturulamadı',
                  'error'
                );
                return;
              }
              if (
                ga.desktop &&
                typeof window !== 'undefined' &&
                'Notification' in window &&
                Notification.permission === 'default'
              ) {
                void Notification.requestPermission().catch(() => undefined);
              }
              showToast(
                `${info?.ticker ?? symbol} için ${formatPriceWithSettings(created.targetPrice, created.symbol, activeSettingsRef.current)} seviyesinde alarm kuruldu`,
                'success'
              );
            }}
            onDrawHorizontalLine={(price) => {
              const t = latestBarRef.current?.time;
              if (t === undefined) return;
              const created = createDefaultDrawing('hline', {
                symbol: symbolRef.current,
                time: t,
                price,
                theme: themeRef.current,
              });
              commitDrawings([...drawingsRef.current, created]);
              setSelectedDrawingId(created.id);
            }}
          />}

          {/* Vector Drawing Canvas Overlay (strictly aligned to pane size) */}
          <canvas
            ref={overlayCanvasRef}
            className="pointer-events-none absolute top-0 left-0 z-10"
          />

          {/* Independent Floating Favorites Pill (remains visible even when left panel is collapsed) */}
          {/* [LAYOUT | spec §2] Yüzen favoriler + panel geri açma düğmesi yalnız aktif bölmede (konum global store'da). */}
          {isActive && (
          <div className="contents">
            <FloatingFavoritesPill
              activeTool={activeTool}
              onSelectTool={handleSelectTool}
              containerRef={chartWrapperRef}
              containerWidth={paneRectState.width}
              containerHeight={paneRectState.height}
            />
          </div>
          )}

          {/* Bottom-left restore toggle when DrawingToolbar is collapsed */}
          {panelCollapsed && isActive && (
            <div
              data-drawings-toggle="true"
              onPointerDown={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
              className="pointer-events-auto absolute bottom-2.5 left-2.5 z-30"
            >
              <DrawingsPanelToggle collapsed={true} />
            </div>
          )}

          {/* Bar Replay Floating Control Bar */}
          {replaySnapshot.active && (
            <ReplayControls
              engine={replayEngine}
              timezone={timezone}
              theme={theme}
            />
          )}

          {/* Inline <textarea> for Text tool & Text double-click editing (synced via translate3d in ViewportSyncPrimitive) */}
          {inlineEditor && (
            <textarea
              ref={inlineTextareaRef}
              data-inline-editor="true"
              rows={2}
              value={inlineEditor.draftText}
              placeholder="Not ekleyin... (Enter: yeni satır, Ctrl+Enter: kaydet, Esc: iptal)"
              onChange={(e) => {
                const val = e.target.value;
                setInlineEditor((prev) =>
                  prev ? { ...prev, draftText: val } : null
                );
                const el = inlineTextareaRef.current;
                if (el) {
                  el.style.height = 'auto';
                  el.style.height = `${Math.max(36, el.scrollHeight + 2)}px`;
                }
              }}
              onPointerDown={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Escape') {
                  e.preventDefault();
                  cancelInlineTextEditor();
                  return;
                }
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                  e.preventDefault();
                  commitInlineTextEditor();
                }
              }}
              onBlur={commitInlineTextEditor}
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                transform: 'translate3d(-9999px, -9999px, 0)',
                fontSize: `${Math.max(10, Math.min(36, inlineEditor.drawing.fontSize ?? 13))}px`,
                fontWeight: inlineEditor.drawing.bold ? 700 : 500,
                fontStyle: inlineEditor.drawing.italic ? 'italic' : 'normal',
                textAlign: inlineEditor.drawing.textAlign ?? 'left',
                // [SIM-HIGH-24 | sim-10 XSS-02, security-colors rapor] Ek savunma: bellekte duran / başka kaynaktan
                // gelen çizim renkleri DOM style'a doğrulanmadan (ör. url(...)) yazılmasın.
                color: sanitizeCssColor(inlineEditor.drawing.color),
                backgroundColor: sanitizeCssColor(
                  inlineEditor.drawing.backgroundColor,
                  theme === 'light'
                    ? 'rgba(255, 255, 255, 0.96)'
                    : 'rgba(30, 34, 45, 0.96)'
                ),
                borderColor: sanitizeCssColor(
                  inlineEditor.drawing.borderColor,
                  'var(--tv-accent)'
                ),
              }}
              className="z-30 min-h-[36px] resize-none rounded border px-2 py-1.5 leading-snug shadow-lg outline-none"
            />
          )}

          {/* Top-Left TradingView Status Line & OHLC Legend (updated imperatively via DOM refs) */}
          <div
            ref={statusContainerRef}
            className="pointer-events-none absolute top-2.5 left-3 z-20 flex flex-col gap-0.5 rounded px-2 py-1 backdrop-blur-[2px]"
          >
            <div className="flex flex-wrap items-center gap-2 text-xs">
              {/* [SIM-NI-02 | sim-9 Feature-B] Düz `ticker.slice(0, 2)` yer tutucusu yerine SymbolBadge: FX'te çifte
                  para birimi SVG bayrağı, endeks/vadelide tek SVG rozet. statusLogoRef sarmalayıcıda kalır
                  (showLogo ile display 'inline-flex'/'none' değiştirilmeye devam eder). xs = 16px yükseklik,
                  eski h-4 logo ile aynı satır yüksekliği. Snapshot grafik canvas'ından üretildiği için etkilenmez. */}
              <span
                ref={statusLogoRef}
                className="inline-flex shrink-0 items-center"
                aria-hidden="true"
              >
                <SymbolBadge symbol={symbol} size="xs" />
              </span>
              <span ref={statusTitleRef} className="font-bold">
                {info.ticker} · {info.name} · {info.exchange}
              </span>
              <span className="opacity-60">·</span>
              <span className="font-semibold">
                {timeframe}
              </span>
              <span
                ref={statusMarketRef}
                className="inline-flex items-center gap-1 rounded bg-[var(--tv-elevated)]/80 px-1.5 py-px text-[10px] font-medium text-[var(--tv-text-muted)]"
              >
                <span
                  ref={statusMarketDotRef}
                  className="h-1.5 w-1.5 rounded-full bg-[#089981]"
                />
                <span ref={statusMarketTextRef}>
                  {formatMarketStatusLabel(quote?.marketStatus)}
                </span>
              </span>
              <span
                className={`rounded px-1.5 py-px text-[10px] font-semibold sm:hidden ${
                  info.gapless
                    ? 'bg-emerald-500/12 text-[#089981]'
                    : 'bg-amber-500/15 text-amber-500'
                }`}
              >
                {info.gapless
                  ? 'Gapless (FOREXCOM)'
                  : isQuoteDelayed(info, quote)
                    ? 'Session Gaps (10m Delayed)'
                    : 'Session Gaps (FOREXCOM CFD)'}
              </span>
              {magnetMode !== 'off' && (
                <span
                  className={`inline-flex items-center gap-0.5 rounded px-1.5 py-px text-[10px] font-semibold ${
                    magnetMode === 'strong'
                      ? 'bg-amber-500/15 text-amber-500'
                      : 'bg-[var(--tv-accent)]/15 text-[var(--tv-accent)]'
                  }`}
                >
                  <Magnet className="h-2.5 w-2.5" />
                  {magnetMode === 'strong' ? 'Strong Magnet' : 'Weak Magnet'}
                </span>
              )}
            </div>

            <div
              ref={ohlcRef}
              style={{ display: 'none' }}
              className="flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] tabular-nums"
            >
              <span
                ref={ohlcValuesGroupRef}
                className="inline-flex flex-wrap items-center gap-x-2.5"
              >
                <span className="text-[var(--tv-text-muted)]">
                  O <span ref={ohlcORef} />
                </span>
                <span className="text-[var(--tv-text-muted)]">
                  H <span ref={ohlcHRef} />
                </span>
                <span className="text-[var(--tv-text-muted)]">
                  L <span ref={ohlcLRef} />
                </span>
                <span className="text-[var(--tv-text-muted)]">
                  C <span ref={ohlcCRef} />
                </span>
              </span>
              <span ref={ohlcDeltaRef} className="font-medium" />
              <span ref={lastDayChangeRef} className="font-medium" />
            </div>

            {/* [2026-11-28] ^ / v düğmesiyle gösterge satırları gizlenir. */}
            <LegendCollapse>
              {chartLayers.map(({ plugin, layer }) => (
                <plugin.Legend key={plugin.id} controller={layer} onOpenSettings={() => setLayerSettingsOpen(plugin.id)} />
              ))}
              {/* [W1-D | göstergeler] Session Boxes / Δ IPDA / Seasonal legend satırları. */}
              {chartIndicators.legends}
            </LegendCollapse>
          </div>

          {/* Right Price-Scale Live Candle Countdown Label (positioned directly via DOM ref) */}
          <div
            ref={countdownRef}
            style={{ display: 'none' }}
            className="pointer-events-none absolute z-20 h-[17px] items-center justify-center rounded-[2px] px-1 text-[10px] font-semibold tabular-nums text-white shadow-sm"
          />

          {chartLayers.map(({ plugin }) => (
            <plugin.SettingsDialog
              key={plugin.id}
              open={layerSettingsOpen === plugin.id}
              onClose={() => setLayerSettingsOpen(null)}
            />
          ))}
          {/* [W1-D | göstergeler] Yeni göstergelerin ayar diyalogları (portal). */}
          {chartIndicators.dialogs}

          {/* Bar Replay Cut Selection Hint */}
          {replaySnapshot.status === 'selecting' && (
            <div className="pointer-events-none absolute bottom-20 left-3 z-20 rounded border border-[#2962ff]/50 bg-[var(--tv-panel)]/95 px-2.5 py-1 text-[11px] font-medium text-[var(--tv-text)] shadow-md">
              Bar Replay: Kesim noktası için bir muma tıklayın · Esc iptal
            </div>
          )}

          {/* Active Drawing Placement Hint */}
          {/* [LAYOUT | spec §2] Araç tüm bölmelerde senkron; yerleştirme ipucu yalnız aktif bölmede. */}
          {isActive &&
            replaySnapshot.status !== 'selecting' &&
            activeTool !== 'cursor' &&
            activeTool !== 'crosshair' && (
            <div className="pointer-events-none absolute bottom-3 left-3 z-20 rounded border border-[var(--tv-border)] bg-[var(--tv-panel)]/95 px-2.5 py-1 text-[11px] text-[var(--tv-text)] shadow-md">
              {activeTool === 'hline' &&
                'Yatay çizgi yerleştirmek için tıklayın · Ctrl/Cmd mıknatısı ters çevirir · Esc iptal'}
              {activeTool === 'vline' &&
                'Dikey çizgi yerleştirmek için tıklayın · Ctrl/Cmd mıknatısı ters çevirir · Esc iptal'}
              {activeTool === 'hray' &&
                'Yatay ışın başlangıcı için tıklayın · Esc iptal'}
              {(activeTool === 'trendline' || activeTool === 'ray') &&
                (multiAnchorRef.current?.tool === activeTool
                  ? 'Bitiş noktasını seçin · Shift ile 45° açı kilidi · Esc iptal'
                  : 'Başlangıç noktasına tıklayın veya sürükleyin · Esc iptal')}
              {activeTool === 'fib_retracement' &&
                (multiAnchorRef.current?.tool === 'fib_retracement'
                  ? 'İkinci Fibonacci noktasını seçin · Esc iptal'
                  : 'İlk Fibonacci noktasını seçin · Esc iptal')}
              {activeTool === 'fib_extension' &&
                (!multiAnchorRef.current || multiAnchorRef.current.tool !== 'fib_extension'
                  ? 'Adım 1/3: Başlangıç noktası (A) seçin · Esc iptal'
                  : !multiAnchorRef.current.anchor2
                    ? 'Adım 2/3: İkinci nokta (B) seçin · Esc iptal'
                    : 'Adım 3/3: Geri çekilme noktası (C) seçin · Esc iptal')}
              {activeTool === 'rectangle' &&
                (multiAnchorRef.current?.tool === 'rectangle'
                  ? 'İkinci köşeye tıklayın · Shift ile kare kilidi · Esc iptal'
                  : 'Başlangıç köşesi için grafiğe tıklayın · Esc iptal')}
              {activeTool === 'brush' &&
                'Serbest çizim için sol tuşla basılı tutup sürükleyin · Esc iptal'}
              {activeTool === 'text' &&
                'Metin notu eklemek için grafiğe tıklayın · Esc iptal'}
              {activeTool === 'measure' &&
                'Ölçüm yapmak için iki nokta seçin veya sürükleyin · Esc iptal'}
              {activeTool === 'zoom' &&
                'Yakınlaştırmak istediğiniz alanı sürükleyerek seçin · Esc iptal'}
            </div>
          )}

          {/* Quick Numeric+Enter Timeframe Switcher Overlay */}
          {tfInput && (
            <div className="pointer-events-none absolute top-1/2 left-1/2 z-30 -translate-x-1/2 -translate-y-1/2 rounded-lg border border-[var(--tv-border)] bg-[var(--tv-panel)]/95 px-4 py-2.5 text-center shadow-xl backdrop-blur-sm">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--tv-text-muted)]">
                Change Interval
              </div>
              <div className="mt-0.5 text-lg font-bold tabular-nums text-[var(--tv-text)]">
                {tfInput}
                {parseQuickTimeframeInput(tfInput) &&
                  parseQuickTimeframeInput(tfInput) !== tfInput && (
                    <span className="ml-2 text-xs font-semibold text-[var(--tv-accent)]">
                      → {parseQuickTimeframeInput(tfInput)}
                    </span>
                  )}
              </div>
              <div className="mt-0.5 text-[10px] text-[var(--tv-text-muted)]">
                {parseQuickTimeframeInput(tfInput)
                  ? 'Press Enter to apply · Esc to cancel'
                  : 'Enter 1..30, 60 (1h), 240 (4h), D, W, M'}
              </div>
            </div>
          )}

          {/* [TV-NAV | kullanıcı geri bildirimi 2026-11-27] TradingView alt gezinme butonları */}
          {navPill.visible && isActive !== false && (
            <div
              role="toolbar"
              aria-label="Grafik gezinme"
              data-chart-nav="true"
              onPointerDown={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
              onDoubleClick={(e) => e.stopPropagation()}
              style={{ left: `${navPill.cx}px`, top: `${navPill.top}px` }}
              className="absolute z-20 flex -translate-x-1/2 items-center gap-1.5"
            >
              {[
                { key: 'out', label: 'Uzaklaş', Icon: Minus, onClick: () => handleNavZoom(-1) },
                { key: 'in', label: 'Yakınlaş', Icon: Plus, onClick: () => handleNavZoom(1) },
                { key: 'left', label: 'Sola kaydır', Icon: ChevronLeft, onClick: () => handleNavScroll(-1), gap: true },
                { key: 'right', label: 'Sağa kaydır', Icon: ChevronRight, onClick: () => handleNavScroll(1) },
                { key: 'reset', label: 'Reset chart view (Alt+R)', Icon: RotateCcw, onClick: handleResetView, gap: true },
              ].map(({ key, label, Icon, onClick, gap }) => (
                <button
                  key={key}
                  type="button"
                  title={label}
                  aria-label={label}
                  onClick={onClick}
                  className={`flex h-[26px] w-[26px] items-center justify-center rounded-[5px] bg-[#363a45]/90 text-white shadow-sm transition-colors hover:bg-[#2a2e39] ${gap ? 'ml-2' : ''}`}
                >
                  <Icon className="h-3.5 w-3.5" strokeWidth={2.25} />
                </button>
              ))}
            </div>
          )}

          {/* Toast Notification */}
          {toast && (
            <div
              role="status"
              className={`absolute top-3 right-20 z-30 flex items-center gap-2 rounded-md border px-3 py-1.5 text-xs font-medium shadow-lg ${
                toast.tone === 'success'
                  ? 'border-[#089981]/40 bg-[var(--tv-panel)] text-[var(--tv-text)]'
                  : 'border-[#f23645]/40 bg-[var(--tv-panel)] text-[#f23645]'
              }`}
            >
              {toast.tone === 'success' ? (
                <Check className="h-3.5 w-3.5 text-[#089981]" />
              ) : (
                <AlertCircle className="h-3.5 w-3.5 text-[#f23645]" />
              )}
              <span>{toast.message}</span>
            </div>
          )}

          {/* Floating Drawing Toolbar for Selected Drawing */}
          {selectedDrawing &&
            !drawingsHidden &&
            !inlineEditor &&
            floatingToolbarAnchor && (
              <DrawingFloatingToolbar
                drawing={selectedDrawing}
                anchorBox={floatingToolbarAnchor}
                containerWidth={paneRectState.width}
                containerHeight={paneRectState.height}
                theme={theme}
                onUpdate={handleDrawingLiveUpdate}
                onCommit={handleDrawingCommit}
                onOpenSettings={(id, anchor) =>
                  setPropertiesPopover({ drawingId: id, anchorPoint: anchor })
                }
                onClone={handleCloneDrawingById}
                onCopy={(id) => {
                  void handleCopyDrawingById(id);
                }}
                onToggleLock={handleToggleLockDrawingById}
                onDelete={(id) => {
                  // [SELECT-RECT | 2026-11-30] Çoklu seçimde çöp kutusu da (Delete tuşu gibi) hepsini
                  // tek geri-al adımıyla siler; kilitli olanlar kalır.
                  const ids = multiSelRef.current;
                  if (ids.size > 1 && ids.has(id) && !lockedRef.current) {
                    const before = drawingsRef.current;
                    multiSelRef.current = new Set();
                    commitDrawings(before.filter((d) => !ids.has(d.id) || d.locked), before);
                    setSelectedDrawingId(null);
                    return;
                  }
                  handleRemoveDrawingById(id);
                }}
              />
            )}

          {/* Initial Loading / Empty / Error States */}
          {loading && (
            <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-[var(--tv-bg)]/45 backdrop-blur-[1px]">
              <div className="flex items-center gap-2 rounded-md border border-[var(--tv-border)] bg-[var(--tv-panel)] px-3 py-2 text-xs text-[var(--tv-text)] shadow">
                <RefreshCw className="h-3.5 w-3.5 animate-spin text-[var(--tv-accent)]" />
                <span>
                  Loading {info.ticker} ({timeframe}) candles...
                </span>
              </div>
            </div>
          )}

          {!loading && errorMsg && (
            <div className="absolute inset-0 z-20 flex items-center justify-center bg-[var(--tv-bg)]/75">
              <div className="flex max-w-sm flex-col items-center gap-2 rounded-md border border-[var(--tv-border)] bg-[var(--tv-panel)] p-4 text-center shadow-lg">
                <AlertCircle className="h-5 w-5 text-[#f23645]" />
                <p className="text-xs font-semibold text-[var(--tv-text)]">
                  Unable to load {info.ticker} ({timeframe})
                </p>
                <p className="text-[11px] text-[var(--tv-text-muted)]">
                  {errorMsg}
                </p>
                <button
                  type="button"
                  onClick={() => setReloadToken((n) => n + 1)}
                  className="mt-1 flex items-center gap-1.5 rounded bg-[var(--tv-accent)] px-3 py-1 text-xs font-medium text-white hover:opacity-90"
                >
                  <RefreshCw className="h-3 w-3" />
                  Retry
                </button>
              </div>
            </div>
          )}

          {!loading && !errorMsg && !hasBars && (
            <div className="absolute inset-0 z-20 flex items-center justify-center bg-[var(--tv-bg)]/60">
              <div className="flex max-w-xs flex-col items-center gap-2 rounded-md border border-[var(--tv-border)] bg-[var(--tv-panel)] p-4 text-center shadow">
                <p className="text-xs font-semibold text-[var(--tv-text)]">
                  No candles received for {info.ticker} ({timeframe})
                </p>
                <button
                  type="button"
                  onClick={() => setReloadToken((n) => n + 1)}
                  className="flex items-center gap-1.5 rounded bg-[var(--tv-accent)] px-3 py-1 text-xs font-medium text-white hover:opacity-90"
                >
                  <RefreshCw className="h-3 w-3" />
                  Reload Feed
                </button>
              </div>
            </div>
          )}
        </div>

        {/* [W1-C | Object Tree] Aktif bölmenin göstergeleri + çizimleri (grafiğin sağında yan panel). */}
        {isActive && objectTreeOpen && (
          <ObjectTreePanel
            symbol={symbol}
            timeframe={timeframe}
            chartType={chartType}
            drawings={drawings}
            selectedId={selectedDrawingId}
            globalLocked={drawingsLocked}
            globalHidden={drawingsHidden}
            onSelect={setSelectedDrawingId}
            onCommit={(next) => {
              commitDrawings(next);
              backDrawingsPrimitiveRef.current?.requestUpdate();
              scheduleOverlayRedraw();
            }}
            onRemove={handleRemoveDrawingById}
            onToggleLock={handleToggleLockDrawingById}
            onToast={showToast}
            onClose={toggleObjectTree}
          />
        )}
      </div>

      {/* Bottom Status Bar with Scale Reset + Log Toggle + Timezone Selector */}
      {renderChrome(
      <div className="flex h-8 shrink-0 items-center justify-between border-t border-[var(--tv-border)] bg-[var(--tv-panel)] px-3 text-[11px] text-[var(--tv-text-muted)]">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleResetView}
            title="Reset chart zoom and auto-fit price scale (Alt+R)"
            className="rounded px-1.5 py-0.5 text-[11px] font-medium text-[var(--tv-text-muted)] transition-colors hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)]"
          >
            Auto Fit
          </button>
          <button
            type="button"
            onClick={handleToggleLogScale}
            aria-pressed={isLogScale}
            title="Toggle Logarithmic Price Scale (Alt+L)"
            className={`rounded px-1.5 py-0.5 text-[11px] font-medium transition-colors ${
              isLogScale
                ? 'bg-[var(--tv-accent)]/15 text-[var(--tv-accent)]'
                : 'text-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)]'
            }`}
          >
            Log
          </button>
          {selectedDrawingId && !drawingsLocked && (
            <span className="hidden sm:inline">
              Seçili çizim · Taşı/düzenle · Çift tıkla: ayarlar ·{' '}
              <kbd className="rounded border border-[var(--tv-border)] px-1 text-[10px]">
                Del
              </kbd>{' '}
              sil
            </span>
          )}
        </div>

        <div ref={clockHostRef}>
          <TimezoneSelector
            timezone={timezone}
            nowMs={initialClockMs}
            onTimezoneChange={onTimezoneChange}
          />
        </div>
      </div>,
      chromeSlots?.bottomBar
      )}

      {/* Right-Click Context Menu */}
      <ChartContextMenu
        open={contextMenu.open}
        payload={contextMenu.payload}
        symbol={symbol}
        onClose={() => setContextMenu((prev) => ({ ...prev, open: false }))}
        onAddAlert={(price) => {
          setCreateAlertModal({ open: true, initialPrice: price, editingAlertId: null });
        }}
        onOpenDrawingSettings={(drawingId) => {
          const anchor = contextMenu.payload
            ? { x: contextMenu.payload.clientX, y: contextMenu.payload.clientY }
            : null;
          setPropertiesPopover({ drawingId, anchorPoint: anchor });
        }}
        onCopyDrawing={(drawingId) => {
          void handleCopyDrawingById(drawingId);
        }}
        onCloneDrawing={handleCloneDrawingById}
        visualOrderState={
          contextMenu.payload?.drawingId
            ? getVisualOrderState(drawings, [contextMenu.payload.drawingId])
            : null
        }
        onVisualOrder={handleVisualOrder}
        onToggleLockDrawing={handleToggleLockDrawingById}
        onRemoveDrawing={handleRemoveDrawingById}
        onResetView={handleResetView}
        onCopyPrice={(formattedPrice) => {
          void copyPriceToClipboard(formattedPrice).then((ok) => {
            showToast(
              ok ? `Fiyat kopyalandı: ${formattedPrice}` : 'Fiyat kopyalanamadı',
              ok ? 'success' : 'error'
            );
          });
        }}
        onPaste={() => {
          void handleMenuPaste();
        }}
        onTogglePinVerticalCursor={handleTogglePinVerticalCursor}
        onRemoveAllDrawings={handleRemoveAllDrawings}
        onOpenSettings={handleOpenSettingsModal}
      />

      {/* Drawing Properties Popover (Fib, Trend, Rect, Brush, Text, Lines) */}
      <FibPropertiesPopover
        open={Boolean(propertiesPopover && propertiesDrawing)}
        drawing={propertiesDrawing}
        anchorPoint={propertiesPopover?.anchorPoint ?? null}
        theme={theme}
        timeframe={timeframe}
        bars={barsRef.current}
        onUpdate={handleDrawingLiveUpdate}
        onCommit={handleDrawingCommit}
        onDuplicate={(d) => handleCloneDrawingById(d.id)}
        onDelete={handleRemoveDrawingById}
        onClose={() => setPropertiesPopover(null)}
      />

      {/* 4-Tab Pro Chart Settings Modal */}
      <ChartSettingsModal
        open={settingsModal.open}
        initialTab={settingsModal.initialTab}
        symbol={symbol}
        theme={theme}
        timezone={timezone}
        settings={committedSettings}
        onDraftChange={scheduleDraftSettingsPreview}
        onTimezoneChange={onTimezoneChange}
        onConfirm={(finalSettings) => {
          if (settingsPreviewRafRef.current !== null) {
            window.cancelAnimationFrame(settingsPreviewRafRef.current);
            settingsPreviewRafRef.current = null;
          }
          if (dataRebuildTimerRef.current !== null) {
            window.clearTimeout(dataRebuildTimerRef.current);
            dataRebuildTimerRef.current = null;
          }
          activeSettingsRef.current = finalSettings;
          setCommittedSettings(finalSettings);
          saveChartSettings(finalSettings);
          const nextLog = finalSettings.scalesAndLines.priceScaleMode === 'logarithmic';
          isLogScaleRef.current = nextLog;
          setIsLogScale(nextLog);
          applySettingsToChartNow(finalSettings, themeRef.current);
          rebuildSeriesDataIfNeeded(finalSettings, themeRef.current);
          setSettingsModal((prev) => ({ ...prev, open: false }));
        }}
        onCancel={() => {
          if (settingsPreviewRafRef.current !== null) {
            window.cancelAnimationFrame(settingsPreviewRafRef.current);
            settingsPreviewRafRef.current = null;
          }
          if (dataRebuildTimerRef.current !== null) {
            window.clearTimeout(dataRebuildTimerRef.current);
            dataRebuildTimerRef.current = null;
          }
          activeSettingsRef.current = committedSettings;
          const prevLog =
            committedSettings.scalesAndLines.priceScaleMode === 'logarithmic';
          isLogScaleRef.current = prevLog;
          setIsLogScale(prevLog);
          applySettingsToChartNow(committedSettings, themeRef.current);
          rebuildSeriesDataIfNeeded(committedSettings, themeRef.current);
          setSettingsModal((prev) => ({ ...prev, open: false }));
        }}
      />

      {/* Price Alert Creation Modal */}
      <CreateAlertModal
        open={createAlertModal.open}
        symbol={symbol}
        initialPrice={createAlertModal.initialPrice}
        settings={committedSettings}
        theme={theme}
        onCreate={(input: CreateAlertInput) => {
          if (
            input.notifications?.popup &&
            typeof window !== 'undefined' &&
            'Notification' in window &&
            Notification.permission === 'default'
          ) {
            void Notification.requestPermission().catch(() => undefined);
          }
          // [SIM-LOW-05 | sim-6 A5] createAlert geçersiz girdide RangeError fırlatır → hata toast'ı, çökme yok.
          let created: PriceAlert;
          try {
            created = alertEngine.createAlert(input);
          } catch (err) {
            showToast(
              err instanceof RangeError
                ? `Alarm oluşturulamadı: ${err.message}`
                : 'Alarm oluşturulamadı',
              'error'
            );
            return;
          }
          const formatted = formatPriceWithSettings(
            created.targetPrice,
            created.symbol,
            activeSettingsRef.current
          );
          showToast(
            `${SYMBOL_MAP[created.symbol].ticker} için ${formatted} seviyesinde alarm oluşturuldu`,
            'success'
          );
        }}
        // [SIM-NI-03 | sim-6 H1] Düzenleme modu: existingAlert + onUpdate birlikte verilince açılır.
        existingAlert={editingAlert}
        onUpdate={(alertId, patch) => {
          const updated = alertEngine.updateAlert(alertId, patch);
          showToast(
            updated ? 'Alarm güncellendi' : 'Alarm güncellenemedi',
            updated ? 'success' : 'error'
          );
        }}
        onClose={() =>
          setCreateAlertModal((prev) => ({ ...prev, open: false, editingAlertId: null }))
        }
      />
    </section>
  );
}
