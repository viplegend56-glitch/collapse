'use strict';
// Every setting, from the Vercel environment. Blank ones mean "not set yet": the site says so
// instead of showing made-up numbers.

const num = (v, d) => (v === undefined || v === null || String(v).trim() === '' || !isFinite(Number(v)) ? d : Number(v));
const list = (v) => String(v || '').split(/[\s,]+/).map((s) => s.trim()).filter(Boolean);
const ADDR = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const addr = (v) => { const s = String(v || '').trim(); return ADDR.test(s) ? s : ''; };

// Draw intervals that divide a day evenly, so draws always land on the same clock times.
const EVERY = [5, 10, 15, 20, 30, 60, 120, 180, 240, 360, 480, 720, 1440];

function config(env = process.env) {
  const decimals = Math.round(num(env.DECIMALS, 6));            // pump.fun coins have 6
  const minHold = num(env.MIN_HOLD, 200000);                   // whole tokens a wallet needs to be in a draw
  const every = Math.round(num(env.DRAW_EVERY_MIN, 30));
  return {
    brand: String(env.BRAND || 'Collapse').trim(),
    ticker: String(env.TICKER || 'COLLAPSE').trim().replace(/^\$/, ''),
    mint: addr(env.MINT),                                       // the coin (CA); blank until launch
    pot: addr(env.POT_WALLET),                                  // the public wallet the pot sits in
    exclude: list(env.EXCLUDE_WALLETS).filter((a) => ADDR.test(a)),   // dev, team, exchanges: never drawn
    decimals,
    minHold,
    minRaw: BigInt(Math.round(minHold)) * 10n ** BigInt(decimals),
    prizePercent: Math.max(0, Math.min(100, num(env.PRIZE_PERCENT, 100))),  // share of the pot each draw pays (after RESERVE_SOL)
    reserveSol: Math.max(0, num(env.RESERVE_SOL, 0.02)),        // kept in the pot wallet for fees
    winners: Math.max(1, Math.min(10, Math.round(num(env.WINNERS, 1)))),
    drawEveryMin: EVERY.includes(every) ? every : 30,           // a draw every N minutes, from midnight UTC or the last reset
    startAt: Math.max(0, Math.round(num(env.START_AT, 0))),       // when the panel last reset the draws (ms), or 0
    snapshotDays: Math.max(0, num(env.SNAPSHOT_DAYS, 14)),      // how long holder lists are kept; 0 = forever
    holdPerDay: Math.max(0.05, Math.min(10, num(env.HOLD_PER_DAY, 1))),   // extra x per day a token is held
    holdMax: Math.max(1, Math.min(20, Math.round(num(env.HOLD_MAX, 5)))), // the most a token can count for
    oddsScale: String(env.ODDS_SCALE || '').trim() === 'linear' ? 'linear' : 'sqrt',   // sqrt: tickets grow with the square root of tokens
    sellRule: ['none', 'part', 'half', 'reset'].includes(String(env.SELL_RULE || '').trim()) ? String(env.SELL_RULE).trim() : 'part',  // what a sell does to the hold time of what is kept
    xUrl: /^https:\/\/(x|twitter)\.com\//.test(String(env.X_URL || '')) ? String(env.X_URL) : '',
  };
}

// The draw due at or before `now`: one every `everyMin` minutes from midnight UTC, or, after a
// reset in the panel, from the reset (`startAt`, ms). The slot at the reset itself is no draw: the
// first one comes a full interval later.
// id = its UTC date and time, e.g. 2026-12-03-2030.
function dueDraw(now, everyMin, startAt = 0) {
  const step = everyMin * 60000, from = startAt > 0 && startAt <= now ? startAt : 0;
  const at = from + Math.floor((now - from) / step) * step;
  const iso = new Date(at).toISOString();
  return { id: iso.slice(0, 10) + '-' + iso.slice(11, 13) + iso.slice(14, 16), at };
}
const nextDrawAt = (now, everyMin, startAt = 0) => dueDraw(now, everyMin, startAt).at + everyMin * 60000;

module.exports = { config, dueDraw, nextDrawAt, ADDR, EVERY };
