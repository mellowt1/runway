// Requests with a limit, and what happens to a write nobody answered.
// Run with `npm test`. The page's functions are lifted out of index.html; the Worker
// runs over a stand-in KV. Nothing here leaves this machine.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import worker from '../worker/src/worker.js';
import { applyTagChange, payeeKey as workerPayeeKey } from '../worker/src/bank.js';
import { fakeKV, pushEnv, fakeFetch } from './fake.mjs';

const HTML = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const line = (re) => { const m = HTML.match(re); assert.ok(m, String(re)); return m[0]; };
const fn = (name) => line(new RegExp('^function ' + name + '[(][^]*?^}', 'm'));
const one = (name) => line(new RegExp('^function ' + name + '[(].*$', 'm'));

// apiFetch with a stand-in fetch.
function limits(fetchImpl) {
  const src = ['var API = "https://worker.test";', line(/^var T_READ = .*$/m), fn('apiFetch'), fn('syncLimit'),
    'return { apiFetch: apiFetch, syncLimit: syncLimit, T_READ: T_READ, T_WRITE: T_WRITE, T_BANK: T_BANK };'].join('\n');
  return new Function('fetch', 'AbortController', 'setTimeout', 'clearTimeout', src)(fetchImpl, AbortController, setTimeout, clearTimeout);
}
// A fetch that gives up only when it is told to, like the real one.
const aborts = (signal, no) => signal.addEventListener('abort', () => no(Object.assign(new Error('aborted'), { name: 'AbortError' })));

test('the limits: 15 s to read, 30 s to write, 40 s where the Worker asks the bank once', () => {
  const L = limits(() => {});
  assert.deepEqual([L.T_READ, L.T_WRITE, L.T_BANK], [15000, 30000, 40000]);
});

test('the sync limit follows the Worker: two bank calls an account at 25 s each, and 15 s', () => {
  const L = limits(() => {});
  const eb = fs.readFileSync(new URL('../worker/src/eb.js', import.meta.url), 'utf8');
  assert.match(eb, /signal: AbortSignal\.timeout\(25000\)/, 'eb.js still gives the bank 25 s a call');
  const bank = (n) => ({ conns: [{ accounts: Array.from({ length: n }, (_, i) => ({ k: String(i) })) }] });
  assert.equal(L.syncLimit(bank(1)), 65000);
  assert.equal(L.syncLimit(bank(2)), 115000);
  assert.equal(L.syncLimit({ conns: [bank(2).conns[0], bank(1).conns[0]] }), 165000);
  assert.equal(L.syncLimit(null), 65000);
});

test('apiFetch: an answer comes back whole, with the request it was given', async () => {
  let got;
  const L = limits(async (url, o) => { got = { url, o }; return new Response('{"ok":true,"n":2}', { status: 201 }); });
  const res = await L.apiFetch('/api/spend/abcdef', { method: 'POST', body: '{}' }, 50);
  assert.equal(got.url, 'https://worker.test/api/spend/abcdef');
  assert.equal(got.o.method, 'POST');
  assert.ok(got.o.signal, 'the request can be given up');
  assert.deepEqual([res.ok, res.status, (await res.json()).n], [true, 201, 2]);
  const bad = await limits(async () => new Response('not json', { status: 502 })).apiFetch('/x', null, 50);
  assert.deepEqual([bad.ok, bad.status], [false, 502]);
  await assert.rejects(bad.json());
});

test('apiFetch: a request that is never answered is given up at the limit', async () => {
  const L = limits((url, o) => new Promise((ok, no) => aborts(o.signal, no)));
  const t0 = Date.now();
  await assert.rejects(L.apiFetch('/api/plan/abcdef', null, 40), /aborted/);
  const took = Date.now() - t0;
  assert.ok(took >= 35 && took < 1000, 'gave up after about 40 ms, not before: ' + took);
});

test('apiFetch: an answer whose body never arrives is given up at the limit too', async () => {
  const L = limits(async (url, o) => ({ ok: true, status: 200, text: () => new Promise((ok, no) => aborts(o.signal, no)) }));
  await assert.rejects(L.apiFetch('/api/bank/abcdef', null, 40), /aborted/);
});

test('apiFetch: no signal fails at once, and an answered request is not given up later', async () => {
  await assert.rejects(limits(async () => { throw new TypeError('Failed to fetch'); }).apiFetch('/x', null, 40), /Failed to fetch/);
  let signal;
  const res = await limits(async (url, o) => { signal = o.signal; return new Response('{}'); }).apiFetch('/x', null, 30);
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(signal.aborted, false);
  assert.equal(res.ok, true);
});

/* ---- a write nobody answered ---- */

