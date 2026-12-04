'use strict';
// GET /api/draw?id=2026-12-04             -> the whole draw record
// GET /api/draw?id=2026-12-04&snapshot=1  -> the snapshot file exactly as it was hashed
const { send, cors } = require('../lib/http');
const { deps } = require('../lib/deps');

module.exports = async function handler(req, res) {
  if (cors(req, res)) return;
  const id = String((req.query && req.query.id) || '');
  if (!/^\d{4}-\d{2}-\d{2}(-\d{4})?$/.test(id)) return send(res, 400, { error: 'bad_id' });
  const d = await deps();
  if (!d.store) return send(res, 503, { error: 'no_store' });
  if (req.query.snapshot) {
    const text = await d.store.getSnapshot(id).catch(() => null);
    if (!text) return send(res, 404, { error: 'not_found' });
    res.statusCode = 200;
    res.setHeader('content-type', 'text/plain; charset=utf-8');
    res.setHeader('cache-control', 'public, s-maxage=31536000, immutable');   // never changes once written
    res.setHeader('content-disposition', 'inline; filename="snapshot-' + id + '.txt"');
    return res.end(text);
  }
  const draw = await d.store.getDraw(id).catch(() => null);
  if (!draw) return send(res, 404, { error: 'not_found' });
  send(res, 200, draw, draw.status === 'paid' || draw.status === 'skipped' ? 'public, s-maxage=300' : 'public, s-maxage=10');
};
