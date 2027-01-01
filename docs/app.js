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
  // iPhone Home Screen app. When it draws under the status bar (top safe area > 0), iOS sometimes
  // reports a window shorter than the screen even though the app covers the whole screen, leaving a gap
  // under the tab bar; fill the screen then. With a solid status bar (safe area 0) the window is right.
  const VERSION = 13;
  function safeTop() {
    const d = document.createElement('div'); d.style.cssText = 'position:absolute;visibility:hidden;padding-top:env(safe-area-inset-top)';
    document.body.appendChild(d); const v = parseFloat(getComputedStyle(d).paddingTop) || 0; d.remove(); return v;
  }
  function fitScreen() {
    const standalone = navigator.standalone || (window.matchMedia && matchMedia('(display-mode: standalone)').matches);
    const full = innerHeight >= innerWidth ? Math.max(screen.height, screen.width) : Math.min(screen.height, screen.width);
    const h = standalone && safeTop() > 0 ? Math.max(full, innerHeight) : innerHeight;
    document.documentElement.style.setProperty('--app-h', h + 'px');
  }
  fitScreen();
  addEventListener('resize', fitScreen);
  addEventListener('orientationchange', () => setTimeout(fitScreen, 300));
  // the Home Screen app can hold on to an old copy of the page: reload once when a newer one is published
  async function checkVersion() {
    try {
      const html = await (await fetch('./?check=' + Date.now(), { cache: 'no-store' })).text();
      const m = html.match(/app\.js\?v=(\d+)/);
      if (m && +m[1] > VERSION && sessionStorage.getItem('mh.reloadedFor') !== m[1]) { sessionStorage.setItem('mh.reloadedFor', m[1]); location.replace(location.pathname + '?v=' + m[1] + location.hash); }
    } catch (e) { /* offline */ }
  }
  checkVersion();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkVersion(); });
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
    if (d < 1 || d > 5) return 'Markets closed';
    return m >= 570 && m < 960 ? 'Markets open' : m >= 240 && m < 570 ? 'Pre-market' : m >= 960 && m < 1200 ? 'After hours' : 'Markets closed';
  }
  // pre-market and after-hours prices (US-listed stocks; the TSX has no extended session on Yahoo)
  const extName = (x) => x.session === 'pre' ? 'Pre-market' : 'After hours';
  const extTime = (x) => { const [d, t] = x.time.split('T'), [h, mi] = t.split(':').map(Number); const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Toronto' });
    return (d === today ? '' : new Date(d + 'T12:00:00').toLocaleDateString('en-CA', { weekday: 'short' }) + ' ') + ((h + 11) % 12 + 1) + ':' + String(mi).padStart(2, '0') + (h < 12 ? ' am' : ' pm'); };
  function extLine(q, big) {
    const x = q.ext; if (!x) return '';
    return `<div class="ext${big ? ' big' : ''}"><span class="ext-tag ${x.session}">${big ? extName(x) : x.session === 'pre' ? 'Pre' : 'After hrs'}</span> <span class="num">${fmt(x.price)}</span> <span class="num ${cls(x.changePct)}">${pct(x.changePct)}</span>${big ? ` <span class="lbl">· ${extTime(x)} ET</span>` : ''}</div>`;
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
  // Newest prices come straight from GitHub (the "live" branch the data job updates every few minutes),
  // skipping the 1 to 2 minutes the website takes to publish. Needs the GitHub token; otherwise, or if
  // GitHub can't be reached, the app reads the website's copy.
  let live = { etag: null, data: null };
  async function loadLive() {
    const token = store.get('token', ''), r = repoInfo();
    if (!token || !r) return null;
    try {
      const res = await fetch(`https://api.github.com/repos/${r.owner}/${r.name}/contents/home.json?ref=live`, {
        cache: 'no-store',
        headers: { Accept: 'application/vnd.github.raw', Authorization: 'Bearer ' + token, 'X-GitHub-Api-Version': '2022-11-28', ...(live.etag ? { 'If-None-Match': live.etag } : {}) },
      });
      if (res.status === 304 && live.data) return live.data;
      if (!res.ok) return null;
      live = { etag: res.headers.get('ETag'), data: await res.json() };
      return live.data;
    } catch (e) { return null; }
  }
  async function loadData() {
    const fresh = await loadLive();
    if (fresh) return fresh;
    const res = await fetch('data/home.json?t=' + Date.now(), { cache: 'no-store' });
    if (!res.ok) throw new Error('No data yet');
    return res.json();
  }
  async function boot() {
    try { S.data = await loadData(); } catch (e) { $('main').innerHTML = '<div class="empty">Couldn\'t load market data. Check your connection, then pull down or reopen the app.</div>'; return; }
    renderTop(); renderTabs(); render();
    const m = location.hash.match(/^#eq=(.+)$/);
    if (m) { openEquity(decodeURIComponent(m[1])); history.replaceState(null, '', location.pathname); }
    loadAlerts();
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
        if (d.updatedAt !== before) { S.data = d; clearEquityCache(); loadAlerts(true); X.data = null; R.data = null; renderTop(); toast('Updated.'); return; }
      } catch (e) { /* keep waiting */ }
    }
    toast('Still waiting on GitHub. Check back in a minute.');
  }

  // ---------- top strips
  function renderTop() {
    const d = S.data, q = d.quotes;
    const item = (s, rank) => { const x = q[s]; if (!x) return ''; return `<button data-sel="${esc(s)}">${rank ? `<span class="rank">${rank}</span>` : ''}${esc(x.display)} ${rank ? '' : `<span class="num">${fmt(x.price)}</span> `}<span class="num ${cls(x.changePct)}">${pct(x.changePct)}</span>${x.ext ? ` <span class="ext-tag ${x.ext.session}">${x.ext.session === 'pre' ? 'Pre' : 'AH'}</span> <span class="num ${cls(x.ext.changePct)}">${pct(x.ext.changePct)}</span>` : ''}</button>`; };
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
    else if (S.tab === 'etfs') m.innerHTML = etfsTab();
    else m.innerHTML = rotationTab();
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
      ${extLine(q, true)}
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
      return `<button class="row" ${attr}="${esc(q.symbol)}"><div><div class="sym">${esc(q.display)}</div><div class="nm">${esc(q.name)}</div>${extLine(q)}</div>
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
      <div class="eq-price"><div><div class="num" style="font-size:26px;font-weight:700">${fmt(q.price)}</div><div class="num ${cls(q.changePct)}" style="font-size:14px;font-weight:600">${signed(q.change)} (${pct(q.changePct)})</div>${extLine(q)}</div>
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

  // ---------- my list tab (stage 3)
  const ALERT_TYPES = [
    ['Price', [['price_above', 'Price goes above', 'price'], ['price_below', 'Price goes below', 'price']]],
    ['Daily move', [['move_up', 'Up this % or more in a day', 'pct'], ['move_down', 'Down this % or more in a day', 'pct']]],
    ['52-week', [['high52', 'Hits a new 52-week high'], ['low52', 'Hits a new 52-week low']]],
    ['Technical', [['ma50_cross', 'Crosses its 50-day average'], ['ma200_cross', 'Crosses its 200-day average'], ['golden_cross', 'Golden cross (50-day moves above 200-day)'], ['death_cross', 'Death cross (50-day moves below 200-day)'], ['rsi_high', 'RSI goes above 70'], ['rsi_low', 'RSI goes below 30']]],
    ['Dates', [['earnings', 'Days before earnings', 'days'], ['exdiv', 'Days before the ex-dividend date', 'days']]],
    ['Analysts', [['analyst', 'Rating or average target changes']]],
  ];
  const TYPE_INFO = Object.fromEntries(ALERT_TYPES.flatMap(([, list]) => list.map(([k, label, unit]) => [k, { label, unit }])));
  const L = { group: 'All', sort: 'chg', alerts: null, alertsSha: null, feed: null };

  function alertText(a) {
    const v = a.value;
    return ({ price_above: 'Above ' + fmt(v), price_below: 'Below ' + fmt(v), move_up: 'Up ' + v + '%+ today', move_down: 'Down ' + v + '%+ today',
      high52: '52-wk high', low52: '52-wk low', ma50_cross: '50-day cross', ma200_cross: '200-day cross', golden_cross: 'Golden cross', death_cross: 'Death cross',
      rsi_high: 'RSI above 70', rsi_low: 'RSI below 30', earnings: v + 'd before earnings', exdiv: v + 'd before ex-div', analyst: 'Analyst change' })[a.type] || a.type;
  }
  async function loadAlerts(force) {
    if (L.alerts && !force) return;
    try {
      const [cfg, feed] = await Promise.all([
        fetch('data/alerts.json?t=' + Date.now(), { cache: 'no-store' }).then((r) => r.ok ? r.json() : null).catch(() => null),
        store.get('token', '') ? gh('/contents/config/alerts.json').catch(() => null) : Promise.resolve(null),
      ]);
      L.feed = Object.assign({ log: [], state: {}, notify: false }, cfg || {});
      if (feed) { L.alerts = JSON.parse(unb64(feed.content)).alerts || []; L.alertsSha = feed.sha; }
      else if (!L.alerts) L.alerts = store.get('alertsCopy', []);
      store.set('alertsCopy', L.alerts);
    } catch (e) { L.alerts = L.alerts || store.get('alertsCopy', []); L.feed = L.feed || { log: [], state: {}, notify: false }; }
    if (S.tab === 'list') render();
  }
  async function saveAlerts(list, msg) {
    try {
      let sha = L.alertsSha;
      if (!sha) { try { sha = (await gh('/contents/config/alerts.json')).sha; } catch (e) { if (e.message === 'not-connected') throw e; } }
      const res = await gh('/contents/config/alerts.json', { method: 'PUT', body: JSON.stringify({ message: msg || 'Update alerts from the app', content: b64(JSON.stringify({ alerts: list }, null, 2) + '\n'), ...(sha ? { sha } : {}) }) });
      L.alerts = list; L.alertsSha = res.content.sha; store.set('alertsCopy', list);
      toast('Alerts saved. They\'re checked on every update.');
      return true;
    } catch (e) {
      if (e.message === 'not-connected') openSettings('Connect GitHub to save alerts.');
      else if (/409|422/.test(e.message)) { toast('Alerts changed elsewhere. Reloading, try again.'); L.alerts = null; loadAlerts(true); }
      else toast('Couldn\'t save alerts: ' + e.message);
      return false;
    }
  }
  const unread = () => { const seen = store.get('alertsSeen', ''); return ((L.feed && L.feed.log) || []).filter((x) => x.time > seen).length; };

  function rowNote(q) {
    const mine = (L.alerts || []).filter((a) => a.symbol === q.symbol && !a.paused && !((L.feed && L.feed.state[a.id]) || {}).done);
    if (mine.length) return 'Alert: ' + alertText(mine[0]) + (mine.length > 1 ? ' +' + (mine.length - 1) : '');
    const ev = (S.data.events || {})[q.symbol] || {};
    const soon = (iso) => iso && (new Date(iso + 'T12:00:00') - Date.now()) / 864e5 <= 21;
    if (soon(ev.earnings)) return 'Earnings ' + shortDate(ev.earnings);
    if (soon(ev.exDiv)) return 'Ex-div ' + shortDate(ev.exDiv);
    return '';
  }

  function listTab() {
    if (S.view === 'alerts') return alertsView();
    loadAlerts();
    const d = S.data, all = d.watchlist.map((s) => d.quotes[s]).filter(Boolean);
    const groups = ['All', ...Array.from(new Set(all.map((q) => q.group || 'Other')))];
    if (!groups.includes(L.group)) L.group = 'All';
    let rows = all.filter((q) => L.group === 'All' || (q.group || 'Other') === L.group);
    const wk = (q) => q.high52 && q.low52 ? (q.price - q.low52) / ((q.high52 - q.low52) || 1) : 0;
    rows = rows.slice().sort((a, b) => L.sort === 'az' ? a.display.localeCompare(b.display) : L.sort === 'wk' ? wk(b) - wk(a) : (b.changePct || 0) - (a.changePct || 0));
    const moves = rows.map((q) => q.changePct).filter((v) => v != null);
    const avg = moves.length ? moves.reduce((a, b) => a + b, 0) / moves.length : null;
    const by = rows.filter((q) => q.changePct != null).slice().sort((a, b) => b.changePct - a.changePct);
    const ups = all.filter((q) => (q.changePct || 0) >= 0).length;
    const n = unread();
    return `${statusRow()}
      <div class="list-head"><div><h1>My list</h1><div class="lbl" style="font-size:13px;margin-top:4px">${all.length} symbols · ${ups} up, ${all.length - ups} down today</div></div>
      <div class="list-actions"><button class="ghost-btn" data-act="edit">Edit</button>
      <button class="icon-btn" data-act="alerts" aria-label="Alerts${n ? ', ' + n + ' new' : ''}">${BELL}${n ? `<span class="dot">${n > 9 ? '9+' : n}</span>` : ''}</button>
      <button class="icon-btn primary" data-act="add" aria-label="Add a symbol">+</button></div></div>
      <div class="chips">${groups.map((g) => `<button data-group="${esc(g)}" aria-pressed="${g === L.group}">${esc(g)} ${g === 'All' ? all.length : all.filter((q) => (q.group || 'Other') === g).length}</button>`).join('')}</div>
      <div class="sortbar"><span class="lbl">Sort</span><div class="seg">${[['chg', '% change'], ['az', 'A to Z'], ['wk', '52-wk high']].map(([k, l]) => `<button data-sort="${k}" aria-pressed="${k === L.sort}">${l}</button>`).join('')}</div></div>
      ${by.length ? `<div class="card trio3"><div><div class="lbl">Average today</div><div class="num ${cls(avg)}" style="font-size:17px;font-weight:700">${pct(avg)}</div></div>
        <div><div class="lbl">Best</div><div class="num">${esc(by[0].display)} ${pct(by[0].changePct)}</div></div><div><div class="lbl">Worst</div><div class="num">${esc(by[by.length - 1].display)} ${pct(by[by.length - 1].changePct)}</div></div></div>` : ''}
      <div class="list wl">${rows.length ? rows.map((q) => { const c = (q.changePct || 0) < 0 ? DN : UP; const note = rowNote(q); const has = (L.alerts || []).some((a) => a.symbol === q.symbol && !a.paused);
        return `<div class="wl-row"><button class="wl-main" data-eq="${esc(q.symbol)}"><div class="wl-id"><div class="sym">${esc(q.display)}</div><div class="nm">${esc(q.name)}</div>
          <div class="wk"><span>52w</span><div class="wk-bar"><div style="left:${(Math.min(Math.max(wk(q), 0), 1) * 100).toFixed(0)}%"></div></div></div>${extLine(q)}${note ? `<div class="amber">${esc(note)}</div>` : ''}</div>
          ${spark((d.charts[q.symbol] || {})['1M'], c, 56, 24)}<div class="px"><div class="num">${money(q)}</div><span class="badge num" style="background:${c}">${pct(q.changePct)}</span></div></button>
          <button class="bell${has ? ' on' : ''}" data-bell="${esc(q.symbol)}" aria-label="Alerts for ${esc(q.display)}">${BELL}</button></div>`; }).join('') : '<div class="empty">Nothing in this group.</div>'}</div>
      <div class="note">Tap a row to open it in Equity, or the bell to set alerts. Amber notes are your alerts and upcoming dates.</div>`;
  }
  const BELL = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0"/></svg>';

  // alert sheet for one symbol
  let draft = null;
  function openAlertSheet(sym) {
    draft = { symbol: sym, type: 'price_above', value: '', mode: 'once', quiet: true };
    drawAlertSheet();
  }
  function drawAlertSheet() {
    const q = S.data.quotes[draft.symbol] || { display: draft.symbol, price: null };
    const mine = (L.alerts || []).filter((a) => a.symbol === draft.symbol);
    const info = TYPE_INFO[draft.type];
    const hint = info.unit === 'price' ? `Now ${fmt(q.price)}` : info.unit === 'pct' ? 'For example 3' : info.unit === 'days' ? 'For example 2' : '';
    openSheet(`<h2>Alerts for ${esc(q.display)}</h2>
      ${mine.length ? `<div class="alist">${mine.map((a) => alertRow(a)).join('')}</div>` : '<p>No alerts yet for this symbol.</p>'}
      <label for="atype">New alert</label><select id="atype">${ALERT_TYPES.map(([g, list]) => `<optgroup label="${g}">${list.map(([k, l]) => `<option value="${k}" ${k === draft.type ? 'selected' : ''}>${l}</option>`).join('')}</optgroup>`).join('')}</select>
      ${info.unit ? `<label for="aval">${info.unit === 'price' ? 'Price' : info.unit === 'pct' ? 'Percent' : 'Days before'}</label><input id="aval" type="text" inputmode="decimal" autocomplete="off" placeholder="${hint}" value="${esc(draft.value)}">` : ''}
      <div class="seg" style="margin-top:14px"><button data-mode="once" aria-pressed="${draft.mode === 'once'}">Once</button><button data-mode="every" aria-pressed="${draft.mode === 'every'}">Every time</button></div>
      <label class="check"><input id="aquiet" type="checkbox" ${draft.quiet ? 'checked' : ''}> Quiet outside market hours</label>
      <div class="sheet-actions"><button class="pill-btn ghost" data-act="close">Done</button><button class="pill-btn" data-act="add-alert">Add alert</button></div>`);
  }
  function alertRow(a) {
    const st = (L.feed && L.feed.state[a.id]) || {};
    const status = a.paused ? 'Paused' : st.done ? 'Fired' : a.mode === 'every' ? 'Every time' : 'Once';
    return `<div class="arow"><div><b>${esc((S.data.quotes[a.symbol] || {}).display || a.symbol)}</b> ${esc(alertText(a))}<div class="lbl">${status}${a.quiet !== false ? ' · quiet after hours' : ''}${st.firedAt ? ' · last fired ' + esc(ago(st.firedAt)) : ''}</div></div>
      <span class="ctrl"><button data-apause="${esc(a.id)}" aria-label="${a.paused || st.done ? 'Turn on' : 'Pause'}"><svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">${a.paused || st.done ? '<path d="M7 4l13 8-13 8z"/>' : '<path d="M6 4h4v16H6zM14 4h4v16h-4z"/>'}</svg></button><button data-adel="${esc(a.id)}" aria-label="Delete alert" style="color:#FF8A7A">×</button></span></div>`;
  }
  function readDraft() {
    const t = $('atype'), v = $('aval'), qt = $('aquiet');
    if (t) draft.type = t.value;
    if (v) draft.value = v.value.trim();
    if (qt) draft.quiet = qt.checked;
  }
  async function addAlert() {
    readDraft();
    const unit = TYPE_INFO[draft.type].unit;
    const val = unit ? parseFloat(draft.value.replace(',', '.')) : null;
    if (unit && !(val > 0)) { toast('Enter a number for this alert.'); return; }
    if (!L.alerts) await loadAlerts(true);
    const a = { id: Math.random().toString(36).slice(2, 10), symbol: draft.symbol, type: draft.type, ...(unit ? { value: val } : {}), mode: draft.mode, quiet: draft.quiet, created: new Date().toISOString().slice(0, 10) };
    if (await saveAlerts((L.alerts || []).concat([a]), `Add alert: ${a.symbol} ${alertText(a)}`)) { draft.value = ''; drawAlertSheet(); render(); }
  }
  async function changeAlert(id, fn, msg) {
    if (!L.alerts) await loadAlerts(true);
    const list = fn(L.alerts.slice());
    if (await saveAlerts(list, msg)) { if (!$('sheet').hidden && draft) drawAlertSheet(); render(); }
  }
  function toggleAlert(id) {
    const st = (L.feed && L.feed.state[id]) || {};
    changeAlert(id, (list) => list.map((a) => {
      if (a.id !== id) return a;
      // a fired one-time alert comes back as a new alert, so it can fire again
      if (st.done) return { ...a, id: Math.random().toString(36).slice(2, 10), paused: false };
      return { ...a, paused: !a.paused };
    }), 'Pause or resume an alert');
  }

  // alerts screen
  function alertsView() {
    loadAlerts();
    const f = L.feed || { log: [], state: {} }, list = L.alerts || [];
    const topic = store.get('ntfyTopic', '') || (() => { const t = 'mh-' + Array.from(crypto.getRandomValues(new Uint8Array(12))).map((b) => 'abcdefghijkmnpqrstuvwxyz23456789'[b % 32]).join(''); store.set('ntfyTopic', t); return t; })();
    store.set('alertsSeen', (f.log[0] || {}).time || store.get('alertsSeen', ''));
    const by = {};
    list.forEach((a) => { (by[a.symbol] = by[a.symbol] || []).push(a); });
    return `<div class="list-head"><div><button class="back" data-act="close-alerts" style="margin:0 0 10px"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg>My list</button><h1>Alerts</h1></div></div>
      <div class="card"><div class="row-between"><b>Notifications on your iPhone</b><span class="${f.notify ? 'tag-pill up' : 'tag-pill mid'}">${f.notify ? 'On' : 'Not set up'}</span></div>
        ${f.notify ? '<p class="lbl" style="font-size:13px;margin:8px 0 0">Alerts are sent to the ntfy app on your phone. They\'re checked about every 15 minutes while markets are open.</p>' : ''}
        <details ${f.notify ? '' : 'open'}><summary>${f.notify ? 'Setup steps' : 'Set up in 3 steps'}</summary><ol class="steps">
          <li>Install the free <b>ntfy</b> app from the App Store. Open it, tap <b>+</b>, and subscribe to this topic:<div class="topic"><code>${esc(topic)}</code><button class="pill-btn ghost small" data-act="copy-topic">Copy</button></div></li>
          <li>On GitHub, open your repository's <b>Settings › Secrets and variables › Actions</b>, tap <b>New repository secret</b>. Name: <code>NTFY_TOPIC</code>. Secret: the same topic. Save.</li>
          <li>Tap <b>Send test</b>. A notification should appear on your phone within a few seconds.</li></ol>
          <button class="pill-btn ghost" data-act="test-push" style="width:100%">Send test</button>
          <p class="lbl" style="margin:10px 0 0">The topic works like a password: anyone who knows it can read your alerts, so keep it private.</p></details></div>
      <div class="sec-head"><h2>Inbox</h2>${f.log.length ? `<span class="lbl">${f.log.length} recent</span>` : ''}</div>
      <div class="card" style="padding:4px 16px">${f.log.length ? f.log.slice(0, 30).map((x) => `<button class="inbox" data-eq="${esc(x.symbol)}"><div class="row-between"><b>${esc(x.title)}</b></div><div class="lbl">${esc(x.body)} · ${esc(ago(x.time))}${x.sent === false && f.notify ? ' · not delivered' : ''}</div></button>`).join('') : '<div class="muted" style="padding:12px 0">Nothing has fired yet. Fired alerts appear here even if you miss the notification.</div>'}</div>
      <div class="sec-head"><h2>Your alerts</h2><span class="lbl">${list.length} total</span></div>
      <div class="card" style="padding:4px 16px">${list.length ? Object.keys(by).map((s) => by[s].map((a) => alertRow(a)).join('')).join('') : '<div class="muted" style="padding:12px 0">No alerts yet. Tap the bell on a row in My list to add one.</div>'}</div>
      <div class="note">Alerts are checked each time the data updates: about every 15 minutes on weekdays while markets are open, and once in the evening. "Quiet outside market hours" holds an alert until the next market-hours check.</div>`;
  }
  async function testPush() {
    const topic = store.get('ntfyTopic', '');
    try {
      const r = await fetch('https://ntfy.sh/', { method: 'POST', body: JSON.stringify({ topic, title: 'Market Hub test', message: 'Notifications are working.', tags: ['dog'] }) });
      toast(r.ok ? 'Test sent. Check your phone.' : 'ntfy said ' + r.status);
    } catch (e) { toast('Couldn\'t reach ntfy. Check your connection.'); }
  }

  // ---------- ETFs tab (stage 4)
  const ETF_CATS = ['All', 'All-in-one', 'Canadian equity', 'US equity', 'International', 'Dividend', 'Sector', 'Bonds'];
  const SC = { Technology: '#7FB2FF', Financials: '#3DDC97', Industrials: '#F5B83D', Energy: '#FF8A7A', Materials: '#C4A3FF', 'Cons. disc.': '#5ED1D9', 'Comm. services': '#F59FD0', 'Health care': '#9BE15D', Staples: '#E0B36B', Utilities: '#8FA3FF', 'Real estate': '#B7C1CD', Bonds: '#5ED1D9', Cash: '#5A6574', Stocks: '#7FB2FF', Preferred: '#C4A3FF', Other: '#5A6574' };
  const GEO = [['Canada', '#3DDC97'], ['US', '#7FB2FF'], ['Intl', '#F5B83D'], ['Emerging', '#C4A3FF']];
  const SEED = [
    { id: 'core', name: 'Core growth mix', w: { 'XEQT.TO': 40, 'VFV.TO': 25, 'XIU.TO': 20, 'ZEB.TO': 10, 'ZXLK.TO': 5 } },
    { id: 'income', name: 'Income mix', w: { 'XEI.TO': 30, 'VDY.TO': 25, 'ZEB.TO': 15, 'ZAG.TO': 30 } },
    { id: 'balanced', name: 'Balanced mix', w: { 'XEQT.TO': 40, 'XIU.TO': 20, 'ZAG.TO': 40 } },
  ];
  const X = { view: 'screen', cat: 'All', sort: '1y', open: null, data: null, pfs: null, cur: null, w: null, dirty: false, savedAt: null };
  const sg1 = (v) => v == null ? 'n/a' : (v > 0 ? '+' : '') + fmt(v, 1) + '%';

  async function loadEtfs(force) {
    if (X.data && !force) return;
    try { const r = await fetch('data/etfs.json?t=' + encodeURIComponent(S.data.updatedAt), { cache: 'no-store' }); X.data = r.ok ? await r.json() : { etfs: [] }; } catch (e) { X.data = X.data || { etfs: [] }; }
    if (S.tab === 'etfs') render();
  }
  function portfolios() {
    if (!X.pfs) { X.pfs = store.get('portfolios', null) || SEED; X.cur = store.get('pfCur', X.pfs[0].id); }
    let p = X.pfs.find((x) => x.id === X.cur) || X.pfs[0];
    if (!p) { X.pfs = SEED.slice(); p = X.pfs[0]; }
    X.cur = p.id;
    if (!X.w) { X.w = { ...p.w }; X.dirty = false; }
    return p;
  }
  const persist = () => { store.set('portfolios', X.pfs); store.set('pfCur', X.cur); };
  const etfBy = () => Object.fromEntries(((X.data || {}).etfs || []).map((e) => [e.symbol, e]));
  function sectorsOf(e) {
    if (e.sectors && e.sectors.length) return e.sectors;
    const a = e.assets || {}, nm = { stock: 'Stocks', bond: 'Bonds', cash: 'Cash', preferred: 'Preferred', convertible: 'Other', other: 'Other' };
    return Object.entries(a).map(([k, v]) => [nm[k] || 'Other', v]).sort((p, q) => q[1] - p[1]);
  }

  function etfsTab() {
    loadEtfs();
    const seg = `<div class="seg" style="margin:12px 18px 0">${[['screen', 'Screen ETFs'], ['build', 'Build a portfolio']].map(([k, l]) => `<button data-xview="${k}" aria-pressed="${X.view === k}">${l}</button>`).join('')}</div>`;
    const head = `${statusRow()}<div class="list-head"><h1>ETFs</h1></div>${seg}`;
    if (!X.data) return head + '<div class="loading">Loading ETFs…</div>';
    if (!X.data.etfs.length) return head + '<div class="card">ETF data arrives with the next update. Tap Refresh to fetch it now.</div>';
    return head + (X.view === 'build' ? buildView() : screenView());
  }

  function screenView() {
    const all = X.data.etfs;
    const cats = ETF_CATS.filter((c) => c === 'All' || all.some((e) => e.category === c));
    let f = all.filter((e) => X.cat === 'All' || e.category === X.cat);
    const k = (v, d) => v == null ? d : v;
    f = f.slice().sort((a, b) => X.sort === 'mer' ? k(a.mer, 9) - k(b.mer, 9) : X.sort === 'yld' ? k(b.yield, -1) - k(a.yield, -1) : k(b.returns['1Y'], -999) - k(a.returns['1Y'], -999));
    return `<div class="chips">${cats.map((c) => `<button data-xcat="${esc(c)}" aria-pressed="${c === X.cat}">${esc(c)}</button>`).join('')}</div>
      <div class="sortbar"><span class="lbl">Sort</span><div class="seg">${[['1y', '1-year'], ['mer', 'Lowest MER'], ['yld', 'Yield']].map(([s, l]) => `<button data-xsort="${s}" aria-pressed="${s === X.sort}">${l}</button>`).join('')}</div></div>
      ${f.map((e) => etfCard(e)).join('')}
      <div class="note">Tap an ETF to see its holdings, sectors and returns. Returns include distributions; 3 and 5-year returns are yearly averages.</div>
      <div style="margin:12px 18px 0"><button class="pill-btn ghost" data-act="add-etf" style="width:100%">Add an ETF to this list</button></div>`;
  }
  function etfCard(e) {
    const open = X.open === e.symbol, r = e.returns;
    let body = '';
    if (open) {
      const hmax = Math.max(1, ...e.holdings.map((h) => h[1]));
      const secs = sectorsOf(e), tot = secs.reduce((a, s) => a + s[1], 0) || 1;
      body = `<div class="xbody"><b>Performance</b><div class="perf">${['1M', '3M', '1Y', '3Y', '5Y'].map((p) => `<div><div class="lbl">${p}</div><div class="num ${r[p] == null ? 'muted' : cls(r[p])}">${sg1(r[p])}</div></div>`).join('')}</div>
        ${e.holdings.length ? `<b style="display:block;margin-top:16px">Largest holdings</b>${e.holdings.slice().sort((a, b) => b[1] - a[1]).map(([n, w]) => `<div class="hrow"><span>${esc(n)}</span><div class="hbar"><div style="width:${(w / hmax * 100).toFixed(0)}%"></div></div><span class="num">${fmt(w, 1)}%</span></div>`).join('')}` : ''}
        ${secs.length ? `<b style="display:block;margin-top:16px">${e.sectors && e.sectors.length ? 'Sector allocation' : 'Asset mix'}</b><div class="sbar">${secs.map(([n, w]) => `<div style="flex:${w} 1 0;background:${SC[n] || '#5A6574'}"></div>`).join('')}</div>
          <div class="slegend">${secs.map(([n, w]) => `<div><span style="background:${SC[n] || '#5A6574'}"></span><span>${esc(n)}</span><span class="num muted">${Math.round(w / tot * 100)}%</span></div>`).join('')}</div>` : ''}
        <button class="pill-btn" data-addpf="${esc(e.symbol)}" style="width:100%;margin-top:16px">Add to a portfolio</button>
        <button class="pill-btn ghost" data-xdel="${esc(e.symbol)}" style="width:100%;margin-top:10px;color:#FF8A7A">Remove from list</button></div>`;
    }
    return `<div class="card etf"><button class="xhead" data-xopen="${esc(e.symbol)}" aria-expanded="${open}">
      <div class="row-between" style="align-items:flex-start"><div><b style="font-size:16px">${esc(e.display)}</b> <span class="cat">${esc(e.category)}</span><div class="lbl" style="margin-top:3px">${esc(e.name)}</div></div>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#8E99A8" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="flex:none;margin-top:3px"><path d="${open ? 'M6 15l6-6 6 6' : 'M6 9l6 6 6-6'}"/></svg></div>
      <div class="quad"><div><div class="lbl">MER</div><div class="num">${e.mer == null ? '—' : fmt(e.mer, 2) + '%'}</div></div><div><div class="lbl">1-year</div><div class="num ${cls(r['1Y'])}">${sg1(r['1Y'])}</div></div>
      <div><div class="lbl">Yield</div><div class="num">${e.yield == null ? '—' : fmt(e.yield, 1) + '%'}</div></div><div><div class="lbl">Size</div><div class="num">${e.aum ? '$' + big(e.aum) : '—'}</div></div></div></button>${body}</div>`;
  }

  // ---- portfolio builder
  function backtest(weights, by) {
    const syms = Object.keys(weights).filter((s) => weights[s] > 0 && by[s]);
    const bench = by['XIU.TO'];
    if (!syms.length) return null;
    const maps = syms.map((s) => Object.fromEntries(by[s].monthly.months.map((m, i) => [m, by[s].monthly.close[i]])));
    const bmap = bench ? Object.fromEntries(bench.monthly.months.map((m, i) => [m, bench.monthly.close[i]])) : null;
    const months = by[syms[0]].monthly.months.filter((m) => maps.every((x) => x[m] != null) && (!bmap || bmap[m] != null)).slice(-61);
    if (months.length < 13) return null;
    const T = syms.reduce((a, s) => a + weights[s], 0);
    let hold = syms.map((s) => 10000 * weights[s] / T);
    const mix = [10000], bm = [10000];
    for (let i = 1; i < months.length; i++) {
      hold = hold.map((v, j) => v * maps[j][months[i]] / maps[j][months[i - 1]]);
      const tot = hold.reduce((a, b) => a + b, 0);
      if (i % 12 === 0) hold = syms.map((s) => tot * weights[s] / T);
      mix.push(tot);
      if (bmap) bm.push(bm[bm.length - 1] * bmap[months[i]] / bmap[months[i - 1]]);
    }
    return { months, mix, bench: bmap ? bm : null };
  }

  function buildView() {
    const p = portfolios(), by = etfBy(), W = X.w, keys = Object.keys(W);
    const T = keys.reduce((a, k) => a + W[k], 0);
    const ok = T === 100;
    const rows = keys.map((k) => { const e = by[k]; const r = e ? e.returns : {}; const r5 = e ? (r['5Y'] != null ? r['5Y'] : r['3Y']) : null;
      return `<div class="brow"><div class="brow-top"><div style="flex:1;min-width:0"><b>${esc(e ? e.display : k.replace('.TO', ''))}</b>
        <div class="num lbl" style="margin-top:2px">${e ? `MER ${e.mer == null ? '—' : fmt(e.mer, 2) + '%'} · 1Y <span class="${cls(r['1Y'])}">${sg1(r['1Y'])}</span> · ${r['5Y'] != null ? '5Y' : '3Y'} <span class="${cls(r5)}">${sg1(r5)}</span>` : 'No data yet'}${W[k] === 0 ? ` · <button class="link-btn" data-xrm="${esc(k)}">Remove</button>` : ''}</div></div>
        <button class="step" data-xw="${esc(k)},-5" aria-label="Less ${esc(k)}">−</button><div class="num bw">${W[k]}%</div><button class="step" data-xw="${esc(k)},5" aria-label="More ${esc(k)}">+</button></div>
        <div class="wbar"><div style="width:${Math.min(W[k], 100)}%"></div></div></div>`; }).join('');
    const live = keys.filter((k) => by[k] && W[k] > 0), Tl = live.reduce((a, k) => a + W[k], 0) || 1;
    const bl = (fn) => { let s = 0, n = 0; live.forEach((k) => { const v = fn(by[k]); if (v != null) { s += v * W[k]; n += W[k]; } }); return n ? s / n : null; };
    const mer = bl((e) => e.mer), y = bl((e) => e.yield), r1 = bl((e) => e.returns['1Y']), r3 = bl((e) => e.returns['3Y']);
    const usesFallback = live.some((k) => by[k].returns['5Y'] == null);
    const r5 = bl((e) => e.returns['5Y'] != null ? e.returns['5Y'] : e.returns['3Y']);
    const stats = [['Blended MER', mer == null ? '—' : fmt(mer, 2) + '%'], ['Yearly fees', mer == null ? '—' : '$' + fmt(mer * 100, 0)], ['Yield', y == null ? '—' : fmt(y, 1) + '%'],
      ['1-year', sg1(r1), r1], ['3-year avg', sg1(r3), r3], ['5-year avg' + (usesFallback ? '*' : ''), sg1(r5), r5]];
    // growth
    const bt = backtest(Object.fromEntries(live.map((k) => [k, W[k]])), by);
    let growth = '<div class="muted">Not enough shared history to chart this mix yet.</div>';
    if (bt) {
      const Wd = Math.max(260, Math.min(window.innerWidth, 520) - 72), H = 150, all = bt.mix.concat(bt.bench || []);
      const lo = Math.min(...all), hi = Math.max(...all);
      const pl = (a) => a.map((v, i) => (i * Wd / (a.length - 1)).toFixed(1) + ',' + (H - 4 - (v - lo) / ((hi - lo) || 1) * (H - 10)).toFixed(1)).join(' ');
      const money0 = (v) => '$' + Math.round(v).toLocaleString('en-CA');
      const start = new Date(bt.months[0] + '-15').toLocaleDateString('en-CA', { month: 'short', year: 'numeric' });
      growth = `<div class="legend"><span><i style="background:#3DDC97"></i>Your mix ${money0(bt.mix[bt.mix.length - 1])}</span>${bt.bench ? `<span class="muted"><i style="background:#8E99A8"></i>XIU only ${money0(bt.bench[bt.bench.length - 1])}</span>` : ''}</div>
        <svg width="${Wd}" height="${H}" viewBox="0 0 ${Wd} ${H}" style="display:block;width:100%;height:auto;margin-top:10px" role="img" aria-label="Growth of 10,000 dollars since ${start}">
        <line x1="0" y1="${H / 3}" x2="${Wd}" y2="${H / 3}" stroke="#222A35" stroke-dasharray="3 4"/><line x1="0" y1="${H * 2 / 3}" x2="${Wd}" y2="${H * 2 / 3}" stroke="#222A35" stroke-dasharray="3 4"/>
        ${bt.bench ? `<polyline points="${pl(bt.bench)}" fill="none" stroke="#8E99A8" stroke-width="1.8" stroke-dasharray="5 3"/>` : ''}<polyline points="${pl(bt.mix)}" fill="none" stroke="#3DDC97" stroke-width="2.4" stroke-linejoin="round"/></svg>
        <div class="axis lbl"><span>${start}</span><span>Now</span></div>
        <div class="lbl" style="margin-top:6px">Real monthly prices with distributions reinvested, rebalanced yearly, before tax and fees beyond each ETF's MER.${bt.months.length < 61 ? ' Starts ' + start + ', the earliest month every ETF in the mix has data.' : ''}</div>`;
    }
    // sectors, holdings, geo
    const sacc = {}, hacc = {};
    live.forEach((k) => { const e = by[k], secs = sectorsOf(e), t = secs.reduce((a, s) => a + s[1], 0) || 1;
      secs.forEach(([n, w]) => { sacc[n] = (sacc[n] || 0) + w / t * W[k] / Tl * 100; });
      e.holdings.forEach(([n, w]) => { const h = hacc[n] = hacc[n] || { w: 0, via: [] }; h.w += w * W[k] / Tl; h.via.push(e.display); }); });
    const sv = Object.entries(sacc).sort((a, b) => b[1] - a[1]), smax = sv.length ? sv[0][1] : 1;
    const hv = Object.entries(hacc).sort((a, b) => b[1].w - a[1].w).slice(0, 8);
    const geo = GEO.map(([n, c], i) => [n, c, live.reduce((a, k) => a + (by[k].geo[i] || 0) * W[k] / Tl, 0)]);
    const pfName = esc(p.name);
    const note = X.savedAt ? 'saved just now' : X.dirty ? (ok ? 'unsaved changes' : 'weights must total 100% to save') : 'saved on this phone';
    return `<div class="rail pfs">${X.pfs.map((x) => `<button data-pf="${esc(x.id)}" aria-pressed="${x.id === X.cur}">${esc(x.name)}</button>`).join('')}<button class="new" data-act="pf-new">+ New</button></div>
      <div class="list-head" style="margin-top:16px"><div style="min-width:0"><h2 style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${pfName}</h2><div class="lbl" style="margin-top:2px">On $10,000 · ${note}</div></div>
      <div class="list-actions"><button class="icon-btn" data-act="pf-manage" aria-label="Rename, delete or back up portfolios"><svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg></button>
      <button class="save-btn ${X.savedAt ? 'done' : ok && X.dirty ? 'ready' : ''}" data-act="pf-save">${X.savedAt ? 'Saved' : 'Save'}</button></div></div>
      <div class="card" style="padding:6px 16px 12px">${rows || '<div class="muted" style="padding:12px 0">No ETFs yet. Add one below.</div>'}
        <div class="row-between" style="margin-top:12px;align-items:center"><button class="link-btn" data-act="pf-add" style="font-size:14px;min-height:36px">+ Add an ETF</button>
        <span class="tot ${ok ? 'ok' : ''} num">${ok ? 'Total 100%' : 'Total ' + T + '%, ' + (T < 100 ? 'add ' + (100 - T) + '%' : 'remove ' + (T - 100) + '%')}</span></div></div>
      ${live.length ? `<div class="sec-head"><h2>Blended portfolio</h2></div>
      <div class="card bstats">${stats.map(([k, v, c]) => `<div><div class="lbl">${k}</div><div class="num ${c === undefined ? '' : cls(c)}">${v}</div></div>`).join('')}</div>
      ${usesFallback ? '<div class="note">* Uses the 3-year average for ETFs with less than 5 years of history.</div>' : ''}
      <div class="sec-head"><h2>Growth of $10,000</h2><span class="lbl">${bt && bt.months.length >= 61 ? '5 years' : ''}</span></div><div class="card">${growth}</div>
      ${sv.length ? `<div class="sec-head"><h2>Sector allocation</h2></div><div class="card" style="padding:10px 16px">${sv.map(([n, w]) => `<div class="secrow"><span>${esc(n)}</span><div class="hbar"><div style="width:${(w / smax * 100).toFixed(0)}%;background:${SC[n] || '#5A6574'}"></div></div><span class="num">${Math.round(w)}%</span></div>`).join('')}</div>` : ''}
      ${hv.length ? `<div class="sec-head"><h2>Largest holdings</h2><span class="lbl">Looking through each ETF</span></div><div class="card" style="padding:6px 16px">${hv.map(([n, o]) => `<div class="lrow"><span>${esc(n)} <span class="lbl">via ${esc(o.via.join(', '))}</span></span><span class="num">${fmt(o.w, 1)}%</span></div>`).join('')}
        <div class="lbl" style="padding:8px 0 4px">From each ETF's top 10 holdings. All-in-one ETFs list the ETFs they hold.</div></div>` : ''}
      <div class="sec-head"><h2>Where it's invested</h2></div><div class="card"><div class="sbar">${geo.filter((g) => g[2] >= 0.5).map(([n, c, w]) => `<div style="flex:${w} 1 0;background:${c}"></div>`).join('')}</div>
        <div class="geo">${geo.map(([n, c, w]) => `<div><div><span style="background:${c}"></span><span class="lbl">${n}</span></div><div class="num">${Math.round(w)}%</div></div>`).join('')}</div>
        <div class="lbl" style="margin-top:8px">Approximate country split, set per ETF in config/etfs.json.</div></div>` : ''}
      <div class="note">Use − and + to change the mix in 5% steps. Portfolios are saved on this phone; use ••• to back them up.</div>`;
  }
  function switchPf(id) {
    if (X.dirty && !confirm('Discard unsaved changes to this portfolio?')) return;
    X.cur = id; X.w = null; X.savedAt = null; store.set('pfCur', id); render();
  }
  function savePf() {
    const T = Object.values(X.w).reduce((a, b) => a + b, 0);
    if (T !== 100) { toast('Weights must total 100% to save.'); return; }
    if (!X.dirty) return;
    const p = X.pfs.find((x) => x.id === X.cur); p.w = { ...X.w }; X.dirty = false; X.savedAt = Date.now(); persist(); render();
    setTimeout(() => { X.savedAt = null; if (S.tab === 'etfs') render(); }, 2500);
  }
  function pfSheet(kind) {
    const p = portfolios();
    if (kind === 'new') openSheet(`<h2>New portfolio</h2><label for="pfname">Name</label><input id="pfname" type="text" autocomplete="off" placeholder="e.g. RRSP mix">
      <div class="sheet-actions"><button class="pill-btn ghost" data-act="close">Cancel</button><button class="pill-btn" data-act="pf-create">Create</button></div>`);
    if (kind === 'manage') openSheet(`<h2>${esc(p.name)}</h2><label for="pfname">Rename</label><input id="pfname" type="text" autocomplete="off" value="${esc(p.name)}">
      <div class="sheet-actions"><button class="pill-btn ghost" data-act="pf-delete" style="color:#FF8A7A">Delete</button><button class="pill-btn" data-act="pf-rename">Rename</button></div>
      <h2 style="margin-top:22px">Back up</h2><p>Portfolios are stored on this phone only. Copy a backup and keep it in Notes; paste it here to restore.</p>
      <div class="sheet-actions"><button class="pill-btn ghost" data-act="pf-copy">Copy backup</button><button class="pill-btn ghost" data-act="pf-restore">Restore</button></div>
      <textarea id="pfjson" rows="3" placeholder="Paste a backup here, then tap Restore" aria-label="Backup text"></textarea>`);
    if (kind === 'add') { const by = etfBy(); const avail = Object.values(by).filter((e) => !(e.symbol in X.w));
      openSheet(`<h2>Add an ETF</h2>${avail.length ? `<div class="alist">${avail.map((e) => `<button class="arow wide" data-xadd="${esc(e.symbol)}"><div style="text-align:left"><b>${esc(e.display)}</b> <span class="lbl">${esc(e.category)}</span><div class="lbl">${esc(e.name)}</div></div><span class="num lbl">MER ${e.mer == null ? '—' : fmt(e.mer, 2) + '%'}</span></button>`).join('')}</div>` : '<p>Every ETF on the list is already in this mix.</p>'}
      <p>Not listed? Use "Add an ETF to this list" under Screen ETFs.</p><div class="sheet-actions"><button class="pill-btn ghost" data-act="close">Close</button></div>`); }
  }
  function etfAddSheet() {
    openSheet(`<h2>Add an ETF to the list</h2><p>It's saved to GitHub, and its data arrives with the next update, in about 2 minutes. Canadian ETFs end in .TO.</p>
      <label for="esym">Symbol</label><input id="esym" type="text" autocapitalize="characters" autocomplete="off" placeholder="e.g. XGRO.TO">
      <label for="ecat">Category</label><select id="ecat">${ETF_CATS.slice(1).map((c) => `<option>${c}</option>`).join('')}</select>
      <div class="sheet-actions"><button class="pill-btn ghost" data-act="close">Cancel</button><button class="pill-btn" data-act="etf-save">Add</button></div>`);
  }
  async function saveEtfToList() {
    const sym = ($('esym').value || '').trim().toUpperCase(), cat = $('ecat').value;
    if (!/^[A-Z0-9.-]{1,12}$/.test(sym)) { toast('Enter a symbol, like XGRO.TO.'); return; }
    const geo = { 'Canadian equity': [100, 0, 0, 0], 'US equity': [0, 100, 0, 0], International: [0, 0, 85, 15], Dividend: [100, 0, 0, 0], Bonds: [100, 0, 0, 0], Sector: [100, 0, 0, 0], 'All-in-one': [25, 45, 24, 6] }[cat] || [0, 0, 0, 0];
    try {
      const f = await gh('/contents/config/etfs.json'); const cfg = JSON.parse(unb64(f.content));
      if (cfg.etfs.some((e) => e.symbol === sym)) { toast(sym + ' is already on the list.'); return; }
      cfg.etfs.push({ symbol: sym, category: cat, geo });
      await gh('/contents/config/etfs.json', { method: 'PUT', body: JSON.stringify({ message: 'Add ' + sym + ' to the ETF list from the app', content: b64(JSON.stringify(cfg, null, 2) + '\n'), sha: f.sha }) });
      closeSheet(); toast('Added. ' + sym + ' appears after the next update.');
      S.refreshing = true; render(); await waitForNewData(S.data.updatedAt); S.refreshing = false; loadEtfs(true);
    } catch (e) { if (e.message === 'not-connected') openSettings('Connect GitHub to add ETFs.'); else toast('Couldn\'t add: ' + e.message); }
  }
  async function removeEtfFromList(sym) {
    const disp = sym.replace('.TO', '');
    const inPf = (X.pfs || store.get('portfolios', null) || SEED).filter((p) => p.w && sym in p.w).map((p) => p.name);
    if (!confirm(`Remove ${disp} from the ETF list?${inPf.length ? `\n\nIt stays in ${inPf.join(', ')} until you remove it there.` : ''}`)) return;
    try {
      const f = await gh('/contents/config/etfs.json'); const cfg = JSON.parse(unb64(f.content));
      const left = cfg.etfs.filter((e) => e.symbol !== sym);
      if (left.length !== cfg.etfs.length) {
        cfg.etfs = left;
        await gh('/contents/config/etfs.json', { method: 'PUT', body: JSON.stringify({ message: 'Remove ' + sym + ' from the ETF list from the app', content: b64(JSON.stringify(cfg, null, 2) + '\n'), sha: f.sha }) });
      }
      X.data.etfs = X.data.etfs.filter((e) => e.symbol !== sym); X.open = null; render();
      toast(disp + ' removed.');
    } catch (e) { if (e.message === 'not-connected') openSettings('Connect GitHub to remove ETFs.'); else toast('Couldn\'t remove: ' + e.message); }
  }
  function etfAction(act) {
    const p = portfolios();
    switch (act) {
      case 'pf-new': pfSheet('new'); return true;
      case 'pf-manage': pfSheet('manage'); return true;
      case 'pf-add': pfSheet('add'); return true;
      case 'pf-save': savePf(); return true;
      case 'add-etf': etfAddSheet(); return true;
      case 'etf-save': saveEtfToList(); return true;
      case 'pf-create': { const name = ($('pfname').value || '').trim() || 'New portfolio'; const id = 'p' + Date.now().toString(36); X.pfs.push({ id, name, w: {} }); persist(); closeSheet(); X.cur = id; X.w = null; X.savedAt = null; render(); pfSheet('add'); return true; }
      case 'pf-rename': { const name = ($('pfname').value || '').trim(); if (name) { p.name = name; persist(); } closeSheet(); render(); return true; }
      case 'pf-delete': { if (!confirm('Delete "' + p.name + '"?')) return true; X.pfs = X.pfs.filter((x) => x.id !== p.id); if (!X.pfs.length) X.pfs = SEED.slice(0, 1); X.cur = X.pfs[0].id; X.w = null; persist(); closeSheet(); render(); return true; }
      case 'pf-copy': navigator.clipboard.writeText(JSON.stringify({ marketHubPortfolios: X.pfs })).then(() => toast('Backup copied. Paste it into Notes.'), () => { $('pfjson').value = JSON.stringify({ marketHubPortfolios: X.pfs }); toast('Select the text below and copy it.'); }); return true;
      case 'pf-restore': { try { const d = JSON.parse($('pfjson').value); if (!Array.isArray(d.marketHubPortfolios)) throw 0; X.pfs = d.marketHubPortfolios; X.cur = X.pfs[0].id; X.w = null; persist(); closeSheet(); render(); toast('Portfolios restored.'); } catch (e) { toast('That doesn\'t look like a Market Hub backup.'); } return true; }
    }
    return false;
  }
  function etfClick(t) {
    const d = t.dataset;
    if (d.xview) { X.view = d.xview; render(); return true; }
    if (d.xcat) { X.cat = d.xcat; render(); return true; }
    if (d.xsort) { X.sort = d.xsort; render(); return true; }
    if (d.xopen) { X.open = X.open === d.xopen ? null : d.xopen; render(); return true; }
    if (d.pf) { if (d.pf !== X.cur) switchPf(d.pf); return true; }
    if (d.xw) { const [k, s] = d.xw.split(','); X.w[k] = Math.max(0, Math.min(100, X.w[k] + Number(s))); X.dirty = true; X.savedAt = null; render(); return true; }
    if (d.xrm) { delete X.w[d.xrm]; X.dirty = true; render(); return true; }
    if (d.xadd) { portfolios(); X.w[d.xadd] = 5; X.dirty = true; closeSheet(); render(); return true; }
    if (d.xdel) { removeEtfFromList(d.xdel); return true; }
    if (d.addpf) { portfolios(); if (!(d.addpf in X.w)) { X.w[d.addpf] = 5; X.dirty = true; } X.view = 'build'; render(); $('main').scrollTop = 0; toast('Added at 5%. Adjust the weights to total 100%, then Save.'); return true; }
    return false;
  }

  // ---------- Rotation tab (stage 5)
  const AMB = '#F5B83D';
  const R = { data: null, list: null, cur: null, view: 'all' };
  const dayName = (iso) => new Date(iso + 'T12:00:00').toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric' });
  const shortDay = (iso) => new Date(iso + 'T12:00:00').toLocaleDateString('en-CA', { month: 'short', day: 'numeric' });
  const todayIso = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  const dollars = (v) => '$' + fmt(v, 2);

  async function loadRotation(force) {
    if (R.data && !force) return;
    try { const r = await fetch('data/rotation.json?t=' + encodeURIComponent(S.data.updatedAt), { cache: 'no-store' }); R.data = r.ok ? await r.json() : { sectors: [], dates: [] }; } catch (e) { R.data = R.data || { sectors: [], dates: [] }; }
    if (S.tab === 'rotation') render();
  }
  const rname = (sym) => { const s = (R.data.sectors || []).find((x) => x.symbol === sym); return s ? s.name : sym; };
  const rdisp = (sym) => sym.replace('.TO', '');
  const px = (sym, i) => { const c = R.data.close[sym]; return c && i >= 0 ? c[i] : null; };
  function idxOn(iso) { const d = R.data.dates; let i = d.length - 1; while (i >= 0 && d[i] > iso) i--; return i; }
  function ranksAt(i) {
    if (i < 126) return null;
    const out = R.data.sectors.map((s) => {
      const c = px(s.symbol, i), r = (n) => { const b = px(s.symbol, i - n); return c && b ? (c / b - 1) * 100 : null; };
      const m1 = r(21), m3 = r(63), m6 = r(126);
      return { sym: s.symbol, name: s.name, m1, m3, m6, score: m1 == null || m3 == null || m6 == null ? null : (m1 + m3 + m6) / 3 };
    }).filter((x) => x.score != null).sort((a, b) => b.score - a.score);
    out.forEach((x, k) => { x.rank = k + 1; });
    return out;
  }
  function startRotation(name, amount, n, startIso, picks) {
    const i0 = idxOn(startIso), rk = ranksAt(i0);
    const syms = picks && picks.length ? picks : (rk || []).slice(0, n).map((x) => x.sym);
    if (!syms.length) return null;
    const each = amount / syms.length, date = R.data.dates[i0], holdings = {};
    syms.forEach((s) => { holdings[s] = { shares: each / px(s, i0), cost: each, since: date }; });
    const list = syms.map(rdisp), names = list.length > 1 ? list.slice(0, -1).join(', ') + ' and ' + list[list.length - 1] : list[0];
    return { id: 'r' + Date.now().toString(36), name, amount, n: syms.length, buffer: syms.length + 1, start: date, holdings,
      log: [{ d: date, t: `Started with ${names} at ${dollars(each)} each.` }] };
  }
  function rotations() {
    if (!R.list) { R.list = store.get('rotations', null); R.cur = store.get('rotCur', null); }
    if (!R.list || !R.list.length) {
      const d = new Date(), first = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
      let start = R.data.dates.find((x) => x >= first) || R.data.dates[R.data.dates.length - 1];
      if (start === R.data.dates[R.data.dates.length - 1]) start = R.data.dates[Math.max(0, R.data.dates.length - 6)];
      const seed = startRotation('$1,000 experiment', 1000, 4, start);
      R.list = seed ? [seed] : []; if (seed) R.cur = seed.id; rsave();
    }
    return R.list.find((x) => x.id === R.cur) || R.list[0];
  }
  const rsave = () => { store.set('rotations', R.list); store.set('rotCur', R.cur); };
  function nextReview(p) {
    const today = todayIso(), done = p.log.some((l) => l.d === today && l.review);
    const d = new Date(); if (done) d.setDate(d.getDate() + 1);
    while (d.getDay() !== 2 && d.getDay() !== 4) d.setDate(d.getDate() + 1);
    const iso = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    return { iso, today: iso === today };
  }
  function swapsDue(p, rk) {
    const by = Object.fromEntries(rk.map((r) => [r.sym, r]));
    const held = Object.keys(p.holdings);
    const outs = held.filter((s) => !by[s] || by[s].rank > p.buffer).sort((a, b) => (by[b] ? by[b].rank : 99) - (by[a] ? by[a].rank : 99));
    const ins = rk.filter((r) => r.rank <= p.n && !held.includes(r.sym));
    return outs.slice(0, ins.length).map((o, k) => ({ out: o, inn: ins[k].sym, outRank: by[o] ? by[o].rank : null, inRank: ins[k].rank }));
  }

  function rotationTab() {
    loadRotation();
    const head = `${statusRow()}<div class="list-head"><div><h1>Sector rotation</h1></div></div>`;
    if (!R.data) return head + '<div class="loading">Loading sectors…</div>';
    if (!R.data.dates || !R.data.dates.length) return head + '<div class="card">Sector data arrives with the next update. Tap Refresh to fetch it now.</div>';
    const L = R.data.dates.length - 1, rk = ranksAt(L);
    if (!rk) return head + '<div class="card">Not enough history to rank the sectors yet.</div>';
    const p = rotations();
    const by = Object.fromEntries(rk.map((r) => [r.sym, r]));
    const rail = `<div class="rail pfs" style="margin-top:14px">${R.list.map((x) => `<button data-rot="${esc(x.id)}" aria-pressed="${p && x.id === p.id}">${esc(x.name)}</button>`).join('')}<button class="new" data-act="rot-new">+ New rotation</button></div>`;
    if (!p) return head + rail + '<div class="card">Start a rotation to track it here.</div>';
    const rules = `<div class="lbl" style="margin:6px 18px 0;font-size:13px;line-height:1.45">Hold the top ${p.n} BMO sector ETFs equally. Keep a holding while it stays in the top ${p.buffer}. Review Tuesdays and Thursdays.</div>`;

    // next review card
    const due = swapsDue(p, rk), nr = nextReview(p);
    const when = nr.today ? 'Today' : dayName(nr.iso);
    let review;
    if (due.length) {
      review = `<div class="card rev due"><div class="row-between"><b>Next review</b><span class="num lbl" style="font-size:13px;font-weight:600;color:#B7C1CD">${when}</span></div>
        <div style="margin-top:8px;line-height:1.45">By your rules, ${due.length === 1 ? '1 swap is' : due.length + ' swaps are'} due: ${due.length === 1 ? 'a holding has' : 'holdings have'} dropped out of the top ${p.buffer}.</div>
        ${due.map((s) => `<div class="swap"><div class="sell"><div class="lbl">Sell</div><b>${rdisp(s.out)} ${esc(rname(s.out))}</b><div class="lbl">${s.outRank ? 'Now #' + s.outRank + ', below the top ' + p.buffer : 'No longer ranked'}</div></div>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#8E99A8" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>
          <div class="buy"><div class="lbl">Buy</div><b>${rdisp(s.inn)} ${esc(rname(s.inn))}</b><div class="lbl">Now #${s.inRank}, in the top ${p.n}</div></div></div>`).join('')}
        <div class="sheet-actions" style="margin-top:12px"><button class="pill-btn" data-act="rot-swap">Log ${due.length === 1 ? 'this swap' : 'these swaps'}</button><button class="pill-btn ghost" data-act="rot-wait" style="flex:none">Wait until ${dayName(nr.today ? nextReview({ log: [{ d: todayIso(), review: true }] }).iso : nr.iso).split(',')[0]}</button></div>
        <div class="lbl" style="margin-top:8px">Logging uses the latest closing prices (${dayName(R.data.dates[L])}). Place the real trades yourself.</div></div>`;
    } else {
      const reviewedToday = p.log.some((l) => l.d === todayIso() && l.review);
      review = `<div class="card rev"><div class="row-between"><b>Next review</b><span class="num lbl" style="font-size:13px;font-weight:600;color:#B7C1CD">${when}</span></div>
        <div style="margin-top:8px;line-height:1.45">All ${p.n} holdings are in the top ${p.buffer}. Nothing to do.</div>
        ${nr.today && !reviewedToday ? '<button class="pill-btn ghost" data-act="rot-ok" style="width:100%;margin-top:12px">Log today\'s review: no change</button>' : ''}</div>`;
    }

    // portfolio
    const i0 = idxOn(p.start), held = Object.keys(p.holdings);
    const vals = held.map((s) => { const h = p.holdings[s], c = px(s, L); return { s, h, v: c ? h.shares * c : h.cost }; });
    const total = vals.reduce((a, x) => a + x.v, 0);
    const eqw = R.data.sectors.map((s) => { const a = px(s.symbol, i0), b = px(s.symbol, L); return a && b ? b / a - 1 : null; }).filter((x) => x != null);
    const ew = eqw.length ? eqw.reduce((a, b) => a + b, 0) / eqw.length * 100 : null;
    const gain = (total / p.amount - 1) * 100;
    const pf = `<div class="sec-head"><h2>Your rotation portfolio</h2><span class="lbl">Started ${shortDay(p.start)} with ${'$' + fmt(p.amount, 0)}</span></div>
      <div class="card"><div class="row-between" style="align-items:flex-end"><div><div class="num" style="font-size:28px;font-weight:700">${dollars(total)}</div><div class="num ${cls(gain)}" style="font-size:14px;font-weight:600">${pct(gain)} since start</div></div>
        <div style="text-align:right"><div class="lbl">All 11 sectors, equal weight</div><div class="num ${cls(ew)}" style="font-size:14px;font-weight:600">${pct(ew)}</div></div></div>
        <div style="margin-top:12px">${vals.sort((a, b) => (by[a.s] ? by[a.s].rank : 99) - (by[b.s] ? by[b.s].rank : 99)).map(({ s, h, v }) => { const g = (v / h.cost - 1) * 100; return `<button class="hold" data-eq="${esc(s)}"><div style="min-width:0;text-align:left"><b>${rdisp(s)}</b> <span class="lbl">${esc(rname(s))}</span><div class="lbl">Rank now #${by[s] ? by[s].rank : '—'} · since ${shortDay(h.since)}</div></div>
          <span class="num lbl" style="text-align:right;color:#B7C1CD">${Math.round(v / total * 100)}%</span><div style="text-align:right"><div class="num" style="font-weight:600;font-size:14px">${dollars(v)}</div><div class="num ${cls(g)}" style="font-size:12px;font-weight:600">${pct(g)}</div></div></button>`; }).join('')}</div></div>`;

    // rotation graph
    const rr = R.data.rrg || {}, show = R.data.sectors.map((s) => s.symbol).filter((s) => rr[s] && (R.view === 'all' || held.includes(s)));
    let graph = '<div class="muted">Not enough weekly history for the graph yet.</div>';
    if (show.length) {
      const pts = show.flatMap((s) => rr[s]);
      const sx = Math.max(1.5, ...pts.map((q) => Math.abs(q[0] - 100))) * 1.15, sy = Math.max(1.5, ...pts.map((q) => Math.abs(q[1] - 100))) * 1.15;
      const Wg = 340, Hg = 320, gx = (v) => Wg / 2 + (v - 100) / sx * (Wg / 2 - 8), gy = (v) => Hg / 2 - (v - 100) / sy * (Hg / 2 - 8);
      const qc = (q) => q[0] >= 100 ? (q[1] >= 100 ? UP : AMB) : (q[1] >= 100 ? '#7FB2FF' : DN);
      const dots = show.map((s) => { const t = rr[s], e = t[t.length - 1], hd = held.includes(s), x = gx(e[0]), y = gy(e[1]), right = x < Wg - 40;
        return { s, t, e, hd, x, y, right, ly: y + 4 }; });
      // place each one-letter label beside its dot where it hits no other dot or label
      const boxes = [], hit = (bx) => boxes.some((o) => bx.x1 < o.x2 && bx.x2 > o.x1 && bx.y1 < o.y2 && bx.y2 > o.y1)
        || dots.some((o) => o !== bx.d && o.x + 5 > bx.x1 && o.x - 5 < bx.x2 && o.y + 5 > bx.y1 && o.y - 5 < bx.y2);
      dots.slice().sort((a, b) => b.hd - a.hd).forEach((d) => {
        const r = d.hd ? 7 : 4.5, w = 9, cands = [[d.x + r + 3, d.y + 4, 'start'], [d.x - r - 3, d.y + 4, 'end'], [d.x, d.y - r - 3, 'middle'], [d.x, d.y + r + 11, 'middle'],
          [d.x + r + 2, d.y - r - 1, 'start'], [d.x - r - 2, d.y - r - 1, 'end'], [d.x + r + 2, d.y + r + 9, 'start'], [d.x - r - 2, d.y + r + 9, 'end']];
        const box = ([lx, ly, an]) => { const x1 = an === 'start' ? lx : an === 'end' ? lx - w : lx - w / 2; return { x1, x2: x1 + w, y1: ly - 10, y2: ly + 1, d }; };
        const pick = cands.find((c) => !hit(box(c)) && c[0] > 2 && c[0] < Wg - 2 && c[1] > 24 && c[1] < Hg - 22) || cands[0];
        [d.lx, d.ly, d.an] = pick; boxes.push(box(pick));
      });
      graph = `<div class="seg">${[['all', 'All 11 sectors'], ['held', 'My holdings']].map(([k, l]) => `<button data-rview="${k}" aria-pressed="${R.view === k}">${l}</button>`).join('')}</div>
        <svg viewBox="0 0 ${Wg} ${Hg}" style="display:block;width:100%;height:auto;margin-top:10px" role="img" aria-label="Relative rotation graph of the sector ETFs against the S&amp;P 500">
        <rect x="${Wg / 2}" y="0" width="${Wg / 2}" height="${Hg / 2}" fill="${UP}" fill-opacity="0.07"/><rect x="${Wg / 2}" y="${Hg / 2}" width="${Wg / 2}" height="${Hg / 2}" fill="${AMB}" fill-opacity="0.07"/>
        <rect x="0" y="${Hg / 2}" width="${Wg / 2}" height="${Hg / 2}" fill="${DN}" fill-opacity="0.07"/><rect x="0" y="0" width="${Wg / 2}" height="${Hg / 2}" fill="#7FB2FF" fill-opacity="0.07"/>
        <line x1="${Wg / 2}" y1="0" x2="${Wg / 2}" y2="${Hg}" stroke="#3A4556"/><line x1="0" y1="${Hg / 2}" x2="${Wg}" y2="${Hg / 2}" stroke="#3A4556"/>
        <text x="8" y="18" fill="#7FB2FF" font-size="12" font-weight="700">Improving</text><text x="${Wg - 8}" y="18" fill="${UP}" font-size="12" font-weight="700" text-anchor="end">Leading</text>
        <text x="${Wg - 8}" y="${Hg - 10}" fill="${AMB}" font-size="12" font-weight="700" text-anchor="end">Weakening</text><text x="8" y="${Hg - 10}" fill="${DN}" font-size="12" font-weight="700">Lagging</text>
        ${dots.map((d) => `<polyline points="${d.t.map((q) => gx(q[0]).toFixed(1) + ',' + gy(q[1]).toFixed(1)).join(' ')}" fill="none" stroke="${qc(d.e)}" stroke-width="${d.hd ? 2.4 : 1.4}" stroke-opacity="${d.hd ? 0.9 : 0.5}" stroke-linejoin="round" stroke-linecap="round"/>`).join('')}
        ${dots.map((d) => `<circle cx="${d.x.toFixed(1)}" cy="${d.y.toFixed(1)}" r="${d.hd ? 7 : 4.5}" fill="${qc(d.e)}" stroke="#141922" stroke-width="2"/>`).join('')}
        ${dots.map((d) => `<text x="${d.lx.toFixed(1)}" y="${d.ly.toFixed(1)}" fill="${d.hd ? '#FFFFFF' : '#B7C1CD'}" stroke="#141922" stroke-width="3" paint-order="stroke" font-size="11" font-weight="700" text-anchor="${d.an}">${rdisp(d.s).replace('ZXL', '')}</text>`).join('')}</svg>
        <div class="lbl" style="line-height:1.45;margin-top:8px">Right of centre: stronger than the S&amp;P 500. Above centre: that strength is building. Sectors tend to move clockwise, Improving to Leading to Weakening to Lagging. Big dots are your holdings. Labels drop the ZXL prefix (K = ZXLK).</div>`;
    }

    // rankings
    const prevLog = p.log.filter((l) => l.review && l.d < todayIso()).map((l) => l.d).sort().pop();
    const cmpI = prevLog ? idxOn(prevLog) : L - 5, prk = ranksAt(cmpI), pby = prk ? Object.fromEntries(prk.map((r) => [r.sym, r.rank])) : {};
    const cmpLbl = prevLog ? `since your last review (${dayName(prevLog)})` : `since ${dayName(R.data.dates[Math.max(0, cmpI)])}`;
    const tag = (txt, c, bg) => `<span class="rtag" style="color:${c};background:${bg}">${txt}</span>`;
    const ranks = rk.map((r) => { const hd = held.includes(r.sym), mv = pby[r.sym] ? pby[r.sym] - r.rank : 0;
      const t = hd && r.rank > p.buffer ? tag('Sell', DN, '#3D1E1E') : hd ? tag('Held', '#CFE1FF', '#1D3150') : due.some((d) => d.inn === r.sym) ? tag('Buy', UP, '#133B2D') : r.rank === p.buffer ? tag('Buffer', AMB, '#3A2E12') : '';
      const c = (v) => `<span class="num ${cls(v)}" style="text-align:right">${v == null ? '—' : (v > 0 ? '+' : '') + fmt(v, 1) + '%'}</span>`;
      return `<button class="rrow${r.rank <= p.n ? ' top' : ''}" data-eq="${esc(r.sym)}"><div><div class="num" style="font-weight:700;font-size:14px">${r.rank}</div><div class="num" style="font-size:10px;font-weight:700;color:${mv > 0 ? UP : DN}">${mv > 0 ? '▲' + mv : mv < 0 ? '▼' + (-mv) : ''}</div></div>
        <div style="min-width:0;text-align:left"><b style="font-size:13px">${rdisp(r.sym)}</b><div style="display:flex;gap:5px;align-items:center;margin-top:2px"><span class="muted" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(r.name)}</span>${t}</div></div>
        ${c(r.m1)}${c(r.m3)}${c(r.m6)}<span class="num" style="text-align:right;font-weight:700;font-size:13px">${fmt(r.score, 1)}</span></button>`; }).join('');

    const log = p.log.slice().reverse().map((l) => `<div class="logrow"><span class="num muted">${dayName(l.d)}</span><span>${esc(l.t)}</span></div>`).join('');
    return head + rules + rail + review + pf
      + `<div class="sec-head"><h2>Rotation graph</h2><span class="lbl">vs S&amp;P 500 · last 5 weeks</span></div><div class="card" style="padding:12px">${graph}</div>`
      + `<div class="sec-head"><h2>Sector rankings</h2><span class="lbl">Score = average of 1M, 3M, 6M</span></div>
        <div class="card" style="padding:8px 12px"><div class="rrow hd"><span>#</span><span>ETF</span><span>1M</span><span>3M</span><span>6M</span><span>Score</span></div>${ranks}
        <div class="lbl" style="padding:10px 0 4px;line-height:1.45">Arrows show the change in rank ${cmpLbl}. Returns include distributions, as of ${dayName(R.data.dates[L])}. Tap a row to open it in Equity.</div></div>`
      + `<div class="sec-head"><h2>Review log</h2><button class="link-btn" data-act="rot-manage">Manage</button></div><div class="card" style="padding:4px 16px">${log}</div>`
      + `<div class="note">Your personal experiment, not for clients. Rotations are saved on this phone; use Manage to back them up.</div>`;
  }

  function rotSheet(kind) {
    const p = rotations(), d = R.data.dates, minI = Math.min(126, d.length - 1);
    if (kind === 'new') openSheet(`<h2>New rotation</h2><p>Paper-trade a set of rules. It buys equal amounts at the closing prices of the start date.</p>
      <label for="rname">Name</label><input id="rname" type="text" autocomplete="off" placeholder="e.g. Paper: top 3">
      <label for="ramt">Starting amount ($)</label><input id="ramt" type="text" inputmode="decimal" value="1000">
      <label for="rn">How many to hold</label><select id="rn">${[3, 4, 5].map((n) => `<option value="${n}" ${n === 4 ? 'selected' : ''}>Top ${n}, keep while in the top ${n + 1}</option>`).join('')}</select>
      <label for="rdate">Start date</label><input id="rdate" type="date" min="${d[minI]}" max="${d[d.length - 1]}" value="${d[d.length - 1]}">
      <label>What you hold (optional)</label><p style="margin-top:0">Leave all unticked to start with the top-ranked ETFs on the start date.</p>
      <div class="picks">${R.data.sectors.map((s) => `<label class="pick"><input type="checkbox" value="${esc(s.symbol)}"><span><b>${rdisp(s.symbol)}</b> ${esc(s.name)}</span></label>`).join('')}</div>
      <div class="sheet-actions"><button class="pill-btn ghost" data-act="close">Cancel</button><button class="pill-btn" data-act="rot-create">Start</button></div>`);
    if (kind === 'manage') openSheet(`<h2>${esc(p.name)}</h2><label for="rname">Rename</label><input id="rname" type="text" autocomplete="off" value="${esc(p.name)}">
      <div class="sheet-actions"><button class="pill-btn ghost" data-act="rot-delete" style="color:#FF8A7A">Delete</button><button class="pill-btn" data-act="rot-rename">Rename</button></div>
      <p>To change the start date or holdings, start a new rotation and delete this one.</p>
      <h2 style="margin-top:22px">Back up</h2><p>Rotations and their logs are stored on this phone only. Copy a backup and keep it in Notes; paste it here to restore.</p>
      <div class="sheet-actions"><button class="pill-btn ghost" data-act="rot-copy">Copy backup</button><button class="pill-btn ghost" data-act="rot-restore">Restore</button></div>
      <textarea id="rjson" rows="3" placeholder="Paste a backup here, then tap Restore" aria-label="Backup text"></textarea>
      <div class="sheet-actions"><button class="pill-btn ghost" data-act="close">Done</button></div>`);
  }
  function rotLog(p, entry) { p.log.push({ d: todayIso(), review: true, ...entry }); rsave(); render(); }
  function rotAction(act) {
    if (!act.startsWith('rot-')) return false;
    const p = rotations(), L = R.data.dates.length - 1;
    switch (act) {
      case 'rot-new': rotSheet('new'); break;
      case 'rot-manage': rotSheet('manage'); break;
      case 'rot-ok': rotLog(p, { t: `No change. All holdings in the top ${p.buffer}.` }); toast('Review logged.'); break;
      case 'rot-wait': { const due = swapsDue(p, ranksAt(L)); rotLog(p, { t: 'Swap due (' + due.map((s) => rdisp(s.out) + ' for ' + rdisp(s.inn)).join(', ') + '), waiting until the next review.' }); break; }
      case 'rot-swap': {
        const rk = ranksAt(L), due = swapsDue(p, rk), parts = [];
        due.forEach((s) => { const h = p.holdings[s.out], cash = h.shares * px(s.out, L); delete p.holdings[s.out];
          p.holdings[s.inn] = { shares: cash / px(s.inn, L), cost: cash, since: R.data.dates[L] };
          parts.push(`Swapped ${rdisp(s.out)} for ${rdisp(s.inn)}. ${rname(s.out)} ${s.outRank ? 'fell to #' + s.outRank : 'dropped out'}, ${rname(s.inn)} rose to #${s.inRank}.`); });
        rotLog(p, { t: parts.join(' ') }); toast('Swap logged.'); break;
      }
      case 'rot-create': {
        const amt = parseFloat(($('ramt').value || '').replace(/[$,\s]/g, '')), n = +$('rn').value, date = $('rdate').value || R.data.dates[L];
        const picks = [...document.querySelectorAll('.picks input:checked')].map((x) => x.value);
        if (!(amt > 0)) { toast('Enter a starting amount.'); break; }
        if (!picks.length && !ranksAt(idxOn(date))) { toast('Pick a later start date; rankings need 6 months of history.'); break; }
        const r = startRotation(($('rname').value || '').trim() || 'Rotation ' + (R.list.length + 1), amt, n, date, picks);
        if (!r) { toast('Couldn\'t start on that date.'); break; }
        if (picks.length) { r.n = picks.length; r.buffer = picks.length + 1; }
        R.list.push(r); R.cur = r.id; rsave(); closeSheet(); render(); $('main').scrollTop = 0; break;
      }
      case 'rot-rename': { const name = ($('rname').value || '').trim(); if (name) { p.name = name; rsave(); } closeSheet(); render(); break; }
      case 'rot-delete': if (confirm('Delete "' + p.name + '" and its log?')) { R.list = R.list.filter((x) => x.id !== p.id); R.cur = R.list.length ? R.list[0].id : null; rsave(); closeSheet(); render(); } break;
      case 'rot-copy': { const txt = JSON.stringify({ marketHubRotations: R.list }); navigator.clipboard.writeText(txt).then(() => toast('Backup copied. Paste it into Notes.'), () => { $('rjson').value = txt; toast('Select the text below and copy it.'); }); break; }
      case 'rot-restore': try { const v = JSON.parse($('rjson').value); if (!Array.isArray(v.marketHubRotations)) throw 0; R.list = v.marketHubRotations; R.cur = R.list.length ? R.list[0].id : null; rsave(); closeSheet(); render(); toast('Rotations restored.'); } catch (e) { toast('That doesn\'t look like a Market Hub backup.'); } break;
    }
    return true;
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
      <div class="sheet-actions"><button class="pill-btn ghost" data-act="close">Cancel</button><button class="pill-btn" data-act="save-settings">Save</button></div>
      <p class="lbl" style="margin-top:18px">Screen check: ${screenInfo()}</p>`);
  }
  function screenInfo() {
    const probe = document.createElement('div'); probe.style.cssText = 'position:fixed;top:0;height:100dvh;padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom);visibility:hidden';
    document.body.appendChild(probe); const cs = getComputedStyle(probe), dvh = probe.getBoundingClientRect().height - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    const out = `app ${Math.round($('app').getBoundingClientRect().height)}, window ${innerHeight}, dvh ${Math.round(dvh)}, screen ${screen.width}×${screen.height}, safe ${cs.paddingTop}/${cs.paddingBottom}, home screen ${navigator.standalone ? 'yes' : 'no'}, v${VERSION}`;
    probe.remove(); return out;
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
    if (S.tab === 'etfs' && etfClick(t)) return;
    if (t.dataset.rot) { R.cur = t.dataset.rot; rsave(); render(); return; }
    if (t.dataset.rview) { R.view = t.dataset.rview; render(); return; }
    if (t.dataset.group) { L.group = t.dataset.group; render(); return; }
    if (t.dataset.sort) { L.sort = t.dataset.sort; render(); return; }
    if (t.dataset.bell) { openAlertSheet(t.dataset.bell); return; }
    if (t.dataset.mode) { readDraft(); draft.mode = t.dataset.mode; drawAlertSheet(); return; }
    if (t.dataset.apause) { toggleAlert(t.dataset.apause); return; }
    if (t.dataset.adel) { const id = t.dataset.adel; changeAlert(id, (list) => list.filter((a) => a.id !== id), 'Delete an alert'); return; }
    if (t.dataset.add) { const s = t.dataset.add; if (!S.data.watchlist.includes(s)) saveList(S.data.watchlist.concat([s])); return; }
    if (t.dataset.rm != null) { editList.splice(+t.dataset.rm, 1); drawEdit(); return; }
    if (t.dataset.mv) { const [i, d] = t.dataset.mv.split(',').map(Number); const j = i + d; if (j >= 0 && j < editList.length) { [editList[i], editList[j]] = [editList[j], editList[i]]; drawEdit(); } return; }
    if (t.id === 'search-btn') { S.view = 'search'; S.query = ''; render(); return; }
    if (t.dataset.act && etfAction(t.dataset.act)) return;
    if (t.dataset.act && rotAction(t.dataset.act)) return;
    switch (t.dataset.act) {
      case 'refresh': refresh(); break;
      case 'settings': openSettings(); break;
      case 'save-settings': saveSettings(); break;
      case 'close': closeSheet(); break;
      case 'edit': openEdit(); break;
      case 'save-list': { const extra = ($('addsym').value || '').trim().toUpperCase(); if (extra && !editList.includes(extra)) editList.push(extra); saveList(editList); break; }
      case 'cancel-search': S.view = 'home'; render(); break;
      case 'alerts': S.view = 'alerts'; render(); $('main').scrollTop = 0; break;
      case 'close-alerts': S.view = 'home'; render(); break;
      case 'add': S.view = 'search'; S.query = ''; render(); break;
      case 'add-alert': addAlert(); break;
      case 'test-push': testPush(); break;
      case 'copy-topic': navigator.clipboard.writeText(store.get('ntfyTopic', '')).then(() => toast('Topic copied.'), () => toast('Couldn\'t copy. Press and hold the topic to copy it.')); break;
      case 'star': { const sym = S.eq; if (!sym) break; const inList = S.data.watchlist.includes(sym); saveList(inList ? S.data.watchlist.filter((x) => x !== sym) : S.data.watchlist.concat([sym])); break; }
    }
  });
  $('sheet-backdrop').addEventListener('click', closeSheet);
  window.addEventListener('hashchange', () => { const m = location.hash.match(/^#eq=(.+)$/); if (m && S.data) { openEquity(decodeURIComponent(m[1])); history.replaceState(null, '', location.pathname); } });
  document.addEventListener('change', (e) => { if (e.target.id === 'atype') { readDraft(); draft.value = ''; drawAlertSheet(); } });
  document.addEventListener('input', (e) => { if (e.target.id === 'q') { S.query = e.target.value; $('results').innerHTML = searchResults(); } });
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState === 'visible' && S.data) { try { const d = await loadData(); if (d.updatedAt !== S.data.updatedAt) { S.data = d; clearEquityCache(); loadAlerts(true); X.data = null; R.data = null; renderTop(); render(); } } catch (e) { /* offline */ } }
  });
  // while the app is open, check for new prices every minute and redraw in place
  setInterval(async () => {
    if (!S.data || document.visibilityState !== 'visible' || S.refreshing) return;
    let d; try { d = await loadData(); } catch (e) { return; }
    if (!d || d.updatedAt === S.data.updatedAt) return;
    S.data = d; renderTop();
    const busy = S.view === 'search' || !$('sheet').hidden || (document.activeElement && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName));
    if (!busy) { const m = $('main'), y = m.scrollTop, rails = [...m.querySelectorAll('.rail')].map((x) => x.scrollLeft); render(); m.scrollTop = y; m.querySelectorAll('.rail').forEach((x, i) => { if (rails[i] != null) x.scrollLeft = rails[i]; }); }
  }, 60000);
  setInterval(() => { if (S.data && document.visibilityState === 'visible' && S.view === 'home') { const st = document.querySelector('.status span'); if (st) st.textContent = `Updated ${ago(S.data.updatedAt)} · ${marketStatus()}`; } }, 30000);

  boot();
})();
