<p align="center">
  <img src="docs/brand/locus-cover.png" alt="Locus — Chart · Replay · Journal" width="100%">
</p>

# Locus

**Chart · Replay · Journal.** Locus is a desktop-style trading workstation that runs entirely on your own machine: charting, bar-by-bar backtesting and a trade journal, all fed by your own MetaTrader 5 terminal.

We built it because we wanted one place to analyse charts, replay history and review our trades without depending on paid online platforms or their limits.

> Built and maintained together by **[Burak](https://github.com/burakyildizhann)** and **[Mennan](https://github.com/mennan-k)**.

## Features

- **Charts:** candlestick and line charts on 16 timeframes, multi-pane layouts, tabs, watchlists (FX majors and minors, indices, metals, crypto) and price alerts.
- **Drawing tools:** trend lines, rays, horizontal and vertical levels, Fibonacci retracement and extension, rectangles, brush, text, ruler, long/short position tool, magnet snapping, undo and redo. Drawings stay correct when you switch timeframes.
- **Indicators:** built-in Session Boxes and IPDA ranges, and a small Pine-style script editor for your own indicators.
- **Economic calendar:** upcoming events from the MT5 terminal's own calendar, shown on the time axis.
- **Replay / Backtest:** step through history bar by bar, place market, limit and stop orders with draggable SL/TP, and review every session with statistics (equity curve, R multiples, breakdowns, Monte Carlo).
- **Live journal:** read-only sync of the closed trades of the MT5 account you are logged in to, with calendar, trade list and analytics views. No orders are ever sent and no passwords are stored.
- **Local first:** layouts, drawings and journal data are stored in the browser (IndexedDB) on your own machine.

## How it works

```
MetaTrader 5 terminal ──(official MetaTrader5 Python API)──▶ scripts/mt5_bridge.py  (127.0.0.1:8765)
                                                                 │
                                                                 ▼
                                   server/  Express + WebSocket API (127.0.0.1:3001)
                                                                 │
                                                                 ▼
                                   src/  React + TypeScript app (lightweight-charts)
```

- All market data comes from **your own MT5 terminal** through MetaQuotes' official Python package. Locus does not scrape websites or call third-party data APIs.
- Everything listens on localhost only. Access from other devices on the network is off by default.
- Personal add-ons can be dropped into `src/private/` and `server/private/` (git-ignored). Locus loads them if they exist and runs normally without them; see `src/extensions/index.tsx` and `server/extensions.ts`.

## Requirements

- Windows with MetaTrader 5 installed and logged in to a broker account (a demo account is fine)
- Node.js 20+
- Python 3.10+ with the `MetaTrader5` package (`pip install MetaTrader5`)

## Getting started

```bash
npm install
python scripts/mt5_bridge.py   # MT5 data bridge on 127.0.0.1:8765
npm run dev                    # API server + app (development)
```

Then open http://localhost:5173.

On Windows, `Sunucu-Kontrol.bat` opens a small control panel that starts and stops the bridge, the server and the app together.

### Optional environment variables

| Variable | Purpose |
|---|---|
| `MT5_TERMINAL_PATH` | Path to a dedicated `terminal64.exe` used only for data, so your trading terminal is never touched |
| `MT5_PYTHON` | Python executable used to run the bridge |
| `MT5_BRIDGE_PORT` | Bridge port (default `8765`) |

## Project layout

```
src/          React + TypeScript app
  backtest/   Replay sessions, order simulator, journal and analytics
  components/ Charts, drawings, indicators, watchlists, layout
  extensions/ Optional local add-on loader
server/       Express + WebSocket API
scripts/      MT5 Python bridge, history reader, MQL5 calendar service, launcher
docs/brand/   Logo, icon and cover artwork
```

## Status

Locus is a personal project under active development. The interface is currently in Turkish.

## Acknowledgements

- Charts are rendered with [TradingView Lightweight Charts™](https://github.com/tradingview/lightweight-charts), Copyright (c) TradingView, Inc. ([tradingview.com](https://www.tradingview.com/)), licensed under Apache 2.0. Locus is an independent project and is not affiliated with TradingView.
- Market data and the economic calendar come from the user's own MetaTrader 5 terminal via the [MetaTrader5](https://pypi.org/project/MetaTrader5/) Python package.

## Disclaimer

Locus is a tool for charting, practice and record keeping. It is not financial advice, and nothing in it is a recommendation to buy or sell anything.
