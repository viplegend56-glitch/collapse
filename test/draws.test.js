'use strict';
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const Pick = require('../pick');
const { config } = require('../lib/config');
const { makeStore } = require('../lib/store');
const D = require('../lib/draws');
const { wallet, b58, fakeRedis, fakeSolana, fakeBeacon } = require('./fakes');

const MINT = 'Mint1111111111111111111111111111111111pump';
const POT = wallet(), DEV = wallet();
const pda = () => { for (;;) { const h = crypto.randomBytes(32); const a = b58(h); if (!require('../lib/curve').isWallet(a)) return a; } };
const T = Date.UTC(2026, 11, 4, 20, 0, 0);   // the 20:00 UTC draw (draws every 30 minutes)

function setup(over = {}) {
  const people = Array.from({ length: 6 }, wallet);
  const holders = people.map((o, i) => ({ owner: o, amount: String((i + 1) * 200000 * 1e6) }))
    .concat([{ owner: pda(), amount: String(800000000 * 1e6) },          // bonding curve: a program account
      { owner: DEV, amount: String(5e6 * 1e6) }, { owner: POT, amount: String(1e6 * 1e6) },
      { owner: wallet(), amount: String(5000 * 1e6) }]);                    // below the minimum
  const cfg = config(Object.assign({ MINT, POT_WALLET: POT, EXCLUDE_WALLETS: DEV, MIN_HOLD: '100000', DRAW_EVERY_MIN: '30', PRIZE_PERCENT: '50', RESERVE_SOL: '0.02' }, over.env || {}));
  const beaconState = over.beacon || { current: 100, rounds: {} };
  const sol = fakeSolana(holders, over.sol || {});
  return { people, holders, beaconState, deps: { cfg, store: makeStore(fakeRedis()), sol, beacon: fakeBeacon(beaconState) } };
}

test('nothing happens before launch or before the draw time', async () => {
  const s = setup({ env: { MINT: '' } });
  assert.deepEqual(await D.advance(s.deps, T + 60000), { committed: null, drawn: [] });
  const s2 = setup();
  const out = await D.advance(s2.deps, T - 60000);        // 19:59: the 19:30 draw is past its 24-minute window
  assert.equal(out.committed, null);
  assert.equal(s2.deps.sol.calls, 0);
});

test('a full draw: commit, wait, collapse, pay', async () => {
  const s = setup();
  const { store } = s.deps;
  const out = await D.advance(s.deps, T + 30000);
  const d = out.committed;
  assert.equal(d.id, '2026-12-04-2000');
  assert.equal(d.scheduledAt, T);
  assert.equal(d.lead, 10);
  assert.equal(d.beacon, 'drand quicknet');
  assert.equal(d.status, 'committed');
  assert.equal(d.holders, 6, 'only the six real holders above the minimum');
  assert.deepEqual(d.left, { programs: 1, excluded: 2, belowMin: 1 });
  assert.equal(d.afterRound, 100, 'beacon round noted after the snapshot');
  const text = await store.getSnapshot(d.id);
  assert.equal(await Pick.sha256Hex(text), d.snapshotHash);
  assert.ok(!text.includes(DEV) && !text.includes(POT));

  // Running again does not take a second snapshot.
  await D.advance(s.deps, T + 90000);
  assert.equal(s.deps.sol.calls, 1);

  // The round 10 after the noted one isn't published yet; then it is.
  s.beaconState.rounds[105] = { hex: 'ff'.repeat(32) };     // an earlier round is never used
  assert.deepEqual((await D.advance(s.deps, T + 120000)).drawn, []);
  s.beaconState.rounds[110] = { hex: 'c0ffee'.repeat(10) + 'c0ff', sig: 'cd'.repeat(48) };
  assert.deepEqual((await D.advance(s.deps, T + 180000)).drawn, ['2026-12-04-2000']);
  const drawn = await store.getDraw(d.id);
  assert.equal(drawn.status, 'drawn');
  assert.equal(drawn.round, 110, 'exactly the round 10 after the one noted at the seal');
  assert.equal(drawn.signature, 'cd'.repeat(48));
  const again = await Pick.pickWinners({ snapshotHash: d.snapshotHash, round: 110, randomnessHex: 'c0ffee'.repeat(10) + 'c0ff', holders: Pick.parseSnapshot(text).holders, count: 1 });
  assert.equal(drawn.winners[0].owner, again[0].owner, 'anyone re-running the pick gets the same winner');
  assert.equal(drawn.potLamports, 5e9);
  assert.equal(drawn.prizeLamports, Math.floor((5e9 - 0.02e9) * 0.5));

  // Payouts are checked on chain.
  const w = drawn.winners[0].owner, prize = drawn.prizeLamports;
  const good = 'G'.repeat(87), short = 'S'.repeat(87), other = 'Q'.repeat(87);
  s.deps.sol.transfers = async (sig) => ({
    [good]: { ok: true, slot: 1, delta: { [w]: prize, [POT]: -prize - 5000 } },
    [short]: { ok: true, slot: 1, delta: { [w]: Math.floor(prize / 2), [POT]: -prize } },
    [other]: { ok: true, slot: 1, delta: { [w]: prize, [DEV]: -prize } },
  })[sig] || null;
  await assert.rejects(D.recordPayout(s.deps, d.id, 0, 'x'.repeat(10), T), /signature/);
  await assert.rejects(D.recordPayout(s.deps, d.id, 0, 'N'.repeat(87), T), /not found/);
  await assert.rejects(D.recordPayout(s.deps, d.id, 0, short, T), /prize is/);
  await assert.rejects(D.recordPayout(s.deps, d.id, 0, other, T), /pot wallet did not pay/);
  const paid = await D.recordPayout(s.deps, d.id, 0, good, T + 999);
  assert.equal(paid.status, 'paid');
  assert.equal(paid.winners[0].paid.lamports, prize);
});

