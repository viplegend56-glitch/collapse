'use strict';
// GET /api/health           -> which settings are in place. Never shows a key.
// GET /api/health?beacon=1  -> also asks drand for its latest round, to check the connection.
// GET /api/health?holders=1 -> also counts the coin's holders and who could enter right now.
const { send, cors } = require('../lib/http');
const { deps } = require('../lib/deps');
const { eligible } = require('../lib/draws');

module.exports = async function handler(req, res) {
  if (cors(req, res)) return;
  const d = await deps(), c = d.cfg, q = req.query || {};
  const body = { ok: true, store: !!d.store, helius: !!d.sol, mint: c.mint || null, pot: c.pot || null,
    cron: !!process.env.CRON_SECRET, admin: !!process.env.ADMIN_KEY, drawEveryMin: c.drawEveryMin, minHold: c.minHold,
    prizePercent: c.prizePercent, winners: c.winners, excluded: c.exclude.length };
  if (q.beacon) body.beacon = await d.beacon.check().catch((e) => ({ error: String(e && e.message || e).slice(0, 200) }));
  if (q.holders && c.mint && d.sol) {
    body.holders = await d.sol.holders(c.mint).then((s) => {
      const e = eligible(c, s.holders);
      return { slot: s.slot, all: s.holders.length, canEnter: e.list.length, programs: e.programs, excluded: e.excluded, belowMin: e.small };
    }).catch((e) => ({ error: String(e && e.message || e).slice(0, 200) }));
  }
  send(res, 200, body);
};
