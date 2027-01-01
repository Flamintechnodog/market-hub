"""Fetch market data with yfinance and write docs/data/home.json for the phone app.

Also writes docs/data/equity/<SYMBOL>.json for each stock and ETF the app can
open in the Equity tab (chart, indicators, analysts, peers, dividends, news).

Runs on GitHub Actions on a schedule and when you press Refresh in the app.
Run it yourself with:  python scripts/fetch.py
Offline demo data:     python scripts/fetch.py --sample
"""
import json
import math
import os
import random
import urllib.request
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
DETAILS_MAX_AGE_H = 12  # analyst ratings, dividends, peers
NEWS_MAX_AGE_H = 3      # news for My list stocks
DETAILS_PER_RUN = 8     # symbols per run, to stay under Yahoo's limits
INDUSTRY_MAX_AGE_D = 7
EQUITY_OUT = OUT / "equity"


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
                kw.setdefault("auto_adjust", False)
                df = yf.download(chunk, progress=False, threads=True, group_by="column",
                                 multi_level_index=True, **kw)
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
            and (now - cache.get(s, {}).get("fetched", 0) > FUNDAMENTALS_MAX_AGE_H * 3600
                 or "industryKey" not in cache.get(s, {}))]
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
                "price": info.get("currentPrice") or info.get("regularMarketPrice") or info.get("previousClose"),
                "industry": info.get("industry") or "",
                "industryKey": info.get("industryKey") or "",
                "sector": info.get("sector") or "",
                "targetLow": info.get("targetLowPrice"),
                "targetMean": info.get("targetMeanPrice"),
                "targetHigh": info.get("targetHighPrice"),
                "analysts": info.get("numberOfAnalystOpinions"),
                "recMean": info.get("recommendationMean"),
                "recKey": info.get("recommendationKey") or "",
                "divYield": info.get("trailingAnnualDividendYield"),
                "payoutRatio": info.get("payoutRatio"),
                "exDividendDate": info.get("exDividendDate"),
                "dividendDate": info.get("dividendDate"),
                "fetched": now,
            }
        except Exception as e:
            print("fundamentals failed for", s, e)
            if "Too Many Requests" in str(e) or "Rate" in str(e):
                break
        time.sleep(1.5)
    return cache


def get_details(symbols, watch, fund, details, industries):
    """Analyst ratings, dividend history, industry peers and news, a few symbols per run."""
    import yfinance as yf
    now = time.time()

    def age(s, key):
        return now - details.get(s, {}).get(key, 0)
    # My list first, then the rest in order (trending rank)
    order = sorted(symbols, key=lambda s: (s not in watch, symbols.index(s)))
    full = [s for s in order if age(s, "fetched") > DETAILS_MAX_AGE_H * 3600]
    news_only = [s for s in order if s in watch and s not in full and age(s, "newsFetched") > NEWS_MAX_AGE_H * 3600]
    jobs = [(s, True) for s in full] + [(s, False) for s in news_only]
    for s, everything in jobs[:DETAILS_PER_RUN]:
        d = details.setdefault(s, {})
        t = yf.Ticker(s)
        try:
            if everything:
                etf = fund.get(s, {}).get("kind") == "etf"
                d["recs"] = None if etf else get_recs(t)
                d["divs"] = get_divs(t)
                d["peers"] = [] if etf else get_peers(s, fund.get(s, {}), industries, now)
                d.update(get_dates(t))
                d["fetched"] = now
            d["news"] = get_news(t)
            d["newsFetched"] = now
        except Exception as e:
            print("details failed for", s, e)
            if "Too Many Requests" in str(e) or "Rate" in str(e):
                break
        time.sleep(1.5)
    return details


def get_dates(t):
    """Next earnings date and ex-dividend date, as YYYY-MM-DD."""
    out = {"earnings": None, "exDiv": None}
    try:
        cal = t.calendar or {}
        today = datetime.now(timezone.utc).date()
        e = cal.get("Earnings Date") or []
        e = [x for x in (e if isinstance(e, (list, tuple)) else [e]) if hasattr(x, "isoformat")]
        e = [x if not hasattr(x, "date") or type(x).__name__ == "date" else x.date() for x in e]
        future = sorted(x for x in e if x >= today)
        out["earnings"] = future[0].isoformat() if future else None
        x = cal.get("Ex-Dividend Date")
        if hasattr(x, "isoformat"):
            out["exDiv"] = (x.date() if type(x).__name__ != "date" else x).isoformat()
    except Exception as e:
        print("calendar failed:", e)
    return out


GROUP_NAMES = {"Technology": "Tech", "Energy": "Energy", "Financial Services": "Financials",
               "Communication Services": "Comm.", "Consumer Cyclical": "Cons. disc.",
               "Consumer Defensive": "Staples", "Healthcare": "Health", "Industrials": "Industrials",
               "Basic Materials": "Materials", "Real Estate": "Real estate", "Utilities": "Utilities"}


def group_of(meta, kind):
    if kind == "index":
        return "Indexes"
    if kind == "etf":
        return "ETFs"
    if (meta.get("industry") or "").startswith("Banks"):
        return "Banks"
    return GROUP_NAMES.get(meta.get("sector") or "", meta.get("sector") or "Other")


def get_recs(t):
    try:
        df = t.recommendations
        if df is None or df.empty:
            return None
        row = df[df["period"] == "0m"].iloc[0] if "period" in df and (df["period"] == "0m").any() else df.iloc[0]
        return {k: int(row.get(k, 0) or 0) for k in ("strongBuy", "buy", "hold", "sell", "strongSell")}
    except Exception as e:
        print("recommendations failed:", e)
        return None


