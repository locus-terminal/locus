import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import type { DrawingToolType } from '../../types/market.ts';
import {
  getDrawingToolTooltip,
  renderDrawingToolIcon,
} from './DrawingToolbar.tsx';
import {
  setFavoriteTools,
  setFloatingPos,
  useDrawingsToolbarStore,
} from './drawingsToolbarStore.ts';

export interface FloatingFavoritesPillProps {
  activeTool: DrawingToolType;
  onSelectTool: (tool: DrawingToolType) => void;
  containerRef?: RefObject<HTMLElement | null>;
  containerWidth?: number;
  containerHeight?: number;
  className?: string;
}

const EDGE_MARGIN = 8;

function clampPosition(
  x: number,
  y: number,
  pillWidth: number,
  pillHeight: number,
  boundsWidth: number,
  boundsHeight: number,
): { x: number; y: number } {
  const maxX = Math.max(EDGE_MARGIN, boundsWidth - pillWidth - EDGE_MARGIN);
  const maxY = Math.max(EDGE_MARGIN, boundsHeight - pillHeight - EDGE_MARGIN);
  return {
    x: Math.round(Math.max(EDGE_MARGIN, Math.min(x, maxX))),
    y: Math.round(Math.max(EDGE_MARGIN, Math.min(y, maxY))),
  };
}

