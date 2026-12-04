'use strict';
// GET /api/holders -> every wallet in the next draw right now: its tokens and the hold time it
// carries (the page works out tickets and odds with pick.js), and how many were left out and why.
// Read from Solana at most once a minute.
const { send, cors } = require('../lib/http');
const { deps } = require('../lib/deps');
const { liveHolders } = require('../lib/holders');

module.exports = async function handler(req, res) {
  if (cors(req, res)) return;
  try {
    const body = await liveHolders(await deps(), Date.now());
    send(res, 200, body, body.live ? 'public, s-maxage=30, stale-while-revalidate=60' : 'public, s-maxage=30');
  } catch (e) {
    send(res, 503, { live: false, reason: 'unavailable', error: String(e && e.message || e).slice(0, 160) });
  }
};
