/* Collapse: the site's effects, in plain canvas.
   - condense(el): a heading arrives as a wave of points that collapses into its letters, left to
     right like a measurement, then hands over to the real text. The wordmark also breaks back into a
     cloud of points while a draw is being measured, and sheds a few points under a mouse.
   - cloud(canvas): every wallet in the next draw orbiting the pot as a point of light. Nearer the
     middle and brighter means better odds.
   Nothing here fetches or changes any data: app.js decides what runs and hands over what it has.
   With reduced motion none of it moves, and the text is simply there. */
(() => {
  'use strict';
  const RM = !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
  const TAU = Math.PI * 2;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const out3 = (t) => 1 - Math.pow(1 - t, 3);
  const out5 = (t) => 1 - Math.pow(1 - t, 5);
  const gauss = () => { let u = 0; while (!u) u = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(TAU * Math.random()); };
  const later = (ms) => new Promise((r) => setTimeout(r, ms));
  const frameP = () => new Promise((r) => requestAnimationFrame(() => r()));
  const ratio = () => Math.min(2, window.devicePixelRatio || 1);
  const LAV = 'rgb(188,169,255)', GOLD = 'rgb(255,224,164)';

  // ---- letters out of a wave of points
  const NOOP = { uncertain() {}, destroy() {} };
  function condense(host, opt) {
    if (RM || !host || !window.ResizeObserver || !window.MutationObserver || !document.fonts || !document.createRange) return NOOP;
    const word = !!(opt && opt.kind === 'word'), quick = !!(opt && opt.quick);
    const PRE = word ? (quick ? 0.22 : 0.45) : 0.14, SWEEP = word ? (quick ? 0.45 : 0.6) : 0.34, FLY = word ? (quick ? 0.65 : 0.8) : 0.55, FADE = 0.36, LAND = 0.42;
    const cv = document.createElement('canvas');
    cv.className = 'qfx';
    cv.setAttribute('aria-hidden', 'true');
    host.classList.add('qx', 'qh');
    host.appendChild(cv);
    const g = cv.getContext('2d');
    let dead = false, raf = 0, mode = 'wait', tMode = 0, tUnc = 0, prevT = 0, want = false, dirty = false, gA = 1;
    let bw = 0, bh = 0, dpr = 1, n = 0, step = 2, dot = 2, fsz = 16, gh = 0, mid = 0, amp = 0, lam = 200;
    let tx, ty, sx, sy, dl, fq, ph, au, fl, px, py, ps, pc, bk, ranges = [], cols = [], grid = null;
    const bufs = [], cnt = [0, 0, 0, 0], sparks = [], CELL = 28;

    // the text as it is drawn: every visible text node with its font and colour
    function texts() {
      const had = host.classList.contains('qh'), out = [];
      if (had) host.classList.remove('qh');   // read the real colours; nothing paints before this task ends
      const w = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
      for (let t = w.nextNode(); t; t = w.nextNode()) {
        const el = t.parentElement;
        if (!el || !/\S/.test(t.data) || el.closest('.sr')) continue;
        const s = getComputedStyle(el);
        if (s.display === 'none' || s.visibility === 'hidden') continue;
        out.push({ t, font: s.fontStyle + ' ' + s.fontWeight + ' ' + s.fontSize + ' ' + s.fontFamily, color: s.color, size: parseFloat(s.fontSize) || 16 });
      }
      if (had) host.classList.add('qh');
      return out;
    }
    // Draws the letters (and the logo) off screen exactly where they sit, and keeps a grid of their
    // pixels as the points' places.
    function measure() {
      const list = texts(), hr = host.getBoundingClientRect(), rg = document.createRange(), gl = [];
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      fsz = 0;
      for (const it of list) {
        const s = it.t.data;
        fsz = Math.max(fsz, it.size);
        for (let i = 0; i < s.length;) {
          const c = s.charCodeAt(i), j = c >= 0xd800 && c <= 0xdbff ? Math.min(s.length, i + 2) : i + 1, ch = s.slice(i, j);
          if (/\S/.test(ch)) {
            rg.setStart(it.t, i); rg.setEnd(it.t, j);
            const r = rg.getClientRects()[0];
            if (r && r.width > 0 && r.height > 0) {
              gl.push({ ch, r, it });
              x0 = Math.min(x0, r.left); y0 = Math.min(y0, r.top); x1 = Math.max(x1, r.right); y1 = Math.max(y1, r.bottom);
            }
          }
          i = j;
        }
      }
      const ims = Array.from(host.querySelectorAll('img')).filter((im) => im.complete && im.naturalWidth), imr = ims.map((im) => im.getBoundingClientRect());
      for (const r of imr) if (r.width) { x0 = Math.min(x0, r.left); y0 = Math.min(y0, r.top); x1 = Math.max(x1, r.right); y1 = Math.max(y1, r.bottom); }
      if (!(x1 > x0) || !(y1 > y0)) return false;
      if (!fsz) fsz = y1 - y0;
      const m = Math.round(clamp(fsz * 0.42, 16, word ? 96 : 40));
      const L = Math.floor(x0 - hr.left - m), T = Math.floor(y0 - hr.top - m), ox = hr.left + L, oy = hr.top + T;
      bw = Math.ceil(x1 - ox + m); bh = Math.ceil(y1 - oy + m);
      if (bw * bh > 9e6) return false;
      const oc = document.createElement('canvas');
      oc.width = bw; oc.height = bh;
      const o = oc.getContext('2d', { willReadFrequently: true }), met = new Map();
      o.textBaseline = 'alphabetic';
      for (const { ch, r, it } of gl) {
        o.font = it.font; o.fillStyle = it.color;
        let mm = met.get(it.font);
        if (!mm) {
          const q = o.measureText('Hg');
          mm = q.fontBoundingBoxAscent > 0 ? { a: q.fontBoundingBoxAscent, d: q.fontBoundingBoxDescent } : { a: it.size * 0.8, d: it.size * 0.2 };
          met.set(it.font, mm);
        }
        o.fillText(ch, r.left - ox, r.top - oy + (r.height - (mm.a + mm.d)) / 2 + mm.a);
      }
      ims.forEach((im, k) => { const r = imr[k]; try { o.drawImage(im, r.left - ox, r.top - oy, r.width, r.height); } catch (_) { /* skipped */ } });
      let px0;
      try { px0 = o.getImageData(0, 0, bw, bh).data; } catch (_) { return false; }
      // a point for every lit pixel; the near-black ones (the logo's dark middle) stay with the page
      const lit = (k) => px0[k + 3] > 110 && 0.2126 * px0[k] + 0.7152 * px0[k + 1] + 0.0722 * px0[k + 2] > 48;
      let fill = 0;
      for (let k = 0; k < px0.length; k += 4) if (lit(k)) fill++;
      if (!fill) return false;
      const narrow = window.innerWidth < 700, want0 = word ? (narrow ? 1700 : 3200) : (narrow ? 1100 : 2100);
      step = Math.max(2, Math.ceil(Math.sqrt(fill / want0)));
      dot = clamp(step * 0.78, 1.3, 3.2);
      const P = [], keys = [];
      for (let y = step >> 1; y < bh; y += step) {
        for (let x = step >> 1; x < bw; x += step) {
          const k = (y * bw + x) * 4;
          if (lit(k)) { P.push(x, y, px0[k], px0[k + 1], px0[k + 2]); keys.push(((px0[k] >> 4) << 8) | ((px0[k + 1] >> 4) << 4) | (px0[k + 2] >> 4)); }
        }
      }
      n = keys.length;
      if (!n) return false;
      placed = where();
      dpr = ratio();
      cv.style.left = L + 'px'; cv.style.top = T + 'px'; cv.style.width = bw + 'px'; cv.style.height = bh + 'px';
      cv.width = Math.round(bw * dpr); cv.height = Math.round(bh * dpr);
      gh = y1 - y0; mid = (y0 + y1) / 2 - oy; amp = gh * (word ? 0.2 : 0.13); lam = clamp(bw / 3.3, 110, 480);
      const F = () => new Float32Array(n);
      tx = F(); ty = F(); sx = F(); sy = F(); dl = F(); fq = F(); ph = F(); au = F(); fl = F(); px = F(); py = F(); ps = F();
      pc = new Uint8Array(n); bk = new Uint16Array(n);
      for (let k = 0; k < 4; k++) bufs[k] = new Int32Array(n);
      // grouped by colour so each colour is set once a frame
      const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => keys[a] - keys[b]);
      cols = []; ranges = [];
      let prev = -1;
      order.forEach((s, i) => {
        tx[i] = P[s * 5]; ty[i] = P[s * 5 + 1];
        if (keys[s] !== prev) { prev = keys[s]; cols.push('rgb(' + P[s * 5 + 2] + ',' + P[s * 5 + 3] + ',' + P[s * 5 + 4] + ')'); ranges.push(i); }
        bk[i] = cols.length - 1;
      });
      ranges.push(n);
      for (let i = 0; i < n; i++) {
        sx[i] = clamp(tx[i] + gauss() * step * 1.6, 0, bw);   // on the wave, over its own column
        sy[i] = gauss() * gh * 0.05;
        dl[i] = (tx[i] / bw) * SWEEP + Math.random() * 0.07;   // the measurement reads left to right
        fq[i] = 2.2 + Math.random() * 3.6; ph[i] = Math.random() * TAU;
        au[i] = Math.random() < 0.04 ? 2.4 + Math.random() * 2.2 : 0.22 + Math.pow(Math.random(), 2) * 0.9;
        fl[i] = -9;
      }
      if (word) {
        grid = new Map();
        for (let i = 0; i < n; i++) { const k = ((tx[i] / CELL) | 0) * 4096 + ((ty[i] / CELL) | 0); let a = grid.get(k); if (!a) grid.set(k, (a = [])); a.push(i); }
      }
      return true;
    }

    const waveAt = (x, t) => mid + amp * Math.sin((TAU * x) / lam - 5.4 * t) * Math.pow(Math.max(0, Math.sin((Math.PI * x) / bw)), 0.7);
    const put = (l, i) => { bufs[l][cnt[l]++] = i; };
    function paint(own) {   // lavender points in three strengths, gold ones, then each point in its own colour
      g.globalCompositeOperation = 'lighter';
      g.fillStyle = LAV;
      for (let l = 0; l < 3; l++) {
        g.globalAlpha = gA * [0.32, 0.62, 1][l];
        const b = bufs[l];
        for (let k = 0; k < cnt[l]; k++) { const i = b[k], s = ps[i]; g.fillRect(px[i] - s / 2, py[i] - s / 2, s, s); }
      }
      g.fillStyle = GOLD; g.globalAlpha = gA;
      for (let k = 0; k < cnt[3]; k++) { const i = bufs[3][k], s = ps[i] + 0.4; g.fillRect(px[i] - s / 2, py[i] - s / 2, s, s); }
      g.globalCompositeOperation = 'source-over';
      g.globalAlpha = gA * own;
      for (let b = 0; b < cols.length; b++) {
        g.fillStyle = cols[b];
        for (let i = ranges[b]; i < ranges[b + 1]; i++) if (pc[i] === 2) { const s = ps[i]; g.fillRect(px[i] - s / 2, py[i] - s / 2, s, s); }
      }
      g.globalAlpha = 1;
      cnt[0] = cnt[1] = cnt[2] = cnt[3] = 0;
    }
    function arrive(t) {
      const fin = PRE + SWEEP + 0.07 + FLY, inA = clamp(t / 0.3, 0, 1);
      if (t >= fin && host.classList.contains('qh')) reveal(true);
      gA = t > fin ? clamp(1 - (t - fin) / FADE, 0, 1) : 1;
      for (let i = 0; i < n; i++) {
        const dep = PRE + dl[i];
        if (t < dep) {
          px[i] = sx[i]; py[i] = waveAt(sx[i], t) + sy[i]; ps[i] = 1.5; pc[i] = 0;
          const a = inA * (0.55 + 0.45 * Math.sin(t * 7 + ph[i]));
          put(a > 0.75 ? 2 : a > 0.45 ? 1 : 0, i);
        } else {
          const k = Math.min(1, (t - dep) / FLY), e = out5(k), y0 = waveAt(sx[i], dep) + sy[i], since = t - dep - LAND * FLY;
          px[i] = sx[i] + (tx[i] - sx[i]) * e; py[i] = y0 + (ty[i] - y0) * e; ps[i] = 1.5 + (dot - 1.5) * e;
          if (since < 0) { pc[i] = 0; put(2, i); } else if (since < 0.24) { pc[i] = 1; put(3, i); } else pc[i] = 2;
        }
      }
      paint(1);
      if (t >= fin + FADE) { landed(); return false; }
      return true;
    }
    function unc(t, dt) {   // around the letters, never quite on them; now and then one lands, in gold
      const A = fsz * 0.04 * out3(clamp(t / 0.8, 0, 1));
      gA = clamp(t / 0.45, 0, 1);
      let s = dt * n * 0.012;
      for (; s >= 1; s--) fl[(Math.random() * n) | 0] = t;
      if (Math.random() < s) fl[(Math.random() * n) | 0] = t;
      for (let i = 0; i < n; i++) {
        const a = A * au[i];
        px[i] = tx[i] + a * Math.sin(t * fq[i] + ph[i]); py[i] = ty[i] + a * Math.cos(t * fq[i] * 1.31 + ph[i] * 1.7); ps[i] = dot;
        if (t - fl[i] < 0.32 && t >= fl[i]) { pc[i] = 1; put(3, i); }
        else if (au[i] > 0.7 || (i & 7) === 0) { pc[i] = 0; const q = 0.5 + 0.5 * Math.sin(t * 6 + ph[i]); put(q > 0.66 ? 2 : q > 0.33 ? 1 : 0, i); }
        else pc[i] = 2;
      }
      paint(0.8);
    }
    function settle(t, tu) {   // the draw lands: everything snaps back, a gold line reads it off
      const k = clamp(t / 0.6, 0, 1), A = fsz * 0.04 * (1 - out3(k)), sw = bw * out3(clamp(t / 0.48, 0, 1));
      gA = k < 0.55 ? 1 : clamp(1 - (k - 0.55) / 0.45, 0, 1);
      for (let i = 0; i < n; i++) {
        const a = A * au[i], d = sw - tx[i];
        px[i] = tx[i] + a * Math.sin(tu * fq[i] + ph[i]); py[i] = ty[i] + a * Math.cos(tu * fq[i] * 1.31 + ph[i] * 1.7); ps[i] = dot;
        if (d > 0 && d < 80) { pc[i] = 1; put(3, i); } else pc[i] = 2;
      }
      paint(0.85);
      if (k >= 1) { landed(); return false; }
      return true;
    }
    function drawSparks(dt) {
      g.globalCompositeOperation = 'lighter';
      for (let k = sparks.length - 1; k >= 0; k--) {
        const s = sparks[k];
        s.age += dt;
        if (s.age >= s.life) { sparks.splice(k, 1); continue; }
        const f = 1 - 2 * dt, a = Math.pow(1 - s.age / s.life, 1.3);
        s.vx *= f; s.vy = s.vy * f - 24 * dt;
        s.x += s.vx * dt; s.y += s.vy * dt;
        g.fillStyle = s.c;
        g.globalAlpha = a * 0.2;
        g.fillRect(s.x - 3, s.y - 3, 6, 6);   // a soft halo, then the point
        g.globalAlpha = a;
        g.fillRect(s.x - 1.1, s.y - 1.1, 2.2, 2.2);
      }
      g.globalAlpha = 1;
      g.globalCompositeOperation = 'source-over';
    }
    function frame(now) {
      raf = 0;
      if (dead) return;
      const dt = clamp((now - prevT) / 1000, 0, 0.05), t = (now - tMode) / 1000;
      prevT = now;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, bw, bh);
      let more = false;
      if (mode === 'arrive') more = arrive(t);
      else if (mode === 'unc') { unc((now - tUnc) / 1000, dt); more = true; }
      else if (mode === 'settle') more = settle(t, (now - tUnc) / 1000);
      if (dead) return;
      if (sparks.length) { drawSparks(dt); more = true; }
      if (more) raf = requestAnimationFrame(frame);
    }
    function run() { if (!raf && !dead) { prevT = performance.now(); raf = requestAnimationFrame(frame); } }

    function reveal(soft) {   // the real text takes over from the points
      if (soft) host.classList.add('qr');
      host.classList.remove('qh');
      if (want) host.classList.add('qd');
    }
    function landed() {
      mode = 'idle';
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, cv.width, cv.height);
      if (want) startUnc();
      else if (!word) retire();
    }
    function startUnc() {
      if ((dirty || !n) && !measure()) return;
      dirty = false;
      mode = 'unc'; tUnc = performance.now();
      host.classList.add('qr', 'qd');
      run();
    }
    function uncertain(on) {
      on = !!on;
      if (on === want || dead) return;
      want = on;
      if (mode === 'wait' || mode === 'arrive') return;   // the arrival picks it up when it lands
      if (on) { if (mode === 'idle') startUnc(); else if (mode === 'settle') { mode = 'unc'; host.classList.add('qd'); } }
      else if (mode === 'unc') { mode = 'settle'; tMode = performance.now(); host.classList.remove('qd'); run(); }
    }

    // a mouse over the wordmark knocks a few points loose
    let lastSpark = 0;
    function onMove(e) {
      if (e.pointerType !== 'mouse' || dead || mode === 'wait' || mode === 'arrive') return;
      const now = performance.now();
      if (now - lastSpark < 24) return;
      lastSpark = now;
      if ((dirty || !n) && !measure()) return;
      dirty = false;
      const r = cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, R = clamp(fsz * 0.2, 16, 48), cand = [];
      for (let a = Math.floor((x - R) / CELL); a <= Math.floor((x + R) / CELL); a++) {
        for (let b = Math.floor((y - R) / CELL); b <= Math.floor((y + R) / CELL); b++) {
          const list = grid && grid.get(a * 4096 + b);
          if (list) for (const i of list) { const dx = tx[i] - x, dy = ty[i] - y; if (dx * dx + dy * dy < R * R) cand.push(i); }
        }
      }
      for (let k = 0; k < 4 && cand.length; k++) {
        const i = cand.splice((Math.random() * cand.length) | 0, 1)[0], dx = tx[i] - x, dy = ty[i] - y, d = Math.hypot(dx, dy) || 1, sp = 70 + Math.random() * 160, u = Math.random();
        sparks.push({ x: tx[i], y: ty[i], vx: (dx / d) * sp + gauss() * 26, vy: (dy / d) * sp + gauss() * 26 - 24, age: 0, life: 0.7 + Math.random() * 0.8, c: u < 0.3 ? GOLD : u < 0.75 ? LAV : cols[bk[i]] });
      }
      if (sparks.length > 320) sparks.splice(0, sparks.length - 320);
      run();
    }

    // Where the letters sit inside the heading. The heading's box can change size without moving
    // them (its column widens when the clock fills in); only a real move redoes the points.
    let placed = '';
    function where() {
      const hr = host.getBoundingClientRect(), rg = document.createRange(), v = [];
      for (const it of texts()) { rg.selectNodeContents(it.t); const r = rg.getBoundingClientRect(); v.push(r.left - hr.left, r.top - hr.top, r.width, r.height); }
      for (const im of host.querySelectorAll('img')) { const r = im.getBoundingClientRect(); v.push(r.left - hr.left, r.top - hr.top, r.width, r.height); }
      return v.map((x) => Math.round(x)).join(',');
    }
    const ro = new ResizeObserver(() => {
      if (dead || mode === 'wait') return;
      const now = where();
      if (now === placed) return;
      placed = now;
      if (mode === 'arrive') { reveal(false); landed(); dirty = true; }   // the letters moved under the points: just show the text
      else if (mode === 'unc' || mode === 'settle') { if (!measure()) dirty = true; }
      else dirty = true;
    });
    ro.observe(host);
    const mo = new MutationObserver((ms) => {   // the heading was rewritten: stop and show it as it is
      for (const m of ms) {
        if (m.type === 'characterData') return destroy();
        for (const nd of m.addedNodes) if (nd !== cv) return destroy();
        for (const nd of m.removedNodes) if (nd !== cv) return destroy();
      }
    });
    mo.observe(host, { childList: true, characterData: true, subtree: true });
    if (word) host.addEventListener('pointermove', onMove, { passive: true });

    function retire() {   // a heading's part is done: keep the text, drop the canvas
      dead = true;
      if (raf) cancelAnimationFrame(raf);
      ro.disconnect(); mo.disconnect();
      cv.remove();
    }
    function destroy() {
      if (dead && !cv.isConnected) { host.classList.remove('qh', 'qd'); return; }
      dead = true;
      if (raf) cancelAnimationFrame(raf);
      ro.disconnect(); mo.disconnect();
      host.removeEventListener('pointermove', onMove);
      cv.remove();
      host.classList.remove('qh', 'qd');
    }

    (async () => {   // the fonts and the logo first, or the points would take the fallback's shapes
      const fonts = Array.from(new Set(texts().map((x) => x.font))), ims = Array.from(host.querySelectorAll('img'));
      await Promise.race([
        Promise.all([...fonts.map((f) => document.fonts.load(f).catch(() => null)), ...ims.map((im) => (im.decode ? im.decode().catch(() => null) : null))])
          .then(() => document.fonts.ready),   // and every other font: the wordmark fits itself to its column then
        later(1500),
      ]);
      if (dead) return;
      let ok = true;
      for (const f of fonts) { try { if (!document.fonts.check(f)) ok = false; } catch (_) { /* can't tell: go ahead */ } }
      await frameP();   // let the layout settle (the wordmark fits itself to its column)
      if (dead) return;
      if (!ok || !measure()) { reveal(false); mode = 'idle'; dirty = true; if (!word) retire(); return; }
      mode = 'arrive'; tMode = performance.now();
      run();
    })();

    return { uncertain, destroy };
  }

  // ---- the holders as a cloud: each wallet on its own orbit round the pot; the bigger its odds,
  // the nearer the middle, the bigger and the brighter. Positions come from the wallet's address,
  // so a wallet keeps its place between reads.
  function cloud(cv, tip, opt) {
    if (!cv || !cv.getContext) return null;
    opt = opt || {};
    const g = cv.getContext('2d'), box = cv.parentElement;
    const COL = ['rgb(250,247,255)', 'rgb(216,205,255)', 'rgb(168,146,255)', 'rgb(122,98,226)'], LV = [0.3, 0.6, 0.95];
    let W = 0, H = 0, dpr = 1, S = 0, cx = 0, cy = 0, dead = false, raf = 0, seen = true, prevT = 0, clock = 0, speed = 1;
    let rows = [], stamp = null, n = 0, R, Rt, inc, cn, sn, ph, om, sz, al, lv, X, Y, F, hover = -1, mark = -1, markOwner = null;
    const bufs = [], cnt = new Int32Array(12), prevR = new Map();
    const hash = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
    const prng = (seed) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    function sprite(c0, c1, size) {
      const s = document.createElement('canvas');
      s.width = s.height = size;
      const x = s.getContext('2d'), gr = x.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
      gr.addColorStop(0, c0); gr.addColorStop(0.22, c1); gr.addColorStop(1, 'rgba(0,0,0,0)');
      x.fillStyle = gr; x.fillRect(0, 0, size, size);
      return s;
    }
    const glow = sprite('rgba(255,255,255,.85)', 'rgba(188,169,255,.3)', 64), pot = sprite('rgba(255,238,196,1)', 'rgba(243,197,110,.3)', 160);

    function setData(list, total, at) {
      if (at != null && at === stamp && list.length === n) return;
      stamp = at;
      for (let i = 0; i < n; i++) prevR.set(rows[i].owner, R[i]);
      rows = list; n = list.length;
      const F32 = () => new Float32Array(n);
      R = F32(); Rt = F32(); inc = F32(); cn = F32(); sn = F32(); ph = F32(); om = F32(); sz = F32(); al = F32(); X = F32(); Y = F32(); F = F32();
      lv = new Uint8Array(n);
      for (let k = 0; k < 12; k++) bufs[k] = new Int32Array(Math.max(1, n));
      const T = Number(total) || 1, top = n ? Number(list[0].tickets) / T || 1 : 1;
      for (let i = 0; i < n; i++) {
        const h = list[i], r = prng(hash(h.owner)), q = Math.sqrt(clamp(Number(h.tickets) / T / top, 0, 1));
        Rt[i] = clamp(0.1 + 0.9 * Math.sqrt((i + 0.5) / n) + (r() - 0.5) * 0.05, 0.08, 1.03);
        R[i] = prevR.has(h.owner) ? prevR.get(h.owner) : Rt[i];
        inc[i] = (r() - 0.5) * 0.28;
        const nd = r() * TAU;
        cn[i] = Math.cos(nd); sn[i] = Math.sin(nd);
        ph[i] = r() * TAU;
        om[i] = Math.min(TAU / 8, (TAU / 75) * Math.pow(Rt[i], -1.15));
        sz[i] = 0.9 + 4.4 * q; al[i] = 0.32 + 0.68 * q;
        lv[i] = q > 0.6 ? 0 : q > 0.3 ? 1 : q > 0.12 ? 2 : 3;
      }
      prevR.clear();
      mark = markOwner ? rows.findIndex((x) => x.owner === markOwner) : -1;
      setHover(-1);
      kick();
    }
    function draw(t) {
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, W, H);
      if (!W || !H) return;
      const e = 0.36 + 0.035 * Math.sin(t * 0.13), se = Math.sin(e), ce = Math.cos(e);
      g.strokeStyle = 'rgba(226,218,255,.07)';
      g.lineWidth = 1;
      for (const r of [0.38, 0.7, 1]) { g.beginPath(); g.ellipse(cx, cy, S * r, S * r * se, 0, 0, TAU); g.stroke(); }
      g.globalCompositeOperation = 'lighter';
      const pu = 1 + 0.07 * Math.sin(t * 1.7), pr = Math.min(80, S * 0.24) * pu;
      g.drawImage(pot, cx - pr, cy - pr, 2 * pr, 2 * pr);
      for (let i = 0; i < n; i++) {
        R[i] += (Rt[i] - R[i]) * 0.04;
        const th = ph[i] + om[i] * clock, x = R[i] * Math.cos(th), y0 = R[i] * Math.sin(th), y = y0 * Math.cos(inc[i]), z = y0 * Math.sin(inc[i]);
        const Xw = x * cn[i] - y * sn[i], Yw = x * sn[i] + y * cn[i], d = Yw * ce - z * se, f = 1 / (1 + 0.22 * d);
        X[i] = cx + Xw * S * f; Y[i] = cy - (Yw * se + z * ce) * S * f; F[i] = f;
        const a = al[i] * (0.55 + 0.45 * clamp((1 - d) / 2, 0, 1)), l = a > 0.7 ? 2 : a > 0.42 ? 1 : 0, b = lv[i] * 3 + l;
        bufs[b][cnt[b]++] = i;
      }
      for (let c = 0; c < 4; c++) {
        g.fillStyle = COL[c];
        for (let l = 0; l < 3; l++) {
          const b = c * 3 + l, q = bufs[b];
          g.globalAlpha = LV[l];
          for (let k = 0; k < cnt[b]; k++) {
            const i = q[k], s = sz[i] * F[i];
            if (s < 2.2) g.fillRect(X[i] - s / 2, Y[i] - s / 2, s, s);
            else { g.beginPath(); g.arc(X[i], Y[i], s / 2, 0, TAU); g.fill(); }
          }
          cnt[b] = 0;
        }
      }
      for (let i = 0; i < Math.min(n, 24); i++) {   // the biggest few glow
        if (lv[i] > 1) break;
        const s = sz[i] * F[i] * 7;
        g.globalAlpha = 0.5 * al[i];
        g.drawImage(glow, X[i] - s / 2, Y[i] - s / 2, s, s);
      }
      g.globalAlpha = 1;
      g.globalCompositeOperation = 'source-over';
      for (const [i, c] of [[mark, 'rgba(243,197,110,.95)'], [hover, 'rgba(255,240,214,.95)']]) {
        if (i < 0 || i >= n) continue;
        const r = sz[i] * F[i] / 2 + 6 + (i === mark ? 2 * Math.sin(t * 4) : 0);
        g.strokeStyle = c; g.lineWidth = 1.4;
        g.beginPath(); g.arc(X[i], Y[i], r, 0, TAU); g.stroke();
      }
      if (hover >= 0) placeTip();
    }
    function placeTip() {
      const i = hover;
      tip.style.left = clamp(X[i], 130, W - 130) + 'px';
      tip.style.top = Y[i] - sz[i] * F[i] / 2 - 12 + 'px';
    }
    function setHover(i) {
      if (i === hover) return;
      hover = i;
      cv.style.cursor = i >= 0 ? 'pointer' : '';
      if (i < 0) { tip.hidden = true; kick(); return; }
      tip.textContent = opt.label ? opt.label(rows[i]) : rows[i].owner;
      tip.hidden = false;
      placeTip();
      kick();
    }
    function near(i, e, reach) {   // is holder i still under the pointer, give or take
      const r = cv.getBoundingClientRect(), dx = X[i] - (e.clientX - r.left), dy = Y[i] - (e.clientY - r.top);
      return dx * dx + dy * dy <= reach * reach;
    }
    function nearest(e) {
      const r = cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
      let best = -1, bd = Infinity;
      for (let i = 0; i < n; i++) { const dx = X[i] - x, dy = Y[i] - y, d = dx * dx + dy * dy; if (d < bd) { bd = d; best = i; } }
      const reach = best >= 0 ? Math.max(e.pointerType === 'mouse' ? 11 : 22, sz[best] * F[best] / 2 + 8) : 0;
      return best >= 0 && bd <= reach * reach ? best : -1;
    }
    const onMove = (e) => { if (e.pointerType === 'mouse' && !(hover >= 0 && near(hover, e, 26))) setHover(nearest(e)); };
    const onLeave = () => setHover(-1);
    const onClick = (e) => {   // a mouse picks the ringed one (it may have drifted a little); a tap names it first, a second tap picks it
      const mouse = e.pointerType === 'mouse', i = mouse && hover >= 0 ? hover : nearest(e), again = i >= 0 && i === hover;
      setHover(i);
      if (i >= 0 && (mouse || again) && opt.onPick) opt.onPick(rows[i]);
    };
    cv.addEventListener('pointermove', onMove);
    cv.addEventListener('pointerleave', onLeave);
    cv.addEventListener('click', onClick);

    function frame(now) {
      raf = 0;
      if (dead) return;
      const dt = clamp((now - prevT) / 1000, 0, 0.05);
      prevT = now;
      speed += ((hover >= 0 ? 0.03 : 1) - speed) * Math.min(1, dt * 9);   // looking at one holds the cloud nearly still
      clock += dt * speed;
      draw(now / 1000);
      if (seen && !document.hidden) raf = requestAnimationFrame(frame);
    }
    function kick() {
      if (dead) return;
      if (RM) { draw(0); return; }
      if (!raf && seen && !document.hidden) { prevT = performance.now(); raf = requestAnimationFrame(frame); }
    }
    function size() {
      W = box.clientWidth; H = box.clientHeight; dpr = ratio();
      cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
      S = Math.min(W * 0.47, (H * 0.44) / 0.5);   // the disk's near side, drawn larger, still clears the bottom
      cx = W / 2; cy = H * 0.47;
      if (RM) draw(0); else kick();
    }
    const ro = new ResizeObserver(size);
    ro.observe(box);
    const io = new IntersectionObserver((es) => { seen = es[0].isIntersecting; kick(); });
    io.observe(cv);
    const onVis = () => kick();
    document.addEventListener('visibilitychange', onVis);
    return {
      setData,
      mark(owner) { markOwner = owner || null; mark = markOwner ? rows.findIndex((x) => x.owner === markOwner) : -1; kick(); },
      stop() {
        dead = true;
        if (raf) cancelAnimationFrame(raf);
        ro.disconnect(); io.disconnect();
        document.removeEventListener('visibilitychange', onVis);
        cv.removeEventListener('pointermove', onMove); cv.removeEventListener('pointerleave', onLeave); cv.removeEventListener('click', onClick);
      },
    };
  }

  window.QFX = { condense, cloud, still: RM };
})();
