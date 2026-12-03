'use strict';
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const { makeBeacon, CHAIN, LEAD, roundAt, timeOf } = require('../lib/beacon');

const sha = (hex) => crypto.createHash('sha256').update(Buffer.from(hex, 'hex')).digest('hex');
const beaconFor = (round, sig) => ({ round, signature: sig, randomness: sha(sig) });

test('round numbers follow the clock (drand quicknet)', () => {
  assert.equal(roundAt(Date.UTC(2026, 3, 20) ), 27946612);
  assert.equal(timeOf(27946612), Date.UTC(2026, 3, 20));
  assert.equal(roundAt(timeOf(5000) + 2999), 5000);
  assert.equal(LEAD, 10);
  assert.equal(CHAIN.period, 3);
});

test('a round counts once two relays agree and its randomness is the hash of its signature', async () => {
  const after = 34000000, round = after + LEAD, sig = 'a1'.repeat(48);
  const seen = [];
  const answers = {
    'https://r1': { ok: true, data: beaconFor(round, sig) },
    'https://r2': { ok: true, data: Object.assign(beaconFor(round, sig), { randomness: 'f'.repeat(64) }) },   // bad hash: ignored
    'https://r3': { ok: false, data: null },
    'https://r4': { ok: true, data: beaconFor(round, sig) },
  };
  const b = makeBeacon({ relays: Object.keys(answers), getJson: async (url) => { seen.push(url); return answers[url.slice(0, 10)]; } });
  assert.equal(await b.roundFor(after, timeOf(round) - 1000), null, 'not published yet');
  assert.equal(seen.length, 0, 'no requests before the round exists');
  const hit = await b.roundFor(after, timeOf(round) + 5000);
  assert.deepEqual(hit, { round, hex: sha(sig), signature: sig, at: timeOf(round) });
  assert.ok(seen.every((u) => u.endsWith('/' + CHAIN.hash + '/public/' + round)));
});

test('one relay alone is not enough, and disagreeing relays stop the draw', async () => {
  const after = 34000000, round = after + LEAD;
  const lone = makeBeacon({ relays: ['https://r1', 'https://r2'], getJson: async (u) => (u.startsWith('https://r1') ? { ok: true, data: beaconFor(round, 'b2'.repeat(48)) } : { ok: false }) });
  assert.equal(await lone.roundFor(after, timeOf(round) + 5000), null);
  const split = makeBeacon({ relays: ['https://r1', 'https://r2'], getJson: async (u) => ({ ok: true, data: beaconFor(round, (u.startsWith('https://r1') ? 'c3' : 'd4').repeat(48)) }) });
  await assert.rejects(split.roundFor(after, timeOf(round) + 5000), /disagree/);
});