def get_divs(t):
    try:
        s = t.dividends
        if s is None or s.empty:
            return []
        cutoff = s.index[-1] - timedelta(days=6 * 366)
        s = s[s.index >= cutoff]
        return [[i.strftime("%Y-%m-%d"), num(v, 4)] for i, v in s.items()]
    except Exception as e:
        print("dividends failed:", e)
        return []


def get_peers(sym, meta, industries, now):
    """Largest companies in the same industry (Canadian peers for TSX stocks)."""
    import yfinance as yf
    key = meta.get("industryKey")
    if not key:
        return []
    region = "CA" if sym.endswith((".TO", ".V", ".NE", ".CN")) else "US"
    ck = f"{key}|{region}"
    hit = industries.get(ck)
    if not hit or now - hit.get("fetched", 0) > INDUSTRY_MAX_AGE_D * 86400:
        try:
            top = yf.Industry(key, region=region).top_companies
            syms = []
            if top is not None and not top.empty:
                if "market weight" in top:
                    top = top.sort_values("market weight", ascending=False)
                syms = [str(x) for x in top.index if x]
            hit = industries[ck] = {"symbols": syms[:12], "fetched": now}
        except Exception as e:
            print("industry failed for", key, e)
            return (hit or {}).get("symbols", [])[:4]
    return [p for p in hit.get("symbols", []) if p != sym][:4]


def news_tag(title):
    t = title.lower()
    if any(w in t for w in ("earnings", "results", "quarter", "revenue", "guidance", "eps", "profit")):
        return "Earnings"
    if any(w in t for w in ("upgrade", "downgrade", "price target", "analyst", "rating", "outperform", "overweight")):
        return "Analyst"
    if any(w in t for w in ("dividend", "payout", "distribution")):
        return "Dividend"
    if any(w in t for w in ("sec filing", "form 4", "10-k", "10-q", "files ", "insider")):
        return "Filing"
    return "News"


def get_news(t):
    try:
        items = t.get_news(count=8) or []
    except Exception as e:
        print("news failed:", e)
        return []
    out = []
    for it in items:
        c = it.get("content", it) if isinstance(it, dict) else {}
        title = c.get("title")
        if not title:
            continue
        prov = c.get("provider") or {}
        url = (c.get("clickThroughUrl") or {}).get("url") or (c.get("canonicalUrl") or {}).get("url") or c.get("link")
        when = c.get("pubDate") or c.get("displayTime") or c.get("providerPublishTime")
        if isinstance(when, (int, float)):
            when = datetime.fromtimestamp(when, timezone.utc).isoformat(timespec="seconds")
        out.append({"title": title, "source": prov.get("displayName") or c.get("publisher") or "",
                    "url": url, "time": when, "tag": news_tag(title)})
    return out[:6]


# ---------------------------------------------------------------- equity tab
def technicals(c, h, l):
    """RSI, MACD, stochastic, ADX and moving averages from daily closes/highs/lows."""
    import numpy as np
    ma50, ma200 = c.rolling(50).mean(), c.rolling(200).mean()
    delta = c.diff()
    up = delta.clip(lower=0).ewm(alpha=1 / 14, adjust=False).mean()
    dn = (-delta.clip(upper=0)).ewm(alpha=1 / 14, adjust=False).mean()
    rsi = 100 - 100 / (1 + up / dn.replace(0, np.nan))
    macd = c.ewm(span=12, adjust=False).mean() - c.ewm(span=26, adjust=False).mean()
    sig = macd.ewm(span=9, adjust=False).mean()
    sign = np.sign((macd - sig).values)
    days = 0
    for v in sign[::-1]:
        if v != sign[-1]:
            break
        days += 1
    ll, hh = l.rolling(14).min(), h.rolling(14).max()
    k = 100 * (c - ll) / (hh - ll).replace(0, np.nan)
    d = k.rolling(3).mean()
    upm, dnm = h.diff(), -l.diff()
    plus = upm.where((upm > dnm) & (upm > 0), 0.0)
    minus = dnm.where((dnm > upm) & (dnm > 0), 0.0)
    import pandas as pd
    tr = pd.concat([h - l, (h - c.shift()).abs(), (l - c.shift()).abs()], axis=1).max(axis=1)
    atr = tr.ewm(alpha=1 / 14, adjust=False).mean()
    pdi = 100 * plus.ewm(alpha=1 / 14, adjust=False).mean() / atr
    mdi = 100 * minus.ewm(alpha=1 / 14, adjust=False).mean() / atr
    dx = 100 * (pdi - mdi).abs() / (pdi + mdi).replace(0, np.nan)
    adx = dx.ewm(alpha=1 / 14, adjust=False).mean()
    last = lambda x, nd=2: num(x.iloc[-1], nd) if len(x) else None
    return ma50, ma200, {
        "rsi": last(rsi, 1), "macd": last(macd, 3), "macdSignal": last(sig, 3),
        "macdAbove": bool(sign[-1] > 0) if len(sign) else None,
        "macdCrossDays": days if days < len(sign) else None,
        "stochK": last(k, 1), "stochD": last(d, 1), "adx": last(adx, 1),
        "plusDI": last(pdi, 1), "minusDI": last(mdi, 1),
        "ma50": last(ma50), "ma200": last(ma200),
    }


