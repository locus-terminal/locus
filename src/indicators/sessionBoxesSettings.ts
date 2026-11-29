// [W1-D | Session Boxes] Kullanıcının Pine v6 "Session Boxes + RTH Gap & NWOG/NDOG & VWAP & Genesis [Clean]"
// göstergesinin girdileri — kullanıcı isteğiyle RTH, VWAP, NDOG ve NWOG çıkarıldı; kalan tüm girdiler ve
// varsayılanlar birebir (renkler Pine `color.new(c, transp)` → rgba). localStorage `tv_session_boxes_v1`.

import {
  createIndicatorStore,
  nBool,
  nColor,
  nInt,
  nStyle,
  pineColor,
  type IndicatorLineStyle,
} from './indicatorStore.ts';
import { parseSessionSpec } from './tradingCalendar.ts';

// Pine RENK PALETİ
const c_blue = '#5B8DEF';
const c_red = '#E06C75';
const c_orange = '#F2994A';
const c_gray = '#8A94A6';
const c_olive = '#C9B458';
const c_purple = '#A78BFA';
const c_teal = '#4DB6AC';
const c_gold = '#F2B84B';
const c_violet = '#C084FC';
const c_pink = '#FF7AB6';
const pine_maroon = '#880E4F'; // Pine v6 color.maroon

export interface SessionBoxDef {
  enabled: boolean;
  /** Pine input.session "HHMM-HHMM" (NY saati). */
  time: string;
  bgColor: string;
  stdvEnabled: boolean;
  stdvColor: string;
  stdvWidth: number; // 1..5
  stdvStyle: IndicatorLineStyle;
}

export interface GenesisDef {
  enabled: boolean;
  count: number; // 1..50
  highColor: string;
  lowColor: string;
  midColor: string;
  q25Color: string;
  q75Color: string;
  width: number; // 1..5
  style: IndicatorLineStyle;
}

export interface SessionBoxesSettings {
  enabled: boolean;
  hidden: boolean;
  // HIZLI KONTROL (MASTER ŞALTERLER)
  masterNymo: boolean;
  masterDailyGenesis: boolean;
  masterWeeklyGenesis: boolean;
  masterSessions: boolean;
  masterStdvs: boolean;
  // GENEL AYARLAR
  sessionCount: number; // 1..50
  // 00:00 AYARLARI
  midCount: number; // 1..500
  showMidVLine: boolean;
  midVColor: string;
  midVStyle: IndicatorLineStyle;
  midVWidth: number;
  showMidHLine: boolean;
  midHColor: string;
  midHStyle: IndicatorLineStyle;
  midHWidth: number;
  daily: GenesisDef;
  weekly: GenesisDef;
  sessions: SessionBoxDef[]; // 7
}

const sess = (enabled: boolean, time: string, base: string, stdvEnabled: boolean): SessionBoxDef => ({
  enabled,
  time,
  bgColor: pineColor(base, 90),
  stdvEnabled,
  stdvColor: pineColor(base, 50),
  stdvWidth: 1,
  stdvStyle: 'dashed',
});

export const DEFAULT_SESSION_BOXES_SETTINGS: SessionBoxesSettings = {
  enabled: false,
  hidden: false,
  masterNymo: true,
  masterDailyGenesis: true,
  masterWeeklyGenesis: true,
  masterSessions: true,
  masterStdvs: true,
  sessionCount: 1,
  midCount: 50,
  showMidVLine: true,
  midVColor: pineColor(c_gray, 50),
  midVStyle: 'solid',
  midVWidth: 2,
  showMidHLine: true,
  midHColor: pineColor(pine_maroon, 0),
  midHStyle: 'dotted',
  midHWidth: 1,
  daily: {
    enabled: true,
    count: 1,
    highColor: pineColor(c_gray, 15),
    lowColor: pineColor(c_gray, 15),
    midColor: pineColor(c_gold, 10),
    q25Color: pineColor(c_blue, 45),
    q75Color: pineColor(c_blue, 45),
    width: 1,
    style: 'dashed',
  },
  weekly: {
    enabled: true,
    count: 1,
    highColor: pineColor(c_violet, 15),
    lowColor: pineColor(c_violet, 15),
    midColor: pineColor(c_pink, 10),
    q25Color: pineColor(c_violet, 50),
    q75Color: pineColor(c_violet, 50),
    width: 1,
    style: 'solid',
  },
  sessions: [
    sess(true, '2000-0000', c_blue, true),
    sess(true, '0200-0500', c_red, true),
    sess(true, '0500-0700', c_orange, true),
    sess(true, '0700-0900', c_gray, true),
    sess(true, '1200-1300', c_olive, false),
    sess(false, '0000-0000', c_purple, false),
    sess(false, '0000-0000', c_teal, false),
  ],
};

