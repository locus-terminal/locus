// [BACKTEST | 2026-11-29] Seans ekranı: geçmiş bir tarihten mum mum oynatılan grafik +
// emir paneli (market/limit/stop, SL/TP, risk %) + pozisyonlar + "Git" menüsü. FX Replay'in seans ekranı.
//
// Grafik: ana grafiğin kendisi (FullChartView) "dış veri kaynağı" moduyla kullanılır; böylece tüm çizim
// araçları, mıknatıs, göstergeler ve Long/Short pozisyon aracı burada da var. Mumları bu dosya verir
// (geçmiş + replay ilerledikçe yeni mumlar). Çizimler oturuma özel saklanır (ana grafiğe karışmaz).
import {
  createSeriesMarkers,
  LineStyle,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type MouseEventParams,
  type SeriesMarker,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts';
import { ArrowLeft, ChevronsRight, FastForward, Pause, Play, SkipForward, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SYMBOL_MAP, TIMEFRAME_SECONDS } from '../constants/symbols.ts';
import type { CandleBar, ChartDrawing, PositionDrawing, SymbolId, ThemeMode, Timeframe } from '../types/market.ts';
import { FullChartView, type ChartExternalFeed } from '../components/chart/FullChartView.tsx';
import { APPROX_DATA_START, loadFuture, loadHistory, barEnd } from './sessionData.ts';
import {
  closedBalance,
  closeTradeAt,
  distUnit,
  evaluateProp,
  nyParts,
  openPnl,
  pnlAtPrice,
  spreadPrice,
  stepTrade,
  stopPresets,
  tradingDayStart,
  validateOrder,
  type OrderDraft,
} from './sim.ts';
import { addTrade, newId, replaceSessionTrades, updateSession, useBacktestState } from './store.ts';
import type { BtSession, BtTrade, OrderType, TradeSide } from './types.ts';
import { DateTimeField } from './ui.tsx';
import { appStorage } from '../services/persist.ts';

// [BT-PANEL | arkadaş geri bildirimi 2026-11-29] Alttaki Pozisyonlar/Bekleyen/Geçmiş paneli, izleme
// listesindeki gibi üst kenarından sürüklenerek büyütülüp küçültülebilir; yükseklik saklanır.
const BOTTOM_PANEL_KEY = 'tv_bt_bottom_panel_height_v1';
const BOTTOM_PANEL_DEFAULT = 176;
const BOTTOM_PANEL_MIN = 72;
function clampBottomPanel(h: number): number {
  const max = Math.max(BOTTOM_PANEL_MIN, Math.round(window.innerHeight * 0.7));
  return Math.round(Math.max(BOTTOM_PANEL_MIN, Math.min(max, h)));
}
function readBottomPanelHeight(): number {
  try {
    const v = Number(appStorage.getItem(BOTTOM_PANEL_KEY));
    return Number.isFinite(v) && v > 0 ? clampBottomPanel(v) : BOTTOM_PANEL_DEFAULT;
  } catch {
    return BOTTOM_PANEL_DEFAULT;
  }
}

const SPEEDS = [
  { label: '1x', ms: 1000 },
  { label: '2x', ms: 500 },
  { label: '4x', ms: 250 },
  { label: '10x', ms: 100 },
  { label: '20x', ms: 50 },
];

const money = new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 });
const signedMoney = (v: number) => `${v >= 0 ? '+' : '−'}${money.format(Math.abs(v))}`;

function fmtNy(t: number, withDate = true): string {
  const p = nyParts(t);
  const hh = String(p.hour).padStart(2, '0');
  const mm = String(p.minute).padStart(2, '0');
  if (!withDate) return `${hh}:${mm}`;
  return `${String(p.day).padStart(2, '0')}.${String(p.month).padStart(2, '0')}.${String(p.year).slice(2)} ${hh}:${mm}`;
}

/** NY duvar saatini UTC sn'ye çevir. */
function nyWallToUtc(y: number, mo: number, d: number, h: number, mi: number): number {
  let guess = Date.UTC(y, mo - 1, d, h, mi) / 1000 + 5 * 3600;
  for (let i = 0; i < 3; i++) {
    const p = nyParts(guess);
    const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) / 1000;
    const want = Date.UTC(y, mo - 1, d, h, mi) / 1000;
    guess += want - asUtc;
  }
  return guess;
}

/** `after`dan sonraki ilk NY HH:MM anı (hafta sonu atlanır). */
function nextNyTime(after: number, h: number, mi: number): number {
  const p = nyParts(after);
  for (let dd = 0; dd < 10; dd++) {
    const base = new Date(Date.UTC(p.year, p.month - 1, p.day + dd));
    const t = nyWallToUtc(base.getUTCFullYear(), base.getUTCMonth() + 1, base.getUTCDate(), h, mi);
    const wd = nyParts(t).weekday;
    if (t > after && wd !== 'Sat' && !(wd === 'Sun' && h < 17) && !(wd === 'Fri' && h >= 17)) return t;
  }
  return after + 86400;
}

function cssVar(name: string, fallback: string): string {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

function currentTheme(): ThemeMode {
  return document.documentElement.classList.contains('dark') ? 'dark' : 'light';
}

function isPosition(d: ChartDrawing | null): d is PositionDrawing {
  return !!d && (d.type === 'long_position' || d.type === 'short_position');
}

type PickTarget = 'entry' | 'stop' | 'target' | null;
type LineField = 'entry' | 'stop' | 'target';
/** Grafikte sürüklenebilir çizgi: emir taslağı ya da açık/bekleyen işlem. */
type DragTarget = { kind: 'draft'; field: LineField } | { kind: 'trade'; id: string; field: LineField };

export function SessionView({ sessionId, onExit }: { sessionId: string; onExit: () => void }) {
  const st = useBacktestState();
  const session = st.sessions.find((s) => s.id === sessionId) ?? null;
  if (!session) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 text-sm text-[var(--tv-text-muted)]">
        Oturum bulunamadı.
        <button type="button" className="rounded bg-[var(--tv-accent)] px-3 py-1.5 text-white" onClick={onExit}>
          Geri dön
        </button>
      </div>
    );
  }
  return <SessionScreen key={session.id} session={session} onExit={onExit} />;
}