def build_equity(q, c, h, l, fund, det, quotes, updated):
    if c is None or len(c) < 30 or h is None or l is None:
        return None
    h, l = h.reindex(c.index).ffill(), l.reindex(c.index).ffill()
    ma50, ma200, tech = technicals(c, h, l)
    keep = c.index[-504:]
    meta = fund.get(q["symbol"], {})
    eq = {k: q.get(k) for k in ("symbol", "display", "name", "exchange", "currency", "kind",
                                "price", "change", "changePct", "high52", "low52", "marketCap", "pe")}
    eq.update({
        "updatedAt": updated,
        "industry": meta.get("industry", ""),
        "sector": meta.get("sector", ""),
        "chart": {"dates": [t.strftime("%Y-%m-%d") for t in keep],
                  "close": [num(v) for v in c.loc[keep].values],
                  "ma50": [num(v) for v in ma50.loc[keep].values],
                  "ma200": [num(v) for v in ma200.loc[keep].values]},
        "tech": tech,
        "analyst": None if q.get("kind") == "etf" else analyst_block(meta, det.get("recs")),
        "peers": None if q.get("kind") == "etf" else peers_block(q, meta, det.get("peers", []), fund, quotes),
        "dividends": dividend_block(q, meta, det.get("divs"), det.get("peers", []), fund),
        "news": det.get("news", []),
        "detailsAt": datetime.fromtimestamp(det["fetched"], timezone.utc).isoformat(timespec="seconds") if det.get("fetched") else None,
    })
    return eq


def analyst_block(meta, recs):
    if not meta.get("targetMean") and not recs:
        return None
    return {"n": meta.get("analysts"), "recKey": meta.get("recKey"), "recMean": num(meta.get("recMean"), 2),
            "counts": recs, "low": num(meta.get("targetLow")), "mean": num(meta.get("targetMean")),
            "high": num(meta.get("targetHigh"))}


def peers_block(q, meta, peers, fund, quotes):
    rows = []
    for s in [q["symbol"]] + list(peers):
        m = fund.get(s, {})
        price = quotes[s]["price"] if s in quotes else m.get("price")
        if not m.get("targetMean") or not price:
            continue
        rows.append({"symbol": s, "display": display(s), "upside": num((m["targetMean"] / price - 1) * 100, 1),
                     "self": s == q["symbol"]})
    if len(rows) < 2:
        return None
    return {"industry": meta.get("industry", ""), "list": rows}


def dividend_block(q, meta, divs, peers, fund):
    if divs is None:  # not fetched yet
        return None
    today = datetime.now(timezone.utc).date()
    pays = [(datetime.strptime(d, "%Y-%m-%d").date(), a) for d, a in divs if a]
    if not pays or (today - pays[-1][0]).days > 460:
        return {"none": True}
    last_year = [a for d, a in pays if (today - d).days <= 365]
    annual = sum(last_year)
    n = len(last_year)
    freq = "monthly" if n >= 10 else "quarterly" if n >= 3 else "twice a year" if n == 2 else "once a year"
    old = [a for d, a in pays if 5 * 365 < (today - d).days <= 6 * 365]
    growth = (annual / sum(old)) ** (1 / 5) * 100 - 100 if old and sum(old) > 0 and annual > 0 else None
    py = [fund[p]["divYield"] * 100 for p in peers if fund.get(p, {}).get("divYield") is not None]
    date = lambda ts: datetime.fromtimestamp(ts, timezone.utc).strftime("%Y-%m-%d") if isinstance(ts, (int, float)) and ts > 0 else None
    return {"history": [[d.strftime("%Y-%m-%d"), a] for d, a in pays[-8:]],
            "annual": num(annual, 4), "freq": freq,
            "yield": num(annual / q["price"] * 100, 2) if q.get("price") else None,
            "growth5y": num(growth, 1),
            "payoutRatio": num(meta["payoutRatio"] * 100, 1) if meta.get("payoutRatio") else None,
            "exDate": date(meta.get("exDividendDate")), "payDate": date(meta.get("dividendDate")),
            "peerYield": num(sum(py) / len(py), 2) if py else None}


def remove_stale(keep):
    if EQUITY_OUT.exists():
        for f in EQUITY_OUT.glob("*.json"):
            if f.name not in keep:
                f.unlink()


# ---------------------------------------------------------------- build
def regular_hours(t):
    """True for a bar inside the 9:30 to 4:00 regular session (Toronto/New York time)."""
    return (9, 30) <= (t.hour, t.minute) < (16, 0)


def next_wait(now_et=None):
    """Seconds until the next fetch inside one GitHub run, or 0 to stop repeating.
    Market hours: every 5 minutes. Pre-market (4:00 to 9:30) and after hours (4:00 to 8:00 pm): every 15."""
    now_et = now_et or datetime.now(ET)
    if now_et.weekday() >= 5:
        return 0
    m = now_et.hour * 60 + now_et.minute
    if 570 <= m < 960:
        return 5 * 60
    if 240 <= m < 570 or 960 <= m < 1200:
        return 15 * 60
    return 0


