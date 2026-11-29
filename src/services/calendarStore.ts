// [W1-E | MT5 ekonomik takvim 2026-11-28] İstemci takvim store'u (diğer sunucu store'larıyla aynı desen):
// ilk tüketici → GET /api/calendar, sonra paylaşılan market WS üzerinden `{type:'calendar'}` push'ları
// (sunucu her bağlantıda son anlık görüntüyü de yollar). WS kesintisi için yavaş yedek yoklama.

import { useEffect, useSyncExternalStore } from 'react';
import { initMarketStore, subscribeRawWsMessages } from './marketStore.ts';
import {
  EMPTY_CALENDAR_SNAPSHOT,
  sanitizeCalendarSnapshot,
  type CalendarSnapshot,
} from './calendarTypes.ts';

const FALLBACK_POLL_MS = 60_000;
const STALE_AFTER_MS = 3 * 60_000;

let snapshot: CalendarSnapshot = EMPTY_CALENDAR_SNAPSHOT;
let loaded = false;
let lastReceivedAt = 0;
const listeners = new Set<() => void>();
let consumers = 0;
let stopTransport: (() => void) | null = null;

/** Anlık görüntüyü değiştir (transport ve testler). GET yanıtı daha yeni bir push'u ezmez. */
export function applyCalendarSnapshot(raw: unknown, opts: { push?: boolean } = {}): boolean {
  const next = sanitizeCalendarSnapshot(raw);
  if (!next) return false;
  if (!opts.push && loaded && next.updatedAt < snapshot.updatedAt) return false;
  snapshot = next;
  loaded = true;
  lastReceivedAt = Date.now();
  listeners.forEach((l) => l());
  return true;
}

export function getCalendarSnapshot(): CalendarSnapshot {
  return snapshot;
}

export function isCalendarLoaded(): boolean {
  return loaded;
}

export function subscribeCalendar(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

async function fetchCalendar(signal?: AbortSignal): Promise<void> {
  try {
    const res = await fetch('/api/calendar', signal ? { signal } : undefined);
    if (!res.ok) return;
    applyCalendarSnapshot(await res.json());
  } catch {
    // çevrimdışı / iptal — WS veya sonraki yoklama doldurur
  }
}

function startTransport(): () => void {
  const controller = new AbortController();
  const releaseStore = initMarketStore();
  const unsubscribe = subscribeRawWsMessages((msg) => {
    if (msg.type === 'calendar') applyCalendarSnapshot(msg.data, { push: true });
  });
  void fetchCalendar(controller.signal);
  const timer = window.setInterval(() => {
    if (Date.now() - lastReceivedAt > STALE_AFTER_MS) void fetchCalendar(controller.signal);
  }, FALLBACK_POLL_MS);
  return () => {
    controller.abort();
    window.clearInterval(timer);
    unsubscribe();
    releaseStore();
  };
}

/** Ref sayımlı transport ömrü (React dışı tüketiciler: grafik işaret denetleyicisi). */
export function retainCalendarTransport(): () => void {
  consumers += 1;
  if (consumers === 1 && !stopTransport && typeof window !== 'undefined') {
    stopTransport = startTransport();
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    consumers = Math.max(0, consumers - 1);
    if (consumers === 0 && stopTransport) {
      const stop = stopTransport;
      stopTransport = null;
      stop();
    }
  };
}

export function useCalendarSnapshot(): CalendarSnapshot {
  useEffect(() => retainCalendarTransport(), []);
  return useSyncExternalStore(subscribeCalendar, getCalendarSnapshot, getCalendarSnapshot);
}

/** Geri sayım / geçmiş-gelecek ayrımı için saniyelik saat. */
let nowTick = Date.now();
const clockListeners = new Set<() => void>();
let clockTimer: number | null = null;
function subscribeClock(l: () => void): () => void {
  clockListeners.add(l);
  if (clockTimer === null && typeof window !== 'undefined') {
    clockTimer = window.setInterval(() => {
      nowTick = Date.now();
      clockListeners.forEach((x) => x());
    }, 1000);
  }
  return () => {
    clockListeners.delete(l);
    if (clockListeners.size === 0 && clockTimer !== null) {
      window.clearInterval(clockTimer);
      clockTimer = null;
    }
  };
}
const getNow = () => nowTick;
export function useNowMs(): number {
  return useSyncExternalStore(subscribeClock, getNow, getNow);
}
