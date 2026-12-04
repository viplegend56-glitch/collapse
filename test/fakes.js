'use strict';
// Stand-ins for Redis, Helius and drand, so the draws can be run end to end with no network.
const crypto = require('crypto');
const ALPHA = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function b58(bytes) {
  let n = BigInt('0x' + Buffer.from(bytes).toString('hex')), s = '';
  while (n > 0n) { s = ALPHA[Number(n % 58n)] + s; n /= 58n; }
  for (const b of bytes) { if (b === 0) s = '1' + s; else break; }
  return s;
}
// A real ed25519 public key (a wallet), and a PDA-like address (off the curve).
function wallet() {
  const { publicKey } = crypto.generateKeyPairSync('ed25519');
  return b58(publicKey.export({ format: 'der', type: 'spki' }).subarray(-32));
}
function fakeRedis() {
  const m = new Map(), exp = new Map(), z = new Map(), hs = new Map();
  const alive = (k) => { if (exp.has(k) && Date.now() > exp.get(k)) { m.delete(k); exp.delete(k); } return m.has(k); };
  const fn = async (cmd, k, v, ...opts) => {
    fn.calls++;
    if (cmd === 'GET') return alive(k) ? m.get(k) : null;
    if (cmd === 'MGET') return [k, v, ...opts].filter((x) => x !== undefined).map((x) => (alive(x) ? m.get(x) : null));
    if (cmd === 'DEL') { for (const x of [k, v, ...opts].filter((y) => y !== undefined)) { m.delete(x); exp.delete(x); z.delete(x); hs.delete(x); } return 1; }
    if (cmd === 'HSET') { const h = hs.get(k) || new Map(), kv = [v, ...opts]; for (let i = 0; i + 1 < kv.length; i += 2) h.set(kv[i], kv[i + 1]); hs.set(k, h); return 1; }
    if (cmd === 'HGETALL') { const h = hs.get(k); return h ? [...h].flat() : []; }
    if (cmd === 'SET') {
      if (opts.includes('NX') && alive(k)) return null;
      m.set(k, v); exp.delete(k);
      const px = opts.indexOf('PX'); if (px >= 0) exp.set(k, Date.now() + Number(opts[px + 1]));
      const ex = opts.indexOf('EX'); if (ex >= 0) { exp.set(k, Date.now() + Number(opts[ex + 1]) * 1000); fn.ttl[k] = Number(opts[ex + 1]); }
      return 'OK';
    }
    if (cmd === 'ZADD') { const s = z.get(k) || new Map(); s.set(opts[0] === undefined ? v : opts[0], Number(v)); z.set(k, s); return 1; }
    if (cmd === 'ZREVRANGEBYSCORE') {   // (max -inf LIMIT 0 n
      const max = Number(String(v).replace('(', '')), excl = String(v).startsWith('('), n = Number(opts[opts.indexOf('LIMIT') + 2]);
      return [...(z.get(k) || new Map()).entries()].filter((e) => (excl ? e[1] < max : e[1] <= max)).sort((a, b) => b[1] - a[1]).map((e) => e[0]).slice(0, n);
    }
    if (cmd === 'ZREVRANGE') {
      const s = [...(z.get(k) || new Map()).entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? 1 : -1)).map((e) => e[0]);
      const end = Number(opts[0]);
      return s.slice(Number(v), end < 0 ? s.length + end + 1 : end + 1);
    }
    throw new Error('fake redis: ' + cmd);
  };
  fn.calls = 0; fn.ttl = {};
  return fn;
}
function fakeSolana(holders, extra = {}) {
  return {
    calls: 0,
    async holders() { this.calls++; return { slot: 300000123, holders: holders.map((h) => ({ owner: h.owner, amount: BigInt(h.amount) })) }; },
    async balance() { return extra.pot == null ? 5e9 : extra.pot; },
    async tokenBalance(o) { const h = holders.find((x) => x.owner === o); return h ? BigInt(h.amount) : 0n; },
    async transfers(sig) { return (extra.txs || {})[sig] || null; },
  };
}
function fakeBeacon(state) {
  // state: { current, rounds: { n: { hex, sig } }, down }. Like drand: a draw sealed while round
  // `after` was current uses round after + 10, once that round is published.
  const LEAD = 10;
  return {
    chain: { name: 'quicknet', hash: 'fake' }, lead: LEAD,
    timeOf: (r) => 1764800000000 + r * 3000,
    currentRound() { if (state.down) throw new Error('beacon down'); return state.current; },
    async roundFor(after) {
      const r = after + LEAD, x = state.rounds[r];
      if (x && x.bad) throw Object.assign(new Error('drand relays disagree on round ' + r), { code: 'beacon_mismatch' });
      return x ? { round: r, hex: x.hex, signature: x.sig || 'ab'.repeat(48), at: 1764800000000 + r * 3000 } : null;
    },
    async check() { return { latest: state.current }; },
  };
}
module.exports = { wallet, b58, fakeRedis, fakeSolana, fakeBeacon };
