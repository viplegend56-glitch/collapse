'use strict';
const test = require('node:test');
const assert = require('node:assert');
const Pick = require('../pick');

const holders = [{ owner: 'Bbb', amount: 300n }, { owner: 'Aaa', amount: 100n }, { owner: 'Ccc', amount: 600n }];
const meta = { id: '2026-12-04', mint: 'MintAddress111', slot: 42, minRaw: '100' };

test('the snapshot is written one way and reads back the same', () => {
  const t = Pick.snapshotText(meta, holders);
  assert.equal(t, 'collapse-snapshot v1\ndraw 2026-12-04\nmint MintAddress111\nslot 42\nmin 100\nholders 3\n\nAaa 100\nBbb 300\nCcc 600\n');
  const p = Pick.parseSnapshot(t);
  assert.deepEqual(p.holders.map((h) => h.owner), ['Aaa', 'Bbb', 'Ccc']);
  assert.equal(p.meta.holders, '3');
  assert.throws(() => Pick.parseSnapshot(t.replace('Bbb 300\nCcc', 'Ccc 300\nBbb')), /order/);
  assert.throws(() => Pick.parseSnapshot(t.replace('holders 3', 'holders 4')), /count/);
});

test('same inputs, same winners; different randomness, different tickets', async () => {
  const a = await Pick.pickWinners({ snapshotHash: 'ab', round: 7, randomnessHex: '00ff', holders, count: 2 });
  const b = await Pick.pickWinners({ snapshotHash: 'ab', round: 7, randomnessHex: '00ff', holders, count: 2 });
  assert.deepEqual(a, b);
  assert.equal(a.length, 2);
  assert.notEqual(a[0].owner, a[1].owner, 'a winner leaves the pool');
  assert.equal(a[0].of, '1000');
  const c = await Pick.pickWinners({ snapshotHash: 'ab', round: 8, randomnessHex: '00ff', holders, count: 1 });
  assert.notEqual(c[0].ticket, a[0].ticket);
});

test('odds follow tokens held', async () => {
  const wins = { Aaa: 0, Bbb: 0, Ccc: 0 };
  for (let r = 0; r < 3000; r++) wins[(await Pick.pickWinners({ snapshotHash: 'h', round: r, randomnessHex: 'aa', holders, count: 1 }))[0].owner]++;
  assert.ok(Math.abs(wins.Aaa / 3000 - 0.1) < 0.03, JSON.stringify(wins));
  assert.ok(Math.abs(wins.Bbb / 3000 - 0.3) < 0.04, JSON.stringify(wins));
  assert.ok(Math.abs(wins.Ccc / 3000 - 0.6) < 0.04, JSON.stringify(wins));
});

test('the ticket lands on the right holder', async () => {
  const w = (await Pick.pickWinners({ snapshotHash: 'x', round: 1, randomnessHex: '01', holders, count: 1 }))[0];
  const t = BigInt(w.ticket);
  const expect = t < 100n ? 'Aaa' : t < 400n ? 'Bbb' : 'Ccc';
  assert.equal(w.owner, expect);
});

const rule = { every: 30, perDay: 1000, max: 5 };

test('v2 files carry each holder\'s hold weight and read back with tickets', () => {
  const rows = [{ owner: 'Bbb', amount: 300n, weight: 48n * 300n }, { owner: 'Aaa', amount: 100n, weight: 0n }];
  const t = Pick.snapshotText(Object.assign({ prev: '2026-12-04-1930', rule }, meta), rows);
  assert.equal(t, 'collapse-snapshot v2\ndraw 2026-12-04\nmint MintAddress111\nslot 42\nmin 100\nprev 2026-12-04-1930\nrule hold every=30 perday=1000 max=5\nholders 2\n\nAaa 100 0\nBbb 300 14400\n');
  const p = Pick.parseSnapshot(t);
  assert.deepEqual(p.rule, Object.assign({ sell: 'none' }, rule), 'a file without a sell part reads as proportional');
  assert.deepEqual(p.holders.map((h) => [h.owner, String(h.tickets)]), [['Aaa', '100'], ['Bbb', '600']], 'a day held doubles');
  assert.throws(() => Pick.parseSnapshot(t.replace('perday=1000', 'perday=x')), /rule/);
});

test('hold time: +1x a day up to 5x; buys start fresh, sells keep their age, leaving resets', () => {
  let w = 0n;
  for (let i = 0; i < 48; i++) w = Pick.carry({ amount: 1000n, weight: w }, 1000n, 1, rule);
  assert.equal(Pick.ticketsFor(1000n, w, rule), 2000n);
  let long = 0n;
  for (let i = 0; i < 48 * 9; i++) long = Pick.carry({ amount: 1000n, weight: long }, 1000n, 1, rule);
  assert.equal(Pick.ticketsFor(1000n, long, rule), 5000n, 'capped at 5x');
  assert.equal(long, Pick.weightCap(1000n, rule), 'weight stops growing at the cap');
  assert.equal(Pick.multiplier(3000n, Pick.ticketsFor(3000n, Pick.carry({ amount: 1000n, weight: w }, 3000n, 1, rule), rule)), 1.34);
  assert.equal(Pick.multiplier(500n, Pick.ticketsFor(500n, Pick.carry({ amount: 1000n, weight: w }, 500n, 1, rule), rule)), 2.02);
  assert.equal(Pick.carry(null, 1000n, 1, rule), 0n);
  assert.equal(Pick.carry({ amount: 1000n, weight: 0n }, 1000n, 3, rule), 3000n, 'three draws missed still count as three');
});

