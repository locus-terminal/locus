//+------------------------------------------------------------------+
//| TVCalendarExport.mq5                                              |
//| [W1-E | MT5 ekonomik takvim 2026-11-28]                           |
//|                                                                  |
//| Neden: Kullanıcı ForexFactory istedi; FF kullanım koşulları       |
//| içeriğin izinsiz kullanımını yasaklıyor. Yasal alternatif:       |
//| kullanıcının kendi MT5 terminalindeki MetaQuotes ekonomik         |
//| takvimi. Python `MetaTrader5` paketinde takvim fonksiyonu yok, bu |
//| yüzden bu MQL5 servisi takvimi JSON dosyasına yazar; yerel köprü  |
//| (scripts/mt5_bridge.py) dosyayı okur.                             |
//|                                                                  |
//| - Tür: Service (#property service). Grafiğe bağlı değildir; bir   |
//|   kez "Servis ekle" ile başlatılınca MT5 her açılışta otomatik    |
//|   yeniden başlatır.                                               |
//| - Çıktı: Terminal\Common\Files\tv_calendar.json (FILE_COMMON),    |
//|   atomik: önce .tmp yazılır, sonra FileMove(FILE_REWRITE).        |
//| - Yalnız okuma: emir/işlem, ağ isteği, DLL YOK.                   |
//| - Saat: MQL5 takvim fonksiyonları TİCARET SUNUCUSU saatini        |
//|   kullanır (TimeTradeServer). Ham sunucu saati (timeServer) ve o  |
//|   anki ofset (TimeTradeServer - TimeGMT, 15 dk'ya yuvarlı)        |
//|   birlikte yazılır; UTC dönüşümünü köprü, mum barlarıyla AYNI     |
//|   kuralla (FOREX.com "NY+7": UTC+2 kış / UTC+3 yaz, olay anına    |
//|   göre DST) yapar. timeUtc alanı yalnız yedektir (tek ofset).     |
//| - Değerler: MqlCalendarValue *_value alanları değer*10^6 tamsayı; |
//|   LONG_MIN = değer yok -> JSON null. Ham tamsayı yazılır, bölme   |
//|   köprüde yapılır (ondalık biçim hatası olmasın).                 |
//| - Enum alanları EnumToString ile metin yazılır (sabit adlarına    |
//|   bağımlı derleme hatası riski yok; köprü öneki temizler).        |
//+------------------------------------------------------------------+
#property service
#property copyright   "TV chart app (local use)"
#property version     "1.00"
#property description "MetaQuotes ekonomik takvimini yerel grafik uygulaması için JSON'a yazar (yalnız okuma)."

#define TVCAL_SCHEMA            1
#define TVCAL_EXPORTER_VERSION  1

input int    InpIntervalSec   = 60;                                  // Tam dışa aktarma aralığı (sn)
input int    InpDaysBack      = 1;                                   // Geçmiş gün
input int    InpDaysForward   = 14;                                  // Gelecek gün
input string InpCurrencies    = "USD,EUR,GBP,JPY,AUD,NZD,CAD,CHF";   // Para birimleri
input string InpFileName      = "tv_calendar.json";                  // Common\Files altındaki dosya

//--- önbellekler
MqlCalendarCountry g_countries[];
ulong              g_ev_ids[];
MqlCalendarEvent   g_events[];
ulong              g_cacheBuiltMs = 0;
string             g_currencies[];

//+------------------------------------------------------------------+
//| JSON dizge kaçışı                                                 |
//+------------------------------------------------------------------+
string JsonEscape(const string s)
  {
   string out = "";
   int n = StringLen(s);
   for(int i = 0; i < n; i++)
     {
      ushort c = StringGetCharacter(s, i);
      if(c == '"')
         StringAdd(out, "\\\"");
      else if(c == '\\')
         StringAdd(out, "\\\\");
      else if(c == '\n')
         StringAdd(out, "\\n");
      else if(c == '\r')
         StringAdd(out, "\\r");
      else if(c == '\t')
         StringAdd(out, "\\t");
      else if(c < 0x20)
         StringAdd(out, StringFormat("\\u%04X", (uint)c));
      else
         StringAdd(out, ShortToString(c));
     }
   return out;
  }

string JsonStr(const string s)
  {
   return "\"" + JsonEscape(s) + "\"";
  }

//--- değer*10^6 tamsayı; LONG_MIN = yok
string JsonRaw(const long v)
  {
   if(v == LONG_MIN)
      return "null";
   return IntegerToString(v);
  }

//+------------------------------------------------------------------+
//| Para birimi listesini ayrıştır                                    |
//+------------------------------------------------------------------+
void ParseCurrencies()
  {
   string parts[];
   int n = StringSplit(InpCurrencies, ',', parts);
   ArrayResize(g_currencies, 0);
   for(int i = 0; i < n; i++)
     {
      string c = parts[i];
      StringTrimLeft(c);
      StringTrimRight(c);
      StringToUpper(c);
      if(StringLen(c) != 3)
         continue;
      int k = ArraySize(g_currencies);
      ArrayResize(g_currencies, k + 1);
      g_currencies[k] = c;
     }
  }

