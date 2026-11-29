// [BACKTEST | 2026-11-29] Testing > Analytics: filtreler + ortak paneller + R:R simülatörü + Monte Carlo.
import { useMemo, useState } from 'react';
import { Download, RefreshCw } from 'lucide-react';
import { useBacktestState } from './store.ts';
import type { SessionKind, TradeSide } from './types.ts';
import { btToStat, computeStats, isClosedBt, monteCarlo, rrSimulation, type MonteCarloResult } from './stats.ts';
import { downloadCsv, fmtNum, fmtNy, fmtPct, fmtR, nyParts, pnlColor } from './format.ts';
import { AnalyticsPanels } from './AnalyticsPanels.tsx';
import { Btn, Card, EmptyState, cardCls, selectCls, tdCls, thCls } from './ui.tsx';

export function AnalyticsPage({ sessionId, onSessionChange }: { sessionId: string; onSessionChange: (id: string) => void }) {
  const st = useBacktestState();
  const [symbol, setSymbol] = useState('');
  const [side, setSide] = useState<'' | TradeSide>('');
  const [tag, setTag] = useState('');
  const [kind, setKind] = useState<'' | SessionKind>('');
  const [mcSeed, setMcSeed] = useState(0);

  const sessions = useMemo(
    () => st.sessions.filter((s) => (!sessionId || s.id === sessionId) && (!kind || s.kind === kind)),
    [st.sessions, sessionId, kind]
  );
  const sessionIds = useMemo(() => new Set(sessions.map((s) => s.id)), [sessions]);
  const sessionName = useMemo(() => new Map(st.sessions.map((s) => [s.id, s.name])), [st.sessions]);
  const symbols = useMemo(() => [...new Set(st.trades.map((t) => t.symbol))].sort(), [st.trades]);

  const trades = useMemo(
    () =>
      st.trades.filter(
        (t) => isClosedBt(t) && sessionIds.has(t.sessionId) && (!symbol || t.symbol === symbol) && (!side || t.side === side) && (!tag || t.tags.includes(tag))
      ),
    [st.trades, sessionIds, symbol, side, tag]
  );
  // Birden çok oturum seçiliyse başlangıç bakiyesi = bakiyelerin toplamı (birleşik portföy).
  const startBalance = useMemo(() => sessions.reduce((a, s) => a + s.balance, 0), [sessions]);
  const stats = useMemo(() => computeStats(trades, startBalance), [trades, startBalance]);
  const statTrades = useMemo(() => trades.map(btToStat), [trades]);
  const rr = useMemo(() => rrSimulation(trades), [trades]);
  const mc = useMemo<MonteCarloResult | null>(() => {
    void mcSeed;
    return monteCarlo(trades.map((t) => t.rMultiple).filter(Number.isFinite));
  }, [trades, mcSeed]);

  const exportCsv = () => {
    downloadCsv(
      `backtest-analytics-${new Date().toISOString().slice(0, 10)}.csv`,
      ['Giriş (NY)', 'Çıkış (NY)', 'Seans', 'Sembol', 'Yön', 'Giriş', 'Çıkış', 'SL', 'TP', 'K/Z $', 'R', 'Etiketler'],
      [...trades]
        .sort((a, b) => (a.exitTime ?? 0) - (b.exitTime ?? 0))
        .map((t) => [
          fmtNy(t.entryTime),
          fmtNy(t.exitTime),
          sessionName.get(t.sessionId) ?? '',
          t.symbol,
          t.side,
          t.entryPrice,
          t.exitPrice,
          t.stopPrice,
          t.targetPrice,
          t.pnl.toFixed(2),
          t.rMultiple.toFixed(2),
          t.tags.join('|'),
        ])
    );
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <select className={selectCls} value={sessionId} onChange={(e) => onSessionChange(e.target.value)}>
          <option value="">Tüm seanslar</option>
          {st.sessions.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <select className={selectCls} value={kind} onChange={(e) => setKind(e.target.value as '' | SessionKind)}>
          <option value="">Tür: hepsi</option>
          <option value="backtest">Backtest</option>
          <option value="prop">Prop</option>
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
        <select className={selectCls} value={tag} onChange={(e) => setTag(e.target.value)}>
          <option value="">Tüm etiketler</option>
          {st.tags.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
        <span className="ml-auto text-[12px] text-[var(--tv-text-muted)]">{trades.length} kapanmış işlem</span>
        <Btn onClick={exportCsv} disabled={!trades.length}>
          <Download className="h-4 w-4" />
          CSV indir
        </Btn>
      </div>

      {trades.length === 0 ? (
        <div className={cardCls}>
          <EmptyState>Seçili filtrelerle kapanmış işlem yok. Bir oturumda işlem yaptıkça analizler burada görünecek.</EmptyState>
        </div>
      ) : (
        <>
          <AnalyticsPanels trades={statTrades} stats={stats} parts={nyParts} timeNote="New York saati" />
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <Card title="R:R simülatörü">
              <p className="mb-2 text-[12px] text-[var(--tv-text-muted)]">
                TP k×R olsaydı: işlem süresince en iyi fiyat (MFE) k×R'ye ulaştıysa kazanç (+k R), ulaşmadıysa -1R sayılır. Yalnız TP'si ve MFE'si kayıtlı işlemler
                ({rr[0]?.trades ?? 0}). Not: TP'de kapanan işlemlerde MFE çıkışta durduğu için yüksek k değerleri olduğundan düşük görünebilir.
              </p>
              <table className="w-full">
                <thead className="border-b border-[var(--tv-border)]">
                  <tr>
                    <th className={thCls}>k (R)</th>
                    <th className={`${thCls} text-right`}>Kazanç oranı</th>
                    <th className={`${thCls} text-right`}>Toplam R</th>
                    <th className={`${thCls} text-right`}>Profit factor</th>
                  </tr>
                </thead>
                <tbody>
                  {rr.map((r) => (
                    <tr key={r.k} className="border-b border-[var(--tv-border)] last:border-0">
                      <td className={`${tdCls} font-medium`}>1:{fmtNum(r.k, r.k % 1 ? 1 : 0)}</td>
                      <td className={`${tdCls} text-right tabular-nums`}>{r.trades ? fmtPct(r.winRate, 1) : '—'}</td>
                      <td className={`${tdCls} text-right tabular-nums ${pnlColor(r.totalR)}`}>{r.trades ? fmtR(r.totalR) : '—'}</td>
                      <td className={`${tdCls} text-right tabular-nums`}>{r.trades ? fmtNum(r.profitFactor, 2) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
            <Card
              title="Monte Carlo"
              right={
                <Btn variant="ghost" onClick={() => setMcSeed((n) => n + 1)} title="Yeniden çalıştır">
                  <RefreshCw className="h-3.5 w-3.5" />
                </Btn>
              }
            >
              {mc ? (
                <>
                  <p className="mb-2 text-[12px] text-[var(--tv-text-muted)]">
                    R dizinden {mc.runs} rastgele örnekleme (yerine koyarak, {mc.n} işlem). Aynı stratejiyle başka bir sırayla/şansla ne olabilirdi?
                  </p>
                  <table className="w-full">
                    <thead className="border-b border-[var(--tv-border)]">
                      <tr>
                        <th className={thCls} />
                        <th className={`${thCls} text-right`}>%5</th>
                        <th className={`${thCls} text-right`}>%50</th>
                        <th className={`${thCls} text-right`}>%95</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr className="border-b border-[var(--tv-border)]">
                        <td className={`${tdCls} font-medium`}>Son R</td>
                        {[mc.finalR.p5, mc.finalR.p50, mc.finalR.p95].map((v, i) => (
                          <td key={i} className={`${tdCls} text-right tabular-nums ${pnlColor(v)}`}>
                            {fmtR(v)}
                          </td>
                        ))}
                      </tr>
                      <tr>
                        <td className={`${tdCls} font-medium`}>Max drawdown</td>
                        {[mc.maxDdR.p5, mc.maxDdR.p50, mc.maxDdR.p95].map((v, i) => (
                          <td key={i} className={`${tdCls} text-right tabular-nums text-[var(--tv-down)]`}>
                            {fmtNum(v, 2)}R
                          </td>
                        ))}
                      </tr>
                    </tbody>
                  </table>
                </>
              ) : (
                <EmptyState>Monte Carlo için en az 2 işlem gerekli</EmptyState>
              )}
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
