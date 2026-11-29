import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { Check, ChevronDown, ChevronUp, Copy, Pencil, Save, Trash2 } from 'lucide-react';
// [W1-C | kayıtlı yerleşimler]
import { INDICATOR_REGISTRY } from '../../indicators/registry.ts';
import {
  cleanLayoutName,
  deleteSavedLayout,
  isLayoutDirty,
  openSavedLayout,
  renameSavedLayout,
  saveActiveLayout,
  saveLayoutAs,
  useSavedLayouts,
} from './savedLayouts.ts';
import {
  LAYOUT_GROUPS,
  type ChartLayoutId,
  type ChartLayoutMeta,
  type ChartLayoutState,
  type LayoutSyncOptions,
} from './chartLayout.ts';

export interface ChartLayoutMenuProps {
  isOpen: boolean;
  onClose: () => void;
  anchorRef?: RefObject<HTMLElement | null>;
  position?: { top: number; left: number };
  layoutState: ChartLayoutState;
  onSelectLayout: (id: ChartLayoutId) => void;
  onToggleSync: (key: keyof LayoutSyncOptions) => void;
  /** [W1-C | kayıtlı yerleşimler] Verilirse popover'ın üstünde kayıtlı yerleşim bölümü gösterilir. */
  onApplyLayoutState?: (next: ChartLayoutState) => void;
}

const SYNC_OPTIONS: readonly {
  key: keyof LayoutSyncOptions;
  label: string;
}[] = [
  { key: 'symbol', label: 'Sembol' },
  { key: 'interval', label: 'Zaman aralığı' },
  { key: 'crosshair', label: 'Crosshair' },
  { key: 'timeRange', label: 'Tarih aralığı' },
];

// [LAYOUT | spec §2] Üst bardaki Yerleşim butonu aktif düzenin mini ikonunu gösterebilsin diye export edildi.
export function LayoutMiniIcon({
  layout,
  isSelected,
}: {
  layout: ChartLayoutMeta;
  isSelected: boolean;
}) {
  const width = 28;
  const height = 22;
  const pad = 2;
  const gap = 1.75;
  const innerW = width - pad * 2;
  const innerH = height - pad * 2;

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      aria-hidden="true"
      className="block"
    >
      {layout.areas.map((area, idx) => {
        const x = pad + ((area.colStart - 1) / layout.cols) * innerW + gap / 2;
        const y = pad + ((area.rowStart - 1) / layout.rows) * innerH + gap / 2;
        const w = Math.max(2, (area.colSpan / layout.cols) * innerW - gap);
        const h = Math.max(2, (area.rowSpan / layout.rows) * innerH - gap);

        return (
          <rect
            key={idx}
            x={x}
            y={y}
            width={w}
            height={h}
            rx={1.25}
            fill="none"
            stroke="currentColor"
            strokeWidth={isSelected ? 1.5 : 1.25}
          />
        );
      })}
    </svg>
  );
}

