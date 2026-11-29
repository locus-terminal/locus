// [W1-C | grafik türü] Mum / Çizgi grafik türü denetleyicisi (bölme başına bir tane).
//
// Neden ana mum serisini SİLMİYORUZ: çizimler, gösterge katmanları, alarmlar, oturum vurgusu, replay ve mıknatıs hepsi
// ana `ISeriesApi<'Candlestick'>` örneğine (primitive + koordinat dönüşümü + `series.data()`) bağlı. Seriyi
// değiştirmek bunların hepsini yeniden bağlamayı gerektirirdi. Bunun yerine:
//   - Çizgi modunda mum gövdesi/kenarı/fitili şeffaf, son fiyat etiketi/çizgisi gizli; mum serisinin
//     otomatik ölçek katkısı kapalı (autoscaleInfoProvider → null) → ölçek yalnız kapanışlara göre.
//   - Aynı fiyat ölçeğine kapanışlardan bir LineSeries eklenir; seri sırası mum serisinin ALTINA alınır,
//     böylece mum serisine bağlı 'normal' primitive'ler (çizimler, alarmlar, gösterge katmanları) çizginin üstünde kalır.
//   - Mum serisinin `setData / update / pop / applyOptions` yöntemleri bu örnek üzerinde sarılır: FullChartView,
//     replay motoru ve canlı bar güncellemesi hiç değişmeden çizgiyi de besler (tek veri kaynağı).
//     Son fiyat çizgisi rengi/stili/hassasiyet gibi seçenekler çizgiye aktarılır.
//   - Mıknatıs: çizgi modunda yalnız kapanışa yapışır (TradingView davranışı) → `magnetGeometry`.
import {
  LineSeries,
  LastPriceAnimationMode,
  type CandlestickData,
  type CandlestickSeriesPartialOptions,
  type IChartApi,
  type ISeriesApi,
  type LineData,
  type LineSeriesPartialOptions,
  type LineWidth,
  type Time,
  type WhitespaceData,
} from 'lightweight-charts';
import type { CandleBar } from '../../types/market.ts';
import type { ChartType } from './chartLayout.ts';

type CandleApi = ISeriesApi<'Candlestick', Time>;
type LineApi = ISeriesApi<'Line', Time>;
type CandleItem = CandlestickData<Time> | WhitespaceData<Time>;

interface OriginalMethods {
  setData: CandleApi['setData'];
  update: CandleApi['update'];
  pop: CandleApi['pop'];
  applyOptions: CandleApi['applyOptions'];
}

/** Çizgi modunda mum serisine zorlanan seçenekler (görünmez mum, ölçeğe katkı yok). */
const LINE_MODE_CANDLE_OVERRIDES: CandlestickSeriesPartialOptions = {
  upColor: 'transparent',
  downColor: 'transparent',
  borderVisible: false,
  borderUpColor: 'transparent',
  borderDownColor: 'transparent',
  wickVisible: false,
  wickUpColor: 'transparent',
  wickDownColor: 'transparent',
  priceLineVisible: false,
  lastValueVisible: false,
  autoscaleInfoProvider: () => null,
};

/** Mum seçeneklerinden çizgiye aktarılan anahtarlar. */
const FORWARDED_KEYS = [
  'priceLineVisible',
  'lastValueVisible',
  'priceLineColor',
  'priceLineWidth',
  'priceLineStyle',
  'priceFormat',
  'priceScaleId',
  'visible',
] as const;

function getTime(item: { time: Time }): number {
  return typeof item.time === 'number' ? item.time : Number.NaN;
}

function hasClose(item: CandleItem): item is CandlestickData<Time> {
  return typeof (item as CandlestickData<Time>).close === 'number';
}

/** Çubuk başına renkleri kaldırır (önceki kapanışa göre renk açıkken çizgi modunda mum görünmesin). */
export function stripCandleColors(item: CandleItem): CandleItem {
  const c = item as CandlestickData<Time>;
  if (c.color === undefined && c.borderColor === undefined && c.wickColor === undefined) return item;
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { color: _c, borderColor: _b, wickColor: _w, ...rest } = c;
  return rest as CandleItem;
}

