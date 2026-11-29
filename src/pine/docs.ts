// [PINE] Fonksiyon açıklamaları: editörde otomatik tamamlama, imleç altındaki adın açıklaması ve
// "Açıklamalar" paneli buradan beslenir. Pine Script referansındaki karşılıklarıyla aynı adlar.

export interface PineDoc {
  name: string;
  kind: 'fonksiyon' | 'değişken' | 'sabit' | 'nesne';
  signature: string;
  desc: string;
  example?: string;
  group: string;
}

export const PINE_DOCS: PineDoc[] = [
  // --- temel ---
  { group: 'Temel', name: 'indicator', kind: 'fonksiyon', signature: 'indicator(title, { overlay: true, shorttitle })', desc: 'Scriptin adını ve nerede çizileceğini belirler. overlay: true → fiyat grafiğinin üstüne; false → altta ayrı bölmede (RSI gibi). İlk satırda bir kez çağrılır.', example: 'indicator("RSI", { overlay: false })' },
  { group: 'Temel', name: 'open', kind: 'değişken', signature: 'open', desc: 'Barın açılış fiyatı. open[1] bir önceki barın açılışı.' },
  { group: 'Temel', name: 'high', kind: 'değişken', signature: 'high', desc: 'Barın en yüksek fiyatı. high[2] iki bar önceki.' },
  { group: 'Temel', name: 'low', kind: 'değişken', signature: 'low', desc: 'Barın en düşük fiyatı.' },
  { group: 'Temel', name: 'close', kind: 'değişken', signature: 'close', desc: 'Barın kapanış fiyatı (canlı barda son fiyat). close[1] önceki kapanış.', example: 'const yukari = close > close[1]' },
  { group: 'Temel', name: 'volume', kind: 'değişken', signature: 'volume', desc: 'Bar hacmi (MT5 tick hacmi).' },
  { group: 'Temel', name: 'hl2', kind: 'değişken', signature: 'hl2', desc: '(high + low) / 2' },
  { group: 'Temel', name: 'hlc3', kind: 'değişken', signature: 'hlc3', desc: '(high + low + close) / 3' },
  { group: 'Temel', name: 'ohlc4', kind: 'değişken', signature: 'ohlc4', desc: '(open + high + low + close) / 4' },
  { group: 'Temel', name: 'time', kind: 'değişken', signature: 'time', desc: 'Bar açılış zamanı (UNIX milisaniye, Pine ile aynı).' },
  { group: 'Temel', name: 'bar_index', kind: 'değişken', signature: 'bar_index', desc: 'Barın sıra numarası (ilk bar 0). box.new / line.new için x koordinatıdır.' },
  { group: 'Temel', name: 'last_bar_index', kind: 'değişken', signature: 'last_bar_index', desc: 'Son barın sıra numarası. Yalnız son barda çizim yapmak için: if (bar_index === last_bar_index) { … }' },
  { group: 'Temel', name: 'na', kind: 'sabit', signature: 'na', desc: 'Değer yok (NaN). plot(na) o barda çizmez.' },
  { group: 'Temel', name: 'nz', kind: 'fonksiyon', signature: 'nz(x, yerine = 0)', desc: 'x değer yoksa (na) yerine verilen sayıyı döndürür.', example: 'nz(close[1], close)' },
  { group: 'Temel', name: 'isna', kind: 'fonksiyon', signature: 'isna(x)', desc: 'x değer yoksa true. (Pine: na(x))' },
  { group: 'Temel', name: 'persist', kind: 'fonksiyon', signature: 'persist(başlangıç)', desc: "Pine'daki `var` karşılığı: barlar arasında korunan nesne. İlk barda bir kez oluşturulur.", example: 'const s = persist({ sayac: 0 })\nif (close > open) s.sayac++' },
  { group: 'Temel', name: 'series', kind: 'fonksiyon', signature: 'series(değer)', desc: 'Kendi hesapladığın değere geçmiş verir: x = series(high - low) yazınca x[1] önceki barın değeri olur.', example: 'const aralik = series(high - low)\nconst buyudu = aralik > aralik[1]' },
  { group: 'Temel', name: 'syminfo.ticker', kind: 'değişken', signature: 'syminfo.ticker', desc: 'Sembol adı (örn. EURUSD).' },
  { group: 'Temel', name: 'timeframe.period', kind: 'değişken', signature: 'timeframe.period', desc: "Grafiğin zaman dilimi ('15m', '1h', 'D'…)." },
  { group: 'Temel', name: 'timeframe.isintraday', kind: 'değişken', signature: 'timeframe.isintraday', desc: 'Gün içi zaman diliminde true.' },

  // --- çizim ---
  { group: 'Çizim', name: 'plot', kind: 'fonksiyon', signature: 'plot(değer, başlık, { color, linewidth, style })', desc: "Her bar için bir değer çizer (çizgi). style: plot_style.line / stepline / histogram / circles / area. Renk bar bar değişebilir.", example: 'plot(ta.sma(close, 50), "SMA 50", { color: color.blue, linewidth: 2 })' },
  { group: 'Çizim', name: 'plotshape', kind: 'fonksiyon', signature: 'plotshape(koşul, { location, shape, color, text })', desc: 'Koşul doğru olan barda işaret koyar. location: location.abovebar / belowbar. shape: shape.arrowup, arrowdown, circle, square, triangleup, triangledown, labelup, labeldown.', example: 'plotshape(close > open, { location: location.belowbar, shape: shape.arrowup, color: color.green, text: "AL" })' },
  { group: 'Çizim', name: 'plotchar', kind: 'fonksiyon', signature: 'plotchar(koşul, { … })', desc: 'plotshape ile aynı (Pine uyumluluğu için).' },
  { group: 'Çizim', name: 'hline', kind: 'fonksiyon', signature: 'hline(fiyat, başlık, { color, linestyle, linewidth })', desc: 'Sabit yatay çizgi (RSI 70/30 gibi). linestyle: hline_style.solid / dashed / dotted.', example: 'hline(70, "Aşırı alım", { color: color.red })' },
  { group: 'Çizim', name: 'bgcolor', kind: 'fonksiyon', signature: 'bgcolor(renk)', desc: 'O barın arka planını boyar. na verirsen boyamaz.', example: 'bgcolor(hour() === 9 ? color.new(color.blue, 85) : na)' },
  { group: 'Çizim', name: 'box.new', kind: 'fonksiyon', signature: 'box.new(sol_bar, üst, sağ_bar, alt, { border_color, bgcolor, text })', desc: 'Kutu çizer. Sol/sağ bar_index ile verilir. Döndürdüğü kutu box.set_right / set_top / set_bottom ile güncellenir. En fazla 500 kutu (Pine gibi eskiler silinir).', example: 'const b = box.new(bar_index - 10, high, bar_index, low, { bgcolor: color.new(color.teal, 80) })' },
  { group: 'Çizim', name: 'box.set_right', kind: 'fonksiyon', signature: 'box.set_right(kutu, bar)', desc: 'Kutunun sağ kenarını taşır.' },
  { group: 'Çizim', name: 'box.set_top', kind: 'fonksiyon', signature: 'box.set_top(kutu, fiyat)', desc: 'Kutunun üst kenarı.' },
  { group: 'Çizim', name: 'box.set_bottom', kind: 'fonksiyon', signature: 'box.set_bottom(kutu, fiyat)', desc: 'Kutunun alt kenarı.' },
  { group: 'Çizim', name: 'box.delete', kind: 'fonksiyon', signature: 'box.delete(kutu)', desc: 'Kutuyu siler.' },
  { group: 'Çizim', name: 'line.new', kind: 'fonksiyon', signature: 'line.new(x1, y1, x2, y2, { color, width, style, extend })', desc: 'İki nokta arasında çizgi (x = bar_index). extend: extend.right ile sağa uzar. En fazla 500 çizgi.', example: 'line.new(bar_index - 20, high, bar_index, high, { color: color.red, extend: extend.right })' },
  { group: 'Çizim', name: 'line.set_x2', kind: 'fonksiyon', signature: 'line.set_x2(çizgi, bar)', desc: 'Çizginin bitiş barı.' },
  { group: 'Çizim', name: 'line.set_y1', kind: 'fonksiyon', signature: 'line.set_y1(çizgi, fiyat)', desc: 'Başlangıç fiyatı.' },
  { group: 'Çizim', name: 'line.set_y2', kind: 'fonksiyon', signature: 'line.set_y2(çizgi, fiyat)', desc: 'Bitiş fiyatı.' },
  { group: 'Çizim', name: 'line.delete', kind: 'fonksiyon', signature: 'line.delete(çizgi)', desc: 'Çizgiyi siler.' },

  // --- ayarlar ---
  { group: 'Ayarlar', name: 'input.int', kind: 'fonksiyon', signature: 'input.int(varsayılan, başlık, { minval, maxval, step })', desc: 'Göstergenin ayarlar penceresinde tam sayı alanı oluşturur; değeri oradan değiştirebilirsin.', example: 'const uzunluk = input.int(14, "Uzunluk", { minval: 1 })' },
  { group: 'Ayarlar', name: 'input.float', kind: 'fonksiyon', signature: 'input.float(varsayılan, başlık, { minval, maxval, step })', desc: 'Ondalıklı sayı ayarı.' },
  { group: 'Ayarlar', name: 'input.bool', kind: 'fonksiyon', signature: 'input.bool(varsayılan, başlık)', desc: 'Aç/kapa kutusu.', example: 'const oklar = input.bool(true, "Okları göster")' },
  { group: 'Ayarlar', name: 'input.color', kind: 'fonksiyon', signature: 'input.color(varsayılan, başlık)', desc: 'Renk seçici.', example: 'const renk = input.color(color.orange, "Çizgi rengi")' },
  { group: 'Ayarlar', name: 'input.string', kind: 'fonksiyon', signature: 'input.string(varsayılan, başlık, { options: [...] })', desc: 'Metin ya da açılır liste (options verilirse).', example: 'const mod = input.string("EMA", "Tür", { options: ["EMA", "SMA"] })' },
  { group: 'Ayarlar', name: 'input.source', kind: 'fonksiyon', signature: 'input.source(close, başlık)', desc: 'Kaynak seçici: close, open, high, low, hl2, hlc3, ohlc4.' },

  // --- ta ---
  { group: 'Teknik (ta)', name: 'ta.sma', kind: 'fonksiyon', signature: 'ta.sma(kaynak, uzunluk)', desc: 'Basit hareketli ortalama: son N değerin ortalaması.', example: 'ta.sma(close, 20)' },
  { group: 'Teknik (ta)', name: 'ta.ema', kind: 'fonksiyon', signature: 'ta.ema(kaynak, uzunluk)', desc: "Üstel hareketli ortalama (Pine ile aynı: ilk değer SMA'dan başlar).", example: 'ta.ema(close, 50)' },
  { group: 'Teknik (ta)', name: 'ta.rma', kind: 'fonksiyon', signature: 'ta.rma(kaynak, uzunluk)', desc: "Wilder ortalaması (RSI ve ATR'nin kullandığı)." },
  { group: 'Teknik (ta)', name: 'ta.wma', kind: 'fonksiyon', signature: 'ta.wma(kaynak, uzunluk)', desc: 'Ağırlıklı hareketli ortalama (yeni barlar daha ağır).' },
  { group: 'Teknik (ta)', name: 'ta.rsi', kind: 'fonksiyon', signature: 'ta.rsi(kaynak, uzunluk)', desc: 'Göreceli güç endeksi (0–100).', example: 'indicator("RSI", { overlay: false })\nplot(ta.rsi(close, 14), "RSI")\nhline(70); hline(30)' },
  { group: 'Teknik (ta)', name: 'ta.atr', kind: 'fonksiyon', signature: 'ta.atr(uzunluk)', desc: 'Ortalama gerçek aralık (oynaklık).' },
  { group: 'Teknik (ta)', name: 'ta.tr', kind: 'fonksiyon', signature: 'ta.tr()', desc: 'Gerçek aralık: max(high-low, |high-önceki kapanış|, |low-önceki kapanış|).' },
  { group: 'Teknik (ta)', name: 'ta.highest', kind: 'fonksiyon', signature: 'ta.highest(kaynak, uzunluk)', desc: 'Son N barın en yükseği. Kaynak verilmezse high kullanılır: ta.highest(20).' },
  { group: 'Teknik (ta)', name: 'ta.lowest', kind: 'fonksiyon', signature: 'ta.lowest(kaynak, uzunluk)', desc: 'Son N barın en düşüğü.' },
  { group: 'Teknik (ta)', name: 'ta.stdev', kind: 'fonksiyon', signature: 'ta.stdev(kaynak, uzunluk)', desc: 'Standart sapma.' },
  { group: 'Teknik (ta)', name: 'ta.change', kind: 'fonksiyon', signature: 'ta.change(kaynak, uzunluk = 1)', desc: 'Şimdiki değer eksi N bar önceki değer.' },
  { group: 'Teknik (ta)', name: 'ta.crossover', kind: 'fonksiyon', signature: 'ta.crossover(a, b)', desc: 'a, b\'yi aşağıdan yukarı kestiği barda true.', example: 'ta.crossover(ta.ema(close, 9), ta.ema(close, 21))' },
  { group: 'Teknik (ta)', name: 'ta.crossunder', kind: 'fonksiyon', signature: 'ta.crossunder(a, b)', desc: 'a, b\'yi yukarıdan aşağı kestiği barda true.' },
  { group: 'Teknik (ta)', name: 'ta.cross', kind: 'fonksiyon', signature: 'ta.cross(a, b)', desc: 'Her iki yönde kesişimde true.' },
  { group: 'Teknik (ta)', name: 'ta.macd', kind: 'fonksiyon', signature: 'ta.macd(kaynak, hızlı, yavaş, sinyal)', desc: '[macd, sinyal, histogram] döndürür.', example: 'const [m, s, h] = ta.macd(close, 12, 26, 9)' },
  { group: 'Teknik (ta)', name: 'ta.bb', kind: 'fonksiyon', signature: 'ta.bb(kaynak, uzunluk, çarpan)', desc: 'Bollinger: [orta, üst, alt] döndürür.', example: 'const [orta, ust, alt] = ta.bb(close, 20, 2)' },
  { group: 'Teknik (ta)', name: 'ta.cum', kind: 'fonksiyon', signature: 'ta.cum(kaynak)', desc: 'İlk bardan bu yana toplam.' },
  { group: 'Teknik (ta)', name: 'ta.barssince', kind: 'fonksiyon', signature: 'ta.barssince(koşul)', desc: 'Koşulun en son doğru olduğu bardan bu yana geçen bar sayısı.' },
  { group: 'Teknik (ta)', name: 'ta.valuewhen', kind: 'fonksiyon', signature: 'ta.valuewhen(koşul, kaynak, kaçıncı = 0)', desc: 'Koşulun doğru olduğu son (ya da N. önceki) bardaki kaynak değeri.' },
  { group: 'Teknik (ta)', name: 'ta.pivothigh', kind: 'fonksiyon', signature: 'ta.pivothigh(kaynak, sol, sağ)', desc: 'Tepe (pivot high): sol ve sağ bar sayısıyla doğrulanır; değer "sağ" bar gecikmeyle gelir (Pine ile aynı).', example: 'const ph = ta.pivothigh(high, 5, 5)\nplotshape(!isna(ph), { location: location.abovebar })' },
  { group: 'Teknik (ta)', name: 'ta.pivotlow', kind: 'fonksiyon', signature: 'ta.pivotlow(kaynak, sol, sağ)', desc: 'Dip (pivot low).' },

  // --- zaman ---
  { group: 'Zaman', name: 'hour', kind: 'fonksiyon', signature: 'hour(zaman = time, saat_dilimi = "America/New_York")', desc: 'Barın saati (0–23). Varsayılan New York saati.', example: 'const londra = hour() >= 3 && hour() < 5' },
  { group: 'Zaman', name: 'minute', kind: 'fonksiyon', signature: 'minute(zaman, saat_dilimi)', desc: 'Dakika (0–59).' },
  { group: 'Zaman', name: 'dayofweek', kind: 'fonksiyon', signature: 'dayofweek(zaman, saat_dilimi)', desc: 'Haftanın günü: 1 = Pazar … 7 = Cumartesi (Pine ile aynı).' },
  { group: 'Zaman', name: 'dayofmonth', kind: 'fonksiyon', signature: 'dayofmonth(zaman, saat_dilimi)', desc: 'Ayın günü.' },
  { group: 'Zaman', name: 'month', kind: 'fonksiyon', signature: 'month(zaman, saat_dilimi)', desc: 'Ay (1–12).' },
  { group: 'Zaman', name: 'year', kind: 'fonksiyon', signature: 'year(zaman, saat_dilimi)', desc: 'Yıl.' },

  // --- math / renk ---
  { group: 'Matematik', name: 'math.abs', kind: 'fonksiyon', signature: 'math.abs(x)', desc: 'Mutlak değer.' },
  { group: 'Matematik', name: 'math.max', kind: 'fonksiyon', signature: 'math.max(a, b, …)', desc: 'En büyüğü.' },
  { group: 'Matematik', name: 'math.min', kind: 'fonksiyon', signature: 'math.min(a, b, …)', desc: 'En küçüğü.' },
  { group: 'Matematik', name: 'math.round', kind: 'fonksiyon', signature: 'math.round(x, basamak = 0)', desc: 'Yuvarlar.' },
  { group: 'Matematik', name: 'math.avg', kind: 'fonksiyon', signature: 'math.avg(a, b, …)', desc: 'Ortalama.' },
  { group: 'Matematik', name: 'math.sqrt', kind: 'fonksiyon', signature: 'math.sqrt(x)', desc: 'Karekök.' },
  { group: 'Matematik', name: 'math.pow', kind: 'fonksiyon', signature: 'math.pow(a, b)', desc: 'a üzeri b.' },
  { group: 'Renk', name: 'color.new', kind: 'fonksiyon', signature: 'color.new(renk, saydamlık 0–100)', desc: 'Rengi saydamlaştırır (100 = görünmez).', example: 'color.new(color.red, 80)' },
  { group: 'Renk', name: 'color.rgb', kind: 'fonksiyon', signature: 'color.rgb(r, g, b, saydamlık)', desc: 'RGB renk.' },
  { group: 'Renk', name: 'color.red', kind: 'sabit', signature: 'color.red / green / blue / orange / yellow / purple / teal / gray / white / black / aqua / lime / fuchsia / maroon / navy / olive / silver', desc: 'Hazır renkler. "#FF0000" gibi hex de yazılabilir.' },

  // --- dil ---
  { group: 'Dil (Pine farkları)', name: 'if', kind: 'nesne', signature: 'if (koşul) { … } else { … }', desc: "JavaScript yazımı: koşul parantez içinde, blok süslü parantezde. Pine'daki girinti yerine { }." },
  { group: 'Dil (Pine farkları)', name: 'const', kind: 'nesne', signature: 'const ad = değer', desc: "Pine'daki `ad = değer` yerine. Değişecekse `let`. Barlar arası korunacaksa persist()." },
  { group: 'Dil (Pine farkları)', name: '===', kind: 'nesne', signature: 'a === b  /  a == b', desc: "Eşitlik. close, high gibi seriler için `==` kullan (=== seriyle sayıyı karşılaştıramaz). `and`/`or`/`not` yerine `&&`, `||`, `!`. Üçlü: koşul ? a : b." },
];

const BY_NAME = new Map(PINE_DOCS.map((d) => [d.name, d]));

export function findDoc(name: string): PineDoc | undefined {
  return BY_NAME.get(name);
}

export const PINE_COMPLETIONS: string[] = PINE_DOCS.filter((d) => d.kind !== 'nesne').map((d) => d.name);
