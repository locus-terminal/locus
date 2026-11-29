# [MT5 | yasal veri kaynağı 2026-11-27] Yerel MT5 köprüsü: TradingView'in belgelenmemiş
# WebSocket'i yerine, kullanıcının kendi bilgisayarında açık ve giriş yapılmış FOREX.com MT5
# terminalinden MetaQuotes'un resmi `MetaTrader5` Python API'si ile veri okur.
#
# - Yalnız stdlib + MetaTrader5 kullanır; yalnız 127.0.0.1'de dinler.
# - mt5.initialize() ARGÜMANSIZ çağrılır: şifre/kimlik ASLA istenmez veya saklanmaz.
# - Tüm zamanlar UTC'ye çevrilir (bars: UTC saniye, ticks: UTC ms).
"""Local HTTP bridge between the chart app backend and a running MetaTrader 5 terminal."""

from __future__ import annotations

import json
import os
import subprocess
import re
import socket
import sys
import threading
import time
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

try:
    from zoneinfo import ZoneInfo
except Exception:  # pragma: no cover - very old Python
    ZoneInfo = None  # type: ignore[assignment]

import MetaTrader5 as mt5  # noqa: E402  (resmi MetaQuotes paketi)

HOST = "127.0.0.1"
PORT = int(os.environ.get("MT5_BRIDGE_PORT", "8765"))
SCRIPT_DIR = Path(__file__).resolve().parent
DISCOVERED_PATH = Path(
    os.environ.get("MT5_DISCOVERED_PATH")
    or (SCRIPT_DIR.parent / "server" / "mt5-symbols.discovered.json")
)
MAX_COUNT = 5000

# [MT5 | yasal veri kaynağı 2026-11-27] const.md'deki 30 sembol (sıra korunur).
APP_SYMBOLS = [
    "UK100", "GER40", "NQ1!", "ES1!", "YM1!",
    "EURGBP", "EURUSD", "EURAUD", "EURCAD", "EURCHF", "EURNZD", "EURJPY",
    "GBPUSD", "GBPAUD", "GBPCAD", "GBPCHF", "GBPJPY", "GBPNZD",
    "AUDUSD", "AUDNZD", "AUDCAD", "AUDCHF", "AUDJPY",
    "NZDUSD", "NZDCAD", "NZDCHF", "NZDJPY",
    "CADJPY", "CADCHF", "CHFJPY",
    # [2026-11-28] Ek USD pariteleri + kripto
    "USDCAD", "USDCHF", "USDJPY",
    "BTCUSD", "ETHUSD",
    # [arkadaş geri bildirimi 2026-11-29] Metaller (FOREX.com spot: XAUUSD, XAGUSD)
    "XAUUSD", "XAGUSD",
]

# Endeks adayları (FOREX.com MT5 adları webtrader adlarından farklı olabilir).
INDEX_CANDIDATES = {
    "UK100": ["UK100", "UK100.cash", "FTSE100", "UK 100", "UKX", "UK 100 CFD"],
    "GER40": ["GER40", "DE40", "GER30", "DAX40", "DE30", "GER40.cash", "Germany 40"],
    "NQ1!": ["US100", "NAS100", "USTEC", "NDX100", "US Tech 100", "NQ100", "USTech100",
             "US Tech 100 CFD"],
    "ES1!": ["US500", "SPX500", "SP500", "US SP 500", "USSPX500", "US SP 500 CFD"],
    "YM1!": ["US30", "DJ30", "WS30", "WALLST30", "Wall Street", "DOW30", "Wall Street CFD"],
    # Kripto: FOREX.com MT5'te ad "Bitcoin" / "Ethereum"; başka aracı kurumlar için BTCUSD vb.
    "BTCUSD": ["BTCUSD", "Bitcoin", "BTC/USD", "XBTUSD"],
    "ETHUSD": ["ETHUSD", "Ethereum", "ETH/USD"],
    # Metaller: FOREX.com'da XAUUSD / XAGUSD; başka aracı kurumlarda GOLD / SILVER olabilir.
    "XAUUSD": ["XAUUSD", "GOLD", "XAUUSD.cash", "Gold"],
    "XAGUSD": ["XAGUSD", "SILVER", "XAGUSD.cash", "Silver"],
}
INDEX_KEYWORDS = {
    "UK100": ["FTSE", "UK 100"],
    "GER40": ["DAX", "Germany", "GER 40"],
    "NQ1!": ["Nasdaq", "Tech 100"],
    "ES1!": ["S&P 500", "SP 500", "S&P500"],
    "YM1!": ["Dow", "Wall Street"],
}

TIMEFRAMES = {
    "M1": ("TIMEFRAME_M1", 60), "M2": ("TIMEFRAME_M2", 120), "M3": ("TIMEFRAME_M3", 180),
    "M4": ("TIMEFRAME_M4", 240), "M5": ("TIMEFRAME_M5", 300), "M10": ("TIMEFRAME_M10", 600),
    "M15": ("TIMEFRAME_M15", 900), "M30": ("TIMEFRAME_M30", 1800), "H1": ("TIMEFRAME_H1", 3600),
    "H4": ("TIMEFRAME_H4", 14400), "D1": ("TIMEFRAME_D1", 86400), "W1": ("TIMEFRAME_W1", 604800),
    "MN1": ("TIMEFRAME_MN1", 2592000),
}

# Sonek varyantları: "EURUSD.", "EURUSD.x", "EURUSDm", "EURUSD-pro", "UK100.cash" ...
_SUFFIX_RE = re.compile(r"^(?:[._\-#+][A-Za-z0-9._\-]{0,8}|[a-z]{1,3})$")


