// [LAYOUT | spec §2] Çoklu grafik yerleşimi için bölmeler arası basit pub/sub veri yolu.
// Her olay kaynak `source` (paneId) taşır; abone kendi yayınını almaz. Senkron döngü koruması:
// bir olay türü dağıtılırken (handler içinden) aynı türde yeni yayın yapılırsa düşürülür
// (A → B → A ping-pong'u engellenir). Asenkron döngüler FullChartView tarafında
// "imleç bu bölmede mi" + programatik değişim bastırma penceresi ile ayrıca korunur.
import type { DrawingToolType, SymbolId } from '../../types/market.ts';
import type { MagnetState } from './magnetResolver.ts';

export interface LayoutCrosshairEvent {
  type: 'crosshair';
  source: string;
  symbol: SymbolId;
  /** UTCTimestamp (saniye) */
  time: number;
  /** Kaynak bölmedeki imleç fiyatı (yalnız aynı sembolde hedefte kullanılır). */
  price: number | null;
}

export interface LayoutCrosshairClearEvent {
  type: 'crosshair-clear';
  source: string;
}

export interface LayoutTimeRangeEvent {
  type: 'time-range';
  source: string;
  /** UTCTimestamp (saniye) */
  from: number;
  to: number;
}

export interface LayoutToolEvent {
  type: 'tool';
  source: string;
  tool: DrawingToolType;
  magnet: MagnetState;
  stayInDrawing: boolean;
}

export interface LayoutDrawingsEvent {
  type: 'drawings';
  source: string;
  symbol: SymbolId;
}

export type LayoutSyncEvent =
  | LayoutCrosshairEvent
  | LayoutCrosshairClearEvent
  | LayoutTimeRangeEvent
  | LayoutToolEvent
  | LayoutDrawingsEvent;

export type LayoutSyncEventType = LayoutSyncEvent['type'];

export type LayoutSyncHandler = (event: LayoutSyncEvent) => void;

export interface LayoutSyncBus {
  /** Olayı kaynak dışındaki tüm abonelere iletir. Döngü nedeniyle düşürülürse `false`. */
  publish(event: LayoutSyncEvent): boolean;
  /** `paneId` aboneliği; kendi yayınları bu handler'a gelmez. */
  subscribe(paneId: string, handler: LayoutSyncHandler): () => void;
  /** Son yayınlanan olay (ör. yeni bölme açılınca aktif araç durumunu devralmak için). */
  getLast<T extends LayoutSyncEventType>(
    type: T
  ): Extract<LayoutSyncEvent, { type: T }> | null;
}

export function createLayoutSyncBus(): LayoutSyncBus {
  const subscribers = new Map<number, { paneId: string; handler: LayoutSyncHandler }>();
  const dispatching = new Set<LayoutSyncEventType>();
  const last = new Map<LayoutSyncEventType, LayoutSyncEvent>();
  let nextId = 1;

  return {
    publish(event) {
      // Senkron yeniden giriş = döngü: aynı tür dağıtılırken gelen ikinci yayın düşürülür.
      if (dispatching.has(event.type)) return false;
      last.set(event.type, event);
      dispatching.add(event.type);
      try {
        for (const sub of Array.from(subscribers.values())) {
          if (sub.paneId === event.source) continue;
          try {
            sub.handler(event);
          } catch {
            // Bir bölmedeki hata diğerlerini etkilemesin
          }
        }
      } finally {
        dispatching.delete(event.type);
      }
      return true;
    },
    subscribe(paneId, handler) {
      const id = nextId++;
      subscribers.set(id, { paneId, handler });
      return () => {
        subscribers.delete(id);
      };
    },
    getLast(type) {
      return (last.get(type) ?? null) as never;
    },
  };
}
