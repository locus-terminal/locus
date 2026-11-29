import type { ITimeScaleApi, Logical, Time } from 'lightweight-charts';

/**
 * [MTF-DRAW | arkadaş geri bildirimi 2026-11-29] Kesirli mantıksal indeksi x koordinatına çevirir.
 *
 * lightweight-charts 5.3 `logicalToCoordinate` kesirli değer alınca sessizce 0 döndürür
 * (`_internal_indexToCoordinate` içinde `!isInteger(index) → 0`). Alt zaman diliminde çizilen bir
 * çizimin zamanı üst zaman diliminde iki mumun arasına düştüğünde (ör. 15m 07:15 → 1h'de 07:00 + 0,25)
 * çizim x=0'a çöküyor, yani görünmüyordu. İki tam sayı indeks arasında doğrusal enterpolasyon yapılır.
 */
export function fractionalLogicalToX(
  timeScale: Pick<ITimeScaleApi<Time>, 'logicalToCoordinate'>,
  logical: number
): number | null {
  if (!Number.isFinite(logical)) return null;
  const lo = Math.floor(logical);
  const a = timeScale.logicalToCoordinate(lo as Logical);
  if (a === null) return null;
  const frac = logical - lo;
  if (frac < 1e-9) return a;
  const b = timeScale.logicalToCoordinate((lo + 1) as Logical);
  return b === null ? a : a + (b - a) * frac;
}
