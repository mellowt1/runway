/* Quiet days: the morning alert after a day with no everyday spending, so the daily
 * scan reaches a phone that is closed.
 *
 * A quiet day has no card payment and no cash entered. Bills, debt payments, savings
 * and money in are not movement. The page decides the same way (its classify() and
 * quiet()); keep the two in step. The Worker only ever says a day was quiet, never
 * that it was not.
 *
 * A day is only called quiet once the bank can vouch for it (knownEdge): every euro
 * account has synced since midnight in the Netherlands, no payment is still pending
 * from that day, and the day is as far back as that account's card payments have
 * taken to book (a Saturday's shopping lands on Monday). A sync that failed, or an
 * access that ended, vouches for nothing: no alert goes out.
 *
 * Once a morning (its own cron, no bank sync), for each code with a bank: when the
 * last day the bank vouches for is new and was quiet, the owner's phones get one
 * alert. It says "yesterday" only when that day is yesterday, and names the day
 * otherwise. A quiet Saturday and Sunday get their own words.
 *
 *   POST /api/quiet/:code/run   admin token: what the check finds now, nothing sent
 *                               (?send=1 sends it as the cron would)
 *
 *   quiet:<code>  { sent: 'YYYY-MM-DD', day: 'YYYY-MM-DD' }   the morning it went, the day it was about
 */

import { notify } from './alerts.js';
import { normText, nlParts } from './watch.js';

const TTL = 400 * 24 * 3600;
const LOOK_BACK = 90;
const SAVINGS = /(^| )(spaar[a-z]*|sparen|direct sparen|savings?|vaults?|pockets?|deposito|vermogen[a-z]*)( |$)/;
const CARD_DAY = /(?:^|[ ,])(\d{2})\.(\d{2})\.(\d{2})\/\d{2}[.:]\d{2}/;

const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const gap = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
const payeeKey = (s) => normText(s).slice(0, 3).join(' ');

async function read(env, key) {
  const raw = await env.RUNWAY_KV.get(key);
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch (e) {
    return null;
  }
}

// The day a card payment was made, when the bank's text carries it (the page's cardDay).
function dayOf(t) {
  if (!(t.amt < 0) || t.own) return t.d;
  const m = String(t.desc || '').match(CARD_DAY);
  if (!m) return t.d;
  const d = `20${m[3]}-${m[2]}-${m[1]}`;
  const g = gap(d, t.d);
  return g > 0 && g <= 7 ? d : t.d;
}

function terms(x) {
  const t = x.payee || x.name;
  return (Array.isArray(t) ? t : [t]).map((s) => normText(s).join(' ')).filter((s) => s.length >= 3);
}

// Is this payment everyday spending? The page's classify(), for debits only.
export function isEveryday(t, plan, tags) {
  if (!(t.amt < 0) || t.own) return false;
  const tag = ((tags && tags.pay) || {})[t.id] || {};
  if (tag.hide || tag.ns) return false;
  if (tag.b) return tag.b === 'everyday';
  const rule = ((tags && tags.payee) || {})[payeeKey(t.who || t.desc || '')];
  if (rule && rule.b) return rule.b === 'everyday';
  const words = normText(`${t.who || ''} ${t.desc || ''}`).join(' ');
  if (SAVINGS.test(words)) return false;
  const desc = String(t.desc || '').replace(/\s+/g, '').toUpperCase();
  const bank = plan.bank || {};
  if ((bank.manual || []).some((m) => {
    const ib = String(m.iban || '').replace(/\s+/g, '').toUpperCase();
    return ib.length >= 8 && desc.includes(ib);
  })) return false;
  const hay = ' ' + words + ' ';
  const named = [
    ...(bank.rules || []).map((r) => terms({ payee: r.match })),
    ...(plan.fixed || []).map(terms),
    ...(plan.subs || []).filter((s) => !s.cancelled).map(terms),
    ...(plan.loans || []).map(terms),
  ].some((list) => list.some((w) => hay.includes(' ' + w + ' ')));
  if (named) return false;
  const out = -t.amt;
  const bills = [...(plan.fixed || []), ...(plan.loans || []), ...(plan.subs || []).filter((s) => !s.cancelled)];
  if (bills.some((x) => {
    const a = Number(x.amount) || 0;
    return a >= 10 && (a < 200 ? Math.abs(out - a) < 0.005 : Math.abs(out - a) <= a * 0.02);
  })) return false;
  return out < (bank.big || 500);
}

const dow = (d) => new Date(d + 'T12:00:00Z').getUTCDay();

// How many days after it was made a card payment was booked (0 to 7), or null when
// this is not a card payment whose text carries its day.
function cardLag(t) {
  if (!(t.amt < 0) || t.own) return null;
  const m = String(t.desc || '').match(CARD_DAY);
  if (!m) return null;
  const g = gap(`20${m[3]}-${m[2]}-${m[1]}`, t.d);
  return g >= 0 && g <= 7 ? g : null;
}

/* The first day the bank cannot vouch for yet: every day before it is known, in the
 * Netherlands' dates. null when a euro account has never synced, or there is none.
 * For each account:
 *   - nothing from the day of its last good sync on (`synced` only moves when the
 *     bank answered for that account);
 *   - nothing from a day whose card payments may still be on their way: a day is
 *     held back as many days as that weekday's card payments have taken to book in
 *     the last 90 days (a weekday with none: the longest any took);
 *   - nothing from the day of its earliest pending payment on (for a week at most:
 *     a hold that has not booked by then is not a payment).
 * The page's quietEdge() is the same rule; keep the two in step. */
