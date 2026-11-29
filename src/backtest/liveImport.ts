// [BACKTEST | 2026-11-29] Live işlem içe aktarma: MT5 "History" HTML raporu (Positions bölümü) ve genel CSV.
// MT5 saatleri broker sunucu saatidir; UTC kabul edilip öyle saklanır (UI'da "sunucu saati" yazılır).
import { newId } from './store.ts';
import type { LiveTrade, TradeSide } from './types.ts';

export interface ImportResult {
  trades: LiveTrade[];
  /** Okunamayan satır sayısı. */
  skipped: number;
  format: 'mt5-html' | 'csv';
}

// ---------------------------------------------------------------- yardımcılar
/** MT5 raporları çoğunlukla UTF-16LE kaydedilir; BOM/sıfır baytlarına bakarak çöz. */
export function decodeFile(buf: ArrayBuffer): string {
  const b = new Uint8Array(buf);
  if (b.length >= 2 && b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b.subarray(2));
  if (b.length >= 2 && b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b.subarray(2));
  if (b.length >= 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return new TextDecoder('utf-8').decode(b.subarray(3));
  // BOM yok: tek indekslerde çok sıfır varsa UTF-16LE.
  let zeros = 0;
  const n = Math.min(b.length, 2000);
  for (let i = 1; i < n; i += 2) if (b[i] === 0) zeros++;
  if (n > 10 && zeros > n / 4) return new TextDecoder('utf-16le').decode(b);
  return new TextDecoder('utf-8').decode(b);
}

/** "1 234.56", "1,234.56", "1.234,56", "-12,5" → sayı. Boşsa NaN. */
export function parseNum(raw: string, decimalComma = false): number {
  let s = raw.replace(/[\s ]/g, '').replace(/[^0-9.,\-+eE]/g, '');
  if (!s) return NaN;
  const hasDot = s.includes('.');
  const hasComma = s.includes(',');
  if (hasDot && hasComma) {
    // Son ayırıcı ondalıktır.
    if (s.lastIndexOf(',') > s.lastIndexOf('.')) s = s.replace(/\./g, '').replace(',', '.');
    else s = s.replace(/,/g, '');
  } else if (hasComma) {
    s = decimalComma || /,\d{1,2}$/.test(s) || !/,\d{3}($|,)/.test(s) ? s.replace(',', '.') : s.replace(/,/g, '');
  }
  return Number(s);
}

/** "2024.01.02 10:00:00", "2024-01-02 10:00", ISO, epoch sn/ms → UTC sn. */
export function parseTime(raw: string): number | null {
  const s = raw.trim();
  if (!s) return null;
  if (/^\d{9,13}$/.test(s)) {
    const n = Number(s);
    return n > 1e11 ? Math.floor(n / 1000) : n;
  }
  const m = s.match(/^(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (m) {
    const [, y, mo, d, h = '0', mi = '0', se = '0'] = m;
    return Math.floor(Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(se)) / 1000);
  }
  // dd.MM.yyyy HH:mm(:ss)
  const m2 = s.match(/^(\d{1,2})[.\-/](\d{1,2})[.\-/](\d{4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (m2) {
    const [, d, mo, y, h = '0', mi = '0', se = '0'] = m2;
    return Math.floor(Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(se)) / 1000);
  }
  const ms = Date.parse(s);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}

function parseSide(raw: string): TradeSide | null {
  const s = raw.trim().toLowerCase();
  if (/^(buy|long|al|alış)/.test(s)) return 'long';
  if (/^(sell|short|sat|satış)/.test(s)) return 'short';
  return null;
}

function optNum(raw: string | undefined, decimalComma = false): number | null {
  if (raw === undefined) return null;
  const n = parseNum(raw, decimalComma);
  return Number.isFinite(n) && n !== 0 ? n : null;
}

function makeTrade(accountId: string, p: Omit<LiveTrade, 'id' | 'accountId' | 'notes' | 'tags'>): LiveTrade {
  return { id: newId('lt'), accountId, notes: '', tags: [], ...p };
}

// ---------------------------------------------------------------- MT5 HTML
/** Satırı colspan'ları açarak hücre metinlerine çevirir; MT5'in gizli (class="hidden") hücreleri atlanır. */
function rowCells(tr: HTMLTableRowElement): string[] {
  const out: string[] = [];
  for (const cell of Array.from(tr.cells)) {
    if (cell.classList.contains('hidden')) continue;
    out.push((cell.textContent ?? '').trim());
    const span = Math.max(1, cell.colSpan || 1);
    for (let i = 1; i < span; i++) out.push('');
  }
  return out;
}

const SECTION_STOP = /^(orders|deals|open positions|working orders|summary|results|emirler|işlemler|sonuçlar)$/i;

export function parseMt5Html(html: string, accountId: string): ImportResult {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const rows = Array.from(doc.querySelectorAll('tr'));
  const trades: LiveTrade[] = [];
  let skipped = 0;
  let header: string[] | null = null;
  let inPositions = false;

  for (const tr of rows) {
    const cells = rowCells(tr);
    const nonEmpty = cells.filter(Boolean);
    const lower = nonEmpty.map((c) => c.toLowerCase());
    if (nonEmpty.length === 1) {
      const title = lower[0];
      if (title === 'positions' || title === 'pozisyonlar') {
        inPositions = true;
        header = null;
        continue;
      }
      if (inPositions && SECTION_STOP.test(title)) break;
      continue;
    }
    if (!header) {
      if (lower.includes('position') && lower.includes('symbol')) {
        header = cells.map((c) => c.toLowerCase());
        inPositions = true;
      }
      continue;
    }
    if (!inPositions) continue;
    // Başka bir tablo başlığı (Orders/Deals) geldiyse dur.
    if (lower.includes('symbol') && (lower.includes('order') || lower.includes('deal'))) break;

    const idxAll = (name: string) => header!.reduce<number[]>((acc, h, i) => (h === name ? [...acc, i] : acc), []);
    const times = idxAll('time');
    const prices = idxAll('price');
    const get = (i: number | undefined) => (i === undefined ? '' : (cells[i] ?? ''));
    const col = (name: string) => get(header!.indexOf(name) >= 0 ? header!.indexOf(name) : undefined);

    const side = parseSide(col('type'));
    const openTime = parseTime(get(times[0]));
    const closeTime = parseTime(get(times[1]));
    const openPrice = parseNum(get(prices[0]));
    const closePrice = parseNum(get(prices[1]));
    const symbol = col('symbol');
    if (!side || openTime === null || closeTime === null || !symbol || !Number.isFinite(openPrice) || !Number.isFinite(closePrice)) {
      if (nonEmpty.length >= 6) skipped++;
      continue;
    }
    const commission = parseNum(col('commission'));
    const swap = parseNum(col('swap'));
    const gross = parseNum(col('profit'));
    const c = Number.isFinite(commission) ? commission : 0;
    const sw = Number.isFinite(swap) ? swap : 0;
    trades.push(
      makeTrade(accountId, {
        symbol,
        side,
        volume: Number.isFinite(parseNum(col('volume'))) ? parseNum(col('volume')) : 0,
        openTime,
        closeTime,
        openPrice,
        closePrice,
        stopPrice: optNum(col('s / l')),
        targetPrice: optNum(col('t / p')),
        profit: (Number.isFinite(gross) ? gross : 0) + c + sw,
        commission: c,
        swap: sw,
        ticket: col('position') || `${symbol}-${openTime}-${side}`,
      })
    );
  }
  return { trades, skipped, format: 'mt5-html' };
}

// ---------------------------------------------------------------- CSV
function splitCsvLine(line: string, delim: string): string[] {
  const out: string[] = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else q = false;
      } else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === delim) {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

const ALIASES: Record<string, string[]> = {
  symbol: ['symbol', 'sembol', 'instrument', 'item', 'pair'],
  side: ['type', 'side', 'direction', 'yön', 'yon', 'action'],
  volume: ['volume', 'lots', 'lot', 'size', 'qty', 'quantity', 'hacim'],
  openTime: ['open time', 'opentime', 'open_time', 'entry time', 'time open', 'açılış zamanı', 'open date', 'time'],
  closeTime: ['close time', 'closetime', 'close_time', 'exit time', 'time close', 'kapanış zamanı', 'close date'],
  openPrice: ['open price', 'openprice', 'open_price', 'entry price', 'entry', 'açılış fiyatı', 'price'],
  closePrice: ['close price', 'closeprice', 'close_price', 'exit price', 'exit', 'kapanış fiyatı'],
  sl: ['sl', 's/l', 's / l', 'stop loss', 'stoploss', 'stop'],
  tp: ['tp', 't/p', 't / p', 'take profit', 'takeprofit', 'target'],
  profit: ['profit', 'pnl', 'p/l', 'kâr', 'kar', 'gross profit'],
  netProfit: ['net profit', 'net pnl', 'net', 'net kâr'],
  commission: ['commission', 'commissions', 'komisyon', 'fee', 'fees'],
  swap: ['swap', 'swaps', 'rollover'],
  ticket: ['ticket', 'position', 'position id', 'order', 'id', 'deal', 'pozisyon'],
};

export function parseCsv(text: string, accountId: string): ImportResult {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return { trades: [], skipped: 0, format: 'csv' };
  const first = lines[0];
  const delim = [',', ';', '\t'].map((d) => ({ d, n: first.split(d).length })).sort((a, b) => b.n - a.n)[0].d;
  const decimalComma = delim === ';';
  const head = splitCsvLine(first, delim).map((h) => h.toLowerCase().replace(/^﻿/, '').trim());
  const idx: Partial<Record<keyof typeof ALIASES, number>> = {};
  const used = new Set<number>();
  // Önce tam eşleşme, sonra sırayla (ör. "time" yalnız open time yoksa).
  for (const key of Object.keys(ALIASES) as (keyof typeof ALIASES)[]) {
    for (const alias of ALIASES[key]) {
      const i = head.findIndex((h, j) => !used.has(j) && h === alias);
      if (i >= 0) {
        idx[key] = i;
        used.add(i);
        break;
      }
    }
  }
  const trades: LiveTrade[] = [];
  let skipped = 0;
  for (const line of lines.slice(1)) {
    const c = splitCsvLine(line, delim);
    const get = (k: keyof typeof ALIASES) => (idx[k] !== undefined ? (c[idx[k]!] ?? '') : '');
    const side = parseSide(get('side'));
    const symbol = get('symbol');
    const openTime = parseTime(get('openTime'));
    const closeTime = parseTime(get('closeTime')) ?? openTime;
    const openPrice = parseNum(get('openPrice'), decimalComma);
    const closePrice = parseNum(get('closePrice'), decimalComma);
    if (!side || !symbol || openTime === null || closeTime === null || !Number.isFinite(openPrice)) {
      skipped++;
      continue;
    }
    const num = (k: keyof typeof ALIASES) => {
      const n = parseNum(get(k), decimalComma);
      return Number.isFinite(n) ? n : 0;
    };
    const commission = num('commission');
    const swap = num('swap');
    const net = idx.netProfit !== undefined ? num('netProfit') : num('profit') + commission + swap;
    const vol = parseNum(get('volume'), decimalComma);
    trades.push(
      makeTrade(accountId, {
        symbol,
        side,
        volume: Number.isFinite(vol) ? vol : 0,
        openTime,
        closeTime,
        openPrice,
        closePrice: Number.isFinite(closePrice) ? closePrice : openPrice,
        stopPrice: optNum(get('sl'), decimalComma),
        targetPrice: optNum(get('tp'), decimalComma),
        profit: net,
        commission,
        swap,
        ticket: get('ticket') || `${symbol}-${openTime}-${side}`,
      })
    );
  }
  return { trades, skipped, format: 'csv' };
}

/** Dosya uzantısına/içeriğine göre uygun ayrıştırıcıyı seçer. */
export async function parseLiveFile(file: File, accountId: string): Promise<ImportResult> {
  const text = decodeFile(await file.arrayBuffer());
  const isHtml = /\.html?$/i.test(file.name) || /<table|<html/i.test(text.slice(0, 4000));
  return isHtml ? parseMt5Html(text, accountId) : parseCsv(text, accountId);
}
