// [PINE | 2026-11-28] Pine tarzı gösterge çalıştırıcısı (Web Worker içinde koşar, saf modül).
// Dil: JavaScript sözdizimi + Pine'a benzeyen hazır fonksiyonlar. Script her bar için baştan sona
// çalışır (Pine gibi); `close`, `open`... o barın değeridir, `close[1]` önceki bar. `ta.*` fonksiyonları
// çağrı sırasına göre kendi geçmişini tutar (Pine'daki gibi her çağrı ayrı seri).
// Ayrıntılı açıklamalar: ./docs.ts (editörde otomatik tamamlama ve açıklama paneli oradan gelir).

export interface PineBar {
  time: number; // UTC saniye
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export type PineInputType = 'int' | 'float' | 'bool' | 'color' | 'string' | 'source';
export interface PineInputDef {
  slot: number;
  type: PineInputType;
  title: string;
  defval: number | boolean | string;
  options?: string[];
  minval?: number;
  maxval?: number;
  step?: number;
}

export interface PinePlot {
  slot: number;
  title: string;
  color: string;
  linewidth: number;
  style: 'line' | 'stepline' | 'histogram' | 'circles' | 'cross' | 'area' | 'columns';
  values: (number | null)[];
  colors: (string | null)[];
}

export interface PineShape {
  index: number;
  time: number;
  location: 'abovebar' | 'belowbar' | 'absolute';
  shape: 'arrowup' | 'arrowdown' | 'circle' | 'square' | 'triangleup' | 'triangledown' | 'labelup' | 'labeldown' | 'xcross' | 'cross';
  color: string;
  text: string;
  price: number | null;
}

export interface PineHLine {
  slot: number;
  price: number;
  title: string;
  color: string;
  linestyle: 'solid' | 'dashed' | 'dotted';
  linewidth: number;
}

export interface PineBox {
  left: number;
  right: number;
  top: number;
  bottom: number;
  border: string;
  bg: string;
  text: string;
}

export interface PineLine {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  width: number;
  style: 'solid' | 'dashed' | 'dotted';
  extend: 'none' | 'right' | 'left' | 'both';
}

export interface PineResult {
  title: string;
  shorttitle: string;
  overlay: boolean;
  plots: PinePlot[];
  shapes: PineShape[];
  hlines: PineHLine[];
  bgcolors: { time: number; color: string }[];
  boxes: PineBox[];
  lines: PineLine[];
  inputs: PineInputDef[];
  error: string | null;
  errorLine: number | null;
  ms: number;
}

const NA = Number.NaN;

// --- renkler (Pine color.* sabitleri) ---
const COLORS: Record<string, string> = {
  aqua: '#00BCD4',
  black: '#363A45',
  blue: '#2962FF',
  fuchsia: '#E040FB',
  gray: '#787B86',
  green: '#4CAF50',
  lime: '#00E676',
  maroon: '#880E4F',
  navy: '#311B92',
  olive: '#808000',
  orange: '#FF9800',
  purple: '#9C27B0',
  red: '#F23645',
  silver: '#B2B5BE',
  teal: '#089981',
  white: '#FFFFFF',
  yellow: '#FFEB3B',
};

function hexToRgb(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function colorNew(c: unknown, transp = 0): string {
  const s = String(c ?? '');
  const rgb = hexToRgb(s);
  const a = Math.max(0, Math.min(100, Number(transp) || 0));
  if (!rgb) return s;
  return `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${(1 - a / 100).toFixed(3)})`;
}

const color = {
  ...COLORS,
  new: colorNew,
  rgb: (r: number, g: number, b: number, transp = 0) =>
    `rgba(${Math.round(r)},${Math.round(g)},${Math.round(b)},${(1 - (Number(transp) || 0) / 100).toFixed(3)})`,
  from_gradient: (v: number, bottom: number, top: number, c1: string, c2: string) => {
    const a = hexToRgb(c1);
    const b = hexToRgb(c2);
    if (!a || !b || !Number.isFinite(v)) return c1;
    const t = Math.max(0, Math.min(1, (v - bottom) / (top - bottom || 1)));
    return `rgb(${Math.round(a[0] + (b[0] - a[0]) * t)},${Math.round(a[1] + (b[1] - a[1]) * t)},${Math.round(a[2] + (b[2] - a[2]) * t)})`;
  },
};

function num(x: unknown): number {
  if (x === null || x === undefined) return NA;
  const n = Number(x);
  return Number.isFinite(n) ? n : NA;
}

function isNa(x: unknown): boolean {
  return !Number.isFinite(Number(x));
}

/** `close`, `high`... için: değer gibi davranır (valueOf), `x[1]` önceki bar. */
function makeSeries(get: (offset: number) => number): unknown {
  const target = function () {} as unknown as Record<string | symbol, unknown>;
  return new Proxy(target, {
    get(_t, prop) {
      if (prop === Symbol.toPrimitive) return () => get(0);
      if (prop === 'valueOf') return () => get(0);
      if (prop === 'toString') return () => String(get(0));
      if (prop === 'toFixed') return (d: number) => get(0).toFixed(d);
      if (typeof prop === 'string' && /^\d+$/.test(prop)) return get(Number(prop));
      return undefined;
    },
  });
}

interface Slot {
  [k: string]: unknown;
}

export function runPine(code: string, bars: readonly PineBar[], inputValues: Record<number, unknown>, meta: { ticker: string; timeframe: string; tfSeconds: number }): PineResult {
  const t0 = performance.now();
  const res: PineResult = {
    title: 'Script',
    shorttitle: '',
    overlay: true,
    plots: [],
    shapes: [],
    hlines: [],
    bgcolors: [],
    boxes: [],
    lines: [],
    inputs: [],
    error: null,
    errorLine: null,
    ms: 0,
  };
  const n = bars.length;
  let i = 0;
  let slotCounter = 0;
  const slots: Slot[] = [];
  const plotBySlot = new Map<number, PinePlot>();
  const hlineSlots = new Set<number>();
  const inputBySlot = new Map<number, PineInputDef>();
  let indicatorCalled = false;

  const slot = (): Slot => {
    const k = slotCounter++;
    let s = slots[k];
    if (!s) {
      s = {};
      slots[k] = s;
    }
    return s;
  };
  const slotIndex = (): number => slotCounter++;

  /** Çağrı yerine ait kayan geçmiş: push edip son `len` değeri döndürür. */
  const history = (s: Slot, v: number, max: number): number[] => {
    let h = s.h as number[] | undefined;
    if (!h) {
      h = [];
      s.h = h;
    }
    if (s.bar !== i) {
      h.push(v);
      s.bar = i;
      if (h.length > max + 1) h.shift();
    } else {
      h[h.length - 1] = v;
    }
    return h;
  };

  const field = (k: keyof PineBar) => makeSeries((off) => (i - off >= 0 ? (bars[i - off][k] as number) : NA));
  const close = field('close');
  const open = field('open');
  const high = field('high');
  const low = field('low');
  const volume = field('volume');
  const hl2 = makeSeries((off) => (i - off >= 0 ? (bars[i - off].high + bars[i - off].low) / 2 : NA));
  const hlc3 = makeSeries((off) => (i - off >= 0 ? (bars[i - off].high + bars[i - off].low + bars[i - off].close) / 3 : NA));
  const ohlc4 = makeSeries((off) =>
    i - off >= 0 ? (bars[i - off].open + bars[i - off].high + bars[i - off].low + bars[i - off].close) / 4 : NA,
  );
  const timeS = makeSeries((off) => (i - off >= 0 ? bars[i - off].time * 1000 : NA));

  // --- ta.* ---
  const sma = (src: unknown, len: number): number => {
    const L = Math.max(1, Math.floor(num(len)));
    const h = history(slot(), num(src), L);
    if (h.length < L) return NA;
    let sum = 0;
    for (let k = h.length - L; k < h.length; k++) sum += h[k];
    return sum / L;
  };
  const emaCore = (s: Slot, v: number, alpha: number, L: number): number => {
    if (s.bar === i) return s.val as number;
    const prev = s.prev as number | undefined;
    let out: number;
    if (isNa(v)) out = prev ?? NA;
    else if (prev === undefined || isNa(prev)) {
      // Pine: ilk değer SMA ile başlar
      const seed = (s.seed as number[]) ?? [];
      seed.push(v);
      s.seed = seed;
      out = seed.length >= L ? seed.slice(-L).reduce((a, b) => a + b, 0) / L : NA;
    } else out = alpha * v + (1 - alpha) * prev;
    s.prevBar = i;
    s.bar = i;
    s.val = out;
    if (!isNa(out)) s.prev = out;
    return out;
  };
  const ema = (src: unknown, len: number): number => {
    const L = Math.max(1, Math.floor(num(len)));
    return emaCore(slot(), num(src), 2 / (L + 1), L);
  };
  const rma = (src: unknown, len: number): number => {
    const L = Math.max(1, Math.floor(num(len)));
    return emaCore(slot(), num(src), 1 / L, L);
  };
  const wma = (src: unknown, len: number): number => {
    const L = Math.max(1, Math.floor(num(len)));
    const h = history(slot(), num(src), L);
    if (h.length < L) return NA;
    let s = 0;
    let w = 0;
    for (let k = 0; k < L; k++) {
      const weight = k + 1;
      s += h[h.length - L + k] * weight;
      w += weight;
    }
    return s / w;
  };
  const highest = (a: unknown, b?: unknown): number => {
    const [src, len] = b === undefined ? [high, a] : [a, b];
    const L = Math.max(1, Math.floor(num(len)));
    const h = history(slot(), num(src), L);
    if (h.length < L) return NA;
    return Math.max(...h.slice(-L));
  };
  const lowest = (a: unknown, b?: unknown): number => {
    const [src, len] = b === undefined ? [low, a] : [a, b];
    const L = Math.max(1, Math.floor(num(len)));
    const h = history(slot(), num(src), L);
    if (h.length < L) return NA;
    return Math.min(...h.slice(-L));
  };
  const stdev = (src: unknown, len: number): number => {
    const L = Math.max(1, Math.floor(num(len)));
    const h = history(slot(), num(src), L);
    if (h.length < L) return NA;
    const w = h.slice(-L);
    const m = w.reduce((x, y) => x + y, 0) / L;
    return Math.sqrt(w.reduce((x, y) => x + (y - m) * (y - m), 0) / L);
  };
  const change = (src: unknown, len = 1): number => {
    const L = Math.max(1, Math.floor(num(len)));
    const h = history(slot(), num(src), L);
    if (h.length <= L) return NA;
    return h[h.length - 1] - h[h.length - 1 - L];
  };
  const tr = (): number => {
    const b = bars[i];
    if (i === 0) return b.high - b.low;
    const pc = bars[i - 1].close;
    return Math.max(b.high - b.low, Math.abs(b.high - pc), Math.abs(b.low - pc));
  };
  const atr = (len: number): number => rma(tr(), len);
  const rsi = (src: unknown, len: number): number => {
    const s = slot();
    const v = num(src);
    const prev = s.last as number | undefined;
    if (s.bar !== i) {
      s.bar = i;
      s.pl = prev;
      s.last = v;
    }
    const p = s.pl as number | undefined;
    const ch = p === undefined ? NA : v - p;
    const up = rma(isNa(ch) ? NA : Math.max(ch, 0), len);
    const dn = rma(isNa(ch) ? NA : Math.max(-ch, 0), len);
    if (isNa(up) || isNa(dn)) return NA;
    if (dn === 0) return 100;
    if (up === 0) return 0;
    return 100 - 100 / (1 + up / dn);
  };
  const crossPair = (a: unknown, b: unknown): [number, number, number, number] => {
    const s = slot();
    const av = num(a);
    const bv = num(b);
    if (s.bar !== i) {
      s.pa = s.ca;
      s.pb = s.cb;
      s.bar = i;
    }
    s.ca = av;
    s.cb = bv;
    return [num(s.pa), num(s.pb), av, bv];
  };
  const crossover = (a: unknown, b: unknown): boolean => {
    const [pa, pb, ca, cb] = crossPair(a, b);
    return ca > cb && pa <= pb;
  };
  const crossunder = (a: unknown, b: unknown): boolean => {
    const [pa, pb, ca, cb] = crossPair(a, b);
    return ca < cb && pa >= pb;
  };
  const cross = (a: unknown, b: unknown): boolean => {
    const [pa, pb, ca, cb] = crossPair(a, b);
    return (ca > cb && pa <= pb) || (ca < cb && pa >= pb);
  };
  const macd = (src: unknown, fast: number, slow: number, sig: number): [number, number, number] => {
    const f = ema(src, fast);
    const sl = ema(src, slow);
    const m = f - sl;
    const s = ema(m, sig);
    return [m, s, m - s];
  };
  const bb = (src: unknown, len: number, mult: number): [number, number, number] => {
    const mid = sma(src, len);
    const dev = num(mult) * stdev(src, len);
    return [mid, mid + dev, mid - dev];
  };
  const cum = (src: unknown): number => {
    const s = slot();
    if (s.bar !== i) {
      s.base = (s.total as number | undefined) ?? 0;
      s.bar = i;
    }
    const v = num(src);
    s.total = (s.base as number) + (isNa(v) ? 0 : v);
    return s.total as number;
  };
  const barssince = (cond: unknown): number => {
    const s = slot();
    if (s.bar !== i) {
      s.bar = i;
      s.prevLast = s.last;
    }
    s.last = cond ? i : (s.prevLast as number | undefined);
    return s.last === undefined ? NA : i - (s.last as number);
  };
  const valuewhen = (cond: unknown, src: unknown, occurrence = 0): number => {
    const s = slot();
    let list = s.list as number[] | undefined;
    if (!list) {
      list = [];
      s.list = list;
    }
    if (s.bar !== i) {
      s.bar = i;
      s.added = false;
    }
    if (cond && !s.added) {
      list.push(num(src));
      s.added = true;
      if (list.length > 50) list.shift();
    }
    const k = list.length - 1 - Math.floor(num(occurrence));
    return k >= 0 ? list[k] : NA;
  };
  const pivot = (isHigh: boolean, a: unknown, b: unknown, c?: unknown): number => {
    const [src, left, right] = c === undefined ? [isHigh ? high : low, a, b] : [a, b, c];
    const L = Math.max(1, Math.floor(num(left)));
    const R = Math.max(1, Math.floor(num(right)));
    const h = history(slot(), num(src), L + R);
    if (h.length < L + R + 1) return NA;
    const w = h.slice(-(L + R + 1));
    const center = w[L];
    if (isNa(center)) return NA;
    for (let k = 0; k < w.length; k++) {
      if (k === L) continue;
      // Merkez, solundaki ve sağındaki tüm barlardan kesin büyük (tepe) / küçük (dip) olmalı.
      if (isHigh ? w[k] >= center : w[k] <= center) return NA;
    }
    return center;
  };

  const ta = {
    sma,
    ema,
    rma,
    wma,
    highest,
    lowest,
    stdev,
    change,
    tr: () => tr(),
    atr,
    rsi,
    crossover,
    crossunder,
    cross,
    macd,
    bb,
    cum,
    barssince,
    valuewhen,
    pivothigh: (a: unknown, b: unknown, c?: unknown) => pivot(true, a, b, c),
    pivotlow: (a: unknown, b: unknown, c?: unknown) => pivot(false, a, b, c),
  };

  // --- zaman yardımcıları (New York saati, uygulamanın varsayılanı) ---
  const nyParts = (ms: number, tz: string): Record<string, number> => {
    const f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hour12: false,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      weekday: 'short',
    });
    const out: Record<string, number> = {};
    for (const p of f.formatToParts(new Date(ms))) {
      if (p.type === 'weekday') out.dow = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.value) + 1;
      else if (p.type !== 'literal') out[p.type] = Number(p.value) % (p.type === 'hour' ? 24 : 1e9);
    }
    return out;
  };
  const tp = (t: unknown, tz: unknown, key: string) =>
    nyParts(t === undefined ? bars[i].time * 1000 : num(t), typeof tz === 'string' ? tz : 'America/New_York')[key];

  // --- çıktılar ---
  const plot = (value: unknown, title?: unknown, opts?: Record<string, unknown>) => {
    const k = slotIndex();
    let p = plotBySlot.get(k);
    const o = (typeof title === 'object' && title !== null ? title : opts) as Record<string, unknown> | undefined;
    if (!p) {
      p = {
        slot: k,
        title: typeof title === 'string' ? title : (o?.title as string) ?? `Plot ${plotBySlot.size + 1}`,
        color: typeof o?.color === 'string' ? (o.color as string) : COLORS.blue,
        linewidth: Math.max(1, Math.min(4, Number(o?.linewidth) || 1)),
        style: ((o?.style as PinePlot['style']) ?? 'line'),
        values: new Array(n).fill(null),
        colors: new Array(n).fill(null),
      };
      plotBySlot.set(k, p);
      res.plots.push(p);
    }
    const v = num(value);
    p.values[i] = isNa(v) ? null : v;
    if (typeof o?.color === 'string') p.colors[i] = o.color as string;
    return v;
  };
  const plotshape = (cond: unknown, opts?: Record<string, unknown> | string) => {
    slotIndex();
    if (!cond) return;
    const o = (typeof opts === 'string' ? { title: opts } : opts) ?? {};
    const loc = (o.location as PineShape['location']) ?? 'abovebar';
    res.shapes.push({
      index: i,
      time: bars[i].time,
      location: loc,
      shape: (o.shape as PineShape['shape']) ?? (loc === 'belowbar' ? 'arrowup' : 'arrowdown'),
      color: typeof o.color === 'string' ? (o.color as string) : COLORS.blue,
      text: typeof o.text === 'string' ? (o.text as string).slice(0, 40) : '',
      price: loc === 'absolute' ? num(cond) : null,
    });
  };
  const hline = (price: unknown, title?: unknown, opts?: Record<string, unknown>) => {
    const k = slotIndex();
    if (hlineSlots.has(k)) return;
    hlineSlots.add(k);
    const o = (typeof title === 'object' && title !== null ? title : opts) as Record<string, unknown> | undefined;
    res.hlines.push({
      slot: k,
      price: num(price),
      title: typeof title === 'string' ? title : '',
      color: typeof o?.color === 'string' ? (o.color as string) : COLORS.gray,
      linestyle: (o?.linestyle as PineHLine['linestyle']) ?? 'dashed',
      linewidth: Math.max(1, Math.min(4, Number(o?.linewidth) || 1)),
    });
  };
  const bgcolor = (c: unknown) => {
    slotIndex();
    if (typeof c === 'string' && c) res.bgcolors.push({ time: bars[i].time, color: c });
  };
  const box = {
    new: (left: unknown, top: unknown, right: unknown, bottom: unknown, opts?: Record<string, unknown>) => {
      if (res.boxes.length >= 500) res.boxes.shift();
      const o = opts ?? {};
      const b: PineBox = {
        left: Math.floor(num(left)),
        right: Math.floor(num(right)),
        top: num(top),
        bottom: num(bottom),
        border: typeof o.border_color === 'string' ? (o.border_color as string) : COLORS.blue,
        bg: typeof o.bgcolor === 'string' ? (o.bgcolor as string) : colorNew(COLORS.blue, 85),
        text: typeof o.text === 'string' ? (o.text as string).slice(0, 60) : '',
      };
      res.boxes.push(b);
      return b;
    },
    set_right: (b: PineBox, x: unknown) => b && (b.right = Math.floor(num(x))),
    set_top: (b: PineBox, y: unknown) => b && (b.top = num(y)),
    set_bottom: (b: PineBox, y: unknown) => b && (b.bottom = num(y)),
    delete: (b: PineBox) => {
      const k = res.boxes.indexOf(b);
      if (k >= 0) res.boxes.splice(k, 1);
    },
  };
  const line = {
    new: (x1: unknown, y1: unknown, x2: unknown, y2: unknown, opts?: Record<string, unknown>) => {
      if (res.lines.length >= 500) res.lines.shift();
      const o = opts ?? {};
      const l: PineLine = {
        x1: Math.floor(num(x1)),
        y1: num(y1),
        x2: Math.floor(num(x2)),
        y2: num(y2),
        color: typeof o.color === 'string' ? (o.color as string) : COLORS.blue,
        width: Math.max(1, Math.min(4, Number(o.width) || 1)),
        style: (o.style as PineLine['style']) ?? 'solid',
        extend: (o.extend as PineLine['extend']) ?? 'none',
      };
      res.lines.push(l);
      return l;
    },
    set_x2: (l: PineLine, x: unknown) => l && (l.x2 = Math.floor(num(x))),
    set_y2: (l: PineLine, y: unknown) => l && (l.y2 = num(y)),
    set_y1: (l: PineLine, y: unknown) => l && (l.y1 = num(y)),
    delete: (l: PineLine) => {
      const k = res.lines.indexOf(l);
      if (k >= 0) res.lines.splice(k, 1);
    },
  };

  // --- input.* ---
  const mkInput =
    (type: PineInputType) =>
    (defval: unknown, title?: unknown, opts?: Record<string, unknown>) => {
      const k = slotIndex();
      if (!inputBySlot.has(k)) {
        const o = ((typeof title === 'object' && title !== null ? title : opts) ?? {}) as Record<string, unknown>;
        const def: PineInputDef = {
          slot: k,
          type,
          title: typeof title === 'string' ? title : (o.title as string) ?? `Ayar ${inputBySlot.size + 1}`,
          defval: type === 'source' ? 'close' : (defval as number | boolean | string),
          options: Array.isArray(o.options) ? (o.options as unknown[]).map(String) : undefined,
          minval: o.minval as number | undefined,
          maxval: o.maxval as number | undefined,
          step: o.step as number | undefined,
        };
        inputBySlot.set(k, def);
        res.inputs.push(def);
      }
      const v = k in inputValues ? inputValues[k] : type === 'source' ? 'close' : defval;
      if (type === 'source') {
        const m: Record<string, unknown> = { close, open, high, low, hl2, hlc3, ohlc4, volume };
        return m[String(v)] ?? close;
      }
      if (type === 'int') return Math.round(num(v));
      if (type === 'float') return num(v);
      if (type === 'bool') return Boolean(v);
      return v;
    };
  const input = Object.assign(mkInput('float'), {
    int: mkInput('int'),
    float: mkInput('float'),
    bool: mkInput('bool'),
    color: mkInput('color'),
    string: mkInput('string'),
    source: (defval?: unknown, title?: unknown) => mkInput('source')(defval, title),
  });

  const indicator = (title: unknown, opts?: Record<string, unknown>) => {
    if (indicatorCalled) return;
    indicatorCalled = true;
    res.title = String(title ?? 'Script').slice(0, 60);
    res.shorttitle = typeof opts?.shorttitle === 'string' ? (opts.shorttitle as string) : '';
    res.overlay = opts?.overlay === undefined ? true : Boolean(opts.overlay);
  };

  const persistent = (init: unknown) => {
    const s = slot();
    if (!('v' in s)) s.v = typeof init === 'function' ? (init as () => unknown)() : init;
    return s.v;
  };
  const series = (value: unknown) => {
    const s = slot();
    let h = s.h as number[] | undefined;
    if (!h) {
      h = [];
      s.h = h;
    }
    if (s.bar !== i) {
      h.push(num(value));
      s.bar = i;
      if (h.length > 5000) h.shift();
    } else h[h.length - 1] = num(value);
    const hh = h;
    return makeSeries((off) => (off < hh.length ? hh[hh.length - 1 - off] : NA));
  };

  const math = {
    abs: Math.abs,
    max: (...a: unknown[]) => Math.max(...a.map(num)),
    min: (...a: unknown[]) => Math.min(...a.map(num)),
    round: (x: unknown, d = 0) => {
      const p = Math.pow(10, num(d));
      return Math.round(num(x) * p) / p;
    },
    floor: (x: unknown) => Math.floor(num(x)),
    ceil: (x: unknown) => Math.ceil(num(x)),
    pow: (a: unknown, b: unknown) => Math.pow(num(a), num(b)),
    sqrt: (x: unknown) => Math.sqrt(num(x)),
    log: (x: unknown) => Math.log(num(x)),
    exp: (x: unknown) => Math.exp(num(x)),
    sign: (x: unknown) => Math.sign(num(x)),
    avg: (...a: unknown[]) => a.map(num).reduce((x, y) => x + y, 0) / (a.length || 1),
    pi: Math.PI,
  };

  const rt: Record<string, unknown> = {
    indicator,
    study: indicator,
    open,
    high,
    low,
    close,
    volume,
    hl2,
    hlc3,
    ohlc4,
    time: timeS,
    bar_index: 0,
    last_bar_index: n - 1,
    na: NA,
    nz: (x: unknown, y: unknown = 0) => (isNa(x) ? num(y) : num(x)),
    isna: isNa,
    ta,
    math,
    color,
    input,
    plot,
    plotshape,
    plotchar: plotshape,
    hline,
    bgcolor,
    box,
    line,
    var_: persistent,
    persist: persistent,
    series,
    hour: (t?: unknown, tz?: unknown) => tp(t, tz, 'hour'),
    minute: (t?: unknown, tz?: unknown) => tp(t, tz, 'minute'),
    dayofweek: (t?: unknown, tz?: unknown) => tp(t, tz, 'dow'),
    dayofmonth: (t?: unknown, tz?: unknown) => tp(t, tz, 'day'),
    month: (t?: unknown, tz?: unknown) => tp(t, tz, 'month'),
    year: (t?: unknown, tz?: unknown) => tp(t, tz, 'year'),
    syminfo: { ticker: meta.ticker, tickerid: meta.ticker },
    timeframe: {
      period: meta.timeframe,
      in_seconds: () => meta.tfSeconds,
      isintraday: meta.tfSeconds < 86400,
      isdaily: meta.tfSeconds === 86400,
    },
    location: { abovebar: 'abovebar', belowbar: 'belowbar', absolute: 'absolute' },
    shape: {
      arrowup: 'arrowup',
      arrowdown: 'arrowdown',
      circle: 'circle',
      square: 'square',
      triangleup: 'triangleup',
      triangledown: 'triangledown',
      labelup: 'labelup',
      labeldown: 'labeldown',
      xcross: 'xcross',
      cross: 'cross',
    },
    plot_style: {
      line: 'line',
      stepline: 'stepline',
      histogram: 'histogram',
      circles: 'circles',
      cross: 'cross',
      area: 'area',
      columns: 'columns',
    },
    hline_style: { solid: 'solid', dashed: 'dashed', dotted: 'dotted' },
    extend: { none: 'none', right: 'right', left: 'left', both: 'both' },
  };

  let fn: (rt: Record<string, unknown>) => void;
  try {
    // `with` ile script `close`, `ta.sma`... adlarına doğrudan erişir (Pine gibi).
    fn = new Function('__rt', `with (__rt) {\n${code}\n}`) as (rt: Record<string, unknown>) => void;
  } catch (err) {
    res.error = `Sözdizimi hatası: ${(err as Error).message}`;
    res.ms = performance.now() - t0;
    return res;
  }
  try {
    for (i = 0; i < n; i++) {
      slotCounter = 0;
      rt.bar_index = i;
      fn(rt);
    }
  } catch (err) {
    const e = err as Error;
    res.error = `${e.name === 'ReferenceError' ? 'Tanımsız ad' : 'Hata'} (bar ${i}): ${e.message}`;
    const m = /<anonymous>:(\d+):\d+/.exec(e.stack ?? '');
    res.errorLine = m ? Math.max(1, Number(m[1]) - 3) : null;
  }
  res.ms = performance.now() - t0;
  return res;
}