# ---------------------------------------------------------------------------
# [MT5-LIFECYCLE | kullanıcı isteği 2026-11-27] Kullanıcı MT5'i elle açık tutmak istemiyor:
# - mt5.initialize() terminal kapalıysa onu kendisi başlatır. Köprü, initialize ÖNCESİ çalışan
#   terminal64.exe süreçlerini kaydeder; sonradan ortaya çıkanlar "köprünün açtığı" sayılır.
# - Köprünün açtığı terminalin pencereleri gizlenir (MT5_HIDE_WINDOW=0 ile kapatılır). Kullanıcının
#   kendi açtığı MT5'e ASLA dokunulmaz (gizlenmez, kapatılmaz).
# - Terminal 25 sn içinde hesaba bağlanamazsa (ör. şifre kayıtlı değil) pencere tekrar gösterilir ki
#   kullanıcı giriş yapabilsin.
# - Köprü kapanırken (sunucu durdu) yalnız kendi açtığı terminali kapatır: önce WM_CLOSE, 6 sn sonra
#   gerekirse taskkill. Yalnız stdlib (ctypes + tasklist/taskkill), yeni paket yok.
# ---------------------------------------------------------------------------
IS_WINDOWS = os.name == "nt"
TERMINAL_IMAGE = os.environ.get("MT5_TERMINAL_IMAGE", "terminal64.exe")
HIDE_WINDOW = os.environ.get("MT5_HIDE_WINDOW", "1") != "0"
# [2026-11-28] Birden çok MT5 kurulu olabilir (ör. ayrı bir trade terminali).
# MT5_TERMINAL_PATH verilirse köprü YALNIZ o terminal64.exe'ye bağlanır; diğer terminallere dokunmaz.
TERMINAL_PATH = os.environ.get("MT5_TERMINAL_PATH", "").strip()
_CREATE_NO_WINDOW = 0x08000000
LAUNCHED_PIDS: set[int] = set()
_LAUNCH_LOCK = threading.Lock()


def _terminal_pids() -> set[int]:
    if not IS_WINDOWS:
        return set()
    try:
        out = subprocess.run(
            ["tasklist", "/FI", f"IMAGENAME eq {TERMINAL_IMAGE}", "/FO", "CSV", "/NH"],
            capture_output=True, text=True, errors="ignore", timeout=10,
            creationflags=_CREATE_NO_WINDOW,
        ).stdout
    except Exception:
        return set()
    pids: set[int] = set()
    for line in out.splitlines():
        parts = [p.strip('"') for p in line.split('","')]
        if len(parts) >= 2 and parts[0].strip('"').lower() == TERMINAL_IMAGE.lower():
            try:
                pids.add(int(parts[1].strip('"')))
            except ValueError:
                pass
    return pids


def _pid_path(pid: int) -> str | None:
    """Sürecin exe yolu (Windows, ctypes). Okunamazsa None."""
    if not IS_WINDOWS:
        return None
    import ctypes
    from ctypes import wintypes
    k32 = ctypes.WinDLL("kernel32", use_last_error=True)
    h = k32.OpenProcess(0x1000, False, pid)  # PROCESS_QUERY_LIMITED_INFORMATION
    if not h:
        return None
    try:
        buf = ctypes.create_unicode_buffer(1024)
        n = wintypes.DWORD(1024)
        if k32.QueryFullProcessImageNameW(h, 0, buf, ctypes.byref(n)):
            return buf.value
        return None
    finally:
        k32.CloseHandle(h)


def _is_data_terminal(pid: int) -> bool:
    """[2026-11-28] MT5_TERMINAL_PATH verildiyse yalnız o exe'den çalışan terminal köprünündür;
    kullanıcının trade MT5'i (başka klasör) asla gizlenmez/kapatılmaz."""
    if not TERMINAL_PATH:
        return True
    path = _pid_path(pid)
    return bool(path) and os.path.normcase(os.path.abspath(path)) == os.path.normcase(os.path.abspath(TERMINAL_PATH))


_USER32 = None


def _user32():
    """user32 fonksiyonlarına 64-bit güvenli argtypes ver (HWND int taşmasını önler)."""
    global _USER32
    if _USER32 is None:
        import ctypes
        from ctypes import wintypes
        u = ctypes.windll.user32
        u.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
        u.GetWindowThreadProcessId.restype = wintypes.DWORD
        u.GetWindow.argtypes = [wintypes.HWND, ctypes.c_uint]
        u.GetWindow.restype = wintypes.HWND
        u.IsWindowVisible.argtypes = [wintypes.HWND]
        u.IsWindowVisible.restype = wintypes.BOOL
        u.ShowWindow.argtypes = [wintypes.HWND, ctypes.c_int]
        u.ShowWindow.restype = wintypes.BOOL
        u.PostMessageW.argtypes = [wintypes.HWND, ctypes.c_uint, wintypes.WPARAM, wintypes.LPARAM]
        u.PostMessageW.restype = wintypes.BOOL
        _USER32 = u
    return _USER32


def _windows_of(pids: set[int]) -> list[int]:
    if not IS_WINDOWS or not pids:
        return []
    import ctypes
    from ctypes import wintypes
    user32 = _user32()
    found: list[int] = []
    proc_t = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)

    def cb(hwnd, _lparam):
        pid = wintypes.DWORD()
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
        if pid.value in pids and not user32.GetWindow(hwnd, 4):  # GW_OWNER yok → üst düzey pencere
            found.append(hwnd)
        return True

    user32.EnumWindows(proc_t(cb), 0)
    return found


def _set_launched_visibility(show: bool) -> None:
    if not IS_WINDOWS:
        return
    with _LAUNCH_LOCK:
        pids = set(LAUNCHED_PIDS)
    for hwnd in _windows_of(pids):
        visible = bool(_user32().IsWindowVisible(hwnd))
        if show and not visible:
            _user32().ShowWindow(hwnd, 5)  # SW_SHOW
        elif not show and visible:
            _user32().ShowWindow(hwnd, 0)  # SW_HIDE


def _hide_watch(started_at: float) -> None:
    """Açılıştan sonraki 25 sn boyunca terminal pencerelerini gizli tut; hesap bağlanmadıysa geri göster."""
    while time.time() - started_at < 25:
        _set_launched_visibility(False)
        time.sleep(0.4)
    try:
        with MT5_LOCK:
            info = mt5.terminal_info()
            acct = mt5.account_info()
        logged_in = bool(info is not None and getattr(info, "connected", False) and acct is not None)
    except Exception:
        logged_in = False
    if not logged_in:
        log("MT5 hesaba bağlanamadı (şifre kayıtlı olmayabilir); giriş için pencere gösteriliyor")
        _set_launched_visibility(True)


