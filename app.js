/* Collapse: one script for every page. Reads /api/state and runs whatever the page has: the
   detector plate that collapses onto each winner (home), the odds and hold-time curve (/odds), a
   measurement step by step (/how), the record of draws (/draws), and the re-run of any draw in
   the browser: the list's hash, the hold times, the drand round and its signature, the pick and
   the payout (/verify). When the API isn't there the page says so and shows no numbers it
   doesn't have. */
(() => {
  'use strict';
  const Pick = window.Pick;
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
  const utc = (ms) => (ms ? new Date(ms).toUTCString().replace('GMT', 'UTC') : '—');
  const compact = (n) => (n >= 1e9 ? +(n / 1e9).toFixed(2) + 'B' : n >= 1e6 ? +(n / 1e6).toFixed(n >= 1e8 ? 0 : 1) + 'M' : n >= 1e3 ? Math.round(n / 1e3) + 'K' : String(Math.round(n)));
  const cap1 = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const gauss = () => { let u = 0, v = 0; while (!u) u = Math.random(); while (!v) v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
  const setText = (el, v) => { if (el && el.textContent !== v) el.textContent = v; };
  const byId = (id) => document.getElementById(id);
  const ADDR = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
  const still = !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
  const C = { silver: '#EEEAF7', haze: '#A39DBD', dim: '#827C9A', laser: '#8E6CFF', laser2: '#BCA9FF', gold: '#F3C56E' };
  const F = { sans: '"Collapse Sans", "Helvetica Neue", Arial, sans-serif', serif: '"Collapse Serif", Georgia, serif', mono: '"Collapse Mono", ui-monospace, Menlo, monospace' };
  // drand quicknet: a round every 3 seconds since genesis. Same constants as lib/beacon.js.
  const DRAND = { hash: '52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971', genesis: 1692803367, period: 3, lead: 10,
    relays: ['https://api.drand.sh', 'https://drand.cloudflare.com', 'https://api2.drand.sh'], lib: 'https://cdn.jsdelivr.net/npm/drand-client@1/+esm' };
  const timeOf = (r) => (DRAND.genesis + (r - 1) * DRAND.period) * 1000;

  // ---- data: the site's API. 404 means there is no API on this host (a static copy, before
  // launch); anything else that fails means it isn't answering right now.
  const DEFAULTS = { mint: null, pot: null, potLamports: null, drawEveryMin: 30, minHold: 200000, decimals: 6, prizePercent: 100, winners: 1, xUrl: null, holdPerDay: 1, holdMax: 5, sellRule: 'half', snapshotDays: 14, price: null, live: { mint: false }, draws: [] };
  let S = null, net = 'wait';
  async function getState() {
    try {
      const r = await fetch('/api/state', { cache: 'no-store' });
      if (r.ok) return { j: await r.json() };
      return { status: r.status === 404 ? 'missing' : 'down' };
    } catch (_) { return { status: 'down' }; }
  }
  const src = {
    draw: (id) => fetch('/api/draw?id=' + encodeURIComponent(id), { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)),
    snapshot: (id) => fetch('/api/draw?id=' + encodeURIComponent(id) + '&snapshot=1').then((r) => (r.ok ? r.text() : null)),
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
  const perDay = () => cfg().holdPerDay || 1;
  const holdMax = () => cfg().holdMax || 5;
  const capDays = () => (holdMax() - 1) / perDay();
  const shareTxt = () => { const p = cfg().prizePercent; return p >= 100 ? 'the whole pot' : p === 50 ? 'half the pot' : p + '% of the pot'; };
  const everyWords = () => { const m = everyMin(); return m === 1440 ? 'Every day' : m === 60 ? 'Every hour' : m > 60 && m % 60 === 0 ? 'Every ' + m / 60 + ' hours' : 'Every ' + m + ' minutes'; };
  const timesWords = () => { const m = everyMin(); return m === 30 ? ':00 and :30 UTC' : m === 60 ? 'the top of every hour (UTC)' : m === 1440 ? 'midnight UTC' : 'every ' + (m % 60 ? m + ' minutes' : m / 60 + ' hours') + ' from midnight UTC'; };
  const nextAt = () => Math.floor(Date.now() / everyMs()) * everyMs() + everyMs();
  const mult = (h) => Pick.multiplier(h.amount, h.tickets);
  const holderLine = (h, total) => short(h.owner) + '   ' + compact(tok(h.amount)) + ' tokens   ' + mult(h).toFixed(1) + '×   ' + (Number((h.tickets * 100000n) / total) / 1000).toFixed(2) + '%';
  const heldDays = (h, r) => (h.amount > 0n && r ? (Number((h.weight * 1000n) / h.amount) / 1000) * r.every / 1440 : 0);
  const ketHtml = (s) => '<span class="m">|</span>' + esc(s) + '<span class="m">⟩</span>';
  // the live price (DexScreener, through /api/state): shown, never used for entry or odds
  const price = () => (S && S.price && S.price.usd > 0 ? S.price : null);
  const money = (v) => (v >= 1e9 ? '$' + +(v / 1e9).toFixed(2) + 'B' : v >= 1e6 ? '$' + +(v / 1e6).toFixed(2) + 'M' : v >= 1e4 ? '$' + +(v / 1e3).toFixed(1) + 'K'
    : v >= 100 ? '$' + Math.round(v).toLocaleString('en-US') : v >= 1 ? '$' + v.toFixed(2) : v >= 0.01 ? '$' + v.toFixed(2) : '$' + Number(v.toPrecision(3)));
  const each = (v) => (v >= 1 ? '$' + v.toFixed(2) : '$' + v.toFixed(Math.min(12, 3 - Math.floor(Math.log10(v)))).replace(/0+$/, '').replace(/\.$/, ''));   // 4 significant digits
  const sellWords = (rule) => (rule === 'reset' ? 'Sell any amount and the hold time on what you keep starts over.' : rule === 'none' ? 'Sell and the tokens you sell take their tickets with them; what you keep keeps its age.'
    : 'Sell any amount and the hold time on what you keep is cut in half.');

  // ---- the detector plate. Each dot is one random ticket from the current list, so dots pile up
  // where the odds are. Holders are laid out as interference fringes: the biggest in the bright
  // central band, the rest spread outwards. A draw collapses the plate to the winner's line.
  const plate = !$('#plate') ? { setData() {}, collapseTo() {}, release() {}, kick() {}, relayout() {}, setMeasuring() {}, id: null } : (() => {
    const hero = $('#top'), cv = $('#plate'), fx = $('#plateFx'), tip = $('#plateTip'), mark = $('#plateMark');
    const g = cv.getContext('2d'), gx = fx.getContext('2d');
    let Y0 = 0.3;   // the beam's height on the plate: halfway between the header and the words, set in size()
    let W = 0, H = 0, dpr = 1, seen = true, running = false, prev = 0, fadeAcc = 0, build = 0, measuring = false;
    let slots = null, cum = null, total = 0, byX = null, list = null, listId = null;
    let c = 0, target = 0, winX = 0.5, want = null, ring = -1, hover = null;
    const fresh = [];
    // before there is a list: the textbook double slit, cos² fringes inside a sinc² envelope
    const SYN = (() => {
      const n = 2048, cdf = new Float64Array(n);
      let s = 0;
      for (let i = 0; i < n; i++) {
        const u = (i + 0.5) / n - 0.5, a = (Math.PI * u) / 0.47, env = a ? (Math.sin(a) / a) ** 2 : 1;
        s += 0.02 + env * Math.cos((Math.PI * u) / 0.084) ** 2;
        cdf[i] = s;
      }
      for (let i = 0; i < n; i++) cdf[i] /= s;
      return cdf;
    })();
    function sprite(rgb) {
      const s = document.createElement('canvas');
      s.width = s.height = 64;
      const k = s.getContext('2d'), gr = k.createRadialGradient(32, 32, 0, 32, 32, 32);
      gr.addColorStop(0, 'rgba(' + rgb + ',1)'); gr.addColorStop(0.16, 'rgba(' + rgb + ',.6)'); gr.addColorStop(0.45, 'rgba(' + rgb + ',.12)'); gr.addColorStop(1, 'rgba(' + rgb + ',0)');
      k.fillStyle = gr; k.fillRect(0, 0, 64, 64);
      return s;
    }
    const sprV = sprite('206,192,255'), sprG = sprite('255,214,140');

    function setData(id, h) {
      if (!h || !h.holders.length || listId === id) return;
      listId = id; list = h;
      const N = h.holders.length, T = h.total || 1n;
      const hs = h.holders.map((x, i) => ({ i, t: Number((x.tickets * 1000000n) / T) / 1e6 })).sort((a, b) => b.t - a.t);
      const nf = N >= 60 ? 11 : N >= 24 ? 9 : N >= 10 ? 7 : N >= 4 ? 5 : N >= 2 ? 3 : 1, m = (nf - 1) / 2;
      const want_ = [], got = new Array(nf).fill(0), mem = Array.from({ length: nf }, () => []);
      let ws = 0;
      for (let k = 0; k < nf; k++) { const w = Math.cos((Math.PI * (k - m)) / (2 * m + 2)) ** 2; want_.push(w); ws += w; }
      for (const x of hs) {   // biggest first, each into the band furthest below its share
        let best = 0, bd = -Infinity;
        for (let k = 0; k < nf; k++) { const d = want_[k] / ws - got[k]; if (d > bd) { bd = d; best = k; } }
        got[best] += x.t; mem[best].push(x);
      }
      const sp = 0.92 / nf, hw = sp * 0.3;
      slots = []; cum = new Float64Array(N); total = 0;
      for (let k = 0; k < nf; k++) {
        const xc = 0.5 + (k - m) * sp, n = mem[k].length, sw = (2 * hw) / Math.max(1, n);
        mem[k].forEach((x, j) => {   // inside a band: biggest in the middle, then out to each side
          const o = j === 0 ? 0 : j % 2 ? Math.ceil(j / 2) : -j / 2;
          slots.push({ c: xc + o * sw, w: sw, t: x.t, h: h.holders[x.i] });
        });
      }
      for (let j = 0; j < slots.length; j++) { total += slots[j].t; cum[j] = total; }
      byX = slots.slice().sort((a, b) => a.c - b.c);
      if (want) { const w = want; want = null; target = 0; collapseTo(w.owner, w.info); }
      rebuild(1500);
    }
    function sampleX() {
      if (!slots) {
        const u = Math.random();
        let lo = 0, hi = SYN.length - 1;
        while (lo < hi) { const md = (lo + hi) >> 1; if (SYN[md] < u) lo = md + 1; else hi = md; }
        return (lo + Math.random()) / SYN.length;
      }
      const u = Math.random() * total;
      let lo = 0, hi = cum.length - 1;
      while (lo < hi) { const md = (lo + hi) >> 1; if (cum[md] < u) lo = md + 1; else hi = md; }
      const s = slots[lo];
      return s.c + (Math.random() - 0.5) * s.w + gauss() * s.w * 0.3;
    }
    const sampleY = () => Y0 + gauss() * 0.2;   // off the plate is simply not drawn
    function spawn(n, glow) {
      const k = dpr, A = [], B = [], now = performance.now();
      for (let i = 0; i < n; i++) {
        const x = sampleX() * W, y = sampleY() * H;
        (Math.random() < 0.22 ? B : A).push(x * k, y * k);
        if (glow && Math.random() < glow) fresh.push({ x, y, t: now, s: Math.random() });
      }
      g.globalCompositeOperation = 'source-over';
      g.fillStyle = 'rgba(228,221,255,.6)';
      for (let i = 0; i < A.length; i += 2) g.fillRect(A[i], A[i + 1], 1.15 * k, 1.15 * k);
      g.fillStyle = 'rgba(158,130,255,.9)';
      for (let i = 0; i < B.length; i += 2) g.fillRect(B[i], B[i + 1], 1.7 * k, 1.7 * k);
    }
    function fade(a) {
      g.globalCompositeOperation = 'destination-out';
      g.fillStyle = 'rgba(0,0,0,' + a + ')';
      g.fillRect(0, 0, cv.width, cv.height);
      g.globalCompositeOperation = 'source-over';
    }
    function paintFx(t) {
      gx.setTransform(dpr, 0, 0, dpr, 0, 0);
      gx.clearRect(0, 0, W, H);
      gx.globalCompositeOperation = 'lighter';
      for (let i = fresh.length - 1; i >= 0; i--) {
        const f = fresh[i], a = 1 - (t - f.t) / 650;
        if (a <= 0 || c > 0.3) { fresh.splice(i, 1); continue; }
        const s = 6 + 22 * a * (0.5 + f.s);
        gx.globalAlpha = a * 0.75;
        gx.drawImage(sprV, f.x - s / 2, f.y - s / 2, s, s);
      }
      gx.globalAlpha = 1;
      if (hover && c < 0.05) {
        const x = hover.c * W, w = Math.max(2, hover.w * W), gr = gx.createLinearGradient(0, 0, 0, H);
        gr.addColorStop(0, 'rgba(188,169,255,0)'); gr.addColorStop(Y0, 'rgba(188,169,255,.32)'); gr.addColorStop(1, 'rgba(188,169,255,0)');
        gx.fillStyle = gr; gx.fillRect(x - w / 2, 0, w, H);
      }
      if (c > 0.002) {
        const x = winX * W, y = Y0 * H, bw = 90;
        let gr = gx.createLinearGradient(x - bw, 0, x + bw, 0);
        gr.addColorStop(0, 'rgba(243,197,110,0)'); gr.addColorStop(0.5, 'rgba(243,197,110,' + 0.2 * c + ')'); gr.addColorStop(1, 'rgba(243,197,110,0)');
        gx.fillStyle = gr; gx.fillRect(x - bw, 0, 2 * bw, H);
        gr = gx.createLinearGradient(0, 0, 0, H);
        gr.addColorStop(0, 'rgba(255,226,170,0)'); gr.addColorStop(Y0, 'rgba(255,226,170,' + 0.95 * c + ')'); gr.addColorStop(1, 'rgba(255,226,170,0)');
        gx.fillStyle = gr; gx.fillRect(x - 1, 0, 2, H);
        const s = 160 * c;
        gx.drawImage(sprG, x - s / 2, y - s / 2, s, s);
        if (ring >= 0) {
          const a = (t - ring) / 1700;
          if (a < 1) {
            gx.globalCompositeOperation = 'source-over';
            gx.strokeStyle = 'rgba(243,197,110,' + (1 - a) * 0.6 + ')'; gx.lineWidth = 1.2;
            gx.beginPath(); gx.arc(x, y, 10 + ease(a) * Math.min(300, W * 0.3), 0, 2 * Math.PI); gx.stroke();
          } else ring = -1;
        }
      }
      gx.globalCompositeOperation = 'source-over';
      const on = c > 0.55 ? '1' : '0';
      if (mark.style.opacity !== on) mark.style.opacity = on;
    }
    function frame(t) {
      const dt = Math.min(60, t - prev || 16);
      prev = t;
      if (W && H) {
        c += (target - c) * Math.min(1, dt / (target ? 200 : 450));
        if (Math.abs(target - c) < 0.003) c = target;
        if (target === 0) {   // superposition: keep landing dots (also while a collapse fades out)
          const rate = build > 0 ? 6.5 : measuring ? 1.5 : 0.5;   // dots per ms, on a 1280 × 860 plate
          build = Math.max(0, build - dt);
          spawn(Math.round(rate * dt * (W * H) / 1100800), build > 0 ? 0 : 0.06);
        }
        fadeAcc += dt;
        if (target === 1 && c > 0.05) { if (fadeAcc > 50) { fadeAcc = 0; fade(0.2); } }
        else if (fadeAcc > 300) { fadeAcc = 0; fade(0.055); }
        paintFx(t);
      }
      if (seen && !document.hidden) requestAnimationFrame(frame);
      else running = false;
    }
    function paintStill() {
      if (!W || !H) return;
      g.clearRect(0, 0, cv.width, cv.height);
      c = target;
      if (c < 0.5) spawn(Math.round(9000 * (W * H) / 1100800), 0);
      paintFx(performance.now());
    }
    function kick() {
      if (still) return paintStill();
      if (!running) { running = true; prev = performance.now(); requestAnimationFrame(frame); }
    }
    function rebuild(ms) { build = Math.max(build, ms); kick(); }
    function placeMark() {   // the label sits beside the line, on whichever side has room
      const x = winX * W, left = x > W - 240;
      mark.classList.toggle('l', left);
      mark.style.left = x + 'px';
      mark.style.top = Y0 * H + 'px';
      $('#pmWin').textContent = want.info.won;
      $('#pmWho').innerHTML = want.info.who;
    }
    function collapseTo(owner, info) {
      if (want && want.owner === owner && target === 1) return;
      want = { owner, info };
      if (!slots) return;
      const s = slots.find((x) => x.h.owner === owner);
      if (!s) return;
      winX = s.c; target = 1; ring = performance.now();
      placeMark(); hideTip(); kick();
    }
    function release() { want = null; if (target !== 0) { target = 0; rebuild(1300); } }
    function aim() {
      const top = $('#psi').getBoundingClientRect().top - hero.getBoundingClientRect().top;
      if (H) Y0 = clamp((96 + top) / 2 / H, 0.14, 0.4);
    }
    function size() {
      dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = hero.clientWidth, h = hero.clientHeight;
      aim();
      if (w === W && h === H) return;
      W = w; H = h; aim();
      for (const k of [cv, fx]) { k.width = Math.round(W * dpr); k.height = Math.round(H * dpr); }
      if (want && target) placeMark();
      rebuild(1600);
    }
    function hideTip() { tip.hidden = true; if (hover) { hover = null; kick(); } }
    hero.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse' || !byX || c > 0.05 || e.target.closest('a,button,h1,p')) return hideTip();
      const r = hero.getBoundingClientRect(), f = (e.clientX - r.left) / r.width;
      let lo = 0, hi = byX.length - 1;
      while (lo < hi) { const md = (lo + hi) >> 1; if (byX[md].c < f) lo = md + 1; else hi = md; }
      let best = null;
      for (const j of [lo - 1, lo]) { const s = byX[j]; if (s && Math.abs(s.c - f) <= s.w / 2 + 0.0015) best = s; }
      if (!best) return hideTip();
      if (hover !== best) { hover = best; kick(); }
      tip.hidden = false;
      tip.style.left = clamp(e.clientX - r.left, 170, r.width - 170) + 'px';
      tip.style.top = e.clientY - r.top + 'px';
      tip.textContent = holderLine(best.h, list.total);
    });
    hero.addEventListener('pointerleave', hideTip);
    new ResizeObserver(size).observe(hero);
    new IntersectionObserver((es) => { seen = es[0].isIntersecting; if (seen) kick(); }).observe(hero);
    document.addEventListener('visibilitychange', kick);
    return { setData, collapseTo, release, kick, relayout: () => { aim(); if (want && target) placeMark(); }, setMeasuring: (on) => { measuring = on; }, get id() { return listId; } };
  })();

  // ---- the hero's words, the clock and the pill
  let showLastUntil = 0, prevLastId = null, intro = null;
  const heroInfo = (d) => ({ won: d.prizeLamports ? '+' + sol(d.prizeLamports) + ' SOL' : 'Collapsed', who: ketHtml(short(d.winners[0].owner)) });
  function syncHero() {
    const now = Date.now(), last = lastDrawn(), newest = drawsList()[0], psi = $('#psi');
    if (!psi) return;
    let txt, tone = '';
    if (!S) { txt = net === 'down' ? 'Live data is offline right now. Retrying.' : net === 'missing' ? 'Waiting for launch' : 'Reading the wave…'; tone = 'idle'; plate.release(); }
    else if (!live()) { txt = 'Waiting for launch'; tone = 'idle'; plate.release(); }
    else if (newest && newest.status === 'committed' && now - at(newest) < everyMs()) {
      txt = 'Measuring. The roll lands 30 seconds after the lock.'; plate.setMeasuring(true); plate.release();
    } else if (last && (still || now < showLastUntil || (intro && now >= intro.from && now < intro.until))) {
      plate.setMeasuring(false); plate.collapseTo(last.winners[0].owner, heroInfo(last));
      txt = (now - (last.drawnAt || 0) < 180000 ? 'Collapsed to ' : 'Last collapse, ' + hhmm(at(last)) + ' UTC: ') + short(last.winners[0].owner); tone = 'gold';
    } else {
      plate.setMeasuring(false); plate.release();
      txt = newest ? fmt(newest.holders) + ' holders in superposition' : 'No measurement yet';
    }
    setText($('#psiTxt'), txt);
    psi.classList.toggle('gold', tone === 'gold');
    psi.classList.toggle('idle', tone === 'idle');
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
      setText(byId('clkAt'), on ? 'at ' + hhmm(start + ev) + ' UTC' : wait ? '\u00a0' : off ? 'retrying' : 'then ' + everyWords().toLowerCase());
      byId('rlFill').style.width = f * 100 + '%';
      byId('rlMark').style.left = f * 100 + '%';
      byId('rlMark').hidden = !on;
    }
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
      const v = p != null ? esc(p) + '<small>SOL</small>' : esc(cap1(shareTxt()));
      if (el.innerHTML !== v) el.innerHTML = v;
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
      'tickets ' + op('=') + ' tokens ' + op('×') + ' hold bonus',
      'hold bonus ' + op('=') + ' 1' + op('×') + ' + ' + perDay() + op('×') + ' a day, up to ' + holdMax() + op('×'),
      '<span class="m">P</span>(you) ' + op('=') + ' your tickets ' + op('÷') + ' all tickets',
      'one collapse, ' + everyWords().toLowerCase(),
      cfg().sellRule === 'reset' ? 'sell any amount: hold time starts over' : cfg().sellRule === 'none' ? 'sell: those tokens take their tickets' : 'sell any amount: hold time halves',
      shareTxt() + ' to one wallet',
      'randomness from drand, 30 seconds after the lock',
    ];
    const res = drawsList().filter((d) => d.winners && d.winners.length && d.status !== 'skipped').slice(0, 6)
      .map((d) => hhmm(at(d)) + '&ensp;<span class="m">|𝜓⟩ → |</span>' + esc(short(d.winners[0].owner)) + '<span class="m">⟩</span>' + (d.prizeLamports ? '&ensp;<span class="gold">+' + sol(d.prizeLamports) + ' SOL</span>' : ''));
    const items = [];
    for (let i = 0; i < Math.max(rules.length, res.length); i++) { if (rules[i]) items.push(rules[i]); if (res[i]) items.push(res[i]); }
    const html = items.map((x) => '<span class="mi">' + x + '</span><span class="ms" aria-hidden="true">𝜓</span>').join('');
    if (html === marqHtml) return;
    marqHtml = html;
    $('#marq').innerHTML = '<div class="mq">' + html + '</div><div class="mq" aria-hidden="true">' + html + '</div>';
  }

  // ---- odds: an amount, a time held on the curve, and the chance against the latest list
  const human = (ms) => (ms < 3600e3 ? Math.max(1, Math.round(ms / 60000)) + ' min' : ms < 2 * 864e5 ? +(ms / 3600e3).toFixed(1) + ' h' : ms < 120 * 864e5 ? +(ms / 864e5).toFixed(1) + ' days' : Math.round(ms / (30 * 864e5)) + ' months');
  function parseAmount(v) {
    const m = /^([\d,._\s]+)\s*([kmb])?$/i.exec(v.trim());
    if (!m) return null;
    const n = Number(m[1].replace(/[,_\s]/g, '')) * ({ k: 1e3, m: 1e6, b: 1e9 }[(m[2] || '').toLowerCase()] || 1);
    return isFinite(n) && n > 0 ? n : null;
  }
  const odds = !$('#oddsIn') ? { update() {} } : (() => {
    const inp = $('#oddsIn'), rng = $('#oddsRange'), svg = $('#holdSvg'), curve = $('#curve');
    const X0 = 50, X1 = 590, YT = 26, YB = 180;   // the plot inside the 600 × 230 viewBox
    let days = 2, mineD = null, mineM = null, dragging = false, run = 0;
    const endD = () => capDays() * 1.35;
    const xOf = (d) => X0 + (X1 - X0) * clamp(d / endD(), 0, 1);
    const yOf = (m) => YB - (YB - YT) * ((m - 1) / Math.max(0.0001, holdMax() - 1));
    const multOf = (d) => Math.min(holdMax(), 1 + d * perDay());
    const daysLbl = (d) => (d < 1 / 24 ? 'just bought' : d < 1 ? Math.round(d * 24) + ' h' : +d.toFixed(1) + (d >= 1.95 ? ' days' : ' day'));
    const LO = Math.log10(2e5);   // the slider runs 200K to 200M, on a log scale
    const fromRange = () => { const n = Math.pow(10, LO + (3 * Number(rng.value)) / 1000), q = Math.pow(10, Math.floor(Math.log10(n)) - 1); return Math.round(n / q) * q; };
    const syncRange = () => rng.style.setProperty('--p', rng.value / 10 + '%');
    function drawCurve() {
      const cap = capDays(), mx = holdMax(), d = mineD != null ? mineD : days, m = mineM != null ? mineM : multOf(d);
      const kx = xOf(Math.min(d, endD())), ky = yOf(clamp(m, 1, mx)), cx = xOf(cap), top = yOf(mx);
      const stepD = cap <= 6 ? 1 : cap <= 14 ? 2 : Math.ceil(cap / 6);
      let s = '<defs><linearGradient id="gArea" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8E6CFF" stop-opacity=".5"/><stop offset="1" stop-color="#8E6CFF" stop-opacity="0"/></linearGradient></defs>';
      for (const v of [1, (1 + mx) / 2, mx]) {
        s += '<line x1="' + X0 + '" x2="' + X1 + '" y1="' + yOf(v) + '" y2="' + yOf(v) + '" stroke="rgba(226,218,255,' + (v === 1 ? '.28' : '.1') + ')"' + (v === 1 ? '' : ' stroke-dasharray="2 6"') + '/>'
          + '<text x="' + (X0 - 14) + '" y="' + (yOf(v) + 4) + '" text-anchor="end">' + +v.toFixed(1) + '×</text>';
      }
      for (let t = 0; t <= cap + 1e-9; t += stepD) {
        const x = xOf(t), lastTick = t + stepD > cap + 1e-9;
        s += '<line x1="' + x + '" x2="' + x + '" y1="' + YB + '" y2="' + (YB + 6) + '" stroke="rgba(226,218,255,.28)"/>'
          + '<text x="' + x + '" y="' + (YB + 26) + '" text-anchor="middle">' + (t === 0 ? 'bought' : t + (lastTick ? (t === 1 ? ' day' : ' days') : '')) + '</text>';
      }
      const area = 'M' + X0 + ' ' + YB + 'L' + X0 + ' ' + yOf(1) + (d <= cap ? 'L' + kx + ' ' + ky : 'L' + cx + ' ' + top + 'L' + kx + ' ' + top) + 'L' + kx + ' ' + YB + 'Z';
      s += '<path d="' + area + '" fill="url(#gArea)"/>'
        + '<path d="M' + X0 + ' ' + yOf(1) + 'L' + cx + ' ' + top + 'L' + X1 + ' ' + top + '" fill="none" stroke="#BCA9FF" stroke-width="2" stroke-linejoin="round"/>'
        + '<text x="' + X1 + '" y="' + (top - 12) + '" text-anchor="end">capped at ' + mx + '×</text>'
        + '<line x1="' + kx + '" x2="' + kx + '" y1="' + ky + '" y2="' + YB + '" stroke="#BCA9FF" stroke-opacity=".7" stroke-dasharray="3 4"/>'
        + '<circle cx="' + kx + '" cy="' + ky + '" r="17" fill="#8E6CFF" fill-opacity=".16"/>'
        + '<circle class="knob-ring" cx="' + kx + '" cy="' + ky + '" r="8" fill="#0B0916" stroke="#BCA9FF" stroke-width="2"/>'
        + '<circle cx="' + kx + '" cy="' + ky + '" r="3" fill="#BCA9FF"/>';
      svg.innerHTML = s;
      svg.setAttribute('aria-valuemax', String(+endD().toFixed(2)));
      svg.setAttribute('aria-valuenow', String(+d.toFixed(2)));
      svg.setAttribute('aria-valuetext', daysLbl(d) + ', ' + m.toFixed(1) + ' times');
      setText($('#holdVal'), daysLbl(d) + ', ' + m.toFixed(1) + '×');
    }
    function readout(p) {
      const big = $('#oddsBig');
      if (p == null || !(p > 0)) { big.textContent = '—'; big.classList.add('dim'); setText($('#oddsDay'), '—'); setText($('#oddsWait'), '—'); return; }
      const daily = 1 - Math.pow(1 - p, 1440 / everyMin());
      big.classList.remove('dim');
      big.innerHTML = p >= 0.5 ? Math.round(p * 100) + '%' : '<i>1 in</i>' + fmt(Math.max(1, Math.round(1 / p)));
      setText($('#oddsDay'), daily >= 0.995 ? '99%+' : (100 * daily).toFixed(daily < 0.1 ? 2 : 1) + '%');
      setText($('#oddsWait'), human(everyMs() / p));
    }
    async function update() {
      const me = ++run, v = inp.value.trim(), note = $('#oddsNote'), basis = $('#oddsBasis');
      const d = lastDrawn() || drawsList().find((x) => x.tickets);
      let tokens = null, m = multOf(days), tickets = null, found = false, msg = '';
      mineD = null; mineM = null;
      if (ADDR.test(v)) {
        if (!d || !d.tickets) msg = 'Wallet lookups start with the first measurement.';
        else {
          setText(note, 'Looking it up…');
          const h = await holdersOf(d.id);
          if (me !== run) return;
          const f = h && h.holders.find((x) => x.owner === v);
          if (!h) msg = 'Couldn’t load that measurement’s list. Try again in a moment.';
          else if (!f) msg = 'Not in the ' + hhmm(at(d)) + ' measurement. Hold ' + compact(cfg().minHold) + '+ to enter.';
          else {
            found = true; tokens = tok(f.amount); tickets = f.tickets; m = mult(f); mineD = heldDays(f, h.rule); mineM = m;
            msg = 'In the ' + hhmm(at(d)) + ' measurement: ' + fmt(tokens) + ' tokens, held about ' + daysLbl(mineD) + '.';
          }
        }
      } else {
        const dollars = /^\$|usd$/i.test(v), n = parseAmount(v.replace(/^\$\s*/, '').replace(/\s*usd$/i, ''));
        const t = n == null ? null : dollars ? (price() ? n / price().usd : null) : n;
        if (n == null) msg = v ? 'Paste a wallet address, or type an amount like 2.5m or $50.' : 'Slide to an amount, or paste your wallet.';
        else if (t == null) msg = 'The price isn’t available right now. Type a number of tokens instead.';
        else if (t < cfg().minHold) msg = 'Below the ' + compact(cfg().minHold) + ' minimum' + (price() ? ' (about ' + money(cfg().minHold * price().usd) + ' right now)' : '') + ', so not in the draw.';
        else tokens = Math.round(t);
      }
      curve.classList.toggle('locked', found);
      setText($('#amtVal'), tokens != null ? compact(tokens) : '—');
      const p = price();
      setText($('#oddsUsd'), tokens != null && p ? 'At ' + each(p.usd) + ' a token, ' + compact(tokens) + ' is about ' + money(tokens * p.usd) + '. The minimum, ' + compact(cfg().minHold) + ', is about ' + money(cfg().minHold * p.usd) + '.' : '');
      drawCurve();
      if (tokens != null && !found) tickets = (BigInt(Math.round(tokens)) * unit() * BigInt(Math.round(m * 1000))) / 1000n;
      setText($('#oddsTickets'), tickets != null ? compact(tok(tickets)) : '—');
      setText($('#oddsMult'), tickets != null ? m.toFixed(2) + '×' : '—');
      if (tickets != null && !found && !msg) msg = fmt(Math.round(tokens)) + ' tokens held ' + daysLbl(days) + ' make ' + compact(tok(tickets)) + ' tickets.';
      if (tickets != null && d && d.tickets) {
        const T = BigInt(d.tickets);
        readout(Number((tickets * 1000000n) / (found ? T : T + tickets)) / 1e6);
        setText(basis, 'Against the ' + hhmm(at(d)) + ' UTC list: ' + fmt(d.holders) + ' holders, ' + compact(tok(T)) + ' tickets.');
      } else {
        readout(null);
        setText(basis, tickets == null ? '' : live() ? 'The chances show once the first list is sealed.' : 'The chances show after launch, against the real list.');
      }
      setText(note, msg);
    }
    function fromPointer(e) {
      const r = svg.getBoundingClientRect(), vx = ((e.clientX - r.left) / r.width) * 600;
      days = Math.round(clamp((vx - X0) / (X1 - X0), 0, 1) * endD() * 24) / 24;
      update();
    }
    svg.addEventListener('pointerdown', (e) => { if (mineD != null) return; dragging = true; try { svg.setPointerCapture(e.pointerId); } catch (_) { /* fine */ } fromPointer(e); });
    svg.addEventListener('pointermove', (e) => { if (dragging) fromPointer(e); });
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) svg.addEventListener(ev, () => { dragging = false; });
    svg.addEventListener('keydown', (e) => {
      if (mineD != null) return;
      const k = e.key;
      let d = days;
      if (k === 'ArrowRight' || k === 'ArrowUp') d += 0.25; else if (k === 'ArrowLeft' || k === 'ArrowDown') d -= 0.25;
      else if (k === 'PageUp') d += 1; else if (k === 'PageDown') d -= 1; else if (k === 'Home') d = 0; else if (k === 'End') d = capDays();
      else return;
      e.preventDefault();
      days = clamp(d, 0, endD());
      update();
    });
    rng.addEventListener('input', () => { inp.value = fmt(fromRange()); syncRange(); rng.setAttribute('aria-valuetext', inp.value + ' tokens'); update(); });
    inp.addEventListener('input', () => {
      const n = parseAmount(inp.value);
      const v = inp.value.trim(), t = /^\$|usd$/i.test(v) ? (price() && n != null ? n / price().usd : null) : n;
      if (t != null && t > 0 && !ADDR.test(v)) { rng.value = String(Math.round(clamp(((Math.log10(t) - LO) / 3) * 1000, 0, 1000))); syncRange(); }
      update();
    });
    inp.value = fmt(fromRange());
    syncRange();
    return { update };
  })();

  // ---- how a measurement works: five steps, one drawing that changes with them. With a real
  // draw it shows that draw's list, fingerprint, round, ticket and prize; before, no numbers.
  const how = !$('#howCv') ? { setData() {}, values() {}, redraw() {} } : (() => {
    const cv = $('#howCv'), lis = $$('#howSteps li'), g = cv.getContext('2d'), DUR = 3800;
    let W = 0, H = 0, dpr = 1, step = 0, t0 = 0, seen = false, running = false, autoAt = 0, pausedUntil = 0, data = null;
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
      const v = (i, html) => { const el = $('#hv' + i); if (el.innerHTML !== html) el.innerHTML = html; };
      if (!d) { const w = live() ? 'Fills in after the first draw.' : 'Fills in with each real draw after launch.'; for (let i = 0; i < 5; i++) v(i, i ? '' : w); return; }
      const w = d.winners[0];
      v(0, esc(hhmm(at(d))) + ' UTC: ' + fmt(d.holders) + ' holders' + (h ? ', ' + compact(tok(h.total)) + ' tickets' : ''));
      v(1, 'sha256 ' + esc(String(d.snapshotHash).slice(0, 20)) + '…');
      v(2, d.round != null ? 'drand round ' + fmt(d.round) : 'waiting for the round');
      v(3, (w.ticket != null && w.of ? 'ticket ' + compact(tok(w.ticket)) + ' of ' + compact(tok(w.of)) + ', ' : '') + esc(short(w.owner)));
      v(4, w.paid ? sol(w.paid.lamports) + ' SOL, <a href="https://solscan.io/tx/' + encodeURIComponent(w.paid.sig) + '" target="_blank" rel="noopener">transaction</a>' : (d.prizeLamports ? sol(d.prizeLamports) + ' SOL, ' : '') + 'payout pending');
    }
    function size() {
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
    function kick() { if (still) return draw(performance.now() + 5000); if (!running && seen) { running = true; requestAnimationFrame(frame); } }
    function frame(t) {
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
    new ResizeObserver(size).observe(cv);
    new IntersectionObserver((es) => { seen = es[0].isIntersecting; if (seen) go(step, false); }, { threshold: 0.25 }).observe(cv);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => draw(performance.now()));
    go(0, false);
    return { setData, values, redraw: () => draw(performance.now()) };
  })();

  // ---- observations: the last collapse with its spectrum, then the log
  const tag = (d) => (d.status === 'paid' ? '<span class="tag paid">Paid</span>' : d.status === 'drawn' ? '<span class="tag wait">Payout pending</span>'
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
    for (let i = 0; i < hs.length; i++) { acc += hs[i].tickets; cum[i + 1] = Number((acc * 1000000n) / h.total) / 1e6; }
    let win = -1;
    for (let i = 0; i < hs.length; i++) {
      if (hs[i].owner === owner) { win = i; continue; }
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
  let tape = null, hoverIx = -1, cum = [];
  async function renderLast() {
    const d = lastDrawn(), body = $('#lastBody');
    if (!body || net === 'wait') return;
    if (!d) {
      body.dataset.id = '';
      body.innerHTML = '<p class="empty">' + (live() ? 'No collapse yet. The first lands at ' + hhmm(nextAt()) + ' UTC.' : 'Nothing measured yet. The first collapse comes right after launch.') + '</p>';
      return;
    }
    if (body.dataset.id === d.id) {
      const st = $('#lastSt');
      if (st) st.innerHTML = tag(d);
      return;
    }
    body.dataset.id = d.id;
    const w = d.winners[0], a = at(d);
    body.innerHTML = '<div class="last-top"><div><div class="lt-when">Collapsed at ' + hhmm(a) + ' UTC, ' + day(a) + '</div><div class="lt-addr">' + esc(w.owner) + '</div></div>'
      + '<div class="lt-won">' + (d.prizeLamports ? sol(d.prizeLamports) : '—') + '<small>SOL</small></div></div>'
      + '<div class="facts"><div><span>Holders in the list</span><b>' + fmt(d.holders) + '</b></div>'
      + '<div><span>Winner’s hold bonus</span><b>' + (w.tickets && w.amount ? Pick.multiplier(w.amount, w.tickets).toFixed(2) + '×' : '—') + '</b></div>'
      + '<div><span>drand round</span><b>' + (d.round != null ? fmt(d.round) : '—') + '</b></div>'
      + '<div><span>Status</span><b id="lastSt">' + tag(d) + '</b></div>'
      + '<a href="/verify#' + esc(d.id) + '">Re-run this draw</a></div>'
      + '<div class="spec"><div class="spec-h"><span>The ' + hhmm(a) + ' list: every holder, as wide as their tickets. Gold is the winning ticket.</span></div>'
      + '<div class="tape" id="tape"><canvas id="tapeCv" role="img" aria-label="Every holder in the draw as a band as wide as their tickets, the winner in gold"></canvas>'
      + '<div class="needle" id="needle" hidden><span id="needleLbl"></span></div><div class="tip" id="tip" hidden></div></div>'
      + '<div class="axis"><span>Ticket 0</span><span id="tapeTotal"></span></div></div>';
    bindTape();
    const h = await holdersOf(d.id);
    if (body.dataset.id !== d.id) return;
    if (!h) { setText($('#tapeTotal'), 'List unavailable'); return; }
    tape = { h, owner: w.owner, ticket: BigInt(w.ticket || 0) };
    setText($('#tapeTotal'), fmt(tok(h.total)) + ' tickets');
    paintTape();
    const n = $('#needle'), pct = Number((tape.ticket * 1000000n) / h.total) / 1e4;
    n.hidden = false; n.style.setProperty('--x', pct + '%');
    setText($('#needleLbl'), 'Ticket ' + fmt(tok(tape.ticket)));
    const tw = $('#tape').clientWidth, lw = $('#needleLbl').offsetWidth;
    n.classList.toggle('r', (pct / 100) * tw + lw + 16 > tw);   // the label goes left of the needle when it would run off
    if (!still) needleIo.observe($('#tape'));
  }
  let howKey = '';
  async function renderHow() {   // the five steps, with the last real draw's numbers
    if (!byId('howCv') || net === 'wait') return;
    const d = lastDrawn(), key = d ? d.id + d.status : 'none';
    if (key === howKey) return;
    howKey = key;
    if (!d) { how.setData(null); how.values(null); return; }
    how.values(d, null);
    const [h, full] = await Promise.all([holdersOf(d.id), fullDraw(d.id)]);
    if (howKey !== key) return;
    how.setData(d, h, full); how.values(d, h);
  }
  const needleIo = new IntersectionObserver((es) => {
    for (const e of es) if (e.isIntersecting) { const n = e.target.querySelector('.needle'); if (n) n.classList.add('go'); needleIo.unobserve(e.target); }
  }, { threshold: 0.6 });
  function paintTape() { const cv = $('#tapeCv'); if (cv && tape) cum = paintStrip(cv, tape.h, tape.owner, hoverIx); }
  function bindTape() {
    const cv = $('#tapeCv'), tip = $('#tip');
    cv.addEventListener('pointermove', (e) => {
      if (!tape || cum.length < 2) return;
      const r = cv.getBoundingClientRect(), f = (e.clientX - r.left) / r.width;
      let lo = 0, hi = cum.length - 2;
      while (lo < hi) { const m = (lo + hi) >> 1; if (cum[m + 1] <= f) lo = m + 1; else hi = m; }
      const hd = tape.h.holders[lo];
      if (!hd) return;
      if (lo !== hoverIx) { hoverIx = lo; paintTape(); }
      tip.hidden = false;
      tip.style.left = clamp(e.clientX - r.left, 150, r.width - 150) + 'px';
      tip.textContent = holderLine(hd, tape.h.total) + (hd.owner === tape.owner ? '   winner' : '');
    });
    cv.addEventListener('pointerleave', () => { hoverIx = -1; tip.hidden = true; paintTape(); });
  }
  if ($('#lastBody')) new ResizeObserver(() => paintTape()).observe($('#lastBody'));

  function renderDraws() {
    const ds = drawsList(), el = $('#drawsBody');
    if (!el || net === 'wait') return;
    setText($('#logNote'), ds.length ? 'The latest ' + ds.length + ', newest first' : '');
    if (!ds.length) {
      el.innerHTML = '<p class="empty">' + (live() ? 'The first measurement is sealed at ' + hhmm(nextAt()) + ' UTC.' : 'Every measurement will be listed here with its list, its drand round and its payout.') + '</p>';
      return;
    }
    el.innerHTML = '<table class="tbl"><thead><tr><th>Time, UTC</th><th class="r hide-s">Holders</th><th class="r hide-m">drand round</th><th>Collapsed to</th><th class="r">Prize</th><th class="hide-s">Status</th><th class="r"><span class="sr">Re-run</span></th></tr></thead><tbody>'
      + ds.map((d) => {
        const a = at(d), w = d.winners && d.winners[0];
        return '<tr><td class="t"><b>' + hhmm(a) + '</b><small>' + day(a) + '</small></td>'
          + '<td class="r hide-s">' + fmt(d.holders) + '</td>'
          + '<td class="r hide-m mono">' + (d.round != null ? fmt(d.round) : '—') + '</td>'
          + '<td class="mono">' + (w ? esc(short(w.owner)) : '<span class="mut">' + (d.status === 'skipped' ? esc(d.reason || 'Skipped') : 'Measuring…') + '</span>') + '</td>'
          + '<td class="r">' + (d.prizeLamports ? sol(d.prizeLamports) + ' SOL' : '—') + '</td>'
          + '<td class="hide-s">' + tag(d) + '</td>'
          + '<td class="r"><a href="/verify#' + esc(d.id) + '">Re-run</a></td></tr>';
      }).join('') + '</tbody></table>';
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
      const sub = '<span>' + esc(everyWords()) + ',</span> <span>one holder takes ' + esc(c.prizePercent >= 100 ? 'the pot' : shareTxt()) + '.</span>';
      if (hs.innerHTML !== sub) hs.innerHTML = sub;
      const u = m >= 60 ? (x) => +(x / 60).toFixed(1) + 'h' : (x) => pad(Math.round(x));
      setText(byId('rl1'), u(m / 3)); setText(byId('rl2'), u((2 * m) / 3)); setText(byId('rl3'), u(m));
    }
    setText(byId('caBtn'), has ? 'Copy CA' : 'CA soon');
    setText(byId('caText'), has ? short(c.mint) : 'CA soon');
    if (byId('caKey')) byId('caKey').hidden = !has;
    for (const b of [byId('caBtn'), byId('copyCa')]) if (b) b.setAttribute('aria-disabled', String(!has));
    const chart = has ? 'https://dexscreener.com/solana/' + encodeURIComponent(c.mint) : '#';
    if (byId('chart')) { byId('chart').setAttribute('aria-disabled', String(!has)); byId('chart').href = chart; }
    if (byId('fChart')) { byId('fChart').hidden = !has; byId('fChart').href = chart; }
    for (const x of [byId('xLink'), byId('fX')]) if (x) { x.hidden = !c.xUrl; if (c.xUrl) x.href = c.xUrl; }
    if (byId('potLink')) byId('potLink').innerHTML = c.pot ? 'The pot wallet is <a href="https://solscan.io/account/' + encodeURIComponent(c.pot) + '" target="_blank" rel="noopener">' + esc(short(c.pot)) + '</a>.' : '';
  }
  async function copyCa(e) {
    const c = cfg();
    if (!c.mint) return;
    const b = e.currentTarget, el = b.id === 'copyCa' ? $('#caKey') : b, was = el.textContent;
    try { await navigator.clipboard.writeText(c.mint); el.textContent = 'Copied'; } catch (_) { el.textContent = 'Select it'; }
    setTimeout(() => { el.textContent = was; }, 1500);
  }
  for (const b of [byId('caBtn'), byId('copyCa')]) if (b) b.addEventListener('click', copyCa);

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
  function checkHead(title, date) { $('#cTitle').innerHTML = esc(title) + '<em id="cDate">' + esc(date) + '</em>'; }
  async function showCheck(want) {
    const me = ++checkRun, ds = drawsList();
    const id = want || (lastDrawn() || ds[0] || {}).id;
    $('#cPicks').innerHTML = ds.map((d) => '<a href="/verify#' + esc(d.id) + '"' + (d.id === id ? ' class="on" aria-current="page"' : '') + '>' + hhmm(at(d)) + '</a>').join('');
    const ol = $('#cSteps');
    ol.innerHTML = '';
    if (!id) {
      checkHead('Nothing measured yet.', '');
      setText($('#cSub'), live() ? 'The first measurement is sealed at ' + hhmm(nextAt()) + ' UTC. Come back after it to re-run it here.' : S ? 'Draws start when the coin launches. Every one of them can be re-run here.' : 'This copy of the site has no live data. Draws can be re-run on the live site once the coin launches.');
      return;
    }
    const a = idAt(id);
    checkHead(isFinite(a) ? 'The ' + hhmm(a) + ' measurement.' : 'Re-run a measurement.', isFinite(a) ? day(a) + ', ' + new Date(a).getUTCFullYear() + ', UTC' : '');
    setText($('#cSub'), 'Your browser repeats the measurement, step by step, with nothing taken on trust.');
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
        ['Locked', utc(d.committedAt) + ', slot ' + fmt(d.slot)],
        ['File', '<span class="fr"><button class="copy" type="button" id="cpSnap">Copy</button><details><summary>Show</summary><pre>' + esc(h.text) + '</pre></details></span>']]));
      $('#cpSnap').addEventListener('click', async (e) => {
        const b = e.currentTarget;
        try { await navigator.clipboard.writeText(h.text); b.textContent = 'Copied'; setTimeout(() => { b.textContent = 'Copy'; }, 1500); }
        catch (_) { b.textContent = 'Copying is blocked here. Open Show and select it.'; }
      });
    }

    const sH = step(ol, 'Hold time carried over');
    if (!h) sH.set('wait', 'Needs the list first.');
    else if (!h.rule) sH.set('ok', 'This list counts tokens only, with no hold bonus.');
    else if (!h.meta.prev || h.meta.prev === '-') sH.set('ok', 'The first measurement on record: every holder starts at 1×.' + kv([['Rule', '+' + h.rule.perDay / 1000 + '× per day held, up to ' + h.rule.max + '×']]));
    else {
      const ph = await holdersOf(h.meta.prev);
      if (me !== checkRun) return;
      if (!ph) sH.set('wait', 'The previous list (' + esc(h.meta.prev) + ') is no longer kept, so the carried hold times can’t be rechecked here.');
      else {
        const steps = Math.max(1, Math.round((idAt(d.id) - idAt(h.meta.prev)) / (h.rule.every * 60000))), pm = new Map(ph.holders.map((x) => [x.owner, x]));
        let bad = 0, first = null;
        for (const x of h.holders) if (Pick.carry(pm.get(x.owner), x.amount, steps, h.rule) !== x.weight) { bad++; if (!first) first = x.owner; }
        sH.set(bad ? 'no' : 'ok', (bad ? fmt(bad) + ' holders’ hold times don’t follow from the previous list (first: ' + esc(short(first)) + ').' : 'Every holder’s hold time follows from the ' + hhmm(idAt(h.meta.prev)) + ' list, by the rule.')
          + kv([['Rule', '+' + h.rule.perDay / 1000 + '× per day held, up to ' + h.rule.max + '×. Buys start at 1×. ' + sellWords(h.rule.sell) + ' Dropping out resets.'],
            ['Previous list', '<a href="/verify#' + esc(h.meta.prev) + '">' + esc(h.meta.prev) + '</a>'], ['Holders checked', fmt(h.holders.length)]]));
      }
    }

    const lead = d.lead || DRAND.lead, s2 = step(ol, 'Locked before the roll');
    if (d.afterRound == null) s2.set('wait', 'drand’s round hasn’t been noted yet.');
    else if (d.round == null) s2.set('wait', 'Waiting for drand round ' + fmt(d.afterRound + lead) + ', due ' + hms(timeOf(d.afterRound + lead)) + ' UTC.');
    else {
      const ok = d.round === d.afterRound + lead && timeOf(d.round) > d.committedAt;
      s2.set(ok ? 'ok' : 'no', (ok ? 'Round ' + fmt(d.round) + ' came out ' + Math.round((timeOf(d.round) - d.committedAt) / 1000) + ' s after the lock.' : 'The round used is not the one the rule gives.')
        + kv([['Locked', hms(d.committedAt) + ' UTC'], ['Round noted', fmt(d.afterRound) + ', ' + hms(timeOf(d.afterRound)) + ' UTC'], ['Round used', fmt(d.round) + ', ' + hms(timeOf(d.round)) + ' UTC']]));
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
        + kv(mine.map((w, i) => ['Winner' + (mine.length > 1 ? ' ' + (i + 1) : ''), esc(w.owner) + '<br>Ticket ' + fmt(tok(w.ticket)) + ' of ' + fmt(tok(w.of)) + '. Holds ' + fmt(tok(w.amount)) + ' tokens × ' + Pick.multiplier(w.amount, w.tickets).toFixed(2) + ' = ' + fmt(tok(w.tickets)) + ' tickets.'])));
      const cv = $('#miniTape');
      if (cv && mine[0]) paintStrip(cv, h, mine[0].owner, -1);
    }

    const s5 = step(ol, 'Paid'), ws = d.winners || [];
    const all = ws.length && ws.every((w) => w.paid);
    if (!ws.length) s5.set('wait', 'No winner yet.');
    else s5.set(all ? 'ok' : 'wait', (all ? 'Each payout was checked on chain when it was recorded.' : 'Payout pending.')
      + kv(ws.map((w, i) => ['Winner' + (ws.length > 1 ? ' ' + (i + 1) : ''), w.paid ? sol(w.paid.lamports) + ' SOL, <a href="https://solscan.io/tx/' + encodeURIComponent(w.paid.sig) + '" target="_blank" rel="noopener">transaction</a>' : (d.prizeLamports ? sol(d.prizeLamports) + ' SOL, not paid yet' : 'not paid yet')])));
  }

  // ---- the pill: once the hero, or the page's heading, has scrolled out of view
  const pillAnchor = byId('top') || document.querySelector('.page .sh');
  if (pillAnchor && byId('pill')) new IntersectionObserver((es) => { byId('pill').classList.toggle('on', !es[0].isIntersecting); }, { threshold: 0 }).observe(pillAnchor);

  // ---- /verify#<draw id> picks a draw; links from the old one-page site still land in the right place
  const onVerify = !!byId('cSteps');
  const hashId = () => decodeURIComponent(location.hash.slice(1)).replace(/^check-?/, '');
  if (onVerify) window.addEventListener('hashchange', () => showCheck(hashId()));
  if (byId('top') && location.hash) {
    const h = decodeURIComponent(location.hash.slice(1));
    const to = h === 'check' || h.startsWith('check-') ? '/verify' + (h.length > 6 ? '#' + h.slice(6) : '') : { odds: '/odds', how: '/how', obs: '/draws', proof: '/how', faq: '/faq' }[h];
    if (to) location.replace(to);
  }

  // ---- load and keep fresh
  let loading = false, firstLoad = true;
  async function load() {
    if (loading) return;
    loading = true;
    try {
      const r = await getState();
      if (r.j) { S = r.j; net = 'ok'; } else net = r.status;
      const last = lastDrawn(), newest = drawsList()[0];
      if (last && prevLastId && last.id !== prevLastId) { showLastUntil = (last.drawnAt || Date.now()) + 180000; clearInterval(burstTimer); }
      if (firstLoad && last && !still) intro = { from: Date.now() + 2600, until: Date.now() + 9000 };
      if (last) prevLastId = last.id;
      if (newest && plate.id !== newest.id) holdersOf(newest.id).then((h) => { if (h) { plate.setData(newest.id, h); syncHero(); } });
      renderSettings(); renderPot(); renderPrice(); renderMarquee(); renderDraws(); renderLast(); renderHow(); tick();
      if (firstLoad) {
        firstLoad = false;
        if (onVerify) showCheck(hashId());
      }
      odds.update();
    } catch (e) { console.error(e); }
    finally { loading = false; }
  }
  // The headline never runs past its column, whatever the fonts turn out to be.
  function fitHead() {
    const h = $('#h1');
    if (!h) return;
    h.style.fontSize = '';
    let fs = parseFloat(getComputedStyle(h).fontSize);
    while (h.scrollWidth > h.clientWidth + 1 && fs > 40) { fs -= 2; h.style.fontSize = fs + 'px'; }
    plate.relayout();
  }
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(fitHead);
  window.addEventListener('resize', fitHead);
  fitHead();

  renderSettings(); renderMarquee(); tick(); odds.update();
  load();
  setInterval(tick, 1000);
  setInterval(load, 15000);
})();
