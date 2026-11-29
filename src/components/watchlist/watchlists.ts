// [WATCHLIST-V2 | 2026-11-28] Kullanıcı listeleri: birden çok liste, sembol ekle/çıkar,
// sürükle-bırak sıralama, sağ tıkla araya başlık. Listeler GLOBAL (her layout'ta aynı).
// Kayıt: appStorage `tv_watchlists_v2` = { activeId, lists: [{ id, name, items }] }.
import { useSyncExternalStore } from 'react';
import { ALL_SYMBOL_IDS, SYMBOL_GROUPS } from '../../constants/symbols.ts';
import type { SymbolId } from '../../types/market.ts';
import { appStorage } from '../../services/persist.ts';

export const WATCHLISTS_STORAGE_KEY = 'tv_watchlists_v2';

export type WatchItem =
  | { kind: 'symbol'; id: string; symbol: SymbolId }
  | { kind: 'section'; id: string; title: string; collapsed?: boolean };

export interface UserWatchlist {
  id: string;
  name: string;
  items: WatchItem[];
}

export interface WatchlistsState {
  activeId: string;
  lists: UserWatchlist[];
}

const SYMBOLS = new Set<string>(ALL_SYMBOL_IDS);

function uid(p: string): string {
  return `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

/** İlk liste: mevcut 30 sembol, eski grup başlıklarıyla (uygulamanın önceki görünümü). */
function defaultState(): WatchlistsState {
  const items: WatchItem[] = [];
  for (const g of SYMBOL_GROUPS) {
    items.push({ kind: 'section', id: uid('s'), title: g.label });
    for (const s of g.symbols) items.push({ kind: 'symbol', id: uid('i'), symbol: s });
  }
  const id = uid('wl');
  return { activeId: id, lists: [{ id, name: 'Listem', items }] };
}

function sanitize(raw: unknown): WatchlistsState | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Partial<WatchlistsState>;
  if (!Array.isArray(r.lists)) return null;
  const lists: UserWatchlist[] = [];
  for (const l of r.lists) {
    if (!l || typeof l.id !== 'string' || typeof l.name !== 'string' || !Array.isArray(l.items)) continue;
    const seen = new Set<string>();
    const items: WatchItem[] = [];
    for (const it of l.items as WatchItem[]) {
      if (!it || typeof it.id !== 'string') continue;
      if (it.kind === 'symbol' && SYMBOLS.has(it.symbol) && !seen.has(it.symbol)) {
        seen.add(it.symbol);
        items.push({ kind: 'symbol', id: it.id, symbol: it.symbol });
      } else if (it.kind === 'section' && typeof it.title === 'string') {
        items.push({ kind: 'section', id: it.id, title: it.title.slice(0, 40), collapsed: Boolean(it.collapsed) });
      }
    }
    lists.push({ id: l.id, name: l.name.slice(0, 40), items });
  }
  if (lists.length === 0) return null;
  const activeId = lists.some((l) => l.id === r.activeId) ? (r.activeId as string) : lists[0].id;
  return { activeId, lists };
}

// [2026-11-28] Sonradan eklenen semboller (USD pariteleri, kripto) mevcut ilk listeye bir kez,
// kendi başlıklarıyla eklenir. Kullanıcı sonra çıkarırsa geri gelmez.
// [2026-11-29] Her yeni ekleme dalgası kendi anahtarıyla bir kez çalışır (v2: metaller).
const ADDED_WAVES: ReadonlyArray<{ key: string; groups: string[] }> = [
  { key: 'tv_watchlists_added_v1', groups: ['USD', 'crypto'] },
  { key: 'tv_watchlists_added_v2', groups: ['metals'] },
];
function addNewSymbolsOnce(s: WatchlistsState): WatchlistsState {
  let out = s;
  for (const w of ADDED_WAVES) out = addGroupsOnce(out, w.key, w.groups);
  return out;
}
function addGroupsOnce(s: WatchlistsState, ADDED_KEY: string, ADDED_GROUPS: string[]): WatchlistsState {
  try {
    if (appStorage.getItem(ADDED_KEY)) return s;
    appStorage.setItem(ADDED_KEY, '1');
  } catch {
    return s;
  }
  const first = s.lists[0];
  if (!first) return s;
  const have = new Set(first.items.flatMap((it) => (it.kind === 'symbol' ? [it.symbol] : [])));
  const extra: WatchItem[] = [];
  for (const g of SYMBOL_GROUPS.filter((x) => ADDED_GROUPS.includes(x.id))) {
    const missing = g.symbols.filter((sym) => !have.has(sym));
    if (missing.length === 0) continue;
    extra.push({ kind: 'section', id: uid('s'), title: g.label });
    for (const sym of missing) extra.push({ kind: 'symbol', id: uid('i'), symbol: sym });
  }
  if (extra.length === 0) return s;
  const next = { ...s, lists: s.lists.map((l, k) => (k === 0 ? { ...l, items: [...l.items, ...extra] } : l)) };
  try {
    appStorage.setItem(WATCHLISTS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // yok say
  }
  return next;
}

function load(): WatchlistsState {
  try {
    const raw = appStorage.getItem(WATCHLISTS_STORAGE_KEY);
    if (raw) {
      const s = sanitize(JSON.parse(raw));
      if (s) return addNewSymbolsOnce(s);
    }
  } catch {
    // bozuk kayıt → varsayılan
  }
  return defaultState();
}

let state: WatchlistsState = load();
const listeners = new Set<() => void>();

function commit(next: WatchlistsState): void {
  state = next;
  try {
    appStorage.setItem(WATCHLISTS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  listeners.forEach((l) => l());
}

export function useWatchlists(): WatchlistsState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
    () => state,
  );
}

export function getActiveList(s: WatchlistsState = state): UserWatchlist {
  return s.lists.find((l) => l.id === s.activeId) ?? s.lists[0];
}

function updateActive(fn: (items: WatchItem[]) => WatchItem[]): void {
  const active = getActiveList();
  commit({
    ...state,
    lists: state.lists.map((l) => (l.id === active.id ? { ...l, items: fn(l.items) } : l)),
  });
}

export const watchlistActions = {
  setActive(id: string): void {
    if (state.lists.some((l) => l.id === id)) commit({ ...state, activeId: id });
  },
  createList(name: string): void {
    const id = uid('wl');
    const clean = name.trim().slice(0, 40) || `Liste ${state.lists.length + 1}`;
    commit({ activeId: id, lists: [...state.lists, { id, name: clean, items: [] }] });
  },
  renameList(id: string, name: string): void {
    const clean = name.trim().slice(0, 40);
    if (!clean) return;
    commit({ ...state, lists: state.lists.map((l) => (l.id === id ? { ...l, name: clean } : l)) });
  },
  deleteList(id: string): void {
    if (state.lists.length <= 1) return;
    const lists = state.lists.filter((l) => l.id !== id);
    commit({ activeId: state.activeId === id ? lists[0].id : state.activeId, lists });
  },
  addSymbol(symbol: SymbolId): void {
    updateActive((items) =>
      items.some((i) => i.kind === 'symbol' && i.symbol === symbol)
        ? items
        : [...items, { kind: 'symbol', id: uid('i'), symbol }],
    );
  },
  removeItem(itemId: string): void {
    updateActive((items) => items.filter((i) => i.id !== itemId));
  },
  /** itemId'yi beforeId'nin önüne taşır (beforeId null → sona). */
  moveItem(itemId: string, beforeId: string | null): void {
    updateActive((items) => {
      const from = items.findIndex((i) => i.id === itemId);
      if (from < 0) return items;
      const next = items.slice();
      const [moved] = next.splice(from, 1);
      const to = beforeId === null ? next.length : next.findIndex((i) => i.id === beforeId);
      next.splice(to < 0 ? next.length : to, 0, moved);
      return next;
    });
  },
  /** Başlık ekler: beforeId verilirse onun önüne, yoksa sona. */
  addSection(title: string, beforeId: string | null): void {
    const clean = title.trim().slice(0, 40);
    if (!clean) return;
    updateActive((items) => {
      const next = items.slice();
      const sec: WatchItem = { kind: 'section', id: uid('s'), title: clean };
      const at = beforeId === null ? -1 : next.findIndex((i) => i.id === beforeId);
      if (at < 0) next.push(sec);
      else next.splice(at, 0, sec);
      return next;
    });
  },
  renameSection(itemId: string, title: string): void {
    const clean = title.trim().slice(0, 40);
    if (!clean) return;
    updateActive((items) => items.map((i) => (i.id === itemId && i.kind === 'section' ? { ...i, title: clean } : i)));
  },
  toggleSection(itemId: string): void {
    updateActive((items) =>
      items.map((i) => (i.id === itemId && i.kind === 'section' ? { ...i, collapsed: !i.collapsed } : i)),
    );
  },
};

/** Görünür sembol sırası (Space ile gezinme vb. için). */
export function listSymbols(list: UserWatchlist): SymbolId[] {
  return list.items.filter((i): i is Extract<WatchItem, { kind: 'symbol' }> => i.kind === 'symbol').map((i) => i.symbol);
}
