"""Fetch market data with yfinance and write docs/data/home.json for the phone app.

Runs on GitHub Actions on a schedule and when you press Refresh in the app.
Run it yourself with:  python scripts/fetch.py
Offline demo data:     python scripts/fetch.py --sample
"""
import json
import math
import random
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parents[1]
CONFIG = ROOT / "config"
OUT = ROOT / "docs" / "data"
CACHE = ROOT / "data"
ET = ZoneInfo("America/New_York")

INDEX_NAMES = {"^GSPC": "S&P 500", "^NDX": "Nasdaq 100", "^GSPTSE": "S&P/TSX", "^DJI": "Dow Jones"}
BATCH = 40              # symbols per Yahoo request
FUNDAMENTALS_MAX_AGE_H = 20
FUNDAMENTALS_PER_RUN = 40


# ---------------------------------------------------------------- helpers
def load_json(path, default):
    try:
        return json.loads(Path(path).read_text())
    except Exception:
        return default


def write_json(path, obj):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(obj, separators=(",", ":"), ensure_ascii=False))


def num(x, nd=None):
    """Clean a number for JSON: None for NaN/inf, rounded sensibly."""
    try:
        x = float(x)
    except (TypeError, ValueError):
        return None
    if math.isnan(x) or math.isinf(x):
        return None
    if nd is None:
        nd = 2 if abs(x) >= 1 else 4
    return round(x, nd)


def display(sym):
    if sym in INDEX_NAMES:
        return INDEX_NAMES[sym]
    for suffix in (".TO", ".V", ".NE", ".CN"):
        if sym.endswith(suffix):
            return sym[: -len(suffix)]
    return sym


def thin(values, max_points):
    if len(values) <= max_points:
        return values
    step = len(values) / max_points
    out = [values[int(i * step)] for i in range(max_points)]
    out[-1] = values[-1]
    return out


# ---------------------------------------------------------------- Yahoo calls
def get_trending(count=20):
    """Yahoo Finance's trending tickers (US). Returns None if Yahoo refuses."""
    try:
        from curl_cffi import requests as creq
        r = creq.get("https://query1.finance.yahoo.com/v1/finance/trending/US",
                     params={"count": 40}, impersonate="chrome", timeout=20)
        quotes = r.json()["finance"]["result"][0]["quotes"]
        syms = [q["symbol"] for q in quotes]
        syms = [s for s in syms if not any(t in s for t in ("^", "=", "-USD", "-CAD"))]
        return syms[:count] or None
    except Exception as e:  # keep yesterday's list if this fails
        print("trending: failed:", e)
        return None


def download(symbols, **kw):
    import pandas as pd
    import yfinance as yf
    frames = []
    for i in range(0, len(symbols), BATCH):
        chunk = symbols[i:i + BATCH]
        for attempt in range(3):
            try:
                df = yf.download(chunk, progress=False, threads=True, group_by="column",
                                 auto_adjust=False, multi_level_index=True, **kw)
                if df is not None and not df.empty:
                    frames.append(df)
                break
            except Exception as e:
                wait = 30 * (attempt + 1)
                print(f"download {kw} failed ({e}); retrying in {wait}s")
                time.sleep(wait)
        time.sleep(2)
    if not frames:
        return pd.DataFrame()
    return pd.concat(frames, axis=1)


def to_et(index):
    if index.tz is None:
        index = index.tz_localize("UTC")
    return index.tz_convert(ET)


def series(df, field, sym):
    try:
        s = df[field][sym].dropna()
        return s
    except Exception:
        return None


def get_fundamentals(symbols, cache):
    import yfinance as yf
    now = time.time()
    todo = [s for s in symbols if not s.startswith("^")
            and now - cache.get(s, {}).get("fetched", 0) > FUNDAMENTALS_MAX_AGE_H * 3600]
    for s in todo[:FUNDAMENTALS_PER_RUN]:
        try:
            info = yf.Ticker(s).info or {}
            cache[s] = {
                "name": info.get("shortName") or info.get("longName") or display(s),
                "exchange": info.get("fullExchangeName") or info.get("exchange") or "",
                "currency": info.get("currency") or "",
                "kind": "etf" if info.get("quoteType") == "ETF" else "stock",
                "marketCap": info.get("marketCap") or info.get("totalAssets"),
                "pe": info.get("trailingPE"),
                "fetched": now,
            }
        except Exception as e:
            print("fundamentals failed for", s, e)
            if "Too Many Requests" in str(e) or "Rate" in str(e):
                break
        time.sleep(1.5)
    return cache


