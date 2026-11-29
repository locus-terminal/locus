// [BACKTEST | 2026-11-29] Saf istatistik yardımcıları: backtest ve live işlemleri ortak bir
// şekle (StatTrade) çevrilip aynı hesaplardan geçer. UI içermez.
import type { BtTrade, LiveTrade, TradeSide } from './types.ts';
import { dayKey, monthKey, nyParts, utcParts, type ZonedParts } from './format.ts';

/** İstatistiklerin kabul ettiği ortak işlem şekli. */
export interface StatTrade {
  id: string;
  symbol: string;
  side: TradeSide;
  /** Giriş anı, UTC sn. */
  entryTime: number;
  /** Çıkış anı, UTC sn. */
  exitTime: number;
  /** Net K/Z ($). */
  pnl: number;
  /** R çarpanı; bilinmiyorsa null. */
  r: number | null;
}

export interface EquityPoint {
  t: number;
  balance: number;
}

export interface Stats {
  netPnl: number;
  pnlPct: number;
  balance: number;
  total: number;
  wins: number;
  losses: number;
  breakeven: number;
  /** Kazanç oranı %, başabaş işlemler hariç: wins / (wins + losses). */
  winRate: number;
  avgWin: number;
  /** Negatif sayı. */
  avgLoss: number;
  bestWin: number;
  worstLoss: number;
  /** Brüt kâr / |brüt zarar|; zarar yoksa Infinity (hiç işlem yoksa 0). */
  profitFactor: number;
  /** İşlem başına ortalama R (R'si bilinen işlemler). */
  expectancyR: number;
  'expectancy$': number;
  /** Kazanan işlemlerin ortalama R'si. */
  avgR: number;
  maxR: number;
  maxConsecWins: number;
  maxConsecLosses: number;
  'maxDrawdown$': number;
  maxDrawdownPct: number;
  avgDurationSec: number;
  equityCurve: EquityPoint[];
}

export const BREAKEVEN_R = 0.1;

export type Outcome = 'win' | 'loss' | 'be';

export function outcomeOf(t: StatTrade): Outcome {
  if (t.r !== null) {
    if (Math.abs(t.r) < BREAKEVEN_R) return 'be';
    return t.r > 0 ? 'win' : 'loss';
  }
  if (Math.abs(t.pnl) < 0.005) return 'be';
  return t.pnl > 0 ? 'win' : 'loss';
}

// ---------------------------------------------------------------- dönüştürücüler
export function isClosedBt(t: BtTrade): boolean {
  return t.status === 'closed' && t.exitTime !== null;
}

export function btToStat(t: BtTrade): StatTrade {
  const exit = t.exitTime ?? t.entryTime ?? t.createdTime;
  return {
    id: t.id,
    symbol: t.symbol,
    side: t.side,
    entryTime: t.entryTime ?? t.createdTime,
    exitTime: exit,
    pnl: t.pnl,
    // Stopsuz işlemde R yok: sonuç K/Z işaretinden.
    r: t.stopPrice !== null && Number.isFinite(t.rMultiple) ? t.rMultiple : null,
  };
}

/** Live işlemde R yalnız SL biliniyorsa hesaplanır (fiyat temelli, komisyon hariç). */
export function liveR(t: LiveTrade): number | null {
  if (t.stopPrice === null || !Number.isFinite(t.stopPrice)) return null;
  const risk = Math.abs(t.openPrice - t.stopPrice);
  if (risk <= 0) return null;
  const dir = t.side === 'long' ? 1 : -1;
  return ((t.closePrice - t.openPrice) * dir) / risk;
}

export function liveToStat(t: LiveTrade): StatTrade {
  return {
    id: t.id,
    symbol: t.symbol,
    side: t.side,
    entryTime: t.openTime,
    exitTime: t.closeTime,
    pnl: t.profit,
    r: liveR(t),
  };
}

