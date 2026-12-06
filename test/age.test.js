'use strict';
// Hold time from the chain (lib/age.js and sol.history): the arithmetic, reading the history on a
// paid and on a free Helius plan, and a seal that uses it.
const test = require('node:test');
const assert = require('node:assert');
const Pick = require('../pick');
const Age = require('../lib/age');
const D = require('../lib/draws');
const { config } = require('../lib/config');
const { makeStore } = require('../lib/store');
const { makeSolana } = require('../lib/solana');
const { wallet, fakeRedis, fakeSolana, fakeBeacon } = require('./fakes');

const MINT = 'Mint1111111111111111111111111111111111pump', KEY = '0f6e2a7c-1b2d-4e5f-8a9b-c0d1e2f3a4b5';
const RULE = { every: 30, perDay: 1000, max: 5, sell: 'half' }, EVERY = 30 * 60000, DAY = 86400000, U = 1000000n;
const T0 = Date.UTC(2026, 11, 1, 12, 0, 0);
const days = (w, a) => Number((w * 1000n) / a) / 1000 / 48;   // weight -> days held (48 draws a day)

test('hold time from history: buys start at 0, it grows a day at a time, a sell halves what is kept', () => {
  const a = 1000n * U;
  // bought 1,000 at T0, sold half a day later, bought 500 more on day 2
  const hist = { complete: true, events: [
    { sig: 's1', slot: 10, t: T0, d: a },
    { sig: 's2', slot: 20, t: T0 + DAY, d: -a / 2n },
    { sig: 's3', slot: 30, t: T0 + 2 * DAY, d: a / 2n },
  ] };
  const rec = Age.fold(null, hist, a, T0 + 2 * DAY, RULE, EVERY);
  // one day held on 1,000 = 1 day; the sell keeps 500 with half its age (0.5 day), a day more on
  // 500 (1.5 days), then 500 new tokens at 0: 1,000 tokens at 0.75 day on average
  assert.equal(days(BigInt(rec.w), a), 0.75);
  assert.equal(rec.a, String(a));
  assert.equal(rec.s, 30);
  assert.deepEqual(rec.ss, ['s3']);
  // a day later, untouched: 1.75 days, so 2.75x
  const w = Age.project(rec, a, T0 + 3 * DAY, RULE, EVERY);
  assert.equal(days(w, a), 1.75);
  assert.equal(Pick.multiplier(a, Pick.ticketsFor(a, w, RULE), RULE), 2.75);
  // it tops out at max: 4 days of bonus
  assert.equal(days(Age.project(rec, a, T0 + 30 * DAY, RULE, EVERY), a), 4);
  // a sell the chain hasn't shown yet counts as happening now
  assert.equal(days(Age.project(rec, a / 4n, T0 + 3 * DAY, RULE, EVERY), a / 4n), 0.875);
  // sold out: nothing
  const gone = Age.fold(rec, { complete: true, events: [{ sig: 's4', slot: 40, t: T0 + 3 * DAY, d: -a }] }, 0n, T0 + 3 * DAY, RULE, EVERY);
  assert.equal(gone.w, '0');
  assert.equal(rec.r, 'half', 'each record notes the rule it was read under');
});

test('sell=part: sell 25% and the hold time on what is kept drops 25%', () => {
  const a = 1000n * U, part = Object.assign({}, RULE, { sell: 'part' });
  // held 4 days (5x, the top), then sold a quarter: 3 days left on the 750 kept, so 4x
  const hist = { complete: true, events: [
    { sig: 'b', slot: 10, t: T0, d: a },
    { sig: 's', slot: 20, t: T0 + 4 * DAY, d: -a / 4n },
  ] };
  const rec = Age.fold(null, hist, (a * 3n) / 4n, T0 + 4 * DAY, part, EVERY);
  assert.equal(days(BigInt(rec.w), (a * 3n) / 4n), 3);
  assert.equal(Pick.multiplier((a * 3n) / 4n, Pick.ticketsFor((a * 3n) / 4n, BigInt(rec.w), part), part), 4);
  assert.equal(rec.r, 'part');
  // and a day later it is back at the top
  assert.equal(days(Age.project(rec, (a * 3n) / 4n, T0 + 5 * DAY, part, EVERY), (a * 3n) / 4n), 4);
});

test('held steadily, the chain gives what the old carry-over gave', () => {
  const a = 750000n * U;
  const rec = Age.fold(null, { complete: true, events: [{ sig: 'b', slot: 1, t: T0, d: a }] }, a, T0, RULE, EVERY);
  let prev = { amount: a, weight: 0n };
  for (let k = 1; k <= 10; k++) {
    const carried = Pick.carry(prev, a, 1, RULE);
    assert.equal(Age.project(rec, a, T0 + k * EVERY, RULE, EVERY), carried);
    prev = { amount: a, weight: carried };
  }
});

