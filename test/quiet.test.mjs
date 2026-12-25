// The quiet-day alert: when the Worker may say a day had no movement.
// Run with `npm test`. Nothing here reaches the bank, the push service or the live KV.
process.env.TZ = 'Europe/Amsterdam';

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { knownEdge, syncedToday, quietState, quietText, quietFor } from '../worker/src/quiet.js';
import { pendingDay } from '../worker/src/bank.js';
import { fakeKV, pushEnv, fakeFetch } from './fake.mjs';

const CODE = 'testcode';
const K = 'aaaaaaaaaa', K2 = 'bbbbbbbbbb';
const plan = { people: { owner: 'Sam', other: 'Alex' }, asOf: '2026-09-01', flex: [], fixed: [], subs: [], loans: [], bank: {} };

// A card payment made on one day and booked on another, as ABN AMRO writes them.
let n = 0;
function card(made, booked = made, k = K) {
  const [y, m, d] = made.split('-');
  return { id: 'id' + (++n), k, d: booked, amt: -12.5, who: 'Albert Heijn',
    desc: `BEA, Betaalpas Albert Heijn 1234,PAS123 NR:AB12, ${d}.${m}.${y.slice(2)}/14.02 AMSTERDAM` };
}
const acct = (k, synced, more) => Object.assign({ uid: 'uid-' + k, k, name: 'Account', cur: 'EUR', synced }, more);
const meta = (accounts, synced) => ({ conns: [{ id: 'c1', bank: 'ABN AMRO Bank', status: 'ok', accounts }], synced, rev: 1 });

// Wednesday 25 November 2026, 07:30 in the Netherlands: the morning check, a
// quarter of an hour after the 07:15 sync.
const SYNC = '2026-11-25T06:15:00.000Z';
const NOW = new Date('2026-11-25T06:30:00.000Z');
// A bank that books a weekday's card payment the same day.
const sameDay = () => [card('2026-11-16'), card('2026-11-17'), card('2026-11-18'), card('2026-11-19'), card('2026-11-20'), card('2026-11-23')];
// A bank that books Saturday's and Sunday's card payments on Monday.
const weekendLate = () => [
  card('2026-11-07', '2026-11-09'), card('2026-11-08', '2026-11-09'), card('2026-11-09'), card('2026-11-10'),
  card('2026-11-11'), card('2026-11-12'), card('2026-11-13'), card('2026-11-14', '2026-11-16'), card('2026-11-20'),
];

async function setup(m, list, extra = {}) {
  const kv = fakeKV({ [`plan:${CODE}`]: plan, [`bank:${CODE}`]: m, [`banktx:${CODE}`]: { list, rev: 1 }, ...extra });
  return { kv, env: await pushEnv(kv, CODE, 'Sam') };
}

test('pendingDay: a pending or held payment gives its day, nothing else does', () => {
  assert.equal(pendingDay({ status: 'PDNG', credit_debit_indicator: 'DBIT', transaction_date: '2026-11-24' }, 'x'), '2026-11-24');
  assert.equal(pendingDay({ status: 'HOLD', value_date: '2026-11-23T00:00:00Z' }, 'x'), '2026-11-23');
  assert.equal(pendingDay({ status: 'PDNG', credit_debit_indicator: 'DBIT' }, '2026-11-24'), '2026-11-24', 'no date: the fallback');
  assert.equal(pendingDay({ status: 'PDNG', credit_debit_indicator: 'CRDT', value_date: '2026-11-24' }, 'x'), null, 'money in');
  assert.equal(pendingDay({ status: 'BOOK', booking_date: '2026-11-24' }, 'x'), null);
  assert.equal(pendingDay({ booking_date: '2026-11-24' }, 'x'), null);
  for (const s of ['CNCL', 'RJCT', 'SCHD', 'OTHR']) assert.equal(pendingDay({ status: s, value_date: '2026-11-24' }, 'x'), null, s);
});