test('the beacon being down at snapshot time only delays the draw', async () => {
  const s = setup({ beacon: { current: 50, rounds: {}, down: true } });
  const d = (await D.advance(s.deps, T + 1000)).committed;
  assert.equal(d.afterRound, null);
  assert.match(d.beaconError, /down/);
  s.beaconState.down = false; s.beaconState.current = 55;
  await D.advance(s.deps, T + 600000);
  const later = await s.deps.store.getDraw(d.id);
  assert.equal(later.afterRound, 55, 'stamped later, which is still after the snapshot');
  assert.equal(later.status, 'committed');
});

test('no one eligible means the draw is skipped, with a reason', async () => {
  const s = setup({ env: { MIN_HOLD: '999999999999' } });
  const d = (await D.advance(s.deps, T + 1000)).committed;
  assert.equal(d.status, 'skipped');
  assert.match(d.reason, /No wallet/);
});

test('several winners split the prize and never repeat', async () => {
  const s = setup({ env: { WINNERS: '3' } });
  const d = (await D.advance(s.deps, T + 1000)).committed;
  s.beaconState.rounds[110] = { hex: 'ab'.repeat(32) };
  await D.advance(s.deps, T + 5000);
  const x = await s.deps.store.getDraw(d.id);
  assert.equal(x.winners.length, 3);
  assert.equal(new Set(x.winners.map((w) => w.owner)).size, 3);
  assert.equal(x.prizeLamports, Math.floor(Math.floor((5e9 - 0.02e9) * 0.5) / 3));
});

test('the prize can only go up, and a drawn draw cannot be skipped', async () => {
  const s = setup();
  const d = (await D.advance(s.deps, T + 1000)).committed;
  s.beaconState.rounds[110] = { hex: 'cd'.repeat(32) };
  await D.advance(s.deps, T + 5000);
  await assert.rejects(D.setPrize(s.deps, d.id, '1.5'), /only go up/);
  await assert.rejects(D.skip(s.deps, d.id, 'changed my mind'), /winner stands/);
  const x = await D.setPrize(s.deps, d.id, '3');
  assert.equal(x.prizeLamports, 3e9);
  const w = x.winners[0].owner, sig = 'P'.repeat(88);
  s.deps.sol.transfers = async () => ({ ok: true, slot: 2, delta: { [w]: 3e9, [POT]: -3e9 } });
  await D.recordPayout(s.deps, d.id, 0, sig, T);
  await assert.rejects(D.setPrize(s.deps, d.id, '4'), /Only a drawn/);
});

