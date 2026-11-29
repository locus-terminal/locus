// [2026-11-28] Para birimi bayraklarını (SymbolBadge'deki aynı çizim) canvas'a çizilebilir resme çevirir.
// Grafikteki ekonomik olay ikonları bunu kullanır. Ek paket yok: React bileşeni bir kez gizli bir
// kökte SVG'ye render edilir, data URL olarak Image'a yüklenir, sonra önbellekten verilir.
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { CurrencyFlagCircle } from './SymbolBadge.tsx';

const cache = new Map<string, HTMLImageElement | null>();
const loadedListeners = new Set<() => void>();

/** Bir bayrak resmi yüklenince çağrılır (grafik yeniden çizilsin). */
export function onFlagImageLoaded(l: () => void): () => void {
  loadedListeners.add(l);
  return () => loadedListeners.delete(l);
}

function svgFor(code: string): string {
  const host = document.createElement('div');
  const root = createRoot(host);
  flushSync(() => root.render(createElement(CurrencyFlagCircle, { code, sizePx: 48 })));
  let svg = host.innerHTML;
  root.unmount();
  if (!svg.includes('xmlns=')) svg = svg.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
  return svg;
}

const urlCache = new Map<string, string>();
/** Bayrağın data URL'i (HTML <img> için, açılır kart). */
export function getFlagDataUrl(code: string): string {
  const key = (code || '??').toUpperCase();
  let u = urlCache.get(key);
  if (!u) {
    u = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgFor(key))}`;
    urlCache.set(key, u);
  }
  return u;
}

/** Hazırsa resmi, değilse null döndürür (yükleme başlar, bitince dinleyiciler çağrılır). */
export function getFlagImage(code: string): HTMLImageElement | null {
  const key = (code || '??').toUpperCase();
  const hit = cache.get(key);
  if (hit !== undefined) return hit && hit.complete && hit.naturalWidth > 0 ? hit : null;
  if (typeof document === 'undefined') return null;
  try {
    const img = new Image();
    img.onload = () => loadedListeners.forEach((l) => l());
    img.src = getFlagDataUrl(key);
    cache.set(key, img);
  } catch {
    cache.set(key, null);
  }
  return null;
}
