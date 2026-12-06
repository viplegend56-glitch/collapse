'use strict';
// The admin panel's API (/admin).
//   GET                                   is a database connected, is a password set (no secrets)
//   POST { action: 'setup', password }    the first visit sets the panel's password (12+ characters)
// Everything else needs  Authorization: Bearer <password>:
//   status                      settings, checks, the scheduler's address and the latest draws
//   settings { pot, mint, helius, exclude, xUrl }   save them, each checked first
//   draw                        take a snapshot right now as an extra draw (id gets the time)
//   advance                     the due snapshot, and finish draws waiting for their drand round
//   payout  { id, index, sig }  record that you paid winner `index`; checked on chain first
//   prize   { id, sol }         raise a drawn draw's prize per winner before paying it
//   skip    { id, reason }      skip a draw that is still waiting for its round
//   test    { winner, sol }     a test draw with the winner set by hand; the site marks it as a test
//   queue   { winner, sol }     the same, but at the next scheduled draw; unqueue cancels it
//   reset                       start over: every draw and hold time cleared, the timer restarted
// Money is never moved from here: you pay winners yourself, from the pot wallet.
const { send, cors } = require('../lib/http');
const { deps } = require('../lib/deps');
const { upstash } = require('../lib/store');
const { nextDrawAt } = require('../lib/config');
const { cleanKey } = require('../lib/solana');
const S = require('../lib/settings');
const D = require('../lib/draws');

const bearer = (req) => String((req.headers && req.headers.authorization) || '').replace(/^Bearer\s+/i, '');

async function status(d, req, env) {
  const c = d.cfg, s = d.saved || {}, now = Date.now();
  const [potLamports, cronAt, draws] = await Promise.all([
    c.pot && d.sol ? d.sol.balance(c.pot).catch(() => null) : null,
    d.cmd ? d.cmd('GET', S.CRON_AT).catch(() => null) : null,
    d.store.getDraws(await d.store.index(20).catch(() => [])).catch(() => []),
  ]);
  const host = String((req.headers && (req.headers['x-forwarded-host'] || req.headers.host)) || '').split(',')[0].trim();
  const hk = s.HELIUS_API_KEY || cleanKey(env.HELIUS_API_KEY);
  const key = S.cronKey(env);
  return {
    ok: true, now,
    settings: {
      pot: c.pot || '', mint: c.mint || '', token: c.mint ? Object.assign({ decimals: c.decimals }, s.MINT === c.mint ? s.TOKEN : null) : null,
      helius: hk ? { set: true, from: s.HELIUS_API_KEY ? 'panel' : 'vercel', ends: hk.slice(-4) } : { set: false },
      exclude: c.exclude.join('\n'), xUrl: c.xUrl || '',
    },
    checks: { helius: !!d.sol, potLamports, cronAt: cronAt ? Number(cronAt) : null, cronUrl: host && key ? 'https://' + host + '/api/cron?key=' + key : null },
    cfg: { drawEveryMin: c.drawEveryMin, startAt: c.startAt || 0, minHold: c.minHold, prizePercent: c.prizePercent, reserveSol: c.reserveSol, winners: c.winners, sellRule: c.sellRule, holdPerDay: c.holdPerDay, holdMax: c.holdMax },
    nextDrawAt: nextDrawAt(now, c.drawEveryMin, c.startAt), draws, queued: d.store.getNext ? await d.store.getNext().catch(() => null) : null,
  };
}