def build_quote(sym, daily, intra, fund, now_et):
    d_close = series(daily, "Close", sym)
    if d_close is None or d_close.empty:
        return None, None
    d_high, d_low = series(daily, "High", sym), series(daily, "Low", sym)
    d_close = d_close.iloc[-253:]
    if d_high is not None:
        d_high, d_low = d_high.iloc[-252:], d_low.iloc[-252:]
    i_close = series(intra, "Close", sym) if intra is not None else None

    one_day, one_week, day_hi, day_lo, session_date, ext_bar = [], [], None, None, None, None
    if i_close is not None and not i_close.empty:
        i_close.index = to_et(i_close.index)
        regular = [regular_hours(t) for t in i_close.index]
        extended = i_close[[not r for r in regular]]
        i_close = i_close[regular]
        if extended is not None and not extended.empty and (i_close.empty or extended.index[-1] > i_close.index[-1]):
            ext_bar = (extended.index[-1], float(extended.iloc[-1]))
    if i_close is not None and not i_close.empty:
        session_date = i_close.index[-1].date()
        today = i_close[[t.date() == session_date for t in i_close.index]]
        one_day = [num(v) for v in today.values]
        one_week = thin([num(v) for v in i_close.values], 70)
        hi, lo = series(intra, "High", sym), series(intra, "Low", sym)
        if hi is not None and lo is not None and not hi.empty:
            hi.index, lo.index = to_et(hi.index), to_et(lo.index)
            hi, lo = hi[[regular_hours(t) for t in hi.index]], lo[[regular_hours(t) for t in lo.index]]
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
        "group": group_of(meta, kind),
    }
    # US-listed only: Yahoo gives TSX stocks a 4:00 pm closing print that isn't after-hours trading
    if ext_bar and price and kind != "index" and "." not in sym:
        t, v = ext_bar
        last_regular = i_close.index[-1] if i_close is not None and not i_close.empty else None
        post = t.hour >= 16 and (last_regular is None or t.date() == last_regular.date())
        quote["ext"] = {"session": "post" if post else "pre", "price": num(v), "change": num(v - price),
                        "changePct": num((v / price - 1) * 100, 2), "time": t.strftime("%Y-%m-%dT%H:%M")}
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
    rotation_syms = [s for s, _ in ROTATION_ETFS]  # so the Rotation tab can open each sector in Equity
    chartable = list(dict.fromkeys(index_syms + watch + trending + rotation_syms))
    all_syms = list(dict.fromkeys(chartable + sector_tickers))

    print(f"fetching {len(all_syms)} symbols")
    daily = download(all_syms, period="3y", interval="1d")
    intra = download(chartable + sector_tickers, period="5d", interval="5m", prepost=True)  # pre/post-market bars too
    details = load_json(CACHE / "details.json", {})
    industries = load_json(CACHE / "industries.json", {})
    equity_syms = [s for s in chartable if not s.startswith("^")]
    peer_syms = [p for s in equity_syms for p in details.get(s, {}).get("peers", [])]
    fund = get_fundamentals(list(dict.fromkeys(equity_syms + peer_syms)), load_json(CACHE / "fundamentals.json", {}))
    write_json(CACHE / "fundamentals.json", fund)
    get_details(equity_syms, set(watch), fund, details, industries)
    write_json(CACHE / "details.json", {s: v for s, v in details.items() if s in equity_syms})
    write_json(CACHE / "industries.json", industries)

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
        "events": events_for(watch, fund, details),
    }
    write_json(OUT / "home.json", out)
    print("wrote", OUT / "home.json", f"({len(out['quotes'])} symbols)")

    written, techs = set(), {}
    for s in equity_syms:
        if s not in quotes:
            continue
        c, h, l = series(daily, "Close", s), series(daily, "High", s), series(daily, "Low", s)
        eq = build_equity(quotes[s], c, h, l, fund, details.get(s, {}), quotes, out["updatedAt"])
        if eq:
            write_json(EQUITY_OUT / f"{s}.json", eq)
            written.add(f"{s}.json")
            techs[s] = eq["tech"]
    remove_stale(written)
    print(f"wrote {len(written)} equity files")
    check_alerts(quotes, techs, fund, details)
    build_etfs()
    build_rotation()
    return 0


# ---------------------------------------------------------------- ETFs tab
ETF_DETAILS_MAX_AGE_H = 24
ETF_DETAILS_PER_RUN = 6
SECTOR_NAMES = {"technology": "Technology", "financial_services": "Financials", "industrials": "Industrials",
                "energy": "Energy", "basic_materials": "Materials", "consumer_cyclical": "Cons. disc.",
                "communication_services": "Comm. services", "healthcare": "Health care",
                "consumer_defensive": "Staples", "utilities": "Utilities", "realestate": "Real estate"}


def etf_details(sym):
    """Name, MER, yield, size, top holdings, sectors and asset mix for one ETF."""
    import yfinance as yf
    t = yf.Ticker(sym)
    info = t.info or {}
    out = {"name": info.get("longName") or info.get("shortName") or display(sym),
           "aum": info.get("totalAssets") or info.get("netAssets"),
           "yield": None, "mer": None, "holdings": [], "sectors": [], "assets": {}}
    y = info.get("yield")
    if y is None and info.get("trailingAnnualDividendYield") is not None:
        y = info["trailingAnnualDividendYield"]
    out["yield"] = num(y * 100, 2) if isinstance(y, (int, float)) else None
    try:
        fd = t.funds_data
        ops = fd.fund_operations
        if ops is not None and "Annual Report Expense Ratio" in ops.index:
            v = ops.loc["Annual Report Expense Ratio"].iloc[0]
            out["mer"] = num(float(v) * 100, 2) if v == v and v is not None else None
        th = fd.top_holdings
        if th is not None and not th.empty:
            out["holdings"] = sorted([[str(r["Name"]), num(float(r["Holding Percent"]) * 100, 2)] for _, r in th.iterrows()], key=lambda x: -(x[1] or 0))[:10]
        sw = fd.sector_weightings or {}
        secs = [[SECTOR_NAMES.get(k, k.replace("_", " ").title()), num(float(v) * 100, 1)] for k, v in sw.items() if v]
        out["sectors"] = sorted([x for x in secs if x[1]], key=lambda x: -x[1])
        ac = fd.asset_classes or {}
        out["assets"] = {k.replace("Position", ""): num(float(v) * 100, 1) for k, v in ac.items() if isinstance(v, (int, float)) and v}
    except Exception as e:
        print("fund data failed for", sym, e)
    if out["mer"] is None and isinstance(info.get("netExpenseRatio"), (int, float)):
        out["mer"] = num(info["netExpenseRatio"], 2)  # already in percent
    return out


