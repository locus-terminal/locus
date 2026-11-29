import {
  isSupportedSymbol,
  TIMEFRAME_SECONDS,
} from '../../constants/symbols.ts';
import type { SymbolId, Timeframe } from '../../types/market.ts';
import { stripDangerousKeys } from './sanitize.ts';
import { appStorage } from '../../services/persist.ts';

export const CHART_LAYOUT_STORAGE_KEY = 'tv_chart_layout_v1';

export type ChartLayoutId =
  | '1x1'
  | '2-cols'
  | '2-rows'
  | '3-cols'
  | '3-rows'
  | '1-left-2-right'
  | '2-left-1-right'
  | '1-top-2-bottom'
  | '2-top-1-bottom'
  | '2x2'
  | '4-rows'
  | '4-cols'
  | '1-left-3-right'
  | '3-left-1-right'
  | '1-top-3-bottom'
  | '3-top-1-bottom'
  | '1-top-1-mid-2-bottom';

export interface LayoutSyncOptions {
  symbol: boolean;
  interval: boolean;
  crosshair: boolean;
  timeRange: boolean;
}

// [W1-C | grafik türü] Kullanıcı yalnız Mum + Çizgi istedi; tür bölme başına layout'ta saklanır.
export type ChartType = 'candles' | 'line';

export function isChartType(value: unknown): value is ChartType {
  return value === 'candles' || value === 'line';
}

export interface ChartPaneConfig {
  id: string;
  symbol: SymbolId;
  timeframe: Timeframe;
  /** [W1-C | grafik türü] Eksikse 'candles' (eski kayıtlarla geriye uyumlu). */
  chartType?: ChartType;
}

export interface ChartLayoutState {
  layoutId: ChartLayoutId;
  activePaneId: string;
  panes: ChartPaneConfig[];
  sync: LayoutSyncOptions;
}

export interface LayoutGridArea {
  /** 1-based CSS grid column start */
  colStart: number;
  colSpan: number;
  /** 1-based CSS grid row start */
  rowStart: number;
  rowSpan: number;
}

export interface ChartLayoutMeta {
  id: ChartLayoutId;
  label: string;
  paneCount: 1 | 2 | 3 | 4;
  cols: number;
  rows: number;
  areas: readonly LayoutGridArea[];
}

export interface ChartLayoutGroup {
  count: 1 | 2 | 3 | 4;
  label: string;
  layouts: readonly ChartLayoutMeta[];
}

