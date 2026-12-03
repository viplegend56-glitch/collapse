'use strict';
// Small fetch helpers shared by the API routes. No dependencies; needs Node 18+.

const WALLET_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

async function getJson(url, opts = {}) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), opts.timeout || 8000);
  try {
    const res = await fetch(url, {
      method: opts.method || 'GET',
      headers: Object.assign({ accept: 'application/json' }, opts.headers || {}),
      body: opts.body,
      signal: ctl.signal,
    });
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (_) { data = null; }
    return { ok: res.ok, status: res.status, data, text: data === null ? text.slice(0, 300) : undefined };
  } catch (err) {
    return { ok: false, status: 0, data: null, error: err && err.name === 'AbortError' ? 'timeout' : String(err && err.message || err) };
  } finally {
    clearTimeout(timer);
  }
}

// Same, for a page of HTML: returns the text (up to `max` characters) instead of parsed JSON.
async function getText(url, opts = {}) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), opts.timeout || 8000);
  try {
    const res = await fetch(url, { headers: Object.assign({ accept: 'text/html,application/xhtml+xml' }, opts.headers || {}), signal: ctl.signal, redirect: 'follow' });
    const text = await res.text();
    return { ok: res.ok, status: res.status, text: text.slice(0, opts.max || 3e6) };
  } catch (err) {
    return { ok: false, status: 0, text: '', error: err && err.name === 'AbortError' ? 'timeout' : String(err && err.message || err) };
  } finally {
    clearTimeout(timer);
  }
}

// Run fn over items with at most `n` in flight.
async function pool(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  async function worker() {
    while (i < items.length) {
      const idx = i++;
      try { out[idx] = await fn(items[idx], idx); } catch (_) { out[idx] = null; }
    }
  }
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
  return out;
}

// Tiny in-memory cache. Serverless instances are short-lived, so this only
// smooths out bursts; the CDN cache headers do the real work.
function memo(ttlMs, max = 500) {
  const m = new Map();
  return {
    get(k) {
      const hit = m.get(k);
      if (!hit) return undefined;
      if (Date.now() > hit.exp) { m.delete(k); return undefined; }
      return hit.v;
    },
    set(k, v) {
      if (m.size >= max) m.delete(m.keys().next().value);
      m.set(k, { v, exp: Date.now() + ttlMs });
    },
  };
}

// Lets the pages call this API from another address: GitHub Pages at your domain, while
// this runs on Vercel. ALLOWED_ORIGINS (comma-separated, e.g. https://yourdomain.xyz)
// limits which sites may; left unset, any site may. Answers the browser's preflight check.
function cors(req, res) {
  const allowed = String(process.env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean);
  const origin = req.headers && req.headers.origin;
  if (!allowed.length) res.setHeader('access-control-allow-origin', '*');
  else {
    res.setHeader('vary', 'Origin');
    if (origin && allowed.includes(origin)) res.setHeader('access-control-allow-origin', origin);
  }
  res.setHeader('access-control-allow-methods', 'GET, POST, OPTIONS');
  res.setHeader('access-control-allow-headers', 'content-type, authorization');
  res.setHeader('access-control-max-age', '86400');
  if (req.method === 'OPTIONS') { res.statusCode = 204; res.end(); return true; }
  return false;
}

function send(res, status, body, cache) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', cache || 'no-store');
  res.end(JSON.stringify(body));
}

const num = (v) => (typeof v === 'number' && isFinite(v) ? v : (typeof v === 'string' && v !== '' && isFinite(Number(v)) ? Number(v) : null));

module.exports = { WALLET_RE, getJson, getText, pool, memo, send, cors, num };
