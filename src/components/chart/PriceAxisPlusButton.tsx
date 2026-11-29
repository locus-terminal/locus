// [2026-11-28] TradingView'deki gibi: imleç hizasında, fiyat ekseninin hemen solunda "+" düğmesi.
// Tıklayınca menü: o fiyata alarm ekle / yatay çizgi çiz. (Emir verme yok: uygulama MT5'e yalnız okuma için bağlı.)
// Düğme ve menü body'ye portal edilir: grafiğin çizim/kaydırma dinleyicilerine olay sızmaz.
import { useEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { BellPlus, CirclePlus, Minus } from 'lucide-react';
import type { BarPrice, Coordinate, IChartApi } from 'lightweight-charts';

interface Props {
  chartRef: RefObject<IChartApi | null>;
  seriesRef: RefObject<{ coordinateToPrice(y: Coordinate): BarPrice | null } | null>;
  hostRef: RefObject<HTMLDivElement | null>;
  symbolLabel: string;
  formatPrice: (price: number) => string;
  disabled?: boolean;
  onAddAlert: (price: number) => void;
  onDrawHorizontalLine: (price: number) => void;
}

// (eski 18px yuvarlak düğme kaldırıldı)
// [2026-11-28] TradingView görünümü: fiyat etiketine yapışık siyah kutu içinde çember-artı.
const BTN_W = 22;
const BTN_H = 20;

export function PriceAxisPlusButton({
  chartRef,
  seriesRef,
  hostRef,
  symbolLabel,
  formatPrice,
  disabled = false,
  onAddAlert,
  onDrawHorizontalLine,
}: Props) {
  const [pos, setPos] = useState<{ x: number; y: number; price: number } | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; price: number } | null>(null);
  const overBtnRef = useRef(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuOpenRef = useRef(false);
  menuOpenRef.current = menu !== null;

  useEffect(() => {
    const host = hostRef.current;
    const wrap = host?.parentElement;
    if (!host || !wrap || disabled) {
      setPos(null);
      return;
    }
    const onMove = (e: PointerEvent) => {
      if (menuOpenRef.current) return;
      const chart = chartRef.current;
      const series = seriesRef.current;
      if (!chart || !series || e.buttons !== 0) {
        setPos(null);
        return;
      }
      const rect = host.getBoundingClientRect();
      let leftW = 0;
      let paneW = 0;
      let paneH = 0;
      try {
        leftW = chart.priceScale('left').width();
      } catch {
        leftW = 0;
      }
      try {
        paneW = chart.timeScale().width();
        paneH = chart.panes()[0]?.getHeight() ?? 0;
      } catch {
        setPos(null);
        return;
      }
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      // yalnız ana bölme (fiyat grafiği) ve fiyat ekseni bandı
      if (y < 0 || y > paneH || x < leftW || x > rect.width) {
        if (!overBtnRef.current) setPos(null);
        return;
      }
      const price = series.coordinateToPrice(y as Coordinate);
      if (price === null || !Number.isFinite(price as number)) {
        setPos(null);
        return;
      }
      setPos({ x: rect.left + leftW + paneW - BTN_W, y: rect.top + y, price: price as number });
    };
    const onLeave = () => {
      setTimeout(() => {
        if (!overBtnRef.current && !menuOpenRef.current) setPos(null);
      }, 0);
    };
    wrap.addEventListener('pointermove', onMove, { passive: true });
    wrap.addEventListener('pointerleave', onLeave);
    return () => {
      wrap.removeEventListener('pointermove', onMove);
      wrap.removeEventListener('pointerleave', onLeave);
    };
  }, [chartRef, seriesRef, hostRef, disabled]);

  // menü: dışarı tık / Escape kapatır
  useEffect(() => {
    if (!menu) return;
    const onDown = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setMenu(null);
      }
    };
    document.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [menu]);

  if (typeof document === 'undefined') return null;
  const shown = menu ?? pos;
  if (!shown) return null;
  const label = formatPrice(shown.price);

  const item = (icon: React.ReactNode, text: string, shortcut: string, run: () => void) => (
    <button
      type="button"
      role="menuitem"
      onClick={() => {
        setMenu(null);
        setPos(null);
        run();
      }}
      className="flex w-full items-center gap-3 rounded-md px-3 py-2 text-left text-[13px] text-[var(--tv-text)] hover:bg-[var(--tv-elevated)]"
    >
      <span className="flex h-5 w-5 items-center justify-center text-[var(--tv-text-muted)]">{icon}</span>
      <span className="flex-1 whitespace-nowrap">{text}</span>
      <span className="ml-4 text-[11px] text-[var(--tv-text-muted)]">{shortcut}</span>
    </button>
  );

  return createPortal(
    <>
      <button
        type="button"
        aria-label={`${label} fiyatı için menü`}
        title="Alarm ekle / yatay çizgi"
        onPointerEnter={() => (overBtnRef.current = true)}
        onPointerLeave={() => (overBtnRef.current = false)}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          const p = pos ?? menu;
          if (!p) return;
          setMenu(menu ? null : { x: p.x, y: p.y, price: p.price });
        }}
        style={{ position: 'fixed', left: shown.x, top: shown.y - BTN_H / 2, width: BTN_W, height: BTN_H, zIndex: 1100 }}
        className={`flex items-center justify-center rounded-l-[3px] bg-black ${menu ? 'text-[#2962ff]' : 'text-white hover:text-[#2962ff]'}`}
      >
        <CirclePlus size={15} strokeWidth={1.5} />
      </button>
      {menu && (
        <div
          ref={menuRef}
          role="menu"
          style={{
            position: 'fixed',
            right: Math.max(8, window.innerWidth - menu.x - BTN_W),
            top: Math.min(menu.y + BTN_H / 2 + 6, window.innerHeight - 120),
            zIndex: 1101,
          }}
          className="min-w-[300px] rounded-lg border border-[var(--tv-border)] bg-[var(--tv-panel)] p-1.5 shadow-2xl"
        >
          {item(<BellPlus size={18} />, `${symbolLabel} için ${label} fiyatına alarm ekle`, 'Alt+A', () =>
            onAddAlert(menu.price)
          )}
          <div className="my-1 border-t border-[var(--tv-border)]" />
          {item(<Minus size={18} />, `${label} fiyatına yatay çizgi çiz`, 'Alt+H', () =>
            onDrawHorizontalLine(menu.price)
          )}
        </div>
      )}
    </>,
    document.body
  );
}
