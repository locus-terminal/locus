// [W1-C | kayıtlı yerleşimler] TradingView "Kaydet ▾" benzeri, sade kayıtlı yerleşim deposu.
// Kaydedilen: layout türü, her bölmenin sembolü + TF + grafik türü, aktif bölme sırası, senkron ayarları,
// göstergelerin enabled/hidden durumu (registry). Çizimler sembol bazında zaten saklandığı için dahil DEĞİL.
// localStorage `tv_saved_layouts_v1` = { version: 1, activeId, items: SavedLayout[] }.
import { useSyncExternalStore } from 'react';
import { isSupportedSymbol } from '../../constants/symbols.ts';
import type { SymbolId, Timeframe } from '../../types/market.ts';
import { INDICATOR_REGISTRY, type IndicatorId } from '../../indicators/registry.ts';
import {
  getLayoutMeta,
  isChartLayoutId,
  isChartType,
  isSupportedTimeframe,
  type ChartLayoutId,
  type ChartLayoutState,
  type ChartPaneConfig,
  type ChartType,
  type LayoutSyncOptions,
} from './chartLayout.ts';
import { stripDangerousKeys } from './sanitize.ts';
import { appStorage } from '../../services/persist.ts';

export const SAVED_LAYOUTS_STORAGE_KEY = 'tv_saved_layouts_v1';
const MAX_ITEMS = 50;
const MAX_NAME = 48;

export interface SavedPane {
  symbol: SymbolId;
  timeframe: Timeframe;
  chartType: ChartType;
}

export interface SavedIndicatorState {
  enabled: boolean;
  hidden: boolean;
}

export interface SavedLayout {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  layoutId: ChartLayoutId;
  activeIndex: number;
  panes: SavedPane[];
  sync: LayoutSyncOptions;
  indicators: Partial<Record<IndicatorId, SavedIndicatorState>>;
}

export interface SavedLayoutsState {
  activeId: string | null;
  items: SavedLayout[];
}

// -----------------------------------------------------------------------------
// Saf dönüşümler
// -----------------------------------------------------------------------------
export function snapshotIndicators(): Partial<Record<IndicatorId, SavedIndicatorState>> {
  const out: Partial<Record<IndicatorId, SavedIndicatorState>> = {};
  for (const d of INDICATOR_REGISTRY) {
    out[d.id] = { enabled: d.isEnabled(), hidden: d.isHidden() };
  }
  return out;
}

/** Mevcut layout + gösterge durumundan kayıt içeriği (id/ad/zaman hariç). */
export function captureLayoutContent(
  state: ChartLayoutState,
  indicators: Partial<Record<IndicatorId, SavedIndicatorState>> = snapshotIndicators()
): Omit<SavedLayout, 'id' | 'name' | 'createdAt' | 'updatedAt'> {
  const activeIndex = Math.max(
    0,
    state.panes.findIndex((p) => p.id === state.activePaneId)
  );
  return {
    layoutId: state.layoutId,
    activeIndex,
    panes: state.panes.map((p) => ({
      symbol: p.symbol,
      timeframe: p.timeframe,
      chartType: p.chartType ?? 'candles',
    })),
    sync: { ...state.sync },
    indicators,
  };
}

/** Kayıtlı içerik ile mevcut durum aynı mı? ("Kaydet" düğmesinin kaydedilmemiş değişiklik göstergesi.) */
export function isLayoutDirty(saved: SavedLayout | null, state: ChartLayoutState): boolean {
  if (!saved) return false;
  const cur = captureLayoutContent(state);
  const a = { ...cur };
  const b = {
    layoutId: saved.layoutId,
    activeIndex: saved.activeIndex,
    panes: saved.panes,
    sync: saved.sync,
    indicators: saved.indicators,
  };
  // Aktif bölme kaydedilmemiş değişiklik sayılmaz (TradingView da öyle).
  return (
    JSON.stringify({ ...a, activeIndex: 0, indicators: normalizeInd(a.indicators) }) !==
    JSON.stringify({ ...b, activeIndex: 0, indicators: normalizeInd(b.indicators) })
  );
}

function normalizeInd(
  ind: Partial<Record<IndicatorId, SavedIndicatorState>>
): Record<string, SavedIndicatorState> {
  const out: Record<string, SavedIndicatorState> = {};
  for (const d of INDICATOR_REGISTRY) {
    const v = ind[d.id];
    out[d.id] = v ? { enabled: v.enabled, hidden: v.enabled ? v.hidden : false } : { enabled: false, hidden: false };
    if (!out[d.id].enabled) out[d.id].hidden = false;
  }
  return out;
}

