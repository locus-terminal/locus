// [BACKTEST | 2026-11-29] Bağımlılıksız basit grafikler: dikey/yatay çubuk, equity eğrisi, K/Z takvimi.
import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { fmtMoney, fmtNum, MONTHS_TR, pnlColor } from './format.ts';
import type { DayCell, EquityPoint } from './stats.ts';

export interface BarDatum {
  label: string;
  value: number;
  /** Çubuğun üstünde/yanında gösterilecek metin; yoksa value. */
  display?: string;
  title?: string;
}

/** Dikey çubuk grafik. signed=true ise negatif değerler kırmızı ve sıfır çizgisinin altında. */
export function BarChart({ data, height = 140, signed = false, color = 'var(--tv-accent)' }: { data: BarDatum[]; height?: number; signed?: boolean; color?: string }) {
  const max = Math.max(1e-9, ...data.map((d) => Math.abs(d.value)));
  const hasNeg = signed && data.some((d) => d.value < 0);
  const hasPos = !signed || data.some((d) => d.value > 0);
  const posH = hasNeg && hasPos ? height / 2 : hasNeg ? 0 : height;
  const negH = hasNeg ? height - posH : 0;
  return (
    <div className="w-full">
      <div className="flex w-full items-stretch gap-1" style={{ height }}>
        {data.map((d, i) => {
          const frac = Math.abs(d.value) / max;
          const neg = d.value < 0 && signed;
          const fill = signed ? (d.value >= 0 ? 'var(--tv-up)' : 'var(--tv-down)') : color;
          return (
            <div key={i} className="group relative flex min-w-0 flex-1 flex-col" title={d.title ?? `${d.label}: ${d.display ?? fmtNum(d.value)}`}>
              <div className="flex flex-col justify-end" style={{ height: posH }}>
                {!neg && d.value !== 0 && (
                  <div className="mx-auto w-full max-w-[36px] rounded-t-sm opacity-90 group-hover:opacity-100" style={{ height: Math.max(2, frac * posH), background: fill }} />
                )}
              </div>
              {hasNeg && (
                <div className="flex flex-col justify-start border-t border-[var(--tv-border)]" style={{ height: negH }}>
                  {neg && <div className="mx-auto w-full max-w-[36px] rounded-b-sm opacity-90 group-hover:opacity-100" style={{ height: Math.max(2, frac * negH), background: fill }} />}
                </div>
              )}
            </div>
          );
        })}
      </div>
      <div className="mt-1 flex w-full gap-1 border-t border-[var(--tv-border)] pt-1">
        {data.map((d, i) => (
          <div key={i} className="min-w-0 flex-1 truncate text-center text-[10px] text-[var(--tv-text-muted)]">
            {d.label}
          </div>
        ))}
      </div>
    </div>
  );
}

/** Yatay çubuklar (ör. sembole göre işlem sayısı). */
export function HBarChart({ data, color = 'var(--tv-accent)', signed = false }: { data: BarDatum[]; color?: string; signed?: boolean }) {
  const max = Math.max(1e-9, ...data.map((d) => Math.abs(d.value)));
  return (
    <div className="space-y-1.5">
      {data.map((d, i) => (
        <div key={i} className="flex items-center gap-2 text-[12px]" title={d.title}>
          <div className="w-20 shrink-0 truncate text-[var(--tv-text-muted)]">{d.label}</div>
          <div className="h-4 min-w-0 flex-1 rounded-sm bg-[var(--tv-elevated)]">
            <div
              className="h-full rounded-sm"
              style={{
                width: `${Math.max(2, (Math.abs(d.value) / max) * 100)}%`,
                background: signed ? (d.value >= 0 ? 'var(--tv-up)' : 'var(--tv-down)') : color,
              }}
            />
          </div>
          <div className="w-20 shrink-0 text-right tabular-nums">{d.display ?? fmtNum(d.value, 0)}</div>
        </div>
      ))}
    </div>
  );
}

