// @ts-nocheck
/* Runway's engine: the maths, the bank rules, the writes and MOTHER's voice, in plain
   JavaScript. Moved here as it was from the one-file page of before, so the figures count
   the same. The screens are React (App.tsx and beside it): they read these variables, and
   `render()` tells them something changed. The tests lift functions out of this file by
   name, so a function starts at the left edge and closes with a brace there. */

/* Put in by App.tsx: draw again, open a menu, close it, say one line at the top. */
var UI = { render:function(){}, open:function(){}, close:function(){}, say:function(){} };
function connect(ui){ UI = ui; }
function render(){ UI.render(); }
function openSheet(kind){ UI.open(kind); }
function closeSheet(){ UI.close(); }
/* What the screens may set. */
function setPage(p){ page = p; }
function setSheet(k){ sheetKind = k; }
function setState(s){ S = s; CL = null; MATCH = null; render(); }
function setFilter(f){ payFilter = Object.assign({}, payFilter, f); render(); }

var sheetKind = null;      // the menu that is open, or null
var stale = false;         // a newer release is in charge and this page waits to reload
var BANKS_LIST = null;     // null, 'loading', { error, detail } or the banks of bankCountry
var bankCountry = 'NL';

/* ─────────────────────────── plumbing ─────────────────────────── */

var $ = function(id){ return document.getElementById(id); };
var qs = new URLSearchParams(location.search);
var API = (qs.get('api') || 'https://runway.paul-o-a04.workers.dev').replace(/\/+$/, '');
/* This page's release number, the one sw.js carries too. */
var VERSION = (document.querySelector('meta[name="runway-version"]') || {}).content || '';

var store = {
  get: function(k){ try { return JSON.parse(localStorage.getItem(k)); } catch(e){ return null; } },
  set: function(k,v){ try { localStorage.setItem(k, JSON.stringify(v)); } catch(e){} }
};

function normCode(v){ return String(v||'').toLowerCase().replace(/[^a-z0-9]/g,'').slice(0,16); }

/* Every request to the Worker has a limit, so nothing on screen waits forever.
   T_READ: a read of the plan or the bank's stored payments (KV only).
   T_WRITE: a write (KV, and for a task or a question the alert to the other phone).
   T_BANK: a call where the Worker asks Enable Banking once (the list of banks,
     starting a connection, disconnecting): the Worker gives the bank 25 s (eb.js).
   The sync asks the bank twice per account, 25 s each at worst: see syncLimit(). */
var T_READ = 15000, T_WRITE = 30000, T_BANK = 40000;
/* fetch with a limit over the whole answer, its body included. Gives { ok, status,
   json() }; throws when the network fails or the limit passes, and in both cases
   nobody knows whether a write landed: see look(). */
function apiFetch(path, opts, ms){
  var ac = typeof AbortController === 'function' ? new AbortController() : null;
  var o = Object.assign({}, opts || {});
  if (ac) o.signal = ac.signal;
  var timer = setTimeout(function(){ if (ac) ac.abort(); }, ms || T_READ);
  return fetch(API + path, o).then(function(res){
    return res.text().then(function(text){
      clearTimeout(timer);
      return { ok: res.ok, status: res.status, json: function(){ return new Promise(function(ok){ ok(JSON.parse(text)); }); } };
    });
  }).catch(function(e){ clearTimeout(timer); throw e; });
}