def build_etfs():
    cfg = load_json(CONFIG / "etfs.json", {}).get("etfs", [])
    if not cfg:
        return
    syms = [e["symbol"] for e in cfg]
    cache = load_json(CACHE / "etf_details.json", {})
    now = time.time()
    todo = [s for s in syms if now - cache.get(s, {}).get("fetched", 0) > ETF_DETAILS_MAX_AGE_H * 3600]
    for s in todo[:ETF_DETAILS_PER_RUN]:
        try:
            cache[s] = {**etf_details(s), "fetched": now}
        except Exception as e:
            print("etf details failed for", s, e)
            if "Too Many Requests" in str(e) or "Rate" in str(e):
                break
        time.sleep(1.5)
    write_json(CACHE / "etf_details.json", {s: v for s, v in cache.items() if s in syms})

    hist = download(syms, period="6y", interval="1d", auto_adjust=True)
    prev = {e["symbol"]: e for e in load_json(OUT / "etfs.json", {}).get("etfs", [])}
    out = []
    for e in cfg:
        s = e["symbol"]
        c = series(hist, "Close", s)
        det = cache.get(s, {})
        if c is None or len(c) < 22:
            if s in prev:
                out.append(prev[s])
            continue
        last = float(c.iloc[-1])

        def back(n):
            return num((last / float(c.iloc[-1 - n]) - 1) * 100, 1) if len(c) > n else None

        def yearly(years):
            n = 252 * years
            return num(((last / float(c.iloc[-1 - n])) ** (1 / years) - 1) * 100, 1) if len(c) > n else None
        monthly = c.groupby([c.index.year, c.index.month]).last()
        months = [f"{y}-{m:02d}" for y, m in monthly.index][-61:]
        out.append({
            "symbol": s, "display": display(s), "category": e.get("category", "Other"), "geo": e.get("geo", [0, 0, 0, 0]),
            "name": det.get("name") or display(s), "mer": det.get("mer"), "yield": det.get("yield"), "aum": det.get("aum"),
            "holdings": det.get("holdings", []), "sectors": det.get("sectors", []), "assets": det.get("assets", {}),
            "returns": {"1M": back(21), "3M": back(63), "1Y": back(252), "3Y": yearly(3), "5Y": yearly(5)},
            "monthly": {"months": months, "close": [num(v) for v in monthly.values[-61:]]},
            "since": c.index[0].strftime("%Y-%m-%d"),
        })
    write_json(OUT / "etfs.json", {"updatedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"), "etfs": out})
    print(f"wrote {len(out)} ETFs")


# ---------------------------------------------------------------- Rotation tab
ROTATION_ETFS = [("ZXLK.TO", "Technology"), ("ZXLF.TO", "Financials"), ("ZXLI.TO", "Industrials"),
                 ("ZXLC.TO", "Comm. services"), ("ZXLY.TO", "Cons. disc."), ("ZXLB.TO", "Materials"),
                 ("ZXLU.TO", "Utilities"), ("ZXLV.TO", "Health care"), ("ZXLR.TO", "Real estate"),
                 ("ZXLE.TO", "Energy"), ("ZXLP.TO", "Staples")]
ROTATION_BENCH = "VFV.TO"   # S&P 500 in Canadian dollars, like the ZXL ETFs
ROTATION_DAYS = 400         # daily closes sent to the app: enough to rank any day in the past year


def rrg_points(p, b, weeks=6):
    """Relative rotation graph (JdK-style approximation) on weekly closes.
    x = RS-Ratio: relative strength vs the benchmark, normalised around 100.
    y = RS-Momentum: how fast that ratio is changing, normalised around 100."""
    import pandas as pd
    wk = pd.concat([p, b], axis=1).dropna().resample("W-FRI").last().dropna()
    if len(wk) < 24:
        return None
    rs = (100 * wk.iloc[:, 0] / wk.iloc[:, 1]).ewm(span=3).mean()   # smoothed so the tails don't zig-zag
    rsr = 100 + (rs - rs.rolling(12).mean()) / rs.rolling(12).std()
    roc = rsr.diff()
    rsm = (100 + (roc - roc.rolling(12).mean()) / roc.rolling(12).std()).ewm(span=3).mean()
    pts = pd.concat([rsr, rsm], axis=1).dropna().iloc[-weeks:]
    return [[num(x, 2), num(y, 2)] for x, y in pts.values]


def build_rotation():
    import pandas as pd
    syms = [s for s, _ in ROTATION_ETFS]
    hist = download(syms + [ROTATION_BENCH], period="2y", interval="1d", auto_adjust=True)
    closes = {}
    for s in syms + [ROTATION_BENCH]:
        c = series(hist, "Close", s)
        if c is not None and len(c) > 130:
            closes[s] = c
    if ROTATION_BENCH not in closes or len(closes) < 8:
        print("rotation: not enough data, keeping the previous file")
        return
    frame = pd.DataFrame(closes).sort_index().ffill().dropna(how="all").iloc[-ROTATION_DAYS:]
    out = {
        "updatedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "bench": ROTATION_BENCH,
        "sectors": [{"symbol": s, "display": display(s), "name": n} for s, n in ROTATION_ETFS if s in closes],
        "dates": [d.strftime("%Y-%m-%d") for d in frame.index],
        "close": {s: [num(v, 3) if v == v else None for v in frame[s].values] for s in frame.columns},
        "rrg": {},
    }
    for s in syms:
        if s in closes:
            pts = rrg_points(closes[s], closes[ROTATION_BENCH])
            if pts:
                out["rrg"][s] = pts
    write_json(OUT / "rotation.json", out)
    print(f"wrote rotation ({len(out['sectors'])} sectors, {len(out['dates'])} days)")


# ---------------------------------------------------------------- alerts
ALERT_TEXT = {
    "price_above": "Price above {v}", "price_below": "Price below {v}",
    "move_up": "Up {v}% or more today", "move_down": "Down {v}% or more today",
    "high52": "New 52-week high", "low52": "New 52-week low",
    "ma50_cross": "Crosses its 50-day average", "ma200_cross": "Crosses its 200-day average",
    "golden_cross": "Golden cross", "death_cross": "Death cross",
    "rsi_high": "RSI above 70", "rsi_low": "RSI below 30",
    "earnings": "Earnings in {v} days or less", "exdiv": "Ex-dividend in {v} days or less",
    "analyst": "Analyst rating or target changes",
}


