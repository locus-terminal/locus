// [BACKTEST | 2026-11-29] Testing > Dashboard: özet kartlar + "Son Oturumlar" listesi (FX Replay düzeni).
import { useMemo, useState } from 'react';
import { BarChart3, ChevronDown, Copy, Pencil, Play, Plus, Search, Trash2 } from 'lucide-react';
import { deleteSession, duplicateSession, openSession, useBacktestState } from './store.ts';
import type { BtSession, BtTrade } from './types.ts';
import { computeStats, sessionProgress, sessionSummary } from './stats.ts';
import { fmtLocalDate, fmtMoney, fmtPct, fmtSignedMoney, MONTHS_TR_SHORT, pnlColor } from './format.ts';
import { BarChart, HBarChart } from './charts.tsx';
import { EditSessionModal, STATUS_LABEL } from './SessionModals.tsx';
import { Btn, Card, ConfirmDialog, EmptyState, IconButton, cardCls, inputCls, selectCls } from './ui.tsx';

type SortMode = 'new' | 'old' | 'name';

export function TestingDashboard({ onNew, onAnalytics }: { onNew: () => void; onAnalytics: (sessionId: string) => void }) {
  const st = useBacktestState();
  const closed = useMemo(() => st.trades.filter((t) => t.status === 'closed' && t.exitTime !== null), [st.trades]);
  const overall = useMemo(() => computeStats(closed, 0), [closed]);

  const timeByMonth = useMemo(() => {
    const now = new Date();
    const months: { key: string; label: string; ms: number }[] = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      months.push({ key: `${d.getFullYear()}-${d.getMonth()}`, label: MONTHS_TR_SHORT[d.getMonth()], ms: 0 });
    }
    for (const s of st.sessions) {
      const d = new Date(s.updatedAt);
      const m = months.find((x) => x.key === `${d.getFullYear()}-${d.getMonth()}`);
      if (m) m.ms += s.timeSpentMs;
    }
    return months;
  }, [st.sessions]);
  const totalHours = timeByMonth.reduce((a, m) => a + m.ms, 0) / 3_600_000;

  const winBySession = useMemo(
    () =>
      st.sessions
        .map((s) => ({ s, sum: sessionSummary(s.balance, closed.filter((t) => t.sessionId === s.id)) }))
        .filter((x) => x.sum.trades > 0)
        .slice(0, 12)
        .map((x) => ({ label: x.s.name, value: x.sum.winRate, display: fmtPct(x.sum.winRate, 0), title: `${x.s.name}: ${fmtPct(x.sum.winRate, 1)} (${x.sum.trades} işlem)` })),
    [st.sessions, closed]
  );

  const bySymbol = useMemo(() => {
    const m = new Map<string, number>();
    for (const t of closed) m.set(t.symbol, (m.get(t.symbol) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([label, value]) => ({ label, value }));
  }, [closed]);

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-5">
        <Card title="Yapılan işlemler">
          <div className="text-[28px] font-semibold tabular-nums">{overall.total}</div>
          <div className="text-[12px] text-[var(--tv-text-muted)]">
            {overall.total ? `${overall.wins} kazanç · ${overall.losses} kayıp · ${overall.breakeven} başabaş` : 'Yaptığınız işlemler burada görünecek'}
          </div>
        </Card>
        <Card title="Genel kazanç oranı">
          <div className="text-[28px] font-semibold tabular-nums">{overall.total ? fmtPct(overall.winRate, 1) : '—'}</div>
          <div className="mt-2 h-2 overflow-hidden rounded-full bg-[var(--tv-down)]/30">
            <div className="h-full bg-[var(--tv-up)]" style={{ width: `${overall.total ? overall.winRate : 0}%` }} />
          </div>
          <div className={`mt-1 text-[12px] ${pnlColor(overall.netPnl)}`}>{overall.total ? `Toplam ${fmtSignedMoney(overall.netPnl)}` : 'Henüz işlem yok'}</div>
        </Card>
        <Card title="Seansta geçen süre" right={<span className="text-[12px] text-[var(--tv-text-muted)]">{totalHours.toFixed(1)} sa</span>}>
          <BarChart
            height={90}
            data={timeByMonth.map((m) => ({ label: m.label, value: m.ms / 3_600_000, display: `${(m.ms / 3_600_000).toFixed(1)} sa` }))}
          />
        </Card>
        <Card title="Kazanç oranı">
          {winBySession.length ? <BarChart height={90} data={winBySession} color="var(--tv-up)" /> : <EmptyState>Oturum bazında kazanç oranı burada görünecek</EmptyState>}
        </Card>
        <Card title="Sembole göre işlemler">
          {bySymbol.length ? <HBarChart data={bySymbol} /> : <EmptyState>Yaptığınız işlemler burada görünecek</EmptyState>}
        </Card>
      </div>
      <RecentSessions sessions={st.sessions} closed={closed} onNew={onNew} onAnalytics={onAnalytics} />
    </div>
  );
}

