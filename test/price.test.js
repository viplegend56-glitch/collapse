'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { makePrice } = require('../lib/price');

const MINT = 'CoLLapse1111111111111111111111111111111pump';
test('the price comes from the pair with the most liquidity, and only for this coin', async () => {
  const pairs = [
    { baseToken: { address: MINT }, priceUsd: '0.0000120', marketCap: 12000, priceChange: { h24: -3 }, liquidity: { usd: 900 }, url: 'https://dexscreener.com/solana/aaa' },
    { baseToken: { address: MINT }, priceUsd: '0.0000125', marketCap: 12500, priceChange: { h24: 4.5 }, liquidity: { usd: 20000 }, url: 'https://dexscreener.com/solana/bbb' },
    { baseToken: { address: 'Other' }, priceUsd: '9', liquidity: { usd: 1e9 } },
  ];
  let asked = null;
  const price = makePrice(async (url) => { asked = url; return { ok: true, data: pairs }; });
  assert.deepEqual(await price(MINT), { usd: 0.0000125, marketCap: 12500, change24h: 4.5, url: 'https://dexscreener.com/solana/bbb', source: 'DexScreener' });
  assert.equal(asked, 'https://api.dexscreener.com/tokens/v1/solana/' + MINT);
  assert.equal(await makePrice(async () => ({ ok: true, data: [] }))(MINT), null, 'not listed yet');
  assert.equal(await makePrice(async () => ({ ok: false, status: 429 }))(MINT), null, 'rate limited');
});
