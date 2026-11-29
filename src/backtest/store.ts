// [BACKTEST | 2026-11-29] Backtest/Live verisinin tek deposu. IndexedDB destekli appStorage'a
// (layout'tan bağımsız, global) JSON olarak yazılır. React tarafı useBacktestState() ile okur.
import { useSyncExternalStore } from 'react';
import { appStorage } from '../services/persist.ts';
import type {
  BacktestState,
  BtSession,
  BtStrategy,
  BtTrade,
  LiveAccount,
  LiveTrade,
} from './types.ts';

const KEY = 'tv_backtest_v1';

export const DEFAULT_TAGS = ['A+ kurulum', 'Killzone', 'Haber', 'FOMO', 'Erken giriş', 'Plan dışı'];

function emptyState(): BacktestState {
  return {
    version: 1,
    sessions: [],
    trades: [],
    strategies: [],
    tags: [...DEFAULT_TAGS],
    liveAccounts: [],
    liveTrades: [],
  };
}

/** [LIVE | 2026-11-29] Hesap sahibinin MT5'teki adı gösterilmez; eşitlenmiş hesap adı "MT5 <no> - <tür> - admin".
 *  Eski kayıtlarda kalan gerçek ad açılışta düzeltilir. */
function anonymizeMt5Name(a: LiveAccount): LiveAccount {
  if (a.source !== 'mt5-sync') return a;
  const m = /^MT5 (S+) - (S+) - (.+)$/.exec(a.name);
  return m && m[3] !== 'admin' ? { ...a, name: `MT5 ${m[1]} - ${m[2]} - admin` } : a;
}

function load(): BacktestState {
  try {
    const raw = appStorage.getItem(KEY);
    if (!raw) return emptyState();
    const parsed = JSON.parse(raw) as Partial<BacktestState>;
    const base = emptyState();
    return {
      version: 1,
      sessions: Array.isArray(parsed.sessions) ? parsed.sessions : base.sessions,
      trades: Array.isArray(parsed.trades) ? parsed.trades : base.trades,
      strategies: Array.isArray(parsed.strategies) ? parsed.strategies : base.strategies,
      tags: Array.isArray(parsed.tags) ? parsed.tags : base.tags,
      liveAccounts: Array.isArray(parsed.liveAccounts) ? parsed.liveAccounts.map(anonymizeMt5Name) : base.liveAccounts,
      liveTrades: Array.isArray(parsed.liveTrades) ? parsed.liveTrades : base.liveTrades,
    };
  } catch {
    return emptyState();
  }
}

let state: BacktestState | null = null;
const listeners = new Set<() => void>();
let saveTimer: number | null = null;

function current(): BacktestState {
  if (!state) state = load();
  return state;
}

function commit(next: BacktestState): void {
  state = next;
  listeners.forEach((l) => l());
  if (saveTimer !== null) window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    saveTimer = null;
    try {
      appStorage.setItem(KEY, JSON.stringify(state));
    } catch {
      /* depolama dolu/erişilemez: bellekte kalır */
    }
  }, 250);
}

export function getBacktestState(): BacktestState {
  return current();
}

