// [BACKTEST | 2026-11-29] Stratejiler: ad, açıklama, kontrol listesi — oluştur/düzenle/sil.
import { useState } from 'react';
import { CheckSquare, Compass, Pencil, Plus, Trash2, X } from 'lucide-react';
import { addStrategy, deleteStrategy, newId, updateStrategy, useBacktestState } from './store.ts';
import type { BtStrategy } from './types.ts';
import { Btn, ConfirmDialog, EmptyState, Field, IconButton, Modal, cardCls, inputCls } from './ui.tsx';

function StrategyModal({ strategy, onClose }: { strategy: BtStrategy | null; onClose: () => void }) {
  const [name, setName] = useState(strategy?.name ?? '');
  const [description, setDescription] = useState(strategy?.description ?? '');
  const [items, setItems] = useState<string[]>(strategy?.checklist ?? []);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const addItem = () => {
    const t = draft.trim();
    if (!t) return;
    setItems((v) => [...v, t]);
    setDraft('');
  };
  const save = () => {
    if (!name.trim()) return setError('Strateji adı gerekli.');
    const checklist = [...items, ...(draft.trim() ? [draft.trim()] : [])].filter(Boolean);
    if (strategy) updateStrategy(strategy.id, { name: name.trim(), description: description.trim(), checklist });
    else addStrategy({ id: newId('str'), name: name.trim(), description: description.trim(), checklist, createdAt: Date.now() });
    onClose();
  };
  return (
    <Modal
      title={strategy ? 'Stratejiyi düzenle' : 'Yeni strateji'}
      onClose={onClose}
      footer={
        <>
          {error && <div className="mr-auto text-[12px] text-[var(--tv-down)]">{error}</div>}
          <Btn onClick={onClose}>Vazgeç</Btn>
          <Btn variant="primary" onClick={save}>
            Kaydet
          </Btn>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Ad" required>
          <input className={inputCls} autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="ör. Londra açılış sweep" />
        </Field>
        <Field label="Açıklama">
          <textarea
            className="min-h-[90px] w-full resize-y rounded-md border border-[var(--tv-border)] bg-[var(--tv-bg)] p-3 text-[13px] outline-none focus:border-[var(--tv-accent)]"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Kurulum, giriş/çıkış kuralları, hangi piyasa koşulunda çalışır..."
          />
        </Field>
        <div>
          <div className="mb-1.5 text-[12px] font-medium text-[var(--tv-text-muted)]">Kontrol listesi</div>
          <div className="space-y-1">
            {items.map((it, i) => (
              <div key={i} className="flex items-center gap-2 rounded-md border border-[var(--tv-border)] px-2 py-1">
                <CheckSquare className="h-3.5 w-3.5 shrink-0 text-[var(--tv-text-muted)]" />
                <input
                  className="h-7 min-w-0 flex-1 bg-transparent text-[13px] outline-none"
                  value={it}
                  onChange={(e) => setItems((v) => v.map((x, j) => (j === i ? e.target.value : x)))}
                />
                <IconButton title="Maddeyi sil" onClick={() => setItems((v) => v.filter((_, j) => j !== i))} className="h-6 w-6">
                  <X className="h-3.5 w-3.5" />
                </IconButton>
              </div>
            ))}
          </div>
          <form
            className="mt-2 flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              addItem();
            }}
          >
            <input className={inputCls} value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Yeni madde (Enter ile ekle)" />
            <Btn type="submit">
              <Plus className="h-4 w-4" />
            </Btn>
          </form>
        </div>
      </div>
    </Modal>
  );
}

export function StrategiesPage() {
  const st = useBacktestState();
  const [editing, setEditing] = useState<BtStrategy | 'new' | null>(null);
  const [del, setDel] = useState<BtStrategy | null>(null);
  const usage = (id: string) => st.sessions.filter((s) => s.strategyId === id).length;
  return (
    <div>
      <div className="mb-4 flex items-center">
        <h2 className="mr-auto text-[16px] font-semibold">Stratejiler</h2>
        <Btn variant="primary" onClick={() => setEditing('new')}>
          <Plus className="h-4 w-4" />
          Yeni strateji
        </Btn>
      </div>
      {st.strategies.length === 0 ? (
        <div className={cardCls}>
          <EmptyState icon={<Compass className="h-8 w-8" />}>Henüz strateji yok. Kurallarını ve kontrol listeni yaz, oturumlara bağla.</EmptyState>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {st.strategies.map((s) => (
            <div key={s.id} className={`${cardCls} flex flex-col p-4`}>
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[14px] font-semibold">{s.name}</div>
                  <div className="text-[11px] text-[var(--tv-text-muted)]">
                    {usage(s.id)} oturum · {s.checklist.length} madde
                  </div>
                </div>
                <IconButton title="Düzenle" onClick={() => setEditing(s)}>
                  <Pencil className="h-4 w-4" />
                </IconButton>
                <IconButton title="Sil" onClick={() => setDel(s)}>
                  <Trash2 className="h-4 w-4" />
                </IconButton>
              </div>
              {s.description && <p className="mt-2 whitespace-pre-wrap text-[13px] text-[var(--tv-text-muted)]">{s.description}</p>}
              {s.checklist.length > 0 && (
                <ul className="mt-3 space-y-1">
                  {s.checklist.map((c, i) => (
                    <li key={i} className="flex items-start gap-2 text-[13px]">
                      <CheckSquare className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--tv-accent)]" />
                      <span>{c}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </div>
      )}
      {editing && <StrategyModal strategy={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      {del && (
        <ConfirmDialog
          title="Stratejiyi sil"
          message={`"${del.name}" silinecek. Bağlı oturumlar stratejisiz kalır (işlemler silinmez).`}
          onConfirm={() => deleteStrategy(del.id)}
          onClose={() => setDel(null)}
        />
      )}
    </div>
  );
}