var CODE = normCode(qs.get('c') || (location.hash.match(/c=([a-z0-9]+)/i)||[])[1] || store.get('runway-code'));
var ME = String(qs.get('me') || store.get('runway-me') || '').replace(/[^\p{L}\p{N} .'-]/gu,'').trim().slice(0,24);
if (qs.get('me')) store.set('runway-me', ME);

var PLAN = null;      // the figures the owner maintains
var S = null;         // what is on screen now
var BASE = null;      // the plan's own defaults, to compare against
var REMOTE = { rev:0, sig:null, by:null, updated:null };
var SPENDS = [];      // logged spends as the Worker last returned them
var MANUAL = {};      // newer balances typed in for the hand-entered accounts, by account id
var OUTBOX = [];      // spend writes not yet acknowledged: { op:'put', spend, by } | { op:'del', id }
var sending = false, sendFailed = false, refused = 0;
var page = 'today';
var pushTimer = null, pollTimer = null, dirty = false;

/* ─────────────────────────── format ─────────────────────────── */

var CUR = '€';
function fmt(v, dec){
  var r = dec ? Math.round(v*100)/100 : Math.round(v);
  var s = Math.abs(r).toLocaleString('en-GB', {
    minimumFractionDigits: dec?2:0, maximumFractionDigits: dec?2:0
  });
  return (r < 0 ? '−' : '') + CUR + s;
}
/* Cents only when there are cents: €50, €12.50. */
function fmtAmt(v){ return fmt(v, Math.round(v*100) % 100 !== 0); }
/* What is left, or how far over, never clamped: "€226" or "€40 over". */
function fmtLeft(v){ return v < 0 ? fmtAmt(-v) + ' over' : fmtAmt(v); }
function ago(iso){
  if (!iso) return '';
  var d = (Date.now() - new Date(iso).getTime()) / 1000;
  if (d < 90) return 'just now';
  if (d < 3600) return Math.round(d/60) + 'm ago';
  if (d < 86400) return Math.round(d/3600) + 'h ago';
  return Math.round(d/86400) + 'd ago';
}

/* ─────────────────────────── months and spends ─────────────────────────── */

/* PLAN.months[0] is the calendar month of PLAN.asOf; each next entry is the next
   calendar month. monthIndexOf() and monthBounds() are the only two places that
   know where a month starts and ends. Dates are local calendar days built from
   local getters, never toISOString(), which is UTC and flips the day near midnight. */

function pad2(n){ return (n < 10 ? '0' : '') + n; }
function ymd(dt){ return dt.getFullYear() + '-' + pad2(dt.getMonth() + 1) + '-' + pad2(dt.getDate()); }
function ymdParts(s){ return String(s).split('-').map(Number); }
function todayStr(){ return ymd(new Date()); }
function addDays(s, n){ var p = ymdParts(s); return ymd(new Date(p[0], p[1] - 1, p[2] + n)); }
/* Whole days from a to b (both YYYY-MM-DD); UTC arithmetic so a DST change is not a day. */
function daysFrom(a, b){
  var x = ymdParts(a), y = ymdParts(b);
  return Math.round((Date.UTC(y[0], y[1] - 1, y[2]) - Date.UTC(x[0], x[1] - 1, x[2])) / 864e5);
}

/* The month index a YYYY-MM-DD falls in. Can be below 0 or past the last month;
   callers check the range. */
function monthIndexOf(d){
  var a = ymdParts(PLAN.asOf), b = ymdParts(d);
  return (b[0] - a[0]) * 12 + (b[1] - a[1]);
}
/* First and last calendar day of month index i, as YYYY-MM-DD. */
function monthBounds(i){
  var a = ymdParts(PLAN.asOf);
  return { first: ymd(new Date(a[0], a[1] - 1 + i, 1)), last: ymd(new Date(a[0], a[1] + i, 0)) };
}
function inRange(i){ return i >= 0 && i < PLAN.months.length; }

/* The Worker's list with this phone's unsent writes laid over it, so a poll can
   never take away a spend that has not reached the Worker yet. */
function allSpends(){
  var by = {}, order = [];
  SPENDS.forEach(function(s){ if (!by[s.id]) order.push(s.id); by[s.id] = s; });
  OUTBOX.forEach(function(op){
    if (op.op === 'put'){
      if (!by[op.spend.id]) order.push(op.spend.id);
      by[op.spend.id] = Object.assign({}, op.spend, { by: op.by, pending: true });
    } else {
      delete by[op.id];
    }
  });
  return order.filter(function(id){ return by[id]; }).map(function(id){ return by[id]; });
}

/* Spends counted in month i. Month 0 counts only from PLAN.asOf: the bank figure
   and the September ceiling are both as of that day. */
function spendsIn(i){
  return allSpends().filter(function(s){
    return monthIndexOf(s.d) === i && (i > 0 || s.d >= PLAN.asOf);
  });
}
function cents(v){ return Math.round(v * 100) / 100; }

function isIn(s){ return s.dir === 'in'; }

/* The money for month i and what has gone out of it.
   Month 0 is one envelope, PLAN.septCeiling; later months are the flex budgets
   (st, the state being shown, so a slider moves them). Money in (a repayment, a
   transfer) adds to the month's money: total is the budget plus what came in.
   left may be negative. */
function envelope(i, st){
  st = stAt(i, st || S);
  var all = spendsIn(i), today = todayStr(), b = monthBounds(i);
  var list = all.filter(function(s){ return !isIn(s); });
  var income = cents(all.filter(isIn).reduce(function(t, s){ return t + s.amt; }, 0));
  var cats = PLAN.flex.map(function(f){
    return { id:f.id, label:f.label, budget: i === 0 ? null : (Number(st[f.id]) || 0), spent:0 };
  });
  var byId = {};
  cats.forEach(function(c){ byId[c.id] = c; });
  var logged = 0, other = 0, todaySpent = 0;
  list.forEach(function(s){
    logged += s.amt;
    if (byId[s.cat]) byId[s.cat].spent += s.amt; else other += s.amt;
    if (s.d === today) todaySpent += s.amt;
  });
  /* Everyday payments from the bank count against the same envelope as cash. They
     go into the daily chart as entries of their own, never into the cash list. */
  var bankDays = [], bank = 0, outside = 0, atm = [];
  bankIn(i).forEach(function(c){
    if (!c.counts || c.b !== 'everyday') return;
    if (c.atm){ atm.push(c); return; }
    bank += c.out;
    if (c.pocket && byId[c.pocket]){ byId[c.pocket].spent += c.out; byId[c.pocket].card = (byId[c.pocket].card || 0) + c.out; }
    else outside += c.out;
    bankDays.push({ d: c.t.d, amt: c.out });
    if (c.t.d === today) todaySpent += c.out;
  });
  /* Cash from a machine is spent twice over if it counts here and again when it is
     entered. Entered cash draws on the month's withdrawals first; only cash taken out
     and not entered (yet) counts as spending from the bank. */
  var cashOut = cents(atm.reduce(function(t, c){ return t + c.out; }, 0));
  var unentered = cents(Math.max(0, cashOut - logged));
  if (unentered){
    var last = atm.reduce(function(a, c){ return c.t.d > a.t.d ? c : a; });
    bank += unentered;
    if (last.pocket && byId[last.pocket]){ byId[last.pocket].spent += unentered; byId[last.pocket].card = (byId[last.pocket].card || 0) + unentered; }
    else outside += unentered;
    bankDays.push({ d: last.t.d, amt: unentered });
    if (last.t.d === today) todaySpent += unentered;
  }
  bank = cents(bank);
  /* With a pocket linked, what is left of a budget is simply what the pocket holds. */
  var pockets = 0, pocketLeft = 0;
  cats.forEach(function(c){
    c.spent = cents(c.spent);
    c.left = c.budget === null ? null : cents(c.budget - c.spent);
    var pa = hasBank() ? pocketAcct(c.id) : null;
    if (pa && pa.a.bal !== null && pa.a.bal !== undefined){ c.left = cents(pa.a.bal); c.inPocket = true; pockets++; }
    pocketLeft += c.left || 0;
  });
  /* st.sept is the old single "spent" number; normally 0, still honoured. */
  var legacy = i === 0 ? (Number(st.sept) || 0) : 0;
  var budget = i === 0 ? PLAN.septCeiling : flexTotal(st);
  var total = cents(budget + income);
  var spent = cents(logged + legacy + bank);
  var left = cents(total - spent);
  var from = today > b.first ? today : b.first;
  var daysLeft = today > b.last ? 0 : daysFrom(from, b.last) + 1;
  return {
    index:i, label: PLAN.months[i] ? PLAN.months[i].label : '', first:b.first, last:b.last,
    budget:budget, income:income, total:total, spent:spent, logged:cents(logged), legacy:legacy, other:cents(other),
    bank:bank, outside:cents(outside), pockets:pockets, pocketLeft:cents(pocketLeft), left:left, daysLeft:daysLeft, perDay: left > 0 && daysLeft > 0 ? left / daysLeft : null,
    cashOut:cashOut, unentered:unentered,
    todaySpent:cents(todaySpent), count:all.length, cats:cats, list:list.concat(bankDays), entries:all
  };
}

/* Flex money a month ≥1 costs the forecast beyond its budgets: max(budget, spent)
   per category, so going over moves the forecast and staying under does not. */
function overBudget(i, st){
  var e = envelope(i, st);
  /* Bank payments have no food / going out / misc split, so with a bank the test is
     the whole envelope: cash and card together against the budgets together. */
  if (hasBank()) return cents(Math.max(0, e.logged + e.bank - e.budget));
  return cents(e.cats.reduce(function(t, c){ return t + Math.max(0, c.spent - c.budget); }, 0) + e.other);
}
/* One-offs from the bank: money that left outside every budget, so it moves the forecast. */
function oneOffsIn(i){ return bucketSum(bankIn(i), 'oneoff'); }

/* ─────────────────────────── the model ─────────────────────────── */

function defaults(plan){
  var d = { tasks:{} };
  plan.flex.forEach(function(f){ d[f.id] = f.plan; });
  (plan.extras||[]).forEach(function(e){ d[e.id] = e.plan || 0; });
  d.salary = plan.salary.amount;
  d.gem = plan.gemeente.month;
  d.sept = 0;
  d.subs = plan.subs.filter(function(s){ return !s.cancelled; }).map(function(s){ return s.id; }).sort();
  return d;
}
function same(a, b){
  return Object.keys(b).every(function(k){
    if (k === 'tasks') return true;
    if (k === 'subs') return (a.subs||[]).slice().sort().join(',') === b.subs.slice().sort().join(',');
    return a[k] === b[k];
  });
}
var changed = function(){ return !same(S, BASE); };

function sum(list){ return list.reduce(function(t,x){ return t + x.amount; }, 0); }
function keptSubs(st){
  return PLAN.subs.filter(function(s){ return (st.subs||[]).indexOf(s.id) > -1; });
}
/* A month that is over keeps the everyday budgets it had: the recalculation at its
   end records them (was), so a slider moved for next month never rewrites the past. */
function stAt(i, st){
  var b = monthBounds(i), r = RECALC && RECALC[b.first.slice(0, 7)];
  return r && r.was && todayStr() > b.last ? Object.assign({}, st, r.was) : st;
}
function flexTotal(st){
  return PLAN.flex.reduce(function(t,f){ return t + (Number(st[f.id])||0); }, 0);
}

/* The real starting point, once a bank is connected: everything in the bank today
   (connected accounts and the ones entered by hand), in the month it is today. The
   forecast then runs from here instead of the plan's snapshot. */
function anchor(){
  if (!hasBank()) return null;
  var ci = monthIndexOf(todayStr()), bal = inTheBank();
  if (!inRange(ci) || bal === null) return null;
  return { ci: ci, bal: bal };
}
/* One-offs the plan takes off month i, the gemeente included when it lands there. */
function plannedOneOffsOut(i, st){
  var key = PLAN.months[i].key;
  return (PLAN.oneOffs || []).filter(function(o){ return o.month === key && o.amount < 0; })
    .reduce(function(t, o){ return t - o.amount; }, 0) + (i > 0 && st.gem === key ? PLAN.gemeente.amount : 0);
}
function extrasFor(m, st, items){
  (PLAN.extras||[]).forEach(function(e){
    var v = Number(st[e.id])||0;
    if (!v) return;
    if (m.key === e.from || afterKey(m.key, e.from)) items.push({ name:e.label, amount: e.sign * v });
  });
}
/* What is still to come in the month the anchor sits in: the rest of the everyday
   budget, and whatever part of the bills, debt payments and one-offs the bank has not
   shown yet. The salary counts only until a payment that size has arrived. */
function restOfMonth(i, st, subsT){
  var items = [], m = PLAN.months[i], e = envelope(i, st), list = bankIn(i);
  var everyday = cents(Math.max(0, e.budget - e.spent));
  if (everyday) items.push({ name:'Everyday, rest of the month', amount: -everyday });
  var left = stillToCome(i, st, list);
  if (i > 0){
    if (left.bills) items.push({ name:'Bills still to come', amount: -left.bills });
    if (left.debt) items.push({ name:'Debt payments still to come', amount: -left.debt });
    if (m.key === PLAN.salary.from || afterKey(m.key, PLAN.salary.from)){
      var sal = Number(st.salary) || 0;
      /* Only real money in: not a move between own accounts, not money out of savings. */
      var arrived = list.some(function(c){ return c.b === 'in' && !c.own && !c.hidden && c.t.amt >= sal * 0.7; });
      if (sal && !arrived) items.push({ name:'Salary', amount: sal });
    }
    extrasFor(m, st, items);
  }
  (PLAN.oneOffs || []).forEach(function(o){ if (o.month === m.key && o.amount > 0) items.push({ name:o.name, amount:o.amount }); });
  if (left.oneoff) items.push({ name:'One-offs still to come', amount: -left.oneoff });
  return items;
}
/* What the plan still expects to go out in month i, item by item. A bank payment pays
   only the plan items whose payee it names, so a card bill or an unplanned debt payment
   never makes a loan look paid. A payment someone put in a bucket by hand and that
   names no item pays that bucket's items instead. */
/* The bills of month i, in the order payments fill them when one payee pays two items:
   a named one-off (the October Amex bill) first, the monthly items next, the gemeente's
   lump sum after its monthly part. check: the Bills screen's list, which has month 0's
   monthly bills too and leaves out a subscription paused that month (a positive
   one-off naming it by `sub`, or of exactly its amount). */
function billItems(i, st, check){
  var key = inRange(i) ? PLAN.months[i].key : null, out = [];
  function add(x, b, amount, once){
    out.push({ b:b, amount: cents(amount), left: cents(amount), terms: itemTerms(x), name: x.name || 'Gemeente', once: !!once, paid: [], bounce: null });
  }
  (PLAN.oneOffs || []).forEach(function(o){ if (key && o.month === key && o.amount < 0) add(o, 'oneoff', -o.amount, true); });
  if (i > 0 || check){
    var paused = (PLAN.oneOffs || []).filter(function(o){ return key && o.month === key && o.amount > 0; });
    (PLAN.fixed || []).forEach(function(x){ add(x, 'bills', x.amount); });
    keptSubs(st).forEach(function(x){
      if (check && paused.some(function(o){ return o.sub === x.id || Math.abs(o.amount - x.amount) < 0.005; })) return;
      add(x, 'bills', x.amount);
    });
    (PLAN.loans || []).forEach(function(x){ add(x, 'debt', x.amount); });
    if (key && st.gem === key) add({ name: check ? 'Gemeente · the year' : 'Gemeente', payee: (PLAN.gemeente.payee || ['Gemeente', 'Belastingen', 'Belastingsamenwerking']) }, 'oneoff', PLAN.gemeente.amount, true);
  }
  return out;
}
function amtOk(out, a){ return a < 200 ? Math.abs(out - a) < 0.005 : Math.abs(out - a) <= a * 0.02; }
/* Payments fill the bills they name, oldest first; of two bills with the same payee
   (KPN internet and phone) the one whose amount the payment matches goes first. A
   payment moved into a bucket by hand pays that bucket's bills in order; with strict
   (the Bills screen) only one whose amount it matches, so no row reads paid by guess.
   A debit that came back marks its bill instead of paying it. */
function allocBills(items, list, strict){
  list.slice().sort(function(a, b){ return a.t.d < b.t.d ? -1 : a.t.d > b.t.d ? 1 : 0; }).forEach(function(c){
    if (!c.bounced && (!c.counts || c.out <= 0 || (c.b === 'everyday' && !strict))) return;
    var hay = ' ' + normText(c.t.who + ' ' + (c.t.desc || '')).join(' ') + ' ';
    var named = c.item ? items.filter(function(x){ return x.name === c.item; })
      : items.filter(function(x){ return x.terms.some(function(w){ return hay.indexOf(' ' + w + ' ') > -1; }); });
    if (!named.length && c.src === 'tag' && !c.bounced){
      named = items.filter(function(x){ return x.b === c.b && (!strict || (x.left > 0.004 && amtOk(c.out, x.amount))); });
      if (strict) named = named.slice(0, 1);
    }
    /* Counted as everyday, but it names the bill and is about its amount: it paid the bill. */
    if (c.b === 'everyday' && !c.bounced) named = named.filter(function(x){ return x.left > 0.004 && Math.abs(c.out - x.amount) <= x.amount * 0.1; }).slice(0, 1);
    if (!named.length) return;
    if (c.bounced){ if (!named[0].bounce) named[0].bounce = { d: c.t.d, amt: c.out, id: c.t.id }; return; }
    var exact = named.filter(function(x){ return x.left > 0.004 && amtOk(c.out, x.amount); });
    var order = exact.length ? exact.concat(named.filter(function(x){ return exact.indexOf(x) < 0; })) : named;
    var amt = c.out, whole = named.length === 1 || exact.length > 0;
    order.forEach(function(x, n){
      var p = Math.min(amt, Math.max(0, x.left));
      if (p <= 0.004) return;
      x.left = cents(x.left - p); amt = cents(amt - p);
      x.paid.push({ d: c.t.d, amt: cents(p), id: c.t.id, k: c.t.k, full: whole && n === 0 ? c.out : null });
    });
  });
  return items;
}
function stillToCome(i, st, list){
  var plan = allocBills(billItems(i, st, false), list, false);
  var out = { bills:0, debt:0, oneoff:0 };
  plan.forEach(function(x){ out[x.b] += Math.max(0, x.left); });
  return { bills: cents(out.bills), debt: cents(out.debt), oneoff: cents(out.oneoff),
    items: plan.filter(function(x){ return x.left > 0.004; }).map(function(x){ return { name: x.name, left: cents(x.left) }; }) };
}

/* ─────────────────────────── the bills watch ───────────────────────────
   What the bank says about this month's bills: which are paid, when each usually goes
   out and from which account (learned from the last three months of payments), debits
   that came back, an account too low for what is due in the next three days, pockets
   not topped up, cancelled subscriptions still charging, payments that repeat without
   being in the plan, and bills whose amount moved. Read only: it never changes the
   forecast. The Worker gets the schedule (postWatch) and alerts on the same rules. */
var WATCH = null;
function hitTerms(c, terms){
  var hay = ' ' + normText(c.t.who + ' ' + (c.t.desc || '')).join(' ') + ' ';
  return terms.some(function(w){ return hay.indexOf(' ' + w + ' ') > -1; });
}
function near(a, b){ return Math.abs(a - b) <= Math.max(0.01, b * 0.05); }
function acctLabel(a){ return a ? bankShort(a.bank) + (a.a.iban4 ? ' ··' + a.a.iban4 : '') : ''; }
/* Per bill name, one entry per calendar month the bank shows it paid in. */
function billLearn(cl){
  var byYm = {}, hist = {};
  cl.forEach(function(c){ if (c.t.amt < 0){ var ym = c.t.d.slice(0, 7); (byYm[ym] = byYm[ym] || []).push(c); } });
  Object.keys(byYm).sort().forEach(function(ym){
    var i = monthIndexOf(ym + '-15');
    allocBills(billItems(i, stAt(i, S), true), byYm[ym], true).forEach(function(x){
      if (!x.paid.length) return;
      var big = x.paid.reduce(function(a, p){ return p.amt > a.amt ? p : a; });
      (hist[x.name] = hist[x.name] || []).push({ ym: ym, d: x.paid[0].d, k: big.k, full: x.paid[0].full });
    });
  });
  return hist;
}
/* Paid by hand: someone says so, because the bank does not show it (another card, cash,
   a payee it writes differently). Per bill and month, or per step of the plan by date. */
function handPaid(key){ return !!(tags().paid || {})[key]; }
function billKey(x, ym){ return ym + '|' + x.name.slice(0, 60); }
function setPaid(key, on){ SFX[on ? 'ok' : 'key'](); return tagWrite([{ paid: key, on: !!on }]); }
/* The plan by date knows this month better than the monthly list: what it still has to
   pay is what is open, for its amount and on its day. In the month it starts in,
   everything else on the list was behind him when it was made: `unseen` when the bank
   does not show it, and never late. */
function billsByPath(items, ym){
  var R = path(), P = PLAN.path;
  if (!R || R.came) return items;
  var taken = [];
  R.steps.forEach(function(s){
    if (s.spend || s.amount > 0 || (s.d || s.by || '').slice(0, 7) !== ym) return;
    var amt = -s.amount, m = items.filter(function(x){
      return taken.indexOf(x) < 0 && (x.left > 0.004 || s.done) && x.terms.some(function(w){ return (s.terms || []).indexOf(w) > -1; });
    }).sort(function(a, b){ return Math.abs(a.amount - amt) - Math.abs(b.amount - amt); })[0];
    if (!m){ m = { b: 'bills', name: s.name, terms: s.terms || [], once: true, paid: [], bounce: null }; items.push(m); }
    taken.push(m);
    m.amount = amt; m.step = s; m.left = s.done || s.hand ? 0 : cents(-s.left);
    if (s.done && !m.paid.length) m.paid = classified().filter(function(c){ return s.ids.indexOf(c.t.id) > -1; }).map(function(c){ return { d: c.t.d, amt: c.out, id: c.t.id, k: c.t.k, full: null }; });
  });
  if (P.from.slice(0, 7) === ym) items.forEach(function(x){
    if (taken.indexOf(x) > -1 || x.left <= 0.004) return;
    if ((P.paid || []).indexOf(x.name) > -1) x.hand = true; else x.unseen = true;
  });
  return items;
}
function watch(){
  if (!PLAN || !S || !hasBank()) return null;
  var cl = classified(), day = todayStr();
  if (WATCH && WATCH.cl === cl && WATCH.s === S && WATCH.day === day) return WATCH.v;
  var ci = monthIndexOf(day), b = monthBounds(ci), ym = day.slice(0, 7), st = stAt(ci, S);
  var lastDay = Number(b.last.slice(8)), hist = billLearn(cl);
  var cardTerms = [];
  ((PLAN.bank && PLAN.bank.rules) || []).forEach(function(r){ cardTerms = cardTerms.concat(itemTerms({ payee: r.match })); });
  var items = allocBills(billItems(ci, st, true), cl.filter(function(c){ return c.t.d >= b.first && c.t.d <= b.last; }), true);
  items.forEach(function(x){
    /* A bill that came a little lower than the plan has is still paid. */
    if (!x.once && x.paid.length && x.left <= x.amount * 0.1) x.left = 0;
  });
  if (PLAN.path) billsByPath(items, ym);
  items.forEach(function(x){
    x.key = x.step ? 'step|' + x.step.id : billKey(x, ym);
    if (x.left > 0.004 && handPaid(x.key)){ x.hand = true; x.unseen = false; }
    if (x.step && x.step.hand) x.hand = true;
    if (x.hand || x.unseen) x.left = 0;
  });
  var since70 = addDays(day, -70).slice(0, 7);
  items.forEach(function(x){
    var h = (hist[x.name] || []).filter(function(e){ return e.ym < ym; }), recent = h.slice(-3);
    var days = recent.map(function(e){ return Number(e.d.slice(8)); }).sort(function(p, q){ return p - q; });
    x.day = days.length ? Math.min(lastDay, days[Math.floor((days.length - 1) / 2)]) : null;
    x.due = x.day ? ym + '-' + pad2(x.day) : null;
    if (x.step){ x.due = x.step.d || null; x.day = x.due ? Number(x.due.slice(8)) : null; }
    x.k = recent.length ? recent[recent.length - 1].k : (x.paid[0] ? x.paid[0].k : null);
    x.done = x.left <= 0.004;
    x.late = !x.done && (x.step ? !!x.step.late : !!x.due && daysFrom(x.due, day) > 2);
    x.soon = !x.done && !!x.due && daysFrom(day, x.due) >= 0 && daysFrom(day, x.due) <= 3;
    x.bounced = !x.done && !!x.bounce;
    /* The amount moved: the last payment that was wholly this bill, against the plan.
       Not for a one-off, a card bill (its fee rides on a statement), or a lump sum. */
    var card = x.card = x.terms.some(function(w){ return cardTerms.indexOf(w) > -1; });
    var all = (hist[x.name] || []).filter(function(e){ return e.full && e.ym >= since70; }), lf = all[all.length - 1];
    if (!x.once && !card && lf && Math.abs(lf.full - x.amount) > Math.max(1, x.amount * 0.03) && lf.full <= x.amount * 3)
      x.now = { amt: cents(lf.full), ym: lf.ym };
  });

  /* Accounts too low for what is due from them in the next ten days: time enough to move
     the money over from savings. */
  var byK = {};
  items.forEach(function(x){
    var d = x.due && !x.done ? daysFrom(day, x.due) : -1;
    if (d >= 0 && d <= 10 && x.k) (byK[x.k] = byK[x.k] || []).push(x);
  });
  var short = Object.keys(byK).map(function(k){
    var a = accountOf(k), due = byK[k], need = cents(due.reduce(function(t, x){ return t + x.left; }, 0));
    if (!a || a.a.bal === null || a.a.bal === undefined || a.a.bal >= need) return null;
    return { k: k, acct: acctLabel(a), by: cents(need - a.a.bal), need: need, items: due,
      last: due.map(function(x){ return x.due; }).sort().pop() };
  }).filter(Boolean);

  /* Pockets not topped up: from the 2nd, below their budget, nothing (or under half
     the budget) paid in this month, on a pocket whose top-ups the bank has shown before. */
  var topup = [];
  if (Number(day.slice(8)) >= 2) PLAN.flex.forEach(function(f){
    var pa = pocketAcct(f.id), budget = Number(st[f.id]) || 0;
    if (!pa || !budget || pa.a.bal === null || pa.a.bal === undefined || pa.a.bal >= budget) return;
    var credits = txList().filter(function(t){ return t.k === pa.a.k && t.amt > 0; });
    if (!credits.some(function(t){ return t.d < b.first; })) return;
    var paidIn = credits.filter(function(t){ return t.d >= b.first; }).reduce(function(t, x){ return t + x.amt; }, 0);
    if (paidIn < budget * 0.5) topup.push({ id: f.id, label: f.label, bal: pa.a.bal, budget: budget });
  });

  /* Cancelled, still charging: a payment in the last 45 days that names one. */
  var since45 = addDays(day, -45), zTerms = [];
  var zombies = (PLAN.subs || []).filter(function(s){ return s.cancelled; }).map(function(s){
    var terms = itemTerms(s);
    zTerms = zTerms.concat(terms);
    var hit = cl.filter(function(c){ return c.t.amt < 0 && !c.own && !c.hidden && !c.bounced && c.t.d >= since45 && hitTerms(c, terms); })[0];
    return hit ? { name: s.name, d: hit.t.d, amt: hit.out, id: hit.t.id } : null;
  }).filter(Boolean);

  /* Repeats that are not in the plan: one payee, in two or more months, at most twice
     a month, the same amount (within 5%) in two months, the last one in 40 days.
     Gone once someone says what it is (a payee rule) or puts it in a bucket by hand. */
  var cut = addDays(day, -100), groups = {};
  cl.forEach(function(c){
    if (c.t.amt >= 0 || c.own || c.hidden || c.ns || c.atm || c.bounced || c.t.d < cut || c.src !== 'auto') return;
    if (c.b !== 'everyday' && c.b !== 'check') return;
    if (hitTerms(c, zTerms)) return;
    var pk = payeeKey(payeeOf(c.t));
    if (pk) (groups[pk] = groups[pk] || []).push(c);
  });
  var recur = Object.keys(groups).map(function(pk){
    var g = groups[pk], per = {};
    g.forEach(function(c){ var m = c.t.d.slice(0, 7); per[m] = (per[m] || 0) + 1; });
    if (Object.keys(per).length < 2 || Object.keys(per).some(function(m){ return per[m] > 2; })) return null;
    var latest = g[0];
    if (daysFrom(latest.t.d, day) > 40) return null;
    var like = g.filter(function(c){ return near(c.out, latest.out); });
    if (like.map(function(c){ return c.t.d.slice(0, 7); }).filter(function(m, n, l){ return l.indexOf(m) === n; }).length < 2) return null;
    return { key: pk, name: payeeName(payeeOf(latest.t)), amt: latest.out, d: latest.t.d, list: g };
  }).filter(Boolean).sort(function(p, q){ return q.amt - p.amt; });

  var unseen = items.filter(function(x){ return x.unseen; }), all = items;
  items = items.filter(function(x){ return !x.unseen; });
  var done = items.filter(function(x){ return x.done; });
  var v = { all: all, unseen: unseen.filter(function(x){ return !x.card; }), label: inRange(ci) ? PLAN.months[ci].label : '', ym: ym, items: items, done: done.length,
    toGo: cents(items.reduce(function(t, x){ return t + Math.max(0, x.left); }, 0)),
    late: items.filter(function(x){ return x.late && !x.bounced; }), bounced: items.filter(function(x){ return x.bounced; }),
    short: short, topup: topup, zombies: zombies, recur: recur,
    changed: items.filter(function(x){ return x.now; }) };
  WATCH = { cl: cl, s: S, day: day, v: v };
  return v;
}
function billName(x){ return x.name.replace(/\s*\(.*\)$/, ''); }
function ordinal(n){ var s = ['th','st','nd','rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); }
/* The schedule the Worker's watch checks between visits, sent when it changes (and
   once a day, so a new month's one-offs reach it). */
function watchWire(){
  var W = watch();
  if (!W) return null;
  var st = stAt(monthIndexOf(todayStr()), S);
  return { m: W.ym,
    bills: W.all.map(function(x){ return { n: x.name.slice(0, 60), t: x.terms.slice(0, 8), a: x.amount, d: x.day, k: x.k, o: x.once ? 1 : 0, p: x.done ? 1 : 0 }; }),
    pockets: PLAN.path ? [] : PLAN.flex.map(function(f){ var pa = pocketAcct(f.id); return pa ? { k: pa.a.k, n: f.label, b: Number(st[f.id]) || 0 } : null; }).filter(Boolean) };
}
async function postWatch(){
  if (!bankKey || !hasBank() || !PLAN || !S) return;
  var w = watchWire();
  if (!w) return;
  var s = JSON.stringify(w), name = 'runway-watch-' + CODE, prev = store.get(name);
  if (prev && prev.s === s && prev.day === todayStr()) return;
  try {
    var r = await bankFetch('/api/watch/' + CODE, { method:'POST', body: Object.assign({ by: ME || null }, w) });
    if (r.ok) store.set(name, { s: s, day: todayStr() });
  } catch(e){}
}

/* The money clerk (worker/src/clerk.js). The page tells the Worker how it counts each
   recent payment; after a sync, Claude reads the new ones beside the plan and asks
   about the ones that look counted wrong. A question waits in MOTHER with up to three
   answers; each answer is a change this page could make by hand, and the Worker
   applies it. The clerk never changes anything by itself. */
function clerkQs(){ return (BANK && BANK.clerk && BANK.clerk.qs) || []; }
function clerkOpen(){ return clerkQs().filter(function(q){ return q.status === 'open'; }); }
async function postClerk(){
  if (!bankKey || !hasBank()) return;
  var cut = new Date(Date.now() - 50 * 864e5).toISOString().slice(0, 10);
  var rows = classified().filter(function(c){ return c.t.d >= cut && !c.own; }).map(function(c){
    var r = { id: c.t.id, b: c.b, s: c.src, c: c.counts ? 1 : 0 };
    if (c.item) r.i = c.item;
    return r;
  });
  var sig = ((BANK.tx && BANK.tx.rev) || 0) + '.' + (tags().rev || 0) + '.' + rows.length + '.' + ((PLAN && PLAN.bank && PLAN.bank.manual) || []).length;
  var name = 'runway-clerk-' + CODE, prev = store.get(name);
  if (prev && prev.sig === sig && prev.day === todayStr()) return;
  try {
    var r = await bankFetch('/api/clerk/' + CODE, { method:'POST', body: { by: ME || null, rows: rows } });
    if (r.ok) store.set(name, { sig: sig, day: todayStr() });
  } catch(e){}
}

/* The current month, line by line: what the forecast still takes off today's money.
   A bill the bank already shows as paid is not on it. */
/* plan.forecast.mode "plan": the forecast is the agreed plan and nothing else. It runs
   from forecast.start (the money at the end of month 0) through the plan's months,
   moved only by the sliders; the bank and the entries never change it. */
/* Month-end check: what the accounts held as month i closed, from the Worker's last
   sync that month, plus the hand-entered savings as known then and the transfers into
   savings up to the last day. Null until the month is over, or without the bank. */
function monthEnd(i){
  if (!hasBank() || !BANK.months || !BANK.months.m || i < 1) return null;
  var b = monthBounds(i), snap = BANK.months.m[b.first.slice(0, 7)];
  if (!snap || todayStr() <= b.last) return null;
  var manual = 0;
  (PLAN.bank && PLAN.bank.manual || []).forEach(function(pm){
    var v = snap.manual && snap.manual[pm.id];
    if (!v) return;
    /* A confirmed balance was typed on the 1st to 3rd, after any transfer out of savings
       on those days; wind those back so the month end is what savings held on the last day. */
    manual += Number(v.bal) + (v.confirmed ? -savingsMoves({ bank: pm.bank, asOf: b.last }, v.asOf)
      : savingsMoves({ bank: pm.bank, asOf: v.asOf || b.first }, b.last));
  });
  var late = txList().reduce(function(s, t){ return t.bd && t.d <= b.last && t.bd > b.last ? s + t.amt : s; }, 0);
  return { real: cents(snap.conn + late + manual), at: snap.at, partial: !!snap.partial, confirmed: (PLAN.bank && PLAN.bank.manual || []).some(function(pm){ var v = snap.manual && snap.manual[pm.id]; return !!(v && v.confirmed); }) };
}
function planOnly(){ return !!(PLAN.forecast && PLAN.forecast.mode === 'plan'); }
/* Plan against what is happening: the difference by the last month, and month by
   month what made it. Small differences (under €25) count as on track. */
function onTrack(){
  if (!planOnly()) return null;
  var plan = model(S), real = model(S, true), why = [];
  real.M.forEach(function(m){
    m.items.forEach(function(it){
      if (it.name === 'Over budget') why.push({ key:m.key, label:m.label, name:'Everyday spending over the budget', amount:it.amount });
      else if (it.name === 'One-offs') why.push({ key:m.key, label:m.label, name:'Payments the plan has no line for', amount:it.amount });
      else if (it.name === 'Money in') why.push({ key:m.key, label:m.label, name:'Money in', amount:it.amount });
      else if (it.name === 'Month-end check') why.push({ key:m.key, label:m.label, name:'Month-end check: the bank had ' + fmt(it.real), amount:it.amount });
    });
  });
  var gap = cents(real.end - plan.end);
  return { plan:plan, real:real, gap:gap, why:why, state: gap <= -25 ? 'behind' : gap >= 25 ? 'ahead' : 'on' };
}
/* track: the agreed plan plus what has really happened so far: spending over the
   everyday budgets, payments the plan has no line for, money in. Spending less than
   the budgets does not move it, and nor do bills (a bill the bank cannot match must
   never make him look behind). Only used with planOnly(). */
function model(st, track){
  var subsT = sum(keptSubs(st));
  var monthly = sum(PLAN.fixed) + sum(PLAN.loans) + subsT + flexTotal(st);
  var fixedT = sum(PLAN.fixed) + sum(PLAN.loans) + subsT;
  var PM = planOnly();
  var A = PM ? null : anchor();
  var bal = A ? A.bal : PM ? Number(PLAN.forecast.start) : PLAN.start, M = [];
  var first = PLAN.months[A ? A.ci : PM ? 1 : 0].key;

  PLAN.months.forEach(function(m, i){
    if (A && i < A.ci) return;
    if (PM && i === 0) return;
    var items = [];
    if (A && i === A.ci){
      items = restOfMonth(i, st, subsT);
      items.forEach(function(it){ bal += it.amount; });
      bal = bridgeIn(m, bal, items);
      M.push({ key:m.key, label:m.label, items:items, bal:bal, bridged: bridgedIn(items) });
      return;
    }
    if (i === 0){
      var e0 = envelope(0, st);
      var spentNow = (Number(st.sept) || 0) + e0.logged + e0.bank;
      if (spentNow) items.push({ name:'Spending', amount: -spentNow });
    }
    /* Bank one-offs beyond the ones the plan already takes off this month. */
    var off = PM && !track ? 0 : cents(Math.max(0, oneOffsIn(i) - plannedOneOffsOut(i, st)));
    if (off) items.push({ name:'One-offs', amount: -off });
    var cameIn = PM && !track ? 0 : envelope(i, st).income;
    if (cameIn) items.push({ name:'Money in', amount: cameIn });
    if (i > 0){
      if (m.key === PLAN.salary.from || afterKey(m.key, PLAN.salary.from)) {
        items.push({ name:'Salary', amount: Number(st.salary)||0 });
      }
      items.push({ name:'Monthly budget', amount: -(fixedT + flexTotal(stAt(i, st))) });
      var over = PM && !track ? 0 : overBudget(i, st);
      if (over) items.push({ name:'Over budget', amount: -over });
      (PLAN.oneOffs||[]).forEach(function(o){
        if (o.month === m.key) items.push({ name:o.name, amount:o.amount });
      });
      if (st.gem === m.key) items.push({ name:'Gemeente', amount: -PLAN.gemeente.amount });
      extrasFor(m, st, items);
    }
    items.forEach(function(it){ bal += it.amount; });
    bal = bridgeIn(m, bal, items);
    /* Once a month is over, the bank says where it really ended; the track goes on from there. */
    var me = PM && track ? monthEnd(i) : null;
    if (me){ var diff = cents(me.real - bal); if (diff) items.push({ name:'Month-end check', amount: diff, real: me.real }); bal = me.real; }
    M.push({ key:m.key, label:m.label, items:items, bal:bal, bridged: bridgedIn(items), checked: !!me });
  });

  var by = {};
  M.forEach(function(m){ by[m.key] = m; });
  return { M:M, by:by, monthly:monthly, subsT:subsT, end:M[M.length-1].bal, first:first };
}
/* The bridge covers one month (bridge.month) and no more than bridge.max: only what
   it takes to bring that month back to zero, or all of bridge.max when bridge.full
   (an agreed top-up). A month still below zero is not covered. */
function bridgeIn(m, bal, items){
  var b = PLAN.bridge || {};
  if (m.key !== b.month || (bal >= 0 && !b.full)) return bal;
  var amt = cents(b.full ? b.max : b.max ? Math.min(-bal, b.max) : -bal);
  items.push({ name: b.label, amount: amt, bridge: true });
  return bal + amt;
}
function bridgedIn(items){
  var x = items.filter(function(it){ return it.bridge; })[0];
  return x ? x.amount : 0;
}
function afterKey(key, from){
  var order = PLAN.months.map(function(m){ return m.key; });
  return order.indexOf(key) > order.indexOf(from);
}


/* ─────────────────────────── sync ─────────────────────────── */

function cacheKey(){ return 'runway-cache-' + CODE; }
function outboxKey(){ return 'runway-outbox-' + CODE; }
function saveCache(state){
  store.set(cacheKey(), { plan:PLAN, state:state, rev:REMOTE.rev, sig:REMOTE.sig, by:REMOTE.by, updated:REMOTE.updated, spends:SPENDS, manual:MANUAL, asks:ASKS, recalc:RECALC,
    bank:BANKINFO });   // that there is a bank, so a locked phone with no signal still says Locked
}

function applyRemote(data){
  PLAN = data.plan;
  CUR = PLAN.currency || '€';
  BASE = defaults(PLAN);
  REMOTE = { rev: data.rev||0, sig: data.sig||null, by: data.by||null, updated: data.updated||null };
  var incoming = data.state ? Object.assign({}, BASE, data.state) : Object.assign({}, BASE);
  S = incoming;
  SPENDS = Array.isArray(data.spends) ? data.spends : [];
  MANUAL = data.manual && typeof data.manual === 'object' ? data.manual : {};
  ASKS = Array.isArray(data.asks) ? data.asks : [];
  RECALC = data.recalc && typeof data.recalc === 'object' ? data.recalc : {};
  if (data.bank) BANKINFO = data.bank;
  MATCH = null; CL = null;
  saveCache(data.state);
}

/* ── spend writes: queued first, sent in order, kept until the Worker says yes ── */

function saveOutbox(){ store.set(outboxKey(), OUTBOX); }
function newId(){
  var s = '';
  while (s.length < 12) s += Math.random().toString(36).slice(2);
  return s.slice(0, 12);
}
function queueSpend(spend, by){
  OUTBOX.push({ op:'put', spend:spend, by: by === undefined ? (ME || null) : by });
  saveOutbox();
  flush();
}
function queueDelete(id){
  OUTBOX.push({ op:'del', id:id });
  saveOutbox();
  flush();
}

async function flush(){
  if (sending || !OUTBOX.length) return;
  sending = true;
  if (PLAN) render();
  while (OUTBOX.length){
    var op = OUTBOX[0], res = null;
    try {
      res = op.op === 'put'
        ? await apiFetch('/api/spend/' + CODE, {
            method:'POST', headers:{'Content-Type':'application/json'},
            body: JSON.stringify({ by: op.by, spend: { id:op.spend.id, d:op.spend.d, cat:op.spend.cat, dir:op.spend.dir, amt:op.spend.amt, note:op.spend.note || '' } })
          }, T_WRITE)
        : await apiFetch('/api/spend/' + CODE + '/' + op.id, {
            method:'DELETE', headers:{'Content-Type':'application/json'},
            body: JSON.stringify({ by: ME || null })
          }, T_WRITE);
    } catch(e){ res = null; }
    if (!res || res.status >= 500 || res.status === 429){ sendFailed = true; break; }
    var out = res.ok ? await res.json().catch(function(){ return null; }) : null;
    /* A 4xx will not get better by retrying; it leaves the queue, and says so. */
    if (!res.ok && op.op === 'put') refused++;
    if (OUTBOX[0] === op) OUTBOX.shift();
    saveOutbox();
    if (out && out.ok){
      if (op.op === 'put' && out.spend){
        SPENDS = SPENDS.filter(function(s){ return s.id !== out.spend.id; }).concat([out.spend]);
      } else if (op.op === 'del'){
        SPENDS = SPENDS.filter(function(s){ return s.id !== op.id; });
      }
      saveCache(stateForCache());
    }
    sendFailed = false;
  }
  sending = false;
  if (PLAN) render();
}
function stateForCache(){ var c = store.get(cacheKey()); return c ? c.state : null; }

/* One line about writes still on this phone, or '' when there are none. */
function sendStatus(){
  var n = OUTBOX.length;
  if (refused) return { warn:true, text: refused === 1 ? 'One spend was refused and not saved.' : refused + ' spends were refused and not saved.' };
  if (!n) return unreached ? { warn:true, text:'Could not reach the plan · will retry' } : null;
  if (sending && !sendFailed) return { warn:false, text:'saving…' };
  return { warn:true, text: (n === 1 ? '1 change' : n + ' changes') + ' not sent yet · will retry' };
}

/* True while what is on screen is the phone's own copy because the Worker could not
   be reached; the status line under the figure says so until a read works again. */
var unreached = false;
async function pull(){
  var res;
  try { res = await apiFetch('/api/plan/' + CODE, { cache:'no-store' }, T_READ); }
  catch(e){ unreached = true; throw new Error('could not reach the plan'); }
  if (!res.ok){
    if (res.status !== 404) unreached = true;
    throw new Error(res.status === 404 ? 'no plan for this code' : 'could not reach the plan');
  }
  var data = await res.json();
  unreached = false;
  return data;
}

async function poll(){
  if (document.hidden) return;
  if (OUTBOX.length) await flush();
  if (dirty || askBusy) return;
  var was = unreached;
  try {
    var data = await pull();
    var bankMoved = false;
    if (data.bank){
      BANKINFO = data.bank;
      if (bankKey && data.bank.rev !== BANKREV){ BANKREV = data.bank.rev; bankMoved = await pullBank(); }
      if (bankMoved) saveCache(stateForCache());
    }
    /* The Worker sends one rev per document as sig; the sum alone can come round to a value already seen. */
    if (data.sig ? data.sig === REMOTE.sig : (data.rev||0) === REMOTE.rev){ if (bankMoved){ render(); } else if (was) render(); return; }
    var newAsk = askNews(data.asks || []);
    if ((data.by && data.by !== ME) || newAsk) SFX.incoming();
    applyRemote(data);
    render();
    motherCheck();
    recalcCheck();
  } catch(e){ /* stay on what we have, and say so once */ if (!was && unreached) render(); }
}

function push(){
  dirty = true;
  render();
  clearTimeout(pushTimer);
  pushTimer = setTimeout(async function(){
    var body = { by: ME || null, state: {
      sept:S.sept, salary:S.salary, gem:S.gem, subs:S.subs
    }};
    PLAN.flex.forEach(function(f){ body.state[f.id] = S[f.id]; });
    (PLAN.extras||[]).forEach(function(e){ body.state[e.id] = S[e.id]; });
    try {
      var res = await apiFetch('/api/state/' + CODE, {
        method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)
      }, T_WRITE);
      if (res.ok){
        var out = await res.json();
        REMOTE = { rev: out.rev, sig: null, by: ME || null, updated: out.updated };
      }
    } catch(e){ /* it will go up on the next change */ }
    dirty = false;
    saveCache(body.state);
    render();
  }, 700);
}

async function resetAll(){
  S = Object.assign({}, BASE);
  render();
  try {
    var res = await apiFetch('/api/state/' + CODE, {
      method:'DELETE', headers:{'Content-Type':'application/json'},
      body: JSON.stringify({ by: ME || null })
    }, T_WRITE);
    if (res.ok){ var out = await res.json(); REMOTE = { rev: out.rev, sig: null, by: ME||null, updated: out.updated }; }
  } catch(e){}
  render();
}

/* ─────────────────────────── the bank ───────────────────────────
   Balances and booked payments from the connected banks, read through the Worker
   behind a PIN. Plan and state need only the link; this needs the key a phone gets
   by entering the PIN once. Without it the app works exactly as before.

   Every payment falls in one bucket: bills (a payee matching the plan's fixed costs
   or subscriptions), debt payments (matching its loans), one-offs (only by a rule
   or a person's choice), everyday (everything else). Money in is its own thing,
   unless someone moves it into a bucket, where it counts as a refund. A person's
   choice for one payment beats a payee rule, which beats the plan. The bank is the
   record: amounts and dates are never edited here. */

var BANK = null;                              // { conns, synced, rev, tx:{list}, tags:{pay,payee} }
var BANKINFO = { pin:false, conns:0, rev:0 };  // from the plan GET, needs no PIN
var BANKREV = -1;
var bankKey = null;
var bankMsg = '';
var payFilter = { b:'all', q:'', m:null };
var CL = null;                                 // classified payments, rebuilt when BANK changes

var BUCKETS = [['everyday','Everyday'],['bills','Bills'],['debt','Debt payments'],['oneoff','One-offs']];
function bucketLabel(b){
  if (b === 'in') return 'Money in';
  if (b === 'save') return 'To savings';
  if (b === 'check') return 'To sort';
  if (b === 'back') return 'Paid back';
  var x = BUCKETS.filter(function(p){ return p[0] === b; })[0];
  return x ? x[1] : b;
}

function bankKeyName(){ return 'runway-bankkey-' + CODE; }
function bankCacheName(){ return 'runway-bank-' + CODE; }
function hasBank(){ return !!(BANK && BANK.conns && BANK.conns.length); }

/* How long a sync may take: the Worker asks the bank for each account's balance and
   then its payments, one after the other, and gives each call 25 s (worker/src/eb.js).
   Two calls an account, and 15 s for the Worker's own reading and writing. */
function syncLimit(bank){
  var n = 0;
  ((bank && bank.conns) || []).forEach(function(c){ n += (c.accounts || []).length; });
  return Math.max(1, n) * 2 * 25000 + 15000;
}
/* No answer came to a write (the limit passed, or the connection dropped): it may
   have landed all the same. look() reads the plan again, without putting it on
   screen; the *Landed functions say whether the write is in what came back. A write
   that is there counts as saved; one that is not lands in its usual "did not save",
   and sending it again is safe: the Worker keys every one of them by id. */
function look(){ return pull().catch(function(){ return null; }); }
function askLanded(d, id, answered){
  var a = ((d && d.asks) || []).filter(function(x){ return x && x.id === id; })[0];
  return a && (!answered || a.a) ? a : null;
}
function gone(list, id){ return Array.isArray(list) && !list.some(function(x){ return x && x.id === id; }); }
function manualLanded(d, id, bal, asOf){
  var m = d && d.manual && d.manual[id];
  return !!m && m.bal === bal && m.asOf === asOf;
}
/* One tag change as the Worker's tags now have it (the same fields applyTag sets). */
function tagHolds(tg, body){
  tg = tg || {};
  if (typeof body.acct === 'string'){
    var ac = (tg.acct || {})[body.acct];
    return (ac ? ac.p : null) === body.pocket;
  }
  if (typeof body.paid === 'string') return !!(tg.paid || {})[body.paid] === !!body.on;
  if (typeof body.payee === 'string'){
    var r = (tg.payee || {})[payeeKey(body.payee)];
    return (r ? r.b : null) === body.b;
  }
  var t = (tg.pay || {})[body.id] || {};
  if ('b' in body && (t.b || null) !== body.b) return false;
  return ['ns','hide','flag'].every(function(f){ return !(f in body) || !!t[f] === !!body[f]; });
}
async function bankFetch(path, opts){
  opts = opts || {};
  var headers = { 'Content-Type':'application/json' };
  if (bankKey) headers['X-Runway-Key'] = bankKey;
  var res = await apiFetch(path, {
    method: opts.method || 'GET', headers: headers, cache:'no-store',
    body: opts.body ? JSON.stringify(opts.body) : undefined
  }, opts.ms || (opts.method && opts.method !== 'GET' ? T_WRITE : T_READ));
  var data = await res.json().catch(function(){ return null; });
  /* The key was withdrawn (the PIN changed, or this phone was forgotten). */
  if (res.status === 401 && data && data.locked) dropBank();
  return { ok: res.ok, status: res.status, data: data };
}
function dropBank(){
  bankKey = null; BANK = null; CL = null; BANKREV = -1;
  store.set(bankKeyName(), null);
  store.set(bankCacheName(), null);
}
function setBank(data){
  BANK = data; CL = null;
  store.set(bankCacheName(), data);
}
async function pullBank(){
  if (!bankKey) return false;
  try {
    var r = await bankFetch('/api/bank/' + CODE);
    if (r.ok && r.data){ setBank(r.data); bankFresh = true; setTimeout(postWatch, 0); setTimeout(postClerk, 0); setTimeout(quietCheck, 300); return true; }
  } catch(e){}
  return false;
}

/* A card payment is booked a day or three after it was made (a Saturday's shopping lands
   on Monday). The bank's text carries the day it was made, dd.mm.yy/hh:mm; that is the
   day it counts on, so it falls in the month it was spent. bd keeps the booking day. */
var CARD_DAY = /(?:^|[ ,])(\d{2})\.(\d{2})\.(\d{2})\/\d{2}[.:]\d{2}/, txMemo = { src:null, list:[] };
function cardDay(t){
  if (!(t.amt < 0) || t.own) return null;
  var m = String(t.desc || '').match(CARD_DAY);
  if (!m) return null;
  var d = '20' + m[3] + '-' + m[2] + '-' + m[1], gap = daysFrom(d, t.d);
  return gap > 0 && gap <= 7 ? d : null;
}
function txList(){
  var src = (BANK && BANK.tx && BANK.tx.list) || [];
  if (txMemo.src !== src) txMemo = { src: src, list: src.map(function(t){
    var d = cardDay(t);
    return d ? Object.assign({}, t, { d: d, bd: t.d }) : t;
  }) };
  return txMemo.list;
}
function tags(){ return (BANK && BANK.tags) || { pay:{}, payee:{} }; }

/* Same normalising as the Worker's payeeKey: lower case, letters only, and for a
   rule key only the first three words, so a branch number does not make a new payee. */
function normText(s){
  return String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z ]+/g, ' ').trim().split(/\s+/).filter(Boolean);
}
function payeeKey(s){ return normText(s).slice(0, 3).join(' '); }
function payeeOf(t){ return t.who || t.desc || ''; }
/* The rule key as words a person reads: "albert heijn" → "Albert Heijn". */
function payeeName(s){
  return payeeKey(s).replace(/\b[a-z]/g, function(c){ return c.toUpperCase(); });
}

/* The plan's own hints: fixed costs and kept subscriptions are bills, loans are debt
   payments. An item can name its payee (`payee`, a string or a list); otherwise its
   name is tried. Plan rules (`bank.rules`) come first. Words match whole. */
var MATCH = null;
function itemTerms(x){
  var t = x.payee || x.name;
  return (Array.isArray(t) ? t : [t]).map(function(s){ return normText(s).join(' '); })
    .filter(function(s){ return s.length >= 3; });
}
function matchers(){
  if (MATCH && MATCH.plan === PLAN) return MATCH.list;
  var list = [], terms = itemTerms;
  ((PLAN.bank && PLAN.bank.rules) || []).forEach(function(r){ list.push({ terms: terms({ payee:r.match }), b:r.b }); });
  (PLAN.fixed || []).forEach(function(x){ list.push({ terms: terms(x), b:'bills' }); });
  (PLAN.subs || []).filter(function(s){ return !s.cancelled; }).forEach(function(x){ list.push({ terms: terms(x), b:'bills' }); });
  (PLAN.loans || []).forEach(function(x){ list.push({ terms: terms(x), b:'debt' }); });
  MATCH = { plan: PLAN, list: list };
  return list;
}

/* Money put aside is not spending: an ABN spaarrekening, Direct Sparen, a Revolut
   vault or pocket. Matched on the payee and the description, whole words. */
var SAVINGS = /(^| )(spaar[a-z]*|sparen|direct sparen|savings?|vaults?|pockets?|deposito|vermogen[a-z]*)( |$)/;
/* A hand-entered savings account can name its IBAN (`bank.manual[].iban`): money moved
   to or from it is savings whatever the bank calls it. ABN names the way back from
   savings after the owner, not "Direct Savings", so without this it read as money in,
   and the month-end check missed what left savings on the 1st to 3rd. */
function toSavingsAcct(t){
  var desc = String(t.desc || '').replace(/\s+/g, '').toUpperCase();
  return ((PLAN.bank && PLAN.bank.manual) || []).some(function(m){
    var ib = String(m.iban || '').replace(/\s+/g, '').toUpperCase();
    return ib.length >= 8 && desc.indexOf(ib) > -1;
  });
}
/* A payment this big that nothing recognises is not everyday spending until someone
   says so: it waits in To sort and counts nowhere. */
/* Cash out of a machine: ABN writes GEA or Geldautomaat, Revolut "Cash withdrawal". */
var ATM = /(^| )(gea|geldautomaat|geldopname|atm|cash withdrawal)( |$)/;
var TIKKIE_IN = /(^| )(aab inz tikkie|tikkie)( |$)/;
function bigAmount(){ return (PLAN.bank && PLAN.bank.big) || 500; }

/* A bill whose payee the bank names differently is still the bill when the amount is
   the plan's: to the cent below €200 (a dinner can cost €51, the phone bill is €51.00
   every month), within 2% from €200 up (rent and loans move a little with indexing). */
function amountMatch(out){
  if (!(out > 0)) return null;
  var best = null;
  [['bills', PLAN.fixed || []], ['debt', PLAN.loans || []], ['bills', (PLAN.subs || []).filter(function(x){ return !x.cancelled; })]].forEach(function(g){
    g[1].forEach(function(x){
      var a = Number(x.amount) || 0;
      if (a < 10) return;
      var d = Math.abs(out - a), ok = a < 200 ? d < 0.005 : d <= a * 0.02;
      if (ok && (!best || d < best.d)) best = { b: g[0], name: x.name, d: d };
    });
  });
  return best;
}
function fromOther(words){
  var w = normText(PLAN.people && PLAN.people.other)[0];
  return !!w && (' ' + words + ' ').indexOf(' ' + w + ' ') > -1;
}
function classify(t){
  var tg = tags(), tag = tg.pay[t.id] || {}, rule = tg.payee[payeeKey(payeeOf(t))] || null;
  var c = { t:t, tag:tag, rule:rule, hidden: !!tag.hide, ns: !!(tag.ns || t.own), own: !!t.own, flag: !!tag.flag };
  if (tag.b){ c.b = tag.b; c.src = 'tag'; }
  else if (rule){ c.b = rule.b; c.src = 'payee'; }
  else {
    var words = normText(t.who + ' ' + (t.desc || '')).join(' ');
    var hay = ' ' + words + ' ';
    if (SAVINGS.test(words) || toSavingsAcct(t)){ c.b = 'save'; c.src = 'auto'; c.ns = true; }
    /* A Tikkie paid to him is someone paying back their share of a dinner or a round:
       it comes off everyday spending, like a refund. */
    else if (t.amt > 0 && TIKKIE_IN.test(words)){ c.b = 'everyday'; c.src = 'auto'; }
    /* So is a small amount from the other person (the top-up is far bigger). */
    else if (t.amt > 0 && t.amt < 100 && fromOther(words)){ c.b = 'everyday'; c.src = 'auto'; }
    else if (t.amt > 0){ c.b = 'in'; c.src = 'auto'; }
    else {
      var m = matchers().filter(function(x){
        return x.terms.some(function(w){ return hay.indexOf(' ' + w + ' ') > -1; });
      })[0];
      var am = m ? null : amountMatch(-t.amt);
      if (m){ c.b = m.b; c.src = 'plan'; }
      else if (am){ c.b = am.b; c.src = 'amount'; c.item = am.name; }
      else if (-t.amt >= bigAmount()){ c.b = 'check'; c.src = 'auto'; }
      else { c.b = 'everyday'; c.src = 'auto'; }
    }
  }
  /* What it takes from a bucket: a debit adds, a credit moved into a bucket is a refund.
     Money in, savings and big payments still to sort count nowhere. */
  c.counts = !c.hidden && !c.ns && c.b !== 'in' && c.b !== 'save' && c.b !== 'check' && c.b !== 'back';
  c.out = -t.amt;
  c.atm = t.amt < 0 && (t.mcc === '6011' || ATM.test(normText(t.who + ' ' + (t.desc || '')).join(' ')));
  c.pocket = pocketOfAcct(t.k);
  return c;
}
function classified(){
  if (!CL){ CL = txList().map(classify); markBounces(CL); markMoves(CL); }
  return CL;
}
/* A direct debit that came back: the same amount booked back onto the same account
   within two weeks, from the same payee (or with storno words), for a bill. Neither
   leg counts; the bill is open again. The Worker's watch.js finds them the same way. */
var STORNO = /(^| )(storno|stornering|terugboeking|teruggeboekt|teruggestort|retour|reversal|reversed|returned|rejected|geweigerd|onvoldoende saldo)( |$)/;
function markBounces(list){
  list.forEach(function(cr){
    if (!(cr.t.amt > 0) || cr.own) return;
    var storno = STORNO.test(normText(cr.t.who + ' ' + (cr.t.desc || '')).join(' '));
    var pk = payeeKey(payeeOf(cr.t)), c100 = Math.round(cr.t.amt * 100);
    var db = list.filter(function(d){
      if (!(d.t.amt < 0) || d.own || d.bounced || d.t.k !== cr.t.k || Math.round(-d.t.amt * 100) !== c100) return false;
      var g = daysFrom(d.t.d, cr.t.d);
      if (g < 0 || g > 14) return false;
      var bill = d.b === 'bills' || d.b === 'debt' || d.b === 'oneoff';
      return pk && payeeKey(payeeOf(d.t)) === pk ? bill || storno : storno && bill;
    })[0];
    if (!db) return;
    db.bounced = cr.t.id; db.counts = false; cr.reverses = db.t.id;
  });
}
/* Someone said "savings" of both halves of one transfer between two connected accounts
   (the bank took days over it, so the Worker did not pair them). That money never was in
   savings: neither half may move the typed-in balance. A payment that names the savings
   account itself is never one of these. */
function markMoves(list){
  var said = list.filter(function(c){ return c.b === 'save' && c.src !== 'auto' && !c.own && !c.hidden && !toSavingsAcct(c.t); });
  said.forEach(function(d){
    if (!(d.t.amt < 0)) return;
    var cr = said.filter(function(c){
      if (!(c.t.amt > 0) || c.moved || c.t.k === d.t.k || Math.round(c.t.amt * 100) !== Math.round(-d.t.amt * 100)) return false;
      var g = daysFrom(d.t.d, c.t.d);
      return g >= 0 && g <= 7;
    })[0];
    if (cr) d.moved = cr.moved = true;
  });
}
/* The pockets: an account (by key) that holds the money for one everyday budget.
   Linked on the Bank screen, kept in tags.acct, so they sit behind the PIN too. */
function pocketOfAcct(k){
  var a = (tags().acct || {})[k];
  return a && PLAN.flex.some(function(f){ return f.id === a.p; }) ? a.p : null;
}
function pocketAcct(flexId){
  var ac = tags().acct || {}, k = Object.keys(ac).filter(function(x){ return ac[x].p === flexId; })[0];
  return k ? accountOf(k) : null;
}

/* Payments counted in month i; month 0 only from PLAN.asOf, like spendsIn(). */
function bankIn(i){
  if (!hasBank()) return [];
  return classified().filter(function(c){
    return monthIndexOf(c.t.d) === i && (i > 0 || c.t.d >= PLAN.asOf);
  });
}
function bucketSum(list, b){
  return cents(list.reduce(function(s, c){ return s + (c.counts && c.b === b ? c.out : 0); }, 0));
}

function accountOf(k){
  var out = null;
  ((BANK && BANK.conns) || []).forEach(function(c){
    (c.accounts || []).forEach(function(a){ if (a.k === k) out = { bank:c.bank, conn:c, a:a }; });
  });
  return out;
}
function bankShort(name){ return String(name || '').replace(/\s+(Bank|N\.?V\.?|UAB)$/i, ''); }
/* Accounts the bank sync cannot see, entered by hand in the plan (bank.manual). */
/* The plan lists the hand-entered accounts; a balance typed in the app replaces the
   plan's figure until the owner seeds a newer one. */
function manualAccounts(){
  return ((PLAN && PLAN.bank && PLAN.bank.manual) || []).map(function(m){
    var o = m.id && MANUAL[m.id];
    return o && (!m.asOf || o.asOf >= m.asOf) ? Object.assign({}, m, { bal:o.bal, asOf:o.asOf, by:o.by || null }) : m;
  });
}
/* A hand-entered savings balance moves with the transfers the bank shows after its
   date: money put aside at the same bank adds to it, money taken out of savings into
   a connected account comes off it. Otherwise a standing order out of savings would
   be counted twice, once in each account. */
function savingsMoves(m, until){
  if (!hasBank() || !m.asOf) return 0;
  var bank = String(m.bank || '').toLowerCase();
  return cents(classified().reduce(function(t, c){
    if (c.b !== 'save' || c.own || c.moved || c.hidden || c.t.d <= m.asOf || (until && c.t.d > until)) return t;
    var a = accountOf(c.t.k);
    if (bank && (!a || bankShort(a.bank).toLowerCase().indexOf(bankShort(bank).toLowerCase()) !== 0)) return t;
    return t - c.t.amt;
  }, 0));
}
function manualBal(m){ return cents(Number(m.bal) + savingsMoves(m)); }
/* Each hand-entered account is a row to tap: it opens a sheet to type today's balance. */
function inTheBank(){
  var sum = 0, n = 0;
  manualAccounts().forEach(function(m){ if (Number.isFinite(Number(m.bal))){ sum += manualBal(m); n++; } });
  ((BANK && BANK.conns) || []).forEach(function(c){
    (c.accounts || []).forEach(function(a){
      if (a.bal !== null && a.bal !== undefined && (!a.cur || a.cur === 'EUR')){ sum += a.bal; n++; }
    });
  });
  return n ? cents(sum) : null;
}
/* A consent ends; a week before, the bank row says so. */
function consentNote(c){
  if (c.status === 'expired') return { warn:true, text:'Needs reconnecting' };
  if (c.status === 'error') return { warn:true, text:'Last sync failed' + (c.err === 'rate_limited' ? ': the bank asked to wait' : '') };
  if (c.until){
    var days = Math.floor((Date.parse(c.until) - Date.now()) / 864e5);
    if (days <= 7) return { warn:true, text:'Access ends ' + shortDate(c.until.slice(0, 10)) + ' · reconnect to keep it' };
    return { warn:false, text:'Access until ' + shortDate(c.until.slice(0, 10)) };
  }
  return { warn:false, text:'' };
}

/* ── tags: a change shows at once, goes to the Worker, and can be undone ── */

function applyTag(body){
  var tg = BANK.tags = BANK.tags || { pay:{}, payee:{} };
  tg.pay = tg.pay || {}; tg.payee = tg.payee || {};
  var by = ME || null, at = new Date().toISOString();
  if (typeof body.acct === 'string'){
    var ac = tg.acct = tg.acct || {};
    if (body.pocket === null) delete ac[body.acct];
    else {
      Object.keys(ac).forEach(function(k){ if (ac[k].p === body.pocket) delete ac[k]; });
      ac[body.acct] = { p: body.pocket, by: by, at: at };
    }
  } else if (typeof body.paid === 'string'){
    tg.paid = tg.paid || {};
    if (body.on) tg.paid[body.paid] = { by: by, at: at }; else delete tg.paid[body.paid];
  } else if (typeof body.payee === 'string'){
    var p = payeeKey(body.payee);
    if (body.b === null) delete tg.payee[p]; else tg.payee[p] = { b: body.b, by: by, at: at };
  } else {
    var cur = Object.assign({}, tg.pay[body.id] || {});
    delete cur.by; delete cur.at;
    if ('b' in body){ if (body.b === null) delete cur.b; else cur.b = body.b; }
    ['ns','hide','flag'].forEach(function(f){ if (f in body){ if (body[f]) cur[f] = 1; else delete cur[f]; } });
    if (Object.keys(cur).length) tg.pay[body.id] = Object.assign(cur, { by: by, at: at });
    else delete tg.pay[body.id];
  }
  CL = null;
}
/* The body that puts one payment's tag, or one payee rule, back as it is now. */
function undoFor(body){
  var tg = tags();
  if (typeof body.acct === 'string'){
    var was = (tg.acct || {})[body.acct];
    return { acct: body.acct, pocket: was ? was.p : null };
  }
  if (typeof body.paid === 'string') return { paid: body.paid, on: handPaid(body.paid) };
  if (typeof body.payee === 'string'){
    var r = tg.payee[payeeKey(body.payee)];
    return { payee: body.payee, b: r ? r.b : null };
  }
  var t = tg.pay[body.id] || {};
  return { id: body.id, b: t.b || null, ns: !!t.ns, hide: !!t.hide, flag: !!t.flag };
}
async function tagWrite(bodies){
  if (!BANK) return;
  var back = bodies.map(undoFor).reverse();
  bodies.forEach(applyTag);
  store.set(bankCacheName(), BANK);
  render();
  for (var i = 0; i < bodies.length; i++){
    var r = null;
    try { r = await bankFetch('/api/tag/' + CODE, { method:'POST', body: Object.assign({ by: ME || null }, bodies[i]) }); }
    catch(e){ r = null; }
    /* No answer: read the bank again. If the change is in it, it was saved; the
       changes still to send go back on top of what came in, and on it goes. */
    if (!r && (await pullBank()) && tagHolds(tags(), bodies[i])){
      bodies.slice(i + 1).forEach(applyTag);
      store.set(bankCacheName(), BANK);
      render();
      continue;
    }
    if (!r || !r.ok){
      /* Put the screen back the way the Worker has it. */
      back.forEach(applyTag);
      SFX.no();
      await pullBank();
      UI.say('That change did not save. Try again.');
      render();
      return;
    }
  }
}

/* ── PIN ── */

var pinDraft = null;   // { mode:'unlock'|'set'|'confirm'|'change', digits:'', first:'', err:'', then:null }

function openPin(mode, then){
  pinDraft = { mode: mode, digits:'', first:'', err:'', then: then || null };
  openSheet('pin');
}
function pinKey(k){
  if (!pinDraft) return;
  if (k === 'del') pinDraft.digits = pinDraft.digits.slice(0, -1);
  else if (/^\d$/.test(k) && pinDraft.digits.length < 8) pinDraft.digits += k;
  pinDraft.err = '';
  render();
}
async function pinSubmit(){
  var d = pinDraft, p = d.digits;
  if (p.length < 4){ d.err = 'Four to eight digits.'; return render(); }
  if (d.mode === 'set' || d.mode === 'change'){
    d.first = p; d.digits = ''; d.mode = d.mode === 'set' ? 'confirm' : 'confirm-change';
    return render();
  }
  if ((d.mode === 'confirm' || d.mode === 'confirm-change') && p !== d.first){
    d.digits = ''; d.first = ''; d.mode = d.mode === 'confirm' ? 'set' : 'change';
    d.err = 'Those did not match. Choose it again.';
    SFX.no();
    return render();
  }
  d.err = 'checking…'; render();
  var path = d.mode === 'unlock' ? '/api/unlock/' : '/api/pin/';
  var r;
  try { r = await bankFetch(path + CODE, { method:'POST', body:{ pin: p, by: ME || null } }); }
  catch(e){ d.err = 'Could not reach the Worker.'; d.digits = ''; return render(); }
  if (r.ok && r.data && r.data.key){
    bankKey = r.data.key;
    store.set(bankKeyName(), bankKey);
    SFX.ok();
    var then = d.then;
    closeSheet();
    await pullBank();
    if (then) then();
    render();
    return;
  }
  d.digits = '';
  SFX.no();
  if (r.status === 423) d.err = 'Too many wrong tries. Locked until ' +
    new Date(r.data.until).toLocaleString('en-GB', { weekday:'short', hour:'2-digit', minute:'2-digit' }) + '.';
  else if (r.status === 429) d.err = 'Too many tries. Wait a minute.';
  else if (r.status === 403) d.err = 'Wrong PIN. ' + r.data.left + (r.data.left === 1 ? ' try' : ' tries') + ' left.';
  else if (r.status === 409){ d.mode = 'unlock'; d.err = 'A PIN is already set. Enter it.'; }
  else if (r.status === 404 && r.data && r.data.nopin){ d.mode = 'set'; d.err = 'No PIN yet. Choose one.'; }
  else d.err = 'That did not work (' + r.status + ').';
  render();
}

/* ── connecting ── */

async function loadBanks(){
  BANKS_LIST = 'loading';
  render();
  var r = null;
  try { r = await bankFetch('/api/bank/' + CODE + '/banks?country=' + bankCountry, { ms: T_BANK }); } catch(e){}
  BANKS_LIST = r && r.ok ? r.data.banks : { error: (r && r.data && r.data.error) || 'unreachable', detail: (r && r.data && r.data.detail) || '' };
  render();
}
function clearBankMsg(){ bankMsg = ''; }
function setCountry(c){ bankCountry = c; return loadBanks(); }
async function connectBank(name, country){
  bankMsg = 'Opening ' + name + '…';
  render();
  var r = null;
  try { r = await bankFetch('/api/bank/' + CODE + '/connect', { method:'POST', ms: T_BANK, body:{ name:name, country:country, by: ME || null } }); }
  catch(e){}
  if (r && r.ok && r.data.url){ location.href = r.data.url; return; }
  bankMsg = 'Could not start: ' + ((r && r.data && (r.data.detail || r.data.error)) || 'no connection') + '.';
  render();
}
async function syncNow(){
  bankMsg = 'Syncing…';
  SFX.sync();
  render();
  var r = null;
  try { r = await bankFetch('/api/bank/' + CODE + '/sync', { method:'POST', ms: syncLimit(BANK) }); } catch(e){}
  if (r && r.ok && r.data.skipped) bankMsg = 'Synced ' + ago(r.data.synced) + '. It can sync again ten minutes after.';
  else if (r && r.ok) bankMsg = r.data.added ? r.data.added + ' new ' + (r.data.added === 1 ? 'payment.' : 'payments.') : 'Up to date.';
  else { bankMsg = 'The sync did not finish' + (r && r.data && r.data.errors && r.data.errors[0] ? ': ' + r.data.errors[0].kind.replace(/_/g, ' ') : '') + '.'; SFX.no(); }
  await pullBank();
  render();
}
async function disconnectBank(id){
  var c = (BANK.conns || []).filter(function(x){ return x.id === id; })[0];
  if (!c) return;
  var r = null;
  try { r = await bankFetch('/api/bank/' + CODE + '/disconnect', { method:'POST', ms: T_BANK, body:{ conn:id } }); } catch(e){}
  var read = await pullBank();
  /* No answer: what the Worker has now says whether the bank is gone. */
  var done = r ? r.ok : read && !((BANK && BANK.conns) || []).some(function(x){ return x.id === id; });
  bankMsg = done ? c.bank + ' is disconnected.' : 'That change did not save. Check the connection and try again.';
  if (!done) SFX.no();
  render();
}
async function forgetPhone(){
  try { await bankFetch('/api/lock/' + CODE, { method:'POST' }); } catch(e){}
  dropBank();
  render();
}

/* ─────────────────────────── nav ───────────────────────────
   The Forecast as the Nostromo's navigation screen. The plan is a course with a
   gate at the end of every month and the last month as the planet; the ship is
   where today falls, so every month the planet comes closer. Spending kept to the
   plan holds the planet in the reticle (On course); falling behind turns the ship
   off it, by more the further behind (amber Course deviation, then red Off course
   once it is €1,000 or more, or a month would go below zero that the plan keeps
   above). The route under it marks every closed month kept (■) or lost (▲). */
function navData(tk){
  if (!tk || !tk.plan.M.length) return null;
  var P = tk.plan.M, R = tk.real.M, n = P.length, ci = monthIndexOf(todayStr()) - 1, pos;
  if (ci < 0) pos = 0;
  else if (ci >= n) pos = n;
  else {
    var b = monthBounds(ci + 1), len = daysFrom(b.first, b.last) + 1;
    pos = ci + (daysFrom(b.first, todayStr()) + 0.5) / len;
  }
  var prev = 0, cells = P.map(function(m, j){
    var g = cents((R[j] ? R[j].bal : m.bal) - m.bal), dl = g - prev, lost = dl <= -25;
    prev = g;
    return { key: m.key,
      cls: j < ci ? (lost ? 'bad' : 'ok') : j === ci ? 'now' + (lost ? ' bad' : '') : '',
      mark: j < ci ? (lost ? '▲' : '■') : j === ci ? '▸' : j === n - 1 ? '○' : '·' };
  });
  var newDip = R.some(function(m, j){ return m.bal < 0 && P[j] && P[j].bal >= 0; });
  var sev = tk.state !== 'behind' ? 'on' : (tk.gap <= -1000 || newDip) ? 'off' : 'dev';
  return { p: pos / n, n: n, ci: ci, sev: sev, gap: tk.gap, ahead: tk.state === 'ahead', cells: cells,
    left: Math.max(0, n - pos), dest: P[n - 1].key, keys: P.map(function(m){ return m.key; }),
    dev: sev === 'on' ? 0 : Math.max(0.22, Math.pow(Math.min(1, -tk.gap / 1500), 0.6)) };
}


/* ─────────────────────────── the way to the salary ───────────────────────────
   plan.path is a plan by date instead of by month: what is in the bank, everything
   that still comes in or goes out in order, and the salary at the end of it. While a
   plan has one it is the forecast; the monthly forecast further up is not used.

     path: { from, start, through, paid:[ bill name ], steps:[
               { id, d | when, name, amount, payee, by, sub },        money in (+) or out (-)
               { id, from, to, name, amount, spend:true } ],          a budget for those days
             salary: { d, low, high, confirmed, after:[ step ] } }

   With the bank on this phone it runs from the plan's own start and what went in and out
   since, so a new plan starts at nothing behind: a step the bank has shown is done, and
   what is left of a budget is what still goes out. `through`: up to that day, only the
   steps count, the rest was in `start` already. Where the bank's total is not what that
   adds up to, `off` says by how much. Without the bank, the plan's own figures stand. */
function pathCalc(P, today, bal, pays, cash){
  var live = bal !== null && bal !== undefined, used = {}, run = live ? bal : P.start, plan = P.start;
  pays = live ? pays.slice().sort(function(a, b){ return a.d < b.d ? -1 : a.d > b.d ? 1 : 0; }) : [];
  function has(p, terms){ return terms.some(function(w){ return (' ' + p.words + ' ').indexOf(' ' + w + ' ') > -1; }); }
  /* What the bank has shown of one step: by its payee, or by its amount when it has none. */
  function seen(x, near){
    var want = Math.abs(x.amount), paid = 0, ids = [];
    var lo = near ? addDays(near, -4) : P.from, hi = near ? addDays(near, 12) : '9999';
    pays.forEach(function(p){
      if (used[p.id] || p.d < P.from || p.d < lo || p.d > hi || (p.amt > 0) !== (x.amount > 0) || paid >= want * 0.9) return;
      var a = Math.abs(p.amt), like = Math.abs(a - want) <= want * (x.amount > 0 ? 0.06 : 0.01);
      if (x.terms && x.terms.length ? !has(p, x.terms) && !(x.amount > 0 && like) : !like) return;
      used[p.id] = 1; paid = cents(paid + a); ids.push(p.id);
    });
    return { paid: paid, ids: ids, done: paid >= want * 0.9 };
  }
  var salary = P.salary, came = live ? pays.filter(function(p){ return p.amt >= salary.low * 0.5; })[0] : null;
  if (came) used[came.id] = 1;
  var steps = P.steps.map(function(x){ return Object.assign({}, x); });
  steps.forEach(function(x){
    if (x.spend) return;
    var s = live ? seen(x, x.d) : { paid: 0, ids: [], done: false };
    x.paid = s.paid; x.ids = s.ids; x.done = s.done;
    x.left = s.done ? 0 : cents(x.amount - (x.amount > 0 ? s.paid : -s.paid));
    x.over = s.done && x.amount < 0 ? cents(Math.max(0, s.paid + x.amount)) : 0;
    x.late = live && !x.done && !!(x.by || x.d) && today > (x.by || addDays(x.d, 3));
  });
  var after = salary.after.map(function(x){
    var y = Object.assign({}, x), whole = y.restOf && steps.filter(function(s){ return s.id === y.restOf; })[0];
    /* More paid on the first part means less left of the rest. */
    if (whole && whole.over) y.amount = cents(Math.min(0, y.amount + whole.over));
    var s = came && y.amount ? seen(y, null) : { paid: 0, done: false };
    y.done = !y.amount || s.done; y.left = y.done ? 0 : cents(y.amount + s.paid);
    return y;
  });
  steps.forEach(function(x){
    if (!x.spend) return;
    var card = 0, atm = 0, notes = 0, ids = [];
    if (live){
      pays.forEach(function(p){ if (used[p.id] || !p.everyday || p.d < x.from || p.d > x.to) return; if (p.atm) atm += -p.amt; else card += -p.amt; ids.push(p.id); });
    }
    cash.forEach(function(c){ if (c.d >= x.from && c.d <= x.to) notes += c.amt; });
    x.ids = ids; x.budget = -x.amount;
    x.spent = cents(card + notes + Math.max(0, atm - notes));
    x.rest = cents(x.budget - x.spent);
    /* What the bank still loses to these days. Cash from before the plan is spent too, but
       it does not make the bank any fuller, so it never makes the end look better. */
    x.bank = cents(x.budget - card - atm);
    x.done = today > x.to; x.now = today >= x.from && today <= x.to;
    x.left = x.done ? 0 : -Math.max(0, x.bank);
    x.days = x.done ? 0 : daysFrom(today > x.from ? today : x.from, x.to) + 1;
  });
  var low = null, first = null;
  steps.forEach(function(x){
    plan = cents(plan + x.amount); x.plan = plan;
    run = cents(run + (live ? x.left : x.amount)); x.after = run;
    if (x.done && live) return;
    if (!low || run < low.after) low = x;
    if (run < 0 && !first) first = x;
  });
  /* Money that still has to come in, and the first day it would be missed. */
  var waits = steps.filter(function(x){ return x.amount > 0 && !(live && x.done); }).map(function(x){
    var i = steps.indexOf(x), miss = steps.slice(i).filter(function(y){ return !(live && y.done) && y.after - (live ? x.left : x.amount) < 0; })[0];
    return { step: x, before: miss ? miss.d || miss.to || null : null };
  });
  var owed = cents(after.reduce(function(t, x){ return t + (live ? x.left : x.amount); }, 0));
  var end = run, gap = came || !live ? 0 : cents(end - plan);
  /* What made the difference with the plan, the rest of it in one line. */
  var why = [];
  steps.forEach(function(x){
    var d = 0;
    if (x.spend) d = x.done ? x.bank : Math.min(0, x.bank);
    else if (live && x.done) d = cents(x.amount > 0 ? x.paid - x.amount : -(x.paid + x.amount));
    if (Math.abs(d) >= 1) why.push({ name: x.name, amount: cents(d) });
  });
  var other = cents(gap - why.reduce(function(t, x){ return t + x.amount; }, 0));
  if (live && !came && Math.abs(other) >= 1) why.push({ name: 'Not in the plan', amount: other });
  return { live: live, steps: steps, after: after, salary: salary, came: came || null, end: end, planEnd: plan, gap: gap, why: Math.abs(gap) >= 1 ? why : [],
    low: low, short: first && !came ? { step: first, by: cents(-Math.min(low.after, 0)), at: low.d || low.to || low.by || salary.d } : null, waits: waits,
    fresh: { low: cents(came ? bal + owed : end + salary.low + owed), high: cents(came ? bal + owed : end + salary.high + owed) },
    phase: steps.filter(function(x){ return x.spend && x.now; })[0] || steps.filter(function(x){ return x.spend && !x.done; })[0] || null };
}
/* Up to `through` a payment is in `start` already, unless it is one of the steps. A bill
   with a payee is known by its payee only: a bus fare of about the same amount is not it. */
function pathCounts(p, steps, through){
  if (!through || p.d > through) return true;
  return steps.some(function(x){
    if (x.spend || (p.amt > 0) !== (x.amount > 0)) return false;
    var named = x.terms && x.terms.length, like = Math.abs(p.amt - x.amount) <= Math.abs(x.amount) * (x.amount > 0 ? 0.06 : 0.01);
    return named && x.terms.some(function(w){ return (' ' + p.words + ' ').indexOf(' ' + w + ' ') > -1; }) || like && (!named || x.amount > 0);
  });
}
var PATH = null;
function path(){
  if (!PLAN || !PLAN.path || !S) return null;
  var cl = hasBank() ? classified() : null, day = todayStr(), sp = allSpends();
  if (PATH && PATH.cl === cl && PATH.bank === BANK && PATH.man === MANUAL && PATH.s === S && PATH.plan === PLAN && PATH.day === day && PATH.sp === sp.length + '|' + SPENDS.length) return PATH.v;
  var P = PLAN.path, off = function(x){ return x.sub && (S.subs || []).indexOf(x.sub) < 0; };
  var ready = function(x){ return Object.assign({}, x, x.payee ? { terms: itemTerms(x) } : {}); };
  var steps = P.steps.filter(function(x){ return !off(x); }).map(ready);
  var pays = (cl || []).filter(function(c){ return !c.own && c.b !== 'save' && !c.hidden && !c.bounced && !c.reverses && c.t.d >= P.from; }).map(function(c){
    return { id: c.t.id, d: c.t.d, amt: c.t.amt, words: normText(c.t.who + ' ' + (c.t.desc || '')).join(' '), everyday: c.b === 'everyday' && c.counts, atm: c.atm };
  }).filter(function(p){ return pathCounts(p, steps, P.through); });
  var bank = cl ? inTheBank() : null, base = bank === null ? null : cents(pays.reduce(function(t, p){ return t + p.amt; }, P.start));
  var v = pathCalc(Object.assign({}, P, { steps: steps,
      salary: Object.assign({}, P.salary, { after: P.salary.after.filter(function(x){ return !off(x); }).map(ready) }) }),
    day, base, pays, sp.filter(function(s){ return !isIn(s); }));
  v.off = base === null || v.came ? 0 : cents(bank - base);
  /* Paid by hand: off the list, but the money stays reserved until the bank shows it. */
  v.steps.forEach(function(x){ if (!x.spend && x.amount < 0 && !x.done && handPaid('step|' + x.id)){ x.hand = true; x.late = false; } });
  PATH = { cl: cl, bank: BANK, man: MANUAL, s: S, plan: PLAN, day: day, sp: sp.length + '|' + SPENDS.length, v: v };
  return v;
}
/* The flight on the same scene: a gate a week, the planet is the day of the salary. */
function pathNav(R){
  var P = PLAN.path, day = todayStr(), all = Math.max(1, daysFrom(P.from, P.salary.d)), gone = Math.max(0, daysFrom(P.from, day)), togo = Math.max(0, all - gone);
  var n = Math.max(2, Math.round(all / 7)), p = R.came ? 1 : Math.min(0.97, gone / all), keys = [], cells = [], at = '';
  for (var j = 0; j < n; j++) keys.push(shortDate(addDays(P.from, Math.round((j + 1) * all / n))));
  R.steps.forEach(function(x){
    var d = x.d || x.to; if (!d || (x.spend && d !== P.salary.d)) return;
    var c = cells[cells.length - 1], low = x.after < 0 && !(R.live && x.done), done = R.came || (R.live ? x.done : d < day);
    if (d !== at){ c = { key: String(ymdParts(d)[2]), d: d, done: true, low: false }; cells.push(c); at = d; }
    c.done = c.done && done; c.low = c.low || low;
  });
  var next = cells.filter(function(c){ return !c.done; })[0];
  cells = cells.map(function(c, i){ return { key: c.key, d: c.d, cls: c.low ? 'bad' : c === next ? 'now' : c.done ? 'ok' : '', mark: c.low ? '▲' : c.done ? '■' : c === next ? '▸' : i === cells.length - 1 ? '○' : '·' }; });
  var sev = R.short ? 'off' : R.gap <= -25 ? 'dev' : 'on';
  return { p: p, n: n, ci: Math.min(n - 1, Math.floor(p * n)), sev: sev, gap: R.gap, ahead: R.gap >= 25, cells: cells, left: n * (1 - p), dest: shortDate(P.salary.d), keys: keys, days: togo,
    dev: sev === 'on' ? 0 : Math.max(0.22, Math.pow(Math.min(1, (R.short ? Math.max(R.short.by, -R.gap) : -R.gap) / 900), 0.6)),
    say: (shortDate(P.salary.d) + (togo > 1 ? ' in ' + togo + ' days' : togo === 1 ? ' tomorrow' : ' any day')).toUpperCase() };
}

/* ─────────────────────────── quiet days ───────────────────────────
   A quiet day is a day with no everyday spending: no card payment, no cash. Bills,
   debt payments, savings and money in are not movement, so a rent day can be quiet.
   The bank is the record, so this needs the bank on this phone, and a day counts only
   once a sync has run after it ended; until then it waits (a card payment can still
   come in). Today shows the last week and the month's count; the sheet has the
   tracker for today, the month as a grid, the runs, and what the quiet days held
   back. The first time the owner opens Today after a quiet day, MOTHER offers the
   daily scan: the tracker sweeps, finds no movement, and the run counts up. Only
   quiet days are reported; a day with spending is never called out. A quiet Saturday
   and Sunday is a hypersleep weekend, with its own scan. Every quiet day also counts
   toward a crew rank that only goes up. The Worker's quiet.js sends the morning alert
   and decides a quiet day the same way; keep the two in step. */
var bankFresh = false;     // the bank came in from the Worker this visit, not from the phone's copy
function quietSeenName(){ return 'runway-quiet-seen-' + CODE; }
/* The first day the bank cannot vouch for yet, or null when a euro account has never
   synced. For each account: nothing from the day of its last good sync on (ok);
   nothing from a day whose card payments may still be on their way (a day is held
   back as many days as that weekday's card payments took to book in the last 90
   days; a weekday with none: the longest any took); nothing from the day of its
   earliest pending payment on (pend, for a week at most). The Worker's knownEdge()
   is the same rule; keep the two in step. */
function quietEdge(bank){
  var edge = null, none = false, list = (bank.tx && bank.tx.list) || [];
  (bank.conns || []).forEach(function(c){
    (c.accounts || []).forEach(function(a){
      if (a.cur && a.cur !== 'EUR') return;
      /* A copy of the bank kept from before the Worker sent ok has only the bank's own time. */
      var at = a.ok === undefined ? bank.synced : a.ok;
      if (!at || isNaN(Date.parse(at))){ none = true; return; }
      var s = ymd(new Date(at)), from = addDays(s, -90), lag = {}, top = 0;
      list.forEach(function(t){
        if (t.k !== a.k || t.d < from || !(t.amt < 0) || t.own) return;
        var m = String(t.desc || '').match(CARD_DAY);
        if (!m) return;
        var g = daysFrom('20' + m[3] + '-' + m[2] + '-' + m[1], t.d);
        if (!(g >= 0 && g <= 7)) return;
        var w = qDow(addDays(t.d, -g));
        if (!(lag[w] >= g)) lag[w] = g;
        if (g > top) top = g;
      });
      var e = s;
      for (var i = 1; i <= 7; i++){
        var w = qDow(addDays(s, -i));
        if (i <= (w in lag ? lag[w] : top)) e = addDays(s, -i);
      }
      if (a.pend && a.pend < e) e = a.pend < addDays(s, -7) ? addDays(s, -7) : a.pend;
      if (!edge || e < edge) edge = e;
    });
  });
  return none ? null : edge;
}
function quiet(){
  if (!hasBank() || !PLAN) return null;
  var today = todayStr(), by = {}, first = null;
  txList().forEach(function(t){ if (!first || t.d < first) first = t.d; });
  if (!first) return null;
  if (first < PLAN.asOf) first = PLAN.asOf;
  classified().forEach(function(c){
    if (!c.counts || c.b !== 'everyday' || !(c.out > 0)) return;
    (by[c.t.d] = by[c.t.d] || []).push(c.out);
  });
  allSpends().forEach(function(s){ if (!isIn(s)) (by[s.d] = by[s.d] || []).push(s.amt); });
  /* Scanned up to the first day the bank cannot vouch for yet; none when an account
     has never synced. */
  var edge = quietEdge(BANK) || first;
  if (edge > today) edge = today;
  function total(d){ return cents((by[d] || []).reduce(function(t, v){ return t + v; }, 0)); }
  var days = [], map = {}, run = 0, best = 0, before = 0, costs = [], all = 0, weekends = 0;
  for (var d = first; d < today; d = addDays(d, 1)){
    var x = { d: d, amt: total(d), q: !by[d], ok: d < edge };
    days.push(x); map[d] = x;
    if (!x.ok) continue;
    if (x.q){
      run++; all++; if (run > best) best = run;
      if (run >= 2 && qDow(d) === 0) weekends++;
    }
    else { if (run > before) before = run; run = 0; costs.push(x.amt); }
  }
  /* What a day with spending usually costs: the middle one, so one big day does not set it. */
  costs.sort(function(a, b){ return a - b; });
  var mid = costs.length >> 1, typical = costs.length >= 5 ? cents(costs.length % 2 ? costs[mid] : (costs[mid - 1] + costs[mid]) / 2) : null;
  var mi = monthIndexOf(today);
  function inMonth(i){
    var b = monthBounds(i), list = days.filter(function(x){ return x.ok && x.d >= b.first && x.d <= b.last; });
    return list.length ? { i: i, first: b.first, last: b.last, n: list.filter(function(x){ return x.q; }).length, of: list.length } : null;
  }
  var okd = days.filter(function(x){ return x.ok; });
  return { days: days, at: map, last: okd[okd.length - 1] || null, run: run, best: best, record: run > 0 && run > before && run >= 2,
    month: inMonth(mi) || { i: mi, first: monthBounds(mi).first, last: monthBounds(mi).last, n: 0, of: 0 }, prev: inMonth(mi - 1),
    avg: typical, total: all, weekends: weekends,
    today: { list: by[today] || [], n: (by[today] || []).length, amt: total(today) } };
}
function qDays(n){ return n + (n === 1 ? ' day' : ' days'); }
function qDow(d){ var p = ymdParts(d); return new Date(p[0], p[1] - 1, p[2]).getDay(); }
/* Crew rank: every quiet day since the start counts, and a broken run takes nothing
   away. A phone never shows a lower rank than it has shown (a late card payment can
   turn a quiet day afterwards). */
var Q_RANKS = [[0, 'Deckhand'], [5, 'Technician'], [12, 'Engineer'], [20, 'Navigator'], [30, 'Science officer'],
  [45, 'Warrant officer'], [60, 'Executive officer'], [80, 'Captain']];
function quietRankName(){ return 'runway-quiet-rank-' + CODE; }
function quietRank(Q){
  var i = 0, kept = store.get(quietRankName());
  Q_RANKS.forEach(function(r, j){ if (Q.total >= r[0]) i = j; });
  var earned = i;
  if (typeof kept === 'number' && kept > i && kept < Q_RANKS.length) i = kept;
  var nx = Q_RANKS[i + 1] || null;
  return { i: i, earned: earned, kept: typeof kept === 'number' ? kept : null, name: Q_RANKS[i][1], total: Q.total, lo: Q_RANKS[i][0],
    next: nx ? { name: nx[1], at: nx[0], need: Math.max(1, nx[0] - Q.total) } : null };
}

/* ─────────────────────────── sound ───────────────────────────
   MU-TH-UR's voice. The first tap boots her (the Nostromo boot sequence); the
   room hum under everything has its own switch and starts off. A screen coming
   up chatters. The boot grid means she is computing: a sheet opening, the
   Forecast screen, a slider let go, a fix used. Every press bips, the number
   pads beep a tone per digit, a ticked task beeps, a kept change beeps, a
   refused one buzzes; closing clicks, deleting chirps, "Back to the plan" wipes
   with a burst of data, a bank sync prints, a change from the other person
   comes in as four beeps, and a month below zero sounds the warning tone once
   a day. The sounds are clips of the film's computer audio
   in one sprite, sounds/mother.wav (the owner's choice, knowing a takedown could
   remove it). Until the sprite has loaded, or if it can't, the core sounds are
   made in Web Audio from the pitches and rates measured off it. The phone's
   silent switch is honoured where Safari allows it (audioSession "ambient"),
   the choice is kept per phone, and everything pauses while the app is hidden.
   Audio can only start from a tap, so the first tap wakes it. */
var SFX = (function(){
  var ctx = null, out = null, clipOut = null, on = store.get('runway-sound') !== false, humOn = store.get('runway-hum') === true, last = 0, armed = false;
  /* Where each clip sits in the sprite, [start, length] in seconds. A sound with
     more than one take picks one at random, so repeats don't sound canned. */
  var SPRITE = {"boot":[[0,2.08]],"hum":[[2.13,2.15]],"sheet":[[4.33,0.65],[5.03,0.65]],"screen":[[5.73,0.45],[6.23,0.45]],
    "key":[[6.73,0.045],[6.825,0.045],[6.92,0.045],[7.015,0.045]],"ok":[[7.11,0.43]],"no":[[7.59,0.27]],"incoming":[[7.91,0.95]],
    "alert":[[8.91,0.95]],"close":[[9.91,0.095]],"erase":[[10.055,0.63]],"sync":[[10.735,1.17]],"wipe":[[11.955,1.05]],"tick":[[13.055,0.155]],
    "digit":[[13.26,0.06],[13.37,0.06],[13.48,0.06],[13.59,0.06],[13.7,0.06]]};
  var LEVEL = { boot:0.16, hum:0.035, sheet:0.16, screen:0.16, key:0.12, ok:0.14, no:0.14, incoming:0.14, alert:0.15, close:0.12, erase:0.13,
    sync:0.12, wipe:0.13, tick:0.13, digit:0.12 };
  var raw = null, clips = null, decoding = false, booted = false, hum = null, hold = 0, alerted = false, wantAlert = false;
  /* The sprite is 880 KB and no part of opening the app. It is asked for once the
     page has loaded and the browser has nothing better to do, at low priority, and
     (where there is a service worker) once that is in charge, so it is kept on the
     phone and not fetched again. A first tap that comes sooner asks for it right
     then, through load(). It is decoded once the first tap has made the audio
     context; until it is in, the core sounds are made in Web Audio. */
  function fetchSprite(){
    /* Not once a newer release is in charge and this page waits to reload: the
       sprite it would get could be the newer one, cut at other places. */
    if (!raw && on && !stale){
      raw = fetch('sounds/mother.wav?v=' + VERSION, { priority:'low' }).then(function(r){ if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); });
      raw.catch(function(){ raw = null; });
    }
    return raw;
  }
  /* Resolves once a service worker is in charge of this page (it keeps the sprite),
     after 5 s without one, or at once where there is none to wait for. */
  function spriteKept(){
    var sw = 'serviceWorker' in navigator && location.protocol === 'https:' ? navigator.serviceWorker : null;
    if (!sw || sw.controller) return Promise.resolve();
    return new Promise(function(ok){
      var t = setTimeout(ok, 5000);
      sw.addEventListener('controllerchange', function(){ clearTimeout(t); ok(); }, { once:true });
    });
  }
  function spriteLater(){
    var go = function(){ spriteKept().then(function(){ fetchSprite(); }); };
    if (window.requestIdleCallback) requestIdleCallback(go, { timeout: 4000 }); else setTimeout(go, 1500);
  }
  if (document.readyState === 'complete') spriteLater(); else window.addEventListener('load', spriteLater, { once:true });
  function load(){
    if (clips || decoding || !fetchSprite()) return;
    decoding = true;
    raw.then(function(b){
      return new Promise(function(ok, no){ ctx.decodeAudioData(b.slice(0), ok, no); });
    }).then(function(b){ clips = b; boot(); }, function(){ decoding = false; });
  }
  /* take: which take to play; left out, one at random. */
  function clip(name, at, take){
    if (!clips) return 0;
    var takes = SPRITE[name], c = takes[take === undefined ? (Math.random() * takes.length) | 0 : take % takes.length];
    var src = ctx.createBufferSource(), g = ctx.createGain();
    src.buffer = clips; g.gain.value = LEVEL[name];
    src.connect(g); g.connect(clipOut);
    src.start(at || now() + 0.005, c[0], c[1]);
    return c[1];
  }
  /* MOTHER wakes: the boot sequence once a visit, then the room hum. */
  function boot(){
    if (booted || !clips || !on) return;
    booted = true;
    var d = clip('boot');
    last = now() + d;
    startHum(d);
    if (wantAlert){ alerted = true; wantAlert = false; store.set('runway-alerted', todayStr()); clip('alert', now() + d + 0.3); }
  }
  function startHum(delay){
    if (hum || !clips || !on || !humOn) return;
    var c = SPRITE.hum[0], src = ctx.createBufferSource(), g = ctx.createGain(), t = now() + (delay || 0);
    src.buffer = clips; src.loop = true; src.loopStart = c[0]; src.loopEnd = c[0] + c[1];
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(LEVEL.hum, t + 1.5);
    src.connect(g); g.connect(clipOut); src.start(t, c[0]);
    hum = src;
  }
  function stopHum(){ if (hum){ try { hum.stop(); } catch(e){} hum = null; } }
  document.addEventListener('visibilitychange', function(){
    if (!ctx) return;
    if (document.hidden) ctx.suspend(); else if (on) resume();
  });
  function wake(){
    if (!on || !armed) return null;   // before the first tap a sound would only queue up
    if (!ctx){
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      try { if (navigator.audioSession) navigator.audioSession.type = 'ambient'; } catch(e){}
      ctx = new AC();
      out = ctx.createGain(); out.gain.value = 0.11;
      var lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 5200;
      out.connect(lp); lp.connect(ctx.destination);
      clipOut = ctx.createGain(); clipOut.connect(ctx.destination);
    }
    if (ctx.state !== 'running') resume();
    load();
    return ctx;
  }
  /* iPhone: after the app has been in the background the context can be
     'interrupted' rather than suspended, and only a tap brings it back. If a tap
     can't, a fresh context takes over (the decoded sprite works in either). */
  function resume(){
    var p = null;
    try { p = ctx.resume(); } catch(e){}
    if (p && p.catch) p.catch(function(){});
  }
  function unlock(){
    if (!ctx || !on || !armed || ctx.state === 'running') return;
    var was = ctx;
    resume();
    setTimeout(function(){
      if (ctx !== was || ctx.state === 'running' || document.hidden) return;
      try { ctx.close(); } catch(e){}
      ctx = null; hum = null;
      if (wake()) startHum(0);
    }, 400);
  }
  ['touchend', 'click', 'keydown'].forEach(function(t){ document.addEventListener(t, unlock, true); });
  function tone(type, freq, t, dur, vol){
    var o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.004);
    g.gain.setValueAtTime(vol, t + dur - 0.006);
    g.gain.linearRampToValueAtTime(0, t + dur);
    o.connect(g); g.connect(out); o.start(t); o.stop(t + dur + 0.01);
  }
  var noiseBuf = null;
  function noise(t, dur, hp, vol){
    if (!noiseBuf){
      noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 0.1, ctx.sampleRate);
      var d = noiseBuf.getChannelData(0);
      for (var i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    var src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    src.buffer = noiseBuf; f.type = 'highpass'; f.frequency.value = hp;
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(f); f.connect(g); g.connect(out); src.start(t); src.stop(t + dur);
  }
  /* A buzzy pulse: a low square wave through a band that brings out its upper
     harmonics, the dry relay buzz of a 1970s terminal. */
  function buzz(t, dur, freq, vol, centre){
    var o = ctx.createOscillator(), bp = ctx.createBiquadFilter(), g = ctx.createGain();
    o.type = 'square'; o.frequency.setValueAtTime(freq, t);
    bp.type = 'bandpass'; bp.frequency.value = centre || 1250; bp.Q.value = 0.9;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.002);
    g.gain.setValueAtTime(vol, t + Math.max(0.003, dur - 0.003));
    g.gain.linearRampToValueAtTime(0, t + dur);
    o.connect(bp); bp.connect(g); g.connect(out); o.start(t); o.stop(t + dur + 0.01);
  }
  /* A gate with soft edges, for the sounds below that are not tone() or buzz(). */
  function gate(t, dur, vol){
    var g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.003);
    g.gain.setValueAtTime(vol, t + Math.max(0.004, dur - 0.005));
    g.gain.linearRampToValueAtTime(0, t + dur);
    g.connect(out);
    return g;
  }
  /* Ladder: a bright sawtooth chopped about 70 times a second. On a
     spectrogram it is the rungs of harmonics in the Nostromo boot sequence. */
  function ladder(t, dur, freq, vol){
    var o = ctx.createOscillator(), lfo = ctx.createOscillator(), depth = ctx.createGain(), chop = ctx.createGain();
    o.type = 'sawtooth'; o.frequency.value = freq;
    lfo.type = 'square'; lfo.frequency.value = 70;
    chop.gain.value = 0.5; depth.gain.value = 0.5;
    lfo.connect(depth); depth.connect(chop.gain);
    o.connect(chop); chop.connect(gate(t, dur, vol));
    o.start(t); lfo.start(t); o.stop(t + dur + 0.01); lfo.stop(t + dur + 0.01);
  }
  /* Warble: a high tone wobbling 21 times a second, the boot sequence's top line. */
  function warble(t, dur, vol){
    var o = ctx.createOscillator(), lfo = ctx.createOscillator(), dev = ctx.createGain();
    o.type = 'sine'; o.frequency.value = 2570;
    lfo.type = 'triangle'; lfo.frequency.value = 21; dev.gain.value = 110;
    lfo.connect(dev); dev.connect(o.frequency);
    o.connect(gate(t, dur, vol));
    o.start(t); lfo.start(t); o.stop(t + dur + 0.01); lfo.stop(t + dur + 0.01);
  }
  function busy(){ return now() >= last - 0.1; }   // one readout at a time
  function now(){ return ctx.currentTime; }
  /* Pitches measured off the boot sequence and the 2037 interface. */
  var RUNG = [760, 760, 1170], BED = 490, BUZZ = 161, BEEP = [2020, 2620, 2980];
  /* Screen readout: a low buzz pulsing every 8 to 24 ms, with a ladder rung
     every 120 ms or so. */
  function chatter(len){
    if (!wake() || !busy()) return;
    var d = clip('screen');
    if (d){ last = now() + d; return; }
    var t = now() + 0.01, end = t + (len || 0.45), r = t;
    while (t < end){
      var on = 0.008 + Math.random() * 0.012, off = 0.006 + Math.random() * 0.01;
      buzz(t, on, BUZZ * (0.9 + Math.random() * 0.2), 0.8, 1100 + Math.random() * 300);
      t += on + off;
    }
    for (; r < end - 0.04; r += 0.1 + Math.random() * 0.05) ladder(r, 0.03 + Math.random() * 0.015, RUNG[(Math.random() * RUNG.length) | 0], 0.22);
    last = end;
  }
  /* Sheet readout, the boot grid: a steady 490 Hz bed, the warble on top and
     ladder rungs about eight a second. */
  function readout(len){
    if (!wake() || !busy()) return;
    var d = clip('sheet');
    if (d){ last = now() + d; return; }
    var t = now() + 0.01, d = len || 0.6, end = t + d;
    tone('square', BED, t, d, 0.12);
    warble(t, d * 0.8, 0.28);
    for (var r = t + 0.02; r < end - 0.04; r += 0.115 + Math.random() * 0.02) ladder(r, 0.035, RUNG[(Math.random() * RUNG.length) | 0], 0.26);
    last = end;
  }
  /* Key: a short low buzz, a click, and a tiny high tick. */
  function key(){
    if (!wake() || clip('key')) return;
    var t = now() + 0.002;
    noise(t, 0.01, 2500, 0.4);
    buzz(t, 0.03, BUZZ, 0.7, 800);
    tone('sine', BEEP[1], t, 0.016, 0.22);
  }
  /* Kept: two pure beeps, rising. */
  function ok(){
    if (!wake()) return;
    hold = now() + 0.4;
    if (clip('ok')) return;
    var t = now() + 0.03;
    tone('sine', BEEP[1], t, 0.07, 0.5);
    tone('sine', BEEP[2], t + 0.11, 0.11, 0.5);
  }
  /* Refused: two chopped ladder tones over the low buzz. */
  function no(){
    if (!wake()) return;
    hold = now() + 0.4;
    if (clip('no')) return;
    var t = now() + 0.01;
    for (var i = 0; i < 2; i++, t += 0.24){
      ladder(t, 0.17, RUNG[0], 0.32);
      buzz(t, 0.17, BUZZ, 0.6, 500);
    }
  }
  /* Closing a sheet clicks, unless a kept or refused sound is still playing. */
  function close(){
    if (!wake() || now() < hold) return;
    if (!clip('close')) noise(now() + 0.002, 0.02, 1800, 0.6);
  }
  /* Deleting chirps down; falls back to the refused buzz. */
  function erase(){
    if (!wake()) return;
    hold = now() + 0.4;
    if (!clip('erase')) no();
  }
  /* A bank sync prints a data stream. */
  function sync(){
    if (!wake() || clip('sync')) return;
    chatter(0.8);
  }
  /* A change from the other person arrives as four beeps. */
  var lastIn = 0;
  function incoming(){
    if (Date.now() - lastIn < 1500) return true;
    if (!wake()) return false;
    lastIn = Date.now();
    if (!clip('incoming')) ok();
    return true;
  }
  /* The warning tone, once a day, while a month is below zero. Before the
     first tap it waits and sounds right after the boot. */
  function alert(short){
    if (!short){ wantAlert = false; return; }
    if (alerted || store.get('runway-alerted') === todayStr()) return;
    if (!wake() || !clips || !booted){ wantAlert = true; return; }
    alerted = true; store.set('runway-alerted', todayStr());
    clip('alert', Math.max(now() + 0.005, last));
  }
  /* Off course on the nav: the warning tone, every time the screen comes up. */
  function warn(){
    if (!wake()) return;
    hold = now() + 0.6;
    if (!clip('alert', Math.max(now() + 0.005, last))) no();
  }
  /* "Back to the plan": a burst of data, the slate wiped. */
  function wipe(){
    if (!wake()) return;
    hold = now() + 0.6;
    if (!clip('wipe')) chatter(0.9);
  }
  /* A ticked task: one clear beep. */
  function tick(){
    if (!wake() || clip('tick')) return;
    ok();
  }
  /* The number pads: each digit has its own tone, the same one every time. */
  function digit(k){
    if (!wake()) return;
    if (!/^\d$/.test(k) || !clip('digit', undefined, Number(k))) key();
  }
  function setHum(v){
    humOn = !!v; store.set('runway-hum', humOn);
    if (humOn){ if (wake()) startHum(0); } else stopHum();
    paint();
  }
  function set(v){
    on = !!v; store.set('runway-sound', on);
    if (!on){ stopHum(); if (ctx) ctx.suspend(); }
    if (on){ wake(); booted = false; if (clips) boot(); else chatter(0.35); }
    paint();
  }
  function paint(){ if (PLAN) render(); }
  function arm(){ armed = true; }
  return { arm:arm, chatter:chatter, readout:readout, key:key, ok:ok, no:no, close:close, erase:erase, sync:sync, incoming:incoming,
    alert:alert, warn:warn, compute:readout, wipe:wipe, tick:tick, digit:digit, set:set, setHum:setHum,
    isOn:function(){ return on; }, isHum:function(){ return humOn; } };
})();

