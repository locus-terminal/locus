import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Activity,
  BellRing,
  CalendarDays,
  CandlestickChart,
  ChevronDown,
  LayoutGrid,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { SYMBOL_MAP, TIMEZONE_OPTIONS } from '../../constants/symbols.ts';
// [2026-11-28] "Olaylar" sekmesi: grafikteki ekonomik olay ikonları (MT5 takvimi).
import {
  getCalendarSettings,
  updateCalendarSettings,
  useCalendarSettings,
  type CalendarSettings,
} from '../../services/calendarSettings.ts';
import { useCalendarSnapshot } from '../../services/calendarStore.ts';
// [2026-11-28] "Alarmlar" sekmesi: ses türü, düzeyi, tekrar, bildirimler.
import {
  ALERT_SOUND_OPTIONS,
  getAlertSettings,
  previewAlertSound,
  updateAlertSettings,
  useAlertSettings,
  type AlertSettings,
  type AlertSoundId,
} from '../../services/alertSettings.ts';
import type {
  CanvasBackgroundType,
  ChartPriceScaleMode,
  ChartSettingsTemplate,
  ChartSettingsV1,
  GridLineMode,
  PrecisionOverrideValue,
  SettingLineStyle,
  SymbolId,
  ThemeColorOverrides,
  ThemeMode,
  TimezoneId,
  TitleDisplayMode,
} from '../../types/market.ts';
import {
  createDefaultChartSettings,
  DEFAULT_LINE_COLOR, // [W1-C | grafik türü]
  DEFAULT_LINE_WIDTH,
  getInstrumentMeta,
  loadSettingsTemplates,
  normalizeChartSettings,
  resolveChartColors,
  saveChartSettings,
  saveSettingsTemplates,
} from './chartSettings.ts';
// [SIM-HIGH-25 | SIM-MED-30 | sim-10 COLOR-01/02] shared picker + shared parser
import { parseColorValue, TradingViewColorPicker } from './TradingViewColorPicker.tsx';

export type ChartSettingsTab = 'symbol' | 'statusLine' | 'scales' | 'canvas' | 'events' | 'alerts';

export interface ChartSettingsModalProps {
  open: boolean;
  initialTab?: ChartSettingsTab;
  symbol: SymbolId;
  theme: ThemeMode;
  timezone: TimezoneId;
  settings: ChartSettingsV1;
  onDraftChange: (settings: ChartSettingsV1) => void;
  onTimezoneChange: (timezone: TimezoneId) => void;
  onConfirm: (settings: ChartSettingsV1) => void;
  onCancel: () => void;
}

export interface ParsedRgba {
  hex: string;
  r: number;
  g: number;
  b: number;
  alpha: number;
}

// [SIM-MED-30 | sim-10 COLOR-02] Single shared parser: delegate to TradingViewColorPicker.parseColorValue
// (hex 3/4/6/8, rgb()/rgba() comma + space/slash syntax, % alpha). Export kept for compatibility
// (FullChartView, FibPropertiesPopover import it).
export function parseCssColor(input: string, fallbackHex = '#2962ff'): ParsedRgba {
  return parseColorValue(input, fallbackHex);
}

export function buildRgbaString(hex: string, alpha: number): string {
  const parsed = parseCssColor(hex);
  // [SIM-LOW-07 | sim-8 CP-05] guard NaN/Infinity alpha so we never emit "rgba(..., NaN)"
  const safeAlpha = Number.isFinite(alpha) ? alpha : 1;
  const clampedAlpha = Math.max(0, Math.min(1, Number(safeAlpha.toFixed(3))));
  return `rgba(${parsed.r}, ${parsed.g}, ${parsed.b}, ${clampedAlpha})`;
}

const TABS: ReadonlyArray<{
  id: ChartSettingsTab;
  label: string;
  icon: typeof CandlestickChart;
}> = [
  { id: 'symbol', label: 'Sembol', icon: CandlestickChart },
  { id: 'statusLine', label: 'Durum çizgisi', icon: Activity },
  { id: 'scales', label: 'Ölçekler ve çizgiler', icon: SlidersHorizontal },
  { id: 'canvas', label: 'Kanvas', icon: LayoutGrid },
  { id: 'events', label: 'Olaylar', icon: CalendarDays },
  { id: 'alerts', label: 'Alarmlar', icon: BellRing },
];

const LINE_STYLE_OPTIONS: ReadonlyArray<{ value: SettingLineStyle; label: string }> = [
  { value: 'solid', label: 'Düz' },
  { value: 'dashed', label: 'Kesikli' },
  { value: 'dotted', label: 'Noktalı' },
];

const PRECISION_OPTIONS: ReadonlyArray<{ value: PrecisionOverrideValue; label: string }> = [
  { value: 'default', label: 'Varsayılan' },
  { value: 0, label: '0 (1)' },
  { value: 1, label: '1 (0.1)' },
  { value: 2, label: '2 (0.01)' },
  { value: 3, label: '3 (0.001)' },
  { value: 4, label: '4 (0.0001)' },
  { value: 5, label: '5 (0.00001)' },
  { value: 6, label: '6 (0.000001)' },
  { value: 7, label: '7 (0.0000001)' },
  { value: 8, label: '8 (0.00000001)' },
];

// [SIM-HIGH-25 | sim-10 COLOR-01] Native <input type="color"> replaced with the shared
// TradingViewColorPicker (same palette, `tv_terminal_custom_colors_v1` custom colors, optional
// integrated opacity) used by FibPropertiesPopover / DrawingFloatingToolbar.
// Default: `showOpacity=false` → emits `#rrggbb` exactly like the old native input, so the stored
// settings schema stays unchanged. Opt-in `showOpacity` emits CSS `rgba()` (or hex when opaque).
function ColorSwatchControl({
  value,
  isOverridden,
  ariaLabel,
  onChange,
  onReset,
  showOpacity = false,
  maxOpacity = 1,
}: {
  value: string;
  isOverridden: boolean;
  ariaLabel: string;
  onChange: (color: string) => void;
  onReset: () => void;
  showOpacity?: boolean;
  maxOpacity?: number;
}) {
  const parsed = parseCssColor(value);
  return (
    <div className="inline-flex items-center gap-1">
      <TradingViewColorPicker
        value={showOpacity ? value : parsed.hex}
        ariaLabel={ariaLabel}
        title={ariaLabel}
        showOpacity={showOpacity}
        maxOpacity={maxOpacity}
        outputFormat="css"
        onChange={(next) => {
          if (showOpacity) {
            onChange(next);
            return;
          }
          // Opacity disabled → always store opaque #rrggbb (legacy schema)
          onChange(parseCssColor(next, parsed.hex).hex);
        }}
        renderTrigger={({ toggle, previewColor, open: pickerOpen }) => (
          <button
            type="button"
            onClick={toggle}
            title={ariaLabel}
            aria-label={ariaLabel}
            aria-expanded={pickerOpen}
            className={`relative inline-flex h-6 w-7 cursor-pointer items-center justify-center overflow-hidden rounded border bg-[var(--tv-bg)] p-0.5 hover:border-[var(--tv-accent)] ${
              pickerOpen
                ? 'border-[var(--tv-accent)] ring-1 ring-[var(--tv-accent)]'
                : 'border-[var(--tv-border)]'
            }`}
          >
            <span
              className="h-full w-full rounded-[2px]"
              style={{ backgroundColor: showOpacity ? previewColor : parsed.hex }}
            />
          </button>
        )}
      />
      {isOverridden && (
        <button
          type="button"
          onClick={onReset}
          title="Tema varsayılanına sıfırla"
          aria-label={`${ariaLabel} varsayılanına sıfırla`}
          className="flex h-5 w-5 items-center justify-center rounded text-[var(--tv-text-muted)] transition-colors hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)]"
        >
          <RotateCcw className="h-3 w-3" />
        </button>
      )}
    </div>
  );
}