/**
 * Kayıtlı yerleşimi mevcut layout durumuna uygular. Var olan bölme kimlikleri sırayla korunur
 * (FullChartView örnekleri yeniden mount edilmez; replay/undo durumu korunur).
 */
export function buildLayoutStateFromSaved(
  current: ChartLayoutState,
  saved: SavedLayout
): ChartLayoutState {
  const meta = getLayoutMeta(saved.layoutId);
  const reused = current.panes.slice(0, meta.paneCount).map((p) => p.id);
  const used = new Set<string>(reused);
  const panes: ChartPaneConfig[] = [];
  for (let i = 0; i < meta.paneCount; i += 1) {
    const src = saved.panes[i] ?? saved.panes[0];
    let id = reused[i];
    if (!id) {
      let n = i + 1;
      while (used.has(`pane-${n}`)) n += 1;
      id = `pane-${n}`;
      used.add(id);
    }
    panes.push({
      id,
      symbol: src?.symbol ?? 'EURUSD',
      timeframe: src?.timeframe ?? '15m',
      chartType: src?.chartType ?? 'candles',
    });
  }
  const active = panes[Math.min(Math.max(0, saved.activeIndex), panes.length - 1)] ?? panes[0];
  return {
    layoutId: meta.id,
    activePaneId: active.id,
    panes,
    sync: { ...saved.sync },
  };
}

/** Gösterge durumunu registry'ye uygular (kayıtta olmayan gösterge kaldırılır = varsayılan). */
export function applySavedIndicators(indicators: Partial<Record<IndicatorId, SavedIndicatorState>>): void {
  for (const d of INDICATOR_REGISTRY) {
    const v = indicators[d.id];
    const enabled = v?.enabled ?? false;
    if (d.isEnabled() !== enabled) d.setEnabled(enabled);
    if (enabled) {
      const hidden = v?.hidden ?? false;
      if (d.isHidden() !== hidden) d.setHidden(hidden);
    }
  }
}

function sanitizeSavedLayout(raw: unknown): SavedLayout | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  if (typeof o.id !== 'string' || o.id.length === 0 || o.id.length > 64) return null;
  if (typeof o.name !== 'string' || o.name.trim().length === 0) return null;
  if (!isChartLayoutId(o.layoutId)) return null;
  const meta = getLayoutMeta(o.layoutId);
  const rawPanes = Array.isArray(o.panes) ? o.panes : [];
  const panes: SavedPane[] = [];
  for (let i = 0; i < meta.paneCount; i += 1) {
    const p = rawPanes[i];
    const po = p && typeof p === 'object' && !Array.isArray(p) ? (p as Record<string, unknown>) : {};
    panes.push({
      symbol: typeof po.symbol === 'string' && isSupportedSymbol(po.symbol) ? po.symbol : 'EURUSD',
      timeframe: isSupportedTimeframe(po.timeframe) ? po.timeframe : '15m',
      chartType: isChartType(po.chartType) ? po.chartType : 'candles',
    });
  }
  const s = o.sync && typeof o.sync === 'object' ? (o.sync as Record<string, unknown>) : {};
  const sync: LayoutSyncOptions = {
    symbol: s.symbol === true,
    interval: s.interval === true,
    crosshair: s.crosshair !== false,
    timeRange: s.timeRange === true,
  };
  const indicators: Partial<Record<IndicatorId, SavedIndicatorState>> = {};
  const ri = o.indicators && typeof o.indicators === 'object' ? (o.indicators as Record<string, unknown>) : {};
  for (const d of INDICATOR_REGISTRY) {
    const v = ri[d.id];
    if (v && typeof v === 'object') {
      const vo = v as Record<string, unknown>;
      indicators[d.id] = { enabled: vo.enabled === true, hidden: vo.hidden === true };
    }
  }
  const now = Date.now();
  const createdAt = typeof o.createdAt === 'number' && Number.isFinite(o.createdAt) ? o.createdAt : now;
  const updatedAt = typeof o.updatedAt === 'number' && Number.isFinite(o.updatedAt) ? o.updatedAt : createdAt;
  const activeIndex =
    typeof o.activeIndex === 'number' && Number.isInteger(o.activeIndex)
      ? Math.max(0, Math.min(meta.paneCount - 1, o.activeIndex))
      : 0;
  return {
    id: o.id,
    name: o.name.trim().slice(0, MAX_NAME),
    createdAt,
    updatedAt,
    layoutId: o.layoutId,
    activeIndex,
    panes,
    sync,
    indicators,
  };
}