# ---------------------------------------------------------------- build
def build_quote(sym, daily, intra, fund, now_et):
    d_close = series(daily, "Close", sym)
    if d_close is None or d_close.empty:
        return None, None
    d_high, d_low = series(daily, "High", sym), series(daily, "Low", sym)
    i_close = series(intra, "Close", sym) if intra is not None else None

    one_day, one_week, day_hi, day_lo, session_date = [], [], None, None, None
    if i_close is not None and not i_close.empty:
        i_close.index = to_et(i_close.index)
        session_date = i_close.index[-1].date()
        today = i_close[[t.date() == session_date for t in i_close.index]]
        one_day = [num(v) for v in today.values]
        one_week = thin([num(v) for v in i_close.values], 70)
        hi, lo = series(intra, "High", sym), series(intra, "Low", sym)
        if hi is not None and lo is not None and not hi.empty:
            hi.index, lo.index = to_et(hi.index), to_et(lo.index)
            day_hi = num(hi[[t.date() == session_date for t in hi.index]].max())
            day_lo = num(lo[[t.date() == session_date for t in lo.index]].min())

    price = one_day[-1] if one_day else num(d_close.iloc[-1])
    if session_date is not None:
        before = d_close[[t.date() < session_date for t in d_close.index]]
        prev = float(before.iloc[-1]) if len(before) else float(d_close.iloc[0])
    else:
        prev = float(d_close.iloc[-2]) if len(d_close) > 1 else float(d_close.iloc[-1])
    change = price - prev if price is not None else None
    year_start = d_close[[t.year < now_et.year for t in d_close.index]]
    ytd = (price / float(year_start.iloc[-1]) - 1) * 100 if len(year_start) and price else None

    closes = [num(v) for v in d_close.values]
    meta = fund.get(sym, {})
    kind = "index" if sym.startswith("^") else meta.get("kind", "stock")
    quote = {
        "symbol": sym,
        "display": display(sym),
        "name": INDEX_NAMES.get(sym) or meta.get("name") or display(sym),
        "exchange": meta.get("exchange", "Index" if kind == "index" else ""),
        "currency": meta.get("currency", ""),
        "kind": kind,
        "price": price,
        "change": num(change),
        "changePct": num(change / prev * 100, 2) if change is not None and prev else None,
        "dayHigh": day_hi,
        "dayLow": day_lo,
        "high52": num(d_high.max()) if d_high is not None else None,
        "low52": num(d_low.min()) if d_low is not None else None,
        "ytdPct": num(ytd, 2),
        "marketCap": meta.get("marketCap"),
        "pe": num(meta.get("pe"), 1),
    }
    charts = {
        "1D": one_day or closes[-2:],
        "1W": one_week or closes[-5:],
        "1M": closes[-22:],
        "3M": closes[-64:],
        "1Y": thin(closes, 130),
    }
    return quote, charts


def sector_moves(index_cfg, quotes):
    out = []
    for sec in index_cfg["sectors"]:
        moves = [quotes[t]["changePct"] for t in sec.get("tickers", []) if t in quotes and quotes[t].get("changePct") is not None]
        out.append({"name": sec["name"], "weight": sec["weight"],
                    "changePct": num(sum(moves) / len(moves), 2) if moves else None})
    return out


def main(sample=False):
    watch = load_json(CONFIG / "watchlist.json", {"symbols": []})["symbols"]
    indexes = load_json(CONFIG / "indexes.json", {}).get("indexes", [])
    prev = load_json(OUT / "home.json", {})
    if sample:
        return write_sample(watch, indexes)

    trending = get_trending() or prev.get("trending") or []
    sector_tickers = sorted({t for ix in indexes for s in ix["sectors"] for t in s.get("tickers", [])})
    index_syms = [ix["symbol"] for ix in indexes]
    chartable = list(dict.fromkeys(index_syms + watch + trending))
    all_syms = list(dict.fromkeys(chartable + sector_tickers))

    print(f"fetching {len(all_syms)} symbols")
    daily = download(all_syms, period="1y", interval="1d")
    intra = download(chartable + sector_tickers, period="5d", interval="5m")
    fund = get_fundamentals([s for s in chartable], load_json(CACHE / "fundamentals.json", {}))
    write_json(CACHE / "fundamentals.json", fund)

    now_et = datetime.now(ET)
    quotes, charts = {}, {}
    for s in all_syms:
        q, c = build_quote(s, daily, intra, fund, now_et)
        if q:
            quotes[s] = q
            if s in chartable:
                charts[s] = c
    if len([s for s in chartable if s in quotes]) < len(chartable) // 2 and prev.get("quotes"):
        print("Yahoo returned too little data; keeping the previous file.")
        return 1

    out = {
        "updatedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "sample": False,
        "watchlist": [s for s in watch if s in quotes],
        "trending": [s for s in trending if s in quotes],
        "quotes": {s: quotes[s] for s in chartable if s in quotes},
        "charts": charts,
        "indexes": [{"symbol": ix["symbol"], "name": ix["name"], "count": ix["count"],
                     "sectors": sector_moves(ix, quotes)} for ix in indexes],
    }
    write_json(OUT / "home.json", out)
    print("wrote", OUT / "home.json", f"({len(out['quotes'])} symbols)")
    return 0


