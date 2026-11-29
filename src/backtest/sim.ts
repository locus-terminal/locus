// [BACKTEST | 2026-11-29] Emir simülatörü: replay her mum açtığında bekleyen emirleri doldurur,
// açık pozisyonlarda SL/TP'yi kontrol eder. Saf fonksiyonlar (React/grafik bilmez).
//
// Varsayımlar (ekranda da yazıyor):
// - Grafik fiyatı = BID. Long ASK'tan (bid + spread) girer, BID'den çıkar; short tersi.
// - Aynı mumda hem SL hem TP değerse SL sayılır (kötü senaryo; mum içi sıra bilinmiyor).
// - Fiyat seviyenin ötesinde açılırsa (gap) dolum açılış fiyatından olur.
// - $ hesabı riske göre: riskAmount = bakiye × risk%, birim = riskAmount / |giriş − stop|.
//   Böylece K/Z = R × risk$, kur çevrimi gerekmez (FX Replay'in % risk mantığı).
import type { CandleBar } from '../types/market.ts';
import type { BtSession, BtTrade, ExitReason, OrderType, TradeSide } from './types.ts';
import { SYMBOL_MAP } from '../constants/symbols.ts';
import type { SymbolId } from '../types/market.ts';

/**
 * [2026-11-29] Mesafe birimi: forex'te pip, diğerlerinde (endeks, vadeli, metal, kripto) 1.0 fiyat = 1 puan.
 * (NQ'nun pipSize'ı 0,25 olduğu için "50 pip" aslında 12,5 puandı; endeksçi puanla düşünür.)
 */
export function distUnit(symbol: SymbolId): { size: number; label: 'pip' | 'puan' } {
  const m = SYMBOL_MAP[symbol];
  // [2026-11-29] Metaller de pip ile (altın 0,1 · gümüş 0,01).
  return m && (m.assetClass === 'forex' || m.assetClass === 'metal')
    ? { size: m.pipSize, label: 'pip' }
    : { size: 1, label: 'puan' };
}

/** Stop butonları (birim cinsinden). Endekste geniş. */
export function stopPresets(symbol: SymbolId): number[] {
  const m = SYMBOL_MAP[symbol];
  if (!m || m.assetClass === 'forex') return [5, 10, 15, 20, 30, 50];
  if (m.assetClass === 'metal') return [10, 20, 30, 50, 100, 150];
  return [25, 50, 75, 100, 150, 200];
}

/** Bir işlemin `price` seviyesinde kapanırsa net K/Z'si ($, komisyon dahil). */
export function pnlAtPrice(t: BtTrade, price: number): number {
  const dir = t.side === 'long' ? 1 : -1;
  return (price - t.entryPrice) * dir * t.unitsPerPrice - t.commission;
}

export function spreadPrice(symbol: SymbolId, spreadPips: number): number {
  const pip = SYMBOL_MAP[symbol]?.pipSize ?? 0.0001;
  return Math.max(0, spreadPips) * pip;
}

export function closedBalance(session: BtSession, trades: readonly BtTrade[]): number {
  let b = session.balance;
  for (const t of trades) if (t.status === 'closed') b += t.pnl;
  return b;
}

export function openPnl(t: BtTrade, bid: number, spread: number): number {
  if (t.status !== 'open' || t.entryTime === null) return 0;
  const dir = t.side === 'long' ? 1 : -1;
  // Long BID'den kapanır, short ASK'tan.
  const exit = t.side === 'long' ? bid : bid + spread;
  return (exit - t.entryPrice) * dir * t.unitsPerPrice;
}

function finish(t: BtTrade, exitPrice: number, exitTime: number, reason: ExitReason): BtTrade {
  const dir = t.side === 'long' ? 1 : -1;
  const riskDist = t.stopPrice === null ? 0 : Math.abs(t.entryPrice - t.stopPrice);
  const gross = (exitPrice - t.entryPrice) * dir * t.unitsPerPrice;
  return {
    ...t,
    status: 'closed',
    exitPrice,
    exitTime,
    exitReason: reason,
    pnl: gross - t.commission,
    rMultiple: riskDist > 0 ? ((exitPrice - t.entryPrice) * dir) / riskDist : 0,
  };
}

