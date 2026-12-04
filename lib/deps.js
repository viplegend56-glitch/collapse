'use strict';
// Everything a route needs: the Vercel variables, with what the admin panel saved laid over them
// (the pot wallet, the CA, the Helius key). A missing piece is null, and the routes say what is
// missing instead of failing.
const { config } = require('./config');
const { makeStore, upstash } = require('./store');
const { makeSolana } = require('./solana');
const { makeBeacon } = require('./beacon');
const { makePrice } = require('./price');
const { readSettings, merged } = require('./settings');

async function deps(env = process.env) {
  const cmd = upstash(env);
  const saved = cmd ? await readSettings(cmd).catch(() => ({})) : {};
  const all = merged(env, saved), cfg = config(all);
  return { cfg, store: makeStore(cmd, cfg.mint), sol: makeSolana(all), beacon: makeBeacon(), price: makePrice(), cmd, saved };
}
module.exports = { deps };