# ---------------------------------------------------------------- demo data
def write_sample(watch, indexes):
    rnd = random.Random(7)
    trending = ["TSLA", "PLTR", "NVDA", "AAPL", "AMD", "MSTR", "META", "AMZN", "HOOD", "SOFI",
                "COIN", "GOOGL", "MSFT", "AVGO", "NFLX", "RIVN", "INTC", "SNOW", "ORCL", "SMCI"]
    base = {"^GSPC": 6912.35, "^NDX": 23480.1, "^GSPTSE": 25812.4, "SHOP.TO": 172.84, "RY.TO": 182.4,
            "NVDA": 184.12, "ZXLK.TO": 48.2, "ENB.TO": 64.88, "TD.TO": 108.55}
    names = {"SHOP.TO": "Shopify Inc.", "RY.TO": "Royal Bank of Canada", "NVDA": "NVIDIA Corp.",
             "ZXLK.TO": "BMO SPDR Technology ETF", "ENB.TO": "Enbridge Inc.", "TD.TO": "Toronto-Dominion Bank"}

    def walk(start, n, vol, drift=0.0):
        v, out = start, []
        for _ in range(n):
            v *= 1 + rnd.gauss(drift, vol)
            out.append(round(v, 2))
        return out

    quotes, charts = {}, {}
    for s in list(dict.fromkeys([ix["symbol"] for ix in indexes] + watch + trending)):
        p = base.get(s, round(rnd.uniform(15, 450), 2))
        yr = walk(p * 0.82, 252, 0.011, 0.0009)
        k = p / yr[-1]
        yr = [round(v * k, 2) for v in yr]
        p = yr[-1]
        prev = yr[-2]
        day = walk(prev, 77, 0.0015)
        day = [round(prev + (v - prev) * ((p - prev) / ((day[-1] - prev) or 1)), 2) for v in day]
        chg = p - prev
        kind = "index" if s.startswith("^") else ("etf" if s.startswith("Z") else "stock")
        quotes[s] = {"symbol": s, "display": display(s), "name": INDEX_NAMES.get(s) or names.get(s, display(s) + " (sample)"),
                     "exchange": "Index" if kind == "index" else ("TSX" if s.endswith(".TO") else "Nasdaq"),
                     "currency": "CAD" if s.endswith(".TO") or s == "^GSPTSE" else "USD", "kind": kind,
                     "price": p, "change": round(chg, 2), "changePct": round(chg / prev * 100, 2),
                     "dayHigh": max(day), "dayLow": min(day), "high52": max(yr), "low52": min(yr),
                     "ytdPct": round((p / yr[0] - 1) * 100, 2), "marketCap": None if kind == "index" else rnd.randint(5, 900) * 10**9,
                     "pe": None if kind != "stock" else round(rnd.uniform(10, 60), 1)}
        charts[s] = {"1D": day, "1W": walk(yr[-6], 69, 0.003) + [p], "1M": yr[-22:], "3M": yr[-64:], "1Y": thin(yr, 130)}
    out = {"updatedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"), "sample": True,
           "watchlist": watch, "trending": trending, "quotes": quotes, "charts": charts,
           "indexes": [{"symbol": ix["symbol"], "name": ix["name"], "count": ix["count"],
                        "sectors": [{"name": s["name"], "weight": s["weight"],
                                     "changePct": round(rnd.uniform(-1.4, 1.6), 2) if s.get("tickers") else None}
                                    for s in ix["sectors"]]} for ix in indexes]}
    write_json(OUT / "home.json", out)
    print("wrote sample data")
    return 0


if __name__ == "__main__":
    sys.exit(main(sample="--sample" in sys.argv))
