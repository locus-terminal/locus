export type SymbolId =
  | 'UK100'
  | 'GER40'
  | 'NQ1!'
  | 'ES1!'
  | 'YM1!'
  | 'EURGBP'
  | 'EURUSD'
  | 'EURAUD'
  | 'EURCAD'
  | 'EURCHF'
  | 'EURNZD'
  | 'EURJPY'
  | 'GBPUSD'
  | 'GBPAUD'
  | 'GBPCAD'
  | 'GBPCHF'
  | 'GBPJPY'
  | 'GBPNZD'
  | 'AUDUSD'
  | 'AUDNZD'
  | 'AUDCAD'
  | 'AUDCHF'
  | 'AUDJPY'
  | 'NZDUSD'
  | 'NZDCAD'
  | 'NZDCHF'
  | 'NZDJPY'
  | 'CADJPY'
  | 'CADCHF'
  | 'CHFJPY'
  // [2026-11-28] Ek USD pariteleri + kripto
  | 'USDCAD'
  | 'USDCHF'
  | 'USDJPY'
  | 'BTCUSD'
  | 'ETHUSD'
  // [arkadaş geri bildirimi 2026-11-29] Metaller (FOREX.com MT5 spot: XAUUSD, XAGUSD)
  | 'XAUUSD'
  | 'XAGUSD';

export type SymbolGroupId =
  | 'indices-futures'
  | 'EUR'
  | 'GBP'
  | 'AUD'
  | 'NZD'
  | 'CAD-CHF'
  | 'USD'
  | 'crypto'
  | 'metals';

export type AssetClass = 'index' | 'future' | 'forex' | 'crypto' | 'metal';

export interface SymbolGroup {
  id: SymbolGroupId;
  label: string;
  symbols: readonly SymbolId[];
}

export interface SymbolInfo {
  id: SymbolId;
  ticker: SymbolId;
  name: string;
  exchange: string;
  group: SymbolGroupId;
  assetClass: AssetClass;
  /**
   * True for FOREX.com-style gapless charts (all FX + UK100 + GER40).
   * False ONLY for session-gapped futures: NQ1!, ES1!, YM1!.
   */
  gapless: boolean;
  decimals: number;
  pipSize: number;
  baseCurrency?: string;
  quoteCurrency: string;
}

export type Timeframe =
  | '1m'
  | '2m'
  | '3m'
  | '4m'
  | '5m'
  | '10m'
  | '15m'
  | '30m'
  | '1h'
  | '4h'
  | 'D'
  | 'W'
  | 'M'
  | '3M'
  | '6M'
  | '12M';

export interface TimeframeOption {
  id: Timeframe;
  label: string;
  seconds: number;
  category: 'minutes' | 'hours' | 'days';
}

export type OverviewRange =
  | '1D'
  | '5D'
  | '1M'
  | '3M'
  | '6M'
  | 'YTD'
  | '1Y'
  | '5Y'
  | '10Y'
  | 'ALL';

export interface OverviewRangeOption {
  id: OverviewRange;
  label: string;
  timeframe: Timeframe;
}

export type TimezoneId =
  | 'America/New_York'
  | 'UTC'
  | 'Europe/London'
  | 'Europe/Berlin'
  | 'Europe/Istanbul'
  | 'Asia/Tokyo'
  | 'Asia/Singapore'
  | 'Australia/Sydney'
  | 'America/Chicago';

export interface TimezoneOption {
  id: TimezoneId;
  label: string;
  utcOffsetLabel: string;
  offsetMinutes: number;
}

export type ThemeMode = 'light' | 'dark';

export type AppView = 'summary' | 'overview' | 'chart';

export type MarketStatus = 'open' | 'closed' | 'pre' | 'post';

export interface CandleBar {
  /** Unix timestamp in seconds (UTC) for lightweight-charts compatibility. */
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}

export interface QuoteTick {
  symbol: SymbolId;
  price: number;
  bid?: number;
  ask?: number;
  open?: number;
  high?: number;
  low?: number;
  prevClose: number;
  change: number;
  changePercent: number;
  /** Unix epoch in milliseconds. */
  timestamp: number;
  marketStatus: MarketStatus;
  source: string;
  delayed?: boolean;
}

