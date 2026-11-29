// [SEKMELER | 2026-11-28] Grafik ekranının en üstündeki sekme şeridi (tarayıcı sekmesi gibi).
// Tıkla: geç · orta tık / ×: kapat · +: aynı yerleşimle yeni sekme · sürükle: sırala · sağ tık: menü.
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Plus, X } from 'lucide-react';
import { SYMBOL_MAP, TIMEFRAMES } from '../../constants/symbols.ts';
import { getActivePane, getLayoutMeta } from '../chart/chartLayout.ts';
import { MAX_CHART_TABS, type ChartTab } from '../chart/chartTabs.ts';
import { SymbolBadge } from './SymbolBadge.tsx';

export interface ChartTabStripProps {
  tabs: ChartTab[];
  activeTabId: string;
  onActivate: (tabId: string) => void;
  onClose: (tabId: string) => void;
  onDuplicate: (tabId: string) => void;
  onCloseOthers: (tabId: string) => void;
  onMove: (tabId: string, beforeTabId: string | null) => void;
}

function tabLabel(tab: ChartTab): { symbol: ChartTab['layout']['panes'][number]['symbol']; text: string; extra: string } {
  const pane = getActivePane(tab.layout);
  const tf = TIMEFRAMES.find((t) => t.id === pane.timeframe)?.label ?? pane.timeframe;
  const count = getLayoutMeta(tab.layout.layoutId).paneCount;
  return {
    symbol: pane.symbol,
    text: `${SYMBOL_MAP[pane.symbol]?.ticker ?? pane.symbol} · ${tf}`,
    extra: count > 1 ? `${count} grafik` : '',
  };
}

