/* Collapse: the page. Reads /api/state, runs the
   measurement chamber (countdown, 30-minute ruler, the holders as a wave packet that collapses
   onto each winner), draws the last draw's spectrum, lists the draws, works out odds, and
   checks any draw in the browser: the holder list's hash, the drand round, the pick, the payout. */
(() => {
  'use strict';
  const Pick = window.Pick;
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pad = (n) => String(n).padStart(2, '0');
  const fmt = (n) => Number(n).toLocaleString('en-US');
  const short = (a) => (a ? a.slice(0, 4) + '…' + a.slice(-4) : '—');
  const sol = (l) => { const v = Number(l) / 1e9; return v >= 100 ? v.toFixed(1) : v >= 1 ? v.toFixed(2) : v.toFixed(3); };
  const idAt = (id) => { const m = /^(\d{4})-(\d{2})-(\d{2})(?:-(\d{2})(\d{2}))?$/.exec(id || ''); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0)) : NaN; };
  const hhmm = (ms) => { const d = new Date(ms); return pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes()); };
  const hms = (ms) => { const d = new Date(ms); return hhmm(ms) + ':' + pad(d.getUTCSeconds()); };
  const day = (ms) => new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  const utc = (ms) => (ms ? new Date(ms).toUTCString().replace('GMT', 'UTC') : '—');
  const compact = (n) => (n >= 1e9 ? +(n / 1e9).toFixed(2) + 'B' : n >= 1e6 ? +(n / 1e6).toFixed(n >= 1e8 ? 0 : 1) + 'M' : n >= 1e3 ? Math.round(n / 1e3) + 'K' : String(Math.round(n)));
  const ADDR = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
  const still = !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
  const C = { violet: '#8C72FF', lav: '#C3B4FF', blue: '#6E8BFF', cyan: '#5FD9FF', amber: '#FFB547' };
  // drand quicknet: a round every 3 seconds since genesis. Same constants as lib/beacon.js.
  const DRAND = { hash: '52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971', genesis: 1692803367, period: 3, lead: 10,
    relays: ['https://api.drand.sh', 'https://drand.cloudflare.com', 'https://api2.drand.sh'], lib: 'https://cdn.jsdelivr.net/npm/drand-client@1/+esm' };
  const timeOf = (r) => (DRAND.genesis + (r - 1) * DRAND.period) * 1000;

  // ---- data: the site's API
  const json = (u) => fetch(u, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null));
  const src = {
    state: () => json('/api/state'),
    draw: (id) => json('/api/draw?id=' + encodeURIComponent(id)),
    snapshot: (id) => fetch('/api/draw?id=' + encodeURIComponent(id) + '&snapshot=1').then((r) => (r.ok ? r.text() : null)),
  };
  const lists = new Map();   // draw id -> Promise<{ text, holders, total } | null>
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

  let S = null, prevLastId = null, showLastUntil = 0;
  const everyMs = () => (S && S.drawEveryMin ? S.drawEveryMin : 30) * 60000;
  const unit = () => 10n ** BigInt(S && S.decimals != null ? S.decimals : 6);
  const tok = (raw) => Number(BigInt(raw) / unit());
  const live = () => !!(S && S.live && S.live.mint);
  const lastDrawn = () => (S && S.draws ? S.draws.find((d) => (d.status === 'drawn' || d.status === 'paid') && d.winners && d.winners.length) : null);
  const everyLbl = () => { const m = S && S.drawEveryMin ? S.drawEveryMin : 30; return m === 1440 ? 'Daily' : m === 60 ? 'Every hour' : m > 60 ? 'Every ' + m / 60 + ' h' : 'Every ' + m + ' min'; };
  const share = () => { const p = S ? S.prizePercent : 100; return p >= 100 ? 'the whole pot' : p === 50 ? 'half the pot' : p + '% of the pot'; };
  const nextAt = () => Math.floor(Date.now() / everyMs()) * everyMs() + everyMs();

  // ---- the wave function: the holders of the latest draw as a wave packet, one place per
  // holder along the line, taller where more tokens are held. A draw collapses it to the winner.
  const wave = (() => {
    const cv = $('#wave'), box = $('#waveBox'), tipEl = $('#waveTip'), M = 320;
    let W = 0, H = 0, dpr = 1, dens = null, list = null, listId = null, want = null;
    let winX = 0.5, c = 0, target = 0, phase = 0, last = 0, hoverX = -1, seen = true, running = false;
    const A = new Float32Array(M + 1);
    function synth() {   // before there is a holder list: a plain wave packet
      const d = new Float32Array(M);
      for (let j = 0; j < M; j++) { const x = (j + 0.5) / M; d[j] = Math.exp(-0.5 * ((x - 0.5) / 0.17) ** 2) * (0.7 + 0.3 * Math.cos(x * 19)); }
      return d;
    }
    dens = synth();
    function setData(id, h) {
      if (listId === id) return;
      listId = id; list = h;
      const N = h.holders.length, s = Math.max(1.4 / N, 0.005), d = new Float32Array(M);
      for (let i = 0; i < N; i++) {
        const xi = (i + 0.5) / N, wi = Number((h.holders[i].tickets * 1000000n) / h.total) / 1e6;
        const j0 = Math.max(0, Math.floor((xi - 4 * s) * M)), j1 = Math.min(M - 1, Math.ceil((xi + 4 * s) * M));
        for (let j = j0; j <= j1; j++) { const dx = ((j + 0.5) / M - xi) / s; d[j] += wi * Math.exp(-0.5 * dx * dx); }
      }
      let mx = 0;
      for (let j = 0; j < M; j++) mx = Math.max(mx, d[j]);
      for (let j = 0; j < M; j++) d[j] = Math.pow(d[j] / (mx || 1), 0.45);
      dens = d;
      if (want) collapseTo(want);
      kick();
    }
    function collapseTo(owner) {
      want = owner;
      if (!list) return;
      const i = list.holders.findIndex((h) => h.owner === owner);
      if (i < 0) return;
      winX = (i + 0.5) / list.holders.length;
      if (target !== 1) { target = 1; kick(); }
    }
    function release() { want = null; if (target !== 0) { target = 0; kick(); } }
    function size() {
      dpr = Math.min(2, window.devicePixelRatio || 1);
      W = cv.clientWidth; H = cv.clientHeight;
      cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
      kick();
    }
    function frame(t) {
      const dt = Math.min(0.05, (t - last) / 1000 || 0);
      last = t;
      if (!still) phase += dt * 2.4;
      c += (target - c) * (still ? 1 : Math.min(1, dt * 2.1));
      paint();
      const moving = !still && seen && !document.hidden && !$('#home').hidden;
      if (moving) requestAnimationFrame(frame); else running = false;
    }
    function kick() { if (!running) { running = true; requestAnimationFrame(frame); } }
    function paint() {
      if (!W || !H) return;
      const g = cv.getContext('2d');
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, W, H);
      const mid = H * 0.5, amp = H * 0.44, sw = 0.005 + 0.06 * (1 - c);
      let mx = 0;
      for (let j = 0; j <= M; j++) {
        const x = j / M, base = dens[Math.min(M - 1, j)], spike = Math.exp(-0.5 * ((x - winX) / sw) ** 2);
        A[j] = (1 - c) * base + c * spike;
        if (A[j] > mx) mx = A[j];
      }
      const k = mx > 0 ? 1 / mx : 1;
      g.strokeStyle = 'rgba(195,180,255,.12)'; g.lineWidth = 1; g.setLineDash([3, 5]);
      g.beginPath(); g.moveTo(0, mid); g.lineTo(W, mid); g.stroke(); g.setLineDash([]);
      // |ψ| envelope
      g.beginPath();
      for (let j = 0; j <= M; j++) g.lineTo((j / M) * W, mid - amp * A[j] * k);
      for (let j = M; j >= 0; j--) g.lineTo((j / M) * W, mid + amp * A[j] * k);
      g.closePath();
      const fill = g.createLinearGradient(0, mid - amp, 0, mid + amp);
      fill.addColorStop(0, 'rgba(140,114,255,.05)'); fill.addColorStop(0.5, 'rgba(140,114,255,.26)'); fill.addColorStop(1, 'rgba(140,114,255,.05)');
      g.fillStyle = fill; g.fill();
      g.strokeStyle = 'rgba(195,180,255,.4)'; g.lineWidth = 1; g.stroke();
      // the collapse: an amber glow on the one place left
      if (c > 0.02) {
        const x = winX * W, gl = g.createRadialGradient(x, mid, 0, x, mid, H * 0.6);
        gl.addColorStop(0, 'rgba(255,181,71,' + 0.45 * c + ')'); gl.addColorStop(1, 'rgba(255,181,71,0)');
        g.fillStyle = gl; g.fillRect(x - H, 0, 2 * H, H);
      }
      // Re ψ: the carrier oscillating inside the envelope
      const car = g.createLinearGradient(0, 0, W, 0);
      car.addColorStop(0, C.violet); car.addColorStop(0.5, C.cyan); car.addColorStop(1, C.violet);
      g.strokeStyle = c > 0.6 ? C.amber : car; g.lineWidth = 1.6; g.shadowColor = c > 0.6 ? C.amber : C.violet; g.shadowBlur = 10;
      g.beginPath();
      const kk = 2 * Math.PI * (20 + 60 * c), steps = Math.max(400, Math.round(W * 1.5));
      for (let s = 0; s <= steps; s++) {
        const x = s / steps, jf = x * M, j = Math.floor(jf), a = (A[j] + (A[Math.min(M, j + 1)] - A[j]) * (jf - j)) * k;
        g.lineTo(x * W, mid - amp * a * Math.cos(kk * x - phase));
      }
      g.stroke(); g.shadowBlur = 0;
      if (hoverX >= 0 && list) {
        g.strokeStyle = 'rgba(242,239,255,.45)'; g.lineWidth = 1;
        g.beginPath(); g.moveTo(hoverX * W, 0); g.lineTo(hoverX * W, H); g.stroke();
      }
    }
    cv.addEventListener('pointermove', (e) => {
      if (!list) return;
      const r = cv.getBoundingClientRect(), f = Math.min(0.9999, Math.max(0, (e.clientX - r.left) / r.width));
      const i = Math.floor(f * list.holders.length), h = list.holders[i];
      hoverX = f; kick();
      tipEl.hidden = false;
      tipEl.style.left = Math.min(Math.max(e.clientX - r.left, 120), r.width - 120) + 'px';
      tipEl.textContent = holderLine(h, list.total);
    });
    cv.addEventListener('pointerleave', () => { hoverX = -1; tipEl.hidden = true; kick(); });
    const waveRo = new ResizeObserver(size);
    waveRo.observe(box);
    const waveIo = new IntersectionObserver((es) => { seen = es[0].isIntersecting; if (seen) kick(); });
    waveIo.observe(box);
    document.addEventListener('visibilitychange', kick);
    return { setData, collapseTo, release, kick, get id() { return listId; } };
  })();

  // "4.1M tokens  3.2×  1.84%": what a holder holds, their hold bonus, their share of the tickets
  const mult = (h) => Pick.multiplier(h.amount, h.tickets);
  const holderLine = (h, total) => short(h.owner) + '  ' + compact(tok(h.amount)) + ' tokens  ' + mult(h).toFixed(1) + '×  ' + (Number((h.tickets * 100000n) / total) / 1000).toFixed(2) + '%';
  const heldDays = (h, r) => (h.amount > 0n && r ? (Number((h.weight * 1000n) / h.amount) / 1000) * r.every / 1440 : 0);

  // ---- the chamber's words
  function syncChamber() {
    if (!S) return;
    const now = Date.now(), last = lastDrawn(), newest = S.draws && S.draws[0];
    $('#bPot').textContent = 'Pot ' + (S.potLamports != null ? sol(S.potLamports) + ' SOL' : '—');
    $('#psiN').textContent = newest ? fmt(newest.holders) : '—';
    let state, right = '', clk = 'Next measurement';
    if (!live()) { state = 'Waiting for launch'; clk = 'Starts at launch'; wave.release(); }
    else if (newest && newest.status === 'committed' && now - (newest.scheduledAt || idAt(newest.id)) < everyMs()) {
      state = 'Measuring: drand rolls 30 s after the lock'; clk = 'Measuring'; wave.release();
    } else if (last && (still || now < showLastUntil)) {
      wave.collapseTo(last.winners[0].owner);
      state = (now - (last.drawnAt || 0) < 180000 ? 'Collapsed to ' : 'Last collapse ') + short(last.winners[0].owner);
      right = last.prizeLamports ? '+' + sol(last.prizeLamports) + ' SOL' : '';
    } else {
      wave.release();
      state = last ? 'Last collapse ' + hhmm(last.scheduledAt || idAt(last.id)) + ': ' + short(last.winners[0].owner) : 'No collapse yet';
      right = last && last.prizeLamports ? sol(last.prizeLamports) + ' SOL' : '';
    }
    if ($('#bState').textContent !== state) $('#bState').textContent = state;
    if ($('#bRight').textContent !== right) $('#bRight').textContent = right;
    const lbl = $('#clkLbl');
    if (lbl.firstChild.textContent !== clk) lbl.firstChild.textContent = clk;
  }

  let lastSlot = 0, burstTimer = null;
  function tick() {
    const now = Date.now(), ev = everyMs(), start = Math.floor(now / ev) * ev, left = Math.max(0, Math.ceil((start + ev - now) / 1000)), on = live();
    const txt = !on ? '--:--' : left >= 3600 ? pad(Math.floor(left / 3600)) + ':' + pad(Math.floor(left / 60) % 60) : pad(Math.floor(left / 60)) + ':' + pad(left % 60);
    const clock = $('#clock');
    if (clock.textContent !== txt) clock.textContent = txt;
    const f = on ? ((now - start) / ev) * 100 : 0;
    $('#rlFill').style.width = f + '%'; $('#rlMark').style.left = f + '%';
    $('#clkAt').textContent = on ? hhmm(start + ev) + ' UTC' : '—';
    if (on && lastSlot && start !== lastSlot) burst();   // a new draw is being sealed: look for it often
    lastSlot = start;
    syncChamber();
  }
  function burst() {
    let n = 0;
    clearInterval(burstTimer);
    burstTimer = setInterval(() => { load(); if (++n >= 30) clearInterval(burstTimer); }, 4000);
  }

  // ---- entangled cursor: move one, the other mirrors it across the hero
  if (!still && window.matchMedia && matchMedia('(pointer: fine)').matches) {
    const hero = $('#hero'), me = document.createElement('i'), tw = document.createElement('i');
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), ln = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    me.className = 'twin-me'; tw.className = 'twin'; svg.setAttribute('class', 'link'); svg.setAttribute('aria-hidden', 'true'); svg.appendChild(ln);
    hero.append(svg, me, tw);
    hero.addEventListener('pointermove', (e) => {
      const r = hero.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, tx = r.width - x, ty = r.height - y;
      me.style.transform = 'translate(' + x + 'px,' + y + 'px)'; tw.style.transform = 'translate(' + tx + 'px,' + ty + 'px)';
      ln.setAttribute('x1', x); ln.setAttribute('y1', y); ln.setAttribute('x2', tx); ln.setAttribute('y2', ty);
      me.style.opacity = '1'; tw.style.opacity = '1'; ln.style.opacity = '.3';
    });
    hero.addEventListener('pointerleave', () => { me.style.opacity = '0'; tw.style.opacity = '0'; ln.style.opacity = '0'; });
  }

  // ---- text from the settings
  function renderSettings() {
    for (const el of document.querySelectorAll('[data-every]')) el.textContent = everyLbl();
    $('#sPrize').textContent = share().charAt(0).toUpperCase() + share().slice(1);
    $('#sMin').textContent = compact(S.minHold) + '+ held';
    const m = S.drawEveryMin, every = m === 30 ? 'Every 30 minutes' : m === 60 ? 'Every hour' : 'Every ' + m + ' minutes';
    const pd = S.holdPerDay || 1, mx = S.holdMax || 5;
    $('#heroSub').textContent = every + ', one holder takes ' + (S.prizePercent >= 100 ? 'the pot' : share()) + '.';
    $('#hSeal').textContent = 'Tickets = tokens × hold bonus. Every token earns +' + pd + '× per day held, up to ' + mx + '×. New buys start at 1×. Drop under ' + compact(S.minHold) + ' and it resets.';
    $('#hMeasure').textContent = (m === 30 ? 'At :00 and :30' : everyLbl()) + '. The roll lands 30 seconds after the lock, from the League of Entropy’s public beacon.';
    $('#hWin').textContent = share().charAt(0).toUpperCase() + share().slice(1) + ', paid on chain.';
    $('#rl10').textContent = pad(Math.round(m / 3)); $('#rl20').textContent = pad(Math.round((2 * m) / 3)); $('#rl30').textContent = pad(m);
    const x = $('#xLink'); x.hidden = !S.xUrl; if (S.xUrl) x.href = S.xUrl;
    const has = !!S.mint;
    $('#caText').textContent = has ? short(S.mint) : 'CA soon';
    $('#caBtn').textContent = has ? 'Copy CA' : 'CA soon';
    for (const b of [$('#caBtn'), $('#copyCa')]) b.setAttribute('aria-disabled', String(!has));
    const ch = $('#chart'); ch.setAttribute('aria-disabled', String(!has)); ch.href = has ? 'https://dexscreener.com/solana/' + encodeURIComponent(S.mint) : '#';
  }
  async function copyCa(e) {
    if (!S || !S.mint) return;
    const b = e.currentTarget, was = b.textContent;
    try { await navigator.clipboard.writeText(S.mint); b.textContent = 'Copied'; } catch (_) { b.textContent = short(S.mint); }
    setTimeout(() => { b.textContent = was; }, 1500);
  }
  $('#caBtn').addEventListener('click', copyCa);
  $('#copyCa').addEventListener('click', copyCa);

  const pill = (d) => (d.status === 'paid' ? '<span class="pl">Paid</span>' : d.status === 'drawn' ? '<span class="pl wait">Payout pending</span>'
    : d.status === 'committed' ? '<span class="pl live">Measuring</span>' : '<span class="pl off">Skipped</span>');

  // ---- the spectrum: every holder as a line, as wide as their tickets; the winner glows amber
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
    const grad = g.createLinearGradient(0, 0, W, 0);
    grad.addColorStop(0, C.violet); grad.addColorStop(0.55, C.blue); grad.addColorStop(1, C.cyan);
    let win = -1;
    for (let i = 0; i < hs.length; i++) {
      if (hs[i].owner === owner) { win = i; continue; }
      const x0 = cum[i] * W, w = (cum[i + 1] - cum[i]) * W;
      g.globalAlpha = i === hover ? 1 : [1, 0.6, 0.35][i % 3];
      g.fillStyle = i === hover ? '#FFFFFF' : grad;
      g.fillRect(x0, H * 0.12, w > 2.5 ? w - 1 : Math.max(w, 0.5), H * 0.76);
    }
    g.globalAlpha = 1;
    if (win >= 0) {
      const x0 = cum[win] * W, w = Math.max((cum[win + 1] - cum[win]) * W, 3);
      g.shadowColor = C.amber; g.shadowBlur = 16; g.fillStyle = C.amber; g.fillRect(x0, 0, w, H); g.shadowBlur = 0;
    }
    return cum;
  }

  // ---- the last observation
  let tape = null, hoverIx = -1, cum = [];
  async function renderLast() {
    const d = lastDrawn(), body = $('#lastBody'), link = $('#lastCheck');
    if (!d) {
      body.dataset.id = '';
      body.innerHTML = '<div class="empty">' + (live() ? 'The first collapse lands at ' + hhmm(nextAt()) + ' UTC.' : 'Draws start when the coin launches.') + '</div>';
      link.hidden = true;
      return;
    }
    link.hidden = false; link.href = '#check-' + d.id;
    if (body.dataset.id === d.id) { const st = $('#lastSt'); if (st) st.innerHTML = pill(d); return; }
    body.dataset.id = d.id;
    const w = d.winners[0], at = d.scheduledAt || idAt(d.id);
    body.innerHTML = '<div class="last">'
      + '<div><div class="lbl">Collapsed to, ' + hhmm(at) + ' UTC</div><div class="addr v">' + esc(w.owner) + '</div></div>'
      + '<div><div class="lbl">Won</div><div class="won v">' + (d.prizeLamports ? sol(d.prizeLamports) : '—') + '<small>SOL</small></div></div>'
      + '<div><div class="lbl">Status</div><div class="v" id="lastSt">' + pill(d) + '</div></div></div>'
      + '<div class="spec-box"><div class="bl" style="margin-bottom:34px"><span>Spectrum of the ' + hhmm(at) + ' measurement</span><span>Line width = tokens × hold bonus</span></div>'
      + '<div class="tape" id="tape"><canvas id="tapeCv" role="img" aria-label="Every holder in the draw as a line, as wide as their tickets, the winner in amber"></canvas>'
      + '<div class="needle" id="needle" hidden><span id="needleLbl"></span></div><div class="tip" id="tip" hidden></div></div>'
      + '<div class="axis lbl"><span>Ticket 0</span><span id="tapeTotal"></span></div></div>'
      + '<div class="facts"><div><span class="lbl">Holders</span><b>' + fmt(d.holders) + '</b></div>'
      + '<div><span class="lbl">Winner\u2019s hold bonus</span><b id="winMult">' + (w.tickets && w.amount ? Pick.multiplier(w.amount, w.tickets).toFixed(2) + '×' : '—') + '</b></div>'
      + '<div><span class="lbl">drand round</span><b>' + (d.round != null ? fmt(d.round) : '—') + '</b></div></div>';
    bindTape();
    const h = await holdersOf(d.id);
    if (body.dataset.id !== d.id) return;
    if (!h) { $('#tapeTotal').textContent = 'List unavailable'; return; }
    tape = { h, owner: w.owner, ticket: BigInt(w.ticket || 0) };
    $('#tapeTotal').textContent = fmt(tok(h.total));
    paintTape();
    const n = $('#needle'), pct = Number((tape.ticket * 1000000n) / h.total) / 1e4;
    n.hidden = false; n.style.setProperty('--x', pct + '%');
    n.classList.toggle('r', pct > 80); n.classList.toggle('l', pct < 20);
    $('#needleLbl').textContent = 'Ticket ' + fmt(tok(tape.ticket));
    if (!still) needleIo.observe($('#tape'));   // the needle sweeps, then lands, when the spectrum comes into view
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
      tip.style.left = Math.min(Math.max(e.clientX - r.left, 120), r.width - 120) + 'px';
      tip.textContent = holderLine(hd, tape.h.total) + (hd.owner === tape.owner ? '  winner' : '');
    });
    cv.addEventListener('pointerleave', () => { hoverIx = -1; tip.hidden = true; paintTape(); });
  }
  const tapeRo = new ResizeObserver(() => paintTape());
  tapeRo.observe($('#lastBody'));

  // ---- measurements
  function renderDraws() {
    const ds = S.draws || [];
    if (!ds.length) { $('#drawsBody').innerHTML = '<div class="empty">' + (live() ? 'No measurements yet. The first is sealed at ' + hhmm(nextAt()) + ' UTC.' : 'Every measurement will be listed here, with its holder list and the drand round that picked it.') + '</div>'; return; }
    $('#drawsBody').innerHTML = '<table class="tbl"><thead><tr><th>Time</th><th class="r hide-s">Holders</th><th class="r hide-m">drand round</th><th>Collapsed to</th><th class="r">Prize</th><th class="hide-s">Status</th><th><span class="sr">Check</span></th></tr></thead><tbody>'
      + ds.map((d) => {
        const at = d.scheduledAt || idAt(d.id), w = d.winners && d.winners[0];
        return '<tr><td class="t"><b>' + hhmm(at) + '</b><small>' + day(at) + '</small></td>'
          + '<td class="r hide-s">' + fmt(d.holders) + '</td>'
          + '<td class="r hide-m mono">' + (d.round != null ? fmt(d.round) : '—') + '</td>'
          + '<td class="mono">' + (w ? esc(short(w.owner)) : '<span class="mut">' + (d.status === 'skipped' ? esc(d.reason || 'Skipped') : 'Measuring…') + '</span>') + '</td>'
          + '<td class="r">' + (d.prizeLamports ? sol(d.prizeLamports) + ' SOL' : '—') + '</td>'
          + '<td class="hide-s">' + pill(d) + '</td>'
          + '<td class="r"><a href="#check-' + esc(d.id) + '">Re-run</a></td></tr>';
      }).join('') + '</tbody></table>';
  }

  // ---- odds
  const oddsIn = $('#oddsIn'), oddsRange = $('#oddsRange'), oddsHold = $('#oddsHold');
  const holdCapDays = () => ((S && S.holdMax ? S.holdMax : 5) - 1) / (S && S.holdPerDay ? S.holdPerDay : 1);
  const holdDays = () => (Number(oddsHold.value) / 1000) * holdCapDays();
  const holdMult = (days) => Math.min(S && S.holdMax ? S.holdMax : 5, 1 + days * (S && S.holdPerDay ? S.holdPerDay : 1));
  const daysLbl = (d) => (d < 1 / 24 ? 'just bought' : d < 1 ? Math.round(d * 24) + ' h' : +d.toFixed(1) + (d >= 1.95 ? ' days' : ' day'));
  const fromRange = () => Math.round(Math.pow(10, 5 + (3 * Number(oddsRange.value)) / 1000) / 1000) * 1000;
  function parseAmount(v) {
    const m = /^([\d,._\s]+)\s*([kmb])?$/i.exec(v.trim());
    if (!m) return null;
    const n = Number(m[1].replace(/[,_\s]/g, '')) * ({ k: 1e3, m: 1e6, b: 1e9 }[(m[2] || '').toLowerCase()] || 1);
    return isFinite(n) && n > 0 ? n : null;
  }
  const human = (ms) => (ms < 3600e3 ? Math.max(1, Math.round(ms / 60000)) + ' min' : ms < 2 * 864e5 ? +(ms / 3600e3).toFixed(1) + ' h' : ms < 120 * 864e5 ? +(ms / 864e5).toFixed(1) + ' days' : Math.round(ms / (30 * 864e5)) + ' months');
  function readout(p, m) {
    if (p == null) { $('#oddsBig').textContent = '—'; $('#oddsDay').textContent = '—'; $('#oddsWait').textContent = '—'; $('#oddsMult').textContent = '—'; return; }
    const perDay = 1440 / (S.drawEveryMin || 30), daily = 1 - Math.pow(1 - p, perDay);
    $('#oddsBig').innerHTML = p >= 0.5 ? '<small>Chance</small>' + Math.round(p * 100) + '%' : '<small>1 in</small>' + fmt(Math.max(1, Math.round(1 / p)));
    $('#oddsDay').textContent = daily >= 0.995 ? '99%+' : (100 * daily).toFixed(1) + '%';
    $('#oddsWait').textContent = human(everyMs() / p);
    $('#oddsMult').textContent = m.toFixed(2) + '×';
  }
  let oddsRun = 0;
  async function odds() {
    if (!S) return;
    const me = ++oddsRun, d = lastDrawn() || (S.draws || []).find((x) => x.tickets);
    const v = oddsIn.value.trim(), note = $('#oddsNote');
    $('#oddsBasis').textContent = d ? 'From the ' + hhmm(d.scheduledAt || idAt(d.id)) + ' UTC measurement' : '';
    $('#oddsTag').textContent = d ? fmt(d.holders) + ' in the draw' : '';
    const days = holdDays();
    $('#holdVal').textContent = daysLbl(days) + ', ' + holdMult(days).toFixed(1) + '×';
    $('#holdMaxLbl').textContent = +holdCapDays().toFixed(1) + ' days+, ' + (S.holdMax || 5) + '×';
    if (!d || !d.tickets) { readout(null); note.textContent = live() ? 'Odds show after the first measurement.' : 'Odds show after launch.'; return; }
    const T = BigInt(d.tickets), min = BigInt(Math.round(S.minHold)) * unit(), when = hhmm(d.scheduledAt || idAt(d.id));
    let t = null, m = 1, mine = false, msg;
    oddsHold.disabled = false;
    if (ADDR.test(v)) {
      note.textContent = 'Looking it up…';
      const h = await holdersOf(d.id);
      if (me !== oddsRun) return;
      const f = h && h.holders.find((x) => x.owner === v);
      if (!h) msg = 'Couldn’t load that measurement’s holder list.';
      else if (!f) msg = 'Not in the ' + when + ' measurement. Hold ' + compact(S.minHold) + '+ to enter.';
      else {
        t = f.tickets; m = mult(f); mine = true; oddsHold.disabled = true;
        const hd = heldDays(f, h.rule);
        $('#holdVal').textContent = daysLbl(hd) + ', ' + m.toFixed(1) + '×';
        msg = 'In the ' + when + ' measurement: ' + fmt(tok(f.amount)) + ' tokens held about ' + daysLbl(hd) + ', so ' + fmt(tok(f.tickets)) + ' tickets.';
      }
    } else {
      const n = parseAmount(v);
      if (n == null) msg = v ? 'Paste a wallet address, or type an amount like 2.5m.' : 'Paste a wallet, or slide to an amount.';
      else if (BigInt(Math.round(n)) * unit() < min) msg = 'Below the ' + compact(S.minHold) + ' minimum: not in the draw.';
      else {
        m = holdMult(days);
        t = (BigInt(Math.round(n)) * unit() * BigInt(Math.round(m * 1000))) / 1000n;
        msg = fmt(Math.round(n)) + ' tokens held ' + daysLbl(days) + ' = ' + fmt(tok(t)) + ' tickets.';
      }
    }
    note.textContent = msg;
    if (t == null) { readout(null); return; }
    readout(Number((t * 1000000n) / (mine ? T : T + t)) / 1e6, m);
  }
  oddsIn.addEventListener('input', odds);
  oddsRange.addEventListener('input', () => { oddsIn.value = fmt(fromRange()); odds(); });
  oddsHold.addEventListener('input', odds);

  // ---- re-run a measurement
  function step(ol, title) {
    const li = document.createElement('li');
    li.className = 'stp';
    li.innerHTML = '<div class="st" aria-hidden="true">…</div><div><h3>' + esc(title) + '</h3><div class="d">Checking…</div></div>';
    ol.appendChild(li);
    return {
      set(state, html) {
        const st = li.querySelector('.st');
        st.className = 'st ' + state;
        st.textContent = state === 'ok' ? '✓' : state === 'no' ? '✕' : state === 'wait' ? '…' : 'ψ';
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
  async function showCheck(want) {
    const me = ++checkRun, ds = S.draws || [];
    const id = want || (lastDrawn() || ds[0] || {}).id;
    $('#cPicks').innerHTML = ds.map((d) => '<a href="#check-' + esc(d.id) + '"' + (d.id === id ? ' class="on" aria-current="page"' : '') + '>' + hhmm(d.scheduledAt || idAt(d.id)) + '</a>').join('');
    const ol = $('#cSteps');
    ol.innerHTML = '';
    if (!id) { $('#cTitle').textContent = 'Nothing measured yet.'; $('#cDate').textContent = '—'; $('#cSub').textContent = live() ? 'The first measurement is sealed at ' + hhmm(nextAt()) + ' UTC.' : 'Draws start when the coin launches.'; return; }
    const at = idAt(id);
    $('#cTitle').textContent = isFinite(at) ? hhmm(at) + ' measurement' : 'Check a draw.';
    $('#cDate').textContent = isFinite(at) ? day(at) + ', ' + new Date(at).getUTCFullYear() : '—';
    $('#cSub').textContent = 'Your browser repeats the measurement.';
    const d = await src.draw(id);
    if (me !== checkRun) return;
    if (!d) { step(ol, 'That measurement doesn’t exist.').set('no', 'Pick one above.'); return; }

    const s1 = step(ol, 'The sealed list');
    const h = await holdersOf(d.id);
    if (me !== checkRun) return;
    if (!h) s1.set('no', 'The holder list couldn’t be loaded. Lists are kept for ' + (S.snapshotDays || 14) + ' days.');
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
          + kv([['Rule', '+' + h.rule.perDay / 1000 + '× per day held, up to ' + h.rule.max + '×. Buys start at 1×, sells keep their age, dropping out resets.'],
            ['Previous list', '<a href="#check-' + esc(h.meta.prev) + '">' + esc(h.meta.prev) + '</a>'], ['Holders checked', fmt(h.holders.length)]]));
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
        + '<div class="mt"><canvas class="mini" id="miniTape" role="img" aria-label="The holders as lines, winner in amber, needle on the winning ticket"></canvas><i class="needle' + (still ? '' : ' go') + '" style="--x:' + x + '%"></i></div>'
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

  // ---- routes: #check or #check-<draw id> is the re-run view; anything else is the home page
  let pendingCheck = null;
  function route() {
    const h = decodeURIComponent(location.hash.slice(1)), chk = h === 'check' || h.startsWith('check-');
    $('#home').hidden = chk; $('#check').hidden = !chk;
    if (chk) {
      window.scrollTo({ top: 0, behavior: 'instant' });
      if (S) showCheck(h.slice(6)); else pendingCheck = h.slice(6);
    } else {
      const el = h && document.getElementById(h);
      if (el) el.scrollIntoView();
      requestAnimationFrame(() => { paintTape(); wave.kick(); });
    }
  }
  window.addEventListener('hashchange', route);

  // ---- load and keep fresh
  let loading = false, firstLoad = true;
  async function load() {
    if (loading) return;
    loading = true;
    try {
      const j = await src.state();
      if (!j) return;
      S = j;
      const last = lastDrawn(), newest = S.draws && S.draws[0];
      if (last && prevLastId && last.id !== prevLastId) { showLastUntil = (last.drawnAt || Date.now()) + 180000; clearInterval(burstTimer); }
      else if (last && !prevLastId) showLastUntil = Math.max(showLastUntil, Date.now() + 6000);
      if (last) prevLastId = last.id;
      if (newest && wave.id !== newest.id) holdersOf(newest.id).then((h) => { if (h) { wave.setData(newest.id, h); syncChamber(); } });
      renderSettings(); renderDraws(); renderLast(); tick();
      if (firstLoad) {
        firstLoad = false;
        if (!oddsIn.value) oddsIn.value = fmt(fromRange());
        if (pendingCheck !== null) { showCheck(pendingCheck); pendingCheck = null; }
      }
      odds();
    } catch (_) { /* keep what is on screen; try again on the next round */ }
    finally { loading = false; }
  }
  // The headline never runs past its column, whatever font metrics the browser ends up with.
  function fitHead() {
    const h = $('.hero h1');
    if (!h) return;
    h.style.fontSize = '';
    const box = h.parentElement.clientWidth;
    let fs = parseFloat(getComputedStyle(h).fontSize);
    for (const s of h.children) while (s.scrollWidth > box && fs > 28) { fs -= 2; h.style.fontSize = fs + 'px'; }
  }
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(fitHead);
  window.addEventListener('resize', fitHead);
  fitHead();

  route();
  load();
  setInterval(tick, 1000);
  setInterval(load, 15000);
})();
