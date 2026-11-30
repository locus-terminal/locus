// [W1-C | Object Tree] TradingView "Object Tree" paneli: aktif bölmenin ana serisi, göstergeleri ve çizimleri.
// - Göstergeler: INDICATOR_REGISTRY (enabled olanlar) → göz/gizle, ayarlar (requestOpenIndicatorSettings), sil.
// - Çizimler: görsel sıraya göre (en üstteki ilk) → tıkla seç, göz, kilit, sil, ↑/↓ ve sürükle-bırak ile sıra.
//   Sıra değişimi mevcut Visual order motoruyla (applyVisualOrder: bring_forward / send_backward) yapılır ve
//   tek bir undo adımı olarak FullChartView.commitDrawings'e gider.
// - Açık/kapalı durumu global (localStorage) — çoklu düzende aktif bölme değişince panel açık kalır.
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  GripVertical,
  Lock,
  LockOpen,
  Settings,
  Trash2,
  X,
} from 'lucide-react';
import type { ChartDrawing, SymbolId, Timeframe } from '../../types/market.ts';
import {
  INDICATOR_REGISTRY,
  requestOpenIndicatorSettings,
  type IndicatorDescriptor,
} from '../../indicators/registry.ts';
import { applyVisualOrder, isDrawingVisibleInTimeframe } from './drawings.ts';
import { DRAWING_TOOL_REGISTRY, renderDrawingToolIcon } from './DrawingToolbar.tsx';
import type { ChartType } from './chartLayout.ts';
import { appStorage } from '../../services/persist.ts';

