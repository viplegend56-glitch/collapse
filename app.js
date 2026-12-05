/* Collapse: one script for every page. Reads /api/state (and /api/holders where holders are
   listed) and runs whatever the page has: the holders' wavefunction that collapses onto each winner
   (home), every wallet in the next draw with its odds (/holders), the odds and hold-time curve
   (/odds), a measurement step by step (/how), the record of draws (/draws), and the re-run of any
   draw in the browser (/verify). Links between the pages swap the page in place, so the site never
   reloads. When the API isn't there the page says so and shows no numbers it doesn't have. */
(() => {
  'use strict';
  const Pick = window.Pick;
  const NOFX = { uncertain() {}, destroy() {} };
  const FX = window.QFX || { condense: () => NOFX, cloud: () => null };   // fx.js: the particles and the holders' cloud
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pad = (n) => String(n).padStart(2, '0');
  const fmt = (n) => Number(n).toLocaleString('en-US');
  const short = (a) => (a ? a.slice(0, 4) + '…' + a.slice(-4) : '—');
  const sol = (l) => { const v = Number(l) / 1e9; return v >= 100 ? v.toFixed(1) : v >= 1 ? v.toFixed(2) : v.toFixed(3); };
  const idAt = (id) => { const m = /^(\d{4})-(\d{2})-(\d{2})(?:-(\d{2})(\d{2}))?$/.exec(id || ''); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0)) : NaN; };
  const hhmm = (ms) => { const d = new Date(ms); return pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes()); };
  const hms = (ms) => hhmm(ms) + ':' + pad(new Date(ms).getUTCSeconds());
  const day = (ms) => new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  const ago = (ms) => { const m = Math.max(0, Math.round((Date.now() - ms) / 60000)); return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : m < 48 * 60 ? Math.round(m / 60) + ' h ago' : Math.round(m / 1440) + ' days ago'; };
  const utc = (ms) => (ms ? new Date(ms).toUTCString().replace('GMT', 'UTC') : '—');
  const compact = (n) => (n >= 1e9 ? +(n / 1e9).toFixed(2) + 'B' : n >= 1e6 ? +(n / 1e6).toFixed(n >= 1e8 ? 0 : 1) + 'M' : n >= 1e5 ? Math.round(n / 1e3) + 'K' : n >= 1e3 ? +(n / 1e3).toFixed(1) + 'K' : String(Math.round(n)));
  const cap1 = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const setText = (el, v) => { if (el && el.textContent !== v) el.textContent = v; };
  const setHtml = (el, v) => { if (el && el.innerHTML !== v) el.innerHTML = v; };
  const byId = (id) => document.getElementById(id);
  const ADDR = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
  // A device set to reduce motion gets a still page, unless its visitor turned the motion on here.
  const askStill = !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
  let motionOn = false;
  try { motionOn = localStorage.getItem('cl-motion') === 'on'; } catch (_) { /* storage blocked */ }
  const still = askStill && !motionOn;
  // the version this page was built as (its own script's ?v=), to compare with the newest one
  const BUILD = (() => { const m = /[?&]v=([\w.-]+)/.exec((document.currentScript && document.currentScript.src) || ''); return m ? m[1] : ''; })();
  const C = { silver: '#EEEAF7', haze: '#A39DBD', dim: '#827C9A', laser: '#8E6CFF', laser2: '#BCA9FF', gold: '#F3C56E' };
  const F = { sans: '"Collapse Sans", "Helvetica Neue", Arial, sans-serif', serif: '"Collapse Serif", Georgia, serif', mono: '"Collapse Mono", ui-monospace, Menlo, monospace' };
  // drand quicknet: a round every 3 seconds since genesis. Same constants as lib/beacon.js.
  const DRAND = { hash: '52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971', genesis: 1692803367, period: 3, lead: 10,
    relays: ['https://api.drand.sh', 'https://drand.cloudflare.com', 'https://api2.drand.sh'], lib: 'https://cdn.jsdelivr.net/npm/drand-client@1/+esm' };
  const timeOf = (r) => (DRAND.genesis + (r - 1) * DRAND.period) * 1000;

  // ---- data: the site's API, on Vercel (the pages themselves are on GitHub Pages; the address is in
  // each page's <meta name="api">). 404 means there is no API there; anything else that fails means it
  // isn't answering right now.
  const API = /^(localhost|127\.0\.0\.1|collapse\.test)$/.test(location.hostname) ? '' : ((document.querySelector('meta[name="api"]') || {}).content || '').replace(/\/+$/, '');
  const DEFAULTS = { mint: null, pot: null, potLamports: null, drawEveryMin: 30, minHold: 200000, decimals: 6, prizePercent: 100, winners: 1, xUrl: null, holdPerDay: 1, holdMax: 5, sellRule: 'part', snapshotDays: 14, price: null, live: { mint: false }, draws: [] };
  let S = null, net = 'wait';
  async function getState() {
    try {
      const r = await fetch(API + '/api/state', { cache: 'no-store' });
      if (r.ok) return { j: await r.json() };
      return { status: r.status === 404 ? 'missing' : 'down' };
    } catch (_) { return { status: 'down' }; }
  }
  const src = {
    draw: (id) => fetch(API + '/api/draw?id=' + encodeURIComponent(id), { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)),
    snapshot: (id) => fetch(API + '/api/draw?id=' + encodeURIComponent(id) + '&snapshot=1').then((r) => (r.ok ? r.text() : null)),
  };
  const lists = new Map();   // draw id -> Promise<{ text, meta, rule, holders, total, tokens } | null>
  function holdersOf(id) {
    if (!lists.has(id)) {
      lists.set(id, Promise.resolve().then(() => src.snapshot(id)).then((text) => {
        if (!text) return null;
        const p = Pick.parseSnapshot(text);
        return { text, meta: p.meta, rule: p.rule, holders: p.holders, total: p.holders.reduce((s, h) => s + h.tickets, 0n), tokens: p.holders.reduce((s, h) => s + h.amount, 0n) };
      }).catch(() => null));
    }
    return lists.get(id);
  }
  const fulls = new Map();
  const fullDraw = (id) => { if (!fulls.has(id)) fulls.set(id, src.draw(id).catch(() => null)); return fulls.get(id); };

  const cfg = () => S || DEFAULTS;
  const everyMin = () => cfg().drawEveryMin || 30;
  const everyMs = () => everyMin() * 60000;
  const unit = () => 10n ** BigInt(cfg().decimals != null ? cfg().decimals : 6);
  const tok = (raw) => Number(BigInt(raw) / unit());
  const live = () => !!(S && S.live && S.live.mint);
  const drawsList = () => (S && S.draws) || [];
  const at = (d) => d.scheduledAt || idAt(d.id);
  const lastDrawn = () => drawsList().find((d) => (d.status === 'drawn' || d.status === 'paid') && d.winners && d.winners.length) || null;
  const lastReal = () => drawsList().find((d) => !d.test && (d.status === 'drawn' || d.status === 'paid') && d.winners && d.winners.length) || null;   // test draws (winner set by hand) left out
  const perDay = () => cfg().holdPerDay || 1;
  const holdMax = () => cfg().holdMax || 5;
  const capDays = () => (holdMax() - 1) / perDay();
  const shareTxt = () => { const p = cfg().prizePercent; return p >= 100 ? 'the whole pot' : p === 50 ? 'half the pot' : p + '% of the pot'; };
  const everyWords = () => { const m = everyMin(); return m === 1440 ? 'Every day' : m === 60 ? 'Every hour' : m > 60 && m % 60 === 0 ? 'Every ' + m / 60 + ' hours' : 'Every ' + m + ' minutes'; };
  const timesWords = () => { const m = everyMin(); return m === 30 ? ':00 and :30 UTC' : m === 60 ? 'the top of every hour (UTC)' : m === 1440 ? 'midnight UTC' : 'every ' + (m % 60 ? m + ' minutes' : m / 60 + ' hours') + ' from midnight UTC'; };
  const nextAt = () => Math.floor(Date.now() / everyMs()) * everyMs() + everyMs();
  const mult = (h, r) => Pick.multiplier(h.amount, h.tickets, r);
  const holderLine = (h, total, r) => short(h.owner) + '   ' + compact(tok(h.amount)) + ' tokens   ' + mult(h, r).toFixed(1) + '×   ' + (Number((h.tickets * 100000n) / total) / 1000).toFixed(2) + '%';
  // the odds rule in force now: square root of tokens (unless set to linear), times the hold bonus
  const nowRule = () => (cfg().oddsScale === 'linear' ? null : { scale: 'sqrt', unit: Number(unit()) });
  const heldDays = (h, r) => (h.amount > 0n && r ? (Number((h.weight * 1000n) / h.amount) / 1000) * r.every / 1440 : 0);
  const ketHtml = (s) => '<span class="m">|</span>' + esc(s) + '<span class="m">⟩</span>';
  const kh = (a) => '<span class="m">|</span><span class="w">' + esc(short(a)) + '</span><span class="m">⟩</span>';
  const txLink = (sig, t) => '<a class="tx" href="https://solscan.io/tx/' + encodeURIComponent(sig) + '" target="_blank" rel="noopener">' + (t || 'Solscan') + '</a>';
  const paidSig = (d) => { const w = (d.winners || []).find((x) => x.paid && x.paid.sig); return w ? w.paid.sig : null; };
  const pct = (p) => (p >= 0.995 ? '99%+' : p >= 0.1 ? (100 * p).toFixed(1) + '%' : p >= 0.001 ? (100 * p).toFixed(2) + '%' : p > 0 ? +(100 * p).toPrecision(2) + '%' : '0%');
  const perDraws = () => 1440 / everyMin();
  const daily = (p) => 1 - Math.pow(1 - p, perDraws());
  const heldWords = (d) => (d < 1 / 48 ? 'just in' : d < 1 ? Math.max(1, Math.round(d * 24)) + ' h' : +d.toFixed(1) + (d >= 1.95 ? ' days' : ' day'));
  const plural = (n, one, many) => fmt(n) + ' ' + (n === 1 ? one : many);
  const andList = (a) => (a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]);
  // the live price (DexScreener, through /api/state): shown, never used for entry or odds
  const price = () => (S && S.price && S.price.usd > 0 ? S.price : null);
  const money = (v) => (v >= 1e9 ? '$' + +(v / 1e9).toFixed(2) + 'B' : v >= 1e6 ? '$' + +(v / 1e6).toFixed(2) + 'M' : v >= 1e4 ? '$' + +(v / 1e3).toFixed(1) + 'K'
    : v >= 100 ? '$' + Math.round(v).toLocaleString('en-US') : v >= 1 ? '$' + v.toFixed(2) : v >= 0.01 ? '$' + v.toFixed(2) : '$' + Number(v.toPrecision(3)));
  const each = (v) => (v >= 1 ? '$' + v.toFixed(2) : '$' + v.toFixed(Math.min(12, 3 - Math.floor(Math.log10(v)))).replace(/0+$/, '').replace(/\.$/, ''));   // 4 significant digits
  const sellWords = (rule) => (rule === 'reset' ? 'Sell any amount and the hold time on what you keep starts over.' : rule === 'none' ? 'Sell and the tokens you sell take their tickets with them; what you keep keeps its age.'
    : rule === 'half' ? 'Sell any amount and the hold time on what you keep is cut in half.'
    : 'Sell and the hold time on what you keep drops by the share you sold: sell 25%, it drops 25%.');

  // ---- the live list: every wallet in the next draw right now, from /api/holders (the server
  // reads Solana at most once a minute). Tickets are worked out here with pick.js.
  let LIVE = null, liveSt = 'wait', liveWhy = '', liveBusy = false, liveAt = 0;
  function parseLive(j) {
    const r = j.rule || null;
    const rows = (j.holders || []).map(([owner, a, w], i) => {
      const amount = BigInt(a), weight = BigInt(w);
      return { owner, amount, weight, tickets: Pick.ticketsFor(amount, weight, r), rank: i + 1 };
    });
    return Object.assign({}, j, { rows, total: rows.reduce((s, h) => s + h.tickets, 0n), byOwner: new Map(rows.map((h) => [h.owner, h])) });
  }
  async function refreshLive() {
    if (liveBusy) return;
    liveBusy = true;
    liveAt = Date.now();
    try {
      const r = await fetch(API + '/api/holders', { cache: 'no-store' });
      if (r.status === 404) { LIVE = null; liveSt = 'missing'; }
      else {
        const j = await r.json().catch(() => null);
        if (j && j.live) { LIVE = parseLive(j); liveSt = 'ok'; }
        else if (j && (j.reason === 'no_mint' || j.reason === 'no_helius')) { LIVE = null; liveSt = 'off'; liveWhy = j.reason; }
        else liveSt = LIVE ? 'ok' : 'down';   // keep showing the copy we have
      }
    } catch (_) { liveSt = LIVE ? 'ok' : 'down'; }
    finally { liveBusy = false; }
    hp.render();
    odds.update();
    feedWave();
  }

  // ---- the hero: every holder on one wavefunction. Holders sit along the axis like the fringes of
  // the double slit, the biggest in the middle; the wave's height over a holder is its amplitude,
  // and the square of that is the holder's share of the tickets (|psi|², drawn under the axis,
  // where the detections land). A draw collapses the wave onto the winner. Before there is a list
  // it shows the textbook double-slit wave, and no numbers.
  const NOWAVE = { setData() {}, collapseTo() {}, release() {}, kick() {}, relayout() {}, setMeasuring() {}, stop() {}, id: null };
  function makeWave() {
    const hero = byId('top'), cv = byId('wave'), band = byId('band'), tip = byId('plateTip'), mark = byId('plateMark');
    const g = cv.getContext('2d'), TILT = 0.52, CT = Math.cos(TILT), ST = Math.sin(TILT);
    let W = 0, H = 0, dpr = 1, Y = 0, AMP = 0, X0 = 0, X1 = 1, N = 0, lam = 80;
    let xs = null, us = null, base = null, env = null, py = null, pz = null, pre = null, cdf = null, envC = NaN;
    let gBack = null, gGlow = null, gCore = null, gDens = null;
    let seen = true, running = false, dead = false, measuring = false, prevT = 0, spawnAcc = 0;
    let slots = null, byX = null, list = null, listId = null, sig0 = 0.02;
    let c = 0, target = 0, winU = 0.5, want = null, ring = -1, hover = null, foam = [];
    const hits = [];
    const SYN = (u) => { const v = u - 0.5, a = (Math.PI * v) / 0.47, e = a ? Math.sin(a) / a : 1; return Math.abs(e * Math.cos((Math.PI * v) / 0.084)) * Math.exp(-Math.pow(v / 0.5, 4)); };

    function setData(id, h) {
      if (!h || !h.holders.length || listId === id) return;
      listId = id; list = h;
      const n = h.holders.length, T = h.total || 1n;
      const hs = h.holders.map((x, i) => ({ i, t: Number((x.tickets * 1000000n) / T) / 1e6 })).sort((a, b) => b.t - a.t);
      const nf = n >= 60 ? 11 : n >= 24 ? 9 : n >= 10 ? 7 : n >= 4 ? 5 : n >= 2 ? 3 : 1, m = (nf - 1) / 2;
      const want_ = [], got = new Array(nf).fill(0), mem = Array.from({ length: nf }, () => []);
      let ws = 0;
      for (let k = 0; k < nf; k++) { const w = Math.cos((Math.PI * (k - m)) / (2 * m + 2)) ** 2; want_.push(w); ws += w; }
      for (const x of hs) {   // biggest first, each into the fringe furthest below its share
        let best = 0, bd = -Infinity;
        for (let k = 0; k < nf; k++) { const d = want_[k] / ws - got[k]; if (d > bd) { bd = d; best = k; } }
        got[best] += x.t; mem[best].push(x);
      }
      const sp = 0.92 / nf, hw = sp * 0.3;
      sig0 = sp * 0.2;
      slots = [];
      for (let k = 0; k < nf; k++) {
        const xc = 0.5 + (k - m) * sp, cnt = mem[k].length, sw = (2 * hw) / Math.max(1, cnt);
        mem[k].forEach((x, j) => {   // inside a fringe: biggest in the middle, then out to each side
          const o = j === 0 ? 0 : j % 2 ? Math.ceil(j / 2) : -j / 2;
          slots.push({ c: xc + o * sw, w: sw, t: x.t, h: h.holders[x.i] });
        });
      }
      byX = slots.slice().sort((a, b) => a.c - b.c);
      rebase();
      if (want) { const w = want; want = null; target = 0; collapseTo(w.owner, w.info); }
      kick();
    }
    function rebase() {   // the wave at rest, over every sample: sqrt of each holder's share, spread over its stretch
      if (!N) return;
      let mx = 0;
      for (let i = 0; i < N; i++) {
        const u = us[i];
        let p = 0;
        if (slots) {
          for (const s of slots) { const d = (u - s.c) / Math.max(s.w * 0.5, sig0); if (d > -4 && d < 4) p += s.t * Math.exp(-0.5 * d * d); }
        } else p = SYN(u) ** 2;
        base[i] = p;
        if (p > mx) mx = p;
      }
      for (let i = 0; i < N; i++) base[i] = mx > 0 ? Math.sqrt(base[i] / mx) : 0;
      envC = NaN;
    }
    function hgrad(rgb, k) {   // a stroke that fades where the wave is flat
      const gr = g.createLinearGradient(0, 0, W, 0), step = Math.max(1, Math.floor(N / 56));
      for (let i = 0; i < N; i += step) gr.addColorStop(xs[i] / W, 'rgba(' + rgb + ',' + (k * Math.min(1, env[i] / 0.14)).toFixed(3) + ')');
      return gr;
    }
    function shape() {   // the envelope now: the wave at rest folding into a spike on the winner as c goes to 1
      if (c === envC) return;
      envC = c;
      let s = 0;
      for (let i = 0; i < N; i++) {
        const d = (us[i] - winU) / 0.0045;
        env[i] = base[i] * (1 - c) + (c > 0 ? 1.32 * Math.exp(-0.5 * d * d) * c : 0);
        s += env[i] * env[i];
        cdf[i] = s;
      }
      for (let i = 0; i < N; i++) cdf[i] /= s || 1;
      gBack = hgrad('188,169,255', 0.34); gGlow = hgrad('142,108,255', 0.3); gCore = hgrad('232,226,255', 0.95);
    }
    function strand(front) {
      g.beginPath();
      let pen = false;
      for (let i = 0; i < N; i++) {
        if ((pz[i] > 0) === front) {
          if (pen) g.lineTo(xs[i], py[i]);
          else { if (i) { g.moveTo(xs[i - 1], py[i - 1]); g.lineTo(xs[i], py[i]); } else g.moveTo(xs[i], py[i]); pen = true; }
        } else pen = false;
      }
    }
    function seedFoam() {   // virtual pairs: two specks part from one point and are gone again
      let s = 1234567;
      const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
      foam = [];
      const n = Math.round(clamp((W * H) / 9000, 30, 170));
      for (let i = 0; i < n; i++) foam.push({ x: r() * W, y: r() * H, ph: r(), sp: 0.1 + r() * 0.22, ang: r() * Math.PI, d: 4 + r() * 10 });
    }
    function drawFoam(t) {
      const lv = [[], [], []];
      for (const f of foam) {
        const life = (t * f.sp + f.ph) % 1, a = Math.pow(Math.sin(Math.PI * life), 3);
        if (a < 0.08) continue;
        const d = f.d * life, dx = Math.cos(f.ang) * d, dy = Math.sin(f.ang) * d;
        lv[a > 0.66 ? 2 : a > 0.33 ? 1 : 0].push(f.x + dx, f.y + dy, f.x - dx, f.y - dy);
      }
      for (let k = 0; k < 3; k++) {
        const L = lv[k];
        if (!L.length) continue;
        g.fillStyle = 'rgba(206,192,255,' + [0.16, 0.3, 0.48][k] + ')';
        for (let i = 0; i < L.length; i += 2) g.fillRect(L[i] - 0.8, L[i + 1] - 0.8, 1.6, 1.6);
      }
    }
    function detections(t, dt, D) {   // single particles landing where |psi|² is, like the double slit's screen
      spawnAcc += dt * (measuring ? 0.08 : c > 0.5 ? 0.06 : 0.03);
      while (spawnAcc >= 1) {
        spawnAcc -= 1;
        const u = Math.random();
        let lo = 0, hi = N - 1;
        while (lo < hi) { const md = (lo + hi) >> 1; if (cdf[md] < u) lo = md + 1; else hi = md; }
        hits.push({ x: xs[lo] + (Math.random() - 0.5) * 3, y: Y + 3 + Math.random() * D * env[lo] * env[lo], t });
      }
      while (hits.length && (t - hits[0].t > 1.6 || hits.length > 400)) hits.shift();
      const lv = [[], [], []];
      for (const h of hits) { const a = 1 - (t - h.t) / 1.6; lv[a > 0.66 ? 2 : a > 0.33 ? 1 : 0].push(h.x, h.y); }
      for (let k = 0; k < 3; k++) {
        const L = lv[k];
        if (!L.length) continue;
        g.fillStyle = c > 0.5 ? 'rgba(255,226,170,' + [0.2, 0.45, 0.8][k] + ')' : 'rgba(228,221,255,' + [0.18, 0.4, 0.75][k] + ')';
        for (let i = 0; i < L.length; i += 2) g.fillRect(L[i] - 0.7, L[i + 1] - 0.7, 1.5, 1.5);
      }
    }
    function paint(now, dt) {
      shape();
      const t = now / 1000, k = (2 * Math.PI) / lam, om = measuring ? 7.5 : 2.4;
      const br = 1 + 0.045 * Math.sin(t * 0.9) + (measuring ? 0.06 * Math.sin(t * 17) : 0), D = AMP * 0.58;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, W, H);
      if (!still) drawFoam(t);
      for (let i = 0; i < N; i++) {
        const a = env[i] * AMP * br, th = xs[i] * k - t * om, re = a * Math.cos(th), im = a * Math.sin(th);
        pre[i] = re; py[i] = Y - (re * CT - im * ST); pz[i] = re * ST + im * CT;
      }
      // |psi|² under the axis
      g.beginPath(); g.moveTo(xs[0], Y);
      for (let i = 0; i < N; i++) g.lineTo(xs[i], Y + D * env[i] * env[i]);
      g.lineTo(xs[N - 1], Y); g.closePath();
      g.fillStyle = gDens; g.fill();
      g.beginPath();
      for (let i = 0; i < N; i++) { const y = Y + D * env[i] * env[i]; if (i) g.lineTo(xs[i], y); else g.moveTo(xs[i], y); }
      g.strokeStyle = 'rgba(188,169,255,.22)'; g.lineWidth = 1; g.stroke();
      if (!still) detections(t, dt, D);
      // the wave: its back, the phasors from the axis (gold where the real part is up), its front
      strand(false); g.strokeStyle = gBack; g.lineWidth = 1.1; g.stroke();
      for (const up of [true, false]) {
        g.beginPath();
        for (let i = 1; i < N; i += 3) { if (env[i] < 0.03 || (pre[i] > 0) !== up) continue; g.moveTo(xs[i], Y); g.lineTo(xs[i], py[i]); }
        g.strokeStyle = up ? 'rgba(243,197,110,.4)' : 'rgba(142,108,255,.5)'; g.lineWidth = 1; g.stroke();
      }
      strand(true);
      g.strokeStyle = gGlow; g.lineWidth = 7; g.stroke();
      g.strokeStyle = gCore; g.lineWidth = 2; g.stroke();
      g.strokeStyle = 'rgba(226,218,255,.18)'; g.lineWidth = 1;
      g.beginPath(); g.moveTo(X0, Y); g.lineTo(X1, Y); g.stroke();
      if (hover && c < 0.05) {
        const x = X0 + hover.c * (X1 - X0), w = Math.max(2, hover.w * (X1 - X0)), gr = g.createLinearGradient(0, Y - AMP * 1.5, 0, Y + D);
        gr.addColorStop(0, 'rgba(188,169,255,0)'); gr.addColorStop(0.6, 'rgba(188,169,255,.34)'); gr.addColorStop(1, 'rgba(188,169,255,0)');
        g.fillStyle = gr; g.fillRect(x - w / 2, Y - AMP * 1.5, w, AMP * 1.5 + D);
      }
      if (c > 0.002) {   // the measurement: a gold line up from the winner, and a flash on the axis
        const x = X0 + winU * (X1 - X0), top = Math.max(0, Y - H * 0.8);
        let gr = g.createLinearGradient(0, top, 0, Y);
        gr.addColorStop(0, 'rgba(255,226,170,0)'); gr.addColorStop(1, 'rgba(255,226,170,' + 0.9 * c + ')');
        g.fillStyle = gr; g.fillRect(x - 1, top, 2, Y - top);
        gr = g.createLinearGradient(x - 120, 0, x + 120, 0);
        gr.addColorStop(0, 'rgba(243,197,110,0)'); gr.addColorStop(0.5, 'rgba(243,197,110,' + 0.12 * c + ')'); gr.addColorStop(1, 'rgba(243,197,110,0)');
        g.fillStyle = gr; g.fillRect(x - 120, top, 240, Y + D - top);
        g.globalCompositeOperation = 'lighter';
        const r = 24 + 64 * c, rg = g.createRadialGradient(x, Y, 0, x, Y, r);
        rg.addColorStop(0, 'rgba(255,232,186,' + 0.9 * c + ')'); rg.addColorStop(0.22, 'rgba(243,197,110,' + 0.32 * c + ')'); rg.addColorStop(1, 'rgba(243,197,110,0)');
        g.fillStyle = rg; g.fillRect(x - r, Y - r, 2 * r, 2 * r);
        g.fillStyle = 'rgba(255,220,150,' + c + ')'; g.fillRect(x - 1, Y - AMP * 1.32 * c, 2, AMP * 1.32 * c);
        g.globalCompositeOperation = 'source-over';
        if (ring >= 0) {
          const a = (now - ring) / 1700;
          if (a < 1) { g.strokeStyle = 'rgba(243,197,110,' + (1 - a) * 0.6 + ')'; g.lineWidth = 1.2; g.beginPath(); g.arc(x, Y, 10 + ease(a) * Math.min(300, W * 0.3), 0, 2 * Math.PI); g.stroke(); } else ring = -1;
        }
      }
      const on = c > 0.55 ? '1' : '0';
      if (mark.style.opacity !== on) mark.style.opacity = on;
    }
    function frame(now) {
      if (dead) { running = false; return; }
      const dt = Math.min(60, now - prevT || 16);
      prevT = now;
      if (W && H && N) {
        c += (target - c) * Math.min(1, dt / (target ? 240 : 520));
        if (Math.abs(target - c) < 0.002) c = target;
        paint(now, dt);
      }
      if (seen && !document.hidden) requestAnimationFrame(frame);
      else running = false;
    }
    function paintStill() { if (W && H && N) { c = target; paint(performance.now(), 16); } }
    function kick() {
      if (dead) return;
      if (still) return paintStill();
      if (!running) { running = true; prevT = performance.now(); requestAnimationFrame(frame); }
    }
    function placeMark() {   // the label sits by the spike, on whichever side has room
      const x = X0 + winU * (X1 - X0);
      mark.classList.toggle('l', x > W - 260);
      mark.style.left = x + 'px';
      mark.style.top = Y - AMP * 1.05 + 'px';
      byId('pmWin').textContent = want.info.won;
      byId('pmWho').innerHTML = want.info.who;
    }
    function collapseTo(owner, info) {
      if (want && want.owner === owner && target === 1) return;
      want = { owner, info };
      if (!slots) return;
      const s = slots.find((x) => x.h.owner === owner);
      if (!s) return;
      winU = s.c; envC = NaN; target = 1; ring = performance.now();
      placeMark(); hideTip(); kick();
    }
    function release() { want = null; if (target !== 0) { target = 0; kick(); } }
    let lastBox = '';
    function size() {
      if (dead) return;
      dpr = Math.min(2, window.devicePixelRatio || 1);
      const hr = hero.getBoundingClientRect(), b = band.getBoundingClientRect(), w = hero.clientWidth, h = hero.clientHeight;
      const box = [w, h, dpr, b.left - hr.left, b.right - hr.left, b.top - hr.top, b.height].map((v) => Math.round(v)).join(',');
      if (box === lastBox) return;
      lastBox = box;
      if (w !== W || h !== H || !N) {
        W = w; H = h;
        N = Math.round(clamp(W / 2.6, 160, 640));
        xs = new Float32Array(N); us = new Float32Array(N); base = new Float32Array(N); env = new Float32Array(N);
        py = new Float32Array(N); pz = new Float32Array(N); pre = new Float32Array(N); cdf = new Float32Array(N);
        for (let i = 0; i < N; i++) xs[i] = (i * W) / (N - 1);
        seedFoam();
      }
      cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
      lam = clamp(W / 15, 56, 104);
      X0 = b.left - hr.left; X1 = b.right - hr.left; Y = b.top - hr.top + b.height / 2; AMP = b.height * 0.42;
      for (let i = 0; i < N; i++) us[i] = (xs[i] - X0) / Math.max(1, X1 - X0);
      gDens = g.createLinearGradient(0, Y, 0, Y + AMP * 0.58);
      gDens.addColorStop(0, 'rgba(142,108,255,.2)'); gDens.addColorStop(1, 'rgba(142,108,255,0)');
      rebase();
      if (want && target) placeMark();
      if (still) paintStill(); else kick();
    }
    function hideTip() { tip.hidden = true; if (hover) { hover = null; kick(); } }
    hero.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse' || !byX || c > 0.05 || e.target.closest('a,button')) return hideTip();
      const r = hero.getBoundingClientRect(), y = e.clientY - r.top;
      if (Math.abs(y - Y) > AMP * 1.5) return hideTip();
      const f = (e.clientX - r.left - X0) / (X1 - X0);
      let lo = 0, hi = byX.length - 1;
      while (lo < hi) { const md = (lo + hi) >> 1; if (byX[md].c < f) lo = md + 1; else hi = md; }
      let best = null;
      for (const j of [lo - 1, lo]) { const s = byX[j]; if (s && Math.abs(s.c - f) <= s.w / 2 + 0.0015) best = s; }
      if (!best) return hideTip();
      if (hover !== best) { hover = best; kick(); }
      tip.hidden = false;
      tip.style.left = clamp(e.clientX - r.left, 170, r.width - 170) + 'px';
      tip.style.top = y + 'px';
      tip.textContent = holderLine(best.h, list.total, list.rule);
    });
    hero.addEventListener('pointerleave', hideTip);
    const ro = new ResizeObserver(size);
    ro.observe(hero); ro.observe(band);
    const io = new IntersectionObserver((es) => { seen = es[0].isIntersecting; if (seen) kick(); });
    io.observe(hero);
    const onVis = () => kick();
    document.addEventListener('visibilitychange', onVis);
    size();
    return {
      setData, collapseTo, release, kick, relayout: size, setMeasuring: (on) => { measuring = on; },
      stop() { dead = true; ro.disconnect(); io.disconnect(); document.removeEventListener('visibilitychange', onVis); },
      get id() { return listId; },
    };
  }

  // ---- the hero's words, the clock and the pill
  let showLastUntil = 0, prevLastId = null, intro = null;
  const heroInfo = (d) => ({ won: d.prizeLamports ? '+' + sol(d.prizeLamports) + ' SOL' : 'Collapsed', who: ketHtml(short(d.winners[0].owner)) + (paidSig(d) ? '<em class="pd">paid</em>' : '') });
  function syncHero() {
    const now = Date.now(), last = lastDrawn(), newest = drawsList()[0], psi = byId('psi');
    if (!psi) return;
    let txt, tone = '', sup = false;
    if (!S) { txt = net === 'down' ? 'Live data is offline right now. Retrying.' : net === 'missing' ? 'Waiting for launch' : 'Reading the wave…'; tone = 'idle'; plate.release(); }
    else if (!live()) { txt = 'Waiting for launch'; tone = 'idle'; plate.release(); }
    else if (newest && newest.status === 'committed' && now - at(newest) < everyMs()) {
      txt = 'Measuring. The roll lands 30 seconds after the lock.'; sup = true; plate.setMeasuring(true); plate.release();
    } else if (last && (now < showLastUntil || (intro && now >= intro.from && now < intro.until))) {
      plate.setMeasuring(false); plate.collapseTo(last.winners[0].owner, heroInfo(last));
      txt = (last.test ? 'Test draw, winner set by hand: ' : now - (last.drawnAt || 0) < 180000 ? 'Collapsed to ' : 'Last collapse: ') + short(last.winners[0].owner); tone = 'gold';
    } else {
      plate.setMeasuring(false); plate.release();
      txt = newest ? fmt(newest.holders) + ' holders in superposition' : LIVE && LIVE.rows.length ? fmt(LIVE.rows.length) + ' holders in superposition' : 'No measurement yet';
    }
    setText(byId('psiTxt'), txt);
    psi.classList.toggle('gold', tone === 'gold');
    psi.classList.toggle('idle', tone === 'idle');
    wm.uncertain(sup && !still);
  }

  let lastSlot = 0, burstTimer = null;
  function tick() {
    const now = Date.now(), ev = everyMs(), start = Math.floor(now / ev) * ev, left = Math.max(0, Math.ceil((start + ev - now) / 1000)), on = live();
    const txt = left >= 3600 ? pad(Math.floor(left / 3600)) + ':' + pad(Math.floor(left / 60) % 60) : pad(Math.floor(left / 60)) + ':' + pad(left % 60);
    const off = !S && net === 'down', wait = net === 'wait', f = on ? (now - start) / ev : 0, clock = byId('clock'), pc = byId('pClock');
    const word = wait ? '--:--' : off ? 'Offline' : 'At launch';
    if (clock) {
      setText(byId('clkLbl'), on || wait ? 'Next collapse' : 'First collapse');
      setText(clock, on ? txt : word);
      clock.classList.toggle('words', !on && !wait);
      setText(byId('clkAt'), on ? 'until it collapses' : wait ? ' ' : off ? 'retrying' : 'then ' + everyWords().toLowerCase());
      byId('rlFill').style.width = f * 100 + '%';
      byId('rlMark').style.left = f * 100 + '%';
      byId('rlMark').hidden = !on;
    }
    setText(byId('hAt'), on ? txt : wait ? '—' : 'At launch');
    if (pc) {
      setText(byId('pLbl'), on || wait ? 'Next collapse' : 'First collapse');
      setText(pc, on ? txt : word);
      pc.classList.toggle('words', !on && !wait);
      byId('pRing').style.strokeDashoffset = String(94.25 * (1 - f));
    }
    if (on && lastSlot && start !== lastSlot) burst();   // a new draw is being sealed: look for it often
    lastSlot = start;
    syncHero();
  }
  function burst() {
    let n = 0;
    clearInterval(burstTimer);
    burstTimer = setInterval(() => { load(); if (++n >= 30) clearInterval(burstTimer); }, 4000);
  }
  function renderPot() {   // the live pot, or before there is one, what the prize is
    const p = S && S.potLamports != null ? sol(S.potLamports) : null, el = byId('pot');
    if (el) {
      setText(byId('potLbl'), p != null ? 'Pot' : 'Prize');
      el.classList.toggle('words', p == null);
      setHtml(el, p != null ? esc(p) + '<small>SOL</small>' : esc(cap1(shareTxt())));
      setText(byId('potSub'), p != null ? (cfg().prizePercent >= 100 ? 'goes to one holder' : shareTxt() + ' goes to one holder') : 'fills from creator fees');
    }
    if (byId('pPot')) {
      setText(byId('pPotLbl'), p != null ? 'Pot' : 'Prize');
      setText(byId('pPot'), p != null ? p + ' SOL' : cap1(shareTxt()));
      byId('pPot').classList.toggle('words', p == null);
    }
  }
  function renderPrice() {
    const b = byId('mcBlock');
    if (!b) return;
    b.hidden = !live();
    const p = price();
    setText(byId('mcap'), p && p.marketCap ? money(p.marketCap) : p ? each(p.usd) : '—');
    const ch = p && p.change24h != null ? (p.change24h >= 0 ? 'up ' : 'down ') + Math.abs(p.change24h).toFixed(1) + '% in 24 h' : '';
    setText(byId('mcSub'), p ? (p.marketCap ? each(p.usd) + ' a token' + (ch ? ', ' + ch : '') : ch || 'price per token') : 'waiting for the price');
  }

  // ---- the rules, as a slow band of equations, with the latest results mixed in
  let marqHtml = '';
  function renderMarquee() {
    if (!byId('marq')) return;
    const op = (s) => '<span class="op">' + s + '</span>';
    const rules = [
      'tickets ' + op('=') + ' ' + (cfg().oddsScale === 'linear' ? '' : '<span class="m">√</span>') + 'tokens ' + op('×') + ' hold bonus',
      'hold bonus ' + op('=') + ' 1' + op('×') + ' + ' + perDay() + op('×') + ' a day, up to ' + holdMax() + op('×'),
      '<span class="m">P</span>(you) ' + op('=') + ' <span class="m">|⟨</span>you<span class="m">|𝜓⟩|²</span> ' + op('=') + ' your tickets ' + op('÷') + ' all tickets',
      'one collapse, ' + everyWords().toLowerCase(),
      cfg().sellRule === 'reset' ? 'sell any amount: hold time starts over' : cfg().sellRule === 'none' ? 'sell: those tokens take their tickets' : cfg().sellRule === 'half' ? 'sell any amount: hold time halves' : 'sell 25%: hold time drops 25%',
      shareTxt() + ' to one wallet',
      'randomness from drand, 30 seconds after the lock',
    ];
    const res = drawsList().filter((d) => !d.test && d.winners && d.winners.length && d.status !== 'skipped').slice(0, 6)
      .map((d) => '<span class="m">|𝜓⟩ → |</span>' + esc(short(d.winners[0].owner)) + '<span class="m">⟩</span>' + (d.prizeLamports ? '&ensp;<span class="gold">+' + sol(d.prizeLamports) + ' SOL</span>' : ''));
    const items = [];
    for (let i = 0; i < Math.max(rules.length, res.length); i++) { if (rules[i]) items.push(rules[i]); if (res[i]) items.push(res[i]); }
    const html = items.map((x) => '<span class="mi">' + x + '</span><span class="ms" aria-hidden="true">𝜓</span>').join('');
    if (html === marqHtml) return;
    marqHtml = html;
    byId('marq').innerHTML = '<div class="mq">' + html + '</div><div class="mq" aria-hidden="true">' + html + '</div>';
  }

  // ---- odds: an amount, a time held on the curve, and the chance against everyone in the next
  // draw right now (or, without the live list, the latest sealed one)
  const human = (ms) => (ms < 3600e3 ? Math.max(1, Math.round(ms / 60000)) + ' min' : ms < 2 * 864e5 ? +(ms / 3600e3).toFixed(1) + ' h' : ms < 120 * 864e5 ? +(ms / 864e5).toFixed(1) + ' days' : Math.round(ms / (30 * 864e5)) + ' months');
  const NOODDS = { update() {} };
  function makeOdds() {
    const inp = byId('oddsIn'), svg = byId('holdSvg');
    const X0 = 50, X1 = 590, YT = 26, YB = 180;   // the plot inside the 600 × 230 viewBox
    let run = 0, asked = '', why = null;
    const endD = () => capDays() * 1.35;
    const xOf = (d) => X0 + (X1 - X0) * clamp(d / endD(), 0, 1);
    const yOf = (m) => YB - (YB - YT) * ((m - 1) / Math.max(0.0001, holdMax() - 1));
    const daysLbl = (d) => (d < 1 / 24 ? 'just bought' : d < 1 ? Math.round(d * 24) + ' h' : +d.toFixed(1) + (d >= 1.95 ? ' days' : ' day'));
    function drawCurve(d, m) {   // the hold bonus over time, with this wallet's place on it
      const cap = capDays(), mx = holdMax(), has = d != null;
      d = has ? d : 0; m = has ? m : 1;
      const kx = xOf(Math.min(d, endD())), ky = yOf(clamp(m, 1, mx)), cx = xOf(cap), top = yOf(mx);
      const stepD = cap <= 6 ? 1 : cap <= 14 ? 2 : Math.ceil(cap / 6);
      let g = '<defs><linearGradient id="gArea" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8E6CFF" stop-opacity=".5"/><stop offset="1" stop-color="#8E6CFF" stop-opacity="0"/></linearGradient></defs>';
      for (const v of [1, (1 + mx) / 2, mx]) {
        g += '<line x1="' + X0 + '" x2="' + X1 + '" y1="' + yOf(v) + '" y2="' + yOf(v) + '" stroke="rgba(226,218,255,' + (v === 1 ? '.28' : '.1') + ')"' + (v === 1 ? '' : ' stroke-dasharray="2 6"') + '/>'
          + '<text x="' + (X0 - 14) + '" y="' + (yOf(v) + 4) + '" text-anchor="end">' + +v.toFixed(1) + '×</text>';
      }
      for (let t = 0; t <= cap + 1e-9; t += stepD) {
        const x = xOf(t), lastTick = t + stepD > cap + 1e-9;
        g += '<line x1="' + x + '" x2="' + x + '" y1="' + YB + '" y2="' + (YB + 6) + '" stroke="rgba(226,218,255,.28)"/>'
          + '<text x="' + x + '" y="' + (YB + 26) + '" text-anchor="middle">' + (t === 0 ? 'bought' : t + (lastTick ? (t === 1 ? ' day' : ' days') : '')) + '</text>';
      }
      g += '<path d="M' + X0 + ' ' + yOf(1) + 'L' + cx + ' ' + top + 'L' + X1 + ' ' + top + '" fill="none" stroke="#BCA9FF" stroke-width="2" stroke-linejoin="round"/>'
        + '<text x="' + X1 + '" y="' + (top - 12) + '" text-anchor="end">capped at ' + mx + '×</text>';
      if (has) {
        const area = 'M' + X0 + ' ' + YB + 'L' + X0 + ' ' + yOf(1) + (d <= cap ? 'L' + kx + ' ' + ky : 'L' + cx + ' ' + top + 'L' + kx + ' ' + top) + 'L' + kx + ' ' + YB + 'Z';
        g = g.replace('</defs>', '</defs><path d="' + area + '" fill="url(#gArea)"/>')
          + '<line x1="' + kx + '" x2="' + kx + '" y1="' + ky + '" y2="' + YB + '" stroke="#BCA9FF" stroke-opacity=".7" stroke-dasharray="3 4"/>'
          + '<circle cx="' + kx + '" cy="' + ky + '" r="17" fill="#8E6CFF" fill-opacity=".16"/><circle cx="' + kx + '" cy="' + ky + '" r="8" fill="#0B0916" stroke="#BCA9FF" stroke-width="2"/><circle cx="' + kx + '" cy="' + ky + '" r="3" fill="#BCA9FF"/>';
      }
      svg.innerHTML = g;
      setText(byId('holdVal'), has ? m.toFixed(2) + '×' : '—');
    }
    function readout(p) {
      const big = byId('oddsBig');
      if (p == null || !(p > 0)) { big.textContent = '—'; big.classList.add('dim'); setText(byId('oddsDay'), '—'); setText(byId('oddsWait'), '—'); return; }
      const dd = daily(p);
      big.classList.remove('dim');
      big.innerHTML = p >= 0.5 ? Math.round(p * 100) + '%' : '<i>1 in</i>' + fmt(Math.max(1, Math.round(1 / p)));
      setText(byId('oddsDay'), dd >= 0.995 ? '99%+' : (100 * dd).toFixed(dd < 0.1 ? 2 : 1) + '%');
      setText(byId('oddsWait'), human(everyMs() / p));
    }
    function show(msg, tone, w) {   // w: { tokens, days, mult, tickets, p } for a wallet in the draw
      const n = byId('oddsNote'), pr = price();
      setText(n, msg);
      n.className = 'w-msg' + (tone ? ' ' + tone : '');
      setText(byId('wTok'), w && w.tokens != null ? compact(w.tokens) : '—');
      setText(byId('wHeld'), w && w.days != null ? daysLbl(w.days) : '—');
      setText(byId('wUsd'), w && w.tokens != null && pr ? money(w.tokens * pr.usd) : '—');
      setText(byId('oddsTickets'), w && w.tickets != null ? compact(tok(w.tickets)) : '—');
      setText(byId('oddsMult'), w && w.mult != null ? w.mult.toFixed(2) + '×' : '—');
      readout(w && w.p);
      drawCurve(w && w.days != null ? w.days : null, w && w.mult);
    }
    async function update() {
      const me = ++run, v = inp.value.trim(), L = liveSt === 'ok' && LIVE && LIVE.rows ? LIVE : null, basis = byId('oddsBasis'), min = compact(cfg().minHold);
      try { if (!v || ADDR.test(v)) localStorage.setItem('collapse_wallet', v); } catch (_) { /* fine */ }
      setText(basis, L ? 'Against everyone in the next draw right now: ' + plural(L.rows.length, 'wallet', 'wallets') + ', ' + compact(tok(L.total)) + ' tickets.' : '');
      if (!v) return show('Paste a wallet address above.');
      if (!ADDR.test(v)) return show('That doesn’t look like a Solana wallet address.', 'out');
      if (liveSt === 'wait') return show('Looking it up…');
      if (liveSt === 'missing') return show('This copy of the site has no live data. Check on the live site.', 'out');
      if (liveSt === 'off') return show('Odds show once the coin is live.', 'out');
      if (!L) return show('Couldn’t read the holders just now. Trying again in a minute.', 'out');
      const f = L.byOwner.get(v);
      if (f) {
        const p = Number((f.tickets * 1000000n) / (L.total || 1n)) / 1e6, days = heldDays(f, L.rule);
        return show('You’re in the next draw: number ' + f.rank + ' of ' + fmt(L.rows.length) + ' by tickets.', 'in', { tokens: tok(f.amount), days, mult: mult(f, L.rule), tickets: f.tickets, p });
      }
      // not in the list: ask why (holds too little, holds none, can't win)
      if (asked !== v) {
        asked = v; why = null;
        show('Looking it up…');
        why = await fetch(API + '/api/holders?wallet=' + encodeURIComponent(v), { cache: 'no-store' }).then((r) => r.json()).catch(() => null);
        if (me !== run) return;
      }
      const w = why || {};
      if (w.status === 'below') {
        const t = tok(w.amount);
        return show('You hold ' + fmt(t) + ' tokens. You need ' + min + '+ to be in the draw' + (price() ? ', about ' + money(Math.max(0, cfg().minHold - t) * price().usd) + ' more.' : '.'), 'out', { tokens: t });
      }
      if (w.status === 'none') return show('This wallet doesn’t hold the coin. Buy ' + min + '+ to be in the draw.', 'out', { tokens: 0 });
      if (w.status === 'excluded') return show('This wallet can’t win: it’s the pot or a team wallet.', 'out');
      if (w.status === 'program') return show('That’s a program account (a pool or the bonding curve), not a wallet.', 'out');
      if (w.status === 'in') { asked = ''; return show('You just came in. Updating…'); }
      show('Couldn’t check that wallet just now. Try again in a moment.', 'out');
    }
    inp.addEventListener('input', () => { asked = ''; update(); });
    try { inp.value = localStorage.getItem('collapse_wallet') || ''; } catch (_) { /* fine */ }
    drawCurve(null);
    return { update };
  }

  // ---- how a draw works: five steps, and one drawing that changes with them. With a real draw it
  // shows that draw's list, fingerprint, round, ticket and prize.
  const NOHOW = { setData() {}, values() {}, stop() {} };
  function makeHow() {
    const cv = byId('howCv'), lis = $$('#howSteps li'), g = cv.getContext('2d'), DUR = 3800;
    let W = 0, H = 0, dpr = 1, step = 0, t0 = 0, seen = false, running = false, dead = false, autoAt = 0, pausedUntil = 0, data = null;
    const SYN = (() => {
      let s = 11;
      const r = () => (s = (s * 16807) % 2147483647) / 2147483647, bars = [];
      for (let i = 0; i < 56; i++) bars.push(0.1 + 0.9 * Math.pow(r(), 2.3));
      return { bars, win: 33 };
    })();
    function setData(d, h, full) {
      if (!d || !h) { data = null; return draw(performance.now()); }
      const hs = h.holders, n = hs.length, k = Math.max(1, Math.ceil(n / 96)), bars = [], w = d.winners[0];
      let mx = 1n;
      for (const x of hs) if (x.tickets > mx) mx = x.tickets;
      for (let i = 0; i < n; i += k) {
        let m = 0n;
        for (let j = i; j < Math.min(n, i + k); j++) if (hs[j].tickets > m) m = hs[j].tickets;
        bars.push(0.05 + 0.95 * Math.sqrt(Number((m * 10000n) / mx) / 10000));
      }
      const wi = Math.max(0, hs.findIndex((x) => x.owner === w.owner));
      data = { bars, win: Math.floor(wi / k), hash: d.snapshotHash, rand: full && full.randomness, round: d.round, prize: d.prizeLamports, paid: w.paid, total: h.total, ticket: w.ticket != null ? BigInt(w.ticket) : null, holders: n };
      draw(performance.now());
    }
    function values(d, h) {
      const v = (i, html) => setHtml(byId('hv' + i), html);
      if (!d) {
        const w = live() ? 'Fills in after the first draw.' : 'Fills in with each real draw after launch.';
        for (let i = 0; i < 5; i++) v(i, i ? '' : w);
        return;
      }
      const w = d.winners[0];
      v(0, cap1(ago(at(d))) + ': ' + fmt(d.holders) + ' holders' + (h ? ', ' + compact(tok(h.total)) + ' tickets' : ''));
      v(1, 'sha256 ' + esc(String(d.snapshotHash).slice(0, 20)) + '…');
      v(2, d.round != null ? 'drand round ' + fmt(d.round) : 'waiting for the round');
      v(3, (w.ticket != null && w.of ? 'ticket ' + compact(tok(w.ticket)) + ' of ' + compact(tok(w.of)) + ', ' : '') + esc(short(w.owner)));
      v(4, w.paid ? sol(w.paid.lamports) + ' SOL, <a href="https://solscan.io/tx/' + encodeURIComponent(w.paid.sig) + '" target="_blank" rel="noopener">transaction</a>' : (d.prizeLamports ? sol(d.prizeLamports) + ' SOL, ' : '') + 'payout pending');
    }
    function size() {
      if (dead) return;
      dpr = Math.min(2, window.devicePixelRatio || 1);
      W = cv.clientWidth; H = cv.clientHeight;
      cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
      draw(performance.now());
    }
    function go(i, user) {
      step = (i + 5) % 5; t0 = performance.now(); autoAt = t0 + DUR;
      if (user) pausedUntil = t0 + 12000;
      lis.forEach((li, j) => { li.classList.toggle('on', j === step); li.classList.toggle('auto', j === step && !still && !user); });
      kick();
    }
    function kick() { if (dead) return; if (still) return draw(performance.now() + 5000); if (!running && seen) { running = true; requestAnimationFrame(frame); } }
    function frame(t) {
      if (dead) { running = false; return; }
      if (t >= autoAt && t >= pausedUntil) go(step + 1, false);
      draw(t);
      if (seen && !document.hidden) requestAnimationFrame(frame);
      else running = false;
    }
    const lab = (txt, y, col) => { g.font = '13.5px ' + F.sans; g.fillStyle = col || C.haze; g.textAlign = 'center'; g.fillText(txt, W / 2, y); };
    function bracket(x, base, h, q, dir) {
      const y1 = base + 12, y0 = base - h - 12, yq = y1 - (y1 - y0) * q;
      g.strokeStyle = 'rgba(188,169,255,.85)'; g.lineWidth = 1.2;
      g.beginPath(); g.moveTo(x + dir * 8, y1); g.lineTo(x, y1); g.lineTo(x, yq); if (q >= 1) g.lineTo(x + dir * 8, y0); g.stroke();
    }
    function draw(t) {
      if (!W || !H) return;
      const D = data || SYN, p = clamp((t - t0) / 1300, 0, 1), e = ease(p), n = D.bars.length;
      const x0 = W * 0.1, x1 = W * 0.9, base = H * 0.7, maxH = H * 0.42, bw = (x1 - x0) / n, wid = Math.max(1, bw * 0.6), bx = (i) => x0 + bw * (i + 0.5);
      const ly = H * 0.86, mono = Math.round(clamp(W / 38, 11, 15));
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, W, H);
      g.fillStyle = 'rgba(226,218,255,.14)'; g.fillRect(x0 - 16, base, x1 - x0 + 32, 1);
      if (step === 0) {   // Seal: the list rises, then closes
        for (let i = 0; i < n; i++) {
          const h = maxH * D.bars[i] * ease(clamp(p * 1.5 - (i / n) * 0.5, 0, 1));
          g.fillStyle = 'rgba(206,192,255,.78)'; g.fillRect(bx(i) - wid / 2, base - h, wid, h);
        }
        const q = ease(clamp((p - 0.5) / 0.5, 0, 1));
        if (q > 0) { bracket(x0 - 16, base, maxH, q, 1); bracket(x1 + 16, base, maxH, q, -1); }
        lab(D.holders ? fmt(D.holders) + ' holders, sealed with their tickets' : 'every holder, sealed with their tickets', ly);
      } else if (step === 1) {   // Fingerprint: the list folds into its hash
        for (let i = 0; i < n; i++) {
          const h = maxH * D.bars[i] * (1 - e), x = bx(i) + (W / 2 - bx(i)) * e * 0.9;
          g.fillStyle = 'rgba(206,192,255,' + (0.78 * (1 - e) + 0.08) + ')'; g.fillRect(x - wid / 2, base - h, wid, Math.max(1, h));
        }
        const q = clamp((p - 0.25) / 0.75, 0, 1);
        g.textAlign = 'center'; g.fillStyle = C.silver;
        if (D.hash) {
          const sh = D.hash.slice(0, Math.round(64 * q));
          g.font = mono + 'px ' + F.mono;
          g.fillText(sh.slice(0, 32), W / 2, H * 0.4); g.fillText(sh.slice(32), W / 2, H * 0.4 + mono * 1.6);
        } else { g.globalAlpha = q; g.font = Math.round(mono * 1.5) + 'px ' + F.mono; g.fillText('SHA-256(list)', W / 2, H * 0.44); g.globalAlpha = 1; }
        lab(D.hash ? 'the fingerprint, public from the lock' : 'published before any randomness exists', ly);
      } else if (step === 2) {   // Roll: a public beacon gives one number
        if (D.hash) { g.globalAlpha = 1 - 0.5 * e; g.font = Math.round(mono * 0.9) + 'px ' + F.mono; g.fillStyle = C.haze; g.textAlign = 'center'; g.fillText(D.hash.slice(0, 12) + '…' + D.hash.slice(-6), W / 2, H * 0.4 - H * 0.26 * e); g.globalAlpha = 1; }
        const cx = W / 2, cy = H * 0.47, r0 = Math.min(W, H) * 0.06;
        for (let j = 0; j < 3; j++) {
          const a = (t / 1700 + j / 3) % 1;
          g.strokeStyle = 'rgba(188,169,255,' + (1 - a) * 0.55 * e + ')'; g.lineWidth = 1;
          g.beginPath(); g.arc(cx, cy, r0 + a * r0 * 3.2, 0, 2 * Math.PI); g.stroke();
        }
        g.fillStyle = 'rgba(142,108,255,' + 0.95 * e + ')'; g.beginPath(); g.arc(cx, cy, r0 * 0.55, 0, 2 * Math.PI); g.fill();
        const locked = p >= 0.9;
        let s = '';
        if (locked) s = D.rand ? D.rand.slice(0, 24) + '…' : 'one random number';
        else { let z = Math.imul(Math.floor(t / 90) | 0, 2654435761) | 1; for (let i = 0; i < 24; i++) { z ^= z << 13; z ^= z >>> 17; z ^= z << 5; s += '0123456789abcdef'[z & 15]; } }
        g.font = locked && !D.rand ? 'italic ' + Math.round(mono * 1.4) + 'px ' + F.serif : mono + 'px ' + F.mono;
        g.fillStyle = locked ? C.silver : 'rgba(188,169,255,.55)'; g.textAlign = 'center';
        g.fillText(s, cx, cy + r0 * 4.6);
        lab(D.round ? 'drand round ' + fmt(D.round) : 'drand, thirty seconds after the lock', ly);
      } else if (step === 3) {   // Collapse: the roll points at one ticket
        const fin = ease(clamp(p / 0.3, 0, 1)), q = clamp((p - 0.12) / 0.78, 0, 1), wx = bx(D.win), back = x0 + (x1 - x0) * 0.22;
        const nx = q < 0.4 ? x0 + (x1 - x0) * ease(q / 0.4) : q < 0.7 ? x1 + (back - x1) * ease((q - 0.4) / 0.3) : back + (wx - back) * ease((q - 0.7) / 0.3), done = q >= 1;
        for (let i = 0; i < n; i++) {
          const h = maxH * D.bars[i], win = done && i === D.win;
          g.fillStyle = win ? C.gold : 'rgba(206,192,255,' + (done ? 0.16 : 0.5) * fin + ')';
          if (win) { g.shadowColor = C.gold; g.shadowBlur = 18; }
          g.fillRect(bx(i) - Math.max(wid, win ? 3 : 0) / 2, base - h, Math.max(wid, win ? 3 : 0), h);
          g.shadowBlur = 0;
        }
        if (fin > 0.4) { g.fillStyle = C.gold; g.fillRect(nx - 0.5, base - maxH - 30, 1, maxH + 40); g.beginPath(); g.arc(nx, base - maxH - 30, 3.5, 0, 2 * Math.PI); g.fill(); }
        lab(D.ticket != null && D.total ? 'ticket ' + compact(tok(D.ticket)) + ' of ' + compact(tok(D.total)) : 'one ticket, each as likely as any other', ly, done ? C.silver : C.haze);
      } else {   // Pay: the pot goes to that line
        const wx = bx(D.win), hw = maxH * D.bars[D.win], top = base - hw - (base - hw - H * 0.24) * e, ww = Math.max(wid, 3);
        for (let i = 0; i < n; i++) { if (i === D.win) continue; const h = maxH * D.bars[i]; g.fillStyle = 'rgba(206,192,255,' + 0.16 * (1 - 0.5 * e) + ')'; g.fillRect(bx(i) - wid / 2, base - h, wid, h); }
        const gr = g.createLinearGradient(0, top, 0, base);
        gr.addColorStop(0, 'rgba(243,197,110,.15)'); gr.addColorStop(1, C.gold);
        g.shadowColor = C.gold; g.shadowBlur = 22; g.fillStyle = gr; g.fillRect(wx - ww / 2, top, ww, base - top); g.shadowBlur = 0;
        g.globalAlpha = clamp((p - 0.35) / 0.4, 0, 1);
        g.font = Math.round(clamp(W * 0.075, 26, 46)) + 'px ' + F.serif; g.fillStyle = C.gold; g.textAlign = 'center';
        g.fillText(D.prize ? '+' + sol(D.prize) + ' SOL' : cap1(shareTxt()), clamp(wx, W * 0.28, W * 0.72), H * 0.17);
        g.globalAlpha = 1;
        lab(D.paid ? 'paid on Solana, ' + short(D.paid.sig) : 'to that one wallet, on Solana', ly);
      }
    }
    lis.forEach((li, i) => li.querySelector('button').addEventListener('click', () => go(i, true)));
    const ro = new ResizeObserver(size);
    ro.observe(cv);
    const io = new IntersectionObserver((es) => { seen = es[0].isIntersecting; if (seen) go(step, false); }, { threshold: 0.25 });
    io.observe(cv);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { if (!dead) draw(performance.now()); });
    go(0, false);
    return { setData, values, stop() { dead = true; ro.disconnect(); io.disconnect(); } };
  }

  // ---- how it picks, as a wheel: the last real draw's list, every holder a slice as wide as their
  // tickets, in the list's order, so ticket t sits t / (all tickets) of the way round. It spins once
  // when it comes into view and stops with the winning ticket under the pointer. Before the first
  // draw it shows an example, and says so.
  const NOWHEEL = { setData() {}, stop() {} };
  function makeWheel() {
    const cv = byId('wheelCv'), g = cv.getContext('2d'), re = byId('wheelRe'), note = byId('wheelV');
    const off = document.createElement('canvas'), og = off.getContext('2d'), TAU = 2 * Math.PI, SPIN = 3800;
    const PAL = ['rgba(188,169,255,.9)', 'rgba(142,108,255,.75)', 'rgba(188,169,255,.45)'];
    const EX = (() => {   // made-up holders for the example
      let s = 7;
      const r = () => (s = (s * 16807) % 2147483647) / 2147483647, f = [];
      for (let i = 0; i < 26; i++) f.push(0.25 + 3 * Math.pow(r(), 2.2));
      const tot = f.reduce((a, v) => a + v, 0), cum = [0];
      for (const v of f) cum.push(cum[cum.length - 1] + v / tot);
      cum[cum.length - 1] = 1;
      return { cum, win: 9, at: cum[9] + (cum[10] - cum[9]) * 0.4, who: null };
    })();
    let D = EX, W = 0, dpr = 1, dead = false, seen = false, ready = false, played = false, run = false;
    let phase = still ? 'done' : 'idle', t0 = 0, doneAt = -1e9, last = -1, knockAt = -1e9;
    const R = () => ({ c: W / 2, r1: W * 0.44, r0: W * 0.31 });
    const end = () => TAU * (4 - D.at);   // three turns, then the landing spot under the pointer
    const rot = (t) => (phase === 'idle' ? 0 : phase === 'done' ? end() : end() * (1 - Math.pow(1 - clamp((t - t0) / SPIN, 0, 1), 4)));
    const under = (phi) => stripAt(D.cum, (((-phi / TAU) % 1) + 1) % 1);
    function paintOff() {   // the wheel itself, drawn once and turned each frame
      const S = Math.round(W * dpr), c = S / 2, r1 = S * 0.44, r0 = S * 0.31, n = D.cum.length - 1;
      if (!S) return;
      off.width = S; off.height = S;
      og.clearRect(0, 0, S, S);
      for (let i = 0; i < n; i++) {
        let a0 = D.cum[i] * TAU, a1 = D.cum[i + 1] * TAU;
        if (a1 - a0 > 0.03) { a0 += 0.005; a1 -= 0.005; }   // a hairline between slices wide enough to keep one
        if (a1 <= a0) continue;
        og.fillStyle = PAL[i % 3];
        og.beginPath(); og.arc(c, c, r1, a0 - Math.PI / 2, a1 - Math.PI / 2); og.arc(c, c, r0, a1 - Math.PI / 2, a0 - Math.PI / 2, true); og.closePath(); og.fill();
      }
    }
    function slice(k, phi, r0, r1) {
      const { c } = R(), a0 = D.cum[k] * TAU + phi - Math.PI / 2, a1 = Math.max(D.cum[k + 1] * TAU + phi - Math.PI / 2, a0 + 0.006);
      g.beginPath(); g.arc(c, c, r1, a0, a1); g.arc(c, c, r0, a1, a0, true); g.closePath();
    }
    function draw(t) {
      if (!W) return;
      const { c, r1, r0 } = R(), phi = rot(t), q = phase === 'done' ? clamp((t - doneAt) / 500, 0, 1) : 0;
      g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, W);
      g.save(); g.translate(c, c); g.rotate(phi); g.drawImage(off, -c, -c, W, W); g.restore();
      const k = under(phi);
      if (phase === 'spin') {   // the slice at the pointer lights up as it goes by
        if (k !== last) { if (last >= 0) knockAt = t; last = k; }
        g.fillStyle = 'rgba(255,255,255,.5)'; slice(k, phi, r0, r1); g.fill();
      }
      if (q > 0) {   // stopped: the rest dims and the winning slice turns gold
        g.fillStyle = 'rgba(11,9,22,' + (0.55 * q).toFixed(3) + ')';
        g.beginPath(); g.arc(c, c, r1 + 1, 0, TAU); g.arc(c, c, r0 - 1, TAU, 0, true); g.fill();
        g.save(); g.shadowColor = C.gold; g.shadowBlur = 22 * q; g.fillStyle = C.gold; slice(D.win, phi, r0 - 3 * q, r1 + 9 * q); g.fill(); g.restore();
      }
      // the pointer, knocked a little by every slice edge that passes it
      const kn = phase === 'spin' ? 0.3 * Math.exp(-(t - knockAt) / 70) : 0;
      g.save(); g.translate(c, c - r1 - W * 0.032); g.rotate(-kn);
      g.fillStyle = C.gold; g.beginPath(); g.moveTo(-W * 0.028, -W * 0.018); g.lineTo(W * 0.028, -W * 0.018); g.lineTo(0, W * 0.046); g.closePath(); g.fill();
      g.restore();
      if (q > 0) {   // the middle: whose slice it is
        g.globalAlpha = q; g.textAlign = 'center'; g.textBaseline = 'middle';
        if (D.who) {
          g.font = Math.round(W * 0.052) + 'px ' + F.mono; g.fillStyle = C.gold; g.fillText(short(D.who), c, c - W * 0.02);
          g.font = Math.round(W * 0.036) + 'px ' + F.sans; g.fillStyle = C.haze; g.fillText('won', c, c + W * 0.052);
        } else { g.font = 'italic ' + Math.round(W * 0.06) + 'px ' + F.serif; g.fillStyle = C.haze; g.fillText('example', c, c); }
        g.globalAlpha = 1;
      }
    }
    function frame(t) {
      if (dead) { run = false; return; }
      if (phase === 'spin' && t - t0 >= SPIN) { phase = 'done'; doneAt = t; if (re) re.hidden = false; }
      draw(t);
      if (phase === 'spin' || (phase === 'done' && t - doneAt < 600)) requestAnimationFrame(frame);
      else run = false;
    }
    function play() {
      if (dead) return;
      if (still) { draw(performance.now()); return; }   // no spin: straight to where it stopped
      phase = 'spin'; t0 = performance.now(); last = -1; played = true;
      if (re) re.hidden = true;
      if (!run) { run = true; requestAnimationFrame(frame); }
    }
    function setData(d, h) {
      const w = d && d.winners && d.winners[0];
      if (!d || !h || !h.holders.length || !w || w.ticket == null) {
        D = EX;
        setText(note, d ? 'The last draw’s list didn’t load, so this is an example with made-up holders.'
          : 'An example with made-up holders. ' + (live() ? 'After the first draw, this shows the real one.' : 'After launch, this shows the last real draw.'));
      } else {
        const hs = h.holders, tot = h.total || 1n, cum = new Array(hs.length + 1);
        let acc = 0n;
        cum[0] = 0;
        for (let i = 0; i < hs.length; i++) { acc += hs[i].tickets; cum[i + 1] = Number((acc * 1000000n) / tot) / 1e6; }
        const f = Number((BigInt(w.ticket) * 1000000n + 500000n) / tot) / 1e6;   // the middle of the winning ticket
        let win = hs.findIndex((x) => x.owner === w.owner);
        if (win < 0) win = stripAt(cum, f);
        const pad = (cum[win + 1] - cum[win]) * 0.02;
        D = { cum, win, at: clamp(f, cum[win] + pad, cum[win + 1] - pad), who: w.owner };
        setText(note, 'This is the last draw: ' + fmt(d.holders) + ' holders, ' + compact(tok(h.total)) + ' tickets. The roll landed on ticket ' + compact(tok(w.ticket)) + ', in ' + short(w.owner) + '’s slice.');
      }
      ready = true; played = false; phase = still ? 'done' : 'idle';
      if (re) re.hidden = true;
      paintOff();
      if (seen) play(); else draw(performance.now());
    }
    function size() {
      if (dead) return;
      dpr = Math.min(2, window.devicePixelRatio || 1);
      W = cv.clientWidth;
      cv.width = Math.round(W * dpr); cv.height = Math.round(W * dpr);
      paintOff(); draw(performance.now());
    }
    const again = () => { if (ready) play(); };
    if (re) re.addEventListener('click', again);
    cv.addEventListener('click', again);
    const ro = new ResizeObserver(size);
    ro.observe(cv);
    const io = new IntersectionObserver((es) => { seen = es[0].isIntersecting; if (seen && ready && !played) play(); }, { threshold: 0.45 });
    io.observe(cv);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { if (!dead) draw(performance.now()); });
    return { setData, stop() { dead = true; ro.disconnect(); io.disconnect(); } };
  }

  // ---- observations: the last collapse with its spectrum, then the log
  const tag = (d) => (d.test ? '<span class="tag test">Test, set by hand' + (d.status === 'paid' ? ', paid' : '') + '</span>' : d.status === 'paid' ? '<span class="tag paid">Paid</span>' : d.status === 'drawn' ? '<span class="tag wait">Payout pending</span>'
    : d.status === 'committed' ? '<span class="tag live">Measuring</span>' : '<span class="tag off">Skipped</span>');
  // every holder as a band as wide as their tickets; the winner in gold
  function paintStrip(cv, h, owner, hover) {
    const W = cv.clientWidth, H = cv.clientHeight, dpr = Math.min(2, window.devicePixelRatio || 1);
    if (!W || !H) return [];
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    const g = cv.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    const hs = h.holders, cum = new Array(hs.length + 1);
    cum[0] = 0;
    let acc = 0n;
    for (let i = 0; i < hs.length; i++) { acc += hs[i].tickets; cum[i + 1] = Number((acc * 1000000n) / (h.total || 1n)) / 1e6; }
    let win = -1;
    for (let i = 0; i < hs.length; i++) {
      if (owner && hs[i].owner === owner) { win = i; continue; }
      const x0 = cum[i] * W, w = (cum[i + 1] - cum[i]) * W;
      g.fillStyle = i === hover ? '#FFFFFF' : ['rgba(188,169,255,.9)', 'rgba(142,108,255,.75)', 'rgba(188,169,255,.45)'][i % 3];
      g.fillRect(x0, H * 0.14, w > 2.5 ? w - 1 : Math.max(w, 0.5), H * 0.72);
    }
    if (win >= 0) {
      const x0 = cum[win] * W, w = Math.max((cum[win + 1] - cum[win]) * W, 3);
      g.shadowColor = C.gold; g.shadowBlur = 16; g.fillStyle = C.gold; g.fillRect(x0, 0, w, H); g.shadowBlur = 0;
    }
    return cum;
  }
  // which band of a painted strip is under the pointer
  function stripAt(cum, f) {
    let lo = 0, hi = cum.length - 2;
    while (lo < hi) { const m = (lo + hi) >> 1; if (cum[m + 1] <= f) lo = m + 1; else hi = m; }
    return lo;
  }
  let tape = null, hoverIx = -1, cum = [], needleIo = null;
  async function renderLast() {
    const d = lastDrawn(), body = byId('lastBody');
    if (!body || net === 'wait') return;
    if (!d) {
      body.dataset.id = '';
      setHtml(body, '<p class="empty">' + (live() ? 'No collapse yet. The first lands when the timer runs out.' : 'Nothing measured yet. The first collapse comes right after launch.') + '</p>');
      return;
    }
    if (body.dataset.id === d.id) {
      const st = byId('lastSt');
      if (st) setHtml(st, tag(d));
      setHtml(byId('lastPay'), paidSig(d) ? txLink(paidSig(d), 'Solscan') : 'Not paid yet');
      return;
    }
    body.dataset.id = d.id;
    const w = d.winners[0], a = at(d);
    body.innerHTML = '<div class="last-top"><div><div class="lt-when">' + (d.test ? 'Test draw, ' + ago(a) + '. The winner was set by hand, not drawn.' : 'Collapsed ' + ago(a)) + '</div><div class="lt-addr">' + esc(w.owner) + '</div></div>'
      + '<div class="lt-won">' + (d.prizeLamports ? sol(d.prizeLamports) : '—') + '<small>SOL</small></div></div>'
      + '<div class="facts"><div><span>Holders in the list</span><b>' + fmt(d.holders) + '</b></div>'
      + '<div><span>Winner’s hold bonus</span><b>' + (w.tickets && w.amount ? Pick.multiplier(w.amount, w.tickets, d.rule).toFixed(2) + '×' : '—') + '</b></div>'
      + '<div><span>drand round</span><b>' + (d.round != null ? fmt(d.round) : '—') + '</b></div>'
      + '<div><span>Status</span><b id="lastSt">' + tag(d) + '</b></div>'
      + '<div><span>Payout</span><b id="lastPay">' + (paidSig(d) ? txLink(paidSig(d), 'Solscan') : 'Not paid yet') + '</b></div>'
      + '<a href="/verify#' + esc(d.id) + '">' + (d.test ? 'Its record' : 'Re-run this draw') + '</a></div>'
      + '<div class="spec"><div class="spec-h"><span>The list: every holder, as wide as their tickets. Gold is ' + (d.test ? 'the wallet set as the winner.' : 'the winning ticket.') + '</span></div>'
      + '<div class="tape" id="tape"><canvas id="tapeCv" role="img" aria-label="Every holder in the draw as a band as wide as their tickets, the winner in gold"></canvas>'
      + '<div class="needle" id="needle" hidden><span id="needleLbl"></span></div><div class="tip" id="tip" hidden></div></div>'
      + '<div class="axis"><span>Ticket 0</span><span id="tapeTotal"></span></div></div>';
    bindTape();
    const h = await holdersOf(d.id);
    if (body.dataset.id !== d.id || !body.isConnected) return;
    if (!h) { setText(byId('tapeTotal'), 'List unavailable'); return; }
    tape = { h, owner: w.owner, ticket: BigInt(w.ticket || 0) };
    setText(byId('tapeTotal'), fmt(tok(h.total)) + ' tickets');
    paintTape();
    if (w.ticket == null) return;   // a test draw has no winning ticket
    const n = byId('needle'), pc = Number((tape.ticket * 1000000n) / h.total) / 1e4;
    n.hidden = false; n.style.setProperty('--x', pc + '%');
    setText(byId('needleLbl'), 'Ticket ' + fmt(tok(tape.ticket)));
    const tw = byId('tape').clientWidth, lw = byId('needleLbl').offsetWidth;
    n.classList.toggle('r', (pc / 100) * tw + lw + 16 > tw);   // the label goes left of the needle when it would run off
    if (!still && needleIo) needleIo.observe(byId('tape'));
  }
  let howKey = '';
  async function renderHow() {   // the five steps, with the last real draw's numbers
    if (!byId('howCv') || net === 'wait') return;
    const d = lastReal(), key = d ? d.id + d.status : 'none', h0 = how;
    if (key === howKey) return;
    howKey = key;
    if (!d) { how.setData(null); how.values(null); wheel.setData(null); return; }
    how.values(d, null);
    const [h, full] = await Promise.all([holdersOf(d.id), fullDraw(d.id)]);
    if (howKey !== key || how !== h0) return;
    how.setData(d, h, full); how.values(d, h); wheel.setData(d, h);
  }
  function paintTape() { const cv = byId('tapeCv'); if (cv && tape) cum = paintStrip(cv, tape.h, tape.owner, hoverIx); }
  function bindTape() {
    const cv = byId('tapeCv'), tip = byId('tip');
    cv.addEventListener('pointermove', (e) => {
      if (!tape || cum.length < 2) return;
      const r = cv.getBoundingClientRect(), i = stripAt(cum, (e.clientX - r.left) / r.width), hd = tape.h.holders[i];
      if (!hd) return;
      if (i !== hoverIx) { hoverIx = i; paintTape(); }
      tip.hidden = false;
      tip.style.left = clamp(e.clientX - r.left, 150, r.width - 150) + 'px';
      tip.textContent = holderLine(hd, tape.h.total, tape.h.rule) + (hd.owner === tape.owner ? '   winner' : '');
    });
    cv.addEventListener('pointerleave', () => { hoverIx = -1; tip.hidden = true; paintTape(); });
  }

  function renderDraws() {
    const ds = drawsList(), el = byId('drawsBody');
    if (!el || net === 'wait') return;
    setText(byId('logNote'), ds.length ? 'The latest ' + ds.length + ', newest first' : '');
    if (!ds.length) {
      setHtml(el, '<p class="empty">' + (live() ? 'The first measurement is sealed when the timer runs out.' : 'Every measurement will be listed here with its list, its drand round and its payout.') + '</p>');
      return;
    }
    setHtml(el, '<table class="tbl"><thead><tr><th>When</th><th class="r hide-s">Holders</th><th class="r hide-m">drand round</th><th>Collapsed to</th><th class="r">Prize</th><th class="hide-s">Status</th><th class="r"><span class="sr">Re-run</span></th></tr></thead><tbody>'
      + ds.map((d) => {
        const a = at(d), w = d.winners && d.winners[0];
        return '<tr><td class="t"><b>' + ago(a) + '</b></td>'
          + '<td class="r hide-s">' + fmt(d.holders) + '</td>'
          + '<td class="r hide-m mono">' + (d.round != null ? fmt(d.round) : '—') + '</td>'
          + (w ? '<td class="mono kt won">' + kh(w.owner) + '</td>' : '<td><span class="mut">' + (d.status === 'skipped' ? esc(d.reason || 'Skipped') : 'Measuring…') + '</span></td>')
          + '<td class="r">' + (d.prizeLamports ? sol(d.prizeLamports) + ' SOL' : '—') + (paidSig(d) ? '<small class="sub show-s">' + txLink(paidSig(d), 'paid, Solscan') + '</small>' : '') + '</td>'
          + '<td class="hide-s">' + tag(d) + (paidSig(d) ? ' ' + txLink(paidSig(d)) : '') + '</td>'
          + '<td class="r"><a href="/verify#' + esc(d.id) + '">Re-run</a></td></tr>';
      }).join('') + '</tbody></table>');
  }

  // ---- the holders: every wallet in the next draw right now, written as the state it is in until
  // the measurement, then listed with its tokens, hold time, tickets and chance
  const NOHP = { render() {}, stop() {} };
  function makeHolders() {
    const find = byId('hFind'), more = byId('hMore'), cv = byId('hTape'), tipEl = byId('hTip');
    let shown = 50, q = '', hoverI = -1, cumH = [], dead = false, lastTable = '';
    const share = (h, L) => Number((h.tickets * 100000000n) / (L.total || 1n)) / 1e8;
    const amp = (p) => { const a = Math.sqrt(p); return a >= 0.995 ? '1' : a >= 0.1 ? a.toFixed(2) : a.toFixed(3); };
    // the cloud: every wallet round the pot. Pointing at one names it; clicking it finds it in the list.
    const cloud = FX.cloud(byId('hCloud'), byId('hCloudTip'), {
      label: (h) => '#' + h.rank + '   ' + short(h.owner) + (LIVE ? '   ' + pct(share(h, LIVE)) + ' a draw' : ''),
      onPick: (h) => {
        find.value = h.owner; q = h.owner; shown = 50; render();
        byId('hFindBox').scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'start' });
      },
    });
    function paint() { if (LIVE && LIVE.rows.length && !byId('hSpec').hidden) cumH = paintStrip(cv, { holders: LIVE.rows, total: LIVE.total }, null, hoverI); }
    find.addEventListener('input', () => { q = find.value.trim(); shown = 50; render(); });
    more.addEventListener('click', () => { shown += 250; render(); });
    cv.addEventListener('pointermove', (e) => {
      if (!LIVE || cumH.length < 2) return;
      const r = cv.getBoundingClientRect(), i = stripAt(cumH, (e.clientX - r.left) / r.width), h = LIVE.rows[i];
      if (!h) return;
      if (i !== hoverI) { hoverI = i; paint(); }
      tipEl.hidden = false;
      tipEl.style.left = clamp(e.clientX - r.left, 160, r.width - 160) + 'px';
      tipEl.textContent = '#' + h.rank + '   ' + short(h.owner) + '   ' + compact(tok(h.amount)) + ' tokens   ' + mult(h, LIVE.rule).toFixed(2) + '×   ' + pct(share(h, LIVE));
    });
    cv.addEventListener('pointerleave', () => { hoverI = -1; tipEl.hidden = true; paint(); });
    const ro = new ResizeObserver(() => paint());
    ro.observe(byId('hTapeBox'));
    function render() {
      if (dead) return;
      const L = liveSt === 'ok' ? LIVE : null, rows = L ? L.rows : [], min = compact(cfg().minHold);
      setText(byId('hN'), L ? fmt(rows.length) : '—');
      setText(byId('hT'), L ? compact(tok(L.total)) : '—');
      let meta;
      if (liveSt === 'wait') meta = 'Reading the holders…';
      else if (liveSt === 'missing') meta = 'This copy of the site has no live data. The holder list shows on the live site.';
      else if (liveSt === 'off') meta = liveWhy === 'no_mint' ? 'The holder list shows once the CA is set.' : 'The holder list isn’t connected yet.';
      else if (liveSt === 'down') meta = 'Couldn’t read the holders just now. Trying again in a minute.';
      else meta = 'CA ' + short(L.mint) + ', read from Solana ' + ago(L.at) + (L.stale ? ' (the last read; Solana didn’t answer just now)' : '') + ' and refreshed every minute. '
        + (L.hist && L.hist.have ? 'Hold times come from each wallet’s own buys, sells and transfers on Solana'
          + (L.hist.have < L.hist.of ? ' (read for ' + fmt(L.hist.have) + ' of ' + fmt(L.hist.of) + ' wallets so far; the rest are being read now and count from 1× until then).' : '.')
          : L.hist ? 'Each wallet’s hold time is being read from its history on Solana; until then everyone counts from 1×.'
          : L.prev ? 'Hold times carry over from the last list.' : 'No list has been sealed yet, so everyone starts at 1×.');
      setText(byId('hMeta'), meta);
      byId('hSpec').hidden = !rows.length;
      byId('hFindBox').hidden = !rows.length;
      if (byId('hCloudBox')) byId('hCloudBox').hidden = !rows.length || !cloud;
      if (cloud && rows.length) cloud.setData(rows, L.total, L.at);
      setText(byId('hTapeR'), L && rows.length ? fmt(tok(L.total)) + ' tickets' : '');
      // the list
      const box = byId('hList');
      let table;
      if (!L) table = '';
      else if (!rows.length) table = '<p class="empty">No wallet holds ' + min + '+ yet. The first one to does, at once.</p>';
      else {
        const exact = ADDR.test(q) ? L.byOwner.get(q) : null, list = q ? rows.filter((h) => h.owner.includes(q)) : rows, top = share(rows[0], L);
        if (cloud) cloud.mark(exact ? exact.owner : null);
        if (q && ADDR.test(q)) setText(byId('hFound'), exact ? '#' + exact.rank + ' of ' + fmt(rows.length) + ': ' + pct(share(exact, L)) + ' a draw, about ' + pct(daily(share(exact, L))) + ' a day.' : 'Not in the next draw. It needs ' + min + '+ tokens, in a wallet; pools, the bonding curve, the pot and excluded wallets never enter.');
        else setText(byId('hFound'), q ? plural(list.length, 'match', 'matches') + '.' : '');
        table = !list.length ? '' : '<table class="tbl"><thead><tr><th class="n">#</th><th>Wallet</th><th class="r">Tokens</th><th class="r hide-s">Held</th><th class="r hide-s">Bonus</th><th class="r hide-m">Tickets</th><th class="r">Chance per draw</th></tr></thead><tbody>'
          + list.slice(0, shown).map((h) => {
            const p = share(h, L);
            return '<tr' + (exact === h ? ' class="me"' : '') + '><td class="n">' + h.rank + '</td>'
              + '<td class="mono kt"><a href="https://solscan.io/account/' + encodeURIComponent(h.owner) + '" target="_blank" rel="noopener" title="' + esc(h.owner) + '">' + kh(h.owner) + '</a></td>'
              + '<td class="r">' + compact(tok(h.amount)) + '</td>'
              + '<td class="r hide-s">' + heldWords(heldDays(h, L.rule)) + '</td>'
              + '<td class="r hide-s">' + mult(h, L.rule).toFixed(2) + '×</td>'
              + '<td class="r hide-m">' + compact(tok(h.tickets)) + '</td>'
              + '<td class="r pc">' + pct(p) + '<small class="sub">' + (p >= 0.5 ? pct(daily(p)) + ' a day' : '1 in ' + fmt(Math.max(1, Math.round(1 / p)))) + '</small><span class="pb" style="--w:' + (100 * p / (top || 1)).toFixed(1) + '%"></span></td></tr>';
          }).join('') + '</tbody></table>';
        more.hidden = list.length <= shown;
        setText(more, list.length - shown > 250 ? 'Show 250 more' : 'Show all ' + fmt(list.length));
      }
      if (!L || !rows.length) { more.hidden = true; setText(byId('hFound'), ''); }
      if (table !== lastTable) { lastTable = table; box.innerHTML = table; }
      // who was left out, and why
      let out = '';
      if (L) {
        const c = L.counts || {}, bits = [];
        if (c.belowMin) bits.push(plural(c.belowMin, 'wallet holds', 'wallets hold') + ' under ' + compact(L.minHold));
        if (c.programs) bits.push(plural(c.programs, 'program account', 'program accounts') + ' (the pool, the bonding curve and the like)');
        if (c.excluded) bits.push(plural(c.excluded, 'excluded wallet', 'excluded wallets') + ' (the pot and any the dev set apart)');
        out = (bits.length ? 'Not in the draw: ' + andList(bits) + '. ' : '') + 'This is the list as it stands now: buys, sells and transfers change it until it is sealed when the timer runs out. ' + sellWords(L.rule && L.rule.sell);
      }
      setText(byId('hOut'), out);
      paint();
    }
    return { render, stop() { dead = true; ro.disconnect(); if (cloud) cloud.stop(); } };
  }

  // ---- words that come from the settings
  function renderSettings() {
    const c = cfg(), m = everyMin(), has = !!c.mint;
    $$('[data-min]').forEach((e) => setText(e, compact(c.minHold)));
    $$('[data-times]').forEach((e) => setText(e, timesWords()));
    $$('[data-perday]').forEach((e) => setText(e, String(perDay())));
    $$('[data-max]').forEach((e) => setText(e, String(holdMax())));
    $$('[data-share-cap]').forEach((e) => setText(e, cap1(shareTxt())));
    $$('[data-sell]').forEach((e) => setText(e, sellWords(c.sellRule)));
    setText(byId('sellHint'), sellWords(c.sellRule));
    const hs = byId('heroSub');
    if (hs) {
      setHtml(hs, '<span>' + esc(everyWords()) + ',</span> <span>one holder takes ' + esc(c.prizePercent >= 100 ? 'the pot' : shareTxt()) + '.</span>');
      const u = m >= 60 ? (x) => +(x / 60).toFixed(1) + 'h' : (x) => pad(Math.round(x));
      setText(byId('rl1'), u(m / 3)); setText(byId('rl2'), u((2 * m) / 3)); setText(byId('rl3'), u(m));
    }
    setText(byId('caBtn'), has ? 'Copy CA' : 'CA soon');
    setText(byId('caText'), has ? (c.ticker ? '$' + c.ticker : '') : 'CA soon');
    // the coin's own picture from its metadata; the Collapse mark when there is none, or it won't load
    const ci = byId('caImg'), ICON = '/brand/collapse-icon.svg';
    if (ci) {
      if (!ci.dataset.fb) { ci.dataset.fb = '1'; ci.addEventListener('error', () => { if (ci.getAttribute('src') !== ICON) ci.setAttribute('src', ICON); }); }
      const pic = !S ? '' : has && /^(https:\/\/|\/)\S+$/.test(c.image || '') ? c.image : ICON;
      if (pic && ci.dataset.want !== pic) { ci.dataset.want = pic; ci.setAttribute('src', pic); }
      ci.hidden = !pic;
    }
    for (const b of [byId('caBtn'), byId('copyCa')]) if (b) b.setAttribute('aria-disabled', String(!has));
    const chart = has ? 'https://dexscreener.com/solana/' + encodeURIComponent(c.mint) : '#';
    if (byId('chart')) { byId('chart').setAttribute('aria-disabled', String(!has)); byId('chart').href = chart; }
    if (byId('fChart')) { byId('fChart').hidden = !has; byId('fChart').href = chart; }
    for (const x of [byId('xLink'), byId('fX')]) if (x) { x.hidden = !c.xUrl; if (c.xUrl) x.href = c.xUrl; }
  }
  async function copyCa(e) {
    const c = cfg();
    if (!c.mint) return;
    const b = e.currentTarget, el = b.id === 'copyCa' ? byId('caKey') : b, was = el.textContent;
    try { await navigator.clipboard.writeText(c.mint); el.textContent = 'Copied'; } catch (_) { el.textContent = 'Select it'; }
    b.classList.add('done');
    setTimeout(() => { el.textContent = was; b.classList.remove('done'); }, 1500);
  }

  // ---- re-run a measurement
  function step(ol, title) {
    const li = document.createElement('li');
    li.className = 'stp';
    li.innerHTML = '<div class="st wait" aria-hidden="true">…</div><div><h3>' + esc(title) + '</h3><div class="d">Checking…</div></div>';
    ol.appendChild(li);
    return {
      set(state, html) {
        const st = li.querySelector('.st');
        st.className = 'st ' + state;
        st.textContent = state === 'ok' ? '✓' : state === 'no' ? '×' : state === 'wait' ? '…' : '𝜓';
        li.querySelector('.d').innerHTML = html;
      },
    };
  }
  const kv = (rows) => '<div class="kv">' + rows.map(([k, v]) => '<span>' + esc(k) + '</span><span>' + v + '</span>').join('') + '</div>';
  const hexBytes = (h) => new Uint8Array(String(h).match(/../g).map((x) => parseInt(x, 16)));

  async function checkDrand(d) {
    let b = null;
    for (const base of DRAND.relays) {
      try { const r = await fetch(base + '/' + DRAND.hash + '/public/' + d.round); if (r.ok) { b = await r.json(); break; } } catch (_) { /* next relay */ }
    }
    if (!b || !b.signature) return { state: 'wait', html: 'Your browser couldn’t reach drand just now. Round ' + fmt(d.round) + ' at api.drand.sh should give this randomness:' + kv([['Randomness', esc(d.randomness || '—')]]) };
    const rand = String(b.randomness).toLowerCase(), hashOk = (await Pick.sha256Hex(hexBytes(b.signature))) === rand, same = rand === String(d.randomness).toLowerCase();
    let sig = null;
    try {
      const m = await import(DRAND.lib);
      const chain = new m.HttpCachingChain(DRAND.relays[0] + '/' + DRAND.hash);
      const info = await chain.info();
      sig = info && info.hash === DRAND.hash ? !!(await m.verifyBeacon(info, b, d.round)) : false;
    } catch (_) { sig = null; }
    const bad = !same || !hashOk || sig === false;
    return {
      state: bad ? 'no' : sig ? 'ok' : 'wait',
      html: (!same ? 'drand’s value for this round is not the one the draw used.' : !hashOk ? 'drand’s answer doesn’t hash to its own randomness.' : sig === false ? 'The round’s signature did not check out.'
        : sig ? 'Fetched from drand. Its threshold signature checks out against the League of Entropy’s key.' : 'Fetched from drand, and it matches. The signature checker didn’t load here.')
        + kv([['Randomness', esc(rand)], ['Signature', esc(String(b.signature).slice(0, 40)) + '…']]),
    };
  }

  let checkRun = 0;
  function checkHead(title, date) { byId('cTitle').innerHTML = esc(title) + '<em id="cDate">' + esc(date) + '</em>'; }
  async function showCheck(want) {
    if (!byId('cSteps')) return;
    const me = ++checkRun, ds = drawsList();
    const id = want || (lastDrawn() || ds[0] || {}).id;
    byId('cPicks').innerHTML = ds.map((d) => '<a href="/verify#' + esc(d.id) + '"' + (d.id === id ? ' class="on" aria-current="page"' : '') + '>' + ago(at(d)) + (d.test ? ', test' : '') + '</a>').join('');
    const ol = byId('cSteps');
    ol.innerHTML = '';
    if (!id) {
      checkHead('Nothing measured yet.', '');
      setText(byId('cSub'), live() ? 'The first measurement is sealed when the timer runs out. Come back after it to re-run it here.' : S ? 'Draws start when the coin launches. Every one of them can be re-run here.' : 'This copy of the site has no live data. Draws can be re-run on the live site once the coin launches.');
      return;
    }
    const a = idAt(id);
    checkHead('Re-run the measurement.', '');
    setText(byId('cSub'), 'Your browser repeats the measurement, step by step, with nothing taken on trust.');
    const d = await src.draw(id).catch(() => null);
    if (me !== checkRun) return;
    if (!d) { step(ol, 'That measurement can’t be found.').set('no', 'Pick one above.'); return; }

    const s1 = step(ol, 'The sealed list');
    const h = await holdersOf(d.id);
    if (me !== checkRun) return;
    if (!h) s1.set('no', 'The holder list couldn’t be loaded. Lists are kept for ' + (cfg().snapshotDays || 14) + ' days.');
    else {
      const hash = await Pick.sha256Hex(h.text);
      if (me !== checkRun) return;
      s1.set(hash === d.snapshotHash ? 'ok' : 'no', (hash === d.snapshotHash ? 'Its SHA-256 matches the fingerprint published at the lock.' : 'Its SHA-256 does not match the published fingerprint.') + kv([
        ['Fingerprint', esc(d.snapshotHash)], ['This file', esc(hash)],
        ['Holders', fmt(h.holders.length) + ', ' + compact(d.minHold) + '+ tokens each, ' + fmt(tok(h.total)) + ' tickets in all'],
        ['Locked', cap1(ago(d.committedAt)) + ', slot ' + fmt(d.slot)],
        ['File', '<span class="fr"><button class="copy" type="button" id="cpSnap">Copy</button><details><summary>Show</summary><pre>' + esc(h.text) + '</pre></details></span>']]));
      byId('cpSnap').addEventListener('click', async (e) => {
        const b = e.currentTarget;
        try { await navigator.clipboard.writeText(h.text); b.textContent = 'Copied'; setTimeout(() => { b.textContent = 'Copy'; }, 1500); }
        catch (_) { b.textContent = 'Copying is blocked here. Open Show and select it.'; }
      });
    }

    if (d.test) {   // nothing to re-run: the winner was set by hand
      step(ol, 'Not a real draw').set('no', 'This was a test: the winner was set by hand in the admin panel, not drawn by drand. Test draws never count for hold times.');
      const ws = d.winners || [], s5 = step(ol, 'Paid');
      if (ws.length) s5.set(ws.every((w) => w.paid) ? 'ok' : 'wait', ws.map((w) => esc(w.owner) + ': ' + (w.paid ? sol(w.paid.lamports) + ' SOL, <a href="https://solscan.io/tx/' + encodeURIComponent(w.paid.sig) + '" target="_blank" rel="noopener">transaction</a>' : 'not paid')).join('<br>'));
      return;
    }
    const fromChain = !!(h && h.meta && h.meta.hold === 'chain');
    const sH = step(ol, fromChain ? 'Hold times, from Solana' : 'Hold time carried over');
    if (!h) sH.set('wait', 'Needs the list first.');
    else if (!h.rule) sH.set('ok', 'This list counts tokens only, with no hold bonus.');
    else if (fromChain) {
      sH.set('chain', 'Each wallet’s hold time was read from its own history on Solana (its buys, sells and transfers of the coin) when this list was sealed. '
        + 'It is written into the list above, so it was fixed before the roll. Re-reading that history takes a Helius key, so it isn’t re-run here.'
        + kv([['Rule', '+' + h.rule.perDay / 1000 + '× per day held, up to ' + h.rule.max + '×. Buys start at 1×. ' + sellWords(h.rule.sell)],
          ['Read from Solana', d.holdFromChain != null ? fmt(d.holdFromChain) + ' of ' + fmt(h.holders.length) + ' wallets; the rest carried over from the last list' : fmt(h.holders.length) + ' wallets']]));
    }
    else if (!h.meta.prev || h.meta.prev === '-') sH.set('ok', 'The first measurement on record: every holder starts at 1×.' + kv([['Rule', '+' + h.rule.perDay / 1000 + '× per day held, up to ' + h.rule.max + '×']]));
    else {
      const ph = await holdersOf(h.meta.prev);
      if (me !== checkRun) return;
      if (!ph) sH.set('wait', 'The previous list (' + esc(h.meta.prev) + ') is no longer kept, so the carried hold times can’t be rechecked here.');
      else {
        const steps = Math.max(1, Math.round((idAt(d.id) - idAt(h.meta.prev)) / (h.rule.every * 60000))), pm = new Map(ph.holders.map((x) => [x.owner, x]));
        let bad = 0, first = null;
        for (const x of h.holders) if (Pick.carry(pm.get(x.owner), x.amount, steps, h.rule) !== x.weight) { bad++; if (!first) first = x.owner; }
        sH.set(bad ? 'no' : 'ok', (bad ? fmt(bad) + ' holders’ hold times don’t follow from the previous list (first: ' + esc(short(first)) + ').' : 'Every holder’s hold time follows from the list before it, by the rule.')
          + kv([['Rule', '+' + h.rule.perDay / 1000 + '× per day held, up to ' + h.rule.max + '×. Buys start at 1×. ' + sellWords(h.rule.sell) + ' Dropping out resets.'],
            ['Previous list', '<a href="/verify#' + esc(h.meta.prev) + '">' + esc(h.meta.prev) + '</a>'], ['Holders checked', fmt(h.holders.length)]]));
      }
    }

    const lead = d.lead || DRAND.lead, s2 = step(ol, 'Locked before the roll');
    if (d.afterRound == null) s2.set('wait', 'drand’s round hasn’t been noted yet.');
    else if (d.round == null) s2.set('wait', 'Waiting for drand round ' + fmt(d.afterRound + lead) + ', due within a minute.');
    else {
      const ok = d.round === d.afterRound + lead && timeOf(d.round) > d.committedAt;
      s2.set(ok ? 'ok' : 'no', (ok ? 'Round ' + fmt(d.round) + ' came out ' + Math.round((timeOf(d.round) - d.committedAt) / 1000) + ' s after the lock.' : 'The round used is not the one the rule gives.')
        + kv([['Round at the lock', fmt(d.afterRound)], ['Round used', fmt(d.round) + ', ' + Math.round((timeOf(d.round) - d.committedAt) / 1000) + ' s after the lock']]));
    }

    const s3 = step(ol, d.round != null ? 'drand round ' + fmt(d.round) : 'The roll');
    if (d.round == null) s3.set('wait', 'Not out yet.');
    else { const r = await checkDrand(d); if (me !== checkRun) return; s3.set(r.state, r.html); }

    const s4 = step(ol, 'The collapse');
    if (!h || !d.randomness || d.round == null) s4.set('wait', 'Needs the list and the roll first.');
    else {
      const mine = await Pick.pickWinners({ snapshotHash: d.snapshotHash, round: d.round, randomnessHex: d.randomness, holders: h.holders, count: d.winnersWanted || 1 });
      if (me !== checkRun) return;
      const same = mine.length === (d.winners || []).length && mine.every((w, i) => w.owner === d.winners[i].owner);
      const x = mine[0] ? Number((BigInt(mine[0].ticket) * 1000000n) / h.total) / 1e4 : 0;
      s4.set(same ? 'ok' : 'no', (same ? 'Re-running it here collapses to the same wallet.' : 'Re-running it here gives a different result.')
        + '<div class="mt"><canvas class="mini" id="miniTape" role="img" aria-label="The holders as bands, the winner in gold, a needle on the winning ticket"></canvas><i class="needle' + (still ? '' : ' go') + '" style="--x:' + x + '%"></i></div>'
        + kv(mine.map((w, i) => ['Winner' + (mine.length > 1 ? ' ' + (i + 1) : ''), esc(w.owner) + '<br>Ticket ' + fmt(tok(w.ticket)) + ' of ' + fmt(tok(w.of)) + '. Holds ' + fmt(tok(w.amount)) + ' tokens: ' + (h.rule && h.rule.scale === 'sqrt' ? '√' + fmt(tok(w.amount)) : fmt(tok(w.amount))) + ' × ' + Pick.multiplier(w.amount, w.tickets, h.rule).toFixed(2) + ' = ' + fmt(tok(w.tickets)) + ' tickets.'])));
      const cv = byId('miniTape');
      if (cv && mine[0]) paintStrip(cv, h, mine[0].owner, -1);
    }

    const s5 = step(ol, 'Paid'), ws = d.winners || [];
    const all = ws.length && ws.every((w) => w.paid);
    if (!ws.length) s5.set('wait', 'No winner yet.');
    else s5.set(all ? 'ok' : 'wait', (all ? 'Each payout was checked on chain when it was recorded.' : 'Payout pending.')
      + kv(ws.map((w, i) => ['Winner' + (ws.length > 1 ? ' ' + (i + 1) : ''), w.paid ? sol(w.paid.lamports) + ' SOL, <a href="https://solscan.io/tx/' + encodeURIComponent(w.paid.sig) + '" target="_blank" rel="noopener">transaction</a>' : (d.prizeLamports ? sol(d.prizeLamports) + ' SOL, not paid yet' : 'not paid yet')])));
  }
  const hashId = () => decodeURIComponent(location.hash.slice(1)).replace(/^check-?/, '');

  // ---- each page's parts start when the page is shown and stop when another one replaces it
  let plate = NOWAVE, odds = NOODDS, how = NOHOW, wheel = NOWHEEL, hp = NOHP, cleanups = [], wm = NOFX, heads = [];
  const later = (f) => cleanups.push(f);
  function feedWave() {   // the hero's wave is the newest sealed list, or before the first one, the live list
    const newest = drawsList()[0], p = plate;
    if (!byId('wave')) return;
    if (!newest) {
      if (LIVE && LIVE.rows.length && plate.id !== 'live:' + LIVE.at) { plate.setData('live:' + LIVE.at, { holders: LIVE.rows, total: LIVE.total }); syncHero(); }
      else if (live() && Date.now() - liveAt > 55000) refreshLive();
      return;
    }
    if (plate.id === newest.id) return;
    holdersOf(newest.id).then((h) => { if (h && p === plate) { plate.setData(newest.id, h); syncHero(); } });
  }
  function renderAll() {
    renderSettings(); renderPot(); renderPrice(); renderMarquee(); renderDraws(); renderLast(); renderHow(); hp.render(); tick(); odds.update(); renderMotion();
    plate.relayout();
  }
  function mount(first) {
    marqHtml = ''; howKey = ''; tape = null; hoverIx = -1; cum = [];
    plate = byId('wave') ? makeWave() : NOWAVE;
    odds = byId('oddsIn') ? makeOdds() : NOODDS;
    how = byId('howCv') ? makeHow() : NOHOW;
    wheel = byId('wheelCv') ? makeWheel() : NOWHEEL;
    hp = byId('hList') ? makeHolders() : NOHP;
    // the wordmark and each page's heading come in as points collapsing into the letters
    wm = byId('h1') ? FX.condense(byId('h1'), { kind: 'word', quick: !first }) : NOFX;
    heads = $$('.page .sh h1').map((h) => FX.condense(h, { kind: 'title' }));
    const cc = byId('copyCa');
    if (cc) cc.addEventListener('click', copyCa);
    if (byId('lastBody')) { const ro = new ResizeObserver(() => paintTape()); ro.observe(byId('lastBody')); later(() => ro.disconnect()); }
    needleIo = new IntersectionObserver((es) => {
      for (const e of es) if (e.isIntersecting) { const n = e.target.querySelector('.needle'); if (n) n.classList.add('go'); needleIo.unobserve(e.target); }
    }, { threshold: 0.6 });
    const io0 = needleIo;
    later(() => io0.disconnect());
    // the pill: once the hero, or the page's heading, has scrolled out of view
    const pa = byId('top') || $('.page .sh'), pill = byId('pill');
    if (pa && pill) { const io = new IntersectionObserver((es) => { pill.classList.toggle('on', !es[0].isIntersecting); }, { threshold: 0 }); io.observe(pa); later(() => io.disconnect()); }
    // /verify#<draw id> picks a draw
    if (byId('cSteps')) {
      const f = () => showCheck(hashId());
      window.addEventListener('hashchange', f);
      later(() => window.removeEventListener('hashchange', f));
      if (net !== 'wait') showCheck(hashId());
    }
    if (byId('hList') || byId('oddsIn')) { refreshLive(); const iv = setInterval(refreshLive, 60000); later(() => clearInterval(iv)); }
    if (byId('top')) {
      fitHead();
      const last = lastDrawn();
      if (!first && last && !still) intro = { from: Date.now() + 1400, until: Date.now() + 7400 };
      feedWave();
    }
    renderAll();
  }
  function unmount() {
    for (const f of cleanups.splice(0)) { try { f(); } catch (_) { /* already gone */ } }
    plate.stop(); how.stop(); wheel.stop(); hp.stop(); wm.destroy();
    heads.forEach((h) => h.destroy());
    plate = NOWAVE; odds = NOODDS; how = NOHOW; wheel = NOWHEEL; hp = NOHP; wm = NOFX; heads = [];
    checkRun++;
  }

  // ---- moving between pages without reloading: a followed link fetches the next page (usually
  // already fetched on hover), swaps its content in, and starts its parts. The address, the back
  // button and a direct visit all work as before; anything unexpected falls back to a normal load.
  const PATHS = ['/', '/holders', '/odds', '/how', '/draws', '/verify'];
  const norm = (p) => { p = String(p || '/').replace(/\/index(\.html)?$/, '/').replace(/\.html$/, ''); if (p.length > 1) p = p.replace(/\/+$/, ''); return p || '/'; };
  const pages = new Map();
  let curPath = norm(location.pathname), navId = 0;
  function fetchPage(path) {
    if (!pages.has(path)) {
      // the copy that matches this script: a new version is a new address, so no stale copy answers
      pages.set(path, fetch(path + (BUILD ? '?u=' + encodeURIComponent(BUILD) : ''), { credentials: 'same-origin' }).then((r) => (r.ok ? r.text() : null))
        .then((t) => (t ? new DOMParser().parseFromString(t, 'text/html') : null)).catch(() => null)
        .then((d) => { if (!d || !d.querySelector('main')) pages.delete(path); return d; }));
    }
    return pages.get(path);
  }
  function ours(a) {
    if (!a || a.target || a.hasAttribute('download') || (a.getAttribute('href') || '').startsWith('#')) return null;
    const u = new URL(a.href, location.href);
    return u.origin === location.origin && PATHS.includes(norm(u.pathname)) ? u : null;
  }
  function updateNav() {
    for (const a of $$('.nav a.nl, .menu-p a')) {
      const u = ours(a);
      if (u && norm(u.pathname) === curPath) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    }
  }
  function jump(y) {
    const r = document.documentElement, was = r.style.scrollBehavior;
    r.style.scrollBehavior = 'auto';
    window.scrollTo(0, y || 0);
    r.style.scrollBehavior = was;
  }
  function swap(doc, path) {
    const take = (sel) => { const from = doc.querySelector(sel), to = document.querySelector(sel); if (from && to) to.replaceWith(document.importNode(from, true)); };
    unmount();
    take('main'); take('footer.foot'); take('#pill');
    document.title = doc.title;
    const md = doc.querySelector('meta[name="description"]'), cd = document.querySelector('meta[name="description"]');
    if (md && cd) cd.setAttribute('content', md.getAttribute('content'));
    curPath = path;
    updateNav();
    mount(false);
    setText(byId('routeMsg'), doc.title);
    const m = document.querySelector('main');
    if (m) m.focus({ preventScroll: true });
  }
  async function go(href, push, y) {
    if (newer) { location.assign(fresh(href, newer)); return; }   // the site was updated: load the new version in full
    const u = new URL(href, location.href), path = norm(u.pathname), me = ++navId;
    if (push) history.replaceState(Object.assign({}, history.state, { y: window.scrollY }), '');
    const doc = await fetchPage(path);
    if (me !== navId) return;
    if (!doc) { location.assign(u.href); return; }
    if (push) history.pushState({ y: 0 }, '', u.pathname + u.search + u.hash);
    const run = () => {
      try { swap(doc, path); jump(y); }
      catch (e) { console.error(e); location.reload(); }
    };
    if (document.startViewTransition && !still) document.startViewTransition(run);   // a quick fade (CSS)
    else run();
  }
  document.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = e.target.closest && e.target.closest('a[href]'), u = ours(a);
    if (!u) return;
    const path = norm(u.pathname);
    if (path === curPath) {
      if (u.hash) return;                            // a hash on this page: the browser handles it
      e.preventDefault();
      if (location.hash) go(u.href, true);           // back to the plain page (e.g. the latest draw on /verify)
      else window.scrollTo({ top: 0, behavior: still ? 'auto' : 'smooth' });
    } else {
      e.preventDefault();
      go(u.href, true);
    }
    const mn = $('details.menu');
    if (mn) mn.open = false;
  });
  const warm = (e) => { const u = ours(e.target.closest && e.target.closest('a[href]')); if (u) fetchPage(norm(u.pathname)); };
  document.addEventListener('pointerover', warm, { passive: true });
  document.addEventListener('touchstart', warm, { passive: true });
  document.addEventListener('focusin', warm);
  window.addEventListener('popstate', (e) => {
    const path = norm(location.pathname);
    if (path === curPath) return;                    // only the hash changed: hashchange handles it
    go(location.href, false, e.state && e.state.y);
  });

  // ---- a draw that lands while you're on another page (or scrolled past the hero): a short note
  // saying who it collapsed to. Test draws say so.
  let noteTimer = 0;
  function hideNote() {
    const el = byId('qToast');
    if (!el) return;
    el.classList.remove('on');
    setTimeout(() => { if (!el.classList.contains('on')) el.hidden = true; }, 400);
  }
  function announce(d) {
    if (!d || !d.winners || !d.winners[0]) return;
    const pill = byId('pill');
    if (byId('top') && !(pill && pill.classList.contains('on'))) return;   // the hero is in view and shows it already
    let el = byId('qToast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'qToast'; el.className = 'qt'; el.hidden = true;
      el.setAttribute('role', 'status');
      el.addEventListener('click', (e) => { if (e.target.closest('.qt-x')) hideNote(); });
      document.body.appendChild(el);
    }
    const who = '<span class="mono">' + esc(short(d.winners[0].owner)) + '</span>';
    el.innerHTML = '<span class="qt-dot" aria-hidden="true"></span><span>'
      + (d.test ? '<b>Test draw.</b> Winner set by hand: ' + who + '.' : '<b>Collapsed.</b> ' + who + (d.prizeLamports ? ' takes ' + sol(d.prizeLamports) + ' SOL.' : ' wins this draw.'))
      + ' <a href="/verify#' + encodeURIComponent(d.id) + '">Verify</a></span><button class="qt-x" type="button" aria-label="Dismiss">×</button>';
    el.hidden = false;
    requestAnimationFrame(() => el.classList.add('on'));
    clearTimeout(noteTimer);
    noteTimer = setTimeout(hideNote, 12000);
  }

  // ---- staying current. GitHub Pages lets browsers (and its own servers) reuse a page for about ten
  // minutes, so right after an update a visitor can be handed the old page. Each page asks for the
  // newest version number (version.json, past every cache) and, if it is behind, loads the new
  // version: at once if it has only just opened or is in the background, otherwise on the next link.
  let newer = '';
  const bornAt = Date.now();
  function fresh(href, v) { const u = new URL(href, location.href); u.searchParams.set('u', v); return u.pathname + u.search + u.hash; }
  async function checkVersion() {
    if (!BUILD || newer) return;
    let v = '';
    try {
      const r = await fetch('/version.json?t=' + Date.now(), { cache: 'no-store' });
      if (r.ok) v = String(((await r.json()) || {}).v || '');
    } catch (_) { return; }   // offline, or no version file: nothing to do
    const num = /^\d+$/.test(v) && /^\d+$/.test(BUILD);
    if (!v || v === BUILD || (num && +v < +BUILD)) return;
    newer = v;
    let tried = '';
    try { tried = sessionStorage.getItem('cl-up') || ''; } catch (_) { /* storage blocked */ }
    if (tried === v) return;   // already reloaded once for this version: the next link loads it in full
    if (Date.now() - bornAt < 8000 || document.hidden) {
      try { sessionStorage.setItem('cl-up', v); } catch (_) { /* storage blocked */ }
      location.replace(fresh(location.href, v));
    }
  }
  if (new URLSearchParams(location.search).has('u')) {   // tidy the address after such a load
    const u = new URL(location.href);
    u.searchParams.delete('u');
    history.replaceState(history.state, '', u.pathname + u.search + u.hash);
  }

  // ---- the motion switch, for devices set to reduce motion: a note on the home page and a button in
  // the footer turn the animations on here (and the button off again)
  function renderMotion() {
    const note = byId('stillNote');
    if (note) note.hidden = !still;
    for (const b of $$('.f-motion')) { b.hidden = !askStill; setText(b, motionOn ? 'Turn animations off' : 'Turn animations on'); }
  }
  document.addEventListener('click', (e) => {
    if (!(e.target.closest && e.target.closest('[data-motion]'))) return;
    try { if (motionOn) localStorage.removeItem('cl-motion'); else localStorage.setItem('cl-motion', 'on'); } catch (_) { return; }
    location.reload();
  });

  // ---- load and keep fresh
  let loading = false, firstLoad = true;
  async function load() {
    if (loading) return;
    loading = true;
    try {
      const r = await getState();
      if (r.j) { S = r.j; net = 'ok'; } else net = r.status;
      const last = lastDrawn();
      if (last && prevLastId && last.id !== prevLastId) { showLastUntil = (last.drawnAt || Date.now()) + 180000; clearInterval(burstTimer); announce(last); }
      if (firstLoad && last && !still && byId('top')) intro = { from: Date.now() + 2600, until: Date.now() + 9000 };
      if (last) prevLastId = last.id;
      feedWave();
      renderAll();
      if (firstLoad) { firstLoad = false; if (byId('cSteps')) showCheck(hashId()); }
    } catch (e) { console.error(e); }
    finally { loading = false; }
  }
  // The headline never runs past its column, whatever the fonts turn out to be.
  function fitHead() {
    const h = byId('h1');
    if (!h) return;
    const inner = $('.qw', h) || h;
    h.style.fontSize = '';
    let fs = parseFloat(getComputedStyle(h).fontSize);
    while (inner.offsetWidth > h.clientWidth + 1 && fs > 40) { fs -= 2; h.style.fontSize = fs + 'px'; }
    plate.relayout();
  }

  // links from the old one-page site still land in the right place
  if (byId('top') && location.hash) {
    const h = decodeURIComponent(location.hash.slice(1));
    const to = h === 'check' || h.startsWith('check-') ? '/verify' + (h.length > 6 ? '#' + h.slice(6) : '') : { odds: '/odds', how: '/how', obs: '/draws', proof: '/how', faq: '/how', holders: '/holders' }[h];
    if (to) { location.replace(to); return; }
  }
  pages.set(curPath, Promise.resolve(document.cloneNode(true)));   // this page as it arrived, for coming back to it
  history.replaceState(Object.assign({}, history.state, { y: window.scrollY }), '');
  if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
  if (byId('caBtn')) byId('caBtn').addEventListener('click', copyCa);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(fitHead);
  window.addEventListener('resize', fitHead);
  mount(true);
  load();
  setInterval(tick, 1000);
  setInterval(load, 15000);
  setTimeout(checkVersion, 1200);
  setInterval(checkVersion, 300000);
  document.addEventListener('visibilitychange', () => { if (document.hidden) checkVersion(); });
  setTimeout(() => PATHS.forEach((p) => fetchPage(p)), 2500);   // the other pages, ahead of the first click
})();
