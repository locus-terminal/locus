// [W1-D | legend] Genel TradingView tarzı gösterge legend satırı (tüm göstergelerde aynı görünüm/davranış):
// ad + parametreler + değer; üzerine gelince göz (gizle/göster), dişli (ayarlar), × (kaldır); çift tık ayarlar.
// Grafik pointer işleyicileri role="toolbar" hedeflerini UI katmanı sayar; olaylar burada da durdurulur.

import type { ReactNode } from 'react';
import { Eye, EyeOff, Settings, X } from 'lucide-react';

export function IndicatorLegendRow({
  id,
  name,
  params,
  value,
  hidden,
  title,
  onToggleHidden,
  onOpenSettings,
  onRemove,
}: {
  id: string;
  name: string;
  params?: ReactNode;
  value?: ReactNode;
  hidden: boolean;
  title?: string;
  onToggleHidden: () => void;
  onOpenSettings: () => void;
  onRemove: () => void;
}) {
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  const iconBtn =
    'flex h-[18px] w-[18px] items-center justify-center rounded-[3px] opacity-70 transition hover:bg-current/10 hover:opacity-100';
  return (
    <div
      role="toolbar"
      aria-label={`${name} göstergesi`}
      data-indicator-legend={id}
      title={title}
      onPointerDown={stop}
      onMouseDown={stop}
      onClick={stop}
      onContextMenu={stop}
      onDoubleClick={(e) => {
        e.stopPropagation();
        onOpenSettings();
      }}
      className="group pointer-events-auto -ml-1 inline-flex h-[22px] max-w-full items-center gap-1.5 self-start rounded border border-transparent px-1 text-[11px] leading-none transition-colors hover:border-current/20 hover:bg-current/5"
    >
      <span className={`whitespace-nowrap ${hidden ? 'opacity-45' : ''}`}>
        <span className="font-medium">{name}</span>
        {params !== undefined && params !== null && <span className="opacity-60"> {params}</span>}
      </span>
      {!hidden && value !== undefined && value !== null && (
        <span className="inline-flex min-w-0 items-center gap-1.5 whitespace-nowrap tabular-nums">{value}</span>
      )}
      <span
        className={`items-center gap-0.5 ${hidden ? 'inline-flex' : 'hidden group-hover:inline-flex group-focus-within:inline-flex'}`}
      >
        <button
          type="button"
          className={iconBtn}
          title={hidden ? 'Göster' : 'Gizle'}
          aria-label={hidden ? `${name} göster` : `${name} gizle`}
          aria-pressed={hidden}
          onClick={(e) => {
            e.stopPropagation();
            onToggleHidden();
          }}
        >
          {hidden ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
        </button>
        <button
          type="button"
          className={iconBtn}
          title="Ayarlar"
          aria-label={`${name} ayarları`}
          onClick={(e) => {
            e.stopPropagation();
            onOpenSettings();
          }}
        >
          <Settings className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          className={iconBtn}
          title="Kaldır"
          aria-label={`${name} göstergesini kaldır`}
          onClick={(e) => {
            e.stopPropagation();
            onRemove();
          }}
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </span>
    </div>
  );
}
