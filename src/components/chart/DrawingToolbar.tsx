import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  Brush,
  Crosshair,
  Eye,
  EyeOff,
  Lock,
  ListTree,
  LockOpen,
  Magnet,
  MousePointer,
  PanelLeftClose,
  PanelLeftOpen,
  Pin,
  Redo2,
  RotateCcw,
  Ruler,
  Settings,
  Square,
  Star,
  Trash2,
  Type,
  Undo2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { DrawingToolType } from '../../types/market.ts';
import type { MagnetMode } from './drawings.ts';
import type { MagnetStrength } from './magnetResolver.ts';
import {
  toggleFavoriteTool,
  toggleFloatingVisible,
  togglePanelCollapsed,
  useDrawingsToolbarStore,
} from './drawingsToolbarStore.ts';

export interface DrawingToolbarProps {
  activeTool: DrawingToolType;
  magnetMode: MagnetMode;
  /** [MAGNET-V2 | spec §1.5] Son seçili güç (kapalıyken de hatırlanır). */
  magnetStrength?: MagnetStrength;
  drawingsLocked: boolean;
  drawingsHidden: boolean;
  stayInDrawingMode?: boolean;
  hasSelection: boolean;
  drawingsCount: number;
  canUndo: boolean;
  canRedo: boolean;
  canZoomOut?: boolean;
  /** Optional controlled override for collapsed state; defaults to drawingsToolbarStore. */
  collapsed?: boolean;
  /** Hide built-in bottom-left restore switch when host renders DrawingsPanelToggle separately. */
  hideCollapsedSwitch?: boolean;
  onToggleCollapsed?: () => void;
  onSelectTool: (tool: DrawingToolType) => void;
  onCycleMagnet: () => void;
  /** [MAGNET-V2 | spec §1.5] Verilirse ana buton aç/kapat yapar (güç korunur); yoksa onCycleMagnet. */
  onToggleMagnet?: () => void;
  /** [MAGNET-V2 | spec §1.5] Zayıf/Güçlü seçimi (köşe düğmesi veya sağ tık). */
  onSetMagnetStrength?: (strength: MagnetStrength) => void;
  onToggleStayInDrawing?: () => void;
  onToggleLock: () => void;
  onToggleHide: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onZoomOut?: () => void;
  onDeleteSelected: () => void;
  onClearAll: () => void;
  onOpenSettings?: () => void;
  /** [W1-C | Object Tree] Verilirse alt kısımda Object Tree düğmesi gösterilir. */
  objectTreeOpen?: boolean;
  onToggleObjectTree?: () => void;
}

type LineToolId = 'trendline' | 'ray' | 'hray' | 'hline' | 'vline';
type FibToolId = 'fib_retracement' | 'fib_extension';
type FlyoutGroupId = 'lines' | 'fib';

export interface DrawingToolMeta<T extends DrawingToolType = DrawingToolType> {
  id: T;
  label: string;
  shortcut?: string;
  renderIcon: () => ReactNode;
}

function TrendLineIcon() {
  return (
    <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.5">
      <line x1="3" y1="12.5" x2="13" y2="3.5" strokeLinecap="round" />
      <circle cx="3" cy="12.5" r="1.4" fill="var(--tv-panel)" />
      <circle cx="13" cy="3.5" r="1.4" fill="var(--tv-panel)" />
    </svg>
  );
}

function RayIcon() {
  return (
    <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.5">
      <line x1="3" y1="12.5" x2="14" y2="2.5" strokeLinecap="round" />
      <circle cx="3" cy="12.5" r="1.4" fill="var(--tv-panel)" />
      <circle cx="8.5" cy="7.5" r="1.2" fill="var(--tv-panel)" />
    </svg>
  );
}

function HRayIcon() {
  return (
    <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.5">
      <line x1="3.5" y1="8" x2="14.5" y2="8" strokeLinecap="round" />
      <circle cx="3.5" cy="8" r="1.5" fill="var(--tv-panel)" />
    </svg>
  );
}

function HLineIcon() {
  return (
    <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.5">
      <line x1="1.5" y1="8" x2="14.5" y2="8" strokeLinecap="round" />
      <circle cx="8" cy="8" r="1.4" fill="var(--tv-panel)" />
    </svg>
  );
}

function VLineIcon() {
  return (
    <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.5">
      <line x1="8" y1="1.5" x2="8" y2="14.5" strokeLinecap="round" />
      <circle cx="8" cy="8" r="1.4" fill="var(--tv-panel)" />
    </svg>
  );
}

function FibRetracementIcon() {
  return (
    <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.3">
      <line x1="2" y1="3" x2="14" y2="3" strokeLinecap="round" />
      <line x1="2" y1="6.3" x2="14" y2="6.3" strokeLinecap="round" opacity="0.8" />
      <line x1="2" y1="9.7" x2="14" y2="9.7" strokeLinecap="round" opacity="0.8" />
      <line x1="2" y1="13" x2="14" y2="13" strokeLinecap="round" />
      <circle cx="4" cy="13" r="1.2" fill="var(--tv-panel)" />
      <circle cx="12" cy="3" r="1.2" fill="var(--tv-panel)" />
    </svg>
  );
}