test('when more history exists than was read, the tokens it already held count from the first change seen', () => {
  const a = 900n * U;
  const rec = Age.fold(null, { complete: false, events: [{ sig: 'x', slot: 5, t: T0, d: 300n * U }] }, a, T0 + DAY, RULE, EVERY);
  assert.equal(rec.p, 1);
  assert.equal(days(BigInt(rec.w), a), 0, 'the 600 it had before are given no age they can\'t be shown to have');
  assert.equal(days(Age.project(rec, a, T0 + DAY, RULE, EVERY), a), 1);
  // nothing found at all: it counts from now
  const none = Age.fold(null, { complete: true, events: [] }, a, T0, RULE, EVERY);
  assert.equal(none.t, T0);
  assert.equal(none.a, String(a));
});

// Helius, as a stand-in fetch: getTransactionsForAddress (paid plans), or getSignaturesForAddress
// and getTransaction (every plan).
function helius({ paid }) {
  const owner = wallet(), acct = wallet(), other = 'Other11111111111111111111111111111111pump';
  const bal = (o, m, amt) => ({ accountIndex: 1, mint: m, owner: o, uiTokenAmount: { amount: String(amt), decimals: 6 } });
  const txs = [   // oldest first: a buy, a failed tx, another coin, a sell
    { sig: 'buy', slot: 100, blockTime: 1764590400, meta: { err: null, preTokenBalances: [], postTokenBalances: [bal(owner, MINT, 500n * U)] } },
    { sig: 'fail', slot: 101, blockTime: 1764590460, meta: { err: { InstructionError: [0, 'x'] }, preTokenBalances: [bal(owner, MINT, 500n * U)], postTokenBalances: [bal(owner, MINT, 0)] } },
    { sig: 'other', slot: 102, blockTime: 1764590520, meta: { err: null, preTokenBalances: [bal(owner, other, 0)], postTokenBalances: [bal(owner, other, 9)] } },
    { sig: 'sell', slot: 150, blockTime: 1764676800, meta: { err: null, preTokenBalances: [bal(owner, MINT, 500n * U)], postTokenBalances: [bal(owner, MINT, 200n * U)] } },
  ];
  const calls = [];
  const fetch = async (url, o) => {
    const { method, params } = JSON.parse(o.body);
    calls.push(method);
    let result = null, error = null;
    if (method === 'getTransactionsForAddress') {
      if (!paid) error = { code: -32601, message: 'getTransactionsForAddress is only available on paid plans' };
      else {
        const f = params[1].filters || {};
        result = { data: txs.slice().reverse().filter((x) => !(f.slot && x.slot < f.slot.gte)).map((x) => ({ slot: x.slot, blockTime: x.blockTime, transaction: { signatures: [x.sig] }, meta: x.meta })), paginationToken: null };
      }
    } else if (method === 'getSignaturesForAddress') {
      result = params[0] === acct ? txs.slice().reverse().map((x) => ({ signature: x.sig, slot: x.slot, blockTime: x.blockTime, err: x.meta.err })) : [];
    } else if (method === 'getTransaction') {
      const x = txs.find((y) => y.sig === params[0]);
      result = x ? { slot: x.slot, blockTime: x.blockTime, meta: x.meta } : null;
    }
    return new Response(JSON.stringify(error ? { jsonrpc: '2.0', id: 1, error } : { jsonrpc: '2.0', id: 1, result }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  return { owner, acct, txs, calls, fetch };
}

for (const paid of [true, false]) {
  test('a wallet\'s history with the coin, read ' + (paid ? 'in one call (paid plan)' : 'transaction by transaction (free plan)'), async () => {
    const h = helius({ paid }), real = global.fetch;
    global.fetch = h.fetch;
    try {
      const sol = makeSolana({ HELIUS_API_KEY: KEY });
      let told = 0;
      const hist = await sol.history(h.owner, MINT, [h.acct], { onNoGtfa: () => told++ });
      assert.deepEqual(hist.events.map((e) => [e.sig, e.d]), [['buy', 500n * U], ['sell', -300n * U]], 'only this coin, only what went through');
      assert.equal(hist.events[0].t, 1764590400000);
      assert.equal(hist.complete, true);
      assert.equal(hist.via, paid ? 'gtfa' : 'signatures');
      assert.equal(told, paid ? 0 : 1, 'a free plan is noticed and remembered');
      // later: only what came after
      const later = await sol.history(h.owner, MINT, [h.acct], { after: { slot: 150, ss: ['sell'] }, gtfa: paid });
      assert.deepEqual(later.events, []);
    } finally { global.fetch = real; }
  });
}

test('the scheduler reads hold times, and the next seal uses them', async () => {
  const redis = fakeRedis(), POT = wallet(), people = Array.from({ length: 3 }, wallet);
  const amounts = [400000n * U, 300000n * U, 250000n * U];
  const holders = people.map((o, i) => ({ owner: o, amount: String(amounts[i]) }));
  const sol = fakeSolana(holders);
  // the first two have held for days (the second sold some yesterday); the third's history isn't read yet
  const T = Date.UTC(2026, 11, 4, 20, 0, 0);
  const histories = {
    [people[0]]: { complete: true, events: [{ sig: 'a', slot: 1, t: T - 3 * DAY, d: amounts[0] }] },
    [people[1]]: { complete: true, events: [{ sig: 'b1', slot: 2, t: T - 3 * DAY, d: amounts[1] * 2n }, { sig: 'b2', slot: 3, t: T - DAY, d: -amounts[1] }] },
  };
  sol.holders = async () => ({ slot: 300, holders: holders.map((h) => ({ owner: h.owner, amount: BigInt(h.amount), accounts: [h.owner + 'ata'] })) });
  sol.history = async (owner) => { if (!histories[owner]) throw new Error('rpc: 429 too many requests'); return histories[owner]; };
  const cfg = config({ MINT, POT_WALLET: POT, MIN_HOLD: '100000', DRAW_EVERY_MIN: '30' });
  const deps = { cfg, store: makeStore(redis, MINT), sol, beacon: fakeBeacon({ current: 100, rounds: {} }), cmd: redis };
  const out = await Age.refresh(deps, T - 60000, 5000);
  assert.deepEqual(out, { wallets: 3, have: 2, read: 2, waiting: 1 });
  const d = await D.commit(deps, T + 1000, '2026-12-04-2000', T);
  assert.equal(d.holdFromChain, 2);
  const snap = Pick.parseSnapshot(await deps.store.getSnapshot(d.id));
  assert.equal(snap.meta.hold, 'chain');
  const by = new Map(snap.holders.map((h) => [h.owner, h]));
  assert.equal(Pick.multiplier(amounts[0], by.get(people[0]).tickets, snap.rule), 4, 'three days held: 4x');
  assert.equal(Pick.multiplier(amounts[1], by.get(people[1]).tickets, snap.rule), 3, 'two days held, halved to one by a sell, then a day more: 3x');
  assert.equal(by.get(people[2]).weight, 0n, 'not read yet: carried over from the last list (none): 1x');
  // the live list shows the same, and how far along the reading is
  const L = await require('../lib/holders').liveHolders(Object.assign({}, deps, { store: null }), T - 60000);
  assert.deepEqual(L.hist, { have: 2, of: 3 });
});

test('changing the sell rule sets aside hold times read under the old one, so they are read again', async () => {
  const redis = fakeRedis(), key = require('../lib/store').keys(MINT).age, A = wallet(), B = wallet(), C = wallet();
  await redis('HSET', key, A, JSON.stringify({ t: T0, a: '1', w: '0', r: 'part' }));
  await redis('HSET', key, B, JSON.stringify({ t: T0, a: '1', w: '0', r: 'half' }));
  await redis('HSET', key, C, JSON.stringify({ t: T0, a: '1', w: '0' }));   // from before records noted their rule: sell=half
  const seen = (env) => Age.load({ cmd: redis, cfg: config(Object.assign({ MINT }, env)) }).then((m) => [...m.keys()].sort());
  assert.deepEqual(await seen({}), [A].sort(), 'the default rule (part) keeps only records read under it');
  assert.deepEqual(await seen({ SELL_RULE: 'half' }), [B, C].sort());
});

test('after a reset, hold time counts from the reset, whatever the history says', () => {
  const a = 1000n * U, R = T0 + 3 * DAY;
  const hist = { complete: true, events: [{ sig: 'b', slot: 10, t: T0, d: a }] };
  const rec = Age.fold(null, hist, a, R + DAY, RULE, EVERY, R);
  assert.equal(rec.z, R, 'the record notes the reset it counted from');
  assert.equal(days(Age.project(rec, a, R + DAY, RULE, EVERY, R), a), 1, 'held 4 days, but 1 since the reset');
  assert.equal(days(Age.project(Age.fold(null, hist, a, R + DAY, RULE, EVERY), a, R + DAY, RULE, EVERY), a), 4, 'without a reset: all 4');
});

test('hold times read before a reset are set aside and read again', async () => {
  const redis = fakeRedis(), key = require('../lib/store').keys(MINT).age, A = wallet(), B = wallet(), R = T0 + DAY;
  await redis('HSET', key, A, JSON.stringify({ t: T0, a: '1', w: '0', r: 'part', z: R }));
  await redis('HSET', key, B, JSON.stringify({ t: T0, a: '1', w: '0', r: 'part' }));
  const m = await Age.load({ cmd: redis, cfg: config({ MINT, START_AT: String(R) }) });
  assert.deepEqual([...m.keys()], [A]);
});
