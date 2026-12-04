'use strict';
// GET /api/holders -> every wallet in the next draw right now: its tokens and the hold time it
// carries (the page works out tickets and odds with pick.js), and how many were left out and why.
// Read from Solana at most once a minute.
const { send, cors } = require('../lib/http');
const { deps } = require('../lib/deps');
const { liveHolders, walletStatus } = require('../lib/holders');
const ADDR = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

module.exports = async function handler(req, res) {
  if (cors(req, res)) return;
  try {
    const w = String((req.query && req.query.wallet) || '').trim();
    if (w) {   // ?wallet=…  is this wallet in the next draw, and if not, why
      if (!ADDR.test(w)) return send(res, 400, { error: 'not_an_address' });
      return send(res, 200, await walletStatus(await deps(), w, Date.now()), 'public, s-maxage=30');
    }
    const body = await liveHolders(await deps(), Date.now());
    send(res, 200, body, body.live ? 'public, s-maxage=30, stale-while-revalidate=60' : 'public, s-maxage=30');
  } catch (e) {
    send(res, 503, { live: false, reason: 'unavailable', error: String(e && e.message || e).slice(0, 160) });
  }
};
