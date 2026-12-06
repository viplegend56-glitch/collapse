'use strict';
// What the admin panel saves: the pot wallet, the coin (CA) and the Helius key, plus two optional
// ones (wallets that can't win, the X link). They live in Redis next to the draws and take the place
// of the matching Vercel variables. The Helius key never leaves the server: the panel only ever sees
// its last four characters.

const crypto = require('crypto');
const { ADDR } = require('./config');
const { isWallet } = require('./curve');
const { makeSolana, cleanKey } = require('./solana');

const KEY = 'cl:settings', ADMIN = 'cl:admin', CRON_AT = 'cl:cron';
const PANEL = ['MINT', 'POT_WALLET', 'HELIUS_API_KEY', 'DECIMALS', 'EXCLUDE_WALLETS', 'X_URL', 'START_AT'];
const fail = (msg) => Object.assign(new Error(msg), { code: 'bad_request' });

// Read on every request, so a short copy per server instance keeps it to one Redis read in 10 s.
let memo = { at: 0, v: null };
async function readSettings(cmd, fresh) {
  if (!fresh && memo.v && Date.now() - memo.at < 10000) return memo.v;
  const raw = await cmd('GET', KEY);
  const v = raw ? JSON.parse(raw) : {};
  memo = { at: Date.now(), v };
  return v;
}
async function writeSettings(cmd, v) {
  await cmd('SET', KEY, JSON.stringify(v));
  memo = { at: Date.now(), v };
}
// The Vercel variables, with what the panel saved laid over them.
function merged(env, saved) {
  const out = Object.assign({}, env);
  for (const k of PANEL) if (saved && saved[k] != null && saved[k] !== '') out[k] = saved[k];
  return out;
}

// A reset starts the clock over: the next draw is a full interval from now (to the minute), and hold
// times count from here. -> the new start (ms)
async function restartClock(cmd, now) {
  const next = Object.assign({}, await readSettings(cmd, true)), at = Math.floor(now / 60000) * 60000;
  next.START_AT = String(at);
  await writeSettings(cmd, next);
  return at;
}

// Never take a secret by mistake: a wallet's private key (64 bytes in base58, or as a byte array) or
// a seed phrase.
function looksSecret(s) {
  const t = String(s == null ? '' : s).trim();
  if (/^[1-9A-HJ-NP-Za-km-z]{80,100}$/.test(t)) return true;
  if (/^\[\s*\d{1,3}\s*(,\s*\d{1,3}\s*){31,}\]$/.test(t)) return true;
  return t.split(/\s+/).filter((w) => /^[a-z]{3,8}$/.test(w)).length >= 12;
}

// Save what the panel sends, checking each piece first: the Helius key must answer, the CA must be a
// token on Solana (its decimals and name are read from the chain), the pot must be a wallet.
async function saveSettings(cmd, env, input, makeSol = makeSolana) {
  input = input || {};
  for (const v of Object.values(input)) if (looksSecret(v)) throw fail('That looks like a private key or a seed phrase. Never paste those anywhere: use the wallet’s public address.');
  const next = Object.assign({}, await readSettings(cmd, true)), notes = [];
  const helius = String(input.helius == null ? '' : input.helius).trim();
  if (helius) {
    const k = cleanKey(helius);
    if (!/^[A-Za-z0-9-]{16,80}$/.test(k)) throw fail('That doesn’t look like a Helius API key.');
    try { await makeSol({ HELIUS_API_KEY: k }).slot(); } catch (_) { throw fail('That Helius key didn’t work. Copy it again from your Helius dashboard.'); }
    next.HELIUS_API_KEY = k;
    notes.push('Helius key works');
  }
  const sol = makeSol(merged(env, next));
  if (input.pot != null) {
    const p = String(input.pot).trim();
    if (!p) delete next.POT_WALLET;
    else {
      if (!ADDR.test(p)) throw fail('The pot wallet doesn’t look like a Solana address.');
      if (!isWallet(p)) throw fail('That address belongs to a program, not a wallet you can pay out from.');
      next.POT_WALLET = p;
      if (sol) { const l = await sol.balance(p).catch(() => null); notes.push('the pot wallet holds ' + (l == null ? '?' : +(l / 1e9).toFixed(4)) + ' SOL'); }
    }
  }
  if (input.mint != null) {
    const m = String(input.mint).trim();
    if (!m) { delete next.MINT; delete next.DECIMALS; delete next.TOKEN; }
    else if (m !== next.MINT || !next.DECIMALS) {
      if (!ADDR.test(m)) throw fail('The CA doesn’t look like a Solana address.');
      if (!sol) throw fail('Add the Helius key first: the site uses it to check the CA.');
      let t;
      try { t = await sol.token(m); } catch (_) { throw fail('That CA isn’t a token on Solana (or Helius couldn’t find it). Check it and try again.'); }
      if (!(t.decimals >= 0)) throw fail('That CA isn’t a token on Solana.');
      next.MINT = m; next.DECIMALS = String(t.decimals); next.TOKEN = { name: t.name || '', symbol: t.symbol || '', image: t.image || '' };
      notes.push('found ' + (t.name || 'the token') + (t.symbol ? ' ($' + t.symbol + ')' : '') + ', ' + t.decimals + ' decimals');
    }
  }
  if (input.exclude != null) {
    const list = String(input.exclude).split(/[\s,]+/).map((s) => s.trim()).filter(Boolean);
    const bad = list.filter((a) => !ADDR.test(a));
    if (bad.length) throw fail('Not a Solana address: ' + bad[0].slice(0, 12) + (bad[0].length > 12 ? '…' : ''));
    if (list.length) next.EXCLUDE_WALLETS = list.join(','); else delete next.EXCLUDE_WALLETS;
  }
  if (input.xUrl != null) {
    const x = String(input.xUrl).trim();
    if (x && !/^https:\/\/(x|twitter)\.com\/\S+$/.test(x)) throw fail('The X link should look like https://x.com/yourname');
    if (x) next.X_URL = x; else delete next.X_URL;
  }
  next.updatedAt = Date.now();
  await writeSettings(cmd, next);
  return { saved: next, notes };
}

