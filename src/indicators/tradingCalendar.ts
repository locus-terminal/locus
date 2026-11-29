// [W1-D | NY seans takvimi] Göstergelerin paylaştığı saf zaman yardımcıları (DOM yok, birim testli).
// NY saat / DST hesabı `nyTime.ts` (`nyOffsetMs` / `nyParts`) ile aynıdır (tek kaynak).
//
// İşlem günü (Pine `timeframe.change("D")`) tanımı:
//   FOREX.com MT5 sunucusu "New York +7" saatindedir: sunucu 00:00 = NY 17:00. Uygulamanın D mumları
//   (scripts/mt5_bridge.py `_rates_to_bars`) MT5 D1 barlarıdır → her günlük mum NY 17:00'de açılır ve
//   işlem gününün tarihiyle 00:00 UTC olarak etiketlenir. TradingView'de FOREXCOM sembollerinin günlük
//   seansı da 17:00 NY'de başlar ve Pine `timeframe.change("D")` sembol seansına göre çalışır.
//   Bu yüzden gün anahtarı = (NY yerel saat + 7 saat) takvim günü; hafta anahtarı = o günün Pazartesi
//   tabanlı haftası (Pazar 17:00 NY = sunucu Pazartesi 00:00 → yeni hafta).

import { nyOffsetMs } from './nyTime.ts';

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

/** İşlem günü başlangıcının NY saatine göre kayması: 17:00 NY = +7 saat. */
export const TRADING_DAY_SHIFT_HOURS = 7;

/** Bar açılışının NY yerel gün içi dakikası (0..1439). */
export function nyMinuteOfDay(utcSec: number): number {
  const local = utcSec * 1000 + nyOffsetMs(utcSec * 1000);
  const m = Math.floor(local / 60_000) % 1440;
  return m < 0 ? m + 1440 : m;
}

/** FOREX.com işlem günü anahtarı (epoch'tan beri gün; işlem gününün takvim tarihi). */
export function tradingDayKey(utcSec: number): number {
  const local = utcSec * 1000 + nyOffsetMs(utcSec * 1000) + TRADING_DAY_SHIFT_HOURS * HOUR_MS;
  return Math.floor(local / DAY_MS);
}

/** Pazartesi tabanlı hafta anahtarı (gün anahtarından). 1970-01-05 Pazartesi → 1. */
export function tradingWeekKey(dayKey: number): number {
  return Math.floor((dayKey + 3) / 7);
}

/** NY yerel tarih/saat → UTC saniye (gün/ay taşabilir, Pine `timestamp()` gibi). */
export function nyLocalToUtcSec(year: number, month: number, day: number, hour = 0, minute = 0): number {
  const localMs = Date.UTC(year, month, day, hour, minute);
  // Önce kış saatiyle tahmin, sonra o andaki gerçek ofsetle düzelt (DST geçiş günleri dahil).
  let utc = localMs + 5 * HOUR_MS;
  utc = localMs - nyOffsetMs(utc);
  return Math.floor(utc / 1000);
}

/**
 * Takvim etiketli D/W bar zamanı (işlem tarihinin 00:00 UTC'si) → o işlem gününün gerçek başlangıcı
 * (önceki takvim günü 17:00 NY). Gün içi grafiklerde günlük kutuları konumlamak için.
 */
export function tradingDayStartUtcSec(calendarBarTimeSec: number): number {
  const d = new Date(calendarBarTimeSec * 1000);
  return nyLocalToUtcSec(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - 1, 24 - TRADING_DAY_SHIFT_HOURS, 0);
}

/** "HHMM-HHMM" (Pine input.session) → [başlangıç dk, bitiş dk]; geçersizse null. */
export function parseSessionSpec(spec: string): [number, number] | null {
  const m = /^\s*(\d{2})(\d{2})\s*-\s*(\d{2})(\d{2})\s*$/.exec(spec ?? '');
  if (!m) return null;
  const sh = Number(m[1]);
  const sm = Number(m[2]);
  const eh = Number(m[3]);
  const em = Number(m[4]);
  if (sh > 24 || eh > 24 || sm > 59 || em > 59) return null;
  return [(sh * 60 + sm) % 1440, (eh * 60 + em) % 1440];
}

/**
 * Pine `not na(time(timeframe.period, sess, "America/New_York"))`: bar açılışı seans içinde mi.
 * Bitiş ≤ başlangıç → gece yarısını geçen seans (ör. 2000-0000 = 20:00–24:00); eşitse 24 saat.
 */
export function inSession(minuteOfDay: number, range: [number, number]): boolean {
  const [s, e] = range;
  if (s === e) return true;
  if (s < e) return minuteOfDay >= s && minuteOfDay < e;
  return minuteOfDay >= s || minuteOfDay < e;
}
