import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import {
  BookmarkCheck,
  Copy,
  CopyPlus,
  Factory,
  GripVertical,
  LayoutTemplate,
  Lock,
  LockOpen,
  MoreHorizontal,
  PaintBucket,
  Pencil,
  RotateCcw,
  Save,
  Settings,
  Square,
  Trash2,
} from 'lucide-react';
import type {
  ChartDrawing,
  DrawingLineStyle,
  ThemeMode,
} from '../../types/market.ts';
import {
  applyDrawingTemplatePayload,
  cloneDrawing,
  extractDrawingTemplatePayload,
  loadDrawingTemplates,
  resetDrawingToStyleDefaults,
  saveDrawingTemplates,
  type DrawingTemplateEntry,
} from './FibPropertiesPopover.tsx';
import {
  parseColorValue,
  TradingViewColorPicker,
} from './TradingViewColorPicker.tsx';
import { appStorage } from '../../services/persist.ts';
import { applyDrawingToolDefaults } from './drawings.ts';
import {
  clearDrawingToolDefault,
  hasDrawingToolDefault,
  saveDrawingToolDefault,
} from './drawingToolDefaults.ts';

export interface DrawingFloatingToolbarProps {
  drawing: ChartDrawing | null;
  anchorBox: { left: number; top: number; right: number; bottom: number } | null;
  containerWidth: number;
  containerHeight: number;
  theme: ThemeMode;
  onUpdate: (updated: ChartDrawing) => void;
  onCommit: (finalDrawing: ChartDrawing, initialDrawing: ChartDrawing) => void;
  onOpenSettings: (drawingId: string, anchor: { x: number; y: number }) => void;
  onClone: (drawingId: string) => void;
  onCopy: (drawingId: string) => void;
  onToggleLock: (drawingId: string) => void;
  onDelete: (drawingId: string) => void;
}

type ActivePopover =
  | 'template'
  | 'lineWidth'
  | 'lineStyle'
  | 'more'
  | null;

const LINE_WIDTH_OPTIONS: readonly number[] = [1, 1.5, 2, 3, 4];

const LINE_STYLE_OPTIONS: ReadonlyArray<{
  value: DrawingLineStyle;
  label: string;
  dasharray?: string;
}> = [
  { value: 'solid', label: 'Düz' },
  { value: 'dashed', label: 'Kesikli', dasharray: '5 3' },
  { value: 'dotted', label: 'Noktalı', dasharray: '2 2' },
];

function LinePreview({
  width = 2,
  style = 'solid',
  className = 'w-6 h-3',
}: {
  width?: number;
  style?: DrawingLineStyle;
  className?: string;
}) {
  const dash =
    style === 'dashed' ? '5 3' : style === 'dotted' ? '2 2' : undefined;
  return (
    <svg viewBox="0 0 28 12" className={className} aria-hidden="true">
      <line
        x1="2"
        y1="6"
        x2="26"
        y2="6"
        stroke="currentColor"
        strokeWidth={Math.min(4, Math.max(1, width))}
        strokeDasharray={dash}
        strokeLinecap={style === 'dotted' ? 'round' : 'butt'}
      />
    </svg>
  );
}

// [TV-RECT-UX | kullanıcı geri bildirimi 2026-11-27] Araç çubuğu konumu kalıcılığı.
const TOOLBAR_POS_STORAGE_KEY = 'tv_drawing_toolbar_pos_v1';

function loadToolbarPos(): { x: number; y: number } | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = appStorage.getItem(TOOLBAR_POS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const { x, y } = parsed as { x?: unknown; y?: unknown };
    if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) {
      return null;
    }
    return { x: Math.max(0, Math.min(10000, x)), y: Math.max(0, Math.min(10000, y)) };
  } catch {
    return null;
  }
}

function saveToolbarPos(pos: { x: number; y: number }): void {
  try {
    if (typeof localStorage === 'undefined') return;
    appStorage.setItem(TOOLBAR_POS_STORAGE_KEY, JSON.stringify({ x: Math.round(pos.x), y: Math.round(pos.y) }));
  } catch {
    // ignore quota / private mode
  }
}

