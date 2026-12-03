'use strict';
// The randomness: drand, the public randomness beacon run by the League of Entropy (Cloudflare,
// Protocol Labs, EPFL, Kudelski Security, universities and others). Its "quicknet" chain
// publishes a new value every 3 seconds. Each value is a threshold signature from the members,
// so no single member, and not us, can choose it or see it early. Anyone can fetch any round
// at api.drand.sh and check its signature.
//
// Rule for a draw: right after the holder list's fingerprint is published, note the current
// round. The draw uses the round LEAD rounds later (30 seconds), which did not exist yet.
//
// Round numbers follow from the clock: round n is published at genesis + (n - 1) * period.

const crypto = require('crypto');
const { getJson } = require('./http');

const CHAIN = {
  name: 'quicknet',
  hash: '52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971',
  genesis: 1692803367,   // seconds since 1970
  period: 3,             // seconds between rounds
};
// Relays run by different operators. A round counts only when two of them return the same one.
const RELAYS = ['https://api.drand.sh', 'https://drand.cloudflare.com', 'https://api2.drand.sh', 'https://api3.drand.sh'];
const LEAD = 10;         // rounds between the seal and the draw's randomness: 30 seconds

const roundAt = (ms) => Math.floor((ms / 1000 - CHAIN.genesis) / CHAIN.period) + 1;
const timeOf = (round) => (CHAIN.genesis + (round - 1) * CHAIN.period) * 1000;
const sha256 = (hex) => crypto.createHash('sha256').update(Buffer.from(hex, 'hex')).digest('hex');

function makeBeacon(opts = {}) {
  const relays = opts.relays || RELAYS;
  const get = opts.getJson || getJson;

  // One relay's copy of a round, or null. Its randomness must be the SHA-256 of its signature.
  async function fromRelay(base, round) {
    const r = await get(base + '/' + CHAIN.hash + '/public/' + round, { timeout: 5000 });
    const b = r && r.ok ? r.data : null;
    const sig = String(b && b.signature || '').toLowerCase(), rand = String(b && b.randomness || '').toLowerCase();
    if (!b || Number(b.round) !== round || !/^[0-9a-f]{96,}$/.test(sig) || !/^[0-9a-f]{64}$/.test(rand)) return null;
    return sha256(sig) === rand ? { signature: sig, randomness: rand } : null;
  }

  return {
    chain: CHAIN, lead: LEAD, roundAt, timeOf,
    currentRound(now = Date.now()) { return roundAt(now); },

    // The randomness for a draw sealed while round `after` was current. null until it exists
    // and two relays agree on it; throws if relays disagree (then nothing is drawn).
    async roundFor(after, now = Date.now()) {
      const round = after + LEAD;
      if (now < timeOf(round) + 1500) return null;
      const seen = [];
      for (const base of relays) {
        const x = await fromRelay(base, round).catch(() => null);
        if (!x) continue;
        if (seen.some((y) => y.signature === x.signature)) return { round, hex: x.randomness, signature: x.signature, at: timeOf(round) };
        seen.push(x);
      }
      if (seen.length > 1) throw Object.assign(new Error('drand relays disagree on round ' + round), { code: 'beacon_mismatch' });
      return null;
    },

    // For /api/health?beacon=1: is drand answering, and is it the chain we expect?
    async check(now = Date.now()) {
      const [info, latest] = await Promise.all([
        get(relays[0] + '/' + CHAIN.hash + '/info', { timeout: 5000 }),
        get(relays[0] + '/' + CHAIN.hash + '/public/latest', { timeout: 5000 }),
      ]);
      const i = info && info.ok ? info.data : null, l = latest && latest.ok ? latest.data : null;
      return {
        chain: CHAIN.name,
        sameChain: !!(i && i.hash === CHAIN.hash && Number(i.genesis_time) === CHAIN.genesis && Number(i.period) === CHAIN.period),
        latest: l ? Number(l.round) : null,
        expected: roundAt(now),
        signatureMatches: !!(l && /^[0-9a-f]+$/i.test(l.signature || '') && sha256(String(l.signature).toLowerCase()) === String(l.randomness).toLowerCase()),
      };
    },
  };
}

module.exports = { makeBeacon, CHAIN, RELAYS, LEAD, roundAt, timeOf };
