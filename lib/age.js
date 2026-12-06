'use strict';
// Hold time, from the chain. Each wallet's buys, sells and transfers of the coin are read from
// Solana (like a trading terminal's "hold time") and folded into the weight the draws count:
// token-draws, every token adding 1 for each draw interval it has been held. Tokens bought start at
// 0; a sell takes its share of the age with it and, under sell=part, cuts the age of what is kept
// by the share sold (half and reset halve or lose it); the weight stops growing where the bonus
// tops out. Each record notes the sell rule it was read under, and the panel's last reset (hold time
// counts from there); a record from another rule or before a reset is read again from the start.
// So holding raises the
// odds slowly, and selling lowers them, whenever it happened, even before the CA was set here.
//
// One record per wallet, in Redis (a hash per coin). The scheduler reads, each minute, the wallets
// that have no record yet and those whose balance moved, so a seal never has to read much. A wallet
// without a record yet counts its hold time from the last sealed list, as before.

const Pick = require('../pick');
const { keys } = require('./store');
const { pool } = require('./http');

const NO_GTFA = 'cl:gtfa';   // set when this Helius plan can't use getTransactionsForAddress

function grow(st, T, rule, everyMs, since = 0) {   // held as it is from st.t to T; nothing counts before `since`
  const from = Math.max(st.t, since);
  if (T > from && st.a > 0n) {
    st.w += (st.a * BigInt(Math.floor(T - from))) / BigInt(everyMs);
    const cap = Pick.weightCap(st.a, rule);
    if (st.w > cap) st.w = cap;
  }
  if (T > st.t) st.t = T;
  return st;
}
function change(st, a, rule) {   // the balance becomes a
  if (a < 0n) a = 0n;
  if (a < st.a) {
    if (a === 0n) st.w = 0n;
    else {
      let age = st.a > 0n ? (st.w * a) / st.a : 0n;
      if (rule.sell === 'part') age = (age * a) / st.a;
      else if (rule.sell === 'half') age /= 2n;
      else if (rule.sell === 'reset') age = 0n;
      st.w = age;
    }
  }
  st.a = a;
  const cap = Pick.weightCap(st.a, rule);
  if (st.w > cap) st.w = cap;
  return st;
}

// A wallet's record after reading more of its history. rec: the record so far (null: none yet),
// hist: { events, complete } from sol.history, current: what it holds now (raw).
function fold(rec, hist, current, now, rule, everyMs, since = 0) {
  const ev = (hist && hist.events) || [];
  let st;
  if (rec) st = { t: rec.t, a: BigInt(rec.a), w: BigInt(rec.w) };
  else {
    // What it held before the first change seen: nothing, if the whole history was read. If there
    // was more than was read, what it held then counts from that first change, with no age.
    const before = BigInt(current) - ev.reduce((s, e) => s + e.d, 0n);
    st = { t: ev.length ? ev[0].t : now, a: before > 0n ? before : 0n, w: 0n };
  }
  for (const e of ev) { grow(st, e.t, rule, everyMs, since); change(st, st.a + e.d, rule); }
  const last = ev.length ? ev[ev.length - 1] : null;
  return {
    t: st.t, a: String(st.a), w: String(st.w), r: rule.sell || 'none', z: since || 0,
    s: last ? last.slot : rec ? rec.s : 0, ss: last ? ev.filter((e) => e.slot === last.slot).map((e) => e.sig) : rec ? rec.ss || [] : [],
    n: (rec ? rec.n || 0 : 0) + ev.length, p: rec ? rec.p || 0 : hist && hist.complete === false ? 1 : 0, at: now,
  };
}

// A wallet's weight at time `at`, holding `amount` then. null without a record. A change in its
// balance the chain hasn't shown yet counts as happening at `at`.
function project(rec, amount, at, rule, everyMs, since = 0) {
  if (!rec) return null;
  const st = grow({ t: rec.t, a: BigInt(rec.a), w: BigInt(rec.w) }, at, rule, everyMs, since), a = BigInt(amount);
  if (a !== st.a) change(st, a, rule);
  return st.w;
}

