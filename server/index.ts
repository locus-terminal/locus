import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { WebSocket, WebSocketServer } from 'ws';
import {
  ALL_SYMBOL_IDS,
  SYMBOL_MAP,
  TIMEFRAME_SECONDS,
  isGaplessSymbol,
  isSupportedSymbol,
} from '../src/constants/symbols.ts';
import type {
  CandleBar,
  CandlesResponse,
  OverviewRange,
  QuoteTick,
  QuotesResponse,
  SymbolId,
  Timeframe,
  WsClientMessage,
  WsServerMessage,
} from '../src/types/market.ts';
import {
  aggregateBars,
  cloneBarsPreservingBucketState,
  getBaseResolutionPlan,
  isFiniteCandleBar,
  synthesizeBarFromTick,
  applyGaplessOpen,
} from './ohlc.ts';
import { MT5_SOURCE, Mt5Provider, isMt5BarOnlyTimeframe, type LiveTarget } from './mt5Provider.ts';
// Optional local extensions (git-ignored server/private).
import { loadServerExtensions, type ServerExtensionInstance } from './extensions.ts';
// [W1-E | MT5 ekonomik takvim] MetaQuotes takvimi (MT5 köprüsü `/calendar`) → /api/calendar + WS {type:'calendar'}.
import { CalendarService, parseCalendarQuery } from './calendar.ts';
import type { CalendarWsMessage } from '../src/services/calendarTypes.ts';

// [MT5 | yasal veri kaynağı 2026-11-28] The only data source is the FOREX.com MT5 terminal via the local
// bridge (127.0.0.1). The former third-party web feeds and their provider switch were removed from the code.

const PORT = Number(process.env.PORT || process.env.API_PORT || 3001);
// [MOBILE-ACCESS | kullanıcı isteği 2026-11-27] Telefon erişimi Vite (5173) üzerinden proxy'lenir; backend
// yalnız bu bilgisayardan erişilebilir kalsın (ağa doğrudan açılmasın). BACKEND_HOST ile değiştirilebilir.
const BACKEND_HOST = process.env.BACKEND_HOST || '127.0.0.1';

const VALID_RANGES = new Set<OverviewRange>([
  '1D',
  '5D',
  '1M',
  '3M',
  '6M',
  'YTD',
  '1Y',
  '5Y',
  '10Y',
  'ALL',
]);

interface CachedCandlesEntry {
  response: CandlesResponse;
  fetchedAt: number;
  ttlMs: number;
}

// [SIM-HIGH-05 | sim-2 F-3, sim-4 §4] Per-client (symbol -> set of timeframes) instead of a single
// scalar timeframe, so a later `subscribe` for another TF no longer overwrites earlier ones.
interface ClientSubscriptionState {
  symbols: Map<SymbolId, Set<Timeframe>>;
  /** Timeframe used for `subscribe` messages that omit `timeframe` (legacy behaviour). */
  defaultTimeframe: Timeframe;
}

// [SIM-MED-03 | sim-1 #6] Bounded LRU for REST candle responses; entries far past TTL are dropped
// (they are only kept a while for the `cache-stale` fallback).
const CANDLE_CACHE_MAX_ENTRIES = 300;
const CANDLE_CACHE_MAX_STALE_MS = 60 * 60_000;
// [SIM-HIGH-09 | sim-2 F-12] Backoff before re-trying a failed live-series warm-up.
const WARM_RETRY_BACKOFF_MS = 15_000;

const latestQuotes = new Map<SymbolId, QuoteTick>();
const dirtyQuoteSymbols = new Set<SymbolId>();
const candleCache = new Map<string, CachedCandlesEntry>();
const inFlightCandles = new Map<string, Promise<CandlesResponse>>();
const liveSeriesStore = new Map<string, CandleBar[]>();
// [SIM-HIGH-04 | sim-2 F-2] Last time a live tick/`du` mutated a liveSeriesStore entry; used to
// decide whether a history response that started earlier may replace the live tail.
const liveSeriesUpdatedAt = new Map<string, number>();
// [SIM-HIGH-09 | sim-2 F-12] Warm-ups deduplicated per `${symbol}:${baseResolution}` base series.
const warmingBaseSeries = new Map<string, Promise<void>>();
const pendingWarmTimeframes = new Map<string, Set<Timeframe>>();
const lastWarmFailureAt = new Map<string, number>();
const clientSubscriptions = new Map<WebSocket, ClientSubscriptionState>();

// [SIM-HIGH-09 | sim-2 F-12] Native (non-aggregated) timeframe for each base resolution.
const NATIVE_TIMEFRAME_BY_BASE_RESOLUTION = new Map<string, Timeframe>();
for (const tf of Object.keys(TIMEFRAME_SECONDS) as Timeframe[]) {
  const plan = getBaseResolutionPlan(tf);
  if (plan.aggregateSeconds === null && !NATIVE_TIMEFRAME_BY_BASE_RESOLUTION.has(plan.baseResolution)) {
    NATIVE_TIMEFRAME_BY_BASE_RESOLUTION.set(plan.baseResolution, tf);
  }
}