const CODE = 'limitcode1';
const plan = { asOf: '2026-11-01', people: { owner: 'Sam', other: 'Alex' }, months: [{ key: 'Nov', label: 'November' }], flex: [{ id: 'food' }], tasks: [] };
const call = (env, method, path, body) => worker.fetch(new Request('https://worker.test' + path,
  { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }), env, { waitUntil() {} });

test('the Worker: a spend sent twice is one spend, and deleting it twice is no error', async () => {
  const kv = fakeKV({ ['plan:' + CODE]: plan });
  const env = await pushEnv(kv, CODE, 'Alex');
  const net = fakeFetch();
  try {
    const spend = { id: 'abc123def456', d: '2026-11-20', cat: 'food', amt: 12.5, note: 'lunch' };
    for (let i = 0; i < 3; i++) assert.equal((await call(env, 'POST', '/api/spend/' + CODE, { by: 'Sam', spend })).status, 200);
    assert.equal(kv.doc('spends:' + CODE).list.length, 1, 'the same id replaces, never adds');
    assert.equal(kv.doc('spends:' + CODE).list[0].amt, 12.5);
    // A second, different spend is a second spend.
    await call(env, 'POST', '/api/spend/' + CODE, { by: 'Sam', spend: { ...spend, id: 'zzz999zzz999' } });
    assert.equal(kv.doc('spends:' + CODE).list.length, 2);
    for (let i = 0; i < 2; i++) assert.equal((await (await call(env, 'DELETE', '/api/spend/' + CODE + '/abc123def456', { by: 'Sam' })).json()).ok, true);
    assert.deepEqual(kv.doc('spends:' + CODE).list.map((s) => s.id), ['zzz999zzz999']);
  } finally { net.restore(); }
});

test('the Worker: a task, a question and a hand-entered balance sent twice are each one', async () => {
  const kv = fakeKV({ ['plan:' + CODE]: plan });
  const env = await pushEnv(kv, CODE, 'Alex');
  const net = fakeFetch();
  try {
    for (let i = 0; i < 2; i++) {
      assert.equal((await call(env, 'POST', '/api/task/' + CODE, { by: 'Sam', task: { id: 'task01', t: 'Call the bank', who: 'sam' } })).status, 200);
      assert.equal((await call(env, 'POST', '/api/ask/' + CODE, { by: 'Sam', ask: { id: 'ask123456', q: 'Is the rent paid?' } })).status, 200);
      assert.equal((await call(env, 'POST', '/api/manual/' + CODE, { by: 'Sam', id: 'save', bal: 1200, asOf: '2026-11-20' })).status, 200);
    }
    assert.equal(kv.doc('tasks:' + CODE).list.filter((t) => t.id === 'task01').length, 1);
    assert.equal(kv.doc('asks:' + CODE).list.length, 1);
    assert.deepEqual(Object.keys(kv.doc('manual:' + CODE).set), ['save']);
  } finally { net.restore(); }
});

// The page's side, lifted out of index.html.
function page() {
  const src = ['var SPENDS = [], OUTBOX = [];', fn('allSpends'), fn('taskLanded'), fn('askLanded'), one('gone'), fn('manualLanded'),
    fn('normText'), one('payeeKey'), fn('tagHolds'),
    'return { allSpends: allSpends, taskLanded: taskLanded, askLanded: askLanded, gone: gone, manualLanded: manualLanded, tagHolds: tagHolds, payeeKey: payeeKey,',
    '  set: function(s, o){ SPENDS = s; OUTBOX = o; } };'].join('\n');
  return new Function(src)();
}

test('the page: a spend that landed but is still waiting to be sent again shows once', () => {
  const P = page();
  const spend = { id: 'abc123def456', d: '2026-11-20', cat: 'food', amt: 12.5 };
  P.set([{ ...spend, by: 'Sam', at: 'x' }], [{ op: 'put', spend, by: 'Sam' }]);
  assert.equal(P.allSpends().length, 1);
  assert.equal(P.allSpends().reduce((t, s) => t + s.amt, 0), 12.5);
  P.set([], [{ op: 'put', spend, by: 'Sam' }]);
  assert.equal(P.allSpends().length, 1, 'not landed yet: still shown, once');
});