export function parseSavedLayouts(rawText: string | null): SavedLayoutsState {
  if (!rawText) return { activeId: null, items: [] };
  try {
    const parsed = stripDangerousKeys(JSON.parse(rawText) as unknown);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { activeId: null, items: [] };
    const o = parsed as Record<string, unknown>;
    const rawItems = Array.isArray(o.items) ? o.items : [];
    const items: SavedLayout[] = [];
    const seen = new Set<string>();
    for (const r of rawItems.slice(0, MAX_ITEMS)) {
      const it = sanitizeSavedLayout(r);
      if (it && !seen.has(it.id)) {
        seen.add(it.id);
        items.push(it);
      }
    }
    const activeId = typeof o.activeId === 'string' && seen.has(o.activeId) ? o.activeId : null;
    return { activeId, items };
  } catch {
    return { activeId: null, items: [] };
  }
}

// -----------------------------------------------------------------------------
// Store
// -----------------------------------------------------------------------------
let state: SavedLayoutsState = { activeId: null, items: [] };
let loaded = false;
const listeners = new Set<() => void>();

function ensureLoaded(): void {
  if (loaded) return;
  loaded = true;
  try {
    state = parseSavedLayouts(
      typeof localStorage !== 'undefined' ? appStorage.getItem(SAVED_LAYOUTS_STORAGE_KEY) : null
    );
  } catch {
    state = { activeId: null, items: [] };
  }
}

function commit(next: SavedLayoutsState): void {
  state = next;
  try {
    appStorage.setItem(SAVED_LAYOUTS_STORAGE_KEY, JSON.stringify({ version: 1, ...next }));
  } catch {
    // kota / gizli mod
  }
  listeners.forEach((l) => l());
}

export function getSavedLayoutsState(): SavedLayoutsState {
  ensureLoaded();
  return state;
}

export function subscribeSavedLayouts(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useSavedLayouts(): SavedLayoutsState {
  return useSyncExternalStore(subscribeSavedLayouts, getSavedLayoutsState, getSavedLayoutsState);
}

/** Test yardımcısı: bellek durumunu depodan yeniden okur. */
export function reloadSavedLayoutsForTests(): void {
  loaded = false;
  ensureLoaded();
  listeners.forEach((l) => l());
}

function newId(): string {
  return `lay-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function cleanLayoutName(name: string): string {
  return name.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME);
}

/** Yeni ad ile kaydeder ve etkin yerleşim yapar ("Farklı kaydet…"). */
export function saveLayoutAs(name: string, layoutState: ChartLayoutState): SavedLayout | null {
  ensureLoaded();
  const clean = cleanLayoutName(name);
  if (!clean) return null;
  const now = Date.now();
  const item: SavedLayout = {
    id: newId(),
    name: clean,
    createdAt: now,
    updatedAt: now,
    ...captureLayoutContent(layoutState),
  };
  const items = [item, ...state.items].slice(0, MAX_ITEMS);
  commit({ activeId: item.id, items });
  return item;
}

/** Etkin yerleşimin üzerine yazar ("Yerleşimi kaydet"). Etkin yoksa null döner (çağıran ad sorar). */
export function saveActiveLayout(layoutState: ChartLayoutState): SavedLayout | null {
  ensureLoaded();
  const active = state.items.find((i) => i.id === state.activeId);
  if (!active) return null;
  const updated: SavedLayout = {
    ...active,
    ...captureLayoutContent(layoutState),
    updatedAt: Date.now(),
  };
  commit({ activeId: active.id, items: state.items.map((i) => (i.id === active.id ? updated : i)) });
  return updated;
}

export function renameSavedLayout(id: string, name: string): boolean {
  ensureLoaded();
  const clean = cleanLayoutName(name);
  if (!clean || !state.items.some((i) => i.id === id)) return false;
  commit({
    ...state,
    items: state.items.map((i) => (i.id === id ? { ...i, name: clean, updatedAt: Date.now() } : i)),
  });
  return true;
}

export function deleteSavedLayout(id: string): void {
  ensureLoaded();
  if (!state.items.some((i) => i.id === id)) return;
  commit({
    activeId: state.activeId === id ? null : state.activeId,
    items: state.items.filter((i) => i.id !== id),
  });
}

/** Kaydı etkin yapar ve uygulanacak layout durumunu döndürür (göstergeler anında uygulanır). */
export function openSavedLayout(id: string, current: ChartLayoutState): ChartLayoutState | null {
  ensureLoaded();
  const item = state.items.find((i) => i.id === id);
  if (!item) return null;
  applySavedIndicators(item.indicators);
  commit({ ...state, activeId: id });
  return buildLayoutStateFromSaved(current, item);
}
