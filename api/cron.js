'use strict';
// A scheduler calls this every minute (see the README: cron-job.org on Vercel's free plan, or a
// Vercel cron on Pro). Each call takes the due snapshot and finishes draws waiting for their
// drand round. With CRON_SECRET set, only calls sending  Authorization: Bearer <CRON_SECRET>
// are accepted.
const { send } = require('../lib/http');
const { deps } = require('../lib/deps');
const { advance } = require('../lib/draws');

module.exports = async function handler(req, res) {
  const secret = String(process.env.CRON_SECRET || '');
  if (secret && (req.headers && req.headers.authorization) !== 'Bearer ' + secret) return send(res, 401, { error: 'unauthorized' });
  const d = deps();
  if (!d.store) return send(res, 503, { error: 'no_store' });
  try {
    const out = await advance(d, Date.now());
    send(res, 200, { ok: true, committed: out.committed ? out.committed.id : null, drawn: out.drawn });
  } catch (e) { send(res, 500, { ok: false, error: e.code || 'error', message: String(e.message || e) }); }
};
