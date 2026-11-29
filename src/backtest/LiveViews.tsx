// [LIVE | 2026-11-29] Live ekranları (FX Replay düzeni): Takvim (haftalık toplam + sağda analiz),
// İşlemler (sayfalı tablo, sıralama, getiri $/%/R), Analiz (filtreler + K/Z grafiği + kırılımlar).
// Saatler: MT5'in verdiği broker sunucu saati (olduğu gibi gösterilir).
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowDownLeft, ArrowUpRight, ChevronDown, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Download, NotebookPen, RefreshCw, Trash2, X } from 'lucide-react';
import { deleteLiveTrades, updateLiveTrade, useBacktestState } from './store.ts';
import type { LiveAccount, LiveTrade } from './types.ts';
import { computeCoreStats, liveR, liveToStat, outcomeOf, type Outcome, type StatTrade } from './stats.ts';
import { dayKey, downloadCsv, fmtDuration, fmtMoney, fmtNum, fmtR, fmtSignedMoney, fmtUtc, MONTHS_TR, pnlColor, utcParts } from './format.ts';
import { AnalyticsPanels } from './AnalyticsPanels.tsx';
import { JournalDrawer, type DetailRow } from './JournalDrawer.tsx';
import { SOURCE_LABEL } from './LiveAccounts.tsx';
import { EquityCurve } from './charts.tsx';
import { ConfirmDialog, DateTimeField, SidePill, cardCls } from './ui.tsx';

// ---------------------------------------------------------------- ortak
export interface LiveRow {
  t: LiveTrade;
  acc: LiveAccount | undefined;
  /** İşlemden önceki bakiyeye göre getiri %. */
  pct: number;
  r: number | null;
}

/** Her işlem için hesap + getiri % (o işlemden önceki bakiyeye göre) + R. */
export function useLiveRows(trades: LiveTrade[], accounts: LiveAccount[]): LiveRow[] {
  return useMemo(() => {
    const accMap = new Map(accounts.map((a) => [a.id, a]));
    const bal = new Map<string, number>();
    const sorted = trades.slice().sort((a, b) => a.closeTime - b.closeTime);
    return sorted.map((t) => {
      const acc = accMap.get(t.accountId);
      const before = bal.get(t.accountId) ?? acc?.initialBalance ?? 0;
      bal.set(t.accountId, before + t.profit);
      return { t, acc, pct: before > 0 ? (t.profit / before) * 100 : 0, r: liveR(t) };
    });
  }, [trades, accounts]);
}

const px = (v: number | null) => {
  if (v === null || !Number.isFinite(v)) return '—';
  const s = String(v);
  const i = s.indexOf('.');
  return v.toFixed(i < 0 ? 2 : Math.min(6, Math.max(2, s.length - i - 1)));
};

function liveDetails(t: LiveTrade, acc: LiveAccount | undefined): DetailRow[] {
  const cur = acc?.currency ?? 'USD';
  const r = liveR(t);
  return [
    { label: 'Hesap', value: acc?.name ?? '—' },
    { label: 'Ticket', value: t.ticket },
    { label: 'Sembol', value: t.symbol },
    { label: 'Yön', value: <SidePill side={t.side} /> },
    { label: 'Hacim (lot)', value: fmtNum(t.volume, 2) },
    { label: 'Süre', value: fmtDuration(t.closeTime - t.openTime) },
    { label: 'Açılış (sunucu)', value: fmtUtc(t.openTime) },
    { label: 'Kapanış (sunucu)', value: fmtUtc(t.closeTime) },
    { label: 'Açılış fiyatı', value: px(t.openPrice) },
    { label: 'Kapanış fiyatı', value: px(t.closePrice) },
    { label: 'Stop (SL)', value: px(t.stopPrice) },
    { label: 'Hedef (TP)', value: px(t.targetPrice) },
    { label: 'R', value: r === null ? 'SL yok' : <span className={pnlColor(r)}>{fmtR(r)}</span> },
    { label: 'Komisyon', value: fmtMoney(t.commission, cur) },
    { label: 'Swap', value: fmtMoney(t.swap, cur) },
    { label: 'Net K/Z', value: <span className={pnlColor(t.profit)}>{fmtSignedMoney(t.profit, cur)}</span> },
  ];
}

function useOutside(ref: React.RefObject<HTMLElement | null>, onOut: () => void, active: boolean) {
  useEffect(() => {
    if (!active) return;
    const h = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onOut();
    };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [ref, onOut, active]);
}