// ---------------------------------------------------------------- çekirdek
export function computeCoreStats(input: StatTrade[], startBalance: number): Stats {
  const trades = [...input].sort((a, b) => a.exitTime - b.exitTime);
  let wins = 0;
  let losses = 0;
  let breakeven = 0;
  let grossWin = 0;
  let grossLoss = 0;
  let bestWin = 0;
  let worstLoss = 0;
  let netPnl = 0;
  let rSum = 0;
  let rCount = 0;
  let winRSum = 0;
  let winRCount = 0;
  let maxR = 0;
  let consecW = 0;
  let consecL = 0;
  let maxConsecWins = 0;
  let maxConsecLosses = 0;
  let durSum = 0;
  let balance = startBalance;
  let peak = startBalance;
  let maxDd = 0;
  let maxDdPct = 0;
  const equityCurve: EquityPoint[] = [];
  if (trades.length) equityCurve.push({ t: trades[0].entryTime, balance: startBalance });

  for (const t of trades) {
    const o = outcomeOf(t);
    netPnl += t.pnl;
    if (t.pnl > 0) grossWin += t.pnl;
    else grossLoss += t.pnl;
    if (o === 'win') {
      wins++;
      bestWin = Math.max(bestWin, t.pnl);
      consecW++;
      consecL = 0;
      if (t.r !== null) {
        winRSum += t.r;
        winRCount++;
      }
    } else if (o === 'loss') {
      losses++;
      worstLoss = Math.min(worstLoss, t.pnl);
      consecL++;
      consecW = 0;
    } else {
      breakeven++;
    }
    maxConsecWins = Math.max(maxConsecWins, consecW);
    maxConsecLosses = Math.max(maxConsecLosses, consecL);
    if (t.r !== null) {
      rSum += t.r;
      rCount++;
      maxR = Math.max(maxR, t.r);
    }
    durSum += Math.max(0, t.exitTime - t.entryTime);
    balance += t.pnl;
    peak = Math.max(peak, balance);
    const dd = peak - balance;
    if (dd > maxDd) maxDd = dd;
    const ddPct = peak > 0 ? (dd / peak) * 100 : 0;
    if (ddPct > maxDdPct) maxDdPct = ddPct;
    equityCurve.push({ t: t.exitTime, balance });
  }

  const total = trades.length;
  const winTrades = trades.filter((t) => outcomeOf(t) === 'win');
  const lossTrades = trades.filter((t) => outcomeOf(t) === 'loss');
  const decided = wins + losses;
  return {
    netPnl,
    pnlPct: startBalance > 0 ? (netPnl / startBalance) * 100 : 0,
    balance,
    total,
    wins,
    losses,
    breakeven,
    winRate: decided > 0 ? (wins / decided) * 100 : 0,
    avgWin: winTrades.length ? winTrades.reduce((s, t) => s + t.pnl, 0) / winTrades.length : 0,
    avgLoss: lossTrades.length ? lossTrades.reduce((s, t) => s + t.pnl, 0) / lossTrades.length : 0,
    bestWin,
    worstLoss,
    profitFactor: grossLoss < 0 ? grossWin / Math.abs(grossLoss) : grossWin > 0 ? Infinity : 0,
    expectancyR: rCount ? rSum / rCount : 0,
    'expectancy$': total ? netPnl / total : 0,
    avgR: winRCount ? winRSum / winRCount : 0,
    maxR,
    maxConsecWins,
    maxConsecLosses,
    'maxDrawdown$': maxDd,
    maxDrawdownPct: maxDdPct,
    avgDurationSec: total ? durSum / total : 0,
    equityCurve,
  };
}

/** Backtest işlemleri için: yalnız kapanmış işlemleri sayar. */
export function computeStats(trades: BtTrade[], startBalance: number): Stats {
  return computeCoreStats(trades.filter(isClosedBt).map(btToStat), startBalance);
}

export function computeLiveStats(trades: LiveTrade[], startBalance: number): Stats {
  return computeCoreStats(trades.map(liveToStat), startBalance);
}

// ---------------------------------------------------------------- gruplamalar
export interface GroupRow {
  key: string;
  label: string;
  count: number;
  wins: number;
  losses: number;
  pnl: number;
  rSum: number;
  winRate: number;
}

