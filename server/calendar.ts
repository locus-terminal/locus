// [W1-E | MT5 ekonomik takvim 2026-11-28] Sunucu takvim servisi: yerel MT5 köprüsünün `/calendar` uç noktasını
// (yalnız 127.0.0.1) periyodik okur, 30 sembolün para birimlerine süzer, içerik değişince WS `{type:'calendar'}`
// yayınlar ve `GET /api/calendar` için son anlık görüntüyü tutar. Harici web isteği YOK.

import {
  CALENDAR_CURRENCIES,
  calendarContentKey,
  sanitizeCalendarSnapshot,
  type CalendarSnapshot,
  type CalendarStatus,
} from '../src/services/calendarTypes.ts';

export const CALENDAR_WINDOW_BACK_SEC = 1 * 86_400; // 2026-11-28: yalnız önümüzdeki 2 hafta
export const CALENDAR_WINDOW_FORWARD_SEC = 14 * 86_400;
/** İstemci isteği için en geniş aralık. */
export const CALENDAR_MAX_QUERY_RANGE_SEC = 62 * 86_400;

const POLL_ACTIVE_MS = 20_000;
const POLL_IDLE_MS = 120_000;

export type CalendarBridgeFetcher = (fromSec: number, toSec: number) => Promise<unknown>;

export interface CalendarServiceOptions {
  /** null = MT5 sağlayıcısı yok (DATA_PROVIDER=tradingview). */
  fetchBridge: CalendarBridgeFetcher | null;
  onChange: (snapshot: CalendarSnapshot) => void;
  hasClients: () => boolean;
  now?: () => number;
  log?: (line: string) => void;
}

const ALLOWED = new Set<string>(CALENDAR_CURRENCIES);

function unavailable(status: CalendarStatus, reason: string, nowMs: number): CalendarSnapshot {
  const nowSec = Math.floor(nowMs / 1000);
  return {
    available: false,
    status,
    reason,
    stale: false,
    generatedAt: null,
    updatedAt: nowMs,
    from: nowSec - CALENDAR_WINDOW_BACK_SEC,
    to: nowSec + CALENDAR_WINDOW_FORWARD_SEC,
    events: [],
    setup: null,
  };
}

export class CalendarService {
  private readonly opts: CalendarServiceOptions;
  private readonly now: () => number;
  private snapshot: CalendarSnapshot | null = null;
  private contentKey = '';
  private timer: ReturnType<typeof setTimeout> | null = null;
  private inflight: Promise<CalendarSnapshot> | null = null;
  private stopped = false;
  private lastStatusLogged = '';

  constructor(opts: CalendarServiceOptions) {
    this.opts = opts;
    this.now = opts.now ?? (() => Date.now());
  }

  start(): void {
    this.stopped = false;
    this.schedule(1500);
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  /** Son anlık görüntü (henüz yoksa null). */
  getSnapshot(): CalendarSnapshot | null {
    return this.snapshot;
  }

  /** Yeni WS istemcisi bağlanınca yoklamayı öne çek. */
  kick(): void {
    if (this.stopped || this.inflight) return;
    if (this.timer) clearTimeout(this.timer);
    this.schedule(0);
  }

  private schedule(ms: number): void {
    if (this.stopped) return;
    this.timer = setTimeout(async () => {
      this.timer = null;
      await this.refresh();
      this.schedule(this.opts.hasClients() ? POLL_ACTIVE_MS : POLL_IDLE_MS);
    }, ms);
    this.timer.unref?.();
  }

  /** Köprüden tazele (eşzamanlı çağrılar tek isteği paylaşır). */
  refresh(): Promise<CalendarSnapshot> {
    if (!this.inflight) {
      this.inflight = this.doRefresh().finally(() => {
        this.inflight = null;
      });
    }
    return this.inflight;
  }

  private async doRefresh(): Promise<CalendarSnapshot> {
    const nowMs = this.now();
    const nowSec = Math.floor(nowMs / 1000);
    let next: CalendarSnapshot;
    if (!this.opts.fetchBridge) {
      next = unavailable(
        'provider-disabled',
        'Ekonomik takvim yalnız MT5 veri sağlayıcısıyla çalışır (DATA_PROVIDER=mt5).',
        nowMs
      );
    } else {
      try {
        const raw = await this.opts.fetchBridge(
          nowSec - CALENDAR_WINDOW_BACK_SEC,
          nowSec + CALENDAR_WINDOW_FORWARD_SEC
        );
        const parsed = sanitizeCalendarSnapshot(raw);
        if (!parsed) throw new Error('MT5 köprüsü geçersiz takvim yanıtı verdi');
        parsed.events = parsed.events.filter((e) => ALLOWED.has(e.currency));
        parsed.updatedAt = nowMs;
        next = parsed;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        // Köprü geçici erişilemezse son geçerli olaylar korunur (eskimiş işaretlenir).
        if (this.snapshot && this.snapshot.available) {
          next = {
            ...this.snapshot,
            stale: true,
            status: 'stale',
            reason: 'MT5 köprüsüne ulaşılamıyor; son alınan takvim gösteriliyor.',
            updatedAt: nowMs,
          };
        } else {
          next = unavailable(
            'bridge-unreachable',
            `MT5 köprüsüne ulaşılamıyor (${msg.slice(0, 120)}).`,
            nowMs
          );
        }
      }
    }
    const key = calendarContentKey(next);
    const changed = key !== this.contentKey;
    this.snapshot = next;
    this.contentKey = key;
    if (next.status !== this.lastStatusLogged) {
      this.lastStatusLogged = next.status;
      this.opts.log?.(
        `[calendar] status: ${next.status}${next.available ? ` (${next.events.length} olay)` : ''}${
          next.reason && !next.available ? ` — ${next.reason}` : ''
        }`
      );
    }
    if (changed) this.opts.onChange(next);
    return next;
  }

  /** `GET /api/calendar` yanıtı: [from, to] aralığına kırpılmış anlık görüntü. */
  async query(fromSec: number, toSec: number): Promise<CalendarSnapshot> {
    const snap = this.snapshot ?? (await this.refresh());
    return {
      ...snap,
      from: fromSec,
      to: toSec,
      events: snap.events.filter((e) => e.time >= fromSec && e.time <= toSec),
    };
  }
}

/** Sorgu parametrelerini doğrula; hata metni veya {from,to} döner. */
export function parseCalendarQuery(
  rawFrom: unknown,
  rawTo: unknown,
  nowSec: number
): { from: number; to: number } | { error: string } {
  const parse = (v: unknown, def: number): number | null => {
    if (v === undefined || v === '') return def;
    const s = String(v);
    if (!/^\d{1,11}$/.test(s)) return null;
    return Number(s);
  };
  const from = parse(rawFrom, nowSec - 14 * 86_400);
  const to = parse(rawTo, nowSec + 14 * 86_400);
  if (from === null) return { error: 'Invalid from' };
  if (to === null) return { error: 'Invalid to' };
  if (to < from || to - from > CALENDAR_MAX_QUERY_RANGE_SEC) return { error: 'Invalid range' };
  return { from, to };
}
