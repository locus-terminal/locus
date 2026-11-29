// Optional local extensions.
//
// Locus can load personal, unpublished add-ons (custom indicators, symbol badges, watchlist filters)
// from `src/private/plugin.tsx`. That folder is git-ignored: if it is missing the app simply runs
// without extensions. The host only talks to the small interfaces below.

import type { ComponentType } from 'react';
import type { IChartApiBase, ISeriesApi, ISeriesPrimitive, SeriesType, Time } from 'lightweight-charts';
import type { IndicatorDescriptor } from '../indicators/registry.ts';
import type { IndicatorContext } from '../components/chart/indicators/common.ts';
import type { SymbolId, ThemeMode, Timeframe } from '../types/market.ts';

export interface ChartLayerContext {
  symbol: SymbolId;
  timeframe: Timeframe;
  theme: ThemeMode;
  darkBackground?: boolean;
}

/** A per-pane layer drawn on the main candle series (above session highlight, below drawings). */
export interface ChartLayer {
  readonly primitive: ISeriesPrimitive<Time>;
  attach(series: ISeriesApi<SeriesType, Time>): void;
  detach(): void;
  setContext(ctx: ChartLayerContext): void;
  dispose(): void;
}

export interface ChartLayerPlugin {
  /** Indicator id used by the settings event (see indicators/registry.ts). */
  id: string;
  create(ctx: ChartLayerContext): ChartLayer;
  Legend: ComponentType<{ controller: ChartLayer; onOpenSettings: () => void }>;
  SettingsDialog: ComponentType<{ open: boolean; onClose: () => void }>;
}

/** A per-pane indicator managed together with the built-in ones (Session Boxes, IPDA). */
export interface PaneIndicatorController {
  readonly primitive: ISeriesPrimitive<Time>;
  attach(chart: IChartApiBase<Time>, series: ISeriesApi<SeriesType, Time>): void;
  detach(): void;
  setContext(ctx: IndicatorContext): void;
}

export interface PaneIndicatorPlugin {
  id: string;
  create(ctx: IndicatorContext): PaneIndicatorController;
  Legend: ComponentType<{ controller: PaneIndicatorController; onOpen: () => void }>;
  SettingsDialog: ComponentType<{ open: boolean; onClose: () => void }>;
}

export interface SymbolBadgeProps {
  symbol: SymbolId;
  variant?: 'full' | 'compact' | 'auto';
  size?: 'sm' | 'md';
  className?: string;
}

/** Optional watchlist filter with a header toggle. */
export interface WatchlistFilter {
  /** Show the header toggle. */
  visible: boolean;
  active: boolean;
  toggle(): void;
  allowed: ReadonlySet<SymbolId>;
  label: string;
  title: string;
  emptyText: string;
}

export interface LocusExtension {
  /** Indicators listed before / after the built-in ones in menus. */
  indicatorsFirst?: IndicatorDescriptor[];
  indicatorsLast?: IndicatorDescriptor[];
  chartLayers?: ChartLayerPlugin[];
  paneIndicators?: PaneIndicatorPlugin[];
  SymbolBadge?: ComponentType<SymbolBadgeProps>;
  useWatchlistFilter?: () => WatchlistFilter;
  /** Extra per-layout localStorage keys. */
  layoutKeys?: string[];
  /** Values written for these keys when a new, empty layout is created. */
  emptyLayoutDefaults?: Record<string, string>;
  /** Extra default tags in the backtest journal. */
  backtestTags?: string[];
}

const modules = import.meta.glob<{ default: LocusExtension }>('../private/plugin.tsx', { eager: true });

export const ext: LocusExtension = Object.values(modules)[0]?.default ?? {};

/** Renders the extension's symbol badge, or nothing. */
export function ExtSymbolBadge(props: SymbolBadgeProps) {
  const Badge = ext.SymbolBadge;
  return Badge ? <Badge {...props} /> : null;
}

const noFilter: WatchlistFilter = {
  visible: false,
  active: false,
  toggle: () => {},
  allowed: new Set<SymbolId>(),
  label: '',
  title: '',
  emptyText: '',
};
const useNoFilter = () => noFilter;

/** Stable hook reference (chosen once at load time, so hook order never changes). */
export const useWatchlistFilter: () => WatchlistFilter = ext.useWatchlistFilter ?? useNoFilter;
