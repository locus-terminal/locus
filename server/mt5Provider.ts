// [MT5 | yasal veri kaynağı 2026-11-27] FOREX.com MT5 demo terminalinden (MetaQuotes'un resmi
// `MetaTrader5` Python API'si, yerel `scripts/mt5_bridge.py` köprüsü üzerinden) quote ve mum
// verisi sağlar. TradingView'in belgelenmemiş WebSocket'inin yerini alır. Yalnız 127.0.0.1'e bağlanır.
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ALL_SYMBOL_IDS, TIMEFRAME_SECONDS, isGaplessSymbol } from '../src/constants/symbols.ts';
import type {
  CandleBar,
  OverviewRange,
  QuoteTick,
  SymbolId,
  Timeframe,
} from '../src/types/market.ts';
import {
  aggregateBars,
  applyRangeAndLimit,
  getBucketTime,
  getRequestedTargetBarCount,
  normalizeAndSortBars,
  stitchGaplessBars,
} from './ohlc.ts';

export const MT5_SOURCE = 'forexcom-mt5';

type Mt5Timeframe =
  | 'M1'
  | 'M2'
  | 'M3'
  | 'M4'
  | 'M5'
  | 'M10'
  | 'M15'
  | 'M30'
  | 'H1'
  | 'H4'
  | 'D1'
  | 'W1'
  | 'MN1';

interface Mt5Plan {
  tf: Mt5Timeframe;
  /** Number of MN1 bars per output bar for 3M/6M/12M (aggregated locally); null = native. */
  months: 3 | 6 | 12 | null;
}

// [MT5 | yasal veri kaynağı 2026-11-27] App timeframe -> MT5 timeframe. MT5 has M2/M3/M4/M10
// natively; only 3M/6M/12M are rolled up from MN1 (server-calendar month aligned).
const MT5_PLAN: Record<Timeframe, Mt5Plan> = {
  '1m': { tf: 'M1', months: null },
  '2m': { tf: 'M2', months: null },
  '3m': { tf: 'M3', months: null },
  '4m': { tf: 'M4', months: null },
  '5m': { tf: 'M5', months: null },
  '10m': { tf: 'M10', months: null },
  '15m': { tf: 'M15', months: null },
  '30m': { tf: 'M30', months: null },
  '1h': { tf: 'H1', months: null },
  '4h': { tf: 'H4', months: null },
  D: { tf: 'D1', months: null },
  W: { tf: 'W1', months: null },
  M: { tf: 'MN1', months: null },
  '3M': { tf: 'MN1', months: 3 },
  '6M': { tf: 'MN1', months: 6 },
  '12M': { tf: 'MN1', months: 12 },
};

export function getMt5Plan(timeframe: Timeframe): Mt5Plan {
  return MT5_PLAN[timeframe];
}

interface BridgeQuote {
  bid: number;
  ask: number | null;
  last: number;
  timeMs: number;
  dailyOpen: number | null;
  dailyHigh: number | null;
  dailyLow: number | null;
  prevClose: number | null;
}

export interface Mt5BridgeHealth {
  connected: boolean;
  last_error?: string | null;
  terminal: { company?: string; name?: string; connected?: boolean } | null;
  account: { server?: string; login_masked?: string | null } | null;
  serverUtcOffsetSec: number | null;
  offsetMethod?: string | null;
  mapped: number;
  missing: string[];
}

export interface Mt5Status {
  /** Bridge HTTP server answered the last /health probe. */
  bridgeReachable: boolean;
  /** Bridge reports an initialized MT5 terminal. */
  mt5Connected: boolean;
  /** The bridge child process was spawned by this server (vs. started by the user). */
  bridgeSpawned: boolean;
  bridgeUrl: string;
  health: Mt5BridgeHealth | null;
  lastError: string | null;
  lastQuoteAt: number | null;
}

export interface LiveTarget {
  symbol: SymbolId;
  timeframe: Timeframe;
}

export interface Mt5ProviderOptions {
  onQuoteTicks: (ticks: QuoteTick[]) => void;
  /** Latest MT5 bars (ascending, UTC) for an active (symbol, timeframe) live target. */
  onLiveBars: (symbol: SymbolId, timeframe: Timeframe, bars: CandleBar[]) => void;
  getLiveTargets: () => LiveTarget[];
  hasClients: () => boolean;
  onStatusChange?: (status: Mt5Status) => void;
  /** MT5 server UTC offset changed (e.g. DST, or ny+7 guess replaced by live-tick detection). */
  onOffsetChange?: (oldOffset: number, newOffset: number) => void;
  log?: (line: string) => void;
}