test('knownEdge: a good sync this morning vouches for every day before today', () => {
  assert.equal(knownEdge(meta([acct(K, SYNC)], SYNC), sameDay()), '2026-11-25');
  // 00:30 in the Netherlands is already the next day.
  assert.equal(knownEdge(meta([acct(K, '2026-11-24T23:30:00.000Z')], SYNC), sameDay()), '2026-11-25');
});

test('knownEdge: every bank call failed, so the accounts kept their old sync time', () => {
  // meta.synced moves on every pass, worked or not; the accounts' own time does not.
  const m = meta([acct(K, '2026-11-22T06:15:00.000Z')], SYNC);
  assert.equal(knownEdge(m, sameDay()), '2026-11-22');
  assert.equal(syncedToday(m, '2026-11-25'), false);
});

test('knownEdge: one account behind holds the others back; one never synced means nothing is known', () => {
  assert.equal(knownEdge(meta([acct(K, SYNC), acct(K2, '2026-11-24T20:15:00.000Z')], SYNC), sameDay()), '2026-11-24');
  assert.equal(syncedToday(meta([acct(K, SYNC), acct(K2, '2026-11-24T20:15:00.000Z')], SYNC), '2026-11-25'), false);
  assert.equal(knownEdge(meta([acct(K, SYNC), acct(K2, undefined)], SYNC), sameDay()), null);
  assert.equal(syncedToday(meta([acct(K, SYNC), acct(K2, undefined)], SYNC), '2026-11-25'), false);
  assert.equal(knownEdge(meta([], SYNC), sameDay()), null);
  assert.equal(syncedToday(meta([], SYNC), '2026-11-25'), false);
  // An account in another currency is never synced and is not waited for.
  const usd = Object.assign(acct(K2, undefined), { cur: 'USD' });
  assert.equal(knownEdge(meta([acct(K, SYNC), usd], SYNC), sameDay()), '2026-11-25');
  assert.equal(syncedToday(meta([acct(K, SYNC), usd], SYNC), '2026-11-25'), true);
});

test('knownEdge: a payment still pending from yesterday means yesterday is not known', () => {
  assert.equal(knownEdge(meta([acct(K, SYNC, { pend: '2026-11-24' })], SYNC), sameDay()), '2026-11-24');
  // A hold older than a week no longer holds anything back beyond that week.
  assert.equal(knownEdge(meta([acct(K, SYNC, { pend: '2026-10-01' })], SYNC), sameDay()), '2026-11-18');
  // A pending payment from today changes nothing about yesterday.
  assert.equal(knownEdge(meta([acct(K, SYNC, { pend: '2026-11-25' })], SYNC), sameDay()), '2026-11-25');
});

test('knownEdge: a bank that books the weekend on Monday is not asked about Saturday on Sunday', () => {
  const list = weekendLate();
  const on = (iso) => knownEdge(meta([acct(K, iso)], iso), list);
  assert.equal(on('2026-11-21T06:15:00.000Z'), '2026-11-21', 'Saturday morning: Friday is known');
  assert.equal(on('2026-11-22T06:15:00.000Z'), '2026-11-21', 'Sunday morning: Saturday is not');
  assert.equal(on('2026-11-23T06:15:00.000Z'), '2026-11-21', 'Monday morning: still not');
  assert.equal(on('2026-11-24T06:15:00.000Z'), '2026-11-24', 'Tuesday morning: Saturday, Sunday and Monday are');
  // Another account's slow weekdays are its own.
  assert.equal(knownEdge(meta([acct(K2, '2026-11-22T06:15:00.000Z')], SYNC), list), '2026-11-22');
});

test('knownEdge: a weekday with no card payment yet waits as long as the slowest one seen', () => {
  // Only a Saturday booked two days late is known; Tuesday has never been seen.
  const list = [card('2026-11-14', '2026-11-16')];
  assert.equal(knownEdge(meta([acct(K, SYNC)], SYNC), list), '2026-11-23');
});

