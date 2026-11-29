// [SAĞ PANEL | 2026-11-28] Alarmlar paneli: tüm alarmları listeler; aç/kapa, sil, sembole git.
// Alarm motoru ChartLayoutGrid'de yaşar; panel ona bu küçük kayıt üzerinden ulaşır.
import { useSyncExternalStore } from 'react';
import { AlarmClock, Bell, BellOff, Settings, Trash2, X } from 'lucide-react';
import type { PriceAlert, PriceAlertEngine } from '../chart/priceAlerts.ts';
import type { SymbolId } from '../../types/market.ts';
import { SYMBOL_MAP } from '../../constants/symbols.ts';

let currentEngine: PriceAlertEngine | null = null;
const engineListeners = new Set<() => void>();

export function setCurrentAlertEngine(e: PriceAlertEngine | null): void {
  if (currentEngine === e) return;
  currentEngine = e;
  engineListeners.forEach((l) => l());
}

const subEngine = (l: () => void) => {
  engineListeners.add(l);
  return () => engineListeners.delete(l);
};
const getEngine = () => currentEngine;

const EMPTY: readonly PriceAlert[] = [];

const CONDITION_TEXT: Record<string, string> = {
  crossing: 'kesişirse',
  crossing_up: 'yukarı keserse',
  crossing_down: 'aşağı keserse',
  greater_than: 'üstündeyse',
  less_than: 'altındaysa',
};

function AlertsList({ engine, onOpenSymbol }: { engine: PriceAlertEngine; onOpenSymbol: (s: SymbolId) => void }) {
  const snap = useSyncExternalStore(engine.subscribe, engine.getSnapshot, engine.getSnapshot);
  const alerts = (snap as { alerts?: readonly PriceAlert[] }).alerts ?? EMPTY;
  if (alerts.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center text-xs text-[var(--tv-text-muted)]">
        <AlarmClock className="h-8 w-8 opacity-40" />
        Alarm yok. Grafikte fiyat ekseninin yanındaki + ya da sağ tık → "Alarm ekle" ile kurabilirsin.
      </div>
    );
  }
  const sorted = [...alerts].sort((a, b) => Number(b.active) - Number(a.active) || b.createdAt - a.createdAt);
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      {sorted.map((a) => {
        const dec = SYMBOL_MAP[a.symbol]?.decimals ?? 5;
        return (
          <div
            key={a.id}
            className={`group flex items-center gap-2 border-b border-[var(--tv-border)] px-3 py-2 text-xs hover:bg-[var(--tv-elevated)] ${a.active ? '' : 'opacity-50'}`}
          >
            <button type="button" onClick={() => onOpenSymbol(a.symbol)} className="min-w-0 flex-1 text-left" title="Grafiği aç">
              <div className="font-semibold text-[var(--tv-text)]">{a.symbol}</div>
              <div className="truncate text-[11px] text-[var(--tv-text-muted)]">
                {a.targetPrice.toFixed(dec)} {CONDITION_TEXT[a.condition] ?? a.condition}
                {a.triggerMode === 'every_time' ? ' · her seferinde' : ' · bir kez'}
                {a.triggeredCount > 0 ? ` · ${a.triggeredCount}× tetiklendi` : ''}
              </div>
              {a.message && <div className="truncate text-[11px] text-[var(--tv-text-muted)]">{a.message}</div>}
            </button>
            <button
              type="button"
              onClick={() => engine.toggleAlert(a.id)}
              title={a.active ? 'Durdur' : 'Yeniden başlat'}
              className="flex h-6 w-6 items-center justify-center rounded text-[var(--tv-text-muted)] hover:bg-[var(--tv-panel)] hover:text-[var(--tv-text)]"
            >
              {a.active ? <Bell className="h-3.5 w-3.5" /> : <BellOff className="h-3.5 w-3.5" />}
            </button>
            <button
              type="button"
              onClick={() => engine.deleteAlert(a.id)}
              title="Sil"
              className="flex h-6 w-6 items-center justify-center rounded text-[var(--tv-text-muted)] hover:bg-[var(--tv-panel)] hover:text-[var(--tv-down)]"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}

export function AlertsPanel({ onClose, onOpenSymbol }: { onClose: () => void; onOpenSymbol: (s: SymbolId) => void }) {
  const engine = useSyncExternalStore(subEngine, getEngine, getEngine);
  return (
    <aside className="flex h-full w-[300px] shrink-0 flex-col border-l border-[var(--tv-border)] bg-[var(--tv-panel)]">
      <div className="flex h-10 shrink-0 items-center justify-between border-b border-[var(--tv-border)] px-3">
        <span className="text-xs font-semibold text-[var(--tv-text)]">Alarmlar</span>
        <div className="flex items-center gap-0.5">
          {/* [2026-11-28] Alarm ayarları (ses, bildirim) → grafik Ayarlar'ının Alarmlar sekmesi */}
          <button
            type="button"
            onClick={() => window.dispatchEvent(new CustomEvent('chart:open-settings', { detail: 'alerts' }))}
            title="Alarm ayarları (ses, bildirim)"
            className="flex h-7 w-7 items-center justify-center rounded text-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)]"
          >
            <Settings className="h-4 w-4" />
          </button>
          <button type="button" onClick={onClose} title="Kapat" className="flex h-7 w-7 items-center justify-center rounded text-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)]">
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
      {engine ? (
        <AlertsList engine={engine} onOpenSymbol={onOpenSymbol} />
      ) : (
        <div className="flex flex-1 items-center justify-center px-6 text-center text-xs text-[var(--tv-text-muted)]">Alarmlar grafik ekranı açıkken yüklenir.</div>
      )}
    </aside>
  );
}