function isValidTimeframe(value: unknown): value is Timeframe {
  return (
    typeof value === 'string' &&
    Object.prototype.hasOwnProperty.call(TIMEFRAME_SECONDS, value)
  );
}

let isShuttingDown = false;
let listenRetries = 0;
const MAX_LISTEN_RETRIES = 10;
let listenRetryTimer: ReturnType<typeof setTimeout> | null = null;

process.on('unhandledRejection', (reason) => {
  console.error('[process] unhandledRejection:', reason);
});

process.on('uncaughtException', (err) => {
  console.error('[process] uncaughtException:', err);
});

// [MT5 | yasal veri kaynağı 2026-11-27] MT5 provider (the only data source). Quotes go through ingestQuoteTicks (same
// coalesced `quotes` flush as before); polled MT5 bars go through applyMt5LiveBars -> broadcastBarToSubscribers.
const mt5 = new Mt5Provider({
  onQuoteTicks: (ticks) => ingestQuoteTicks(ticks),
  onLiveBars: (symbol, timeframe, bars) => applyMt5LiveBars(symbol, timeframe, bars),
  getLiveTargets: () => {
    const targets: LiveTarget[] = [];
    for (const sub of clientSubscriptions.values()) {
      for (const [symbol, tfs] of sub.symbols) {
        for (const timeframe of tfs) targets.push({ symbol, timeframe });
      }
    }
    return targets;
  },
  hasClients: () => wss.clients.size > 0,
  onStatusChange: (status) => {
    broadcastToAll({
      type: 'status',
      connected: status.bridgeReachable && status.mt5Connected,
      provider: getProviderStatus(),
      message: status.bridgeReachable
        ? status.mt5Connected
          ? 'Connected to FOREX.com MT5 terminal'
          : 'MT5 bridge running; MetaTrader 5 terminal not connected'
        : 'MT5 bridge unreachable; showing cached data',
    });
  },
  onOffsetChange: () => {
    // Bars converted with the old server offset are shifted: drop them so they are refetched.
    candleCache.clear();
    liveSeriesStore.clear();
    liveSeriesUpdatedAt.clear();
  },
});

// [W1-E | MT5 ekonomik takvim] Yalnız yerel MT5 köprüsü.
const calendar = new CalendarService({
  fetchBridge: (from, to) => mt5.fetchCalendar(from, to),
  hasClients: () => wss.clients.size > 0,
  onChange: (snapshot) => {
    const payload = JSON.stringify({ type: 'calendar', data: snapshot } satisfies CalendarWsMessage);
    for (const ws of wss.clients) safeWsSend(ws, payload);
  },
  log: (m) => console.log(m),
});

const app = express();
app.use(express.json());

// [W1-E | MT5 ekonomik takvim] ?from=&to= UTC sn (varsayılan -14 gün .. +14 gün, en fazla 62 gün).
app.get('/api/calendar', async (req, res) => {
  const q = parseCalendarQuery(req.query.from, req.query.to, Math.floor(Date.now() / 1000));
  if ('error' in q) {
    res.status(400).json({ error: q.error });
    return;
  }
  try {
    res.json(await calendar.query(q.from, q.to));
  } catch {
    res.status(502).json({ error: 'Calendar unavailable' });
  }
});

// Local extensions: routes + WebSocket frames (none when server/private is absent).
const serverExtensions: ServerExtensionInstance[] = (await loadServerExtensions()).map((e) =>
  e.setup({
    app,
    symbols: ALL_SYMBOL_IDS,
    decimalsOf: (symbol) => SYMBOL_MAP[symbol].decimals,
    // MT5 only: same candle path as the chart (gapless stitch included).
    fetchCandles: (symbol, timeframe, count) => mt5.fetchCandles(symbol, timeframe, undefined, count),
    isSourceAvailable: () => mt5.connected,
    hasClients: () => wss.clients.size > 0,
    broadcast: (payload) => {
      for (const ws of wss.clients) safeWsSend(ws, payload);
    },
    send: (ws, payload) => safeWsSend(ws, payload),
    log: (m) => console.warn(m),
  })
);


app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    symbols: ALL_SYMBOL_IDS.length,
    quotesPopulated: latestQuotes.size,
    // [MT5 | yasal veri kaynağı 2026-11-27] provider + MT5 bridge/terminal status (MT5 is the only provider).
    dataProvider: 'mt5',
    mt5: mt5.getStatus(),
    providerStatus: getProviderStatus(),
    serverTime: Date.now(),
  });
});

app.get('/api/quotes', (_req, res) => {
  const quotesObj: Partial<Record<SymbolId, QuoteTick>> = {};
  for (const [symbol, tick] of latestQuotes.entries()) {
    quotesObj[symbol] = tick;
  }

  const payload: QuotesResponse = {
    quotes: quotesObj,
    serverTime: Date.now(),
    providerStatus: getProviderStatus(),
  };
  res.json(payload);
});