var ASKS = [];             // as the Worker last returned them
var askBusy = 0, moPlaying = false, moJob = 0;
var RECALC = {};           // { 'YYYY-MM': { by, at, feel, save, flex, was, note, ask, skip } }, from the Worker
var RC_FEELS = [['good','Good'],['okay','Okay'],['tight','Tight'],['rough','Rough']];
function mine(x){ return !!ME && lc(x.by) === lc(ME); }
function heardList(){ var h = store.get('runway-mother-' + CODE); return Array.isArray(h) ? h : []; }
function heard(id){ return heardList().indexOf(id) > -1; }
function markHeard(id){ store.set('runway-mother-' + CODE, heardList().filter(function(x){ return x !== id; }).concat([id]).slice(-200)); }
function toHear(){ return ASKS.filter(function(x){ return x.a && mine(x) && !heard(x.id); }); }
function toAnswer(){ return ME ? ASKS.filter(function(x){ return !x.a && !mine(x); }) : []; }
function otherName(){ return lc(ME) === lc(PLAN.people.other) ? PLAN.people.owner : PLAN.people.other; }
function askNews(list){
  var old = {};
  ASKS.forEach(function(x){ old[x.id] = x; });
  return list.some(function(x){ var o = old[x.id]; return (!o && !mine(x)) || (x.a && mine(x) && (!o || !o.a)); });
}
async function askWrite(path, method, body, landed){
  askBusy++;
  var res = null, out = null;
  try {
    res = await apiFetch(path, { method: method, headers:{'Content-Type':'application/json'}, body: JSON.stringify(body) }, T_WRITE);
    out = res.ok ? await res.json().catch(function(){ return null; }) : null;
  } catch(e){ out = null; }
  if (!res && landed){ var d = await look(); out = d ? landed(d) : null; }
  askBusy--;
  return out && out.ok ? out : null;
}
function recalcDue(){
  if (!PLAN || PLAN.path || !PLAN.asOf || !ME || lc(ME) !== lc(PLAN.people.owner)) return null;
  var d = todayStr(), ci = monthIndexOf(d);
  var i = inRange(ci) && d === monthBounds(ci).last ? ci : Number(d.slice(8, 10)) <= 7 ? ci - 1 : -1;
  if (!inRange(i)) return null;
  var key = monthBounds(i).first.slice(0, 7);
  return RECALC[key] ? null : { i: i, key: key, label: PLAN.months[i].label };
}
function shortOf(st){
  var M = model(st).M, worst = null;
  M.forEach(function(m){ if (m.bal < 0 && (!worst || m.bal < worst.bal)) worst = m; });
  return worst ? { by: cents(-worst.bal), month: worst } : null;
}
function cutEveryday(st){
  var flex = PLAN.flex.slice().sort(function(a, b){ return (Number(st[b.id])||0) - (Number(st[a.id])||0); });
  for (var guard = 0; guard < 200 && shortOf(st); ){
    var moved = false;
    for (var i = 0; i < flex.length && shortOf(st); i++){
      var f = flex[i], v = Number(st[f.id]) || 0;
      if (v - f.step >= f.min){ st[f.id] = v - f.step; moved = true; guard++; }
    }
    if (!moved) break;
  }
  return st;
}
function fixes(){
  if (PLAN.path) return null;
  var now = shortOf(S);
  if (!now) return null;
  var a = cutEveryday(Object.assign({}, S));
  var b = Object.assign({}, S, { subs: (S.subs || []).slice() }), paused = [];
  keptSubs(S).filter(function(s){ return s.pause !== false; })
    .sort(function(x, y){ return y.amount - x.amount; })
    .forEach(function(s){
      if (!shortOf(b)) return;
      b.subs = b.subs.filter(function(id){ return id !== s.id; });
      paused.push(s);
    });
  if (shortOf(b)) b = cutEveryday(b);
  return { now: now, a: a, aLeft: shortOf(a), b: paused.length ? b : null, bLeft: paused.length ? shortOf(b) : null, paused: paused };
}
function lc(v){ return String(v || '').toLowerCase(); }
function shortDate(d){
  var p = ymdParts(d);
  return new Date(p[0], p[1] - 1, p[2]).toLocaleDateString('en-GB', { day:'numeric', month:'short' });
}
function syncedAt(){
  if (!BANK || !BANK.synced) return 'sync';
  var dt = new Date(BANK.synced);
  return ymd(dt) === todayStr() ? pad2(dt.getHours()) + ':' + pad2(dt.getMinutes()) : shortDate(ymd(dt));
}
function dayLabel(d){
  var t = todayStr();
  if (d === t) return 'Today';
  if (d === addDays(t, -1)) return 'Yesterday';
  var p = ymdParts(d);
  return new Date(p[0], p[1] - 1, p[2]).toLocaleDateString('en-GB', { weekday:'short', day:'numeric', month:'short' });
}
function visiblePayments(){
  var f = payFilter, q = normText(f.q).join(' ');
  return classified().filter(function(c){
    if (f.m !== null && !(monthIndexOf(c.t.d) === f.m && (f.m > 0 || c.t.d >= PLAN.asOf))) return false;
    if (f.b !== 'all' && f.b !== 'hidden' && c.b !== f.b) return false;
    if (q && normText(c.t.who + ' ' + (c.t.desc || '')).join(' ').indexOf(q) === -1) return false;
    return true;
  });
}
function flexLabel(id){
  if (id === 'in') return 'Money in';
  var f = PLAN.flex.filter(function(x){ return x.id === id; })[0];
  return f ? f.label : id;
}
function parseAmount(v){
  var s = String(v || '').replace(/[^\d.,]/g, '');
  if (!s) return NaN;
  var k = Math.max(s.lastIndexOf(','), s.lastIndexOf('.'));
  if (k > -1 && s.length - k - 1 <= 2) s = s.slice(0, k).replace(/[.,]/g, '') + '.' + s.slice(k + 1);
  else s = s.replace(/[.,]/g, '');
  return Number(s);
}
function monthLabel(key){
  var m = PLAN.months.filter(function(x){ return x.key === key; })[0];
  return m ? m.label : key;
}
function motherCheck(){
  if (page !== 'mother' || moPlaying || sheetKind) return;
  var h = toHear().sort(function(x, y){ return x.aAt < y.aAt ? -1 : 1; });
  if (h.length) playAnswer(h[0]);
}
function moScreen(my){
  var scr = $('mo-scr');
  var T = { skip: false, calm: !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) };
  T.wait = function(ms){ return new Promise(function(ok){ setTimeout(ok, ms); }); };
  T.line = function(cls){ var el = document.createElement('span'); if (cls) el.className = cls; scr.appendChild(el); return el; };
  T.nl = function(n){ scr.appendChild(document.createTextNode(n === 2 ? '\n\n' : '\n')); };
  T.type = async function(el, text, per, keys){
    if (T.calm || T.skip){ el.textContent = text; return; }
    for (var i = 1; i <= text.length; i++){
      if (my !== moJob) return;
      if (T.skip){ el.textContent = text; return; }
      el.textContent = text.slice(0, i);
      if (keys && i % 3 === 0 && /\S/.test(text.charAt(i - 1))) SFX.key();
      await T.wait(per);
    }
  };
  T.cursor = function(el){ var c = document.createElement('span'); c.className = 'mo-cur'; el.appendChild(c); };
  /* The computing grid, for ms milliseconds. */
  T.grid = async function(ms){
    if (T.calm || T.skip || my !== moJob) return;
    var grid = $('mo-grid');
    grid.innerHTML = new Array(97).join('<i></i>');
    grid.hidden = false;
    var cells = grid.children, t0 = performance.now(), next = 0;
    while (performance.now() - t0 < ms && my === moJob && !T.skip){
      if (performance.now() - t0 >= next){ SFX.readout(); next += 720; }
      for (var k = 0; k < cells.length; k++) cells[k].className = Math.random() < 0.34 ? 'on' : '';
      await T.wait(70);
    }
    grid.hidden = true;
  };
  return T;
}
function moOpen(label){
  var box = $('mo-play');
  $('mo-scr').innerHTML = '';
  $('mo-grid').hidden = true; $('mo-go').hidden = true; $('mo-later').hidden = true;
  box.setAttribute('aria-label', label);
  box.hidden = false;
  document.body.style.overflow = 'hidden';
}
function playAnswer(x){
  if (moPlaying) return;
  moPlaying = true;
  var my = ++moJob, box = $('mo-play'), scr = $('mo-scr'), btn = $('mo-go'), T = moScreen(my);
  async function run(){
    scr.innerHTML = '';
    SFX.chatter();
    await T.type(T.line('dim'), 'MU/TH/UR 6000', 16); T.nl();
    await T.type(T.line('dim'), 'Interface 2037', 16); T.nl(2);
    await T.type(T.line(), 'Inquiry from ' + x.by + ':', 16); T.nl();
    await T.type(T.line(), '> ' + x.q, 12); T.nl(2);
    await T.type(T.line(), 'Computing…', 40);
    await T.grid(2200);
    if (my !== moJob) return;
    T.nl(2);
    await T.type(T.line(), 'Response:', 30);
    var ans = T.line('ans');
    await T.type(ans, x.a, 28, true);
    if (my !== moJob) return;
    T.cursor(ans);
    SFX.ok();
    markHeard(x.id);
    btn.textContent = '[ Acknowledge ]'; btn.hidden = false; btn.onclick = closePlay; btn.focus();
  }
  moOpen('MOTHER answers');
  scr.innerHTML = '<span class="dim">MU/TH/UR 6000</span>\n<span class="dim">Interface 2037</span>\n\nIncoming transmission<span class="mo-cur"></span>';
  btn.textContent = '[ Receive ]'; btn.hidden = false;
  var rang = SFX.incoming();
  btn.onclick = function(){
    btn.hidden = true;
    if (rang) return run();
    SFX.incoming();
    setTimeout(function(){ if (my === moJob) run(); }, 900);
  };
  box.onclick = function(e){ if (btn.hidden && e.target !== btn) T.skip = true; };
  btn.focus();
}
/* Closes MOTHER's screen. */
function closePlay(){
  moJob++; moPlaying = false;
  $('mo-play').hidden = true;
  document.body.style.overflow = '';
  SFX.close();
  render();
  setTimeout(function(){ motherCheck(); recalcCheck(); quietCheck(); }, 400);   // the next one, if more came in
}
function rcAskedName(){ return 'runway-recalc-asked-' + CODE; }
function rcAskedToday(due){ return store.get(rcAskedName()) === due.key + '|' + todayStr(); }
function quietReport(replay){
  var Q = quiet();
  if (!Q || !Q.last) return null;
  var today = todayStr(), yd = addDays(today, -1);
  function wk(d){ var sat = Q.at[addDays(d, -1)]; return qDow(d) === 0 && !!sat && sat.ok && sat.q; }
  if (replay) return Q.run ? { Q: Q, n: 1, day: Q.last.d, weekend: wk(Q.last.d) } : null;
  /* seen is the first day the last scan had not been told about. */
  var seen = store.get(quietSeenName());
  if (seen && seen > Q.last.d) return null;
  var from = seen && seen >= addDays(today, -7) ? seen : Q.last.d;
  var got = Q.days.filter(function(x){ return x.ok && x.q && x.d >= from; });
  if (!got.length) return null;
  var day = got[got.length - 1].d;
  return { Q: Q, n: got.length, day: day, weekend: got.some(function(x){ return wk(x.d); }) };
}
function quietCheck(){
  if (!PLAN || !bankFresh || page !== 'today' || moPlaying || sheetKind || document.hidden) return;
  if (!ME || lc(ME) !== lc(PLAN.people.owner)) return;
  var due = recalcDue();
  if (due && !rcAskedToday(due)) return;
  var R = quietReport(false);
  if (R) quietScan(R, false);
}
/* The daily scan with almost no words: the tracker sweeps, the days in a row count up, one key. */
function quietScan(R, replay){
  if (moPlaying) return;
  moPlaying = true;
  var my = ++moJob, box = $('mo-play'), scr = $('mo-scr'), btn = $('mo-go'), later = $('mo-later'), T = moScreen(my), Q = R.Q;
  function seen(){ if (!replay) store.set(quietSeenName(), addDays(Q.last.d, 1)); }
  async function run(){
    scr.innerHTML = '';
    var cv = document.createElement('canvas');
    cv.className = 'mo-trk'; cv.setAttribute('aria-hidden', 'true');
    scr.appendChild(cv);
    await TRK.scan(cv, { label: '', contacts: [], on: function(){ return !box.hidden; } }, function(){ return T.skip || my !== moJob; });
    if (my !== moJob) return;
    SFX.ok();
    /* A quiet weekend seals the seven pods first. */
    if (R.weekend){
      var pods = T.line('qd-pods');
      pods.setAttribute('aria-hidden', 'true');
      pods.innerHTML = new Array(8).join('<i></i>');
      for (var pi = 0; pi < 7; pi++){
        if (my !== moJob) return;
        pods.children[pi].className = 'on';
        if (!T.calm && !T.skip){ SFX.digit('3'); await T.wait(120); }
      }
    }
    var big = T.line('qd-n'), run = Math.max(1, Q.run), steps = Math.min(run, 14), TONES = ['4', '3', '1', '0'];
    for (var k = 1; k <= steps; k++){
      if (my !== moJob) return;
      big.textContent = String(Math.round(run * k / steps));
      if (!T.calm && !T.skip){
        SFX.digit(TONES[Math.min(3, Math.floor((k - 1) / Math.max(1, steps - 1) * 3.999))]);
        await T.wait(Math.max(70, Math.min(170, 900 / steps)));
      }
    }
    SFX.tick();
    await T.type(T.line(), run === 1 ? 'quiet day' : 'quiet days in a row', 20);
    /* A new rank is worth one more line; the first one is only noted. */
    var rk = quietRank(Q);
    if (rk.kept === null || rk.earned > rk.kept){
      store.set(quietRankName(), rk.earned);
      if (rk.kept !== null){ T.nl(2); SFX.incoming(); await T.type(T.line('qd-v'), '▲ ' + rk.name, 60, true); }
    }
    if (my !== moJob) return;
    btn.textContent = '[ OK ]'; btn.hidden = false; btn.onclick = closePlay; btn.focus();
  }
  moOpen('Daily scan');
  scr.innerHTML = 'Daily scan<span class="mo-cur"></span>';
  btn.textContent = '[ Scan ]'; btn.hidden = false;
  if (!replay){ later.textContent = 'Later'; later.hidden = false; later.onclick = function(){ seen(); closePlay(); }; }
  btn.onclick = function(){ btn.hidden = true; later.hidden = true; seen(); run(); };
  box.onclick = function(e){ if (btn.hidden && e.target !== btn) T.skip = true; };
  btn.focus();
}