type PartsFn = (sec: number) => ZonedParts;

function groupBy(trades: StatTrade[], keyOf: (t: StatTrade) => string, order: { key: string; label: string }[]): GroupRow[] {
  const rows = new Map<string, GroupRow>(order.map((o) => [o.key, { key: o.key, label: o.label, count: 0, wins: 0, losses: 0, pnl: 0, rSum: 0, winRate: 0 }]));
  for (const t of trades) {
    const k = keyOf(t);
    let row = rows.get(k);
    if (!row) {
      row = { key: k, label: k, count: 0, wins: 0, losses: 0, pnl: 0, rSum: 0, winRate: 0 };
      rows.set(k, row);
    }
    row.count++;
    row.pnl += t.pnl;
    row.rSum += t.r ?? 0;
    const o = outcomeOf(t);
    if (o === 'win') row.wins++;
    else if (o === 'loss') row.losses++;
  }
  return [...rows.values()].map((r) => ({ ...r, winRate: r.wins + r.losses > 0 ? (r.wins / (r.wins + r.losses)) * 100 : 0 }));
}

export function bySide(trades: StatTrade[]): GroupRow[] {
  return groupBy(trades, (t) => t.side, [
    { key: 'long', label: 'Long' },
    { key: 'short', label: 'Short' },
  ]);
}

/** Seans (NY saatiyle, giriş anına göre): Asya 19-00, Londra 02-05, New York 07-11, diğer. */
export function marketSessionOf(hour: number): 'asia' | 'london' | 'ny' | 'other' {
  if (hour >= 19) return 'asia';
  if (hour >= 2 && hour < 5) return 'london';
  if (hour >= 7 && hour < 11) return 'ny';
  return 'other';
}

export function byMarketSession(trades: StatTrade[], parts: PartsFn = nyParts): GroupRow[] {
  return groupBy(trades, (t) => marketSessionOf(parts(t.entryTime).hour), [
    { key: 'asia', label: 'Asya (19-00)' },
    { key: 'london', label: 'Londra (02-05)' },
    { key: 'ny', label: 'New York (07-11)' },
    { key: 'other', label: 'Diğer' },
  ]);
}

const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
const WEEKDAY_SHORT = ['Paz', 'Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt'];

export function byWeekday(trades: StatTrade[], parts: PartsFn = nyParts): GroupRow[] {
  return groupBy(
    trades,
    (t) => String(parts(t.entryTime).weekday),
    WEEKDAY_ORDER.map((d) => ({ key: String(d), label: WEEKDAY_SHORT[d] }))
  );
}

export function byHour(trades: StatTrade[], parts: PartsFn = nyParts): GroupRow[] {
  return groupBy(
    trades,
    (t) => String(parts(t.entryTime).hour),
    Array.from({ length: 24 }, (_, h) => ({ key: String(h), label: String(h).padStart(2, '0') }))
  );
}

export function byMonth(trades: StatTrade[], parts: PartsFn = nyParts): GroupRow[] {
  const keys = [...new Set(trades.map((t) => monthKey(parts(t.exitTime))))].sort();
  return groupBy(trades, (t) => monthKey(parts(t.exitTime)), keys.map((k) => ({ key: k, label: k })));
}

export function bySymbol(trades: StatTrade[]): GroupRow[] {
  return groupBy(trades, (t) => t.symbol, []).sort((a, b) => b.count - a.count);
}

export interface DayCell {
  pnl: number;
  count: number;
}

/** Günlük K/Z haritası (çıkış gününe göre), anahtar YYYY-MM-DD. */
export function dailyPnl(trades: StatTrade[], parts: PartsFn = nyParts): Record<string, DayCell> {
  const out: Record<string, DayCell> = {};
  for (const t of trades) {
    const k = dayKey(parts(t.exitTime));
    const c = out[k] ?? { pnl: 0, count: 0 };
    c.pnl += t.pnl;
    c.count++;
    out[k] = c;
  }
  return out;
}

export { nyParts, utcParts };