test('quietState and quietText: yesterday, a named day, the weekend', () => {
  const list = sameDay();
  let st = quietState(plan, {}, list, [], '2026-11-25', '2026-11-25', null);
  assert.deepEqual(st, { quiet: true, run: 1, weekend: false, day: '2026-11-24', yesterday: true });
  assert.equal(quietText(st), 'No movement detected yesterday. Run the scan.');

  // The bank only vouches up to Sunday: the alert is about Sunday and says so.
  st = quietState(plan, {}, list, [], '2026-11-25', '2026-11-23', '2026-11-20');
  assert.deepEqual(st, { quiet: true, run: 2, weekend: true, day: '2026-11-22', yesterday: false });
  assert.equal(quietText(st), 'No movement all weekend. Crew in hypersleep. 2 days in a row. Run the scan.');

  st = quietState(plan, {}, [card('2026-11-20'), card('2026-11-22')], [], '2026-11-25', '2026-11-24', null);
  assert.equal(st.day, '2026-11-23');
  assert.equal(quietText(st), 'No movement detected on Monday. Run the scan.');

  // Monday morning as before: a quiet Saturday and Sunday.
  st = quietState(plan, {}, list, [], '2026-11-23', '2026-11-23', '2026-11-21');
  assert.equal(st.weekend, true);
  assert.equal(quietText(st), 'No movement all weekend. Crew in hypersleep. 2 days in a row. Run the scan.');
  // With no day given it is yesterday, as the first version had it.
  assert.deepEqual(quietState(plan, {}, list, [], '2026-11-23'), { quiet: true, run: 2, weekend: true, day: '2026-11-22', yesterday: true });

  // Days that became known together: the weekend inside the run still gets its words, once.
  st = quietState(plan, {}, [card('2026-11-20')], [], '2026-11-24', '2026-11-24', '2026-11-20');
  assert.deepEqual(st, { quiet: true, run: 3, weekend: true, day: '2026-11-23', yesterday: true });
  st = quietState(plan, {}, [card('2026-11-20')], [], '2026-11-25', '2026-11-25', '2026-11-23');
  assert.equal(st.weekend, false);
  assert.equal(quietText(st), 'No movement detected yesterday. 4 days in a row. Run the scan.');

  // A day with a card payment or cash is never quiet.
  assert.equal(quietState(plan, {}, [card('2026-11-24')], [], '2026-11-25', '2026-11-25').quiet, false);
  assert.equal(quietState(plan, {}, list, [{ d: '2026-11-24', amt: 5 }], '2026-11-25', '2026-11-25').quiet, false);
});

test('morning check: a quiet yesterday the bank vouches for is announced, once', async () => {
  const { kv, env } = await setup(meta([acct(K, SYNC)], SYNC), sameDay());
  const net = fakeFetch();
  try {
    const r = await quietFor(env, CODE, NOW, true);
    assert.equal(r.sent, 1);
    assert.equal(net.pushes, 1);
    assert.equal(quietText(r), 'No movement detected yesterday. Run the scan.');
    assert.deepEqual(kv.doc(`quiet:${CODE}`), { sent: '2026-11-25', day: '2026-11-24' });
    const again = await quietFor(env, CODE, new Date('2026-11-25T09:00:00.000Z'), true);
    assert.equal(again.already, true);
    assert.equal(net.pushes, 1);
  } finally { net.restore(); }
});

test('morning check: every bank call failed (access ended) - nothing is claimed', async () => {
  // Last good sync on Sunday; the failed passes since still moved meta.synced.
  const m = meta([acct(K, '2026-11-22T06:15:00.000Z')], SYNC);
  m.conns[0].status = 'expired';
  const { kv, env } = await setup(m, sameDay());
  const net = fakeFetch();
  try {
    assert.deepEqual(await quietFor(env, CODE, NOW, true), { skip: 'not synced today' });
    assert.equal(net.pushes, 0);
    assert.equal(kv.doc(`quiet:${CODE}`), null);
  } finally { net.restore(); }
});

