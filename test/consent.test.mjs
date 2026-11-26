// Bank access ending, ended, or a sync that failed: one alert each per connection.
// Run with `npm test`. Nothing here reaches the bank, the push service or the live KV.
import test from 'node:test';
import assert from 'node:assert/strict';
import { consentNotes, tellConsent, syncCode } from '../worker/src/bank.js';
import { fakeKV, pushEnv, bankEnv, fakeFetch } from './fake.mjs';

const CODE = 'testcode';
const DAY = 86400000;
// Wednesday 25 November 2026, 11:15 in the Netherlands.
const NOW = Date.parse('2026-11-25T10:15:00.000Z');
const conn = (more) => Object.assign({ id: 'c1', bank: 'ABN AMRO Bank', status: 'ok',
  accounts: [{ uid: 'u1', k: 'aaaaaaaaaa', name: 'Account', cur: 'EUR', synced: '2026-11-25T05:15:00.000Z' }] }, more);
const until = (days) => new Date(NOW + days * DAY).toISOString();
const keys = (c, at = NOW) => consentNotes(c, at).map((n) => n.key);

test('access ending: nothing at 8 days, the alert at 7, still owed at 6, never twice', () => {
  assert.deepEqual(keys(conn({ until: until(8) })), []);
  assert.deepEqual(keys(conn({ until: new Date(NOW + 7 * DAY + 1000).toISOString() })), []);
  assert.deepEqual(consentNotes(conn({ until: until(7) }), NOW), [{ key: 'soon', text: 'ABN AMRO access ends Wed 2 Dec. Reconnect to keep it.' }]);
  assert.deepEqual(keys(conn({ until: until(6) })), ['soon']);
  assert.deepEqual(keys(conn({ until: until(6), told: { soon: '2026-11-24' } })), []);
  assert.deepEqual(keys(conn({ until: until(0.01), told: { soon: '2026-11-24' } })), []);
  // A connection with no end date has nothing to say.
  assert.deepEqual(keys(conn({})), []);
  assert.deepEqual(keys(conn({ until: null })), []);
});

test('access ended: one alert, also when the week-before alert went, and no "ends soon" after the end', () => {
  const text = 'ABN AMRO access has ended. Reconnect to sync again.';
  assert.deepEqual(consentNotes(conn({ status: 'expired', until: until(-1) }), NOW), [{ key: 'expired', text }]);
  assert.deepEqual(keys(conn({ status: 'expired', until: until(-1), told: { soon: '2026-11-18' } })), ['expired']);
  // The bank ended it early (the sync was refused), or the date passed before a sync marked it.
  assert.deepEqual(keys(conn({ status: 'expired', err: 'consent_expired', until: until(30) })), ['expired']);
  assert.deepEqual(keys(conn({ status: 'ok', until: until(-0.01) })), ['expired']);
  assert.deepEqual(keys(conn({ status: 'expired', until: until(-1), told: { expired: '2026-11-25' } })), []);
  assert.deepEqual(keys(conn({ status: 'expired', until: until(-1), told: { expired: '2026-11-25' } }), NOW + 30 * DAY), []);
});

test('sync failed: said when two in a row failed, once per run of failures, apart from the other two', () => {
  // One failed sync can be a blip: nothing yet.
  assert.deepEqual(keys(conn({ status: 'error', err: 'bad_response', fails: 1, until: until(40) })), []);
  assert.deepEqual(keys(conn({ status: 'error', err: 'bad_response', until: until(40) })), []);
  assert.deepEqual(consentNotes(conn({ status: 'error', err: 'bad_response', fails: 2, until: until(40) }), NOW),
    [{ key: 'error', text: 'ABN AMRO sync failed. Balances and payments may be behind.' }]);
  assert.deepEqual(keys(conn({ status: 'error', fails: 9, until: until(40), told: { error: '2026-11-20' } })), []);
  assert.deepEqual(keys(conn({ status: 'error', fails: 2, until: until(5) })), ['error', 'soon']);
  // An earlier failed sync does not use up the alert that access has ended.
  assert.deepEqual(keys(conn({ status: 'expired', until: until(-1), told: { error: '2026-11-20', soon: '2026-11-18' } })), ['expired']);
  assert.deepEqual(consentNotes(conn({ bank: '', status: 'error', fails: 2 }), NOW)[0].text, 'The bank sync failed. Balances and payments may be behind.');
});

test('sending: only to phones that asked, not at night, and said once a phone took it', async () => {
  const kv = fakeKV();
  const env = await pushEnv(kv, CODE, 'Sam');
  const meta = { conns: [conn({ until: until(6) }), conn({ id: 'c2', until: until(6) }), conn({ id: 'c3', bank: 'Revolut', until: until(60) })] };
  const net = fakeFetch();
  try {
    // 22:30 and 06:30 in the Netherlands: it waits.
    assert.deepEqual(await tellConsent(env, CODE, meta, new Date('2026-11-25T21:30:00.000Z')), []);
    assert.deepEqual(await tellConsent(env, CODE, meta, new Date('2026-11-26T05:30:00.000Z')), []);
    assert.equal(net.pushes, 0);
    assert.equal(meta.conns[0].told, undefined);

    // No phone has asked for alerts: nothing goes, and it is still owed.
    const subs = await kv.get(`push:${CODE}`);
    await kv.put(`push:${CODE}`, '[]');
    assert.deepEqual(await tellConsent(env, CODE, meta, new Date(NOW)), []);
    assert.equal(meta.conns[0].told, undefined);
    await kv.put(`push:${CODE}`, subs);

    // Two connections of one bank ending the same day are one alert with one sentence.
    const sent = await tellConsent(env, CODE, meta, new Date(NOW));
    assert.deepEqual(sent.map((a) => [a.conn.id, a.key]), [['c1', 'soon'], ['c2', 'soon']]);
    assert.equal(net.pushes, 1);
    assert.deepEqual(meta.conns.map((c) => c.told), [{ soon: '2026-11-25' }, { soon: '2026-11-25' }, undefined]);

    // Every later sync: nothing more, until it ends.
    for (let i = 1; i <= 20; i++) await tellConsent(env, CODE, meta, new Date(NOW + i * 5 * 3600000));
    assert.equal(net.pushes, 1);
    meta.conns[0].status = 'expired';
    await tellConsent(env, CODE, meta, new Date(NOW + 7 * DAY));
    await tellConsent(env, CODE, meta, new Date(NOW + 8 * DAY));
    assert.equal(net.pushes, 2, 'c1 ended (status) and c2 ended (its date passed) together: one alert, not one a day');
    assert.deepEqual(meta.conns[0].told, { soon: '2026-11-25', expired: '2026-12-02' });
    assert.deepEqual(meta.conns[1].told, { soon: '2026-11-25', expired: '2026-12-02' });
    await tellConsent(env, CODE, meta, new Date(NOW + 9 * DAY));
    assert.equal(net.pushes, 2);
  } finally { net.restore(); }
});