export function FloatingFavoritesPill({
  activeTool,
  onSelectTool,
  containerRef,
  containerWidth,
  containerHeight,
  className = '',
}: FloatingFavoritesPillProps) {
  const { floatingVisible, floatingPos, favoriteTools } = useDrawingsToolbarStore();
  const pillRef = useRef<HTMLDivElement>(null);
  const posRef = useRef(floatingPos);

  // [2026-11-29] Araçları çubuk içinde tutup sürükleyerek sırala. 5 px'ten az hareket = normal tıklama.
  const toolBtnRefs = useRef<Map<DrawingToolType, HTMLButtonElement>>(new Map());
  const reorderRef = useRef<{
    pointerId: number;
    tool: DrawingToolType;
    startX: number;
    centers: number[];
    from: number;
    active: boolean;
  } | null>(null);
  const suppressClickRef = useRef(false);
  const [reorderView, setReorderView] = useState<{
    tool: DrawingToolType;
    dx: number;
    to: number;
  } | null>(null);

  const targetIndexFor = (centers: number[], from: number, clientX: number): number => {
    // Diğer öğelerin ortalarına göre yeni sıra (sürüklenen hariç).
    let to = 0;
    centers.forEach((c, i) => {
      if (i !== from && clientX > c) to += 1;
    });
    return to;
  };

  const handleToolPointerDown = (e: ReactPointerEvent<HTMLButtonElement>, tool: DrawingToolType) => {
    if (e.button !== 0) return;
    const centers = favoriteTools.map((t) => {
      const r = toolBtnRefs.current.get(t)?.getBoundingClientRect();
      return r ? r.left + r.width / 2 : 0;
    });
    reorderRef.current = {
      pointerId: e.pointerId,
      tool,
      startX: e.clientX,
      centers,
      from: favoriteTools.indexOf(tool),
      active: false,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleToolPointerMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const r = reorderRef.current;
    if (!r || r.pointerId !== e.pointerId) return;
    const dx = e.clientX - r.startX;
    if (!r.active && Math.abs(dx) < 5) return;
    r.active = true;
    setReorderView({ tool: r.tool, dx, to: targetIndexFor(r.centers, r.from, e.clientX) });
  };

  const finishToolReorder = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const r = reorderRef.current;
    if (!r || r.pointerId !== e.pointerId) return;
    reorderRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setReorderView(null);
    if (!r.active) return;
    suppressClickRef.current = true;
    if (e.type === 'pointercancel') return;
    const to = targetIndexFor(r.centers, r.from, e.clientX);
    if (to === r.from) return;
    const next = favoriteTools.filter((t) => t !== r.tool);
    next.splice(to, 0, r.tool);
    setFavoriteTools(next);
  };
  posRef.current = floatingPos;

  const dragRef = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    originX: number;
    originY: number;
    latestX: number;
    latestY: number;
    rafId: number | null;
  } | null>(null);

  // [2026-11-28] Çubuk artık grafiğe bağlı değil: pencerenin her yerine (üst çubuğa da) taşınabilir.
  // Konum pencere koordinatıdır; sınır = pencere.
  void containerRef;
  void containerWidth;
  void containerHeight;
  const resolveBounds = useCallback(() => {
    const el = pillRef.current;
    const pillW = el?.offsetWidth || 180;
    const pillH = el?.offsetHeight || 40;
    return { boundsW: window.innerWidth, boundsH: window.innerHeight, pillW, pillH };
  }, []);

  // [SIM-MED-27 | sim-9 #12] Re-clamp floating favorites pill synchronously and on container/pill resize
  const reclampToBounds = useCallback(() => {
    if (!floatingVisible) return;
    const el = pillRef.current;
    if (!el) return;
    // [SIM-MED-27 | sim-9 #12] Skip during active drag: posRef is stale mid-drag and resize would snap the pill back (pointermove re-clamps itself)
    if (dragRef.current) return;
    const { boundsW, boundsH, pillW, pillH } = resolveBounds();
    const current = posRef.current;
    const clamped = clampPosition(
      current.x,
      current.y,
      pillW,
      pillH,
      boundsW,
      boundsH,
    );
    el.style.transform = `translate3d(${clamped.x}px, ${clamped.y}px, 0)`;
    if (clamped.x !== current.x || clamped.y !== current.y) {
      setFloatingPos(clamped);
    }
  }, [floatingVisible, resolveBounds]);

  // Clamp GPU transform synchronously whenever visibility, favorites count, or container bounds change
  useLayoutEffect(() => {
    reclampToBounds();
  }, [floatingVisible, floatingPos.x, floatingPos.y, favoriteTools.length, reclampToBounds]);

  // [SIM-MED-27 | sim-9 #12] Observe host container & pill size changes (e.g. Watchlist toggle / viewport shrink)
  useEffect(() => {
    if (!floatingVisible) return;
    const el = pillRef.current;
    const ro =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            reclampToBounds();
          })
        : null;
    if (ro && el) ro.observe(el);
    window.addEventListener('resize', reclampToBounds);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', reclampToBounds);
    };
  }, [floatingVisible, reclampToBounds]);

  // Cleanup any in-flight rAF on unmount
  useEffect(() => {
    return () => {
      if (dragRef.current?.rafId !== null && dragRef.current?.rafId !== undefined) {
        window.cancelAnimationFrame(dragRef.current.rafId);
      }
    };
  }, []);

  if (!floatingVisible) {
    return null;
  }

  const handleGripPointerDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();

    const el = pillRef.current;
    if (!el) return;

    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);

    dragRef.current = {
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      originX: posRef.current.x,
      originY: posRef.current.y,
      latestX: posRef.current.x,
      latestY: posRef.current.y,
      rafId: null,
    };
  };

  const handleGripPointerMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;

    const { boundsW, boundsH, pillW, pillH } = resolveBounds();
    const rawX = drag.originX + (e.clientX - drag.startClientX);
    const rawY = drag.originY + (e.clientY - drag.startClientY);
    const clamped = clampPosition(rawX, rawY, pillW, pillH, boundsW, boundsH);

    drag.latestX = clamped.x;
    drag.latestY = clamped.y;

    if (drag.rafId === null) {
      drag.rafId = window.requestAnimationFrame(() => {
        if (!dragRef.current) return;
        dragRef.current.rafId = null;
        if (pillRef.current) {
          pillRef.current.style.transform = `translate3d(${dragRef.current.latestX}px, ${dragRef.current.latestY}px, 0)`;
        }
      });
    }
  };

  const finishDrag = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    if (drag.rafId !== null) {
      window.cancelAnimationFrame(drag.rafId);
    }
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    const finalPos = { x: drag.latestX, y: drag.latestY };
    dragRef.current = null;
    if (pillRef.current) {
      pillRef.current.style.transform = `translate3d(${finalPos.x}px, ${finalPos.y}px, 0)`;
    }
    setFloatingPos(finalPos);
  };

  return createPortal(
    <div
      ref={pillRef}
      role="toolbar"
      aria-label="Favori çizim araçları"
      data-floating-favorites="true"
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      style={{
        transform: `translate3d(${floatingPos.x}px, ${floatingPos.y}px, 0)`,
      }}
      // [2026-11-28] TradingView favori çubuğu gibi: opak siyah, bulanıklık yok, ince ikonlar, uzun yuvarlak dikdörtgen.
      className={`fixed top-0 left-0 z-[60] flex h-10 items-center gap-0.5 rounded-[10px] bg-[#0f0f0f] px-1 text-[#dbdbdb] shadow-[0_2px_10px_rgba(0,0,0,0.35)] will-change-transform select-none ${className}`}
    >
      {/* Drag Grip Handle */}
      <button
        type="button"
        onPointerDown={handleGripPointerDown}
        onPointerMove={handleGripPointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        title="Sürükleyerek taşı"
        aria-label="Favori araç çubuğunu taşı"
        className="flex h-8 w-4 cursor-grab items-center justify-center rounded text-[#6a6a6a] transition-colors hover:text-white active:cursor-grabbing"
      >
        <svg width="6" height="14" viewBox="0 0 6 14" fill="currentColor" aria-hidden="true">
          <circle cx="1.5" cy="2" r="1.1" />
          <circle cx="4.5" cy="2" r="1.1" />
          <circle cx="1.5" cy="7" r="1.1" />
          <circle cx="4.5" cy="7" r="1.1" />
          <circle cx="1.5" cy="12" r="1.1" />
          <circle cx="4.5" cy="12" r="1.1" />
        </svg>
      </button>

      {favoriteTools.length === 0 ? (
        <span className="px-2 text-[11px] whitespace-nowrap text-[#9598a1]">
          ★ ile favori ekle
        </span>
      ) : (
        favoriteTools.map((tool) => {
          const isActive = activeTool === tool;
          const dragging = reorderView?.tool === tool;
          // Bırakılınca gireceği yerin solunda mavi çizgi.
          const fromIdx = reorderView ? favoriteTools.indexOf(reorderView.tool) : -1;
          const others = reorderView ? favoriteTools.filter((t) => t !== reorderView.tool) : [];
          const showMarkerBefore =
            reorderView !== null &&
            !dragging &&
            reorderView.to !== fromIdx &&
            others[reorderView.to] === tool;
          const showMarkerAfter =
            reorderView !== null &&
            !dragging &&
            reorderView.to !== fromIdx &&
            reorderView.to === others.length &&
            others[others.length - 1] === tool;
          return (
            <button
              key={tool}
              type="button"
              ref={(el) => {
                if (el) toolBtnRefs.current.set(tool, el);
                else toolBtnRefs.current.delete(tool);
              }}
              onPointerDown={(e) => handleToolPointerDown(e, tool)}
              onPointerMove={handleToolPointerMove}
              onPointerUp={finishToolReorder}
              onPointerCancel={finishToolReorder}
              style={
                dragging
                  ? {
                      transform: `translateX(${reorderView.dx}px)`,
                      zIndex: 1,
                      position: 'relative',
                      background: '#2a2a2a',
                      cursor: 'grabbing',
                    }
                  : {
                      boxShadow: showMarkerBefore
                        ? 'inset 2px 0 0 #2962ff'
                        : showMarkerAfter
                          ? 'inset -2px 0 0 #2962ff'
                          : undefined,
                    }
              }
              onClick={() => {
                if (suppressClickRef.current) {
                  suppressClickRef.current = false;
                  return;
                }
                onSelectTool(tool);
              }}
              title={getDrawingToolTooltip(tool)}
              aria-label={getDrawingToolTooltip(tool)}
              aria-pressed={isActive}
              className={`flex h-8 w-9 items-center justify-center rounded-md transition-colors [&_svg]:h-[22px] [&_svg]:w-[22px] ${
                isActive ? 'bg-[#2a2a2a] text-[#2962ff]' : 'text-[#dbdbdb] hover:bg-[#2a2a2a] hover:text-white'
              }`}
            >
              {renderDrawingToolIcon(tool)}
            </button>
          );
        })
      )}

    </div>,
    document.body,
  );
}
