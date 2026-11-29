// [LIVE | 2026-11-29] Trade MT5'inden eşitleme (istemci). Sunucu `/api/live/sync` trade MT5'inde
// O AN açık hesabı okur (yalnız okuma). Hesap login + sunucu ile tanınır; yoksa oluşturulur.
// İşlemler pozisyon numarasıyla (ticket) eklenir; aynı işlem ikinci kez eklenmez.
import { addLiveAccount, getBacktestState, importLiveTrades, newId, updateLiveAccount } from './store.ts';
import type { LiveAccount, LiveTrade } from './types.ts';

interface SyncTrade {
  ticket: string;
  symbol: string;
  side: 'long' | 'short';
  volume: number;
  openTime: number;
  closeTime: number;
  openPrice: number;
  closePrice: number;
  stopPrice: number | null;
  targetPrice: number | null;
  profit: number;
  commission: number;
  swap: number;
  orderType: string;
}

interface SyncResponse {
  ok: boolean;
  error?: string;
  message?: string;
  account?: { login: string; name: string; server: string; company: string; currency: string; balance: number; equity: number; mode: string };
  trades?: SyncTrade[];
  cash?: { time: number; amount: number; comment: string }[];
  open_positions?: number;
}

export type SyncResult =
  | { ok: true; account: LiveAccount; added: number; total: number; created: boolean; openPositions: number }
  | { ok: false; message: string; closed?: boolean };

export function accountTitle(a: LiveAccount): string {
  return a.name;
}

/** `expect` verilirse ve MT5'te başka hesap açıksa yine eşitler ama uyarı mesajı döner (çağıran gösterir). */
export async function syncFromMt5(): Promise<SyncResult> {
  let j: SyncResponse;
  try {
    const res = await fetch('/api/live/sync', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ from: 0 }) });
    j = (await res.json()) as SyncResponse;
  } catch (e) {
    return { ok: false, message: `Sunucuya ulaşılamadı: ${e instanceof Error ? e.message : String(e)}` };
  }
  if (!j.ok || !j.account) return { ok: false, message: j.message ?? j.error ?? 'Eşitleme başarısız', closed: j.error === 'terminal-closed' };
  const info = j.account;
  const st = getBacktestState();
  let acc = st.liveAccounts.find((a) => a.source === 'mt5-sync' && a.login === info.login && (a.server ?? '') === info.server);
  const trades = j.trades ?? [];
  const deposits = (j.cash ?? []).reduce((s, c) => s + (c.amount > 0 ? c.amount : 0), 0);
  const netPnl = trades.reduce((s, t) => s + t.profit, 0);
  const initial = deposits > 0 ? deposits : Math.max(0, info.balance - netPnl);
  let created = false;
  if (!acc) {
    acc = {
      id: newId('acc'),
      name: `MT5 ${info.login} - ${info.mode} - admin`, // [2026-11-29] gerçek ad gösterilmez
      broker: info.company,
      login: info.login,
      currency: info.currency || 'USD',
      source: 'mt5-sync',
      initialBalance: initial,
      createdAt: Date.now(),
      server: info.server,
      mode: info.mode,
      balance: info.balance,
      lastSync: Date.now(),
      syncError: null,
    };
    addLiveAccount(acc);
    created = true;
  }
  const accountId = acc.id;
  const mapped: LiveTrade[] = trades.map((t) => ({
    id: newId('lt'),
    accountId,
    symbol: t.symbol,
    side: t.side,
    volume: t.volume,
    openTime: t.openTime,
    closeTime: t.closeTime,
    openPrice: t.openPrice,
    closePrice: t.closePrice,
    stopPrice: t.stopPrice,
    targetPrice: t.targetPrice,
    profit: t.profit,
    commission: t.commission,
    swap: t.swap,
    ticket: t.ticket,
    notes: '',
    tags: [],
    source: 'mt5-sync',
    orderType: t.orderType,
  }));
  const added = importLiveTrades(accountId, mapped);
  const patch: Partial<LiveAccount> = { balance: info.balance, lastSync: Date.now(), syncError: null, mode: info.mode };
  if (!created && deposits > 0) patch.initialBalance = deposits;
  updateLiveAccount(accountId, patch);
  const fresh = getBacktestState().liveAccounts.find((a) => a.id === accountId) ?? acc;
  return { ok: true, account: fresh, added, total: trades.length, created, openPositions: j.open_positions ?? 0 };
}
