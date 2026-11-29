// [BACKTEST | 2026-11-29] Backtest sayfalarının ortak UI parçaları (modal, kart, buton, alanlar).
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { CalendarDays, X } from 'lucide-react';

// ---------------------------------------------------------------- katman sayacı (Esc önceliği)
const overlayStack: number[] = [];
let overlaySeq = 0;
/** Açık modal/çekmece var mı? Ana Esc işleyicisi bunu kontrol eder. */
export function isOverlayOpen(): boolean {
  return overlayStack.length > 0;
}

/** Esc yalnız en üstteki katmanı kapatır. */
function useOverlay(onClose: () => void): void {
  const ref = useRef(onClose);
  useEffect(() => {
    ref.current = onClose;
  }, [onClose]);
  useEffect(() => {
    const id = ++overlaySeq;
    overlayStack.push(id);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && overlayStack[overlayStack.length - 1] === id) ref.current();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      // Aynı Esc olayında alttaki katmanlar/ana işleyici bu katmanı hâlâ açık görsün.
      window.setTimeout(() => {
        const i = overlayStack.indexOf(id);
        if (i >= 0) overlayStack.splice(i, 1);
      }, 0);
    };
  }, []);
}

// ---------------------------------------------------------------- sınıflar
export const inputCls =
  'h-9 w-full rounded-md border border-[var(--tv-border)] bg-[var(--tv-bg)] px-3 text-[13px] text-[var(--tv-text)] outline-none placeholder:text-[var(--tv-text-muted)] focus:border-[var(--tv-accent)]';
export const selectCls =
  'h-9 rounded-md border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2 text-[13px] text-[var(--tv-text)] outline-none focus:border-[var(--tv-accent)]';
export const cardCls = 'rounded-xl border border-[var(--tv-border)] bg-[var(--tv-panel)]';
export const thCls = 'whitespace-nowrap px-3 py-2 text-left text-[11px] font-medium uppercase tracking-wide text-[var(--tv-text-muted)]';
export const tdCls = 'whitespace-nowrap px-3 py-2 text-[13px]';

// ---------------------------------------------------------------- modal
export function Modal({
  title,
  onClose,
  children,
  footer,
  width = 520,
}: {
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  width?: number;
}) {
  useOverlay(onClose);
  return (
    <div
      className="fixed inset-0 z-[95] flex items-center justify-center bg-black/60 p-4 backdrop-blur-[1px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        className="flex max-h-[92vh] w-full flex-col overflow-hidden rounded-xl border border-[var(--tv-border)] bg-[var(--tv-panel)] text-[var(--tv-text)] shadow-2xl"
        style={{ maxWidth: width }}
      >
        <div className="flex shrink-0 items-center justify-between border-b border-[var(--tv-border)] px-5 py-3.5">
          <h2 className="text-[15px] font-semibold">{title}</h2>
          <IconButton title="Kapat" onClick={onClose}>
            <X className="h-4 w-4" />
          </IconButton>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="flex shrink-0 items-center justify-end gap-2 border-t border-[var(--tv-border)] px-5 py-3">{footer}</div>}
      </div>
    </div>
  );
}

export function ConfirmDialog({
  title,
  message,
  confirmText = 'Sil',
  onConfirm,
  onClose,
}: {
  title: string;
  message: ReactNode;
  confirmText?: string;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Modal
      title={title}
      onClose={onClose}
      width={400}
      footer={
        <>
          <Btn onClick={onClose}>Vazgeç</Btn>
          <Btn
            variant="danger"
            onClick={() => {
              onConfirm();
              onClose();
            }}
          >
            {confirmText}
          </Btn>
        </>
      }
    >
      <div className="text-[13px] text-[var(--tv-text-muted)]">{message}</div>
    </Modal>
  );
}

// ---------------------------------------------------------------- çekmece (sağdan)
export function Drawer({ onClose, children, width = 420 }: { onClose: () => void; children: ReactNode; width?: number }) {
  useOverlay(onClose);
  return (
    <div className="fixed inset-0 z-[90] flex justify-end bg-black/40" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside
        className="flex h-full w-full flex-col border-l border-[var(--tv-border)] bg-[var(--tv-panel)] text-[var(--tv-text)] shadow-2xl"
        style={{ maxWidth: width }}
      >
        {children}
      </aside>
    </div>
  );
}