export function closeTradeAt(t: BtTrade, bid: number, spread: number, time: number, reason: ExitReason = 'manual'): BtTrade {
  if (t.status === 'pending') return { ...t, status: 'cancelled', exitTime: time };
  if (t.status !== 'open') return t;
  const exit = t.side === 'long' ? bid : bid + spread;
  return finish(t, exit, time, reason);
}

/** Tek bir mum için bir işlemi ilerletir. bar.time = mumun açılış zamanı. */
export function stepTrade(t: BtTrade, bar: CandleBar, barEnd: number, spread: number): BtTrade {
  let cur = t;
  const askH = bar.high + spread;
  const askL = bar.low + spread;
  const askO = bar.open + spread;

  if (cur.status === 'pending') {
    let fill: number | null = null;
    const e = cur.entryPrice;
    if (cur.side === 'long') {
      if (cur.orderType === 'limit' && askL <= e) fill = Math.min(e, askO);
      if (cur.orderType === 'stop' && askH >= e) fill = Math.max(e, askO);
    } else {
      if (cur.orderType === 'limit' && bar.high >= e) fill = Math.max(e, bar.open);
      if (cur.orderType === 'stop' && bar.low <= e) fill = Math.min(e, bar.open);
    }
    if (fill === null) return cur;
    // Dolum fiyatı değişirse (gap) risk$ sabit kalsın diye birim yeniden hesaplanır.
    const dist = cur.stopPrice === null ? 0 : Math.abs(fill - cur.stopPrice);
    cur = {
      ...cur,
      status: 'open',
      entryPrice: fill,
      entryTime: bar.time,
      unitsPerPrice: dist > 0 && cur.riskAmount > 0 ? cur.riskAmount / dist : cur.unitsPerPrice,
      bestPrice: fill,
    };
  }

  if (cur.status !== 'open') return cur;

  if (cur.side === 'long') {
    const best = Math.max(cur.bestPrice ?? cur.entryPrice, bar.high);
    cur = { ...cur, bestPrice: best };
    const slHit = cur.stopPrice !== null && bar.low <= cur.stopPrice;
    const tpHit = cur.targetPrice !== null && bar.high >= cur.targetPrice;
    if (slHit && cur.stopPrice !== null) return finish(cur, Math.min(cur.stopPrice, bar.open), barEnd, 'sl');
    if (tpHit && cur.targetPrice !== null) return finish(cur, Math.max(cur.targetPrice, bar.open), barEnd, 'tp');
  } else {
    const best = Math.min(cur.bestPrice ?? cur.entryPrice, bar.low);
    cur = { ...cur, bestPrice: best };
    const slHit = cur.stopPrice !== null && askH >= cur.stopPrice;
    const tpHit = cur.targetPrice !== null && askL <= cur.targetPrice;
    if (slHit && cur.stopPrice !== null) return finish(cur, Math.max(cur.stopPrice, askO), barEnd, 'sl');
    if (tpHit && cur.targetPrice !== null) return finish(cur, Math.min(cur.targetPrice, askO), barEnd, 'tp');
  }
  return cur;
}

export interface OrderDraft {
  side: TradeSide;
  orderType: OrderType;
  /** limit/stop için tetik fiyatı (market'ta yok sayılır). */
  entryPrice: number;
  /** null = stopsuz (büyüklük ayrı verilir). */
  stopPrice: number | null;
  targetPrice: number | null;
  riskPct: number;
}

export type OrderCheck = { ok: true; entry: number } | { ok: false; error: string };