//+------------------------------------------------------------------+
//| Ülke / olay önbelleği (saatte bir yenilenir)                      |
//+------------------------------------------------------------------+
void RefreshCachesIfNeeded()
  {
   ulong now = GetTickCount64();
   if(g_cacheBuiltMs != 0 && now - g_cacheBuiltMs < 3600000 && ArraySize(g_countries) > 0)
      return;
   ResetLastError();
   int n = CalendarCountries(g_countries);
   if(n <= 0)
      PrintFormat("TVCalendarExport: CalendarCountries başarısız (hata %d)", GetLastError());
   ArrayResize(g_ev_ids, 0);
   ArrayResize(g_events, 0);
   g_cacheBuiltMs = now;
  }

int CountryIndex(const ulong country_id)
  {
   int n = ArraySize(g_countries);
   for(int i = 0; i < n; i++)
      if(g_countries[i].id == country_id)
         return i;
   return -1;
  }

//--- olay meta verisinin dizideki indeksi (yoksa CalendarEventById ile eklenir), bulunamazsa -1
int EventIndex(const ulong event_id)
  {
   int n = ArraySize(g_ev_ids);
   for(int i = 0; i < n; i++)
      if(g_ev_ids[i] == event_id)
         return i;
   ArrayResize(g_ev_ids, n + 1, 256);
   ArrayResize(g_events, n + 1, 256);
   if(!CalendarEventById(event_id, g_events[n]))
     {
      ArrayResize(g_ev_ids, n);
      ArrayResize(g_events, n);
      return -1;
     }
   g_ev_ids[n] = event_id;
   return n;
  }

//+------------------------------------------------------------------+
//| Atomik yazma: .tmp (UTF-8, BOM yok) -> FileMove(FILE_REWRITE)     |
//+------------------------------------------------------------------+
bool WriteAtomic(const string name, const string content)
  {
   string tmp = name + ".tmp";
   uchar bytes[];
   int len = StringToCharArray(content, bytes, 0, WHOLE_ARRAY, CP_UTF8);
   if(len <= 0)
      return false;
   len -= 1; // StringToCharArray sondaki 0 baytını da sayar
   ResetLastError();
   int h = FileOpen(tmp, FILE_WRITE | FILE_BIN | FILE_COMMON);
   if(h == INVALID_HANDLE)
     {
      PrintFormat("TVCalendarExport: %s açılamadı (hata %d)", tmp, GetLastError());
      return false;
     }
   uint written = FileWriteArray(h, bytes, 0, len);
   FileClose(h);
   if((int)written != len)
     {
      PrintFormat("TVCalendarExport: eksik yazım %u/%d", written, len);
      return false;
     }
   //--- okuyucu (köprü) dosyayı o an açık tutuyorsa Windows yeniden adlandırmayı reddedebilir: kısa tekrar
   for(int attempt = 0; attempt < 5; attempt++)
     {
      ResetLastError();
      if(FileMove(tmp, FILE_COMMON, name, FILE_REWRITE | FILE_COMMON))
         return true;
      Sleep(200);
     }
   PrintFormat("TVCalendarExport: FileMove başarısız (hata %d)", GetLastError());
   return false;
  }

//+------------------------------------------------------------------+
//| Tek değer -> JSON nesnesi                                         |
//+------------------------------------------------------------------+
bool AppendValue(string &json, bool first, const MqlCalendarValue &v, const long offsetSec)
  {
   int ei = EventIndex(v.event_id);
   if(ei < 0)
      return false;
   int ci = CountryIndex(g_events[ei].country_id);
   string country  = (ci >= 0) ? g_countries[ci].code : "";
   string currency = (ci >= 0) ? g_countries[ci].currency : "";

   string item = first ? "" : ",";
   StringAdd(item, "{\"id\":" + IntegerToString((long)v.id));
   StringAdd(item, ",\"eventId\":" + IntegerToString((long)v.event_id));
   StringAdd(item, ",\"timeServer\":" + IntegerToString((long)v.time));
   StringAdd(item, ",\"timeUtc\":" + IntegerToString((long)v.time - offsetSec));
   StringAdd(item, ",\"periodServer\":" + IntegerToString((long)v.period));
   StringAdd(item, ",\"revision\":" + IntegerToString(v.revision));
   StringAdd(item, ",\"country\":" + JsonStr(country));
   StringAdd(item, ",\"currency\":" + JsonStr(currency));
   StringAdd(item, ",\"name\":" + JsonStr(g_events[ei].name));
   StringAdd(item, ",\"code\":" + JsonStr(g_events[ei].event_code));
   StringAdd(item, ",\"importance\":" + JsonStr(EnumToString(g_events[ei].importance)));
   StringAdd(item, ",\"type\":" + JsonStr(EnumToString(g_events[ei].type)));
   StringAdd(item, ",\"timeMode\":" + JsonStr(EnumToString(g_events[ei].time_mode)));
   StringAdd(item, ",\"unit\":" + JsonStr(EnumToString(g_events[ei].unit)));
   StringAdd(item, ",\"multiplier\":" + JsonStr(EnumToString(g_events[ei].multiplier)));
   StringAdd(item, ",\"digits\":" + IntegerToString((long)g_events[ei].digits));
   StringAdd(item, ",\"impact\":" + JsonStr(EnumToString(v.impact_type)));
   StringAdd(item, ",\"actualRaw\":" + JsonRaw(v.actual_value));
   StringAdd(item, ",\"forecastRaw\":" + JsonRaw(v.forecast_value));
   StringAdd(item, ",\"previousRaw\":" + JsonRaw(v.prev_value));
   StringAdd(item, ",\"revisedRaw\":" + JsonRaw(v.revised_prev_value));
   StringAdd(item, "}");
   StringAdd(json, item);
   return true;
  }

