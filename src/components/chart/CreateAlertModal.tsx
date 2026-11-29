import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { getAlertSettings } from '../../services/alertSettings.ts';
import { createPortal } from 'react-dom';
import { Bell, X } from 'lucide-react';
import { SYMBOL_MAP } from '../../constants/symbols.ts';
import type {
  ChartSettingsV1,
  SymbolId,
  ThemeMode,
} from '../../types/market.ts';
import { getEffectivePrecision } from './chartSettings.ts';
import {
  ALERT_CONDITION_LABELS,
  type AlertCondition,
  type AlertTriggerMode,
  type CreateAlertInput,
  type PriceAlert,
} from './priceAlerts.ts';

export interface CreateAlertModalProps {
  open: boolean;
  symbol: SymbolId;
  initialPrice: number;
  settings?: ChartSettingsV1;
  theme?: ThemeMode;
  // [SIM-NI-03 | sim-6 H1] Optional existing alert + update callback for editing alerts from the chart.
  // Edit mode is active only when BOTH `existingAlert` and `onUpdate` are provided.
  existingAlert?: PriceAlert | null;
  onCreate: (input: CreateAlertInput) => void;
  onUpdate?: (
    alertId: string,
    patch: Partial<Omit<PriceAlert, 'id' | 'createdAt'>>
  ) => void;
  onClose: () => void;
}

const CONDITION_OPTIONS: readonly AlertCondition[] = [
  'crossing',
  'crossing_up',
  'crossing_down',
  'greater_than',
  'less_than',
] as const;

function toLocalDateTimeInputValue(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  const y = d.getFullYear();
  const m = pad(d.getMonth() + 1);
  const day = pad(d.getDate());
  const h = pad(d.getHours());
  const min = pad(d.getMinutes());
  return `${y}-${m}-${day}T${h}:${min}`;
}

function defaultExpirationMs(): number {
  return Date.now() + 30 * 24 * 60 * 60 * 1000;
}

// [SIM-NI-03 | sim-6 H1] Same default message format as PriceAlertEngine.createAlert, used to
// detect whether an existing alert still carries the auto-generated message.
function engineDefaultMessage(alert: PriceAlert): string {
  const info = SYMBOL_MAP[alert.symbol];
  if (!info) return '';
  return `${info.ticker} ${ALERT_CONDITION_LABELS[alert.condition]} ${alert.targetPrice.toFixed(info.decimals)}`;
}

/**
 * TradingView-style "Alarmı oluştur" modal dialog.
 * Strictly contains price alert configuration only (never Buy/Sell/Order controls).
 */
