import { useSyncExternalStore } from 'react';
import type { DrawingToolType } from '../../types/market.ts';
import { appStorage } from '../../services/persist.ts';

export const DRAWINGS_TOOLBAR_STORAGE_KEY = 'tv_terminal_drawings_toolbar_v1';

export interface FloatingToolbarPosition {
  x: number;
  y: number;
}

export interface DrawingsToolbarState {
  panelCollapsed: boolean;
  favoriteTools: DrawingToolType[];
  floatingPos: FloatingToolbarPosition;
  floatingVisible: boolean;
}

const VALID_DRAWING_TOOLS = new Set<DrawingToolType>([
  'cursor',
  'crosshair',
  'trendline',
  'ray',
  'hray',
  'hline',
  'vline',
  'fib_retracement',
  'fib_extension',
  'rectangle',
  'brush',
  'text',
  'measure',
  'zoom',
  'long_position',
  'short_position',
]);

const DEFAULT_FAVORITE_TOOLS: DrawingToolType[] = [
  'trendline',
  'hline',
  'fib_retracement',
  'rectangle',
];

const DEFAULT_STATE: DrawingsToolbarState = {
  panelCollapsed: false,
  favoriteTools: DEFAULT_FAVORITE_TOOLS,
  floatingPos: { x: 16, y: 56 },
  floatingVisible: false,
};

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function sanitizeState(raw: unknown): DrawingsToolbarState {
  if (!raw || typeof raw !== 'object') {
    return {
      panelCollapsed: DEFAULT_STATE.panelCollapsed,
      favoriteTools: [...DEFAULT_STATE.favoriteTools],
      floatingPos: { ...DEFAULT_STATE.floatingPos },
      floatingVisible: DEFAULT_STATE.floatingVisible,
    };
  }

  const obj = raw as Record<string, unknown>;

  const panelCollapsed =
    typeof obj.panelCollapsed === 'boolean'
      ? obj.panelCollapsed
      : DEFAULT_STATE.panelCollapsed;

  const floatingVisible =
    typeof obj.floatingVisible === 'boolean'
      ? obj.floatingVisible
      : DEFAULT_STATE.floatingVisible;

  let favoriteTools: DrawingToolType[] = [...DEFAULT_STATE.favoriteTools];
  if (Array.isArray(obj.favoriteTools)) {
    const deduped: DrawingToolType[] = [];
    for (const item of obj.favoriteTools) {
      if (
        typeof item === 'string' &&
        VALID_DRAWING_TOOLS.has(item as DrawingToolType) &&
        !deduped.includes(item as DrawingToolType)
      ) {
        deduped.push(item as DrawingToolType);
      }
    }
    favoriteTools = deduped;
  }

  const rawPos = obj.floatingPos as Record<string, unknown> | undefined;
  const floatingPos: FloatingToolbarPosition =
    rawPos &&
    typeof rawPos === 'object' &&
    isFiniteNumber(rawPos.x) &&
    isFiniteNumber(rawPos.y)
      ? {
          x: Math.max(0, Math.round(rawPos.x)),
          y: Math.max(0, Math.round(rawPos.y)),
        }
      : { ...DEFAULT_STATE.floatingPos };

  return {
    panelCollapsed,
    favoriteTools,
    floatingPos,
    floatingVisible,
  };
}

function statesEqual(a: DrawingsToolbarState, b: DrawingsToolbarState): boolean {
  if (
    a.panelCollapsed !== b.panelCollapsed ||
    a.floatingVisible !== b.floatingVisible ||
    a.floatingPos.x !== b.floatingPos.x ||
    a.floatingPos.y !== b.floatingPos.y ||
    a.favoriteTools.length !== b.favoriteTools.length
  ) {
    return false;
  }
  for (let i = 0; i < a.favoriteTools.length; i++) {
    if (a.favoriteTools[i] !== b.favoriteTools[i]) return false;
  }
  return true;
}

function readFromStorage(rawJson?: string | null): DrawingsToolbarState {
  if (typeof window === 'undefined') {
    return DEFAULT_STATE;
  }
  try {
    const raw =
      rawJson !== undefined
        ? rawJson
        : appStorage.getItem(DRAWINGS_TOOLBAR_STORAGE_KEY);
    if (!raw) {
      return sanitizeState(null);
    }
    return sanitizeState(JSON.parse(raw));
  } catch {
    return sanitizeState(null);
  }
}

let currentState: DrawingsToolbarState = readFromStorage();
const listeners = new Set<() => void>();
let storageListenerAttached = false;

function ensureStorageListener(): void {
  if (storageListenerAttached || typeof window === 'undefined') return;
  storageListenerAttached = true;

  window.addEventListener('storage', (e: StorageEvent) => {
    if (e.key !== null && e.key !== DRAWINGS_TOOLBAR_STORAGE_KEY) return;
    const next = readFromStorage(e.newValue);
    if (!statesEqual(currentState, next)) {
      currentState = next;
      emitChange();
    }
  });
}

function emitChange(): void {
  for (const listener of listeners) {
    listener();
  }
}

function commitState(next: DrawingsToolbarState): void {
  const sanitized = sanitizeState(next);
  if (statesEqual(currentState, sanitized)) return;
  currentState = sanitized;

  if (typeof window !== 'undefined') {
    try {
      appStorage.setItem(
        DRAWINGS_TOOLBAR_STORAGE_KEY,
        JSON.stringify(sanitized),
      );
    } catch {
      // Ignore quota / privacy mode errors
    }
  }

  emitChange();
}

export function subscribeDrawingsToolbar(listener: () => void): () => void {
  ensureStorageListener();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getDrawingsToolbarSnapshot(): DrawingsToolbarState {
  ensureStorageListener();
  return currentState;
}

function getServerSnapshot(): DrawingsToolbarState {
  return DEFAULT_STATE;
}

export function useDrawingsToolbarStore(): DrawingsToolbarState {
  return useSyncExternalStore(
    subscribeDrawingsToolbar,
    getDrawingsToolbarSnapshot,
    getServerSnapshot,
  );
}

export function setPanelCollapsed(collapsed: boolean): void {
  commitState({
    ...currentState,
    panelCollapsed: collapsed,
  });
}

export function togglePanelCollapsed(): void {
  setPanelCollapsed(!currentState.panelCollapsed);
}

export function setFloatingVisible(visible: boolean): void {
  commitState({
    ...currentState,
    floatingVisible: visible,
  });
}

export function toggleFloatingVisible(): void {
  setFloatingVisible(!currentState.floatingVisible);
}

export function setFloatingPos(pos: FloatingToolbarPosition): void {
  commitState({
    ...currentState,
    floatingPos: {
      x: Math.max(0, Math.round(pos.x)),
      y: Math.max(0, Math.round(pos.y)),
    },
  });
}

export function toggleFavoriteTool(tool: DrawingToolType): void {
  if (!VALID_DRAWING_TOOLS.has(tool)) return;
  const exists = currentState.favoriteTools.includes(tool);
  const nextFavorites = exists
    ? currentState.favoriteTools.filter((t) => t !== tool)
    : [...currentState.favoriteTools, tool];
  commitState({
    ...currentState,
    favoriteTools: nextFavorites,
  });
}

export function setFavoriteTools(tools: DrawingToolType[]): void {
  commitState({
    ...currentState,
    favoriteTools: tools,
  });
}

export function isFavoriteTool(tool: DrawingToolType): boolean {
  return currentState.favoriteTools.includes(tool);
}
