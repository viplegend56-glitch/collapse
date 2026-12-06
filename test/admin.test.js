'use strict';
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const { wallet, b58, fakeRedis } = require('./fakes');
const S = require('../lib/settings');
const { config } = require('../lib/config');
const { makeStore } = require('../lib/store');

const MINT = 'Mint1111111111111111111111111111111111pump', KEY = '0f6e2a7c-1b2d-4e5f-8a9b-c0d1e2f3a4b5';
const pda = () => { for (;;) { const a = b58(crypto.randomBytes(32)); if (!require('../lib/curve').isWallet(a)) return a; } };
// Helius as the panel sees it: one good key, one coin
const fakeSol = ({ HELIUS_API_KEY: k }) => (!k ? null : {
  async slot() { if (k !== KEY) throw new Error('401 unauthorized'); return 1; },
  async balance() { return 4.2e9; },
  async token(m) { if (m !== MINT) throw new Error('not a Token mint'); return { decimals: 6, name: 'Collapse', symbol: 'COLLAPSE' }; },
});

test('secrets are refused, addresses and keys are not', () => {
  assert.ok(S.looksSecret(b58(crypto.randomBytes(64))), 'a 64-byte private key in base58');
  assert.ok(S.looksSecret('[' + Array.from(crypto.randomBytes(64)).join(',') + ']'), 'a key as a byte array');
  assert.ok(S.looksSecret('legal winner thank year wave sausage worth useful legal winner thank yellow'), 'a seed phrase');
  assert.ok(!S.looksSecret(wallet()) && !S.looksSecret(MINT) && !S.looksSecret(KEY) && !S.looksSecret('https://x.com/collapse'));
});

test('the panel saves the pot wallet, the CA and the Helius key, each checked first', async () => {
  S._reset();
  const r = fakeRedis(), pot = wallet();
  await assert.rejects(S.saveSettings(r, {}, { mint: MINT }, fakeSol), /Helius key first/);
  await assert.rejects(S.saveSettings(r, {}, { helius: 'wrong-key-0000000000' }, fakeSol), /didn’t work/);
  await assert.rejects(S.saveSettings(r, {}, { helius: KEY, pot: pda() }, fakeSol), /program/);
  await assert.rejects(S.saveSettings(r, {}, { helius: KEY, mint: 'So11111111111111111111111111111111111111112' }, fakeSol), /isn’t a token/);
  await assert.rejects(S.saveSettings(r, {}, { pot: b58(crypto.randomBytes(64)) }, fakeSol), /private key/);
  assert.equal(await r('GET', 'cl:settings'), null, 'nothing saved by a failed save');
  const out = await S.saveSettings(r, {}, { helius: 'https://mainnet.helius-rpc.com/?api-key=' + KEY, pot, mint: MINT, exclude: wallet() + '\n' + wallet(), xUrl: 'https://x.com/collapse' }, fakeSol);
  assert.equal(out.saved.HELIUS_API_KEY, KEY, 'the key is taken out of a pasted URL');
  assert.equal(out.saved.MINT, MINT);
  assert.equal(out.saved.DECIMALS, '6', 'decimals come from the chain');
  assert.deepEqual(out.saved.TOKEN, { name: 'Collapse', symbol: 'COLLAPSE', image: '' });
  assert.equal(out.saved.POT_WALLET, pot);
  assert.equal(out.saved.EXCLUDE_WALLETS.split(',').length, 2);
  assert.ok(out.notes.join(' ').includes('4.2 SOL'));
  // a blank Helius box keeps the saved key; a blank CA removes it
  const again = await S.saveSettings(r, {}, { helius: '', mint: '' }, fakeSol);
  assert.equal(again.saved.HELIUS_API_KEY, KEY);
  assert.equal(again.saved.MINT, undefined);
});

test('saved settings take the place of the Vercel variables', () => {
  const env = { MINT: '', POT_WALLET: wallet(), HELIUS_API_KEY: 'from-vercel', MIN_HOLD: '200000' };
  const pot = wallet(), all = S.merged(env, { MINT, POT_WALLET: pot, DECIMALS: '9' });
  const c = config(all);
  assert.equal(c.mint, MINT);
  assert.equal(c.pot, pot);
  assert.equal(c.decimals, 9);
  assert.equal(c.minRaw, 200000n * 10n ** 9n);
  assert.equal(all.HELIUS_API_KEY, 'from-vercel', 'unset in the panel: Vercel’s is kept');
});

test('the scheduler address carries a key only this site can make', () => {
  const env = { KV_REST_API_TOKEN: 'tok_abc123' }, key = S.cronKey(env);
  assert.equal(key.length, 32);
  assert.ok(S.cronAllowed({ query: { key }, headers: {} }, env));
  assert.ok(!S.cronAllowed({ query: { key: key.replace(/.$/, key.endsWith('0') ? '1' : '0') }, headers: {} }, env));
  assert.ok(!S.cronAllowed({ query: {}, headers: {} }, env));
  assert.ok(S.cronAllowed({ query: {}, headers: { authorization: 'Bearer s3cret' } }, Object.assign({ CRON_SECRET: 's3cret' }, env)));
  assert.equal(S.cronKey({}), '');
});

