'use strict';
// What the draws read from Solana, through Helius: every holder of the coin, the pot wallet's
// balance, and a payout transaction. Set HELIUS_API_KEY in Vercel (it never reaches the pages).

const { getJson } = require('./http');

function cleanKey(raw) {
  let k = String(raw || '').trim().replace(/^['"`]+|['"`]+$/g, '').trim();
  const m = k.match(/api-key=([^&#\s'"]+)/i);
  return m ? m[1] : k;
}
const rpcUrl = (env = process.env) => {
  const key = cleanKey(env.HELIUS_API_KEY);
  return key ? 'https://mainnet.helius-rpc.com/?api-key=' + encodeURIComponent(key) : '';
};

function makeSolana(env = process.env) {
  const url = rpcUrl(env);
  if (!url) return null;
  async function rpc(method, params, timeout) {
    const r = await getJson(url, {
      method: 'POST', timeout: timeout || 15000, headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 'collapse', method, params }),
    });
    if (!r.ok || !r.data || r.data.error) {
      throw Object.assign(new Error(method + ': ' + (r.data && r.data.error ? r.data.error.message : (r.status || r.error))), { code: 'rpc_error' });
    }
    return r.data.result;
  }

  return {
    // Every token account of the mint, added up per owner (Helius DAS getTokenAccounts, 1,000 a page).
    // One wallet's balance of the coin, in raw units (0 if it holds none).
    async tokenBalance(owner, mint) {
      const r = await rpc('getTokenAccountsByOwner', [owner, { mint }, { encoding: 'jsonParsed', commitment: 'confirmed' }]);
      return ((r && r.value) || []).reduce((s, a) => s + BigInt((((a.account || {}).data || {}).parsed || {}).info ? a.account.data.parsed.info.tokenAmount.amount : 0), 0n);
    },
    async holders(mint) {
      const by = new Map();
      let slot = 0, cursor = null, page = 1;
      for (let n = 0; n < 500; n++) {
        const params = { mint, limit: 1000 };
        if (cursor) params.cursor = cursor; else params.page = page;
        const res = await rpc('getTokenAccounts', params, 25000) || {};
        const list = res.token_accounts || [];
        slot = Math.max(slot, Number(res.last_indexed_slot) || 0);
        for (const a of list) {
          const amount = BigInt(String(a.amount == null ? 0 : a.amount).split('.')[0] || '0');
          if (amount > 0n && a.owner) by.set(a.owner, (by.get(a.owner) || 0n) + amount);
        }
        if (list.length < 1000) break;
        if (res.cursor) cursor = res.cursor; else page++;
      }
      return { slot, holders: [...by].map(([owner, amount]) => ({ owner, amount })) };
    },
    async balance(address) {
      const r = await rpc('getBalance', [address, { commitment: 'confirmed' }]);
      return Number(r && r.value);
    },
    async slot() { return Number(await rpc('getSlot', [{ commitment: 'confirmed' }])); },
    // A coin's decimals from the chain (throws if the address isn't a token), and its name, symbol
    // and picture when Helius knows them. The picture is the coin's own (its metadata's image),
    // through Helius's image CDN when Helius has it there; only https addresses are kept.
    async token(mint) {
      const sup = await rpc('getTokenSupply', [mint]);
      const decimals = Number(sup && sup.value && sup.value.decimals);
      let name = '', symbol = '', image = '';
      try {
        const a = await rpc('getAsset', { id: mint });
        const ct = (a && a.content) || {}, md = ct.metadata || {}, files = Array.isArray(ct.files) ? ct.files : [];
        name = String(md.name || '').slice(0, 60); symbol = String(md.symbol || (a && a.token_info && a.token_info.symbol) || '').slice(0, 20);
        const pic = files.find((f) => f && /^image\//.test(String(f.mime || ''))) || files[0] || {};
        image = [pic.cdn_uri, ct.links && ct.links.image, pic.uri].map((u) => String(u || '').trim()).find((u) => /^https:\/\/\S+$/.test(u) && u.length <= 600) || '';
      } catch (_) { /* the name and picture are niceties */ }
      return { decimals, name, symbol, image };
    },
    // How much each address gained or lost in a transaction, in lamports. null if not found.
    async transfers(signature) {
      const tx = await rpc('getTransaction', [signature, { encoding: 'json', commitment: 'confirmed', maxSupportedTransactionVersion: 0 }]);
      if (!tx || !tx.meta) return null;
      const keys = (tx.transaction.message.accountKeys || []).concat(
        (tx.meta.loadedAddresses && tx.meta.loadedAddresses.writable) || [],
        (tx.meta.loadedAddresses && tx.meta.loadedAddresses.readonly) || []);
      const delta = {};
      keys.forEach((k, i) => { delta[k] = (tx.meta.postBalances[i] || 0) - (tx.meta.preBalances[i] || 0); });
      return { ok: tx.meta.err == null, slot: tx.slot, blockTime: tx.blockTime, delta };
    },
  };
}

module.exports = { makeSolana, rpcUrl, cleanKey };