export interface CandlesResponse {
  symbol: SymbolId;
  timeframe: Timeframe;
  gapless: boolean;
  source: string;
  bars: CandleBar[];
  lastUpdated: number;
}

export interface QuotesResponse {
  quotes: Partial<Record<SymbolId, QuoteTick>>;
  serverTime: number;
  providerStatus: string;
}

export type ConnectionStatus =
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'disconnected';

export type WsClientMessage =
  | { type: 'subscribe'; symbols: SymbolId[]; timeframe?: Timeframe }
  // [SIM-HIGH-05 | sim-2 F-3] Optional timeframe lets the client drop a single TF without dropping the symbol.
  | { type: 'unsubscribe'; symbols: SymbolId[]; timeframe?: Timeframe }
  | { type: 'ping' };

export type WsServerMessage =
  | { type: 'quote'; data: QuoteTick }
  | { type: 'quotes'; data: QuoteTick[] }
  | { type: 'bar'; symbol: SymbolId; timeframe: Timeframe; bar: CandleBar }
  | { type: 'status'; connected: boolean; provider: string; message?: string }
  | { type: 'pong'; serverTime: number };

export type DrawingToolType =
  | 'cursor'
  | 'crosshair'
  | 'trendline'
  | 'ray'
  | 'hray'
  | 'hline'
  | 'vline'
  | 'fib_retracement'
  | 'fib_extension'
  | 'rectangle'
  | 'brush'
  | 'text'
  | 'measure'
  | 'zoom'
  | 'long_position'
  | 'short_position';

export type DrawingLineStyle = 'solid' | 'dashed' | 'dotted';

export type DrawingZLayer = 'front' | 'back';

export type VisualOrderAction =
  | 'bring_to_front'
  | 'send_to_back'
  | 'bring_forward'
  | 'send_backward';

export interface DrawingAnchorPoint {
  /** UTC timestamp in seconds. */
  time: number;
  /** Price level on chart series. */
  price: number;
}

export interface DrawingTimeframeRange {
  enabled: boolean;
  min: number;
  max: number;
}

export interface DrawingVisibilityConfig {
  ticks: boolean;
  seconds: DrawingTimeframeRange;
  minutes: DrawingTimeframeRange;
  hours: DrawingTimeframeRange;
  days: DrawingTimeframeRange;
  weeks: DrawingTimeframeRange;
  months: DrawingTimeframeRange;
  ranges: boolean;
}

export interface FibLevelConfig {
  ratio: number;
  color: string;
  visible: boolean;
}

export interface HorizontalLineDrawing {
  id: string;
  type: 'hline';
  symbol: SymbolId;
  price: number;
  color: string;
  lineWidth?: number;
  lineStyle?: DrawingLineStyle;
  showPriceLabel?: boolean;
  text?: string;
  textColor?: string;
  fontSize?: number;
  visibility?: DrawingVisibilityConfig;
  locked?: boolean;
  visible?: boolean;
  zIndex?: number;
  zLayer?: DrawingZLayer;
  createdAt?: number;
  updatedAt?: number;
}

export interface VerticalLineDrawing {
  id: string;
  type: 'vline';
  symbol: SymbolId;
  time: number;
  color: string;
  lineWidth?: number;
  lineStyle?: DrawingLineStyle;
  showTimeLabel?: boolean;
  text?: string;
  textColor?: string;
  fontSize?: number;
  visibility?: DrawingVisibilityConfig;
  locked?: boolean;
  visible?: boolean;
  zIndex?: number;
  zLayer?: DrawingZLayer;
  createdAt?: number;
  updatedAt?: number;
}

