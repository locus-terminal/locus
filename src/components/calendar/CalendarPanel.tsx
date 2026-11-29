// [W1-E | MT5 ekonomik takvim 2026-11-28] Sağ paneldeki ekonomik takvim (TradingView "Ekonomik takvim" paneli gibi).
// Kaynak: kullanıcının kendi MT5 terminalindeki MetaQuotes takvimi (yasal; ForexFactory içeriği kullanılmaz).
// Bugün / Yarın / Bu hafta, önem + para birimi filtresi, "yalnız bu sembol", saatler uygulama saat diliminde,
// geçmiş olaylar soluk, sıradaki olaya geri sayım, takvim yoksa tek seferlik kurulum açıklaması.

import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { CalendarDays, Clock, Settings, TriangleAlert, X } from 'lucide-react';
import type { SymbolId, TimezoneId } from '../../types/market.ts';
import {
  CALENDAR_CURRENCIES,
  symbolCalendarScope,
  type CalendarEvent,
  type CalendarImportance,
  type CalendarSnapshot,
} from '../../services/calendarTypes.ts';
import { isCalendarLoaded, useCalendarSnapshot, useNowMs } from '../../services/calendarStore.ts';
import {
  updateCalendarSettings,
  useCalendarSettings,
  type CalendarPanelRange,
  type CalendarSettings,
} from '../../services/calendarSettings.ts';
import {
  CALENDAR_IMPORTANCE_COLORS,
  CALENDAR_IMPORTANCE_LABELS,
  actualTone,
  countryLabel,
  dayKeyOf,
  filterPanelEvents,
  formatCalendarValue,
  formatCountdown,
  formatDayHeader,
  formatEventTime,
  groupByDay,
  isEventPast,
  nextUpcoming,
} from '../../services/calendarFormat.ts';

type Imp = Exclude<CalendarImportance, 'none'>;
const IMPORTANCE_ORDER: Imp[] = ['high', 'moderate', 'low'];
const RANGE_TABS: Array<{ id: CalendarPanelRange; label: string }> = [
  { id: 'today', label: 'Bugün' },
  { id: 'tomorrow', label: 'Yarın' },
  { id: 'week', label: 'Bu hafta' },
];
const DEFAULT_STEPS = [
  "MetaTrader 5'i açın.",
  "Gezgin (Ctrl+N) → Servisler → TVCalendarExport'a sağ tıklayın → 'Servis ekle' → Tamam.",
  'Bir kez yeterli: MT5 her açılışta servisi kendisi başlatır.',
];

export interface CalendarPanelProps {
  timezone: TimezoneId;
  selectedSymbol: SymbolId;
  onClose: () => void;
}

/** TradingView tarzı 3 çubuklu önem göstergesi. */
function ImportanceBars({ importance }: { importance: CalendarImportance }) {
  const level = importance === 'high' ? 3 : importance === 'moderate' ? 2 : importance === 'low' ? 1 : 0;
  const color = CALENDAR_IMPORTANCE_COLORS[importance];
  return (
    <span className="inline-flex items-end gap-[2px]" title={`Önem: ${CALENDAR_IMPORTANCE_LABELS[importance]}`} aria-label={`Önem: ${CALENDAR_IMPORTANCE_LABELS[importance]}`}>
      {[1, 2, 3].map((i) => (
        <span
          key={i}
          className="w-[3px] rounded-[1px]"
          style={{ height: 4 + i * 2, background: i <= level ? color : 'var(--tv-border)' }}
        />
      ))}
    </span>
  );
}

function ValueCell({ label, value, ev, tone }: { label: string; value: number | null; ev: CalendarEvent; tone?: 'up' | 'down' | 'flat' | null }) {
  const color = tone === 'up' ? 'text-[var(--tv-up)]' : tone === 'down' ? 'text-[var(--tv-down)]' : 'text-[var(--tv-text)]';
  return (
    <span className="min-w-0">
      <span className="text-[var(--tv-text-muted)]">{label} </span>
      <span className={`font-semibold tabular-nums ${value === null ? 'text-[var(--tv-text-muted)]' : color}`}>
        {formatCalendarValue(value, ev)}
      </span>
    </span>
  );
}

