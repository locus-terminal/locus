import { useEffect, useState } from 'react';
import { isSupportedSymbol } from '../constants/symbols.ts';
import type {
  CandleBar,
  ConnectionStatus,
  QuoteTick,
  SymbolId,
  Timeframe,
  WsClientMessage,
} from '../types/market.ts';
import { createMarketWsClient, fetchQuotes } from './marketApi.ts';

export type QuoteUpdateListener = (updates: QuoteTick[]) => void;
export type ThrottledQuotesListener = (
  quotes: Partial<Record<SymbolId, QuoteTick>>,
) => void;
export type BarUpdateListener = (bar: CandleBar) => void;
export type StatusUpdateListener = (status: ConnectionStatus) => void;

interface ActiveBarSub {
  symbol: SymbolId;
  timeframe: Timeframe;
  listeners: Set<BarUpdateListener>;
}

const INITIAL_RETRY_BASE_MS = 2500;
const INITIAL_RETRY_MAX_MS = 30_000;
const MAX_INITIAL_QUOTE_RETRIES = 8;
const MAX_EMPTY_OK_QUOTE_RETRIES = 3;

const quotesMap = new Map<SymbolId, QuoteTick>();
let quotesSnapshot: Partial<Record<SymbolId, QuoteTick>> = {};
let connectionStatus: ConnectionStatus = 'connecting';

const quoteListeners = new Set<QuoteUpdateListener>();
const statusListeners = new Set<StatusUpdateListener>();
const barSubsByKey = new Map<string, ActiveBarSub>();
// Extra server frames (custom types from server extensions) on the shared WS; existing handlers untouched.
export type RawWsMessageListener = (msg: { type?: unknown; [key: string]: unknown }) => void;
const rawMessageListeners = new Set<RawWsMessageListener>();

let wsClient: ReturnType<typeof createMarketWsClient> | null = null;
let wsClientGen = 0;
let storeRefCount = 0;
let closeGraceTimer: number | null = null;
let initialFetchInFlight = false;
let initialFetchSeq = 0;
let initialFetchController: AbortController | null = null;
let initialQuotesRetryTimer: number | null = null;
let initialQuoteRetryCount = 0;
let consecutiveEmptyOkResponses = 0;

function makeBarKey(symbol: SymbolId, timeframe: Timeframe): string {
  return `${symbol}::${timeframe}`;
}

function setStatus(next: ConnectionStatus): void {
  if (connectionStatus === next) return;
  connectionStatus = next;
  for (const listener of statusListeners) {
    listener(next);
  }
}

function applyQuoteBatch(batch: QuoteTick[]): void {
  if (!Array.isArray(batch) || batch.length === 0) return;

  const changed: QuoteTick[] = [];
  let nextSnapshot: Partial<Record<SymbolId, QuoteTick>> | null = null;

  for (const q of batch) {
    // [SIM-MED-14 | sim-4 F-7] Validate each quote item individually so one null/malformed element does not drop valid ticks in the batch.
    if (
      !q ||
      typeof q !== 'object' ||
      typeof q.symbol !== 'string' ||
      !isSupportedSymbol(q.symbol) ||
      !Number.isFinite(q.price) ||
      !Number.isFinite(q.timestamp)
    ) {
      continue;
    }

    const prev = quotesMap.get(q.symbol);
    // [SIM-HIGH-17 | sim-4 F-3] Prevent slower HTTP responses from rewinding newer live WS quotes.
    if (
      prev &&
      Number.isFinite(prev.timestamp) &&
      q.timestamp < prev.timestamp
    ) {
      continue;
    }

    if (
      prev &&
      prev.price === q.price &&
      prev.timestamp === q.timestamp &&
      prev.change === q.change &&
      prev.bid === q.bid &&
      prev.ask === q.ask &&
      prev.marketStatus === q.marketStatus
    ) {
      continue;
    }
    quotesMap.set(q.symbol, q);
    changed.push(q);
    if (!nextSnapshot) {
      nextSnapshot = { ...quotesSnapshot };
    }
    nextSnapshot[q.symbol] = q;
  }

  if (changed.length === 0) return;
  if (nextSnapshot) {
    quotesSnapshot = nextSnapshot;
  }

  if (quotesMap.size > 0) {
    stopInitialQuotesRetry();
  }

  for (const listener of quoteListeners) {
    listener(changed);
  }
}