export interface RectangleDrawing {
  id: string;
  type: 'rectangle';
  symbol: SymbolId;
  startTime: number;
  endTime: number;
  startPrice: number;
  endPrice: number;
  color: string;
  fillColor?: string;
  lineWidth?: number;
  lineStyle?: DrawingLineStyle;
  borderVisible?: boolean;
  middleLineVisible?: boolean;
  middleLineColor?: string;
  middleLineStyle?: DrawingLineStyle;
  middleLineWidth?: number;
  backgroundVisible?: boolean;
  extendLeft?: boolean;
  extendRight?: boolean;
  text?: string;
  textColor?: string;
  textFontSize?: number;
  textBold?: boolean;
  textItalic?: boolean;
  textAlign?: 'left' | 'center' | 'right';
  textVAlign?: 'top' | 'inside' | 'bottom';
  visibility?: DrawingVisibilityConfig;
  locked?: boolean;
  visible?: boolean;
  zIndex?: number;
  zLayer?: DrawingZLayer;
  createdAt?: number;
  updatedAt?: number;
}

/** [2026-11-29] TradingView tarzı Long/Short pozisyon aracı. */
export interface PositionDrawing {
  id: string;
  type: 'long_position' | 'short_position';
  symbol: SymbolId;
  /** Giriş zamanı (kutunun sol kenarı). */
  startTime: number;
  /** Kutunun sağ kenarı. */
  endTime: number;
  entryPrice: number;
  targetPrice: number;
  stopPrice: number;
  /** Çizgi/yazı rengi (giriş çizgisi). */
  color: string;
  profitColor?: string;
  lossColor?: string;
  lineWidth?: number;
  lineStyle?: DrawingLineStyle;
  visibility?: DrawingVisibilityConfig;
  locked?: boolean;
  visible?: boolean;
  zIndex?: number;
  zLayer?: DrawingZLayer;
  createdAt?: number;
  updatedAt?: number;
}

export interface TrendLineDrawing {
  id: string;
  type: 'trendline' | 'ray' | 'hray';
  symbol: SymbolId;
  startTime: number;
  endTime: number;
  startPrice: number;
  endPrice: number;
  color: string;
  lineWidth?: number;
  lineStyle?: DrawingLineStyle;
  extendLeft?: boolean;
  extendRight?: boolean;
  showPriceRange?: boolean;
  showPercentChange?: boolean;
  showAngle?: boolean;
  showBarsCount?: boolean;
  text?: string;
  textColor?: string;
  fontSize?: number;
  bold?: boolean;
  italic?: boolean;
  textAlign?: 'left' | 'center' | 'right';
  textVAlign?: 'top' | 'middle' | 'bottom';
  visibility?: DrawingVisibilityConfig;
  locked?: boolean;
  visible?: boolean;
  zIndex?: number;
  zLayer?: DrawingZLayer;
  createdAt?: number;
  updatedAt?: number;
}

export interface FibDrawing {
  id: string;
  type: 'fib_retracement' | 'fib_extension';
  symbol: SymbolId;
  startTime: number;
  startPrice: number;
  endTime: number;
  endPrice: number;
  /** Third anchor point used by Trend-Based Fib Extension. */
  extTime?: number;
  extPrice?: number;
  color: string;
  lineWidth?: number;
  lineStyle?: DrawingLineStyle;
  levels: FibLevelConfig[];
  useOneColor?: boolean;
  extendLeft?: boolean;
  extendRight?: boolean;
  reverse?: boolean;
  useLogScale?: boolean;
  showPrices?: boolean;
  showLevels?: boolean;
  levelLabelFormat?: 'values' | 'percent';
  labelsHorzAlign?: 'left' | 'center' | 'right';
  labelsVertAlign?: 'top' | 'middle' | 'bottom';
  fontSize?: number;
  showText?: boolean;
  text?: string;
  textColor?: string;
  textAlign?: 'left' | 'center' | 'right';
  textVAlign?: 'top' | 'middle' | 'bottom';
  backgroundOpacity?: number;
  trendLineVisible?: boolean;
  trendLineColor?: string;
  trendLineStyle?: DrawingLineStyle;
  trendLineWidth?: number;
  visibility?: DrawingVisibilityConfig;
  locked?: boolean;
  visible?: boolean;
  zIndex?: number;
  zLayer?: DrawingZLayer;
  createdAt?: number;
  updatedAt?: number;
}

