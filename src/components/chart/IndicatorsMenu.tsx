// Grafik üst çubuğunda "Göstergeler" (ƒx) düğmesi + açılır menü.
// [W1-D | registry] Liste artık `INDICATOR_REGISTRY`'den gelir (Session Boxes, Δ IPDA ve yerel eklentiler);
// arama korunur. Ayar store'ları global olduğu için ekle/kaldır tüm bölmelere yansır.

// [PINE | 2026-11-28] Kullanıcının Pine scriptleri de bu menüden eklenir/kaldırılır.
import { pineActions, requestOpenPineEditor, usePineScripts } from '../../pine/scriptsStore.ts';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Check, Plus, Search } from 'lucide-react';
import { INDICATOR_REGISTRY, subscribeAllIndicators, type IndicatorId } from '../../indicators/registry.ts';

// [W1-D | registry] Eklenmiş göstergelerin kimlik imzası (useSyncExternalStore için kararlı string).
const enabledSignature = () =>
  INDICATOR_REGISTRY.filter((d) => d.isEnabled())
    .map((d) => d.id)
    .join(',');

export function IndicatorsMenu() {
  const enabledSig = useSyncExternalStore(subscribeAllIndicators, enabledSignature, enabledSignature);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const q = query.trim().toLowerCase();
  const list = INDICATOR_REGISTRY.filter(
    (i) => !q || i.name.toLowerCase().includes(q) || i.description.toLowerCase().includes(q)
  );
  const pineScripts = usePineScripts().filter((p) => !q || p.name.toLowerCase().includes(q));
  const enabledIds = new Set(enabledSig ? enabledSig.split(',') : []);
  const isAdded = (id: IndicatorId) => enabledIds.has(id);
  const toggle = (id: IndicatorId) => {
    const d = INDICATOR_REGISTRY.find((x) => x.id === id);
    if (d) d.setEnabled(!d.isEnabled());
  };

  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        title="Göstergeler"
        aria-label="Göstergeler"
        data-indicators-button="true"
        className={`flex h-7 shrink-0 items-center gap-1 rounded px-2 text-xs font-medium whitespace-nowrap transition-colors ${
          open
            ? 'bg-[var(--tv-elevated)] text-[var(--tv-text)]'
            : 'text-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)]'
        }`}
      >
        <span aria-hidden="true" className="font-serif text-[14px] leading-none italic">
          ƒ<span className="text-[10px] not-italic">x</span>
        </span>
        <span className="hidden lg:inline">Göstergeler</span>
      </button>

      {open && (
        <div
          role="menu"
          aria-label="Göstergeler"
          data-modal="true"
          className="absolute top-full left-0 z-50 mt-1.5 w-80 rounded-md border border-[var(--tv-border)] bg-[var(--tv-panel)] py-2 text-xs shadow-2xl"
        >
          <div className="px-3 pb-2">
            <div className="flex items-center gap-2 rounded border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2">
              <Search className="h-3.5 w-3.5 text-[var(--tv-text-muted)]" />
              <input
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Ara"
                className="h-7 w-full bg-transparent text-xs text-[var(--tv-text)] outline-none"
              />
            </div>
          </div>
          <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--tv-text-muted)]">
            Komut dosyaları
          </div>
          {list.length === 0 && pineScripts.length === 0 && <div className="px-3 py-2 text-[var(--tv-text-muted)]">Sonuç yok</div>}
          {list.map((ind) => {
            const added = isAdded(ind.id);
            return (
              <button
                key={ind.id}
                type="button"
                role="menuitemcheckbox"
                aria-checked={added}
                onClick={() => toggle(ind.id)}
                title={added ? 'Grafikten kaldırmak için tıklayın' : 'Grafiğe ekle'}
                data-indicator-menu-item={ind.id}
                className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left transition-colors hover:bg-[var(--tv-elevated)]"
              >
                <span className="min-w-0">
                  <span className="block text-[13px] font-medium text-[var(--tv-text)]">{ind.name}</span>
                  <span className="block truncate text-[11px] text-[var(--tv-text-muted)]">{ind.description}</span>
                </span>
                <span
                  className={`inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium ${
                    added ? 'bg-[var(--tv-accent)]/15 text-[var(--tv-accent)]' : 'text-[var(--tv-text-muted)]'
                  }`}
                >
                  {added ? <Check className="h-3 w-3" /> : <Plus className="h-3 w-3" />}
                  {added ? 'Eklendi' : 'Ekle'}
                </span>
              </button>
            );
          })}
          <div className="mt-1 flex items-center justify-between px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--tv-text-muted)]">
            <span>Pine scriptlerim</span>
            <button
              type="button"
              onClick={() => {
                requestOpenPineEditor();
                setOpen(false);
              }}
              className="normal-case tracking-normal text-[var(--tv-accent)] hover:underline"
            >
              Editörü aç
            </button>
          </div>
          {pineScripts.map((p) => (
            <button
              key={p.id}
              type="button"
              role="menuitemcheckbox"
              aria-checked={p.enabled}
              onClick={() => pineActions.setEnabled(p.id, !p.enabled)}
              onDoubleClick={() => {
                requestOpenPineEditor(p.id);
                setOpen(false);
              }}
              title={p.enabled ? 'Grafikten kaldır (çift tık: düzenle)' : 'Grafiğe ekle (çift tık: düzenle)'}
              className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left transition-colors hover:bg-[var(--tv-elevated)]"
            >
              <span className="min-w-0 truncate text-[13px] font-medium text-[var(--tv-text)]">{p.name}</span>
              <span
                className={`inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium ${
                  p.enabled ? 'bg-[var(--tv-accent)]/15 text-[var(--tv-accent)]' : 'text-[var(--tv-text-muted)]'
                }`}
              >
                {p.enabled ? <Check className="h-3 w-3" /> : <Plus className="h-3 w-3" />}
                {p.enabled ? 'Eklendi' : 'Ekle'}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
