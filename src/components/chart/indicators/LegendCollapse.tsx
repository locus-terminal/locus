// [2026-11-28] TradingView gibi gösterge legend'ını gizle / göster düğmesi (^ / v).
// Durum tüm grafiklerde ortaktır ve kalıcıdır (`tv_legend_collapsed_v1`).

import { useSyncExternalStore, type ReactNode } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { INDICATOR_REGISTRY, subscribeAllIndicators } from '../../../indicators/registry.ts';
import { usePineScripts } from '../../../pine/scriptsStore.ts';
import { appStorage } from '../../../services/persist.ts';

const KEY = 'tv_legend_collapsed_v1';
const listeners = new Set<() => void>();
let collapsed = (() => {
  try {
    return appStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
})();

function setCollapsed(v: boolean): void {
  collapsed = v;
  try {
    appStorage.setItem(KEY, v ? '1' : '0');
  } catch {
    /* yok say */
  }
  listeners.forEach((l) => l());
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

let anyVersion = 0;
const bumpAny = (l: () => void) =>
  subscribeAllIndicators(() => {
    anyVersion++;
    l();
  });

export function LegendCollapse({ children }: { children: ReactNode }) {
  const isCollapsed = useSyncExternalStore(subscribe, () => collapsed, () => collapsed);
  useSyncExternalStore(bumpAny, () => anyVersion, () => anyVersion);
  const pine = usePineScripts();
  const hasAny = INDICATOR_REGISTRY.some((d) => d.isEnabled()) || pine.some((s) => s.enabled);
  return (
    <>
      {!isCollapsed && children}
      {hasAny && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setCollapsed(!isCollapsed);
          }}
          onPointerDown={(e) => e.stopPropagation()}
          title={isCollapsed ? 'Göstergeleri göster' : 'Göstergeleri gizle'}
          aria-label={isCollapsed ? 'Göstergeleri göster' : 'Göstergeleri gizle'}
          className="pointer-events-auto mt-0.5 flex h-[22px] w-[26px] items-center justify-center rounded-[4px] border border-[var(--tv-border)] bg-[var(--tv-panel)] text-[var(--tv-text)] hover:bg-[var(--tv-elevated)]"
        >
          {isCollapsed ? <ChevronDown size={15} /> : <ChevronUp size={15} />}
        </button>
      )}
    </>
  );
}
