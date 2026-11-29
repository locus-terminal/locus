// [LAYOUT-WS | 2026-11-28] Kalıcı depolama: localStorage yerine IndexedDB.
// Neden: localStorage ~5 MB; çizimler (özellikle fırça) dolunca kayıt sessizce kayboluyordu.
// IndexedDB disk kotası yüzlerce MB+. Uygulama açılırken tüm kayıtlar belleğe alınır (senkron okuma
// korunur), yazmalar belleğe hemen, IndexedDB'ye toplu ve asenkron gider.
//
// Layout (çalışma alanı) kapsamı: LAYOUT_SCOPED_* ile eşleşen anahtarlar etkin layout'a göre
// `L:<layoutId>:<anahtar>` altında saklanır.
// [2026-11-28] Sekmeler artık GLOBAL; her sekme bir layout'a bağlı. Etkin sekme değişince kapsam
// (activeWorkspaceId) sayfa yenilenmeden değişir (setActiveScope) ve kapsamlı depolar yeniden okur.
// Layout'a özel: çizimler, kayıtlı yerleşim, grafik ayarları VE göstergeler.
// Ortak kalan: Pine scriptleri, izleme listeleri, alarmlar, zaman dilimi yıldızları.

const DB_NAME = 'grafik-sitesi';
const STORE = 'kv';
const WORKSPACES_KEY = 'tv_workspaces_v1';

/** Layout'a özel anahtarlar: çizimler, bölme düzeni (sembol/TF/grafik türü), grafik görünüm ayarları. */
const LAYOUT_SCOPED_PREFIXES = ['tv_chart_drawings_v1:'];
const LAYOUT_SCOPED_INDICATOR_KEYS = ['tv_session_boxes_v1', 'tv_ipda_v1'];
const LAYOUT_SCOPED_KEYS = new Set(['tv_chart_layout_v1', 'tv_chart_settings_v1', ...LAYOUT_SCOPED_INDICATOR_KEYS]);
/** Values written into a brand-new empty layout (extensions may register some). */
const EMPTY_LAYOUT_DEFAULTS: Record<string, string> = {};

/**
 * Local extensions (src/private) register their per-layout indicator keys here.
 * Must run before the extension's stores are created (import it first).
 */
export function registerLayoutScopedKeys(keys: readonly string[], emptyLayoutDefaults: Record<string, string> = {}): void {
  for (const k of keys) {
    LAYOUT_SCOPED_KEYS.add(k);
    if (!LAYOUT_SCOPED_INDICATOR_KEYS.includes(k)) LAYOUT_SCOPED_INDICATOR_KEYS.push(k);
  }
  Object.assign(EMPTY_LAYOUT_DEFAULTS, emptyLayoutDefaults);
}

export function isLayoutScoped(key: string): boolean {
  return LAYOUT_SCOPED_KEYS.has(key) || LAYOUT_SCOPED_PREFIXES.some((p) => key.startsWith(p));
}

export interface WorkspaceInfo {
  id: string;
  name: string;
  createdAt: number;
}
export interface WorkspacesState {
  activeId: string;
  items: WorkspaceInfo[];
}

const mem = new Map<string, string>();
let db: IDBDatabase | null = null;
let initialized = false;
const pending = new Map<string, string | null>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let flushPromise: Promise<void> | null = null;
let activeWorkspaceId = 'default';

export const PERSIST_ERROR_EVENT = 'persist:error';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function readAll(d: IDBDatabase): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = d.transaction(STORE, 'readonly');
    const store = tx.objectStore(STORE);
    const req = store.openCursor();
    req.onsuccess = () => {
      const cur = req.result;
      if (cur) {
        if (typeof cur.value === 'string') mem.set(String(cur.key), cur.value);
        cur.continue();
      }
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function reportError(err: unknown): void {
  console.error('[persist] kayıt hatası', err);
  try {
    window.dispatchEvent(new CustomEvent(PERSIST_ERROR_EVENT, { detail: String(err) }));
  } catch {
    // ignore
  }
}

function scheduleFlush(): void {
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    void flush();
  }, 150);
}