export interface BrushDrawing {
  id: string;
  type: 'brush';
  symbol: SymbolId;
  points: DrawingAnchorPoint[];
  color: string;
  lineWidth?: number;
  lineStyle?: DrawingLineStyle;
  fillColor?: string;
  smooth?: boolean;
  visibility?: DrawingVisibilityConfig;
  locked?: boolean;
  visible?: boolean;
  zIndex?: number;
  zLayer?: DrawingZLayer;
  createdAt?: number;
  updatedAt?: number;
}

export interface TextDrawing {
  id: string;
  type: 'text';
  symbol: SymbolId;
  time: number;
  price: number;
  text: string;
  color: string;
  fontSize?: number;
  bold?: boolean;
  italic?: boolean;
  backgroundColor?: string;
  showBackground?: boolean;
  borderColor?: string;
  showBorder?: boolean;
  wordWrapWidth?: number;
  textAlign?: 'left' | 'center' | 'right';
  visibility?: DrawingVisibilityConfig;
  locked?: boolean;
  visible?: boolean;
  zIndex?: number;
  zLayer?: DrawingZLayer;
  createdAt?: number;
  updatedAt?: number;
}

export type ChartDrawing =
  | HorizontalLineDrawing
  | VerticalLineDrawing
  | RectangleDrawing
  | TrendLineDrawing
  | FibDrawing
  | BrushDrawing
  | TextDrawing
  | PositionDrawing;

export interface ThemeColorOverrides {
  upBody?: string;
  downBody?: string;
  upBorder?: string;
  downBorder?: string;
  upWick?: string;
  downWick?: string;
  background?: string;
  backgroundGradientEnd?: string;
  gridVert?: string;
  gridHorz?: string;
  crosshair?: string;
  crosshairLabelBg?: string;
  scaleText?: string;
  scaleBorder?: string;
  watermark?: string;
  sessionBreak?: string;
  ethShade?: string;
  priceLineUp?: string;
  priceLineDown?: string;
}

export type CanvasBackgroundType = 'solid' | 'gradient';
export type GridLineMode = 'both' | 'vert' | 'horz' | 'none';
export type SettingLineStyle = 'solid' | 'dashed' | 'dotted';
export type ChartPriceScaleMode = 'normal' | 'logarithmic' | 'percent' | 'indexed100';
export type TitleDisplayMode = 'ticker' | 'description' | 'tickerAndDescription';
export type PrecisionOverrideValue = 'default' | 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;

export interface ChartSymbolSettings {
  bodyVisible: boolean;
  borderVisible: boolean;
  wickVisible: boolean;
  colorBasedOnPreviousClose: boolean;
  precisionOverride: PrecisionOverrideValue;
  showSessionBreaks: boolean;
  highlightExtendedHours: boolean;
  // [W1-C | grafik türü] Çizgi grafik stili (opsiyonel: eski kayıtlar normalize edilirken doldurulur).
  lineColor?: string;
  lineWidth?: 1 | 2 | 3 | 4;
}

export interface ChartStatusLineSettings {
  showLogo: boolean;
  titleMode: TitleDisplayMode;
  showOpenMarketStatus: boolean;
  showOhlcValues: boolean;
  showBarChangeValues: boolean;
  showVolume: boolean;
  showLastDayChange: boolean;
  backgroundOpacity: number;
}

export interface ChartScalesAndLinesSettings {
  showLastPriceLine: boolean;
  showLastPriceLabel: boolean;
  showCountdown: boolean;
  showHighLowLabels: boolean;
  showPrePostMarketLine: boolean;
  priceScaleMode: ChartPriceScaleMode;
  invertScale: boolean;
  autoScale: boolean;
  alignLabels: boolean;
  showLeftAxis: boolean;
  showRightAxis: boolean;
  lockPriceToBarRatio: boolean;
  priceLineStyle: SettingLineStyle;
  priceLineWidth: 1 | 2 | 3 | 4;
  timeScaleTicksVisible: boolean;
  priceScaleTicksVisible: boolean;
  secondsVisible: boolean;
}