function hasActiveWsConsumers(): boolean {
  // [SIM-MED-11 | sim-4 F-4] Keep WS alive whenever storeRefCount > 0 or barSubsByKey has active subscribers.
  return storeRefCount > 0 || barSubsByKey.size > 0;
}

function hasActiveSubscribers(): boolean {
  return (
    storeRefCount > 0 ||
    quoteListeners.size > 0 ||
    statusListeners.size > 0 ||
    barSubsByKey.size > 0
  );
}

function stopInitialQuotesRetry(): void {
  if (initialQuotesRetryTimer !== null) {
    window.clearTimeout(initialQuotesRetryTimer);
    initialQuotesRetryTimer = null;
  }
}

function scheduleNextInitialQuotesRetry(): void {
  if (initialQuotesRetryTimer !== null) return;
  if (quotesMap.size > 0 || !hasActiveSubscribers() || !wsClient) return;
  // [SIM-LOW-03 | sim-4 F-9] Bound retry count and consecutive empty-supported 200 OK responses to prevent infinite polling.
  if (
    initialQuoteRetryCount >= MAX_INITIAL_QUOTE_RETRIES ||
    consecutiveEmptyOkResponses >= MAX_EMPTY_OK_QUOTE_RETRIES
  ) {
    return;
  }

  const delayMs = Math.min(
    INITIAL_RETRY_MAX_MS,
    INITIAL_RETRY_BASE_MS * Math.pow(2, initialQuoteRetryCount),
  );
  initialQuotesRetryTimer = window.setTimeout(() => {
    initialQuotesRetryTimer = null;
    if (quotesMap.size > 0 || !hasActiveSubscribers() || !wsClient) {
      stopInitialQuotesRetry();
      return;
    }
    initialQuoteRetryCount += 1;
    refreshInitialQuotes();
    scheduleNextInitialQuotesRetry();
  }, delayMs);
}

function startInitialQuotesRetry(): void {
  if (initialQuotesRetryTimer !== null) return;
  if (quotesMap.size > 0 || !hasActiveSubscribers()) return;
  scheduleNextInitialQuotesRetry();
}

function refreshInitialQuotes(): void {
  if (initialFetchInFlight || !wsClient) return;
  initialFetchInFlight = true;
  initialFetchSeq += 1;
  const myFetchSeq = initialFetchSeq;
  const myGen = wsClientGen;
  const controller =
    typeof AbortController !== 'undefined' ? new AbortController() : null;
  initialFetchController = controller;

  fetchQuotes(controller?.signal)
    .then((res) => {
      // [SIM-MED-15 | sim-4 F-8] Ignore late HTTP quote responses that resolve after store shutdown or generation change.
      if (myGen !== wsClientGen || !wsClient) return;
      if (!res || !res.quotes || typeof res.quotes !== 'object') {
        consecutiveEmptyOkResponses += 1;
        return;
      }
      const list = Object.values(res.quotes).filter(
        (q): q is QuoteTick => q !== undefined && q !== null,
      );
      applyQuoteBatch(list);
      if (quotesMap.size > 0) {
        consecutiveEmptyOkResponses = 0;
        initialQuoteRetryCount = 0;
        stopInitialQuotesRetry();
      } else {
        // [SIM-LOW-03 | sim-4 F-9] Track 200 OK responses that contain zero valid supported quotes.
        consecutiveEmptyOkResponses += 1;
        if (consecutiveEmptyOkResponses >= MAX_EMPTY_OK_QUOTE_RETRIES) {
          stopInitialQuotesRetry();
        }
      }
    })
    .catch(() => {
      // Backend proxy may still be warming up (or request aborted on shutdown)
    })
    .finally(() => {
      if (myFetchSeq === initialFetchSeq) {
        initialFetchInFlight = false;
        if (initialFetchController === controller) {
          initialFetchController = null;
        }
      }
    });
}

function replayActiveBarSubscriptions(): void {
  if (!wsClient || connectionStatus !== 'connected') return;
  for (const sub of barSubsByKey.values()) {
    if (sub.listeners.size > 0) {
      wsClient.send({
        type: 'subscribe',
        symbols: [sub.symbol],
        timeframe: sub.timeframe,
      });
    }
  }
}