// ---------------------------------------------------------------- butonlar
type BtnVariant = 'default' | 'primary' | 'danger' | 'ghost';

export function Btn({
  children,
  onClick,
  variant = 'default',
  type = 'button',
  disabled,
  title,
  className = '',
}: {
  children: ReactNode;
  onClick?: () => void;
  variant?: BtnVariant;
  type?: 'button' | 'submit';
  disabled?: boolean;
  title?: string;
  className?: string;
}) {
  const v: Record<BtnVariant, string> = {
    default: 'border border-[var(--tv-border)] bg-[var(--tv-elevated)] text-[var(--tv-text)] hover:border-[var(--tv-text-muted)]',
    primary: 'bg-[var(--tv-accent)] text-white hover:brightness-110',
    danger: 'bg-[var(--tv-down)] text-white hover:brightness-110',
    ghost: 'text-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)]',
  };
  return (
    <button
      type={type}
      title={title}
      disabled={disabled}
      onClick={onClick}
      className={`inline-flex h-9 items-center justify-center gap-1.5 rounded-md px-3.5 text-[13px] font-medium transition disabled:cursor-not-allowed disabled:opacity-50 ${v[variant]} ${className}`}
    >
      {children}
    </button>
  );
}

export function IconButton({
  children,
  onClick,
  title,
  className = '',
  active = false,
}: {
  children: ReactNode;
  onClick: () => void;
  title: string;
  className?: string;
  active?: boolean;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-md transition-colors ${
        active ? 'bg-[var(--tv-elevated)] text-[var(--tv-text)]' : 'text-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)]'
      } ${className}`}
    >
      {children}
    </button>
  );
}

// ---------------------------------------------------------------- alanlar
export function Field({ label, required, children, hint }: { label: string; required?: boolean; children: ReactNode; hint?: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-[12px] font-medium text-[var(--tv-text-muted)]">
        {label}
        {required && <span className="text-[var(--tv-down)]"> *</span>}
      </span>
      {children}
      {hint && <span className="mt-1 block text-[11px] text-[var(--tv-text-muted)]">{hint}</span>}
    </label>
  );
}

export function NumberInput({
  value,
  onChange,
  step = 'any',
  min,
  placeholder,
}: {
  value: number;
  onChange: (v: number) => void;
  step?: string;
  min?: number;
  placeholder?: string;
}) {
  return (
    <input
      type="number"
      className={inputCls}
      value={Number.isFinite(value) ? value : ''}
      step={step}
      min={min}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value === '' ? NaN : Number(e.target.value))}
    />
  );
}

export function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`h-8 rounded-md border px-3 text-[12px] font-medium transition-colors ${
        active
          ? 'border-[var(--tv-accent)] bg-[var(--tv-accent)]/15 text-[var(--tv-accent)]'
          : 'border-[var(--tv-border)] text-[var(--tv-text-muted)] hover:text-[var(--tv-text)]'
      }`}
    >
      {children}
    </button>
  );
}

export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { id: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="inline-flex rounded-md border border-[var(--tv-border)] bg-[var(--tv-bg)] p-0.5">
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          onClick={() => onChange(o.id)}
          className={`h-7 rounded px-3 text-[12px] font-medium transition-colors ${
            value === o.id ? 'bg-[var(--tv-elevated)] text-[var(--tv-text)]' : 'text-[var(--tv-text-muted)] hover:text-[var(--tv-text)]'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- kartlar
export function Card({ title, children, className = '', right }: { title?: ReactNode; children: ReactNode; className?: string; right?: ReactNode }) {
  return (
    <section className={`${cardCls} p-4 ${className}`}>
      {(title || right) && (
        <div className="mb-3 flex items-center justify-between gap-2">
          {title && <h3 className="text-[13px] font-semibold text-[var(--tv-text)]">{title}</h3>}
          {right}
        </div>
      )}
      {children}
    </section>
  );
}

export function MetricCard({ label, value, sub, valueClass = '' }: { label: string; value: ReactNode; sub?: ReactNode; valueClass?: string }) {
  return (
    <div className={`${cardCls} px-4 py-3`}>
      <div className="text-[11px] font-medium text-[var(--tv-text-muted)]">{label}</div>
      <div className={`mt-1 text-[18px] font-semibold tabular-nums ${valueClass}`}>{value}</div>
      {sub && <div className="mt-0.5 text-[11px] text-[var(--tv-text-muted)]">{sub}</div>}
    </div>
  );
}

export function EmptyState({ children, icon }: { children: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex min-h-[120px] flex-col items-center justify-center gap-2 py-6 text-center text-[13px] text-[var(--tv-text-muted)]">
      {icon}
      <div>{children}</div>
    </div>
  );
}

export function SidePill({ side }: { side: 'long' | 'short' }) {
  return side === 'long' ? (
    <span className="rounded bg-[var(--tv-up)]/15 px-2 py-0.5 text-[11px] font-semibold text-[var(--tv-up)]">Long</span>
  ) : (
    <span className="rounded bg-[var(--tv-down)]/15 px-2 py-0.5 text-[11px] font-semibold text-[var(--tv-down)]">Short</span>
  );
}

// ---------------------------------------------------------------- tarih/saat seçici
// Tarayıcının datetime-local kutusu koyu temada takvim simgesini göstermiyor ve ABD biçiminde
// (mm/dd/yyyy) yazıyor. Yerine: tıklayınca açılan takvim + saat/dakika. Değer biçimi
// datetime-local ile aynı ('YYYY-MM-DDTHH:MM', yerel saat), böylece çağıran kod değişmez.
const MONTHS_TR = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
const DOW_TR = ['Pt', 'Sa', 'Ça', 'Pe', 'Cu', 'Ct', 'Pz'];
const pad2 = (n: number) => String(n).padStart(2, '0');

function parseLocal(v: string): { y: number; mo: number; d: number; h: number; mi: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(v);
  if (!m) return null;
  return { y: +m[1], mo: +m[2], d: +m[3], h: +m[4], mi: +m[5] };
}

export function DateTimeField({
  value,
  onChange,
  placeholder = 'Tarih seç',
  compact = false,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  compact?: boolean;
}) {
  const btnRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const p = parseLocal(value);
  const label = p ? `${pad2(p.d)}.${pad2(p.mo)}.${p.y} ${pad2(p.h)}:${pad2(p.mi)}` : placeholder;

  const toggle = () => {
    if (open) return setOpen(false);
    const r = btnRef.current?.getBoundingClientRect();
    if (r) {
      const W = 260;
      const H = 330;
      const left = Math.max(8, Math.min(r.left, window.innerWidth - W - 8));
      const top = r.bottom + 4 + H > window.innerHeight ? Math.max(8, r.top - H - 4) : r.bottom + 4;
      setPos({ left, top });
    }
    setOpen(true);
  };

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        onClick={toggle}
        className={
          compact
            ? 'flex min-w-0 flex-1 items-center gap-1.5 rounded border border-[var(--tv-border)] bg-[var(--tv-bg)] px-1.5 py-0.5 text-left text-[11px]'
            : `${inputCls} flex min-w-0 items-center gap-2 text-left`
        }
        title="Takvimden seç"
      >
        <CalendarDays className={compact ? 'h-3.5 w-3.5 shrink-0 text-[var(--tv-text-muted)]' : 'h-4 w-4 shrink-0 text-[var(--tv-text-muted)]'} />
        <span className={`truncate ${p ? '' : 'text-[var(--tv-text-muted)]'}`}>{label}</span>
      </button>
      {open &&
        pos &&
        createPortal(<CalendarPopover value={value} pos={pos} anchor={btnRef} onChange={onChange} onClose={() => setOpen(false)} />, document.body)}
    </>
  );
}

function CalendarPopover({
  value,
  pos,
  anchor,
  onChange,
  onClose,
}: {
  value: string;
  pos: { left: number; top: number };
  anchor: RefObject<HTMLButtonElement | null>;
  onChange: (v: string) => void;
  onClose: () => void;
}) {
  useOverlay(onClose);
  const ref = useRef<HTMLDivElement>(null);
  const now = new Date();
  const init = parseLocal(value) ?? { y: now.getFullYear(), mo: now.getMonth() + 1, d: now.getDate(), h: 9, mi: 30 };
  const [viewY, setViewY] = useState(init.y);
  const [viewM, setViewM] = useState(init.mo);
  const [sel, setSel] = useState({ y: init.y, mo: init.mo, d: init.d });
  const [h, setH] = useState(init.h);
  const [mi, setMi] = useState(init.mi);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (ref.current?.contains(t) || anchor.current?.contains(t)) return;
      onClose();
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [onClose, anchor]);

  const first = new Date(viewY, viewM - 1, 1).getDay();
  const blanks = first === 0 ? 6 : first - 1;
  const days = new Date(viewY, viewM, 0).getDate();
  const shift = (k: number) => {
    const d = new Date(viewY, viewM - 1 + k, 1);
    setViewY(d.getFullYear());
    setViewM(d.getMonth() + 1);
  };
  const clamp = (n: number, max: number) => (Number.isFinite(n) ? Math.max(0, Math.min(max, Math.floor(n))) : 0);
  const emit = (y: number, mo: number, d: number) => {
    onChange(`${y}-${pad2(mo)}-${pad2(d)}T${pad2(clamp(h, 23))}:${pad2(clamp(mi, 59))}`);
    onClose();
  };
  const timeCls =
    'h-8 w-12 rounded border border-[var(--tv-border)] bg-[var(--tv-bg)] px-1 text-center text-[13px] text-[var(--tv-text)] outline-none focus:border-[var(--tv-accent)]';
  const navCls = 'rounded px-2 py-1 hover:bg-[var(--tv-elevated)]';

  return (
    <div
      ref={ref}
      style={{ left: pos.left, top: pos.top, width: 260 }}
      className="fixed z-[1000] rounded-lg border border-[var(--tv-border)] bg-[var(--tv-panel)] p-2 text-[12px] text-[var(--tv-text)] shadow-2xl"
    >
      <div className="mb-1 flex items-center justify-between">
        <button type="button" className={navCls} onClick={() => shift(-12)} title="Önceki yıl">«</button>
        <button type="button" className={navCls} onClick={() => shift(-1)} title="Önceki ay">‹</button>
        <span className="font-semibold">
          {MONTHS_TR[viewM - 1]} {viewY}
        </span>
        <button type="button" className={navCls} onClick={() => shift(1)} title="Sonraki ay">›</button>
        <button type="button" className={navCls} onClick={() => shift(12)} title="Sonraki yıl">»</button>
      </div>
      <div className="grid grid-cols-7 gap-0.5 text-center">
        {DOW_TR.map((d) => (
          <div key={d} className="py-1 text-[10px] text-[var(--tv-text-muted)]">
            {d}
          </div>
        ))}
        {Array.from({ length: blanks }, (_, i) => (
          <div key={`b${i}`} />
        ))}
        {Array.from({ length: days }, (_, i) => {
          const d = i + 1;
          const isSel = sel.y === viewY && sel.mo === viewM && sel.d === d;
          const wd = new Date(viewY, viewM - 1, d).getDay();
          return (
            <button
              key={d}
              type="button"
              onClick={() => setSel({ y: viewY, mo: viewM, d })}
              onDoubleClick={() => emit(viewY, viewM, d)}
              title="Çift tık: seç ve kapat"
              className={`h-7 rounded ${isSel ? 'bg-[var(--tv-accent)] text-white' : 'hover:bg-[var(--tv-elevated)]'} ${!isSel && (wd === 0 || wd === 6) ? 'text-[var(--tv-text-muted)]' : ''}`}
            >
              {d}
            </button>
          );
        })}
      </div>
      <div className="mt-2 flex items-center gap-1 border-t border-[var(--tv-border)] pt-2">
        <span className="mr-1 text-[var(--tv-text-muted)]">Saat</span>
        <input className={timeCls} value={pad2(h)} inputMode="numeric" onChange={(e) => setH(clamp(Number(e.target.value.replace(/\D/g, '').slice(-2)), 23))} />
        <span>:</span>
        <input className={timeCls} value={pad2(mi)} inputMode="numeric" onChange={(e) => setMi(clamp(Number(e.target.value.replace(/\D/g, '').slice(-2)), 59))} />
        <button type="button" onClick={() => emit(sel.y, sel.mo, sel.d)} className="ml-auto rounded bg-[var(--tv-accent)] px-3 py-1.5 font-semibold text-white">
          Tamam
        </button>
      </div>
    </div>
  );
}