export function ChartLayoutMenu({
  isOpen,
  onClose,
  anchorRef,
  position,
  layoutState,
  onSelectLayout,
  onToggleSync,
  onApplyLayoutState,
}: ChartLayoutMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [syncExpanded, setSyncExpanded] = useState(true);
  const [coords, setCoords] = useState<{ top: number; left: number } | null>(
    position ?? null
  );

  useLayoutEffect(() => {
    if (!isOpen) return;
    if (position) {
      setCoords(position);
      return;
    }
    const anchor = anchorRef?.current;
    if (!anchor) {
      setCoords({ top: 44, left: 12 });
      return;
    }
    const updatePosition = () => {
      const rect = anchor.getBoundingClientRect();
      const menuWidth = 288;
      const maxLeft = Math.max(8, window.innerWidth - menuWidth - 8);
      setCoords({
        top: Math.round(rect.bottom + 6),
        left: Math.min(Math.round(rect.left), maxLeft),
      });
    };
    updatePosition();
    window.addEventListener('resize', updatePosition);
    return () => window.removeEventListener('resize', updatePosition);
  }, [isOpen, anchorRef, position]);

  useEffect(() => {
    if (!isOpen) return;

    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (menuRef.current?.contains(target)) return;
      if (anchorRef?.current?.contains(target)) return;
      onClose();
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose, anchorRef]);

  if (!isOpen) return null;

  return (
    <div
      ref={menuRef}
      role="dialog"
      aria-label="Yerleşim"
      // [LAYOUT | spec §2] data-modal: FullChartView/App global kısayolları (Space, Delete, Alt+…) popover içinde çalışmasın.
      data-modal="true"
      style={
        coords
          ? { top: `${coords.top}px`, left: `${coords.left}px` }
          : undefined
      }
      className="fixed z-50 w-72 rounded-lg border border-[var(--tv-border)] bg-[var(--tv-panel)] text-[var(--tv-text)] shadow-2xl select-none"
    >
      {/* Header */}
      <div className="border-b border-[var(--tv-border)] px-3.5 py-2.5">
        <div className="text-[11px] font-semibold tracking-wider text-[var(--tv-text-muted)] uppercase">
          Yerleşim
        </div>
      </div>

      {/* [W1-C | kayıtlı yerleşimler] */}
      {onApplyLayoutState && (
        <SavedLayoutsSection
          layoutState={layoutState}
          onApplyLayoutState={onApplyLayoutState}
          onDone={onClose}
        />
      )}

      {/* Sync in layout collapsible section */}
      <div className="border-b border-[var(--tv-border)] px-2 py-1.5">
        <button
          type="button"
          onClick={() => setSyncExpanded((prev) => !prev)}
          aria-expanded={syncExpanded}
          className="flex w-full items-center justify-between rounded px-2 py-1.5 text-xs font-medium text-[var(--tv-text)] transition-colors hover:bg-[var(--tv-elevated)]"
        >
          <span>Yerleşimde senkronize et</span>
          {syncExpanded ? (
            <ChevronUp className="h-3.5 w-3.5 text-[var(--tv-text-muted)]" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5 text-[var(--tv-text-muted)]" />
          )}
        </button>

        {syncExpanded && (
          <div className="mt-1 space-y-0.5 pb-1">
            {SYNC_OPTIONS.map((opt) => {
              const checked = layoutState.sync[opt.key];
              return (
                <button
                  key={opt.key}
                  type="button"
                  role="checkbox"
                  aria-checked={checked}
                  onClick={() => onToggleSync(opt.key)}
                  className="flex w-full items-center justify-between rounded px-2 py-1.5 text-xs text-[var(--tv-text)] transition-colors hover:bg-[var(--tv-elevated)]"
                >
                  <span>{opt.label}</span>
                  <span
                    className={`flex h-4 w-4 items-center justify-center rounded border transition-colors ${
                      checked
                        ? 'border-[var(--tv-accent)] bg-[var(--tv-accent)] text-white'
                        : 'border-[var(--tv-border)] bg-transparent text-transparent'
                    }`}
                  >
                    <Check className="h-3 w-3 stroke-[2.5]" />
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Layout groups 1, 2, 3, 4 */}
      <div className="max-h-[340px] space-y-3 overflow-y-auto px-3.5 py-3">
        {LAYOUT_GROUPS.map((group) => (
          <div key={group.count}>
            <div className="mb-1.5 text-[11px] font-medium text-[var(--tv-text-muted)]">
              {group.label}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {group.layouts.map((layout) => {
                const isSelected = layoutState.layoutId === layout.id;
                return (
                  <button
                    key={layout.id}
                    type="button"
                    title={layout.label}
                    aria-label={layout.label}
                    aria-pressed={isSelected}
                    onClick={() => {
                      onSelectLayout(layout.id);
                      onClose();
                    }}
                    className={`flex h-9 w-10 items-center justify-center rounded border transition-colors ${
                      isSelected
                        ? 'border-[var(--tv-text)] bg-[var(--tv-text)] text-[var(--tv-bg)]'
                        : 'border-transparent bg-[var(--tv-elevated)] text-[var(--tv-text-muted)] hover:border-[var(--tv-border)] hover:text-[var(--tv-text)]'
                    }`}
                  >
                    <LayoutMiniIcon layout={layout} isSelected={isSelected} />
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// -----------------------------------------------------------------------------
// [W1-C | kayıtlı yerleşimler] Sade kayıtlı yerleşim bölümü (Yerleşim popover'ının üstünde).
// Üst barda ayrı düğme 16 zaman dilimini kaydırmaya zorladığı için popover içine alındı.
// Kaydet: etkin kayıt varsa üzerine yazar, yoksa ad sorar · Farklı kaydet… · Yeniden adlandır… ·
// kayıtlı liste (aç / yeniden adlandır / sil — sil iki tıkla onaylanır).
// -----------------------------------------------------------------------------
export interface SavedLayoutsSectionProps {
  layoutState: ChartLayoutState;
  onApplyLayoutState: (next: ChartLayoutState) => void;
  /** Kayıt açıldığında / kaydedildiğinde popover'ı kapatmak için. */
  onDone?: () => void;
}

type NameEditMode = { kind: 'saveAs' } | { kind: 'rename'; id: string };

/** Aktif kaydın kaydedilmemiş değişikliği var mı (gösterge durumu dahil, canlı). */
export function useSavedLayoutStatus(layoutState: ChartLayoutState | undefined): {
  activeName: string | null;
  dirty: boolean;
} {
  const saved = useSavedLayouts();
  const [, setIndTick] = useState(0);
  useEffect(() => {
    const unsubs = INDICATOR_REGISTRY.map((d) => d.subscribe(() => setIndTick((t) => t + 1)));
    return () => unsubs.forEach((u) => u());
  }, []);
  const active = saved.items.find((i) => i.id === saved.activeId) ?? null;
  return {
    activeName: active?.name ?? null,
    dirty: Boolean(active && layoutState && isLayoutDirty(active, layoutState)),
  };
}

export function SavedLayoutsSection({ layoutState, onApplyLayoutState, onDone }: SavedLayoutsSectionProps) {
  const saved = useSavedLayouts();
  const { dirty } = useSavedLayoutStatus(layoutState);
  const [edit, setEdit] = useState<NameEditMode | null>(null);
  const [nameDraft, setNameDraft] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [flash, setFlash] = useState(false);
  const active = saved.items.find((i) => i.id === saved.activeId) ?? null;

  useEffect(() => {
    if (!flash) return;
    const t = window.setTimeout(() => setFlash(false), 1400);
    return () => window.clearTimeout(t);
  }, [flash]);

  const startSaveAs = () => {
    setConfirmDeleteId(null);
    setEdit({ kind: 'saveAs' });
    setNameDraft(active ? `${active.name} (kopya)` : 'Yerleşimim');
  };

  const handleSave = () => {
    if (saveActiveLayout(layoutState)) setFlash(true);
    else startSaveAs();
  };

  const submitName = () => {
    if (!edit) return;
    const clean = cleanLayoutName(nameDraft);
    if (!clean) return;
    if (edit.kind === 'saveAs') {
      if (saveLayoutAs(clean, layoutState)) setFlash(true);
    } else {
      renameSavedLayout(edit.id, clean);
    }
    setEdit(null);
  };

  const handleOpenItem = (id: string) => {
    const next = openSavedLayout(id, layoutState);
    if (next) onApplyLayoutState(next);
    setEdit(null);
    onDone?.();
  };

  const rowBtn =
    'flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs text-[var(--tv-text)] transition-colors hover:bg-[var(--tv-elevated)]';

  return (
    <div className="border-b border-[var(--tv-border)] px-2 py-1.5" data-saved-layouts="true">
      <div className="flex items-center justify-between px-2 pt-0.5 pb-1">
        <span className="min-w-0 truncate text-xs font-semibold" data-saved-layouts-name="true">
          {active ? active.name : 'Kaydedilmemiş yerleşim'}
        </span>
        {active && dirty && !flash && (
          <span
            className="ml-2 shrink-0 text-[10px] text-[var(--tv-accent)]"
            data-saved-layouts-dirty="true"
          >
            değişti
          </span>
        )}
        {flash && (
          <span className="ml-2 flex shrink-0 items-center gap-1 text-[10px] text-[#089981]">
            <Check className="h-3 w-3" /> Kaydedildi
          </span>
        )}
      </div>

      {edit ? (
        <div className="px-2 py-1">
          <div className="mb-1 text-[11px] text-[var(--tv-text-muted)]">
            {edit.kind === 'saveAs' ? 'Farklı kaydet' : 'Yeniden adlandır'}
          </div>
          <input
            autoFocus
            value={nameDraft}
            maxLength={48}
            aria-label="Yerleşim adı"
            onChange={(e) => setNameDraft(e.target.value)}
            onFocus={(e) => e.currentTarget.select()}
            onKeyDown={(e) => {
              if (e.key === 'Enter') submitName();
              if (e.key === 'Escape') {
                e.stopPropagation();
                e.nativeEvent.stopImmediatePropagation();
                setEdit(null);
              }
            }}
            className="w-full rounded border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2 py-1 text-xs text-[var(--tv-text)] outline-none focus:border-[var(--tv-accent)]"
          />
          <div className="mt-1.5 flex justify-end gap-1.5">
            <button
              type="button"
              onClick={() => setEdit(null)}
              className="rounded px-2.5 py-1 text-[11px] text-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)]"
            >
              İptal
            </button>
            <button
              type="button"
              onClick={submitName}
              data-saved-layouts-submit="true"
              disabled={!cleanLayoutName(nameDraft)}
              className="rounded bg-[var(--tv-accent)] px-2.5 py-1 text-[11px] font-medium text-white hover:opacity-90 disabled:opacity-40"
            >
              {edit.kind === 'saveAs' ? 'Kaydet' : 'Tamam'}
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-0.5">
          <button type="button" onClick={handleSave} className={rowBtn} data-saved-layouts-save="true">
            <Save className="h-3.5 w-3.5 text-[var(--tv-text-muted)]" />
            <span>Yerleşimi kaydet</span>
          </button>
          <button type="button" onClick={startSaveAs} className={rowBtn} data-saved-layouts-save-as="true">
            <Copy className="h-3.5 w-3.5 text-[var(--tv-text-muted)]" />
            <span>Farklı kaydet…</span>
          </button>
          {active && (
            <button
              type="button"
              onClick={() => {
                setEdit({ kind: 'rename', id: active.id });
                setNameDraft(active.name);
              }}
              className={rowBtn}
            >
              <Pencil className="h-3.5 w-3.5 text-[var(--tv-text-muted)]" />
              <span>Yeniden adlandır…</span>
            </button>
          )}
        </div>
      )}

      {saved.items.length > 0 && (
        <>
          <div className="px-2 pt-2 pb-1 text-[10px] font-semibold tracking-wider text-[var(--tv-text-muted)] uppercase">
            Kayıtlı yerleşimler
          </div>
          <div className="max-h-48 overflow-y-auto">
            {saved.items.map((item) => {
              const isActive = item.id === saved.activeId;
              const meta = LAYOUT_GROUPS.flatMap((g) => g.layouts).find((l) => l.id === item.layoutId);
              const confirming = confirmDeleteId === item.id;
              return (
                <div
                  key={item.id}
                  data-saved-layout-item={item.name}
                  className={`group flex h-9 items-center gap-1 rounded pr-1 pl-2 ${
                    isActive ? 'bg-[var(--tv-accent)]/10' : 'hover:bg-[var(--tv-elevated)]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => handleOpenItem(item.id)}
                    title={`${item.name} — aç`}
                    data-saved-layout-open="true"
                    className="flex min-w-0 flex-1 items-center gap-2 text-left"
                  >
                    <span className="shrink-0 text-[var(--tv-text-muted)]">
                      {meta && <LayoutMiniIcon layout={meta} isSelected={false} />}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className={`block truncate text-xs ${isActive ? 'font-semibold' : ''}`}>{item.name}</span>
                      <span className="block truncate text-[10px] text-[var(--tv-text-muted)]">
                        {item.panes.map((p) => `${p.symbol} ${p.timeframe}`).join(' · ')}
                      </span>
                    </span>
                  </button>
                  <div className={`flex items-center ${confirming ? '' : 'opacity-0 group-hover:opacity-100'}`}>
                    {!confirming && (
                      <button
                        type="button"
                        aria-label={`${item.name} yeniden adlandır`}
                        title="Yeniden adlandır"
                        onClick={() => {
                          setEdit({ kind: 'rename', id: item.id });
                          setNameDraft(item.name);
                        }}
                        className="flex h-6 w-6 items-center justify-center rounded text-[var(--tv-text-muted)] hover:bg-[var(--tv-border)]/60 hover:text-[var(--tv-text)]"
                      >
                        <Pencil className="h-3 w-3" />
                      </button>
                    )}
                    <button
                      type="button"
                      aria-label={confirming ? `${item.name} silmeyi onayla` : `${item.name} sil`}
                      title={confirming ? 'Silmek için tekrar tıkla' : 'Sil'}
                      onClick={() => {
                        if (confirming) {
                          deleteSavedLayout(item.id);
                          setConfirmDeleteId(null);
                        } else {
                          setConfirmDeleteId(item.id);
                        }
                      }}
                      className={`flex h-6 items-center justify-center gap-1 rounded px-1 ${
                        confirming
                          ? 'bg-[#f23645]/15 text-[11px] text-[#f23645]'
                          : 'w-6 text-[var(--tv-text-muted)] hover:bg-[var(--tv-border)]/60 hover:text-[#f23645]'
                      }`}
                    >
                      <Trash2 className="h-3 w-3" />
                      {confirming && <span>Sil</span>}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