export function knownEdge(meta, list) {
  let edge = null;
  for (const c of (meta && meta.conns) || []) {
    for (const a of c.accounts || []) {
      if (a.cur && a.cur !== 'EUR') continue;
      if (!a.synced || Number.isNaN(Date.parse(a.synced))) return null;
      const s = nlParts(new Date(a.synced)).date;
      const from = addDays(s, -LOOK_BACK);
      const lag = {};
      let top = 0;
      for (const t of list || []) {
        if (t.k !== a.k || t.d < from) continue;
        const g = cardLag(t);
        if (g === null) continue;
        const w = dow(addDays(t.d, -g));
        if (!(lag[w] >= g)) lag[w] = g;
        if (g > top) top = g;
      }
      let e = s;
      for (let i = 1; i <= 7; i++) {
        const w = dow(addDays(s, -i));
        if (i <= (w in lag ? lag[w] : top)) e = addDays(s, -i);
      }
      if (a.pend && a.pend < e) e = a.pend < addDays(s, -7) ? addDays(s, -7) : a.pend;
      if (!edge || e < edge) edge = e;
    }
  }
  return edge;
}

// Has every euro account synced since midnight?
export function syncedToday(meta, today) {
  let n = 0;
  for (const c of (meta && meta.conns) || []) {
    for (const a of c.accounts || []) {
      if (a.cur && a.cur !== 'EUR') continue;
      if (!a.synced || Number.isNaN(Date.parse(a.synced)) || nlParts(new Date(a.synced)).date < today) return false;
      n++;
    }
  }
  return n > 0;
}

/* The last day the bank vouches for and the run behind it. `today` is the date in the
 * Netherlands, `edge` the first day not known yet (knownEdge), `told` the day the
 * last alert was about. */
export function quietState(plan, tags, list, spends, today, edge = today, told = null) {
  const moved = new Set();
  let first = null;
  for (const t of list || []) {
    const d = dayOf(t);
    if (!first || d < first) first = d;
    if (isEveryday(t, plan, tags)) moved.add(d);
  }
  for (const s of spends || []) if (s && s.dir !== 'in' && s.d) moved.add(s.d);
  if (!first) return null;
  if (plan.asOf && first < plan.asOf) first = plan.asOf;
  const floor = addDays(today, -LOOK_BACK);
  if (first < floor) first = floor;
  if (edge > today) edge = today;
  const day = addDays(edge, -1);
  let run = 0;
  for (let d = day; d >= first && !moved.has(d); d = addDays(d, -1)) run++;
  // A quiet Saturday and Sunday that no alert has been about yet: the Sunday is the
  // day itself, or (when days became known together) a later day of the same run.
  let weekend = false;
  for (let i = 0; i < 7 && i + 2 <= run; i++) {
    const s = addDays(day, -i);
    if (told ? s <= told : i > 0) break;
    if (dow(s) === 0) weekend = true;
  }
  return { quiet: run > 0, run, weekend, day, yesterday: day === addDays(today, -1) };
}

export function quietText(st) {
  const tail = st.run >= 2 ? ` ${st.run} days in a row.` : '';
  const on = () => new Date(st.day + 'T12:00:00Z').toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' });
  const head = st.weekend ? 'No movement all weekend. Crew in hypersleep.'
    : st.yesterday === false ? `No movement detected on ${on()}.` : 'No movement detected yesterday.';
  return head + tail + ' Run the scan.';
}

export async function quietFor(env, code, now = new Date(), send = true) {
  const p = nlParts(now);
  const [plan, meta, tx, tags, sp, doc] = await Promise.all([
    read(env, `plan:${code}`), read(env, `bank:${code}`), read(env, `banktx:${code}`),
    read(env, `tags:${code}`), read(env, `spends:${code}`), read(env, `quiet:${code}`),
  ]);
  const owner = plan && plan.people && plan.people.owner;
  if (!owner || !meta || !tx || !Array.isArray(tx.list)) return { skip: 'no bank' };
  const edge = knownEdge(meta, tx.list);
  if (!edge || !syncedToday(meta, p.date)) return { skip: 'not synced today' };
  // The day the last alert was about (before `day` was kept: the day before it went).
  const told = (doc && (doc.day || (doc.sent && addDays(doc.sent, -1)))) || null;
  const st = quietState(plan, tags, tx.list, sp && sp.list, p.date, edge, told);
  if (!st) return { skip: 'no payments' };
  const out = { ...st, already: !!(doc && doc.sent === p.date) || !!(told && st.day <= told) };
  if (!send || !st.quiet || out.already || p.hour < 7 || p.hour >= 22) return out;
  const r = await notify(env, code, { title: 'MOTHER', body: quietText(st), url: './#today' }, owner, null);
  await env.RUNWAY_KV.put(`quiet:${code}`, JSON.stringify({ sent: p.date, day: st.day }), { expirationTtl: TTL });
  return { ...out, sent: r.sent, phones: r.phones };
}

export async function quietPing(env, now = new Date()) {
  let cursor;
  do {
    const page = await env.RUNWAY_KV.list({ prefix: 'bank:', cursor });
    for (const k of page.keys) {
      const code = k.name.slice(5);
      try {
        const r = await quietFor(env, code, now, true);
        if (r && r.sent !== undefined) console.log('quiet', code, JSON.stringify({ run: r.run, sent: r.sent }));
      } catch (e) {
        console.log('quiet failed', code, e && e.message);
      }
    }
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor);
}

export async function handleQuietRun(request, env, code, url, json) {
  if (request.method !== 'POST') return json({ error: 'method' }, 405);
  const token = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  if (!env.ADMIN_TOKEN || token !== env.ADMIN_TOKEN) return json({ error: 'admin token required' }, 401);
  return json(await quietFor(env, code, new Date(), url.searchParams.get('send') === '1'));
}
