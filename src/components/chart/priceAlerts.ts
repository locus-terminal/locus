import { getAlertSettings, playAlertSoundOn } from '../../services/alertSettings.ts';
import type {
  IChartApiBase,
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  ISeriesApi,
  ISeriesPrimitive,
  ISeriesPrimitiveAxisView,
  PrimitiveHoveredItem,
  PrimitivePaneViewZOrder,
  SeriesAttachedParameter,
  SeriesType,
  Time,
} from 'lightweight-charts';
import type { CanvasRenderingTarget2D } from 'fancy-canvas';
import { SYMBOL_MAP } from '../../constants/symbols.ts';
import type {
  CandleBar,
  ChartSettingsV1,
  SymbolId,
} from '../../types/market.ts';
import { formatPriceWithSettings, getEffectivePrecision } from './chartSettings.ts';
import { positionsLine } from './geometryMath.ts';
import { appStorage } from '../../services/persist.ts';

export type AlertCondition =
  | 'crossing'
  | 'crossing_up'
  | 'crossing_down'
  | 'greater_than'
  | 'less_than';

export type AlertTriggerMode = 'only_once' | 'every_time';

export interface AlertNotificationConfig {
  inApp: boolean;
  popup: boolean;
  sound: boolean;
}

export interface PriceAlert {
  id: string;
  symbol: SymbolId;
  condition: AlertCondition;
  targetPrice: number;
  triggerMode: AlertTriggerMode;
  /** Unix ms expiration timestamp, or `null` for open-ended alerts. */
  expiresAt: number | null;
  message: string;
  notifications: AlertNotificationConfig;
  active: boolean;
  triggeredCount: number;
  lastTriggeredAt: number | null;
  lastEvaluatedPrice: number | null;
  cooldownMs: number;
  createdAt: number;
  updatedAt: number;
}

export interface CreateAlertInput {
  symbol: SymbolId;
  condition: AlertCondition;
  targetPrice: number;
  triggerMode: AlertTriggerMode;
  expiresAt: number | null;
  message?: string;
  notifications?: Partial<AlertNotificationConfig>;
  cooldownMs?: number;
}

export interface TriggeredAlertEvent {
  alert: PriceAlert;
  triggerPrice: number;
  timestamp: number;
}

export interface PriceAlertSnapshot {
  alerts: readonly PriceAlert[];
  activeCount: number;
  replayIsolated: boolean;
}

export const PRICE_ALERTS_STORAGE_KEY = 'tv_price_alerts_v1';
const DEFAULT_COOLDOWN_MS = 15_000;

export const ALERT_CONDITION_LABELS: Record<AlertCondition, string> = {
  crossing: 'Kesişiyor',
  crossing_up: 'Yukarı Kesiyor',
  crossing_down: 'Aşağı Kesiyor',
  greater_than: 'Büyüktür',
  less_than: 'Küçüktür',
};

