// [BACKTEST | 2026-11-29] Backtest alanının tam ekran kabuğu (FX Replay düzeni): üst bar, sol menü,
// Testing / Live / Stratejiler bölümleri. Açık oturum varsa yalnız SessionView gösterilir.
import { useEffect, useState } from 'react';
import { BarChart3, Compass, FileText, LayoutGrid, LineChart, List, Menu, Radio, X } from 'lucide-react';
import type { ComponentType, ReactNode } from 'react';
import { closeBacktest, closeSession, setBacktestSection, useBacktestUi, type BacktestSection } from './store.ts';
import { SessionView } from './SessionView.tsx';
import { TabBar, type TabDef } from './TabBar.tsx';
import { TestingDashboard } from './TestingDashboard.tsx';
import { SessionsTable } from './SessionsTable.tsx';
import { TradesPage } from './TradesPage.tsx';
import { AnalyticsPage } from './AnalyticsPage.tsx';
import { StrategiesPage } from './StrategiesPage.tsx';
import { LivePage } from './LivePage.tsx';
import { CreateSessionModal } from './SessionModals.tsx';
import { isOverlayOpen } from './ui.tsx';

type TestingTab = 'dashboard' | 'sessions' | 'trades' | 'analytics';

const TESTING_TABS: TabDef<TestingTab>[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutGrid },
  { id: 'sessions', label: 'Sessions', icon: List },
  { id: 'trades', label: 'Trades', icon: FileText },
  { id: 'analytics', label: 'Analytics', icon: BarChart3 },
];

function NavItem({
  active,
  icon: Icon,
  label,
  collapsed,
  onClick,
  badge,
}: {
  active: boolean;
  icon: ComponentType<{ className?: string }>;
  label: string;
  collapsed: boolean;
  onClick: () => void;
  badge?: ReactNode;
}) {
  return (
    <button
      type="button"
      title={label}
      onClick={onClick}
      className={`flex h-10 w-full items-center gap-3 rounded-lg px-3 text-[13px] font-medium transition-colors ${
        active ? 'bg-[var(--tv-elevated)] text-[var(--tv-text)]' : 'text-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)]/60 hover:text-[var(--tv-text)]'
      } ${collapsed ? 'justify-center px-0' : ''}`}
    >
      <Icon className="h-[18px] w-[18px] shrink-0" />
      {!collapsed && <span className="flex-1 text-left">{label}</span>}
      {!collapsed && badge}
    </button>
  );
}

function TestingSection() {
  const [tab, setTab] = useState<TestingTab>('dashboard');
  const [creating, setCreating] = useState(false);
  const [analyticsSession, setAnalyticsSession] = useState('');
  const onNew = () => setCreating(true);
  return (
    <div className="flex h-full min-h-0 flex-col">
      <TabBar tabs={TESTING_TABS} value={tab} onChange={setTab} />
      <div className="min-h-0 flex-1 overflow-y-auto p-6">
        {tab === 'dashboard' && (
          <TestingDashboard
            onNew={onNew}
            onAnalytics={(id) => {
              setAnalyticsSession(id);
              setTab('analytics');
            }}
          />
        )}
        {tab === 'sessions' && <SessionsTable onNew={onNew} />}
        {tab === 'trades' && <TradesPage />}
        {tab === 'analytics' && <AnalyticsPage sessionId={analyticsSession} onSessionChange={setAnalyticsSession} />}
      </div>
      {creating && <CreateSessionModal onClose={() => setCreating(false)} />}
    </div>
  );
}

export function BacktestApp() {
  const ui = useBacktestUi();
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    if (ui.sessionId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || isOverlayOpen()) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT')) return;
      closeBacktest();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [ui.sessionId]);

  if (ui.sessionId) {
    return (
      <div className="fixed inset-0 z-[80] flex flex-col bg-[var(--tv-bg)] text-[var(--tv-text)]">
        <SessionView key={ui.sessionId} sessionId={ui.sessionId} onExit={closeSession} />
      </div>
    );
  }

  const section: BacktestSection = ui.section;
  return (
    <div className="fixed inset-0 z-[80] flex flex-col bg-[var(--tv-bg)] text-[var(--tv-text)]">
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-[var(--tv-border)] bg-[var(--tv-panel)] px-3">
        <button
          type="button"
          title={collapsed ? 'Menüyü aç' : 'Menüyü daralt'}
          onClick={() => setCollapsed((v) => !v)}
          className="flex h-8 w-8 items-center justify-center rounded-md text-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)]"
        >
          <Menu className="h-5 w-5" />
        </button>
        <div className="text-[15px] font-semibold tracking-tight">Backtest</div>
        <button
          type="button"
          title="Grafiğe dön"
          onClick={closeBacktest}
          className="ml-auto flex h-8 w-8 items-center justify-center rounded-md text-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)]"
        >
          <X className="h-5 w-5" />
        </button>
      </header>
      <div className="flex min-h-0 flex-1">
        <aside
          className={`flex shrink-0 flex-col border-r border-[var(--tv-border)] bg-[var(--tv-panel)] p-3 transition-[width] ${collapsed ? 'w-[64px]' : 'w-[240px]'}`}
        >
          <div className={`mb-4 flex items-center gap-3 rounded-lg px-2 py-2 ${collapsed ? 'justify-center px-0' : ''}`}>
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--tv-accent)] text-[14px] font-bold text-white">A</div>
            {!collapsed && (
              <div className="min-w-0">
                <div className="truncate text-[13px] font-semibold">admin</div>
                <div className="text-[11px] text-[var(--tv-text-muted)]">Kişisel</div>
              </div>
            )}
          </div>
          <nav className="space-y-1">
            <NavItem active={section === 'testing'} icon={LineChart} label="Testing" collapsed={collapsed} onClick={() => setBacktestSection('testing')} />
            <NavItem
              active={section === 'live'}
              icon={Radio}
              label="Live"
              collapsed={collapsed}
              onClick={() => setBacktestSection('live')}
              badge={<span className="rounded-full bg-[var(--tv-accent)]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[var(--tv-accent)]">Beta</span>}
            />
            <NavItem active={section === 'strategies'} icon={Compass} label="Stratejiler" collapsed={collapsed} onClick={() => setBacktestSection('strategies')} />
          </nav>
          {!collapsed && <div className="mt-auto px-2 text-[11px] text-[var(--tv-text-muted)]">Yerel · kişisel kullanım</div>}
        </aside>
        <main className="min-h-0 min-w-0 flex-1">
          {section === 'testing' && <TestingSection />}
          {section === 'live' && <LivePage />}
          {section === 'strategies' && (
            <div className="h-full overflow-y-auto p-6">
              <StrategiesPage />
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
