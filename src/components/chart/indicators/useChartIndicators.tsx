// [W1-D | FullChartView bağlantısı] Bölme (pane) başına yeni göstergelerin tek giriş noktası.
// FullChartView'e dokunuşu minimumda tutmak için: denetleyiciler (Session Boxes, IPDA, Seasonal), legend
// satırları, ayar diyalogları ve `OPEN_INDICATOR_SETTINGS_EVENT` dinleyicisi burada.
//
// FullChartView'de kullanım:
//   const chartIndicators = useChartIndicators({ symbol, timeframe, theme, darkBackground, paneId, isActive,
//                                                onOpenLayerSettings });
//   mount efekti: chartIndicators.host.attach(chart, series)   ·   temizlik: chartIndicators.host.detach()
//   JSX: {chartIndicators.legends} (grafik katmanı legend'lerinin altında) · {chartIndicators.dialogs}

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { IChartApiBase, ISeriesApi, SeriesType, Time } from 'lightweight-charts';
import type { SymbolId, ThemeMode, Timeframe } from '../../../types/market.ts';
import {
  OPEN_INDICATOR_SETTINGS_EVENT,
  type IndicatorId,
  type OpenIndicatorSettingsDetail,
} from '../../../indicators/registry.ts';
import { sessionBoxesStore } from '../../../indicators/sessionBoxesSettings.ts';
import { ipdaStore } from '../../../indicators/ipdaSettings.ts';
import type { IndicatorContext } from './common.ts';
import { SessionBoxesController } from './sessionBoxesOverlay.ts';
import { IpdaController } from './ipdaOverlay.ts';
import { IndicatorLegendRow } from './IndicatorLegendRow.tsx';
import { SessionBoxesSettingsDialog } from './SessionBoxesSettingsDialog.tsx';
import { IpdaSettingsDialog } from './IpdaSettingsDialog.tsx';
// [PINE] Kullanıcı scriptleri (global) bu bölmede de çalışır.
import { PineHost } from '../../../pine/pineHost.ts';
import { PineLegends } from '../../../pine/PineLegends.tsx';
// Optional local extensions (git-ignored src/private).
import { ext, type PaneIndicatorController, type PaneIndicatorPlugin } from '../../../extensions/index.tsx';

/** Ana bölmenin altındaki ek bölmelerin (ör. Seasonal) toplam yüksekliği + 1px ayırıcılar; yoksa 0. */
export function subPanesHeight(chart: { panes(): unknown[]; paneSize(i?: number): { height: number } } | null): number {
  if (!chart) return 0;
  let h = 0;
  try {
    const n = chart.panes().length;
    for (let i = 1; i < n; i++) h += chart.paneSize(i).height + 1;
  } catch {
    return 0;
  }
  return h;
}

export class ChartIndicatorsHost {
  readonly sessions: SessionBoxesController;
  readonly ipda: IpdaController;
  readonly pine: PineHost;
  /** Extension indicators (empty without src/private). */
  readonly extra: ReadonlyArray<{ plugin: PaneIndicatorPlugin; controller: PaneIndicatorController }>;
  private _series: ISeriesApi<SeriesType, Time> | null = null;

  constructor(ctx: IndicatorContext) {
    this.sessions = new SessionBoxesController(ctx);
    this.ipda = new IpdaController(ctx);
    this.pine = new PineHost(ctx.symbol, ctx.timeframe);
    this.extra = (ext.paneIndicators ?? []).map((plugin) => ({ plugin, controller: plugin.create(ctx) }));
  }

  private get _all() {
    return [this.ipda, this.sessions, ...this.extra.map((e) => e.controller)];
  }

  /**
   * Ana seri hazır olduğunda (mount efekti). Primitive sırası: IPDA (en arkada) → Session Boxes → Seasonal overlay.
   * Grafik katmanı primitive'lerinden sonra, çizim primitive'lerinden önce çağrılmalı (çizimler üstte kalsın).
   */
  attach(chart: IChartApiBase<Time>, series: ISeriesApi<SeriesType, Time>): void {
    this.detach();
    this._series = series;
    for (const c of this._all) {
      series.attachPrimitive(c.primitive);
      c.attach(chart, series);
    }
    this.pine.attach(chart, series);
  }

  /** Grafik kaldırılmadan ÖNCE çağrılır (alt pane serisi de kaldırılır). */
  detach(): void {
    const series = this._series;
    this._series = null;
    this.pine.detach();
    for (const c of this._all) {
      c.detach();
      if (series) {
        try {
          series.detachPrimitive(c.primitive);
        } catch {
          /* seri kaldırılmış olabilir */
        }
      }
    }
  }

  setContext(ctx: IndicatorContext): void {
    for (const c of this._all) c.setContext(ctx);
    this.pine.setContext(ctx.symbol, ctx.timeframe);
  }
}

