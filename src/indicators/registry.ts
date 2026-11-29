// [IND | registry] Central indicator registry. One entry per built-in indicator.
// Consumers: IndicatorsMenu (add/remove), Object Tree (list / hide / remove / settings),
// saved layouts (enabled + hidden snapshot). Owner of new entries: indicators agent (D).
// Settings stores stay per-indicator (localStorage); this file only adapts them.

// [W1-D | registry] Yeni göstergelerin genel store'ları (indicatorStore.ts kalıbı).
import type { IndicatorStore } from './indicatorStore.ts';
import { sessionBoxesStore } from './sessionBoxesSettings.ts';
import { ipdaStore } from './ipdaSettings.ts';
// Optional local extensions (git-ignored src/private); empty when absent.
import { ext } from '../extensions/index.tsx';

/** Built-in ids plus any id contributed by a local extension. */
export type IndicatorId = 'sessions' | 'ipda' | (string & {});

export interface IndicatorDescriptor {
  id: IndicatorId;
  name: string;
  description: string;
  /** Added to the chart (shown in legend / Object Tree). */
  isEnabled(): boolean;
  setEnabled(enabled: boolean): void;
  /** Eye toggle (added but not drawn). */
  isHidden(): boolean;
  setHidden(hidden: boolean): void;
  subscribe(listener: () => void): () => void;
}

/** Ask the chart pane(s) to open an indicator's settings dialog. */
export const OPEN_INDICATOR_SETTINGS_EVENT = 'tv:open-indicator-settings';
export interface OpenIndicatorSettingsDetail {
  id: IndicatorId;
  /** Pane that should open the dialog; undefined = active pane. */
  paneId?: string;
}
export function requestOpenIndicatorSettings(detail: OpenIndicatorSettingsDetail): void {
  window.dispatchEvent(new CustomEvent<OpenIndicatorSettingsDetail>(OPEN_INDICATOR_SETTINGS_EVENT, { detail }));
}

// [W1-D | registry] Genel store → descriptor adaptörü (API değişmedi; yalnız yeni girdiler).
export function fromStore(
  id: IndicatorId,
  name: string,
  description: string,
  store: IndicatorStore<{ enabled: boolean; hidden: boolean }>
): IndicatorDescriptor {
  return {
    id,
    name,
    description,
    isEnabled: () => store.get().enabled,
    setEnabled: (enabled) => store.update(enabled ? { enabled: true, hidden: false } : { enabled: false }),
    isHidden: () => store.get().hidden,
    setHidden: (hidden) => store.update({ hidden }),
    subscribe: (l) => store.subscribe(l),
  };
}

const sessions = fromStore(
  'sessions',
  'Session Boxes',
  'Seans kutuları + STDV · NYMO 00:00 · Daily / Weekly Genesis',
  sessionBoxesStore as unknown as IndicatorStore<{ enabled: boolean; hidden: boolean }>
);
const ipda = fromStore(
  'ipda',
  'Δ IPDA',
  'IPDA 20 / 40 / 60 günlük veri aralıkları · premium / discount',
  ipdaStore as unknown as IndicatorStore<{ enabled: boolean; hidden: boolean }>
);
/** Ordered list shown in menus. */
export const INDICATOR_REGISTRY: IndicatorDescriptor[] = [
  ...(ext.indicatorsFirst ?? []),
  sessions,
  ipda,
  ...(ext.indicatorsLast ?? []),
];

// [W1-D | registry] Registry genelinde tek abonelik (menüler / Object Tree için kolaylık; geriye uyumlu ek).
export function subscribeAllIndicators(listener: () => void): () => void {
  const offs = INDICATOR_REGISTRY.map((d) => d.subscribe(listener));
  return () => offs.forEach((off) => off());
}

export function getIndicator(id: IndicatorId): IndicatorDescriptor | undefined {
  return INDICATOR_REGISTRY.find((d) => d.id === id);
}
