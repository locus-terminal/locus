# [LIVE | 2026-11-29] Trade MT5'inden hesap + işlem geçmişi okuma (tek seferlik, YALNIZ OKUMA).
#
# Kullanım:  py scripts/mt5_history.py --path "C:/Program Files/MetaTrader 5/terminal64.exe" [--from 0]
# Çıktı: stdout'a tek JSON  {ok, account, trades, open_positions, error}
#
# Güvenlik:
# - Emir/işlem fonksiyonu ÇAĞRILMAZ (order_send, order_check yok). Yalnız account_info,
#   history_deals_get, history_orders_get, positions_get.
# - Şifre istenmez/saklanmaz: terminalde O AN açık olan hesap okunur. Başka hesabı eşitlemek için
#   MT5'te o hesaba geçip tekrar "Eşitle"ye basılır.
# - Terminal KAPALIYSA açılmaz (mt5.initialize kapalı terminali kendisi başlatırdı): önce süreç
#   listesine bakılır, yoksa hata döner.
# - Zamanlar MT5'in verdiği gibi (broker sunucu saati, epoch gibi kodlanmış). Mevcut MT5 rapor içe
#   aktarımıyla aynı kural.
import argparse
import ctypes
import ctypes.wintypes as wt
import json
import os
import sys


def running_paths() -> set[str]:
    """Çalışan terminal64.exe süreçlerinin tam yolları (küçük harf, / ile)."""
    psapi = ctypes.WinDLL("psapi")
    k32 = ctypes.WinDLL("kernel32")
    arr = (wt.DWORD * 4096)()
    needed = wt.DWORD()
    if not psapi.EnumProcesses(arr, ctypes.sizeof(arr), ctypes.byref(needed)):
        return set()
    out: set[str] = set()
    for pid in arr[: needed.value // ctypes.sizeof(wt.DWORD)]:
        h = k32.OpenProcess(0x1000, False, pid)  # PROCESS_QUERY_LIMITED_INFORMATION
        if not h:
            continue
        try:
            buf = ctypes.create_unicode_buffer(1024)
            size = wt.DWORD(1024)
            if k32.QueryFullProcessImageNameW(h, 0, buf, ctypes.byref(size)):
                p = buf.value.replace("\\", "/").lower()
                if p.endswith("/terminal64.exe"):
                    out.add(p)
        finally:
            k32.CloseHandle(h)
    return out


def emit(obj: dict) -> None:
    sys.stdout.write(json.dumps(obj, ensure_ascii=False))
    sys.stdout.flush()


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--path", required=True)
    ap.add_argument("--from", dest="frm", type=int, default=0)
    a = ap.parse_args()
    path = os.path.normpath(a.path)
    if path.replace("\\", "/").lower() not in running_paths():
        emit({"ok": False, "error": "terminal-closed", "message": "Trade MT5'i açık değil. MetaTrader 5'i aç, hesabına giriş yap, sonra tekrar Eşitle'ye bas."})
        return
    try:
        import MetaTrader5 as mt5  # noqa: N813
    except Exception as e:  # pragma: no cover
        emit({"ok": False, "error": "no-package", "message": f"MetaTrader5 Python paketi yok: {e}"})
        return
    if not mt5.initialize(path=path):
        emit({"ok": False, "error": "init-failed", "message": f"MT5'e bağlanılamadı: {mt5.last_error()}"})
        return
    try:
        info = mt5.account_info()
        if info is None:
            emit({"ok": False, "error": "no-account", "message": "MT5'te açık hesap yok (giriş yapılmamış)."})
            return
        term = mt5.terminal_info()
        account = {
            "login": str(info.login),
            "name": "admin",  # [2026-11-29] hesap sahibinin gerçek adı uygulamaya taşınmaz
            "server": info.server,
            "company": info.company,
            "currency": info.currency,
            "balance": info.balance,
            "equity": info.equity,
            # 0 demo, 1 contest, 2 real
            "mode": {0: "demo", 1: "contest", 2: "real"}.get(info.trade_mode, str(info.trade_mode)),
            "terminal": term.name if term else None,
        }
        import time

        now = int(time.time()) + 3 * 86400  # sunucu saati ileride olabilir
        deals = mt5.history_deals_get(max(0, a.frm), now) or ()
        orders = mt5.history_orders_get(max(0, a.frm), now) or ()

        # Pozisyon başına sl/tp: pozisyonu açan emrin sl/tp'si (0 = yok).
        open_order_sltp: dict[int, tuple[float, float]] = {}
        for o in orders:
            if o.position_id and o.position_id not in open_order_sltp:
                open_order_sltp[o.position_id] = (o.sl, o.tp)

        # Yatırım/çekim (balance deal'ları) hesap hareketi olarak ayrı.
        cash = []
        by_pos: dict[int, dict] = {}
        for d in deals:
            if d.type not in (0, 1):  # 0 buy, 1 sell; diğerleri balance/credit/komisyon vb.
                if d.type == 2:  # DEAL_TYPE_BALANCE
                    cash.append({"time": int(d.time), "amount": d.profit, "comment": d.comment})
                continue
            p = by_pos.setdefault(d.position_id, {"ins": [], "outs": [], "pnl": 0.0, "comm": 0.0, "swap": 0.0})
            p["pnl"] += d.profit
            p["comm"] += d.commission + getattr(d, "fee", 0.0)
            p["swap"] += d.swap
            if d.entry == 0:  # IN
                p["ins"].append(d)
            else:  # OUT, INOUT, OUT_BY
                p["outs"].append(d)

        trades = []
        for pid, p in by_pos.items():
            if not p["ins"] or not p["outs"]:
                continue  # açık pozisyon ya da eksik veri
            vin = sum(x.volume for x in p["ins"]) or 1.0
            vout = sum(x.volume for x in p["outs"]) or 1.0
            if vout + 1e-9 < vin:
                continue  # kısmen kapalı: tamamı kapanınca gelir
            first = min(p["ins"], key=lambda x: x.time_msc)
            last = max(p["outs"], key=lambda x: x.time_msc)
            sl, tp = open_order_sltp.get(pid, (0.0, 0.0))
            trades.append(
                {
                    "ticket": str(pid),
                    "symbol": first.symbol,
                    "side": "long" if first.type == 0 else "short",
                    "volume": round(vin, 2),
                    "openTime": int(first.time),
                    "closeTime": int(last.time),
                    "openPrice": sum(x.price * x.volume for x in p["ins"]) / vin,
                    "closePrice": sum(x.price * x.volume for x in p["outs"]) / vout,
                    "stopPrice": sl or None,
                    "targetPrice": tp or None,
                    "profit": round(p["pnl"] + p["comm"] + p["swap"], 2),
                    "commission": round(p["comm"], 2),  # MT5 raporundaki gibi işaretli (gider negatif)
                    "swap": round(p["swap"], 2),
                    "orderType": "market" if first.reason in (0, 1, 2) else "other",
                }
            )
        positions = mt5.positions_get() or ()
        emit(
            {
                "ok": True,
                "account": account,
                "trades": trades,
                "cash": cash,
                "open_positions": len(positions),
            }
        )
    finally:
        mt5.shutdown()


if __name__ == "__main__":
    main()