const muted = 'opacity-60';

function SessionsLegend({ c, onOpen }: { c: SessionBoxesController; onOpen: () => void }) {
  const s = useSyncExternalStore(c.subscribe, c.getSnapshot, c.getSnapshot);
  if (!s.enabled) return null;
  return (
    <IndicatorLegendRow
      id="sessions"
      name="Session Boxes"
      hidden={s.hidden}
      title="Session Boxes · seans kutuları + STDV, NYMO 00:00, Daily / Weekly Genesis (NY saati)"
      value={
        s.mode === 'none' ? (
          <span className={muted}>Yalnız gün içi / günlük grafikte</span>
        ) : s.mode === 'weeklyGenesis' ? (
          <span className={muted}>Günlükte yalnız Weekly Genesis</span>
        ) : null
      }
      onToggleHidden={() => sessionBoxesStore.update({ hidden: !s.hidden })}
      onOpenSettings={onOpen}
      onRemove={() => sessionBoxesStore.update({ enabled: false })}
    />
  );
}

function IpdaLegend({ c, onOpen }: { c: IpdaController; onOpen: () => void }) {
  const s = useSyncExternalStore(c.subscribe, c.getSnapshot, c.getSnapshot);
  if (!s.enabled) return null;
  return (
    <IndicatorLegendRow
      id="ipda"
      name="Δ IPDA"
      params={s.timeframe === 'W' ? '1W' : '1D'}
      hidden={s.hidden}
      title="Δ IPDA · 20 / 40 / 60 işlem günü veri aralıkları (premium / discount)"
      value={
        s.loading ? (
          <span className={muted}>yükleniyor…</span>
        ) : s.error ? (
          <span className={muted}>N/A</span>
        ) : s.eq20 !== null ? (
          <span>
            <span className={muted}>EQ20 </span>
            {s.eq20.toFixed(s.decimals)}
          </span>
        ) : null
      }
      onToggleHidden={() => ipdaStore.update({ hidden: !s.hidden })}
      onOpenSettings={onOpen}
      onRemove={() => ipdaStore.update({ enabled: false })}
    />
  );
}

export interface UseChartIndicatorsOptions {
  symbol: SymbolId;
  timeframe: Timeframe;
  theme: ThemeMode;
  darkBackground: boolean;
  paneId: string;
  isActive: boolean;
  /** Chart-layer (extension) dialogs live in FullChartView; returns true when it handled the id. */
  onOpenLayerSettings: (id: string) => boolean;
}

export function useChartIndicators(opts: UseChartIndicatorsOptions): {
  host: ChartIndicatorsHost;
  legends: ReactNode;
  dialogs: ReactNode;
} {
  const { symbol, timeframe, theme, darkBackground } = opts;
  const [host] = useState(() => new ChartIndicatorsHost({ symbol, timeframe, theme, darkBackground }));
  const [openId, setOpenId] = useState<IndicatorId | null>(null);

  useEffect(() => {
    host.setContext({ symbol, timeframe, theme, darkBackground });
  }, [host, symbol, timeframe, theme, darkBackground]);

  const optsRef = useRef(opts);
  optsRef.current = opts;
  useEffect(() => {
    const onEvent = (e: Event) => {
      const detail = (e as CustomEvent<OpenIndicatorSettingsDetail>).detail;
      if (!detail) return;
      const o = optsRef.current;
      const mine = detail.paneId !== undefined ? detail.paneId === o.paneId : o.isActive;
      if (!mine) return;
      if (!o.onOpenLayerSettings(detail.id)) setOpenId(detail.id);
    };
    window.addEventListener(OPEN_INDICATOR_SETTINGS_EVENT, onEvent);
    return () => window.removeEventListener(OPEN_INDICATOR_SETTINGS_EVENT, onEvent);
  }, []);

  const close = () => setOpenId(null);
  const legends = (
    <>
      <SessionsLegend c={host.sessions} onOpen={() => setOpenId('sessions')} />
      <IpdaLegend c={host.ipda} onOpen={() => setOpenId('ipda')} />
      {host.extra.map(({ plugin, controller }) => (
        <plugin.Legend key={plugin.id} controller={controller} onOpen={() => setOpenId(plugin.id)} />
      ))}
      <PineLegends />
    </>
  );
  const dialogs = (
    <>
      <SessionBoxesSettingsDialog open={openId === 'sessions'} onClose={close} />
      <IpdaSettingsDialog open={openId === 'ipda'} onClose={close} />
      {host.extra.map(({ plugin }) => (
        <plugin.SettingsDialog key={plugin.id} open={openId === plugin.id} onClose={close} />
      ))}
    </>
  );
  return { host, legends, dialogs };
}