// Every record for the coin: owner -> record.
async function load(deps) {
  const { cmd, cfg } = deps;
  if (!cmd || !cfg.mint) return null;
  const raw = await cmd('HGETALL', keys(cfg.mint).age);
  // records made before they noted their rule were all read under sell=half
  const sell = require('./draws').holdRule(cfg).sell;
  // and a record from before the last reset counted hold time from before it
  const since = cfg.startAt || 0;
  const m = new Map(), put = (k, v) => { try { const r = JSON.parse(v); if ((r.r || 'half') === sell && (r.z || 0) === since) m.set(k, r); } catch (_) { /* skip a bad one */ } };
  if (Array.isArray(raw)) for (let i = 0; i + 1 < raw.length; i += 2) put(raw[i], raw[i + 1]);
  else if (raw && typeof raw === 'object') for (const k of Object.keys(raw)) put(k, raw[k]);
  return m;
}

// At most `rps` calls to Helius a second, shared by everyone reading.
function pacer(rps) {
  let next = 0;
  return async () => {
    const now = Date.now(), wait = Math.max(0, next - now);
    next = Math.max(now, next) + 1000 / rps;
    if (wait) await new Promise((r) => setTimeout(r, wait));
  };
}

// Read what changed, for up to budgetMs. -> { wallets, have, read, waiting } (null if it didn't run)
async function refresh(deps, now = Date.now(), budgetMs = 25000) {
  const { cfg, sol, store, cmd } = deps;
  if (!cfg.mint || !sol || !sol.history || !store || !cmd) return null;
  const { eligible, holdRule } = require('./draws');
  if (!(await store.lock('age', budgetMs + 15000).catch(() => false))) return null;
  const deadline = Date.now() + budgetMs, rule = holdRule(cfg), everyMs = cfg.drawEveryMin * 60000, key = keys(cfg.mint).age;
  try {
    const snap = await sol.holders(cfg.mint);
    const list = eligible(cfg, snap.holders).list, recs = (await load(deps)) || new Map();
    // first the wallets with no record (biggest first), then those whose balance moved since read
    const fresh = list.filter((h) => !recs.has(h.owner)).sort((a, b) => (BigInt(b.amount) > BigInt(a.amount) ? 1 : -1));
    const moved = list.filter((h) => { const r = recs.get(h.owner); return r && BigInt(r.a) !== BigInt(h.amount) && Date.now() - (r.at || 0) > 45000; });
    let gtfa = (await cmd('GET', NO_GTFA).catch(() => null)) !== 'no', read = 0;
    const pace = pacer(Math.max(1, Number(process.env.HISTORY_RPS) || 5)), noGtfa = () => { gtfa = false; cmd('SET', NO_GTFA, 'no', 'EX', '21600').catch(() => {}); };
    await pool(fresh.concat(moved), 3, async (h) => {
      if (Date.now() > deadline - 1500) return;
      const rec = recs.get(h.owner) || null;
      const hist = await sol.history(h.owner, cfg.mint, h.accounts || [], { after: rec ? { slot: rec.s, ss: rec.ss } : null, cap: 60, pace, deadline, gtfa, onNoGtfa: noGtfa });
      const next = fold(rec, hist, h.amount, Date.now(), rule, everyMs, cfg.startAt);
      await cmd('HSET', key, h.owner, JSON.stringify(next));
      if (!rec) recs.set(h.owner, next);
      read++;
    });
    const have = list.filter((h) => recs.has(h.owner)).length;
    return { wallets: list.length, have, read, waiting: list.length - have };
  } finally { await store.unlock('age').catch(() => {}); }
}

module.exports = { fold, project, load, refresh, grow, change };
