'use strict';
// The coin's live price, from DexScreener's public API (no key): GET
// https://api.dexscreener.com/tokens/v1/solana/<mint> returns the coin's pairs. The pair with the
// most liquidity gives the price, market cap and 24-hour change. Shown on the site only: entry
// and odds never depend on it.

const { getJson } = require('./http');

function makePrice(get = getJson) {
  return async function price(mint) {
    const r = await get('https://api.dexscreener.com/tokens/v1/solana/' + encodeURIComponent(mint), { timeout: 2500 });
    if (!r.ok || !Array.isArray(r.data)) return null;
    const pairs = r.data.filter((p) => p && p.baseToken && p.baseToken.address === mint && Number(p.priceUsd) > 0);
    if (!pairs.length) return null;
    pairs.sort((a, b) => ((b.liquidity && b.liquidity.usd) || 0) - ((a.liquidity && a.liquidity.usd) || 0));
    const p = pairs[0];
    return {
      usd: Number(p.priceUsd),
      marketCap: Number(p.marketCap || p.fdv) || null,
      change24h: p.priceChange && p.priceChange.h24 != null ? Number(p.priceChange.h24) : null,
      url: typeof p.url === 'string' && p.url.startsWith('https://dexscreener.com/') ? p.url : null,
      source: 'DexScreener',
    };
  };
}
module.exports = { makePrice };
