/* Market Hub: phone app. Reads data/home.json, written by scripts/fetch.py on GitHub Actions. */
(() => {
  'use strict';
  const UP = '#3DDC97', DN = '#FF8A7A';
  const DEFAULT_SEL = '^GSPC';
  const RANGES = ['1D', '1W', '1M', '3M', '1Y'];
  const TABS = [
    ['home', 'Home', 'M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z'],
    ['equity', 'Equity', 'M4 19V9M10 19V5M16 19v-7M22 19H2'],
    ['list', 'My list', 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01'],
    ['etfs', 'ETFs', 'M12 3l9 5-9 5-9-5 9-5zM3 13l9 5 9-5'],
    ['rotation', 'Rotation', 'M20 12a8 8 0 1 1-2.3-5.7M20 4v5h-5'],
  ];
  const REFRESH_ICON = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.3-5.7M20 4v5h-5"/></svg>';

  const store = {
    get(k, d) { try { const v = localStorage.getItem('mh.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('mh.' + k, JSON.stringify(v)); } catch (e) { /* storage unavailable */ } },
  };
  const S = { data: null, sel: DEFAULT_SEL, range: '1D', tab: 'home', view: 'home', query: '', refreshing: false, eq: null, eqRange: '1Y', layers: { p: true, m50: true, m200: true } };
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // ---------- formatting
  const fmt = (v, d = 2) => v == null ? '—' : Number(v).toLocaleString('en-CA', { minimumFractionDigits: d, maximumFractionDigits: d });
  const pct = (v) => v == null ? '—' : (v > 0 ? '+' : '') + fmt(v, 2) + '%';
  const signed = (v) => v == null ? '—' : (v > 0 ? '+' : '') + fmt(v, 2);
  const cls = (v) => v == null ? 'muted' : v < 0 ? 'down' : 'up';
  const big = (v) => { if (!v) return '—'; const u = [[1e12, 'T'], [1e9, 'B'], [1e6, 'M']]; for (const [n, s] of u) if (v >= n) return (v / n).toFixed(1) + s; return fmt(v, 0); };
  const money = (q) => (q.kind === 'index' ? '' : q.currency === 'USD' ? 'US$' : '$') + fmt(q.price);
  const ago = (iso) => { const m = Math.round((Date.now() - new Date(iso)) / 60000); if (m < 1) return 'just now'; if (m < 60) return m + ' min ago'; const t = new Date(iso); return t.toLocaleString('en-CA', { weekday: 'short', hour: 'numeric', minute: '2-digit' }); };
  function marketStatus() {
    const et = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Toronto' }));
    const d = et.getDay(), m = et.getHours() * 60 + et.getMinutes();
    return d > 0 && d < 6 && m >= 570 && m < 960 ? 'Markets open' : 'Markets closed';
  }

  // ---------- GitHub connection (token stays on this phone)
  function repoInfo() {
    const saved = store.get('repo', '');
    if (saved && saved.includes('/')) { const [owner, name] = saved.split('/'); return { owner, name }; }
    const h = location.hostname;
    if (!h.endsWith('github.io')) return null;
    const owner = h.split('.')[0];
    const first = location.pathname.split('/').filter(Boolean)[0];
    return { owner, name: first || h };
  }
  async function gh(path, opts = {}) {
    const token = store.get('token', '');
    const r = repoInfo();
    if (!token || !r) throw new Error('not-connected');
    const res = await fetch(`https://api.github.com/repos/${r.owner}/${r.name}${path}`, {
      ...opts,
      headers: { Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + token, 'X-GitHub-Api-Version': '2022-11-28', ...(opts.headers || {}) },
    });
    if (!res.ok) throw new Error('GitHub said ' + res.status);
    return res.status === 204 ? null : res.json();
  }
  const b64 = (s) => btoa(unescape(encodeURIComponent(s)));
  const unb64 = (s) => decodeURIComponent(escape(atob(s.replace(/\n/g, ''))));

  // ---------- data
  async function loadData() {
    const res = await fetch('data/home.json?t=' + Date.now(), { cache: 'no-store' });
    if (!res.ok) throw new Error('No data yet');
    return res.json();
  }
  async function boot() {
    try { S.data = await loadData(); } catch (e) { $('main').innerHTML = '<div class="empty">Couldn\'t load market data. Check your connection, then pull down or reopen the app.</div>'; return; }
    renderTop(); renderTabs(); render();
  }

  async function refresh() {
    if (S.refreshing) return;
    if (!store.get('token', '')) { openSettings('Connect GitHub once so the Refresh button can ask for fresh data.'); return; }
    S.refreshing = true; render();
    const before = S.data && S.data.updatedAt;
    try {
      await gh('/actions/workflows/fetch.yml/dispatches', { method: 'POST', body: JSON.stringify({ ref: 'main' }) });
      toast('Fetching fresh data. This usually takes 1 to 2 minutes.');
      await waitForNewData(before);
    } catch (e) {
      toast(e.message === 'not-connected' ? 'Connect GitHub in Settings first.' : 'Refresh failed: ' + e.message);
    }
    S.refreshing = false; render();
  }
  async function waitForNewData(before, tries = 20) {
    for (let i = 0; i < tries; i++) {
      await new Promise((r) => setTimeout(r, 15000));
      try {
        const d = await loadData();
        if (d.updatedAt !== before) { S.data = d; clearEquityCache(); renderTop(); toast('Updated.'); return; }
      } catch (e) { /* keep waiting */ }
    }
    toast('Still waiting on GitHub. Check back in a minute.');
  }

  // ---------- top strips
  function renderTop() {
    const d = S.data, q = d.quotes;
    const item = (s, rank) => { const x = q[s]; if (!x) return ''; return `<button data-sel="${esc(s)}">${rank ? `<span class="rank">${rank}</span>` : ''}${esc(x.display)} ${rank ? '' : `<span class="num">${fmt(x.price)}</span> `}<span class="num ${cls(x.changePct)}">${pct(x.changePct)}</span></button>`; };
    const list = d.watchlist.map((s) => item(s)).join('');
    const trend = d.trending.map((s, i) => item(s, i + 1)).join('');
    $('tape-list').innerHTML = list + list;
    $('tape-trend').innerHTML = trend + trend;
  }

  // ---------- chart helpers
  function linePts(vals, w, h, pad = 4) {
    const v = vals.filter((x) => x != null); if (v.length < 2) return '';
    const mn = Math.min(...v), mx = Math.max(...v), span = mx - mn || 1;
    return v.map((y, i) => (i * w / (v.length - 1)).toFixed(1) + ',' + (h - pad - (y - mn) / span * (h - pad * 2)).toFixed(1)).join(' ');
  }
  function spark(vals, color, w = 64, h = 24) {
    return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true"><polyline points="${linePts(vals || [], w, h, 2)}" fill="none" stroke="${color}" stroke-width="1.8" stroke-linejoin="round"/></svg>`;
  }
  function mix(a, b, t) {
    const p = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
    const x = p(a), y = p(b);
    return '#' + x.map((v, i) => Math.round(v + (y[i] - v) * Math.min(Math.max(t, 0), 1)).toString(16).padStart(2, '0')).join('');
  }

  // ---------- views
  function render() {
    const m = $('main');
    if (S.view === 'search') { m.innerHTML = searchView(); const i = $('q'); i.value = S.query; i.focus(); return; }
    if (S.tab === 'home') m.innerHTML = homeView();
    else if (S.tab === 'list') m.innerHTML = listTab();
    else if (S.tab === 'equity') m.innerHTML = equityView();
    else m.innerHTML = placeholder(S.tab);
    updateDots();
  }

  function statusRow() {
    const d = S.data;
    return `<div class="status"><span>Updated ${esc(ago(d.updatedAt))} · ${marketStatus()}</span>
      <button class="refresh${S.refreshing ? ' spin' : ''}" data-act="refresh">${REFRESH_ICON}${S.refreshing ? 'Refreshing' : 'Refresh'}</button></div>
      ${d.sample ? '<div class="banner">Showing sample numbers. Real data appears after the first GitHub run (see the setup guide).</div>' : ''}`;
  }

  function chartCard() {
    const d = S.data, s = d.quotes[S.sel] ? S.sel : DEFAULT_SEL, q = d.quotes[s];
    if (!q) return '<div class="card">No data for this symbol yet.</div>';
    const vals = ((d.charts[s] || {})[S.range] || []).filter((v) => v != null);
    let chg = q.change, cp = q.changePct;
    if (S.range !== '1D' && vals.length > 1) { chg = q.price - vals[0]; cp = chg / vals[0] * 100; }
    const color = cp != null && cp < 0 ? DN : UP;
    const pts = linePts(vals, 336, 140);
    const stats = q.kind === 'index'
      ? [['Day range', q.dayLow ? fmt(q.dayLow, 0) + '–' + fmt(q.dayHigh, 0) : '—'], ['YTD', pct(q.ytdPct)], ['52-wk high', fmt(q.high52, 0)]]
      : [['Day range', q.dayLow ? fmt(q.dayLow) + '–' + fmt(q.dayHigh) : '—'], [q.kind === 'etf' ? 'Assets' : 'Mkt cap', big(q.marketCap)], ['P/E', q.pe == null ? '—' : fmt(q.pe, 1)]];
    return `<div class="card">
      ${s !== DEFAULT_SEL ? `<button class="back" data-sel="${DEFAULT_SEL}"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg>Back to S&amp;P 500</button>` : ''}
      <div class="chart-head"><div><div class="chart-sym">${esc(q.display)}</div><div class="lbl" style="font-size:13px;margin-top:2px">${esc(q.kind === 'index' ? 'Index' : q.name + (q.exchange ? ' · ' + q.exchange : ''))}</div></div>
      <div><div class="price num">${money(q)}</div><div class="chg num ${cls(cp)}">${signed(chg)} (${pct(cp)})</div></div></div>
      <svg class="chart" viewBox="0 0 336 140" preserveAspectRatio="none" role="img" aria-label="${esc(q.display)} ${S.range} chart">
        <line x1="0" y1="35" x2="336" y2="35" stroke="#222A35" stroke-dasharray="3 4"/><line x1="0" y1="70" x2="336" y2="70" stroke="#222A35" stroke-dasharray="3 4"/><line x1="0" y1="105" x2="336" y2="105" stroke="#222A35" stroke-dasharray="3 4"/>
        ${pts ? `<polygon points="${pts} 336,140 0,140" fill="${color}" fill-opacity="0.12"/><polyline points="${pts}" fill="none" stroke="${color}" stroke-width="2.2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>` : ''}
      </svg>
      <div class="ranges">${RANGES.map((r) => `<button data-range="${r}" aria-pressed="${r === S.range}">${r}</button>`).join('')}</div>
      <div class="stats">${stats.map(([k, v]) => `<div><div class="lbl">${k}</div><div class="v num">${v}</div></div>`).join('')}</div>
      ${q.kind !== 'index' ? `<button class="details-link" data-eq="${esc(s)}">Indicators, analysts and news<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg></button>` : ''}
    </div>`;
  }

  function indexCards() {
    const d = S.data;
    return d.indexes.map((ix) => {
      const q = d.quotes[ix.symbol] || {};
      const secs = ix.sectors.slice().sort((a, b) => b.weight - a.weight);
      const tot = secs.reduce((a, s) => a + s.weight, 0) || 1;
      const mx = Math.max(0.1, ...secs.map((s) => Math.abs(s.changePct || 0)));
      const C = 2 * Math.PI * 72; let start = 0;
      const segs = secs.map((s) => {
        const len = Math.max(s.weight / tot * C - 2, 1);
        const v = s.changePct, t = Math.abs(v || 0) / mx;
        const color = v == null ? '#3A4556' : v >= 0 ? mix('#1E5A44', '#3DDC97', t) : mix('#6A3531', '#FF8A7A', t);
        const seg = { ...s, color, dash: `${len.toFixed(2)} ${(C - len).toFixed(2)}`, off: (-start).toFixed(2) };
        start += s.weight / tot * C; return seg;
      });
      return `<div class="icard">
        <div class="icard-head"><div><div class="icard-name">${esc(ix.name)}</div><div class="lbl">${esc(ix.count)}</div></div>
        <div style="text-align:right"><div class="num" style="font-size:18px;font-weight:700">${fmt(q.price)}</div><div class="num ${cls(q.changePct)}" style="font-size:13px;font-weight:600">${signed(q.change)} (${pct(q.changePct)})</div></div></div>
        <div class="donut"><svg width="190" height="190" viewBox="0 0 190 190" role="img" aria-label="${esc(ix.name)} sectors"><g transform="rotate(-90 95 95)">${segs.map((g) => `<circle cx="95" cy="95" r="72" fill="none" stroke="${g.color}" stroke-width="26" stroke-dasharray="${g.dash}" stroke-dashoffset="${g.off}"/>`).join('')}</g></svg>
          <div class="donut-mid"><div class="num ${cls(q.changePct)}">${pct(q.changePct)}</div><div class="lbl">today</div></div></div>
        <div class="srow head"><span></span><span>Sector</span><span class="r">Weight</span><span class="r">Today</span></div>
        ${segs.map((g) => `<div class="srow"><span class="sw" style="background:${g.color}"></span><span>${esc(g.name)}</span><span class="r num muted">${Math.round(g.weight / tot * 100)}%</span><span class="r num ${cls(g.changePct)}" style="font-weight:600">${g.changePct == null ? 'n/a' : pct(g.changePct)}</span></div>`).join('')}
      </div>`;
    }).join('');
  }

  function listRows(limit, attr = 'data-sel') {
    const d = S.data;
    const rows = d.watchlist.map((s) => d.quotes[s]).filter(Boolean).sort((a, b) => (b.changePct || 0) - (a.changePct || 0));
    if (!rows.length) return '<div class="empty">Your list is empty. Tap Edit to add symbols.</div>';
    return rows.slice(0, limit || rows.length).map((q) => {
      const c = (q.changePct || 0) < 0 ? DN : UP;
      return `<button class="row" ${attr}="${esc(q.symbol)}"><div><div class="sym">${esc(q.display)}</div><div class="nm">${esc(q.name)}</div></div>
        ${spark((d.charts[q.symbol] || {})['1M'], c)}
        <div class="px"><div class="num">${money(q)}</div><span class="badge num" style="background:${c}">${pct(q.changePct)}</span></div></button>`;
    }).join('');
  }

  function homeView() {
    return `${statusRow()}<div class="note" style="margin-top:8px">Tap any symbol above to chart it.</div>${chartCard()}
      <div class="sec-head"><h2>Indexes by sector</h2><span class="lbl" style="font-size:13px">Swipe for more</span></div>
      <div class="rail" id="rail">${indexCards()}</div>
      <div class="dots" aria-hidden="true">${S.data.indexes.map((_, i) => `<span class="${i === 0 ? 'on' : ''}"></span>`).join('')}</div>
      <div class="note">Slice size is the sector's weight in the index. Brighter green or coral means a bigger move today.</div>
      <div class="sec-head"><h2>My list</h2><button data-tab="list">See all</button></div>
      <div class="list">${listRows()}</div>
      <div class="footer"><span>Data from Yahoo Finance, delayed. For personal use.</span><button data-act="settings">Settings</button></div>`;
  }

  function listTab() {
    return `${statusRow()}<div class="sec-head" style="margin-top:16px"><h2 style="font-size:26px">My list</h2><button data-act="edit">Edit</button></div>
      <div class="list">${listRows(0, 'data-eq')}</div>
      <div class="note">Tap a row to open it in Equity. The full My list screen (groups, sorting, alerts) comes in stage 3.</div>`;
  }

  function placeholder(tab) {
    const info = {
      etfs: ['ETFs', 'Stage 4', ['ETF screener with holdings, sectors, MER and returns', 'Portfolio builder with blended stats and saved mixes']],
      rotation: ['Sector rotation', 'Stage 5', ['Your top 4 holdings and swap rules', 'Rotation graph and sector rankings', 'Review log']],
    }[tab];
    return `<div class="placeholder"><div class="lbl">${info[1]}</div><h2>${info[0]}</h2><p class="muted" style="margin:0">This tab is designed and comes in a later stage:</p><ul>${info[2].map((x) => `<li>${x}</li>`).join('')}</ul></div>`;
  }

  function searchView() {
    return `<div class="search-head"><label class="field"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#8E99A8" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>
      <input id="q" type="search" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="Symbol or name" aria-label="Search stocks, ETFs and indexes"></label>
      <button class="text-btn" data-act="cancel-search">Cancel</button></div><div id="results">${searchResults()}</div>`;
  }
  function searchResults() {
    const d = S.data, qy = S.query.trim().toUpperCase();
    const all = Object.values(d.quotes);
    const hits = qy ? all.filter((q) => q.symbol.toUpperCase().includes(qy) || q.display.toUpperCase().includes(qy) || (q.name || '').toUpperCase().includes(qy)).slice(0, 25) : all.filter((q) => d.watchlist.includes(q.symbol));
    const rows = hits.map((q) => `<button class="row" ${q.kind === 'index' ? 'data-sel' : 'data-eq'}="${esc(q.symbol)}"><div><div class="sym">${esc(q.display)} <span class="lbl" style="font-weight:500">${esc(q.kind === 'index' ? 'Index' : q.kind === 'etf' ? 'ETF' : 'Stock')}</span></div><div class="nm">${esc(q.name)}${q.exchange ? ' · ' + esc(q.exchange) : ''}</div></div><span></span><div class="px"><div class="num">${money(q)}</div><div class="num ${cls(q.changePct)}" style="font-size:12px;font-weight:600">${pct(q.changePct)}</div></div></button>`).join('');
    const exact = qy && all.some((q) => q.symbol.toUpperCase() === qy || q.display.toUpperCase() === qy);
    const add = qy && !exact && /^[A-Z0-9.^-]{1,12}$/.test(qy)
      ? `<div class="card"><div style="font-weight:700">Track ${esc(qy)}?</div><p class="lbl" style="font-size:13px;margin:6px 0 12px">Add it to My list and its data arrives with the next update, in about 2 minutes. Canadian stocks need .TO at the end (for example BNS.TO).</p><button class="pill-btn" data-add="${esc(qy)}">Add ${esc(qy)} to My list</button></div>` : '';
    return `<div class="lbl" style="margin:18px 18px 0">${qy ? 'Results' : 'My list'}</div>${rows ? `<div class="list">${rows}</div>` : (qy ? '<div class="empty">Nothing tracked matches yet.</div>' : '')}${add}`;
  }

  // ---------- equity tab
  const eqCache = {};
  const EQ_RANGES = { '1M': 21, '3M': 63, '6M': 126, '1Y': 252, '2Y': 504 };
  const LAYERS = [['p', 'Price', '#7FB2FF'], ['m50', '50-day', '#F5B83D'], ['m200', '200-day', '#C4A3FF']];
  const cur = (e) => e.kind === 'index' ? '' : e.currency === 'USD' ? 'US$' : '$';
  const shortDate = (iso) => { if (!iso) return '—'; const d = new Date(iso + (iso.length === 10 ? 'T12:00:00' : '')); return d.toLocaleDateString('en-CA', { month: 'short', day: 'numeric' }); };
  const longDate = (iso) => { const d = new Date(iso + 'T12:00:00'); return d.toLocaleDateString('en-CA', { month: 'short', day: 'numeric', year: 'numeric' }); };
  const tagPill = (kind) => `tag-pill ${kind}`;

  function defaultEquity() {
    const d = S.data;
    return d.watchlist.find((s) => d.quotes[s] && d.quotes[s].kind !== 'index') || d.trending[0] || null;
  }
  function openEquity(sym) {
    S.eq = sym; store.set('eq', sym);
    S.tab = 'equity'; S.view = 'home';
    renderTabs(); render(); $('main').scrollTop = 0;
  }
  async function loadEquity(sym) {
    if (eqCache[sym] !== undefined || eqCache['loading:' + sym]) return;
    eqCache['loading:' + sym] = true;
    try {
      const res = await fetch('data/equity/' + encodeURIComponent(sym) + '.json?t=' + encodeURIComponent(S.data.updatedAt), { cache: 'no-store' });
      eqCache[sym] = res.ok ? await res.json() : null;
    } catch (e) { eqCache[sym] = null; }
    delete eqCache['loading:' + sym];
    if (S.tab === 'equity' && S.eq === sym && S.view === 'home') render();
  }
  function clearEquityCache() { Object.keys(eqCache).forEach((k) => { if (!k.startsWith('loading:')) delete eqCache[k]; }); }

  function equityView() {
    if (!S.eq || !S.data.quotes[S.eq]) S.eq = store.get('eq', '') && S.data.quotes[store.get('eq', '')] ? store.get('eq', '') : defaultEquity();
    const sym = S.eq;
    if (!sym) return `<div class="placeholder"><h2>Equity</h2><p class="muted">Search for a stock with the magnifying glass to see its details here.</p></div>`;
    const e = eqCache[sym];
    if (e === undefined) { loadEquity(sym); return '<div class="loading">Loading ' + esc(S.data.quotes[sym].display) + '…</div>'; }
    if (e === null) {
      const q = S.data.quotes[sym];
      return `${eqHeader(q, q)}<div class="card"><b>Details are on their way.</b><p class="lbl" style="font-size:13px;margin:6px 0 0">${esc(q.display)} was just added, so its chart, indicators and analyst data arrive with the next update. ${q.kind === 'index' ? 'Indexes are charted on Home.' : 'Tap Refresh on Home to fetch them now.'}</p></div>`;
    }
    const q = Object.assign({}, e, S.data.quotes[sym] || {});
    return eqHeader(q, e) + eqChart(e, q) + eqTech(e, q) + eq52(q) + eqAnalyst(e, q) + eqPeers(e) + eqDividends(e, q) + eqNews(e) +
      (e.kind !== 'etf' && !e.detailsAt ? `<div class="card"><b>More on the way.</b><p class="lbl" style="font-size:13px;margin:6px 0 0">Analyst ratings, peers, dividends and news for ${esc(e.display)} arrive within the next few updates.</p></div>` : '') +
      `<div class="footer"><span>Data from Yahoo Finance, delayed. Indicators and analyst views are information, not advice.</span></div>`;
  }

  function eqHeader(q, e) {
    const inList = S.data.watchlist.includes(q.symbol);
    return `<div class="eq-head"><div><h1>${esc(q.display)}</h1>
      <div class="lbl" style="font-size:13px;margin-top:4px">${esc([q.name, q.exchange, q.currency].filter(Boolean).join(' · '))}</div>
      ${e.industry ? `<div class="chip">${esc(e.industry)}</div>` : q.kind === 'etf' ? '<div class="chip">ETF</div>' : ''}</div>
      <div class="eq-price"><div><div class="num" style="font-size:26px;font-weight:700">${fmt(q.price)}</div><div class="num ${cls(q.changePct)}" style="font-size:14px;font-weight:600">${signed(q.change)} (${pct(q.changePct)})</div></div>
      <button class="star" data-act="star" aria-pressed="${inList}" aria-label="${inList ? 'Remove ' + esc(q.display) + ' from' : 'Add ' + esc(q.display) + ' to'} My list"><svg width="20" height="20" viewBox="0 0 24 24" fill="${inList ? '#7FB2FF' : 'none'}" stroke="#7FB2FF" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/></svg></button></div></div>`;
  }

  function eqChart(e, q) {
    const c = e.chart, n = c.close.length, span = Math.min(EQ_RANGES[S.eqRange] || 252, n);
    const s0 = n - span, P = c.close.slice(s0), A = c.ma50.slice(s0), B = c.ma200.slice(s0), D = c.dates.slice(s0);
    const W = Math.max(260, Math.min(window.innerWidth, 520) - 72), H = 190;
    const vis = P.concat(S.layers.m50 ? A : [], S.layers.m200 ? B : []).filter((v) => v != null);
    const lo = Math.min(...vis), hi = Math.max(...vis), rng = hi - lo || 1;
    const X = (i) => (i * W / (span - 1 || 1)), Y = (v) => (H - 6 - (v - lo) / rng * (H - 14));
    const line = (arr) => arr.map((v, i) => v == null ? null : X(i).toFixed(1) + ',' + Y(v).toFixed(1)).filter(Boolean).join(' ');
    const marks = [];
    for (let i = 1; i < span; i++) {
      if ([A[i - 1], B[i - 1], A[i], B[i]].some((v) => v == null)) continue;
      if (A[i - 1] < B[i - 1] && A[i] >= B[i]) marks.push({ i, label: 'Golden cross', color: UP });
      if (A[i - 1] > B[i - 1] && A[i] <= B[i]) marks.push({ i, label: 'Death cross', color: DN });
    }
    const showMarks = S.layers.m50 && S.layers.m200;
    const last = marks[marks.length - 1];
    let tip = '';
    if (showMarks && last) {
      const x = X(last.i), y = Y(A[last.i]);
      tip = `<div class="cross-tip" style="top:${Math.max(y - 46, 0).toFixed(0)}px;left:${Math.min(Math.max(x - 80, 0), W - 180).toFixed(0)}px"><span style="background:${last.color}"></span><b>${last.label}</b><span class="muted">${shortDate(D[last.i])}</span></div>`;
    }
    const pl = line(P);
    return `<div class="card">
      <div class="layers">${LAYERS.map(([k, label, color]) => `<button data-layer="${k}" aria-pressed="${!!S.layers[k]}"><span style="background:${color}"></span>${label}</button>`).join('')}</div>
      <div style="position:relative;margin-top:12px">
      <svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" style="display:block;width:100%;height:auto" role="img" aria-label="${esc(e.display)} price with 50 and 200-day moving averages, ${S.eqRange}">
        ${[0.25, 0.5, 0.75].map((f) => `<line x1="0" y1="${H * f}" x2="${W}" y2="${H * f}" stroke="#222A35" stroke-dasharray="3 4"/>`).join('')}
        ${S.layers.p && pl ? `<polygon points="${pl} ${W},${H} 0,${H}" fill="#7FB2FF" fill-opacity="0.10"/><polyline points="${pl}" fill="none" stroke="#7FB2FF" stroke-width="2" stroke-linejoin="round"/>` : ''}
        ${S.layers.m50 ? `<polyline points="${line(A)}" fill="none" stroke="#F5B83D" stroke-width="1.8" stroke-linejoin="round"/>` : ''}
        ${S.layers.m200 ? `<polyline points="${line(B)}" fill="none" stroke="#C4A3FF" stroke-width="1.8" stroke-linejoin="round" stroke-dasharray="5 3"/>` : ''}
        ${showMarks ? marks.map((m) => `<circle cx="${X(m.i).toFixed(1)}" cy="${Y(A[m.i]).toFixed(1)}" r="8" fill="none" stroke="${m.color}" stroke-width="2"/><circle cx="${X(m.i).toFixed(1)}" cy="${Y(A[m.i]).toFixed(1)}" r="3.5" fill="${m.color}"/>`).join('') : ''}
      </svg>${tip}</div>
      <div class="axis lbl"><span>${D.length ? longDate(D[0]) : ''}</span><span>${D.length ? longDate(D[D.length - 1]) : ''}</span></div>
      <div class="ranges">${Object.keys(EQ_RANGES).map((r) => `<button data-eqr="${r}" aria-pressed="${r === S.eqRange}">${r}</button>`).join('')}</div>
      <div class="stats"><div><div class="lbl">Price</div><div class="v num" style="color:#7FB2FF">${fmt(q.price)}</div></div>
      <div><div class="lbl">50-day MA</div><div class="v num" style="color:#F5B83D">${fmt(e.tech.ma50)}</div></div>
      <div><div class="lbl">200-day MA</div><div class="v num" style="color:#C4A3FF">${fmt(e.tech.ma200)}</div></div></div>
      ${n < 200 ? '<div class="note" style="margin:10px 0 0">Less than 200 days of history, so the 200-day average is incomplete.</div>' : ''}
    </div>`;
  }

  function eqTech(e, q) {
    const t = e.tech, rows = [];
    const p = q.price;
    if (t.rsi != null) rows.push(['RSI (14)', t.rsi >= 70 ? [fmt(t.rsi, 1) + ', 70 and up is often called overbought', 'Above 70', 'up'] : t.rsi <= 30 ? [fmt(t.rsi, 1) + ', 30 and below is often called oversold', 'Below 30', 'down'] : [fmt(t.rsi, 1) + ', overbought starts at 70', 'Mid-range', 'mid']]);
    if (t.macd != null) {
      const when = t.macdCrossDays != null && t.macdCrossDays <= 30 ? `Crossed ${t.macdAbove ? 'above' : 'below'} signal ${t.macdCrossDays === 1 ? 'yesterday' : t.macdCrossDays + ' days ago'}` : `MACD ${fmt(t.macd, 2)} vs signal ${fmt(t.macdSignal, 2)}`;
      rows.push(['MACD', [when, t.macdAbove ? 'Above signal' : 'Below signal', t.macdAbove ? 'up' : 'down']]);
    }
    const vs = (m) => (p / m - 1) * 100;
    if (t.ma50) rows.push(['MA 50', ['Price ' + pct(vs(t.ma50)) + ' vs 50-day', p >= t.ma50 ? 'Above' : 'Below', p >= t.ma50 ? 'up' : 'down']]);
    if (t.ma200 && e.chart.close.length >= 200) rows.push(['MA 200', ['Price ' + pct(vs(t.ma200)) + ' vs 200-day', p >= t.ma200 ? 'Above' : 'Below', p >= t.ma200 ? 'up' : 'down']]);
    if (t.stochK != null) rows.push(['Stochastic', [`%K ${fmt(t.stochK, 0)}, %D ${fmt(t.stochD, 0)}`, t.stochK >= 80 ? 'Above 80' : t.stochK <= 20 ? 'Below 20' : 'Mid-range', t.stochK >= 80 ? 'up' : t.stochK <= 20 ? 'down' : 'mid']]);
    if (t.adx != null) rows.push(['ADX', [fmt(t.adx, 1) + ', above 25 means a strong trend', t.adx >= 25 ? 'Strong trend' : t.adx >= 20 ? 'Building' : 'Weak trend', t.adx >= 25 ? 'up' : 'mid']]);
    const nUp = rows.filter((r) => r[1][2] === 'up').length, nDn = rows.filter((r) => r[1][2] === 'down').length, nMid = rows.length - nUp - nDn;
    const sum = [nUp && nUp + ' above', nMid && nMid + ' mid-range', nDn && nDn + ' below'].filter(Boolean).join(' · ');
    return `<div class="sec-head wrap"><h2>Technical indicators</h2><span class="sum">${sum}</span></div>
      <div class="card tech">${rows.map(([name, [val, state, d]]) => `<div><div class="tech-top"><b>${name}</b><span class="${tagPill(d)}">${state}</span></div><div class="num tech-val">${esc(val)}</div></div>`).join('')}</div>`;
  }

  function eq52(q) {
    if (!q.high52 || !q.low52) return '';
    const pos = Math.min(Math.max((q.price - q.low52) / ((q.high52 - q.low52) || 1) * 100, 0), 100);
    const off = (q.price / q.high52 - 1) * 100;
    return `<div class="sec-head"><h2>52-week range</h2></div><div class="card">
      <div class="track"><div class="fill" style="width:${pos.toFixed(1)}%"></div><div class="now-lbl num" style="left:${pos.toFixed(1)}%">${fmt(q.price)}</div><div class="knob" style="left:${pos.toFixed(1)}%"></div></div>
      <div class="trio"><div><div class="lbl">52-wk low</div><div class="num">${fmt(q.low52)}</div></div><div style="text-align:center"><div class="lbl">From high</div><div class="num ${off < -0.05 ? 'down' : 'up'}">${off > -0.05 ? 'At the high' : pct(off)}</div></div><div style="text-align:right"><div class="lbl">52-wk high</div><div class="num">${fmt(q.high52)}</div></div></div></div>`;
  }

  function eqAnalyst(e, q) {
    const a = e.analyst; if (!a) return '';
    const names = { strong_buy: 'Strong buy', buy: 'Buy', hold: 'Hold', underperform: 'Underperform', sell: 'Sell', strong_sell: 'Strong sell' };
    let label = names[a.recKey];
    if (!label && a.recMean) label = a.recMean <= 1.5 ? 'Strong buy' : a.recMean <= 2.5 ? 'Buy' : a.recMean <= 3.5 ? 'Hold' : 'Sell';
    const tone = !label ? 'mid' : /buy/i.test(label) ? 'up' : /hold/i.test(label) ? 'mid' : 'down';
    const C = a.counts, keys = [['strongBuy', 'Strong buy', '#2FBF7F'], ['buy', 'Buy', '#7FD8A8'], ['hold', 'Hold', '#E8C547'], ['sell', 'Sell', '#F0A07A'], ['strongSell', 'Strong sell', '#E8645A']];
    const total = C ? keys.reduce((s, [k]) => s + (C[k] || 0), 0) : 0;
    const n = total || a.n;
    const line = total ? `${C.strongBuy + C.buy} of ${total} analysts rate it a Buy or Strong buy.${a.recMean ? ` Average rating ${fmt(a.recMean, 1)} on a 1 (Strong buy) to 5 (Sell) scale.` : ''}` : `Based on ${a.n || 'several'} analysts.${a.recMean ? ` Average rating ${fmt(a.recMean, 1)} on a 1 (Strong buy) to 5 (Sell) scale.` : ''}`;
    let target = '';
    if (a.mean) {
      const up = (a.mean / q.price - 1) * 100;
      const lo = Math.min(a.low || a.mean, q.price), hi = Math.max(a.high || a.mean, q.price), r = (hi - lo) || 1;
      const at = (v) => ((v - lo) / r * 92 + 4).toFixed(1) + '%';
      target = `<div class="target"><div class="row-between"><b>12-month price target</b><span class="num ${cls(up)}" style="font-weight:700">${fmt(a.mean)} (${pct(up)})</span></div>
        <div class="track thin"><div class="fill green"></div><div class="now-lbl small" style="left:${at(q.price)}">Now ${fmt(q.price)}</div><div class="now-tick" style="left:${at(q.price)}"></div><div class="knob small ${up < 0 ? 'neg' : ''}" style="left:${at(a.mean)}"></div></div>
        <div class="trio"><div><div class="lbl">Low</div><div class="num">${fmt(a.low)}</div></div><div style="text-align:center"><div class="lbl">Average</div><div class="num ${cls(up)}">${fmt(a.mean)}</div></div><div style="text-align:right"><div class="lbl">High</div><div class="num">${fmt(a.high)}</div></div></div></div>`;
    }
    return `<div class="sec-head"><h2>Analyst consensus</h2>${n ? `<span class="lbl">${n} analysts</span>` : ''}</div><div class="card">
      ${label ? `<div class="consensus"><div class="big-tag ${tone}">${label}</div><div class="lbl" style="font-size:13px;color:#B7C1CD;line-height:1.45">${line}</div></div>` : ''}
      ${total ? `<div class="rbar">${keys.filter(([k]) => C[k]).map(([k, , c]) => `<div style="flex:${C[k]} 1 0;background:${c}"></div>`).join('')}</div>
      <div class="rgrid">${keys.map(([k, l]) => `<div><div class="num" style="font-weight:700">${C[k] || 0}</div><div class="lbl">${l}</div></div>`).join('')}</div>` : ''}
      ${target}</div>`;
  }

  function eqPeers(e) {
    const p = e.peers; if (!p) return '';
    return `<div class="sec-head"><h2>Fair value vs peers</h2><span class="lbl">Upside to target</span></div><div class="card" style="padding:8px 16px">
      ${p.list.map((r, _, all) => { const u = r.upside; const us = all.map((x) => x.upside); const hi = Math.max(40, ...us), lo = Math.min(-20, ...us); const pos = (hi - u) / (hi - lo) * 92 + 4; const [tag, d] = u >= 15 ? ['Undervalued', 'up'] : u >= 0 ? ['Fair', 'mid'] : ['Overvalued', 'down'];
        return `<div class="peer"><div><div style="font-weight:700;font-size:14px;${r.self ? 'color:#7FB2FF' : ''}">${esc(r.display)}</div><div class="num lbl">${(u > 0 ? '+' : '') + fmt(u, 1)}%</div></div>
        <div class="grad"><div class="knob ring" style="left:${pos.toFixed(1)}%"></div></div><div class="${tagPill(d)} wide">${tag}</div></div>`; }).join('')}
      <div class="lbl" style="padding:10px 0 4px;line-height:1.45">Peers are picked automatically from the same industry${p.industry ? ' (' + esc(p.industry) + ')' : ''}, largest first. Further left means more room to the average analyst target.</div></div>`;
  }

  function eqDividends(e, q) {
    const v = e.dividends; if (!v) return '';
    if (v.none) return `<div class="sec-head"><h2>Dividends</h2></div><div class="card"><span class="muted">${esc(e.display)} doesn't pay a dividend.</span></div>`;
    const h = v.history, mx = Math.max(...h.map((x) => x[1])) || 1;
    const lab = (iso) => { const d = new Date(iso + 'T12:00:00'); const y = "'" + String(d.getFullYear()).slice(2); return v.freq === 'quarterly' ? ['Q' + (Math.floor(d.getMonth() / 3) + 1), y] : [d.toLocaleDateString('en-CA', { month: 'short' }), y]; };
    const pr = v.payoutRatio, C = 2 * Math.PI * 22, len = pr == null ? 0 : Math.min(pr, 100) / 100 * C;
    const dp = v.annual < 1 ? 3 : 2;
    return `<div class="sec-head"><h2>Dividends</h2><span class="lbl">Pays ${esc(v.freq)}</span></div>
      <div class="card"><div class="row-between"><b>${v.freq === 'quarterly' ? 'Quarterly' : 'Recent'} payouts</b>${v.yield != null ? `<span class="yield num">${fmt(v.yield, 2)}% yield</span>` : ''}</div>
      <div class="dbars" style="grid-template-columns:repeat(${h.length},minmax(0,1fr))">${h.map((x, i) => `<div><span class="num" style="color:${i === h.length - 1 ? UP : '#B7C1CD'}">${fmt(x[1], x[1] < 1 ? 3 : 2)}</span><div style="height:${Math.max(x[1] / mx * 100, 4).toFixed(0)}px;background:${i === h.length - 1 ? UP : '#D9A21B'}"></div></div>`).join('')}</div>
      <div class="dlabels" style="grid-template-columns:repeat(${h.length},minmax(0,1fr))">${h.map((x) => { const [a, b] = lab(x[0]); return `<div class="lbl">${a}<br>${b}</div>`; }).join('')}</div></div>
      <div class="duo"><div class="mini"><b>Annual</b><div class="num" style="font-size:22px;font-weight:700;margin-top:4px">${cur(e)}${fmt(v.annual, dp)}</div><div class="num lbl" style="margin-top:2px;${v.growth5y != null ? 'color:' + (v.growth5y >= 0 ? UP : DN) : ''}">${v.growth5y != null ? pct(v.growth5y) + ' a year, 5-yr avg' : 'Last 12 months'}</div></div>
      <div class="mini" style="display:flex;align-items:center;gap:12px"><svg width="56" height="56" viewBox="0 0 56 56" role="img" aria-label="Payout ratio ${pr == null ? 'not available' : fmt(pr, 0) + ' percent'}"><circle cx="28" cy="28" r="22" fill="none" stroke="#222A35" stroke-width="8"/>${pr ? `<circle cx="28" cy="28" r="22" fill="none" stroke="${pr > 100 ? DN : UP}" stroke-width="8" stroke-linecap="round" stroke-dasharray="${len.toFixed(1)} ${C.toFixed(1)}" transform="rotate(-90 28 28)"/>` : ''}</svg>
        <div><div class="num" style="font-weight:700">${pr == null ? '—' : fmt(pr, 0) + '% payout'}</div><div class="lbl" style="margin-top:2px">of earnings</div></div></div></div>
      <div class="card trio3"><div><div class="lbl">Ex-dividend</div><div class="num">${shortDate(v.exDate)}</div></div><div><div class="lbl">Pay date</div><div class="num">${shortDate(v.payDate)}</div></div><div><div class="lbl">Peer avg yield</div><div class="num">${v.peerYield == null ? '—' : fmt(v.peerYield, 2) + '%'}</div></div></div>`;
  }

  function eqNews(e) {
    const n = e.news || []; if (!n.length && !e.detailsAt) return '';
    const col = { Earnings: '#7FB2FF', Analyst: UP, Dividend: UP, Filing: '#B7C1CD', News: '#F5B83D' };
    const when = (t) => { if (!t) return ''; const m = (Date.now() - new Date(t)) / 60000; if (!(m >= 0)) return ''; return m < 60 ? Math.max(1, Math.round(m)) + 'm' : m < 1440 ? Math.round(m / 60) + 'h' : Math.round(m / 1440) + 'd'; };
    return `<div class="sec-head"><h2>News</h2></div><div class="card" style="padding:4px 16px">
      ${n.length ? n.map((x) => `<a class="news" href="${esc(x.url || '#')}" target="_blank" rel="noopener"><div class="news-meta"><span class="ntag" style="color:${col[x.tag] || '#B7C1CD'}">${esc(x.tag)}</span><span>${esc(x.source)}</span>${when(x.time) ? `<span>· ${when(x.time)}</span>` : ''}</div><div class="news-title">${esc(x.title)}</div></a>`).join('') : '<div class="muted" style="padding:12px 0">No recent news.</div>'}</div>`;
  }

  // ---------- sheets
  function openSheet(html) { $('sheet').innerHTML = html; $('sheet').hidden = false; $('sheet-backdrop').hidden = false; }
  function closeSheet() { $('sheet').hidden = true; $('sheet-backdrop').hidden = true; }
  function openSettings(msg) {
    const r = repoInfo();
    openSheet(`<h2>Settings</h2>${msg ? `<p>${esc(msg)}</p>` : ''}
      <p>Refresh and editing My list need a GitHub token. It stays on this phone only.</p>
      <ol><li>On GitHub: Settings › Developer settings › Fine-grained tokens › Generate new token.</li><li>Repository access: only this app's repository.</li><li>Permissions: Actions <b>Read and write</b>, Contents <b>Read and write</b>.</li><li>Copy the token and paste it below.</li></ol>
      <label for="tok">GitHub token</label><input id="tok" type="password" autocomplete="off" value="${esc(store.get('token', ''))}">
      <label for="repo">Repository (owner/name)</label><input id="repo" type="text" autocapitalize="off" autocomplete="off" value="${esc(store.get('repo', '') || (r ? r.owner + '/' + r.name : ''))}">
      <div class="sheet-actions"><button class="pill-btn ghost" data-act="close">Cancel</button><button class="pill-btn" data-act="save-settings">Save</button></div>`);
  }
  async function saveSettings() {
    store.set('token', $('tok').value.trim());
    store.set('repo', $('repo').value.trim());
    try { await gh(''); toast('Connected to GitHub.'); closeSheet(); } catch (e) { toast(e.message === 'not-connected' ? 'Add a token and repository.' : 'Couldn\'t connect: ' + e.message); }
  }

  let editList = [];
  function openEdit() {
    editList = S.data.watchlist.slice();
    drawEdit();
  }
  function drawEdit() {
    const q = S.data.quotes;
    openSheet(`<h2>Edit My list</h2><p>Use the arrows to reorder. Changes save to GitHub and fresh data follows in about 2 minutes.</p>
      ${editList.map((s, i) => `<div class="edit-row"><span><b>${esc(q[s] ? q[s].display : s)}</b> <span class="lbl">${esc(q[s] ? q[s].name : s)}</span></span><span class="ctrl"><button data-mv="${i},-1" aria-label="Move up">↑</button><button data-mv="${i},1" aria-label="Move down">↓</button><button data-rm="${i}" aria-label="Remove ${esc(s)}" style="color:#FF8A7A">×</button></span></div>`).join('')}
      <label for="addsym">Add a symbol</label><input id="addsym" type="text" autocapitalize="characters" autocomplete="off" placeholder="e.g. BNS.TO or AAPL">
      <div class="sheet-actions"><button class="pill-btn ghost" data-act="close">Cancel</button><button class="pill-btn" data-act="save-list">Save</button></div>`);
  }
  async function saveList(list) {
    try {
      const f = await gh('/contents/config/watchlist.json');
      const cfg = JSON.parse(unb64(f.content));
      cfg.symbols = list;
      await gh('/contents/config/watchlist.json', { method: 'PUT', body: JSON.stringify({ message: 'Update My list from the app', content: b64(JSON.stringify(cfg, null, 2) + '\n'), sha: f.sha }) });
      S.data.watchlist = list.filter((s) => S.data.quotes[s]);
      closeSheet(); renderTop(); render();
      toast('Saved. New data arrives in about 2 minutes.');
      S.refreshing = true; render(); await waitForNewData(S.data.updatedAt); S.refreshing = false; render();
    } catch (e) {
      if (e.message === 'not-connected') openSettings('Connect GitHub to save changes to My list.');
      else toast('Couldn\'t save: ' + e.message);
    }
  }

  let toastT;
  function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 3600); }

  function renderTabs() {
    $('tabs').innerHTML = TABS.map(([id, label, icon]) => `<button data-tab="${id}" ${id === S.tab ? 'aria-current="page"' : ''}><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${icon}"/></svg>${label}</button>`).join('');
  }
  function updateDots() {
    const rail = $('rail'); if (!rail) return;
    rail.onscroll = () => { const i = Math.round(rail.scrollLeft / (rail.firstElementChild.offsetWidth + 12)); document.querySelectorAll('.dots span').forEach((d, j) => d.classList.toggle('on', i === j)); };
  }

  // ---------- events
  document.addEventListener('click', (e) => {
    const t = e.target.closest('button, [data-sel], [data-eq]'); if (!t) return;
    if (t.dataset.eq) { openEquity(t.dataset.eq); return; }
    if (t.dataset.sel && S.tab === 'equity' && S.view === 'home' && S.data.quotes[t.dataset.sel] && S.data.quotes[t.dataset.sel].kind !== 'index') { openEquity(t.dataset.sel); return; }
    if (t.dataset.eqr) { S.eqRange = t.dataset.eqr; render(); return; }
    if (t.dataset.layer) { S.layers[t.dataset.layer] = !S.layers[t.dataset.layer]; render(); return; }
    if (t.dataset.sel) { S.sel = t.dataset.sel; S.range = '1D'; S.view = 'home'; S.tab = 'home'; renderTabs(); render(); $('main').scrollTo({ top: 0, behavior: 'smooth' }); return; }
    if (t.dataset.range) { S.range = t.dataset.range; render(); return; }
    if (t.dataset.tab) { S.tab = t.dataset.tab; S.view = 'home'; renderTabs(); render(); $('main').scrollTop = 0; return; }
    if (t.dataset.add) { const s = t.dataset.add; if (!S.data.watchlist.includes(s)) saveList(S.data.watchlist.concat([s])); return; }
    if (t.dataset.rm != null) { editList.splice(+t.dataset.rm, 1); drawEdit(); return; }
    if (t.dataset.mv) { const [i, d] = t.dataset.mv.split(',').map(Number); const j = i + d; if (j >= 0 && j < editList.length) { [editList[i], editList[j]] = [editList[j], editList[i]]; drawEdit(); } return; }
    if (t.id === 'search-btn') { S.view = 'search'; S.query = ''; render(); return; }
    switch (t.dataset.act) {
      case 'refresh': refresh(); break;
      case 'settings': openSettings(); break;
      case 'save-settings': saveSettings(); break;
      case 'close': closeSheet(); break;
      case 'edit': openEdit(); break;
      case 'save-list': { const extra = ($('addsym').value || '').trim().toUpperCase(); if (extra && !editList.includes(extra)) editList.push(extra); saveList(editList); break; }
      case 'cancel-search': S.view = 'home'; render(); break;
      case 'star': { const sym = S.eq; if (!sym) break; const inList = S.data.watchlist.includes(sym); saveList(inList ? S.data.watchlist.filter((x) => x !== sym) : S.data.watchlist.concat([sym])); break; }
    }
  });
  $('sheet-backdrop').addEventListener('click', closeSheet);
  document.addEventListener('input', (e) => { if (e.target.id === 'q') { S.query = e.target.value; $('results').innerHTML = searchResults(); } });
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState === 'visible' && S.data) { try { const d = await loadData(); if (d.updatedAt !== S.data.updatedAt) { S.data = d; clearEquityCache(); renderTop(); render(); } } catch (e) { /* offline */ } }
  });
  setInterval(() => { if (S.data && document.visibilityState === 'visible' && S.view === 'home') { const st = document.querySelector('.status span'); if (st) st.textContent = `Updated ${ago(S.data.updatedAt)} · ${marketStatus()}`; } }, 30000);

  boot();
})();
