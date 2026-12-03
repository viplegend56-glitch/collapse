'use strict';
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const { isWallet, onCurveBytes, P, D, pow, mod } = require('../lib/curve');
const { wallet, b58 } = require('./fakes');

test('every real ed25519 public key is a wallet', () => {
  for (let i = 0; i < 200; i++) assert.equal(isWallet(wallet()), true);
});

test('the curve check agrees with Euler\'s criterion on random bytes', () => {
  let on = 0;
  for (let i = 0; i < 400; i++) {
    const b = crypto.randomBytes(32); b[31] &= 0x7f;                // sign bit 0, so x = 0 never matters
    let y = 0n; for (let j = 31; j >= 0; j--) y = (y << 8n) | BigInt(b[j]);
    let expect;
    if (y >= P) expect = false;
    else {
      const y2 = y * y % P, u = mod(y2 - 1n), v = mod(D * y2 + 1n);
      const x2 = u * pow(v, P - 2n) % P;
      expect = x2 === 0n || pow(x2, (P - 1n) / 2n) === 1n;           // a square mod p
    }
    assert.equal(onCurveBytes(b), expect);
    if (expect) on++;
  }
  assert.ok(on > 120 && on < 280, 'about half of random points are on the curve (' + on + ')');
});

test('program addresses (PDAs) are not wallets', () => {
  // A PDA is sha256(seeds, bump, program id, "ProgramDerivedAddress") with the first bump that is off the curve.
  const program = Buffer.from(crypto.randomBytes(32));
  for (let n = 0; n < 50; n++) {
    const seed = crypto.randomBytes(32);
    for (let bump = 255; bump >= 0; bump--) {
      const h = crypto.createHash('sha256').update(Buffer.concat([seed, Buffer.from([bump]), program, Buffer.from('ProgramDerivedAddress')])).digest();
      if (!onCurveBytes(h)) { assert.equal(isWallet(b58(h)), false); break; }
    }
  }
  assert.equal(isWallet('not-base58-0OIl'), false);
  assert.equal(isWallet('1111'), false);
});