var TRK = (function(){
  var cv = null, g = null, W = 0, H = 0, dpr = 1, raf = 0, st = null, t0 = 0, lastF = 0, beat = -1, fin = null, stop = null;
  var calm = !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
  var C = { ink:'#a8e6a1', hi:'#e2f7de', dim:'#6e9a6b', bg:'#020a05' };
  var SCAN = 820, IDLE = 2600, PULSES = 3;
  function rgba(hex, a){
    var n = parseInt(hex.slice(1), 16);
    return 'rgba(' + (n >> 16) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + Math.max(0, Math.min(1, a)) + ')';
  }
  function ease(v){ v = v < 0 ? 0 : v > 1 ? 1 : v; return 1 - Math.pow(1 - v, 3); }
  function fr(v){ return v - Math.floor(v); }
  function size(){
    var w = cv.clientWidth, h = cv.clientHeight;
    if (!w || !h) return false;
    dpr = Math.min(2, window.devicePixelRatio || 1);
    if (w !== W || h !== H || cv.width !== Math.round(w * dpr)){
      W = w; H = h; cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
    }
    return true;
  }
  function draw(now){
    if (!g || !st || !size()) return;
    if (st.scan && stop && stop() && now - t0 < PULSES * SCAN) t0 = now - PULSES * SCAN - 600;
    var T = now - t0, t = now / 1000, P = st.scan ? SCAN : IDLE, n = Math.floor(T / P), f = (T % P) / P;
    var end = !!st.scan && (calm || n >= PULSES), TV = end ? (calm ? 1e9 : T - PULSES * P) : 0;
    var list = (st.contacts || []).slice(0, 6);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = C.bg; g.fillRect(0, 0, W, H);
    var cx = W / 2, cy = H - 18, R = Math.min(W / 2 - 14, H - 42), i, a;

    /* Range rings, spokes, and the ticks along the outer ring. */
    g.lineWidth = 1;
    for (i = 1; i <= 4; i++){
      g.strokeStyle = rgba(C.ink, i === 4 ? 0.5 : 0.2);
      g.beginPath(); g.arc(cx, cy, R * i / 4, Math.PI, Math.PI * 2); g.stroke();
    }
    g.strokeStyle = rgba(C.ink, 0.14); g.beginPath();
    for (i = 1; i < 6; i++){
      a = Math.PI + i * Math.PI / 6;
      g.moveTo(cx + Math.cos(a) * R * 0.12, cy + Math.sin(a) * R * 0.12); g.lineTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R);
    }
    g.stroke();
    g.strokeStyle = rgba(C.ink, 0.5); g.beginPath();
    for (i = 0; i <= 36; i++){
      a = Math.PI + i * Math.PI / 36;
      var tl = i % 6 === 0 ? 7 : 3;
      g.moveTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R); g.lineTo(cx + Math.cos(a) * (R + tl), cy + Math.sin(a) * (R + tl));
    }
    g.moveTo(cx - R - 7, cy + 0.5); g.lineTo(cx + R + 7, cy + 0.5);
    g.stroke();

    /* The pulse, with two fainter rings behind it. */
    var e = 1 - Math.pow(1 - f, 2), rp = R * e, pulsing = !end && !calm;
    if (pulsing){
      g.save();
      g.shadowColor = rgba(C.ink, 0.7); g.shadowBlur = 8;
      for (i = 0; i < 3; i++){
        var rr = rp - i * 8;
        if (rr < 3) continue;
        g.strokeStyle = rgba(C.hi, (1 - e * 0.8) * (i ? 0.3 / i : 0.95)); g.lineWidth = i ? 1 : 2;
        g.beginPath(); g.arc(cx, cy, rr, Math.PI, Math.PI * 2); g.stroke();
      }
      g.restore();
    }

    /* Contacts: brightest as the pulse passes, fading until the next one. */
    list.forEach(function(amt, j){
      var ang = Math.PI * (1.14 + 0.72 * fr(Math.sin((j + 1) * 12.9898 + amt * 0.37) * 43758.5453));
      var cr = R * (0.34 + 0.54 * fr(Math.sin((j + 1) * 78.233 + amt * 0.11) * 12543.21));
      var gone = pulsing ? (rp >= cr ? rp - cr : rp + R - cr) / R : 0.2;
      var x = cx + Math.cos(ang) * cr, y = cy + Math.sin(ang) * cr, br = Math.max(0.3, 1 - gone * 1.1);
      g.save();
      g.shadowColor = rgba(C.hi, 0.8 * br); g.shadowBlur = 10;
      g.fillStyle = rgba(C.hi, br);
      g.beginPath(); g.arc(x, y, 3 + Math.min(3.5, amt / 25), 0, Math.PI * 2); g.fill();
      g.restore();
    });

    /* The tracker itself, at the centre of the baseline. */
    g.fillStyle = C.ink;
    g.beginPath(); g.moveTo(cx - 6, cy); g.lineTo(cx, cy - 9); g.lineTo(cx + 6, cy); g.closePath(); g.fill();

    /* The verdict. */
    var vy = cy - R * 0.5;
    g.textAlign = 'center';
    if (end){
      var k = ease(TV / 420), hw = 84 + 46 * (1 - k), hh = 17 + 22 * (1 - k), arm = 9;
      g.save();
      g.strokeStyle = rgba(C.hi, 0.4 + 0.6 * k); g.lineWidth = 1.6;
      g.shadowColor = rgba(C.hi, 0.6); g.shadowBlur = 6;
      [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(function(s){
        var x = cx + s[0] * hw, y = vy + s[1] * hh;
        g.beginPath(); g.moveTo(x, y - s[1] * arm); g.lineTo(x, y); g.lineTo(x - s[0] * arm, y); g.stroke();
      });
      g.fillStyle = rgba(C.hi, k); g.font = '26px "VT323", monospace';
      g.fillText('NO MOVEMENT', cx, vy + 8);
      g.restore();
    } else if (!st.scan && !list.length){
      g.fillStyle = rgba(C.ink, 0.6); g.font = '22px "VT323", monospace';
      g.fillText('NO MOVEMENT', cx, vy + 7);
    }

    /* A slow refresh band down the screen. */
    if (!calm){
      var by = ((t % 5) / 5) * (H + 60) - 30, band = g.createLinearGradient(0, by - 30, 0, by + 30);
      band.addColorStop(0, rgba(C.ink, 0)); band.addColorStop(0.5, rgba(C.ink, 0.05)); band.addColorStop(1, rgba(C.ink, 0));
      g.fillStyle = band; g.fillRect(0, by - 30, W, 60);
    }

    if (st.scan){
      if (pulsing && n !== beat){ beat = n; SFX.digit('4'); }
      if (end && fin && TV > 420){ var done = fin; fin = null; done(); }
    }
  }
  function live(){ return cv && cv.isConnected && !document.hidden && st && (!st.on || st.on()); }
  function loop(now){
    raf = 0;
    if (!live()) return;
    if (now - lastF >= 32){ lastF = now; draw(now); }
    if (!calm) raf = requestAnimationFrame(loop);
  }
  function kick(){
    if (!g) return;
    if (calm){ if (live()) draw(performance.now()); return; }
    if (!raf && live()) raf = requestAnimationFrame(loop);
  }
  function mount(c, s){
    cv = c; g = c && c.getContext('2d'); W = H = 0; st = s; t0 = performance.now(); beat = -1; fin = null; stop = null;
    kick();
  }
  document.addEventListener('visibilitychange', kick);
  return {
    mount: mount,
    /* Resolves when the verdict is on the screen (or at once if it cannot draw). */
    scan: function(c, s, stopFn){
      s.scan = true;
      return new Promise(function(ok){
        mount(c, s);
        stop = stopFn || null;
        var my = s;
        fin = ok;
        setTimeout(function(){ if (st === my && fin){ fin = null; ok(); } }, calm ? 60 : PULSES * SCAN + 1500);
        kick();
      });
    }
  };
})();