const QUOTE_POLL_ACTIVE_MS = 300;
const QUOTE_POLL_IDLE_MS = 2000;
const BAR_POLL_MS = 1000;
const HEALTH_POLL_MS = 5000;
const HEALTH_POLL_DISCONNECTED_MS = 1000;
const MAX_CONCURRENT_BAR_REQUESTS = 4;
const RESTART_MIN_MS = 2000;
const RESTART_MAX_MS = 30_000;
const STALE_QUOTE_MS = 5 * 60_000;
/** Shift that maps any broker server-month start (UTC-10h..UTC+10h) into the same UTC month. */
const MONTH_BUCKET_SHIFT_SEC = 12 * 3600;

const BRIDGE_SCRIPT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'scripts',
  'mt5_bridge.py'
);

function finite(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

/**
 * [MT5 | yasal veri kaynağı 2026-11-27] 3M/6M/12M from MN1 bars. The bridge labels MN1 bars with the
 * trading month start at 00:00 UTC (TradingView/app calendar convention). The +12h shift / per-bucket
 * offset logic below is kept defensive: with calendar labels the offset is 0 and the output label is the
 * bucket's first month start (00:00 UTC).
 */
export function aggregateMonthlyBars(monthBars: CandleBar[], months: 3 | 6 | 12): CandleBar[] {
  const unit = months === 3 ? '3M' : months === 6 ? '6M' : '12M';
  const sorted = normalizeAndSortBars(monthBars);
  const offsetByBucket = new Map<number, number>();
  const shifted = sorted.map((b) => {
    const monthStart = getBucketTime(b.time + MONTH_BUCKET_SHIFT_SEC, { kind: 'calendar', unit: 'M' });
    const bucket = getBucketTime(monthStart, { kind: 'calendar', unit });
    if (!offsetByBucket.has(bucket)) {
      // First (earliest) month of this bucket: server offset = monthStart - utcLabel.
      offsetByBucket.set(bucket, monthStart - b.time);
    }
    return { ...b, time: monthStart };
  });
  const aggregated = aggregateBars(shifted, { kind: 'calendar', unit });
  return aggregated.map((bar) => {
    const offset = offsetByBucket.get(bar.time) ?? 0;
    const label = bar.time - offset;
    return {
      time: label,
      open: bar.open,
      high: bar.high,
      low: bar.low,
      close: bar.close,
      ...(bar.volume !== undefined ? { volume: bar.volume } : {}),
    };
  });
}

export class Mt5Provider {
  private readonly opts: Mt5ProviderOptions;
  private readonly port: number;
  private readonly baseUrl: string;
  private readonly autostart: boolean;
  private child: ChildProcess | null = null;
  private stopping = false;
  private restartAttempt = 0;
  private restartTimer: ReturnType<typeof setTimeout> | null = null;
  private quoteTimer: ReturnType<typeof setTimeout> | null = null;
  private barTimer: ReturnType<typeof setTimeout> | null = null;
  private healthTimer: ReturnType<typeof setTimeout> | null = null;
  private pythonCandidates: string[];
  private pythonIndex = 0;
  private readonly lastSent = new Map<SymbolId, string>();
  private status: Mt5Status;
  private lastStatusKey = '';
  private lastOffset: number | null = null;

  constructor(opts: Mt5ProviderOptions) {
    this.opts = opts;
    const rawPort = Number(process.env.MT5_BRIDGE_PORT || 8765);
    this.port = Number.isInteger(rawPort) && rawPort > 0 && rawPort < 65536 ? rawPort : 8765;
    this.baseUrl = `http://127.0.0.1:${this.port}`;
    this.autostart = process.env.MT5_BRIDGE_AUTOSTART !== '0';
    const custom = process.env.MT5_PYTHON?.trim();
    this.pythonCandidates = custom
      ? [custom]
      : process.platform === 'win32'
        ? ['python', 'py']
        : ['python3', 'python'];
    this.status = {
      bridgeReachable: false,
      mt5Connected: false,
      bridgeSpawned: false,
      bridgeUrl: this.baseUrl,
      health: null,
      lastError: null,
      lastQuoteAt: null,
    };
  }

  private log(line: string): void {
    (this.opts.log ?? ((l: string) => console.log(l)))(line);
  }

  get connected(): boolean {
    return this.status.bridgeReachable && this.status.mt5Connected;
  }

  getStatus(): Mt5Status {
    return { ...this.status };
  }

  /** Short provider status string for /api/quotes, /api/health and WS `status` messages. */
  getProviderStatus(): string {
    if (this.connected) return MT5_SOURCE;
    if (this.status.bridgeReachable) return 'mt5-terminal-disconnected';
    return 'mt5-bridge-unreachable';
  }

  async start(): Promise<void> {
    this.stopping = false;
    process.once('exit', () => this.killChild());
    const reachable = await this.probeHealth();
    if (reachable) {
      this.log(`[mt5] using already running bridge at ${this.baseUrl}`);
    } else if (this.autostart) {
      this.spawnBridge();
    } else {
      this.log('[mt5] MT5_BRIDGE_AUTOSTART=0 and no bridge reachable; waiting for a manual bridge');
    }
    this.scheduleHealth(HEALTH_POLL_DISCONNECTED_MS);
    this.scheduleQuotes(200);
    this.scheduleBars(BAR_POLL_MS);
  }

  stop(): void {
    this.stopping = true;
    for (const t of [this.restartTimer, this.quoteTimer, this.barTimer, this.healthTimer]) {
      if (t) clearTimeout(t);
    }
    this.restartTimer = this.quoteTimer = this.barTimer = this.healthTimer = null;
    this.killChild();
  }

  // ---------------------------------------------------------------- bridge process

  private killChild(): void {
    const child = this.child;
    this.child = null;
    if (child && child.exitCode === null) {
      try {
        child.kill();
      } catch {
        // already gone
      }
    }
  }

  private spawnBridge(): void {
    if (this.stopping || this.child) return;
    const python = this.pythonCandidates[this.pythonIndex % this.pythonCandidates.length];
    // [MT5 | yasal veri kaynağı 2026-11-27] Fixed argv, no shell, hidden window. stdin stays a pipe:
    // the bridge exits when it closes (backend died), so no orphan keeps the port.
    let child: ChildProcess;
    try {
      child = spawn(python, ['-u', BRIDGE_SCRIPT], {
        shell: false,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
        env: {
          ...process.env,
          MT5_BRIDGE_PORT: String(this.port),
          MT5_BRIDGE_PARENT_WATCH: '1',
          PYTHONIOENCODING: 'utf-8',
          PYTHONUNBUFFERED: '1',
        },
      });
    } catch (err) {
      this.onChildGone(python, null, err);
      return;
    }
    this.child = child;
    this.status.bridgeSpawned = true;
    this.log(`[mt5] starting bridge: ${python} ${BRIDGE_SCRIPT} (port ${this.port})`);

    const pipeLines = (stream: NodeJS.ReadableStream | null, warn: boolean) => {
      if (!stream) return;
      let buf = '';
      stream.setEncoding('utf8');
      stream.on('data', (chunk: string) => {
        buf += chunk;
        let idx: number;
        while ((idx = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, idx).replace(/\r$/, '');
          buf = buf.slice(idx + 1);
          if (line.trim()) (warn ? console.warn : console.log)(`[mt5-bridge] ${line}`);
        }
      });
    };
    pipeLines(child.stdout, false);
    pipeLines(child.stderr, true);

    let gone = false;
    const finish = (code: number | null, err: unknown) => {
      if (gone) return;
      gone = true;
      if (this.child === child) this.child = null;
      this.onChildGone(python, code, err);
    };
    child.on('error', (err) => {
      // ENOENT etc.: the process never ran ('close' may or may not follow).
      if ((err as NodeJS.ErrnoException).code === 'ENOENT' || child.pid === undefined) finish(null, err);
      else console.warn('[mt5] bridge process error:', err.message);
    });
    child.on('close', (code) => finish(code, null));
  }

  private onChildGone(python: string, code: number | null, err: unknown): void {
    if (this.stopping) return;
    const enoent = (err as NodeJS.ErrnoException | null)?.code === 'ENOENT';
    // 9009 = Windows "python not found" / Microsoft Store alias stub.
    if ((enoent || code === 9009) && this.pythonCandidates.length > 1) {
      this.pythonIndex += 1;
    }
    const reason = enoent ? `${python} not found` : `exit code ${code}`;
    this.status.lastError = `bridge stopped (${reason})`;
    const delay = Math.min(RESTART_MAX_MS, RESTART_MIN_MS * 2 ** this.restartAttempt);
    this.restartAttempt += 1;
    this.log(`[mt5] bridge stopped (${reason}); restarting in ${Math.round(delay / 1000)}s`);
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      void this.probeHealth().then((ok) => {
        if (!ok && this.autostart) this.spawnBridge();
      });
    }, delay);
    this.restartTimer.unref?.();
  }

  // ---------------------------------------------------------------- HTTP

  private async getJson<T>(pathAndQuery: string, timeoutMs = 3000): Promise<T> {
    const res = await fetch(`${this.baseUrl}${pathAndQuery}`, {
      signal: AbortSignal.timeout(timeoutMs),
      headers: { Accept: 'application/json' },
    });
    let body: unknown;
    try {
      body = await res.json();
    } catch {
      throw new Error(`MT5 bridge HTTP ${res.status} (non-JSON)`);
    }
    if (!res.ok) {
      const msg = (body as { error?: unknown })?.error;
      throw new Error(`MT5 bridge HTTP ${res.status}: ${typeof msg === 'string' ? msg : 'error'}`);
    }
    return body as T;
  }

  private async probeHealth(): Promise<boolean> {
    try {
      const health = await this.getJson<Mt5BridgeHealth>('/health', 1500);
      this.status.bridgeReachable = true;
      this.status.mt5Connected = !!health.connected;
      this.status.health = health;
      if (health.connected) this.restartAttempt = 0;
      const offset = health.serverUtcOffsetSec;
      if (typeof offset === 'number') {
        if (this.lastOffset !== null && offset !== this.lastOffset) {
          this.log(`[mt5] server UTC offset changed ${this.lastOffset}s -> ${offset}s`);
          this.opts.onOffsetChange?.(this.lastOffset, offset);
        }
        this.lastOffset = offset;
      }
    } catch (err) {
      this.status.bridgeReachable = false;
      this.status.mt5Connected = false;
      this.status.lastError = err instanceof Error ? err.message : String(err);
    }
    this.emitStatusIfChanged();
    return this.status.bridgeReachable;
  }

  private emitStatusIfChanged(): void {
    const key = `${this.status.bridgeReachable}|${this.status.mt5Connected}`;
    if (key === this.lastStatusKey) return;
    this.lastStatusKey = key;
    this.log(`[mt5] status: ${this.getProviderStatus()}`);
    if (this.connected && this.quoteTimer) {
      // Just (re)connected: fetch quotes right away instead of waiting for the idle interval.
      clearTimeout(this.quoteTimer);
      this.scheduleQuotes(0);
    }
    this.opts.onStatusChange?.(this.getStatus());
  }

  private scheduleHealth(ms: number): void {
    if (this.stopping) return;
    this.healthTimer = setTimeout(async () => {
      this.healthTimer = null;
      const ok = await this.probeHealth();
      if (!ok && this.autostart && !this.child && !this.restartTimer) {
        // A bridge started by the user went away: take over.
        this.spawnBridge();
      }
      // Faster probing while not connected so a just-started bridge/terminal is picked up quickly.
      this.scheduleHealth(this.connected ? HEALTH_POLL_MS : HEALTH_POLL_DISCONNECTED_MS);
    }, ms);
    this.healthTimer.unref?.();
  }

  // ---------------------------------------------------------------- quotes

  private scheduleQuotes(ms: number): void {
    if (this.stopping) return;
    this.quoteTimer = setTimeout(async () => {
      this.quoteTimer = null;
      await this.pollQuotes();
      this.scheduleQuotes(this.opts.hasClients() ? QUOTE_POLL_ACTIVE_MS : QUOTE_POLL_IDLE_MS);
    }, ms);
    this.quoteTimer.unref?.();
  }

  private async pollQuotes(): Promise<void> {
    if (!this.status.bridgeReachable) return;
    let payload: { quotes?: Record<string, BridgeQuote> };
    try {
      payload = await this.getJson('/quotes', 2000);
    } catch (err) {
      this.status.lastError = err instanceof Error ? err.message : String(err);
      return;
    }
    const now = Date.now();
    const ticks: QuoteTick[] = [];
    for (const symbol of ALL_SYMBOL_IDS) {
      const q = payload.quotes?.[symbol];
      if (!q) continue;
      const tick = toQuoteTick(symbol, q, now);
      if (!tick) continue;
      // Only changed prices go to the broadcast path.
      const key = `${tick.price}|${tick.bid}|${tick.ask}|${tick.timestamp}|${tick.high}|${tick.low}|${tick.prevClose}`;
      if (this.lastSent.get(symbol) === key) continue;
      this.lastSent.set(symbol, key);
      ticks.push(tick);
    }
    this.status.lastQuoteAt = now;
    if (ticks.length > 0) this.opts.onQuoteTicks(ticks);
  }

  // ---------------------------------------------------------------- live bars

  private scheduleBars(ms: number): void {
    if (this.stopping) return;
    this.barTimer = setTimeout(async () => {
      this.barTimer = null;
      const started = Date.now();
      await this.pollLiveBars();
      this.scheduleBars(Math.max(100, BAR_POLL_MS - (Date.now() - started)));
    }, ms);
    this.barTimer.unref?.();
  }

  /**
   * [MT5 | yasal veri kaynağı 2026-11-27] Every active (symbol, timeframe) gets its last bars from
   * MT5 about once a second (max 4 requests in flight) — every symbol has a real live candle, no
   * single upstream live slot (removes the SIM-HIGH-09 one-slot limitation).
   */
  private async pollLiveBars(): Promise<void> {
    if (!this.connected) return;
    const seen = new Set<string>();
    const queue: LiveTarget[] = [];
    for (const t of this.opts.getLiveTargets()) {
      const k = `${t.symbol}:${t.timeframe}`;
      if (seen.has(k)) continue;
      seen.add(k);
      queue.push(t);
    }
    const worker = async () => {
      for (let t = queue.shift(); t; t = queue.shift()) {
        try {
          const bars = await this.fetchLatestBars(t.symbol, t.timeframe);
          if (bars.length > 0) this.opts.onLiveBars(t.symbol, t.timeframe, bars);
        } catch {
          // transient; next round retries
        }
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(MAX_CONCURRENT_BAR_REQUESTS, queue.length) }, worker)
    );
  }

  private async fetchLatestBars(symbol: SymbolId, timeframe: Timeframe): Promise<CandleBar[]> {
    const plan = MT5_PLAN[timeframe];
    if (plan.months === null) {
      return this.fetchBridgeBars(symbol, plan.tf, 2);
    }
    // Whole current bucket + one: aggregate, emit only the (complete) last bucket.
    const monthBars = await this.fetchBridgeBars(symbol, 'MN1', plan.months + 1);
    const agg = aggregateMonthlyBars(monthBars, plan.months);
    return agg.slice(-1);
  }

  /**
   * [BACKTEST | 2026-11-29] Belirli bir zamandan (UTC sn) GERİYE `count` bar. Backtest seansı
   * istediği tarihten başlasın diye; yalnız gün içi/gün/hafta TF'leri (aylık birleştirme yok).
   */
  async fetchCandlesBefore(symbol: SymbolId, timeframe: Timeframe, to: number, count: number): Promise<CandleBar[]> {
    if (!this.status.bridgeReachable) await this.probeHealth();
    if (!this.status.bridgeReachable) throw new Error('MT5 bridge unreachable');
    if (!this.status.mt5Connected) throw new Error('MT5 terminal not connected');
    const plan = MT5_PLAN[timeframe];
    if (plan.months !== null) throw new Error('timeframe not supported for backtest');
    // İlk istekte MT5 eski geçmişi sunucudan indirir; bu uzun sürebilir (45 sn'ye kadar beklenir).
    let bars = await this.fetchBridgeBars(symbol, plan.tf, Math.min(5000, Math.max(1, count)), to, 45_000);
    if (isGaplessSymbol(symbol)) bars = stitchGaplessBars(bars);
    return bars;
  }

  private async fetchBridgeBars(
    symbol: SymbolId,
    tf: Mt5Timeframe,
    count: number,
    to?: number,
    timeoutMs = 10_000
  ): Promise<CandleBar[]> {
    const params = new URLSearchParams({ symbol, tf, count: String(Math.min(5000, Math.max(1, count))) });
    if (to !== undefined) params.set('to', String(Math.floor(to)));
    const json = await this.getJson<{ bars?: CandleBar[] }>(`/candles?${params.toString()}`, timeoutMs);
    return normalizeAndSortBars(Array.isArray(json.bars) ? json.bars : []);
  }

  // ---------------------------------------------------------------- economic calendar

  /**
   * [W1-E | MT5 ekonomik takvim 2026-11-28] Köprünün `/calendar` yanıtı (MQL5 servisinin yazdığı
   * MetaQuotes takvimi; zamanlar köprüde UTC'ye çevrilir). Yalnız 127.0.0.1; ham JSON döner,
   * doğrulama server/calendar.ts'te.
   */
  async fetchCalendar(fromSec: number, toSec: number): Promise<unknown> {
    if (!this.status.bridgeReachable) throw new Error('MT5 bridge unreachable');
    const params = new URLSearchParams({
      from: String(Math.max(0, Math.floor(fromSec))),
      to: String(Math.max(0, Math.floor(toSec))),
    });
    return this.getJson<unknown>(`/calendar?${params.toString()}`, 5000);
  }

  // ---------------------------------------------------------------- history (REST)

  /** History for /api/candles; same range/limit semantics as the TradingView path. */
  async fetchCandles(
    symbol: SymbolId,
    timeframe: Timeframe,
    range?: OverviewRange,
    limit?: number
  ): Promise<CandleBar[]> {
    // [UNABLE | 2026-11-28] Uygulama yeni açılırken gizli MT5 birkaç saniyede bağlanır; ilk grafik isteği
    // hemen düşüp "Unable to load" göstermesin diye ~8 sn'ye kadar bağlantı beklenir.
    const deadline = Date.now() + 8000;
    while (!this.status.bridgeReachable || !this.status.mt5Connected) {
      await this.probeHealth();
      if (this.status.bridgeReachable && this.status.mt5Connected) break;
      if (Date.now() >= deadline) break;
      await new Promise((r) => setTimeout(r, 700));
    }
    if (!this.status.bridgeReachable) throw new Error('MT5 bridge unreachable');
    if (!this.status.mt5Connected) throw new Error('MT5 terminal not connected');
    const plan = MT5_PLAN[timeframe];
    const target = getRequestedTargetBarCount(range, limit);
    let bars: CandleBar[];
    if (plan.months === null) {
      bars = await this.fetchBridgeBars(symbol, plan.tf, Math.min(5000, target));
    } else {
      const monthBars = await this.fetchBridgeBars(
        symbol,
        'MN1',
        Math.min(5000, target * plan.months + plan.months)
      );
      bars = aggregateMonthlyBars(monthBars, plan.months);
    }
    // [GAPLESS | const.md §2] TradingView FOREXCOM gibi gapsız (NQ1!/ES1!/YM1! hariç).
    if (isGaplessSymbol(symbol)) bars = stitchGaplessBars(bars);
    return applyRangeAndLimit(bars, range, limit);
  }
}

