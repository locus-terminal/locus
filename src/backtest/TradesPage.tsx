// [BACKTEST | 2026-11-29] Testing > Trades: filtrelenebilir işlem tablosu + günlük çekmecesi + CSV.
import { useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import { SYMBOL_MAP, isSupportedSymbol } from '../constants/symbols.ts';
import { updateTrade, useBacktestState } from './store.ts';
import type { BtSession, BtTrade, ExitReason, TradeSide } from './types.ts';
import { btToStat, outcomeOf, type Outcome } from './stats.ts';
import { downloadCsv, fmtDuration, fmtMoney, fmtNum, fmtNy, fmtPrice, fmtR, fmtSignedMoney, pnlColor } from './format.ts';
import { JournalDrawer, type DetailRow } from './JournalDrawer.tsx';
import { Btn, EmptyState, Segmented, SidePill, cardCls, selectCls, tdCls, thCls } from './ui.tsx';

export const EXIT_LABEL: Record<ExitReason, string> = { tp: 'TP', sl: 'SL', manual: 'Elle', 'session-end': 'Seans sonu' };

export function decimalsOf(symbol: string): number {
  return isSupportedSymbol(symbol) ? SYMBOL_MAP[symbol].decimals : 5;
}

function tradeTime(t: BtTrade): number {
  return t.entryTime ?? t.createdTime;
}

export function tradeReturnPct(t: BtTrade, session: BtSession | undefined): number {
  return session && session.balance > 0 ? (t.pnl / session.balance) * 100 : 0;
}

export function btTradeDetails(t: BtTrade, session: BtSession | undefined): DetailRow[] {
  const dec = decimalsOf(t.symbol);
  const risk = t.stopPrice === null ? 0 : Math.abs(t.entryPrice - t.stopPrice);
  const mfeR =
    t.bestPrice !== null && risk > 0 ? ((t.side === 'long' ? t.bestPrice - t.entryPrice : t.entryPrice - t.bestPrice) / risk) : null;
  return [
    { label: 'Seans', value: session?.name ?? '—' },
    { label: 'Sembol', value: t.symbol },
    { label: 'Yön', value: <SidePill side={t.side} /> },
    { label: 'Emir tipi', value: t.orderType === 'market' ? 'Piyasa' : t.orderType === 'limit' ? 'Limit' : 'Stop' },
    { label: 'Emir zamanı (NY)', value: fmtNy(t.createdTime) },
    { label: 'Giriş zamanı (NY)', value: fmtNy(t.entryTime) },
    { label: 'Çıkış zamanı (NY)', value: fmtNy(t.exitTime) },
    { label: 'Süre', value: t.entryTime !== null && t.exitTime !== null ? fmtDuration(t.exitTime - t.entryTime) : '—' },
    { label: 'Giriş', value: fmtPrice(t.entryPrice, dec) },
    { label: 'Çıkış', value: fmtPrice(t.exitPrice, dec) },
    { label: 'Stop (SL)', value: fmtPrice(t.stopPrice, dec) },
    { label: 'Hedef (TP)', value: fmtPrice(t.targetPrice, dec) },
    { label: 'Sonuç', value: t.exitReason ? EXIT_LABEL[t.exitReason] : t.status === 'cancelled' ? 'İptal' : '—' },
    { label: 'En iyi fiyat (MFE)', value: t.bestPrice !== null ? `${fmtPrice(t.bestPrice, dec)}${mfeR !== null ? ` (${fmtR(mfeR)})` : ''}` : '—' },
    { label: 'Risk', value: fmtMoney(t.riskAmount) },
    { label: 'Birim / fiyat', value: fmtNum(t.unitsPerPrice, 2) },
    { label: 'R', value: <span className={pnlColor(t.rMultiple)}>{fmtR(t.rMultiple)}</span> },
    { label: 'Getiri %', value: `%${fmtNum(tradeReturnPct(t, session), 2)}` },
    { label: 'Brüt K/Z', value: fmtSignedMoney(t.pnl + t.commission) },
    { label: 'Komisyon', value: fmtMoney(t.commission) },
    { label: 'Net K/Z', value: <span className={pnlColor(t.pnl)}>{fmtSignedMoney(t.pnl)}</span> },
  ];
}

type StatusView = 'closed' | 'cancelled';

export function TradesPage() {
  const st = useBacktestState();
  const [view, setView] = useState<StatusView>('closed');
  const [sessionId, setSessionId] = useState('');
  const [symbol, setSymbol] = useState('');
  const [side, setSide] = useState<'' | TradeSide>('');
  const [outcome, setOutcome] = useState<'' | Outcome>('');
  const [tag, setTag] = useState('');
  const [selected, setSelected] = useState<string | null>(null);

  const sessionMap = useMemo(() => new Map(st.sessions.map((s) => [s.id, s])), [st.sessions]);
  const symbols = useMemo(() => [...new Set(st.trades.map((t) => t.symbol))].sort(), [st.trades]);

  const rows = useMemo(
    () =>
      st.trades
        .filter((t) => (view === 'closed' ? t.status === 'closed' : t.status === 'cancelled'))
        .filter((t) => !sessionId || t.sessionId === sessionId)
        .filter((t) => !symbol || t.symbol === symbol)
        .filter((t) => !side || t.side === side)
        .filter((t) => !tag || t.tags.includes(tag))
        .filter((t) => !outcome || (t.status === 'closed' && outcomeOf(btToStat(t)) === outcome))
        .sort((a, b) => tradeTime(b) - tradeTime(a)),
    [st.trades, view, sessionId, symbol, side, tag, outcome]
  );

  const idx = selected ? rows.findIndex((t) => t.id === selected) : -1;
  const sel = idx >= 0 ? rows[idx] : null;

  const exportCsv = () => {
    downloadCsv(
      `backtest-islemler-${new Date().toISOString().slice(0, 10)}.csv`,
      ['Tarih (NY)', 'Seans', 'Sembol', 'Yön', 'Giriş', 'Çıkış', 'SL', 'TP', 'Sonuç', 'Getiri $', 'Getiri %', 'R', 'Komisyon', 'Etiketler', 'Notlar'],
      rows.map((t) => {
        const s = sessionMap.get(t.sessionId);
        return [
          fmtNy(tradeTime(t)),
          s?.name ?? '',
          t.symbol,
          t.side,
          t.entryPrice,
          t.exitPrice,
          t.stopPrice,
          t.targetPrice,
          t.exitReason ? EXIT_LABEL[t.exitReason] : t.status,
          t.pnl.toFixed(2),
          tradeReturnPct(t, s).toFixed(2),
          t.rMultiple.toFixed(2),
          t.commission.toFixed(2),
          t.tags.join('|'),
          t.notes,
        ];
      })
    );
  };

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Segmented
          value={view}
          onChange={setView}
          options={[
            { id: 'closed', label: 'Kapalı' },
            { id: 'cancelled', label: 'İptal' },
          ]}
        />
        <select className={selectCls} value={sessionId} onChange={(e) => setSessionId(e.target.value)}>
          <option value="">Tüm seanslar</option>
          {st.sessions.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <select className={selectCls} value={symbol} onChange={(e) => setSymbol(e.target.value)}>
          <option value="">Tüm semboller</option>
          {symbols.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <select className={selectCls} value={side} onChange={(e) => setSide(e.target.value as '' | TradeSide)}>
          <option value="">Her yön</option>
          <option value="long">Long</option>
          <option value="short">Short</option>
        </select>
        <select className={selectCls} value={outcome} onChange={(e) => setOutcome(e.target.value as '' | Outcome)}>
          <option value="">Her sonuç</option>
          <option value="win">Kazanç</option>
          <option value="loss">Kayıp</option>
          <option value="be">Başabaş</option>
        </select>
        <select className={selectCls} value={tag} onChange={(e) => setTag(e.target.value)}>
          <option value="">Tüm etiketler</option>
          {st.tags.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
        <span className="ml-auto text-[12px] text-[var(--tv-text-muted)]">{rows.length} işlem</span>
        <Btn onClick={exportCsv} disabled={!rows.length}>
          <Download className="h-4 w-4" />
          CSV indir
        </Btn>
      </div>
      <div className={`${cardCls} overflow-x-auto`}>
        {rows.length === 0 ? (
          <EmptyState>Yaptığınız işlemler burada görünecek</EmptyState>
        ) : (
          <table className="w-full">
            <thead className="border-b border-[var(--tv-border)]">
              <tr>
                <th className={thCls}>Tarih</th>
                <th className={thCls}>Seans</th>
                <th className={thCls}>Sembol</th>
                <th className={thCls}>Yön</th>
                <th className={`${thCls} text-right`}>Giriş</th>
                <th className={`${thCls} text-right`}>Çıkış</th>
                <th className={`${thCls} text-right`}>SL</th>
                <th className={`${thCls} text-right`}>TP</th>
                <th className={thCls}>Sonuç</th>
                <th className={`${thCls} text-right`}>Getiri $</th>
                <th className={`${thCls} text-right`}>Getiri %</th>
                <th className={`${thCls} text-right`}>R</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((t) => {
                const s = sessionMap.get(t.sessionId);
                const dec = decimalsOf(t.symbol);
                const pct = tradeReturnPct(t, s);
                return (
                  <tr
                    key={t.id}
                    onClick={() => setSelected(t.id)}
                    className={`cursor-pointer border-b border-[var(--tv-border)] last:border-0 hover:bg-[var(--tv-elevated)]/60 ${selected === t.id ? 'bg-[var(--tv-elevated)]' : ''}`}
                  >
                    <td className={`${tdCls} tabular-nums text-[var(--tv-text-muted)]`}>{fmtNy(tradeTime(t))}</td>
                    <td className={`${tdCls} max-w-[160px] truncate`}>{s?.name ?? '—'}</td>
                    <td className={`${tdCls} font-medium`}>{t.symbol}</td>
                    <td className={tdCls}>
                      <SidePill side={t.side} />
                    </td>
                    <td className={`${tdCls} text-right tabular-nums`}>{fmtPrice(t.entryPrice, dec)}</td>
                    <td className={`${tdCls} text-right tabular-nums`}>{fmtPrice(t.exitPrice, dec)}</td>
                    <td className={`${tdCls} text-right tabular-nums`}>{fmtPrice(t.stopPrice, dec)}</td>
                    <td className={`${tdCls} text-right tabular-nums`}>{fmtPrice(t.targetPrice, dec)}</td>
                    <td className={tdCls}>{t.exitReason ? EXIT_LABEL[t.exitReason] : view === 'cancelled' ? 'İptal' : '—'}</td>
                    <td className={`${tdCls} text-right tabular-nums ${pnlColor(t.pnl)}`}>{fmtSignedMoney(t.pnl)}</td>
                    <td className={`${tdCls} text-right tabular-nums ${pnlColor(pct)}`}>%{fmtNum(pct, 2)}</td>
                    <td className={`${tdCls} text-right tabular-nums ${pnlColor(t.rMultiple)}`}>{view === 'closed' ? fmtR(t.rMultiple) : '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
      {sel && (
        <JournalDrawer
          key={sel.id}
          title={`${sel.symbol} · ${sel.side === 'long' ? 'Long' : 'Short'}`}
          subtitle={`${sessionMap.get(sel.sessionId)?.name ?? ''} · ${fmtNy(tradeTime(sel))} (NY)`}
          details={btTradeDetails(sel, sessionMap.get(sel.sessionId))}
          notes={sel.notes}
          tags={sel.tags}
          allTags={st.tags}
          onSaveNotes={(notes) => updateTrade(sel.id, { notes })}
          onSetTags={(tags) => updateTrade(sel.id, { tags })}
          onPrev={idx > 0 ? () => setSelected(rows[idx - 1].id) : null}
          onNext={idx < rows.length - 1 ? () => setSelected(rows[idx + 1].id) : null}
          onClose={() => setSelected(null)}
        />
      )}
    </div>
  );
}