def _note_launch(before: set[int]) -> None:
    if not IS_WINDOWS:
        return
    if TERMINAL_PATH:
        # Ayrı veri terminali: önceden açık kalmış olsa bile köprünündür (gizle + kapanışta kapat).
        new = {pid for pid in _terminal_pids() if _is_data_terminal(pid)}
    else:
        new = _terminal_pids() - before
    with _LAUNCH_LOCK:
        new -= LAUNCHED_PIDS
        if not new:
            return
        LAUNCHED_PIDS.update(new)
    log(f"MT5 terminali köprü tarafından başlatıldı (pid {sorted(new)}); "
        + ("arka planda gizli çalışıyor" if HIDE_WINDOW else "pencere görünür"))
    if HIDE_WINDOW:
        threading.Thread(target=_hide_watch, args=(time.time(),), daemon=True).start()


def close_launched_terminal() -> None:
    """Yalnız köprünün açtığı terminali kapat (kullanıcının açtığına dokunma)."""
    if not IS_WINDOWS:
        return
    with _LAUNCH_LOCK:
        pids = set(LAUNCHED_PIDS)
        LAUNCHED_PIDS.clear()
    pids &= _terminal_pids()
    if not pids:
        return
    for hwnd in _windows_of(pids):
        _user32().PostMessageW(hwnd, 0x0010, 0, 0)  # WM_CLOSE
    deadline = time.time() + 6
    while time.time() < deadline and (pids & _terminal_pids()):
        time.sleep(0.3)
    for pid in pids & _terminal_pids():
        try:
            subprocess.run(["taskkill", "/PID", str(pid), "/F"], capture_output=True, timeout=10,
                           creationflags=_CREATE_NO_WINDOW)
        except Exception:
            pass
    log("köprünün açtığı MT5 terminali kapatıldı")

MT5_LOCK = threading.Lock()  # MetaTrader5 modülü thread-safe değil.


def log(msg: str) -> None:
    sys.stdout.write(f"{datetime.now().strftime('%H:%M:%S')} {msg}\n")
    sys.stdout.flush()


def _norm(s: str) -> str:
    return re.sub(r"\s+", "", s or "").upper()


def find_symbol(app_id: str, all_symbols: list) -> str | None:
    """Return the MT5 symbol name for an app symbol, or None. `all_symbols`: [{name, description, path}]."""
    candidates = INDEX_CANDIDATES.get(app_id, [app_id])
    names = [s["name"] for s in all_symbols]
    # 1) birebir (büyük/küçük harf duyarsız, boşluk yok sayılır)
    for cand in candidates:
        cn = _norm(cand)
        for name in names:
            if _norm(name) == cn:
                return name
    # 2) sonek varyantları (en kısa isim tercih edilir)
    for cand in candidates:
        cn = _norm(cand)
        hits = []
        for name in names:
            compact = re.sub(r"\s+", "", name)
            if compact.upper().startswith(cn) and len(compact) > len(cn):
                if _SUFFIX_RE.match(compact[len(cn):]):
                    hits.append(name)
        if hits:
            return sorted(hits, key=len)[0]
    # 3) endeksler için description/path anahtar kelime araması
    for kw in INDEX_KEYWORDS.get(app_id, []):
        kwl = kw.lower()
        hits = [
            s["name"] for s in all_symbols
            if kwl in (s.get("description") or "").lower() or kwl in (s.get("path") or "").lower()
        ]
        if hits:
            # [MT5 | final-review] Anahtar kelime hisse/ETF CFD'lerini de yakalayabilir (ör. "Dow" -> Dow Inc.
            # hissesi, "FTSE" -> FTSE China A50). Yolu/açıklaması endeks olanlar varsa yalnız onlardan seç.
            idx = [n for n in hits if _looks_like_index(n, all_symbols)]
            return sorted(idx or hits, key=len)[0]
    return None


def _looks_like_index(name: str, all_symbols: list) -> bool:
    for s in all_symbols:
        if s["name"] == name:
            text = ((s.get("path") or "") + " " + (s.get("description") or "")).lower()
            return "indic" in text or "index" in text or "indeks" in text
    return False


