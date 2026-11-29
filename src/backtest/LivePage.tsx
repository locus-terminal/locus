// [LIVE | 2026-11-29] Live bölümü (FX Replay düzeni): Takvim / İşlemler / Analiz / İşlem hesapları.
// Üstte hesap seçici ("Tüm hesaplar" dahil); ekranlar LiveViews.tsx ve LiveAccounts.tsx'te.
import { useMemo, useState } from 'react';
import { BarChart3, CalendarDays, FileText, Wallet } from 'lucide-react';
import { useBacktestState } from './store.ts';
import { LiveAccounts } from './LiveAccounts.tsx';
import { LiveAnalysisView, LiveCalendarView, LiveTradesView, useLiveRows } from './LiveViews.tsx';
import { syncFromMt5 } from './liveSync.ts';
import { selectCls } from './ui.tsx';
import { TabBar, type TabDef } from './TabBar.tsx';

export type LiveTab = 'calendar' | 'trades' | 'analytics' | 'accounts';

const TABS: TabDef<LiveTab>[] = [
  { id: 'calendar', label: 'Takvim', icon: CalendarDays },
  { id: 'trades', label: 'İşlemler', icon: FileText },
  { id: 'analytics', label: 'Analiz', icon: BarChart3 },
  { id: 'accounts', label: 'İşlem hesapları', icon: Wallet },
];

const ALL = '__all';

export function LivePage() {
  const st = useBacktestState();
  const [tab, setTab] = useState<LiveTab>(() => (st.liveAccounts.length ? 'calendar' : 'accounts'));
  const [accountId, setAccountId] = useState<string>(ALL);
  const [syncing, setSyncing] = useState(false);
  const [syncMsg, setSyncMsg] = useState<string | null>(null);

  const accounts = useMemo(
    () => (accountId === ALL ? st.liveAccounts : st.liveAccounts.filter((a) => a.id === accountId)),
    [st.liveAccounts, accountId]
  );
  const trades = useMemo(() => {
    const ids = new Set(accounts.map((a) => a.id));
    return st.liveTrades.filter((t) => ids.has(t.accountId));
  }, [st.liveTrades, accounts]);
  const rows = useLiveRows(trades, accounts);
  const startBalance = accounts.reduce((s, a) => s + a.initialBalance, 0);
  const currency = accounts[0]?.currency ?? 'USD';

  const quickSync = async () => {
    setSyncing(true);
    const r = await syncFromMt5();
    setSyncing(false);
    setSyncMsg(r.ok ? `${r.account.name}: ${r.added} yeni işlem` : r.message);
    window.setTimeout(() => setSyncMsg(null), 6000);
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-3 px-6 pt-4">
        <h1 className="text-[22px] font-semibold">Live</h1>
        {tab !== 'accounts' && st.liveAccounts.length > 0 && (
          <select className={`${selectCls} ml-auto h-9 max-w-[420px]`} value={accountId} onChange={(e) => setAccountId(e.target.value)}>
            <option value={ALL}>Tüm hesaplar</option>
            {st.liveAccounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        )}
      </div>
      <TabBar tabs={TABS} value={tab} onChange={setTab}>
        {syncMsg && <span className="text-[12px] text-[var(--tv-text-muted)]">{syncMsg}</span>}
      </TabBar>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {tab === 'accounts' ? (
          <LiveAccounts
            onCreated={() => undefined}
            onSelect={(id) => {
              setAccountId(id);
              setTab('trades');
            }}
          />
        ) : st.liveAccounts.length === 0 ? (
          <div className="p-10 text-center text-[13px] text-[var(--tv-text-muted)]">
            Önce{' '}
            <button type="button" className="text-[var(--tv-accent)] underline" onClick={() => setTab('accounts')}>
              İşlem hesapları
            </button>{' '}
            sekmesinden hesap ekle ya da MT5 ile eşitle.
          </div>
        ) : tab === 'trades' ? (
          <LiveTradesView rows={rows} multiAccount={accountId === ALL} onSync={() => void quickSync()} syncing={syncing} />
        ) : tab === 'calendar' ? (
          <LiveCalendarView key={accountId} rows={rows} startBalance={startBalance} currency={currency} />
        ) : (
          <LiveAnalysisView rows={rows} accounts={accounts} currency={currency} />
        )}
      </div>
    </div>
  );
}
