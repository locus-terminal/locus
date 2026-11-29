// [2026-11-28] Üst çubuktaki layout menüsü ↔ App (sekmeler) köprüsü.
// App etkin sekmenin layout işlemlerini buraya kaydeder; WorkspaceMenu buradan çağırır ve durumu okur.
import { useSyncExternalStore } from 'react';

export interface TabWorkspaceApi {
  /** Etkin sekmeyi başka layout'a geçir (yalnız bu sekme). */
  switchTo(workspaceId: string): void;
  /** Yeni layout aç (copy=true ise mevcut layout'un kopyası) ve bu sekmede kullan. */
  create(name: string, copy: boolean): void;
  /** Layout'u sil; onu kullanan sekmeler kalan ilk layout'a geçer. */
  remove(workspaceId: string): void;
  /** Etkin sekmenin yerleşimini layout'a kaydet. */
  save(): void;
}

export interface TabWorkspaceState {
  workspaceId: string;
  /** Kaydedilmemiş yerleşim değişikliği var mı. */
  dirty: boolean;
  savedAt: number | null;
}

let api: TabWorkspaceApi | null = null;
let state: TabWorkspaceState = { workspaceId: 'default', dirty: false, savedAt: null };
const listeners = new Set<() => void>();

export function registerTabWorkspaceApi(next: TabWorkspaceApi | null): void {
  api = next;
}

export function publishTabWorkspaceState(next: TabWorkspaceState): void {
  if (next.workspaceId === state.workspaceId && next.dirty === state.dirty && next.savedAt === state.savedAt) return;
  state = next;
  listeners.forEach((l) => l());
}

export const tabWorkspace: TabWorkspaceApi = {
  switchTo: (id) => api?.switchTo(id),
  create: (name, copy) => api?.create(name, copy),
  remove: (id) => api?.remove(id),
  save: () => api?.save(),
};

export function useTabWorkspaceState(): TabWorkspaceState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
    () => state,
  );
}