test('morning check: a stale sync (last night, not this morning) - nothing is claimed', async () => {
  const { env } = await setup(meta([acct(K, '2026-11-24T20:15:00.000Z')], '2026-11-24T20:15:00.000Z'), sameDay());
  const net = fakeFetch();
  try {
    assert.deepEqual(await quietFor(env, CODE, NOW, true), { skip: 'not synced today' });
    assert.equal(net.pushes, 0);
  } finally { net.restore(); }
});

test('morning check: a payment pending from yesterday - yesterday is not called quiet', async () => {
  const { kv, env } = await setup(meta([acct(K, SYNC, { pend: '2026-11-24' })], SYNC), sameDay());
  const net = fakeFetch();
  try {
    // Monday had a payment, and Tuesday is not known: nothing to say.
    let r = await quietFor(env, CODE, NOW, true);
    assert.equal(r.day, '2026-11-23');
    assert.equal(r.quiet, false);
    assert.equal(net.pushes, 0);
    // Had Monday been quiet, the alert would be about Monday, by name.
    await kv.put(`banktx:${CODE}`, JSON.stringify({ list: [card('2026-11-20')], rev: 2 }));
    r = await quietFor(env, CODE, NOW, true);
    assert.equal(quietText(r), 'No movement detected on Monday. 3 days in a row. Run the scan.');
    assert.equal(net.pushes, 1);
  } finally { net.restore(); }
});

test('morning check: Saturday shopping that books on Monday is never a quiet Saturday', async () => {
  const history = weekendLate();
  const m = (iso) => meta([acct(K, iso)], iso);
  const { kv, env } = await setup(m('2026-11-21T06:15:00.000Z'), history);
  const net = fakeFetch();
  const morning = async (day, list) => {
    await kv.put(`bank:${CODE}`, JSON.stringify(m(`${day}T06:15:00.000Z`)));
    if (list) await kv.put(`banktx:${CODE}`, JSON.stringify({ list, rev: 2 }));
    return quietFor(env, CODE, new Date(`${day}T06:30:00.000Z`), true);
  };
  try {
    // Saturday morning: Friday had a payment. Nothing.
    assert.equal((await morning('2026-11-21')).quiet, false);
    // Sunday morning: Saturday's shopping is not booked yet, so the bank shows nothing for it.
    let r = await morning('2026-11-22');
    assert.equal(r.day, '2026-11-20', 'still about Friday, not Saturday');
    assert.equal(net.pushes, 0);
    assert.equal((await morning('2026-11-23')).day, '2026-11-20');
    assert.equal(net.pushes, 0);
    // Tuesday morning: it booked on Monday. Saturday had movement; Sunday and Monday were quiet.
    r = await morning('2026-11-24', [...history, card('2026-11-21', '2026-11-23')]);
    assert.equal(r.day, '2026-11-23');
    assert.equal(r.run, 2);
    assert.equal(quietText(r), 'No movement detected yesterday. 2 days in a row. Run the scan.');
    assert.equal(net.pushes, 1);
  } finally { net.restore(); }
});

test('morning check: no second alert about a day already told, and none at night', async () => {
  // Monday's alert was about Friday, and on Wednesday Friday is still the last known day.
  const { kv, env } = await setup(meta([acct(K, SYNC, { pend: '2026-11-21' })], SYNC), [card('2026-11-19')],
    { [`quiet:${CODE}`]: { sent: '2026-11-23', day: '2026-11-20' } });
  const net = fakeFetch();
  try {
    const r = await quietFor(env, CODE, NOW, true);
    assert.equal(r.day, '2026-11-20');
    assert.equal(r.already, true);
    assert.equal(net.pushes, 0);
    // A doc from before `day` was kept: sent on the 24th means it was about the 23rd.
    await kv.put(`bank:${CODE}`, JSON.stringify(meta([acct(K, SYNC)], SYNC)));
    await kv.put(`quiet:${CODE}`, JSON.stringify({ sent: '2026-11-24' }));
    const night = await quietFor(env, CODE, new Date('2026-11-25T21:30:00.000Z'), true);
    assert.equal(night.sent, undefined);
    assert.equal(net.pushes, 0);
    assert.equal((await quietFor(env, CODE, NOW, true)).sent, 1, 'the 24th is new');
    assert.equal(net.pushes, 1);
  } finally { net.restore(); }
});

