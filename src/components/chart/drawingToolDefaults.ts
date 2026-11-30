// [TOOL-DEFAULTS | 2026-11-30] Çizim aracı başına kullanıcı varsayılanı.
// "Varsayılan olarak kaydet" ya da bir şablon seçmek, o aracın bundan sonraki yeni çizimlerinin
// stilini belirler (TradingView'deki gibi; ör. çeyreklik fib ayarı yeni fib'lerde de kalır).
// Global kayıt: layout'a bağlı değil (şablonlar gibi).
import { appStorage } from '../../services/persist.ts';
import { isDangerousKey, stripDangerousKeys } from './sanitize.ts';

export const DRAWING_TOOL_DEFAULTS_STORAGE_KEY = 'tv_drawing_tool_defaults_v1';
export const DRAWING_TOOL_DEFAULTS_EVENT = 'drawing-tool-defaults:changed';

/** Bir çizime özgü (konum, içerik, durum) alanlar: varsayılan bunları asla taşımaz. */
export const TOOL_DEFAULT_EXCLUDED_KEYS: ReadonlySet<string> = new Set([
  'id',
  'type',
  'symbol',
  'price',
  'time',
  'startTime',
  'endTime',
  'startPrice',
  'endPrice',
  'extTime',
  'extPrice',
  'entryPrice',
  'targetPrice',
  'stopPrice',
  'points',
  'text',
  'createdAt',
  'updatedAt',
  'locked',
  'visible',
  'zIndex',
  'zLayer',
  // Log ölçek grafiğin o anki durumundan gelir, araç stilinden değil.
  'useLogScale',
]);

type DefaultsMap = Record<string, Record<string, unknown>>;

let cacheRaw: string | null | undefined;
let cacheMap: DefaultsMap = {};

function readAll(): DefaultsMap {
  let raw: string | null = null;
  try {
    raw = appStorage.getItem(DRAWING_TOOL_DEFAULTS_STORAGE_KEY);
  } catch {
    raw = null;
  }
  if (raw === cacheRaw) return cacheMap;
  cacheRaw = raw;
  cacheMap = {};
  if (!raw) return cacheMap;
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      for (const [type, payload] of Object.entries(parsed)) {
        if (isDangerousKey(type)) continue;
        if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
          cacheMap[type] = stripDangerousKeys(payload as Record<string, unknown>);
        }
      }
    }
  } catch {
    cacheMap = {};
  }
  return cacheMap;
}

function writeAll(next: DefaultsMap): void {
  try {
    appStorage.setItem(DRAWING_TOOL_DEFAULTS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // depolama hatası: yok say
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(DRAWING_TOOL_DEFAULTS_EVENT));
  }
}

/** Kayıtlı araç varsayılanı (yoksa null). Dönen nesneyi değiştirmeyin. */
export function loadDrawingToolDefault(type: string): Record<string, unknown> | null {
  return readAll()[type] ?? null;
}

export function hasDrawingToolDefault(type: string): boolean {
  return loadDrawingToolDefault(type) !== null;
}

/** Bir çizimin (ya da şablonun) stilini o aracın varsayılanı yapar. */
export function saveDrawingToolDefault(type: string, payload: Record<string, unknown>): void {
  if (isDangerousKey(type)) return;
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(payload)) {
    if (v === undefined || isDangerousKey(k) || TOOL_DEFAULT_EXCLUDED_KEYS.has(k)) continue;
    clean[k] = v;
  }
  // derin kopya: sonradan çizim değişse de kayıt etkilenmesin
  const copy = JSON.parse(JSON.stringify(clean)) as Record<string, unknown>;
  writeAll({ ...readAll(), [type]: copy });
}

/** Aracı fabrika ayarına döndürür. */
export function clearDrawingToolDefault(type: string): void {
  const all = { ...readAll() };
  if (!(type in all)) return;
  delete all[type];
  writeAll(all);
}

// [STACK-PREF | 2026-11-30] Araç başına görsel sıra tercihi. Kullanıcı bir aracın çizimini geriye atınca
// ("kutuyu çizginin arkasına") o aracın yeni çizimleri de en altta başlar; öne getirince tercih silinir.
export const DRAWING_STACK_PREF_STORAGE_KEY = 'tv_drawing_stack_pref_v1';

function readStackPrefs(): Record<string, 'bottom'> {
  try {
    const raw = appStorage.getItem(DRAWING_STACK_PREF_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, 'bottom'> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (!isDangerousKey(k) && v === 'bottom') out[k] = 'bottom';
    }
    return out;
  } catch {
    return {};
  }
}

export function isDrawingStackedBottom(type: string): boolean {
  return readStackPrefs()[type] === 'bottom';
}

export function setDrawingStackPref(type: string, bottom: boolean): void {
  if (isDangerousKey(type)) return;
  const all = readStackPrefs();
  if (bottom === (all[type] === 'bottom')) return;
  if (bottom) all[type] = 'bottom';
  else delete all[type];
  try {
    appStorage.setItem(DRAWING_STACK_PREF_STORAGE_KEY, JSON.stringify(all));
  } catch {
    // depolama hatası: yok say
  }
}