// [LIVE | 2026-11-29] Trade MT5'inde O AN açık hesabın bilgisi + kapalı işlemleri (yalnız okuma).
// Terminal yolu yalnız ortam değişkeninden (istekten yol alınmaz). Terminal kapalıysa açılmaz.
const TRADE_TERMINAL_PATH = process.env.MT5_TRADE_TERMINAL_PATH?.trim() || 'C:/Program Files/MetaTrader 5/terminal64.exe';
const HISTORY_SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'mt5_history.py');
let liveSyncBusy = false;
app.post('/api/live/sync', (req, res) => {
  if (liveSyncBusy) {
    res.status(409).json({ ok: false, error: 'busy', message: 'Eşitleme zaten sürüyor.' });
    return;
  }
  const from = Math.max(0, Math.floor(Number(req.body?.from ?? 0)) || 0);
  const python = process.env.MT5_PYTHON?.trim() || (process.platform === 'win32' ? 'py' : 'python3');
  liveSyncBusy = true;
  const child = spawn(python, [HISTORY_SCRIPT, '--path', TRADE_TERMINAL_PATH, '--from', String(from)], {
    env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
    windowsHide: true,
  });
  let out = '';
  let err = '';
  const timer = setTimeout(() => child.kill(), 60_000);
  child.stdout.on('data', (d: Buffer) => (out += d.toString('utf8')));
  child.stderr.on('data', (d: Buffer) => (err += d.toString('utf8')));
  child.on('error', (e) => {
    clearTimeout(timer);
    liveSyncBusy = false;
    if (!res.headersSent) res.status(500).json({ ok: false, error: 'spawn', message: `Python çalıştırılamadı: ${e.message}` });
  });
  child.on('close', () => {
    clearTimeout(timer);
    liveSyncBusy = false;
    if (res.headersSent) return;
    try {
      res.json(JSON.parse(out));
    } catch {
      res.status(502).json({ ok: false, error: 'bad-output', message: (err || out || 'Boş çıktı').slice(0, 500) });
    }
  });
});

// [BACKTEST | 2026-11-29] ?symbol=&timeframe=&to=<UTC sn>&count= — `to` anından geriye `count` bar
// (`to` dahil). Backtest seansı geçmiş bir tarihten başlarken ve ileri oynarken parça parça çeker.
app.get('/api/backtest/candles', async (req, res) => {
  const rawSymbol = String(req.query.symbol ?? '');
  const rawTf = String(req.query.timeframe ?? '');
  const to = Math.floor(Number(req.query.to));
  const count = Math.floor(Number(req.query.count ?? 1000));
  if (!isSupportedSymbol(rawSymbol)) {
    res.status(400).json({ error: `Unsupported symbol: ${rawSymbol}` });
    return;
  }
  if (!isValidTimeframe(rawTf)) {
    res.status(400).json({ error: `Unsupported timeframe: ${rawTf}` });
    return;
  }
  if (!Number.isFinite(to) || to <= 0 || !Number.isFinite(count) || count < 1) {
    res.status(400).json({ error: 'Invalid to/count' });
    return;
  }
  try {
    const bars = await mt5.fetchCandlesBefore(rawSymbol, rawTf as Timeframe, to, Math.min(5000, count));
    res.json({ symbol: rawSymbol, timeframe: rawTf, bars });
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'Failed to load candles' });
  }
});

app.get('/api/candles', async (req, res) => {
  const rawSymbol = String(req.query.symbol ?? 'EURUSD');
  if (!isSupportedSymbol(rawSymbol)) {
    res.status(400).json({ error: `Unsupported symbol: ${rawSymbol}` });
    return;
  }

  // [SIM-EK-01 | sim-1 Ek Not] An explicitly empty `?timeframe=` is a client error (400), not '15m'.
  const rawTimeframe =
    req.query.timeframe !== undefined ? String(req.query.timeframe) : '15m';
  if (!isValidTimeframe(rawTimeframe)) {
    res.status(400).json({ error: `Unsupported timeframe: ${rawTimeframe}` });
    return;
  }
  const timeframe = rawTimeframe as Timeframe;

  let range: OverviewRange | undefined;
  if (req.query.range !== undefined && String(req.query.range).length > 0) {
    const rawRange = String(req.query.range) as OverviewRange;
    if (!VALID_RANGES.has(rawRange)) {
      res.status(400).json({ error: `Unsupported range: ${rawRange}` });
      return;
    }
    range = rawRange;
  }

  let limit: number | undefined;
  if (req.query.limit !== undefined && String(req.query.limit).length > 0) {
    // [SIM-MED-01 | sim-1 #4] Validate AFTER Math.floor so `limit=0.5` -> 0 is rejected (400)
    // instead of silently meaning "no limit".
    const parsedLimit = Math.floor(Number(req.query.limit));
    if (!Number.isFinite(parsedLimit) || parsedLimit < 1) {
      res.status(400).json({ error: `Invalid limit: ${String(req.query.limit)}` });
      return;
    }
    limit = Math.min(5000, parsedLimit);
  }

  try {
    const payload = await getCandlesWithCacheAndFallback(
      rawSymbol,
      timeframe,
      range,
      limit
    );
    res.json(payload);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to load candles';
    res.status(502).json({ error: message });
  }
});