function createAlertId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `alr_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

// [SIM-MED-20 | sim-6 D4] Single source of truth for expiry: an alert is expired
// once `nowMs >= expiresAt` (getActiveAlertsForSymbol/buildSnapshot/setAlerts and
// evaluateRange previously disagreed at `nowMs === expiresAt`).
export function isAlertExpired(alert: Pick<PriceAlert, 'expiresAt'>, nowMs: number): boolean {
  return alert.expiresAt !== null && nowMs >= alert.expiresAt;
}

// [SIM-LOW-05 | sim-6 A5] Own-property check so `__proto__`/`toString`/unknown tickers never index SYMBOL_MAP.
export function isSupportedAlertSymbol(v: unknown): v is SymbolId {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(SYMBOL_MAP, v);
}

function isValidCondition(v: unknown): v is AlertCondition {
  return (
    v === 'crossing' ||
    v === 'crossing_up' ||
    v === 'crossing_down' ||
    v === 'greater_than' ||
    v === 'less_than'
  );
}

function sanitizeAlert(raw: unknown): PriceAlert | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (
    typeof r.id !== 'string' ||
    typeof r.symbol !== 'string' ||
    !Object.prototype.hasOwnProperty.call(SYMBOL_MAP, r.symbol) ||
    !isValidCondition(r.condition) ||
    typeof r.targetPrice !== 'number' ||
    !Number.isFinite(r.targetPrice)
  ) {
    return null;
  }

  const notifRaw =
    r.notifications && typeof r.notifications === 'object'
      ? (r.notifications as Record<string, unknown>)
      : {};

  return {
    id: r.id,
    symbol: r.symbol as SymbolId,
    condition: r.condition,
    targetPrice: r.targetPrice,
    triggerMode: r.triggerMode === 'every_time' ? 'every_time' : 'only_once',
    expiresAt:
      typeof r.expiresAt === 'number' && Number.isFinite(r.expiresAt)
        ? r.expiresAt
        : null,
    message: typeof r.message === 'string' ? r.message : '',
    notifications: {
      inApp: notifRaw.inApp !== false,
      popup: notifRaw.popup === true,
      sound: notifRaw.sound !== false,
    },
    active: r.active !== false,
    triggeredCount:
      typeof r.triggeredCount === 'number' && Number.isFinite(r.triggeredCount)
        ? Math.max(0, Math.floor(r.triggeredCount))
        : 0,
    lastTriggeredAt:
      typeof r.lastTriggeredAt === 'number' && Number.isFinite(r.lastTriggeredAt)
        ? r.lastTriggeredAt
        : null,
    lastEvaluatedPrice:
      typeof r.lastEvaluatedPrice === 'number' &&
      Number.isFinite(r.lastEvaluatedPrice)
        ? r.lastEvaluatedPrice
        : null,
    cooldownMs:
      typeof r.cooldownMs === 'number' &&
      Number.isFinite(r.cooldownMs) &&
      r.cooldownMs >= 0
        ? r.cooldownMs
        : DEFAULT_COOLDOWN_MS,
    createdAt:
      typeof r.createdAt === 'number' && Number.isFinite(r.createdAt)
        ? r.createdAt
        : Date.now(),
    updatedAt:
      typeof r.updatedAt === 'number' && Number.isFinite(r.updatedAt)
        ? r.updatedAt
        : Date.now(),
  };
}

function loadAlertsFromStorage(): PriceAlert[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = appStorage.getItem(PRICE_ALERTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out: PriceAlert[] = [];
    for (const item of parsed) {
      const clean = sanitizeAlert(item);
      if (clean) out.push(clean);
    }
    return out;
  } catch {
    return [];
  }
}

function saveAlertsToStorage(alerts: readonly PriceAlert[]): void {
  try {
    if (typeof localStorage === 'undefined') return;
    appStorage.setItem(PRICE_ALERTS_STORAGE_KEY, JSON.stringify(alerts));
  } catch {
    // Ignore quota / security errors
  }
}

/**
 * Web Audio API two-tone bell chime generator with zero external audio assets.
 */
export class AlertSoundPlayer {
  private _ctx: AudioContext | null = null;

  private getAudioContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (this._ctx) return this._ctx;
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!Ctor) return null;
    try {
      this._ctx = new Ctor();
      return this._ctx;
    } catch {
      return null;
    }
  }

  /** [2026-11-28] Ayarlar → Alarmlar'daki ses türü, düzeyi ve tekrar sayısıyla çalar. */
  public playBell(): void {
    const ctx = this.getAudioContext();
    if (!ctx) return;
    try {
      playAlertSoundOn(ctx, getAlertSettings());
    } catch {
      // Ignore autoplay restriction errors
    }
  }

  public dispose(): void {
    if (this._ctx) {
      void this._ctx.close().catch(() => undefined);
      this._ctx = null;
    }
  }
}

function evaluateConditionWithRange(
  condition: AlertCondition,
  target: number,
  prevPrice: number | null,
  rangeMin: number,
  rangeMax: number,
  currentClose: number
): boolean {
  const prev = prevPrice;
  const touchedTarget = rangeMin <= target && rangeMax >= target;

  switch (condition) {
    case 'crossing': {
      if (prev === null) {
        return touchedTarget && rangeMin < rangeMax;
      }
      if (prev < target && rangeMax >= target) return true;
      if (prev > target && rangeMin <= target) return true;
      return prev !== target && touchedTarget;
    }
    case 'crossing_up': {
      if (prev === null) {
        return rangeMin < target && rangeMax >= target;
      }
      return prev < target && rangeMax >= target;
    }
    case 'crossing_down': {
      if (prev === null) {
        return rangeMax > target && rangeMin <= target;
      }
      return prev > target && rangeMin <= target;
    }
    case 'greater_than': {
      if (prev === null) {
        return currentClose > target || rangeMax > target;
      }
      return prev <= target && (rangeMax > target || currentClose > target);
    }
    case 'less_than': {
      if (prev === null) {
        return currentClose < target || rangeMin < target;
      }
      return prev >= target && (rangeMin < target || currentClose < target);
    }
  }
}

/**
 * Persistent Price Alert Engine (`localStorage` `'tv_price_alerts_v1'`),
 * edge-triggered evaluation with candle wick high/low checks, per-alert cooldown,
 * Web Audio chime, and strict Bar Replay isolation.
 */
export class PriceAlertEngine {
  private _alerts: PriceAlert[];
  private _replayIsolated = false;
  private readonly _soundPlayer: AlertSoundPlayer;
  private readonly _listeners = new Set<() => void>();
  private readonly _triggerListeners = new Set<(event: TriggeredAlertEvent) => void>();
  private _snapshot: PriceAlertSnapshot;

  constructor(soundPlayer?: AlertSoundPlayer) {
    this._alerts = loadAlertsFromStorage();
    this._soundPlayer = soundPlayer ?? new AlertSoundPlayer();
    this._snapshot = this.buildSnapshot();

    if (typeof window !== 'undefined') {
      window.addEventListener('storage', this.handleStorageSync);
    }
  }

  private readonly handleStorageSync = (e: StorageEvent): void => {
    if (e.key !== PRICE_ALERTS_STORAGE_KEY) return;
    this._alerts = loadAlertsFromStorage();
    this.emitSnapshot();
  };

  public readonly subscribe = (listener: () => void): (() => void) => {
    this._listeners.add(listener);
    return () => {
      this._listeners.delete(listener);
    };
  };

  public readonly getSnapshot = (): PriceAlertSnapshot => {
    return this._snapshot;
  };

  public onAlertTriggered(
    listener: (event: TriggeredAlertEvent) => void
  ): () => void {
    this._triggerListeners.add(listener);
    return () => {
      this._triggerListeners.delete(listener);
    };
  }

  public setReplayActive(active: boolean): void {
    if (this._replayIsolated === active) return;
    this._replayIsolated = active;
    this.emitSnapshot();
  }

  public isReplayActive(): boolean {
    return this._replayIsolated;
  }

  public getAlertsForSymbol(symbol: SymbolId): PriceAlert[] {
    return this._alerts.filter((a) => a.symbol === symbol);
  }

  public getActiveAlertsForSymbol(symbol: SymbolId): PriceAlert[] {
    const now = Date.now();
    return this._alerts.filter(
      (a) =>
        a.symbol === symbol &&
        a.active &&
        // [SIM-MED-20 | sim-6 D4] Shared `now >= expiresAt` boundary
        !isAlertExpired(a, now)
    );
  }

  public getAlertById(id: string): PriceAlert | null {
    return this._alerts.find((a) => a.id === id) ?? null;
  }

  /**
   * Creates and persists a new alert.
   * @throws RangeError for symbols outside const.md, unknown conditions or non-finite prices.
   */
  public createAlert(input: CreateAlertInput): PriceAlert {
    const now = Date.now();
    // [SIM-LOW-05 | sim-6 A5] Explicit validation instead of an accidental
    // `TypeError: Cannot read properties of undefined (reading 'ticker')`.
    if (!isSupportedAlertSymbol(input.symbol)) {
      throw new RangeError(`Unsupported alert symbol: ${String(input.symbol)}`);
    }
    if (!isValidCondition(input.condition)) {
      throw new RangeError(`Unsupported alert condition: ${String(input.condition)}`);
    }
    if (typeof input.targetPrice !== 'number' || !Number.isFinite(input.targetPrice)) {
      throw new RangeError('Alert targetPrice must be a finite number');
    }
    const info = SYMBOL_MAP[input.symbol];
    const defaultMsg = `${info.ticker} ${ALERT_CONDITION_LABELS[input.condition]} ${input.targetPrice.toFixed(info.decimals)}`;
    const alert: PriceAlert = {
      id: createAlertId(),
      symbol: input.symbol,
      condition: input.condition,
      targetPrice: input.targetPrice,
      triggerMode: input.triggerMode,
      expiresAt: input.expiresAt,
      message: input.message?.trim() || defaultMsg,
      notifications: {
        inApp: input.notifications?.inApp ?? true,
        popup: input.notifications?.popup ?? false,
        sound: input.notifications?.sound ?? true,
      },
      active: true,
      triggeredCount: 0,
      lastTriggeredAt: null,
      lastEvaluatedPrice: null,
      cooldownMs: input.cooldownMs ?? DEFAULT_COOLDOWN_MS,
      createdAt: now,
      updatedAt: now,
    };

    this._alerts = [alert, ...this._alerts];
    this.persistAndEmit();
    return alert;
  }

  public updateAlert(
    id: string,
    patch: Partial<Omit<PriceAlert, 'id' | 'createdAt'>>
  ): PriceAlert | null {
    let updated: PriceAlert | null = null;
    const now = Date.now();
    // [SIM-NI-03 | sim-6 H1] updateAlert is now called from chart drag / edit modal:
    // reject patches that would corrupt persisted alerts (NaN price, foreign symbol, bad condition).
    if (
      ('targetPrice' in patch &&
        (typeof patch.targetPrice !== 'number' || !Number.isFinite(patch.targetPrice))) ||
      ('symbol' in patch && !isSupportedAlertSymbol(patch.symbol)) ||
      ('condition' in patch && !isValidCondition(patch.condition))
    ) {
      return null;
    }
    this._alerts = this._alerts.map((a) => {
      if (a.id !== id) return a;
      updated = { ...a, ...patch, updatedAt: now };
      return updated;
    });
    if (updated) {
      this.persistAndEmit();
    }
    return updated;
  }

  public deleteAlert(id: string): boolean {
    const prevLen = this._alerts.length;
    this._alerts = this._alerts.filter((a) => a.id !== id);
    if (this._alerts.length === prevLen) return false;
    this.persistAndEmit();
    return true;
  }

  public toggleAlert(id: string): void {
    const now = Date.now();
    let changed = false;
    this._alerts = this._alerts.map((a) => {
      if (a.id !== id) return a;
      changed = true;
      return {
        ...a,
        active: !a.active,
        lastEvaluatedPrice: null,
        updatedAt: now,
      };
    });
    if (changed) {
      this.persistAndEmit();
    }
  }

  /**
   * Evaluates live quote ticks against active alerts for `symbol`.
   * Completely isolated when Bar Replay is active.
   */
  public evaluateTick(
    symbol: SymbolId,
    price: number,
    nowMs = Date.now(),
    isReplayActive = this._replayIsolated
  ): TriggeredAlertEvent[] {
    if (isReplayActive || this._replayIsolated || !Number.isFinite(price)) {
      return [];
    }
    return this.evaluateRange(symbol, price, price, price, nowMs);
  }

  /**
   * Evaluates a live candle bar (checking full `[low, high]` wick extremes as well
   * as edge-triggered transition from `lastEvaluatedPrice` / `prevClose`).
   * Completely isolated when Bar Replay is active.
   */
  public evaluateBar(
    symbol: SymbolId,
    bar: CandleBar,
    prevClose?: number,
    nowMs = Date.now(),
    isReplayActive = this._replayIsolated
  ): TriggeredAlertEvent[] {
    if (
      isReplayActive ||
      this._replayIsolated ||
      !Number.isFinite(bar.low) ||
      !Number.isFinite(bar.high) ||
      !Number.isFinite(bar.close)
    ) {
      return [];
    }
    return this.evaluateRange(
      symbol,
      bar.low,
      bar.high,
      bar.close,
      nowMs,
      prevClose ?? bar.open
    );
  }

  private evaluateRange(
    symbol: SymbolId,
    rangeMin: number,
    rangeMax: number,
    currentClose: number,
    nowMs: number,
    fallbackPrevPrice?: number
  ): TriggeredAlertEvent[] {
    const events: TriggeredAlertEvent[] = [];
    let mutated = false;
    let shouldPlaySound = false;

    this._alerts = this._alerts.map((alert) => {
      if (alert.symbol !== symbol || !alert.active) {
        return alert;
      }

      // Auto-expire past expiration date
      // [SIM-MED-20 | sim-6 D4] `nowMs >= expiresAt` (was `>`), matching getActiveAlertsForSymbol
      if (isAlertExpired(alert, nowMs)) {
        mutated = true;
        return { ...alert, active: false, updatedAt: nowMs };
      }

      const prevRef = alert.lastEvaluatedPrice ?? fallbackPrevPrice ?? null;
      const inCooldown =
        alert.triggerMode === 'every_time' &&
        alert.lastTriggeredAt !== null &&
        nowMs - alert.lastTriggeredAt < alert.cooldownMs;

      const matched =
        !inCooldown &&
        evaluateConditionWithRange(
          alert.condition,
          alert.targetPrice,
          prevRef,
          rangeMin,
          rangeMax,
          currentClose
        );

      if (!matched) {
        if (alert.lastEvaluatedPrice !== currentClose) {
          mutated = true;
          return { ...alert, lastEvaluatedPrice: currentClose };
        }
        return alert;
      }

      mutated = true;
      const nextAlert: PriceAlert = {
        ...alert,
        active: alert.triggerMode === 'every_time',
        triggeredCount: alert.triggeredCount + 1,
        lastTriggeredAt: nowMs,
        lastEvaluatedPrice: currentClose,
        updatedAt: nowMs,
      };

      if (alert.notifications.sound) {
        shouldPlaySound = true;
      }

      events.push({
        alert: nextAlert,
        triggerPrice: alert.targetPrice,
        timestamp: nowMs,
      });

      return nextAlert;
    });

    if (mutated) {
      this.persistAndEmit();
    }

    if (shouldPlaySound) {
      this._soundPlayer.playBell();
    }

    for (let i = 0; i < events.length; i++) {
      for (const listener of this._triggerListeners) {
        listener(events[i]);
      }
    }

    return events;
  }

  public dispose(): void {
    if (typeof window !== 'undefined') {
      window.removeEventListener('storage', this.handleStorageSync);
    }
    this._listeners.clear();
    this._triggerListeners.clear();
  }

  private persistAndEmit(): void {
    saveAlertsToStorage(this._alerts);
    this.emitSnapshot();
  }

  private buildSnapshot(): PriceAlertSnapshot {
    const now = Date.now();
    let activeCount = 0;
    for (let i = 0; i < this._alerts.length; i++) {
      const a = this._alerts[i];
      // [SIM-MED-20 | sim-6 D4] Shared expiry boundary
      if (a.active && !isAlertExpired(a, now)) {
        activeCount += 1;
      }
    }
    return {
      alerts: this._alerts,
      activeCount,
      replayIsolated: this._replayIsolated,
    };
  }

  private emitSnapshot(): void {
    this._snapshot = this.buildSnapshot();
    for (const listener of this._listeners) {
      listener();
    }
  }
}

// -----------------------------------------------------------------------------
// PriceAlertsPrimitive (ISeriesPrimitive<Time> for Lightweight Charts v5.3.0)
// -----------------------------------------------------------------------------

interface AlertRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface AlertRenderEntry {
  alert: PriceAlert;
  /** Price actually rendered (drag preview price while this alert is being dragged). */
  displayPrice: number;
  yMedia: number;
  labelText: string;
  hovered: boolean;
  deleteHovered: boolean;
  dragging: boolean;
  capsuleRect: AlertRect | null;
  deleteRect: AlertRect | null;
}

const HOVER_TOLERANCE_PX = 6;
// [SIM-MED-18 | sim-6 G4] A hovered capsule must not swallow another alert line that runs
// within this many px of the pointer (capsule is 22px tall, alerts can sit 9px apart).
const CAPSULE_LINE_PASSTHROUGH_PX = 2;
const CAPSULE_FONT =
  '600 11px -apple-system, BlinkMacSystemFont, "Trebuchet MS", sans-serif';
const CAPSULE_PILL_H = 22;
const CAPSULE_DELETE_W = 22;
const CAPSULE_PAD_LEFT = 9;
const CAPSULE_PAD_RIGHT_TEXT = 8;
const OFFSCREEN_MARGIN_PX = 16;

// [SIM-HIGH-20 | sim-6 G3] Deterministic text measurement outside `draw()` so capsule /
// delete hit rects can be computed in `updateAllViews()` (no canvas → width estimate).
let labelMeasureCtx: CanvasRenderingContext2D | null | undefined;
function measureLabelWidth(text: string): number {
  if (labelMeasureCtx === undefined) {
    try {
      labelMeasureCtx =
        typeof document !== 'undefined'
          ? document.createElement('canvas').getContext('2d')
          : null;
    } catch {
      labelMeasureCtx = null;
    }
  }
  if (labelMeasureCtx) {
    labelMeasureCtx.font = CAPSULE_FONT;
    return labelMeasureCtx.measureText(text).width;
  }
  return text.length * 6.6;
}

/**
 * [SIM-HIGH-20 | sim-6 G3] Pure capsule layout (CSS/media px) shared by hit-testing and drawing.
 * Returns `null` rects when the line is off-screen.
 */
export function computeAlertCapsuleLayout(
  yMedia: number,
  labelText: string,
  paneWidth: number,
  paneHeight: number
): { capsuleRect: AlertRect; deleteRect: AlertRect } | null {
  if (
    !Number.isFinite(yMedia) ||
    yMedia < -OFFSCREEN_MARGIN_PX ||
    yMedia > paneHeight + OFFSCREEN_MARGIN_PX
  ) {
    return null;
  }
  const textW = measureLabelWidth(labelText);
  const pillW = CAPSULE_PAD_LEFT + textW + CAPSULE_PAD_RIGHT_TEXT + CAPSULE_DELETE_W;
  // [2026-11-28] Sağda fiyat ekseni "+" düğmesine (18px + boşluk) yer bırak; X üst üste binmesin.
  const pillLeft = Math.max(8, paneWidth - pillW - 36);
  const pillTop = Math.max(
    4,
    Math.min(paneHeight - CAPSULE_PILL_H - 4, yMedia - CAPSULE_PILL_H * 0.5)
  );
  return {
    capsuleRect: { left: pillLeft, top: pillTop, width: pillW, height: CAPSULE_PILL_H },
    deleteRect: {
      left: pillLeft + pillW - CAPSULE_DELETE_W,
      top: pillTop,
      width: CAPSULE_DELETE_W,
      height: CAPSULE_PILL_H,
    },
  };
}

class PriceAlertsPaneRenderer implements IPrimitivePaneRenderer {
  private _entries: AlertRenderEntry[] = [];

  public setEntries(entries: AlertRenderEntry[]): void {
    this._entries = entries;
  }

  public draw(target: CanvasRenderingTarget2D): void {
    if (this._entries.length === 0) return;

    target.useBitmapCoordinateSpace(
      ({ context: ctx, bitmapSize, horizontalPixelRatio, verticalPixelRatio }) => {
        const cssPaneH = bitmapSize.height / Math.max(1, verticalPixelRatio);

        for (let i = 0; i < this._entries.length; i++) {
          const entry = this._entries[i];
          if (
            entry.yMedia < -OFFSCREEN_MARGIN_PX ||
            entry.yMedia > cssPaneH + OFFSCREEN_MARGIN_PX
          ) {
            continue;
          }

          const lineSpan = positionsLine(entry.yMedia, verticalPixelRatio, 1);
          const cy = lineSpan.position + lineSpan.length * 0.5;
          const dashOn = Math.max(3, Math.round(5 * horizontalPixelRatio));
          const dashOff = Math.max(2, Math.round(4 * horizontalPixelRatio));

          ctx.save();
          // [SIM-NI-03 | sim-6 H1] Accent the line while it is being dragged
          ctx.strokeStyle = entry.dragging
            ? 'rgba(41, 98, 255, 0.95)'
            : entry.hovered
              ? 'rgba(158, 163, 174, 0.92)'
              : 'rgba(120, 123, 134, 0.58)';
          ctx.lineWidth = Math.max(1, lineSpan.length);
          ctx.setLineDash([dashOn, dashOff]);
          ctx.beginPath();
          ctx.moveTo(0, cy);
          ctx.lineTo(bitmapSize.width, cy);
          ctx.stroke();
          ctx.restore();

          // [SIM-HIGH-20 | sim-6 G3] Rects are precomputed in updateAllViews(); draw() is read-only.
          const capsule = entry.capsuleRect;
          if ((entry.hovered || entry.dragging) && capsule) {
            // Render hover capsule `{SYMBOL} - {PRICE}` + single-click `×` delete button
            ctx.save();
            ctx.scale(horizontalPixelRatio, verticalPixelRatio);
            ctx.font = CAPSULE_FONT;
            const pillLeft = capsule.left;
            const pillTop = capsule.top;
            const pillW = capsule.width;
            const pillH = capsule.height;
            const deleteW = CAPSULE_DELETE_W;

            // Capsule background & border
            ctx.fillStyle = 'rgba(30, 34, 45, 0.95)';
            ctx.strokeStyle = entry.dragging ? '#2962ff' : '#434651';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.roundRect(pillLeft, pillTop, pillW, pillH, 4);
            ctx.fill();
            ctx.stroke();

            // Label `{SYMBOL} - {PRICE}`
            ctx.fillStyle = '#e0e3eb';
            ctx.textBaseline = 'middle';
            ctx.textAlign = 'left';
            ctx.fillText(
              entry.labelText,
              pillLeft + CAPSULE_PAD_LEFT,
              pillTop + pillH * 0.5 + 0.5
            );

            // Divider before delete `×`
            const divX = pillLeft + pillW - deleteW;
            ctx.strokeStyle = '#363a45';
            ctx.beginPath();
            ctx.moveTo(divX + 0.5, pillTop + 4);
            ctx.lineTo(divX + 0.5, pillTop + pillH - 4);
            ctx.stroke();

            // Delete `×` hover highlight + cross icon
            if (entry.deleteHovered) {
              ctx.fillStyle = 'rgba(242, 54, 69, 0.22)';
              ctx.beginPath();
              ctx.roundRect(divX + 1, pillTop + 1, deleteW - 2, pillH - 2, [0, 3, 3, 0]);
              ctx.fill();
            }

            const xCenter = divX + deleteW * 0.5;
            const yCenter = pillTop + pillH * 0.5;
            const halfCross = 3.5;
            ctx.strokeStyle = entry.deleteHovered ? '#f23645' : '#b2b5be';
            ctx.lineWidth = 1.4;
            ctx.lineCap = 'round';
            ctx.beginPath();
            ctx.moveTo(xCenter - halfCross, yCenter - halfCross);
            ctx.lineTo(xCenter + halfCross, yCenter + halfCross);
            ctx.moveTo(xCenter + halfCross, yCenter - halfCross);
            ctx.lineTo(xCenter - halfCross, yCenter + halfCross);
            ctx.stroke();

            ctx.restore();
          }
        }
      }
    );
  }
}

class PriceAlertsPaneView implements IPrimitivePaneView {
  private readonly _renderer = new PriceAlertsPaneRenderer();

  public update(entries: AlertRenderEntry[]): void {
    this._renderer.setEntries(entries);
  }

  public zOrder(): PrimitivePaneViewZOrder {
    return 'top';
  }

  public renderer(): IPrimitivePaneRenderer | null {
    return this._renderer;
  }
}

class PriceAlertAxisView implements ISeriesPrimitiveAxisView {
  private _y: number | null = null;
  private _paneHeight = 0;
  private _text = '';
  private _hovered = false;
  private _dragging = false;

  public update(
    y: number | null,
    paneHeight: number,
    text: string,
    hovered: boolean,
    dragging = false
  ): void {
    this._y = y;
    this._paneHeight = paneHeight;
    this._text = text;
    this._hovered = hovered;
    this._dragging = dragging;
  }

  public visible(): boolean {
    return (
      this._y !== null &&
      this._text.length > 0 &&
      this._y >= 0 &&
      this._y <= this._paneHeight
    );
  }

  public tickVisible(): boolean {
    return this.visible();
  }

  public coordinate(): number {
    return -10000;
  }

  public fixedCoordinate(): number | undefined {
    return this.visible() && this._y !== null ? this._y : undefined;
  }

  public text(): string {
    return this._text;
  }

  public textColor(): string {
    return '#ffffff';
  }

  public backColor(): string {
    if (this._dragging) return '#2962ff';
    return this._hovered ? '#4b5263' : '#6a6d78';
  }
}

export interface PriceAlertsPrimitiveOptions {
  symbol: SymbolId;
  settings?: ChartSettingsV1;
  onDeleteAlert?: (alertId: string) => void;
  onSelectAlert?: (alert: PriceAlert) => void;
}

/** Region of an alert under the pointer. */
export type PriceAlertHitRegion = 'line' | 'capsule' | 'delete';

/** Result of `PriceAlertsPrimitive.handlePointerMove` (fields beyond alertId/overDelete are additive). */
export interface PriceAlertPointerHit {
  alertId: string;
  overDelete: boolean;
  region: PriceAlertHitRegion;
  /** Suggested CSS cursor: `'ns-resize'` on the draggable line body, `'pointer'` on capsule / `×`. */
  cursor: 'ns-resize' | 'pointer';
}

/** [SIM-NI-03 | sim-6 H1] Draggable alert target returned by `hitTestAlertLine`. */
export interface PriceAlertLineHit {
  alertId: string;
  region: 'line' | 'capsule';
  /** Persisted target price of the alert at hit time. */
  targetPrice: number;
  /** Current line y (media px) — use as drag anchor. */
  y: number;
}

interface ResolvedAlertHit {
  alertId: string;
  region: PriceAlertHitRegion;
  distance: number;
}

function pointInsideRect(
  x: number,
  y: number,
  rect: AlertRect | null,
  pad = 0
): boolean {
  if (!rect) return false;
  return (
    x >= rect.left - pad &&
    x <= rect.left + rect.width + pad &&
    y >= rect.top - pad &&
    y <= rect.top + rect.height + pad
  );
}

function cursorForRegion(region: PriceAlertHitRegion): 'ns-resize' | 'pointer' {
  // [SIM-NI-03 | sim-6 H1] Line body is draggable → vertical resize cursor
  return region === 'line' ? 'ns-resize' : 'pointer';
}

/**
 * Lightweight Charts v5.3.0 primitive rendering active price alerts as subtle gray
 * dashed horizontal lines with zero-re-render ±6px `hitTest` hover capsules
 * (`{SYMBOL} - {PRICE}`) + single-click delete (`×`) button and right price-axis labels.
 * Supports host-driven vertical dragging via `hitTestAlertLine` / `setDragPreview`.
 */
export class PriceAlertsPrimitive implements ISeriesPrimitive<Time> {
  private _symbol: SymbolId;
  private _settings?: ChartSettingsV1;
  private _alerts: PriceAlert[] = [];
  private _onDeleteAlert?: (alertId: string) => void;
  private _onSelectAlert?: (alert: PriceAlert) => void;

  private _chart: IChartApiBase<Time> | null = null;
  private _series: ISeriesApi<SeriesType, Time> | null = null;
  private _requestUpdate: (() => void) | null = null;

  private _hoveredAlertId: string | null = null;
  private _deleteHovered = false;
  private _entries: AlertRenderEntry[] = [];
  // [SIM-NI-03 | sim-6 H1] Live drag preview (rendered instead of persisted targetPrice)
  private _dragPreview: { alertId: string; price: number } | null = null;

  private readonly _paneView = new PriceAlertsPaneView();
  private readonly _paneViews: readonly IPrimitivePaneView[] = [this._paneView];
  private _axisViews: PriceAlertAxisView[] = [];

  constructor(options: PriceAlertsPrimitiveOptions) {
    this._symbol = options.symbol;
    this._settings = options.settings;
    this._onDeleteAlert = options.onDeleteAlert;
    this._onSelectAlert = options.onSelectAlert;
  }

  public attached(param: SeriesAttachedParameter<Time, SeriesType>): void {
    this._chart = param.chart;
    this._series = param.series;
    this._requestUpdate = param.requestUpdate;
  }

  public detached(): void {
    this._chart = null;
    this._series = null;
    this._requestUpdate = null;
    this._entries = [];
    this._dragPreview = null;
  }

  public setOptions(partial: Partial<PriceAlertsPrimitiveOptions>): void {
    if (partial.symbol !== undefined) {
      if (partial.symbol !== this._symbol) {
        // [SIM-NI-03 | sim-6 H1] A drag preview never survives a symbol switch
        this._dragPreview = null;
      }
      this._symbol = partial.symbol;
    }
    if (partial.settings !== undefined) this._settings = partial.settings;
    if (partial.onDeleteAlert !== undefined) {
      this._onDeleteAlert = partial.onDeleteAlert;
    }
    if (partial.onSelectAlert !== undefined) {
      this._onSelectAlert = partial.onSelectAlert;
    }
    this.refreshEntries();
    this._requestUpdate?.();
  }

  public setAlerts(alerts: readonly PriceAlert[]): void {
    const now = Date.now();
    this._alerts = alerts.filter(
      (a) =>
        a.symbol === this._symbol &&
        a.active &&
        // [SIM-MED-20 | sim-6 D4] Shared `now >= expiresAt` boundary
        !isAlertExpired(a, now)
    );
    if (
      this._hoveredAlertId &&
      !this._alerts.some((a) => a.id === this._hoveredAlertId)
    ) {
      this._hoveredAlertId = null;
      this._deleteHovered = false;
    }
    if (
      this._dragPreview &&
      !this._alerts.some((a) => a.id === this._dragPreview?.alertId)
    ) {
      // [SIM-NI-03 | sim-6 H1] Dragged alert was deleted / triggered / expired mid-drag
      this._dragPreview = null;
    }
    // [SIM-HIGH-20 | sim-6 G3] Keep hit geometry in sync immediately (not only at next render)
    this.refreshEntries();
    this._requestUpdate?.();
  }

  public getHoveredAlertId(): string | null {
    return this._hoveredAlertId;
  }

  /** Returns the (visible, active) alert with this id, or `null`. */
  public getAlertById(alertId: string): PriceAlert | null {
    return this._alerts.find((a) => a.id === alertId) ?? null;
  }

  /**
   * Zero-re-render ±6px hitTest compatible with Lightweight Charts v5.3.0
   * `ISeriesPrimitive.hitTest`.
   * [SIM-MED-19 | sim-6 G5] Read-only: hover state is mutated exclusively by
   * `handlePointerMove` (no double mutation between LWC hit-testing and host pointermove).
   */
  public hitTest(x: number, y: number): PrimitiveHoveredItem | null {
    if (this._dragPreview) {
      return {
        distance: 0,
        hitTestPriority: 1,
        cursorStyle: 'ns-resize',
        externalId: `price-alert:${this._dragPreview.alertId}`,
        zOrder: 'top',
      };
    }

    const hit = this.resolveHit(x, y);
    if (!hit) return null;

    return {
      distance: hit.distance,
      hitTestPriority: 1,
      // [SIM-NI-03 | sim-6 H1] `'ns-resize'` on the draggable line body
      cursorStyle: cursorForRegion(hit.region),
      externalId:
        hit.region === 'delete'
          ? `price-alert-delete:${hit.alertId}`
          : `price-alert:${hit.alertId}`,
      zOrder: 'top',
    };
  }

  /**
   * Pointermove helper for host overlays — the single place where hover state changes.
   * Pass `(-10000, -10000)` to clear hover.
   */
  public handlePointerMove(x: number, y: number): PriceAlertPointerHit | null {
    // [SIM-NI-03 | sim-6 H1] While dragging, hover stays pinned to the dragged alert
    if (this._dragPreview) {
      const id = this._dragPreview.alertId;
      this.setHover(id, false);
      return { alertId: id, overDelete: false, region: 'line', cursor: 'ns-resize' };
    }

    const hit = this.resolveHit(x, y);
    this.setHover(hit ? hit.alertId : null, hit ? hit.region === 'delete' : false);
    return hit
      ? {
          alertId: hit.alertId,
          overDelete: hit.region === 'delete',
          region: hit.region,
          cursor: cursorForRegion(hit.region),
        }
      : null;
  }

  /**
   * Handles single-click on alert UI.
   * - `×` delete button → `onDeleteAlert`, consumed.
   * - capsule body / line body → `onSelectAlert` (edit), consumed **only if** `onSelectAlert` is wired.
   * Returns `true` if the click was consumed.
   */
  public handleChartClick(x: number, y: number): boolean {
    if (this._dragPreview) return true;
    const hit = this.resolveHit(x, y);
    if (!hit) return false;

    if (hit.region === 'delete') {
      const targetId = hit.alertId;
      this._hoveredAlertId = null;
      this._deleteHovered = false;
      this._onDeleteAlert?.(targetId);
      this.refreshEntries();
      this._requestUpdate?.();
      return true;
    }

    // [SIM-MED-18 | sim-6 G4] Do not swallow the click when no `onSelectAlert` is bound.
    // [SIM-MED-19 | sim-6 G5] Line-body clicks are handled (select/edit) like capsule clicks.
    const alert = this.getAlertById(hit.alertId);
    if (alert && this._onSelectAlert) {
      this._onSelectAlert(alert);
      return true;
    }
    return false;
  }

  // ---------------------------------------------------------------------------
  // [SIM-NI-03 | sim-6 H1] Host-driven drag API
  // ---------------------------------------------------------------------------

  /**
   * Pure hit-test for starting an alert drag. Returns the alert under the pointer when
   * it is on the line body (±6px) or the capsule body; `null` on the `×` delete button
   * or empty space. Never mutates hover state.
   */
  public hitTestAlertLine(x: number, y: number): PriceAlertLineHit | null {
    const hit = this.resolveHit(x, y);
    if (!hit || hit.region === 'delete') return null;
    const entry = this._entries.find((e) => e.alert.id === hit.alertId);
    if (!entry) return null;
    return {
      alertId: hit.alertId,
      region: hit.region,
      targetPrice: entry.alert.targetPrice,
      y: entry.yMedia,
    };
  }

  /**
   * Converts a pane y coordinate into a price rounded to the effective symbol
   * precision (settings override aware). `null` if the series is detached / invalid.
   */
  public priceAtY(y: number): number | null {
    if (!this._series || !Number.isFinite(y)) return null;
    const raw = this._series.coordinateToPrice(y);
    if (raw === null || !Number.isFinite(raw)) return null;
    const precision = getEffectivePrecision(this._symbol, this._settings);
    const rounded = Number(raw.toFixed(precision));
    return Number.isFinite(rounded) ? rounded : null;
  }

  /**
   * Sets (or clears with `price === null`) the live drag preview. The dragged alert's
   * line, capsule and price-axis label render at `price` instead of its persisted
   * `targetPrice`. Ignored for unknown alert ids or non-finite prices.
   */
  public setDragPreview(alertId: string, price: number | null): void {
    if (price === null) {
      if (this._dragPreview && this._dragPreview.alertId === alertId) {
        this._dragPreview = null;
        this.refreshEntries();
        this._requestUpdate?.();
      }
      return;
    }
    if (!Number.isFinite(price) || !this._alerts.some((a) => a.id === alertId)) {
      return;
    }
    if (
      this._dragPreview &&
      this._dragPreview.alertId === alertId &&
      this._dragPreview.price === price
    ) {
      return;
    }
    this._dragPreview = { alertId, price };
    this._hoveredAlertId = alertId;
    this._deleteHovered = false;
    this.refreshEntries();
    this._requestUpdate?.();
  }

  /** Current drag preview, or `null` when no alert is being dragged. */
  public getDragPreview(): { alertId: string; price: number } | null {
    return this._dragPreview ? { ...this._dragPreview } : null;
  }

  public isDragging(): boolean {
    return this._dragPreview !== null;
  }

  public updateAllViews(): void {
    this.refreshEntries();
  }

  public paneViews(): readonly IPrimitivePaneView[] {
    return this._paneViews;
  }

  public priceAxisViews(): readonly ISeriesPrimitiveAxisView[] {
    return this._axisViews;
  }

  private setHover(alertId: string | null, deleteHovered: boolean): void {
    if (alertId === this._hoveredAlertId && deleteHovered === this._deleteHovered) {
      return;
    }
    this._hoveredAlertId = alertId;
    this._deleteHovered = deleteHovered;
    // [SIM-HIGH-20 | sim-6 G3] Rebuild hit rects synchronously so a click right after
    // a hover change hits the capsule that is about to be drawn.
    this.refreshEntries();
    this._requestUpdate?.();
  }

  /**
   * [SIM-HIGH-20 | sim-6 G3] Builds render entries *including* capsule/delete hit rects
   * deterministically (previously rects were only assigned inside `draw()`, so an
   * `updateAllViews()` between hover and draw wiped them and `×` clicks were lost).
   */
  private refreshEntries(): void {
    if (!this._chart || !this._series || this._alerts.length === 0) {
      this._entries = [];
      this._paneView.update([]);
      this._axisViews = [];
      return;
    }

    const paneSize = this._chart.paneSize(0);
    const paneHeight = paneSize.height;
    const paneWidth = paneSize.width;
    const info = SYMBOL_MAP[this._symbol];
    const entries: AlertRenderEntry[] = [];

    while (this._axisViews.length < this._alerts.length) {
      this._axisViews.push(new PriceAlertAxisView());
    }
    if (this._axisViews.length > this._alerts.length) {
      this._axisViews.length = this._alerts.length;
    }

    for (let i = 0; i < this._alerts.length; i++) {
      const alert = this._alerts[i];
      const isDragging =
        this._dragPreview !== null && this._dragPreview.alertId === alert.id;
      const displayPrice =
        isDragging && this._dragPreview ? this._dragPreview.price : alert.targetPrice;
      const yCoord = this._series.priceToCoordinate(displayPrice);
      const priceText = formatPriceWithSettings(
        displayPrice,
        this._symbol,
        this._settings
      );
      const isHovered = alert.id === this._hoveredAlertId || isDragging;

      if (yCoord !== null) {
        const labelText = `${info.ticker} - ${priceText}`;
        const layout =
          isHovered ? computeAlertCapsuleLayout(yCoord, labelText, paneWidth, paneHeight) : null;
        entries.push({
          alert,
          displayPrice,
          yMedia: yCoord,
          labelText,
          hovered: isHovered,
          deleteHovered: isHovered && !isDragging && this._deleteHovered,
          dragging: isDragging,
          capsuleRect: layout ? layout.capsuleRect : null,
          // No delete target while dragging
          deleteRect: layout && !isDragging ? layout.deleteRect : null,
        });
      }

      this._axisViews[i].update(yCoord, paneHeight, priceText, isHovered, isDragging);
    }

    this._entries = entries;
    this._paneView.update(entries);
  }

  private resolveHit(x: number, y: number): ResolvedAlertHit | null {
    if (!Number.isFinite(x) || !Number.isFinite(y) || this._entries.length === 0) {
      return null;
    }

    // 1. Check capsule / delete button rects first (highest precision)
    for (let i = this._entries.length - 1; i >= 0; i--) {
      const e = this._entries[i];
      if (pointInsideRect(x, y, e.deleteRect, 3)) {
        return { alertId: e.alert.id, region: 'delete', distance: 0 };
      }
      if (pointInsideRect(x, y, e.capsuleRect, 2)) {
        // [SIM-MED-18 | sim-6 G4] Another alert line within ≤2px of the pointer wins over
        // the passive capsule body of the hovered alert (prevents masking nearby alerts).
        let other: AlertRenderEntry | null = null;
        let otherDist = Infinity;
        for (let j = 0; j < this._entries.length; j++) {
          const o = this._entries[j];
          if (o === e) continue;
          const d = Math.abs(y - o.yMedia);
          if (d <= CAPSULE_LINE_PASSTHROUGH_PX && d < otherDist) {
            other = o;
            otherDist = d;
          }
        }
        if (other && Math.abs(y - e.yMedia) > otherDist) {
          return { alertId: other.alert.id, region: 'line', distance: otherDist };
        }
        return { alertId: e.alert.id, region: 'capsule', distance: 1 };
      }
    }

    // 2. Check dashed horizontal alert lines within ±6px vertical tolerance
    let best: ResolvedAlertHit | null = null;
    for (let i = 0; i < this._entries.length; i++) {
      const e = this._entries[i];
      const dist = Math.abs(y - e.yMedia);
      if (dist <= HOVER_TOLERANCE_PX && (!best || dist < best.distance)) {
        best = { alertId: e.alert.id, region: 'line', distance: dist };
      }
    }
    return best;
  }
}
