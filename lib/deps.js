'use strict';
// Everything a route needs, built from the environment. A missing piece is null, and the
// routes say what is missing instead of failing.
const { config } = require('./config');
const { makeStore, upstash } = require('./store');
const { makeSolana } = require('./solana');
const { makeBeacon } = require('./beacon');
const { makePrice } = require('./price');

function deps(env = process.env) {
  return { cfg: config(env), store: makeStore(upstash(env)), sol: makeSolana(env), beacon: makeBeacon(), price: makePrice() };
}
module.exports = { deps };