// [SIM-HIGH-02 | sim-1 #2] Final 4-arg error middleware: malformed JSON bodies (and any other
// error) answer with a short JSON error instead of Express' HTML page with stack trace/disk paths.
app.use(
  (
    err: unknown,
    _req: express.Request,
    res: express.Response,
    _next: express.NextFunction
  ) => {
    const e = (err ?? {}) as { status?: unknown; statusCode?: unknown; type?: unknown };
    const rawStatus = Number(e.status ?? e.statusCode);
    const status = Number.isInteger(rawStatus) && rawStatus >= 400 && rawStatus < 600 ? rawStatus : 500;
    let message = 'Internal server error';
    if (e.type === 'entity.parse.failed') message = 'Invalid JSON body';
    else if (e.type === 'entity.too.large') message = 'Request body too large';
    else if (status < 500) message = 'Bad request';
    if (status >= 500) {
      console.error('[http] unhandled error:', err instanceof Error ? err.message : err);
    }
    if (res.headersSent) return;
    res.status(status).json({ error: message });
  }
);

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

wss.on('error', (err) => {
  console.warn('[ws-server] error:', err instanceof Error ? err.message : err);
});

wss.on('connection', (ws) => {
  ws.on('error', (err) => {
    console.warn('[ws-client] error:', err instanceof Error ? err.message : err);
  });

  clientSubscriptions.set(ws, {
    symbols: new Map(),
    defaultTimeframe: '15m',
  });

  sendWsMessage(ws, {
    type: 'status',
    connected: mt5.connected || latestQuotes.size > 0,
    provider: getProviderStatus(),
    message: mt5.connected
      ? 'Connected to FOREX.com MT5 terminal'
      : 'MT5 bridge/terminal not connected; showing cached data',
  });

  if (latestQuotes.size > 0) {
    sendWsMessage(ws, {
      type: 'quotes',
      data: Array.from(latestQuotes.values()),
    });
  }

  for (const x of serverExtensions) x.onConnection?.(ws);

  // [W1-E | MT5 ekonomik takvim] Yeni bağlantıya son takvim (varsa) + yoklamayı öne çek.
  const calendarSnapshot = calendar.getSnapshot();
  if (calendarSnapshot) {
    safeWsSend(ws, JSON.stringify({ type: 'calendar', data: calendarSnapshot } satisfies CalendarWsMessage));
  }
  calendar.kick();

  ws.on('message', (raw) => {
    let msg: WsClientMessage;
    try {
      msg = JSON.parse(raw.toString()) as WsClientMessage;
    } catch {
      return;
    }

    if (msg.type === 'ping') {
      sendWsMessage(ws, { type: 'pong', serverTime: Date.now() });
      return;
    }

    const sub = clientSubscriptions.get(ws);
    if (!sub) return;

    if (msg.type === 'subscribe' && Array.isArray(msg.symbols)) {
      const validSymbols = msg.symbols.filter((s): s is SymbolId =>
        isSupportedSymbol(String(s))
      );
      if (isValidTimeframe(msg.timeframe)) {
        sub.defaultTimeframe = msg.timeframe;
      }
      // [SIM-HIGH-05 | sim-2 F-3] Add (symbol, tf) pairs; earlier TFs of this client stay active.
      const timeframe = sub.defaultTimeframe;
      for (const sym of validSymbols) {
        let tfs = sub.symbols.get(sym);
        if (!tfs) {
          tfs = new Set();
          sub.symbols.set(sym, tfs);
        }
        tfs.add(timeframe);
        void ensureLiveSeriesWarmed(sym, timeframe);
      }

      const snapshot = validSymbols
        .map((s) => latestQuotes.get(s))
        .filter((q): q is QuoteTick => q !== undefined);
      if (snapshot.length > 0) {
        sendWsMessage(ws, { type: 'quotes', data: snapshot });
      }
      return;
    }

    if (msg.type === 'unsubscribe' && Array.isArray(msg.symbols)) {
      // [SIM-HIGH-05 | sim-2 F-3] Optional `timeframe` removes only that TF; without it (current
      // client protocol) the whole symbol is removed, as before.
      // [SIM-HIGH-05 | final-review] marketStore now sends `timeframe` when only one TF of a still-used
      // symbol is released; the timeframe-less form is sent when the symbol's last TF goes away.
      const rawTf = (msg as { timeframe?: unknown }).timeframe;
      const onlyTf = isValidTimeframe(rawTf) ? rawTf : null;
      for (const s of msg.symbols) {
        if (!isSupportedSymbol(String(s))) continue;
        if (onlyTf) {
          const tfs = sub.symbols.get(s);
          tfs?.delete(onlyTf);
          if (tfs && tfs.size === 0) sub.symbols.delete(s);
        } else {
          sub.symbols.delete(s);
        }
      }
    }
  });

  ws.on('close', () => {
    clientSubscriptions.delete(ws);
  });
});

