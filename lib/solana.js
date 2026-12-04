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
      const by = new Map(), acc = new Map();
      let slot = 0, cursor = null, page = 1;
      for (let n = 0; n < 500; n++) {
        const params = { mint, limit: 1000 };
        if (cursor) params.cursor = cursor; else params.page = page;
        const res = await rpc('getTokenAccounts', params, 25000) || {};
        const list = res.token_accounts || [];
        slot = Math.max(slot, Number(res.last_indexed_slot) || 0);
        for (const a of list) {
          const amount = BigInt(String(a.amount == null ? 0 : a.amount).split('.')[0] || '0');
          if (amount > 0n && a.owner) {
            by.set(a.owner, (by.get(a.owner) || 0n) + amount);
            if (a.address) acc.set(a.owner, (acc.get(a.owner) || []).concat(a.address));
          }
        }
        if (list.length < 1000) break;
        if (res.cursor) cursor = res.cursor; else page++;
      }
      return { slot, holders: [...by].map(([owner, amount]) => ({ owner, amount, accounts: acc.get(owner) || [] })) };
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
    // One wallet's history with the coin: each transaction that changed how much of it the wallet
    // held, as { sig, slot, t (ms), d (raw change, + or -) }, oldest first. Read newest first, back to
    // `after` ({ slot, ss: the signatures in that slot already counted }) or up to `cap`
    // transactions; complete is false when there was more than that. On a paid Helius plan it is one
    // call per wallet (getTransactionsForAddress); on the free plan it reads the signatures of the
    // wallet's token accounts for the coin, then each transaction.
    async history(owner, mint, accounts, opt = {}) {
      const cap = opt.cap || 60, after = opt.after || null;
      const step = async () => {
        if (opt.deadline && Date.now() > opt.deadline) throw Object.assign(new Error('out of time'), { code: 'late' });
        if (opt.pace) await opt.pace();
      };
      const counted = (slot, sig) => !!after && (slot < after.slot || (slot === after.slot && (after.ss || []).includes(sig)));
      const change = (meta) => {   // what the wallet's balance of the coin did in one transaction
        const sum = (list) => (list || []).reduce((s, b) => (b && b.mint === mint && b.owner === owner ? s + BigInt(String((b.uiTokenAmount && b.uiTokenAmount.amount) || '0')) : s), 0n);
        return sum(meta.postTokenBalances) - sum(meta.preTokenBalances);
      };
      if (opt.gtfa !== false) {
        try {
          const out = [];
          let token = null, complete = false;
          for (let page = 0; page < 20; page++) {
            await step();
            const filters = { status: 'succeeded', tokenAccounts: 'balanceChanged', tokenTransfer: { mint } };
            if (after) filters.slot = { gte: after.slot };
            const cfg = { transactionDetails: 'full', sortOrder: 'desc', limit: 100, encoding: 'json', maxSupportedTransactionVersion: 0, commitment: 'confirmed', filters };
            if (token) cfg.paginationToken = token;
            const r = (await rpc('getTransactionsForAddress', [owner, cfg], 25000)) || {};
            for (const it of r.data || []) {
              const sig = it && it.transaction && it.transaction.signatures && it.transaction.signatures[0], slot = Number(it && it.slot);
              if (!sig || !it.meta || it.meta.err || counted(slot, sig)) continue;
              const d = change(it.meta);
              if (d !== 0n) out.push({ sig, slot, t: Number(it.blockTime || 0) * 1000, d });
            }
            token = r.paginationToken || null;
            if (!token) { complete = true; break; }
            if (out.length >= cap) break;
          }
          // a wallet that holds the coin got it somewhere: if nothing turned up, read it the long way
          if (out.length || after) return { events: out.sort((a, b) => a.slot - b.slot), complete, via: 'gtfa' };
        } catch (e) {
          if (e.code === 'late' || !/plan|upgrade|paid|not (available|supported|allowed|found)|method|-32601|403|forbidden/i.test(String(e.message))) throw e;
          if (opt.onNoGtfa) opt.onNoGtfa();   // not on this plan: read it the long way, and remember
        }
      }
      if (!accounts || !accounts.length) throw new Error('no token account to read');   // try again next time
      const sigs = new Map();
      let complete = true;
      for (const acc of accounts.slice(0, 4)) {
        let before = null;
        for (let page = 0; ; page++) {
          await step();
          const o = { limit: 100, commitment: 'confirmed' };
          if (before) o.before = before;
          const list = (await rpc('getSignaturesForAddress', [acc, o], 20000)) || [];
          let reached = false;
          for (const s of list) {
            const slot = Number(s.slot);
            if (after && slot < after.slot) { reached = true; break; }
            if (!s.err && !counted(slot, s.signature)) sigs.set(s.signature, { slot, t: Number(s.blockTime || 0) * 1000 });
          }
          if (reached || list.length < 100) break;
          if (sigs.size >= cap || page >= 4) { complete = false; break; }
          before = list[list.length - 1].signature;
        }
      }
      const newest = [...sigs].sort((a, b) => b[1].slot - a[1].slot);
      if (newest.length > cap) complete = false;
      const out = [];
      for (const [sig, s] of newest.slice(0, cap)) {
        await step();
        const tx = await rpc('getTransaction', [sig, { maxSupportedTransactionVersion: 0, commitment: 'confirmed', encoding: 'json' }], 20000);
        if (!tx || !tx.meta || tx.meta.err) continue;
        const d = change(tx.meta);
        if (d !== 0n) out.push({ sig, slot: Number(tx.slot || s.slot), t: Number(tx.blockTime || 0) * 1000 || s.t, d });
      }
      return { events: out.sort((a, b) => a.slot - b.slot), complete, via: 'signatures' };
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
