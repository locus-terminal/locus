// [2026-11-28] Üst çubukta yalnız yıldızlanan zaman dilimleri görünür; diğerleri zaman dilimi
// düğmesinin açılır listesinden seçilir. Global (her layout'ta aynı). appStorage `tv_tf_favorites_v1`.
import { useSyncExternalStore } from 'react';
import { TIMEFRAMES } from '../constants/symbols.ts';
import type { Timeframe } from '../types/market.ts';
import { appStorage } from './persist.ts';

const KEY = 'tv_tf_favorites_v1';
const VALID = new Set<string>(TIMEFRAMES.map((t) => t.id));
const ORDER = new Map<string, number>(TIMEFRAMES.map((t, i) => [t.id, i]));

let current: readonly Timeframe[] | null = null;
const listeners = new Set<() => void>();

function sortTf(list: Timeframe[]): Timeframe[] {
  return list.sort((a, b) => (ORDER.get(a) ?? 0) - (ORDER.get(b) ?? 0));
}

export function getTimeframeFavorites(): readonly Timeframe[] {
  if (!current) {
    let parsed: Timeframe[] = [];
    try {
      const raw = appStorage.getItem(KEY);
      const arr: unknown = raw ? JSON.parse(raw) : [];
      if (Array.isArray(arr)) {
        parsed = arr.filter((v): v is Timeframe => typeof v === 'string' && VALID.has(v));
      }
    } catch {
      parsed = [];
    }
    current = sortTf([...new Set(parsed)]);
  }
  return current;
}

export function toggleTimeframeFavorite(tf: Timeframe): void {
  const set = new Set(getTimeframeFavorites());
  if (set.has(tf)) set.delete(tf);
  else set.add(tf);
  current = sortTf([...set]);
  try {
    appStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    // depolama kapalı: oturum içinde yine çalışır
  }
  listeners.forEach((l) => l());
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

export function useTimeframeFavorites(): readonly Timeframe[] {
  return useSyncExternalStore(subscribe, getTimeframeFavorites, getTimeframeFavorites);
}
