// [BACKTEST | 2026-11-29] Analytics panelleri (backtest ve live ortak): equity, metrikler, kırılımlar, takvim.
import { useMemo } from 'react';
import { byHour, byMarketSession, byMonth, bySide, byWeekday, dailyPnl, type GroupRow, type StatTrade, type Stats } from './stats.ts';
import type { ZonedParts } from './format.ts';
import { fmtDuration, fmtMoney, fmtNum, fmtPct, fmtR, fmtSignedMoney, MONTHS_TR, pnlColor } from './format.ts';
import { BarChart, EquityCurve, PnlCalendar } from './charts.tsx';
import { Card, MetricCard, cardCls, tdCls, thCls } from './ui.tsx';

export function MetricGrid({ stats: s, currency = 'USD', showR = true }: { stats: Stats; currency?: string; showR?: boolean }) {
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
      <MetricCard label="Net K/Z" value={fmtSignedMoney(s.netPnl, currency)} valueClass={pnlColor(s.netPnl)} sub={`%${fmtNum(s.pnlPct, 2)}`} />
      <MetricCard label="Bakiye" value={fmtMoney(s.balance, currency)} sub={`${s.total} işlem`} />
      <MetricCard label="Kazanç oranı" value={s.total ? fmtPct(s.winRate, 1) : '—'} sub={`${s.wins}K · ${s.losses}Z · ${s.breakeven} BE`} />
      <MetricCard label="Profit factor" value={s.total ? fmtNum(s.profitFactor, 2) : '—'} />
      <MetricCard
        label="Beklenen değer"
        value={fmtSignedMoney(s['expectancy$'], currency)}
        valueClass={pnlColor(s['expectancy$'])}
        sub={showR ? `${fmtR(s.expectancyR)} / işlem` : 'işlem başına'}
      />
      <MetricCard label="Max drawdown" value={fmtMoney(s['maxDrawdown$'], currency)} valueClass="text-[var(--tv-down)]" sub={`%${fmtNum(s.maxDrawdownPct, 2)}`} />
      <MetricCard label="Ort. kazanç" value={fmtMoney(s.avgWin, currency)} valueClass="text-[var(--tv-up)]" />
      <MetricCard label="Ort. kayıp" value={fmtMoney(s.avgLoss, currency)} valueClass="text-[var(--tv-down)]" />
      <MetricCard label="En iyi işlem" value={fmtMoney(s.bestWin, currency)} valueClass="text-[var(--tv-up)]" />
      <MetricCard label="En kötü işlem" value={fmtMoney(s.worstLoss, currency)} valueClass="text-[var(--tv-down)]" />
      {showR && <MetricCard label="Ort. kazanan R" value={fmtR(s.avgR)} sub={`En yüksek ${fmtR(s.maxR)}`} />}
      <MetricCard label="Ard arda" value={`${s.maxConsecWins}K / ${s.maxConsecLosses}Z`} sub="en uzun seri" />
      <MetricCard label="Ort. süre" value={fmtDuration(s.avgDurationSec)} />
    </div>
  );
}

export function GroupTable({ rows, currency = 'USD', showR = true, labelHead = '' }: { rows: GroupRow[]; currency?: string; showR?: boolean; labelHead?: string }) {
  return (
    <table className="w-full">
      <thead className="border-b border-[var(--tv-border)]">
        <tr>
          <th className={thCls}>{labelHead}</th>
          <th className={`${thCls} text-right`}>İşlem</th>
          <th className={`${thCls} text-right`}>Kazanç oranı</th>
          <th className={`${thCls} text-right`}>K/Z</th>
          {showR && <th className={`${thCls} text-right`}>R</th>}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key} className="border-b border-[var(--tv-border)] last:border-0">
            <td className={`${tdCls} font-medium`}>{r.label}</td>
            <td className={`${tdCls} text-right tabular-nums`}>{r.count}</td>
            <td className={`${tdCls} text-right tabular-nums`}>{r.count ? fmtPct(r.winRate, 1) : '—'}</td>
            <td className={`${tdCls} text-right tabular-nums ${pnlColor(r.pnl)}`}>{fmtSignedMoney(r.pnl, currency)}</td>
            {showR && <td className={`${tdCls} text-right tabular-nums ${pnlColor(r.rSum)}`}>{fmtR(r.rSum)}</td>}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function monthLabel(key: string): string {
  const m = Number(key.slice(5, 7));
  return `${MONTHS_TR[m - 1] ?? key} ${key.slice(0, 4)}`;
}

/** Tüm kırılım panelleri. parts: saat dilimi ayrıştırıcı (backtest NY, live sunucu/UTC). */
export function AnalyticsPanels({
  trades,
  stats,
  parts,
  currency = 'USD',
  showR = true,
  timeNote,
  hideEquity = false,
}: {
  trades: StatTrade[];
  stats: Stats;
  parts: (sec: number) => ZonedParts;
  currency?: string;
  showR?: boolean;
  timeNote: string;
  /** Live Analiz üstte kendi K/Z grafiğini gösterdiği için bakiye eğrisini gizler. */
  hideEquity?: boolean;
}) {
  const side = useMemo(() => bySide(trades), [trades]);
  const mkt = useMemo(() => byMarketSession(trades, parts), [trades, parts]);
  const wd = useMemo(() => byWeekday(trades, parts), [trades, parts]);
  const hr = useMemo(() => byHour(trades, parts), [trades, parts]);
  const mon = useMemo(() => byMonth(trades, parts), [trades, parts]);
  const days = useMemo(() => dailyPnl(trades, parts), [trades, parts]);
  return (
    <div className="space-y-4">
      {!hideEquity && (
        <Card title="Bakiye eğrisi">
          <EquityCurve points={stats.equityCurve} currency={currency} />
        </Card>
      )}
      <MetricGrid stats={stats} currency={currency} showR={showR} />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card title="Yöne göre performans">
          <GroupTable rows={side} currency={currency} showR={showR} labelHead="Yön" />
        </Card>
        <Card title="Seansa göre performans" right={<span className="text-[11px] text-[var(--tv-text-muted)]">{timeNote}, giriş saati</span>}>
          <GroupTable rows={mkt} currency={currency} showR={showR} labelHead="Seans" />
        </Card>
        <Card title="Haftanın gününe göre K/Z">
          <BarChart signed height={140} data={wd.map((r) => ({ label: r.label, value: r.pnl, title: `${r.label}: ${fmtMoney(r.pnl, currency)} · ${r.count} işlem` }))} />
        </Card>
        <Card title="Saate göre K/Z" right={<span className="text-[11px] text-[var(--tv-text-muted)]">{timeNote}</span>}>
          <BarChart signed height={140} data={hr.map((r) => ({ label: Number(r.key) % 3 === 0 ? r.label : '', value: r.pnl, title: `${r.label}:00 · ${fmtMoney(r.pnl, currency)} · ${r.count} işlem` }))} />
        </Card>
      </div>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card title="Performans takvimi">
          <PnlCalendar days={days} currency={currency} />
        </Card>
        <Card title="Aylara göre">
          {mon.length ? (
            <div className={`${cardCls} max-h-[420px] overflow-auto border-0`}>
              <GroupTable rows={mon.map((r) => ({ ...r, label: monthLabel(r.key) }))} currency={currency} showR={showR} labelHead="Ay" />
            </div>
          ) : (
            <div className="py-6 text-center text-[13px] text-[var(--tv-text-muted)]">Veri yok</div>
          )}
        </Card>
      </div>
    </div>
  );
}