// Flush coalesced quote updates to /ws clients every 200ms
const quoteFlushTimer = setInterval(() => {
  if (dirtyQuoteSymbols.size === 0 || wss.clients.size === 0) {
    dirtyQuoteSymbols.clear();
    return;
  }

  const batch: QuoteTick[] = [];
  for (const sym of dirtyQuoteSymbols) {
    const tick = latestQuotes.get(sym);
    if (tick) batch.push(tick);
  }
  dirtyQuoteSymbols.clear();

  if (batch.length > 0) {
    broadcastToAll({ type: 'quotes', data: batch });
  }
}, 200);
quoteFlushTimer.unref();

function getProviderStatus(): string {
  return mt5.getProviderStatus();
}

function getCacheTtlMs(timeframe: Timeframe): number {
  switch (timeframe) {
    case '1m':
    case '2m':
    case '3m':
    case '4m':
    case '5m':
    case '10m':
      return 30_000;
    case '15m':
    case '30m':
    case '1h':
    case '4h':
      return 120_000;
    case 'D':
    case 'W':
    case 'M':
    case '3M':
    case '6M':
    case '12M':
      return 900_000;
  }
}

async function getCandlesWithCacheAndFallback(
  symbol: SymbolId,
  timeframe: Timeframe,
  range?: OverviewRange,
  limit?: number
): Promise<CandlesResponse> {
  const cacheKey = `${symbol}:${timeframe}:${range ?? ''}:${limit ?? ''}`;
  const cached = candleCacheGet(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < cached.ttlMs) {
    return cached.response;
  }

  const existingInFlight = inFlightCandles.get(cacheKey);
  if (existingInFlight) {
    return existingInFlight;
  }

  const promise = (async (): Promise<CandlesResponse> => {
    let bars: CandleBar[];
    // [SIM-HIGH-04 | sim-2 F-2] Live updates newer than this instant must survive the store write.
    const requestStartedAt = Date.now();

    // [MT5 | yasal veri kaynağı 2026-11-27] MT5 only; stale cache if the bridge/terminal is down
    // (client keeps its stale/cache behaviour).
    try {
      bars = await mt5.fetchCandles(symbol, timeframe, range, limit);
      // [SIM-HIGH-03 | sim-1 #3] Never cache/return an empty 200 OK.
      if (bars.length === 0) throw new Error(`MT5 returned 0 bars for ${symbol} ${timeframe}`);
    } catch (mt5Err) {
      console.warn(
        `[candles] MT5 failed for ${symbol} ${timeframe}:`,
        mt5Err instanceof Error ? mt5Err.message : mt5Err
      );
      if (cached) return { ...cached.response, source: 'cache-stale' };
      throw mt5Err;
    }

    const response: CandlesResponse = {
      symbol,
      timeframe,
      gapless: isGaplessSymbol(symbol),
      source: MT5_SOURCE,
      bars,
      lastUpdated: Date.now(),
    };

    candleCacheSet(cacheKey, {
      response,
      fetchedAt: Date.now(),
      ttlMs: getCacheTtlMs(timeframe),
    });

    const liveKey = `${symbol}:${timeframe}`;
    if (!range && bars.length > 0) {
      writeHistoryIntoLiveStore(liveKey, bars, requestStartedAt);
    } else if (bars.length > 0 && !liveSeriesStore.has(liveKey)) {
      writeHistoryIntoLiveStore(liveKey, bars, requestStartedAt);
    }

    return response;
  })();

  inFlightCandles.set(cacheKey, promise);
  try {
    return await promise;
  } finally {
    inFlightCandles.delete(cacheKey);
  }
}

// [SIM-MED-03 | sim-1 #6] LRU read: refresh recency, drop entries too old even for cache-stale.
function candleCacheGet(key: string): CachedCandlesEntry | undefined {
  const entry = candleCache.get(key);
  if (!entry) return undefined;
  candleCache.delete(key);
  if (Date.now() - entry.fetchedAt > entry.ttlMs + CANDLE_CACHE_MAX_STALE_MS) {
    return undefined;
  }
  candleCache.set(key, entry);
  return entry;
}

// [SIM-MED-03 | sim-1 #6] LRU write with a hard entry cap (Map preserves insertion order).
function candleCacheSet(key: string, entry: CachedCandlesEntry): void {
  candleCache.delete(key);
  candleCache.set(key, entry);
  while (candleCache.size > CANDLE_CACHE_MAX_ENTRIES) {
    const oldestKey = candleCache.keys().next().value;
    if (oldestKey === undefined) break;
    candleCache.delete(oldestKey);
  }
}

