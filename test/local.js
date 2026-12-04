'use strict';
// Runs the site on your computer with plain Node:  node test/local.js  -> http://localhost:3000
// With your real settings in the environment it talks to Helius, Upstash and drand.
// FAKE=1 runs it on made-up wallets and a stand-in beacon instead (labelled in the terminal),
// to look at the pages; FAKE=prelaunch shows the site before the coin exists.
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PORT = Number(process.env.PORT) || 3000;
const FAKE = process.env.FAKE;

if (FAKE) {
  const F = require('./fakes');
  const crypto = require('crypto');
  const { config, dueDraw } = require('../lib/config');
  const { makeStore } = require('../lib/store');
  const { roundAt, timeOf, LEAD, CHAIN } = require('../lib/beacon');
  const D = require('../lib/draws');
  const pot = F.wallet(), people = Array.from({ length: 240 }, F.wallet);
  const holders = people.map((o, i) => ({ owner: o, amount: String(Math.round((2e5 + Math.pow(i + 1, 1.7) * 9e3) * 1e6)) }));
  const env = FAKE === 'prelaunch' ? { POT_WALLET: '' } : { MINT: 'CoLLapse1111111111111111111111111111111pump', POT_WALLET: pot, MIN_HOLD: '200000', DRAW_EVERY_MIN: '30' };
  // A stand-in for drand that follows the real round clock, with made-up values. While the past
  // draws are being made up, simNow stands in for the clock.
  let simNow = null;
  const beacon = {
    chain: CHAIN, lead: LEAD, timeOf, roundAt,
    currentRound: (now = Date.now()) => roundAt(simNow != null ? simNow : now),
    async roundFor(after, now = Date.now()) {
      const round = after + LEAD;
      if (now < timeOf(round) + 1500) return null;
      const sig = crypto.createHash('sha512').update('fake drand ' + round).digest('hex') + crypto.createHash('sha256').update('x' + round).digest('hex').slice(0, 64);
      return { round, hex: crypto.createHash('sha256').update(Buffer.from(sig, 'hex')).digest('hex'), signature: sig, at: timeOf(round) };
    },
    async check() { return { latest: roundAt(Date.now()), fake: true }; },
  };
  const sol = F.fakeSolana(holders, { pot: 4.83e9 });
  const price = async () => ({ usd: 0.00001234, marketCap: 12340, change24h: 8.4, url: null, source: 'DexScreener' });   // made up
  const redis = F.fakeRedis();
  const fake = { cfg: config(env), store: makeStore(redis), sol, beacon, price, cmd: redis, saved: { MINT: env.MINT, TOKEN: { symbol: 'COLLAPSE', image: '/brand/icon-400.png' } } };
  require('../lib/deps').deps = () => fake;
  require('../lib/store').upstash = () => redis;   // so the admin panel has its database too
  console.log('FAKE mode: made-up holders and a stand-in drand. Nothing here is real data.');
  if (FAKE !== 'prelaunch') (async () => {
    const step = 30 * 60000, last = dueDraw(Date.now(), 30).at;
    for (let k = 13; k >= 1; k--) {
      const t = last - k * step, id = dueDraw(t, 30).id;
      simNow = t + 4000;
      const d = await D.commit(fake, t + 4000, id, t);
      simNow = null;
      await D.resolve(fake, d, t + 60000);
      if (k > 1) {
        const x = await fake.store.getDraw(id), w = x.winners[0].owner, sig = F.b58(crypto.randomBytes(64));
        sol.transfers = async () => ({ ok: true, slot: 1, delta: { [w]: x.prizeLamports, [pot]: -x.prizeLamports - 5000 } });
        await D.recordPayout(fake, id, 0, sig, t + 600000);
      }
    }
  })();
}

const ROUTES = {};
for (const f of fs.readdirSync(path.join(ROOT, 'api'))) ROUTES['/api/' + f.replace(/\.js$/, '')] = require(path.join(ROOT, 'api', f));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff': 'font/woff', '.json': 'application/json' };
const PAGES = new Set(['index.html', 'holders.html', 'odds.html', 'how.html', 'draws.html', 'verify.html', 'admin.html', 'app.js', 'pick.js', 'fx.js', 'style.css', 'version.json']);

async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const route = ROUTES[url.pathname];
  if (route) {
    req.query = Object.fromEntries(url.searchParams);
    if (req.method === 'POST') req.body = await new Promise((r) => { let s = ''; req.on('data', (c) => (s += c)); req.on('end', () => { try { r(JSON.parse(s || 'null')); } catch (_) { r(null); } }); });
    try { await route(req, res); } catch (e) { console.error(e); res.statusCode = 500; res.end('{"error":"server"}'); }
    return;
  }
  let p = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
  if (!path.extname(p)) p += '.html';
  const asset = /^(fonts\/[a-z0-9-]+\.woff|brand\/[a-z0-9-]+\.(svg|png))$/.test(p) && fs.existsSync(path.join(ROOT, p));
  if (!PAGES.has(p) && !asset) { res.statusCode = 404; return res.end('not found'); }
  res.setHeader('content-type', TYPES[path.extname(p)] || 'text/plain');
  res.end(fs.readFileSync(path.join(ROOT, p)));
}

if (require.main === module) http.createServer(handle).listen(PORT, () => console.log('http://localhost:' + PORT));
module.exports = { handle };