/** Bakiye eğrisi (SVG, genişliğe uyar). */
export function EquityCurve({ points, height = 220, currency = 'USD' }: { points: EquityPoint[]; height?: number; currency?: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 1000;
  const H = height;
  const geom = useMemo(() => {
    if (points.length < 2) return null;
    const vals = points.map((p) => p.balance);
    let lo = Math.min(...vals);
    let hi = Math.max(...vals);
    if (hi - lo < 1e-9) {
      hi += 1;
      lo -= 1;
    }
    const pad = (hi - lo) * 0.08;
    lo -= pad;
    hi += pad;
    const x = (i: number) => (i / (points.length - 1)) * W;
    const y = (v: number) => H - ((v - lo) / (hi - lo)) * H;
    const line = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.balance).toFixed(1)}`).join(' ');
    const area = `${line} L${W},${H} L0,${H} Z`;
    return { line, area, x, y, lo, hi, base: y(points[0].balance) };
  }, [points, H]);

  if (!geom) {
    return <div className="flex items-center justify-center text-[13px] text-[var(--tv-text-muted)]" style={{ height }}>Eğri için en az bir kapanmış işlem gerekli</div>;
  }
  const last = points[points.length - 1].balance;
  const up = last >= points[0].balance;
  const stroke = up ? 'var(--tv-up)' : 'var(--tv-down)';
  const hp = hover !== null ? points[hover] : null;
  return (
    <div className="relative w-full" style={{ height }}>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        className="h-full w-full"
        onMouseLeave={() => setHover(null)}
        onMouseMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const f = (e.clientX - r.left) / r.width;
          setHover(Math.max(0, Math.min(points.length - 1, Math.round(f * (points.length - 1)))));
        }}
      >
        <path d={geom.area} fill={stroke} opacity={0.08} />
        <line x1={0} x2={W} y1={geom.base} y2={geom.base} stroke="var(--tv-border)" strokeDasharray="6 6" vectorEffect="non-scaling-stroke" />
        <path d={geom.line} fill="none" stroke={stroke} strokeWidth={2} vectorEffect="non-scaling-stroke" />
        {hover !== null && <line x1={geom.x(hover)} x2={geom.x(hover)} y1={0} y2={H} stroke="var(--tv-text-muted)" strokeWidth={1} vectorEffect="non-scaling-stroke" />}
      </svg>
      <div className="pointer-events-none absolute left-2 top-1 text-[11px] text-[var(--tv-text-muted)]">{fmtMoney(geom.hi, currency)}</div>
      <div className="pointer-events-none absolute bottom-1 left-2 text-[11px] text-[var(--tv-text-muted)]">{fmtMoney(geom.lo, currency)}</div>
      {hp && hover !== null && (
        <div className="pointer-events-none absolute right-2 top-1 rounded bg-[var(--tv-elevated)] px-2 py-1 text-[11px]">
          #{hover} · {fmtMoney(hp.balance, currency)}
        </div>
      )}
    </div>
  );
}

const WD_HEAD = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];

/** Aylık K/Z takvimi. days anahtarı YYYY-MM-DD. */
export function PnlCalendar({ days, currency = 'USD' }: { days: Record<string, DayCell>; currency?: string }) {
  const latest = useMemo(() => {
    const keys = Object.keys(days).sort();
    const k = keys[keys.length - 1];
    if (k) return { y: Number(k.slice(0, 4)), m: Number(k.slice(5, 7)) };
    const d = new Date();
    return { y: d.getFullYear(), m: d.getMonth() + 1 };
  }, [days]);
  const [ym, setYm] = useState<{ y: number; m: number } | null>(null);
  const cur = ym ?? latest;
  const shift = (n: number) => {
    let m = cur.m + n;
    let y = cur.y;
    if (m < 1) {
      m = 12;
      y--;
    } else if (m > 12) {
      m = 1;
      y++;
    }
    setYm({ y, m });
  };
  const daysInMonth = new Date(Date.UTC(cur.y, cur.m, 0)).getUTCDate();
  const firstWd = (new Date(Date.UTC(cur.y, cur.m - 1, 1)).getUTCDay() + 6) % 7; // 0 = Pzt
  const cells: (number | null)[] = [...Array<null>(firstWd).fill(null), ...Array.from({ length: daysInMonth }, (_, i) => i + 1)];
  while (cells.length % 7) cells.push(null);
  const key = (d: number) => `${cur.y}-${String(cur.m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  let monthPnl = 0;
  let monthCount = 0;
  for (let d = 1; d <= daysInMonth; d++) {
    const c = days[key(d)];
    if (c) {
      monthPnl += c.pnl;
      monthCount += c.count;
    }
  }
  const maxAbs = Math.max(1e-9, ...Object.values(days).map((c) => Math.abs(c.pnl)));
  return (
    <div>
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-1">
          <button type="button" title="Önceki ay" onClick={() => shift(-1)} className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)]">
            <ChevronLeft className="h-4 w-4" />
          </button>
          <div className="min-w-[120px] text-center text-[13px] font-semibold">
            {MONTHS_TR[cur.m - 1]} {cur.y}
          </div>
          <button type="button" title="Sonraki ay" onClick={() => shift(1)} className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)]">
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
        <div className="text-[12px] text-[var(--tv-text-muted)]">
          {monthCount} işlem · <span className={pnlColor(monthPnl)}>{fmtMoney(monthPnl, currency)}</span>
        </div>
      </div>
      <div className="grid grid-cols-7 gap-1">
        {WD_HEAD.map((w) => (
          <div key={w} className="pb-1 text-center text-[11px] text-[var(--tv-text-muted)]">
            {w}
          </div>
        ))}
        {cells.map((d, i) => {
          if (d === null) return <div key={i} />;
          const c = days[key(d)];
          const alpha = c ? 0.15 + 0.55 * Math.min(1, Math.abs(c.pnl) / maxAbs) : 0;
          const bg = c ? (c.pnl >= 0 ? `rgba(8,153,129,${alpha})` : `rgba(242,54,69,${alpha})`) : undefined;
          return (
            <div
              key={i}
              className="flex min-h-[58px] flex-col rounded-md border border-[var(--tv-border)] p-1.5"
              style={{ background: bg }}
              title={c ? `${c.count} işlem · ${fmtMoney(c.pnl, currency)}` : undefined}
            >
              <div className="text-[11px] text-[var(--tv-text-muted)]">{d}</div>
              {c && (
                <div className="mt-auto">
                  <div className={`truncate text-[11px] font-semibold tabular-nums ${pnlColor(c.pnl)}`}>{fmtMoney(c.pnl, currency)}</div>
                  <div className="text-[10px] text-[var(--tv-text-muted)]">{c.count} işlem</div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