// [SIM-MED-03 | sim-1 #6] Periodic sweep of entries past TTL + stale window.
const candleCacheSweepTimer = setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of candleCache) {
    if (now - entry.fetchedAt > entry.ttlMs + CANDLE_CACHE_MAX_STALE_MS) {
      candleCache.delete(key);
    }
  }
}, 5 * 60_000);
candleCacheSweepTimer.unref();

function markLiveSeriesUpdated(key: string): void {
  liveSeriesUpdatedAt.set(key, Date.now());
}

/**
 * [SIM-HIGH-04 | sim-2 F-2] Atomic "mergeTailBars": history replaces the store, but when the store
 * received live updates after the history request started, bars newer than the history tail are
 * kept and the shared tail bar keeps the live close/extremes. Bars are cloned preserving the
 * aggregated sub-bar state (SIM-HIGH-06 / SIM-MED-05) and never shared with the REST cache.
 */
function writeHistoryIntoLiveStore(
  key: string,
  historyBars: CandleBar[],
  requestStartedAt: number
): void {
  const fresh = cloneBarsPreservingBucketState(historyBars);
  const existing = liveSeriesStore.get(key);
  const liveUpdatedAt = liveSeriesUpdatedAt.get(key) ?? 0;

  if (existing && existing.length > 0 && fresh.length > 0 && liveUpdatedAt >= requestStartedAt) {
    const freshLast = fresh[fresh.length - 1];
    for (const liveBar of existing) {
      if (liveBar.time < freshLast.time) continue;
      if (liveBar.time === freshLast.time) {
        // Keep the live bar object (and its bucket state); history supplies the bucket open.
        liveBar.open = freshLast.open;
        liveBar.high = Math.max(liveBar.high, freshLast.high);
        liveBar.low = Math.min(liveBar.low, freshLast.low);
        if (liveBar.volume === undefined && freshLast.volume !== undefined) {
          liveBar.volume = freshLast.volume;
        } else if (liveBar.volume !== undefined && freshLast.volume !== undefined) {
          liveBar.volume = Math.max(liveBar.volume, freshLast.volume);
        }
        fresh[fresh.length - 1] = liveBar;
      } else {
        fresh.push(liveBar);
      }
    }
  }

  if (fresh.length > 5000) {
    fresh.splice(0, fresh.length - 5000);
  }
  liveSeriesStore.set(key, fresh);
}

/**
 * [SIM-HIGH-09 | sim-2 F-12] Warm-ups are deduplicated per base series: 1m/2m/4m share one
 * `1` fetch and 5m/10m one `5` fetch; aggregated TFs are derived locally with aggregateBars.
 * Failed warm-ups are retried (with backoff) on later ticks instead of never.
 */
function ensureLiveSeriesWarmed(symbol: SymbolId, timeframe: Timeframe): Promise<void> {
  const key = `${symbol}:${timeframe}`;
  if (liveSeriesStore.has(key)) return Promise.resolve();
  const failedAt = lastWarmFailureAt.get(key);
  if (failedAt !== undefined && Date.now() - failedAt < WARM_RETRY_BACKOFF_MS) {
    return Promise.resolve();
  }

  const plan = getBaseResolutionPlan(timeframe);
  const baseKey = `${symbol}:${plan.baseResolution}`;
  let pendingTfs = pendingWarmTimeframes.get(baseKey);
  if (!pendingTfs) {
    pendingTfs = new Set();
    pendingWarmTimeframes.set(baseKey, pendingTfs);
  }
  pendingTfs.add(timeframe);

  const inFlight = warmingBaseSeries.get(baseKey);
  if (inFlight) return inFlight;

  const nativeTf = NATIVE_TIMEFRAME_BY_BASE_RESOLUTION.get(plan.baseResolution) ?? timeframe;
  const run = (async () => {
    let baseResponse: CandlesResponse | null = null;
    try {
      baseResponse = await getCandlesWithCacheAndFallback(symbol, nativeTf);
    } catch {
      // Ignore warm failures here; recorded below and retried on a later tick.
    }
    const tfs = pendingWarmTimeframes.get(baseKey) ?? new Set<Timeframe>();
    pendingWarmTimeframes.delete(baseKey);
    warmingBaseSeries.delete(baseKey);
    const now = Date.now();
    for (const tf of tfs) {
      const tfKey = `${symbol}:${tf}`;
      if (liveSeriesStore.has(tfKey)) {
        lastWarmFailureAt.delete(tfKey);
        continue;
      }
      if (!baseResponse || baseResponse.bars.length === 0) {
        lastWarmFailureAt.set(tfKey, now);
        continue;
      }
      const aggSeconds = getBaseResolutionPlan(tf).aggregateSeconds;
      if (aggSeconds === null) {
        // Native TF served from the REST cache (early return) does not touch the store: seed it.
        writeHistoryIntoLiveStore(tfKey, baseResponse.bars, now);
        lastWarmFailureAt.delete(tfKey);
        continue;
      }
      const derived = aggregateBars(baseResponse.bars, { kind: 'seconds', seconds: aggSeconds });
      if (derived.length === 0) {
        lastWarmFailureAt.set(tfKey, now);
        continue;
      }
      writeHistoryIntoLiveStore(tfKey, derived, now);
      lastWarmFailureAt.delete(tfKey);
    }
  })();
  warmingBaseSeries.set(baseKey, run);
  return run;
}