/* ─────────────────────────── questions for MOTHER ───────────────────────────
   Each returns true once the Worker has it, false when it was put back. */
async function sendAsk(q){
  var ask = { id: newId(), q: q, by: ME, at: new Date().toISOString() };
  ASKS = ASKS.concat([ask]);
  SFX.ok(); render();
  var out = await askWrite('/api/ask/' + CODE, 'POST', { by: ME, ask: { id: ask.id, q: q } },
    function(d){ var a = askLanded(d, ask.id); return a ? { ok:true, ask:a } : null; });
  if (!out){ ASKS = ASKS.filter(function(x){ return x.id !== ask.id; }); SFX.no(); }
  else if (out.ask) ASKS = ASKS.map(function(x){ return x.id === ask.id ? out.ask : x; });
  render();
  return !!out;
}
async function sendAnswer(mq, t){
  ASKS = ASKS.map(function(x){ return x.id === mq.id ? Object.assign({}, x, { a: t, aBy: ME, aAt: new Date().toISOString() }) : x; });
  SFX.ok(); render();
  var out = await askWrite('/api/ask/' + CODE + '/' + mq.id, 'POST', { by: ME, a: t },
    function(d){ var a = askLanded(d, mq.id, true); return a && a.aAt !== mq.aAt ? { ok:true, ask:a } : null; });
  if (!out){ ASKS = ASKS.map(function(x){ return x.id === mq.id ? mq : x; }); SFX.no(); }
  else if (out.ask) ASKS = ASKS.map(function(x){ return x.id === mq.id ? out.ask : x; });
  render();
  return !!out;
}

