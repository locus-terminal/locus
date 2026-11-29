// [BACKTEST | 2026-11-29] Sağdan açılan işlem günlüğü çekmecesi (backtest + live ortak).
import { useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, Plus, X } from 'lucide-react';
import { addTag } from './store.ts';
import { Drawer, IconButton, inputCls } from './ui.tsx';

export interface DetailRow {
  label: string;
  value: ReactNode;
}

export function JournalDrawer({
  title,
  subtitle,
  details,
  notes,
  tags,
  allTags,
  onSaveNotes,
  onSetTags,
  onPrev,
  onNext,
  onClose,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  details: DetailRow[];
  notes: string;
  tags: string[];
  allTags: string[];
  onSaveNotes: (notes: string) => void;
  onSetTags: (tags: string[]) => void;
  onPrev: (() => void) | null;
  onNext: (() => void) | null;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState(notes);
  const [newTag, setNewTag] = useState('');
  const toggle = (t: string) => onSetTags(tags.includes(t) ? tags.filter((x) => x !== t) : [...tags, t]);
  const submitTag = () => {
    const t = newTag.trim();
    if (!t) return;
    addTag(t);
    if (!tags.includes(t)) onSetTags([...tags, t]);
    setNewTag('');
  };
  const tagList = [...new Set([...allTags, ...tags])];
  return (
    <Drawer onClose={onClose}>
      <div className="flex shrink-0 items-center gap-2 border-b border-[var(--tv-border)] px-4 py-3">
        <IconButton title="Önceki işlem" onClick={() => onPrev?.()} className={onPrev ? '' : 'pointer-events-none opacity-30'}>
          <ChevronLeft className="h-4 w-4" />
        </IconButton>
        <IconButton title="Sonraki işlem" onClick={() => onNext?.()} className={onNext ? '' : 'pointer-events-none opacity-30'}>
          <ChevronRight className="h-4 w-4" />
        </IconButton>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[14px] font-semibold">{title}</div>
          {subtitle && <div className="truncate text-[11px] text-[var(--tv-text-muted)]">{subtitle}</div>}
        </div>
        <IconButton title="Kapat" onClick={onClose}>
          <X className="h-4 w-4" />
        </IconButton>
      </div>
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-4">
        <div className="grid grid-cols-2 gap-x-4 gap-y-2.5">
          {details.map((d) => (
            <div key={d.label} className="min-w-0">
              <div className="text-[11px] text-[var(--tv-text-muted)]">{d.label}</div>
              <div className="truncate text-[13px] tabular-nums">{d.value}</div>
            </div>
          ))}
        </div>
        <div>
          <div className="mb-1.5 text-[12px] font-medium text-[var(--tv-text-muted)]">Notlar</div>
          <textarea
            className="min-h-[140px] w-full resize-y rounded-md border border-[var(--tv-border)] bg-[var(--tv-bg)] p-3 text-[13px] text-[var(--tv-text)] outline-none focus:border-[var(--tv-accent)]"
            placeholder="Bu işlemde ne gördün, neden girdin, ne öğrendin?"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => {
              if (draft !== notes) onSaveNotes(draft);
            }}
          />
        </div>
        <div>
          <div className="mb-1.5 text-[12px] font-medium text-[var(--tv-text-muted)]">Etiketler</div>
          <div className="flex flex-wrap gap-1.5">
            {tagList.map((t) => {
              const on = tags.includes(t);
              return (
                <button
                  key={t}
                  type="button"
                  onClick={() => toggle(t)}
                  className={`rounded-full border px-2.5 py-1 text-[12px] transition-colors ${
                    on
                      ? 'border-[var(--tv-accent)] bg-[var(--tv-accent)]/15 text-[var(--tv-accent)]'
                      : 'border-[var(--tv-border)] text-[var(--tv-text-muted)] hover:text-[var(--tv-text)]'
                  }`}
                >
                  {t}
                </button>
              );
            })}
          </div>
          <form
            className="mt-2 flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              submitTag();
            }}
          >
            <input className={inputCls} placeholder="Yeni etiket" value={newTag} onChange={(e) => setNewTag(e.target.value)} />
            <button type="submit" title="Etiket ekle" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-[var(--tv-border)] text-[var(--tv-text-muted)] hover:text-[var(--tv-text)]">
              <Plus className="h-4 w-4" />
            </button>
          </form>
        </div>
      </div>
    </Drawer>
  );
}