test('draws land every 30 minutes, and a late run still takes the due one', async () => {
  const { dueDraw, nextDrawAt } = require('../lib/config');
  assert.deepEqual(dueDraw(T + 44 * 60000 + 59000, 30), { id: '2026-12-04-2030', at: T + 30 * 60000 });
  assert.equal(nextDrawAt(T + 1000, 30), T + 30 * 60000);
  assert.equal(config({ DRAW_EVERY_MIN: '7' }).drawEveryMin, 30, 'intervals that do not divide a day are refused');
  const s = setup();
  const d = (await D.advance(s.deps, T + 30 * 60000 + 20 * 60000)).committed;   // 20:50, cron was late
  assert.equal(d.id, '2026-12-04-2030');
  assert.equal(d.scheduledAt, T + 30 * 60000);
  const s2 = setup();
  assert.equal((await D.advance(s2.deps, T + 30 * 60000 + 25 * 60000)).committed, null, '20:55 is too late for 20:30');
});

test('snapshots expire after SNAPSHOT_DAYS; the draw list reads in a few commands', async () => {
  const s = setup({ env: { SNAPSHOT_DAYS: '30' } });
  const redis = require('./fakes').fakeRedis();
  s.deps.store = makeStore(redis);
  const d = (await D.advance(s.deps, T + 1000)).committed;
  assert.equal(redis.ttl['cl:snap:' + d.id], 30 * 86400);
  await D.advance(s.deps, T + 30 * 60000 + 1000);                     // the 20:30 draw
  assert.deepEqual(await s.deps.store.index(5), ['2026-12-04-2030', '2026-12-04-2000']);
  const before = redis.calls;
  const got = await s.deps.store.getDraws(await s.deps.store.index(14));
  assert.equal(got.length, 2);
  assert.equal(redis.calls - before, 2, 'one ZREVRANGE and one MGET');
});

test('relays that disagree stop the draw instead of picking', async () => {
  const s = setup();
  const d = (await D.advance(s.deps, T + 1000)).committed;
  s.beaconState.rounds[110] = { bad: true };
  await D.advance(s.deps, T + 60000).catch(() => null);
  assert.equal((await s.deps.store.getDraw(d.id)).status, 'committed');
});

test('hold time carries from one draw to the next, verifiably', async () => {
  const s = setup();
  const a = (await D.advance(s.deps, T + 1000)).committed;                          // 20:00
  assert.equal(a.prev, null, 'the first draw has nothing to carry');
  const first = Pick.parseSnapshot(await s.deps.store.getSnapshot(a.id));
  assert.ok(first.holders.every((h) => h.weight === 0n));
  // 20:30: one holder doubled up, one sold half, one left, one is new.
  const [p0, p1, p2] = s.people, extra = wallet();
  s.deps.sol.holders = async () => ({ slot: 2, holders: s.holders.filter((h) => h.owner !== p2).map((h) => ({ owner: h.owner,
    amount: BigInt(h.amount) * (h.owner === p0 ? 2n : 1n) / (h.owner === p1 ? 2n : 1n) })).concat([{ owner: extra, amount: 900000n * 1000000n }]) });
  const b = (await D.advance(s.deps, T + 30 * 60000 + 1000)).committed;
  assert.equal(b.prev, a.id);
  const next = Pick.parseSnapshot(await s.deps.store.getSnapshot(b.id));
  const line = (o) => next.holders.find((h) => h.owner === o), was = (o) => first.holders.find((h) => h.owner === o);
  assert.equal(line(p0).weight, was(p0).amount, 'kept tokens are one draw older; new ones start at 0');
  assert.equal(line(p1).weight, line(p1).amount, 'what is left after a sale keeps its age');
  assert.equal(line(extra).weight, 0n);
  assert.equal(line(p2), undefined);
  assert.equal(b.tickets, String(next.holders.reduce((t, h) => t + h.tickets, 0n)));
  // A third draw a full hour later counts two draws of age.
  const c = (await D.advance(s.deps, T + 90 * 60000 + 1000)).committed;
  const third = Pick.parseSnapshot(await s.deps.store.getSnapshot(c.id));
  assert.equal(third.holders.find((h) => h.owner === extra).weight, 2n * 900000n * 1000000n);
});

test('a draw can be skipped only until drand has rolled for it', async () => {
  const s = setup();
  const d = (await D.advance(s.deps, T + 1000)).committed;
  const due = s.deps.beacon.timeOf(d.afterRound + 10);
  await assert.rejects(D.skip(s.deps, d.id, 'too late', due + 1), /already rolled/);
  assert.equal((await D.skip(s.deps, d.id, 'pot wallet issue', due - 1)).status, 'skipped');
});