export interface ChartCanvasSettings {
  backgroundType: CanvasBackgroundType;
  gridMode: GridLineMode;
  gridStyle: SettingLineStyle;
  crosshairStyle: SettingLineStyle;
  crosshairWidth: 1 | 2 | 3 | 4;
  fontSize: number;
  scaleBorderVisible: boolean;
  marginTopPercent: number;
  marginBottomPercent: number;
  rightMarginBars: number;
  watermarkVisible: boolean;
  watermarkText: string;
  watermarkFontSize: number;
  navigationButtonsVisible: boolean;
  kineticScrollEnabled: boolean;
}

export interface ChartSettingsV1 {
  version: 1;
  statusLineOhlcDefaultedV2?: boolean;
  symbol: ChartSymbolSettings;
  statusLine: ChartStatusLineSettings;
  scalesAndLines: ChartScalesAndLinesSettings;
  canvas: ChartCanvasSettings;
  colors: {
    light: ThemeColorOverrides;
    dark: ThemeColorOverrides;
  };
}

export interface ChartSettingsTemplate {
  id: string;
  name: string;
  settings: ChartSettingsV1;
  createdAt: number;
  updatedAt: number;
}

export type ContextMenuTargetKind = 'pane' | 'drawing' | 'price-scale' | 'time-scale';

export interface ContextMenuPayload {
  clientX: number;
  clientY: number;
  localX: number;
  localY: number;
  targetKind: ContextMenuTargetKind;
  price: number | null;
  formattedPrice: string | null;
  time: number | null;
  formattedTime: string | null;
  drawingId: string | null;
  drawingType: ChartDrawing['type'] | null;
  drawingLocked: boolean;
  zLayer?: DrawingZLayer;
  drawingsCount: number;
  hasClipboardDrawing: boolean;
  isVerticalCursorPinned: boolean;
}

export interface DrawingClipboardEnvelope {
  schema: 'tv-drawing-clipboard-v1';
  copiedAt: number;
  sourceSymbol: SymbolId;
  sourceTimeframe?: Timeframe;
  drawings: ChartDrawing[];
}

export type PriceUnitType = 'pip' | 'point' | 'tick';

export interface SessionWindowMinutes {
  /** Inclusive start minute of day [0..1439] in exchangeTimezone. */
  startMinute: number;
  /** Exclusive end minute of day [0..1440] in exchangeTimezone. */
  endMinute: number;
}

export interface InstrumentSessionMeta {
  symbol: SymbolId;
  /** Display unit size for Ruler/Measure (e.g. 0.0001 FX pip, 0.01 JPY pip, 1 point). */
  unitSize: number;
  unitType: PriceUnitType;
  unitLabel: 'pip' | 'pips' | 'pt' | 'pts' | 'tick' | 'ticks';
  /** Minimum price increment (e.g. 0.25 for NQ1!/ES1!, 1 for YM1!, 0.00001 for EURUSD). */
  minMove: number;
  /** Base = 10 ** precision used by Lightweight Charts price formatter. */
  priceBase: number;
  precision: number;
  /** Official exchange / session IANA timezone for session breaks & RTH/ETH bands. */
  exchangeTimezone: TimezoneId;
  /** Minute of day [0..1439] in exchangeTimezone when daily trading session resets. */
  sessionBreakMinute: number;
  /** Regular Trading Hours window in exchangeTimezone, or null for 24/5 FX. */
  rthWindow: SessionWindowMinutes | null;
  /** Daily CME/CBOT maintenance break window in exchangeTimezone, if applicable. */
  maintenanceWindow: SessionWindowMinutes | null;
  is24x5: boolean;
  sessionDescription: string;
}

export type WatchlistColor =
  | 'red'
  | 'blue'
  | 'green'
  | 'orange'
  | 'purple'
  | 'none';

export interface WatchlistList {
  id: string;
  name: string;
  color: WatchlistColor;
  symbols: SymbolId[];
}