function FibExtensionIcon() {
  return (
    <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.3">
      <polyline points="2,13 6,4 9.5,9.5" strokeLinecap="round" strokeLinejoin="round" />
      <line x1="8" y1="3" x2="14.5" y2="3" strokeLinecap="round" />
      <line x1="8" y1="6.5" x2="14.5" y2="6.5" strokeLinecap="round" opacity="0.8" />
      <line x1="8" y1="10" x2="14.5" y2="10" strokeLinecap="round" />
      <circle cx="2" cy="13" r="1.1" fill="var(--tv-panel)" />
      <circle cx="6" cy="4" r="1.1" fill="var(--tv-panel)" />
      <circle cx="9.5" cy="9.5" r="1.1" fill="var(--tv-panel)" />
    </svg>
  );
}

const LINE_TOOLS: readonly DrawingToolMeta<LineToolId>[] = [
  { id: 'trendline', label: 'Trend Çizgisi', shortcut: 'Alt+T', renderIcon: TrendLineIcon },
  { id: 'ray', label: 'Işın', renderIcon: RayIcon },
  { id: 'hray', label: 'Yatay Işın', renderIcon: HRayIcon },
  { id: 'hline', label: 'Yatay Çizgi', shortcut: 'Alt+H', renderIcon: HLineIcon },
  { id: 'vline', label: 'Dikey Çizgi', shortcut: 'Alt+V', renderIcon: VLineIcon },
];

const FIB_TOOLS: readonly DrawingToolMeta<FibToolId>[] = [
  {
    id: 'fib_retracement',
    label: 'Fibonacci Düzeltme',
    shortcut: 'Alt+F',
    renderIcon: FibRetracementIcon,
  },
  {
    id: 'fib_extension',
    label: 'Trend Bazlı Fib Uzatma',
    renderIcon: FibExtensionIcon,
  },
];

/** [2026-11-29] Long/Short pozisyon ikonu: yeşil hedef + kırmızı stop kutusu. */
function PositionIcon({ side }: { side: 'long' | 'short' }) {
  const green = side === 'long' ? { y: 2, h: 8 } : { y: 9, h: 7 };
  const red = side === 'long' ? { y: 10, h: 5 } : { y: 3, h: 6 };
  return (
    <svg viewBox="0 0 18 18" className="h-4 w-4" aria-hidden="true">
      <rect x="2" y={green.y} width="14" height={green.h} fill="#089981" opacity="0.85" rx="1" />
      <rect x="2" y={red.y} width="14" height={red.h} fill="#f23645" opacity="0.85" rx="1" />
      <line x1="2" x2="16" y1={side === 'long' ? 10 : 9} y2={side === 'long' ? 10 : 9} stroke="currentColor" strokeWidth="1.2" />
    </svg>
  );
}

export const DRAWING_TOOL_REGISTRY: Readonly<Record<DrawingToolType, DrawingToolMeta>> = {
  cursor: {
    id: 'cursor',
    label: 'İmleç',
    renderIcon: () => <MousePointer className="h-4 w-4" />,
  },
  crosshair: {
    id: 'crosshair',
    label: 'Artı İmleç',
    shortcut: 'Esc',
    renderIcon: () => <Crosshair className="h-4 w-4" />,
  },
  trendline: LINE_TOOLS[0],
  ray: LINE_TOOLS[1],
  hray: LINE_TOOLS[2],
  hline: LINE_TOOLS[3],
  vline: LINE_TOOLS[4],
  fib_retracement: FIB_TOOLS[0],
  fib_extension: FIB_TOOLS[1],
  rectangle: {
    id: 'rectangle',
    label: 'Dikdörtgen',
    shortcut: 'Shift+Alt+R',
    renderIcon: () => <Square className="h-4 w-4" />,
  },
  long_position: {
    id: 'long_position',
    label: 'Long Pozisyon',
    renderIcon: () => <PositionIcon side="long" />,
  },
  short_position: {
    id: 'short_position',
    label: 'Short Pozisyon',
    renderIcon: () => <PositionIcon side="short" />,
  },
  brush: {
    id: 'brush',
    label: 'Fırça / Yol',
    renderIcon: () => <Brush className="h-4 w-4" />,
  },
  text: {
    id: 'text',
    label: 'Metin',
    shortcut: 'T',
    renderIcon: () => <Type className="h-4 w-4" />,
  },
  measure: {
    id: 'measure',
    label: 'Cetvel / Ölçüm',
    shortcut: 'Shift+Sürükle',
    renderIcon: () => <Ruler className="h-4 w-4" />,
  },
  zoom: {
    id: 'zoom',
    label: 'Alan Yakınlaştırma',
    renderIcon: () => <ZoomIn className="h-4 w-4" />,
  },
};

export function renderDrawingToolIcon(tool: DrawingToolType): ReactNode {
  return DRAWING_TOOL_REGISTRY[tool].renderIcon();
}

export function getDrawingToolTooltip(tool: DrawingToolType): string {
  const meta = DRAWING_TOOL_REGISTRY[tool];
  return meta.shortcut ? `${meta.label} · ${meta.shortcut}` : meta.label;
}