def events_for(symbols, fund, details):
    """Upcoming earnings and ex-dividend dates for My list."""
    today = datetime.now(timezone.utc).date().isoformat()
    out = {}
    for s in symbols:
        d, m = details.get(s, {}), fund.get(s, {})
        ex = d.get("exDiv")
        if not ex and isinstance(m.get("exDividendDate"), (int, float)):
            ex = datetime.fromtimestamp(m["exDividendDate"], timezone.utc).date().isoformat()
        ev = {k: v for k, v in (("earnings", d.get("earnings")), ("exDiv", ex)) if v and v >= today}
        if ev:
            out[s] = ev
    return out


def market_open(now_et):
    m = now_et.hour * 60 + now_et.minute
    return now_et.weekday() < 5 and 570 <= m < 960


def eval_alert(a, q, tech, meta, det, st, today):
    """Returns (fired, title, body). Updates st in place."""
    t, v = a.get("type"), a.get("value")
    p, name = q.get("price"), q.get("display", a.get("symbol"))
    cp = q.get("changePct")
    now_txt = f"Now {p:,.2f}" + (f" ({cp:+.2f}% today)" if cp is not None else "")
    tech = tech or {}

    def level(cond, title):
        was = st.get("on", False)
        st["on"] = bool(cond)
        return (bool(cond) and not was), title, now_txt

    def daily(cond, title):
        if cond and st.get("day") != today:
            st["day"] = today
            return True, title, now_txt
        return False, "", ""

    def cross(a_val, b_val, want, title):
        if a_val is None or b_val is None or a_val == b_val:
            return False, "", ""
        sign = 1 if a_val > b_val else -1
        prev = st.get("sign")
        st["sign"] = sign
        if prev is None or prev == sign or (want and sign != want):
            return False, "", ""
        return True, title.format(dir="above" if sign > 0 else "below"), now_txt

    def soon(date_iso, title):
        if not date_iso:
            return False, "", ""
        days = (datetime.strptime(date_iso, "%Y-%m-%d").date() - datetime.strptime(today, "%Y-%m-%d").date()).days
        if 0 <= days <= (v or 2) and st.get("key") != date_iso:
            st["key"] = date_iso
            when = "today" if days == 0 else "tomorrow" if days == 1 else f"in {days} days"
            return True, title.format(when=when), f"On {datetime.strptime(date_iso, '%Y-%m-%d').strftime('%b %d').replace(' 0', ' ')}. {now_txt}"
        return False, "", ""

    if t in ("price_above", "price_below", "move_up", "move_down", "earnings", "exdiv") and not isinstance(v, (int, float)):
        return False, "", ""
    if t == "price_above":
        return level(p is not None and p >= v, f"{name} is above {v:,.2f}")
    if t == "price_below":
        return level(p is not None and p <= v, f"{name} is below {v:,.2f}")
    if t == "move_up":
        return daily(cp is not None and cp >= v, f"{name} is up {cp or 0:.1f}% today")
    if t == "move_down":
        return daily(cp is not None and cp <= -v, f"{name} is down {abs(cp or 0):.1f}% today")
    if t == "high52":
        return daily(p is not None and q.get("high52") and p >= q["high52"] * 0.999, f"{name} hit a 52-week high")
    if t == "low52":
        return daily(p is not None and q.get("low52") and p <= q["low52"] * 1.001, f"{name} hit a 52-week low")
    if t == "ma50_cross":
        return cross(p, tech.get("ma50"), 0, name + " crossed {dir} its 50-day average")
    if t == "ma200_cross":
        return cross(p, tech.get("ma200"), 0, name + " crossed {dir} its 200-day average")
    if t == "golden_cross":
        return cross(tech.get("ma50"), tech.get("ma200"), 1, name + ": golden cross (50-day moved above 200-day)")
    if t == "death_cross":
        return cross(tech.get("ma50"), tech.get("ma200"), -1, name + ": death cross (50-day moved below 200-day)")
    if t == "rsi_high":
        r = tech.get("rsi")
        return level(r is not None and r >= 70, f"{name} RSI is above 70 ({r})")
    if t == "rsi_low":
        r = tech.get("rsi")
        return level(r is not None and r <= 30, f"{name} RSI is below 30 ({r})")
    if t == "earnings":
        return soon(det.get("earnings"), name + " reports earnings {when}")
    if t == "exdiv":
        ex = det.get("exDiv")
        return soon(ex, name + " goes ex-dividend {when}")
    if t == "analyst":
        rec, tgt = meta.get("recKey"), meta.get("targetMean")
        prev_rec, prev_tgt = st.get("rec"), st.get("tgt")
        st["rec"], st["tgt"] = rec, tgt
        if prev_rec is None and prev_tgt is None:
            return False, "", ""
        parts = []
        nice = lambda k: (k or "none").replace("_", " ")
        if rec and prev_rec and rec != prev_rec:
            parts.append(f"rating {nice(prev_rec)} to {nice(rec)}")
        if tgt and prev_tgt and abs(tgt / prev_tgt - 1) >= 0.05:
            parts.append(f"average target {prev_tgt:,.2f} to {tgt:,.2f}")
        if parts:
            return True, f"{name}: analysts changed " + " and ".join(parts), now_txt
        return False, "", ""
    return False, "", ""


