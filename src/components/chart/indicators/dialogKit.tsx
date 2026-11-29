// [W1-D | ayar diyaloğu] TradingView tarzı gösterge ayar diyaloğu iskeleti ve form parçaları
// (tüm gösterge diyaloglarında aynı görünüm): başlık, sekmeler (Girdiler / Stil / Görünürlük…), canlı önizleme
// (değişiklik anında store'a → tüm bölmelere), İptal/Esc/arka plan = açılıştaki ayarlara dön, Tamam,
// "Varsayılanlar". Renk seçici opaklık destekler (Pine `color.new(c, transp)` girdileri için).

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { RotateCcw, X } from 'lucide-react';
import type { IndicatorLineStyle, IndicatorStore } from '../../../indicators/indicatorStore.ts';
import { TradingViewColorPicker } from '../TradingViewColorPicker.tsx';
import { sanitizeCssColor } from '../sanitize.ts';

export const selectCls =
  'h-7 rounded border border-[var(--tv-border)] bg-[var(--tv-bg)] px-1.5 text-xs text-[var(--tv-text)] outline-none focus:border-[var(--tv-accent)]';

const CHECKER =
  'linear-gradient(45deg, rgba(120,123,134,0.28) 25%, transparent 25%), linear-gradient(-45deg, rgba(120,123,134,0.28) 25%, transparent 25%), linear-gradient(45deg, transparent 75%, rgba(120,123,134,0.28) 75%), linear-gradient(-45deg, transparent 75%, rgba(120,123,134,0.28) 75%)';

export function Swatch({
  value,
  label,
  onChange,
  opacity = true,
}: {
  value: string;
  label: string;
  onChange: (c: string) => void;
  opacity?: boolean;
}) {
  return (
    <TradingViewColorPicker
      value={value}
      ariaLabel={label}
      title={label}
      showOpacity={opacity}
      outputFormat="css"
      onChange={(next) => onChange(next)}
      renderTrigger={({ toggle, open, previewColor }) => (
        <button
          type="button"
          onClick={toggle}
          title={label}
          aria-label={label}
          aria-expanded={open}
          className={`inline-flex h-6 w-7 shrink-0 items-center justify-center rounded border bg-[var(--tv-bg)] p-0.5 hover:border-[var(--tv-accent)] ${
            open ? 'border-[var(--tv-accent)] ring-1 ring-[var(--tv-accent)]' : 'border-[var(--tv-border)]'
          }`}
        >
          <span
            className="h-full w-full rounded-[2px]"
            style={{ backgroundImage: CHECKER, backgroundSize: '8px 8px', backgroundPosition: '0 0, 0 4px, 4px -4px, -4px 0' }}
          >
            <span
              className="block h-full w-full rounded-[2px]"
              style={{ backgroundColor: sanitizeCssColor(previewColor, '#2962ff') }}
            />
          </span>
        </button>
      )}
    />
  );
}

export function Check({
  checked,
  onChange,
  label,
  ariaLabel,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label?: ReactNode;
  ariaLabel?: string;
}) {
  return (
    <label className="flex min-w-0 cursor-pointer items-center gap-2 text-[13px] text-[var(--tv-text)]">
      <input
        type="checkbox"
        checked={checked}
        aria-label={ariaLabel}
        onChange={(e) => onChange(e.target.checked)}
        className="h-4 w-4 shrink-0 cursor-pointer accent-[var(--tv-accent)]"
      />
      {label !== undefined && <span className="truncate">{label}</span>}
    </label>
  );
}

export function NumberField({
  value,
  min,
  max,
  step = 1,
  integer = true,
  onChange,
  ariaLabel,
  className = 'w-20',
}: {
  value: number;
  min: number;
  max: number;
  step?: number;
  integer?: boolean;
  onChange: (v: number) => void;
  ariaLabel: string;
  className?: string;
}) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const commit = () => {
    const n = Number(draft);
    if (!Number.isFinite(n)) {
      setDraft(String(value));
      return;
    }
    const v = integer ? Math.round(n) : n;
    const clamped = Math.max(min, Math.min(max, v));
    setDraft(String(clamped));
    if (clamped !== value) onChange(clamped);
  };
  return (
    <input
      type="number"
      inputMode={integer ? 'numeric' : 'decimal'}
      aria-label={ariaLabel}
      min={min}
      max={max}
      step={step}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit();
      }}
      className={`${selectCls} ${className} tabular-nums`}
    />
  );
}