// The page works out the same day with its own copy of the rule (web/src/engine.js, quietEdge).
// It is lifted out of the page here and held against the Worker's, case by case.
test('the page and the Worker agree on the first day the bank cannot vouch for', () => {
  const html = fs.readFileSync(new URL('../web/src/engine.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const line = (re) => { const m = html.match(re); assert.ok(m, String(re)); return m[0]; };
  const src = [
    line(/^function pad2\(.*$/m), line(/^function ymd\(.*$/m), line(/^function ymdParts\(.*$/m), line(/^function addDays\(.*$/m),
    line(/^function daysFrom\([\s\S]*?^}/m), line(/^function qDow\(.*$/m), line(/^var CARD_DAY = .*$/m), line(/^function quietEdge\([\s\S]*?^}/m),
  ].join('\n');
  const quietEdge = new Function(src + '\nreturn quietEdge;')();
  // What the phone gets: `ok` for the account's last good sync (bank.js publicMeta).
  const pub = (m, list) => ({
    conns: m.conns.map((c) => ({ ...c, accounts: c.accounts.map((a) => ({ k: a.k, cur: a.cur, ok: a.synced || null, pend: a.pend || null })) })),
    synced: m.synced, tx: { list },
  });
  const usd = Object.assign(acct(K2, undefined), { cur: 'USD' });
  const cases = [
    [meta([acct(K, SYNC)], SYNC), sameDay()],
    [meta([acct(K, '2026-11-24T23:30:00.000Z')], SYNC), sameDay()],
    [meta([acct(K, '2026-11-22T06:15:00.000Z')], SYNC), sameDay()],
    [meta([acct(K, SYNC), acct(K2, '2026-11-24T20:15:00.000Z')], SYNC), sameDay()],
    [meta([acct(K, SYNC), acct(K2, undefined)], SYNC), sameDay()],
    [meta([], SYNC), sameDay()],
    [meta([acct(K, SYNC), usd], SYNC), sameDay()],
    [meta([acct(K, SYNC, { pend: '2026-11-24' })], SYNC), sameDay()],
    [meta([acct(K, SYNC, { pend: '2026-10-01' })], SYNC), sameDay()],
    [meta([acct(K, SYNC)], SYNC), [card('2026-11-14', '2026-11-16')]],
    ...['21', '22', '23', '24'].map((d) => [meta([acct(K, `2026-11-${d}T06:15:00.000Z`)], SYNC), weekendLate()]),
    [meta([acct(K, SYNC), acct(K2, SYNC)], SYNC), [...weekendLate(), card('2026-11-17', '2026-11-18', K2)]],
  ];
  for (const [m, list] of cases) assert.equal(quietEdge(pub(m, list)), knownEdge(m, list), JSON.stringify(m.conns[0].accounts));
  // A copy of the bank saved before the Worker sent `ok` falls back to the bank's own time.
  assert.equal(quietEdge({ conns: [{ accounts: [{ k: K, cur: 'EUR' }] }], synced: SYNC, tx: { list: sameDay() } }), '2026-11-25');
});

// The page's own counters (run, month, crew rank total, hypersleep weekends) and its
// daily scan all read quiet(), which stops at quietEdge. Lifted out of the page with
// the plan, the bank and the clock stubbed; every payment counts as everyday.
function page(html) {
  const line = (re) => { const m = html.match(re); assert.ok(m, String(re)); return m[0]; };
  const fn = (name) => line(new RegExp('^function ' + name + '[(][^]*?^}', 'm'));
  const one = (name) => line(new RegExp('^function ' + name + '[(].*$', 'm'));
  const src = [
    'var PLAN, BANK, TODAY, CODE = "t", kept = {};',
    'var store = { get: function(k){ return kept[k]; }, set: function(k, v){ kept[k] = v; } };',
    one('pad2'), one('ymd'), one('ymdParts'), one('addDays'), fn('daysFrom'), fn('monthIndexOf'), fn('monthBounds'),
    one('cents'), one('isIn'), one('hasBank'), line(/^var CARD_DAY = .*$/m), fn('cardDay'), fn('txList'), one('qDow'),
    one('quietSeenName'), fn('quietEdge'), fn('quiet'), fn('quietReport'),
    'function todayStr(){ return TODAY; }',
    'function allSpends(){ return []; }',
    'function classified(){ return txList().map(function(t){ return { t: t, counts: true, b: "everyday", out: -t.amt }; }); }',
    'return { at: function(bank, today){ BANK = bank; TODAY = today; PLAN = { asOf: "2026-09-01", flex: [] }; },',
    '  quiet: quiet, report: quietReport, seen: function(v){ if (v !== undefined) kept[quietSeenName()] = v; return kept[quietSeenName()]; } };',
  ].join('\n');
  return new Function(src)();
}

test('the page: days the bank cannot vouch for are not counted, and the scan is offered once per new day', () => {
  const P = page(fs.readFileSync(new URL('../web/src/engine.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n'));
  const bank = (ok, list, more) => ({ conns: [{ bank: 'ABN AMRO Bank', accounts: [Object.assign({ k: K, cur: 'EUR', ok, pend: null }, more)] }], synced: SYNC, tx: { list } });
  const quietDays = (Q) => Q.days.filter((x) => x.ok && x.q).map((x) => x.d);

  // Every bank call has failed since Sunday; the bank's own time still says this morning.
  P.at(bank('2026-11-22T06:15:00.000Z', sameDay()), '2026-11-25');
  let Q = P.quiet();
  assert.equal(Q.last.d, '2026-11-21');
  assert.deepEqual(['2026-11-22', '2026-11-23', '2026-11-24'].map((d) => Q.at[d].ok), [false, false, false]);
  assert.equal(Q.total, quietDays(Q).length);
  assert.ok(!quietDays(Q).some((d) => d > '2026-11-21'), 'nothing after the last good sync counts toward the rank');

  // A good sync this morning, same-day bookings: yesterday is offered, once.
  P.at(bank(SYNC, sameDay()), '2026-11-25');
  P.seen('2026-11-24');                       // yesterday's visit
  let R = P.report(false);
  assert.deepEqual([R.n, R.day, R.weekend], [1, '2026-11-24', false]);
  P.seen('2026-11-25');                       // what the scan stores: the day after the last one told
  assert.equal(P.report(false), null);

  // A payment pending from yesterday: yesterday waits, on the counters and in the scan.
  P.at(bank(SYNC, sameDay(), { pend: '2026-11-24' }), '2026-11-25');
  P.seen('2026-11-24');
  assert.equal(P.quiet().at['2026-11-24'].ok, false);
  assert.equal(P.report(false), null);

  // The weekend books on Monday. Sunday morning: Saturday waits, nothing is offered.
  const sun = bank('2026-11-22T06:15:00.000Z', weekendLate());
  P.at(sun, '2026-11-22');
  P.seen('2026-11-21');                       // Saturday's visit, told about Friday
  Q = P.quiet();
  assert.equal(Q.at['2026-11-21'].ok, false);
  assert.equal(Q.last.d, '2026-11-20');
  assert.equal(P.report(false), null);
  // Tuesday morning, Saturday's shopping booked: Sunday and Monday were quiet, Saturday was not.
  P.at(bank('2026-11-24T06:15:00.000Z', [...weekendLate(), card('2026-11-21', '2026-11-23')]), '2026-11-24');
  Q = P.quiet();
  assert.deepEqual(['2026-11-21', '2026-11-22', '2026-11-23'].map((d) => [Q.at[d].ok, Q.at[d].q]), [[true, false], [true, true], [true, true]]);
  assert.equal(Q.run, 2);
  R = P.report(false);
  assert.deepEqual([R.n, R.day, R.weekend], [2, '2026-11-23', false]);
  // Had Saturday been quiet too, it is a hypersleep weekend, counted once.
  P.at(bank('2026-11-24T06:15:00.000Z', weekendLate()), '2026-11-24');
  Q = P.quiet();
  R = P.report(false);
  assert.deepEqual([R.n, R.day, R.weekend], [3, '2026-11-23', true]);
  assert.equal(Q.weekends, 1);
  P.seen('2026-11-24');
  assert.equal(P.report(false), null);
});

// The sync itself, against a made-up bank: what it keeps about pending payments, and
// what a failed pass leaves behind.
test('sync: a pending payment is not booked but its day is remembered; a failed pass moves no account', async () => {
  const { syncCode } = await import('../worker/src/bank.js');
  const { bankEnv } = await import('./fake.mjs');
  const old = '2026-11-22T06:15:00.000Z';
  const kv = fakeKV({ [`plan:${CODE}`]: plan, [`bank:${CODE}`]: meta([acct(K, old)], old), [`banktx:${CODE}`]: { list: [], rev: 0 } });
  const env = bankEnv({ RUNWAY_KV: kv });
  const tx = (status, date, amount, extra) => Object.assign({ status, transaction_amount: { amount, currency: 'EUR' },
    credit_debit_indicator: 'DBIT', creditor: { name: 'Albert Heijn' }, remittance_information: ['groceries'] }, date, extra);
  let up = true;
  const net = fakeFetch((path) => {
    if (!up) return [500, { message: 'down' }];
    if (path.endsWith('/balances')) return [200, { balances: [{ balance_type: 'CLAV', balance_amount: { amount: '100.00', currency: 'EUR' } }] }];
    return [200, { transactions: [
      tx('BOOK', { booking_date: '2026-11-20' }, '12.50', { entry_reference: 'r1' }),
      tx('PDNG', { transaction_date: '2026-11-24' }, '8.00'),
      tx('PDNG', { value_date: '2026-11-23' }, '30.00', { credit_debit_indicator: 'CRDT' }),
    ] }];
  });
  try {
    const before = Date.now();
    assert.equal((await syncCode(env, CODE)).ok, true);
    let a = kv.doc(`bank:${CODE}`).conns[0].accounts[0];
    assert.equal(a.pend, '2026-11-24');
    assert.ok(Date.parse(a.synced) >= before);
    assert.deepEqual(kv.doc(`banktx:${CODE}`).list.map((t) => [t.d, t.amt]), [['2026-11-20', -12.5]]);

    // The bank stops answering: the pass still stamps the bank, never the account.
    const good = a.synced;
    up = false;
    await new Promise((r) => setTimeout(r, 5));
    const r = await syncCode(env, CODE);
    assert.equal(r.ok, false);
    const m = kv.doc(`bank:${CODE}`);
    assert.equal(m.conns[0].status, 'error');
    assert.equal(m.conns[0].accounts[0].synced, good);
    assert.ok(m.synced > good, 'meta.synced moved on a pass where every call failed');

    // Back again, nothing pending this time: the remembered day goes.
    up = true;
    net.restore();
    const net2 = fakeFetch((path) => (path.endsWith('/balances') ? [200, { balances: [] }] : [200, { transactions: [] }]));
    try {
      await syncCode(env, CODE);
      a = kv.doc(`bank:${CODE}`).conns[0].accounts[0];
      assert.equal('pend' in a, false);
    } finally { net2.restore(); }
  } finally { net.restore(); }
});
