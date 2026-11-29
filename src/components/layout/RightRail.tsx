// [SAĞ PANEL | 2026-11-28] TradingView'deki sağ ikon şeridi: izleme listesi, alarmlar, nesne ağacı, Pine editörü.
import { AlarmClock, Code2, History, Layers, List, Radio } from 'lucide-react';
import { openBacktest, useBacktestUi } from '../../backtest/store.ts';
import type { ReactNode } from 'react';
import { toggleObjectTree, useObjectTreeOpen } from '../chart/ObjectTreePanel.tsx';

export type RightPanelId = 'watchlist' | 'alerts' | 'pine';

function RailButton({ active, title, onClick, children }: { active: boolean; title: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      title={title}
      aria-pressed={active}
      onClick={onClick}
      className={`relative flex h-10 w-10 items-center justify-center rounded-md transition-colors ${
        active ? 'bg-[var(--tv-elevated)] text-[var(--tv-accent)]' : 'text-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)]'
      }`}
    >
      {children}
    </button>
  );
}

export function RightRail({ panel, onSelect }: { panel: RightPanelId | null; onSelect: (p: RightPanelId) => void }) {
  const treeOpen = useObjectTreeOpen();
  const bt = useBacktestUi();
  return (
    <nav className="flex h-full w-12 shrink-0 flex-col items-center gap-1 border-l border-[var(--tv-border)] bg-[var(--tv-panel)] py-2" aria-label="Sağ panel">
      <RailButton active={panel === 'watchlist'} title="İzleme listesi" onClick={() => onSelect('watchlist')}>
        <List className="h-5 w-5" />
      </RailButton>
      <RailButton active={panel === 'alerts'} title="Alarmlar" onClick={() => onSelect('alerts')}>
        <AlarmClock className="h-5 w-5" />
      </RailButton>
      <RailButton active={treeOpen} title="Nesne ağacı (çizimler)" onClick={toggleObjectTree}>
        <Layers className="h-5 w-5" />
      </RailButton>
      <div className="my-1 h-px w-6 bg-[var(--tv-border)]" />
      <RailButton active={panel === 'pine'} title="Pine editörü (gösterge yaz)" onClick={() => onSelect('pine')}>
        <Code2 className="h-5 w-5" />
      </RailButton>
      {/* [BACKTEST | 2026-11-29] FX Replay benzeri bölümler: Live (gerçek hesaplar) ve Backtest (Testing). */}
      <div className="my-1 h-px w-6 bg-[var(--tv-border)]" />
      <RailButton active={bt.open && bt.section === 'live'} title="Live (gerçek hesap günlüğü)" onClick={() => openBacktest('live')}>
        <Radio className="h-5 w-5" />
      </RailButton>
      <RailButton active={bt.open && bt.section === 'testing'} title="Backtest (oturumlar, işlemler, analiz)" onClick={() => openBacktest('testing')}>
        <History className="h-5 w-5" />
      </RailButton>
    </nav>
  );
}