export const LAYOUT_GROUPS: readonly ChartLayoutGroup[] = [
  {
    count: 1,
    label: '1',
    layouts: [
      {
        id: '1x1',
        label: 'Tek grafik',
        paneCount: 1,
        cols: 1,
        rows: 1,
        areas: [{ colStart: 1, colSpan: 1, rowStart: 1, rowSpan: 1 }],
      },
    ],
  },
  {
    count: 2,
    label: '2',
    layouts: [
      {
        id: '2-cols',
        label: '2 sütun',
        paneCount: 2,
        cols: 2,
        rows: 1,
        areas: [
          { colStart: 1, colSpan: 1, rowStart: 1, rowSpan: 1 },
          { colStart: 2, colSpan: 1, rowStart: 1, rowSpan: 1 },
        ],
      },
      {
        id: '2-rows',
        label: '2 satır',
        paneCount: 2,
        cols: 1,
        rows: 2,
        areas: [
          { colStart: 1, colSpan: 1, rowStart: 1, rowSpan: 1 },
          { colStart: 1, colSpan: 1, rowStart: 2, rowSpan: 1 },
        ],
      },
    ],
  },
  {
    count: 3,
    label: '3',
    layouts: [
      {
        id: '3-cols',
        label: '3 sütun',
        paneCount: 3,
        cols: 3,
        rows: 1,
        areas: [
          { colStart: 1, colSpan: 1, rowStart: 1, rowSpan: 1 },
          { colStart: 2, colSpan: 1, rowStart: 1, rowSpan: 1 },
          { colStart: 3, colSpan: 1, rowStart: 1, rowSpan: 1 },
        ],
      },
      {
        id: '3-rows',
        label: '3 satır',
        paneCount: 3,
        cols: 1,
        rows: 3,
        areas: [
          { colStart: 1, colSpan: 1, rowStart: 1, rowSpan: 1 },
          { colStart: 1, colSpan: 1, rowStart: 2, rowSpan: 1 },
          { colStart: 1, colSpan: 1, rowStart: 3, rowSpan: 1 },
        ],
      },
      {
        id: '1-left-2-right',
        label: '1 sol, 2 sağ',
        paneCount: 3,
        cols: 2,
        rows: 2,
        areas: [
          { colStart: 1, colSpan: 1, rowStart: 1, rowSpan: 2 },
          { colStart: 2, colSpan: 1, rowStart: 1, rowSpan: 1 },
          { colStart: 2, colSpan: 1, rowStart: 2, rowSpan: 1 },
        ],
      },
      {
        id: '2-left-1-right',
        label: '2 sol, 1 sağ',
        paneCount: 3,
        cols: 2,
        rows: 2,
        areas: [
          { colStart: 1, colSpan: 1, rowStart: 1, rowSpan: 1 },
          { colStart: 1, colSpan: 1, rowStart: 2, rowSpan: 1 },
          { colStart: 2, colSpan: 1, rowStart: 1, rowSpan: 2 },
        ],
      },
      {
        id: '1-top-2-bottom',
        label: '1 üst, 2 alt',
        paneCount: 3,
        cols: 2,
        rows: 2,
        areas: [
          { colStart: 1, colSpan: 2, rowStart: 1, rowSpan: 1 },
          { colStart: 1, colSpan: 1, rowStart: 2, rowSpan: 1 },
          { colStart: 2, colSpan: 1, rowStart: 2, rowSpan: 1 },
        ],
      },
      {
        id: '2-top-1-bottom',
        label: '2 üst, 1 alt',
        paneCount: 3,
        cols: 2,
        rows: 2,
        areas: [
          { colStart: 1, colSpan: 1, rowStart: 1, rowSpan: 1 },
          { colStart: 2, colSpan: 1, rowStart: 1, rowSpan: 1 },
          { colStart: 1, colSpan: 2, rowStart: 2, rowSpan: 1 },
        ],
      },
    ],
  },
  {
    count: 4,
    label: '4',
    layouts: [
      {
        id: '2x2',
        label: '2x2 ızgara',
        paneCount: 4,
        cols: 2,
        rows: 2,
        areas: [
          { colStart: 1, colSpan: 1, rowStart: 1, rowSpan: 1 },
          { colStart: 2, colSpan: 1, rowStart: 1, rowSpan: 1 },
          { colStart: 1, colSpan: 1, rowStart: 2, rowSpan: 1 },
          { colStart: 2, colSpan: 1, rowStart: 2, rowSpan: 1 },
        ],
      },
      {
        id: '4-rows',
        label: '4 satır',
        paneCount: 4,
        cols: 1,
        rows: 4,
        areas: [
          { colStart: 1, colSpan: 1, rowStart: 1, rowSpan: 1 },
          { colStart: 1, colSpan: 1, rowStart: 2, rowSpan: 1 },
          { colStart: 1, colSpan: 1, rowStart: 3, rowSpan: 1 },
          { colStart: 1, colSpan: 1, rowStart: 4, rowSpan: 1 },
        ],
      },
      {
        id: '4-cols',
        label: '4 sütun',
        paneCount: 4,
        cols: 4,
        rows: 1,
        areas: [
          { colStart: 1, colSpan: 1, rowStart: 1, rowSpan: 1 },
          { colStart: 2, colSpan: 1, rowStart: 1, rowSpan: 1 },
          { colStart: 3, colSpan: 1, rowStart: 1, rowSpan: 1 },
          { colStart: 4, colSpan: 1, rowStart: 1, rowSpan: 1 },
        ],
      },
      {
        id: '1-left-3-right',
        label: '1 sol, 3 sağ',
        paneCount: 4,
        cols: 2,
        rows: 3,
        areas: [
          { colStart: 1, colSpan: 1, rowStart: 1, rowSpan: 3 },
          { colStart: 2, colSpan: 1, rowStart: 1, rowSpan: 1 },
          { colStart: 2, colSpan: 1, rowStart: 2, rowSpan: 1 },
          { colStart: 2, colSpan: 1, rowStart: 3, rowSpan: 1 },
        ],
      },
      {
        id: '3-left-1-right',
        label: '3 sol, 1 sağ',
        paneCount: 4,
        cols: 2,
        rows: 3,
        areas: [
          { colStart: 1, colSpan: 1, rowStart: 1, rowSpan: 1 },
          { colStart: 1, colSpan: 1, rowStart: 2, rowSpan: 1 },
          { colStart: 1, colSpan: 1, rowStart: 3, rowSpan: 1 },
          { colStart: 2, colSpan: 1, rowStart: 1, rowSpan: 3 },
        ],
      },
      {
        id: '1-top-3-bottom',
        label: '1 üst, 3 alt',
        paneCount: 4,
        cols: 3,
        rows: 2,
        areas: [
          { colStart: 1, colSpan: 3, rowStart: 1, rowSpan: 1 },
          { colStart: 1, colSpan: 1, rowStart: 2, rowSpan: 1 },
          { colStart: 2, colSpan: 1, rowStart: 2, rowSpan: 1 },
          { colStart: 3, colSpan: 1, rowStart: 2, rowSpan: 1 },
        ],
      },
      {
        id: '3-top-1-bottom',
        label: '3 üst, 1 alt',
        paneCount: 4,
        cols: 3,
        rows: 2,
        areas: [
          { colStart: 1, colSpan: 1, rowStart: 1, rowSpan: 1 },
          { colStart: 2, colSpan: 1, rowStart: 1, rowSpan: 1 },
          { colStart: 3, colSpan: 1, rowStart: 1, rowSpan: 1 },
          { colStart: 1, colSpan: 3, rowStart: 2, rowSpan: 1 },
        ],
      },
      {
        id: '1-top-1-mid-2-bottom',
        label: '1 üst, 1 orta, 2 alt',
        paneCount: 4,
        cols: 2,
        rows: 3,
        areas: [
          { colStart: 1, colSpan: 2, rowStart: 1, rowSpan: 1 },
          { colStart: 1, colSpan: 2, rowStart: 2, rowSpan: 1 },
          { colStart: 1, colSpan: 1, rowStart: 3, rowSpan: 1 },
          { colStart: 2, colSpan: 1, rowStart: 3, rowSpan: 1 },
        ],
      },
    ],
  },
];

