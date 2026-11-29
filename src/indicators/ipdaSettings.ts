// [W1-D | IPDA] "Δ IPDA" ayarları — kullanıcının TradingView ayar paneli (w1/ipda_settings.png) ile aynı
// girdiler: Timeframe, IPDA20/40/60, IPDA EQ, Yazılar (aç/kapa + boyut + üst/alt), Etiket, Çizgiler,
// Çizgi kalınlığı, Premium, Discount, Coloring (Box / Yok). localStorage `tv_ipda_v1`.

import { createIndicatorStore, nBool, nColor, nEnum, nInt } from './indicatorStore.ts';

export type IpdaTimeframe = 'D' | 'W';
export type IpdaTextSize = 'tiny' | 'small' | 'normal' | 'large';
export type IpdaTextPosition = 'top' | 'bottom';
export type IpdaColoring = 'box' | 'none';

export interface IpdaSettings {
  enabled: boolean;
  hidden: boolean;
  timeframe: IpdaTimeframe;
  show20: boolean;
  show40: boolean;
  show60: boolean;
  showEq: boolean;
  showTexts: boolean;
  textSize: IpdaTextSize;
  textPosition: IpdaTextPosition;
  labelColor: string;
  lineColor: string;
  lineWidth: number; // 1..4
  premiumColor: string;
  discountColor: string;
  coloring: IpdaColoring;
}

export const DEFAULT_IPDA_SETTINGS: IpdaSettings = {
  enabled: false,
  hidden: false,
  timeframe: 'D',
  show20: true,
  show40: true,
  show60: true,
  showEq: false,
  showTexts: true,
  textSize: 'small',
  textPosition: 'top',
  labelColor: 'rgba(120, 123, 134, 0.7)',
  lineColor: 'rgba(120, 123, 134, 0.25)',
  lineWidth: 1,
  // Hedef görseldeki açık yeşil / açık kırmızı dolgular.
  premiumColor: 'rgba(0, 230, 118, 0.12)',
  discountColor: 'rgba(242, 54, 69, 0.1)',
  coloring: 'box',
};

export function normalizeIpdaSettings(raw: Partial<IpdaSettings>, d: IpdaSettings = DEFAULT_IPDA_SETTINGS): IpdaSettings {
  return {
    enabled: nBool(raw.enabled, d.enabled),
    hidden: nBool(raw.hidden, d.hidden),
    timeframe: nEnum(raw.timeframe, ['D', 'W'] as const, d.timeframe),
    show20: nBool(raw.show20, d.show20),
    show40: nBool(raw.show40, d.show40),
    show60: nBool(raw.show60, d.show60),
    showEq: nBool(raw.showEq, d.showEq),
    showTexts: nBool(raw.showTexts, d.showTexts),
    textSize: nEnum(raw.textSize, ['tiny', 'small', 'normal', 'large'] as const, d.textSize),
    textPosition: nEnum(raw.textPosition, ['top', 'bottom'] as const, d.textPosition),
    labelColor: nColor(raw.labelColor, d.labelColor),
    lineColor: nColor(raw.lineColor, d.lineColor),
    lineWidth: nInt(raw.lineWidth, 1, 4, d.lineWidth),
    premiumColor: nColor(raw.premiumColor, d.premiumColor),
    discountColor: nColor(raw.discountColor, d.discountColor),
    coloring: nEnum(raw.coloring, ['box', 'none'] as const, d.coloring),
  };
}

export const ipdaStore = createIndicatorStore<IpdaSettings>('tv_ipda_v1', DEFAULT_IPDA_SETTINGS, normalizeIpdaSettings);
