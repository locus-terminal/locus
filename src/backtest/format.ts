// [BACKTEST | 2026-11-29] Ortak biçimlendirme yardımcıları (para, yüzde, NY saati, CSV indirme).

const moneyFmt = new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 });
const numFmt2 = new Intl.NumberFormat('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function fmtMoney(v: number, currency = 'USD'): string {
  if (!Number.isFinite(v)) return '—';
  if (currency === 'USD') return moneyFmt.format(v);
  try {
    return new Intl.NumberFormat('tr-TR', { style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v);
  } catch {
    return `${numFmt2.format(v)} ${currency}`;
  }
}

/** İşaretli para: +$12,00 / -$5,00 */
export function fmtSignedMoney(v: number, currency = 'USD'): string {
  if (!Number.isFinite(v)) return '—';
  return (v > 0 ? '+' : '') + fmtMoney(v, currency);
}

export function fmtNum(v: number, digits = 2): string {
  if (!Number.isFinite(v)) return v === Infinity ? '∞' : '—';
  return new Intl.NumberFormat('tr-TR', { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(v);
}

export function fmtPct(v: number, digits = 2): string {
  if (!Number.isFinite(v)) return '—';
  return `%${fmtNum(v, digits)}`;
}

export function fmtR(v: number): string {
  if (!Number.isFinite(v)) return '—';
  return `${v > 0 ? '+' : ''}${fmtNum(v, 2)}R`;
}

export function fmtPrice(v: number | null | undefined, decimals: number): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return v.toFixed(decimals);
}

export function fmtDuration(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '—';
  const m = Math.round(sec / 60);
  if (m < 60) return `${m} dk`;
  const h = Math.floor(m / 60);
  const rm = m % 60;
  if (h < 24) return `${h} sa ${rm} dk`;
  const d = Math.floor(h / 24);
  return `${d} g ${h % 24} sa`;
}

export function pnlColor(v: number): string {
  if (v > 0) return 'text-[var(--tv-up)]';
  if (v < 0) return 'text-[var(--tv-down)]';
  return 'text-[var(--tv-text-muted)]';
}

// ---------------------------------------------------------------- zaman
export interface ZonedParts {
  year: number;
  month: number; // 1-12
  day: number;
  hour: number;
  minute: number;
  /** 0 = Pazar */
  weekday: number;
}

const WEEKDAY_IDX: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const nyFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  weekday: 'short',
  hourCycle: 'h23',
});

/** UTC saniyeyi New York (grafik) saatine ayrıştırır. */
export function nyParts(sec: number): ZonedParts {
  const parts = nyFmt.formatToParts(new Date(sec * 1000));
  const get = (t: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === t)?.value ?? '0';
  return {
    year: Number(get('year')),
    month: Number(get('month')),
    day: Number(get('day')),
    hour: Number(get('hour')) % 24,
    minute: Number(get('minute')),
    weekday: WEEKDAY_IDX[get('weekday')] ?? 0,
  };
}

/** UTC saniyeyi UTC bileşenlerine ayırır (MT5 sunucu saati için). */
export function utcParts(sec: number): ZonedParts {
  const d = new Date(sec * 1000);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
    weekday: d.getUTCDay(),
  };
}

const p2 = (n: number) => String(n).padStart(2, '0');

export function fmtParts(p: ZonedParts, withTime = true): string {
  const date = `${p2(p.day)}.${p2(p.month)}.${String(p.year).slice(-2)}`;
  return withTime ? `${date} ${p2(p.hour)}:${p2(p.minute)}` : date;
}

/** dd.MM.yy HH:mm, New York saati. */
export function fmtNy(sec: number | null | undefined, withTime = true): string {
  if (sec === null || sec === undefined || !Number.isFinite(sec)) return '—';
  return fmtParts(nyParts(sec), withTime);
}

/** dd.MM.yy HH:mm, UTC (sunucu saati). */
export function fmtUtc(sec: number | null | undefined, withTime = true): string {
  if (sec === null || sec === undefined || !Number.isFinite(sec)) return '—';
  return fmtParts(utcParts(sec), withTime);
}

/** Yerel saat, dd.MM.yy. */
export function fmtLocalDate(sec: number): string {
  const d = new Date(sec * 1000);
  return `${p2(d.getDate())}.${p2(d.getMonth() + 1)}.${String(d.getFullYear()).slice(-2)}`;
}

export function dayKey(p: ZonedParts): string {
  return `${p.year}-${p2(p.month)}-${p2(p.day)}`;
}

export function monthKey(p: ZonedParts): string {
  return `${p.year}-${p2(p.month)}`;
}

export const MONTHS_TR = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
export const MONTHS_TR_SHORT = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'];
export const WEEKDAYS_TR = ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'];

/** UTC sn → datetime-local input değeri (yerel saat). */
export function secToLocalInput(sec: number): string {
  const d = new Date(sec * 1000);
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}T${p2(d.getHours())}:${p2(d.getMinutes())}`;
}

/** datetime-local değeri (yerel saat) → UTC sn. Geçersizse null. */
export function localInputToSec(value: string): number | null {
  if (!value) return null;
  const ms = new Date(value).getTime();
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}

// ---------------------------------------------------------------- CSV
function csvCell(v: string | number | null | undefined): string {
  if (v === null || v === undefined) return '';
  const s = String(v);
  return /[",;\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function downloadCsv(filename: string, headers: string[], rows: (string | number | null | undefined)[][]): void {
  const lines = [headers.map(csvCell).join(','), ...rows.map((r) => r.map(csvCell).join(','))];
  const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