export const LAYOUT_MAP: Record<ChartLayoutId, ChartLayoutMeta> = Object.fromEntries(
  LAYOUT_GROUPS.flatMap((group) => group.layouts.map((layout) => [layout.id, layout]))
) as Record<ChartLayoutId, ChartLayoutMeta>;

export function isChartLayoutId(value: unknown): value is ChartLayoutId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(LAYOUT_MAP, value);
}

export function isSupportedTimeframe(value: unknown): value is Timeframe {
  return (
    typeof value === 'string' &&
    Object.prototype.hasOwnProperty.call(TIMEFRAME_SECONDS, value)
  );
}

export function getLayoutMeta(id: ChartLayoutId): ChartLayoutMeta {
  return LAYOUT_MAP[id] ?? LAYOUT_MAP['1x1'];
}

export const DEFAULT_LAYOUT_SYNC: LayoutSyncOptions = {
  symbol: false,
  interval: false,
  crosshair: true,
  timeRange: false,
};

export function createDefaultChartLayoutState(
  defaultSymbol: SymbolId = 'EURUSD',
  defaultTf: Timeframe = '15m'
): ChartLayoutState {
  return {
    layoutId: '1x1',
    activePaneId: 'pane-1',
    panes: [
      {
        id: 'pane-1',
        symbol: defaultSymbol,
        timeframe: defaultTf,
        chartType: 'candles',
      },
    ],
    sync: { ...DEFAULT_LAYOUT_SYNC },
  };
}

/**
 * Resizes the pane list to match `nextLayoutId` while preserving existing panes
 * and respecting active sync flags (`symbol`, `interval`).
 */
export function resizePanesForLayout(
  state: ChartLayoutState,
  nextLayoutId: ChartLayoutId,
  defaultSymbol: SymbolId,
  defaultTf: Timeframe
): ChartLayoutState {
  const meta = getLayoutMeta(nextLayoutId);
  const targetCount = meta.paneCount;
  const activePane =
    state.panes.find((p) => p.id === state.activePaneId) ?? state.panes[0];

  const seedSymbol: SymbolId = activePane?.symbol ?? defaultSymbol;
  const seedTf: Timeframe = activePane?.timeframe ?? defaultTf;
  // [W1-C | grafik türü] TradingView gibi yeni bölme aktif grafiğin türünü kopyalar.
  const seedType: ChartType = activePane?.chartType ?? 'candles';

  const nextPanes: ChartPaneConfig[] = [];
  const usedIds = new Set<string>();

  for (let i = 0; i < targetCount; i += 1) {
    const existing = state.panes[i];
    if (existing) {
      usedIds.add(existing.id);
      nextPanes.push({
        id: existing.id,
        symbol: state.sync.symbol ? seedSymbol : existing.symbol,
        timeframe: state.sync.interval ? seedTf : existing.timeframe,
        chartType: existing.chartType ?? 'candles',
      });
    } else {
      let idx = i + 1;
      let candidateId = `pane-${idx}`;
      while (usedIds.has(candidateId)) {
        idx += 1;
        candidateId = `pane-${idx}`;
      }
      usedIds.add(candidateId);
      nextPanes.push({
        id: candidateId,
        symbol: state.sync.symbol ? seedSymbol : defaultSymbol,
        timeframe: state.sync.interval ? seedTf : defaultTf,
        chartType: seedType,
      });
    }
  }

  const activeStillExists = nextPanes.some((p) => p.id === state.activePaneId);
  return {
    ...state,
    layoutId: meta.id,
    activePaneId: activeStillExists ? state.activePaneId : nextPanes[0].id,
    panes: nextPanes,
  };
}