test('the page: a write nobody answered counts as saved only when the Worker has it', async () => {
  const P = page();
  const kv = fakeKV({ ['plan:' + CODE]: plan });
  const env = await pushEnv(kv, CODE, 'Alex');
  const net = fakeFetch();
  const look = async () => (await call(env, 'GET', '/api/plan/' + CODE)).json();
  try {
    // Nothing landed: every check says no.
    let d = await look();
    assert.equal(P.taskLanded(d, 'task01', null, 'Sam'), null);
    assert.equal(P.askLanded(d, 'ask123456'), null);
    assert.equal(P.manualLanded(d, 'save', 1200, '2026-11-20'), false);
    assert.equal(P.gone(d.tasks, 'task01'), true);
    assert.equal(P.taskLanded(null, 'task01', null, 'Sam'), null, 'the look itself failed: not saved');
    assert.equal(P.gone(undefined, 'task01'), false, 'no list to look in: not known to be gone');

    // The writes land (their answers are lost).
    await call(env, 'POST', '/api/task/' + CODE, { by: 'Sam', task: { id: 'task01', t: 'Call the bank', who: 'sam' } });
    await call(env, 'POST', '/api/ask/' + CODE, { by: 'Sam', ask: { id: 'ask123456', q: 'Is the rent paid?' } });
    await call(env, 'POST', '/api/manual/' + CODE, { by: 'Sam', id: 'save', bal: 1200, asOf: '2026-11-20' });
    d = await look();
    const k = P.taskLanded(d, 'task01', null, 'Sam');
    assert.equal(k && k.t, 'Call the bank');
    assert.equal(P.askLanded(d, 'ask123456').q, 'Is the rent paid?');
    assert.equal(P.askLanded(d, 'ask123456', true), null, 'asked, not answered');
    assert.equal(P.manualLanded(d, 'save', 1200, '2026-11-20'), true);
    assert.equal(P.manualLanded(d, 'save', 1300, '2026-11-20'), false);
    assert.equal(P.gone(d.tasks, 'task01'), false);

    // An edit: saved only when the task's stamp moved, and it was this person who moved it.
    assert.equal(P.taskLanded(d, 'task01', k, 'Sam'), null, 'the edit did not land: the stamp is the old one');
    await new Promise((r) => setTimeout(r, 3));
    await call(env, 'POST', '/api/task/' + CODE, { by: 'Alex', task: { id: 'task01', t: 'Call the bank', who: 'sam', done: true } });
    assert.equal(P.taskLanded(await look(), 'task01', k, 'Sam'), null, 'the other person changed it, not this phone');
    const k2 = P.taskLanded(await look(), 'task01', k, 'Alex');
    assert.equal(k2 && k2.done, true);

    await call(env, 'POST', '/api/ask/' + CODE + '/ask123456', { by: 'Alex', a: 'Yes.' });
    assert.equal(P.askLanded(await look(), 'ask123456', true).a, 'Yes.');
    await call(env, 'DELETE', '/api/task/' + CODE + '/task01', { by: 'Sam' });
    assert.equal(P.gone((await look()).tasks, 'task01'), true);
  } finally { net.restore(); }
});

test('the page reads a tag change off the tags the way the Worker writes it', () => {
  const P = page();
  assert.equal(P.payeeKey('ALBERT HEIJN 1234 Amsterdam'), workerPayeeKey('ALBERT HEIJN 1234 Amsterdam'));
  const id = '00000000000000a1';
  const bodies = [
    { id, b: 'bills' }, { id, b: null }, { id, ns: true }, { id, hide: true, flag: true }, { id, b: 'oneoff', ns: false },
    { payee: 'Albert Heijn 1234', b: 'everyday' }, { payee: 'Albert Heijn 1234', b: null },
    { acct: 'aaaaaaaaaa', pocket: 'food' }, { acct: 'aaaaaaaaaa', pocket: null },
  ];
  const doc = { pay: {}, payee: {}, rev: 0 };
  for (const body of bodies) {
    const before = JSON.parse(JSON.stringify(doc));
    assert.equal(applyTagChange(doc, body, 'Sam', '2026-11-26T10:00:00.000Z'), null, JSON.stringify(body));
    assert.equal(P.tagHolds(doc, body), true, 'landed: ' + JSON.stringify(body));
    if (JSON.stringify(before) !== JSON.stringify(doc)) assert.equal(P.tagHolds(before, body), false, 'not landed: ' + JSON.stringify(body));
  }
  assert.equal(P.tagHolds(undefined, { id, b: 'bills' }), false);
  // A pocket moved to another account by someone else is not this change.
  applyTagChange(doc, { acct: 'aaaaaaaaaa', pocket: 'food' }, 'Sam', 'x');
  applyTagChange(doc, { acct: 'bbbbbbbbbb', pocket: 'food' }, 'Alex', 'y');
  assert.equal(P.tagHolds(doc, { acct: 'aaaaaaaaaa', pocket: 'food' }), false);
});

test('every request to the Worker goes through the limit', () => {
  const script = HTML.slice(HTML.indexOf('<script>'));
  const raw = (script.match(/[^A-Za-z.]fetch\(/g) || []).length;
  assert.equal(raw, 2, 'only apiFetch itself and the sound sprite call fetch directly');
  assert.ok(script.includes('return fetch(API + path, o)'));
  assert.equal((script.match(/fetch\(API/g) || []).length, 1);
});