const EventRow = memo(function EventRow({
  ev,
  tz,
  past,
  isNext,
}: {
  ev: CalendarEvent;
  tz: TimezoneId;
  past: boolean;
  isNext: boolean;
}) {
  const hasValues = ev.actual !== null || ev.forecast !== null || ev.previous !== null;
  return (
    <div
      data-calendar-event={ev.id}
      className={`relative border-b border-[var(--tv-border)]/60 px-2.5 py-1.5 text-[11px] ${past ? 'opacity-50' : ''} ${
        isNext ? 'bg-[var(--tv-accent)]/8' : ''
      }`}
    >
      {isNext && <span className="absolute inset-y-0 left-0 w-[2px] bg-[var(--tv-accent)]" />}
      <div className="flex items-center gap-1.5">
        <span className="w-[46px] shrink-0 tabular-nums text-[var(--tv-text-muted)]">{formatEventTime(ev, tz)}</span>
        <ImportanceBars importance={ev.importance} />
        <span
          className="shrink-0 rounded bg-[var(--tv-elevated)] px-1 text-[10px] font-bold text-[var(--tv-text-muted)]"
          title={countryLabel(ev.country)}
        >
          {ev.currency || ev.country}
        </span>
        <span className="min-w-0 flex-1 truncate font-medium text-[var(--tv-text)]" title={ev.name}>
          {ev.name}
        </span>
      </div>
      {hasValues && (
        <div className="mt-0.5 flex gap-3 pl-[52px] text-[10.5px]">
          <ValueCell label="Gerç." value={ev.actual} ev={ev} tone={actualTone(ev)} />
          <ValueCell label="Bekl." value={ev.forecast} ev={ev} />
          <ValueCell label="Önc." value={ev.revised ?? ev.previous} ev={ev} />
        </div>
      )}
    </div>
  );
});

function SetupHelp({ snap, loaded }: { snap: CalendarSnapshot; loaded: boolean }) {
  if (!loaded) {
    return <div className="p-4 text-center text-xs text-[var(--tv-text-muted)]">Takvim yükleniyor…</div>;
  }
  const steps = snap.setup?.steps?.length ? snap.setup.steps : DEFAULT_STEPS;
  let title = 'Ekonomik takvim kullanılamıyor';
  let body: string | null = snap.reason;
  let showSteps = false;
  switch (snap.status) {
    case 'not-running':
      title = 'Tek seferlik kurulum gerekli';
      body =
        snap.setup?.compiled === true
          ? 'Takvim, MT5 terminalinizdeki MetaQuotes ekonomik takviminden gelir. Servis dosyası MT5’e otomatik kopyalandı ve derlendi; yalnız bir kez başlatmanız gerekiyor:'
          : 'Takvim, MT5 terminalinizdeki MetaQuotes ekonomik takviminden gelir. Servis MT5’e otomatik kopyalanıp derlenir (MT5 bağlıyken birkaç saniye sürer); ardından bir kez başlatmanız gerekiyor:';
      showSteps = true;
      break;
    case 'compile-failed':
      title = 'Takvim servisi derlenemedi';
      body = `${snap.reason ?? ''} MetaEditor’da MQL5\\Services\\TVCalendarExport.mq5 dosyasını açıp Derle (F7) deneyin; sonra aşağıdaki adımları uygulayın.`;
      showSteps = true;
      break;
    case 'terminal-not-connected':
    case 'bridge-unreachable':
      title = 'MT5 bağlı değil';
      body = 'MetaTrader 5 terminali açık ve hesaba bağlı olmalı. Bağlantı gelince takvim kendiliğinden yüklenir.';
      break;
    case 'provider-disabled':
      title = 'Takvim kapalı';
      break;
    default:
      break;
  }
  return (
    <div className="m-2.5 rounded-md border border-[var(--tv-border)] bg-[var(--tv-elevated)]/60 p-3 text-xs" data-calendar-setup={snap.status}>
      <div className="mb-1.5 flex items-center gap-1.5 font-semibold text-[var(--tv-text)]">
        <TriangleAlert className="h-3.5 w-3.5 text-amber-500" />
        {title}
      </div>
      {body && <p className="leading-relaxed text-[var(--tv-text-muted)]">{body}</p>}
      {showSteps && (
        <ol className="mt-2 list-decimal space-y-1 pl-4 leading-relaxed text-[var(--tv-text)]">
          {steps.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ol>
      )}
    </div>
  );
}

function SettingsPopover({ settings, onClose }: { settings: CalendarSettings; onClose: () => void }) {
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [onClose]);
  return (
    <div
      ref={ref}
      role="menu"
      className="absolute top-9 right-1 z-40 w-60 rounded-md border border-[var(--tv-border)] bg-[var(--tv-panel)] p-2.5 text-xs shadow-xl"
    >
      <div className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-[var(--tv-text-muted)]">Grafik</div>
      <label className="flex cursor-pointer items-center gap-2 py-1 text-[var(--tv-text)]">
        <input
          type="checkbox"
          checked={settings.chartMarkers}
          onChange={(e) => updateCalendarSettings({ chartMarkers: e.target.checked })}
          className="accent-[var(--tv-accent)]"
        />
        Grafikte ekonomik olayları göster
      </label>
      <div className="mt-2 mb-1 text-[var(--tv-text-muted)]">Grafikte minimum önem</div>
      <div className="flex overflow-hidden rounded border border-[var(--tv-border)]">
        {(['low', 'moderate', 'high'] as Imp[]).map((imp) => (
          <button
            key={imp}
            type="button"
            disabled={!settings.chartMarkers}
            onClick={() => updateCalendarSettings({ chartMinImportance: imp })}
            className={`flex flex-1 items-center justify-center gap-1 py-1 text-[11px] transition-colors disabled:opacity-40 ${
              settings.chartMinImportance === imp
                ? 'bg-[var(--tv-accent)] text-white'
                : 'text-[var(--tv-text)] hover:bg-[var(--tv-elevated)]'
            }`}
          >
            <span className="h-1.5 w-1.5 rounded-full" style={{ background: CALENDAR_IMPORTANCE_COLORS[imp] }} />
            {CALENDAR_IMPORTANCE_LABELS[imp]}
          </button>
        ))}
      </div>
      <p className="mt-2 leading-snug text-[10.5px] text-[var(--tv-text-muted)]">
        İşaretler zaman ekseninin üstünde; yalnız sembolün para birimleri (endekslerde ülkesi). Üzerine gelince ayrıntı.
      </p>
    </div>
  );
}