// The whole pass, against a made-up bank, with the clock held at 11:15.
test('sync: two failed passes in a row alert once; a blip does not; a new run of failures does; access refused alerts once', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const plan = { people: { owner: 'Sam' }, asOf: '2026-09-01', flex: [] };
  const kv = fakeKV({ [`plan:${CODE}`]: plan, [`bank:${CODE}`]: { conns: [conn({ until: until(40) })], rev: 1 } });
  const env = bankEnv(await pushEnv(kv, CODE, 'Sam'));
  let answer = () => [500, { message: 'down' }];
  const net = fakeFetch((path) => answer(path));
  const good = (path) => (path.endsWith('/balances') ? [200, { balances: [] }] : [200, { transactions: [] }]);
  const told = () => kv.doc(`bank:${CODE}`).conns[0].told;
  try {
    const down = () => [500, { message: 'down' }];
    await syncCode(env, CODE);
    assert.equal(net.pushes, 0, 'one failed sync can be a blip');
    assert.equal(kv.doc(`bank:${CODE}`).conns[0].fails, 1);
    await syncCode(env, CODE);
    assert.equal(net.pushes, 1, 'the second in a row is said');
    assert.deepEqual(told(), { error: '2026-11-25' });
    await syncCode(env, CODE);
    await syncCode(env, CODE);
    assert.equal(net.pushes, 1, 'and only once while it stays down');

    // It works again: the count and the said mark are cleared.
    answer = good;
    await syncCode(env, CODE);
    assert.equal(kv.doc(`bank:${CODE}`).conns[0].status, 'ok');
    assert.equal(kv.doc(`bank:${CODE}`).conns[0].fails, undefined);
    assert.deepEqual(told(), {});

    // A blip (one failure, then fine) says nothing.
    answer = down;
    await syncCode(env, CODE);
    answer = good;
    await syncCode(env, CODE);
    assert.equal(net.pushes, 1);

    // A new run of failures is said again, once.
    answer = down;
    await syncCode(env, CODE);
    await syncCode(env, CODE);
    await syncCode(env, CODE);
    assert.equal(net.pushes, 2, 'a second outage');

    // The bank refuses the consent (422): access has ended.
    answer = () => [422, { message: 'consent expired' }];
    await syncCode(env, CODE);
    assert.equal(kv.doc(`bank:${CODE}`).conns[0].status, 'expired');
    assert.equal(net.pushes, 3, 'access ended');
    assert.deepEqual(told(), { error: '2026-11-25', expired: '2026-11-25' });
    await syncCode(env, CODE);
    await syncCode(env, CODE);
    assert.equal(net.pushes, 3);
  } finally { net.restore(); }
});

test('sync: one alert a week before the end date, one when it has passed, none in between', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const plan = { people: { owner: 'Sam' }, asOf: '2026-09-01', flex: [] };
  const kv = fakeKV({ [`plan:${CODE}`]: plan, [`bank:${CODE}`]: { conns: [conn({ until: until(8) })], rev: 1 } });
  const env = bankEnv(await pushEnv(kv, CODE, 'Sam'));
  const net = fakeFetch((path) => (path.endsWith('/balances') ? [200, { balances: [] }] : [200, { transactions: [] }]));
  try {
    await syncCode(env, CODE);
    assert.equal(net.pushes, 0, '8 days left');
    t.mock.timers.setTime(NOW + 1 * DAY);
    await syncCode(env, CODE);
    assert.equal(net.pushes, 1, '7 days left');
    for (let d = 2; d <= 7; d++) {
      t.mock.timers.setTime(NOW + d * DAY);
      await syncCode(env, CODE);
    }
    assert.equal(net.pushes, 1, '6 days down to 1: nothing more');
    const calls = net.bank.length;
    t.mock.timers.setTime(NOW + 8 * DAY + 3600000);
    await syncCode(env, CODE);
    assert.equal(net.pushes, 2, 'the end date has passed');
    assert.equal(net.bank.length, calls, 'and the bank is no longer asked');
    assert.equal(kv.doc(`bank:${CODE}`).conns[0].status, 'expired');
    t.mock.timers.setTime(NOW + 9 * DAY);
    await syncCode(env, CODE);
    assert.equal(net.pushes, 2);
    assert.deepEqual(kv.doc(`bank:${CODE}`).conns[0].told, { soon: '2026-11-26', expired: '2026-12-03' });
  } finally { net.restore(); }
});