function ensureStarted(): void {
  if (closeGraceTimer !== null) {
    window.clearTimeout(closeGraceTimer);
    closeGraceTimer = null;
  }
  if (wsClient) return;

  wsClientGen += 1;
  const myGen = wsClientGen;
  initialQuoteRetryCount = 0;
  consecutiveEmptyOkResponses = 0;

  wsClient = createMarketWsClient({
    onStatusChange: (status) => {
      // [SIM-HIGH-15 | sim-4 F-1] Ignore status transitions emitted by stale/closed WS client instances.
      if (myGen !== wsClientGen) return;
      setStatus(status);
      if (status === 'connected') {
        initialQuoteRetryCount = 0;
        consecutiveEmptyOkResponses = 0;
        refreshInitialQuotes();
        // [SIM-LOW-03 | sim-4 F-9] Retry budget was reset above; re-arm the bounded backoff loop after a (re)connect.
        startInitialQuotesRetry();
        // [SIM-HIGH-05 | sim-2 F-3] Re-send one subscribe frame per (symbol, timeframe) key over the shared WS.
        replayActiveBarSubscriptions();
      }
    },
    // Fan out every parsed frame to raw listeners (extension stores).
    onMessage: (msg) => {
      if (myGen !== wsClientGen || rawMessageListeners.size === 0) return;
      for (const listener of rawMessageListeners) {
        try {
          listener(msg as unknown as { type?: unknown; [key: string]: unknown });
        } catch {
          // a broken listener must not break quote/bar dispatch
        }
      }
    },
    onQuote: (quote) => {
      if (myGen !== wsClientGen) return;
      applyQuoteBatch([quote]);
    },
    onQuotes: (batch) => {
      if (myGen !== wsClientGen) return;
      applyQuoteBatch(batch);
    },
    onBar: (payload) => {
      if (myGen !== wsClientGen) return;
      // [SIM-MED-13 | sim-4 F-6] Enforce supported symbol invariant on incoming bar frames.
      if (
        !payload ||
        typeof payload.symbol !== 'string' ||
        !isSupportedSymbol(payload.symbol) ||
        !payload.bar ||
        typeof payload.bar !== 'object' ||
        !Number.isFinite(payload.bar.time)
      ) {
        return;
      }
      const sub = barSubsByKey.get(
        makeBarKey(payload.symbol, payload.timeframe),
      );
      if (!sub || sub.listeners.size === 0) return;
      for (const listener of sub.listeners) {
        listener(payload.bar);
      }
    },
  });

  refreshInitialQuotes();
  startInitialQuotesRetry();
}

function scheduleShutdownIfIdle(): void {
  // [SIM-MED-11, SIM-MED-12 | sim-4 F-4, F-5] Keep shared WS alive while either storeRefCount > 0 or barSubsByKey has subscribers.
  if (hasActiveWsConsumers()) return;
  if (closeGraceTimer !== null) {
    window.clearTimeout(closeGraceTimer);
  }
  // Short grace period avoids churn on React StrictMode double-mount
  closeGraceTimer = window.setTimeout(() => {
    closeGraceTimer = null;
    if (!hasActiveWsConsumers() && wsClient) {
      stopInitialQuotesRetry();
      // [SIM-MED-15 | sim-4 F-8] Abort in-flight initial quote fetch and advance generation on shutdown.
      if (initialFetchController) {
        initialFetchController.abort();
        initialFetchController = null;
      }
      initialFetchInFlight = false;
      wsClientGen += 1;
      const closingClient = wsClient;
      wsClient = null;
      closingClient.close();
      setStatus('disconnected');
    }
  }, 50);
}

/**
 * Acquires the singleton market WebSocket & quote store.
 * Returns a release function for React useEffect cleanup.
 */
export function initMarketStore(): () => void {
  storeRefCount += 1;
  ensureStarted();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    storeRefCount = Math.max(0, storeRefCount - 1);
    scheduleShutdownIfIdle();
  };
}

/**
 * Listen to every server WS frame (unknown types included). Does not keep the WS
 * alive by itself — pair with initMarketStore().
 */
