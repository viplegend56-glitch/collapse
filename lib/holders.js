'use strict';
// Who is in the next draw, right now: every wallet that would be written into the list sealed at
// the next :00 or :30 if nobody bought, sold or moved tokens before then, with the hold time it
// would have then (from its history on Solana, or carried from the last list until that is read).
// The chain is read at most once a minute (the copy is kept in Redis), so however many people look,
// it costs one holder read a minute.

const Pick = require('../pick');
const { eligible, holdRule, previous, weigh } = require('./draws');
const { nextDrawAt } = require('./config');

const FRESH_MS = 60000;
const none = () => ({ id: null, map: new Map(), steps: 1 });
const byTickets = (a, b) => (b.tickets > a.tickets ? 1 : b.tickets < a.tickets ? -1 : a.owner < b.owner ? -1 : a.owner > b.owner ? 1 : 0);

async function read(deps, now) {
  const { cfg, sol } = deps;
  const at = nextDrawAt(now, cfg.drawEveryMin, cfg.startAt), rule = holdRule(cfg);
  const [snap, prev] = await Promise.all([sol.holders(cfg.mint), deps.store ? previous(deps, at).catch(none) : none()]);
  const e = eligible(cfg, snap.holders);
  // the same arithmetic the seal does (lib/draws.js commit), so these are the tickets the next
  // list would hold
  const w = await weigh(deps, e.list, prev, at, rule);
  const list = w.list.map((h) => ({ owner: h.owner, amount: BigInt(h.amount), weight: h.weight, tickets: Pick.ticketsFor(h.amount, h.weight, rule) })).sort(byTickets);
  return {
    live: true, mint: cfg.mint, at: now, slot: snap.slot, drawAt: at, rule, prev: prev.id, steps: prev.steps,
    hist: { have: w.chain, of: list.length },   // how many wallets' hold times have been read from Solana so far
    minHold: cfg.minHold, decimals: cfg.decimals,
    counts: { wallets: snap.holders.length, eligible: list.length, programs: e.programs, excluded: e.excluded, belowMin: e.small },
    tickets: String(list.reduce((s, h) => s + h.tickets, 0n)),
    holders: list.map((h) => [h.owner, String(h.amount), String(h.weight)]),   // [owner, raw amount, hold weight], most tickets first
  };
}

async function liveHolders(deps, now = Date.now()) {
  const { cfg, store } = deps;
  if (!cfg.mint) return { live: false, reason: 'no_mint' };
  if (!deps.sol) return { live: false, reason: 'no_helius' };
  if (!store) return read(deps, now);
  const key = 'holders:' + cfg.mint, at = nextDrawAt(now, cfg.drawEveryMin, cfg.startAt);
  const hit = await store.getCache(key).catch(() => null);
  if (hit && hit.drawAt === at && now - hit.at < FRESH_MS) return hit;
  let locked = false;
  if (hit) {   // someone else is already reading the chain: show the last copy meanwhile
    locked = await store.lock(key, 20000).catch(() => false);
    if (!locked) return Object.assign(hit, { stale: true });
  }
  try {
    const fresh = await read(deps, now);
    await store.putCache(key, fresh, 600).catch(() => {});
    return fresh;
  } catch (err) {
    if (hit) return Object.assign(hit, { stale: true });
    throw err;
  } finally { if (locked) await store.unlock(key).catch(() => {}); }
}

// Why a wallet is or isn't in the next draw: in, holds too little, holds none, can't win.
async function walletStatus(deps, wallet, now = Date.now()) {
  const { cfg, sol } = deps, L = await liveHolders(deps, now);
  if (!L.live) return { live: false, reason: L.reason };
  const i = L.holders.findIndex((h) => h[0] === wallet);
  if (i >= 0) return { live: true, status: 'in', rank: i + 1, amount: L.holders[i][1] };
  if (wallet === cfg.pot || cfg.exclude.includes(wallet)) return { live: true, status: 'excluded' };
  if (!require('./curve').isWallet(wallet)) return { live: true, status: 'program' };
  const amount = await sol.tokenBalance(wallet, cfg.mint);
  return { live: true, status: amount > 0n ? 'below' : 'none', amount: String(amount), minHold: cfg.minHold, decimals: cfg.decimals };
}

module.exports = { liveHolders, walletStatus, FRESH_MS };