function getActiveSubscriptionsForSymbol(symbol: SymbolId): Set<Timeframe> {
  const timeframes = new Set<Timeframe>();
  for (const sub of clientSubscriptions.values()) {
    const tfs = sub.symbols.get(symbol);
    if (!tfs) continue;
    for (const tf of tfs) timeframes.add(tf);
  }
  return timeframes;
}

function ingestQuoteTicks(ticks: QuoteTick[]): void {
  for (const tick of ticks) {
    latestQuotes.set(tick.symbol, tick);
    dirtyQuoteSymbols.add(tick.symbol);
    synthesizeLiveBarsForTick(tick);
  }
}

function synthesizeLiveBarsForTick(tick: QuoteTick): void {
  // [SIM-MED-02 | sim-1 #5, sim-2 F-9] Never synthesize from NaN/Infinity ticks.
  if (!Number.isFinite(tick.price) || !Number.isFinite(tick.timestamp)) return;
  const activeTimeframes = getActiveSubscriptionsForSymbol(tick.symbol);
  if (activeTimeframes.size === 0) return;

  for (const tf of activeTimeframes) {
    // [MT5 | yasal veri kaynağı 2026-11-27] 4h/D/W/M+ candles come only from polled MT5 bars (session/month aligned).
    if (isMt5BarOnlyTimeframe(tf)) continue;
    const key = `${tick.symbol}:${tf}`;
    const series = liveSeriesStore.get(key);
    if (!series || series.length === 0) {
      // [SIM-HIGH-09 | sim-2 F-12] Retry a failed/missing warm-up (backoff-limited).
      void ensureLiveSeriesWarmed(tick.symbol, tf);
      continue;
    }

    const lastBar = series[series.length - 1];
    const nextBar = synthesizeBarFromTick(lastBar, tick.price, tick.timestamp, tf);
    // [GAPLESS | const.md §2] Tick'ten açılan yeni mum önceki kapanıştan açılır (gapsız grafik kuralı).
    // Yerinde değiştirilir: 2m/4m/10m alt-bar durumu (WeakMap) bar nesnesine bağlı (SIM-HIGH-06).
    if (nextBar.time > lastBar.time && isGaplessSymbol(tick.symbol)) {
      const stitched = applyGaplessOpen(nextBar, lastBar.close);
      nextBar.open = stitched.open;
      nextBar.high = stitched.high;
      nextBar.low = stitched.low;
    }

    if (nextBar.time === lastBar.time) {
      // [SIM-HIGH-07 | sim-2 F-5] Stale/backwards ticks come back unchanged -> nothing to send.
      if (
        nextBar.open === lastBar.open &&
        nextBar.high === lastBar.high &&
        nextBar.low === lastBar.low &&
        nextBar.close === lastBar.close
      ) {
        continue;
      }
      // [SIM-HIGH-06 | sim-2 F-4] Mutate in place so the aggregated sub-bar state (WeakMap keyed
      // by the bar object) survives tick updates.
      lastBar.open = nextBar.open;
      lastBar.high = nextBar.high;
      lastBar.low = nextBar.low;
      lastBar.close = nextBar.close;
    } else if (nextBar.time > lastBar.time) {
      series.push(nextBar);
      if (series.length > 5000) {
        series.splice(0, series.length - 5000);
      }
    } else {
      continue;
    }

    markLiveSeriesUpdated(key);
    broadcastBarToSubscribers(tick.symbol, tf, { ...(nextBar.time === lastBar.time ? lastBar : nextBar) });
  }
}

/**
 * // [MT5 | yasal veri kaynağı 2026-11-27] Authoritative MT5 bars (ascending, last = forming bar) for a live
 * (symbol, timeframe). Older bars are corrected silently in the store (chart `update` only accepts
 * the last bar); the current/new bar is written and broadcast via the existing `bar` message.
 */