export function subscribeRawWsMessages(listener: RawWsMessageListener): () => void {
  rawMessageListeners.add(listener);
  return () => {
    rawMessageListeners.delete(listener);
  };
}

/**
 * Imperative zero-rerender read of the latest quote for a symbol.
 */
export function getQuote(symbol: SymbolId): QuoteTick | undefined {
  return quotesMap.get(symbol);
}

/**
 * Imperative read of the latest immutable shallow snapshot of all quotes.
 */
export function getQuotesSnapshot(): Partial<Record<SymbolId, QuoteTick>> {
  return quotesSnapshot;
}

/**
 * Imperative read of current WebSocket connection status.
 */
export function getConnectionStatus(): ConnectionStatus {
  return connectionStatus;
}

/**
 * Send an explicit control message through the single shared WS client.
 */
export function sendMarketWsMessage(msg: WsClientMessage): void {
  // [SIM-MED-13 | sim-4 F-6] Validate and filter symbols against const.md 30-symbol allowlist before starting WS or sending frames.
  if (msg.type === 'subscribe' || msg.type === 'unsubscribe') {
    if (!Array.isArray(msg.symbols)) return;
    const validSymbols = msg.symbols.filter(
      (sym): sym is SymbolId => typeof sym === 'string' && isSupportedSymbol(sym),
    );
    if (validSymbols.length === 0) return;
    ensureStarted();
    wsClient?.send({ ...msg, symbols: validSymbols });
    // [SIM-MED-12 | sim-4 F-5] Schedule idle shutdown if no store/bar consumers remain after standalone send.
    scheduleShutdownIfIdle();
    return;
  }

  ensureStarted();
  wsClient?.send(msg);
  // [SIM-MED-12 | sim-4 F-5] Schedule idle shutdown if no store/bar consumers remain after standalone send.
  scheduleShutdownIfIdle();
}

/**
 * Imperative zero-rerender subscription to raw quote batches as they arrive.
 */
export function subscribeQuoteUpdates(
  listener: QuoteUpdateListener,
): () => void {
  quoteListeners.add(listener);
  return () => {
    quoteListeners.delete(listener);
    if (!hasActiveSubscribers()) {
      stopInitialQuotesRetry();
    }
  };
}

/**
 * Subscribe to WebSocket connection status transitions.
 */
export function subscribeStatusUpdates(
  listener: StatusUpdateListener,
): () => void {
  statusListeners.add(listener);
  return () => {
    statusListeners.delete(listener);
    if (!hasActiveSubscribers()) {
      stopInitialQuotesRetry();
    }
  };
}

/**
 * Subscribe to live candle bar updates for a (symbol, timeframe) pair
 * using the single shared WebSocket connection. Automatically manages
 * server subscribe/unsubscribe frames and reconnect replay.
 */
export function subscribeBarUpdates(
  symbol: SymbolId,
  timeframe: Timeframe,
  listener: BarUpdateListener,
): () => void {
  // [SIM-MED-13 | sim-4 F-6] Reject out-of-scope symbols before opening WS or registering listeners.
  if (typeof symbol !== 'string' || !isSupportedSymbol(symbol)) {
    return () => {};
  }

  ensureStarted();
  const key = makeBarKey(symbol, timeframe);
  let sub = barSubsByKey.get(key);
  const isNewKey = !sub;
  if (!sub) {
    sub = { symbol, timeframe, listeners: new Set() };
    barSubsByKey.set(key, sub);
  }
  sub.listeners.add(listener);

  if (isNewKey && wsClient && connectionStatus === 'connected') {
    wsClient.send({
      type: 'subscribe',
      symbols: [symbol],
      timeframe,
    });
  }

  let unsubscribed = false;
  return () => {
    if (unsubscribed) return;
    unsubscribed = true;

    const current = barSubsByKey.get(key);
    if (current) {
      current.listeners.delete(listener);
      if (current.listeners.size === 0) {
        barSubsByKey.delete(key);
        // Only unsubscribe symbol if no other timeframe is subscribed for it
        let symbolStillUsed = false;
        for (const other of barSubsByKey.values()) {
          if (other.symbol === symbol && other.listeners.size > 0) {
            symbolStillUsed = true;
            break;
          }
        }
        if (!symbolStillUsed && wsClient && connectionStatus === 'connected') {
          wsClient.send({
            type: 'unsubscribe',
            symbols: [symbol],
          });
        } else if (symbolStillUsed && wsClient && connectionStatus === 'connected') {
          // [SIM-HIGH-05 | sim-2 F-3] Server now tracks Map<Symbol, Set<TF>>; release only this TF so
          // unused TF bars stop streaming while the symbol's other TF subscriptions stay alive.
          wsClient.send({
            type: 'unsubscribe',
            symbols: [symbol],
            timeframe,
          });
        }
      }
    }
    if (!hasActiveSubscribers()) {
      stopInitialQuotesRetry();
    }
    // [SIM-MED-12 | sim-4 F-5] Close standalone bar-only WS connection cleanly after grace period.
    scheduleShutdownIfIdle();
  };
}

