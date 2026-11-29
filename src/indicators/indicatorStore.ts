// [W1-D | gösterge altyapısı] Genel gösterge ayar store'u: her yeni
// gösterge (Session Boxes, IPDA, Seasonal) aynı kalıbı kullanır — localStorage'da kalıcı, normalize edilmiş,
// sekmeler/bölmeler arası senkron (storage olayı), React için useSyncExternalStore kancası.
// (Yerel eklentiler de aynı kalıbı kullanabilir.)

import { useSyncExternalStore } from 'react';
import { appStorage, subscribeScope } from '../services/persist.ts';

export interface IndicatorStore<T extends { enabled: boolean; hidden: boolean }> {
  readonly storageKey: string;
  readonly defaults: T;
  get(): T;
  update(patch: Partial<T>): void;
  /** Girdileri varsayılana döndürür; eklenmiş/gizli durumu korunur. */
  resetInputs(): void;
  subscribe(listener: () => void): () => void;
  useSettings(): T;
}

export function createIndicatorStore<T extends { enabled: boolean; hidden: boolean }>(
  storageKey: string,
  defaults: T,
  normalize: (raw: Partial<T>, defaults: T) => T
): IndicatorStore<T> {
  const listeners = new Set<() => void>();

  const load = (): T => {
    try {
      const raw = typeof localStorage !== 'undefined' ? appStorage.getItem(storageKey) : null;
      if (!raw) return normalize({}, defaults);
      const parsed = JSON.parse(raw) as Partial<T>;
      return normalize(parsed && typeof parsed === 'object' ? parsed : {}, defaults);
    } catch {
      return normalize({}, defaults);
    }
  };

  let current: T = load();

  const emit = () => listeners.forEach((l) => l());

  const store: IndicatorStore<T> = {
    storageKey,
    defaults,
    get: () => current,
    update(patch) {
      current = normalize({ ...current, ...patch }, defaults);
      try {
        appStorage.setItem(storageKey, JSON.stringify(current));
      } catch {
        /* storage yok — bellekte tut */
      }
      emit();
    },
    resetInputs() {
      store.update({ ...defaults, enabled: current.enabled, hidden: current.hidden });
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    useSettings() {
      return useSyncExternalStore(store.subscribe, store.get, store.get);
    },
  };

  if (typeof window !== 'undefined') {
    window.addEventListener('storage', (e) => {
      if (e.key === storageKey) {
        current = load();
        emit();
      }
    });
  }
  // [2026-11-28] Göstergeler layout'a özel: sekme / layout değişince o layout'un ayarları okunur.
  subscribeScope(() => {
    current = load();
    emit();
  });

  return store;
}

// ---------------------------------------------------------------------------
// Normalizasyon yardımcıları (bozuk/eski localStorage değerleri grafiği bozmasın)
// ---------------------------------------------------------------------------

export type IndicatorLineStyle = 'solid' | 'dashed' | 'dotted';
export const LINE_STYLE_VALUES: readonly IndicatorLineStyle[] = ['solid', 'dashed', 'dotted'];

export function nInt(v: unknown, min: number, max: number, fallback: number): number {
  const n = typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : fallback;
  return Math.max(min, Math.min(max, n));
}

export function nNum(v: unknown, min: number, max: number, fallback: number): number {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : fallback;
  return Math.max(min, Math.min(max, n));
}

export function nBool(v: unknown, fallback: boolean): boolean {
  return typeof v === 'boolean' ? v : fallback;
}

export function nColor(v: unknown, fallback: string): string {
  return typeof v === 'string' && v.length > 0 && v.length < 64 ? v : fallback;
}

export function nStyle(v: unknown, fallback: IndicatorLineStyle): IndicatorLineStyle {
  return LINE_STYLE_VALUES.includes(v as IndicatorLineStyle) ? (v as IndicatorLineStyle) : fallback;
}

export function nEnum<E extends string>(v: unknown, values: readonly E[], fallback: E): E {
  return values.includes(v as E) ? (v as E) : fallback;
}

/** Pine `color.new(hex, transp)` → CSS rgba (transp 0..100). */
export function pineColor(hex: string, transp = 0): string {
  const h = hex.replace('#', '');
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  const a = Math.max(0, Math.min(1, 1 - transp / 100));
  if (a >= 0.999) return `#${h.toLowerCase()}`;
  return `rgba(${r}, ${g}, ${b}, ${Number(a.toFixed(3))})`;
}