test('the configured sell rule is sealed into each list and applied to the next', async () => {
  const s = setup({ env: { SELL_RULE: 'half' } });
  const a = (await D.advance(s.deps, T + 1000)).committed;
  const b = (await D.advance(s.deps, T + 30 * 60000 + 1000)).committed;
  const second = Pick.parseSnapshot(await s.deps.store.getSnapshot(b.id));
  assert.match(await s.deps.store.getSnapshot(a.id), /\nrule hold every=30 perday=1000 max=5 sell=half scale=sqrt unit=1000000\n/);
  // 21:00: the first holder sells half.
  const [p0] = s.people;
  s.deps.sol.holders = async () => ({ slot: 3, holders: s.holders.map((h) => ({ owner: h.owner, amount: BigInt(h.amount) / (h.owner === p0 ? 2n : 1n) })) });
  const c = (await D.advance(s.deps, T + 60 * 60000 + 1000)).committed;
  const third = Pick.parseSnapshot(await s.deps.store.getSnapshot(c.id));
  const before = second.holders.find((h) => h.owner === p0), after = third.holders.find((h) => h.owner === p0);
  assert.equal(after.weight, before.weight * after.amount / before.amount / 2n + after.amount, 'the half kept keeps half its age, then ages one draw');
  assert.equal(config({ SELL_RULE: 'nonsense' }).sellRule, 'part', 'an unknown setting falls back to part');
  assert.equal(config({}).sellRule, 'part', 'by default a sell cuts the hold time by the share sold');
  assert.equal(config({}).minHold, 200000);
});

test('a new CA starts a clean record: no test draws shown, no test hold times carried', async () => {
  const redis = fakeRedis(), TEST = 'Test1111111111111111111111111111111111pump';
  const s = setup({ env: { MINT: TEST } });
  s.deps.store = makeStore(redis, TEST);
  await D.commit(s.deps, T + 4000, '2026-12-04-2000', T);
  assert.equal((await s.deps.store.index()).length, 1);
  const real = setup();
  real.deps.store = makeStore(redis, MINT);   // same database, the real CA
  assert.deepEqual(await real.deps.store.index(), [], 'the test draw is not listed');
  assert.equal((await D.previous(real.deps, T + 30 * 60000)).id, null, 'nothing carries over');
  const d = await D.commit(real.deps, T + 30 * 60000 + 4000, '2026-12-04-2030', T + 30 * 60000);
  assert.equal(d.prev, null);
  assert.ok((await real.deps.store.getSnapshot(d.id)).includes('prev -'));
  assert.equal((await s.deps.store.index()).length, 1, 'the test record is still there, apart');
});

test('a test draw: winner set by hand, marked as a test, never counted for hold times', async () => {
  const s = setup();
  const d1 = await D.commit(s.deps, T + 4000, '2026-12-04-2000', T);
  await assert.rejects(D.testDraw(s.deps, T + 30000, s.people[0]), /this minute/, 'not while a real draw is being sealed');
  await assert.rejects(D.testDraw(s.deps, T + 5 * 60000, DEV), /isn’t in the draw/, 'an excluded wallet can’t be set as the winner');
  const t = await D.testDraw(s.deps, T + 5 * 60000, s.people[2], '0.001');
  assert.equal(t.id, '2026-12-04-2005');
  assert.equal(t.test, true);
  assert.equal(t.status, 'drawn');
  assert.equal(t.winners[0].owner, s.people[2]);
  assert.equal(t.prizeLamports, 1000000);
  assert.equal(t.round, null);
  assert.equal(t.prev, d1.id);
  assert.deepEqual(await s.deps.store.index(), ['2026-12-04-2005', '2026-12-04-2000'], 'listed with the draws');
  // the next real draw carries hold time from the last real one, as if the test never happened
  const p = await D.previous(s.deps, T + 30 * 60000);
  assert.equal(p.id, d1.id);
  assert.equal(p.steps, 1);
  const d2 = await D.commit(s.deps, T + 30 * 60000 + 4000, '2026-12-04-2030', T + 30 * 60000);
  assert.equal(d2.prev, d1.id);
  // a recorded payout works the same way on a test draw
  s.deps.sol.transfers = async () => ({ ok: true, slot: 9, delta: { [s.people[2]]: 1000000, [POT]: -1005000 } });
  const paid = await D.recordPayout(s.deps, t.id, 0, b58(crypto.randomBytes(64)), T + 6 * 60000);
  assert.equal(paid.status, 'paid');
});

