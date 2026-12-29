// A plan by date (plan.path): what is left day by day, and what the bank changes about it.
// Every figure is made up. The function is lifted out of web/src/engine.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { recalcPing } from '../worker/src/worker.js';
import { applyTagChange } from '../worker/src/bank.js';
import { billsLeft } from '../worker/src/watch.js';
import { fakeKV } from './fake.mjs';

const SRC = fs.readFileSync(new URL('../web/src/engine.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const fn = (name) => { const m = SRC.match(new RegExp('^function ' + name + '[(][^\\n]*(?:\\}$|[^]*?^\\})', 'm')); assert.ok(m, name); return m[0]; };
const calc = new Function(['pad2', 'ymd', 'ymdParts', 'addDays', 'daysFrom', 'cents', 'pathCalc'].map(fn).join('\n') + '\nreturn pathCalc;')();

const plan = () => ({ from: '2030-03-01', start: 1000, steps: [
  { id: 'gift', when: 'Expected', by: '2030-03-05', name: 'Gift', amount: 500 },
  { id: 'card', when: 'Soon', by: '2030-03-04', name: 'Card', amount: -600, terms: ['card co'] },
  { id: 'eat', from: '2030-03-01', to: '2030-03-05', name: 'Food', amount: -100, spend: true },
  { id: 'rent', d: '2030-03-06', name: 'Rent', amount: -700, terms: ['landlord'] },
  { id: 'eat2', from: '2030-03-06', to: '2030-03-10', name: 'Food', amount: -50, spend: true }],
salary: { d: '2030-03-10', low: 2000, high: 2200, after: [{ id: 'rest', name: 'Card, the rest', amount: -300, terms: ['card co'], restOf: 'card' }] } });
let n = 0;
const pay = (d, amt, words, everyday = false, atm = false) => ({ id: 'p' + ++n, d, amt, words, everyday, atm });

test('without the bank: the figures of the plan, in order', () => {
  const R = calc(plan(), '2030-03-01', null, [], []);
  assert.deepEqual(R.steps.map((x) => x.after), [1500, 900, 800, 100, 50]);
  assert.deepEqual([R.end, R.gap, R.short, R.fresh], [50, 0, null, { low: 1750, high: 1950 }]);
  assert.deepEqual(R.waits.map((w) => [w.step.id, w.before]), [['gift', '2030-03-06']], 'rent is the first thing the gift is needed for');
});

test('kept to the plan: paying the bills on the list moves nothing', () => {
  const pays = [pay('2030-03-02', 500, 'someone'), pay('2030-03-02', -600, 'card co payment'), pay('2030-03-02', -40, 'corner market', true)];
  const R = calc(plan(), '2030-03-03', 1000 + 500 - 600 - 40, pays, []);
  assert.deepEqual([R.end, R.gap, R.why, R.waits], [50, 0, [], []]);
  assert.deepEqual([R.phase.id, R.phase.rest, R.phase.days], ['eat', 60, 3]);
});

test('spending over a budget moves the end; spending under it does only when its days are over', () => {
  const over = calc(plan(), '2030-03-03', 870, [pay('2030-03-02', -130, 'market', true)], []);
  assert.deepEqual([over.end, over.gap, over.why], [20, -30, [{ name: 'Food', amount: -30 }]]);
  const under = [pay('2030-03-02', -70, 'market', true)];
  assert.equal(calc(plan(), '2030-03-05', 930, under, []).gap, 0);
  assert.equal(calc(plan(), '2030-03-06', 930, under, []).gap, 30);
});

test('a payment the plan has no line for is behind the plan, and is named', () => {
  const R = calc(plan(), '2030-03-02', 800, [pay('2030-03-02', -200, 'big shop')], []);
  assert.deepEqual([R.gap, R.why], [-200, [{ name: 'Not in the plan', amount: -200 }]]);
});

test('below zero: the first day it happens and by how much at the worst', () => {
  const R = calc(plan(), '2030-03-02', 700, [], []);
  assert.deepEqual([R.short.step.id, R.short.by, R.short.at], ['rent', 250, '2030-03-10'], 'the amount goes with the day it is at its worst, not the first day');
});

test('a bill in two payments, and more paid on the first part than planned', () => {
  const half = calc(plan(), '2030-03-02', 700, [pay('2030-03-02', -300, 'card co')], []);
  assert.deepEqual([half.steps[1].done, half.steps[1].left, half.gap], [false, -300, 0]);
  const all = calc(plan(), '2030-03-02', 100, [pay('2030-03-02', -900, 'card co')], []);
  assert.equal(all.gap, -300);
  assert.equal(all.after[0].amount, 0, 'nothing is left of the rest');
  assert.equal(all.fresh.low, 1750, 'so it is the same after the salary');
});

test('already in the start: a small payment is not taken for a bill of about the same amount', () => {
  const counts = new Function(fn('pathCounts') + '\nreturn pathCounts;')(), day = '2030-03-01', steps = [...plan().steps, { id: 'cover', name: 'Cover', amount: -10, terms: ['insurer'] }, { id: 'loan', name: 'Loan', amount: -200 }];
  const seen = (d, amt, words) => counts(pay(d, amt, words, true), steps, day);
  assert.equal(seen(day, -10, 'bus'), false, 'same amount, another payee');
  assert.equal(seen(day, -9.9, 'insurer nv'), true);
  assert.equal(seen(day, -200, 'someone'), true, 'a step without a payee goes by its amount');
  assert.equal(seen(day, 495, 'someone'), true, 'money in goes by its amount');
  assert.equal(seen(day, -100, 'market'), false, 'a budget is not a bill');
  assert.equal(seen('2030-03-02', -10, 'bus'), true, 'after that day everything counts');
});

test('cash: what came out of a machine is not counted again when it is typed in', () => {
  const pays = [pay('2030-03-02', -50, 'atm', true, true)], cash = [{ d: '2030-03-02', amt: 30 }];
  assert.equal(calc(plan(), '2030-03-02', 950, pays, cash).phase.spent, 50);
  const own = calc(plan(), '2030-03-02', 1000, [], cash);
  assert.deepEqual([own.phase.rest, own.end, own.gap], [70, 50, 0], 'cash from before is spent, and the bank is no fuller for it');
});

test('late: said three days after the day, or after the day it was promised', () => {
  const R = calc(plan(), '2030-03-06', 1000, [], []);
  assert.deepEqual(R.steps.filter((x) => x.late).map((x) => x.id), ['gift', 'card']);
  assert.equal(calc(plan(), '2030-03-10', 1000, [], []).steps[3].late, true);
});

test('the salary: only what waits for it still comes off', () => {
  const pays = [pay('2030-03-02', 500, 'someone'), pay('2030-03-02', -600, 'card co'), pay('2030-03-06', -700, 'landlord'), pay('2030-03-10', 2100, 'work')];
  const before = calc(plan(), '2030-03-11', 2300, pays, []);
  assert.deepEqual([!!before.came, before.short, before.fresh.low], [true, null, 2000]);
  const paid = calc(plan(), '2030-03-12', 2000, [...pays, pay('2030-03-12', -300, 'card co')], []);
  assert.deepEqual([paid.after[0].done, paid.fresh.low], [true, 2000]);
});

test('the Worker: a plan by date is not asked to close its month', async () => {
  const months = [{ key: 'Feb', label: 'February' }, { key: 'Mar', label: 'March' }], at = new Date('2030-03-31T17:00:00Z');
  for (const [path, asked] of [[undefined, 1], [plan(), 0]]) {
    const kv = fakeKV({ 'plan:abc123': { people: { owner: 'Sam' }, asOf: '2030-02-28', months, path } });
    await recalcPing({ RUNWAY_KV: kv }, at);
    assert.equal(kv.doc('recalc:abc123') ? 1 : 0, asked);
  }
});

test('the Worker: a bill can be called paid and open again, and is then no longer watched', () => {
  const doc = {};
  assert.equal(applyTagChange(doc, { paid: '2030-03|Gym', on: true }, 'Sam', 'now'), null);
  assert.deepEqual(doc.paid, { '2030-03|Gym': { by: 'Sam', at: 'now' } });
  assert.equal(applyTagChange(doc, { paid: '2030-03|Gym', on: false }, 'Sam', 'now'), null);
  assert.deepEqual(doc.paid, {});
  for (const paid of ['Gym', '2030-03|', '2030-03|<b>', 'step|' + 'x'.repeat(61)]) assert.equal(applyTagChange(doc, { paid, on: true }, 'Sam', 'now'), 'bad bill');
  const left = billsLeft([{ n: 'Gym', t: ['gym'], a: 30, p: 1 }, { n: 'Rent', t: ['landlord'], a: 700 }], [], '2030-03', new Set());
  assert.deepEqual(left.map((x) => x.left), [0, 700]);
});

test('savings: a transfer between two connected accounts, both halves called savings, moves nothing', () => {
  const f = new Function('PLAN', ['pad2', 'ymd', 'ymdParts', 'addDays', 'daysFrom', 'toSavingsAcct', 'markMoves'].map(fn).join('\n') + '\nreturn markMoves;')({ bank: { manual: [{ iban: 'NL00TEST0000000001' }] } });
  const row = (k, d, amt, src = 'tag', desc = '') => ({ b: 'save', src, t: { k, d, amt, desc } });
  const moved = (...l) => { f(l); return l.map((c) => !!c.moved); };
  assert.deepEqual(moved(row('b', '2030-03-04', 900), row('a', '2030-03-01', -900)), [true, true], 'three days on the way');
  assert.deepEqual(moved(row('a', '2030-03-01', -900), row('b', '2030-03-04', 900), row('b', '2030-03-05', 900)), [true, true, false], 'one half pairs once');
  assert.deepEqual(moved(row('a', '2030-03-01', -900), row('a', '2030-03-04', 900)), [false, false], 'out to savings and back on one account');
  assert.deepEqual(moved(row('a', '2030-03-01', -900, 'tag', 'IBAN: NL00TEST0000000001'), row('b', '2030-03-04', 900)), [false, false], 'the savings account itself');
  assert.deepEqual(moved(row('a', '2030-03-01', -900, 'auto'), row('b', '2030-03-04', 900)), [false, false], 'only what a person said');
  assert.deepEqual(moved(row('a', '2030-03-01', -900), row('b', '2030-03-12', 900)), [false, false], 'too far apart');
});
