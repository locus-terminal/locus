// [LAYOUT'LAR | 2026-11-28] Üst çubuktaki layout (çalışma alanı) menüsü.
// Her layout kendi çizimlerini, grafik düzenini ve grafik ayarlarını ayrı tutar; göstergeler
// (Pine scriptleri, gösterge ayarları), izleme listeleri ve alarmlar tüm layout'larda ortaktır.
// [2026-11-28] v2: layout yalnız ETKİN SEKMEYE uygulanır (sayfa yenilenmez). Düğme TradingView gibi
// layout adını ve altında "Kaydet"i gösterir: ada tık = menü, Kaydet'e tık = kaydet (60 sn'de bir otomatik).
// Göstergeler de artık layout'a özel; Pine, listeler, alarmlar ortak.
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Check, ChevronDown, Copy, Pencil, Plus, Trash2 } from 'lucide-react';
import { getWorkspaces, renameWorkspace, subscribeWorkspaces } from '../../services/persist.ts';
import { tabWorkspace, useTabWorkspaceState } from '../chart/tabWorkspace.ts';

/** Eski sürümden kalma işaret (yenileme sonrası grafikte aç); App hâlâ okur. */
export const OPEN_CHART_AFTER_RELOAD = 'tv_open_chart_after_reload';

type Prompt = { mode: 'new' | 'copy' | 'rename'; id?: string; value: string } | null;

