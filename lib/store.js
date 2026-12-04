'use strict';
// The draws' database: Redis from Upstash through Vercel's Marketplace, over its REST API, so
// there is nothing to install. In Vercel: Storage (or Integrations), Upstash Redis, free plan,
// Connect Project; Vercel adds KV_REST_API_URL and KV_REST_API_TOKEN by itself.

const zlib = require('zlib');
const { getJson } = require('./http');

function creds(env = process.env) {
  const url = String(env.KV_REST_API_URL || env.UPSTASH_REDIS_REST_URL || '').trim().replace(/\/+$/, '');
  const token = String(env.KV_REST_API_TOKEN || env.UPSTASH_REDIS_REST_TOKEN || '').trim();
  return /^https?:\/\//.test(url) && token ? { url, token } : null;
}

// One Redis command over REST: cmd('GET', 'key') -> result. Throws when the store can't answer.
function upstash(env = process.env) {
  const c = creds(env);
  if (!c) return null;
  return async (...args) => {
    const r = await getJson(c.url + '/pipeline', {
      method: 'POST', timeout: 8000,
      headers: { authorization: 'Bearer ' + c.token, 'content-type': 'application/json' },
      body: JSON.stringify([args.map((x) => String(x))]),
    });
    const x = r.ok && Array.isArray(r.data) ? r.data[0] : null;
    if (!x || x.error) throw Object.assign(new Error('store: ' + (x && x.error || r.status || r.error || 'error')), { code: 'store_error' });
    return x.result;
  };
}

// Every coin (CA) keeps its own record: change MINT from a test coin to the real one and the site
// starts clean, with none of the test draws shown or their hold times carried over.
const keys = (ns) => {
  const p = 'cl:' + (ns ? ns + ':' : '');
  return { draw: (id) => p + 'draw:' + id, snap: (id) => p + 'snap:' + id, index: p + 'draws', lock: (n) => p + 'lock:' + n, cache: (n) => p + 'cache:' + n, next: p + 'next', age: p + 'age' };
};
const K = keys('');

function makeStore(cmd, ns = '') {
  if (!cmd) return null;
  const K = keys(ns);
  return {
    async getDraw(id) { const v = await cmd('GET', K.draw(id)); return v ? JSON.parse(v) : null; },
    // Several draws in one command (MGET), in the order asked; missing ones are left out.
    async getDraws(ids) {
      if (!ids.length) return [];
      const v = await cmd('MGET', ...ids.map(K.draw));
      return (Array.isArray(v) ? v : []).filter(Boolean).map((s) => JSON.parse(s));
    },
    async putDraw(d) { await cmd('SET', K.draw(d.id), JSON.stringify(d)); },
    // Draw ids, newest first. A sorted set keyed by the draw's time, so reading the latest few
    // costs one command however many draws there have been.
    async index(n = 14) { const v = await cmd('ZREVRANGE', K.index, '0', String(Math.max(1, n) - 1)); return Array.isArray(v) ? v : []; },
    async addToIndex(id, at) { await cmd('ZADD', K.index, String(Math.round(at)), id); },
    // The latest draw before time `at`, or null.
    async prevId(at) { const v = await cmd('ZREVRANGEBYSCORE', K.index, '(' + Math.round(at), '-inf', 'LIMIT', '0', '1'); return Array.isArray(v) && v.length ? v[0] : null; },
    // The latest n draws before time `at`, newest first.
    async prevIds(at, n = 8) { const v = await cmd('ZREVRANGEBYSCORE', K.index, '(' + Math.round(at), '-inf', 'LIMIT', '0', String(n)); return Array.isArray(v) ? v : []; },
    // The snapshot is kept gzipped, for `days` days (0 = forever).
    async putSnapshot(id, text, days = 0) {
      const v = zlib.gzipSync(Buffer.from(text, 'utf8')).toString('base64');
      if (days > 0) await cmd('SET', K.snap(id), v, 'EX', String(Math.round(days * 86400)));
      else await cmd('SET', K.snap(id), v);
    },
    async getSnapshot(id) { const v = await cmd('GET', K.snap(id)); return v ? zlib.gunzipSync(Buffer.from(v, 'base64')).toString('utf8') : null; },
    // A short-lived copy of something slow to read (the live holder list), gzipped, for `sec` seconds.
    async getCache(name) { const v = await cmd('GET', K.cache(name)); return v ? JSON.parse(zlib.gunzipSync(Buffer.from(v, 'base64')).toString('utf8')) : null; },
    async putCache(name, obj, sec) {
      const v = zlib.gzipSync(Buffer.from(JSON.stringify(obj), 'utf8')).toString('base64');
      await cmd('SET', K.cache(name), v, 'EX', String(Math.max(1, Math.round(sec))));
    },
    // A test winner waiting for the next scheduled draw (set in the admin panel), or null.
    async getNext() { const v = await cmd('GET', K.next); return v ? JSON.parse(v) : null; },
    async setNext(q) { await cmd('SET', K.next, JSON.stringify(q)); },
    async clearNext() { await cmd('DEL', K.next); },
    // Start this coin's record over: every draw, its list, a waiting test winner and the cached holders.
    async wipe() {
      const ids = await cmd('ZREVRANGE', K.index, '0', '-1').catch(() => []) || [];
      const keys = ids.flatMap((id) => [K.draw(id), K.snap(id)]).concat([K.index, K.next, K.cache('holders:' + ns), K.age]);
      for (let i = 0; i < keys.length; i += 100) await cmd('DEL', ...keys.slice(i, i + 100));
      return ids.length;
    },
    // A lock so two visits at once don't run the same step twice. true = we have it.
    async lock(name, ms) { return (await cmd('SET', K.lock(name), String(Date.now()), 'NX', 'PX', String(ms))) === 'OK'; },
    async unlock(name) { await cmd('DEL', K.lock(name)); },
  };
}

module.exports = { creds, upstash, makeStore, K, keys };
