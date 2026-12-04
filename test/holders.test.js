'use strict';
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const Pick = require('../pick');
const { config } = require('../lib/config');
const { makeStore } = require('../lib/store');
const D = require('../lib/draws');
const { liveHolders } = require('../lib/holders');
const { wallet, b58, fakeRedis, fakeSolana, fakeBeacon } = require('./fakes');

const MINT = 'Mint1111111111111111111111111111111111pump';
const POT = wallet(), DEV = wallet();
const pda = () => { for (;;) { const a = b58(crypto.randomBytes(32)); if (!require('../lib/curve').isWallet(a)) return a; } };
const T = Date.UTC(2026, 11, 4, 20, 0, 0);   // the 20:00 UTC draw

function setup(env = {}) {
  const people = Array.from({ length: 5 }, wallet);
  const holders = people.map((o, i) => ({ owner: o, amount: String((i + 1) * 300000 * 1e6) }))
    .concat([{ owner: pda(), amount: String(700000000 * 1e6) }, { owner: DEV, amount: String(4e6 * 1e6) },
      { owner: POT, amount: String(1e6 * 1e6) }, { owner: wallet(), amount: String(9000 * 1e6) }]);
  const cfg = config(Object.assign({ MINT, POT_WALLET: POT, EXCLUDE_WALLETS: DEV, MIN_HOLD: '200000', DRAW_EVERY_MIN: '30' }, env));
  const sol = fakeSolana(holders);
  return { people, holders, sol, deps: { cfg, store: makeStore(fakeRedis()), sol, beacon: fakeBeacon({ current: 100, rounds: {} }) } };
}

test('before the CA is set there is no list', async () => {
  const s = setup({ MINT: '' });
  assert.deepEqual(await liveHolders(s.deps, T), { live: false, reason: 'no_mint' });
  assert.equal(s.sol.calls, 0);
});

test('only wallets that can win, most tickets first, everyone at 1x before any draw', async () => {
  const s = setup();
  const r = await liveHolders(s.deps, T + 5 * 60000);
  assert.equal(r.live, true);
  assert.equal(r.drawAt, T + 30 * 60000, 'the 20:30 draw is next');
  assert.deepEqual(r.counts, { wallets: 9, eligible: 5, programs: 1, excluded: 2, belowMin: 1 });
  assert.equal(r.holders.length, 5);
  assert.deepEqual(r.holders.map((h) => h[0]), s.people.slice().reverse(), 'biggest first');
  assert.ok(r.holders.every((h) => h[2] === '0'));
  assert.equal(r.tickets, String([1, 2, 3, 4, 5].reduce((s, i) => s + Pick.isqrt(BigInt(i * 300000) * 10n ** 12n), 0n)), 'tickets: the square root of the tokens');
  assert.equal(r.prev, null);
});

test('the hold times shown are the ones the next seal writes', async () => {
  const s = setup();
  await D.commit(s.deps, T + 4000, '2026-12-04-2000', T);
  const r = await liveHolders(s.deps, T + 12 * 60000);     // 20:12: shows the 20:30 list in advance
  assert.equal(r.prev, '2026-12-04-2000');
  const next = await D.commit(s.deps, T + 30 * 60000 + 4000, '2026-12-04-2030', T + 30 * 60000);
  const sealed = Pick.parseSnapshot(await s.deps.store.getSnapshot(next.id));
  const want = new Map(sealed.holders.map((h) => [h.owner, String(h.weight)]));
  assert.equal(r.holders.length, sealed.holders.length);
  for (const [owner, , weight] of r.holders) assert.equal(weight, want.get(owner), owner);
  assert.equal(r.tickets, next.tickets);
  assert.ok(r.holders.every((h) => h[2] !== '0'), 'everyone carried a draw of hold time');
});

test('a sell shows its penalty before the next seal', async () => {
  const s = setup();
  await D.commit(s.deps, T + 4000, '2026-12-04-2000', T);
  const d = await D.commit(s.deps, T + 30 * 60000 + 4000, '2026-12-04-2030', T + 30 * 60000);
  const seller = s.people[4], pa = 1500000n * 1000000n, a = 1125000n * 1000000n;
  const pw = Pick.parseSnapshot(await s.deps.store.getSnapshot(d.id)).holders.find((h) => h.owner === seller).weight;
  const before = (await liveHolders(s.deps, T + 35 * 60000)).holders.find((h) => h[0] === seller);
  assert.equal(BigInt(before[2]), pw + pa, 'held through one more draw');
  s.holders.find((h) => h.owner === seller).amount = String(a);   // sells a quarter
  const after = (await liveHolders(s.deps, T + 37 * 60000)).holders.find((h) => h[0] === seller);
  assert.equal(after[1], String(a));
  assert.equal(BigInt(after[2]), (pw * a / pa) * a / pa + a, 'a quarter of the age goes with the sold quarter, and the rest drops a quarter (sell=part)');
});

test('the chain is read at most once a minute, and again for each new draw', async () => {
  const s = setup();
  await liveHolders(s.deps, T + 60000);
  await liveHolders(s.deps, T + 90000);
  assert.equal(s.sol.calls, 1, 'second look within the minute uses the copy');
  await liveHolders(s.deps, T + 3 * 60000);
  assert.equal(s.sol.calls, 2, 'a minute later it reads again');
  await liveHolders(s.deps, T + 29 * 60000 + 50000);
  await liveHolders(s.deps, T + 30 * 60000 + 5000);
  assert.equal(s.sol.calls, 4, 'a new draw time reads again straight away');
});

test('when the chain read fails, the last copy is shown, marked stale', async () => {
  const s = setup();
  const first = await liveHolders(s.deps, T + 60000);
  s.sol.holders = async () => { throw new Error('rpc down'); };
  const r = await liveHolders(s.deps, T + 5 * 60000);
  assert.equal(r.stale, true);
  assert.deepEqual(r.holders, first.holders);
  const fresh = setup();
  fresh.sol.holders = async () => { throw new Error('rpc down'); };
  await assert.rejects(liveHolders(fresh.deps, T));
});

test('a pasted wallet: in the draw, holding too little, holding none, or not able to win', async () => {
  const { walletStatus } = require('../lib/holders');
  const s = setup(), small = s.holders[8].owner, nobody = wallet();
  s.sol.tokenBalance = async (o) => BigInt((s.holders.find((h) => h.owner === o) || { amount: '0' }).amount);
  assert.equal((await walletStatus(s.deps, s.people[2], T)).status, 'in');
  assert.deepEqual(await walletStatus(s.deps, small, T), { live: true, status: 'below', amount: String(9000 * 1e6), minHold: 200000, decimals: 6 });
  assert.equal((await walletStatus(s.deps, nobody, T)).status, 'none');
  assert.equal((await walletStatus(s.deps, DEV, T)).status, 'excluded');
  assert.equal((await walletStatus(s.deps, POT, T)).status, 'excluded');
  assert.equal((await walletStatus(s.deps, s.holders[5].owner, T)).status, 'program');
  assert.equal((await walletStatus(setup({ MINT: '' }).deps, nobody, T)).live, false);
});