/** Bekleyen yazmaları IndexedDB'ye yazar. Layout değiştirmeden/yeniden yüklemeden önce beklenir. */
export function flush(): Promise<void> {
  if (!db || pending.size === 0) return flushPromise ?? Promise.resolve();
  const batch = new Map(pending);
  pending.clear();
  const d = db;
  const p = new Promise<void>((resolve) => {
    try {
      const tx = d.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      for (const [k, v] of batch) {
        if (v === null) store.delete(k);
        else store.put(v, k);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => {
        reportError(tx.error);
        resolve();
      };
      tx.onabort = () => {
        reportError(tx.error);
        resolve();
      };
    } catch (err) {
      reportError(err);
      resolve();
    }
  });
  flushPromise = p.then(() => {
    flushPromise = null;
  });
  return flushPromise;
}

function physicalKey(key: string): string {
  return isLayoutScoped(key) ? `L:${activeWorkspaceId}:${key}` : key;
}

function rawSet(k: string, v: string | null): void {
  if (v === null) mem.delete(k);
  else mem.set(k, v);
  pending.set(k, v);
  scheduleFlush();
}

/** localStorage ile aynı arayüz; uygulamadaki tüm kalıcı kayıtlar bunu kullanır. */
export const appStorage = {
  getItem(key: string): string | null {
    return mem.get(physicalKey(key)) ?? null;
  },
  setItem(key: string, value: string): void {
    rawSet(physicalKey(key), String(value));
  },
  removeItem(key: string): void {
    rawSet(physicalKey(key), null);
  },
};

// -----------------------------------------------------------------------------
// Layout (çalışma alanı) yönetimi
// -----------------------------------------------------------------------------
function newId(): string {
  return `ws_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function readWorkspaces(): WorkspacesState {
  try {
    const raw = mem.get(WORKSPACES_KEY);
    if (raw) {
      const p = JSON.parse(raw) as WorkspacesState;
      const items = Array.isArray(p.items)
        ? p.items.filter((i) => i && typeof i.id === 'string' && typeof i.name === 'string')
        : [];
      if (items.length > 0) {
        const activeId = items.some((i) => i.id === p.activeId) ? p.activeId : items[0].id;
        return { activeId, items };
      }
    }
  } catch {
    // bozuk kayıt → varsayılan
  }
  return { activeId: 'default', items: [{ id: 'default', name: 'Layout 1', createdAt: Date.now() }] };
}

let wsState: WorkspacesState = { activeId: 'default', items: [] };
const wsListeners = new Set<() => void>();

function writeWorkspaces(next: WorkspacesState): void {
  wsState = next;
  rawSet(WORKSPACES_KEY, JSON.stringify(next));
  for (const l of wsListeners) l();
}

export function getWorkspaces(): WorkspacesState {
  return wsState;
}
export function subscribeWorkspaces(l: () => void): () => void {
  wsListeners.add(l);
  return () => wsListeners.delete(l);
}

function cleanName(name: string): string {
  return name.replace(/\s+/g, ' ').trim().slice(0, 48);
}

// -----------------------------------------------------------------------------
// [2026-11-28] Sayfa yenilemeden kapsam değişimi (sekme → layout)
// -----------------------------------------------------------------------------
const scopeListeners = new Set<() => void>();

export function getActiveScope(): string {
  return activeWorkspaceId;
}
export function subscribeScope(l: () => void): () => void {
  scopeListeners.add(l);
  return () => scopeListeners.delete(l);
}

/** Etkin layout kapsamını değiştir (sekme değişimi / sekmede layout değişimi). Depolar yeniden okur. */
export function setActiveScope(id: string): void {
  if (!wsState.items.some((i) => i.id === id)) return;
  if (id === activeWorkspaceId) return;
  activeWorkspaceId = id;
  writeWorkspaces({ ...wsState, activeId: id });
  for (const l of scopeListeners) l();
}

/** Belirli bir layout'un kapsamlı anahtarını oku (kapsamı değiştirmeden). */
export function getScopedItem(wsId: string, key: string): string | null {
  return mem.get(`L:${wsId}:${key}`) ?? null;
}

/** Yeni layout ekler (yenileme yok). copyFrom verilirse o layout'un tüm kayıtları kopyalanır. Yeni id döner. */
export function addWorkspace(name: string, copyFrom: string | null): string {
  const clean = cleanName(name) || `Layout ${wsState.items.length + 1}`;
  const id = newId();
  if (copyFrom) {
    const from = `L:${copyFrom}:`;
    for (const [k, v] of [...mem]) {
      if (k.startsWith(from)) rawSet(`L:${id}:${k.slice(from.length)}`, v);
    }
  } else {
    // Empty layout: indicators that default to "on" start off here too.
    for (const [k, v] of Object.entries(EMPTY_LAYOUT_DEFAULTS)) rawSet(`L:${id}:${k}`, v);
  }
  writeWorkspaces({ activeId: wsState.activeId, items: [...wsState.items, { id, name: clean, createdAt: Date.now() }] });
  return id;
}

/** Layout'u ve kayıtlarını siler (yenileme yok). Son layout silinemez. Kalan ilk layout id'si döner. */
export function removeWorkspace(id: string): string | null {
  if (wsState.items.length <= 1) return null;
  const prefix = `L:${id}:`;
  for (const k of [...mem.keys()]) if (k.startsWith(prefix)) rawSet(k, null);
  const items = wsState.items.filter((i) => i.id !== id);
  writeWorkspaces({ activeId: id === wsState.activeId ? items[0].id : wsState.activeId, items });
  return items[0].id;
}

async function reloadInto(id: string): Promise<void> {
  writeWorkspaces({ ...wsState, activeId: id });
  await flush();
  window.location.reload();
}

/** Başka layout'a geç: mevcut her şey zaten otomatik kayıtlı; sayfa yeni layout ile yeniden yüklenir. */
export function switchWorkspace(id: string): Promise<void> {
  if (id === wsState.activeId || !wsState.items.some((i) => i.id === id)) return Promise.resolve();
  return reloadInto(id);
}

/** Yeni layout. copyCurrent=true ise mevcut layout'un çizimleri/düzeni kopyalanır. */
export function createWorkspace(name: string, copyCurrent: boolean): Promise<void> {
  const clean = cleanName(name) || `Layout ${wsState.items.length + 1}`;
  const id = newId();
  if (copyCurrent) {
    const from = `L:${wsState.activeId}:`;
    for (const [k, v] of [...mem]) {
      if (k.startsWith(from)) rawSet(`L:${id}:${k.slice(from.length)}`, v);
    }
  }
  writeWorkspaces({ activeId: wsState.activeId, items: [...wsState.items, { id, name: clean, createdAt: Date.now() }] });
  return reloadInto(id);
}

export function renameWorkspace(id: string, name: string): void {
  const clean = cleanName(name);
  if (!clean) return;
  writeWorkspaces({ ...wsState, items: wsState.items.map((i) => (i.id === id ? { ...i, name: clean } : i)) });
}

/** Layout'u ve ona ait tüm kayıtları siler. Son layout silinemez. */
export async function deleteWorkspace(id: string): Promise<void> {
  if (wsState.items.length <= 1) return;
  const prefix = `L:${id}:`;
  for (const k of [...mem.keys()]) if (k.startsWith(prefix)) rawSet(k, null);
  const items = wsState.items.filter((i) => i.id !== id);
  if (id === wsState.activeId) {
    wsState = { activeId: items[0].id, items };
    await reloadInto(items[0].id);
    return;
  }
  writeWorkspaces({ ...wsState, items });
}

// -----------------------------------------------------------------------------
// Başlatma
// -----------------------------------------------------------------------------
const MIGRATED_FLAG = 'tv_persist_migrated_v1';

/** Uygulama render edilmeden önce bir kez beklenir (main.tsx). */
export async function initPersist(): Promise<void> {
  if (initialized) return;
  initialized = true;
  try {
    db = await openDb();
    await readAll(db);
  } catch (err) {
    // IndexedDB yoksa: yalnız bellek (kayıt kalıcı olmaz) — kullanıcıya uyarı gider.
    db = null;
    reportError(err);
  }
  wsState = readWorkspaces();
  activeWorkspaceId = wsState.activeId;

  // İlk çalıştırma: eski localStorage kayıtlarını içeri al (layout'a özel olanlar ilk layout'a).
  if (!mem.has(MIGRATED_FLAG)) {
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!k || !k.startsWith('tv_')) continue;
        const v = localStorage.getItem(k);
        if (v !== null && !mem.has(physicalKey(k))) rawSet(physicalKey(k), v);
      }
    } catch {
      // localStorage erişilemezse geç
    }
    rawSet(MIGRATED_FLAG, '1');
  }
  if (!mem.has(WORKSPACES_KEY)) writeWorkspaces(wsState);

  // [2026-11-28] Göstergeler layout'a özel oldu: eski ortak ayarlar her mevcut layout'a kopyalanır
  // (kimsenin kurulu göstergesi kaybolmasın). Ortak kopya yerinde kalır (geri dönüş için).
  const IND_FLAG = 'tv_persist_indicators_scoped_v1';
  if (!mem.has(IND_FLAG)) {
    for (const key of LAYOUT_SCOPED_INDICATOR_KEYS) {
      const v = mem.get(key);
      if (v === undefined) continue;
      for (const w of wsState.items) {
        const pk = `L:${w.id}:${key}`;
        if (!mem.has(pk)) rawSet(pk, v);
      }
    }
    rawSet(IND_FLAG, '1');
  }
  window.addEventListener('beforeunload', () => {
    void flush();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') void flush();
  });
}