export function DrawingFloatingToolbar({
  drawing,
  anchorBox,
  containerWidth,
  containerHeight,
  theme,
  onUpdate,
  onCommit,
  onOpenSettings,
  onClone,
  onCopy,
  onToggleLock,
  onDelete,
}: DrawingFloatingToolbarProps) {
  const toolbarRef = useRef<HTMLDivElement>(null);
  const popoverSnapshotRef = useRef<ChartDrawing | null>(null);
  const latestDrawingRef = useRef<ChartDrawing | null>(drawing);
  latestDrawingRef.current = drawing;

  const [activePopover, setActivePopover] = useState<ActivePopover>(null);
  // [TV-RECT-UX | kullanıcı geri bildirimi 2026-11-27] TradingView gibi araç çubuğu çizimin üstüne binmez:
  // sabit bir yerde durur, kullanıcı sürüklediği konum tüm çizimler/oturumlar için kalıcıdır.
  const [manualPos, setManualPos] = useState<{ x: number; y: number } | null>(loadToolbarPos);
  const [measuredSize, setMeasuredSize] = useState<{ w: number; h: number }>({
    w: 360,
    h: 40,
  });
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [templateName, setTemplateName] = useState('');
  const [allTemplates, setAllTemplates] = useState<DrawingTemplateEntry[]>(() =>
    loadDrawingTemplates()
  );

  // Reset manual drag & open popover when switching to another drawing
  const drawingId = drawing?.id ?? null;
  useEffect(() => {
    setActivePopover(null);
    setSavingTemplate(false);
    setTemplateName('');
    popoverSnapshotRef.current = null;
  }, [drawingId]);

  const flushPendingCommit = () => {
    const initial = popoverSnapshotRef.current;
    const latest = latestDrawingRef.current;
    if (initial && latest && JSON.stringify(initial) !== JSON.stringify(latest)) {
      onCommit(latest, initial);
    }
    popoverSnapshotRef.current = null;
  };

  const closePopover = () => {
    flushPendingCommit();
    setActivePopover(null);
    setSavingTemplate(false);
  };

  const togglePopover = (target: Exclude<ActivePopover, null>) => {
    if (!drawing) return;
    if (activePopover === target) {
      closePopover();
      return;
    }
    flushPendingCommit();
    popoverSnapshotRef.current = cloneDrawing(drawing);
    if (target === 'template') {
      setAllTemplates(loadDrawingTemplates());
      setSavingTemplate(false);
    }
    setActivePopover(target);
  };

  // Close popover on outside pointerdown or Escape
  useEffect(() => {
    if (!activePopover) return;
    const handleOutside = (e: PointerEvent) => {
      const target = e.target as Element | null;
      if (target?.closest?.('[data-tv-color-picker="true"]')) {
        return;
      }
      if (toolbarRef.current && !toolbarRef.current.contains(target as Node)) {
        closePopover();
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (document.querySelector('[data-tv-color-picker="true"]')) return;
        e.preventDefault();
        e.stopPropagation();
        closePopover();
      }
    };
    document.addEventListener('pointerdown', handleOutside, { capture: true });
    document.addEventListener('keydown', handleKeyDown, { capture: true });
    return () => {
      document.removeEventListener('pointerdown', handleOutside, { capture: true });
      document.removeEventListener('keydown', handleKeyDown, { capture: true });
    };
  });

  // Measure toolbar box for accurate clamping
  useLayoutEffect(() => {
    const el = toolbarRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      setMeasuredSize((prev) =>
        Math.abs(prev.w - rect.width) > 1 || Math.abs(prev.h - rect.height) > 1
          ? { w: rect.width, h: rect.height }
          : prev
      );
    }
  }, [drawingId, drawing?.type, containerWidth]);

  const typeTemplates = useMemo(
    () => (drawing ? allTemplates.filter((t) => t.type === drawing.type) : []),
    [allTemplates, drawing]
  );

  if (!drawing || !anchorBox || containerWidth <= 0 || containerHeight <= 0) {
    return null;
  }

  const margin = 8;
  const maxLeft = Math.max(margin, containerWidth - measuredSize.w - margin);
  const maxTop = Math.max(margin, containerHeight - measuredSize.h - margin);

  let left: number;
  let top: number;
  if (manualPos) {
    left = Math.max(margin, Math.min(manualPos.x, maxLeft));
    top = Math.max(margin, Math.min(manualPos.y, maxTop));
  } else {
    // [TV-RECT-UX] Varsayılan: grafik alanının üstünde, yatay ortada (çizimden bağımsız, sabit).
    left = Math.max(margin, Math.min((containerWidth - measuredSize.w) / 2, maxLeft));
    top = Math.max(margin, Math.min(40, maxTop));
  }

  const openPopoversUpward = top > containerHeight * 0.56;

  const isText = drawing.type === 'text';
  const supportsFill =
    drawing.type === 'rectangle' ||
    drawing.type === 'text' ||
    drawing.type === 'fib_retracement' ||
    drawing.type === 'fib_extension';
  const supportsSecondaryTextColor =
    drawing.type === 'rectangle' ||
    drawing.type === 'trendline' ||
    drawing.type === 'ray' ||
    drawing.type === 'hray' ||
    drawing.type === 'hline' ||
    drawing.type === 'vline' ||
    drawing.type === 'fib_retracement' ||
    drawing.type === 'fib_extension';

  const emitLiveUpdate = (next: ChartDrawing) => {
    onUpdate({
      ...next,
      updatedAt: Date.now(),
    });
  };

  const emitImmediateCommit = (next: ChartDrawing) => {
    const initial = cloneDrawing(drawing);
    const updated: ChartDrawing = {
      ...next,
      updatedAt: Date.now(),
    };
    onUpdate(updated);
    onCommit(updated, initial);
  };

  const handleGripPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    const originX = left;
    const originY = top;

    const onMove = (ev: PointerEvent) => {
      const nextX = Math.max(margin, Math.min(originX + (ev.clientX - startX), maxLeft));
      const nextY = Math.max(margin, Math.min(originY + (ev.clientY - startY), maxTop));
      setManualPos({ x: nextX, y: nextY });
    };
    const onUp = (ev: PointerEvent) => {
      const finalX = Math.max(margin, Math.min(originX + (ev.clientX - startX), maxLeft));
      const finalY = Math.max(margin, Math.min(originY + (ev.clientY - startY), maxTop));
      saveToolbarPos({ x: finalX, y: finalY });
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const handleSaveQuickTemplate = () => {
    const trimmed = templateName.trim().slice(0, 48);
    if (!trimmed) return;
    const now = Date.now();
    const payload = extractDrawingTemplatePayload(drawing);
    const currentAll = loadDrawingTemplates();
    const idx = currentAll.findIndex(
      (t) => t.type === drawing.type && t.name.toLowerCase() === trimmed.toLowerCase()
    );
    const nextList = [...currentAll];
    if (idx >= 0) {
      nextList[idx] = {
        ...nextList[idx],
        name: trimmed,
        payload,
        updatedAt: now,
      };
    } else {
      nextList.unshift({
        id: `dtpl_${now}_${Math.random().toString(36).slice(2, 7)}`,
        name: trimmed,
        type: drawing.type,
        payload,
        createdAt: now,
        updatedAt: now,
      });
    }
    saveDrawingTemplates(nextList);
    setAllTemplates(nextList);
    // [TOOL-DEFAULTS | 2026-11-30] Son seçilen/kaydedilen şablon yeni çizimlerde de kalır.
    saveDrawingToolDefault(drawing.type, payload);
    setTemplateName('');
    setSavingTemplate(false);
    setActivePopover(null);
    popoverSnapshotRef.current = null;
  };

  // [TOOL-DEFAULTS | 2026-11-30] Bu çizimin o anki stili, aracın bundan sonraki varsayılanı olur.
  const handleSaveAsToolDefault = () => {
    saveDrawingToolDefault(drawing.type, extractDrawingTemplatePayload(drawing));
    setActivePopover(null);
    popoverSnapshotRef.current = null;
  };

  const handleFactoryReset = () => {
    clearDrawingToolDefault(drawing.type);
    emitImmediateCommit(resetDrawingToStyleDefaults(drawing, theme));
    setActivePopover(null);
    popoverSnapshotRef.current = null;
  };

  const handleSettingsClick = (e: ReactMouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    closePopover();
    const rect = e.currentTarget.getBoundingClientRect();
    onOpenSettings(drawing.id, { x: rect.left, y: rect.bottom + 6 });
  };

  const primaryColorHex = parseColorValue(drawing.color).hex;

  const fillBarColor = (() => {
    if (drawing.type === 'rectangle') {
      return parseColorValue(drawing.fillColor ?? 'rgba(41, 98, 255, 0.14)').hex;
    }
    if (drawing.type === 'text') {
      return parseColorValue(
        drawing.backgroundColor ?? (theme === 'light' ? '#ffffff' : '#1e222d')
      ).hex;
    }
    if (drawing.type === 'fib_retracement' || drawing.type === 'fib_extension') {
      return primaryColorHex;
    }
    return primaryColorHex;
  })();

  const secondaryTextColor = (() => {
    if ('textColor' in drawing && drawing.textColor) {
      return parseColorValue(drawing.textColor).hex;
    }
    return primaryColorHex;
  })();

  const currentLineWidth =
    !isText && 'lineWidth' in drawing
      ? drawing.lineWidth ?? (drawing.type === 'brush' ? 2 : 1.5)
      : 1.5;

  const currentLineStyle: DrawingLineStyle =
    !isText && 'lineStyle' in drawing ? drawing.lineStyle ?? 'solid' : 'solid';

  const btnClass = (active = false) =>
    `relative flex h-7 w-7 shrink-0 items-center justify-center rounded transition-colors ${
      active
        ? 'bg-[var(--tv-elevated)] text-[var(--tv-accent)]'
        : 'text-[var(--tv-text)] hover:bg-[var(--tv-elevated)]'
    }`;

  const popoverPositionClass = openPopoversUpward
    ? 'bottom-full mb-2'
    : 'top-full mt-2';

  const popoverSurfaceClass =
    'absolute z-30 rounded-lg border border-[var(--tv-border)] bg-[var(--tv-panel)] text-xs text-[var(--tv-text)] shadow-2xl dark:bg-[#1e222d]';

  return (
    <div
      ref={toolbarRef}
      role="toolbar"
      aria-label="Seçili çizim araç çubuğu"
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      style={{
        left: `${left}px`,
        top: `${top}px`,
      }}
      className="absolute z-30 flex h-9 items-center gap-0.5 rounded-lg border border-[var(--tv-border)] bg-[var(--tv-panel)] px-1.5 text-[var(--tv-text)] shadow-xl dark:bg-[#1e222d]"
    >
      {/* 1. Drag Grip */}
      <button
        type="button"
        onPointerDown={handleGripPointerDown}
        title="Araç çubuğunu taşı"
        aria-label="Araç çubuğunu taşı"
        className="flex h-7 w-5 shrink-0 cursor-grab items-center justify-center rounded text-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)] active:cursor-grabbing"
      >
        <GripVertical className="h-3.5 w-3.5" />
      </button>

      <div className="mx-0.5 h-4 w-px bg-[var(--tv-border)]" />

      {/* 2. Template Button */}
      <div className="relative">
        <button
          type="button"
          onClick={() => togglePopover('template')}
          title="Şablonlar"
          aria-label="Çizim şablonları"
          aria-expanded={activePopover === 'template'}
          className={btnClass(activePopover === 'template')}
        >
          <LayoutTemplate className="h-3.5 w-3.5" />
        </button>

        {activePopover === 'template' && (
          <div
            className={`${popoverSurfaceClass} ${popoverPositionClass} left-0 w-56 py-1.5`}
          >
            <button
              type="button"
              onClick={() => {
                emitImmediateCommit(
                  applyDrawingToolDefaults(resetDrawingToStyleDefaults(drawing, theme))
                );
                setActivePopover(null);
                popoverSnapshotRef.current = null;
              }}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[var(--tv-elevated)]"
            >
              <RotateCcw className="h-3.5 w-3.5 text-[var(--tv-text-muted)]" />
              <span>Varsayılanı Uygula</span>
            </button>

            <button
              type="button"
              onClick={handleSaveAsToolDefault}
              title="Bu aracın yeni çizimleri bundan sonra bu stille başlar"
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[var(--tv-elevated)]"
            >
              <BookmarkCheck className="h-3.5 w-3.5 text-[var(--tv-text-muted)]" />
              <span>Varsayılan Olarak Kaydet</span>
            </button>

            {hasDrawingToolDefault(drawing.type) && (
              <button
                type="button"
                onClick={handleFactoryReset}
                title="Kayıtlı varsayılanı siler; bu çizim ve yeni çizimler fabrika stiline döner"
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[var(--tv-elevated)]"
              >
                <Factory className="h-3.5 w-3.5 text-[var(--tv-text-muted)]" />
                <span>Fabrika Ayarına Dön</span>
              </button>
            )}

            {!savingTemplate ? (
              <button
                type="button"
                onClick={() => setSavingTemplate(true)}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[var(--tv-elevated)]"
              >
                <Save className="h-3.5 w-3.5 text-[var(--tv-text-muted)]" />
                <span>Şablon Olarak Kaydet...</span>
              </button>
            ) : (
              <div className="border-y border-[var(--tv-border)] bg-[var(--tv-bg)]/60 px-2.5 py-2">
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    autoFocus
                    value={templateName}
                    onChange={(e) => setTemplateName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleSaveQuickTemplate();
                      }
                    }}
                    placeholder="Şablon adı..."
                    className="min-w-0 flex-1 rounded border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2 py-1 text-xs outline-none focus:border-[var(--tv-accent)]"
                  />
                  <button
                    type="button"
                    onClick={handleSaveQuickTemplate}
                    disabled={!templateName.trim()}
                    className="rounded bg-[var(--tv-accent)] px-2 py-1 text-[11px] font-semibold text-white disabled:opacity-45"
                  >
                    Kaydet
                  </button>
                </div>
              </div>
            )}

            {typeTemplates.length > 0 && (
              <>
                <div className="my-1 h-px bg-[var(--tv-border)]" />
                <div className="max-h-36 overflow-y-auto">
                  {typeTemplates.map((tpl) => (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => {
                        emitImmediateCommit(
                          applyDrawingTemplatePayload(drawing, tpl.payload)
                        );
                        saveDrawingToolDefault(drawing.type, tpl.payload);
                        setActivePopover(null);
                        popoverSnapshotRef.current = null;
                      }}
                      className="flex w-full items-center justify-between px-3 py-1.5 text-left hover:bg-[var(--tv-elevated)]"
                    >
                      <span className="truncate">{tpl.name}</span>
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {/* 3. Line / Border Color (or Text Color on Text drawing) */}
      <TradingViewColorPicker
        value={drawing.color}
        ariaLabel={isText ? 'Metin rengi' : 'Çizgi / Kenarlık rengi'}
        title={isText ? 'Metin rengi' : 'Çizgi / Kenarlık rengi'}
        onOpenChange={(isOpen) => {
          if (isOpen) {
            closePopover();
            popoverSnapshotRef.current = cloneDrawing(drawing);
          } else {
            flushPendingCommit();
          }
        }}
        onChange={(nextColor) => {
          emitLiveUpdate({ ...drawing, color: nextColor });
        }}
        renderTrigger={({ open, toggle }) => (
          <button
            type="button"
            onClick={toggle}
            title={isText ? 'Metin rengi' : 'Çizgi / Kenarlık rengi'}
            aria-label={isText ? 'Metin rengi' : 'Çizgi / Kenarlık rengi'}
            aria-expanded={open}
            className={btnClass(open)}
          >
            <Pencil className="h-3.5 w-3.5 -translate-y-0.5" />
            <span
              className="absolute right-1.5 bottom-1 left-1.5 h-[3px] rounded-full"
              style={{ backgroundColor: primaryColorHex }}
            />
          </button>
        )}
      />

      {/* 4. Fill Color (Rectangle / Text / Fib) */}
      {supportsFill && drawing.type === 'rectangle' && (
        <TradingViewColorPicker
          value={drawing.fillColor ?? 'rgba(41, 98, 255, 0.14)'}
          ariaLabel="Dolgu rengi"
          title="Dolgu rengi"
          opacityLabel="Dolgu opaklığı"
          maxOpacity={0.85}
          popoverHeader={
            <label className="flex cursor-pointer items-center gap-2 text-xs text-[var(--tv-text)] select-none">
              <input
                type="checkbox"
                checked={drawing.backgroundVisible !== false}
                onChange={(e) =>
                  emitLiveUpdate({ ...drawing, backgroundVisible: e.target.checked })
                }
                className="h-3.5 w-3.5 accent-[var(--tv-accent)]"
              />
              <span>Arka planı göster</span>
            </label>
          }
          onOpenChange={(isOpen) => {
            if (isOpen) {
              closePopover();
              popoverSnapshotRef.current = cloneDrawing(drawing);
            } else {
              flushPendingCommit();
            }
          }}
          onChange={(nextColor, nextAlpha) =>
            emitLiveUpdate({
              ...drawing,
              backgroundVisible: nextAlpha > 0,
              fillColor: nextColor,
            })
          }
          renderTrigger={({ open, toggle }) => (
            <button
              type="button"
              onClick={toggle}
              title="Dolgu rengi"
              aria-label="Dolgu rengi"
              aria-expanded={open}
              className={btnClass(open)}
            >
              <PaintBucket className="h-3.5 w-3.5 -translate-y-0.5" />
              <span
                className="absolute right-1.5 bottom-1 left-1.5 h-[3px] rounded-full"
                style={{ backgroundColor: fillBarColor }}
              />
            </button>
          )}
        />
      )}

      {supportsFill && drawing.type === 'text' && (
        <TradingViewColorPicker
          value={drawing.backgroundColor ?? (theme === 'light' ? '#ffffff' : '#1e222d')}
          ariaLabel="Dolgu rengi"
          title="Dolgu rengi"
          popoverHeader={
            <label className="flex cursor-pointer items-center gap-2 text-xs text-[var(--tv-text)] select-none">
              <input
                type="checkbox"
                checked={drawing.showBackground !== false}
                onChange={(e) =>
                  emitLiveUpdate({ ...drawing, showBackground: e.target.checked })
                }
                className="h-3.5 w-3.5 accent-[var(--tv-accent)]"
              />
              <span>Arka planı göster</span>
            </label>
          }
          onOpenChange={(isOpen) => {
            if (isOpen) {
              closePopover();
              popoverSnapshotRef.current = cloneDrawing(drawing);
            } else {
              flushPendingCommit();
            }
          }}
          onChange={(nextColor) =>
            emitLiveUpdate({
              ...drawing,
              showBackground: true,
              backgroundColor: nextColor,
            })
          }
          renderTrigger={({ open, toggle }) => (
            <button
              type="button"
              onClick={toggle}
              title="Dolgu rengi"
              aria-label="Dolgu rengi"
              aria-expanded={open}
              className={btnClass(open)}
            >
              <PaintBucket className="h-3.5 w-3.5 -translate-y-0.5" />
              <span
                className="absolute right-1.5 bottom-1 left-1.5 h-[3px] rounded-full"
                style={{ backgroundColor: fillBarColor }}
              />
            </button>
          )}
        />
      )}

      {/* [TEXT-BORDER | arkadaş geri bildirimi 2026-11-29] Metin kenarlığı: aç/kapa + renk, tek tıkla. */}
      {drawing.type === 'text' && (
        <TradingViewColorPicker
          value={drawing.borderColor ?? (theme === 'light' ? '#d1d4dc' : '#363a45')}
          ariaLabel="Kenarlık rengi"
          title="Kenarlık rengi"
          popoverHeader={
            <label className="flex cursor-pointer items-center gap-2 text-xs text-[var(--tv-text)] select-none">
              <input
                type="checkbox"
                checked={drawing.showBorder !== false}
                onChange={(e) => emitLiveUpdate({ ...drawing, showBorder: e.target.checked })}
                className="h-3.5 w-3.5 accent-[var(--tv-accent)]"
              />
              <span>Kenarlığı göster</span>
            </label>
          }
          onOpenChange={(isOpen) => {
            if (isOpen) {
              closePopover();
              popoverSnapshotRef.current = cloneDrawing(drawing);
            } else {
              flushPendingCommit();
            }
          }}
          onChange={(nextColor) =>
            emitLiveUpdate({ ...drawing, showBorder: true, borderColor: nextColor })
          }
          renderTrigger={({ open, toggle }) => (
            <button
              type="button"
              onClick={toggle}
              title="Kenarlık"
              aria-label="Kenarlık"
              aria-expanded={open}
              className={btnClass(open)}
            >
              <Square className="h-3.5 w-3.5 -translate-y-0.5" />
              <span
                className="absolute right-1.5 bottom-1 left-1.5 h-[3px] rounded-full"
                style={{
                  backgroundColor:
                    drawing.showBorder === false
                      ? 'transparent'
                      : parseColorValue(
                          drawing.borderColor ?? (theme === 'light' ? '#d1d4dc' : '#363a45')
                        ).hex,
                }}
              />
            </button>
          )}
        />
      )}

      {supportsFill &&
        (drawing.type === 'fib_retracement' || drawing.type === 'fib_extension') && (
          <TradingViewColorPicker
            value={drawing.color}
            alpha={drawing.backgroundOpacity ?? 0.12}
            maxOpacity={0.6}
            opacityLabel="Arka plan opaklığı"
            ariaLabel="Dolgu rengi"
            title="Dolgu rengi"
            onOpenChange={(isOpen) => {
              if (isOpen) {
                closePopover();
                popoverSnapshotRef.current = cloneDrawing(drawing);
              } else {
                flushPendingCommit();
              }
            }}
            onChange={(nextColor) =>
              emitLiveUpdate({ ...drawing, color: nextColor })
            }
            onAlphaChange={(nextAlpha) =>
              emitLiveUpdate({ ...drawing, backgroundOpacity: nextAlpha })
            }
            renderTrigger={({ open, toggle }) => (
              <button
                type="button"
                onClick={toggle}
                title="Dolgu rengi"
                aria-label="Dolgu rengi"
                aria-expanded={open}
                className={btnClass(open)}
              >
                <PaintBucket className="h-3.5 w-3.5 -translate-y-0.5" />
                <span
                  className="absolute right-1.5 bottom-1 left-1.5 h-[3px] rounded-full"
                  style={{ backgroundColor: fillBarColor }}
                />
              </button>
            )}
          />
        )}

      {/* 5. Text Color (T + color bar for text-supporting drawings) */}
      {supportsSecondaryTextColor && (
        <TradingViewColorPicker
          value={
            'textColor' in drawing && drawing.textColor
              ? drawing.textColor
              : drawing.color
          }
          ariaLabel="Metin rengi"
          title="Metin rengi"
          onOpenChange={(isOpen) => {
            if (isOpen) {
              closePopover();
              popoverSnapshotRef.current = cloneDrawing(drawing);
            } else {
              flushPendingCommit();
            }
          }}
          onChange={(nextColor) => {
            emitLiveUpdate({ ...drawing, textColor: nextColor });
          }}
          renderTrigger={({ open, toggle }) => (
            <button
              type="button"
              onClick={toggle}
              title="Metin rengi"
              aria-label="Metin rengi"
              aria-expanded={open}
              className={btnClass(open)}
            >
              <span className="-translate-y-0.5 font-serif text-xs font-bold leading-none">
                T
              </span>
              <span
                className="absolute right-1.5 bottom-1 left-1.5 h-[3px] rounded-full"
                style={{ backgroundColor: secondaryTextColor }}
              />
            </button>
          )}
        />
      )}

      {/* 6. Line Width Selector */}
      {!isText && (
        <div className="relative">
          <button
            type="button"
            onClick={() => togglePopover('lineWidth')}
            title="Çizgi kalınlığı"
            aria-label="Çizgi kalınlığı"
            aria-expanded={activePopover === 'lineWidth'}
            className={`flex h-7 items-center gap-1 rounded px-1.5 text-[11px] tabular-nums transition-colors ${
              activePopover === 'lineWidth'
                ? 'bg-[var(--tv-elevated)] text-[var(--tv-accent)]'
                : 'text-[var(--tv-text)] hover:bg-[var(--tv-elevated)]'
            }`}
          >
            <LinePreview width={currentLineWidth} className="h-3 w-4" />
            <span className="text-[10px] text-[var(--tv-text-muted)]">
              {currentLineWidth}px
            </span>
          </button>

          {activePopover === 'lineWidth' && (
            <div
              className={`${popoverSurfaceClass} ${popoverPositionClass} left-0 w-32 py-1`}
            >
              {LINE_WIDTH_OPTIONS.map((w) => {
                const active = currentLineWidth === w;
                return (
                  <button
                    key={w}
                    type="button"
                    onClick={() => {
                      emitImmediateCommit({ ...drawing, lineWidth: w });
                      setActivePopover(null);
                      popoverSnapshotRef.current = null;
                    }}
                    className={`flex w-full items-center justify-between px-3 py-1.5 text-left hover:bg-[var(--tv-elevated)] ${
                      active ? 'text-[var(--tv-accent)] font-semibold' : ''
                    }`}
                  >
                    <LinePreview width={w} className="h-3 w-12" />
                    <span className="text-[11px] tabular-nums">{w}px</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* 7. Line Style Selector */}
      {!isText && (
        <div className="relative">
          <button
            type="button"
            onClick={() => togglePopover('lineStyle')}
            title="Çizgi stili"
            aria-label="Çizgi stili"
            aria-expanded={activePopover === 'lineStyle'}
            className={btnClass(activePopover === 'lineStyle')}
          >
            <LinePreview
              width={2}
              style={currentLineStyle}
              className="h-3 w-5"
            />
          </button>

          {activePopover === 'lineStyle' && (
            <div
              className={`${popoverSurfaceClass} ${popoverPositionClass} left-0 w-36 py-1`}
            >
              {LINE_STYLE_OPTIONS.map((opt) => {
                const active = currentLineStyle === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => {
                      emitImmediateCommit({ ...drawing, lineStyle: opt.value });
                      setActivePopover(null);
                      popoverSnapshotRef.current = null;
                    }}
                    className={`flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left hover:bg-[var(--tv-elevated)] ${
                      active ? 'text-[var(--tv-accent)] font-semibold' : ''
                    }`}
                  >
                    <LinePreview width={2} style={opt.value} className="h-3 w-10" />
                    <span className="text-[11px]">{opt.label}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      <div className="mx-0.5 h-4 w-px bg-[var(--tv-border)]" />

      {/* 8. Settings Gear */}
      <button
        type="button"
        onClick={handleSettingsClick}
        title="Ayarlar..."
        aria-label="Çizim ayarları"
        className={btnClass(false)}
      >
        <Settings className="h-3.5 w-3.5" />
      </button>

      {/* 9. Lock / Unlock */}
      <button
        type="button"
        onClick={() => {
          closePopover();
          onToggleLock(drawing.id);
        }}
        title={drawing.locked ? 'Kilidi aç' : 'Kilitle'}
        aria-label={drawing.locked ? 'Çizimin kilidini aç' : 'Çizimi kilitle'}
        aria-pressed={Boolean(drawing.locked)}
        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded transition-colors ${
          drawing.locked
            ? 'bg-amber-500/20 text-amber-500'
            : 'text-[var(--tv-text)] hover:bg-[var(--tv-elevated)]'
        }`}
      >
        {drawing.locked ? (
          <Lock className="h-3.5 w-3.5" />
        ) : (
          <LockOpen className="h-3.5 w-3.5" />
        )}
      </button>

      {/* 10. Delete */}
      <button
        type="button"
        onClick={() => {
          closePopover();
          onDelete(drawing.id);
        }}
        title="Kaldır"
        aria-label="Çizimi sil"
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded text-[var(--tv-text)] transition-colors hover:bg-[#f23645]/15 hover:text-[#f23645]"
      >
        <Trash2 className="h-3.5 w-3.5" />
      </button>

      {/* 11. More Actions */}
      <div className="relative">
        <button
          type="button"
          onClick={() => togglePopover('more')}
          title="Daha fazla"
          aria-label="Daha fazla seçenek"
          aria-expanded={activePopover === 'more'}
          className={btnClass(activePopover === 'more')}
        >
          <MoreHorizontal className="h-3.5 w-3.5" />
        </button>

        {activePopover === 'more' && (
          <div
            role="menu"
            className={`${popoverSurfaceClass} ${popoverPositionClass} right-0 w-40 py-1`}
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                closePopover();
                onClone(drawing.id);
              }}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[var(--tv-elevated)]"
            >
              <CopyPlus className="h-3.5 w-3.5 text-[var(--tv-text-muted)]" />
              <span>Çoğalt</span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                closePopover();
                onCopy(drawing.id);
              }}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[var(--tv-elevated)]"
            >
              <Copy className="h-3.5 w-3.5 text-[var(--tv-text-muted)]" />
              <span>Kopyala</span>
            </button>
            <div className="my-1 h-px bg-[var(--tv-border)]" />
            <button
              type="button"
              role="menuitem"
              onClick={handleSettingsClick}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[var(--tv-elevated)]"
            >
              <Settings className="h-3.5 w-3.5 text-[var(--tv-text-muted)]" />
              <span>Ayarlar...</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