export function toLinePoint(item: CandleItem): LineData<Time> | WhitespaceData<Time> {
  return hasClose(item) ? { time: item.time, value: item.close } : { time: item.time };
}

/**
 * [W1-C | mıknatıs] Çizgi modunda mıknatıs adaylarının yalnız kapanış olması için bar görünümü
 * (O=H=L=C=close). Dizi kopyalanmaz: Proxy yalnız erişilen barı dönüştürür.
 */
export function closeOnlyBars(bars: readonly CandleBar[]): readonly CandleBar[] {
  return new Proxy(bars as CandleBar[], {
    get(target, prop, receiver) {
      if (typeof prop === 'string' && prop.length > 0 && prop.charCodeAt(0) >= 48 && prop.charCodeAt(0) <= 57) {
        const b = target[Number(prop)];
        if (!b) return b;
        return { ...b, open: b.close, high: b.close, low: b.close };
      }
      return Reflect.get(target, prop, receiver);
    },
  });
}

export class ChartTypeController {
  private _chart: IChartApi | null = null;
  private _candle: CandleApi | null = null;
  private _line: LineApi | null = null;
  private _orig: OriginalMethods | null = null;
  private _type: ChartType = 'candles';
  /** FullChartView'in mum serisine istediği seçenekler (çizgi modundaki zorlamalar hariç). */
  private _desired: Record<string, unknown> = {};
  /** Mum serisine verilen verinin aynası (çubuk renkleri dahil) — moddan çıkınca geri yüklemek için. */
  private _data: CandleItem[] = [];
  private _lineColor = '#2962FF';
  private _lineWidth: LineWidth = 2;

  get type(): ChartType {
    return this._type;
  }

  /** Grafik + mum serisi oluşturulduktan hemen sonra (ilk setData'dan önce) çağrılır. */
  attach(chart: IChartApi, candle: CandleApi): void {
    if (this._candle === candle) return;
    this.detach();
    this._chart = chart;
    this._candle = candle;
    this._desired = { ...(candle.options() as unknown as Record<string, unknown>) };
    this._data = [];
    const orig: OriginalMethods = {
      setData: candle.setData.bind(candle),
      update: candle.update.bind(candle),
      pop: candle.pop.bind(candle),
      applyOptions: candle.applyOptions.bind(candle),
    };
    this._orig = orig;
    const self = this;
    const patched = candle as unknown as Record<string, unknown>;
    patched.setData = function setData(data: CandleItem[]) {
      self._data = data.slice();
      orig.setData(self._type === 'line' ? data.map(stripCandleColors) : data);
      if (self._type === 'line') self._line?.setData(data.map(toLinePoint));
    };
    patched.update = function update(bar: CandleItem, historicalUpdate?: boolean) {
      self._mirrorUpdate(bar);
      orig.update(self._type === 'line' ? stripCandleColors(bar) : bar, historicalUpdate);
      if (self._type === 'line') self._line?.update(toLinePoint(bar), historicalUpdate);
    };
    patched.pop = function pop(count: number) {
      const n = Math.max(0, Math.min(count, self._data.length));
      self._data.splice(self._data.length - n, n);
      const removed = orig.pop(count);
      if (self._type === 'line' && self._line) self._line.pop(count);
      return removed;
    };
    patched.applyOptions = function applyOptions(opts: CandlestickSeriesPartialOptions) {
      Object.assign(self._desired, opts);
      if (self._type === 'line') {
        orig.applyOptions({ ...opts, ...LINE_MODE_CANDLE_OVERRIDES });
        self._forwardToLine(opts as Record<string, unknown>);
      } else {
        orig.applyOptions(opts);
      }
    };
    if (this._type === 'line') this._enterLine();
  }

  /** Grafik kaldırılmadan önce çağrılır (StrictMode çift mount güvenli). */
  detach(): void {
    const candle = this._candle;
    if (candle && this._orig) {
      const patched = candle as unknown as Record<string, unknown>;
      delete patched.setData;
      delete patched.update;
      delete patched.pop;
      delete patched.applyOptions;
    }
    if (this._chart && this._line) {
      try {
        this._chart.removeSeries(this._line);
      } catch {
        // grafik zaten kaldırılmış olabilir
      }
    }
    this._chart = null;
    this._candle = null;
    this._line = null;
    this._orig = null;
    this._data = [];
  }