function SessionScreen({ session, onExit }: { session: BtSession; onExit: () => void }) {
  const st = useBacktestState();
  const trades = useMemo(() => st.trades.filter((t) => t.sessionId === session.id), [st.trades, session.id]);

  const symbol = session.activeSymbol;
  const tf = session.timeframe;
  const meta = SYMBOL_MAP[symbol];
  const decimals = meta?.decimals ?? 5;
  const spread = spreadPrice(symbol, session.spreadPips);
  const unit = distUnit(symbol);

  const wrapRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<'Candlestick', Time> | null>(null);
  const markersRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const linesRef = useRef<IPriceLine[]>([]);
  const [chartTick, setChartTick] = useState(0);
  const [bottomH, setBottomH] = useState<number>(readBottomPanelHeight);
  const bottomPanelRef = useRef<HTMLDivElement>(null);
  const saveBottomH = (h: number) => {
    setBottomH(h);
    try {
      appStorage.setItem(BOTTOM_PANEL_KEY, String(h));
    } catch {
      // yok say
    }
  };
  const startBottomResize = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const startY = e.clientY;
    const startH = bottomPanelRef.current?.offsetHeight ?? bottomH;
    let cur = startH;
    let raf = 0;
    const prevCursor = document.body.style.cursor;
    document.body.style.cursor = 'row-resize';
    // Sürükleme sırasında yalnız DOM yüksekliği değişir (React render yok); bırakınca state'e yazılır.
    const move = (ev: PointerEvent) => {
      cur = clampBottomPanel(startH + (startY - ev.clientY));
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        if (bottomPanelRef.current) bottomPanelRef.current.style.height = `${cur}px`;
      });
    };
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      if (raf) cancelAnimationFrame(raf);
      document.body.style.cursor = prevCursor;
      saveBottomH(cur);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };

  const visibleRef = useRef<CandleBar[]>([]);
  const loadedKeyRef = useRef<string | null>(null);
  const histCacheRef = useRef(new Map<string, Promise<CandleBar[]>>());
  const listenersRef = useRef(new Set<{ symbol: SymbolId; tf: Timeframe; cb: (b: CandleBar) => void }>());
  const futureRef = useRef<CandleBar[]>([]);
  const futureDoneRef = useRef(false);
  const loadingFutureRef = useRef<Promise<void> | null>(null);
  const curTimeRef = useRef(session.currentTime);
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const tradesRef = useRef<BtTrade[]>(trades);
  tradesRef.current = trades;
  const dayStartRef = useRef<{ day: number; equity: number }>({ day: 0, equity: session.balance });

  const [lastBar, setLastBar] = useState<CandleBar | null>(null);
  const [curTime, setCurTime] = useState(session.currentTime);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [speedIdx, setSpeedIdx] = useState(1);
  const [gotoOpen, setGotoOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  /**
   * Her sembolün son görülen fiyatı. Açık K/Z her işlemde KENDİ sembolünün fiyatıyla hesaplanır
   * (önceden NQ'ya geçince EURUSD işlemi NQ fiyatıyla hesaplanıp milyar dolar gösteriyordu).
   */
  const lastPxRef = useRef<Partial<Record<SymbolId, number>>>({});
  const openPlOf = (t: BtTrade): number => {
    const px = lastPxRef.current[t.symbol];
    return px === undefined ? 0 : openPnl(t, px, spreadPrice(t.symbol, sessionRef.current.spreadPips));
  };
  const [pick, setPick] = useState<PickTarget>(null);
  const pickRef = useRef<PickTarget>(null);
  pickRef.current = pick;
  const [selPos, setSelPos] = useState<PositionDrawing | null>(null);
  const [theme, setTheme] = useState<ThemeMode>(currentTheme);

  // ---------------------------------------------------------------- emir taslağı
  const [side, setSide] = useState<TradeSide>('long');
  const [orderType, setOrderType] = useState<OrderType>('market');
  const [entryStr, setEntryStr] = useState('');
  const [stopStr, setStopStr] = useState('');
  const [targetStr, setTargetStr] = useState('');
  const [riskStr, setRiskStr] = useState(String(session.riskPct));
  const [sizeStr, setSizeStr] = useState('10');
  const [bottomTab, setBottomTab] = useState<'open' | 'pending' | 'history'>('open');
  /** Sürüklenen işlem çizgisinin anlık fiyatı (bırakınca kaydedilir). */
  const [tradeDrag, setTradeDrag] = useState<{ id: string; field: LineField; price: number } | null>(null);

  const bid = lastBar?.close ?? null;

  // Tema değişirse grafiğe ilet.
  useEffect(() => {
    const obs = new MutationObserver(() => setTheme(currentTheme()));
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => obs.disconnect();
  }, []);

  // ---------------------------------------------------------------- veri kaynağı (grafiğe)
  /** Aynı sembol/TF/an için tek istek; grafik ve bu ekran aynı sözü paylaşır. */
  const getHistory = useCallback((sym: SymbolId, t: Timeframe): Promise<CandleBar[]> => {
    const key = `${sym}|${t}`;
    if (loadedKeyRef.current === key) return Promise.resolve(visibleRef.current.slice());
    const k2 = `${key}|${curTimeRef.current}`;
    let p = histCacheRef.current.get(k2);
    if (!p) {
      p = loadHistory(sym, t, curTimeRef.current);
      histCacheRef.current.set(k2, p);
      p.catch(() => histCacheRef.current.delete(k2));
    }
    return p.then((b) => b.slice());
  }, []);

  const feed: ChartExternalFeed = useMemo(
    () => ({
      key: `bt:${session.id}`,
      load: (sym, t) => getHistory(sym, t),
      subscribe: (sym, t, cb) => {
        const entry = { symbol: sym, tf: t, cb };
        listenersRef.current.add(entry);
        return () => {
          listenersRef.current.delete(entry);
        };
      },
      onChartReady: (chart, series) => {
        chartRef.current = chart;
        seriesRef.current = series;
        linesRef.current = [];
        markersRef.current = createSeriesMarkers(series, []);
        chart.subscribeClick((param: MouseEventParams) => {
          const target = pickRef.current;
          if (!target || !param.point) return;
          const price = series.coordinateToPrice(param.point.y);
          if (price === null) return;
          const d = SYMBOL_MAP[sessionRef.current.activeSymbol]?.decimals ?? 5;
          const v = Number(price).toFixed(d);
          if (target === 'entry') setEntryStr(v);
          if (target === 'stop') setStopStr(v);
          if (target === 'target') setTargetStr(v);
          setPick(null);
        });
        setChartTick((n) => n + 1);
      },
      onSelectedDrawingChange: (d) => setSelPos(isPosition(d) ? d : null),
    }),
    [session.id, getHistory]
  );

  const emitBars = (bars: readonly CandleBar[]) => {
    for (const l of listenersRef.current) {
      if (l.symbol !== symbol || l.tf !== tf) continue;
      for (const b of bars) l.cb(b);
    }
  };

  // ---------------------------------------------------------------- yardımcılar
  const persistTrades = useCallback((next: BtTrade[]) => {
    tradesRef.current = next;
    replaceSessionTrades(sessionRef.current.id, next);
  }, []);

  /** Bu sembolün açık/bekleyen işlemlerini eldeki mumlarla şu ana kadar yürüt (idempotent). */
  const catchUpTrades = useCallback(
    (bars: readonly CandleBar[]) => {
      const list = tradesRef.current;
      let changed = false;
      const next = list.map((t) => {
        if (t.symbol !== symbol || (t.status !== 'open' && t.status !== 'pending')) return t;
        let cur = t;
        for (const b of bars) {
          if (b.time < t.createdTime) continue;
          cur = stepTrade(cur, b, barEnd(b, tf), spread);
          if (cur.status === 'closed') break;
        }
        if (cur !== t) changed = true;
        return cur;
      });
      if (changed) persistTrades(next);
    },
    [persistTrades, spread, symbol, tf]
  );

  const ensureFuture = useCallback(async () => {
    if (futureRef.current.length > 50 || futureDoneRef.current) return;
    if (loadingFutureRef.current) return loadingFutureRef.current;
    const from = futureRef.current.length > 0 ? futureRef.current[futureRef.current.length - 1].time + 1 : curTimeRef.current;
    const p = (async () => {
      try {
        const more = await loadFuture(symbol, tf, from);
        const lastKnown = futureRef.current.length > 0 ? futureRef.current[futureRef.current.length - 1].time : -1;
        const fresh = more.filter((b) => b.time > lastKnown);
        if (fresh.length === 0) futureDoneRef.current = true;
        futureRef.current = [...futureRef.current, ...fresh];
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        loadingFutureRef.current = null;
      }
    })();
    loadingFutureRef.current = p;
    return p;
  }, [symbol, tf]);

  // ---------------------------------------------------------------- veri yükleme (sembol/TF değişince)
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setPlaying(false);
    futureRef.current = [];
    futureDoneRef.current = false;
    const now = curTimeRef.current;
    (async () => {
      try {
        const hist = await getHistory(symbol, tf);
        if (cancelled) return;
        visibleRef.current = hist;
        loadedKeyRef.current = `${symbol}|${tf}`;
        setLastBar(hist.length > 0 ? hist[hist.length - 1] : null);
        // Diğer TF/sembolde verilmiş ama bu sembolde henüz yürütülmemiş emirleri yakala.
        const oldest = tradesRef.current
          .filter((t) => t.symbol === symbol && (t.status === 'open' || t.status === 'pending'))
          .reduce((m, t) => Math.min(m, t.createdTime), Infinity);
        if (Number.isFinite(oldest)) catchUpTrades(hist.filter((b) => b.time >= oldest));
        const eq = closedBalance(sessionRef.current, tradesRef.current);
        dayStartRef.current = { day: tradingDayStart(now), equity: eq };
        await ensureFuture();
        if (cancelled) return;
        if (hist.length === 0)
          setError(
            `Bu tarih için ${tf} verisi yok. MT5'te ${tf} geçmişi yaklaşık ${APPROX_DATA_START[tf] ?? '?'} tarihinden başlıyor; daha büyük bir zaman dilimi seç (1h/4h 2012'ye kadar gider).`
          );
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
      loadedKeyRef.current = null;
    };
  }, [symbol, tf, catchUpTrades, ensureFuture, getHistory]);

  // ---------------------------------------------------------------- ilerleme
  const finishSession = useCallback(
    (status: 'passed' | 'failed' | 'finished', reason: string) => {
      setPlaying(false);
      const last = visibleRef.current[visibleRef.current.length - 1];
      if (last) {
        const t = curTimeRef.current;
        lastPxRef.current[sessionRef.current.activeSymbol] = last.close;
        const next = tradesRef.current.map((tr) =>
          tr.status === 'open' || tr.status === 'pending'
            ? closeTradeAt(
                tr,
                lastPxRef.current[tr.symbol] ?? tr.entryPrice,
                spreadPrice(tr.symbol, sessionRef.current.spreadPips),
                t,
                'session-end'
              )
            : tr
        );
        persistTrades(next);
      }
      updateSession(sessionRef.current.id, { status });
      setNotice(reason);
    },
    [persistTrades, spread]
  );

  /** `n` mum ya da `until` anına kadar ilerle. Döner: ilerlenen mum sayısı. */
  const advance = useCallback(
    async (opts: { n?: number; until?: number }) => {
      const s = sessionRef.current;
      if (s.status !== 'active') return 0;
      const target = opts.until ?? null;
      let remaining = opts.n ?? (target !== null ? 200000 : 1);
      let steps = 0;
      let list = tradesRef.current;
      let changed = false;
      const added: CandleBar[] = [];
      const sec = TIMEFRAME_SECONDS[tf];
      while (remaining > 0) {
        if (futureRef.current.length === 0) {
          await ensureFuture();
          if (futureRef.current.length === 0) {
            setNotice('Veri sonu: daha ileri mum yok.');
            break;
          }
        }
        const bar = futureRef.current.shift()!;
        const end = bar.time + sec;
        if (s.endTime !== null && end > s.endTime) {
          futureRef.current.unshift(bar);
          finishSession('finished', 'Oturum bitiş tarihine ulaşıldı.');
          break;
        }
        visibleRef.current.push(bar);
        added.push(bar);
        curTimeRef.current = end;
        list = list.map((t) => {
          if (t.symbol !== symbol || (t.status !== 'open' && t.status !== 'pending')) return t;
          if (bar.time < t.createdTime) return t;
          const n2 = stepTrade(t, bar, end, spread);
          if (n2 !== t) changed = true;
          return n2;
        });
        if (s.prop) {
          const bal = closedBalance(s, list);
          lastPxRef.current[symbol] = bar.close;
          const eq = bal + list.reduce((a, t) => a + openPlOf(t), 0);
          const day = tradingDayStart(end);
          if (day !== dayStartRef.current.day) dayStartRef.current = { day, equity: eq };
          const ps = evaluateProp(s, list, eq, dayStartRef.current.equity);
          if (ps.state !== 'active') {
            if (changed) persistTrades(list);
            changed = false;
            finishSession(ps.state, ps.state === 'passed' ? `Tebrikler! ${ps.reason}.` : `Challenge kaybedildi: ${ps.reason}.`);
            break;
          }
        }
        steps += 1;
        remaining -= 1;
        if (target !== null && end >= target) break;
        if (futureRef.current.length < 50) void ensureFuture();
      }
      if (changed) persistTrades(list);
      if (added.length > 0) {
        emitBars(added);
        setLastBar(added[added.length - 1]);
        setCurTime(curTimeRef.current);
        updateSession(s.id, { currentTime: curTimeRef.current });
      }
      return steps;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ensureFuture, finishSession, persistTrades, spread, symbol, tf]
  );

  // Oynat
  useEffect(() => {
    if (!playing) return;
    let busy = false;
    const id = window.setInterval(() => {
      if (busy) return;
      busy = true;
      void advance({ n: 1 }).then((n) => {
        busy = false;
        if (n === 0) setPlaying(false);
      });
    }, SPEEDS[speedIdx].ms);
    return () => window.clearInterval(id);
  }, [playing, speedIdx, advance]);

  // Harcanan süre
  useEffect(() => {
    const started = Date.now();
    return () => {
      const s = sessionRef.current;
      updateSession(s.id, { timeSpentMs: s.timeSpentMs + (Date.now() - started) });
    };
  }, []);

  // Klavye: Shift+→ bir mum, Space oynat/durdur
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const tag = el?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el?.isContentEditable) return;
      if (e.key === 'ArrowRight' && e.shiftKey) {
        e.preventDefault();
        void advance({ n: 1 });
      } else if (e.code === 'Space') {
        e.preventDefault();
        setPlaying((p) => !p);
      } else if (e.key === 'Escape') {
        setPick(null);
        setGotoOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [advance]);

  // ---------------------------------------------------------------- emir
  const hasStop = stopStr.trim() !== '';
  const draft: OrderDraft = useMemo(
    () => ({
      side,
      orderType,
      entryPrice: Number(entryStr),
      stopPrice: stopStr.trim() === '' ? null : Number(stopStr),
      targetPrice: targetStr.trim() === '' ? null : Number(targetStr),
      riskPct: Number(riskStr),
    }),
    [side, orderType, entryStr, stopStr, targetStr, riskStr]
  );

  const balance = closedBalance(session, trades);
  if (bid !== null) lastPxRef.current[symbol] = bid;
  const openPl = trades.reduce((a, t) => a + openPlOf(t), 0);
  const equity = balance + openPl;

  const check = bid === null ? null : validateOrder(draft, bid, spread);
  const riskAmount = balance * ((Number(riskStr) || 0) / 100);
  const sizePerUnit = Number(sizeStr);
  const previewEntry = check && check.ok ? check.entry : null;
  /** Taslağın fiyat birimi başına $'ı (stoplu: risk / mesafe; stopsuz: $/birim ÷ birim). */
  const draftUnits = (entry: number, stop: number | null): number =>
    stop !== null ? (Math.abs(entry - stop) > 0 ? riskAmount / Math.abs(entry - stop) : 0) : sizePerUnit > 0 ? sizePerUnit / unit.size : 0;
  const rr =
    previewEntry !== null && draft.targetPrice !== null && draft.stopPrice !== null
      ? Math.abs(draft.targetPrice - previewEntry) / Math.abs(previewEntry - draft.stopPrice)
      : null;

  const resetDraft = () => {
    setEntryStr('');
    setStopStr('');
    setTargetStr('');
  };

  /** Taslaktan işlem oluştur (panel ya da pozisyon aracı). */
  const submitOrder = (d: OrderDraft): boolean => {
    if (bid === null) return false;
    if (sessionRef.current.status !== 'active') {
      setNotice('Oturum bitti; yeni emir verilemez.');
      return false;
    }
    const c = validateOrder(d, bid, spread);
    if (!c.ok) {
      setNotice(c.error);
      return false;
    }
    if (d.stopPrice === null && !(sizePerUnit > 0)) {
      setNotice(`Stopsuz işlem için büyüklük ($ / ${unit.label}) gir.`);
      return false;
    }
    const entry = c.entry;
    const units = draftUnits(entry, d.stopPrice);
    const risk = d.stopPrice !== null ? riskAmount : 0;
    const t: BtTrade = {
      id: newId('trd'),
      sessionId: session.id,
      symbol,
      side: d.side,
      orderType: d.orderType,
      status: d.orderType === 'market' ? 'open' : 'pending',
      createdTime: curTimeRef.current,
      entryPrice: entry,
      entryTime: d.orderType === 'market' ? curTimeRef.current : null,
      stopPrice: d.stopPrice,
      targetPrice: d.targetPrice,
      riskAmount: risk,
      unitsPerPrice: units,
      exitTime: null,
      exitPrice: null,
      exitReason: null,
      pnl: 0,
      rMultiple: 0,
      commission: session.commission,
      bestPrice: d.orderType === 'market' ? entry : null,
      notes: '',
      tags: [],
      createdAt: Date.now(),
    };
    addTrade(t);
    const kind = d.orderType === 'market' ? 'açıldı' : `${d.orderType} emri verildi`;
    setNotice(`${d.side === 'long' ? 'Alış' : 'Satış'} ${kind} · ${d.stopPrice !== null ? `risk ${money.format(risk)}` : `stopsuz, ${sizePerUnit} $/${unit.label}`}`);
    return true;
  };

  const placeOrder = () => {
    if (submitOrder(draft)) resetDraft();
  };

  /** Pozisyon aracından emir: market ya da araçtaki giriş fiyatından limit/stop. */
  const orderFromTool = (pos: PositionDrawing, mode: 'market' | 'pending') => {
    if (bid === null) return;
    const s: TradeSide = pos.type === 'long_position' ? 'long' : 'short';
    const ask = bid + spread;
    let ot: OrderType = 'market';
    if (mode === 'pending') {
      if (s === 'long') ot = pos.entryPrice < ask ? 'limit' : 'stop';
      else ot = pos.entryPrice > bid ? 'limit' : 'stop';
    }
    submitOrder({
      side: s,
      orderType: ot,
      entryPrice: pos.entryPrice,
      stopPrice: pos.stopPrice,
      targetPrice: pos.targetPrice,
      riskPct: Number(riskStr),
    });
  };

  /** SL'yi mesafeden doldur (forex pip, diğerleri puan). */
  const refPrice = () => (bid === null ? null : orderType === 'market' ? (side === 'long' ? bid + spread : bid) : Number(entryStr) || bid);
  const fillStopByDist = (n: number) => {
    const ref = refPrice();
    if (ref === null) return;
    const d = n * unit.size;
    setStopStr((side === 'long' ? ref - d : ref + d).toFixed(decimals));
  };
  const fillTargetByRR = (k: number) => {
    const ref = refPrice();
    const stop = Number(stopStr);
    if (ref === null || !hasStop || !Number.isFinite(stop) || stop <= 0) return;
    const d = Math.abs(ref - stop) * k;
    setTargetStr((side === 'long' ? ref + d : ref - d).toFixed(decimals));
  };

  const closeTrade = (t: BtTrade) => {
    if (bid === null) return;
    persistTrades(tradesRef.current.map((x) => (x.id === t.id ? closeTradeAt(x, bid, spread, curTimeRef.current) : x)));
  };
  const moveToBreakeven = (t: BtTrade) => {
    persistTrades(tradesRef.current.map((x) => (x.id === t.id ? { ...x, stopPrice: x.entryPrice } : x)));
  };
  const closeAll = () => {
    if (bid === null) return;
    persistTrades(
      tradesRef.current.map((x) =>
        x.symbol === symbol && (x.status === 'open' || x.status === 'pending') ? closeTradeAt(x, bid, spread, curTimeRef.current) : x
      )
    );
  };

  // ---------------------------------------------------------------- grafikte çizgiler (sürüklenebilir)
  /** Grafikteki fiyat çizgileri; `drag` hedefi olanlar elle çekilebilir. */
  type LineSpec = { price: number; color: string; title: string; style: LineStyle; drag?: DragTarget };
  const lineSpecs: LineSpec[] = useMemo(() => {
    const up = cssVar('--tv-up', '#089981');
    const down = cssVar('--tv-down', '#f23645');
    const accent = cssVar('--tv-accent', '#2962ff');
    const out: LineSpec[] = [];
    const fmtDist = (a: number, b: number) => `${(Math.abs(a - b) / unit.size).toFixed(1)} ${unit.label}`;
    for (const t0 of trades) {
      if (t0.symbol !== symbol || (t0.status !== 'open' && t0.status !== 'pending')) continue;
      const t = tradeDrag && tradeDrag.id === t0.id ? applyField(t0, tradeDrag.field, tradeDrag.price) : t0;
      const pl = bid !== null ? openPnl(t, bid, spread) : 0;
      const label =
        t.status === 'open' ? `${t.side === 'long' ? 'Long' : 'Short'} ${signedMoney(pl)}` : `${t.side === 'long' ? 'Buy' : 'Sell'} ${t.orderType}`;
      out.push({
        price: t.entryPrice,
        color: t.status === 'open' ? accent : '#9e9e9e',
        title: label,
        style: t.status === 'open' ? LineStyle.Solid : LineStyle.Dashed,
        drag: t.status === 'pending' ? { kind: 'trade', id: t.id, field: 'entry' } : undefined,
      });
      if (t.stopPrice !== null)
        out.push({
          price: t.stopPrice,
          color: down,
          title: `SL ${signedMoney(pnlAtPrice(t, t.stopPrice))} · ${fmtDist(t.entryPrice, t.stopPrice)}`,
          style: LineStyle.Dashed,
          drag: { kind: 'trade', id: t.id, field: 'stop' },
        });
      if (t.targetPrice !== null)
        out.push({
          price: t.targetPrice,
          color: up,
          title: `TP ${signedMoney(pnlAtPrice(t, t.targetPrice))} · ${fmtDist(t.entryPrice, t.targetPrice)}`,
          style: LineStyle.Dashed,
          drag: { kind: 'trade', id: t.id, field: 'target' },
        });
    }
    // Emir önizlemesi (taslak)
    if (previewEntry !== null) {
      const u = draftUnits(previewEntry, draft.stopPrice);
      const dir = side === 'long' ? 1 : -1;
      const plAt = (p: number) => (p - previewEntry) * dir * u - session.commission;
      if (draft.stopPrice !== null && Number.isFinite(draft.stopPrice) && draft.stopPrice > 0)
        out.push({
          price: draft.stopPrice,
          color: down,
          title: `SL ${signedMoney(plAt(draft.stopPrice))} · ${fmtDist(previewEntry, draft.stopPrice)}`,
          style: LineStyle.Dotted,
          drag: { kind: 'draft', field: 'stop' },
        });
      if (draft.targetPrice !== null && Number.isFinite(draft.targetPrice))
        out.push({
          price: draft.targetPrice,
          color: up,
          title: `TP ${signedMoney(plAt(draft.targetPrice))}${rr !== null ? ` · ${rr.toFixed(2)}R` : ''}`,
          style: LineStyle.Dotted,
          drag: { kind: 'draft', field: 'target' },
        });
      if (orderType !== 'market')
        out.push({ price: previewEntry, color: '#9e9e9e', title: 'Giriş ?', style: LineStyle.Dotted, drag: { kind: 'draft', field: 'entry' } });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trades, symbol, bid, spread, previewEntry, draft, orderType, side, tradeDrag, riskAmount, sizePerUnit, rr, session.commission, unit]);
  const lineSpecsRef = useRef(lineSpecs);
  lineSpecsRef.current = lineSpecs;

  useEffect(() => {
    const series = seriesRef.current;
    if (!series) return;
    for (const l of linesRef.current) {
      try {
        series.removePriceLine(l);
      } catch {
        /* grafik yenilendi */
      }
    }
    linesRef.current = lineSpecs.map((s) =>
      series.createPriceLine({ price: s.price, color: s.color, lineWidth: s.drag ? 2 : 1, lineStyle: s.style, axisLabelVisible: true, title: s.title })
    );
  }, [lineSpecs, chartTick]);

  // Giriş/çıkış işaretleri
  useEffect(() => {
    const up = cssVar('--tv-up', '#089981');
    const down = cssVar('--tv-down', '#f23645');
    const sec = TIMEFRAME_SECONDS[tf];
    const markers: SeriesMarker<Time>[] = [];
    for (const t of trades) {
      if (t.symbol !== symbol) continue;
      if (t.entryTime !== null) {
        markers.push({
          time: (t.entryTime - (t.orderType === 'market' ? sec : 0)) as UTCTimestamp,
          position: t.side === 'long' ? 'belowBar' : 'aboveBar',
          color: t.side === 'long' ? up : down,
          shape: t.side === 'long' ? 'arrowUp' : 'arrowDown',
          text: t.side === 'long' ? 'L' : 'S',
        });
      }
      if (t.status === 'closed' && t.exitTime !== null) {
        markers.push({
          time: (t.exitTime - sec) as UTCTimestamp,
          position: t.side === 'long' ? 'aboveBar' : 'belowBar',
          color: t.pnl >= 0 ? up : down,
          shape: 'circle',
          text: t.stopPrice !== null ? `${t.rMultiple >= 0 ? '+' : ''}${t.rMultiple.toFixed(1)}R` : signedMoney(t.pnl),
        });
      }
    }
    const first = visibleRef.current[0]?.time ?? 0;
    const aligned = markers
      .map((m) => ({ ...m, time: (Math.floor(Number(m.time) / sec) * sec) as UTCTimestamp }))
      .filter((m) => visibleRef.current.length > 0 && Number(m.time) >= first && Number(m.time) <= (lastBar?.time ?? 0))
      .sort((a, b) => Number(a.time) - Number(b.time));
    markersRef.current?.setMarkers(aligned);
  }, [trades, symbol, tf, lastBar, chartTick]);

  // ---------------------------------------------------------------- SL/TP/giriş çizgisini fareyle çekme
  const dragRef = useRef<DragTarget | null>(null);
  const hoverCursorRef = useRef(false);

  const hitLine = (clientX: number, clientY: number): DragTarget | null => {
    const chart = chartRef.current;
    const series = seriesRef.current;
    if (!chart || !series) return null;
    const el = chart.chartElement();
    const r = el.getBoundingClientRect();
    const x = clientX - r.left;
    const y = clientY - r.top;
    const paneH = r.height - chart.timeScale().height();
    if (x < 0 || x > r.width || y < 0 || y > paneH) return null;
    let best: { d: number; t: DragTarget } | null = null;
    for (const s of lineSpecsRef.current) {
      if (!s.drag) continue;
      const c = series.priceToCoordinate(s.price);
      if (c === null) continue;
      const d = Math.abs(c - y);
      if (d <= 6 && (!best || d < best.d)) best = { d, t: s.drag };
    }
    return best?.t ?? null;
  };

  const priceAtY = (clientY: number): number | null => {
    const chart = chartRef.current;
    const series = seriesRef.current;
    if (!chart || !series) return null;
    const r = chart.chartElement().getBoundingClientRect();
    const p = series.coordinateToPrice(clientY - r.top);
    return p === null ? null : Number(Number(p).toFixed(decimals));
  };

  const onPointerDownCapture = (e: React.PointerEvent) => {
    if (e.button !== 0 || pick) return;
    const t = hitLine(e.clientX, e.clientY);
    if (!t) return;
    e.stopPropagation();
    e.preventDefault();
    dragRef.current = t;
    document.body.style.cursor = 'ns-resize';
    const move = (ev: PointerEvent) => {
      const p = priceAtY(ev.clientY);
      const cur = dragRef.current;
      if (p === null || !cur) return;
      if (cur.kind === 'draft') {
        const v = p.toFixed(decimals);
        if (cur.field === 'stop') setStopStr(v);
        if (cur.field === 'target') setTargetStr(v);
        if (cur.field === 'entry') setEntryStr(v);
      } else {
        setTradeDrag({ id: cur.id, field: cur.field, price: p });
      }
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      document.body.style.cursor = '';
      const cur = dragRef.current;
      dragRef.current = null;
      if (cur && cur.kind === 'trade') {
        const p = priceAtY(ev.clientY);
        setTradeDrag(null);
        if (p !== null) {
          persistTrades(tradesRef.current.map((x) => (x.id === cur.id ? applyField(x, cur.field, p) : x)));
          setNotice(cur.field === 'stop' ? 'Stop taşındı.' : cur.field === 'target' ? 'Hedef taşındı.' : 'Emir fiyatı taşındı.');
        }
      }
    };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
  };
  /** Grafiğin kendi mousedown'ı (kaydırma) sürükleme sırasında çalışmasın. */
  const onMouseDownCapture = (e: React.MouseEvent) => {
    if (dragRef.current) {
      e.stopPropagation();
      e.preventDefault();
    }
  };
  const onPointerMoveCapture = (e: React.PointerEvent) => {
    if (dragRef.current) return;
    const el = chartRef.current?.chartElement();
    if (!el) return;
    const near = !pick && hitLine(e.clientX, e.clientY) !== null;
    if (near !== hoverCursorRef.current) {
      hoverCursorRef.current = near;
      el.style.cursor = near ? 'ns-resize' : '';
    }
  };

  // ---------------------------------------------------------------- Git menüsü
  const goto = async (kind: 'day' | 'asia' | 'london' | 'ny' | 'nyopen' | 'hour' | 'date' | 'time', dateStr?: string) => {
    const now = curTimeRef.current;
    let until = now;
    if (kind === 'time') {
      // Özel saat (NY): "9:30", "09.30", "0930" hepsi kabul.
      const m = /^\s*(\d{1,2})\s*[:.]?\s*(\d{2})\s*$/.exec(dateStr ?? '');
      const hh = m ? Number(m[1]) : NaN;
      const mm = m ? Number(m[2]) : NaN;
      if (!(hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59)) {
        setNotice('Saati SS:DD biçiminde yaz (ör. 09:30).');
        return;
      }
      until = nextNyTime(now, hh, mm);
      try {
        localStorage.setItem('bt.gotoTime', `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`);
      } catch {
        /* yok say */
      }
    }
    if (kind === 'date') {
      const t = dateStr ? Math.floor(new Date(dateStr).getTime() / 1000) : NaN;
      if (!Number.isFinite(t) || t <= now) {
        setNotice('Yalnız ileri bir tarihe gidilebilir.');
        return;
      }
      until = t;
    }
    setGotoOpen(false);
    setPlaying(false);
    if (kind === 'day') until = nextNyTime(now, 17, 0);
    if (kind === 'asia') until = nextNyTime(now, 20, 0);
    if (kind === 'london') until = nextNyTime(now, 2, 0);
    if (kind === 'ny') until = nextNyTime(now, 7, 0);
    if (kind === 'nyopen') until = nextNyTime(now, 9, 30);
    if (kind === 'hour') until = now + 3600;
    setNotice('İlerleniyor…');
    const n = await advance({ until });
    setNotice(n > 0 ? `${n} mum ilerlendi → ${fmtNy(curTimeRef.current)} (NY)` : null);
  };
  const [gotoDate, setGotoDate] = useState('');
  const [gotoTime, setGotoTime] = useState(() => {
    try {
      return localStorage.getItem('bt.gotoTime') ?? '09:30';
    } catch {
      return '09:30';
    }
  });

  // ---------------------------------------------------------------- görünüm
  const openTrades = trades.filter((t) => t.status === 'open');
  const pendingTrades = trades.filter((t) => t.status === 'pending');
  const history = trades.filter((t) => t.status === 'closed' || t.status === 'cancelled').slice().reverse();
  const propStatus = session.prop ? evaluateProp(session, trades, equity, dayStartRef.current.equity) : null;
  const ended = session.status !== 'active';

  const setSymbol = (s: SymbolId) => {
    const symbols = sessionRef.current.symbols.includes(s) ? sessionRef.current.symbols : [...sessionRef.current.symbols, s];
    updateSession(session.id, { activeSymbol: s, symbols });
  };
  const setTf = (t: Timeframe) => updateSession(session.id, { timeframe: t });

  const posSide: TradeSide | null = selPos ? (selPos.type === 'long_position' ? 'long' : 'short') : null;
  const posPendingLabel =
    selPos && bid !== null && posSide
      ? posSide === 'long'
        ? selPos.entryPrice < bid + spread
          ? 'Buy limit'
          : 'Buy stop'
        : selPos.entryPrice > bid
          ? 'Sell limit'
          : 'Sell stop'
      : '';

  return (
    <div className="flex h-full w-full flex-col bg-[var(--tv-bg)] text-[var(--tv-text)]">
      {/* Üst çubuk */}
      <div className="flex h-11 shrink-0 items-center gap-2 border-b border-[var(--tv-border)] px-2 text-xs">
        <button
          type="button"
          onClick={onExit}
          className="flex items-center gap-1 rounded px-2 py-1 text-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)]"
          title="Oturumlara dön"
        >
          <ArrowLeft className="h-4 w-4" /> Oturumlar
        </button>
        <div className="mx-1 h-5 w-px bg-[var(--tv-border)]" />
        <span className="max-w-[180px] truncate font-semibold">{session.name}</span>
        {session.kind === 'prop' && <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] text-amber-400">Prop</span>}
        <div className="mx-1 h-5 w-px bg-[var(--tv-border)]" />
        {session.symbols.map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => setSymbol(s)}
            className={`rounded px-2 py-1 ${s === symbol ? 'bg-[var(--tv-elevated)] text-[var(--tv-accent)]' : 'text-[var(--tv-text-muted)] hover:text-[var(--tv-text)]'}`}
          >
            {s}
          </button>
        ))}
        <span className="ml-2 text-[var(--tv-text-muted)]">
          {fmtNy(curTime)} NY
          {bid !== null && (
            <>
              {' '}
              · Bid <b className="text-[var(--tv-text)]">{bid.toFixed(decimals)}</b>
              {spread > 0 && <> · Ask {(bid + spread).toFixed(decimals)}</>}
            </>
          )}
        </span>
        <div className="ml-auto flex items-center gap-4 pr-2">
          <Stat label="Bakiye" value={money.format(balance)} />
          <Stat label="Varlık" value={money.format(equity)} />
          <Stat label="Açık K/Z" value={money.format(openPl)} tone={openPl > 0 ? 'up' : openPl < 0 ? 'down' : undefined} />
          <Stat
            label="Toplam"
            value={`${(((balance - session.balance) / session.balance) * 100).toFixed(2)}%`}
            tone={balance >= session.balance ? 'up' : 'down'}
          />
        </div>
      </div>

      {propStatus && session.prop && (
        <div className="flex shrink-0 items-center gap-4 border-b border-[var(--tv-border)] px-3 py-1 text-[11px] text-[var(--tv-text-muted)]">
          <span className="font-semibold text-amber-400">Prop kuralları</span>
          <span>
            Hedef: {money.format(propStatus.targetBalance)} (+{session.prop.profitTargetPct}%)
          </span>
          <span>
            Günlük taban: {money.format(propStatus.dailyFloor)} (−{session.prop.maxDailyLossPct}%)
          </span>
          <span>
            Toplam taban: {money.format(propStatus.totalFloor)} (−{session.prop.maxTotalLossPct}%)
          </span>
          <span className="ml-auto">
            Durum:{' '}
            <b
              className={
                session.status === 'failed' ? 'text-[var(--tv-down)]' : session.status === 'passed' ? 'text-[var(--tv-up)]' : 'text-[var(--tv-text)]'
              }
            >
              {session.status === 'failed' ? 'Kaybedildi' : session.status === 'passed' ? 'Geçti' : 'Devam ediyor'}
            </b>
          </span>
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        {/* Grafik + replay çubuğu + pozisyonlar */}
        <div className="flex min-w-0 flex-1 flex-col">
          <div
            ref={wrapRef}
            className="relative flex min-h-0 flex-1 flex-col"
            onPointerDownCapture={onPointerDownCapture}
            onMouseDownCapture={onMouseDownCapture}
            onPointerMoveCapture={onPointerMoveCapture}
          >
            <FullChartView
              symbol={symbol}
              timeframe={tf}
              timezone="America/New_York"
              theme={theme}
              isWatchlistOpen={false}
              onTimeframeChange={setTf}
              onTimezoneChange={() => undefined}
              onSymbolChange={setSymbol}
              onOpenOverview={() => undefined}
              onBackToSummary={onExit}
              externalFeed={feed}
            />
            {pick && (
              <div className="pointer-events-none absolute left-1/2 top-12 z-40 -translate-x-1/2 rounded bg-[var(--tv-accent)] px-3 py-1 text-xs text-white">
                {pick === 'stop' ? 'Stop' : pick === 'target' ? 'Hedef' : 'Giriş'} için grafikte bir fiyata tıkla (Esc iptal)
              </div>
            )}
            {selPos && posSide && !ended && (
              <div className="absolute bottom-12 left-1/2 z-40 flex -translate-x-1/2 items-center gap-2 rounded-lg border border-[var(--tv-border)] bg-[var(--tv-panel)] px-3 py-2 text-xs shadow-xl">
                <span className={posSide === 'long' ? 'font-semibold text-[var(--tv-up)]' : 'font-semibold text-[var(--tv-down)]'}>
                  {posSide === 'long' ? 'Long' : 'Short'} aracı
                </span>
                <span className="text-[var(--tv-text-muted)]">
                  Giriş {selPos.entryPrice.toFixed(decimals)} · SL {selPos.stopPrice.toFixed(decimals)} · TP {selPos.targetPrice.toFixed(decimals)}
                </span>
                <button
                  type="button"
                  onClick={() => orderFromTool(selPos, 'market')}
                  className={`rounded px-2.5 py-1 font-semibold text-white ${posSide === 'long' ? 'bg-[var(--tv-up)]' : 'bg-[var(--tv-down)]'}`}
                  title="Şu anki fiyattan aç; SL/TP araçtaki gibi"
                >
                  {posSide === 'long' ? 'Buy' : 'Sell'} piyasadan
                </button>
                <button
                  type="button"
                  onClick={() => orderFromTool(selPos, 'pending')}
                  className="rounded border border-[var(--tv-border)] px-2.5 py-1 font-semibold hover:bg-[var(--tv-elevated)]"
                  title="Araçtaki giriş fiyatına bekleyen emir (fiyatın altı/üstüne göre limit ya da stop)"
                >
                  {posPendingLabel}
                </button>
              </div>
            )}
            {(loading || error) && (
              <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center bg-black/40 text-sm">
                {loading ? 'Mumlar yükleniyor…' : <span className="max-w-md text-center text-[var(--tv-down)]">{error}</span>}
              </div>
            )}
            {ended && (
              <div className="absolute bottom-10 left-1/2 z-30 -translate-x-1/2 rounded border border-[var(--tv-border)] bg-[var(--tv-panel)] px-4 py-2 text-xs">
                Oturum bitti ({session.status === 'passed' ? 'geçti' : session.status === 'failed' ? 'kaybedildi' : 'tamamlandı'}). İşlemler Trades ve
                Analytics'te.
              </div>
            )}
          </div>

          {/* Replay çubuğu */}
          <div className="flex h-10 shrink-0 items-center gap-1 border-t border-[var(--tv-border)] px-2 text-xs">
            <IconBtn title={playing ? 'Durdur (Space)' : 'Oynat (Space)'} onClick={() => setPlaying((p) => !p)} disabled={ended || loading}>
              {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
            </IconBtn>
            <IconBtn title="Bir mum ileri (Shift+→)" onClick={() => void advance({ n: 1 })} disabled={ended || loading}>
              <SkipForward className="h-4 w-4" />
            </IconBtn>
            <IconBtn title="10 mum ileri" onClick={() => void advance({ n: 10 })} disabled={ended || loading}>
              <ChevronsRight className="h-4 w-4" />
            </IconBtn>
            <div className="mx-1 flex items-center gap-0.5 rounded bg-[var(--tv-elevated)] p-0.5">
              {SPEEDS.map((s, i) => (
                <button
                  key={s.label}
                  type="button"
                  onClick={() => setSpeedIdx(i)}
                  className={`rounded px-1.5 py-0.5 ${i === speedIdx ? 'bg-[var(--tv-accent)] text-white' : 'text-[var(--tv-text-muted)]'}`}
                >
                  {s.label}
                </button>
              ))}
            </div>
            <div className="relative">
              <button
                type="button"
                onClick={() => setGotoOpen((o) => !o)}
                disabled={ended || loading}
                className="flex items-center gap-1 rounded px-2 py-1 text-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)] disabled:opacity-40"
              >
                <FastForward className="h-4 w-4" /> Git
              </button>
              {gotoOpen && (
                <div className="absolute bottom-9 left-0 z-50 w-72 rounded border border-[var(--tv-border)] bg-[var(--tv-panel)] p-1 shadow-xl">
                  <GotoItem label="Sonraki gün açılışı (17:00 NY)" onClick={() => void goto('day')} />
                  <GotoItem label="Asya (20:00 NY)" onClick={() => void goto('asia')} />
                  <GotoItem label="Londra (02:00 NY)" onClick={() => void goto('london')} />
                  <GotoItem label="New York (07:00 NY)" onClick={() => void goto('ny')} />
                  <GotoItem label="NY açılış (09:30 NY)" onClick={() => void goto('nyopen')} />
                  <GotoItem label="+1 saat" onClick={() => void goto('hour')} />
                  <div className="mt-1 border-t border-[var(--tv-border)] px-1 pt-1.5">
                    <div className="mb-1 text-[10px] text-[var(--tv-text-muted)]">Özel saat (NY) — bir sonraki bu saate atlar</div>
                    <div className="flex items-center gap-1">
                      <input
                        value={gotoTime}
                        onChange={(e) => setGotoTime(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') void goto('time', gotoTime);
                        }}
                        placeholder="09:30"
                        inputMode="numeric"
                        className="min-w-0 flex-1 rounded border border-[var(--tv-border)] bg-[var(--tv-bg)] px-1.5 py-0.5 text-[11px]"
                      />
                      <button type="button" className="rounded bg-[var(--tv-accent)] px-2 py-0.5 text-white" onClick={() => void goto('time', gotoTime)}>
                        Atla
                      </button>
                    </div>
                  </div>
                  <div className="mt-1.5 px-1">
                    <div className="mb-1 text-[10px] text-[var(--tv-text-muted)]">Tarihe git (yerel saat)</div>
                    <div className="flex items-center gap-1">
                      <DateTimeField value={gotoDate} onChange={setGotoDate} compact />
                      <button type="button" className="rounded bg-[var(--tv-accent)] px-2 py-0.5 text-white" onClick={() => void goto('date', gotoDate)}>
                        Atla
                      </button>
                    </div>
                  </div>
                  <div className="px-1 pt-1.5 text-[10px] text-[var(--tv-text-muted)]">Yalnız ileri gider; aradaki mumlarda emirler işlenir.</div>
                </div>
              )}
            </div>
            {notice && (
              <span className="ml-2 truncate text-[var(--tv-text-muted)]">
                {notice}
                <button type="button" className="ml-1 align-middle" onClick={() => setNotice(null)} title="Kapat">
                  <X className="inline h-3 w-3" />
                </button>
              </span>
            )}
            <span className="ml-auto text-[10px] text-[var(--tv-text-muted)]">
              Aynı mumda SL ve TP → SL sayılır · Spread {session.spreadPips} pip · Komisyon {money.format(session.commission)}
            </span>
          </div>

          {/* Pozisyonlar */}
          <div
            ref={bottomPanelRef}
            style={{ height: bottomH }}
            className="relative flex shrink-0 flex-col border-t border-[var(--tv-border)] text-xs"
          >
            <div
              role="separator"
              aria-orientation="horizontal"
              aria-label="Alt panel yüksekliği"
              title="Sürükle: büyüt / küçült · çift tık: varsayılan"
              onPointerDown={startBottomResize}
              onDoubleClick={() => {
                if (bottomPanelRef.current) bottomPanelRef.current.style.height = `${BOTTOM_PANEL_DEFAULT}px`;
                saveBottomH(BOTTOM_PANEL_DEFAULT);
              }}
              className="absolute inset-x-0 -top-1 z-20 h-2 cursor-row-resize transition-colors hover:bg-[var(--tv-accent)]/40 active:bg-[var(--tv-accent)]/60"
            />
            <div className="flex items-center gap-1 border-b border-[var(--tv-border)] px-2">
              <TabBtn active={bottomTab === 'open'} onClick={() => setBottomTab('open')}>
                Pozisyonlar ({openTrades.length})
              </TabBtn>
              <TabBtn active={bottomTab === 'pending'} onClick={() => setBottomTab('pending')}>
                Bekleyen ({pendingTrades.length})
              </TabBtn>
              <TabBtn active={bottomTab === 'history'} onClick={() => setBottomTab('history')}>
                Geçmiş ({history.length})
              </TabBtn>
              {(openTrades.length > 0 || pendingTrades.length > 0) && (
                <button type="button" onClick={closeAll} className="ml-auto rounded px-2 py-1 text-[var(--tv-down)] hover:bg-[var(--tv-elevated)]">
                  Bu semboldekilerin hepsini kapat
                </button>
              )}
            </div>
            <div className="min-h-0 flex-1 overflow-auto">
              <table className="w-full">
                <thead className="sticky top-0 bg-[var(--tv-bg)] text-[var(--tv-text-muted)]">
                  <tr className="text-left">
                    <th className="px-2 py-1 font-normal">Sembol</th>
                    <th className="px-2 py-1 font-normal">Yön</th>
                    <th className="px-2 py-1 font-normal">Tür</th>
                    <th className="px-2 py-1 font-normal">Giriş</th>
                    <th className="px-2 py-1 font-normal">SL</th>
                    <th className="px-2 py-1 font-normal">TP</th>
                    <th className="px-2 py-1 font-normal">Risk</th>
                    <th className="px-2 py-1 font-normal">{bottomTab === 'history' ? 'Çıkış' : 'Açılış'}</th>
                    <th className="px-2 py-1 text-right font-normal">K/Z</th>
                    <th className="px-2 py-1 text-right font-normal">R</th>
                    <th className="px-2 py-1" />
                  </tr>
                </thead>
                <tbody>
                  {(bottomTab === 'open' ? openTrades : bottomTab === 'pending' ? pendingTrades : history).map((t) => {
                    const d = SYMBOL_MAP[t.symbol]?.decimals ?? decimals;
                    const live = t.status === 'open' ? openPlOf(t) : t.pnl;
                    const noR = t.stopPrice === null || t.riskAmount <= 0;
                    const r = t.status === 'open' ? (noR ? null : live / t.riskAmount) : noR ? null : t.rMultiple;
                    return (
                      <tr key={t.id} className="border-t border-[var(--tv-border)]">
                        <td className="px-2 py-1">{t.symbol}</td>
                        <td className={`px-2 py-1 ${t.side === 'long' ? 'text-[var(--tv-up)]' : 'text-[var(--tv-down)]'}`}>{t.side === 'long' ? 'Long' : 'Short'}</td>
                        <td className="px-2 py-1 text-[var(--tv-text-muted)]">
                          {t.orderType}
                          {t.status === 'cancelled'
                            ? ' · iptal'
                            : t.exitReason
                              ? ` · ${t.exitReason === 'tp' ? 'TP' : t.exitReason === 'sl' ? 'SL' : t.exitReason === 'manual' ? 'elle' : 'bitiş'}`
                              : ''}
                        </td>
                        <td className="px-2 py-1">{t.entryPrice.toFixed(d)}</td>
                        <td className="px-2 py-1">{t.stopPrice !== null ? t.stopPrice.toFixed(d) : '—'}</td>
                        <td className="px-2 py-1">{t.targetPrice !== null ? t.targetPrice.toFixed(d) : '—'}</td>
                        <td className="px-2 py-1">{t.stopPrice !== null ? money.format(t.riskAmount) : 'stopsuz'}</td>
                        <td className="px-2 py-1 text-[var(--tv-text-muted)]">
                          {bottomTab === 'history' ? (t.exitTime ? fmtNy(t.exitTime) : '—') : fmtNy(t.entryTime ?? t.createdTime)}
                        </td>
                        <td className={`px-2 py-1 text-right ${live > 0 ? 'text-[var(--tv-up)]' : live < 0 ? 'text-[var(--tv-down)]' : ''}`}>
                          {t.status === 'pending' || t.status === 'cancelled' ? '—' : money.format(live)}
                        </td>
                        <td className="px-2 py-1 text-right">
                          {t.status === 'pending' || t.status === 'cancelled' || r === null ? '—' : `${r >= 0 ? '+' : ''}${r.toFixed(2)}`}
                        </td>
                        <td className="whitespace-nowrap px-2 py-1 text-right">
                          {t.status === 'open' && t.symbol === symbol && (
                            <button
                              type="button"
                              className="mr-1 rounded px-1.5 py-0.5 text-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)]"
                              onClick={() => moveToBreakeven(t)}
                              title="Stopu girişe çek"
                            >
                              BE
                            </button>
                          )}
                          {(t.status === 'open' || t.status === 'pending') && t.symbol === symbol && (
                            <button
                              type="button"
                              className="rounded px-1 py-0.5 text-[var(--tv-down)] hover:bg-[var(--tv-elevated)]"
                              onClick={() => closeTrade(t)}
                              title={t.status === 'open' ? 'Kapat' : 'İptal et'}
                            >
                              <X className="inline h-3.5 w-3.5" />
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* Emir paneli */}
        <aside className="flex w-72 shrink-0 flex-col gap-3 overflow-y-auto border-l border-[var(--tv-border)] bg-[var(--tv-panel)] p-3 text-xs">
          <div className="text-sm font-semibold">Emir</div>
          <div className="grid grid-cols-2 gap-1">
            <button
              type="button"
              onClick={() => setSide('long')}
              className={`rounded py-2 font-semibold ${side === 'long' ? 'bg-[var(--tv-up)] text-white' : 'bg-[var(--tv-elevated)] text-[var(--tv-text-muted)]'}`}
            >
              Buy {bid !== null ? (bid + spread).toFixed(decimals) : ''}
            </button>
            <button
              type="button"
              onClick={() => setSide('short')}
              className={`rounded py-2 font-semibold ${side === 'short' ? 'bg-[var(--tv-down)] text-white' : 'bg-[var(--tv-elevated)] text-[var(--tv-text-muted)]'}`}
            >
              Sell {bid !== null ? bid.toFixed(decimals) : ''}
            </button>
          </div>
          <div className="flex gap-1 rounded bg-[var(--tv-elevated)] p-0.5">
            {(['market', 'limit', 'stop'] as OrderType[]).map((o) => (
              <button
                key={o}
                type="button"
                onClick={() => setOrderType(o)}
                className={`flex-1 rounded py-1 ${orderType === o ? 'bg-[var(--tv-bg)] text-[var(--tv-text)]' : 'text-[var(--tv-text-muted)]'}`}
              >
                {o === 'market' ? 'Piyasa' : o === 'limit' ? 'Limit' : 'Stop'}
              </button>
            ))}
          </div>
          {orderType !== 'market' && <PriceField label="Giriş fiyatı" value={entryStr} onChange={setEntryStr} onPick={() => setPick('entry')} />}
          <PriceField label="Stop loss (boş = yok)" value={stopStr} onChange={setStopStr} onPick={() => setPick('stop')} />
          <div className="-mt-2 flex flex-wrap gap-1">
            {stopPresets(symbol).map((p) => (
              <button
                key={p}
                type="button"
                className="rounded bg-[var(--tv-elevated)] px-1.5 py-0.5 text-[10px] text-[var(--tv-text-muted)] hover:text-[var(--tv-text)]"
                onClick={() => fillStopByDist(p)}
                title={`${p} ${unit.label}`}
              >
                {p}
                {unit.label === 'pip' ? 'p' : 'pt'}
              </button>
            ))}
          </div>
          <PriceField label="Take profit (boş = yok)" value={targetStr} onChange={setTargetStr} onPick={() => setPick('target')} />
          <div className="-mt-2 flex flex-wrap gap-1">
            {[1, 1.5, 2, 3, 4, 5].map((k) => (
              <button
                key={k}
                type="button"
                disabled={!hasStop}
                className="rounded bg-[var(--tv-elevated)] px-1.5 py-0.5 text-[10px] text-[var(--tv-text-muted)] hover:text-[var(--tv-text)] disabled:opacity-40"
                onClick={() => fillTargetByRR(k)}
              >
                {k}R
              </button>
            ))}
          </div>
          {hasStop ? (
            <label className="flex flex-col gap-1">
              <span className="text-[var(--tv-text-muted)]">Risk (% bakiye)</span>
              <input
                value={riskStr}
                onChange={(e) => setRiskStr(e.target.value)}
                className="rounded border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2 py-1.5"
                inputMode="decimal"
              />
            </label>
          ) : (
            <label className="flex flex-col gap-1">
              <span className="text-[var(--tv-text-muted)]">Büyüklük ($ / {unit.label}) — stop olmadığı için</span>
              <input
                value={sizeStr}
                onChange={(e) => setSizeStr(e.target.value)}
                className="rounded border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2 py-1.5"
                inputMode="decimal"
              />
            </label>
          )}
          <div className="rounded bg-[var(--tv-elevated)] p-2 leading-5 text-[var(--tv-text-muted)]">
            <div className="flex justify-between">
              <span>Risk</span>
              <b className="text-[var(--tv-text)]">{hasStop ? money.format(riskAmount) : 'stopsuz'}</b>
            </div>
            <div className="flex justify-between">
              <span>R:R</span>
              <b className="text-[var(--tv-text)]">{rr !== null && Number.isFinite(rr) ? rr.toFixed(2) : '—'}</b>
            </div>
            <div className="flex justify-between">
              <span>Stop mesafesi</span>
              <b className="text-[var(--tv-text)]">
                {previewEntry !== null && draft.stopPrice !== null && Number.isFinite(draft.stopPrice) && draft.stopPrice > 0
                  ? `${(Math.abs(previewEntry - draft.stopPrice) / unit.size).toFixed(1)} ${unit.label}`
                  : '—'}
              </b>
            </div>
            {rr !== null && Number.isFinite(rr) && (
              <div className="flex justify-between">
                <span>Hedefte</span>
                <b className="text-[var(--tv-up)]">+{money.format(riskAmount * rr)}</b>
              </div>
            )}
          </div>
          {check && !check.ok && (stopStr !== '' || entryStr !== '' || targetStr !== '') && <div className="text-[var(--tv-down)]">{check.error}</div>}
          <button
            type="button"
            disabled={!check || !check.ok || ended || loading || (!hasStop && !(sizePerUnit > 0))}
            onClick={placeOrder}
            className={`rounded py-2.5 text-sm font-semibold text-white disabled:opacity-40 ${side === 'long' ? 'bg-[var(--tv-up)]' : 'bg-[var(--tv-down)]'}`}
          >
            {side === 'long' ? 'Buy' : 'Sell'} {orderType === 'market' ? 'piyasadan' : orderType}
          </button>
          <div className="text-[10px] leading-4 text-[var(--tv-text-muted)]">
            Grafikteki SL/TP (ve bekleyen emir) çizgilerini fareyle yukarı-aşağı çekebilirsin; çizgide o seviyedeki K/Z yazar. Sol çubukta tüm çizim
            araçları var; Long/Short aracını seçince üstte "piyasadan" ve "limit/stop" düğmeleri çıkar. Shift+→ bir mum, Space oynat/durdur.
          </div>
        </aside>
      </div>
    </div>
  );
}

/** Bir işlemin giriş/stop/hedef alanını değiştir. */
function applyField(t: BtTrade, field: LineField, price: number): BtTrade {
  if (field === 'stop') return { ...t, stopPrice: price };
  if (field === 'target') return { ...t, targetPrice: price };
  if (t.status !== 'pending') return t;
  // Bekleyen emrin girişi taşınınca risk$ sabit kalsın.
  const dist = t.stopPrice === null ? 0 : Math.abs(price - t.stopPrice);
  return { ...t, entryPrice: price, unitsPerPrice: dist > 0 && t.riskAmount > 0 ? t.riskAmount / dist : t.unitsPerPrice };
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: 'up' | 'down' }) {
  return (
    <div className="flex flex-col items-end leading-tight">
      <span className="text-[10px] text-[var(--tv-text-muted)]">{label}</span>
      <span className={`font-semibold ${tone === 'up' ? 'text-[var(--tv-up)]' : tone === 'down' ? 'text-[var(--tv-down)]' : ''}`}>{value}</span>
    </div>
  );
}

function IconBtn({ title, onClick, disabled, children }: { title: string; onClick: () => void; disabled?: boolean; children: React.ReactNode }) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      disabled={disabled}
      className="flex h-7 w-7 items-center justify-center rounded text-[var(--tv-text-muted)] hover:bg-[var(--tv-elevated)] hover:text-[var(--tv-text)] disabled:opacity-40"
    >
      {children}
    </button>
  );
}

function TabBtn({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`border-b-2 px-2 py-1.5 ${active ? 'border-[var(--tv-accent)] text-[var(--tv-text)]' : 'border-transparent text-[var(--tv-text-muted)] hover:text-[var(--tv-text)]'}`}
    >
      {children}
    </button>
  );
}

function GotoItem({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="block w-full rounded px-2 py-1.5 text-left hover:bg-[var(--tv-elevated)]">
      {label}
    </button>
  );
}

function PriceField({ label, value, onChange, onPick }: { label: string; value: string; onChange: (v: string) => void; onPick: () => void }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-[var(--tv-text-muted)]">{label}</span>
      <div className="flex gap-1">
        <input
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="min-w-0 flex-1 rounded border border-[var(--tv-border)] bg-[var(--tv-bg)] px-2 py-1.5"
          inputMode="decimal"
        />
        <button
          type="button"
          onClick={onPick}
          title="Grafikten seç"
          className="rounded border border-[var(--tv-border)] px-2 text-[var(--tv-text-muted)] hover:text-[var(--tv-text)]"
        >
          ◎
        </button>
      </div>
    </label>
  );
}