class Bridge:
    def __init__(self) -> None:
        self.connected = False
        self.last_error: str | None = None
        self.mapping: dict[str, str | None] = {s: None for s in APP_SYMBOLS}
        self.all_symbols: list = []
        self._offset_cache: tuple[float, int, str] | None = None  # (computed_at, offset, method)
        self._d1_cache: dict[str, tuple[float, list]] = {}
        self._tick_seen: dict[str, tuple[int, float | None]] = {}

    # ---------- connection ----------
    def connect_once(self) -> bool:
        before = _terminal_pids()  # [MT5-LIFECYCLE] initialize öncesi çalışan terminaller
        with MT5_LOCK:
            # kimlik yok; yalnız hangi terminal (yol) olduğu verilir
            ok = bool(mt5.initialize(path=TERMINAL_PATH) if TERMINAL_PATH else mt5.initialize())
        _note_launch(before)  # [MT5-LIFECYCLE] initialize yeni terminal açtıysa gizle/kaydet
        with MT5_LOCK:
            if not ok:
                self.connected = False
                self.last_error = str(mt5.last_error())
                return False
            self.connected = True
            self.last_error = None
            self._discover_locked()
            term_info = mt5.terminal_info()  # [W1-E] takvim servisinin kurulum yolları
        CALENDAR.note_terminal(term_info)  # [W1-E] arka planda kopyala + derle (kilit dışında)
        return True

    def ensure_connected(self) -> None:
        """Mark disconnected when the terminal went away (calls return None)."""
        with MT5_LOCK:
            info = mt5.terminal_info()
            if info is None:
                self.connected = False
                self.last_error = str(mt5.last_error())
                try:
                    mt5.shutdown()
                except Exception:
                    pass

    def reconnect_loop(self) -> None:
        while True:
            if not self.connected:
                if self.connect_once():
                    log(f"MT5 bağlandı; eşleşen sembol: {self.mapped_count()}/{len(APP_SYMBOLS)}, eksik: {self.missing()}")
                else:
                    log(f"MT5 initialize başarısız: {self.last_error}; 5 sn sonra tekrar")
            else:
                self.ensure_connected()
                if not self.connected:
                    log(f"MT5 bağlantısı koptu: {self.last_error}")
            time.sleep(5)

    # ---------- symbols ----------
    def _discover_locked(self) -> None:
        raw = mt5.symbols_get() or ()
        self.all_symbols = [
            {"name": s.name, "description": getattr(s, "description", "") or "",
             "path": getattr(s, "path", "") or ""}
            for s in raw
        ]
        mapping: dict[str, str | None] = {}
        for app_id in APP_SYMBOLS:
            name = find_symbol(app_id, self.all_symbols)
            if name is not None and not mt5.symbol_select(name, True):
                log(f"symbol_select başarısız: {name} ({mt5.last_error()})")
            mapping[app_id] = name
        self.mapping = mapping
        self._write_discovered()

    def _write_discovered(self) -> None:
        payload = json.dumps(
            {"mapping": self.mapping, "allSymbols": self.all_symbols}, ensure_ascii=False, indent=1
        )
        try:
            if DISCOVERED_PATH.exists() and DISCOVERED_PATH.read_text(encoding="utf-8") == payload:
                return
            DISCOVERED_PATH.parent.mkdir(parents=True, exist_ok=True)
            tmp = DISCOVERED_PATH.with_suffix(".tmp")
            tmp.write_text(payload, encoding="utf-8")
            os.replace(tmp, DISCOVERED_PATH)
        except OSError as exc:
            log(f"eşleştirme dosyası yazılamadı: {exc}")

    def mapped_count(self) -> int:
        return sum(1 for v in self.mapping.values() if v)

    def missing(self) -> list:
        return [k for k, v in self.mapping.items() if not v]

    # ---------- time ----------
    def _observe_tick_locked(self, name: str, tick) -> None:
        """Remember when (wall clock) a symbol's tick last changed; used to detect a live tick."""
        tmsc = int(getattr(tick, "time_msc", 0) or int(tick.time) * 1000)
        prev = self._tick_seen.get(name)
        now = time.time()
        if prev is None:
            self._tick_seen[name] = (tmsc, None)  # ilk görüş: güncelleme anı bilinmiyor
        elif tmsc != prev[0]:
            self._tick_seen[name] = (tmsc, now)

    def server_offset_locked(self) -> tuple[int, str]:
        """Seconds to subtract from MT5 server time to get UTC.

        Canlı tick: son 120 sn içinde DEĞİŞTİĞİ gözlenen bir tick varsa
        round((tick.time - değişim_anı)/900)*900. Yoksa America/New_York + 7 saat kuralı.
        """
        now = time.time()
        if self._offset_cache:
            age = now - self._offset_cache[0]
            if age < (60 if self._offset_cache[2] == "live-tick" else 5):
                return self._offset_cache[1], self._offset_cache[2]
        for app_id in ("EURUSD", "GBPUSD", "EURJPY", "AUDUSD", "EURGBP"):
            name = self.mapping.get(app_id)
            if name:
                tick = mt5.symbol_info_tick(name)
                if tick is not None and tick.time:
                    self._observe_tick_locked(name, tick)
        offset = None
        method = "ny+7"
        best = None
        for tmsc, changed_at in self._tick_seen.values():
            if changed_at is None or now - changed_at > 120:
                continue
            if best is None or changed_at > best[1]:
                best = (tmsc, changed_at)
        if best is not None:
            cand = int(round((best[0] / 1000.0 - best[1]) / 900.0) * 900)
            if abs(cand) <= 14 * 3600:
                offset = cand
                method = "live-tick"
        if offset is None:
            offset = ny_plus7_offset(now)
        self._offset_cache = (now, offset, method)
        return offset, method

    # ---------- data ----------
    @staticmethod
    def _intraday_offset_fn(offset: int):
        """[MT5 | final-review] Per-bar server offset for intraday bars.

        "NY+7" sunucusunun saati ABD yaz saatiyle birlikte kayar (UTC+2 kış / UTC+3 yaz). Tek (şimdiki)
        ofseti tüm geçmişe uygulamak, son DST geçişinden önceki tüm intraday barları 1 saat kaydırırdı
        (ör. Kasım'da Ekim barları). Şimdiki ofset NY+7 kuralıyla eşleşiyorsa her bar için o anın NY+7
        ofseti kullanılır; eşleşmiyorsa (sunucu başka kural izliyor) tek ofset korunur.
        """
        if offset != ny_plus7_offset(time.time()):
            return lambda raw: offset
        cache: dict[int, int] = {}

        def fn(raw: int) -> int:
            key = int(raw) // 3600
            off = cache.get(key)
            if off is None:
                off = ny_plus7_offset(key * 3600 - offset)
                cache[key] = off
            return off

        return fn

    def _rates_to_bars(self, rates, offset: int, tf: str | None = None) -> list:
        # [MT5 | yasal veri kaynağı 2026-11-27] D1/W1/MN1 barları uygulamada (ve TradingView FOREXCOM'da)
        # işlem gününün tarihiyle 00:00 UTC olarak etiketlenir (geri sayım / tarih ekseni bunu varsayar).
        # MT5 bu barları sunucu gece yarısında (NY 17:00 = önceki gün 22:00 UTC) açar; ofset çıkarılırsa
        # her günlük mum bir gün önceki tarihte görünürdü. Bu TF'lerde sunucu takvim tarihi korunur;
        # MT5 haftası Pazar açılır, uygulama/TV haftası Pazartesi etiketlenir.
        calendar = tf in ("D1", "W1", "MN1")
        bars = []
        if rates is None:
            return bars
        bar_offset = self._intraday_offset_fn(offset)
        for r in rates:
            raw = int(r["time"])
            if calendar:
                t = (raw // 86400) * 86400
                if tf == "W1" and datetime.fromtimestamp(t, tz=timezone.utc).weekday() == 6:
                    t += 86400
            else:
                t = raw - bar_offset(raw)
            bars.append({
                "time": t,
                "open": float(r["open"]),
                "high": float(r["high"]),
                "low": float(r["low"]),
                "close": float(r["close"]),
                "volume": float(r["tick_volume"]),
            })
        bars.sort(key=lambda b: b["time"])
        return bars

    def candles(self, app_id: str, tf: str, count: int, to: int | None) -> list:
        with MT5_LOCK:
            name = self.mapping.get(app_id)
            if not self.connected:
                raise BridgeUnavailable("MT5 terminal not connected")
            if not name:
                raise BridgeUnavailable(f"symbol not available in MT5: {app_id}")
            offset, _ = self.server_offset_locked()
            mt5_tf = getattr(mt5, TIMEFRAMES[tf][0])
            # [UNABLE | 2026-11-28] Yeni kurulmuş terminalde bir sembolün/zaman diliminin geçmişi ilk istekte
            # henüz inmemiş olur: copy_rates boş döner, eskiden 0,3 sn sonra vazgeçip grafikte "Unable to load"
            # çıkıyordu. Sembol Market Watch'a alınır ve son barlar için ~5 sn'ye kadar beklenir. Sol kenar
            # (eski geçmiş, `to` verili) boş dönebilir (daha eski veri yok); orada kısa tutulur.
            try:
                mt5.symbol_select(name, True)
            except Exception:
                pass
            waits = (0.3,) if to is not None else (0.3, 0.5, 0.8, 1.2, 1.5, 1.5)
            for attempt in range(len(waits) + 1):
                if to is None:
                    rates = mt5.copy_rates_from_pos(name, mt5_tf, 0, count)
                else:
                    # Takvim TF'lerinde etiket zaten sunucu takvim tarihidir (ofset uygulanmaz).
                    # [MT5 | final-review] intraday: o anın (DST'ye göre) ofseti.
                    to_server = to if tf in ("D1", "W1", "MN1") else to + self._intraday_offset_fn(offset)(to + offset)
                    date_from = datetime.fromtimestamp(to_server, tz=timezone.utc)
                    rates = mt5.copy_rates_from(name, mt5_tf, date_from, count)
                if rates is not None and len(rates) > 0:
                    return self._rates_to_bars(rates, offset, tf)
                if attempt < len(waits):
                    # Terminal geçmişi talep üzerine indirir; kilidi bırakıp bekle (fiyatlar akmaya devam etsin).
                    MT5_LOCK.release()
                    try:
                        time.sleep(waits[attempt])
                    finally:
                        MT5_LOCK.acquire()
            return []

    def quotes(self) -> dict:
        out = {}
        with MT5_LOCK:
            if not self.connected:
                raise BridgeUnavailable("MT5 terminal not connected")
            offset, _ = self.server_offset_locked()
            now = time.time()
            for app_id, name in self.mapping.items():
                if not name:
                    continue
                tick = mt5.symbol_info_tick(name)
                if tick is None or not tick.bid:
                    continue
                self._observe_tick_locked(name, tick)
                cached = self._d1_cache.get(name)
                if cached and now - cached[0] < 1.0:
                    d1 = cached[1]
                else:
                    d1 = self._rates_to_bars(mt5.copy_rates_from_pos(name, mt5.TIMEFRAME_D1, 0, 2), offset)
                    self._d1_cache[name] = (now, d1)
                time_msc = int(getattr(tick, "time_msc", 0) or int(tick.time) * 1000)
                q = {
                    "bid": float(tick.bid),
                    "ask": float(tick.ask) if tick.ask else None,
                    "last": float(tick.bid),
                    "timeMs": time_msc - offset * 1000,
                    "dailyOpen": None, "dailyHigh": None, "dailyLow": None, "prevClose": None,
                }
                if d1:
                    q["dailyOpen"] = d1[-1]["open"]
                    q["dailyHigh"] = max(d1[-1]["high"], q["bid"])
                    q["dailyLow"] = min(d1[-1]["low"], q["bid"])
                    q["prevClose"] = d1[-2]["close"] if len(d1) >= 2 else d1[-1]["open"]
                out[app_id] = q
        return out

    def calendar(self, from_utc: int, to_utc: int) -> dict:
        """[W1-E | MT5 ekonomik takvim] Olay zamanları mum barlarıyla aynı ofset kuralıyla UTC'ye."""
        offset_fn = None
        with MT5_LOCK:
            connected = self.connected
            if connected:
                offset, _ = self.server_offset_locked()
                offset_fn = self._intraday_offset_fn(offset)
        return CALENDAR.payload(from_utc, to_utc, offset_fn, connected)

    def health(self) -> dict:
        with MT5_LOCK:
            term = acct = None
            offset = method = None
            if self.connected:
                ti = mt5.terminal_info()
                if ti is not None:
                    term = {"company": getattr(ti, "company", None), "name": getattr(ti, "name", None),
                            "connected": bool(getattr(ti, "connected", False))}
                ai = mt5.account_info()
                if ai is not None:
                    login = str(getattr(ai, "login", "") or "")
                    acct = {"server": getattr(ai, "server", None),
                            "login_masked": ("***" + login[-3:]) if login else None}
                offset, method = self.server_offset_locked()
            return {
                "connected": self.connected,
                "last_error": self.last_error,
                "terminal": term,
                "account": acct,
                "serverUtcOffsetSec": offset,
                "offsetMethod": method,
                "mapped": self.mapped_count(),
                "missing": self.missing(),
            }


class BridgeUnavailable(Exception):
    pass


# ---------------------------------------------------------------------------
# [W1-E | MT5 ekonomik takvim 2026-11-28] Python `MetaTrader5` paketinde takvim fonksiyonu yok.
# scripts/mql5/TVCalendarExport.mq5 (MQL5 Service) MetaQuotes takvimini Terminal\Common\Files\
# tv_calendar.json'a yazar; köprü bu dosyayı okur ve olay zamanlarını mum barlarıyla AYNI ofset
# kuralıyla UTC'ye çevirir. Otomatik kurulum: terminal_info() -> data_path / commondata_path / path;
# .mq5 MQL5\Services altına kopyalanır, metaeditor64.exe /compile ile derlenir. Servisi başlatma
# (bir kez "Servis ekle") MT5 API'sinden yapılamaz; /calendar yanıtındaki `setup.steps` kullanıcıya
# tek seferlik adımı söyler. Kimlik bilgisine dokunulmaz; Kurulum varsayılan KAPALI; MT5_CALENDAR_AUTOINSTALL=1 ile açılır (2026-11-28: sormadan kurulmaz).
# ---------------------------------------------------------------------------
CAL_SOURCE = SCRIPT_DIR / "mql5" / "TVCalendarExport.mq5"
CAL_PROGRAM = "TVCalendarExport"
CAL_FILE_NAME = "tv_calendar.json"
CAL_AUTOINSTALL = os.environ.get("MT5_CALENDAR_AUTOINSTALL", "0") == "1"
CAL_STALE_SEC = 5 * 60  # servis 60 sn'de bir yazar; 5 dk yazmadıysa durmuş say
CAL_MAX_RANGE_SEC = 62 * 86400
CAL_START_STEPS = [
    "MetaTrader 5'i açın (gizliyse görev çubuğundan veya kısayoldan).",
    "Gezgin penceresi (Ctrl+N) → Servisler → TVCalendarExport'a sağ tıklayın → 'Servis ekle' → Tamam.",
    "Bir kez yeterli: MT5 her açılışta servisi kendisi yeniden başlatır.",
]
_CAL_ENUM_PREFIXES = (
    "CALENDAR_IMPORTANCE_", "CALENDAR_TYPE_", "CALENDAR_TIMEMODE_", "CALENDAR_UNIT_",
    "CALENDAR_MULTIPLIER_", "CALENDAR_IMPACT_",
)


def _cal_enum(value) -> str:
    s = str(value or "")
    for p in _CAL_ENUM_PREFIXES:
        if s.startswith(p):
            return s[len(p):].lower()
    return s.lower()


def _cal_num(raw):
    """MqlCalendarValue *_value: değer*10^6 tamsayı, null = yok."""
    if raw is None or isinstance(raw, bool) or not isinstance(raw, (int, float)):
        return None
    return round(raw / 1_000_000.0, 6)


class CalendarState:
    """Takvim dışa aktarıcısının kurulum durumu + dosya okuma (dosya önbelleği mtime/size ile)."""

    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.data_path: str | None = None
        self.common_path: str | None = None
        self.terminal_path: str | None = None
        self.installed_path: str | None = None
        self.compiled: bool | None = None  # None = denenmedi/bilinmiyor
        self.compile_error: str | None = None
        self.install_error: str | None = None
        self._installing = False
        self._failed_hash: str | None = None
        self._file_cache: tuple[tuple[float, int], dict] | None = None
        self._last_good: dict | None = None

    # ---------- kurulum ----------
    def note_terminal(self, info) -> None:
        if info is None:
            return
        with self.lock:
            self.data_path = getattr(info, "data_path", None) or self.data_path
            self.common_path = getattr(info, "commondata_path", None) or self.common_path
            self.terminal_path = getattr(info, "path", None) or self.terminal_path
            start = CAL_AUTOINSTALL and not self._installing and bool(self.data_path)
            if start:
                self._installing = True
        if start:
            threading.Thread(target=self._install_safe, daemon=True).start()

    def _install_safe(self) -> None:
        try:
            self.install()
        except Exception as exc:  # kurulum hatası köprüyü durdurmasın
            with self.lock:
                self.install_error = f"{type(exc).__name__}: {exc}"
            log(f"takvim kurulumu başarısız: {exc}")
        finally:
            with self.lock:
                self._installing = False

    def install(self) -> None:
        with self.lock:
            data_path, terminal_path = self.data_path, self.terminal_path
        if not data_path or not CAL_SOURCE.exists():
            return
        src_bytes = CAL_SOURCE.read_bytes()
        services = Path(data_path) / "MQL5" / "Services"
        dst = services / f"{CAL_PROGRAM}.mq5"
        ex5 = services / f"{CAL_PROGRAM}.ex5"
        copied = False
        if not dst.exists() or dst.read_bytes() != src_bytes:
            services.mkdir(parents=True, exist_ok=True)
            tmp = dst.with_suffix(".mq5.tmp")
            tmp.write_bytes(src_bytes)
            os.replace(tmp, dst)
            copied = True
            log(f"takvim servisi kopyalandı: {dst}")
        with self.lock:
            self.installed_path = str(dst)
            self.install_error = None
        if not copied and ex5.exists() and ex5.stat().st_mtime >= dst.stat().st_mtime:
            with self.lock:
                self.compiled = True
                self.compile_error = None
            return
        import hashlib
        src_hash = hashlib.sha256(src_bytes).hexdigest()
        with self.lock:
            if self._failed_hash == src_hash:
                return  # aynı kaynak zaten derlenemedi; her bağlantıda tekrar deneme
        ok, err = self._compile(terminal_path, dst, ex5)
        with self.lock:
            self.compiled = ok
            self.compile_error = err
            self._failed_hash = None if ok else src_hash
        log("takvim servisi derlendi" if ok else f"takvim servisi derlenemedi: {err}")

    @staticmethod
    def _compile(terminal_path: str | None, mq5: Path, ex5: Path) -> tuple[bool, str | None]:
        if not terminal_path:
            return False, "terminal yolu bilinmiyor"
        editor = Path(terminal_path) / "metaeditor64.exe"
        if not editor.exists():
            editor = Path(terminal_path) / "metaeditor.exe"
        if not editor.exists():
            return False, "metaeditor64.exe bulunamadı"
        log_path = mq5.with_suffix(".log")
        before = ex5.stat().st_mtime if ex5.exists() else None
        # Sabit biçimli komut; yollar terminal_info()'dan gelir, kabuk YOK. Windows'ta MetaEditor
        # `/compile:"yol"` biçimini bekler, bu yüzden komut satırı dizgesi doğrudan CreateProcess'e verilir.
        # `/log`: günlük derlenen dosyanın yanına <ad>.log olarak yazılır (MetaEditor varsayılanı).
        if IS_WINDOWS:
            cmd = f'"{editor}" /compile:"{mq5}" /log'
        else:  # yalnız test (sahte metaeditor betiği)
            cmd = [str(editor), f"/compile:{mq5}", "/log"]
        try:
            subprocess.run(cmd, capture_output=True, timeout=120, shell=False,
                           creationflags=_CREATE_NO_WINDOW if IS_WINDOWS else 0)
        except Exception as exc:
            return False, f"metaeditor çalıştırılamadı: {exc}"
        result_line = None
        try:
            raw = log_path.read_bytes()
            text = raw.decode("utf-16") if raw[:2] in (b"\xff\xfe", b"\xfe\xff") else raw.decode("utf-8", "ignore")
            for line in text.splitlines():
                if "result" in line.lower() and "error" in line.lower():
                    result_line = line.strip()
        except OSError:
            pass
        fresh = ex5.exists() and (before is None or ex5.stat().st_mtime > before)
        errors = None
        if result_line:
            m = re.search(r"(\d+)\s+error", result_line, re.I)
            errors = int(m.group(1)) if m else None
        if fresh and (errors is None or errors == 0):
            return True, None
        return False, result_line or "ex5 oluşmadı (MetaEditor günlüğüne bakın)"

    # ---------- okuma ----------
    def file_path(self) -> Path | None:
        override = os.environ.get("MT5_CALENDAR_FILE")
        if override:
            return Path(override)
        with self.lock:
            common = self.common_path
        return (Path(common) / "Files" / CAL_FILE_NAME) if common else None

    def _read_file(self, path: Path) -> dict | None:
        try:
            st = path.stat()
        except OSError:
            return None
        key = (st.st_mtime, st.st_size)
        if self._file_cache and self._file_cache[0] == key:
            return self._file_cache[1]
        try:
            # Kısa açık tutma: servis aynı anda FileMove yapıyorsa yeniden adlandırma tekrar dener.
            raw = path.read_bytes()
            doc = json.loads(raw.decode("utf-8-sig"))
            if not isinstance(doc, dict) or not isinstance(doc.get("events"), list):
                raise ValueError("beklenmeyen biçim")
        except (OSError, ValueError) as exc:
            log(f"takvim dosyası okunamadı ({exc}); son geçerli kopya kullanılıyor")
            return self._last_good
        self._file_cache = (key, doc)
        self._last_good = doc
        return doc

    def setup_info(self) -> dict:
        with self.lock:
            return {
                "autoInstall": CAL_AUTOINSTALL,
                "installedPath": self.installed_path,
                "compiled": self.compiled,
                "compileError": self.compile_error,
                "installError": self.install_error,
                "steps": list(CAL_START_STEPS),
            }

    def payload(self, from_utc: int, to_utc: int, offset_fn, connected: bool) -> dict:
        now = time.time()
        setup = self.setup_info()
        base = {"available": False, "status": "error", "reason": None, "stale": False,
                "generatedAt": None, "serverUtcOffsetSec": None, "events": [], "setup": setup,
                "from": from_utc, "to": to_utc}
        path = self.file_path()
        if path is None:
            base.update(status="terminal-not-connected",
                        reason="MT5 terminaline bağlanılmadı; takvim dosyasının yeri bilinmiyor.")
            return base
        doc = self._read_file(path)
        if doc is None:
            if setup["compiled"] is False:
                base.update(status="compile-failed",
                            reason=f"Takvim servisi derlenemedi: {setup['compileError']}")
            else:
                base.update(status="not-running",
                            reason="Takvim servisi henüz çalışmıyor (dosya yok). Tek seferlik adım gerekli.")
            return base
        generated = doc.get("generatedAtUtc")
        stale = not isinstance(generated, (int, float)) or now - generated > CAL_STALE_SEC
        file_offset = doc.get("serverUtcOffsetSec")
        fn = offset_fn
        if fn is None:
            off = int(file_offset) if isinstance(file_offset, (int, float)) else ny_plus7_offset(now)
            fn = Bridge._intraday_offset_fn(off)
        events = []
        for e in doc.get("events", []):
            ev = self._convert_event(e, fn)
            if ev is not None and from_utc <= ev["time"] <= to_utc:
                events.append(ev)
        events.sort(key=lambda x: (x["time"], x["id"]))
        base.update(
            available=True,
            status="stale" if stale else "ok",
            reason=("Takvim servisi son 5 dakikadır yazmıyor (MT5 kapalı veya servis durmuş)."
                    if stale else None),
            stale=stale,
            generatedAt=int(generated * 1000) if isinstance(generated, (int, float)) else None,
            serverUtcOffsetSec=file_offset if isinstance(file_offset, (int, float)) else None,
            exporterVersion=doc.get("exporterVersion"),
            terminalConnected=bool(doc.get("terminalConnected", connected)),
            lastError=doc.get("lastError") or None,
            events=events,
        )
        return base

    @staticmethod
    def _convert_event(e, offset_fn) -> dict | None:
        if not isinstance(e, dict):
            return None
        ts = e.get("timeServer")
        vid = e.get("id")
        if not isinstance(ts, (int, float)) or isinstance(ts, bool) or not isinstance(vid, int):
            return None
        ts = int(ts)
        mode = _cal_enum(e.get("timeMode")) or "datetime"
        all_day = mode in ("date", "notime")
        if all_day:
            # Tarih-only olaylar sunucu gece yarısında: sunucu TAKVİM tarihi korunur (UTC 12:00 = her
            # saat diliminde aynı gün); ofset çıkarılsaydı NY'de bir önceki güne düşerdi.
            day = (ts // 86400) * 86400
            t = day + 12 * 3600
            date = datetime.fromtimestamp(day, tz=timezone.utc).strftime("%Y-%m-%d")
        else:
            t = ts - offset_fn(ts)
            date = None
        digits = e.get("digits")
        return {
            "id": vid,
            "eventId": e.get("eventId"),
            "time": t,
            "allDay": all_day,
            "tentative": mode == "tentative",
            **({"date": date} if date else {}),
            "country": str(e.get("country") or "").upper()[:3],
            "currency": str(e.get("currency") or "").upper()[:3],
            "name": str(e.get("name") or "")[:200],
            "code": str(e.get("code") or "")[:120],
            "importance": _cal_enum(e.get("importance")) or "none",
            "type": _cal_enum(e.get("type")) or "indicator",
            "unit": _cal_enum(e.get("unit")) or "none",
            "multiplier": _cal_enum(e.get("multiplier")) or "none",
            "digits": int(digits) if isinstance(digits, int) and 0 <= digits <= 8 else 2,
            "impact": _cal_enum(e.get("impact")) or "na",
            "actual": _cal_num(e.get("actualRaw")),
            "forecast": _cal_num(e.get("forecastRaw")),
            "previous": _cal_num(e.get("previousRaw")),
            "revised": _cal_num(e.get("revisedRaw")),
        }


CALENDAR = CalendarState()


def _load_ny_tz():
    # [MT5 | final-review] Windows'ta sistem tz veritabanı yok; `tzdata` paketi kurulu değilse ZoneInfo her
    # çağrıda hata fırlatır. Bir kez dene (barlar için çağrı başına arama/hata maliyeti olmasın), yoksa kural.
    if ZoneInfo is None:
        return None
    try:
        return ZoneInfo("America/New_York")
    except Exception:
        return None


_NY_TZ = _load_ny_tz()


def ny_plus7_offset(now: float) -> int:
    """FOREX.com MT5 sunucusu 'New York +7': NY 17:00 = sunucu 00:00 (UTC+2 kış / UTC+3 yaz)."""
    if _NY_TZ is not None:
        try:
            ny = datetime.fromtimestamp(now, tz=_NY_TZ)
            ny_off = int(ny.utcoffset().total_seconds())  # -18000 / -14400
            return ny_off + 7 * 3600
        except Exception:
            pass
    # tzdata yoksa (bazı Windows kurulumları): ABD DST kuralı ile hesapla.
    dt = datetime.fromtimestamp(now, tz=timezone.utc)
    return (-4 if _us_dst(dt) else -5) * 3600 + 7 * 3600


def _us_dst(dt_utc: datetime) -> bool:
    y = dt_utc.year
    march = datetime(y, 3, 8, tzinfo=timezone.utc)
    start = march + timedelta(days=(6 - march.weekday()) % 7)  # 2. pazar
    nov = datetime(y, 11, 1, tzinfo=timezone.utc)
    end = nov + timedelta(days=(6 - nov.weekday()) % 7)  # 1. pazar
    start += timedelta(hours=7)  # 02:00 EST = 07:00 UTC
    end += timedelta(hours=6)  # 02:00 EDT = 06:00 UTC
    return start <= dt_utc < end


BRIDGE = Bridge()


class Handler(BaseHTTPRequestHandler):
    server_version = "mt5-bridge/1"

    def log_message(self, fmt, *args):  # sessiz (yalnız hatalar loglanır)
        return

    def _send(self, status: int, payload) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):  # noqa: N802
        try:
            # [MT5 | final-review] DNS-rebinding koruması: yalnız loopback Host başlığı kabul edilir
            # (Node backend `127.0.0.1:<port>` gönderir; bir web sitesi tarayıcıdan okuyamasın).
            host = (self.headers.get("Host") or "").strip().lower()
            if host not in (f"127.0.0.1:{PORT}", f"localhost:{PORT}", "127.0.0.1", "localhost"):
                return self._send(403, {"error": "forbidden host"})
            url = urlparse(self.path)
            qs = parse_qs(url.query)
            if url.path == "/health":
                return self._send(200, BRIDGE.health())
            if url.path == "/symbols":
                return self._send(200, {"mapping": BRIDGE.mapping, "connected": BRIDGE.connected})
            if url.path == "/quotes":
                return self._send(200, {"quotes": BRIDGE.quotes(), "serverTime": int(time.time() * 1000)})
            if url.path == "/candles":
                symbol = (qs.get("symbol") or [""])[0]
                tf = (qs.get("tf") or [""])[0]
                count_raw = (qs.get("count") or ["500"])[0]
                to_raw = (qs.get("to") or [None])[0]
                if symbol not in APP_SYMBOLS:
                    return self._send(400, {"error": "unknown symbol"})
                if tf not in TIMEFRAMES:
                    return self._send(400, {"error": "unknown tf"})
                if not re.fullmatch(r"\d{1,6}", count_raw or ""):
                    return self._send(400, {"error": "invalid count"})
                count = int(count_raw)
                if count < 1:
                    return self._send(400, {"error": "invalid count"})
                count = min(count, MAX_COUNT)
                to = None
                if to_raw is not None:
                    if not re.fullmatch(r"\d{1,11}", to_raw):
                        return self._send(400, {"error": "invalid to"})
                    to = int(to_raw)
                return self._send(200, {"bars": BRIDGE.candles(symbol, tf, count, to)})
            if url.path == "/calendar":
                # [W1-E | MT5 ekonomik takvim] ?from=&to= UTC sn (varsayılan: -14 gün .. +14 gün).
                now = int(time.time())
                vals = {}
                for key, default in (("from", now - 1 * 86400), ("to", now + 14 * 86400)):
                    raw = (qs.get(key) or [None])[0]
                    if raw is None or raw == "":
                        vals[key] = default
                    elif re.fullmatch(r"\d{1,11}", raw):
                        vals[key] = int(raw)
                    else:
                        return self._send(400, {"error": f"invalid {key}"})
                if vals["to"] < vals["from"] or vals["to"] - vals["from"] > CAL_MAX_RANGE_SEC:
                    return self._send(400, {"error": "invalid range"})
                return self._send(200, BRIDGE.calendar(vals["from"], vals["to"]))
            return self._send(404, {"error": "not found"})
        except BridgeUnavailable as exc:
            return self._send(503, {"error": str(exc)})
        except Exception as exc:  # stack trace yok
            log(f"hata: {type(exc).__name__}: {exc}")
            return self._send(500, {"error": "internal error"})


def _watch_parent_stdin() -> None:
    """Node backend tarafından başlatıldıysa: stdin kapanınca (backend öldü) köprüyü kapat."""
    try:
        while sys.stdin.buffer.read(1024):
            pass
    except Exception:
        pass
    log("ana süreç kapandı; köprü çıkıyor")
    try:
        with MT5_LOCK:
            mt5.shutdown()
    except Exception:
        pass
    close_launched_terminal()  # [MT5-LIFECYCLE] sunucu durunca köprünün açtığı MT5 de kapanır
    os._exit(0)


class BridgeServer(ThreadingHTTPServer):
    # Windows'ta SO_REUSEADDR aynı portun ikinci kez bağlanmasına izin verir (çift köprü);
    # orada kapat ve mümkünse SO_EXCLUSIVEADDRUSE kullan.
    allow_reuse_address = os.name != "nt"

    def server_bind(self):
        if os.name == "nt" and hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()


def main() -> None:
    try:
        httpd = BridgeServer((HOST, PORT), Handler)
    except OSError as exc:
        log(f"port {PORT} kullanılamıyor ({exc}); çıkılıyor")
        sys.exit(2)
    httpd.daemon_threads = True
    log(f"MT5 köprüsü http://{HOST}:{PORT} (MetaTrader5 {getattr(mt5, '__version__', '?')})")
    threading.Thread(target=BRIDGE.reconnect_loop, daemon=True).start()
    if os.environ.get("MT5_BRIDGE_PARENT_WATCH") == "1":
        threading.Thread(target=_watch_parent_stdin, daemon=True).start()
    try:
        httpd.serve_forever(poll_interval=0.5)
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()
        with MT5_LOCK:
            try:
                mt5.shutdown()
            except Exception:
                pass
        close_launched_terminal()  # [MT5-LIFECYCLE]


if __name__ == "__main__":
    main()