const PANE_ID_RE = /^pane-[1-9][0-9]{0,2}$/;

function sanitizeSyncOptions(raw: unknown): LayoutSyncOptions {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_LAYOUT_SYNC };
  }
  const obj = raw as Record<string, unknown>;
  return {
    symbol: typeof obj.symbol === 'boolean' ? obj.symbol : DEFAULT_LAYOUT_SYNC.symbol,
    interval: typeof obj.interval === 'boolean' ? obj.interval : DEFAULT_LAYOUT_SYNC.interval,
    crosshair:
      typeof obj.crosshair === 'boolean' ? obj.crosshair : DEFAULT_LAYOUT_SYNC.crosshair,
    timeRange:
      typeof obj.timeRange === 'boolean' ? obj.timeRange : DEFAULT_LAYOUT_SYNC.timeRange,
  };
}

export function loadChartLayoutState(
  defaultSymbol: SymbolId = 'EURUSD',
  defaultTf: Timeframe = '15m'
): ChartLayoutState {
  const fallback = createDefaultChartLayoutState(defaultSymbol, defaultTf);
  if (typeof window === 'undefined' || !window.localStorage) {
    return fallback;
  }

  try {
    const rawText = appStorage.getItem(CHART_LAYOUT_STORAGE_KEY);
    if (!rawText) return fallback;
    return parseChartLayoutState(JSON.parse(rawText) as unknown, defaultSymbol, defaultTf);
  } catch {
    return fallback;
  }
}

/**
 * [SEKMELER | 2026-11-28] Ham (JSON'dan gelmiş) yerleşim nesnesini doğrular; geçersizse varsayılan.
 * loadChartLayoutState ve sekme kayıtları (chartTabs.ts) bunu kullanır.
 */
export function parseChartLayoutState(
  input: unknown,
  defaultSymbol: SymbolId = 'EURUSD',
  defaultTf: Timeframe = '15m'
): ChartLayoutState {
  const fallback = createDefaultChartLayoutState(defaultSymbol, defaultTf);
  try {
    const parsed = stripDangerousKeys(input);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return fallback;
    }

    const obj = parsed as Record<string, unknown>;
    const layoutId: ChartLayoutId = isChartLayoutId(obj.layoutId)
      ? obj.layoutId
      : fallback.layoutId;
    const sync = sanitizeSyncOptions(obj.sync);
    const meta = getLayoutMeta(layoutId);

    const rawPanes = Array.isArray(obj.panes) ? obj.panes : [];
    const sanitizedPanes: ChartPaneConfig[] = [];
    const seenIds = new Set<string>();

    for (let i = 0; i < meta.paneCount; i += 1) {
      const candidate = rawPanes[i];
      const paneObj =
        candidate && typeof candidate === 'object' && !Array.isArray(candidate)
          ? (candidate as Record<string, unknown>)
          : null;

      // [LAYOUT | spec §2] Bölme kimliği yalnız `pane-<1..999>` biçiminde kabul edilir (React key / DOM'a giden
      // serbest metin yok). Çakışmada eski kod tek bir `pane-${i + 1}` denemesi yapıyordu; o da doluysa
      // yinelenen id oluşabiliyordu → boş kimlik bulunana kadar ilerlenir.
      let id =
        paneObj && typeof paneObj.id === 'string' && PANE_ID_RE.test(paneObj.id)
          ? paneObj.id
          : `pane-${i + 1}`;
      if (seenIds.has(id)) {
        let n = i + 1;
        id = `pane-${n}`;
        while (seenIds.has(id)) {
          n += 1;
          id = `pane-${n}`;
        }
      }
      seenIds.add(id);

      const symbol: SymbolId =
        paneObj && typeof paneObj.symbol === 'string' && isSupportedSymbol(paneObj.symbol)
          ? paneObj.symbol
          : defaultSymbol;

      const timeframe: Timeframe =
        paneObj && isSupportedTimeframe(paneObj.timeframe)
          ? paneObj.timeframe
          : defaultTf;

      // [W1-C | grafik türü] Bilinmeyen değer → 'candles'.
      const chartType: ChartType =
        paneObj && isChartType(paneObj.chartType) ? paneObj.chartType : 'candles';

      sanitizedPanes.push({ id, symbol, timeframe, chartType });
    }

    const activePaneId =
      typeof obj.activePaneId === 'string' && seenIds.has(obj.activePaneId)
        ? obj.activePaneId
        : sanitizedPanes[0].id;

    return resizePanesForLayout(
      {
        layoutId,
        activePaneId,
        panes: sanitizedPanes,
        sync,
      },
      layoutId,
      defaultSymbol,
      defaultTf
    );
  } catch {
    return fallback;
  }
}