// ---------------------------------------------------------------- R:R simülatörü
export interface RrRow {
  k: number;
  trades: number;
  winRate: number;
  totalR: number;
  profitFactor: number;
}

export const RR_LEVELS = [1, 1.5, 2, 3, 4, 5];

/**
 * TP k×R olsaydı ne olurdu? İşlem süresince ulaşılan en iyi fiyat (bestPrice) giriş→stop mesafesinin
 * en az k katı lehte gittiyse +k R, aksi halde -1 R sayılır (basitleştirme: hedefe ulaşmayan işlem stop olmuş kabul edilir).
 */
export function rrSimulation(trades: BtTrade[], levels: number[] = RR_LEVELS): RrRow[] {
  const usable = trades.filter(
    (t) => isClosedBt(t) && t.targetPrice !== null && t.bestPrice !== null && t.entryTime !== null && t.stopPrice !== null && Math.abs(t.entryPrice - t.stopPrice) > 0
  );
  return levels.map((k) => {
    let wins = 0;
    for (const t of usable) {
      const risk = Math.abs(t.entryPrice - (t.stopPrice ?? t.entryPrice));
      const best = t.bestPrice ?? t.entryPrice;
      const fav = t.side === 'long' ? best - t.entryPrice : t.entryPrice - best;
      if (fav / risk >= k - 1e-9) wins++;
    }
    const losses = usable.length - wins;
    return {
      k,
      trades: usable.length,
      winRate: usable.length ? (wins / usable.length) * 100 : 0,
      totalR: wins * k - losses,
      profitFactor: losses > 0 ? (wins * k) / losses : wins > 0 ? Infinity : 0,
    };
  });
}

// ---------------------------------------------------------------- Monte Carlo
export interface MonteCarloResult {
  runs: number;
  n: number;
  finalR: { p5: number; p50: number; p95: number };
  maxDdR: { p5: number; p50: number; p95: number };
}

function percentile(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.round((p / 100) * (sorted.length - 1))));
  return sorted[idx];
}

/**
 * R dizisinden rastgele örnekleme (yerine koyarak, bootstrap). Saf karıştırmada son toplam R hep
 * aynı kalacağından son R dağılımı için bootstrap kullanılır; drawdown da aynı örneklerden ölçülür.
 */
export function monteCarlo(rs: number[], runs = 500, random: () => number = Math.random): MonteCarloResult | null {
  const n = rs.length;
  if (n < 2) return null;
  const finals: number[] = [];
  const dds: number[] = [];
  for (let i = 0; i < runs; i++) {
    let eq = 0;
    let peak = 0;
    let dd = 0;
    for (let j = 0; j < n; j++) {
      eq += rs[Math.floor(random() * n)];
      peak = Math.max(peak, eq);
      dd = Math.max(dd, peak - eq);
    }
    finals.push(eq);
    dds.push(dd);
  }
  finals.sort((a, b) => a - b);
  dds.sort((a, b) => a - b);
  return {
    runs,
    n,
    finalR: { p5: percentile(finals, 5), p50: percentile(finals, 50), p95: percentile(finals, 95) },
    maxDdR: { p5: percentile(dds, 5), p50: percentile(dds, 50), p95: percentile(dds, 95) },
  };
}

// ---------------------------------------------------------------- oturum özeti
export interface SessionSummary {
  trades: number;
  winRate: number;
  pnl: number;
  balance: number;
  pnlPct: number;
}

export function sessionSummary(startBalance: number, sessionTrades: BtTrade[]): SessionSummary {
  const s = computeStats(sessionTrades, startBalance);
  return { trades: s.total, winRate: s.winRate, pnl: s.netPnl, balance: s.balance, pnlPct: s.pnlPct };
}

/** Oturum ilerlemesi 0..1; bitiş otomatikse null. */
export function sessionProgress(startTime: number, currentTime: number, endTime: number | null): number | null {
  if (endTime === null || endTime <= startTime) return null;
  return Math.max(0, Math.min(1, (currentTime - startTime) / (endTime - startTime)));
}