export function WorkspaceMenu() {
  const ws = useSyncExternalStore(subscribeWorkspaces, getWorkspaces, getWorkspaces);
  const tw = useTabWorkspaceState();
  const [open, setOpen] = useState(false);
  const [prompt, setPrompt] = useState<Prompt>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const active = ws.items.find((w) => w.id === tw.workspaceId) ?? ws.items[0];

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
        setPrompt(null);
        setConfirmDelete(null);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [open]);

  const submit = () => {
    if (!prompt) return;
    const name = prompt.value.trim();
    if (!name) return;
    if (prompt.mode === 'rename' && prompt.id) {
      renameWorkspace(prompt.id, name);
      setPrompt(null);
    } else {
      tabWorkspace.create(name, prompt.mode === 'copy');
      setPrompt(null);
      setOpen(false);
    }
  };

  const item = 'flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-[var(--tv-text)] hover:bg-[var(--tv-elevated)]';

  return (
    <div ref={ref} className="relative">
      <div className={`flex h-9 items-stretch rounded transition-colors ${open ? 'bg-[var(--tv-elevated)]' : 'hover:bg-[var(--tv-elevated)]'}`}>
        <div className="flex max-w-40 flex-col justify-center px-2 leading-tight">
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-haspopup="menu"
            aria-expanded={open}
            title="Bu sekmenin layout'u (çizimler, göstergeler, düzen bu layout'a özel)"
            className="truncate text-left text-xs font-semibold text-[var(--tv-text)]"
          >
            {active?.name ?? 'Layout'}
          </button>
          <button
            type="button"
            onClick={() => tabWorkspace.save()}
            title={tw.dirty ? 'Kaydedilmemiş değişiklik var · kaydet' : 'Kaydedildi (60 sn\'de bir otomatik kaydeder)'}
            className={`text-left text-[10px] ${tw.dirty ? 'font-semibold text-[var(--tv-accent)]' : 'text-[var(--tv-text-muted)]'} hover:text-[var(--tv-text)]`}
          >
            {tw.dirty ? 'Kaydet' : 'Kaydedildi'}
          </button>
        </div>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-label="Layout menüsü"
          className="flex items-center px-1 text-[var(--tv-text-muted)] hover:text-[var(--tv-text)]"
        >
          <ChevronDown className="h-3.5 w-3.5" />
        </button>
      </div>
      {open && (
        <div role="menu" data-modal="true" className="absolute top-full right-0 z-50 mt-1.5 w-64 rounded-md border border-[var(--tv-border)] bg-[var(--tv-panel)] py-1.5 shadow-2xl">
          <div className="px-3 py-1 text-[10px] font-semibold tracking-wider text-[var(--tv-text-muted)] uppercase">Layout'lar</div>
          {ws.items.map((w) => (
            <div key={w.id} className="group flex items-center hover:bg-[var(--tv-elevated)]">
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  if (w.id !== tw.workspaceId) tabWorkspace.switchTo(w.id);
                  setOpen(false);
                }}
                className="flex min-w-0 flex-1 items-center gap-2 px-3 py-1.5 text-left text-xs text-[var(--tv-text)]"
              >
                <span className="w-3.5 shrink-0">{w.id === tw.workspaceId && <Check className="h-3.5 w-3.5 text-[var(--tv-accent)]" />}</span>
                <span className="truncate">{w.name}</span>
              </button>
              {confirmDelete === w.id ? (
                <button
                  type="button"
                  onClick={() => {
                    tabWorkspace.remove(w.id);
                    setConfirmDelete(null);
                  }}
                  className="mr-2 rounded bg-[var(--tv-down)] px-1.5 py-0.5 text-[10px] text-white"
                >
                  Sil?
                </button>
              ) : (
                <span className="mr-1.5 hidden items-center gap-0.5 group-hover:flex">
                  <button type="button" title="Yeniden adlandır" onClick={() => setPrompt({ mode: 'rename', id: w.id, value: w.name })} className="rounded p-1 text-[var(--tv-text-muted)] hover:text-[var(--tv-text)]">
                    <Pencil className="h-3 w-3" />
                  </button>
                  {ws.items.length > 1 && (
                    <button type="button" title="Sil (çizimleri de silinir)" onClick={() => setConfirmDelete(w.id)} className="rounded p-1 text-[var(--tv-text-muted)] hover:text-[var(--tv-down)]">
                      <Trash2 className="h-3 w-3" />
                    </button>
                  )}
                </span>
              )}
            </div>
          ))}
          <div className="my-1 h-px bg-[var(--tv-border)]" />
          {prompt ? (
            <form
              className="flex items-center gap-1 px-2 py-1"
              onSubmit={(e) => {
                e.preventDefault();
                submit();
              }}
            >
              <input
                autoFocus
                value={prompt.value}
                onChange={(e) => setPrompt({ ...prompt, value: e.target.value })}
                onKeyDown={(e) => e.key === 'Escape' && setPrompt(null)}
                placeholder={prompt.mode === 'rename' ? 'Yeni ad' : 'Layout adı'}
                className="min-w-0 flex-1 rounded border border-[var(--tv-border)] bg-[var(--tv-bg)] px-1.5 py-1 text-xs text-[var(--tv-text)] outline-none focus:border-[var(--tv-accent)]"
              />
              <button type="submit" className="rounded bg-[var(--tv-accent)] px-2 py-1 text-xs text-white">
                {prompt.mode === 'rename' ? 'Kaydet' : 'Aç'}
              </button>
            </form>
          ) : (
            <>
              <button type="button" role="menuitem" className={item} onClick={() => setPrompt({ mode: 'new', value: '' })}>
                <Plus className="h-3.5 w-3.5 text-[var(--tv-text-muted)]" /> Yeni boş layout
              </button>
              <button type="button" role="menuitem" className={item} onClick={() => setPrompt({ mode: 'copy', value: `${active?.name ?? 'Layout'} kopya` })}>
                <Copy className="h-3.5 w-3.5 text-[var(--tv-text-muted)]" /> Bu layout'u kopyala
              </button>
            </>
          )}
          <div className="px-3 pt-1.5 text-[10px] leading-snug text-[var(--tv-text-muted)]">
            Layout yalnız bu sekmeye uygulanır. Çizimler, göstergeler ve düzen layout'a özel; Pine scriptleri, listeler ve alarmlar ortak.
          </div>
        </div>
      )}
    </div>
  );
}