export function saveChartLayoutState(state: ChartLayoutState): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    appStorage.setItem(CHART_LAYOUT_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota or private mode errors
  }
}

// -----------------------------------------------------------------------------
// [LAYOUT | spec §2] Saf durum yardımcıları (App.tsx bunları kullanır; testler doğrudan çağırır).
// -----------------------------------------------------------------------------

export function getActivePane(state: ChartLayoutState): ChartPaneConfig {
  return state.panes.find((p) => p.id === state.activePaneId) ?? state.panes[0];
}

export function setActivePane(state: ChartLayoutState, paneId: string): ChartLayoutState {
  if (state.activePaneId === paneId) return state;
  if (!state.panes.some((p) => p.id === paneId)) return state;
  return { ...state, activePaneId: paneId };
}

/** Bölmenin sembolünü değiştirir; `sync.symbol` açıksa tüm bölmelere uygular. */
export function applySymbolToPane(
  state: ChartLayoutState,
  paneId: string,
  symbol: SymbolId
): ChartLayoutState {
  if (!isSupportedSymbol(symbol)) return state;
  let changed = false;
  const panes = state.panes.map((p) => {
    if ((state.sync.symbol || p.id === paneId) && p.symbol !== symbol) {
      changed = true;
      return { ...p, symbol };
    }
    return p;
  });
  return changed ? { ...state, panes } : state;
}

/** Bölmenin zaman aralığını değiştirir; `sync.interval` açıksa tüm bölmelere uygular. */
export function applyTimeframeToPane(
  state: ChartLayoutState,
  paneId: string,
  timeframe: Timeframe
): ChartLayoutState {
  if (!isSupportedTimeframe(timeframe)) return state;
  let changed = false;
  const panes = state.panes.map((p) => {
    if ((state.sync.interval || p.id === paneId) && p.timeframe !== timeframe) {
      changed = true;
      return { ...p, timeframe };
    }
    return p;
  });
  return changed ? { ...state, panes } : state;
}

/**
 * Senkron seçeneğini değiştirir. TradingView gibi Sembol / Zaman aralığı senkronu açılınca aktif
 * bölmenin değeri anında tüm bölmelere yayılır.
 */
export function toggleLayoutSync(
  state: ChartLayoutState,
  key: keyof LayoutSyncOptions
): ChartLayoutState {
  const sync: LayoutSyncOptions = { ...state.sync, [key]: !state.sync[key] };
  let next: ChartLayoutState = { ...state, sync };
  const active = getActivePane(state);
  if (key === 'symbol' && sync.symbol) {
    next = {
      ...next,
      panes: next.panes.map((p) => (p.symbol === active.symbol ? p : { ...p, symbol: active.symbol })),
    };
  }
  if (key === 'interval' && sync.interval) {
    next = {
      ...next,
      panes: next.panes.map((p) =>
        p.timeframe === active.timeframe ? p : { ...p, timeframe: active.timeframe }
      ),
    };
  }
  return next;
}

/** [W1-C | grafik türü] Yalnız verilen bölmenin türünü değiştirir (senkron sembol/TF'den bağımsız). */
export function applyChartTypeToPane(
  state: ChartLayoutState,
  paneId: string,
  chartType: ChartType
): ChartLayoutState {
  if (!isChartType(chartType)) return state;
  let changed = false;
  const panes = state.panes.map((p) => {
    if (p.id === paneId && (p.chartType ?? 'candles') !== chartType) {
      changed = true;
      return { ...p, chartType };
    }
    return p;
  });
  return changed ? { ...state, panes } : state;
}

export function getPaneChartType(state: ChartLayoutState | undefined, paneId: string): ChartType {
  const pane = state?.panes.find((p) => p.id === paneId);
  return pane?.chartType ?? 'candles';
}