export function CreateAlertModal({
  open,
  symbol,
  initialPrice,
  settings,
  existingAlert = null,
  onCreate,
  onUpdate,
  onClose,
}: CreateAlertModalProps) {
  const info = SYMBOL_MAP[symbol];
  // [SIM-NI-03 | sim-6 H1] Edit mode (opened from the chart alert capsule / line)
  const editingAlert = existingAlert && onUpdate ? existingAlert : null;
  const editingAlertId = editingAlert ? editingAlert.id : null;
  // Latest alert object via ref: the engine re-emits a new object on every evaluated tick,
  // so depending on identity would wipe the user's in-progress edits.
  const editingAlertRef = useRef<PriceAlert | null>(editingAlert);
  editingAlertRef.current = editingAlert;
  const precision = getEffectivePrecision(symbol, settings);
  const stepValue = useMemo(
    () => (precision === 0 ? '1' : Math.pow(10, -precision).toFixed(precision)),
    [precision]
  );

  const [condition, setCondition] = useState<AlertCondition>('crossing');
  const [priceInput, setPriceInput] = useState<string>(() =>
    initialPrice.toFixed(precision)
  );
  const [triggerMode, setTriggerMode] = useState<AlertTriggerMode>('only_once');
  const [openEnded, setOpenEnded] = useState<boolean>(false);
  const [expiresInput, setExpiresInput] = useState<string>(() =>
    toLocalDateTimeInputValue(defaultExpirationMs())
  );
  const [message, setMessage] = useState<string>('');
  const [messageTouched, setMessageTouched] = useState<boolean>(false);

  const [notifyInApp, setNotifyInApp] = useState<boolean>(true);
  const [notifyPopup, setNotifyPopup] = useState<boolean>(false);
  const [notifySound, setNotifySound] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const priceInputRef = useRef<HTMLInputElement>(null);

  const defaultMessage = useMemo(() => {
    const cleanPrice = priceInput.trim() || initialPrice.toFixed(precision);
    return `${info.ticker} ${ALERT_CONDITION_LABELS[condition]} ${cleanPrice}`;
  }, [info.ticker, condition, priceInput, initialPrice, precision]);

  useEffect(() => {
    if (!open) return;
    const edit = editingAlertRef.current;
    if (edit) {
      // [SIM-NI-03 | sim-6 H1] Prefill every field from the alert being edited
      const customMessage =
        edit.message.trim().length > 0 && edit.message !== engineDefaultMessage(edit);
      setCondition(edit.condition);
      setPriceInput(edit.targetPrice.toFixed(precision));
      setTriggerMode(edit.triggerMode);
      setOpenEnded(edit.expiresAt === null);
      setExpiresInput(
        toLocalDateTimeInputValue(edit.expiresAt ?? defaultExpirationMs())
      );
      setMessage(customMessage ? edit.message : '');
      setMessageTouched(customMessage);
      setNotifyInApp(edit.notifications.inApp);
      setNotifyPopup(edit.notifications.popup);
      setNotifySound(edit.notifications.sound);
      setErrorMsg(null);
    } else {
      setCondition('crossing');
      setPriceInput(initialPrice.toFixed(precision));
      setTriggerMode('only_once');
      setOpenEnded(false);
      setExpiresInput(toLocalDateTimeInputValue(defaultExpirationMs()));
      setMessage('');
      setMessageTouched(false);
      // [2026-11-28] Yeni alarmda varsayılanlar Ayarlar > Alarmlar'dan gelir.
      const ga = getAlertSettings();
      setNotifyInApp(ga.toast);
      setNotifyPopup(ga.desktop);
      setNotifySound(ga.sound !== 'none');
      setErrorMsg(null);
    }
    window.setTimeout(() => {
      priceInputRef.current?.focus();
      priceInputRef.current?.select();
    }, 10);
  }, [open, symbol, initialPrice, precision, editingAlertId]);

  useEffect(() => {
    if (!open) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('keydown', handleEsc);
    return () => document.removeEventListener('keydown', handleEsc);
  }, [open, onClose]);

  if (!open || typeof document === 'undefined') return null;

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const parsed = Number(priceInput.replace(',', '.'));
    if (!Number.isFinite(parsed)) {
      setErrorMsg('Lütfen geçerli bir hedef fiyat girin.');
      return;
    }

    let expiresAt: number | null = null;
    if (!openEnded) {
      const parsedDate = Date.parse(expiresInput);
      if (Number.isNaN(parsedDate)) {
        setErrorMsg('Lütfen geçerli bir son kullanma tarihi girin.');
        return;
      }
      // [SIM-MED-20 | sim-6 D4] Reject past / current expiration (alert would be dead on arrival)
      if (parsedDate <= Date.now()) {
        setErrorMsg('Son kullanma tarihi gelecekte bir zaman olmalı.');
        return;
      }
      expiresAt = parsedDate;
    }

    const finalMessage =
      (messageTouched ? message : defaultMessage).trim() || defaultMessage;
    const notifications = {
      inApp: notifyInApp,
      popup: notifyPopup,
      sound: notifySound,
    };

    // [SIM-NI-03 | sim-6 H1] Edit mode persists through PriceAlertEngine.updateAlert
    if (editingAlert && onUpdate) {
      onUpdate(editingAlert.id, {
        condition,
        targetPrice: parsed,
        triggerMode,
        expiresAt,
        message: finalMessage,
        notifications,
      });
      onClose();
      return;
    }

    onCreate({
      symbol,
      condition,
      targetPrice: parsed,
      triggerMode,
      expiresAt,
      message: finalMessage,
      notifications,
    });
    onClose();
  };

  return createPortal(
    <div
      data-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-[1px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="create-alert-modal-title"
        className="w-full max-w-[440px] overflow-hidden rounded-xl border border-[#2a2e39] bg-[#1e222d] text-[#d1d4dc] shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#2a2e39] px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Bell className="h-4 w-4 text-[#9598a1]" />
            <h2
              id="create-alert-modal-title"
              className="text-[15px] font-semibold text-white"
            >
              {/* [SIM-NI-03 | sim-6 H1] Edit-mode title */}
              {editingAlert ? 'Alarmı düzenle' : 'Alarmı oluştur'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Kapat"
            className="flex h-7 w-7 items-center justify-center rounded-md text-[#9598a1] transition-colors hover:bg-[#2a2e39] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 px-5 py-4">
          {/* Sembol */}
          <div>
            <label className="mb-1.5 block text-[11px] font-medium text-[#9598a1]">
              Sembol
            </label>
            <div className="flex items-center justify-between rounded-md border border-[#363a45] bg-[#131722] px-3 py-2">
              <div className="flex items-center gap-2">
                <span className="rounded bg-[#2a2e39] px-1.5 py-0.5 text-xs font-bold text-white">
                  {info.ticker}
                </span>
                <span className="truncate text-xs text-[#9598a1]">
                  {info.name}
                </span>
              </div>
              <span className="text-[11px] font-medium text-[#787b86]">
                {info.exchange}
              </span>
            </div>
          </div>

          {/* Koşul */}
          <div className="space-y-2">
            <label className="block text-[11px] font-medium text-[#9598a1]">
              Koşul
            </label>
            <div className="grid grid-cols-2 gap-2">
              <div className="flex h-9 items-center rounded-md border border-[#363a45] bg-[#131722] px-3 text-xs font-medium text-[#d1d4dc]">
                Fiyat
              </div>
              <select
                aria-label="Alarm koşulu"
                value={condition}
                onChange={(e) => setCondition(e.target.value as AlertCondition)}
                className="h-9 rounded-md border border-[#363a45] bg-[#131722] px-2.5 text-xs font-medium text-white outline-none focus:border-[#2962ff]"
              >
                {CONDITION_OPTIONS.map((cond) => (
                  <option key={cond} value={cond}>
                    {ALERT_CONDITION_LABELS[cond]}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-2">
              <span className="w-16 shrink-0 text-xs text-[#9598a1]">Değer</span>
              <input
                ref={priceInputRef}
                type="number"
                step={stepValue}
                value={priceInput}
                onChange={(e) => {
                  setPriceInput(e.target.value);
                  setErrorMsg(null);
                }}
                className="h-9 w-full rounded-md border border-[#363a45] bg-[#131722] px-3 font-mono text-xs font-semibold text-white outline-none focus:border-[#2962ff]"
              />
            </div>
          </div>

          {/* Tetiklenme */}
          <div>
            <label className="mb-1.5 block text-[11px] font-medium text-[#9598a1]">
              Tetiklenme
            </label>
            <div className="grid grid-cols-2 rounded-md border border-[#363a45] bg-[#131722] p-0.5">
              <button
                type="button"
                onClick={() => setTriggerMode('only_once')}
                className={`h-8 rounded text-xs font-medium transition-colors ${
                  triggerMode === 'only_once'
                    ? 'bg-[#2a2e39] text-white'
                    : 'text-[#9598a1] hover:text-white'
                }`}
              >
                Yalnızca bir kez
              </button>
              <button
                type="button"
                onClick={() => setTriggerMode('every_time')}
                className={`h-8 rounded text-xs font-medium transition-colors ${
                  triggerMode === 'every_time'
                    ? 'bg-[#2a2e39] text-white'
                    : 'text-[#9598a1] hover:text-white'
                }`}
              >
                Her seferinde
              </button>
            </div>
          </div>

          {/* Son kullanma tarihi */}
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label className="text-[11px] font-medium text-[#9598a1]">
                Son kullanma tarihi
              </label>
              <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-[#9598a1]">
                <input
                  type="checkbox"
                  checked={openEnded}
                  onChange={(e) => setOpenEnded(e.target.checked)}
                  className="h-3.5 w-3.5 accent-[#2962ff]"
                />
                <span>Açık uçlu</span>
              </label>
            </div>
            <input
              type="datetime-local"
              disabled={openEnded}
              // [SIM-MED-20 | sim-6 D4] Native picker floor (submit validation is authoritative)
              min={toLocalDateTimeInputValue(Date.now())}
              value={expiresInput}
              onChange={(e) => {
                setExpiresInput(e.target.value);
                setErrorMsg(null);
              }}
              className="h-9 w-full rounded-md border border-[#363a45] bg-[#131722] px-3 text-xs text-white outline-none focus:border-[#2962ff] disabled:cursor-not-allowed disabled:opacity-40"
            />
          </div>

          {/* Mesaj */}
          <div>
            <label className="mb-1.5 block text-[11px] font-medium text-[#9598a1]">
              Mesaj
            </label>
            <textarea
              rows={2}
              value={messageTouched ? message : defaultMessage}
              onChange={(e) => {
                setMessageTouched(true);
                setMessage(e.target.value);
              }}
              placeholder={defaultMessage}
              className="w-full resize-none rounded-md border border-[#363a45] bg-[#131722] px-3 py-2 text-xs text-white outline-none placeholder:text-[#5d606b] focus:border-[#2962ff]"
            />
          </div>

          {/* Bildirimler */}
          <div>
            <span className="mb-2 block text-[11px] font-medium text-[#9598a1]">
              Bildirimler
            </span>
            <div className="flex flex-wrap items-center gap-4">
              <label className="flex cursor-pointer items-center gap-1.5 text-xs text-[#d1d4dc]">
                <input
                  type="checkbox"
                  checked={notifyInApp}
                  onChange={(e) => setNotifyInApp(e.target.checked)}
                  className="h-3.5 w-3.5 accent-[#2962ff]"
                />
                <span>Uygulama</span>
              </label>
              <label className="flex cursor-pointer items-center gap-1.5 text-xs text-[#d1d4dc]">
                <input
                  type="checkbox"
                  checked={notifyPopup}
                  onChange={(e) => setNotifyPopup(e.target.checked)}
                  className="h-3.5 w-3.5 accent-[#2962ff]"
                />
                <span>Açılır bildirimler</span>
              </label>
              <label className="flex cursor-pointer items-center gap-1.5 text-xs text-[#d1d4dc]">
                <input
                  type="checkbox"
                  checked={notifySound}
                  onChange={(e) => setNotifySound(e.target.checked)}
                  className="h-3.5 w-3.5 accent-[#2962ff]"
                />
                <span>Ses</span>
              </label>
            </div>
          </div>

          {errorMsg && (
            <div className="rounded border border-[#f23645]/40 bg-[#f23645]/10 px-3 py-1.5 text-xs text-[#f23645]">
              {errorMsg}
            </div>
          )}

          {/* Footer */}
          <div className="flex items-center justify-end gap-2 border-t border-[#2a2e39] pt-3.5">
            <button
              type="button"
              onClick={onClose}
              className="h-8 rounded-md border border-[#363a45] bg-transparent px-4 text-xs font-medium text-[#d1d4dc] transition-colors hover:bg-[#2a2e39] hover:text-white"
            >
              İptal
            </button>
            <button
              type="submit"
              className="h-8 rounded-md bg-white px-4 text-xs font-semibold text-[#131722] transition-colors hover:bg-[#e6e9ef]"
            >
              {/* [SIM-NI-03 | sim-6 H1] Edit-mode submit label */}
              {editingAlert ? 'Kaydet' : 'Oluştur'}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
}