function isLineTool(tool: DrawingToolType): tool is LineToolId {
  return (
    tool === 'trendline' ||
    tool === 'ray' ||
    tool === 'hray' ||
    tool === 'hline' ||
    tool === 'vline'
  );
}

function isFibTool(tool: DrawingToolType): tool is FibToolId {
  return tool === 'fib_retracement' || tool === 'fib_extension';
}

function formatTooltip(label: string, shortcut?: string): string {
  return shortcut ? `${label} · ${shortcut}` : label;
}

export interface DrawingsPanelToggleProps {
  collapsed?: boolean;
  onToggle?: () => void;
  className?: string;
}

export function DrawingsPanelToggle({
  collapsed,
  onToggle,
  className = '',
}: DrawingsPanelToggleProps) {
  const store = useDrawingsToolbarStore();
  const isCollapsed = collapsed ?? store.panelCollapsed;
  const handleToggle = onToggle ?? togglePanelCollapsed;

  return (
    <button
      type="button"
      onClick={handleToggle}
      aria-pressed={!isCollapsed}
      title={isCollapsed ? 'Drawings panel (Göster)' : 'Drawings panel (Gizle)'}
      aria-label="Drawings panel"
      className={`flex items-center gap-1.5 rounded-md border border-[var(--tv-border)] bg-[var(--tv-panel)]/95 px-2 py-1 text-[11px] font-medium whitespace-nowrap text-[var(--tv-text)] shadow-md backdrop-blur-sm transition-colors hover:border-[var(--tv-accent)]/60 hover:bg-[var(--tv-elevated)] ${className}`}
    >
      {isCollapsed ? (
        <PanelLeftOpen className="h-3.5 w-3.5 text-[var(--tv-accent)]" />
      ) : (
        <PanelLeftClose className="h-3.5 w-3.5 text-[var(--tv-text-muted)]" />
      )}
      <span>Drawings panel</span>
      <span
        aria-hidden="true"
        className={`relative inline-flex h-3.5 w-6 items-center rounded-full transition-colors ${
          isCollapsed ? 'bg-[var(--tv-border)]' : 'bg-[var(--tv-accent)]'
        }`}
      >
        <span
          className={`inline-block h-2.5 w-2.5 rounded-full bg-white transition-transform ${
            isCollapsed ? 'translate-x-0.5' : 'translate-x-3'
          }`}
        />
      </span>
    </button>
  );
}