function normGenesis(v: Partial<GenesisDef> | undefined, d: GenesisDef): GenesisDef {
  const g = v && typeof v === 'object' ? v : {};
  return {
    enabled: nBool(g.enabled, d.enabled),
    count: nInt(g.count, 1, 50, d.count),
    highColor: nColor(g.highColor, d.highColor),
    lowColor: nColor(g.lowColor, d.lowColor),
    midColor: nColor(g.midColor, d.midColor),
    q25Color: nColor(g.q25Color, d.q25Color),
    q75Color: nColor(g.q75Color, d.q75Color),
    width: nInt(g.width, 1, 5, d.width),
    style: nStyle(g.style, d.style),
  };
}

function normSession(v: Partial<SessionBoxDef> | undefined, d: SessionBoxDef): SessionBoxDef {
  const s = v && typeof v === 'object' ? v : {};
  const time = typeof s.time === 'string' && parseSessionSpec(s.time) ? s.time.trim() : d.time;
  return {
    enabled: nBool(s.enabled, d.enabled),
    time,
    bgColor: nColor(s.bgColor, d.bgColor),
    stdvEnabled: nBool(s.stdvEnabled, d.stdvEnabled),
    stdvColor: nColor(s.stdvColor, d.stdvColor),
    stdvWidth: nInt(s.stdvWidth, 1, 5, d.stdvWidth),
    stdvStyle: nStyle(s.stdvStyle, d.stdvStyle),
  };
}

export function normalizeSessionBoxesSettings(
  raw: Partial<SessionBoxesSettings>,
  d: SessionBoxesSettings = DEFAULT_SESSION_BOXES_SETTINGS
): SessionBoxesSettings {
  const sessions = Array.isArray(raw.sessions) ? raw.sessions : [];
  return {
    enabled: nBool(raw.enabled, d.enabled),
    hidden: nBool(raw.hidden, d.hidden),
    masterNymo: nBool(raw.masterNymo, d.masterNymo),
    masterDailyGenesis: nBool(raw.masterDailyGenesis, d.masterDailyGenesis),
    masterWeeklyGenesis: nBool(raw.masterWeeklyGenesis, d.masterWeeklyGenesis),
    masterSessions: nBool(raw.masterSessions, d.masterSessions),
    masterStdvs: nBool(raw.masterStdvs, d.masterStdvs),
    sessionCount: nInt(raw.sessionCount, 1, 50, d.sessionCount),
    midCount: nInt(raw.midCount, 1, 500, d.midCount),
    showMidVLine: nBool(raw.showMidVLine, d.showMidVLine),
    midVColor: nColor(raw.midVColor, d.midVColor),
    midVStyle: nStyle(raw.midVStyle, d.midVStyle),
    midVWidth: nInt(raw.midVWidth, 1, 5, d.midVWidth),
    showMidHLine: nBool(raw.showMidHLine, d.showMidHLine),
    midHColor: nColor(raw.midHColor, d.midHColor),
    midHStyle: nStyle(raw.midHStyle, d.midHStyle),
    midHWidth: nInt(raw.midHWidth, 1, 5, d.midHWidth),
    daily: normGenesis(raw.daily, d.daily),
    weekly: normGenesis(raw.weekly, d.weekly),
    sessions: d.sessions.map((def, i) => normSession(sessions[i], def)),
  };
}

export const sessionBoxesStore = createIndicatorStore<SessionBoxesSettings>(
  'tv_session_boxes_v1',
  DEFAULT_SESSION_BOXES_SETTINGS,
  normalizeSessionBoxesSettings
);