test('a test winner queued for the next draw takes that slot, marked as a test', async () => {
  const s = setup();
  await D.commit(s.deps, T + 4000, '2026-12-04-2000', T);
  await s.deps.store.setNext({ winner: s.people[1], sol: '0.002' });
  const out = await D.advance(s.deps, T + 30 * 60000 + 3000);
  assert.equal(out.committed.id, '2026-12-04-2030');
  assert.equal(out.committed.test, true);
  assert.equal(out.committed.scheduledAt, T + 30 * 60000);
  assert.equal(out.committed.winners[0].owner, s.people[1]);
  assert.equal(await s.deps.store.getNext(), null, 'used once');
  // the draw after is a real one, carrying hold time from the last real list
  const d3 = (await D.advance(s.deps, T + 60 * 60000 + 3000)).committed;
  assert.ok(!d3.test);
  assert.equal(d3.prev, '2026-12-04-2000');
  // a queued wallet that can no longer win: the real draw runs
  await s.deps.store.setNext({ winner: DEV });
  const d4 = (await D.advance(s.deps, T + 90 * 60000 + 3000)).committed;
  assert.ok(!d4.test && d4.status === 'committed');
});

test('reset clears this coin’s record and nothing else', async () => {
  const redis = fakeRedis(), s = setup(), other = 'Othr1111111111111111111111111111111111pump';
  s.deps.store = makeStore(redis, MINT);
  const o = makeStore(redis, other);
  await D.commit(s.deps, T + 4000, '2026-12-04-2000', T);
  await D.commit(s.deps, T + 30 * 60000 + 4000, '2026-12-04-2030', T + 30 * 60000);
  await s.deps.store.setNext({ winner: s.people[0] });
  await o.putDraw({ id: '2026-12-04-2000' }); await o.addToIndex('2026-12-04-2000', T);
  assert.equal(await s.deps.store.wipe(), 2);
  assert.deepEqual(await s.deps.store.index(), []);
  assert.equal(await s.deps.store.getDraw('2026-12-04-2000'), null);
  assert.equal(await s.deps.store.getSnapshot('2026-12-04-2030'), null);
  assert.equal(await s.deps.store.getNext(), null);
  assert.deepEqual(await o.index(), ['2026-12-04-2000'], 'another coin’s record is untouched');
  const d = await D.commit(s.deps, T + 60 * 60000 + 4000, '2026-12-04-2100', T + 60 * 60000);
  assert.equal(d.prev, null, 'hold times start over');
});

test('a reset restarts the clock: the first draw is a full interval later, then every interval', async () => {
  const { dueDraw, nextDrawAt } = require('../lib/config');
  const R = T + 7 * 60000;   // reset at 20:07
  assert.equal(nextDrawAt(R + 5000, 30, R), R + 30 * 60000, 'the next draw is 20:37, not 20:30');
  assert.deepEqual(dueDraw(R + 31 * 60000, 30, R), { id: '2026-12-04-2037', at: R + 30 * 60000 });
  assert.deepEqual(dueDraw(R + 61 * 60000, 30, R), { id: '2026-12-04-2107', at: R + 60 * 60000 });
  assert.equal(nextDrawAt(T + 1000, 30, 0), T + 30 * 60000, 'without a reset: from midnight UTC, as before');
  assert.equal(config({ START_AT: String(R) }).startAt, R);
  const s = setup({ env: { START_AT: String(R) } });
  assert.equal((await D.advance(s.deps, R + 20000)).committed, null, 'the moment of the reset is no draw');
  assert.equal((await D.advance(s.deps, T + 30 * 60000 + 20000)).committed, null, 'nor is the old 20:30');
  const d = (await D.advance(s.deps, R + 30 * 60000 + 20000)).committed;
  assert.equal(d.id, '2026-12-04-2037');
  assert.equal(d.scheduledAt, R + 30 * 60000);
});

test('a server with settings from before a reset still doesn’t seal the slot the reset cleared', async () => {
  const s = setup(), redis = fakeRedis(), R = T + 7 * 60000;
  await redis('SET', 'cl:settings', JSON.stringify({ START_AT: String(R) }));   // the reset, saved
  s.deps.cmd = redis;                                                            // but cfg.startAt is still 0 here
  assert.equal((await D.advance(s.deps, R + 30000)).committed, null, 'the 20:00 slot stays cleared');
  require('../lib/settings')._reset();
});