test('the admin API: first visit sets the password, then everything needs it', async () => {
  const r = fakeRedis();
  require('../lib/store').upstash = () => r;
  const fake = { cfg: config({ MIN_HOLD: '200000' }), store: makeStore(r), sol: null, cmd: r, saved: {} };
  require('../lib/deps').deps = async () => fake;
  const admin = require('../api/admin');
  const call = (method, body, pw) => new Promise((done) => {
    const res = { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(b) { done({ status: this.statusCode, body: b ? JSON.parse(b) : null }); } };
    admin({ method, body, query: {}, headers: Object.assign({ host: 'collapse.test' }, pw ? { authorization: 'Bearer ' + pw } : {}) }, res);
  });
  const saved = process.env.ADMIN_KEY;
  delete process.env.ADMIN_KEY;
  try {
    assert.deepEqual((await call('GET')).body, { store: true, admin: 'none' });
    assert.equal((await call('POST', { action: 'status' })).status, 401);
    assert.equal((await call('POST', { action: 'setup', password: 'short' })).status, 400);
    assert.equal((await call('POST', { action: 'setup', password: 'a long enough password' })).status, 200);
    assert.equal((await call('POST', { action: 'setup', password: 'someone else trying' })).status, 409, 'only the first visit sets it');
    assert.equal((await call('GET')).body.admin, 'set');
    assert.equal((await call('POST', { action: 'status' }, 'wrong password here')).status, 401);
    const ok = await call('POST', { action: 'status' }, 'a long enough password');
    assert.equal(ok.status, 200);
    assert.equal(ok.body.settings.helius.set, false);
    assert.ok(!JSON.stringify(ok.body).includes('cl:admin'));
    await r('SET', 'cl:settings', JSON.stringify({ HELIUS_API_KEY: KEY }));
    fake.saved = { HELIUS_API_KEY: KEY };
    const st = await call('POST', { action: 'status' }, 'a long enough password');
    assert.deepEqual(st.body.settings.helius, { set: true, from: 'panel', ends: 'a4b5' });
    assert.ok(!JSON.stringify(st.body).includes(KEY), 'the Helius key never goes back to the browser');
    process.env.ADMIN_KEY = 'the way back in, from vercel';
    assert.equal((await call('POST', { action: 'status' }, 'a long enough password')).status, 401, 'ADMIN_KEY takes over');
    assert.equal((await call('POST', { action: 'status' }, 'the way back in, from vercel')).status, 200);
  } finally { if (saved === undefined) delete process.env.ADMIN_KEY; else process.env.ADMIN_KEY = saved; }
});

test('the coin\'s picture: read with the CA, filled in once for a CA saved before, kept only if https', async () => {
  // what Helius's getAsset gives for a pump.fun coin (trimmed), through a stand-in fetch
  const realFetch = global.fetch;
  const asset = { content: { metadata: { name: 'Santa Hat', symbol: 'SANTAHAT' }, links: { image: 'https://ipfs.io/ipfs/bafkreiexample' },
    files: [{ uri: 'https://ipfs.io/ipfs/bafkreiexample', cdn_uri: 'https://cdn.helius-rpc.com/cdn-cgi/image//https://ipfs.io/ipfs/bafkreiexample', mime: 'image/png' }] } };
  let reply = asset;
  global.fetch = async (url, o) => {
    const m = JSON.parse(o.body).method;
    const result = m === 'getTokenSupply' ? { value: { decimals: 6 } } : m === 'getAsset' ? reply : null;
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 'collapse', result }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  try {
    const sol = require('../lib/solana').makeSolana({ HELIUS_API_KEY: KEY });
    const t = await sol.token(MINT);
    assert.equal(t.symbol, 'SANTAHAT');
    assert.equal(t.image, asset.content.files[0].cdn_uri, 'Helius\'s image CDN first');
    reply = { content: { metadata: { symbol: 'X' }, links: { image: 'javascript:alert(1)' }, files: [{ uri: 'http://plain.example/a.png' }] } };
    assert.equal((await sol.token(MINT)).image, '', 'no https address: no picture');
    // a CA saved before pictures were kept: the first ask fills it in, later ones don't ask again
    S._reset();
    const r = fakeRedis();
    await r('SET', 'cl:settings', JSON.stringify({ MINT, DECIMALS: '6', TOKEN: { name: 'Santa Hat', symbol: 'SANTAHAT' } }));
    reply = asset;
    let asked = 0;
    const counting = { token: async (m) => { asked++; return sol.token(m); } };
    assert.equal(await S.tokenImage(r, counting, MINT), asset.content.files[0].cdn_uri);
    assert.equal(JSON.parse(await r('GET', 'cl:settings')).TOKEN.image, asset.content.files[0].cdn_uri, 'kept with the CA');
    assert.equal(await S.tokenImage(r, counting, MINT), asset.content.files[0].cdn_uri);
    assert.equal(asked, 1, 'looked up once');
    assert.equal(await S.tokenImage(r, counting, 'Other111111111111111111111111111111111pump'), '', 'another coin: nothing');
  } finally { global.fetch = realFetch; }
});

test('the panel’s reset clears the draws and restarts the timer', async () => {
  S._reset();
  const r = fakeRedis(), now = Date.UTC(2026, 11, 5, 20, 7, 31);
  const at = await S.restartClock(r, now);
  assert.equal(at, Date.UTC(2026, 11, 5, 20, 7, 0), 'to the minute');
  const saved = JSON.parse(await r('GET', 'cl:settings'));
  assert.equal(saved.START_AT, String(at));
  const cfg = config(S.merged({ MINT }, saved));
  assert.equal(cfg.startAt, at, 'every route sees the new start');
  assert.equal(require('../lib/config').nextDrawAt(now, cfg.drawEveryMin, cfg.startAt), at + 30 * 60000);
});
