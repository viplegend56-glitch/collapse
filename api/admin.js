'use strict';
// POST /api/admin with  Authorization: Bearer <ADMIN_KEY>  and a JSON body { action, ... }:
//   status                      settings and the latest draws
//   draw                        take a snapshot right now as an extra draw (id gets the time)
//   advance                     the due snapshot, and finish draws waiting for their drand round
//   payout  { id, index, sig }  record that you paid winner `index`; checked on chain first
//   prize   { id, sol }         change a drawn draw's prize per winner before paying it
//   skip    { id, reason }      skip a draw that is not paid
// ADMIN_KEY lives only in Vercel. Money is never moved from here: you pay winners yourself.
const crypto = require('crypto');
const { send, cors } = require('../lib/http');
const { deps } = require('../lib/deps');
const D = require('../lib/draws');

const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };

module.exports = async function handler(req, res) {
  if (cors(req, res)) return;
  if (req.method !== 'POST') return send(res, 405, { error: 'post_only' });
  const key = String(process.env.ADMIN_KEY || '');
  if (key.length < 12) return send(res, 503, { error: 'set ADMIN_KEY (12+ characters) in Vercel first' });
  if (!same(req.headers && req.headers.authorization, 'Bearer ' + key)) return send(res, 401, { error: 'wrong key' });
  const d = deps(), b = req.body || {}, now = Date.now();
  if (!d.store) return send(res, 503, { error: 'no store: connect Upstash Redis in Vercel' });
  try {
    if (b.action === 'status') {
      const draws = await d.store.getDraws(await d.store.index(20));
      return send(res, 200, { ok: true, cfg: Object.assign({}, d.cfg, { minRaw: String(d.cfg.minRaw) }), helius: !!d.sol, draws });
    }
    if (b.action === 'draw') {
      const t = new Date(now).toISOString();
      const id = t.slice(0, 10) + '-' + t.slice(11, 13) + t.slice(14, 16);
      return send(res, 200, { ok: true, draw: await D.commit(d, now, id, now) });
    }
    if (b.action === 'advance') return send(res, 200, Object.assign({ ok: true }, await D.advance(d, now)));
    if (b.action === 'payout') return send(res, 200, { ok: true, draw: await D.recordPayout(d, String(b.id), Number(b.index) || 0, String(b.sig || '').trim(), now) });
    if (b.action === 'prize') return send(res, 200, { ok: true, draw: await D.setPrize(d, String(b.id), b.sol) });
    if (b.action === 'skip') return send(res, 200, { ok: true, draw: await D.skip(d, String(b.id), b.reason) });
    send(res, 400, { error: 'unknown action' });
  } catch (e) {
    send(res, e.code && e.code !== 'rpc_error' && e.code !== 'store_error' ? 400 : 502, { error: String(e.message || e) });
  }
};