export function subscribeBacktest(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useBacktestState(): BacktestState {
  return useSyncExternalStore(subscribeBacktest, current, current);
}

export function newId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

// ---------------------------------------------------------------- sessions
export function addSession(s: BtSession): void {
  const st = current();
  commit({ ...st, sessions: [s, ...st.sessions] });
}

export function updateSession(id: string, patch: Partial<BtSession>): void {
  const st = current();
  commit({
    ...st,
    sessions: st.sessions.map((s) => (s.id === id ? { ...s, ...patch, updatedAt: Date.now() } : s)),
  });
}

export function deleteSession(id: string): void {
  const st = current();
  commit({
    ...st,
    sessions: st.sessions.filter((s) => s.id !== id),
    trades: st.trades.filter((t) => t.sessionId !== id),
  });
}

export function duplicateSession(id: string): void {
  const st = current();
  const src = st.sessions.find((s) => s.id === id);
  if (!src) return;
  const now = Date.now();
  addSession({
    ...src,
    id: newId('ses'),
    name: `${src.name} (kopya)`,
    createdAt: now,
    updatedAt: now,
    currentTime: src.startTime,
    status: 'active',
    timeSpentMs: 0,
  });
}

// ---------------------------------------------------------------- trades
export function addTrade(t: BtTrade): void {
  const st = current();
  commit({ ...st, trades: [...st.trades, t] });
}

export function updateTrade(id: string, patch: Partial<BtTrade>): void {
  const st = current();
  commit({ ...st, trades: st.trades.map((t) => (t.id === id ? { ...t, ...patch } : t)) });
}

/** Birden çok işlemi tek seferde değiştir (replay her mumda çağırır). */
export function replaceSessionTrades(sessionId: string, trades: BtTrade[]): void {
  const st = current();
  commit({ ...st, trades: [...st.trades.filter((t) => t.sessionId !== sessionId), ...trades] });
}

export function deleteTrade(id: string): void {
  const st = current();
  commit({ ...st, trades: st.trades.filter((t) => t.id !== id) });
}

// ---------------------------------------------------------------- strategies & tags
export function addStrategy(s: BtStrategy): void {
  const st = current();
  commit({ ...st, strategies: [...st.strategies, s] });
}

export function updateStrategy(id: string, patch: Partial<BtStrategy>): void {
  const st = current();
  commit({ ...st, strategies: st.strategies.map((s) => (s.id === id ? { ...s, ...patch } : s)) });
}

export function deleteStrategy(id: string): void {
  const st = current();
  commit({
    ...st,
    strategies: st.strategies.filter((s) => s.id !== id),
    sessions: st.sessions.map((s) => (s.strategyId === id ? { ...s, strategyId: null } : s)),
  });
}

export function addTag(tag: string): void {
  const t = tag.trim();
  if (!t) return;
  const st = current();
  if (st.tags.includes(t)) return;
  commit({ ...st, tags: [...st.tags, t] });
}

// ---------------------------------------------------------------- live
export function addLiveAccount(a: LiveAccount): void {
  const st = current();
  commit({ ...st, liveAccounts: [...st.liveAccounts, a] });
}

export function deleteLiveAccount(id: string): void {
  const st = current();
  commit({
    ...st,
    liveAccounts: st.liveAccounts.filter((a) => a.id !== id),
    liveTrades: st.liveTrades.filter((t) => t.accountId !== id),
  });
}

/** Aynı hesapta aynı ticket'lı işlem varsa atlar. Eklenen sayısını döner. */
export function importLiveTrades(accountId: string, trades: LiveTrade[]): number {
  const st = current();
  const seen = new Set(st.liveTrades.filter((t) => t.accountId === accountId).map((t) => t.ticket));
  const fresh = trades.filter((t) => !seen.has(t.ticket));
  commit({ ...st, liveTrades: [...st.liveTrades, ...fresh] });
  return fresh.length;
}

export function updateLiveAccount(id: string, patch: Partial<LiveAccount>): void {
  const st = current();
  commit({ ...st, liveAccounts: st.liveAccounts.map((a) => (a.id === id ? { ...a, ...patch } : a)) });
}

export function deleteLiveTrades(ids: readonly string[]): void {
  const st = current();
  const del = new Set(ids);
  commit({ ...st, liveTrades: st.liveTrades.filter((t) => !del.has(t.id)) });
}

export function updateLiveTrade(id: string, patch: Partial<LiveTrade>): void {
  const st = current();
  commit({ ...st, liveTrades: st.liveTrades.map((t) => (t.id === id ? { ...t, ...patch } : t)) });
}

// ---------------------------------------------------------------- UI: açık/kapalı + bölüm
export type BacktestSection = 'testing' | 'live' | 'strategies';
interface UiState {
  open: boolean;
  section: BacktestSection;
  /** Açık seans (replay ekranı); null = sayfalar. */
  sessionId: string | null;
}
let ui: UiState = { open: false, section: 'testing', sessionId: null };
const uiListeners = new Set<() => void>();
function setUi(next: Partial<UiState>): void {
  ui = { ...ui, ...next };
  uiListeners.forEach((l) => l());
}
export function useBacktestUi(): UiState {
  return useSyncExternalStore(
    (l) => {
      uiListeners.add(l);
      return () => uiListeners.delete(l);
    },
    () => ui,
    () => ui
  );
}
export function openBacktest(section: BacktestSection): void {
  setUi({ open: true, section, sessionId: null });
}
export function closeBacktest(): void {
  setUi({ open: false, sessionId: null });
}
export function setBacktestSection(section: BacktestSection): void {
  setUi({ section, sessionId: null });
}
export function openSession(sessionId: string): void {
  setUi({ open: true, section: 'testing', sessionId });
}
export function closeSession(): void {
  setUi({ sessionId: null });
}