function toQuoteTick(symbol: SymbolId, q: BridgeQuote, now: number): QuoteTick | null {
  const bid = finite(q.bid);
  const ts = finite(q.timeMs);
  if (bid === undefined || bid <= 0 || ts === undefined) return null;
  const ask = finite(q.ask);
  const open = finite(q.dailyOpen);
  const high = finite(q.dailyHigh);
  const low = finite(q.dailyLow);
  const prevClose = finite(q.prevClose) ?? open ?? bid;
  const change = bid - prevClose;
  return {
    symbol,
    price: bid,
    bid,
    ...(ask !== undefined ? { ask } : {}),
    ...(open !== undefined ? { open } : {}),
    ...(high !== undefined ? { high } : {}),
    ...(low !== undefined ? { low } : {}),
    prevClose,
    change,
    changePercent: prevClose !== 0 ? (change / prevClose) * 100 : 0,
    timestamp: ts,
    marketStatus: now - ts < STALE_QUOTE_MS ? 'open' : 'closed',
    source: MT5_SOURCE,
    delayed: false,
  };
}

/** Timeframes whose live candle is driven ONLY by polled MT5 bars (no tick synthesis). */
export function isMt5BarOnlyTimeframe(timeframe: Timeframe): boolean {
  // 4h/D/W are session-phased (server midnight = 21:00/22:00 UTC, shifts with DST) and the
  // calendar TFs are server-month aligned; UTC tick bucketing would open wrong bars there.
  return TIMEFRAME_SECONDS[timeframe] >= 4 * 3600;
}
