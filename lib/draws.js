'use strict';
// The draw, start to finish:
//   committed  the holders are written down and the snapshot's hash is published;
//              then drand's current round number is noted.
//   drawn      the drand round LEAD rounds (30 seconds) after that number picked the winners.
//   paid       every winner's payout transaction was checked on chain.
//   skipped    nobody could enter (or the dev skipped it, with a reason shown).

const Pick = require('../pick');
const { isWallet } = require('./curve');
const { dueDraw } = require('./config');

// A draw's snapshot is only taken in the first 80% of its interval (24 minutes for 30-minute
// draws), so a late run never takes it so late that it runs into the next draw.
const windowMs = (cfg) => Math.min(6 * 3600e3, cfg.drawEveryMin * 60000 * 0.8);
const fail = (msg, code) => Object.assign(new Error(msg), { code: code || 'bad_request' });

// Who can win: wallets (not program accounts like the bonding curve or a pool), not on the
// exclude list or the pot itself, holding at least the minimum.
function eligible(cfg, holders) {
  const out = { list: [], programs: 0, excluded: 0, small: 0 };
  const skip = new Set(cfg.exclude.concat(cfg.pot ? [cfg.pot] : []));
  for (const h of holders) {
    if (skip.has(h.owner)) out.excluded++;
    else if (!isWallet(h.owner)) out.programs++;
    else if (h.amount < cfg.minRaw) out.small++;
    else out.list.push(h);
  }
  return out;
}

const holdRule = (cfg) => ({ every: cfg.drawEveryMin, perDay: Math.round(cfg.holdPerDay * 1000), max: cfg.holdMax, sell: cfg.sellRule || 'none' });

// The latest draw before `at` and its holder list (owner -> line), and how many draw intervals
// lie between them. No usable list means everyone starts from 0.
async function previous(deps, at) {
  const none = { id: null, map: new Map(), steps: 1 };
  const id = await deps.store.prevId(at).catch(() => null);
  if (!id) return none;
  const [d, text] = await Promise.all([deps.store.getDraw(id).catch(() => null), deps.store.getSnapshot(id).catch(() => null)]);
  if (!d || !text) return none;
  let p;
  try { p = Pick.parseSnapshot(text); } catch (_) { return none; }
  if ((await Pick.sha256Hex(text)) !== d.snapshotHash) return none;
  const steps = Math.max(1, Math.round((at - (d.scheduledAt || d.committedAt)) / (deps.cfg.drawEveryMin * 60000)));
  return { id, map: new Map(p.holders.map((h) => [h.owner, h])), steps };
}

async function stampRound(deps, d, now) {
  if (d.status !== 'committed' || d.afterRound != null || !deps.beacon) return d;
  try {
    d.afterRound = await deps.beacon.currentRound(now);
    d.afterRoundAt = now;
    delete d.beaconError;
  } catch (e) { d.beaconError = String(e && e.message || e).slice(0, 200); }
  await deps.store.putDraw(d);
  return d;
}

// Take the snapshot for draw `id` and publish its hash. Returns the draw (new or existing).
async function commit(deps, now, id, scheduledAt) {
  const { cfg, store, sol } = deps;
  if (!cfg.mint) throw fail('MINT is not set yet: there is no coin to draw from.', 'no_mint');
  if (!sol) throw fail('HELIUS_API_KEY is not set.', 'no_helius');
  const existing = await store.getDraw(id);
  if (existing) return existing;
  if (!(await store.lock('commit:' + id, 120000))) return null;
  try {
    const again = await store.getDraw(id);
    if (again) return again;
    const snap = await sol.holders(cfg.mint);
    const e = eligible(cfg, snap.holders);
    const at = scheduledAt || now, rule = holdRule(cfg);
    // How long each wallet has held: carried over from the draw before, if its list is still kept.
    const prev = await previous(deps, at);
    const list = e.list.map((h) => ({ owner: h.owner, amount: h.amount, weight: Pick.carry(prev.map.get(h.owner), h.amount, prev.steps, rule) }));
    const meta = { id, mint: cfg.mint, slot: snap.slot, minRaw: String(cfg.minRaw), prev: prev.id, rule };
    const text = Pick.snapshotText(meta, list);
    const hash = await Pick.sha256Hex(text);
    const tickets = list.reduce((s, h) => s + Pick.ticketsFor(h.amount, h.weight, rule), 0n);
    const beacon = deps.beacon && deps.beacon.chain ? deps.beacon.chain : null;
    const d = {
      id, scheduledAt: at, committedAt: now, mint: cfg.mint, slot: snap.slot, prev: prev.id, holdRule: rule,
      beacon: beacon ? 'drand ' + beacon.name : 'drand', chainHash: beacon ? beacon.hash : null,
      lead: deps.beacon && deps.beacon.lead ? deps.beacon.lead : null,
      decimals: cfg.decimals, minHold: cfg.minHold, holders: e.list.length, tickets: String(tickets),
      left: { programs: e.programs, excluded: e.excluded, belowMin: e.small }, snapshotHash: hash,
      winnersWanted: cfg.winners, prizePercent: cfg.prizePercent,
      status: e.list.length ? 'committed' : 'skipped', reason: e.list.length ? null : 'No wallet held enough to enter.',
      afterRound: null,
    };
    await store.putSnapshot(id, text, cfg.snapshotDays);
    await store.putDraw(d);               // the hash is public from here on
    await store.addToIndex(id, d.scheduledAt);
    return stampRound(deps, d, Date.now());   // only now look at the beacon
  } finally { await store.unlock('commit:' + id); }
}