export function DrawingToolbar({
  activeTool,
  magnetMode,
  magnetStrength,
  drawingsLocked,
  drawingsHidden,
  stayInDrawingMode = false,
  hasSelection,
  drawingsCount,
  canUndo,
  canRedo,
  canZoomOut = false,
  collapsed,
  hideCollapsedSwitch = false,
  onToggleCollapsed,
  onSelectTool,
  onCycleMagnet,
  onToggleMagnet,
  onSetMagnetStrength,
  onToggleStayInDrawing,
  onToggleLock,
  onToggleHide,
  onUndo,
  onRedo,
  onZoomOut,
  onDeleteSelected,
  onClearAll,
  onOpenSettings,
  objectTreeOpen = false,
  onToggleObjectTree,
}: DrawingToolbarProps) {
  const toolbarStore = useDrawingsToolbarStore();
  const isCollapsed = collapsed ?? toolbarStore.panelCollapsed;
  const handleToggleCollapsed = onToggleCollapsed ?? togglePanelCollapsed;
  const favoriteSet = new Set(toolbarStore.favoriteTools);

  const [lastLineTool, setLastLineTool] = useState<LineToolId>('trendline');
  const [lastFibTool, setLastFibTool] = useState<FibToolId>('fib_retracement');
  const [openFlyout, setOpenFlyout] = useState<FlyoutGroupId | null>(null);
  const [flyoutCoords, setFlyoutCoords] = useState<{ left: number; top: number }>({
    left: 48,
    top: 80,
  });

  const lineAnchorRef = useRef<HTMLDivElement>(null);
  const fibAnchorRef = useRef<HTMLDivElement>(null);
  const flyoutRef = useRef<HTMLDivElement>(null);
  const magnetAnchorRef = useRef<HTMLDivElement>(null);
  const magnetMenuRef = useRef<HTMLDivElement>(null);
  const [magnetMenuOpen, setMagnetMenuOpen] = useState(false);
  const [magnetMenuPos, setMagnetMenuPos] = useState<{ left: number; top: number }>({
    left: 48,
    top: 80,
  });

  useLayoutEffect(() => {
    if (!magnetMenuOpen) return;
    const anchor = magnetAnchorRef.current;
    const menu = magnetMenuRef.current;
    if (!anchor || !menu) return;
    const a = anchor.getBoundingClientRect();
    const m = menu.getBoundingClientRect();
    const margin = 8;
    setMagnetMenuPos({
      left: Math.min(a.right + 6, Math.max(margin, window.innerWidth - m.width - margin)),
      top: Math.max(margin, Math.min(a.top, window.innerHeight - m.height - margin)),
    });
  }, [magnetMenuOpen]);

  useEffect(() => {
    if (!magnetMenuOpen) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node | null;
      if (!t) return;
      if (magnetMenuRef.current?.contains(t) || magnetAnchorRef.current?.contains(t)) return;
      setMagnetMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setMagnetMenuOpen(false);
      }
    };
    window.addEventListener('pointerdown', onDown, { capture: true });
    window.addEventListener('keydown', onKey, { capture: true });
    return () => {
      window.removeEventListener('pointerdown', onDown, { capture: true });
      window.removeEventListener('keydown', onKey, { capture: true });
    };
  }, [magnetMenuOpen]);

  // Remember the last selected tool inside each flyout group
  useEffect(() => {
    if (isLineTool(activeTool)) {
      setLastLineTool(activeTool);
    } else if (isFibTool(activeTool)) {
      setLastFibTool(activeTool);
    }
  }, [activeTool]);

  useEffect(() => {
    if (isCollapsed) {
      setOpenFlyout(null);
    }
  }, [isCollapsed]);

  // Position open flyout cleanly next to its anchor without clipping inside overflow containers
  useLayoutEffect(() => {
    if (!openFlyout) return;
    const anchor =
      openFlyout === 'lines' ? lineAnchorRef.current : fibAnchorRef.current;
    const flyoutEl = flyoutRef.current;
    if (!anchor || !flyoutEl) return;

    const anchorRect = anchor.getBoundingClientRect();
    const flyoutRect = flyoutEl.getBoundingClientRect();
    const margin = 8;
    const left = Math.min(
      anchorRect.right + 6,
      Math.max(margin, window.innerWidth - flyoutRect.width - margin)
    );
    const top = Math.max(
      margin,
      Math.min(anchorRect.top, window.innerHeight - flyoutRect.height - margin)
    );
    flyoutEl.style.left = `${left}px`;
    flyoutEl.style.top = `${top}px`;
    setFlyoutCoords({ left, top });
  }, [openFlyout]);

  // Outside pointerdown + Escape dismissal for open flyout
  useEffect(() => {
    if (!openFlyout) return;

    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (flyoutRef.current?.contains(target)) return;
      if (lineAnchorRef.current?.contains(target)) return;
      if (fibAnchorRef.current?.contains(target)) return;
      setOpenFlyout(null);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpenFlyout(null);
      }
    };

    window.addEventListener('pointerdown', handlePointerDown, { capture: true });
    window.addEventListener('keydown', handleKeyDown, { capture: true });
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown, { capture: true });
      window.removeEventListener('keydown', handleKeyDown, { capture: true });
    };
  }, [openFlyout]);

  if (isCollapsed) {
    if (hideCollapsedSwitch) {
      return null;
    }
    return (
      <div className="relative z-30 w-0 shrink-0 select-none">
        <DrawingsPanelToggle
          collapsed={true}
          onToggle={handleToggleCollapsed}
          className="absolute bottom-2.5 left-2.5"
        />
      </div>
    );
  }

  const toolButtonClass = (active: boolean) =>
    `flex h-8 w-8 items-center justify-center rounded transition-colors ${
      active
        ? 'bg-[var(--tv-accent)] text-white shadow-sm'
        : 'text-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)]'
    }`;

  const toggleButtonClass = (active: boolean, tone: 'accent' | 'warning' = 'accent') =>
    `relative flex h-8 w-8 items-center justify-center rounded transition-colors ${
      active
        ? tone === 'warning'
          ? 'bg-amber-500/20 text-amber-500'
          : 'bg-[var(--tv-accent)]/18 text-[var(--tv-accent)]'
        : 'text-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)]'
    }`;

  const currentLineMeta =
    LINE_TOOLS.find((t) => t.id === lastLineTool) ?? LINE_TOOLS[0];
  const currentFibMeta =
    FIB_TOOLS.find((t) => t.id === lastFibTool) ?? FIB_TOOLS[0];

  const lineGroupActive = isLineTool(activeTool);
  const fibGroupActive = isFibTool(activeTool);

  // [MAGNET-V2 | spec §1.1/§1.5] TradingView: Zayıf = 60px dikey yakınlık, Güçlü = mum sütununda her zaman.
  const splitMagnetUi = Boolean(onToggleMagnet && onSetMagnetStrength);
  const rememberedStrength: MagnetStrength =
    magnetMode === 'off' ? (magnetStrength ?? 'weak') : magnetMode;
  const magnetTitle =
    (magnetMode === 'strong'
      ? 'Güçlü Mıknatıs AÇIK'
      : magnetMode === 'weak'
        ? 'Zayıf Mıknatıs AÇIK'
        : 'Mıknatıs KAPALI') +
    (splitMagnetUi
      ? ' (seçmek için tıklayın · Ctrl/Cmd basılı tutunca geçici tersine döner)'
      : ' (değiştirmek için tıklayın)');
  const magnetOptions: { id: 'off' | MagnetStrength; label: string; hint: string }[] = [
    { id: 'off', label: 'Mıknatıs kapalı', hint: 'Yapışma yok' },
    { id: 'weak', label: 'Zayıf Mıknatıs', hint: 'Yalnız mumun 60 px yakınında yapışır' },
    { id: 'strong', label: 'Güçlü Mıknatıs', hint: 'Mum sütununda her zaman yapışır' },
  ];
  const chooseMagnet = (id: 'off' | MagnetStrength) => {
    setMagnetMenuOpen(false);
    if (id === 'off') {
      if (magnetMode !== 'off') onToggleMagnet?.();
      return;
    }
    onSetMagnetStrength?.(id);
  };

  const activeFlyoutTools: readonly DrawingToolMeta[] =
    openFlyout === 'lines' ? LINE_TOOLS : openFlyout === 'fib' ? FIB_TOOLS : [];

  const renderStandaloneTool = (tool: DrawingToolType) => {
    const meta = DRAWING_TOOL_REGISTRY[tool];
    const isFav = favoriteSet.has(tool);
    return (
      <div key={tool} className="group relative flex items-center justify-center">
        <button
          type="button"
          onClick={() => {
            setOpenFlyout(null);
            onSelectTool(tool);
          }}
          title={formatTooltip(meta.label, meta.shortcut)}
          aria-label={meta.label}
          className={toolButtonClass(activeTool === tool)}
        >
          {meta.renderIcon()}
        </button>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            toggleFavoriteTool(tool);
          }}
          title={isFav ? `${meta.label}: Favorilerden çıkar` : `${meta.label}: Favorilere ekle`}
          aria-label={isFav ? `${meta.label} favorilerden çıkar` : `${meta.label} favorilere ekle`}
          aria-pressed={isFav}
          className={`absolute -top-0.5 -right-0.5 flex h-3.5 w-3.5 items-center justify-center rounded-full border border-[var(--tv-border)] bg-[var(--tv-panel)] transition-opacity ${
            isFav
              ? 'opacity-100 text-amber-400'
              : 'opacity-0 text-[var(--tv-text-muted)] group-hover:opacity-100 hover:text-amber-400'
          }`}
        >
          <Star className={`h-2 w-2 ${isFav ? 'fill-amber-400' : ''}`} />
        </button>
      </div>
    );
  };

  return (
    <aside
      aria-label="Grafik çizim araçları"
      className="flex w-11 shrink-0 flex-col items-center justify-between overflow-y-auto overflow-x-hidden border-r border-[var(--tv-border)] bg-[var(--tv-panel)] py-1.5 select-none"
    >
      {/* Top & Middle: Useful Drawing Tools */}
      <div className="flex flex-col items-center gap-1">
        {/* Group 1: Cursor & Crosshair */}
        <button
          type="button"
          onClick={() => {
            setOpenFlyout(null);
            onSelectTool('cursor');
          }}
          title="İmleç"
          aria-label="İmleç"
          className={toolButtonClass(activeTool === 'cursor')}
        >
          <MousePointer className="h-4 w-4" />
        </button>

        <button
          type="button"
          onClick={() => {
            setOpenFlyout(null);
            onSelectTool('crosshair');
          }}
          title="Artı İmleç · Esc"
          aria-label="Artı İmleç"
          className={toolButtonClass(activeTool === 'crosshair')}
        >
          <Crosshair className="h-4 w-4" />
        </button>

        <div className="my-0.5 h-px w-6 bg-[var(--tv-border)]" />

        {/* Group 2: Line Tools Flyout (Trendline, Ray, H-Ray, H-Line, V-Line) */}
        <div
          ref={lineAnchorRef}
          className="relative flex items-center"
          onContextMenu={(e) => {
            e.preventDefault();
            setOpenFlyout((prev) => (prev === 'lines' ? null : 'lines'));
          }}
        >
          <button
            type="button"
            onClick={() => {
              onSelectTool(lastLineTool);
              setOpenFlyout(null);
            }}
            title={formatTooltip(currentLineMeta.label, currentLineMeta.shortcut)}
            aria-label={currentLineMeta.label}
            className={toolButtonClass(lineGroupActive)}
          >
            {currentLineMeta.renderIcon()}
          </button>
          <button
            type="button"
            onClick={() => setOpenFlyout((prev) => (prev === 'lines' ? null : 'lines'))}
            aria-label="Çizgi araçları menüsü"
            aria-haspopup="menu"
            aria-expanded={openFlyout === 'lines'}
            title="Çizgi araçları"
            className={`absolute right-0 bottom-0 flex h-3 w-3 items-center justify-center rounded-tl rounded-br transition-colors ${
              lineGroupActive
                ? 'text-white/90 hover:text-white'
                : 'text-[var(--tv-text-muted)] hover:text-[var(--tv-text)]'
            }`}
          >
            <svg viewBox="0 0 6 6" className="h-1.5 w-1.5 fill-current">
              <polygon points="1,5 5,5 5,1" />
            </svg>
          </button>
        </div>

        {/* Group 3: Fibonacci Tools Flyout */}
        <div
          ref={fibAnchorRef}
          className="relative flex items-center"
          onContextMenu={(e) => {
            e.preventDefault();
            setOpenFlyout((prev) => (prev === 'fib' ? null : 'fib'));
          }}
        >
          <button
            type="button"
            onClick={() => {
              onSelectTool(lastFibTool);
              setOpenFlyout(null);
            }}
            title={formatTooltip(currentFibMeta.label, currentFibMeta.shortcut)}
            aria-label={currentFibMeta.label}
            className={toolButtonClass(fibGroupActive)}
          >
            {currentFibMeta.renderIcon()}
          </button>
          <button
            type="button"
            onClick={() => setOpenFlyout((prev) => (prev === 'fib' ? null : 'fib'))}
            aria-label="Fibonacci araçları menüsü"
            aria-haspopup="menu"
            aria-expanded={openFlyout === 'fib'}
            title="Fibonacci araçları"
            className={`absolute right-0 bottom-0 flex h-3 w-3 items-center justify-center rounded-tl rounded-br transition-colors ${
              fibGroupActive
                ? 'text-white/90 hover:text-white'
                : 'text-[var(--tv-text-muted)] hover:text-[var(--tv-text)]'
            }`}
          >
            <svg viewBox="0 0 6 6" className="h-1.5 w-1.5 fill-current">
              <polygon points="1,5 5,5 5,1" />
            </svg>
          </button>
        </div>

        {/* Group 4: Shapes & Note (Rectangle, Brush, Text) */}
        {renderStandaloneTool('rectangle')}
        {renderStandaloneTool('brush')}
        {renderStandaloneTool('text')}
        {renderStandaloneTool('long_position')}
        {renderStandaloneTool('short_position')}

        <div className="my-0.5 h-px w-6 bg-[var(--tv-border)]" />

        {/* Group 5: Measure & Area Zoom */}
        {renderStandaloneTool('measure')}
        {renderStandaloneTool('zoom')}

        {canZoomOut && (
          <button
            type="button"
            onClick={() => {
              setOpenFlyout(null);
              onZoomOut?.();
            }}
            title="Uzaklaştır (Zoom Out)"
            aria-label="Uzaklaştır"
            className="flex h-8 w-8 items-center justify-center rounded text-[var(--tv-text-muted)] transition-colors hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)]"
          >
            <ZoomOut className="h-4 w-4" />
          </button>
        )}

        <div className="my-0.5 h-px w-6 bg-[var(--tv-border)]" />

        {/* Bottom Controls: Stay-in-Drawing, Magnet, Lock, Hide, Favorites, Undo/Redo, Delete */}
        <button
          type="button"
          onClick={() => {
            setOpenFlyout(null);
            onToggleStayInDrawing?.();
          }}
          title={
            stayInDrawingMode
              ? 'Çizim Modunda Kal AÇIK (Kapatmak için tıklayın)'
              : 'Çizim Modunda Kal (Art arda çizim yapmak için tıklayın)'
          }
          aria-label="Çizim Modunda Kal"
          aria-pressed={stayInDrawingMode}
          className={toggleButtonClass(stayInDrawingMode, 'accent')}
        >
          <Pin className="h-4 w-4" />
        </button>

{/* [2026-11-29] Mıknatısa tıklayınca menü: Kapalı / Zayıf / Güçlü. Sağ tık hızlıca Zayıf<->Güçlü. */}
        <div
          ref={magnetAnchorRef}
          className="relative flex items-center"
          onContextMenu={(e) => {
            if (!splitMagnetUi) return;
            e.preventDefault();
            onSetMagnetStrength?.(rememberedStrength === 'strong' ? 'weak' : 'strong');
          }}
        >
          <button
            type="button"
            onClick={() => {
              setOpenFlyout(null);
              if (splitMagnetUi) setMagnetMenuOpen((v) => !v);
              else onCycleMagnet();
            }}
            title={magnetTitle}
            aria-label="Mıknatıs"
            aria-haspopup={splitMagnetUi ? 'menu' : undefined}
            aria-expanded={splitMagnetUi ? magnetMenuOpen : undefined}
            aria-pressed={magnetMode !== 'off'}
            className={toggleButtonClass(
              magnetMode !== 'off',
              magnetMode === 'strong' ? 'warning' : 'accent'
            )}
          >
            <Magnet className="h-4 w-4" />
            {magnetMode !== 'off' && (
              <span className="pointer-events-none absolute right-0.5 bottom-0.5 text-[8px] font-bold leading-none">
                {magnetMode === 'strong' ? 'S' : 'W'}
              </span>
            )}
          </button>
        </div>

        <button
          type="button"
          onClick={() => {
            setOpenFlyout(null);
            onToggleLock();
          }}
          title={drawingsLocked ? 'Çizimlerin Kilidini Aç' : 'Tüm Çizimleri Kilitle'}
          aria-label={drawingsLocked ? 'Çizimlerin Kilidini Aç' : 'Tüm Çizimleri Kilitle'}
          aria-pressed={drawingsLocked}
          className={toggleButtonClass(drawingsLocked, 'warning')}
        >
          {drawingsLocked ? (
            <Lock className="h-4 w-4" />
          ) : (
            <LockOpen className="h-4 w-4" />
          )}
        </button>

        <button
          type="button"
          onClick={() => {
            setOpenFlyout(null);
            onToggleHide();
          }}
          title={
            drawingsHidden
              ? 'Çizimleri Göster · Ctrl+Alt+H'
              : 'Tüm Çizimleri Gizle · Ctrl+Alt+H'
          }
          aria-label={drawingsHidden ? 'Çizimleri Göster' : 'Tüm Çizimleri Gizle'}
          aria-pressed={drawingsHidden}
          className={toggleButtonClass(drawingsHidden, 'warning')}
        >
          {drawingsHidden ? (
            <EyeOff className="h-4 w-4" />
          ) : (
            <Eye className="h-4 w-4" />
          )}
        </button>

        {/* Star (Favorites) Floating Toolbar Toggle */}
        <button
          type="button"
          onClick={() => {
            setOpenFlyout(null);
            toggleFloatingVisible();
          }}
          title={
            toolbarStore.floatingVisible
              ? 'Favori Araçlar Çubuğunu Gizle'
              : 'Favori Araçlar Çubuğunu Göster'
          }
          aria-label="Favori Çizim Araçları"
          aria-pressed={toolbarStore.floatingVisible}
          className={toggleButtonClass(toolbarStore.floatingVisible, 'warning')}
        >
          <Star
            className={`h-4 w-4 ${
              toolbarStore.floatingVisible ? 'fill-amber-400 text-amber-400' : ''
            }`}
          />
        </button>

        <div className="my-0.5 h-px w-6 bg-[var(--tv-border)]" />

        <button
          type="button"
          disabled={!canUndo || drawingsLocked}
          onClick={onUndo}
          title="Geri Al · Ctrl+Z"
          aria-label="Geri Al"
          className="flex h-7 w-8 items-center justify-center rounded text-[var(--tv-text-muted)] transition-colors hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)] disabled:cursor-not-allowed disabled:opacity-35"
        >
          <Undo2 className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          disabled={!canRedo || drawingsLocked}
          onClick={onRedo}
          title="Yinele · Ctrl+Y"
          aria-label="Yinele"
          className="flex h-7 w-8 items-center justify-center rounded text-[var(--tv-text-muted)] transition-colors hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)] disabled:cursor-not-allowed disabled:opacity-35"
        >
          <Redo2 className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          disabled={drawingsLocked || (!hasSelection && drawingsCount === 0)}
          onClick={hasSelection ? onDeleteSelected : onClearAll}
          title={
            drawingsLocked
              ? 'Silmek için çizim kilidini açın'
              : hasSelection
                ? 'Seçili Çizimi Sil · Del'
                : drawingsCount > 0
                  ? `${drawingsCount} Çizimi Kaldır`
                  : 'Kaldırılacak çizim yok'
          }
          aria-label={hasSelection ? 'Seçili çizimi sil' : 'Tüm çizimleri kaldır'}
          className={`flex h-8 w-8 items-center justify-center rounded transition-colors disabled:cursor-not-allowed disabled:opacity-35 ${
            hasSelection && !drawingsLocked
              ? 'bg-[#f23645]/15 text-[#f23645] hover:bg-[#f23645]/25'
              : 'text-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)] hover:text-[#f23645]'
          }`}
        >
          <Trash2 className="h-4 w-4" />
        </button>

        {hasSelection && drawingsCount > 1 && !drawingsLocked && (
          <button
            type="button"
            onClick={onClearAll}
            title={`Tüm ${drawingsCount} Çizimi Kaldır`}
            aria-label="Tüm çizimleri kaldır"
            className="flex h-7 w-8 items-center justify-center rounded text-[var(--tv-text-muted)] transition-colors hover:bg-[var(--tv-elevated)] hover:text-[#f23645]"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {/* Footer: Count badge + Settings + Drawings panel collapse toggle */}
      <div className="mt-1 flex flex-col items-center gap-1 pt-1">
        {drawingsCount > 0 && (
          <div
            className="rounded bg-[var(--tv-elevated)] px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-[var(--tv-text-muted)]"
            title={`${drawingsCount} kayıtlı çizim`}
          >
            {drawingsCount}
          </div>
        )}

        {/* [W1-C | Object Tree] TradingView "Object Tree" paneli aç/kapa. */}
        {onToggleObjectTree && (
          <button
            type="button"
            data-object-tree-toggle="true"
            onClick={() => {
              setOpenFlyout(null);
              onToggleObjectTree();
            }}
            title="Object Tree"
            aria-label="Object Tree"
            aria-pressed={objectTreeOpen}
            className={`flex h-8 w-8 items-center justify-center rounded transition-colors ${
              objectTreeOpen
                ? 'bg-[var(--tv-accent)]/15 text-[var(--tv-accent)]'
                : 'text-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)]'
            }`}
          >
            <ListTree className="h-4 w-4" />
          </button>
        )}

        <button
          type="button"
          onClick={() => {
            setOpenFlyout(null);
            onOpenSettings?.();
          }}
          title="Grafik Ayarları"
          aria-label="Grafik Ayarları"
          className="flex h-8 w-8 items-center justify-center rounded text-[var(--tv-text-muted)] transition-colors hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)]"
        >
          <Settings className="h-4 w-4" />
        </button>

        {/* Prominent "Drawings panel" collapse switch */}
        <button
          type="button"
          onClick={() => {
            setOpenFlyout(null);
            handleToggleCollapsed();
          }}
          title="Drawings panel (Sol paneli gizle)"
          aria-label="Drawings panel gizle"
          aria-pressed={true}
          className="flex h-8 w-8 flex-col items-center justify-center gap-0.5 rounded border border-[var(--tv-border)]/70 bg-[var(--tv-bg)]/60 text-[var(--tv-text-muted)] transition-colors hover:border-[var(--tv-accent)]/60 hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)]"
        >
          <PanelLeftClose className="h-3.5 w-3.5" />
          <span className="h-1 w-4 rounded-full bg-[var(--tv-accent)]" />
        </button>
      </div>

      {/* Portal Flyout Menu for Grouped Tools with Per-Tool Favorite Star Toggle */}
      {openFlyout &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={flyoutRef}
            role="menu"
            aria-label={
              openFlyout === 'lines' ? 'Çizgi araçları' : 'Fibonacci araçları'
            }
            data-modal="true"
            style={{ left: `${flyoutCoords.left}px`, top: `${flyoutCoords.top}px` }}
            className="fixed z-[950] min-w-[238px] rounded-md border border-[var(--tv-border)] bg-[var(--tv-panel)] py-1 text-xs shadow-2xl select-none"
          >
            <div className="border-b border-[var(--tv-border)] px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--tv-text-muted)]">
              {openFlyout === 'lines' ? 'Çizgi Araçları' : 'Fibonacci Araçları'}
            </div>
            {activeFlyoutTools.map((tool) => {
              const isSelected = activeTool === tool.id;
              const isFav = favoriteSet.has(tool.id);
              return (
                <div
                  key={tool.id}
                  className={`flex w-full items-center justify-between gap-2 px-2 py-0.5 transition-colors ${
                    isSelected
                      ? 'bg-[var(--tv-accent)]/15 text-[var(--tv-accent)]'
                      : 'text-[var(--tv-text)] hover:bg-[var(--tv-elevated)]'
                  }`}
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      if (isLineTool(tool.id)) setLastLineTool(tool.id);
                      if (isFibTool(tool.id)) setLastFibTool(tool.id);
                      onSelectTool(tool.id);
                      setOpenFlyout(null);
                    }}
                    className={`flex min-w-0 flex-1 items-center justify-between gap-3 rounded px-1 py-1 text-left ${
                      isSelected ? 'font-semibold' : ''
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <span className="flex h-4 w-4 shrink-0 items-center justify-center">
                        {tool.renderIcon()}
                      </span>
                      <span className="truncate">{tool.label}</span>
                    </span>
                    {tool.shortcut && (
                      <span className="shrink-0 text-[10px] font-normal tabular-nums text-[var(--tv-text-muted)]">
                        {tool.shortcut}
                      </span>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleFavoriteTool(tool.id);
                    }}
                    title={isFav ? 'Favorilerden çıkar' : 'Favorilere ekle'}
                    aria-label={`${tool.label} favori`}
                    aria-pressed={isFav}
                    className={`flex h-6 w-6 shrink-0 items-center justify-center rounded transition-colors ${
                      isFav
                        ? 'text-amber-400 hover:bg-amber-400/15'
                        : 'text-[var(--tv-text-muted)] hover:bg-[var(--tv-bg)] hover:text-amber-400'
                    }`}
                  >
                    <Star className={`h-3.5 w-3.5 ${isFav ? 'fill-amber-400' : ''}`} />
                  </button>
                </div>
              );
            })}
          </div>,
          document.body
        )}

      {magnetMenuOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={magnetMenuRef}
            role="menu"
            aria-label="Mıknatıs"
            data-modal="true"
            style={{ left: `${magnetMenuPos.left}px`, top: `${magnetMenuPos.top}px` }}
            className="fixed z-[950] min-w-[250px] rounded-md border border-[var(--tv-border)] bg-[var(--tv-panel)] py-1 text-xs shadow-2xl select-none"
          >
            <div className="border-b border-[var(--tv-border)] px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--tv-text-muted)]">
              Mıknatıs
            </div>
            {magnetOptions.map((opt) => {
              const selected = magnetMode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={selected}
                  onClick={() => chooseMagnet(opt.id)}
                  className={`flex w-full items-center justify-between gap-3 px-3 py-1.5 text-left transition-colors ${
                    selected
                      ? 'bg-[var(--tv-accent)]/15 font-semibold text-[var(--tv-accent)]'
                      : 'text-[var(--tv-text)] hover:bg-[var(--tv-elevated)]'
                  }`}
                >
                  <span className="flex flex-col">
                    <span>{opt.label}</span>
                    <span className="text-[10px] font-normal text-[var(--tv-text-muted)]">{opt.hint}</span>
                  </span>
                  {opt.id !== 'off' && (
                    <span className="text-[9px] font-bold">{opt.id === 'strong' ? 'S' : 'W'}</span>
                  )}
                </button>
              );
            })}
          </div>,
          document.body
        )}
    </aside>
  );
}
