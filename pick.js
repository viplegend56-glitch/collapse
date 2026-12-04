/* Collapse: how a draw picks its winners. One file, used by the server and by the verify page,
   so the page re-runs exactly the code the server ran.

   1. The snapshot is written one way only: a header, then one "owner amount weight" line per
      holder, sorted by owner. Its SHA-256 is published before any randomness exists. Weight is
      how long the tokens have been held (token-draws); tickets = tokens + the hold bonus. The
      header's rule says how a sell is treated: "sell=part" cuts the hold time of what is kept by
      the share sold (sell 25%, it drops 25%), "sell=half" halves it, "sell=reset" starts it over,
      and no sell part means a sell only takes its own share.
   2. The randomness is one round of drand, the League of Entropy's public beacon.
   3. For winner k: r = SHA-256("<snapshot hash>|<round>|<randomness hex>|<k>") read as a number.
      The ticket at r mod (all tickets) wins, counting through the holders in snapshot order. A winner leaves the pool before the next one is picked. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Pick = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var V1 = 'collapse-snapshot v1', V2 = 'collapse-snapshot v2', VERSION = V2;

  function subtle() {
    if (typeof globalThis !== 'undefined' && globalThis.crypto && globalThis.crypto.subtle) return globalThis.crypto.subtle;
    if (typeof require === 'function') return require('crypto').webcrypto.subtle;
    return null;
  }
  function hex(u8) {
    var s = '';
    for (var i = 0; i < u8.length; i++) s += (u8[i] < 16 ? '0' : '') + u8[i].toString(16);
    return s;
  }
  // Plain-JS SHA-256 (FIPS 180-4), only for a browser without WebCrypto; gives the same bytes.
  function sha256js(bytes) {
    var K = [], H0 = [], n = 0, p = 2, frac = function (x) { return ((x - Math.floor(x)) * 4294967296) | 0; };
    for (; n < 64; p++) { var pr = 1; for (var q = 2; q * q <= p; q++) if (p % q === 0) { pr = 0; break; } if (pr) { if (n < 8) H0[n] = frac(Math.pow(p, .5)); K[n++] = frac(Math.pow(p, 1 / 3)); } }
    var l = bytes.length, nb = ((l + 72) >> 6) << 6, m = new Uint8Array(nb); m.set(bytes); m[l] = 128;
    var dv = new DataView(m.buffer), bits = l * 8; dv.setUint32(nb - 4, bits >>> 0); dv.setUint32(nb - 8, Math.floor(bits / 4294967296));
    var h = H0.slice(), w = new Int32Array(64), i;
    for (var o = 0; o < nb; o += 64) {
      for (i = 0; i < 16; i++) w[i] = dv.getInt32(o + i * 4);
      for (i = 16; i < 64; i++) { var a = w[i - 15], b = w[i - 2]; w[i] = (w[i - 16] + ((a >>> 7 | a << 25) ^ (a >>> 18 | a << 14) ^ (a >>> 3)) + w[i - 7] + ((b >>> 17 | b << 15) ^ (b >>> 19 | b << 13) ^ (b >>> 10))) | 0; }
      var A = h[0], B = h[1], C = h[2], D = h[3], E = h[4], F = h[5], G = h[6], J = h[7];
      for (i = 0; i < 64; i++) { var t1 = (J + ((E >>> 6 | E << 26) ^ (E >>> 11 | E << 21) ^ (E >>> 25 | E << 7)) + ((E & F) ^ (~E & G)) + K[i] + w[i]) | 0, t2 = (((A >>> 2 | A << 30) ^ (A >>> 13 | A << 19) ^ (A >>> 22 | A << 10)) + ((A & B) ^ (A & C) ^ (B & C))) | 0; J = G; G = F; F = E; E = (D + t1) | 0; D = C; C = B; B = A; A = (t1 + t2) | 0; }
      h[0] = (h[0] + A) | 0; h[1] = (h[1] + B) | 0; h[2] = (h[2] + C) | 0; h[3] = (h[3] + D) | 0; h[4] = (h[4] + E) | 0; h[5] = (h[5] + F) | 0; h[6] = (h[6] + G) | 0; h[7] = (h[7] + J) | 0;
    }
    var out = new Uint8Array(32), od = new DataView(out.buffer); for (i = 0; i < 8; i++) od.setInt32(i * 4, h[i]); return out;
  }
  async function sha256Hex(text) {
    var data = typeof text === 'string' ? new TextEncoder().encode(text) : text;
    var s = subtle();
    if (s) { try { return hex(new Uint8Array(await s.digest('SHA-256', data))); } catch (e) { /* fall back below */ } }
    return hex(sha256js(data));
  }

  var byOwner = function (a, b) { return a.owner < b.owner ? -1 : a.owner > b.owner ? 1 : 0; };

  // The hold rule. Every token held earns a bonus as it ages: +perDay/1000 x per day held, up to
  // max x. rule = { every: minutes between draws, perDay: bonus per day x1000, max: top multiplier,
  // sell: 'none' | 'half' | 'reset', what a sell does to the hold time of the tokens kept }
  // scale=sqrt: tickets grow with the square root of the tokens held (4x the tokens, 2x the tickets),
  // so a big holder's odds don't run away from everyone else's. unit = 10^decimals, so the root is
  // taken of whole tokens: tickets / unit = sqrt(tokens) x hold bonus.
  function ruleText(r) { return 'hold every=' + r.every + ' perday=' + r.perDay + ' max=' + r.max + (r.sell && r.sell !== 'none' ? ' sell=' + r.sell : '') + (r.scale === 'sqrt' ? ' scale=sqrt unit=' + r.unit : ''); }
  function parseRule(s) {
    var m = /^hold every=(\d+) perday=(\d+) max=(\d+)(?: sell=(half|reset|part))?(?: scale=(sqrt) unit=(\d+))?$/.exec(s || '');
    if (!m) return null;
    var r = { every: +m[1], perDay: +m[2], max: +m[3], sell: m[4] || 'none' };
    if (m[5]) { r.scale = m[5]; r.unit = +m[6]; }
    return r;
  }
  function isqrt(n) {
    n = BigInt(n);
    if (n < 2n) return n;
    var x = BigInt(Math.floor(Math.sqrt(Number(n)))), y;
    for (;;) { y = (x + n / x) >> 1n; if (y >= x) { while (x * x > n) x--; while ((x + 1n) * (x + 1n) <= n) x++; return x; } x = y; }
  }
  // what a holding counts for before the hold bonus
  function base(amount, r) { var a = BigInt(amount); return r && r.scale === 'sqrt' ? isqrt(a * BigInt(r.unit || 1)) : a; }
  // A holder's weight is token-draws: each token adds 1 for every draw it has been held through.
  // Past the point where the bonus is maxed, more weight changes nothing, so it is capped there.
  function weightCap(amount, r) { return BigInt(amount) * BigInt(r.max - 1) * 1440n * 1000n / (BigInt(r.every) * BigInt(Math.max(1, r.perDay))); }
  function ticketsFor(amount, weight, r) {
    var a = BigInt(amount);
    if (!r) return a;
    if (a <= 0n) return 0n;
    var bonus = BigInt(weight || 0) * BigInt(r.every) * BigInt(r.perDay) / 1440000n, cap = a * BigInt(r.max - 1);
    var held = a + (bonus < cap ? bonus : cap);
    return r.scale === 'sqrt' ? base(a, r) * held / a : held;
  }
  // The weight a wallet carries into a new draw, from its line in the draw before (or none) and the
  // number of draws in between: tokens it kept keep their age and get `steps` older; tokens it
  // bought since start at age 0; tokens it sold take their share of the age with them, and the age
  // of what it kept drops by the share sold too under sell=part (sell 25%, it drops 25%), is halved
  // under sell=half, or lost under sell=reset. A wallet that wasn't
  // in the last draw (new, sold out, or under the minimum) starts from 0.
  function carry(prev, amount, steps, r) {
    if (!prev) return 0n;
    var a = BigInt(amount), pa = BigInt(prev.amount), pw = BigInt(prev.weight || 0);
    if (pa <= 0n) return 0n;
    var kept = a < pa ? a : pa, age = pw * kept / pa;
    if (a < pa && r && r.sell === 'part') age = age * kept / pa;
    else if (a < pa && r && r.sell === 'half') age = age / 2n;
    else if (a < pa && r && r.sell === 'reset') age = 0n;
    var w = age + kept * BigInt(Math.max(1, steps));
    if (r) { var cap = weightCap(a, r); if (w > cap) w = cap; }
    return w;
  }
  // How many times your tokens count: tickets / tokens, e.g. 2.4
  function multiplier(amount, tickets, r) { var b = base(amount, r); return b > 0n ? Number(BigInt(tickets) * 1000n / b) / 1000 : 1; }

  // meta: { id, mint, slot, minRaw, prev, rule, hold }  holders: [{ owner, amount, weight }] (integer strings or BigInt)
  // Without a rule it writes the original v1 file (tokens only).
  function snapshotText(meta, holders) {
    var rows = holders.slice().sort(byOwner), v2 = !!meta.rule;
    var head = [v2 ? V2 : V1, 'draw ' + meta.id, 'mint ' + meta.mint, 'slot ' + meta.slot, 'min ' + String(meta.minRaw)];
    if (v2) head.push('prev ' + (meta.prev || '-'), 'rule ' + ruleText(meta.rule));
    if (v2 && meta.hold) head.push('hold ' + meta.hold);   // 'chain': hold times read from each wallet's history on Solana
    head.push('holders ' + rows.length);
    var lines = rows.map(function (h) { return h.owner + ' ' + String(h.amount) + (v2 ? ' ' + String(h.weight || 0) : ''); });
    return head.join('\n') + '\n\n' + lines.join('\n') + (lines.length ? '\n' : '');
  }

  // -> { meta, rule, holders: [{ owner, amount, weight, tickets }] } (BigInt numbers)
  function parseSnapshot(text) {
    var parts = String(text).split('\n\n');
    var meta = {}, head = parts[0].split('\n'), v = head[0];
    if (v !== V1 && v !== V2) throw new Error('not a Collapse snapshot file');
    head.slice(1).forEach(function (l) { var i = l.indexOf(' '); meta[l.slice(0, i)] = l.slice(i + 1); });
    var rule = v === V2 ? parseRule(meta.rule) : null;
    if (v === V2 && !rule) throw new Error('the hold rule in the header is unreadable');
    var holders = (parts[1] || '').split('\n').filter(Boolean).map(function (l) {
      var f = l.split(' '), amount = BigInt(f[1]), weight = v === V2 ? BigInt(f[2]) : 0n;
      return { owner: f[0], amount: amount, weight: weight, tickets: ticketsFor(amount, weight, rule) };
    });
    if (String(holders.length) !== meta.holders) throw new Error('holder count does not match the header');
    for (var i = 1; i < holders.length; i++) if (byOwner(holders[i - 1], holders[i]) >= 0) throw new Error('holders are not in order');
    return { meta: meta, rule: rule, version: v, holders: holders };
  }

  // Every ticket is equally likely. A holder has `tickets` of them (tokens if the file has no
  // hold rule). -> [{ owner, amount, tickets, ticket, of }] as strings
  async function pickWinners(o) {
    var pool = o.holders.slice().sort(byOwner).map(function (h) {
      return { owner: h.owner, amount: BigInt(h.amount), tickets: h.tickets != null ? BigInt(h.tickets) : BigInt(h.amount) };
    });
    var out = [];
    for (var k = 0; k < (o.count || 1) && pool.length; k++) {
      var total = pool.reduce(function (s, h) { return s + h.tickets; }, 0n);
      if (total <= 0n) break;
      var r = BigInt('0x' + await sha256Hex(o.snapshotHash + '|' + o.round + '|' + o.randomnessHex + '|' + k));
      var ticket = r % total, t = ticket, i = 0;
      for (; i < pool.length; i++) { if (t < pool[i].tickets) break; t -= pool[i].tickets; }
      out.push({ owner: pool[i].owner, amount: String(pool[i].amount), tickets: String(pool[i].tickets), ticket: String(ticket), of: String(total) });
      pool.splice(i, 1);
    }
    return out;
  }

  return { VERSION: VERSION, sha256Hex: sha256Hex, sha256js: sha256js, hex: hex, snapshotText: snapshotText, parseSnapshot: parseSnapshot, pickWinners: pickWinners,
    ruleText: ruleText, parseRule: parseRule, ticketsFor: ticketsFor, isqrt: isqrt, base: base, carry: carry, weightCap: weightCap, multiplier: multiplier };
});
