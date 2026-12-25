// The logos route, and what a credit card's balance may touch.
// Run with `npm test`. The Worker runs over a stand-in KV; nothing leaves this machine.
import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/src/worker.js';
import { fakeKV } from './fake.mjs';

const CODE = 'logocode1', IMG = 'data:image/png;base64,iVBORw0KGgo=';
const call = async (env, method, path, body, token) => {
  const r = await worker.fetch(new Request('https://worker.test' + path, { method, headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
    body: body && JSON.stringify(body) }), env, { waitUntil() {} });
  return [r.status, await r.json()];
};
const pack = { list: [{ m: ['Landlord ', ''], img: IMG }], cards: { gold: IMG } };

test('logos: only the admin token writes them, and anyone with the code reads them', async () => {
  const env = { RUNWAY_KV: fakeKV(), ADMIN_TOKEN: 'secret' };
  assert.equal((await call(env, 'GET', '/api/logos/' + CODE))[0], 404);
  for (const t of [undefined, 'wrong']) assert.equal((await call(env, 'PUT', '/api/logos/' + CODE, pack, t))[0], 401);
  assert.equal((await call({ RUNWAY_KV: fakeKV() }, 'PUT', '/api/logos/' + CODE, pack, 'undefined'))[0], 401, 'no token on the Worker: nobody is the admin');
  assert.equal(env.RUNWAY_KV.m.size, 0);
  assert.equal((await call(env, 'PUT', '/api/logos/' + CODE, pack, 'secret'))[0], 200);
  assert.deepEqual(await call(env, 'GET', '/api/logos/' + CODE), [200, { list: [{ m: ['landlord'], img: IMG }], cards: { gold: IMG } }]);
  assert.equal((await call(env, 'GET', '/api/logos/x'))[0], 400);
  assert.equal((await call(env, 'DELETE', '/api/logos/' + CODE, null, 'secret'))[0], 405);
});

test('logos: anything that is not a picture refuses the pack, and the old one stays', async () => {
  const env = { RUNWAY_KV: fakeKV(), ADMIN_TOKEN: 'secret' };
  await call(env, 'PUT', '/api/logos/' + CODE, pack, 'secret');
  for (const img of ['https://elsewhere.test/a.png', 'javascript:alert(1)', 'data:image/svg+xml;base64,PHN2Zz4=', IMG + '" onerror="x', null])
    assert.equal((await call(env, 'PUT', '/api/logos/' + CODE, { list: [{ m: ['a'], img }] }, 'secret'))[0], 400, String(img));
  assert.equal((await call(env, 'PUT', '/api/logos/' + CODE, { list: [{ m: [], img: IMG }] }, 'secret'))[0], 400);
  assert.equal((await call(env, 'PUT', '/api/logos/' + CODE, { list: [{ m: ['a'], img: 'data:image/png;base64,' + 'A'.repeat(1000000) }] }, 'secret'))[0], 413);
  assert.equal((await call(env, 'GET', '/api/logos/' + CODE))[1].list.length, 1);
});

test('month-end: savings typed on the 1st to 3rd correct the month that closed; a card balance does not', async () => {
  const plan = { people: { owner: 'Sam', other: 'Alex' }, bank: { manual: [{ id: 'save', name: 'Savings' }], cards: [{ id: 'gold', name: 'Gold' }] } };
  const env = { RUNWAY_KV: fakeKV({ ['plan:' + CODE]: plan, ['month:' + CODE]: { rev: 1, m: { '2026-11': { conn: 100, manual: { save: { bal: 50, asOf: '2026-11-10' } } } } } }) };
  const month = () => env.RUNWAY_KV.doc('month:' + CODE).m['2026-11'].manual;
  assert.equal((await call(env, 'POST', '/api/manual/' + CODE, { by: 'Sam', id: 'gold', bal: 400, asOf: '2026-12-02' }))[0], 200);
  assert.deepEqual(month(), { save: { bal: 50, asOf: '2026-11-10' } }, 'the card is kept, the month is untouched');
  assert.equal(env.RUNWAY_KV.doc('manual:' + CODE).set.gold.bal, 400);
  await call(env, 'POST', '/api/manual/' + CODE, { by: 'Sam', id: 'save', bal: 60, asOf: '2026-12-02' });
  assert.deepEqual(month().save, { bal: 60, asOf: '2026-12-02', confirmed: true });
});