/**
 * Batches quote updates to at most once per `intervalMs` (default 250ms)
 * so React UI layers do not re-render on every high-frequency tick.
 */
export function subscribeThrottledQuotes(
  listener: ThrottledQuotesListener,
  intervalMs = 250,
): () => void {
  let dirty = false;
  let timerId: number | null = null;
  let lastEmitAt = 0;

  const flush = () => {
    timerId = null;
    if (!dirty) return;
    dirty = false;
    lastEmitAt = performance.now();
    listener(quotesSnapshot);
  };

  const unsubscribeRaw = subscribeQuoteUpdates(() => {
    dirty = true;
    if (timerId !== null) return;
    const elapsed = performance.now() - lastEmitAt;
    const wait = elapsed >= intervalMs ? 0 : intervalMs - elapsed;
    timerId = window.setTimeout(flush, wait);
  });

  return () => {
    unsubscribeRaw();
    if (timerId !== null) {
      window.clearTimeout(timerId);
      timerId = null;
    }
  };
}

/**
 * React hook returning throttled quotes map (default 250ms batching).
 */
export function useThrottledQuotes(
  intervalMs = 250,
): Partial<Record<SymbolId, QuoteTick>> {
  const [quotes, setQuotes] = useState<Partial<Record<SymbolId, QuoteTick>>>(
    () => getQuotesSnapshot(),
  );

  useEffect(() => {
    setQuotes(getQuotesSnapshot());
    return subscribeThrottledQuotes((next) => {
      setQuotes(next);
    }, intervalMs);
  }, [intervalMs]);

  return quotes;
}

/**
 * React hook returning a single symbol's throttled QuoteTick.
 * Re-renders the calling component ONLY when that symbol's quote changes.
 */
export function useSymbolQuote(
  symbol: SymbolId,
  intervalMs = 250,
): QuoteTick | undefined {
  const [quote, setQuote] = useState<QuoteTick | undefined>(() =>
    getQuote(symbol),
  );

  useEffect(() => {
    setQuote(getQuote(symbol));
    let dirty = false;
    let timerId: number | null = null;
    let lastEmitAt = 0;

    const flush = () => {
      timerId = null;
      if (!dirty) return;
      dirty = false;
      lastEmitAt = performance.now();
      setQuote(getQuote(symbol));
    };

    const unsub = subscribeQuoteUpdates((updates) => {
      let matched = false;
      for (const q of updates) {
        if (q.symbol === symbol) {
          matched = true;
          break;
        }
      }
      if (!matched) return;
      dirty = true;
      if (timerId !== null) return;
      const elapsed = performance.now() - lastEmitAt;
      const wait = elapsed >= intervalMs ? 0 : intervalMs - elapsed;
      timerId = window.setTimeout(flush, wait);
    });

    return () => {
      unsub();
      if (timerId !== null) {
        window.clearTimeout(timerId);
      }
    };
  }, [symbol, intervalMs]);

  return quote;
}

/**
 * React hook tracking the shared WebSocket connection status.
 */
export function useConnectionStatus(): ConnectionStatus {
  const [status, setLocalStatus] = useState<ConnectionStatus>(() =>
    getConnectionStatus(),
  );

  useEffect(() => {
    setLocalStatus(getConnectionStatus());
    return subscribeStatusUpdates(setLocalStatus);
  }, []);

  return status;
}