/* One of the money clerk's questions; idx null leaves the payments as they are. */
var clerkBusy = false;
async function clerkAnswer(id, idx){
  if (clerkBusy) return;
  clerkBusy = true;
  var r = null;
  try { r = await bankFetch('/api/clerk/' + CODE + '/answer', { method:'POST', body: { by: ME || null, id: id, idx: idx } }); }
  catch(e){ r = null; }
  /* No answer: read the bank again. The question closed with this answer, by this
     person, means it was saved. */
  if (!r && (await pullBank())){
    var cq = clerkQs().filter(function(x){ return x.id === id; })[0];
    if (cq && cq.status === (idx === null ? 'left' : 'answered') && (idx === null || cq.chose === idx) && (cq.by || null) === (ME || null)) r = { ok:true, status:200, data:null };
  }
  clerkBusy = false;
  if (r && r.data && r.data.clerk && BANK) BANK.clerk = r.data.clerk;
  if (r && r.ok){ if (idx === null) SFX.close(); else SFX.ok(); await pullBank(); }
  else {
    SFX.no();
    UI.say(r && r.status === 409 ? 'Someone changed these payments already.' : 'That did not save. Try again.');
  }
  render();
}

/* A balance typed in: savings, or what a card says is to pay. */
async function postManual(id, v, asOf){
  var body = { by: ME || null, id: id, bal: v, asOf: asOf || todayStr() }, res = null;
  try {
    res = await apiFetch('/api/manual/' + CODE, { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify(body) }, T_WRITE);
  } catch(e){ res = null; }
  if (!res && !manualLanded(await look(), id, v, body.asOf)) return false;
  if (res && !res.ok) return false;
  MANUAL[id] = { bal: v, asOf: body.asOf, by: body.by };
  saveCache(stateForCache());
  render();
  return true;
}
/* On the 1st to 3rd, until someone types it in, Today asks for the savings as the
   month closed: the month-end check needs them. */