// The panel's password: salted scrypt in Redis, set by the first person to open the panel.
// ADMIN_KEY in Vercel, if set (12+ characters), takes over: the way back in.
const scrypt = (pw, salt) => new Promise((res, rej) => crypto.scrypt(String(pw), salt, 32, { N: 16384, r: 8, p: 1 }, (e, k) => (e ? rej(e) : res(k))));
const same = (a, b) => a.length === b.length && crypto.timingSafeEqual(a, b);
async function adminState(cmd, env) {
  if (String(env.ADMIN_KEY || '').length >= 12) return 'env';
  if (!cmd) return 'none';
  return (await cmd('GET', ADMIN)) ? 'set' : 'none';
}
async function checkPassword(cmd, env, pw) {
  pw = String(pw || '');
  if (!pw) return false;
  const k = String(env.ADMIN_KEY || '');
  if (k.length >= 12) return same(Buffer.from(pw), Buffer.from(k));
  const v = cmd ? await cmd('GET', ADMIN) : null;
  if (!v) return false;
  const { salt, hash } = JSON.parse(v);
  return same(await scrypt(pw, Buffer.from(salt, 'hex')), Buffer.from(hash, 'hex'));
}
async function setPassword(cmd, pw) {   // only when there is none yet; true if this call set it
  const salt = crypto.randomBytes(16), hash = await scrypt(pw, salt);
  return (await cmd('SET', ADMIN, JSON.stringify({ salt: salt.toString('hex'), hash: hash.toString('hex') }), 'NX')) === 'OK';
}

// The scheduler's address carries a key made from the database token, so nobody else can call it
// and nothing more has to be set up.
function cronKey(env = process.env) {
  const t = String(env.KV_REST_API_TOKEN || env.UPSTASH_REDIS_REST_TOKEN || '').trim();
  return t ? crypto.createHmac('sha256', t).update('collapse-cron').digest('hex').slice(0, 32) : '';
}
function cronAllowed(req, env = process.env) {
  const secret = String(env.CRON_SECRET || ''), key = cronKey(env);
  const q = String((req.query && req.query.key) || ''), h = String((req.headers && req.headers.authorization) || '');
  if (secret && h === 'Bearer ' + secret) return true;
  return !!key && q.length === key.length && crypto.timingSafeEqual(Buffer.from(q), Buffer.from(key));
}

// A CA saved before the site kept coin pictures gets its picture once, the first time the site asks
// ('' when the coin has none, so it isn't asked again; nothing is kept if Helius didn't answer).
async function tokenImage(cmd, sol, mint) {
  const cur = await readSettings(cmd, true);
  if (cur.MINT !== mint || !cur.TOKEN) return '';
  if (cur.TOKEN.image != null) return cur.TOKEN.image;
  let image;
  try { image = (await sol.token(mint)).image || ''; } catch (_) { return ''; }
  const now = await readSettings(cmd, true);
  if (now.MINT === mint && now.TOKEN) { now.TOKEN = Object.assign({}, now.TOKEN, { image }); await writeSettings(cmd, now); }
  return image;
}

module.exports = { readSettings, writeSettings, merged, saveSettings, restartClock, tokenImage, looksSecret, adminState, checkPassword, setPassword, cronKey, cronAllowed, PANEL, CRON_AT, _reset: () => { memo = { at: 0, v: null }; } };
