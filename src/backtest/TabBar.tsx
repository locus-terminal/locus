// [BACKTEST | 2026-11-29] Üst sekme çubuğu (aktif sekmenin altı çizili, FX Replay gibi).
import type { ComponentType, ReactNode } from 'react';

export interface TabDef<T extends string> {
  id: T;
  label: string;
  icon: ComponentType<{ className?: string }>;
}

export function TabBar<T extends string>({ tabs, value, onChange, children }: { tabs: TabDef<T>[]; value: T; onChange: (v: T) => void; children?: ReactNode }) {
  return (
    <div className="flex shrink-0 items-center gap-1 border-b border-[var(--tv-border)] px-6">
      {tabs.map((t) => {
        const Icon = t.icon;
        const active = t.id === value;
        return (
          <button
            key={t.id}
            type="button"
            onClick={() => onChange(t.id)}
            className={`relative flex h-11 items-center gap-2 px-3 text-[13px] font-medium transition-colors ${
              active ? 'text-[var(--tv-text)]' : 'text-[var(--tv-text-muted)] hover:text-[var(--tv-text)]'
            }`}
          >
            <Icon className="h-4 w-4" />
            {t.label}
            {active && <span className="absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-[var(--tv-accent)]" />}
          </button>
        );
      })}
      {children && <div className="ml-auto flex items-center gap-2">{children}</div>}
    </div>
  );
}