export function TextField({
  value,
  onCommit,
  validate,
  ariaLabel,
  className = 'w-28',
}: {
  value: string;
  onCommit: (v: string) => void;
  validate: (v: string) => boolean;
  ariaLabel: string;
  className?: string;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const ok = validate(draft);
  const commit = () => {
    if (validate(draft)) {
      if (draft !== value) onCommit(draft.trim());
    } else setDraft(value);
  };
  return (
    <input
      type="text"
      aria-label={ariaLabel}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit();
      }}
      className={`${selectCls} ${className} font-mono tabular-nums ${ok ? '' : 'border-[#f23645]'}`}
    />
  );
}

export function Select<V extends string | number>({
  value,
  options,
  onChange,
  ariaLabel,
  className = 'w-24',
}: {
  value: V;
  options: ReadonlyArray<{ value: V; label: string }>;
  onChange: (v: V) => void;
  ariaLabel: string;
  className?: string;
}) {
  return (
    <select
      aria-label={ariaLabel}
      value={String(value)}
      onChange={(e) => {
        const hit = options.find((o) => String(o.value) === e.target.value);
        if (hit) onChange(hit.value);
      }}
      className={`${selectCls} ${className}`}
    >
      {options.map((o) => (
        <option key={String(o.value)} value={String(o.value)}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

export const LINE_STYLE_OPTIONS: ReadonlyArray<{ value: IndicatorLineStyle; label: string }> = [
  { value: 'solid', label: 'Düz' },
  { value: 'dashed', label: 'Kesikli' },
  { value: 'dotted', label: 'Noktalı' },
];

export function widthOptions(max = 5): Array<{ value: number; label: string }> {
  return Array.from({ length: max }, (_, i) => ({ value: i + 1, label: `${i + 1}px` }));
}

export function Row({ label, children }: { label: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex min-h-[32px] items-center justify-between gap-3">
      <div className="min-w-0 text-[13px] text-[var(--tv-text)]">{label}</div>
      <div className="flex shrink-0 items-center gap-1.5">{children}</div>
    </div>
  );
}

export function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="py-2">
      <h3 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--tv-text-muted)]">{title}</h3>
      <div className="space-y-0.5">{children}</div>
    </section>
  );
}

export function Divider() {
  return <div className="h-px bg-[var(--tv-border)]" />;
}

export function Hint({ children }: { children: ReactNode }) {
  return <p className="pb-1 text-[11px] leading-snug text-[var(--tv-text-muted)]">{children}</p>;
}

/** Renk + stil + kalınlık satırı (Pine inline="…" çizgi girdileri). */
export function LineRow({
  label,
  show,
  color,
  style,
  width,
  maxWidth = 5,
  onChange,
}: {
  label: string;
  show?: boolean;
  color: string;
  style?: IndicatorLineStyle;
  width?: number;
  maxWidth?: number;
  onChange: (p: { show?: boolean; color?: string; style?: IndicatorLineStyle; width?: number }) => void;
}) {
  return (
    <Row label={show === undefined ? label : <Check checked={show} onChange={(v) => onChange({ show: v })} label={label} />}>
      <Swatch value={color} label={`${label} rengi`} onChange={(c) => onChange({ color: c })} />
      {style !== undefined && (
        <Select
          ariaLabel={`${label} stili`}
          value={style}
          options={LINE_STYLE_OPTIONS}
          onChange={(v) => onChange({ style: v })}
          className="w-[84px]"
        />
      )}
      {width !== undefined && (
        <Select
          ariaLabel={`${label} kalınlığı`}
          value={width}
          options={widthOptions(maxWidth)}
          onChange={(v) => onChange({ width: v })}
          className="w-16"
        />
      )}
    </Row>
  );
}

export interface DialogTab<T extends string> {
  id: T;
  label: string;
}

/**
 * Diyalog iskeleti. Açılışta store'un anlık görüntüsünü alır; İptal / Esc / arka plan tıklaması geri yükler.
 */
export function IndicatorDialogShell<T extends string, S extends { enabled: boolean; hidden: boolean }>({
  open,
  onClose,
  title,
  store,
  tabs,
  dataAttr,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  store: IndicatorStore<S>;
  tabs: ReadonlyArray<DialogTab<T>>;
  dataAttr: string;
  children: (tab: T) => ReactNode;
}) {
  const openingRef = useRef<S | null>(null);
  const [tab, setTab] = useState<T>(tabs[0].id);

  useEffect(() => {
    if (open) {
      openingRef.current = store.get();
      setTab(tabs[0].id);
    }
    // tabs sabit dizi; yalnız açılışta.
  }, [open, store]);

  const cancel = () => {
    if (openingRef.current) store.update(openingRef.current);
    onClose();
  };
  const cancelRef = useRef(cancel);
  cancelRef.current = cancel;

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (document.querySelector('[data-tv-color-picker="true"]')) return;
      e.preventDefault();
      e.stopPropagation();
      cancelRef.current();
    };
    window.addEventListener('keydown', onKey, { capture: true });
    return () => window.removeEventListener('keydown', onKey, { capture: true });
  }, [open]);

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[1050] flex items-center justify-center bg-black/55 p-3 backdrop-blur-[1px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) cancel();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`${title} ayarları`}
        data-modal="true"
        data-indicator-settings={dataAttr}
        className="flex max-h-[min(680px,92vh)] w-[min(460px,96vw)] flex-col overflow-hidden rounded-lg border border-[var(--tv-border)] bg-[var(--tv-panel)] text-[var(--tv-text)] shadow-2xl"
      >
        <div className="flex shrink-0 items-center justify-between px-5 pt-4 pb-2">
          <h2 className="text-[17px] font-semibold">{title}</h2>
          <button
            type="button"
            onClick={cancel}
            aria-label="Kapat"
            className="flex h-7 w-7 items-center justify-center rounded text-[var(--tv-text-muted)] transition-colors hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div role="tablist" className="flex shrink-0 gap-4 border-b border-[var(--tv-border)] px-5">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
              className={`-mb-px border-b-2 px-1 pb-2 text-[13px] font-medium transition-colors ${
                tab === t.id
                  ? 'border-[var(--tv-text)] text-[var(--tv-text)]'
                  : 'border-transparent text-[var(--tv-text-muted)] hover:text-[var(--tv-text)]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-2">{children(tab)}</div>

        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-[var(--tv-border)] px-5 py-3">
          <button
            type="button"
            onClick={() => store.resetInputs()}
            className="inline-flex h-8 items-center gap-1.5 rounded border border-[var(--tv-border)] px-3 text-xs font-medium text-[var(--tv-text)] transition-colors hover:bg-[var(--tv-elevated)]"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Varsayılanlar
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={cancel}
              className="h-8 rounded border border-[var(--tv-border)] px-4 text-xs font-medium text-[var(--tv-text)] transition-colors hover:bg-[var(--tv-elevated)]"
            >
              İptal
            </button>
            <button
              type="button"
              onClick={onClose}
              className="h-8 rounded bg-[var(--tv-text)] px-4 text-xs font-semibold text-[var(--tv-bg)] transition-opacity hover:opacity-90"
            >
              Tamam
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}

/** Görünürlük sekmesi (TradingView "Visibility"): grafikte göster. */
export function VisibilityTab<S extends { enabled: boolean; hidden: boolean }>({
  store,
  note,
}: {
  store: IndicatorStore<S>;
  note?: ReactNode;
}) {
  const s = store.useSettings();
  return (
    <Group title="Görünürlük">
      <Row
        label={
          <Check
            checked={!s.hidden}
            onChange={(v) => store.update({ hidden: !v } as Partial<S>)}
            label="Grafikte göster"
          />
        }
      />
      {note && <Hint>{note}</Hint>}
      <Hint>Ayarlar bu tarayıcıda saklanır ve tüm grafik bölmelerine anında uygulanır.</Hint>
    </Group>
  );
}
