// [BACKTEST | 2026-11-29] FX Replay benzeri backtest + live günlük veri modeli.
import type { SymbolId, Timeframe } from '../types/market.ts';

export interface PropRules {
  /** Hedef kâr, başlangıç bakiyesinin %'si. */
  profitTargetPct: number;
  /** Bir günde en fazla kayıp, başlangıç bakiyesinin %'si. */
  maxDailyLossPct: number;
  /** Toplam en fazla kayıp (başlangıç bakiyesinin altına), %. */
  maxTotalLossPct: number;
}

export type SessionKind = 'backtest' | 'prop';
export type SessionStatus = 'active' | 'passed' | 'failed' | 'finished';

export interface BtSession {
  id: string;
  name: string;
  kind: SessionKind;
  createdAt: number; // ms
  updatedAt: number; // ms
  /** Başlangıç bakiyesi ($). */
  balance: number;
  symbols: SymbolId[];
  /** Grafikte açık olan sembol (symbols içinden). */
  activeSymbol: SymbolId;
  timeframe: Timeframe;
  /** Seans başlangıcı, UTC sn. */
  startTime: number;
  /** Seans sonu, UTC sn; null = otomatik (veri bitene kadar). */
  endTime: number | null;
  /** Replay'in geldiği an (son açılan mumun kapanışı), UTC sn. */
  currentTime: number;
  /** Varsayılan risk, bakiyenin %'si. */
  riskPct: number;
  /** Sabit spread, pip (0 = kapalı). */
  spreadPips: number;
  /** İşlem başına komisyon ($, giriş+çıkış toplamı). */
  commission: number;
  strategyId: string | null;
  prop: PropRules | null;
  status: SessionStatus;
  /** Seansta harcanan süre (ms) — dashboard'daki "saat" grafiği için. */
  timeSpentMs: number;
}

export type TradeSide = 'long' | 'short';
export type OrderType = 'market' | 'limit' | 'stop';
export type TradeStatus = 'pending' | 'open' | 'closed' | 'cancelled';
export type ExitReason = 'tp' | 'sl' | 'manual' | 'session-end';

export interface BtTrade {
  id: string;
  sessionId: string;
  symbol: SymbolId;
  side: TradeSide;
  orderType: OrderType;
  status: TradeStatus;
  /** Emrin verildiği an (replay saati), UTC sn. */
  createdTime: number;
  /** Limit/stop için tetik fiyatı; market'ta dolum fiyatı. */
  entryPrice: number;
  entryTime: number | null;
  /** null = stopsuz işlem (büyüklük $/pip ile verilir, R hesaplanmaz). */
  stopPrice: number | null;
  targetPrice: number | null;
  /** Bu işlemde riske edilen $ (giriş→stop). */
  riskAmount: number;
  /** Fiyat birimi başına $ (riskAmount / |entry-stop|). Lot karşılığı yaklaşık. */
  unitsPerPrice: number;
  exitTime: number | null;
  exitPrice: number | null;
  exitReason: ExitReason | null;
  /** Net K/Z ($, komisyon dahil). */
  pnl: number;
  /** K/Z, R cinsinden (komisyon hariç). */
  rMultiple: number;
  commission: number;
  /** İşlem süresince en iyi fiyat (MFE) — "ideal R" için. */
  bestPrice: number | null;
  notes: string;
  tags: string[];
  /** Gerçek (duvar) saati, ms. */
  createdAt: number;
}

export interface BtStrategy {
  id: string;
  name: string;
  description: string;
  /** Kontrol listesi maddeleri. */
  checklist: string[];
  createdAt: number;
}

/** mt5-sync: trade MT5'inden doğrudan eşitlenen hesap. */
export type LiveSource = 'mt5-report' | 'csv' | 'manual' | 'mt5-sync';

export interface LiveAccount {
  id: string;
  name: string;
  broker: string;
  login: string;
  currency: string;
  source: LiveSource;
  initialBalance: number;
  createdAt: number;
  /** MT5 sunucu adı (eşitlenen hesaplarda hesabı tanımak için). */
  server?: string;
  /** demo / real (MT5'ten). */
  mode?: string;
  /** MT5'in bildirdiği güncel bakiye (son eşitlemede). */
  balance?: number | null;
  /** Son başarılı eşitleme (ms). */
  lastSync?: number | null;
  /** Son eşitleme hatası (gösterim için). */
  syncError?: string | null;
}

export interface LiveTrade {
  id: string;
  accountId: string;
  /** Broker'daki sembol adı (ör. EURUSD, NAS100). */
  symbol: string;
  side: TradeSide;
  volume: number;
  openTime: number; // UTC sn
  closeTime: number; // UTC sn
  openPrice: number;
  closePrice: number;
  stopPrice: number | null;
  targetPrice: number | null;
  /** Broker'ın verdiği net kâr (komisyon + swap dahil). */
  profit: number;
  commission: number;
  swap: number;
  /** Broker'daki pozisyon/işlem numarası (tekrar içe aktarımda çift kaydı önler). */
  ticket: string;
  notes: string;
  tags: string[];
  /** İşlemin geldiği yer (yoksa hesabın kaynağı). */
  source?: LiveSource;
  /** Emir türü (MT5 eşitlemede market/other). */
  orderType?: string;
}

export interface BacktestState {
  version: 1;
  sessions: BtSession[];
  trades: BtTrade[];
  strategies: BtStrategy[];
  tags: string[];
  liveAccounts: LiveAccount[];
  liveTrades: LiveTrade[];
}