function savingsAsk(){
  var d = todayStr(), first = d.slice(0, 8) + '01';
  if (Number(d.slice(8, 10)) > 3 || recalcDue()) return [];
  return manualAccounts().filter(function(m){ return m.id && (!m.asOf || m.asOf < first); });
}

/* ─────────────────────────── the recalculation ───────────────────────────
   As a month closes (its last day, then the first week of the next), MOTHER asks the
   owner how it went: a few questions, one at a time, each one skippable. Nothing is
   locked. MOTHER asks at most once a day; "Later" leaves it for tomorrow and the amber
   row on Today keeps it in reach; "Not this month" lets the month go. When it is done
   the other person gets an alert, and the record sits in MOTHER's log. */
var rcDraft = null, rcFresh = false;
/* MOTHER's own turn: once a day, on any screen, only with the Worker's answer in hand
   (the phone's copy may not know it was already done). */
function recalcCheck(){
  var due = recalcDue();
  if (!due || !rcFresh || moPlaying || sheetKind || rcAskedToday(due)) return;
  showRecalc(due);
}
function showRecalc(due){
  moPlaying = true;
  store.set(rcAskedName(), due.key + '|' + todayStr());
  var my = ++moJob, box = $('mo-play'), btn = $('mo-go'), later = $('mo-later'), T = moScreen(my);
  moOpen('MOTHER asks');
  box.onclick = function(e){ if (e.target !== btn && e.target !== later) T.skip = true; };
  SFX.incoming();
  (async function(){
    await T.type(T.line('dim'), 'MU/TH/UR 6000', 16); T.nl();
    await T.type(T.line('dim'), 'Interface 2037', 16); T.nl(2);
    await T.type(T.line(), due.label + ' is closing.', 30); T.nl();
    await T.type(T.line(), 'We require a recalculation.', 30);
    if (my !== moJob) return;
    btn.textContent = '[ Begin ]'; btn.hidden = false;
    later.textContent = 'Later'; later.hidden = false;
    btn.onclick = function(){
      moJob++; moPlaying = false;
      box.hidden = true;
      document.body.style.overflow = '';
      startRecalc(due);
    };
    later.onclick = closePlay;
    btn.focus();
  })();
}
/* The savings account to ask about: one the month-end check has no figure for yet. */
function rcSaveAcct(due){
  var last = monthBounds(due.i).last;
  return manualAccounts().filter(function(m){ return m.id && (!m.asOf || m.asOf < last); })[0] || null;
}
function startRecalc(due){
  if (!rcDraft || rcDraft.key !== due.key){
    var acct = rcSaveAcct(due), flex = {};
    PLAN.flex.forEach(function(f){ flex[f.id] = Number(S[f.id]) || 0; });
    rcDraft = { key: due.key, i: due.i, label: due.label, step: 0, feel: null, save: null, acct: acct ? acct.id : null,
      flex: flex, was: Object.assign({}, flex), note: '',
      steps: ['feel'].concat(acct ? ['save'] : [], inRange(due.i + 1) ? ['flex'] : [], ['note']) };
  }
  openSheet('recalc');
}
function rcChanged(){ return !!rcDraft && PLAN.flex.some(function(f){ return rcDraft.flex[f.id] !== rcDraft.was[f.id]; }); }
/* Sends the draft, or that this month is let go. True once the Worker has it. */
async function sendRecalc(skip){
  var rd = rcDraft;
  if (!rd || !ME) return false;
  var moved = !skip && rcChanged();
  var body = { by: ME, month: rd.key, recalc: { skip: true } };
  if (!skip){
    body.recalc = { feel: rd.feel, save: rd.save, note: String(rd.note || '').trim() };
    if (moved){ body.recalc.flex = rd.flex; body.recalc.was = rd.was; }
    if (body.recalc.note) body.recalc.ask = newId();
  }
  var out = await askWrite('/api/recalc/' + CODE, 'POST', body, function(d){
    var rec = d.recalc && d.recalc[rd.key];
    return rec && (skip || !rec.skip) ? { ok:true, recalc:rec, ask: rec.ask ? askLanded(d, rec.ask) : null } : null;
  });
  if (!out || !out.recalc){ SFX.no(); return false; }
  RECALC[rd.key] = out.recalc;
  if (out.ask) ASKS = ASKS.filter(function(x){ return x.id !== out.ask.id; }).concat([out.ask]);
  if (moved){
    var next = Object.assign({}, S);
    PLAN.flex.forEach(function(f){ next[f.id] = rd.flex[f.id]; });
    setState(next); push();
  }
  rcDraft = null;
  saveCache(stateForCache());
  closeSheet();
  render();
  playRecalcDone(out.recalc, rd.label);
  return true;
}
function rcTrackWords(tk){
  if (!tk) return 'The forecast is updated.';
  if (tk.state === 'on') return 'On track with the plan.';
  if (tk.state === 'ahead') return fmt(tk.gap) + ' ahead of the plan.';
  return fmt(-tk.gap) + ' behind the plan.';
}
function playRecalcDone(rec, label){
  if (moPlaying) return;
  moPlaying = true;
  var my = ++moJob, box = $('mo-play'), btn = $('mo-go'), T = moScreen(my);
  moOpen('MOTHER');
  box.onclick = function(){ if (btn.hidden) T.skip = true; };
  (async function(){
    await T.type(T.line('dim'), 'MU/TH/UR 6000', 16); T.nl(2);
    if (rec.skip) await T.type(T.line(), 'Understood.', 30);
    else {
      await T.type(T.line(), 'Recalculating ' + label + '…', 30);
      await T.grid(1800);
      if (my !== moJob) return;
      T.nl(2);
      await T.type(T.line(), 'Recalculation complete.', 30); T.nl();
      await T.type(T.line(), rcTrackWords(onTrack()), 24); T.nl(2);
      await T.type(T.line('dim'), PLAN.people.other + ' has been informed.', 24);
    }
    if (my !== moJob) return;
    SFX.ok();
    btn.textContent = '[ Acknowledge ]'; btn.hidden = false; btn.onclick = closePlay; btn.focus();
  })();
}