export function ChartTabStrip({
  tabs,
  activeTabId,
  onActivate,
  onClose,
  onDuplicate,
  onCloseOthers,
  onMove,
}: ChartTabStripProps) {
  const [menu, setMenu] = useState<{ x: number; y: number; tabId: string } | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropBefore, setDropBefore] = useState<string | null | undefined>(undefined);
  const menuRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menu) return;
    const down = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenu(null);
    };
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setMenu(null);
    document.addEventListener('mousedown', down);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('mousedown', down);
      document.removeEventListener('keydown', key);
    };
  }, [menu]);

  // Etkin sekme görünür kalsın.
  useEffect(() => {
    const el = scrollRef.current?.querySelector<HTMLElement>(`[data-tab-id="${activeTabId}"]`);
    el?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [activeTabId]);

  const canClose = tabs.length > 1;
  const itemCls = 'flex w-full items-center px-3 py-1.5 text-left text-xs text-[var(--tv-text)] hover:bg-[var(--tv-elevated)] disabled:opacity-40 disabled:hover:bg-transparent';

  return (
    <div
      className="flex h-8 shrink-0 items-end gap-0.5 border-b border-[var(--tv-border)] bg-[var(--tv-bg)] px-1.5 select-none"
      role="tablist"
      aria-label="Grafik sekmeleri"
    >
      <div
        ref={scrollRef}
        className="flex min-w-0 items-end gap-0.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        onWheel={(e) => {
          if (e.deltaY !== 0) e.currentTarget.scrollLeft += e.deltaY;
        }}
        onDragOver={(e) => {
          if (dragId) e.preventDefault();
        }}
        onDrop={(e) => {
          e.preventDefault();
          if (dragId && dropBefore !== undefined) onMove(dragId, dropBefore);
          setDragId(null);
          setDropBefore(undefined);
        }}
      >
        {tabs.map((tab) => {
          const active = tab.id === activeTabId;
          const { symbol, text, extra } = tabLabel(tab);
          return (
            <div
              key={tab.id}
              data-tab-id={tab.id}
              role="tab"
              aria-selected={active}
              draggable
              onDragStart={(e) => {
                setDragId(tab.id);
                e.dataTransfer.effectAllowed = 'move';
              }}
              onDragEnd={() => {
                setDragId(null);
                setDropBefore(undefined);
              }}
              onDragOver={(e) => {
                if (!dragId) return;
                e.preventDefault();
                const r = e.currentTarget.getBoundingClientRect();
                const after = e.clientX > r.left + r.width / 2;
                const idx = tabs.findIndex((t) => t.id === tab.id);
                setDropBefore(after ? (tabs[idx + 1]?.id ?? null) : tab.id);
              }}
              onMouseDown={(e) => {
                if (e.button === 1) e.preventDefault();
              }}
              onAuxClick={(e) => {
                if (e.button === 1 && canClose) onClose(tab.id);
              }}
              onClick={() => onActivate(tab.id)}
              onContextMenu={(e) => {
                e.preventDefault();
                setMenu({ x: e.clientX, y: e.clientY, tabId: tab.id });
              }}
              title={extra ? `${text} (${extra})` : text}
              className={`group relative flex h-7 max-w-[200px] min-w-[110px] shrink-0 cursor-default items-center gap-1.5 rounded-t-md border border-b-0 pr-1 pl-2 text-[11px] transition-colors ${
                active
                  ? 'border-[var(--tv-border)] bg-[var(--tv-panel)] font-semibold text-[var(--tv-text)]'
                  : 'border-transparent text-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)]/60 hover:text-[var(--tv-text)]'
              } ${dragId === tab.id ? 'opacity-50' : ''}`}
            >
              {dragId && dropBefore === tab.id && (
                <span className="absolute inset-y-1 -left-[2px] w-0.5 rounded bg-[var(--tv-accent)]" />
              )}
              {active && <span className="absolute inset-x-0 top-0 h-0.5 rounded-t bg-[var(--tv-accent)]" />}
              <SymbolBadge symbol={symbol} size="xs" />
              <span className="min-w-0 flex-1 truncate">{text}</span>
              {extra && <span className="shrink-0 text-[9px] text-[var(--tv-text-muted)]">⊞</span>}
              {canClose && (
                <button
                  type="button"
                  aria-label="Sekmeyi kapat"
                  title="Kapat (orta tık)"
                  onClick={(e) => {
                    e.stopPropagation();
                    onClose(tab.id);
                  }}
                  className={`flex h-4 w-4 shrink-0 items-center justify-center rounded hover:bg-[var(--tv-elevated)] ${
                    active ? 'opacity-80' : 'opacity-0 group-hover:opacity-80'
                  }`}
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
          );
        })}
        {dragId && dropBefore === null && <span className="mb-1 h-5 w-0.5 shrink-0 rounded bg-[var(--tv-accent)]" />}
      </div>
      <button
        type="button"
        onClick={() => onDuplicate(activeTabId)}
        disabled={tabs.length >= MAX_CHART_TABS}
        title="Yeni sekme (aynı yerleşim)"
        aria-label="Yeni sekme"
        className="mb-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded text-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)] disabled:opacity-40"
      >
        <Plus className="h-3.5 w-3.5" />
      </button>

      {menu &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            data-modal="true"
            style={{ left: Math.min(menu.x, window.innerWidth - 200), top: menu.y }}
            className="fixed z-[200] w-48 rounded-md border border-[var(--tv-border)] bg-[var(--tv-panel)] py-1 shadow-2xl"
          >
            <button
              type="button"
              className={itemCls}
              disabled={tabs.length >= MAX_CHART_TABS}
              onClick={() => {
                onDuplicate(menu.tabId);
                setMenu(null);
              }}
            >
              Sekmeyi çoğalt
            </button>
            <button
              type="button"
              className={itemCls}
              disabled={!canClose}
              onClick={() => {
                onClose(menu.tabId);
                setMenu(null);
              }}
            >
              Kapat
            </button>
            <button
              type="button"
              className={itemCls}
              disabled={!canClose}
              onClick={() => {
                onCloseOthers(menu.tabId);
                setMenu(null);
              }}
            >
              Diğer sekmeleri kapat
            </button>
          </div>,
          document.body,
        )}
    </div>
  );
}