export const CalendarPanel = memo(function CalendarPanel({ timezone, selectedSymbol, onClose }: CalendarPanelProps) {
  const snap = useCalendarSnapshot();
  const settings = useCalendarSettings();
  const nowMs = useNowMs();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const loaded = isCalendarLoaded();
  const scope = useMemo(() => symbolCalendarScope(selectedSymbol), [selectedSymbol]);

  // Dakika çözünürlüğünde süz (saniyelik saat yalnız geri sayımı günceller).
  const minuteBucket = Math.floor(nowMs / 60_000);
  const filtered = useMemo(
    () => filterPanelEvents(snap.events, { settings, scope, nowMs: minuteBucket * 60_000, tz: timezone }),
    [snap.events, settings, scope, minuteBucket, timezone]
  );
  const groups = useMemo(() => groupByDay(filtered, timezone), [filtered, timezone]);
  // Sıradaki olay: aralık filtresinden bağımsız (önem/para birimi/sembol filtresine uyar).
  const upcomingPool = useMemo(
    () =>
      filterPanelEvents(snap.events, {
        settings: { ...settings, panelRange: 'week' },
        scope,
        nowMs: minuteBucket * 60_000,
        tz: timezone,
      }).concat(
        // hafta sonu/hafta sınırında bir sonraki haftanın ilk olayı da aday olsun
        filterPanelEvents(snap.events, {
          settings: { ...settings, panelRange: 'week' },
          scope,
          nowMs: minuteBucket * 60_000 + 7 * 86_400_000,
          tz: timezone,
        })
      ),
    [snap.events, settings, scope, minuteBucket, timezone]
  );
  const next = useMemo(() => nextUpcoming(upcomingPool, nowMs), [upcomingPool, nowMs]);
  const nextIds = useMemo(() => new Set(next.map((e) => e.id)), [next]);
  const todayKey = dayKeyOf(nowMs, timezone);

  // Açılışta sıradaki olaya kaydır (bir kez, aralık değişince yeniden).
  const listRef = useRef<HTMLDivElement | null>(null);
  const scrolledFor = useRef<string>('');
  useEffect(() => {
    const key = `${settings.panelRange}|${filtered.length > 0}`;
    if (scrolledFor.current === key || !listRef.current || next.length === 0) return;
    const el = listRef.current.querySelector<HTMLElement>(`[data-calendar-event="${next[0].id}"]`);
    if (!el) return;
    scrolledFor.current = key;
    listRef.current.scrollTop = Math.max(0, el.offsetTop - 56);
  }, [settings.panelRange, filtered.length, next]);

  const toggleImportance = (imp: Imp) => {
    const set = new Set(settings.panelImportances);
    if (set.has(imp)) set.delete(imp);
    else set.add(imp);
    updateCalendarSettings({ panelImportances: Array.from(set) as Imp[] });
  };
  const toggleCurrency = (cur: string) => {
    const set = new Set(settings.panelCurrencies);
    if (set.has(cur)) set.delete(cur);
    else set.add(cur);
    updateCalendarSettings({ panelCurrencies: Array.from(set) });
  };
  const scopeLabel = scope.currencies.length ? scope.currencies.join('/') : scope.countries.join('/');

  return (
    <div className="flex h-full min-h-0 flex-col bg-[var(--tv-panel)]" data-calendar-panel="true">
      {/* Başlık */}
      <div className="relative flex h-10 shrink-0 items-center justify-between gap-1 border-b border-[var(--tv-border)] px-2.5">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--tv-text)]">
          <CalendarDays className="h-3.5 w-3.5 text-[var(--tv-accent)]" />
          Ekonomik takvim
          <span className="font-normal text-[10px] text-[var(--tv-text-muted)]">MT5</span>
        </div>
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            title="Takvim ayarları"
            aria-haspopup="menu"
            aria-expanded={settingsOpen}
            onClick={() => setSettingsOpen((v) => !v)}
            className={`rounded p-1 transition-colors ${
              settingsOpen
                ? 'bg-[var(--tv-elevated)] text-[var(--tv-accent)]'
                : 'text-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)]'
            }`}
          >
            <Settings className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="İzleme listesine dön"
            onClick={onClose}
            className="rounded p-1 text-[var(--tv-text-muted)] transition-colors hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
        {settingsOpen && <SettingsPopover settings={settings} onClose={() => setSettingsOpen(false)} />}
      </div>

      {!snap.available ? (
        <SetupHelp snap={snap} loaded={loaded} />
      ) : (
        <>
          {/* Sıradaki olay + geri sayım */}
          {next.length > 0 && (
            <div className="flex shrink-0 items-center gap-2 border-b border-[var(--tv-border)] bg-[var(--tv-elevated)]/50 px-2.5 py-1.5 text-[11px]">
              <Clock className="h-3.5 w-3.5 shrink-0 text-[var(--tv-accent)]" />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[var(--tv-text)]" title={next.map((e) => e.name).join(' · ')}>
                  <span className="font-semibold">{next[0].currency}</span> {next[0].name}
                  {next.length > 1 && <span className="text-[var(--tv-text-muted)]"> +{next.length - 1}</span>}
                </div>
                <div className="text-[10px] text-[var(--tv-text-muted)]">
                  Sıradaki · {formatEventTime(next[0], timezone)}
                  {dayKeyOf(next[0].time * 1000, timezone) !== todayKey ? ' (başka gün)' : ''}
                </div>
              </div>
              <span className="shrink-0 font-semibold tabular-nums text-[var(--tv-accent)]" data-calendar-countdown="true">
                {formatCountdown(next[0].time * 1000 - nowMs)}
              </span>
            </div>
          )}
          {snap.stale && (
            <div className="flex shrink-0 items-start gap-1.5 border-b border-[var(--tv-border)] bg-amber-500/10 px-2.5 py-1.5 text-[10.5px] text-amber-600 dark:text-amber-400">
              <TriangleAlert className="mt-px h-3 w-3 shrink-0" />
              <span>{snap.reason ?? 'Takvim güncel değil.'}</span>
            </div>
          )}

          {/* Aralık sekmeleri */}
          <div className="flex shrink-0 items-center gap-1 border-b border-[var(--tv-border)] px-2.5 py-1.5">
            {RANGE_TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => updateCalendarSettings({ panelRange: t.id })}
                className={`rounded px-2 py-0.5 text-[11px] font-medium transition-colors ${
                  settings.panelRange === t.id
                    ? 'bg-[var(--tv-accent)]/15 text-[var(--tv-accent)]'
                    : 'text-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)]'
                }`}
              >
                {t.label}
              </button>
            ))}
            <span className="flex-1" />
            <button
              type="button"
              onClick={() => updateCalendarSettings({ panelSymbolOnly: !settings.panelSymbolOnly })}
              aria-pressed={settings.panelSymbolOnly}
              title={`Yalnız ${selectedSymbol} (${scopeLabel}) olayları`}
              className={`rounded px-1.5 py-0.5 text-[10px] font-semibold transition-colors ${
                settings.panelSymbolOnly
                  ? 'bg-[var(--tv-accent)]/15 text-[var(--tv-accent)]'
                  : 'border border-[var(--tv-border)] text-[var(--tv-text-muted)] hover:text-[var(--tv-text)]'
              }`}
            >
              {selectedSymbol}
            </button>
          </div>

          {/* Önem + para birimi filtreleri */}
          <div className="shrink-0 space-y-1.5 border-b border-[var(--tv-border)] px-2.5 py-1.5">
            <div className="flex items-center gap-1">
              {IMPORTANCE_ORDER.map((imp) => {
                const on = settings.panelImportances.includes(imp);
                return (
                  <button
                    key={imp}
                    type="button"
                    aria-pressed={on}
                    onClick={() => toggleImportance(imp)}
                    className={`flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10.5px] transition-colors ${
                      on
                        ? 'border-[var(--tv-border)] bg-[var(--tv-elevated)] text-[var(--tv-text)]'
                        : 'border-transparent text-[var(--tv-text-muted)] opacity-60 hover:opacity-100'
                    }`}
                  >
                    <ImportanceBars importance={imp} />
                    {CALENDAR_IMPORTANCE_LABELS[imp]}
                  </button>
                );
              })}
            </div>
            <div className="flex flex-wrap gap-1">
              {CALENDAR_CURRENCIES.map((cur) => {
                const on = settings.panelCurrencies.length === 0 || settings.panelCurrencies.includes(cur);
                const explicit = settings.panelCurrencies.includes(cur);
                return (
                  <button
                    key={cur}
                    type="button"
                    aria-pressed={explicit}
                    onClick={() => toggleCurrency(cur)}
                    title={settings.panelCurrencies.length === 0 ? 'Tümü gösteriliyor; tıklayınca yalnız seçilenler' : undefined}
                    className={`rounded px-1.5 py-px text-[10px] font-bold tabular-nums transition-colors ${
                      explicit
                        ? 'bg-[var(--tv-accent)] text-white'
                        : on
                          ? 'bg-[var(--tv-elevated)] text-[var(--tv-text)] hover:bg-[var(--tv-border)]'
                          : 'text-[var(--tv-text-muted)] opacity-50 hover:opacity-100'
                    }`}
                  >
                    {cur}
                  </button>
                );
              })}
              {settings.panelCurrencies.length > 0 && (
                <button
                  type="button"
                  onClick={() => updateCalendarSettings({ panelCurrencies: [] })}
                  className="rounded px-1.5 py-px text-[10px] text-[var(--tv-accent)] hover:underline"
                >
                  Tümü
                </button>
              )}
            </div>
          </div>

          {/* Liste */}
          <div ref={listRef} className="relative min-h-0 flex-1 overflow-y-auto">
            {groups.length === 0 ? (
              <div className="p-4 text-center text-xs text-[var(--tv-text-muted)]">Bu aralıkta filtreye uyan olay yok.</div>
            ) : (
              groups.map((g) => (
                <div key={g.day}>
                  <div className="sticky top-0 z-10 border-b border-[var(--tv-border)] bg-[var(--tv-panel)] px-2.5 py-1 text-[10.5px] font-semibold text-[var(--tv-text-muted)]">
                    {formatDayHeader(g.day, todayKey)}
                  </div>
                  {g.events.map((ev) => (
                    <EventRow
                      key={ev.id}
                      ev={ev}
                      tz={timezone}
                      past={isEventPast(ev, nowMs, timezone)}
                      isNext={nextIds.has(ev.id)}
                    />
                  ))}
                </div>
              ))
            )}
          </div>
          <div className="shrink-0 border-t border-[var(--tv-border)] px-2.5 py-1 text-[9.5px] text-[var(--tv-text-muted)]">
            Kaynak: MetaQuotes ekonomik takvimi (MT5 terminaliniz)
          </div>
        </>
      )}
    </div>
  );
});
