'use strict';
// A scheduler calls this every minute: the admin panel shows the address to give it (cron-job.org
// on Vercel's free plan). Each call takes the due snapshot and finishes draws waiting for their
// drand round, then spends what time is left reading holders' history on Solana for their hold
// times (lib/age.js). Only calls with the address's key (or  Authorization: Bearer <CRON_SECRET>,
// for Vercel's own cron) are taken.
const { send } = require('../lib/http');
const { deps } = require('../lib/deps');
const { advance } = require('../lib/draws');
const Age = require('../lib/age');
const { cronAllowed, CRON_AT } = require('../lib/settings');

module.exports = async function handler(req, res) {
  if (!cronAllowed(req)) return send(res, 401, { error: 'unauthorized' });
  const d = await deps();
  if (!d.store) return send(res, 503, { error: 'no_store' });
  if (d.cmd) d.cmd('SET', CRON_AT, String(Date.now())).catch(() => {});   // the panel shows when it last ran
  const t0 = Date.now();
  try {
    const out = await advance(d, Date.now());
    const left = 48000 - (Date.now() - t0);
    const ages = left > 8000 ? await Age.refresh(d, Date.now(), Math.min(30000, left - 4000)).catch((e) => ({ error: String(e.message || e).slice(0, 120) })) : null;
    send(res, 200, { ok: true, committed: out.committed ? out.committed.id : null, drawn: out.drawn, holdTimes: ages });
  } catch (e) { send(res, 500, { ok: false, error: e.code || 'error', message: String(e.message || e) }); }
};
