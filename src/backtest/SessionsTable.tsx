// [BACKTEST | 2026-11-29] Testing > Sessions: tüm oturumların tablosu.
import { useMemo, useState } from 'react';
import { Play, Plus, Trash2 } from 'lucide-react';
import { deleteSession, openSession, useBacktestState } from './store.ts';
import type { BtSession } from './types.ts';
import { sessionSummary } from './stats.ts';
import { fmtLocalDate, fmtPct, fmtSignedMoney, pnlColor } from './format.ts';
import { STATUS_LABEL } from './SessionModals.tsx';
import { Btn, ConfirmDialog, EmptyState, IconButton, cardCls, tdCls, thCls } from './ui.tsx';

export function SessionsTable({ onNew }: { onNew: () => void }) {
  const st = useBacktestState();
  const [del, setDel] = useState<BtSession | null>(null);
  const rows = useMemo(
    () =>
      [...st.sessions]
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .map((s) => ({ s, sum: sessionSummary(s.balance, st.trades.filter((t) => t.sessionId === s.id)) })),
    [st.sessions, st.trades]
  );
  return (
    <div>
      <div className="mb-3 flex items-center">
        <h2 className="mr-auto text-[16px] font-semibold">Tüm oturumlar ({rows.length})</h2>
        <Btn variant="primary" onClick={onNew}>
          <Plus className="h-4 w-4" />
          Yeni oturum
        </Btn>
      </div>
      <div className={`${cardCls} overflow-x-auto`}>
        {rows.length === 0 ? (
          <EmptyState>Henüz oturum yok.</EmptyState>
        ) : (
          <table className="w-full">
            <thead className="border-b border-[var(--tv-border)]">
              <tr>
                <th className={thCls} />
                <th className={thCls}>Ad</th>
                <th className={thCls}>Tür</th>
                <th className={thCls}>Semboller</th>
                <th className={thCls}>Tarih aralığı</th>
                <th className={`${thCls} text-right`}>İşlem</th>
                <th className={`${thCls} text-right`}>Kazanç oranı</th>
                <th className={`${thCls} text-right`}>K/Z $</th>
                <th className={thCls}>Durum</th>
                <th className={thCls} />
              </tr>
            </thead>
            <tbody>
              {rows.map(({ s, sum }) => (
                <tr key={s.id} className="border-b border-[var(--tv-border)] last:border-0 hover:bg-[var(--tv-elevated)]/50">
                  <td className={tdCls}>
                    <button
                      type="button"
                      title="Oturumu aç"
                      onClick={() => openSession(s.id)}
                      className="flex h-7 w-7 items-center justify-center rounded-md bg-[var(--tv-accent)] text-white hover:brightness-110"
                    >
                      <Play className="h-3.5 w-3.5 fill-current" />
                    </button>
                  </td>
                  <td className={`${tdCls} font-medium`}>{s.name}</td>
                  <td className={tdCls}>{s.kind === 'prop' ? 'Prop' : 'Backtest'}</td>
                  <td className={`${tdCls} max-w-[200px] truncate text-[var(--tv-text-muted)]`}>{s.symbols.join(', ')}</td>
                  <td className={`${tdCls} text-[var(--tv-text-muted)]`}>
                    {fmtLocalDate(s.startTime)} - {s.endTime !== null ? fmtLocalDate(s.endTime) : 'Otomatik'}
                  </td>
                  <td className={`${tdCls} text-right tabular-nums`}>{sum.trades}</td>
                  <td className={`${tdCls} text-right tabular-nums`}>{sum.trades ? fmtPct(sum.winRate, 1) : '—'}</td>
                  <td className={`${tdCls} text-right tabular-nums ${pnlColor(sum.pnl)}`}>{fmtSignedMoney(sum.pnl)}</td>
                  <td className={tdCls}>{STATUS_LABEL[s.status]}</td>
                  <td className={tdCls}>
                    <IconButton title="Sil" onClick={() => setDel(s)}>
                      <Trash2 className="h-4 w-4" />
                    </IconButton>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {del && (
        <ConfirmDialog
          title="Oturumu sil"
          message={`"${del.name}" oturumu ve içindeki tüm işlemler silinecek.`}
          onConfirm={() => deleteSession(del.id)}
          onClose={() => setDel(null)}
        />
      )}
    </div>
  );
}
