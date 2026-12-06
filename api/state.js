'use strict';
// GET /api/state -> everything the home page shows: the coin, the live pot, the next draw and
// the latest draws. Also moves the draws along (the due snapshot, rounds being waited on), so
// the site keeps going even if a scheduled run is missed.

const { send, cors } = require('../lib/http');
const { deps } = require('../lib/deps');
const { advance } = require('../lib/draws');
const { nextDrawAt } = require('../lib/config');
const { tokenImage } = require('../lib/settings');

const within = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(() => r(null), ms))]);

// What the list of draws needs, without the long fields.
function summary(d) {
  return {
    id: d.id, test: !!d.test, rule: d.holdRule || null, holdFromChain: d.holdFromChain == null ? null : d.holdFromChain, status: d.status, reason: d.reason || null, scheduledAt: d.scheduledAt || null, committedAt: d.committedAt,
    holders: d.holders, tickets: d.tickets || null, snapshotHash: d.snapshotHash, afterRound: d.afterRound,
    round: d.round == null ? null : d.round, drawnAt: d.drawnAt || null, prizeLamports: d.prizeLamports == null ? null : d.prizeLamports,
    winners: (d.winners || []).map((w) => ({ owner: w.owner, amount: w.amount, tickets: w.tickets || null, ticket: w.ticket, of: w.of, paid: w.paid ? { sig: w.paid.sig, lamports: w.paid.lamports } : null })),
  };
}

module.exports = async function handler(req, res) {
  if (cors(req, res)) return;
  const d = await deps(), now = Date.now(), c = d.cfg;
  if (d.store) await within(advance(d, now).catch((e) => console.error('advance', e && e.message)), 12000);
  let draws = [];
  if (d.store) {
    const ids = await d.store.index(14).catch(() => []);
    draws = (await d.store.getDraws(ids).catch(() => [])).map(summary);
  }
  // the coin's own picture, read from its metadata when the CA was saved (or once now, for a CA
  // saved before the site kept pictures)
  const tk = d.saved && d.saved.MINT === c.mint ? d.saved.TOKEN : null;
  const [potLamports, price, image] = await Promise.all([
    c.pot && d.sol ? d.sol.balance(c.pot).catch(() => null) : null,
    c.mint && d.price ? within(d.price(c.mint).catch(() => null), 3000) : null,
    !tk ? null : tk.image != null ? tk.image : d.cmd && d.sol ? within(tokenImage(d.cmd, d.sol, c.mint).catch(() => ''), 4000) : null,
  ]);
  send(res, 200, {
    brand: c.brand, ticker: c.ticker, mint: c.mint || null, pot: c.pot || null, potLamports,
    nextDrawAt: nextDrawAt(now, c.drawEveryMin, c.startAt), startAt: c.startAt || 0, drawEveryMin: c.drawEveryMin, minHold: c.minHold, decimals: c.decimals,
    prizePercent: c.prizePercent, winners: c.winners, xUrl: c.xUrl || null, beacon: 'drand quicknet',
    ticker: d.saved && d.saved.MINT === c.mint && d.saved.TOKEN && d.saved.TOKEN.symbol ? d.saved.TOKEN.symbol : null,   // read from the chain when the CA was saved
    image: image || null,
    holdPerDay: c.holdPerDay, holdMax: c.holdMax, sellRule: c.sellRule, oddsScale: c.oddsScale, snapshotDays: c.snapshotDays, price,
    live: { store: !!d.store, helius: !!d.sol, mint: !!c.mint, pot: !!c.pot }, draws, now,
  }, 'public, s-maxage=10, stale-while-revalidate=30');
};
module.exports.summary = summary;