export function ChartSettingsModal({
  open,
  initialTab = 'symbol',
  symbol,
  theme,
  timezone,
  settings,
  onDraftChange,
  onTimezoneChange,
  onConfirm,
  onCancel,
}: ChartSettingsModalProps) {
  const [activeTab, setActiveTab] = useState<ChartSettingsTab>(initialTab);
  const [draft, setDraft] = useState<ChartSettingsV1>(() => normalizeChartSettings(settings));
  const [templates, setTemplates] = useState<ChartSettingsTemplate[]>(() =>
    loadSettingsTemplates()
  );
  const [templateMenuOpen, setTemplateMenuOpen] = useState(false);
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [templateName, setTemplateName] = useState('');

  const openingSnapshotRef = useRef<ChartSettingsV1>(normalizeChartSettings(settings));
  const openingTimezoneRef = useRef<TimezoneId>(timezone);
  const calendarSettings = useCalendarSettings();
  const calendarSnap = useCalendarSnapshot();
  const alertSettings = useAlertSettings();
  const openingAlertRef = useRef<AlertSettings>(getAlertSettings());
  const [notifPermission, setNotifPermission] = useState<string>(() =>
    typeof Notification !== 'undefined' ? Notification.permission : 'unsupported'
  );
  const openingCalendarRef = useRef<Pick<CalendarSettings, 'chartMarkers' | 'chartMinImportance'>>({
    chartMarkers: calendarSettings.chartMarkers,
    chartMinImportance: calendarSettings.chartMinImportance,
  });
  const templateMenuRef = useRef<HTMLDivElement>(null);
  const wasOpenRef = useRef(false);

  // Capture clean rollback snapshot only when opening transitions false -> true
  useEffect(() => {
    if (open && !wasOpenRef.current) {
      const normalized = normalizeChartSettings(settings);
      openingSnapshotRef.current = normalized;
      openingTimezoneRef.current = timezone;
      {
        const c = getCalendarSettings();
        openingCalendarRef.current = { chartMarkers: c.chartMarkers, chartMinImportance: c.chartMinImportance };
        openingAlertRef.current = getAlertSettings();
      }
      setDraft(normalized);
      setActiveTab(initialTab);
      setTemplates(loadSettingsTemplates());
      setTemplateMenuOpen(false);
      setSavingTemplate(false);
      setTemplateName('');
    }
    wasOpenRef.current = open;
  }, [open, initialTab, settings, timezone]);

  // Close template menu when clicking outside it
  useEffect(() => {
    if (!templateMenuOpen) return;
    const handleOutside = (e: PointerEvent) => {
      if (templateMenuRef.current && !templateMenuRef.current.contains(e.target as Node)) {
        setTemplateMenuOpen(false);
        setSavingTemplate(false);
      }
    };
    document.addEventListener('pointerdown', handleOutside, { capture: true });
    return () => document.removeEventListener('pointerdown', handleOutside, { capture: true });
  }, [templateMenuOpen]);

  const handleRollbackCancel = () => {
    const snap = openingSnapshotRef.current;
    onDraftChange(snap);
    updateCalendarSettings(openingCalendarRef.current);
    updateAlertSettings(openingAlertRef.current);
    if (timezone !== openingTimezoneRef.current) {
      onTimezoneChange(openingTimezoneRef.current);
    }
    setTemplateMenuOpen(false);
    onCancel();
  };

  // Escape closes template popover first, otherwise cancels modal & rolls back
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // [SIM-HIGH-25 | sim-10 COLOR-01] Layered Escape: an open TradingViewColorPicker popover
      // closes first (both listeners are window-capture; ours may be registered earlier).
      if (
        typeof document !== 'undefined' &&
        document.querySelector('[data-tv-color-picker="true"]')
      ) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      if (templateMenuOpen) {
        setTemplateMenuOpen(false);
        setSavingTemplate(false);
      } else {
        handleRollbackCancel();
      }
    };
    window.addEventListener('keydown', handleKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', handleKeyDown, { capture: true });
  });

  const resolved = useMemo(() => resolveChartColors(draft, theme), [draft, theme]);
  const themeOverrides = draft.colors[theme];
  const symbolInfo = SYMBOL_MAP[symbol];
  const instrumentMeta = getInstrumentMeta(symbol);

  if (!open || typeof document === 'undefined') {
    return null;
  }

  const updateDraft = (updater: (prev: ChartSettingsV1) => ChartSettingsV1) => {
    setDraft((prev) => {
      const next = normalizeChartSettings(updater(prev));
      onDraftChange(next);
      return next;
    });
  };

  const setColorOverride = (key: keyof ThemeColorOverrides, value: string | undefined) => {
    updateDraft((prev) => {
      const nextThemeColors = { ...prev.colors[theme] };
      if (value === undefined) {
        delete nextThemeColors[key];
      } else {
        nextThemeColors[key] = value;
      }
      return {
        ...prev,
        colors: {
          ...prev.colors,
          [theme]: nextThemeColors,
        },
      };
    });
  };

  const handleApplyDefaults = () => {
    const def = createDefaultChartSettings();
    setDraft(def);
    onDraftChange(def);
    setTemplateMenuOpen(false);
    setSavingTemplate(false);
  };

  const handleSaveTemplate = () => {
    const trimmed = templateName.trim().slice(0, 48);
    if (!trimmed) return;
    const now = Date.now();
    const existingIdx = templates.findIndex(
      (t) => t.name.toLowerCase() === trimmed.toLowerCase()
    );
    const nextList = [...templates];
    if (existingIdx >= 0) {
      nextList[existingIdx] = {
        ...nextList[existingIdx],
        name: trimmed,
        settings: normalizeChartSettings(draft),
        updatedAt: now,
      };
    } else {
      nextList.unshift({
        id: `tpl_${now}_${Math.random().toString(36).slice(2, 7)}`,
        name: trimmed,
        settings: normalizeChartSettings(draft),
        createdAt: now,
        updatedAt: now,
      });
    }
    setTemplates(nextList);
    saveSettingsTemplates(nextList);
    setTemplateName('');
    setSavingTemplate(false);
    setTemplateMenuOpen(false);
  };

  const handleApplyTemplate = (tpl: ChartSettingsTemplate) => {
    const normalized = normalizeChartSettings(tpl.settings);
    setDraft(normalized);
    onDraftChange(normalized);
    setTemplateMenuOpen(false);
  };

  const handleDeleteTemplate = (id: string) => {
    const nextList = templates.filter((t) => t.id !== id);
    setTemplates(nextList);
    saveSettingsTemplates(nextList);
  };

  const handleConfirm = () => {
    const finalSettings = normalizeChartSettings(draft);
    saveChartSettings(finalSettings);
    onConfirm(finalSettings);
  };

  const ethParsed = parseCssColor(resolved.ethShade, '#2962ff');
  const sessionBreakParsed = parseCssColor(resolved.sessionBreak, '#2962ff');

  const exchangeTimezoneOpt =
    TIMEZONE_OPTIONS.find((t) => t.id === instrumentMeta.exchangeTimezone) ??
    TIMEZONE_OPTIONS[0];

  const selectClass =
    'rounded border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2.5 py-1 text-xs text-[var(--tv-text)] outline-none focus:border-[var(--tv-accent)]';

  const rowClass = 'flex items-center justify-between gap-4 py-1.5';
  const checkboxLabelClass =
    'flex cursor-pointer items-center gap-2 text-xs text-[var(--tv-text)] select-none';
  const sectionTitleClass =
    'mt-4 mb-2 border-b border-[var(--tv-border)] pb-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--tv-text-muted)] first:mt-0';

  return createPortal(
    <div
      className="fixed inset-0 z-[1050] flex items-center justify-center bg-black/55 p-3 backdrop-blur-[1px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          handleRollbackCancel();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Grafik Ayarları"
        data-modal="true"
        className="flex h-[min(600px,90vh)] w-[min(660px,96vw)] flex-col overflow-hidden rounded-lg border border-[var(--tv-border)] bg-[var(--tv-panel)] text-[var(--tv-text)] shadow-2xl"
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-[var(--tv-border)] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <h2 className="text-[15px] font-semibold text-[var(--tv-text)]">Ayarlar</h2>
            <span className="rounded bg-[var(--tv-elevated)] px-2 py-0.5 text-[11px] font-medium text-[var(--tv-text-muted)]">
              {symbolInfo.ticker} · {theme === 'dark' ? 'Koyu Tema' : 'Açık Tema'}
            </span>
          </div>
          <button
            type="button"
            onClick={handleRollbackCancel}
            aria-label="Ayarları kapat"
            className="flex h-7 w-7 items-center justify-center rounded text-[var(--tv-text-muted)] transition-colors hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body: Left Tabs + Right Panel */}
        <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
          <div
            role="tablist"
            aria-label="Ayar sekmeleri"
            className="flex shrink-0 gap-1 overflow-x-auto border-b border-[var(--tv-border)] bg-[var(--tv-bg)]/45 p-2 sm:w-48 sm:flex-col sm:border-r sm:border-b-0 sm:p-2.5"
          >
            {TABS.map((tab) => {
              const Icon = tab.icon;
              const selected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setActiveTab(tab.id)}
                  className={`flex shrink-0 items-center gap-2.5 rounded-md px-3 py-2 text-left text-xs font-medium transition-colors ${
                    selected
                      ? 'bg-[var(--tv-elevated)] font-semibold text-[var(--tv-text)] shadow-xs'
                      : 'text-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)]/60 hover:text-[var(--tv-text)]'
                  }`}
                >
                  <Icon
                    className={`h-4 w-4 shrink-0 ${
                      selected ? 'text-[var(--tv-accent)]' : 'text-[var(--tv-text-muted)]'
                    }`}
                  />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          <div
            role="tabpanel"
            aria-label={TABS.find((t) => t.id === activeTab)?.label}
            className="min-h-0 flex-1 overflow-y-auto px-5 py-4"
          >
            {/* TAB 1: SEMBOL */}
            {activeTab === 'symbol' && (
              <div>
                <div className={rowClass}>
                  <label className={checkboxLabelClass}>
                    <input
                      type="checkbox"
                      checked={draft.symbol.colorBasedOnPreviousClose}
                      onChange={(e) =>
                        updateDraft((prev) => ({
                          ...prev,
                          symbol: {
                            ...prev.symbol,
                            colorBasedOnPreviousClose: e.target.checked,
                          },
                        }))
                      }
                      className="h-3.5 w-3.5 accent-[var(--tv-accent)]"
                    />
                    <span>Önceki kapanışa göre çubuk rengi</span>
                  </label>
                </div>

                <div className={sectionTitleClass}>MUMLAR</div>

                <div className={rowClass}>
                  <label className={checkboxLabelClass}>
                    <input
                      type="checkbox"
                      checked={draft.symbol.bodyVisible}
                      onChange={(e) =>
                        updateDraft((prev) => ({
                          ...prev,
                          symbol: { ...prev.symbol, bodyVisible: e.target.checked },
                        }))
                      }
                      className="h-3.5 w-3.5 accent-[var(--tv-accent)]"
                    />
                    <span>Temel hat</span>
                  </label>
                  <div className="flex items-center gap-3">
                    <div className="flex items-center gap-1.5 text-[11px] text-[var(--tv-text-muted)]">
                      <span>Yukarı</span>
                      <ColorSwatchControl
                        value={resolved.upBody}
                        isOverridden={themeOverrides.upBody !== undefined}
                        ariaLabel="Yukarı mum gövde rengi"
                        onChange={(hex) => setColorOverride('upBody', hex)}
                        onReset={() => setColorOverride('upBody', undefined)}
                      />
                    </div>
                    <div className="flex items-center gap-1.5 text-[11px] text-[var(--tv-text-muted)]">
                      <span>Aşağı</span>
                      <ColorSwatchControl
                        value={resolved.downBody}
                        isOverridden={themeOverrides.downBody !== undefined}
                        ariaLabel="Aşağı mum gövde rengi"
                        onChange={(hex) => setColorOverride('downBody', hex)}
                        onReset={() => setColorOverride('downBody', undefined)}
                      />
                    </div>
                  </div>
                </div>

                <div className={rowClass}>
                  <label className={checkboxLabelClass}>
                    <input
                      type="checkbox"
                      checked={draft.symbol.borderVisible}
                      onChange={(e) =>
                        updateDraft((prev) => ({
                          ...prev,
                          symbol: { ...prev.symbol, borderVisible: e.target.checked },
                        }))
                      }
                      className="h-3.5 w-3.5 accent-[var(--tv-accent)]"
                    />
                    <span>Kenarlar</span>
                  </label>
                  <div className="flex items-center gap-3">
                    <div className="flex items-center gap-1.5 text-[11px] text-[var(--tv-text-muted)]">
                      <span>Yukarı</span>
                      <ColorSwatchControl
                        value={resolved.upBorder}
                        isOverridden={themeOverrides.upBorder !== undefined}
                        ariaLabel="Yukarı mum kenar rengi"
                        onChange={(hex) => setColorOverride('upBorder', hex)}
                        onReset={() => setColorOverride('upBorder', undefined)}
                      />
                    </div>
                    <div className="flex items-center gap-1.5 text-[11px] text-[var(--tv-text-muted)]">
                      <span>Aşağı</span>
                      <ColorSwatchControl
                        value={resolved.downBorder}
                        isOverridden={themeOverrides.downBorder !== undefined}
                        ariaLabel="Aşağı mum kenar rengi"
                        onChange={(hex) => setColorOverride('downBorder', hex)}
                        onReset={() => setColorOverride('downBorder', undefined)}
                      />
                    </div>
                  </div>
                </div>

                <div className={rowClass}>
                  <label className={checkboxLabelClass}>
                    <input
                      type="checkbox"
                      checked={draft.symbol.wickVisible}
                      onChange={(e) =>
                        updateDraft((prev) => ({
                          ...prev,
                          symbol: { ...prev.symbol, wickVisible: e.target.checked },
                        }))
                      }
                      className="h-3.5 w-3.5 accent-[var(--tv-accent)]"
                    />
                    <span>Fitil</span>
                  </label>
                  <div className="flex items-center gap-3">
                    <div className="flex items-center gap-1.5 text-[11px] text-[var(--tv-text-muted)]">
                      <span>Yukarı</span>
                      <ColorSwatchControl
                        value={resolved.upWick}
                        isOverridden={themeOverrides.upWick !== undefined}
                        ariaLabel="Yukarı mum fitil rengi"
                        onChange={(hex) => setColorOverride('upWick', hex)}
                        onReset={() => setColorOverride('upWick', undefined)}
                      />
                    </div>
                    <div className="flex items-center gap-1.5 text-[11px] text-[var(--tv-text-muted)]">
                      <span>Aşağı</span>
                      <ColorSwatchControl
                        value={resolved.downWick}
                        isOverridden={themeOverrides.downWick !== undefined}
                        ariaLabel="Aşağı mum fitil rengi"
                        onChange={(hex) => setColorOverride('downWick', hex)}
                        onReset={() => setColorOverride('downWick', undefined)}
                      />
                    </div>
                  </div>
                </div>

                {/* [W1-C | grafik türü] Çizgi grafik stili (TradingView: Sembol → Çizgi). */}
                <div className={sectionTitleClass}>ÇİZGİ</div>

                <div className={rowClass}>
                  <span className="text-xs text-[var(--tv-text)]">Çizgi</span>
                  <div className="flex items-center gap-3">
                    <ColorSwatchControl
                      value={draft.symbol.lineColor ?? DEFAULT_LINE_COLOR}
                      isOverridden={
                        (draft.symbol.lineColor ?? DEFAULT_LINE_COLOR).toLowerCase() !==
                        DEFAULT_LINE_COLOR.toLowerCase()
                      }
                      ariaLabel="Çizgi grafik rengi"
                      onChange={(hex) =>
                        updateDraft((prev) => ({
                          ...prev,
                          symbol: { ...prev.symbol, lineColor: hex },
                        }))
                      }
                      onReset={() =>
                        updateDraft((prev) => ({
                          ...prev,
                          symbol: { ...prev.symbol, lineColor: DEFAULT_LINE_COLOR },
                        }))
                      }
                    />
                    <select
                      aria-label="Çizgi grafik kalınlığı"
                      value={String(draft.symbol.lineWidth ?? DEFAULT_LINE_WIDTH)}
                      onChange={(e) => {
                        const w = Number(e.target.value) as 1 | 2 | 3 | 4;
                        updateDraft((prev) => ({
                          ...prev,
                          symbol: { ...prev.symbol, lineWidth: w },
                        }));
                      }}
                      className={selectClass}
                    >
                      {[1, 2, 3, 4].map((w) => (
                        <option key={w} value={String(w)}>
                          {w}px
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className={sectionTitleClass}>VERİ DEĞİŞİMİ</div>

                <div className={rowClass}>
                  <span className="text-xs text-[var(--tv-text)]">Hassasiyet</span>
                  <select
                    aria-label="Hassasiyet"
                    value={String(draft.symbol.precisionOverride)}
                    onChange={(e) => {
                      const v = e.target.value;
                      const parsed: PrecisionOverrideValue =
                        v === 'default' ? 'default' : (Number(v) as PrecisionOverrideValue);
                      updateDraft((prev) => ({
                        ...prev,
                        symbol: { ...prev.symbol, precisionOverride: parsed },
                      }));
                    }}
                    className={selectClass}
                  >
                    {PRECISION_OPTIONS.map((opt) => (
                      <option key={String(opt.value)} value={String(opt.value)}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className={rowClass}>
                  <span className="text-xs text-[var(--tv-text)]">Zaman dilimi</span>
                  <div className="flex flex-wrap items-center justify-end gap-1.5">
                    <select
                      aria-label="Zaman dilimi"
                      value={timezone}
                      onChange={(e) => onTimezoneChange(e.target.value as TimezoneId)}
                      className={selectClass}
                    >
                      {TIMEZONE_OPTIONS.map((tz) => (
                        <option key={tz.id} value={tz.id}>
                          {tz.label}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => onTimezoneChange(instrumentMeta.exchangeTimezone)}
                      title={`Borsa saat dilimine geç (${exchangeTimezoneOpt.label})`}
                      className={`rounded border px-2 py-1 text-[11px] font-medium transition-colors ${
                        timezone === instrumentMeta.exchangeTimezone
                          ? 'border-[var(--tv-accent)] bg-[var(--tv-accent)]/15 text-[var(--tv-accent)]'
                          : 'border-[var(--tv-border)] bg-[var(--tv-bg)] text-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)]'
                      }`}
                    >
                      Borsa ({exchangeTimezoneOpt.utcOffsetLabel})
                    </button>
                  </div>
                </div>

                <div className={rowClass}>
                  <label className={checkboxLabelClass}>
                    <input
                      type="checkbox"
                      checked={draft.symbol.highlightExtendedHours}
                      onChange={(e) =>
                        updateDraft((prev) => ({
                          ...prev,
                          symbol: {
                            ...prev.symbol,
                            highlightExtendedHours: e.target.checked,
                          },
                        }))
                      }
                      className="h-3.5 w-3.5 accent-[var(--tv-accent)]"
                    />
                    <span>Seans / ETH vurgusu</span>
                  </label>
                  <div className="flex items-center gap-2.5">
                    {/* [SIM-HIGH-25 | sim-10 COLOR-01] integrated opacity (max 40% like the range slider) */}
                    <ColorSwatchControl
                      value={buildRgbaString(ethParsed.hex, ethParsed.alpha)}
                      isOverridden={themeOverrides.ethShade !== undefined}
                      ariaLabel="Seans ETH vurgu rengi"
                      showOpacity
                      maxOpacity={0.4}
                      onChange={(color) => {
                        const p = parseCssColor(color, ethParsed.hex);
                        setColorOverride('ethShade', buildRgbaString(p.hex, p.alpha));
                      }}
                      onReset={() => setColorOverride('ethShade', undefined)}
                    />
                    <div className="flex items-center gap-1.5 text-[11px] tabular-nums text-[var(--tv-text-muted)]">
                      <input
                        type="range"
                        aria-label="ETH vurgu opaklığı"
                        min={1}
                        max={40}
                        value={Math.max(1, Math.min(40, Math.round(ethParsed.alpha * 100)))}
                        onChange={(e) =>
                          setColorOverride(
                            'ethShade',
                            buildRgbaString(ethParsed.hex, Number(e.target.value) / 100)
                          )
                        }
                        className="w-20 accent-[var(--tv-accent)]"
                      />
                      <span className="w-8 text-right">
                        {Math.round(ethParsed.alpha * 100)}%
                      </span>
                    </div>
                  </div>
                </div>

                <div className={rowClass}>
                  <label className={checkboxLabelClass}>
                    <input
                      type="checkbox"
                      checked={draft.symbol.showSessionBreaks}
                      onChange={(e) =>
                        updateDraft((prev) => ({
                          ...prev,
                          symbol: { ...prev.symbol, showSessionBreaks: e.target.checked },
                        }))
                      }
                      className="h-3.5 w-3.5 accent-[var(--tv-accent)]"
                    />
                    <span>Seans ayraçları</span>
                  </label>
                  {/* [SIM-HIGH-25 | sim-10 COLOR-01] integrated opacity; stored as rgba() like before */}
                  <ColorSwatchControl
                    value={buildRgbaString(sessionBreakParsed.hex, sessionBreakParsed.alpha)}
                    isOverridden={themeOverrides.sessionBreak !== undefined}
                    ariaLabel="Seans ayracı rengi"
                    showOpacity
                    onChange={(color) => {
                      const p = parseCssColor(color, sessionBreakParsed.hex);
                      setColorOverride('sessionBreak', buildRgbaString(p.hex, p.alpha));
                    }}
                    onReset={() => setColorOverride('sessionBreak', undefined)}
                  />
                </div>

                <p className="mt-2 rounded border border-[var(--tv-border)] bg-[var(--tv-bg)]/60 px-2.5 py-1.5 text-[11px] text-[var(--tv-text-muted)]">
                  {instrumentMeta.sessionDescription}
                </p>
              </div>
            )}

            {/* TAB 2: DURUM ÇİZGİSİ */}
            {activeTab === 'statusLine' && (
              <div>
                <div className={sectionTitleClass}>SEMBOL BİLGİSİ</div>

                <div className={rowClass}>
                  <label className={checkboxLabelClass}>
                    <input
                      type="checkbox"
                      checked={draft.statusLine.showLogo}
                      onChange={(e) =>
                        updateDraft((prev) => ({
                          ...prev,
                          statusLine: { ...prev.statusLine, showLogo: e.target.checked },
                        }))
                      }
                      className="h-3.5 w-3.5 accent-[var(--tv-accent)]"
                    />
                    <span>Sembol logosu</span>
                  </label>
                </div>

                <div className={rowClass}>
                  <span className="text-xs text-[var(--tv-text)]">Sembol başlığı</span>
                  <select
                    aria-label="Sembol başlığı görünümü"
                    value={draft.statusLine.titleMode}
                    onChange={(e) =>
                      updateDraft((prev) => ({
                        ...prev,
                        statusLine: {
                          ...prev.statusLine,
                          titleMode: e.target.value as TitleDisplayMode,
                        },
                      }))
                    }
                    className={selectClass}
                  >
                    <option value="ticker">Sembol</option>
                    <option value="description">Açıklama</option>
                    <option value="tickerAndDescription">Sembol ve Açıklama</option>
                  </select>
                </div>

                <div className={rowClass}>
                  <label className={checkboxLabelClass}>
                    <input
                      type="checkbox"
                      checked={draft.statusLine.showOpenMarketStatus}
                      onChange={(e) =>
                        updateDraft((prev) => ({
                          ...prev,
                          statusLine: {
                            ...prev.statusLine,
                            showOpenMarketStatus: e.target.checked,
                          },
                        }))
                      }
                      className="h-3.5 w-3.5 accent-[var(--tv-accent)]"
                    />
                    <span>Piyasa durumu rozeti</span>
                  </label>
                </div>

                <div className={sectionTitleClass}>DEĞERLER</div>

                <div className={rowClass}>
                  <label className={checkboxLabelClass}>
                    <input
                      type="checkbox"
                      checked={draft.statusLine.showOhlcValues}
                      onChange={(e) =>
                        updateDraft((prev) => ({
                          ...prev,
                          statusLine: {
                            ...prev.statusLine,
                            showOhlcValues: e.target.checked,
                          },
                        }))
                      }
                      className="h-3.5 w-3.5 accent-[var(--tv-accent)]"
                    />
                    <span>OHLC değerleri</span>
                  </label>
                </div>

                <div className={rowClass}>
                  <label className={checkboxLabelClass}>
                    <input
                      type="checkbox"
                      checked={draft.statusLine.showBarChangeValues}
                      onChange={(e) =>
                        updateDraft((prev) => ({
                          ...prev,
                          statusLine: {
                            ...prev.statusLine,
                            showBarChangeValues: e.target.checked,
                          },
                        }))
                      }
                      className="h-3.5 w-3.5 accent-[var(--tv-accent)]"
                    />
                    <span>Çubuk ve yüzde değişimi</span>
                  </label>
                </div>

                <div className={rowClass}>
                  <label className={checkboxLabelClass}>
                    <input
                      type="checkbox"
                      checked={draft.statusLine.showLastDayChange}
                      onChange={(e) =>
                        updateDraft((prev) => ({
                          ...prev,
                          statusLine: {
                            ...prev.statusLine,
                            showLastDayChange: e.target.checked,
                          },
                        }))
                      }
                      className="h-3.5 w-3.5 accent-[var(--tv-accent)]"
                    />
                    <span>Günlük değişim</span>
                  </label>
                </div>

                <div className={rowClass}>
                  <span className="text-xs text-[var(--tv-text)]">Arka plan opaklığı</span>
                  <div className="flex items-center gap-2 text-xs tabular-nums text-[var(--tv-text-muted)]">
                    <input
                      type="range"
                      aria-label="Durum çizgisi arka plan opaklığı"
                      min={0}
                      max={100}
                      value={draft.statusLine.backgroundOpacity}
                      onChange={(e) =>
                        updateDraft((prev) => ({
                          ...prev,
                          statusLine: {
                            ...prev.statusLine,
                            backgroundOpacity: Number(e.target.value),
                          },
                        }))
                      }
                      className="w-28 accent-[var(--tv-accent)]"
                    />
                    <span className="w-9 text-right">
                      {draft.statusLine.backgroundOpacity}%
                    </span>
                  </div>
                </div>
              </div>
            )}

            {/* TAB 3: ÖLÇEKLER VE ÇİZGİLER */}
            {activeTab === 'scales' && (
              <div>
                <div className={sectionTitleClass}>FİYAT ÇİZGİLERİ VE ETİKETLER</div>

                <div className={rowClass}>
                  <label className={checkboxLabelClass}>
                    <input
                      type="checkbox"
                      checked={draft.scalesAndLines.showLastPriceLine}
                      onChange={(e) =>
                        updateDraft((prev) => ({
                          ...prev,
                          scalesAndLines: {
                            ...prev.scalesAndLines,
                            showLastPriceLine: e.target.checked,
                          },
                        }))
                      }
                      className="h-3.5 w-3.5 accent-[var(--tv-accent)]"
                    />
                    <span>Son fiyat çizgisi</span>
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    <ColorSwatchControl
                      value={resolved.priceLineUp}
                      isOverridden={themeOverrides.priceLineUp !== undefined}
                      ariaLabel="Yukarı son fiyat çizgisi rengi"
                      onChange={(hex) => setColorOverride('priceLineUp', hex)}
                      onReset={() => setColorOverride('priceLineUp', undefined)}
                    />
                    <ColorSwatchControl
                      value={resolved.priceLineDown}
                      isOverridden={themeOverrides.priceLineDown !== undefined}
                      ariaLabel="Aşağı son fiyat çizgisi rengi"
                      onChange={(hex) => setColorOverride('priceLineDown', hex)}
                      onReset={() => setColorOverride('priceLineDown', undefined)}
                    />
                    <select
                      aria-label="Son fiyat çizgisi kalınlığı"
                      value={draft.scalesAndLines.priceLineWidth}
                      onChange={(e) =>
                        updateDraft((prev) => ({
                          ...prev,
                          scalesAndLines: {
                            ...prev.scalesAndLines,
                            priceLineWidth: Number(e.target.value) as 1 | 2 | 3 | 4,
                          },
                        }))
                      }
                      className={selectClass}
                    >
                      <option value={1}>1px</option>
                      <option value={2}>2px</option>
                      <option value={3}>3px</option>
                      <option value={4}>4px</option>
                    </select>
                    <select
                      aria-label="Son fiyat çizgisi stili"
                      value={draft.scalesAndLines.priceLineStyle}
                      onChange={(e) =>
                        updateDraft((prev) => ({
                          ...prev,
                          scalesAndLines: {
                            ...prev.scalesAndLines,
                            priceLineStyle: e.target.value as SettingLineStyle,
                          },
                        }))
                      }
                      className={selectClass}
                    >
                      {LINE_STYLE_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className={rowClass}>
                  <label className={checkboxLabelClass}>
                    <input
                      type="checkbox"
                      checked={draft.scalesAndLines.showCountdown}
                      onChange={(e) =>
                        updateDraft((prev) => ({
                          ...prev,
                          scalesAndLines: {
                            ...prev.scalesAndLines,
                            showCountdown: e.target.checked,
                          },
                        }))
                      }
                      className="h-3.5 w-3.5 accent-[var(--tv-accent)]"
                    />
                    <span>Mum kapanış geri sayımı</span>
                  </label>
                </div>

                <div className={rowClass}>
                  <label className={checkboxLabelClass}>
                    <input
                      type="checkbox"
                      checked={draft.scalesAndLines.showLastPriceLabel}
                      onChange={(e) =>
                        updateDraft((prev) => ({
                          ...prev,
                          scalesAndLines: {
                            ...prev.scalesAndLines,
                            showLastPriceLabel: e.target.checked,
                          },
                        }))
                      }
                      className="h-3.5 w-3.5 accent-[var(--tv-accent)]"
                    />
                    <span>Sağ fiyat etiketi</span>
                  </label>
                </div>

                <div className={sectionTitleClass}>ÖLÇEK MODU VE KONUM</div>

                <div className={rowClass}>
                  <span className="text-xs text-[var(--tv-text)]">Ölçek modu</span>
                  <div className="inline-flex overflow-hidden rounded border border-[var(--tv-border)] bg-[var(--tv-bg)]">
                    {(
                      [
                        { value: 'normal', label: 'Normal' },
                        { value: 'logarithmic', label: 'Logaritmik' },
                        { value: 'percent', label: 'Yüzde' },
                      ] as const
                    ).map((modeOpt) => {
                      const active = draft.scalesAndLines.priceScaleMode === modeOpt.value;
                      return (
                        <button
                          key={modeOpt.value}
                          type="button"
                          onClick={() =>
                            updateDraft((prev) => ({
                              ...prev,
                              scalesAndLines: {
                                ...prev.scalesAndLines,
                                priceScaleMode: modeOpt.value as ChartPriceScaleMode,
                              },
                            }))
                          }
                          className={`px-2.5 py-1 text-[11px] font-medium transition-colors ${
                            active
                              ? 'bg-[var(--tv-accent)] text-white'
                              : 'text-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)]'
                          }`}
                        >
                          {modeOpt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className={rowClass}>
                  <label className={checkboxLabelClass}>
                    <input
                      type="checkbox"
                      checked={draft.scalesAndLines.invertScale}
                      onChange={(e) =>
                        updateDraft((prev) => ({
                          ...prev,
                          scalesAndLines: {
                            ...prev.scalesAndLines,
                            invertScale: e.target.checked,
                          },
                        }))
                      }
                      className="h-3.5 w-3.5 accent-[var(--tv-accent)]"
                    />
                    <span>Ölçeği ters çevir</span>
                  </label>
                </div>

                <div className={rowClass}>
                  <label className={checkboxLabelClass}>
                    <input
                      type="checkbox"
                      checked={draft.scalesAndLines.autoScale}
                      onChange={(e) =>
                        updateDraft((prev) => ({
                          ...prev,
                          scalesAndLines: {
                            ...prev.scalesAndLines,
                            autoScale: e.target.checked,
                          },
                        }))
                      }
                      className="h-3.5 w-3.5 accent-[var(--tv-accent)]"
                    />
                    <span>Otomatik sığdırma (Auto scale)</span>
                  </label>
                </div>

                <div className={sectionTitleClass}>KENAR BOŞLUKLARI</div>

                <div className={rowClass}>
                  <span className="text-xs text-[var(--tv-text)]">Üst kenar boşluğu</span>
                  <div className="flex items-center gap-2 text-xs tabular-nums text-[var(--tv-text-muted)]">
                    <input
                      type="range"
                      aria-label="Üst kenar boşluğu"
                      min={0}
                      max={45}
                      value={draft.canvas.marginTopPercent}
                      onChange={(e) => {
                        const nextTop = Math.max(0, Math.min(45, Number(e.target.value)));
                        updateDraft((prev) => ({
                          ...prev,
                          canvas: {
                            ...prev.canvas,
                            marginTopPercent: nextTop,
                            marginBottomPercent: Math.min(
                              prev.canvas.marginBottomPercent,
                              80 - nextTop
                            ),
                          },
                        }));
                      }}
                      className="w-28 accent-[var(--tv-accent)]"
                    />
                    <span className="w-9 text-right">{draft.canvas.marginTopPercent}%</span>
                  </div>
                </div>

                <div className={rowClass}>
                  <span className="text-xs text-[var(--tv-text)]">Alt kenar boşluğu</span>
                  <div className="flex items-center gap-2 text-xs tabular-nums text-[var(--tv-text-muted)]">
                    <input
                      type="range"
                      aria-label="Alt kenar boşluğu"
                      min={0}
                      max={45}
                      value={draft.canvas.marginBottomPercent}
                      onChange={(e) => {
                        const nextBottom = Math.max(0, Math.min(45, Number(e.target.value)));
                        updateDraft((prev) => ({
                          ...prev,
                          canvas: {
                            ...prev.canvas,
                            marginBottomPercent: nextBottom,
                            marginTopPercent: Math.min(
                              prev.canvas.marginTopPercent,
                              80 - nextBottom
                            ),
                          },
                        }));
                      }}
                      className="w-28 accent-[var(--tv-accent)]"
                    />
                    <span className="w-9 text-right">
                      {draft.canvas.marginBottomPercent}%
                    </span>
                  </div>
                </div>
              </div>
            )}

            {/* TAB 4: KANVAS */}
            {activeTab === 'canvas' && (
              <div>
                <div className={sectionTitleClass}>GRAFİK TEMELİ</div>

                <div className={rowClass}>
                  <span className="text-xs text-[var(--tv-text)]">Arka plan</span>
                  <div className="flex items-center gap-2">
                    <select
                      aria-label="Arka plan türü"
                      value={draft.canvas.backgroundType}
                      onChange={(e) =>
                        updateDraft((prev) => ({
                          ...prev,
                          canvas: {
                            ...prev.canvas,
                            backgroundType: e.target.value as CanvasBackgroundType,
                          },
                        }))
                      }
                      className={selectClass}
                    >
                      <option value="solid">Tek renk</option>
                      <option value="gradient">Dikey gradyan</option>
                    </select>
                    <ColorSwatchControl
                      value={resolved.background}
                      isOverridden={themeOverrides.background !== undefined}
                      ariaLabel="Arka plan birincil rengi"
                      onChange={(hex) => setColorOverride('background', hex)}
                      onReset={() => setColorOverride('background', undefined)}
                    />
                    {draft.canvas.backgroundType === 'gradient' && (
                      <ColorSwatchControl
                        value={resolved.backgroundGradientEnd}
                        isOverridden={themeOverrides.backgroundGradientEnd !== undefined}
                        ariaLabel="Arka plan gradyan alt rengi"
                        onChange={(hex) => setColorOverride('backgroundGradientEnd', hex)}
                        onReset={() =>
                          setColorOverride('backgroundGradientEnd', undefined)
                        }
                      />
                    )}
                  </div>
                </div>

                <div className={rowClass}>
                  <span className="text-xs text-[var(--tv-text)]">Izgara çizgileri</span>
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    <select
                      aria-label="Izgara modu"
                      value={draft.canvas.gridMode}
                      onChange={(e) =>
                        updateDraft((prev) => ({
                          ...prev,
                          canvas: {
                            ...prev.canvas,
                            gridMode: e.target.value as GridLineMode,
                          },
                        }))
                      }
                      className={selectClass}
                    >
                      <option value="both">Dikey ve Yatay</option>
                      <option value="vert">Yalnızca Dikey</option>
                      <option value="horz">Yalnızca Yatay</option>
                      <option value="none">Yok</option>
                    </select>
                    {(draft.canvas.gridMode === 'both' ||
                      draft.canvas.gridMode === 'vert') && (
                      <ColorSwatchControl
                        value={resolved.gridVert}
                        isOverridden={themeOverrides.gridVert !== undefined}
                        ariaLabel="Dikey ızgara rengi"
                        onChange={(hex) => setColorOverride('gridVert', hex)}
                        onReset={() => setColorOverride('gridVert', undefined)}
                      />
                    )}
                    {(draft.canvas.gridMode === 'both' ||
                      draft.canvas.gridMode === 'horz') && (
                      <ColorSwatchControl
                        value={resolved.gridHorz}
                        isOverridden={themeOverrides.gridHorz !== undefined}
                        ariaLabel="Yatay ızgara rengi"
                        onChange={(hex) => setColorOverride('gridHorz', hex)}
                        onReset={() => setColorOverride('gridHorz', undefined)}
                      />
                    )}
                    <select
                      aria-label="Izgara çizgi stili"
                      value={draft.canvas.gridStyle}
                      onChange={(e) =>
                        updateDraft((prev) => ({
                          ...prev,
                          canvas: {
                            ...prev.canvas,
                            gridStyle: e.target.value as SettingLineStyle,
                          },
                        }))
                      }
                      className={selectClass}
                    >
                      {LINE_STYLE_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className={rowClass}>
                  <span className="text-xs text-[var(--tv-text)]">Artı işareti</span>
                  <div className="flex items-center gap-2">
                    <ColorSwatchControl
                      value={resolved.crosshair}
                      isOverridden={themeOverrides.crosshair !== undefined}
                      ariaLabel="Artı işareti rengi"
                      onChange={(hex) => setColorOverride('crosshair', hex)}
                      onReset={() => setColorOverride('crosshair', undefined)}
                    />
                    <select
                      aria-label="Artı işareti kalınlığı"
                      value={draft.canvas.crosshairWidth}
                      onChange={(e) =>
                        updateDraft((prev) => ({
                          ...prev,
                          canvas: {
                            ...prev.canvas,
                            crosshairWidth: Number(e.target.value) as 1 | 2 | 3 | 4,
                          },
                        }))
                      }
                      className={selectClass}
                    >
                      <option value={1}>1px</option>
                      <option value={2}>2px</option>
                      <option value={3}>3px</option>
                      <option value={4}>4px</option>
                    </select>
                    <select
                      aria-label="Artı işareti stili"
                      value={draft.canvas.crosshairStyle}
                      onChange={(e) =>
                        updateDraft((prev) => ({
                          ...prev,
                          canvas: {
                            ...prev.canvas,
                            crosshairStyle: e.target.value as SettingLineStyle,
                          },
                        }))
                      }
                      className={selectClass}
                    >
                      {LINE_STYLE_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className={sectionTitleClass}>ÖLÇEKLER VE EKSEN METNİ</div>

                <div className={rowClass}>
                  <span className="text-xs text-[var(--tv-text)]">Eksen metni boyutu</span>
                  <div className="flex items-center gap-2">
                    <select
                      aria-label="Eksen metni boyutu"
                      value={draft.canvas.fontSize}
                      onChange={(e) =>
                        updateDraft((prev) => ({
                          ...prev,
                          canvas: {
                            ...prev.canvas,
                            fontSize: Number(e.target.value),
                          },
                        }))
                      }
                      className={selectClass}
                    >
                      {[9, 10, 11, 12, 13, 14, 15, 16, 18].map((sz) => (
                        <option key={sz} value={sz}>
                          {sz}px
                        </option>
                      ))}
                    </select>
                    <ColorSwatchControl
                      value={resolved.scaleText}
                      isOverridden={themeOverrides.scaleText !== undefined}
                      ariaLabel="Eksen metin rengi"
                      onChange={(hex) => setColorOverride('scaleText', hex)}
                      onReset={() => setColorOverride('scaleText', undefined)}
                    />
                  </div>
                </div>

                <div className={rowClass}>
                  <label className={checkboxLabelClass}>
                    <input
                      type="checkbox"
                      checked={draft.canvas.scaleBorderVisible}
                      onChange={(e) =>
                        updateDraft((prev) => ({
                          ...prev,
                          canvas: {
                            ...prev.canvas,
                            scaleBorderVisible: e.target.checked,
                          },
                        }))
                      }
                      className="h-3.5 w-3.5 accent-[var(--tv-accent)]"
                    />
                    <span>Eksen kenarlık çizgisi</span>
                  </label>
                  <ColorSwatchControl
                    value={resolved.scaleBorder}
                    isOverridden={themeOverrides.scaleBorder !== undefined}
                    ariaLabel="Eksen kenarlık rengi"
                    onChange={(hex) => setColorOverride('scaleBorder', hex)}
                    onReset={() => setColorOverride('scaleBorder', undefined)}
                  />
                </div>

                <div className={rowClass}>
                  <label className={checkboxLabelClass}>
                    <input
                      type="checkbox"
                      checked={draft.canvas.kineticScrollEnabled}
                      onChange={(e) =>
                        updateDraft((prev) => ({
                          ...prev,
                          canvas: {
                            ...prev.canvas,
                            kineticScrollEnabled: e.target.checked,
                          },
                        }))
                      }
                      className="h-3.5 w-3.5 accent-[var(--tv-accent)]"
                    />
                    <span>Kinetik kaydırma</span>
                  </label>
                </div>
              </div>
            )}

            {activeTab === 'events' && (
              <div>
                <div className={sectionTitleClass}>OLAYLAR</div>
                <div className={rowClass}>
                  <label className={checkboxLabelClass}>
                    <input
                      type="checkbox"
                      checked={calendarSettings.chartMarkers}
                      onChange={(e) => updateCalendarSettings({ chartMarkers: e.target.checked })}
                      className="h-3.5 w-3.5 accent-[var(--tv-accent)]"
                    />
                    <span>Ekonomik olaylar</span>
                  </label>
                  <select
                    aria-label="Gösterilecek en düşük önem"
                    value={calendarSettings.chartMinImportance}
                    disabled={!calendarSettings.chartMarkers}
                    onChange={(e) =>
                      updateCalendarSettings({
                        chartMinImportance: e.target.value as CalendarSettings['chartMinImportance'],
                      })
                    }
                    className={`${selectClass} disabled:opacity-50`}
                  >
                    <option value="low">Tüm önemler</option>
                    <option value="moderate">Orta ve yüksek</option>
                    <option value="high">Yalnız yüksek</option>
                  </select>
                </div>
                <p className="mt-2 text-[11px] leading-relaxed text-[var(--tv-text-muted)]">
                  Grafiğin altında, sembolün iki para birimine (endekslerde ülkesine) ait haberler yuvarlak bayrak
                  ikonu olarak görünür; çerçeve rengi önemi gösterir. Üzerine gelince ayrıntı açılır. Veri MT5'in
                  kendi ekonomik takviminden gelir (1 gün geri, 14 gün ileri).
                </p>
                {!calendarSnap.available ? (
                  <div className="mt-3 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-[11px] leading-relaxed text-[var(--tv-text)]">
                    <div className="mb-1 font-semibold text-amber-400">Haber verisi gelmiyor</div>
                    <div className="text-[var(--tv-text-muted)]">{calendarSnap.reason ?? 'Takvim servisine ulaşılamadı.'}</div>
                    {calendarSnap.setup?.steps && calendarSnap.setup.steps.length > 0 && (
                      <ol className="mt-2 list-decimal space-y-0.5 pl-4">
                        {calendarSnap.setup.steps.map((st) => (
                          <li key={st}>{st}</li>
                        ))}
                      </ol>
                    )}
                  </div>
                ) : (
                  <div className="mt-3 text-[11px] text-[var(--tv-text-muted)]">
                    Takvim çalışıyor · {calendarSnap.events.length} olay yüklü.
                  </div>
                )}
              </div>
            )}

            {activeTab === 'alerts' && (
              <div>
                <div className={sectionTitleClass}>SES</div>
                <div className={rowClass}>
                  <span className="text-xs text-[var(--tv-text)]">Alarm sesi</span>
                  <div className="flex items-center gap-2">
                    <select
                      aria-label="Alarm sesi"
                      value={alertSettings.sound}
                      onChange={(e) => {
                        const sound = e.target.value as AlertSoundId;
                        updateAlertSettings({ sound });
                        previewAlertSound({ ...alertSettings, sound });
                      }}
                      className={selectClass}
                    >
                      {ALERT_SOUND_OPTIONS.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={alertSettings.sound === 'none' || alertSettings.volume === 0}
                      onClick={() => previewAlertSound(alertSettings)}
                      className="rounded border border-[var(--tv-border)] px-2.5 py-1 text-xs text-[var(--tv-text)] hover:bg-[var(--tv-elevated)] disabled:opacity-40"
                    >
                      ▶ Dinle
                    </button>
                  </div>
                </div>
                <div className={rowClass}>
                  <span className="text-xs text-[var(--tv-text)]">Ses düzeyi</span>
                  <div className="flex items-center gap-2">
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={5}
                      aria-label="Alarm ses düzeyi"
                      value={alertSettings.volume}
                      disabled={alertSettings.sound === 'none'}
                      onChange={(e) => updateAlertSettings({ volume: Number(e.target.value) })}
                      onPointerUp={() => previewAlertSound(getAlertSettings())}
                      className="w-36 accent-[var(--tv-accent)]"
                    />
                    <span className="w-9 text-right text-xs tabular-nums text-[var(--tv-text-muted)]">
                      %{alertSettings.volume}
                    </span>
                  </div>
                </div>
                <div className={rowClass}>
                  <span className="text-xs text-[var(--tv-text)]">Kaç kez çalsın</span>
                  <select
                    aria-label="Alarm sesi tekrar sayısı"
                    value={alertSettings.repeat}
                    disabled={alertSettings.sound === 'none'}
                    onChange={(e) => updateAlertSettings({ repeat: Number(e.target.value) })}
                    className={selectClass}
                  >
                    {[1, 2, 3, 4, 5].map((n) => (
                      <option key={n} value={n}>
                        {n} kez
                      </option>
                    ))}
                  </select>
                </div>

                <div className={sectionTitleClass}>FİYAT EKSENİ</div>
                <div className={rowClass}>
                  <label className={checkboxLabelClass}>
                    <input
                      type="checkbox"
                      checked={alertSettings.axisPlusButton}
                      onChange={(e) => updateAlertSettings({ axisPlusButton: e.target.checked })}
                      className="h-3.5 w-3.5 accent-[var(--tv-accent)]"
                    />
                    <span>Fiyat ekseninde "+" düğmesini göster (alarm ekle / yatay çizgi)</span>
                  </label>
                </div>

                <div className={sectionTitleClass}>BİLDİRİMLER</div>
                <div className={rowClass}>
                  <label className={checkboxLabelClass}>
                    <input
                      type="checkbox"
                      checked={alertSettings.toast}
                      onChange={(e) => updateAlertSettings({ toast: e.target.checked })}
                      className="h-3.5 w-3.5 accent-[var(--tv-accent)]"
                    />
                    <span>Uygulama içinde bildirim göster</span>
                  </label>
                </div>
                <div className={rowClass}>
                  <label className={checkboxLabelClass}>
                    <input
                      type="checkbox"
                      checked={alertSettings.desktop}
                      onChange={(e) => {
                        updateAlertSettings({ desktop: e.target.checked });
                        if (
                          e.target.checked &&
                          typeof Notification !== 'undefined' &&
                          Notification.permission === 'default'
                        ) {
                          void Notification.requestPermission().then((p) => setNotifPermission(p));
                        }
                      }}
                      className="h-3.5 w-3.5 accent-[var(--tv-accent)]"
                    />
                    <span>Windows bildirimi göster (uygulama arka plandayken de)</span>
                  </label>
                  {alertSettings.desktop && notifPermission === 'denied' && (
                    <span className="text-[11px] text-amber-400">İzin kapalı</span>
                  )}
                  {alertSettings.desktop && notifPermission === 'default' && (
                    <button
                      type="button"
                      onClick={() => void Notification.requestPermission().then((p) => setNotifPermission(p))}
                      className="rounded border border-[var(--tv-border)] px-2 py-0.5 text-[11px] text-[var(--tv-text)] hover:bg-[var(--tv-elevated)]"
                    >
                      İzin ver
                    </button>
                  )}
                </div>
                <p className="mt-3 text-[11px] leading-relaxed text-[var(--tv-text-muted)]">
                  Bu ayarlar tüm alarmlar için geçerli. Alarm eklemek için grafikte fiyat ekseninin yanındaki
                  <b> + </b> düğmesini, sağ tık menüsünü ya da Alt+A kısayolunu kullan.
                </p>
              </div>
            )}
          </div>
        </div>

        {/* Footer: Şablon + İptal / Tamam */}
        <div className="flex shrink-0 items-center justify-between border-t border-[var(--tv-border)] bg-[var(--tv-bg)]/50 px-5 py-3">
          <div ref={templateMenuRef} className="relative">
            <button
              type="button"
              onClick={() => setTemplateMenuOpen((v) => !v)}
              aria-haspopup="menu"
              aria-expanded={templateMenuOpen}
              className="inline-flex items-center gap-1.5 rounded border border-[var(--tv-border)] bg-[var(--tv-panel)] px-3 py-1.5 text-xs font-medium text-[var(--tv-text)] transition-colors hover:bg-[var(--tv-elevated)]"
            >
              <span>Şablon</span>
              <ChevronDown className="h-3.5 w-3.5 text-[var(--tv-text-muted)]" />
            </button>

            {templateMenuOpen && (
              <div
                role="menu"
                aria-label="Ayar şablonları"
                className="absolute bottom-full left-0 z-20 mb-1.5 w-64 rounded-md border border-[var(--tv-border)] bg-[var(--tv-panel)] py-1.5 text-xs shadow-2xl"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={handleApplyDefaults}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[var(--tv-text)] transition-colors hover:bg-[var(--tv-elevated)]"
                >
                  <RotateCcw className="h-3.5 w-3.5 text-[var(--tv-text-muted)]" />
                  <span>Varsayılanları Uygula</span>
                </button>

                {!savingTemplate ? (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => setSavingTemplate(true)}
                    className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[var(--tv-text)] transition-colors hover:bg-[var(--tv-elevated)]"
                  >
                    <Save className="h-3.5 w-3.5 text-[var(--tv-text-muted)]" />
                    <span>Şablon olarak kaydet...</span>
                  </button>
                ) : (
                  <div className="border-t border-b border-[var(--tv-border)] bg-[var(--tv-bg)]/60 px-2.5 py-2">
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        autoFocus
                        value={templateName}
                        onChange={(e) => setTemplateName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleSaveTemplate();
                          }
                        }}
                        placeholder="Şablon adı..."
                        className="min-w-0 flex-1 rounded border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2 py-1 text-xs text-[var(--tv-text)] outline-none focus:border-[var(--tv-accent)]"
                      />
                      <button
                        type="button"
                        onClick={handleSaveTemplate}
                        disabled={!templateName.trim()}
                        className="rounded bg-[var(--tv-accent)] px-2.5 py-1 text-[11px] font-semibold text-white hover:opacity-90 disabled:opacity-45"
                      >
                        Kaydet
                      </button>
                    </div>
                  </div>
                )}

                {templates.length > 0 && (
                  <>
                    <div className="my-1 h-px bg-[var(--tv-border)]" />
                    <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--tv-text-muted)]">
                      Kayıtlı Şablonlar
                    </div>
                    <div className="max-h-40 overflow-y-auto">
                      {templates.map((tpl) => (
                        <div
                          key={tpl.id}
                          className="flex items-center justify-between gap-1 px-2 py-0.5 hover:bg-[var(--tv-elevated)]"
                        >
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => handleApplyTemplate(tpl)}
                            className="min-w-0 flex-1 truncate rounded px-1.5 py-1 text-left text-[var(--tv-text)]"
                          >
                            {tpl.name}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteTemplate(tpl.id)}
                            title="Şablonu sil"
                            aria-label={`${tpl.name} şablonunu sil`}
                            className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-[var(--tv-text-muted)] hover:bg-[#f23645]/15 hover:text-[#f23645]"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </div>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleRollbackCancel}
              className="rounded border border-[var(--tv-border)] bg-[var(--tv-panel)] px-4 py-1.5 text-xs font-medium text-[var(--tv-text)] transition-colors hover:bg-[var(--tv-elevated)]"
            >
              İptal
            </button>
            <button
              type="button"
              onClick={handleConfirm}
              className="rounded bg-[var(--tv-accent)] px-5 py-1.5 text-xs font-semibold text-white transition-opacity hover:opacity-90"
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
