// [SEKMELER | 2026-11-28] Grafik sekmeleri: her sekme kendi yerleşimini (bölmeler, sembol, zaman
// dilimi, grafik türü, senkron) tutar. Sekmeler etkin layout'a (çalışma alanına) bağlı saklanır
// (`tv_chart_tabs_v1`, persist.ts'te layout kapsamlı). Etkin sekmenin yerleşimi geriye uyum için ayrıca
// `tv_chart_layout_v1`'e de yazılır (App.tsx).
// [2026-11-28] v2: sekmeler GLOBAL (`tv_chart_tabs_v2`) ve her sekme bir layout'a (workspaceId) bağlı.
// Bir sekmede layout değiştirmek yalnız o sekmeyi etkiler; çizimler / göstergeler o layout'a özeldir.
import { appStorage, getScopedItem, getWorkspaces } from '../../services/persist.ts';
import type { SymbolId, Timeframe } from '../../types/market.ts';
import {
  applySymbolToPane,
  getActivePane,
  loadChartLayoutState,
  parseChartLayoutState,
  type ChartLayoutState,
} from './chartLayout.ts';

export const CHART_TABS_STORAGE_KEY = 'tv_chart_tabs_v2';
const LEGACY_TABS_KEY = 'tv_chart_tabs_v1';
const MAX_TABS = 20;
const TAB_ID_RE = /^tab-[a-z0-9]{1,24}$/;

export interface ChartTab {
  id: string;
  /** Sekmenin bağlı olduğu layout (persist.ts çalışma alanı). */
  workspaceId: string;
  layout: ChartLayoutState;
}

export interface ChartTabsState {
  activeTabId: string;
  tabs: ChartTab[];
}

let seq = 0;
export function newTabId(): string {
  seq += 1;
  return `tab-${Date.now().toString(36)}${seq.toString(36)}`;
}

export function loadChartTabsState(defaultSymbol: SymbolId, defaultTf: Timeframe): ChartTabsState {
  const ws = getWorkspaces();
  const validWs = new Set(ws.items.map((i) => i.id));
  try {
    // v2 yoksa: etkin layout'un eski (layout içi) sekmeleri taşınır.
    const raw = appStorage.getItem(CHART_TABS_STORAGE_KEY) ?? getScopedItem(ws.activeId, LEGACY_TABS_KEY);
    if (raw) {
      const obj = JSON.parse(raw) as unknown;
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
        const rec = obj as Record<string, unknown>;
        const rawTabs = Array.isArray(rec.tabs) ? rec.tabs.slice(0, MAX_TABS) : [];
        const seen = new Set<string>();
        const tabs: ChartTab[] = [];
        for (const t of rawTabs) {
          if (!t || typeof t !== 'object' || Array.isArray(t)) continue;
          const tr = t as Record<string, unknown>;
          let id = typeof tr.id === 'string' && TAB_ID_RE.test(tr.id) ? tr.id : newTabId();
          if (seen.has(id)) id = newTabId();
          seen.add(id);
          const workspaceId =
            typeof tr.workspaceId === 'string' && validWs.has(tr.workspaceId) ? tr.workspaceId : ws.activeId;
          tabs.push({ id, workspaceId, layout: parseChartLayoutState(tr.layout, defaultSymbol, defaultTf) });
        }
        if (tabs.length > 0) {
          const activeTabId =
            typeof rec.activeTabId === 'string' && seen.has(rec.activeTabId) ? rec.activeTabId : tabs[0].id;
          return { activeTabId, tabs };
        }
      }
    }
  } catch {
    // bozuk kayıt: tek sekmeyle başla
  }
  // İlk açılış / eski kayıt: mevcut tek yerleşim ilk sekme olur.
  const id = newTabId();
  return { activeTabId: id, tabs: [{ id, workspaceId: ws.activeId, layout: loadChartLayoutState(defaultSymbol, defaultTf) }] };
}

export function saveChartTabsState(state: ChartTabsState): void {
  try {
    appStorage.setItem(CHART_TABS_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // depolama kapalı
  }
}

export function getActiveTab(state: ChartTabsState): ChartTab {
  return state.tabs.find((t) => t.id === state.activeTabId) ?? state.tabs[0];
}

export function updateActiveTabLayout(
  state: ChartTabsState,
  updater: (prev: ChartLayoutState) => ChartLayoutState,
): ChartTabsState {
  const active = getActiveTab(state);
  const next = updater(active.layout);
  if (next === active.layout) return state;
  return { ...state, tabs: state.tabs.map((t) => (t.id === active.id ? { ...t, layout: next } : t)) };
}

/**
 * Yeni sekme: kaynak sekmenin yerleşiminin kopyası (aynı bölmeler, zaman dilimleri, senkron), istenirse
 * aktif bölmede verilen sembolle. Kaynak sekmenin hemen sağına eklenir ve etkin olur.
 */
export function openTabFrom(state: ChartTabsState, sourceTabId: string, symbol?: SymbolId): ChartTabsState {
  if (state.tabs.length >= MAX_TABS) return state;
  const idx = Math.max(0, state.tabs.findIndex((t) => t.id === sourceTabId));
  const src = state.tabs[idx] ?? getActiveTab(state);
  let layout: ChartLayoutState = JSON.parse(JSON.stringify(src.layout)) as ChartLayoutState;
  if (symbol) layout = applySymbolToPane(layout, getActivePane(layout).id, symbol);
  const id = newTabId();
  const tabs = [...state.tabs];
  tabs.splice(idx + 1, 0, { id, workspaceId: src.workspaceId, layout });
  return { activeTabId: id, tabs };
}

export function closeTab(state: ChartTabsState, tabId: string): ChartTabsState {
  if (state.tabs.length <= 1) return state;
  const idx = state.tabs.findIndex((t) => t.id === tabId);
  if (idx === -1) return state;
  const tabs = state.tabs.filter((t) => t.id !== tabId);
  const activeTabId =
    state.activeTabId === tabId ? tabs[Math.min(idx, tabs.length - 1)].id : state.activeTabId;
  return { activeTabId, tabs };
}

export function moveTab(state: ChartTabsState, tabId: string, beforeTabId: string | null): ChartTabsState {
  const tab = state.tabs.find((t) => t.id === tabId);
  if (!tab || tabId === beforeTabId) return state;
  const rest = state.tabs.filter((t) => t.id !== tabId);
  const at = beforeTabId === null ? rest.length : rest.findIndex((t) => t.id === beforeTabId);
  rest.splice(at === -1 ? rest.length : at, 0, tab);
  return { ...state, tabs: rest };
}

export const MAX_CHART_TABS = MAX_TABS;

/** Etkin sekmenin layout'unu değiştir (yerleşim verilen değerle değişir). */
export function setActiveTabWorkspace(state: ChartTabsState, workspaceId: string, layout: ChartLayoutState): ChartTabsState {
  const active = getActiveTab(state);
  return { ...state, tabs: state.tabs.map((t) => (t.id === active.id ? { ...t, workspaceId, layout } : t)) };
}