// -----------------------------------------------------------------------------
// Açık/kapalı store
// -----------------------------------------------------------------------------
const OPEN_STORAGE_KEY = 'tv_object_tree_open_v1';
const listeners = new Set<() => void>();
let openState: boolean = (() => {
  try {
    return typeof localStorage !== 'undefined' && appStorage.getItem(OPEN_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
})();

export function isObjectTreeOpen(): boolean {
  return openState;
}

export function setObjectTreeOpen(open: boolean): void {
  if (openState === open) return;
  openState = open;
  try {
    appStorage.setItem(OPEN_STORAGE_KEY, open ? '1' : '0');
  } catch {
    // depolama yoksa yalnız bellek
  }
  listeners.forEach((l) => l());
}

export function toggleObjectTree(): void {
  setObjectTreeOpen(!openState);
}

function subscribeOpen(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useObjectTreeOpen(): boolean {
  return useSyncExternalStore(subscribeOpen, isObjectTreeOpen, isObjectTreeOpen);
}

// -----------------------------------------------------------------------------
// Saf yardımcılar (testli)
// -----------------------------------------------------------------------------
function zIndexOf(d: ChartDrawing): number {
  return typeof d.zIndex === 'number' && Number.isFinite(d.zIndex) ? d.zIndex : Number.MAX_SAFE_INTEGER;
}

/** drawings.ts partitionDrawingsByLayer ile aynı kural: back katmanı önce, sonra zIndex; eşitlikte dizi sırası. */
export function sortDrawingsBottomToTop(drawings: readonly ChartDrawing[]): ChartDrawing[] {
  return drawings
    .map((d, i) => ({ d, i }))
    .sort((a, b) => {
      const la = a.d.zLayer === 'front' ? 1 : 0;
      const lb = b.d.zLayer === 'front' ? 1 : 0;
      if (la !== lb) return la - lb;
      const za = zIndexOf(a.d);
      const zb = zIndexOf(b.d);
      if (za !== zb) return za - zb;
      return a.i - b.i;
    })
    .map((x) => x.d);
}

/**
 * Çizimi görsel sırada `targetBottomIdx` konumuna taşır (alttan üste sayım). Mevcut Visual order adımlarını
 * tekrarlar; back↔front katman geçişi de bir adımdır (konum değişmeden katman değişir).
 */
export function moveDrawingToVisualIndex(
  drawings: readonly ChartDrawing[],
  drawingId: string,
  targetBottomIdx: number
): ChartDrawing[] {
  let current = [...drawings];
  const n = current.length;
  const clamp = Math.max(0, Math.min(n - 1, targetBottomIdx));
  const posOf = (list: readonly ChartDrawing[]) =>
    sortDrawingsBottomToTop(list).findIndex((d) => d.id === drawingId);
  let pos = posOf(current);
  if (pos < 0 || pos === clamp) return current;
  const action = clamp > pos ? 'bring_forward' : 'send_backward';
  for (let guard = 0; guard < n * 2 + 2 && pos !== clamp; guard += 1) {
    current = applyVisualOrder(current, [drawingId], action);
    pos = posOf(current);
  }
  // Hedefe varıldı; front katmanına geçişin son adımı gerekiyorsa (aynı konum, farklı katman) değişmeden kalır.
  return current;
}

export function getDrawingDisplayName(d: ChartDrawing): string {
  const meta = DRAWING_TOOL_REGISTRY[d.type];
  const base = meta?.label ?? d.type;
  if (d.type === 'text') {
    const raw = (d as { text?: string }).text ?? '';
    const snippet = raw.replace(/\s+/g, ' ').trim().slice(0, 24);
    return snippet ? `${base}: ${snippet}` : base;
  }
  return base;
}

// -----------------------------------------------------------------------------
// Göstergeler hook'u
// -----------------------------------------------------------------------------
function useIndicatorRows(): { desc: IndicatorDescriptor; hidden: boolean }[] {
  const [, setTick] = useState(0);
  useEffect(() => {
    const unsubs = INDICATOR_REGISTRY.map((d) => d.subscribe(() => setTick((t) => t + 1)));
    return () => unsubs.forEach((u) => u());
  }, []);
  return INDICATOR_REGISTRY.filter((d) => d.isEnabled()).map((desc) => ({
    desc,
    hidden: desc.isHidden(),
  }));
}

// -----------------------------------------------------------------------------
// Bileşen
// -----------------------------------------------------------------------------
export interface ObjectTreePanelProps {
  symbol: SymbolId;
  timeframe: Timeframe;
  chartType: ChartType;
  drawings: readonly ChartDrawing[];
  selectedId: string | null;
  globalLocked: boolean;
  globalHidden: boolean;
  onSelect: (id: string | null) => void;
  /** Tek undo adımı olarak çizim listesini işler (FullChartView.commitDrawings + yeniden çizim). */
  onCommit: (next: ChartDrawing[]) => void;
  onRemove: (id: string) => void;
  onToggleLock: (id: string) => void;
  onToast: (message: string, tone: 'success' | 'error') => void;
  onClose: () => void;
}

const iconBtn =
  'flex h-6 w-6 shrink-0 items-center justify-center rounded text-[var(--tv-text-muted)] transition-colors hover:bg-[var(--tv-border)]/60 hover:text-[var(--tv-text)] disabled:cursor-not-allowed disabled:opacity-35';

export function ObjectTreePanel({
  symbol,
  timeframe,
  chartType,
  drawings,
  selectedId,
  globalLocked,
  globalHidden,
  onSelect,
  onCommit,
  onRemove,
  onToggleLock,
  onToast,
  onClose,
}: ObjectTreePanelProps) {
  const indicators = useIndicatorRows();
  const ordered = useMemo(() => sortDrawingsBottomToTop(drawings), [drawings]);
  // TradingView gibi en üstteki çizim listenin başında.
  const topFirst = useMemo(() => [...ordered].reverse(), [ordered]);
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ id: string; after: boolean } | null>(null);

  const guardEdit = useCallback(
    (d?: ChartDrawing): boolean => {
      if (globalLocked) {
        onToast('Çizimler kilitli; düzenlemek için kilidi açın', 'error');
        return false;
      }
      if (d?.locked) {
        onToast('Bu çizim kilitli; önce kilidini açın', 'error');
        return false;
      }
      return true;
    },
    [globalLocked, onToast]
  );

  const moveTo = useCallback(
    (id: string, targetBottomIdx: number) => {
      const d = drawings.find((x) => x.id === id);
      if (!d || !guardEdit(d)) return;
      const next = moveDrawingToVisualIndex(drawings, id, targetBottomIdx);
      const before = sortDrawingsBottomToTop(drawings).map((x) => `${x.id}:${x.zLayer ?? ''}`).join('|');
      const after = sortDrawingsBottomToTop(next).map((x) => `${x.id}:${x.zLayer ?? ''}`).join('|');
      if (before === after) return;
      onCommit(next);
    },
    [drawings, guardEdit, onCommit]
  );

  const stepOrder = useCallback(
    (id: string, action: 'bring_forward' | 'send_backward') => {
      const d = drawings.find((x) => x.id === id);
      if (!d || !guardEdit(d)) return;
      onCommit(applyVisualOrder(drawings, [id], action));
    },
    [drawings, guardEdit, onCommit]
  );

  const toggleVisible = useCallback(
    (id: string) => {
      if (globalLocked) {
        onToast('Çizimler kilitli; düzenlemek için kilidi açın', 'error');
        return;
      }
      const next = drawings.map((d) =>
        d.id === id ? ({ ...d, visible: d.visible === false, updatedAt: Date.now() } as ChartDrawing) : d
      );
      if (selectedId === id) onSelect(null);
      onCommit(next);
    },
    [drawings, globalLocked, onCommit, onSelect, onToast, selectedId]
  );

  const handleSelect = useCallback(
    (d: ChartDrawing) => {
      if (globalLocked || globalHidden) return;
      if (d.visible === false || !isDrawingVisibleInTimeframe(d, timeframe)) return;
      onSelect(selectedId === d.id ? null : d.id);
    },
    [globalHidden, globalLocked, onSelect, selectedId, timeframe]
  );

  return (
    <aside
      data-object-tree="true"
      data-modal="true"
      aria-label="Object Tree"
      className="flex w-[264px] shrink-0 flex-col border-l border-[var(--tv-border)] bg-[var(--tv-panel)] text-[var(--tv-text)] select-none"
    >
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-[var(--tv-border)] pr-1.5 pl-3">
        <span className="text-xs font-semibold">Object Tree</span>
        <button type="button" onClick={onClose} title="Kapat" aria-label="Object Tree kapat" className={iconBtn}>
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto py-1 text-xs">
        {/* Ana seri */}
        <div className="flex h-7 items-center gap-2 px-3 font-medium" data-object-tree-main="true">
          <span className="truncate">
            {symbol}, {timeframe}
          </span>
          <span className="text-[11px] font-normal text-[var(--tv-text-muted)]">
            · {chartType === 'line' ? 'Çizgi' : 'Mumlar'}
          </span>
        </div>

        {/* Göstergeler */}
        <div className="mt-1 px-3 pt-1 pb-0.5 text-[10px] font-semibold tracking-wider text-[var(--tv-text-muted)] uppercase">
          Göstergeler
        </div>
        {indicators.length === 0 ? (
          <div className="px-3 py-1 text-[11px] text-[var(--tv-text-muted)]">Eklenmiş gösterge yok</div>
        ) : (
          indicators.map(({ desc, hidden }) => (
            <div
              key={desc.id}
              data-object-tree-indicator={desc.id}
              onDoubleClick={() => requestOpenIndicatorSettings({ id: desc.id })}
              className="group flex h-7 items-center gap-1 pr-1.5 pl-3 hover:bg-[var(--tv-elevated)]"
            >
              <span className="flex h-4 w-4 shrink-0 items-center justify-center text-[10px] font-bold text-[var(--tv-text-muted)] italic">
                ƒ
              </span>
              <span className={`min-w-0 flex-1 truncate ${hidden ? 'text-[var(--tv-text-muted)]' : ''}`} title={desc.description}>
                {desc.name}
              </span>
              <div className={`items-center ${hidden ? 'flex' : 'hidden group-hover:flex'}`}>
                <button
                  type="button"
                  className={iconBtn}
                  title={hidden ? 'Göster' : 'Gizle'}
                  aria-label={`${desc.name} ${hidden ? 'göster' : 'gizle'}`}
                  onClick={() => desc.setHidden(!hidden)}
                >
                  {hidden ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                </button>
              </div>
              <div className="hidden items-center group-hover:flex">
                <button
                  type="button"
                  className={iconBtn}
                  title="Ayarlar"
                  aria-label={`${desc.name} ayarları`}
                  onClick={() => requestOpenIndicatorSettings({ id: desc.id })}
                >
                  <Settings className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  className={`${iconBtn} hover:text-[#f23645]`}
                  title="Kaldır"
                  aria-label={`${desc.name} kaldır`}
                  onClick={() => desc.setEnabled(false)}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ))
        )}

        {/* Çizimler */}
        <div className="mt-2 flex items-center justify-between px-3 pt-1 pb-0.5 text-[10px] font-semibold tracking-wider text-[var(--tv-text-muted)] uppercase">
          <span>Çizimler</span>
          {drawings.length > 0 && <span className="tabular-nums">{drawings.length}</span>}
        </div>
        {globalHidden && drawings.length > 0 && (
          <div className="px-3 pb-1 text-[11px] text-[var(--tv-text-muted)]">Tüm çizimler gizli (sol araç çubuğu)</div>
        )}
        {topFirst.length === 0 ? (
          <div className="px-3 py-1 text-[11px] text-[var(--tv-text-muted)]">Bu sembolde çizim yok</div>
        ) : (
          topFirst.map((d, displayIdx) => {
            const bottomIdx = ordered.length - 1 - displayIdx;
            const hidden = d.visible === false;
            const inTf = isDrawingVisibleInTimeframe(d, timeframe) || hidden;
            const selected = selectedId === d.id;
            const isDropBefore = dropTarget?.id === d.id && !dropTarget.after;
            const isDropAfter = dropTarget?.id === d.id && dropTarget.after;
            return (
              <div
                key={d.id}
                data-object-tree-drawing={d.id}
                draggable={!globalLocked && !d.locked}
                onDragStart={(e) => {
                  setDragId(d.id);
                  e.dataTransfer.effectAllowed = 'move';
                  e.dataTransfer.setData('text/plain', d.id);
                }}
                onDragEnd={() => {
                  setDragId(null);
                  setDropTarget(null);
                }}
                onDragOver={(e) => {
                  if (!dragId || dragId === d.id) return;
                  e.preventDefault();
                  const rect = e.currentTarget.getBoundingClientRect();
                  const after = e.clientY > rect.top + rect.height / 2;
                  setDropTarget((prev) => (prev?.id === d.id && prev.after === after ? prev : { id: d.id, after }));
                }}
                onDragLeave={() => setDropTarget((prev) => (prev?.id === d.id ? null : prev))}
                onDrop={(e) => {
                  e.preventDefault();
                  const src = dragId;
                  const target = dropTarget;
                  setDragId(null);
                  setDropTarget(null);
                  if (!src || !target || src === d.id) return;
                  const srcBottom = ordered.findIndex((x) => x.id === src);
                  // Liste üstten alta: "after" (altına) = görsel olarak bu çizimin altına → daha küçük alttan indeks.
                  let targetBottom = target.after ? bottomIdx : bottomIdx + 1;
                  if (srcBottom < targetBottom) targetBottom -= 1;
                  moveTo(src, targetBottom);
                }}
                onClick={() => handleSelect(d)}
                className={`group relative flex h-7 cursor-default items-center gap-1 pr-1.5 pl-1 ${
                  selected ? 'bg-[var(--tv-accent)]/15' : 'hover:bg-[var(--tv-elevated)]'
                } ${dragId === d.id ? 'opacity-50' : ''}`}
              >
                {isDropBefore && <span className="pointer-events-none absolute inset-x-1 top-0 h-0.5 bg-[var(--tv-accent)]" />}
                {isDropAfter && <span className="pointer-events-none absolute inset-x-1 bottom-0 h-0.5 bg-[var(--tv-accent)]" />}
                <GripVertical className="h-3.5 w-3.5 shrink-0 text-[var(--tv-text-muted)] opacity-0 group-hover:opacity-60" />
                <span
                  className="flex h-4 w-4 shrink-0 items-center justify-center text-[var(--tv-text-muted)] [&_svg]:h-3.5 [&_svg]:w-3.5"
                  style={{ color: (d as { color?: string }).color }}
                >
                  {renderDrawingToolIcon(d.type)}
                </span>
                <span
                  className={`min-w-0 flex-1 truncate ${
                    hidden || !inTf || globalHidden ? 'text-[var(--tv-text-muted)]' : ''
                  }`}
                  title={inTf ? undefined : 'Bu zaman diliminde gizli (görünürlük ayarı)'}
                >
                  {getDrawingDisplayName(d)}
                </span>
                <div className="hidden items-center group-hover:flex">
                  <button
                    type="button"
                    className={iconBtn}
                    title="Öne getir"
                    aria-label="Bir öne getir"
                    disabled={displayIdx === 0 && d.zLayer === 'front'}
                    onClick={(e) => {
                      e.stopPropagation();
                      stepOrder(d.id, 'bring_forward');
                    }}
                  >
                    <ChevronUp className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    className={iconBtn}
                    title="Arkaya gönder"
                    aria-label="Bir arkaya gönder"
                    disabled={displayIdx === topFirst.length - 1 && d.zLayer !== 'front'}
                    onClick={(e) => {
                      e.stopPropagation();
                      stepOrder(d.id, 'send_backward');
                    }}
                  >
                    <ChevronDown className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className={`items-center ${d.locked || hidden ? 'flex' : 'hidden group-hover:flex'}`}>
                  <button
                    type="button"
                    className={iconBtn}
                    title={d.locked ? 'Kilidi aç' : 'Kilitle'}
                    aria-label={d.locked ? 'Çizim kilidini aç' : 'Çizimi kilitle'}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (globalLocked) {
                        onToast('Çizimler kilitli; düzenlemek için kilidi açın', 'error');
                        return;
                      }
                      onToggleLock(d.id);
                    }}
                  >
                    {d.locked ? <Lock className="h-3.5 w-3.5" /> : <LockOpen className="h-3.5 w-3.5" />}
                  </button>
                  <button
                    type="button"
                    className={iconBtn}
                    title={hidden ? 'Göster' : 'Gizle'}
                    aria-label={hidden ? 'Çizimi göster' : 'Çizimi gizle'}
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleVisible(d.id);
                    }}
                  >
                    {hidden ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  </button>
                </div>
                <div className="hidden group-hover:flex">
                <button
                  type="button"
                  className={`${iconBtn} hover:text-[#f23645]`}
                  title="Kaldır"
                  aria-label="Çizimi kaldır"
                  onClick={(e) => {
                    e.stopPropagation();
                    onRemove(d.id);
                  }}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
}

export default ObjectTreePanel;