module.exports = async function handler(req, res) {
  if (cors(req, res)) return;
  const env = process.env, cmd = upstash(env);
  if (req.method === 'GET') return send(res, 200, { store: !!cmd, admin: await S.adminState(cmd, env).catch(() => 'error') });
  if (req.method !== 'POST') return send(res, 405, { error: 'post_only' });
  if (!cmd) return send(res, 503, { error: 'Connect a database first: in Vercel, Storage, add Upstash Redis to this project, then redeploy.' });
  const b = req.body || {}, now = Date.now();
  try {
    if (b.action === 'setup') {
      if ((await S.adminState(cmd, env)) !== 'none') return send(res, 409, { error: 'This panel already has a password. Sign in instead.' });
      const pw = String(b.password || '');
      if (pw.length < 12) return send(res, 400, { error: 'Use at least 12 characters.' });
      if (!(await S.setPassword(cmd, pw))) return send(res, 409, { error: 'A password was just set. Sign in instead.' });
      return send(res, 200, { ok: true });
    }
    if (!(await S.checkPassword(cmd, env, bearer(req)))) return send(res, 401, { error: 'Wrong password.' });
    if (b.action === 'settings') {
      const out = await S.saveSettings(cmd, env, { pot: b.pot, mint: b.mint, helius: b.helius, exclude: b.exclude, xUrl: b.xUrl });
      return send(res, 200, Object.assign(await status(await deps(), req, env), { notes: out.notes }));
    }
    const d = await deps();
    if (b.action === 'status') return send(res, 200, await status(d, req, env));
    if (b.action === 'draw') {
      const t = new Date(now).toISOString();
      const id = t.slice(0, 10) + '-' + t.slice(11, 13) + t.slice(14, 16);
      return send(res, 200, { ok: true, draw: await D.commit(d, now, id, now) });
    }
    if (b.action === 'advance') return send(res, 200, Object.assign({ ok: true }, await D.advance(d, now)));
    if (b.action === 'payout') return send(res, 200, { ok: true, draw: await D.recordPayout(d, String(b.id), Number(b.index) || 0, String(b.sig || '').trim(), now) });
    if (b.action === 'prize') return send(res, 200, { ok: true, draw: await D.setPrize(d, String(b.id), b.sol) });
    if (b.action === 'skip') return send(res, 200, { ok: true, draw: await D.skip(d, String(b.id), b.reason) });
    if (b.action === 'test') return send(res, 200, { ok: true, draw: await D.testDraw(d, now, b.winner, b.sol) });
    if (b.action === 'queue') {
      const w = String(b.winner || '').trim(), sol = String(b.sol == null ? '' : b.sol).trim();
      if (!d.cfg.mint || !d.sol) return send(res, 400, { error: 'Set the CA and the Helius key first.' });
      if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(w)) return send(res, 400, { error: 'Paste the winner’s wallet address.' });
      if (sol && !(Number(sol) > 0)) return send(res, 400, { error: 'Give the prize in SOL, more than 0, or leave it empty.' });
      const e = D.eligible(d.cfg, (await d.sol.holders(d.cfg.mint)).holders);
      if (!e.list.some((h) => h.owner === w)) return send(res, 400, { error: 'That wallet isn’t in the draw right now: it needs ' + d.cfg.minHold.toLocaleString('en-US') + '+ of the coin, in a wallet that isn’t excluded.' });
      await d.store.setNext({ winner: w, sol, at: nextDrawAt(now, d.cfg.drawEveryMin, d.cfg.startAt) });
      return send(res, 200, { ok: true, at: nextDrawAt(now, d.cfg.drawEveryMin, d.cfg.startAt) });
    }
    if (b.action === 'unqueue') { await d.store.clearNext(); return send(res, 200, { ok: true }); }
    if (b.action === 'reset') {   // every draw, list, waiting test winner, cached list and hold time goes, and the clock starts over
      const removed = await d.store.wipe(), start = await S.restartClock(d.cmd, now);
      return send(res, 200, { ok: true, removed, nextDrawAt: nextDrawAt(now, d.cfg.drawEveryMin, start) });
    }
    send(res, 400, { error: 'unknown action' });
  } catch (e) {
    send(res, e.code && e.code !== 'rpc_error' && e.code !== 'store_error' ? 400 : 502, { error: String(e.message || e) });
  }
};