/* A note from the owner of the plan. One about the shortfall (the default) shows only
   while a month is short; always:true keeps it until it is read. */
function noticeOpen(short){
  var n = PLAN.notice;
  if (!n || !n.id || !n.body || store.get('runway-notice') === n.id) return null;
  return short || n.always ? n : null;
}
function noticeRead(){ store.set('runway-notice', PLAN.notice.id); render(); }
/* Takes one of the two ready fixes for a month below zero. */
function useFix(st){ SFX.compute(); setState(Object.assign({}, st)); push(); }

/* ── alerts: Web Push, so an answer or a note reaches a closed phone ── */

var isIos = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
function standalone(){ return (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true; }
function pushOk(){ return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window; }
var alerts = 'none';       // 'on' | 'off' | 'denied' | 'ios' (needs the Home Screen first) | 'none'
function withTimeout(p, ms){ return Promise.race([p, new Promise(function(_, no){ setTimeout(function(){ no(new Error('timeout')); }, ms); })]); }
async function checkAlerts(){
  if (!pushOk()) alerts = isIos && !standalone() ? 'ios' : 'none';
  else if (Notification.permission === 'denied') alerts = 'denied';
  else {
    try {
      var reg = await withTimeout(navigator.serviceWorker.ready, 4000);
      alerts = (await reg.pushManager.getSubscription()) ? 'on' : 'off';
    } catch(e){ alerts = 'none'; }
  }
  if (PLAN) render();
}
async function alertsOn(){
  var failed = false;
  try {
    var perm = await Notification.requestPermission();
    if (perm === 'granted'){
      var reg = await withTimeout(navigator.serviceWorker.ready, 4000);
      var key = (await (await apiFetch('/api/vapid', null, T_READ)).json()).key;
      var bytes = Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), function(c){ return c.charCodeAt(0); });
      var sub = (await reg.pushManager.getSubscription()) ||
        await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes });
      var res = await apiFetch('/api/push/' + CODE, {
        method:'POST', headers:{ 'Content-Type':'application/json' }, body: JSON.stringify({ by: ME || null, sub: sub.toJSON() })
      }, T_WRITE);
      if (!res.ok) throw new Error('subscribe ' + res.status);
      SFX.ok();
    }
  } catch(e){ failed = true; }
  await checkAlerts();
  if (failed){ SFX.no(); UI.say('Alerts did not turn on. Try again in a moment.'); }
}

/* ─────────────────────────── logos ───────────────────────────
   Whose logo sits beside a bill says who gets paid, so neither the pictures nor the
   list is in this repo. The Worker keeps them per code: { list:[{ m:[words], img }],
   cards:{ id: img } }, each img a data: URL. The phone keeps a copy for a week. */
var LOGOS = null;
function logosName(){ return 'runway-logos-' + CODE; }
async function loadLogos(){
  var kept = store.get(logosName());
  if (kept && kept.pack){ LOGOS = kept.pack; if (kept.v === VERSION && Date.now() - kept.at < 864e5) return; }
  try {
    var res = await apiFetch('/api/logos/' + CODE, null, T_READ);
    if (!res.ok) return;
    LOGOS = await res.json();
    store.set(logosName(), { at: Date.now(), v: VERSION, pack: LOGOS });
    render();
  } catch(e){}
}
function logoOf(who){
  var w = lc(Array.isArray(who) ? who.join(' ') : who);
  var hit = ((LOGOS && LOGOS.list) || []).filter(function(l){ return l.m.some(function(x){ return w.indexOf(x) > -1; }); })[0];
  return hit ? hit.img : null;
}

/* ─────────────────────────── a new release ───────────────────────────
   A newer service worker taking charge means this page is the old one. It reloads
   once, by itself, at a moment nothing can be lost: straight away when no menu is
   open and nothing is typed, otherwise the next time the app is put away (and then
   only if nothing typed or unsent would go with it). A worker of this page's own
   version taking charge (the first visit, or the page arrived before its worker)
   changes nothing. Until the reload this page asks the network for nothing of its
   own version (see fetchSprite), so one load is never two releases. */
var SWC = 'serviceWorker' in navigator ? navigator.serviceWorker : null;
var hadWorker = !!(SWC && SWC.controller), reloading = false, updAt = 0;
/* Something a reload would throw away: a write on its way, a PIN or a month-end
   check under way, text in a field. */
function unsaved(){
  if (dirty || sending || askBusy || clerkBusy) return true;
  if (sheetKind === 'pin' || sheetKind === 'recalc') return true;
  return Array.prototype.some.call(document.querySelectorAll('input, textarea'), function(el){
    return !/^(range|checkbox|radio|button|submit)$/.test(el.type) && el.offsetParent !== null && String(el.value || '').trim() !== '';
  });
}
function reloadWhenSafe(){
  if (!stale || reloading) return;
  if (document.hidden ? unsaved() : (sheetKind || moPlaying || unsaved())) return;
  reloading = true;
  location.reload();
}
/* The version of the worker now in charge, or null when it does not say within 3 s. */
function workerVersion(){
  return new Promise(function(ok){
    var w = SWC && SWC.controller, ch;
    if (!w || !window.MessageChannel) return ok(null);
    ch = new MessageChannel();
    ch.port1.onmessage = function(e){ ok((e.data && e.data.version) || null); };
    setTimeout(function(){ ok(null); }, 3000);
    try { w.postMessage({ ask:'version' }, [ch.port2]); } catch(e){ ok(null); }
  });
}
if (SWC){
  SWC.addEventListener('controllerchange', function(){
    if (!hadWorker){ hadWorker = true; return; }
    workerVersion().then(function(v){
      if (v === VERSION) return;
      stale = true;
      reloadWhenSafe();
    });
  });
  /* Put away: the moment for a waiting reload. Brought back: ask the site whether
     there is a newer worker (at most once a minute), so an app left open finds out. */
  document.addEventListener('visibilitychange', function(){
    if (document.hidden) return reloadWhenSafe();
    if (Date.now() - updAt < 60000) return;
    updAt = Date.now();
    SWC.getRegistration().then(function(reg){ if (reg) return reg.update(); }).catch(function(){});
  });
  /* An alert tapped while the app is already open: the service worker says where to go. */
  SWC.addEventListener('message', function(e){
    var g = e.data && e.data.go;
    if (g && PLAN){ poll(); UI.go(g); }
  });
}

/* ─────────────────────────── start ─────────────────────────── */

var PHASE = 'wait', BOOTMSG = '';   // 'wait' | 'code' (ask for the code) | 'ready'

/* The Home Screen app starts at the link it was added from, code and name included:
   on an iPhone its storage is not Safari's, so it cannot look the code up. */
function setManifest(){
  if (!CODE) return;
  var base = location.origin + location.pathname.replace(/[^/]*$/, '');
  var m = { name:'Runway', short_name:'Runway', display:'standalone', background_color:'#07130c', theme_color:'#07130c',
    scope: base, id: base, start_url: base + '?c=' + CODE + (ME ? '&me=' + encodeURIComponent(ME) : ''),
    icons: [{ src: base + 'icon-192.png', sizes:'192x192', type:'image/png' },
            { src: base + 'icon-512.png', sizes:'512x512', type:'image/png', purpose:'any maskable' }] };
  $('manifest').href = URL.createObjectURL(new Blob([JSON.stringify(m)], { type:'application/manifest+json' }));
}
/* A Home Screen app opens without the name in the link, so it asks once. */
function setMe(name){
  ME = name; store.set('runway-me', ME);
  if (!isIos) setManifest();
  SFX.ok();
  render();
}
function useCode(v){
  var c = normCode(v);
  if (!c) return;
  store.set('runway-code', c);
  location.search = '?c=' + c;
}

async function start(){
  if (!CODE){ PHASE = 'code'; return render(); }
  store.set('runway-code', CODE);
  if (!isIos) setManifest();
  if (SWC && location.protocol === 'https:') SWC.register('sw.js').catch(function(){});
  checkAlerts();
  var ob = store.get(outboxKey());
  OUTBOX = Array.isArray(ob) ? ob : [];
  bankKey = store.get(bankKeyName()) || null;
  var bc = bankKey ? store.get(bankCacheName()) : null;
  if (bc && bc.conns) BANK = bc;

  /* Back from the bank's own login page: ?bank=ok|cancel|fail|expired. */
  var back = qs.get('bank');
  if (back){
    bankMsg = {
      ok: 'Connected. The first sync takes a few seconds.',
      cancel: 'Connecting was cancelled at the bank.',
      expired: 'That attempt took too long. Start again.',
      fail: 'The bank did not connect. Try again.'
    }[back] || '';
    var u = new URL(location.href);
    u.searchParams.delete('bank');
    history.replaceState(null, '', u.pathname + u.search + '#bank');
    UI.go('bank');
    if (back === 'ok') [3000, 9000].forEach(function(ms){ setTimeout(function(){ pullBank().then(function(ok){ if (ok) render(); }); }, ms); });
  }

  var cached = store.get(cacheKey());
  if (cached && cached.plan){ applyRemote(cached); PHASE = 'ready'; render(); }
  loadLogos();

  try {
    applyRemote(await pull());
    rcFresh = true;
    PHASE = 'ready';
  } catch(err){
    /* With the phone's own copy on screen the status line says the plan was not reached. */
    if (!PLAN){ PHASE = 'code'; BOOTMSG = String(err.message || err); return render(); }
  }
  render();
  motherCheck();
  recalcCheck();

  if (OUTBOX.length) flush();
  if (bankKey && (await pullBank())){ BANKREV = BANKINFO.rev; render(); }
  clearInterval(pollTimer);
  pollTimer = setInterval(poll, 8000);
  document.addEventListener('visibilitychange', function(){ if (!document.hidden) poll(); });
  /* A Home Screen app coming back can skip visibilitychange; these catch it. */
  window.addEventListener('pageshow', function(e){ if (e.persisted) poll(); });
  window.addEventListener('focus', function(){ poll(); });
}

/* What the screens use. */
export {
  accountOf, addDays, ago, alerts, alertsOn, allSpends, ASKS, BANK, bankCountry, bankIn, BANKINFO, bankKey,
  bankMsg, BANKS_LIST, bankShort, BASE, billName, BOOTMSG, bucketLabel, BUCKETS, bucketSum, cents, changed,
  classified, clearBankMsg, clerkAnswer, clerkOpen, clerkQs, CODE, connect, connectBank, consentNote,
  dayLabel, daysFrom, disconnectBank, envelope, fixes, flexLabel, flexTotal, fmt, fmtAmt, fmtLeft,
  forgetPhone, hasBank, inRange, inTheBank, isIn, lc, loadBanks, logoOf, LOGOS, MANUAL, manualAccounts,
  manualBal, ME, model, monthIndexOf, monthLabel, motherCheck, navData, newId, noticeOpen, noticeRead,
  onTrack, openPin, ordinal, otherName, parseAmount, path, pathNav, payeeName, payeeOf, payFilter, PHASE,
  pinDraft, pinKey, pinSubmit, PLAN, playAnswer, pocketOfAcct, postManual, push, qDays, queueDelete,
  queueSpend, quiet, quietCheck, quietRank, quietReport, quietScan, RC_FEELS, rcChanged, rcDraft, RECALC,
  recalcCheck, recalcDue, REMOTE, resetAll, S, savingsAsk, sendAnswer, sendAsk, sendRecalc, sendStatus,
  setCountry, setFilter, setMe, setPage, setPaid, setSheet, setState, SFX, shortDate, shortOf, spendsIn,
  start, startRecalc, store, sum, syncedAt, syncNow, tags, tagWrite, toAnswer, todayStr, toHear, undoFor,
  useCode, useFix, visiblePayments, watch,
};