def send_push(topic, title, body, symbol):
    server = os.environ.get("NTFY_SERVER", "https://ntfy.sh").rstrip("/")
    repo = os.environ.get("GITHUB_REPOSITORY", "")
    click = f"https://{repo.split('/')[0].lower()}.github.io/{repo.split('/')[1]}/#eq={symbol}" if "/" in repo else None
    msg = {"topic": topic, "title": title, "message": body, "tags": ["chart_with_upwards_trend"]}
    if click:
        msg["click"] = click
    req = urllib.request.Request(server, data=json.dumps(msg).encode(), headers={"Content-Type": "application/json"}, method="POST")
    try:
        urllib.request.urlopen(req, timeout=15).read()
        return True
    except Exception as e:
        print("push failed:", e)
        return False


def check_alerts(quotes, techs, fund, details):
    rules = load_json(CONFIG / "alerts.json", {}).get("alerts", [])
    path = OUT / "alerts.json"
    prev = load_json(path, {})
    state, log = prev.get("state", {}), prev.get("log", [])
    topic = os.environ.get("NTFY_TOPIC", "").strip()
    now_et = datetime.now(ET)
    today = now_et.date().isoformat()
    is_open = market_open(now_et)
    fired = 0
    for a in rules:
        aid, sym = a.get("id"), a.get("symbol")
        if not aid or sym not in quotes or a.get("paused"):
            continue
        st = state.setdefault(aid, {})
        if st.get("done") or (a.get("quiet", True) and not is_open):
            continue
        hit, title, body = eval_alert(a, quotes[sym], techs.get(sym), fund.get(sym, {}), details.get(sym, {}), st, today)
        if not hit:
            continue
        fired += 1
        sent = send_push(topic, title, body, sym) if topic else False
        log.insert(0, {"alertId": aid, "symbol": sym, "title": title, "body": body,
                       "time": datetime.now(timezone.utc).isoformat(timespec="seconds"), "sent": sent})
        st["firedAt"] = log[0]["time"]
        if a.get("mode", "once") == "once":
            st["done"] = True
    ids = {a.get("id") for a in rules}
    write_json(path, {"updatedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                      "notify": bool(topic), "state": {k: v for k, v in state.items() if k in ids}, "log": log[:60]})
    print(f"alerts: {len(rules)} rules, {fired} fired, push {'on' if topic else 'off (no NTFY_TOPIC secret)'}")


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
    sample_groups = {"RY.TO": "Banks", "TD.TO": "Banks", "ENB.TO": "Energy", "SHOP.TO": "Tech", "NVDA": "Tech"}
    for s, q in quotes.items():
        q["group"] = "Indexes" if q["kind"] == "index" else "ETFs" if q["kind"] == "etf" else sample_groups.get(s, "Tech")
    soon = lambda d: (datetime.now(timezone.utc).date() + timedelta(days=d)).isoformat()
    out["events"] = {"RY.TO": {"exDiv": soon(9)}, "NVDA": {"earnings": soon(12)}}
    write_json(OUT / "home.json", out)
    write_json(OUT / "alerts.json", {"updatedAt": out["updatedAt"], "notify": False, "state": {}, "log": [
        {"alertId": "sample1", "symbol": "SHOP.TO", "title": "SHOP is above 170.00 (sample)", "body": "Now 172.84 (+1.89% today)",
         "time": (datetime.now(timezone.utc) - timedelta(hours=3)).isoformat(timespec="seconds"), "sent": False}]})
    write_sample_equity(out, rnd)
    write_sample_etfs(rnd)
    write_sample_rotation(rnd)
    print("wrote sample data")
    return 0


def write_sample_rotation(rnd):
    import pandas as pd
    days = pd.bdate_range(end=datetime.now(ET).date(), periods=ROTATION_DAYS + 100)
    walks = {}
    for i, (s, _) in enumerate(ROTATION_ETFS + [(ROTATION_BENCH, "")]):
        v, out, drift = 40.0, [], 0.0006 * (5 - i) if s != ROTATION_BENCH else 0.0003
        for d in range(len(days)):
            v *= 1 + drift + 0.004 * math.sin(d / (25 + 3 * i) + i) / 10 + rnd.gauss(0, 0.009)
            out.append(v)
        walks[s] = pd.Series(out, index=days)
    frame = pd.DataFrame(walks).iloc[-ROTATION_DAYS:]
    write_json(OUT / "rotation.json", {
        "updatedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"), "bench": ROTATION_BENCH,
        "sectors": [{"symbol": s, "display": display(s), "name": n} for s, n in ROTATION_ETFS],
        "dates": [d.strftime("%Y-%m-%d") for d in frame.index],
        "close": {s: [num(v, 3) for v in frame[s].values] for s in frame.columns},
        "rrg": {s: rrg_points(walks[s], walks[ROTATION_BENCH]) for s, _ in ROTATION_ETFS}})


def write_sample_etfs(rnd):
    cfg = load_json(CONFIG / "etfs.json", {}).get("etfs", [])
    names = {"XEQT.TO": "iShares Core Equity ETF Portfolio", "VFV.TO": "Vanguard S&P 500 Index ETF", "XIU.TO": "iShares S&P/TSX 60 Index ETF",
             "ZEB.TO": "BMO Equal Weight Banks Index ETF", "ZAG.TO": "BMO Aggregate Bond Index ETF", "ZXLK.TO": "BMO SPDR Technology Select Sector ETF"}
    hold = [["Royal Bank of Canada", 6.1], ["Shopify Inc", 4.8], ["NVIDIA Corp", 4.2], ["Toronto-Dominion Bank", 3.9], ["Apple Inc", 3.6],
            ["Enbridge Inc", 3.1], ["Microsoft Corp", 3.0], ["Brookfield Corp", 2.4], ["Canadian Pacific Kansas City", 2.2], ["Amazon.com Inc", 2.0]]
    out = []
    end = datetime.now().replace(day=1)
    for i, e in enumerate(cfg):
        bond = e["category"] == "Bonds"
        drift = 0.002 if bond else rnd.uniform(0.006, 0.014)
        v, close = 100.0, []
        for m in range(61):
            v *= 1 + drift + rnd.gauss(0, 0.008 if bond else 0.035)
            close.append(round(v, 2))
        months = [((end.year * 12 + end.month - 1 - (60 - m)) // 12, (end.month - 1 - (60 - m)) % 12 + 1) for m in range(61)]
        r = lambda k: round((close[-1] / close[-1 - k] - 1) * 100, 1)
        ann = lambda yrs: round(((close[-1] / close[-1 - 12 * yrs]) ** (1 / yrs) - 1) * 100, 1)
        secs = [["Bonds", 98.0], ["Cash", 2.0]] if bond else sorted([[n, round(rnd.uniform(2, 30), 1)] for n in ("Financials", "Technology", "Energy", "Industrials", "Materials", "Health care", "Staples")], key=lambda x: -x[1])
        tot = sum(x[1] for x in secs); secs = [[n, round(w / tot * 100, 1)] for n, w in secs]
        out.append({"symbol": e["symbol"], "display": display(e["symbol"]), "category": e["category"], "geo": e["geo"],
                    "name": names.get(e["symbol"], display(e["symbol"]) + " (sample)"), "mer": round(rnd.uniform(0.05, 0.4), 2),
                    "yield": round(rnd.uniform(0.5, 4.8), 2), "aum": rnd.randint(50, 20000) * 10**6,
                    "holdings": [] if bond else rnd.sample(hold, 10), "sectors": secs, "assets": {"bond": 98} if bond else {"stock": 99},
                    "returns": {"1M": r(1), "3M": r(3), "1Y": r(12), "3Y": ann(3), "5Y": None if e["symbol"] == "ZXLK.TO" else ann(5)},
                    "monthly": {"months": [f"{y}-{m:02d}" for y, m in months][-40:] if e["symbol"] == "ZXLK.TO" else [f"{y}-{m:02d}" for y, m in months],
                                "close": close[-40:] if e["symbol"] == "ZXLK.TO" else close},
                    "since": "2022-08-01" if e["symbol"] == "ZXLK.TO" else "2015-01-01"})
    write_json(OUT / "etfs.json", {"updatedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"), "etfs": out})


def write_sample_equity(home, rnd):
    import pandas as pd
    written = set()
    stocks = [s for s in home["quotes"] if not s.startswith("^")]
    fund, dets = {}, {}
    for s in stocks:
        q = home["quotes"][s]
        u = rnd.uniform(-12, 30)
        if q["kind"] == "etf":
            fund[s] = {"divYield": 0.006, "payoutRatio": None, "price": q["price"]}
            continue
        fund[s] = {"industry": "Semiconductors" if s in ("NVDA", "AMD", "INTC", "AVGO", "SMCI") else "Banks - Diversified" if s in ("RY.TO", "TD.TO") else "Sample industry",
                   "targetMean": q["price"] * (1 + u / 100), "targetLow": q["price"] * 0.75, "targetHigh": q["price"] * 1.6,
                   "analysts": rnd.randint(8, 60), "recMean": round(rnd.uniform(1.3, 3.2), 2), "recKey": "buy",
                   "divYield": rnd.choice([0, 0.012, 0.035, 0.045]), "payoutRatio": rnd.uniform(0.02, 0.7),
                   "exDividendDate": int(time.time()) + 86400 * 20, "dividendDate": int(time.time()) + 86400 * 45, "price": q["price"]}
    for s in stocks:
        q = home["quotes"][s]
        if q["kind"] == "index":
            continue
        n = 756
        idx = pd.bdate_range(end=datetime.now().date(), periods=n)
        v, closes = q["price"] * 0.45, []
        for i in range(n):
            v *= 1 + rnd.gauss(0.0011, 0.017) - (0.012 if 470 < i < 500 else 0)
            closes.append(v)
        k = q["price"] / closes[-1]
        c = pd.Series([x * k for x in closes], index=idx)
        h, l = c * (1 + abs(rnd.gauss(0, 0.006))), c * (1 - abs(rnd.gauss(0, 0.006)))
        n_a = fund[s].get("analysts") or 0
        sb = int(n_a * 0.55); b = int(n_a * 0.25); hd = n_a - sb - b - 1
        peers = [] if q["kind"] == "etf" else [p for p in stocks if p != s and not p.startswith("Z")][:4]
        pays = 0.0 if fund[s]["divYield"] == 0 else q["price"] * fund[s]["divYield"] / 4
        divs = [[(datetime.now() - timedelta(days=91 * i + 20)).strftime("%Y-%m-%d"), round(pays * (1 - 0.03 * i), 4)] for i in range(23, -1, -1)] if pays else []
        dets[s] = {"recs": {"strongBuy": sb, "buy": b, "hold": hd, "sell": 1, "strongSell": 0} if n_a else None, "divs": divs, "peers": peers,
                   "fetched": time.time(),
                   "news": [{"title": t, "source": src, "url": "https://finance.yahoo.com/", "time": (datetime.now(timezone.utc) - timedelta(hours=hr)).isoformat(timespec="seconds"), "tag": news_tag(t)}
                            for t, src, hr in [(f"{display(s)} sets date for quarterly results (sample)", "Sample wire", 2),
                                               (f"Analyst lifts {display(s)} price target (sample)", "Sample desk", 6),
                                               ("Sector stocks swing as investors weigh rates (sample)", "Sample wire", 27)]]}
        eq = build_equity(q, c, h, l, fund, dets[s], home["quotes"], home["updatedAt"])
        if eq:
            write_json(EQUITY_OUT / f"{s}.json", eq)
            written.add(f"{s}.json")
    remove_stale(written)


if __name__ == "__main__":
    if "--next-wait" in sys.argv:
        print(next_wait())
        sys.exit(0)
    sys.exit(main(sample="--sample" in sys.argv))
