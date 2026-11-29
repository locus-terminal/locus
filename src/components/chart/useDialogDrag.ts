// [2026-11-28] Ayar pencerelerini başlığından tutup sürükleme (TradingView gibi).
// Pencereye `transform: translate(x, y)` uygulanır; pencere ekrandan dışarı kaçmaz (başlık hep görünür kalır).
import { useCallback, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';

export function useDialogDrag(dialogRef: RefObject<HTMLElement | null>) {
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const offsetRef = useRef(offset);
  offsetRef.current = offset;

  const reset = useCallback(() => setOffset({ x: 0, y: 0 }), []);

  const onHeaderPointerDown = useCallback(
    (e: ReactPointerEvent<HTMLElement>) => {
      if (e.button !== 0) return;
      // Başlıktaki düğmeler (kilit, kapat) sürüklemeyi başlatmaz.
      if ((e.target as HTMLElement).closest('button, input, select, textarea, a')) return;
      const el = dialogRef.current;
      if (!el) return;
      e.preventDefault();
      const startX = e.clientX;
      const startY = e.clientY;
      const base = offsetRef.current;
      const rect = el.getBoundingClientRect();
      // Taban konum (translate'siz) — sınırları buna göre hesapla.
      const baseLeft = rect.left - base.x;
      const baseTop = rect.top - base.y;
      const keep = 48; // pencereden en az bu kadarı ekranda kalsın
      const move = (ev: PointerEvent) => {
        let x = base.x + (ev.clientX - startX);
        let y = base.y + (ev.clientY - startY);
        const left = baseLeft + x;
        const top = baseTop + y;
        if (left < keep - rect.width) x = keep - rect.width - baseLeft;
        if (left > window.innerWidth - keep) x = window.innerWidth - keep - baseLeft;
        if (top < 0) y = -baseTop;
        if (top > window.innerHeight - 40) y = window.innerHeight - 40 - baseTop;
        setOffset({ x, y });
      };
      const up = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', up);
        document.body.style.userSelect = '';
      };
      document.body.style.userSelect = 'none';
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', up);
    },
    [dialogRef],
  );

  return {
    reset,
    dragStyle: offset.x || offset.y ? { transform: `translate(${offset.x}px, ${offset.y}px)` } : undefined,
    headerProps: { onPointerDown: onHeaderPointerDown, style: { cursor: 'move' } as const },
  };
}