function RecentSessions({ sessions, closed, onNew, onAnalytics }: { sessions: BtSession[]; closed: BtTrade[]; onNew: () => void; onAnalytics: (id: string) => void }) {
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<SortMode>('new');
  const list = useMemo(() => {
    const query = q.trim().toLowerCase();
    const filtered = sessions.filter((s) => !query || s.name.toLowerCase().includes(query) || s.symbols.some((x) => x.toLowerCase().includes(query)));
    const sorted = [...filtered];
    if (sort === 'new') sorted.sort((a, b) => b.updatedAt - a.updatedAt);
    else if (sort === 'old') sorted.sort((a, b) => a.updatedAt - b.updatedAt);
    else sorted.sort((a, b) => a.name.localeCompare(b.name, 'tr'));
    return sorted;
  }, [sessions, q, sort]);

  return (
    <section>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h2 className="mr-auto text-[16px] font-semibold">Son Oturumlar</h2>
        <div className="relative w-56">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-[var(--tv-text-muted)]" />
          <input className={`${inputCls} pl-8`} placeholder="Oturum ara" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <select className={selectCls} value={sort} onChange={(e) => setSort(e.target.value as SortMode)}>
          <option value="new">Yeniden eskiye</option>
          <option value="old">Eskiden yeniye</option>
          <option value="name">Ada göre</option>
        </select>
        <Btn variant="primary" onClick={onNew}>
          <Plus className="h-4 w-4" />
          Yeni oturum
        </Btn>
      </div>
      {list.length === 0 ? (
        <div className={cardCls}>
          <EmptyState>
            {sessions.length ? 'Aramaya uyan oturum yok.' : 'Henüz oturum yok. "+ Yeni oturum" ile ilk backtest oturumunu başlat.'}
          </EmptyState>
        </div>
      ) : (
        <div className="space-y-2">
          {list.map((s) => (
            <SessionCard key={s.id} session={s} trades={closed.filter((t) => t.sessionId === s.id)} onAnalytics={() => onAnalytics(s.id)} />
          ))}
        </div>
      )}
    </section>
  );
}