/** Emir geçerli mi? Market'ta giriş = anlık fiyat (long ASK, short BID). */
export function validateOrder(d: OrderDraft, bid: number, spread: number): OrderCheck {
  const ask = bid + spread;
  const entry = d.orderType === 'market' ? (d.side === 'long' ? ask : bid) : d.entryPrice;
  if (!Number.isFinite(entry) || entry <= 0) return { ok: false, error: 'Giriş fiyatı geçersiz' };
  if (d.stopPrice !== null) {
    if (!Number.isFinite(d.stopPrice) || d.stopPrice <= 0) return { ok: false, error: 'Stop fiyatı geçersiz' };
    if (d.side === 'long' && d.stopPrice >= entry) return { ok: false, error: 'Long için stop girişin altında olmalı' };
    if (d.side === 'short' && d.stopPrice <= entry) return { ok: false, error: 'Short için stop girişin üstünde olmalı' };
  }
  if (d.targetPrice !== null) {
    if (d.side === 'long' && d.targetPrice <= entry) return { ok: false, error: 'Long için hedef girişin üstünde olmalı' };
    if (d.side === 'short' && d.targetPrice >= entry) return { ok: false, error: 'Short için hedef girişin altında olmalı' };
  }
  if (d.orderType === 'limit') {
    if (d.side === 'long' && entry >= ask) return { ok: false, error: 'Buy limit anlık fiyatın altında olmalı' };
    if (d.side === 'short' && entry <= bid) return { ok: false, error: 'Sell limit anlık fiyatın üstünde olmalı' };
  }
  if (d.orderType === 'stop') {
    if (d.side === 'long' && entry <= ask) return { ok: false, error: 'Buy stop anlık fiyatın üstünde olmalı' };
    if (d.side === 'short' && entry >= bid) return { ok: false, error: 'Sell stop anlık fiyatın altında olmalı' };
  }
  if (d.stopPrice !== null && !(d.riskPct > 0 && d.riskPct <= 100)) return { ok: false, error: 'Risk % geçersiz' };
  return { ok: true, entry };
}

export interface PropStatus {
  state: 'active' | 'passed' | 'failed';
  reason: string | null;
  targetBalance: number;
  dailyFloor: number;
  totalFloor: number;
}

/** NY 17:00 = forex günü dönümü. Verilen anın ait olduğu işlem gününün başlangıcı (UTC sn). */
export function tradingDayStart(t: number): number {
  const ny = nyParts(t);
  // NY saatinde 17:00'dan önceyse gün dünkü 17:00'da başlamıştır.
  const secsSince17 = ((ny.hour - 17 + 24) % 24) * 3600 + ny.minute * 60 + ny.second;
  return t - secsSince17;
}

const nyFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  weekday: 'short',
});

export function nyParts(t: number): { year: number; month: number; day: number; hour: number; minute: number; second: number; weekday: string } {
  const parts = nyFmt.formatToParts(new Date(t * 1000));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '0';
  return {
    year: Number(get('year')),
    month: Number(get('month')),
    day: Number(get('day')),
    hour: Number(get('hour')) % 24,
    minute: Number(get('minute')),
    second: Number(get('second')),
    weekday: get('weekday'),
  };
}

export function evaluateProp(
  session: BtSession,
  trades: readonly BtTrade[],
  equity: number,
  dayStartEquity: number
): PropStatus {
  const p = session.prop;
  const init = session.balance;
  if (!p) return { state: 'active', reason: null, targetBalance: 0, dailyFloor: 0, totalFloor: 0 };
  const targetBalance = init * (1 + p.profitTargetPct / 100);
  const dailyFloor = dayStartEquity - init * (p.maxDailyLossPct / 100);
  const totalFloor = init * (1 - p.maxTotalLossPct / 100);
  if (equity <= totalFloor) return { state: 'failed', reason: 'Toplam kayıp sınırı aşıldı', targetBalance, dailyFloor, totalFloor };
  if (equity <= dailyFloor) return { state: 'failed', reason: 'Günlük kayıp sınırı aşıldı', targetBalance, dailyFloor, totalFloor };
  const anyOpen = trades.some((t) => t.status === 'open');
  if (!anyOpen && closedBalance(session, trades) >= targetBalance) {
    return { state: 'passed', reason: 'Kâr hedefine ulaşıldı', targetBalance, dailyFloor, totalFloor };
  }
  return { state: 'active', reason: null, targetBalance, dailyFloor, totalFloor };
}
