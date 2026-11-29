import type {
  CandleBar,
  CandlesResponse,
  ConnectionStatus,
  OverviewRange,
  QuotesResponse,
  QuoteTick,
  SymbolId,
  Timeframe,
  WsClientMessage,
  WsServerMessage,
} from '../types/market.ts';

/**
 * Shared client market-data transport boundary.
 * Backend worker implements `/api/quotes`, `/api/candles`, and `/ws`.
 */
export async function fetchQuotes(signal?: AbortSignal): Promise<QuotesResponse> {
  // [SIM-MED-15 | sim-4 F-8] Support AbortSignal so in-flight HTTP quote fetches can be cancelled on store shutdown.
  const res = await fetch('/api/quotes', signal ? { signal } : undefined);
  if (!res.ok) {
    throw new Error(`Failed to fetch quotes (${res.status})`);
  }
  return (await res.json()) as QuotesResponse;
}

export async function fetchCandles(params: {
  symbol: SymbolId;
  timeframe: Timeframe;
  range?: OverviewRange;
  limit?: number;
  signal?: AbortSignal;
}): Promise<CandlesResponse> {
  const query = new URLSearchParams({
    symbol: params.symbol,
    timeframe: params.timeframe,
  });
  if (params.range) query.set('range', params.range);
  if (params.limit !== undefined) query.set('limit', String(params.limit));

  // [SIM-MED-07 | sim-3 MED-1] Support AbortSignal so cancelled prefetch or callers can abort in-flight candle fetches.
  const res = await fetch(
    `/api/candles?${query.toString()}`,
    params.signal ? { signal: params.signal } : undefined,
  );
  if (!res.ok) {
    // [UNABLE | 2026-11-28] Sunucunun verdiği sebep de gösterilsin (ör. "MT5 terminal not connected").
    let reason = '';
    try {
      const body = (await res.json()) as { error?: unknown };
      if (typeof body?.error === 'string') reason = body.error.slice(0, 200);
    } catch {
      // gövde JSON değil
    }
    throw new Error(`Failed to fetch candles (${res.status})${reason ? `: ${reason}` : ''}`);
  }
  return (await res.json()) as CandlesResponse;
}

export interface MarketWsHandlers {
  onStatusChange?: (status: ConnectionStatus) => void;
  onQuote?: (quote: QuoteTick) => void;
  onQuotes?: (quotes: QuoteTick[]) => void;
  onBar?: (payload: { symbol: SymbolId; timeframe: Timeframe; bar: CandleBar }) => void;
  onMessage?: (msg: WsServerMessage) => void;
}

export function createMarketWsClient(handlers: MarketWsHandlers) {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const wsUrl = `${protocol}//${window.location.host}/ws`;
  let socket: WebSocket | null = null;
  let closedByCaller = false;
  let reconnectTimer: number | null = null;

  const clearReconnectTimer = () => {
    if (reconnectTimer !== null) {
      window.clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  };

  const detachSocketHandlers = (ws: WebSocket) => {
    ws.onopen = null;
    ws.onmessage = null;
    ws.onclose = null;
    ws.onerror = null;
  };

  const scheduleReconnect = () => {
    // [SIM-HIGH-16 | sim-4 F-2] Single-slot reconnect timer: any pending timer is cleared before arming a new one.
    clearReconnectTimer();
    if (closedByCaller) return;
    handlers.onStatusChange?.('reconnecting');
    reconnectTimer = window.setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, 3000);
  };

  const connect = () => {
    // [SIM-HIGH-16 | sim-4 F-2] Always clear any pending reconnect timer before opening a new WebSocket.
    clearReconnectTimer();
    if (closedByCaller) return;

    if (socket) {
      const stale = socket;
      socket = null;
      detachSocketHandlers(stale);
      try {
        stale.close();
      } catch {
        // Ignore close errors on stale socket
      }
    }

    handlers.onStatusChange?.('connecting');
    let currentSocket: WebSocket;
    try {
      currentSocket = new WebSocket(wsUrl);
    } catch {
      // [SIM-HIGH-16 | sim-4 F-2] Constructor failure (e.g. SecurityError) must still go through the single reconnect slot.
      scheduleReconnect();
      return;
    }
    socket = currentSocket;

    currentSocket.onopen = () => {
      // [SIM-HIGH-15 | sim-4 F-1] Guard against stale socket events after close/reconnect.
      if (socket !== currentSocket || closedByCaller) return;
      clearReconnectTimer();
      handlers.onStatusChange?.('connected');
    };

    currentSocket.onmessage = (event) => {
      if (socket !== currentSocket || closedByCaller) return;
      try {
        const msg = JSON.parse(String(event.data)) as WsServerMessage;
        if (!msg || typeof msg !== 'object') return;
        handlers.onMessage?.(msg);
        // [SIM-MED-14 | sim-4 F-7] Validate WS payload container shapes before dispatching to store handlers.
        if (msg.type === 'quote' && msg.data && typeof msg.data === 'object') {
          handlers.onQuote?.(msg.data);
        }
        if (msg.type === 'quotes' && Array.isArray(msg.data)) {
          handlers.onQuotes?.(msg.data);
        }
        if (
          msg.type === 'bar' &&
          typeof msg.symbol === 'string' &&
          typeof msg.timeframe === 'string' &&
          msg.bar &&
          typeof msg.bar === 'object'
        ) {
          handlers.onBar?.({
            symbol: msg.symbol,
            timeframe: msg.timeframe,
            bar: msg.bar,
          });
        }
      } catch {
        // Ignore malformed server frame
      }
    };

    currentSocket.onclose = () => {
      // [SIM-HIGH-15, SIM-HIGH-16 | sim-4 F-1, F-2] Ignore duplicate/stale onclose and clear previous timer to prevent double reconnects.
      if (socket !== currentSocket) return;
      socket = null;
      detachSocketHandlers(currentSocket);
      clearReconnectTimer();

      if (closedByCaller) {
        handlers.onStatusChange?.('disconnected');
        return;
      }
      scheduleReconnect();
    };

    currentSocket.onerror = () => {
      // [SIM-HIGH-16 | sim-4 F-2] Only close the currently active socket if it is still connecting/open.
      if (socket !== currentSocket || closedByCaller) return;
      if (
        currentSocket.readyState === WebSocket.CONNECTING ||
        currentSocket.readyState === WebSocket.OPEN
      ) {
        currentSocket.close();
      }
    };
  };

  connect();

  return {
    send(msg: WsClientMessage) {
      if (socket && socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify(msg));
      }
    },
    close() {
      closedByCaller = true;
      clearReconnectTimer();
      // [SIM-HIGH-15 | sim-4 F-1] Null out socket and detach handlers before closing so delayed onclose cannot clobber newer WS status.
      const activeSocket = socket;
      socket = null;
      if (activeSocket) {
        detachSocketHandlers(activeSocket);
        try {
          activeSocket.close();
        } catch {
          // ignore
        }
      }
      // [SIM-HIGH-15 | sim-4 F-1] Handlers are detached, so report the caller-initiated close synchronously
      // (keeps the pre-fix 'disconnected' contract without a delayed onclose that could race a newer client).
      handlers.onStatusChange?.('disconnected');
    },
  };
}