test('odds follow tickets, not just tokens', async () => {
  const hs = [{ owner: 'Aaa', amount: 100n, tickets: 500n }, { owner: 'Bbb', amount: 500n, tickets: 500n }];
  const wins = { Aaa: 0, Bbb: 0 };
  for (let r = 0; r < 2000; r++) wins[(await Pick.pickWinners({ snapshotHash: 'h', round: r, randomnessHex: 'bb', holders: hs, count: 1 }))[0].owner]++;
  assert.ok(Math.abs(wins.Aaa / 2000 - 0.5) < 0.05, JSON.stringify(wins));
});

test('a sell cuts (or halves, or resets) the hold time of what is kept, and the rule is in the file', () => {
  const half = { every: 30, perDay: 1000, max: 5, sell: 'half' }, reset = Object.assign({}, half, { sell: 'reset' }), part = Object.assign({}, half, { sell: 'part' });
  assert.equal(Pick.ruleText(half), 'hold every=30 perday=1000 max=5 sell=half');
  assert.deepEqual(Pick.parseRule('hold every=30 perday=1000 max=5 sell=half'), half);
  assert.deepEqual(Pick.parseRule('hold every=30 perday=1000 max=5'), { every: 30, perDay: 1000, max: 5, sell: 'none' }, 'older files: a sell only takes its own share');
  assert.equal(Pick.parseRule('hold every=30 perday=1000 max=5 sell=double'), null);
  const prev = { amount: 1000n, weight: 48000n };                    // 1,000 tokens held for 48 draws
  assert.equal(Pick.carry(prev, 1000n, 1, half), 49000n, 'no sell: one draw older, nothing lost');
  assert.equal(Pick.carry(prev, 1500n, 1, half), 49000n + 0n, 'a buy is no sell: the old tokens keep their age');
  assert.equal(Pick.carry(prev, 500n, 1, { every: 30, perDay: 1000, max: 5 }), 24500n, 'proportional: the half kept keeps its age');
  assert.equal(Pick.carry(prev, 500n, 1, half), 12500n, 'sell=half: the half kept loses half its age');
  assert.equal(Pick.carry(prev, 500n, 1, reset), 500n, 'sell=reset: what is kept starts over');
  assert.equal(Pick.ruleText(part), 'hold every=30 perday=1000 max=5 sell=part');
  assert.deepEqual(Pick.parseRule('hold every=30 perday=1000 max=5 sell=part'), part);
  // sell=part: sell 25% and the 75% kept loses 25% of its age (48 draws -> 36), then ages a draw
  assert.equal(Pick.carry(prev, 750n, 1, part), 750n * 36n + 750n, 'sell=part: sell 25%, the age kept drops 25%');
  assert.equal(Pick.carry(prev, 500n, 1, part), 12500n, 'sell=part: selling half is the same as halving');
  assert.equal(Pick.carry(prev, 1500n, 1, part), 49000n, 'sell=part: a buy is no sell');
  const meta = { id: '2026-12-04', mint: 'M', slot: 1, minRaw: '200', prev: '-', rule: half };
  const p = Pick.parseSnapshot(Pick.snapshotText(meta, [{ owner: 'A', amount: '500', weight: '12500' }]));
  assert.equal(p.rule.sell, 'half');
});

test('square-root odds: 11 times the tokens is about 3.3 times the chance, and the hold bonus still multiplies', () => {
  const r = { every: 30, perDay: 1000, max: 5, sell: 'half', scale: 'sqrt', unit: 1000000 };
  assert.deepEqual(Pick.parseRule(Pick.ruleText(r)), r);
  const big = Pick.ticketsFor(13300000n * 1000000n, 0n, r), small = Pick.ticketsFor(1200000n * 1000000n, 0n, r);
  assert.equal(big, 3646916n * 1000n + (big % 1000n), 'sqrt(13.3M) is about 3,647 tickets');
  assert.ok(Math.abs(Number(big) / Number(small) - 3.33) < 0.01);
  const amount = 1000000n * 1000000n, twoDays = 96n * amount;   // held two days: 3x
  const t = Pick.ticketsFor(amount, twoDays, r);
  assert.equal(Pick.multiplier(amount, t, r), 3);
  assert.equal(t, 3000n * 1000000n);
  for (const n of [0n, 1n, 2n, 15n, 16n, 17n, 10n ** 30n + 7n]) { const q = Pick.isqrt(n); assert.ok(q * q <= n && (q + 1n) * (q + 1n) > n, String(n)); }
});