async function resolve(deps, d, now) {
  if (d.status !== 'committed') return d;
  if (d.afterRound == null) { await stampRound(deps, d, now); if (d.afterRound == null) return d; }
  const hit = await deps.beacon.roundFor(d.afterRound, now);
  if (!hit) return d;
  const text = await deps.store.getSnapshot(d.id);
  if (!text || (await Pick.sha256Hex(text)) !== d.snapshotHash) throw fail('The stored snapshot does not match its published hash.', 'snapshot_mismatch');
  const { holders } = Pick.parseSnapshot(text);
  const winners = await Pick.pickWinners({ snapshotHash: d.snapshotHash, round: hit.round, randomnessHex: hit.hex, holders, count: d.winnersWanted });
  let pot = null;
  if (deps.cfg.pot && deps.sol) pot = await deps.sol.balance(deps.cfg.pot).catch(() => null);
  const reserve = Math.round(deps.cfg.reserveSol * 1e9);
  const total = pot == null ? null : Math.floor(Math.max(0, pot - reserve) * d.prizePercent / 100);
  Object.assign(d, {
    status: 'drawn', round: hit.round, randomness: hit.hex, signature: hit.signature || null, randomnessAt: hit.at, drawnAt: now,
    potLamports: pot, prizeLamports: total == null || !winners.length ? null : Math.floor(total / winners.length),
    prizeByFormula: total == null || !winners.length ? null : Math.floor(total / winners.length),
    winners: winners.map((w) => Object.assign(w, { paid: null })),
  });
  await deps.store.putDraw(d);
  return d;
}

// Called by the scheduler (/api/cron) and by page visits: take the due snapshot, and finish any
// draw that is waiting for its drand round. Safe to run any number of times.
async function advance(deps, now) {
  const out = { committed: null, drawn: [] };
  if (!deps.store) return out;
  const { cfg, store } = deps;
  if (cfg.mint && deps.sol) {
    const due = dueDraw(now, cfg.drawEveryMin);
    if (now - due.at <= windowMs(cfg) && !(await store.getDraw(due.id))) out.committed = await commit(deps, now, due.id, due.at);
  }
  if (!deps.beacon) return out;
  for (const d of await store.getDraws(await store.index(6))) {
    if (d.status !== 'committed') continue;
    const id = d.id;
    if (!(await store.lock('resolve:' + id, 60000))) continue;
    try {
      const fresh = await store.getDraw(id);              // read again now that we hold the lock
      if (fresh && fresh.status === 'committed' && (await resolve(deps, fresh, now)).status === 'drawn') out.drawn.push(id);
    }
    finally { await store.unlock('resolve:' + id); }
  }
  return out;
}

// The dev paid a winner: check the transaction on chain before showing it as paid.
async function recordPayout(deps, id, index, sig, now) {
  const d = await deps.store.getDraw(id);
  const w = d && d.winners && d.winners[index];
  if (!w) throw fail('No winner ' + (Number(index) + 1) + ' in draw ' + id + '.');
  if (!/^[1-9A-HJ-NP-Za-km-z]{60,100}$/.test(String(sig || ''))) throw fail('That does not look like a transaction signature.');
  const t = await deps.sol.transfers(sig);
  if (!t) throw fail('Transaction not found yet. Wait a few seconds and try again.');
  if (!t.ok) throw fail('That transaction failed on chain.');
  const got = t.delta[w.owner] || 0;
  if (got <= 0) throw fail('The winner did not receive SOL in that transaction.');
  if (d.prizeLamports && got < d.prizeLamports * 0.99) throw fail('The winner received ' + got / 1e9 + ' SOL; the prize is ' + d.prizeLamports / 1e9 + ' SOL.');
  if (deps.cfg.pot && !((t.delta[deps.cfg.pot] || 0) < 0)) throw fail('The pot wallet did not pay in that transaction.');
  w.paid = { sig, lamports: got, slot: t.slot, at: now };
  if (d.winners.every((x) => x.paid)) d.status = 'paid';
  await deps.store.putDraw(d);
  return d;
}

// The prize can only be raised above what the formula gave, never cut, so a winner the dev
// doesn't like can't be short-changed.
async function setPrize(deps, id, sol) {
  const d = await deps.store.getDraw(id);
  if (!d || d.status !== 'drawn') throw fail('Only a drawn, unpaid draw can have its prize changed.');
  if (d.winners.some((w) => w.paid)) throw fail('A winner is already paid.');
  const l = Math.round(Number(sol) * 1e9);
  if (!(l > 0)) throw fail('Give the prize in SOL, more than 0.');
  if (d.prizeByFormula && l < d.prizeByFormula) throw fail('The prize can only go up: the formula gave ' + d.prizeByFormula / 1e9 + ' SOL.');
  d.prizeLamports = l; d.prizeSetByDev = true;
  await deps.store.putDraw(d);
  return d;
}

// Only before the winner is known: once the beacon has picked, the result stands.
async function skip(deps, id, reason, now = Date.now()) {
  const d = await deps.store.getDraw(id);
  if (!d || d.status !== 'committed') throw fail('Only a draw still waiting for the beacon can be skipped; once drawn, the winner stands.');
  // Once drand has published the draw's round, anyone can work out the winner, so it can't be skipped.
  if (d.afterRound != null && deps.beacon && deps.beacon.timeOf && now >= deps.beacon.timeOf(d.afterRound + (d.lead || 10))) throw fail('drand has already rolled for this draw: the winner stands.');
  d.status = 'skipped'; d.reason = String(reason || 'Skipped by the dev.').slice(0, 200);
  await deps.store.putDraw(d);
  return d;
}

module.exports = { eligible, commit, resolve, advance, recordPayout, setPrize, skip, stampRound, windowMs, holdRule, previous };