//+------------------------------------------------------------------+
//| Tam dışa aktarma                                                  |
//+------------------------------------------------------------------+
bool ExportCalendar()
  {
   RefreshCachesIfNeeded();
   datetime serverNow = TimeTradeServer();
   datetime gmtNow    = TimeGMT();
   long offset = (long)serverNow - (long)gmtNow;
   offset = (long)MathRound((double)offset / 900.0) * 900;
   datetime from = (datetime)((long)serverNow - (long)InpDaysBack * 86400);
   datetime to   = (datetime)((long)serverNow + (long)InpDaysForward * 86400);

   string events = "";
   int total = 0;
   int lastErr = 0;
   string errCurrencies = "";
   int nc = ArraySize(g_currencies);
   for(int i = 0; i < nc; i++)
     {
      MqlCalendarValue values[];
      ResetLastError();
      int n = CalendarValueHistory(values, from, to, NULL, g_currencies[i]);
      if(n < 0 || (n == 0 && GetLastError() != 0))
        {
         lastErr = GetLastError();
         StringAdd(errCurrencies, (StringLen(errCurrencies) ? "," : "") + g_currencies[i]);
         continue;
        }
      for(int k = 0; k < n; k++)
        {
         if(AppendValue(events, total == 0, values[k], offset))
            total++;
        }
     }

   string json = "{";
   StringAdd(json, "\"schema\":" + IntegerToString(TVCAL_SCHEMA));
   StringAdd(json, ",\"exporterVersion\":" + IntegerToString(TVCAL_EXPORTER_VERSION));
   StringAdd(json, ",\"source\":\"metaquotes-mt5-calendar\"");
   StringAdd(json, ",\"generatedAtUtc\":" + IntegerToString((long)gmtNow));
   StringAdd(json, ",\"serverTime\":" + IntegerToString((long)serverNow));
   StringAdd(json, ",\"serverUtcOffsetSec\":" + IntegerToString(offset));
   StringAdd(json, ",\"intervalSec\":" + IntegerToString(InpIntervalSec));
   StringAdd(json, ",\"fromServer\":" + IntegerToString((long)from));
   StringAdd(json, ",\"toServer\":" + IntegerToString((long)to));
   StringAdd(json, ",\"terminalConnected\":" + (TerminalInfoInteger(TERMINAL_CONNECTED) != 0 ? "true" : "false"));
   StringAdd(json, ",\"company\":" + JsonStr(AccountInfoString(ACCOUNT_COMPANY)));
   StringAdd(json, ",\"lastError\":" + IntegerToString(lastErr));
   StringAdd(json, ",\"errorCurrencies\":" + JsonStr(errCurrencies));
   StringAdd(json, ",\"count\":" + IntegerToString(total));
   StringAdd(json, ",\"events\":[");
   StringAdd(json, events);
   StringAdd(json, "]}");
   return WriteAtomic(InpFileName, json);
  }

//+------------------------------------------------------------------+
//| Servis giriş noktası                                              |
//+------------------------------------------------------------------+
void OnStart()
  {
   ParseCurrencies();
   int interval = (InpIntervalSec < 10) ? 10 : InpIntervalSec;
   PrintFormat("TVCalendarExport v%d başladı: Common\\Files\\%s, %d para birimi, %d sn",
               TVCAL_EXPORTER_VERSION, InpFileName, ArraySize(g_currencies), interval);

   //--- değişiklik algılama: ilk çağrı change_id'yi takvim veritabanının o anki durumuna ayarlar
   ulong changeId = 0;
   MqlCalendarValue changed[];
   CalendarValueLast(changeId, changed);

   ulong nextFullMs = 0;
   while(!IsStopped())
     {
      bool dirty = false;
      if(changeId == 0)
         CalendarValueLast(changeId, changed);
      else if(CalendarValueLast(changeId, changed) > 0)
         dirty = true; // yeni actual/forecast/revize geldi: beklemeden yaz

      ulong now = GetTickCount64();
      if(dirty || now >= nextFullMs)
        {
         if(!ExportCalendar())
            Print("TVCalendarExport: dışa aktarma yazılamadı; sonraki turda tekrar denenecek");
         nextFullMs = now + (ulong)interval * 1000;
        }
      //--- ~5 sn bekle, durdurma isteğine hızlı yanıt ver
      for(int i = 0; i < 50 && !IsStopped(); i++)
         Sleep(100);
     }
   Print("TVCalendarExport durduruldu");
  }
//+------------------------------------------------------------------+