function SessionCard({ session: s, trades, onAnalytics }: { session: BtSession; trades: BtTrade[]; onAnalytics: () => void }) {
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [confirmDel, setConfirmDel] = useState(false);
  const sum = useMemo(() => sessionSummary(s.balance, trades), [s.balance, trades]);
  const progress = sessionProgress(s.startTime, s.currentTime, s.endTime);
  return (
    <div className={`${cardCls} overflow-hidden`}>
      <div className="flex items-center gap-4 px-4 py-3">
        <button
          type="button"
          title="Oturumu aç"
          onClick={() => openSession(s.id)}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-[var(--tv-accent)] text-white transition hover:brightness-110"
        >
          <Play className="h-5 w-5 fill-current" />
        </button>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="truncate text-[14px] font-semibold">{s.name}</span>
            {s.kind === 'prop' && <span className="rounded bg-[var(--tv-elevated)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--tv-text-muted)]">PROP</span>}
            {s.status !== 'active' && <span className="rounded bg-[var(--tv-elevated)] px-1.5 py-0.5 text-[10px] text-[var(--tv-text-muted)]">{STATUS_LABEL[s.status]}</span>}
          </div>
          <div className="mt-0.5 text-[12px] text-[var(--tv-text-muted)]">
            {fmtLocalDate(s.startTime)} - {fmtLocalDate(s.currentTime)} · {s.timeframe}
          </div>
        </div>
        <div className="hidden w-36 text-right text-[14px] font-semibold tabular-nums md:block">{fmtMoney(s.balance)}</div>
        <div className="hidden max-w-[180px] flex-wrap gap-1 lg:flex">
          {s.symbols.slice(0, 4).map((x) => (
            <span key={x} className="rounded bg-[var(--tv-elevated)] px-1.5 py-0.5 text-[11px] font-medium">
              {x}
            </span>
          ))}
          {s.symbols.length > 4 && <span className="text-[11px] text-[var(--tv-text-muted)]">+{s.symbols.length - 4}</span>}
        </div>
        <div className="hidden w-36 sm:block">
          {progress === null ? (
            <div className="text-[12px] text-[var(--tv-text-muted)]">Otomatik</div>
          ) : (
            <>
              <div className="h-1.5 overflow-hidden rounded-full bg-[var(--tv-elevated)]">
                <div className="h-full bg-[var(--tv-accent)]" style={{ width: `${progress * 100}%` }} />
              </div>
              <div className="mt-1 text-[11px] text-[var(--tv-text-muted)]">%{Math.round(progress * 100)}</div>
            </>
          )}
        </div>
        <div className="flex items-center">
          <IconButton title="Sil" onClick={() => setConfirmDel(true)}>
            <Trash2 className="h-4 w-4" />
          </IconButton>
          <IconButton title="Düzenle" onClick={() => setEditing(true)}>
            <Pencil className="h-4 w-4" />
          </IconButton>
          <IconButton title="Analytics" onClick={onAnalytics}>
            <BarChart3 className="h-4 w-4" />
          </IconButton>
          <IconButton title="Kopyala" onClick={() => duplicateSession(s.id)}>
            <Copy className="h-4 w-4" />
          </IconButton>
          <IconButton title={open ? 'Daralt' : 'Genişlet'} onClick={() => setOpen((v) => !v)}>
            <ChevronDown className={`h-4 w-4 transition-transform ${open ? 'rotate-180' : ''}`} />
          </IconButton>
        </div>
      </div>
      {open && (
        <div className="grid grid-cols-2 gap-3 border-t border-[var(--tv-border)] bg-[var(--tv-bg)] px-4 py-3 md:grid-cols-4">
          <QuickStat label="İşlem" value={String(sum.trades)} />
          <QuickStat label="Kazanç oranı" value={sum.trades ? fmtPct(sum.winRate, 1) : '—'} />
          <QuickStat label="K/Z" value={fmtSignedMoney(sum.pnl)} cls={pnlColor(sum.pnl)} />
          <QuickStat label="Güncel bakiye" value={fmtMoney(sum.balance)} />
        </div>
      )}
      {editing && <EditSessionModal session={s} onClose={() => setEditing(false)} />}
      {confirmDel && (
        <ConfirmDialog
          title="Oturumu sil"
          message={`"${s.name}" oturumu ve içindeki tüm işlemler silinecek. Bu geri alınamaz.`}
          onConfirm={() => deleteSession(s.id)}
          onClose={() => setConfirmDel(false)}
        />
      )}
    </div>
  );
}

function QuickStat({ label, value, cls = '' }: { label: string; value: string; cls?: string }) {
  return (
    <div>
      <div className="text-[11px] text-[var(--tv-text-muted)]">{label}</div>
      <div className={`text-[14px] font-semibold tabular-nums ${cls}`}>{value}</div>
    </div>
  );
}