  setType(type: ChartType): void {
    if (type === this._type) return;
    this._type = type;
    if (!this._candle) return;
    if (type === 'line') this._enterLine();
    else this._exitLine();
  }

  /** Grafik ayarlarından çizgi rengi/kalınlığı (taslak önizleme dahil). */
  setLineStyle(color: string, width: 1 | 2 | 3 | 4): void {
    this._lineColor = color;
    this._lineWidth = width as LineWidth;
    this._line?.applyOptions({ color, lineWidth: width as LineWidth });
  }

  /** Mıknatıs çözümlemesi için geometri: çizgi modunda barlar yalnız kapanış gösterir. */
  magnetGeometry<T extends { bars: readonly CandleBar[] }>(geom: T): T {
    if (this._type !== 'line') return geom;
    return { ...geom, bars: closeOnlyBars(geom.bars) };
  }

  /** Test/teşhis: çizgi serisi (yalnız çizgi modunda). */
  getLineSeries(): LineApi | null {
    return this._line;
  }

  private _mirrorUpdate(bar: CandleItem): void {
    const data = this._data;
    const t = getTime(bar);
    const last = data[data.length - 1];
    if (!last || !(t <= getTime(last))) {
      data.push(bar);
      return;
    }
    if (t === getTime(last)) {
      data[data.length - 1] = bar;
      return;
    }
    let lo = 0;
    let hi = data.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const mt = getTime(data[mid]);
      if (mt === t) {
        data[mid] = bar;
        return;
      }
      if (mt < t) lo = mid + 1;
      else hi = mid - 1;
    }
  }

  private _lineOptionsFromDesired(): LineSeriesPartialOptions {
    const d = this._desired;
    const opts: Record<string, unknown> = {
      color: this._lineColor,
      lineWidth: this._lineWidth,
      crosshairMarkerVisible: true,
      lastPriceAnimation: LastPriceAnimationMode.Disabled,
      title: '',
    };
    for (const key of FORWARDED_KEYS) {
      if (d[key] !== undefined) opts[key] = d[key];
    }
    return opts as LineSeriesPartialOptions;
  }

  private _forwardToLine(opts: Record<string, unknown>): void {
    const line = this._line;
    if (!line) return;
    const fwd: Record<string, unknown> = {};
    let any = false;
    for (const key of FORWARDED_KEYS) {
      if (opts[key] !== undefined) {
        fwd[key] = opts[key];
        any = true;
      }
    }
    if (any) line.applyOptions(fwd as LineSeriesPartialOptions);
  }

  private _enterLine(): void {
    const chart = this._chart;
    const candle = this._candle;
    const orig = this._orig;
    if (!chart || !candle || !orig) return;
    if (!this._line) {
      const paneIndex = candle.getPane().paneIndex();
      this._line = chart.addSeries(LineSeries, this._lineOptionsFromDesired(), paneIndex);
      // Mum serisinin (ve ona bağlı çizim/alarm primitive'lerinin) altına.
      try {
        this._line.setSeriesOrder(candle.seriesOrder());
      } catch {
        // eski sürüm / tek seri: sıra zaten doğru
      }
    }
    orig.applyOptions(LINE_MODE_CANDLE_OVERRIDES);
    if (this._data.length > 0) {
      orig.setData(this._data.map(stripCandleColors));
      this._line.setData(this._data.map(toLinePoint));
    }
  }

  private _exitLine(): void {
    const chart = this._chart;
    const orig = this._orig;
    if (!chart || !orig) return;
    if (this._line) {
      chart.removeSeries(this._line);
      this._line = null;
    }
    const restore: Record<string, unknown> = {};
    for (const key of Object.keys(LINE_MODE_CANDLE_OVERRIDES)) {
      restore[key] = this._desired[key];
    }
    // autoscaleInfoProvider: undefined açıkça sıfırlanır (LWC merge undefined'ı atlamaz bu anahtar için).
    restore.autoscaleInfoProvider = undefined;
    orig.applyOptions(restore as CandlestickSeriesPartialOptions);
    if (this._data.length > 0) orig.setData(this._data);
  }
}