function applyMt5LiveBars(symbol: SymbolId, timeframe: Timeframe, bars: CandleBar[]): void {
  if (!getActiveSubscriptionsForSymbol(symbol).has(timeframe)) return;
  const key = `${symbol}:${timeframe}`;
  const series = liveSeriesStore.get(key);
  if (!series || series.length === 0) {
    void ensureLiveSeriesWarmed(symbol, timeframe);
    return;
  }
  let changed = false;
  const gapless = isGaplessSymbol(symbol);
  for (const rawBar of bars) {
    if (!isFiniteCandleBar(rawBar)) continue;
    const last = series[series.length - 1];
    // [GAPLESS | const.md §2] Canlı MT5 mumunu da serideki bir önceki mumun kapanışından aç.
    let bar = rawBar;
    if (gapless) {
      let prev: CandleBar | undefined;
      for (let i = series.length - 1; i >= 0; i -= 1) {
        if (series[i].time < rawBar.time) {
          prev = series[i];
          break;
        }
      }
      bar = applyGaplessOpen(rawBar, prev?.close);
    }
    if (bar.time < last.time) {
      for (let i = series.length - 2; i >= Math.max(0, series.length - 4); i -= 1) {
        if (series[i].time === bar.time) {
          series[i] = { ...bar };
          break;
        }
      }
      continue;
    }
    if (bar.time === last.time) {
      if (
        last.open === bar.open &&
        last.high === bar.high &&
        last.low === bar.low &&
        last.close === bar.close &&
        last.volume === bar.volume
      ) {
        continue;
      }
      last.open = bar.open;
      last.high = bar.high;
      last.low = bar.low;
      last.close = bar.close;
      if (bar.volume !== undefined) last.volume = bar.volume;
    } else {
      series.push({ ...bar });
      if (series.length > 5000) series.splice(0, series.length - 5000);
    }
    changed = true;
  }
  if (!changed) return;
  markLiveSeriesUpdated(key);
  broadcastBarToSubscribers(symbol, timeframe, { ...series[series.length - 1] });
}

function safeWsSend(ws: WebSocket, payload: string): void {
  if (ws.readyState !== WebSocket.OPEN) return;
  try {
    ws.send(payload);
  } catch (err) {
    console.warn('[ws-client] send failed:', err instanceof Error ? err.message : err);
  }
}

function broadcastBarToSubscribers(
  symbol: SymbolId,
  timeframe: Timeframe,
  bar: CandleBar
): void {
  const payload = JSON.stringify({
    type: 'bar',
    symbol,
    timeframe,
    bar,
  } satisfies WsServerMessage);

  for (const [ws, sub] of clientSubscriptions.entries()) {
    // [SIM-HIGH-05 | sim-2 F-3] Deliver to every client subscribed to this (symbol, tf) pair.
    if (ws.readyState === WebSocket.OPEN && sub.symbols.get(symbol)?.has(timeframe)) {
      safeWsSend(ws, payload);
    }
  }
}

function broadcastToAll(msg: WsServerMessage): void {
  const payload = JSON.stringify(msg);
  for (const ws of wss.clients) {
    safeWsSend(ws, payload);
  }
}

function sendWsMessage(ws: WebSocket, msg: WsServerMessage): void {
  safeWsSend(ws, JSON.stringify(msg));
}

server.on('listening', () => {
  listenRetries = 0;
  console.log(`[market-proxy] listening on http://localhost:${PORT}`);
});

server.on('error', (err: NodeJS.ErrnoException) => {
  if (err.code === 'EADDRINUSE' && !isShuttingDown && listenRetries < MAX_LISTEN_RETRIES) {
    listenRetries += 1;
    console.warn(
      `[market-proxy] port ${PORT} in use, retrying (${listenRetries}/${MAX_LISTEN_RETRIES}) in 500ms...`
    );
    if (listenRetryTimer) {
      clearTimeout(listenRetryTimer);
    }
    listenRetryTimer = setTimeout(() => {
      listenRetryTimer = null;
      if (!isShuttingDown) {
        server.listen(PORT, BACKEND_HOST);
      }
    }, 500);
    return;
  }

  console.error('[market-proxy] server error:', err);
  if (!isShuttingDown) {
    process.exit(1);
  }
});

// [MT5 | yasal veri kaynağı 2026-11-27] Single data source: FOREX.com MT5 via the local bridge.
console.log('[market-proxy] data source: FOREX.com MT5 via local bridge');
void mt5.start();

server.listen(PORT, BACKEND_HOST);
for (const x of serverExtensions) x.start?.();
calendar.start(); // [W1-E | MT5 ekonomik takvim]

function shutdown(): void {
  if (isShuttingDown) return;
  isShuttingDown = true;

  if (listenRetryTimer) {
    clearTimeout(listenRetryTimer);
    listenRetryTimer = null;
  }

  clearInterval(quoteFlushTimer);
  clearInterval(candleCacheSweepTimer);
  mt5.stop();
  for (const x of serverExtensions) x.stop?.();
  calendar.stop(); // [W1-E | MT5 ekonomik takvim]

  for (const client of wss.clients) {
    try {
      client.close(1001, 'Server shutting down');
    } catch {
      // Ignore close errors during shutdown
    }
    try {
      client.terminate();
    } catch {
      // Ignore terminate errors during shutdown
    }
  }
  clientSubscriptions.clear();

  try {
    wss.close();
  } catch {
    // Ignore wss close errors during shutdown
  }

  server.closeAllConnections?.();
  const forceExitTimer = setTimeout(() => {
    process.exit(0);
  }, 500);
  forceExitTimer.unref();

  server.close(() => {
    clearTimeout(forceExitTimer);
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