/** Çoklu seçimli açılır filtre düğmesi (FX Replay'deki "Varlıklar ⌄" gibi). */
export function MultiFilter({
  label,
  options,
  value,
  onChange,
  single = false,
}: {
  label: string;
  options: { id: string; label: string }[];
  value: string[];
  onChange: (v: string[]) => void;
  single?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useOutside(ref, () => setOpen(false), open);
  const toggle = (id: string) => {
    if (single) {
      onChange(value[0] === id ? [] : [id]);
      setOpen(false);
      return;
    }
    onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);
  };
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className={`flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-[13px] ${
          value.length ? 'border-[var(--tv-accent)] text-[var(--tv-text)]' : 'border-[var(--tv-border)] text-[var(--tv-text)] hover:bg-[var(--tv-elevated)]'
        }`}
      >
        {label}
        {value.length > 0 && <span className="rounded-full bg-[var(--tv-elevated)] px-1.5 text-[11px]">{value.length}</span>}
        <ChevronDown className="h-3.5 w-3.5" />
      </button>
      {open && (
        <div className="absolute left-0 top-10 z-30 max-h-72 min-w-[200px] overflow-auto rounded-lg border border-[var(--tv-border)] bg-[var(--tv-panel)] p-1 shadow-xl">
          {options.length === 0 && <div className="px-2 py-1.5 text-[12px] text-[var(--tv-text-muted)]">Seçenek yok</div>}
          {options.map((o) => (
            <label key={o.id} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-[13px] hover:bg-[var(--tv-elevated)]">
              <input type={single ? 'radio' : 'checkbox'} checked={value.includes(o.id)} onChange={() => toggle(o.id)} />
              <span className="truncate">{o.label}</span>
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

function SourceBadge({ src }: { src: string }) {
  return <span className="rounded bg-[var(--tv-accent)]/15 px-2 py-0.5 text-[11px] font-semibold text-[var(--tv-accent)]">{src}</span>;
}

// ---------------------------------------------------------------- İşlemler
type SortKey = 'entry' | 'usd' | 'pct' | 'r';

export function LiveTradesView({ rows, multiAccount, onSync, syncing }: { rows: LiveRow[]; multiAccount: boolean; onSync: () => void; syncing: boolean }) {
  const st = useBacktestState();
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'entry', dir: -1 });
  const [page, setPage] = useState(0);
  const [size, setSize] = useState(10);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<string | null>(null);
  const [symbols, setSymbols] = useState<string[]>([]);
  const [sides, setSides] = useState<string[]>([]);
  const [outs, setOuts] = useState<string[]>([]);
  const [tags, setTags] = useState<string[]>([]);
  const [confirmDel, setConfirmDel] = useState(false);

  const filtered = useMemo(
    () =>
      rows.filter(
        (x) =>
          (!symbols.length || symbols.includes(x.t.symbol)) &&
          (!sides.length || sides.includes(x.t.side)) &&
          (!outs.length || outs.includes(outcomeOf(liveToStat(x.t)))) &&
          (!tags.length || tags.some((g) => x.t.tags.includes(g)))
      ),
    [rows, symbols, sides, outs, tags]
  );
  const sorted = useMemo(() => {
    const v = (x: LiveRow) => (sort.key === 'entry' ? x.t.openTime : sort.key === 'usd' ? x.t.profit : sort.key === 'pct' ? x.pct : (x.r ?? -1e9));
    return filtered.slice().sort((a, b) => (v(a) - v(b)) * sort.dir);
  }, [filtered, sort]);
  const pages = Math.max(1, Math.ceil(sorted.length / size));
  const pg = Math.min(page, pages - 1);
  const shown = sorted.slice(pg * size, pg * size + size);
  const idx = selected ? sorted.findIndex((x) => x.t.id === selected) : -1;
  const sel = idx >= 0 ? sorted[idx] : null;
  const symOpts = [...new Set(rows.map((x) => x.t.symbol))].sort().map((s) => ({ id: s, label: s }));
  const setSortKey = (key: SortKey) => setSort((s) => (s.key === key ? { key, dir: s.dir === 1 ? -1 : 1 } : { key, dir: -1 }));
  const allOnPage = shown.length > 0 && shown.every((x) => checked.has(x.t.id));

  const exportCsv = () =>
    downloadCsv(
      `live-islemler-${new Date().toISOString().slice(0, 10)}.csv`,
      ['Hesap', 'Ticket', 'Giriş (sunucu)', 'Çıkış (sunucu)', 'Varlık', 'Yön', 'Lot', 'Giriş', 'Çıkış', 'SL', 'TP', 'Komisyon', 'Swap', 'Getiri $', 'Getiri %', 'R', 'Etiketler', 'Notlar'],
      sorted.map((x) => [
        x.acc?.name ?? '',
        x.t.ticket,
        fmtUtc(x.t.openTime),
        fmtUtc(x.t.closeTime),
        x.t.symbol,
        x.t.side,
        x.t.volume,
        x.t.openPrice,
        x.t.closePrice,
        x.t.stopPrice,
        x.t.targetPrice,
        x.t.commission,
        x.t.swap,
        x.t.profit.toFixed(2),
        x.pct.toFixed(2),
        x.r === null ? '' : x.r.toFixed(2),
        x.t.tags.join('|'),
        x.t.notes,
      ])
    );

  const th = 'whitespace-nowrap px-3 py-3 text-left text-[13px] font-semibold';
  const SortTh = ({ k, children }: { k: SortKey; children: ReactNode }) => (
    <th className={th}>
      <button type="button" onClick={() => setSortKey(k)} className="inline-flex items-center gap-1 hover:text-[var(--tv-accent)]">
        {children}
        <span className="text-[10px] text-[var(--tv-text-muted)]">{sort.key === k ? (sort.dir === 1 ? '▲' : '▼') : '⇅'}</span>
      </button>
    </th>
  );

  return (
    <div className="flex min-h-full flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-[var(--tv-border)] px-4 py-3">
        {checked.size > 0 && (
          <button type="button" onClick={() => setConfirmDel(true)} className="flex h-9 items-center gap-1.5 rounded-full border border-[var(--tv-down)]/50 px-3 text-[13px] text-[var(--tv-down)]">
            <Trash2 className="h-4 w-4" /> {checked.size} işlemi sil
          </button>
        )}
        <div className="ml-auto flex items-center gap-2">
          <button type="button" onClick={exportCsv} disabled={!sorted.length} className="flex h-9 items-center gap-1.5 rounded-full border border-[var(--tv-border)] px-3.5 text-[13px] hover:bg-[var(--tv-elevated)] disabled:opacity-40">
            <Download className="h-4 w-4" /> Dışa aktar
          </button>
          <button type="button" onClick={onSync} disabled={syncing} title="MT5'ten eşitle" className="flex h-9 w-9 items-center justify-center rounded-full border border-[var(--tv-border)] hover:bg-[var(--tv-elevated)] disabled:opacity-40">
            <RefreshCw className={`h-4 w-4 ${syncing ? 'animate-spin' : ''}`} />
          </button>
          <span className="mx-1 h-6 w-px bg-[var(--tv-border)]" />
          <span className="text-[13px] text-[var(--tv-text-muted)]">Şuna göre filtrele</span>
          <MultiFilter label="Varlık" options={symOpts} value={symbols} onChange={(v) => (setSymbols(v), setPage(0))} />
          <MultiFilter label="Yön" options={[{ id: 'long', label: 'Long' }, { id: 'short', label: 'Short' }]} value={sides} onChange={(v) => (setSides(v), setPage(0))} />
          <MultiFilter
            label="Sonuç"
            options={[
              { id: 'win', label: 'Galibiyetler' },
              { id: 'loss', label: 'Zararlar' },
              { id: 'be', label: 'Başabaş' },
            ]}
            value={outs}
            onChange={(v) => (setOuts(v), setPage(0))}
          />
          <MultiFilter label="Etiketler" options={st.tags.map((t) => ({ id: t, label: t }))} value={tags} onChange={(v) => (setTags(v), setPage(0))} />
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-x-auto">
        <table className="w-full text-[13px]">
          <thead className="border-b border-[var(--tv-border)]">
            <tr>
              <th className="w-10 px-3 py-3">
                <input
                  type="checkbox"
                  checked={allOnPage}
                  onChange={() => {
                    const n = new Set(checked);
                    for (const x of shown) {
                      if (allOnPage) n.delete(x.t.id);
                      else n.add(x.t.id);
                    }
                    setChecked(n);
                  }}
                />
              </th>
              <th className={th}>Eylemler</th>
              {multiAccount && <th className={th}>Hesap</th>}
              <th className={th}>Tür</th>
              <th className={th}>Kaynak</th>
              <SortTh k="entry">Giriş tarihi</SortTh>
              <th className={th}>Varlık</th>
              <th className={th}>Yön</th>
              <th className={th}>Giriş türü</th>
              <SortTh k="usd">Getiri ($)</SortTh>
              <SortTh k="pct">Getiri (%)</SortTh>
              <SortTh k="r">Getiri (R)</SortTh>
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 && (
              <tr>
                <td colSpan={12} className="px-4 py-10 text-center text-[var(--tv-text-muted)]">
                  İşlem yok. İşlem hesapları sekmesinden MT5 ile eşitle ya da dosya yükle.
                </td>
              </tr>
            )}
            {shown.map((x) => {
              const src = x.t.source ?? x.acc?.source ?? 'manual';
              return (
                <tr key={x.t.id} className={`border-b border-[var(--tv-border)] hover:bg-[var(--tv-elevated)]/50 ${selected === x.t.id ? 'bg-[var(--tv-elevated)]' : ''}`}>
                  <td className="px-3 py-2.5">
                    <input
                      type="checkbox"
                      checked={checked.has(x.t.id)}
                      onChange={() => {
                        const n = new Set(checked);
                        if (n.has(x.t.id)) n.delete(x.t.id);
                        else n.add(x.t.id);
                        setChecked(n);
                      }}
                    />
                  </td>
                  <td className="px-3 py-2.5">
                    <button type="button" onClick={() => setSelected(x.t.id)} title="Günlük: not ve etiket" className="flex h-8 w-8 items-center justify-center rounded-full border border-[var(--tv-border)] hover:bg-[var(--tv-elevated)]">
                      <NotebookPen className="h-3.5 w-3.5" />
                    </button>
                  </td>
                  {multiAccount && <td className="max-w-[320px] truncate px-3 py-2.5">{x.acc?.name ?? '—'}</td>}
                  <td className="px-3 py-2.5">
                    <span className="rounded bg-sky-500/15 px-2 py-0.5 text-[11px] font-semibold text-sky-400">Kapatıldı</span>
                  </td>
                  <td className="px-3 py-2.5">
                    <SourceBadge src={src === 'mt5-sync' ? 'Sync' : SOURCE_LABEL[src]} />
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 tabular-nums">{fmtUtc(x.t.openTime)}</td>
                  <td className="px-3 py-2.5 font-medium">{x.t.symbol}</td>
                  <td className="px-3 py-2.5">
                    <span className={`rounded px-2 py-0.5 text-[11px] font-semibold ${x.t.side === 'long' ? 'bg-[var(--tv-up)]/15 text-[var(--tv-up)]' : 'bg-[var(--tv-down)]/15 text-[var(--tv-down)]'}`}>
                      {x.t.side === 'long' ? 'Satın Al' : 'Sat'}
                    </span>
                  </td>
                  <td className="px-3 py-2.5">
                    <span className="rounded bg-[var(--tv-elevated)] px-2 py-0.5 text-[11px] text-[var(--tv-text-muted)]">{x.t.orderType && x.t.orderType !== 'other' ? x.t.orderType : 'market'}</span>
                  </td>
                  <td className="px-3 py-2.5">
                    <span
                      className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[12px] font-semibold tabular-nums ${
                        x.t.profit >= 0 ? 'bg-[var(--tv-up)]/15 text-[var(--tv-up)]' : 'bg-[var(--tv-down)]/15 text-[var(--tv-down)]'
                      }`}
                    >
                      {x.t.profit >= 0 ? <ArrowUpRight className="h-3 w-3" /> : <ArrowDownLeft className="h-3 w-3" />}
                      {fmtNum(x.t.profit, 2)}
                    </span>
                  </td>
                  <td className={`px-3 py-2.5 tabular-nums ${pnlColor(x.pct)}`}>{fmtNum(x.pct, 2)}%</td>
                  <td className="px-3 py-2.5 tabular-nums">{x.r === null ? <span className="text-[var(--tv-text-muted)]">—</span> : fmtNum(x.r, 2)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {/* Sayfalama */}
      <div className="flex items-center justify-center gap-1 border-t border-[var(--tv-border)] py-3 text-[13px]">
        <PgBtn onClick={() => setPage(0)} disabled={pg === 0}>
          <ChevronsLeft className="h-4 w-4" />
        </PgBtn>
        <PgBtn onClick={() => setPage(pg - 1)} disabled={pg === 0}>
          <ChevronLeft className="h-4 w-4" />
        </PgBtn>
        {Array.from({ length: pages }, (_, i) => i)
          .filter((i) => Math.abs(i - pg) <= 2 || i === 0 || i === pages - 1)
          .map((i) => (
            <button
              key={i}
              type="button"
              onClick={() => setPage(i)}
              className={`h-9 min-w-9 rounded-full px-2 ${i === pg ? 'bg-[var(--tv-elevated)] font-semibold' : 'text-[var(--tv-text-muted)] hover:text-[var(--tv-text)]'}`}
            >
              {i + 1}
            </button>
          ))}
        <PgBtn onClick={() => setPage(pg + 1)} disabled={pg >= pages - 1}>
          <ChevronRight className="h-4 w-4" />
        </PgBtn>
        <PgBtn onClick={() => setPage(pages - 1)} disabled={pg >= pages - 1}>
          <ChevronsRight className="h-4 w-4" />
        </PgBtn>
        <select
          value={size}
          onChange={(e) => (setSize(Number(e.target.value)), setPage(0))}
          className="ml-2 h-9 rounded-lg border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2"
        >
          {[10, 25, 50, 100].map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
        <span className="ml-3 text-[12px] text-[var(--tv-text-muted)]">{sorted.length} işlem · saatler sunucu saati</span>
      </div>
      {sel && (
        <JournalDrawer
          key={sel.t.id}
          title={`${sel.t.symbol} · ${sel.t.side === 'long' ? 'Long' : 'Short'}`}
          subtitle={`${sel.acc?.name ?? ''} · #${sel.t.ticket} · ${fmtUtc(sel.t.closeTime)} (sunucu)`}
          details={liveDetails(sel.t, sel.acc)}
          notes={sel.t.notes}
          tags={sel.t.tags}
          allTags={st.tags}
          onSaveNotes={(notes) => updateLiveTrade(sel.t.id, { notes })}
          onSetTags={(tg) => updateLiveTrade(sel.t.id, { tags: tg })}
          onPrev={idx > 0 ? () => setSelected(sorted[idx - 1].t.id) : null}
          onNext={idx < sorted.length - 1 ? () => setSelected(sorted[idx + 1].t.id) : null}
          onClose={() => setSelected(null)}
        />
      )}
      {confirmDel && (
        <ConfirmDialog
          title="İşlemleri sil"
          message={`${checked.size} işlem silinecek. (MT5 ile eşitlenen işlemler bir sonraki eşitlemede geri gelir.)`}
          onConfirm={() => {
            deleteLiveTrades([...checked]);
            setChecked(new Set());
          }}
          onClose={() => setConfirmDel(false)}
        />
      )}
    </div>
  );
}

function PgBtn({ onClick, disabled, children }: { onClick: () => void; disabled: boolean; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} className="flex h-9 w-9 items-center justify-center rounded-full text-[var(--tv-text-muted)] hover:text-[var(--tv-text)] disabled:opacity-30">
      {children}
    </button>
  );
}

// ---------------------------------------------------------------- Takvim
const WD = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];

export function LiveCalendarView({ rows, startBalance, currency }: { rows: LiveRow[]; startBalance: number; currency: string }) {
  const lastT = rows.length ? rows[rows.length - 1].t.closeTime : Math.floor(Date.now() / 1000);
  const lp = utcParts(lastT);
  const [ym, setYm] = useState({ y: lp.year, m: lp.month });
  const [mode, setMode] = useState<'$' | '%'>('$');
  const [panel, setPanel] = useState(true);

  const days = useMemo(() => {
    const m = new Map<string, { pnl: number; n: number }>();
    for (const x of rows) {
      const k = dayKey(utcParts(x.t.closeTime));
      const c = m.get(k) ?? { pnl: 0, n: 0 };
      c.pnl += x.t.profit;
      c.n += 1;
      m.set(k, c);
    }
    return m;
  }, [rows]);

  const stats = useMemo(() => computeCoreStats(rows.map((x) => liveToStat(x.t)), startBalance), [rows, startBalance]);

  // 6 haftalık ızgara, pazartesi başlar
  const first = new Date(Date.UTC(ym.y, ym.m - 1, 1));
  const lead = (first.getUTCDay() + 6) % 7;
  const start = Date.UTC(ym.y, ym.m - 1, 1 - lead);
  const weeks = Array.from({ length: 6 }, (_, w) =>
    Array.from({ length: 7 }, (_, d) => {
      const dt = new Date(start + (w * 7 + d) * 86400000);
      const key = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
      return { key, day: dt.getUTCDate(), inMonth: dt.getUTCMonth() === ym.m - 1, cell: days.get(key) };
    })
  );
  const fmtVal = (v: number) => (mode === '$' ? fmtSignedMoney(v, currency).replace('+', '') : `${fmtNum(startBalance > 0 ? (v / startBalance) * 100 : 0, 2)}%`);
  const shift = (k: number) => {
    const d = new Date(Date.UTC(ym.y, ym.m - 1 + k, 1));
    setYm({ y: d.getUTCFullYear(), m: d.getUTCMonth() + 1 });
  };

  return (
    <div className="flex min-h-full">
      <div className="min-w-0 flex-1 p-4">
        <div className="mb-3 flex items-center gap-3">
          <button type="button" onClick={() => shift(-1)} className="rounded p-1 hover:bg-[var(--tv-elevated)]">
            <ChevronLeft className="h-5 w-5" />
          </button>
          <span className="w-28 text-center text-[20px] font-medium">{MONTHS_TR[ym.m - 1]}</span>
          <button type="button" onClick={() => shift(1)} className="rounded p-1 hover:bg-[var(--tv-elevated)]">
            <ChevronRight className="h-5 w-5" />
          </button>
          <button type="button" onClick={() => shift(-12)} className="ml-3 rounded p-1 hover:bg-[var(--tv-elevated)]">
            <ChevronLeft className="h-4 w-4" />
          </button>
          <span className="text-[20px] font-medium">{ym.y}</span>
          <button type="button" onClick={() => shift(12)} className="rounded p-1 hover:bg-[var(--tv-elevated)]">
            <ChevronRight className="h-4 w-4" />
          </button>
          <div className="ml-auto flex items-center gap-1 rounded-lg bg-[var(--tv-elevated)] p-0.5 text-[13px]">
            {(['$', '%'] as const).map((m) => (
              <button key={m} type="button" onClick={() => setMode(m)} className={`h-8 w-9 rounded-md ${mode === m ? 'bg-[var(--tv-bg)] font-semibold' : 'text-[var(--tv-text-muted)]'}`}>
                {m}
              </button>
            ))}
          </div>
          {!panel && (
            <button type="button" onClick={() => setPanel(true)} className="rounded-full border border-[var(--tv-border)] px-3 py-1.5 text-[13px]">
              Analiz
            </button>
          )}
        </div>
        <div className="grid grid-cols-8 gap-1.5">
          {[...WD, 'Total'].map((h) => (
            <div key={h} className={`py-2 text-center text-[13px] ${h === 'Total' ? 'font-semibold' : 'text-[var(--tv-text-muted)]'}`}>
              {h}
            </div>
          ))}
          {weeks.map((wk, wi) => {
            const tot = wk.reduce((a, c) => ({ pnl: a.pnl + (c.inMonth ? (c.cell?.pnl ?? 0) : 0), n: a.n + (c.inMonth ? (c.cell?.n ?? 0) : 0) }), { pnl: 0, n: 0 });
            return [
              ...wk.map((c) => {
                const has = c.cell && c.inMonth;
                const tone = !has ? '' : c.cell!.pnl > 0 ? 'border-[var(--tv-up)]/60 bg-[var(--tv-up)]/10' : c.cell!.pnl < 0 ? 'border-[var(--tv-down)]/60 bg-[var(--tv-down)]/10' : 'border-[var(--tv-border)]';
                return (
                  <div
                    key={c.key}
                    className={`flex h-[96px] flex-col justify-between rounded-md border p-2 ${has ? tone : 'border-transparent bg-[var(--tv-elevated)]/40'} ${c.inMonth ? '' : 'opacity-40'}`}
                  >
                    <div className="flex items-start justify-between text-[12px]">
                      <span className="text-[var(--tv-text-muted)]">{has && c.cell!.n ? `${c.cell!.n} işlem` : ''}</span>
                      <span className="text-[var(--tv-text-muted)]">{c.day}</span>
                    </div>
                    <div className={`text-[14px] font-semibold tabular-nums ${has ? pnlColor(c.cell!.pnl) : ''}`}>{has && c.cell!.n ? fmtVal(c.cell!.pnl) : ''}</div>
                  </div>
                );
              }),
              <div
                key={`w${wi}`}
                className={`flex h-[96px] flex-col justify-between rounded-md border p-2 ${tot.pnl > 0 ? 'border-[var(--tv-up)]/60 bg-[var(--tv-up)]/15' : tot.pnl < 0 ? 'border-[var(--tv-down)]/60 bg-[var(--tv-down)]/15' : 'border-[var(--tv-border)]'}`}
              >
                <div className="flex justify-between text-[12px]">
                  <span className="text-[var(--tv-text-muted)]">{tot.n} işlem</span>
                  <span className="font-semibold">h{wi + 1}</span>
                </div>
                <div className={`text-[14px] font-semibold tabular-nums ${pnlColor(tot.pnl)}`}>{fmtVal(tot.pnl)}</div>
              </div>,
            ];
          })}
        </div>
        <div className="mt-2 text-[11px] text-[var(--tv-text-muted)]">Günler işlemin kapanış gününe göre (broker sunucu saati).</div>
      </div>

      {panel && (
        <aside className="w-[300px] shrink-0 space-y-4 border-l border-[var(--tv-border)] p-4">
          <div className="flex items-center justify-between">
            <span className="text-[16px] font-semibold">Analiz</span>
            <button type="button" onClick={() => setPanel(false)} className="rounded p-1 text-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)]" title="Gizle">
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className={`${cardCls} p-3`}>
            <div className="flex justify-between text-[12px] text-[var(--tv-text-muted)]">
              <span>Toplam bakiye</span>
              <span>Toplam işlem</span>
            </div>
            <div className="flex justify-between text-[18px] font-semibold tabular-nums">
              <span>{fmtMoney(stats.balance, currency)}</span>
              <span>{stats.total}</span>
            </div>
            <EquityCurve points={stats.equityCurve} height={64} currency={currency} />
          </div>
          <div className={`${cardCls} p-3`}>
            <div className="flex items-center justify-between">
              <span className={`text-[18px] font-semibold tabular-nums ${pnlColor(stats['expectancy$'])}`}>{fmtMoney(stats['expectancy$'], currency)}</span>
              <span className="text-[12px] text-[var(--tv-text-muted)]">İşlem başına beklenti</span>
            </div>
            <WinLossBar avgWin={stats.avgWin} avgLoss={stats.avgLoss} />
            <div className="mt-1 flex justify-between text-[13px] tabular-nums">
              <span className="text-[var(--tv-up)]">{fmtMoney(stats.avgWin, currency)}</span>
              <span className="text-[var(--tv-down)]">-{fmtMoney(Math.abs(stats.avgLoss), currency)}</span>
            </div>
          </div>
          <div className={`${cardCls} flex items-center justify-between p-3`}>
            <div>
              <div className="text-[12px] text-[var(--tv-text-muted)]">Kazanç oranı</div>
              <div className="text-[18px] font-semibold tabular-nums">%{fmtNum(stats.winRate, 2)}</div>
              <div className="mt-2 flex gap-2 text-[10px]">
                <span className="text-[var(--tv-up)]">● Kazanç {stats.wins}</span>
                <span className="text-[var(--tv-down)]">● Zarar {stats.losses}</span>
                <span className="text-amber-400">● BE {stats.breakeven}</span>
              </div>
            </div>
            <Donut wins={stats.wins} losses={stats.losses} be={stats.breakeven} />
          </div>
        </aside>
      )}
    </div>
  );
}

function WinLossBar({ avgWin, avgLoss }: { avgWin: number; avgLoss: number }) {
  const w = Math.abs(avgWin);
  const l = Math.abs(avgLoss);
  const tot = w + l || 1;
  return (
    <div className="mt-3 flex h-3 gap-1">
      <div className="rounded-full bg-[var(--tv-up)]" style={{ width: `${(w / tot) * 100}%` }} />
      <div className="rounded-full bg-[var(--tv-down)]" style={{ width: `${(l / tot) * 100}%` }} />
    </div>
  );
}

function Donut({ wins, losses, be }: { wins: number; losses: number; be: number }) {
  const tot = wins + losses + be;
  const R = 30;
  const C = 2 * Math.PI * R;
  const segs = [
    { v: wins, c: 'var(--tv-up)' },
    { v: losses, c: 'var(--tv-down)' },
    { v: be, c: '#f59e0b' },
  ];
  let off = 0;
  return (
    <svg width={80} height={80} viewBox="0 0 80 80">
      <circle cx={40} cy={40} r={R} fill="none" stroke="var(--tv-elevated)" strokeWidth={8} />
      {tot > 0 &&
        segs.map((s, i) => {
          const len = (s.v / tot) * C;
          const el = (
            <circle key={i} cx={40} cy={40} r={R} fill="none" stroke={s.c} strokeWidth={8} strokeDasharray={`${len} ${C - len}`} strokeDashoffset={-off} transform="rotate(-90 40 40)" />
          );
          off += len;
          return el;
        })}
    </svg>
  );
}

// ---------------------------------------------------------------- Analiz
function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [w, setW] = useState(800);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    setW(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

/** Zaman içinde kümülatif K/Z (noktalı alan grafiği). */
function PnlArea({ points, currency }: { points: { t: number; v: number }[]; currency: string }) {
  const [ref, W] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const H = 280;
  const padL = 56;
  const padB = 26;
  if (points.length < 2) return <div className="py-16 text-center text-[13px] text-[var(--tv-text-muted)]">Grafik için en az iki işlem gerekli</div>;
  const vals = points.map((p) => p.v);
  let lo = Math.min(0, ...vals);
  let hi = Math.max(0, ...vals);
  if (hi - lo < 1e-9) hi += 1;
  const step = niceStep((hi - lo) / 6);
  lo = Math.floor(lo / step) * step;
  hi = Math.ceil(hi / step) * step;
  const t0 = points[0].t;
  const t1 = points[points.length - 1].t;
  const plotW = Math.max(10, W - padL - 10);
  const x = (t: number) => padL + ((t - t0) / Math.max(1, t1 - t0)) * plotW;
  const y = (v: number) => 8 + (1 - (v - lo) / (hi - lo)) * (H - padB - 8);
  const line = points.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ');
  const area = `${line} L${x(t1)},${y(lo)} L${x(t0)},${y(lo)} Z`;
  const ticks: number[] = [];
  for (let v = lo; v <= hi + 1e-9; v += step) ticks.push(v);
  const xt = Array.from({ length: 6 }, (_, i) => t0 + ((t1 - t0) * i) / 5);
  const hp = hover !== null ? points[hover] : null;
  return (
    <div ref={ref} className="relative w-full" style={{ height: H }}>
      <svg
        width={W}
        height={H}
        onMouseLeave={() => setHover(null)}
        onMouseMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const mx = e.clientX - r.left;
          let best = 0;
          let bd = Infinity;
          points.forEach((p, i) => {
            const d = Math.abs(x(p.t) - mx);
            if (d < bd) {
              bd = d;
              best = i;
            }
          });
          setHover(best);
        }}
      >
        <defs>
          <linearGradient id="pnlFill" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="var(--tv-accent)" stopOpacity={0.45} />
            <stop offset="100%" stopColor="var(--tv-accent)" stopOpacity={0.05} />
          </linearGradient>
        </defs>
        {ticks.map((v) => (
          <g key={v}>
            <line x1={padL} x2={W - 10} y1={y(v)} y2={y(v)} stroke="var(--tv-border)" strokeDasharray="5 5" />
            <text x={padL - 6} y={y(v) + 4} textAnchor="end" fontSize={11} fill="var(--tv-text-muted)">
              {fmtNum(v, 1)}
            </text>
          </g>
        ))}
        {xt.map((t, i) => {
          const p = utcParts(t);
          return (
            <text key={i} x={x(t)} y={H - 6} textAnchor="middle" fontSize={11} fill="var(--tv-text-muted)">
              {p.day} {MONTHS_TR[p.month - 1].slice(0, 3)}
            </text>
          );
        })}
        <path d={area} fill="url(#pnlFill)" />
        <path d={line} fill="none" stroke="var(--tv-accent)" strokeWidth={2} />
        {points.map((p, i) => (
          <circle key={i} cx={x(p.t)} cy={y(p.v)} r={hover === i ? 4.5 : 2.5} fill="#fff" stroke="var(--tv-accent)" strokeWidth={1} />
        ))}
      </svg>
      {hp && (
        <div className="pointer-events-none absolute right-3 top-1 rounded bg-[var(--tv-elevated)] px-2 py-1 text-[12px]">
          {fmtUtc(hp.t)} · <span className={pnlColor(hp.v)}>{fmtSignedMoney(hp.v, currency)}</span>
        </div>
      )}
    </div>
  );
}

function niceStep(raw: number): number {
  const p = Math.pow(10, Math.floor(Math.log10(Math.max(raw, 1e-9))));
  const f = raw / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p;
}

const WEEKDAY_OPTS = ['Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi', 'Pazar'].map((l, i) => ({ id: String((i + 1) % 7), label: l }));

export function LiveAnalysisView({ rows, accounts, currency }: { rows: LiveRow[]; accounts: LiveAccount[]; currency: string }) {
  const st = useBacktestState();
  const [assets, setAssets] = useState<string[]>([]);
  const [sides, setSides] = useState<string[]>([]);
  const [outs, setOuts] = useState<string[]>([]);
  const [tags, setTags] = useState<string[]>([]);
  const [accs, setAccs] = useState<string[]>([]);
  const [wds, setWds] = useState<string[]>([]);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [gran, setGran] = useState<'all' | 'day'>('all');

  const fromSec = from ? Math.floor(Date.UTC(+from.slice(0, 4), +from.slice(5, 7) - 1, +from.slice(8, 10), +from.slice(11, 13), +from.slice(14, 16)) / 1000) : null;
  const toSec = to ? Math.floor(Date.UTC(+to.slice(0, 4), +to.slice(5, 7) - 1, +to.slice(8, 10), +to.slice(11, 13), +to.slice(14, 16)) / 1000) : null;

  const filtered = useMemo(
    () =>
      rows.filter((x) => {
        const s = liveToStat(x.t);
        return (
          (!assets.length || assets.includes(x.t.symbol)) &&
          (!sides.length || sides.includes(x.t.side)) &&
          (!outs.length || outs.includes(outcomeOf(s))) &&
          (!tags.length || tags.some((g) => x.t.tags.includes(g))) &&
          (!accs.length || accs.includes(x.t.accountId)) &&
          (!wds.length || wds.includes(String(new Date(x.t.openTime * 1000).getUTCDay()))) &&
          (fromSec === null || x.t.closeTime >= fromSec) &&
          (toSec === null || x.t.closeTime <= toSec)
        );
      }),
    [rows, assets, sides, outs, tags, accs, wds, fromSec, toSec]
  );
  const usedAccs = accs.length ? accounts.filter((a) => accs.includes(a.id)) : accounts;
  const startBal = usedAccs.reduce((s, a) => s + a.initialBalance, 0);
  const statTrades: StatTrade[] = useMemo(() => filtered.map((x) => liveToStat(x.t)), [filtered]);
  const stats = useMemo(() => computeCoreStats(statTrades, startBal), [statTrades, startBal]);
  const points = useMemo(() => {
    let cum = 0;
    const out: { t: number; v: number }[] = [];
    if (gran === 'all') {
      for (const x of filtered) {
        cum += x.t.profit;
        out.push({ t: x.t.closeTime, v: cum });
      }
    } else {
      const m = new Map<string, { t: number; v: number }>();
      for (const x of filtered) {
        cum += x.t.profit;
        const k = dayKey(utcParts(x.t.closeTime));
        m.set(k, { t: x.t.closeTime, v: cum });
      }
      out.push(...m.values());
    }
    if (out.length) out.unshift({ t: out[0].t - 1, v: 0 });
    return out;
  }, [filtered, gran]);

  const chips: { label: string; clear: () => void }[] = [
    ...assets.map((a) => ({ label: a, clear: () => setAssets(assets.filter((x) => x !== a)) })),
    ...sides.map((a) => ({ label: a === 'long' ? 'Long' : 'Short', clear: () => setSides(sides.filter((x) => x !== a)) })),
    ...outs.map((a) => ({ label: a === 'win' ? 'Galibiyetler' : a === 'loss' ? 'Zararlar' : 'Başabaş', clear: () => setOuts(outs.filter((x) => x !== a)) })),
    ...tags.map((a) => ({ label: `#${a}`, clear: () => setTags(tags.filter((x) => x !== a)) })),
    ...accs.map((a) => ({ label: accounts.find((x) => x.id === a)?.name ?? a, clear: () => setAccs(accs.filter((x) => x !== a)) })),
    ...wds.map((a) => ({ label: WEEKDAY_OPTS.find((w) => w.id === a)?.label ?? a, clear: () => setWds(wds.filter((x) => x !== a)) })),
    ...(from ? [{ label: `≥ ${from.replace('T', ' ')}`, clear: () => setFrom('') }] : []),
    ...(to ? [{ label: `≤ ${to.replace('T', ' ')}`, clear: () => setTo('') }] : []),
  ];
  const clearAll = () => {
    setAssets([]);
    setSides([]);
    setOuts([]);
    setTags([]);
    setAccs([]);
    setWds([]);
    setFrom('');
    setTo('');
  };

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 border-b border-[var(--tv-border)] px-4 py-3">
        <MultiFilter label="Varlıklar" options={[...new Set(rows.map((x) => x.t.symbol))].sort().map((s) => ({ id: s, label: s }))} value={assets} onChange={setAssets} />
        <MultiFilter label="Yön" options={[{ id: 'long', label: 'Long' }, { id: 'short', label: 'Short' }]} value={sides} onChange={setSides} />
        <MultiFilter
          label="Sonuç"
          options={[
            { id: 'win', label: 'Galibiyetler' },
            { id: 'loss', label: 'Zararlar' },
            { id: 'be', label: 'Başabaş' },
          ]}
          value={outs}
          onChange={setOuts}
        />
        <MultiFilter label="Etiketler" options={st.tags.map((t) => ({ id: t, label: t }))} value={tags} onChange={setTags} />
        <MultiFilter label="Hesaplar" options={accounts.map((a) => ({ id: a.id, label: a.name }))} value={accs} onChange={setAccs} />
        <MultiFilter label="Gün" options={WEEKDAY_OPTS} value={wds} onChange={setWds} />
        <div className="flex items-center gap-1 text-[12px] text-[var(--tv-text-muted)]">
          <span>Tarih</span>
          <DateTimeField value={from} onChange={setFrom} placeholder="Başlangıç" compact />
          <span>–</span>
          <DateTimeField value={to} onChange={setTo} placeholder="Bitiş" compact />
        </div>
      </div>
      {chips.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 px-4 py-2">
          {chips.map((c, i) => (
            <span key={i} className="flex items-center gap-1 rounded-full bg-[var(--tv-elevated)] px-3 py-1 text-[12px]">
              {c.label}
              <button type="button" onClick={c.clear} className="text-[var(--tv-text-muted)] hover:text-[var(--tv-text)]">
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
          <button type="button" onClick={clearAll} className="ml-auto flex items-center gap-1 text-[12px] font-semibold">
            <Trash2 className="h-3.5 w-3.5" /> Filtreleri temizle
          </button>
        </div>
      )}
      <div className="mx-auto max-w-[1100px] space-y-6 p-4">
        <div className={`${cardCls} p-5`}>
          <div className="flex items-start justify-between">
            <div>
              <div className="text-[20px] font-semibold">Kâr ve zarar</div>
              <div className="text-[12px] text-[var(--tv-text-muted)]">Zaman içinde</div>
            </div>
            <div className="flex overflow-hidden rounded-md border border-[var(--tv-border)] text-[13px]">
              {(
                [
                  ['all', 'Tümü'],
                  ['day', 'Gün'],
                ] as const
              ).map(([k, l]) => (
                <button key={k} type="button" onClick={() => setGran(k)} className={`px-3 py-1.5 ${gran === k ? 'bg-[var(--tv-elevated)] font-semibold' : 'text-[var(--tv-text-muted)]'}`}>
                  {l}
                </button>
              ))}
            </div>
          </div>
          <div className="my-4 grid grid-cols-2 gap-4 md:grid-cols-5">
            <Kpi label="Toplam PnL" value={fmtMoney(stats.netPnl, currency)} sub={`${fmtNum(stats.pnlPct, 2)}%`} tone={stats.netPnl} />
            <Kpi label="Hesap bakiyesi" value={fmtMoney(stats.balance, currency)} />
            <Kpi label="Kazanç oranı" value={`%${fmtNum(stats.winRate, 1)}`} />
            <Kpi label="Toplam işlem sayısı" value={`${stats.total}`} sub={`${stats.wins}/${stats.losses}`} />
            <Kpi label="Başabaş işlemler" value={`${stats.breakeven}`} />
          </div>
          <PnlArea points={points} currency={currency} />
        </div>
        {statTrades.length > 0 ? (
          <AnalyticsPanels trades={statTrades} stats={stats} parts={utcParts} currency={currency} showR={statTrades.some((t) => t.r !== null)} timeNote="Sunucu saati" hideEquity />
        ) : (
          <div className="py-10 text-center text-[13px] text-[var(--tv-text-muted)]">Filtreye uyan işlem yok.</div>
        )}
      </div>
    </div>
  );
}

function Kpi({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: number }) {
  return (
    <div>
      <div className="text-[12px] text-[var(--tv-text-muted)]">{label}</div>
      <div className="flex items-baseline gap-1.5">
        <span className="text-[20px] font-semibold tabular-nums">{value}</span>
        {sub && <span className={`text-[11px] ${tone !== undefined ? pnlColor(tone) : 'text-[var(--tv-text-muted)]'}`}>{sub}</span>}
      </div>
    </div>
  );
}

export type { Outcome };
