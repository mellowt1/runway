// Made-up money for trying the app: every name and figure here is invented, and dated
// around today so there is always a month under way. `docs(code)` is what the Worker
// would have stored for that code.
const p2 = (n) => String(n).padStart(2, "0")
export const day = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`
const LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]
export const DOT = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="

export const names = {
  owner: "Sam", other: "Alex", bank: "First Bank", pocketBank: "Pocket Bank", card: "Card Co", cardIds: ["cardp", "cardg"],
  fixed: [["Rent", "Landlord BV", 1120, 1], ["Energy", "Power Company", 118, 27], ["Health insurance", "Care Mutual", 141.2, 2], ["Internet", "Cable Works", 42.5, 21], ["Phone", "Mobile One", 23, 24], ["Water, sewers and the regional levy", "Water Board", 19, 26]],
  loan: ["Personal loan", "Lending House", 210, 3],
  subs: [["gym", "Gym", "City Gym", 34.5, 5], ["bike", "Bike rental", "Bike Rental", 19.9, 8], ["music", "Music", "Music Stream", 11.99, 12], ["tv", "Films", "Film Channel", 10.99, 14], ["cloud", "Storage", "Cloud Storage", 2.99, 18]],
  shops: { rf: ["Corner Market", "Green Grocer", "Bakery North", "Big Market"], ro: ["Cafe Central", "Cinema West", "Bar South"], rm: ["Book House", "Drug Store", "Rail Ticket"] },
  big: "Garden Centre", oneOff: "Bike Repair", logos: { list: [{ m: ["landlord"], img: DOT }, { m: ["first bank"], img: DOT }], cards: { cardg: DOT } },
}

/** The same made-up money with a plan by date: `d[plan].path`, starting today. */
export function way(d, code, now = new Date()) {
  const on = (n) => { const x = new Date(now); x.setDate(x.getDate() + n); return day(x) }, B = d["bank:" + code], P = d["plan:" + code]
  const held = B.conns.flatMap((c) => c.accounts).reduce((t, a) => t + a.bal, 0) + P.bank.manual.reduce((t, m) => t + m.bal, 0)
  d["banktx:" + code].list = d["banktx:" + code].list.filter((t) => t.d < on(0))
  P.path = { from: on(0), start: Math.round(held * 100) / 100, steps: [
    { id: "aunt", when: "Expected", by: on(4), name: "Aunt Jo", amount: 700 },
    { id: "card1", when: "Soon", by: on(5), name: "Card Co, first part", amount: -900, payee: ["Card Co"] },
    { id: "power", d: on(3), name: "Power Company", amount: -118, payee: ["Power Company"] },
    { id: "eat", from: on(0), to: on(4), name: "Food at home", short: "Food", amount: -100, spend: true },
    { id: "trip", from: on(5), to: on(12), name: "The coast", amount: -200, spend: true },
    { id: "rent", d: on(8), name: "Rent", amount: -1000, payee: ["Landlord"] },
    { id: "gym", d: on(9), name: "Gym", amount: -34.5, payee: ["City Gym"], sub: "gym" }],
    salary: { d: on(20), low: 3000, high: 3200, confirmed: false, after: [{ id: "card2", name: "Card Co, the rest", amount: -400, payee: ["Card Co"], restOf: "card1" }, { id: "loan", name: "Loan", amount: -500 }] } }
}

export function docs(code, N = names, now = new Date()) {
  const today = day(now), y = now.getFullYear(), mo = now.getMonth()
  const back = (n, h = 12) => { const d = new Date(now); d.setDate(d.getDate() - n); d.setHours(h, 14, 0, 0); return d }
  const month = (i) => new Date(y, mo + i, 1)
  const key = (i) => LONG[month(i).getMonth()].slice(0, 3)
  const asOf = day(new Date(y, mo - 2, 0))   // the end of the month three back
  const plan = {
    asOf, currency: "€", start: 8200, septCeiling: 40, monthEnd: asOf, people: { owner: N.owner, other: N.other },
    months: [-3, -2, -1, 0, 1, 2, 3, 4].map((i) => ({ key: key(i), label: LONG[month(i).getMonth()] })),
    forecast: { mode: "plan", start: 8160 },
    salary: { amount: 3100, from: key(1), min: 2600, max: 3600, step: 50 },
    fixed: N.fixed.map(([name, payee, amount]) => ({ name, payee, amount })),
    loans: [{ name: N.loan[0], payee: N.loan[1], amount: N.loan[2] }],
    subs: N.subs.map(([id, name, payee, amount]) => ({ id, name, payee, amount })).concat([{ id: "news", name: "Newspaper", amount: 8, cancelled: true }]),
    flex: [{ id: "food", label: "Food", plan: 320, min: 150, max: 500, step: 10 }, { id: "out", label: "Going out", plan: 160, min: 0, max: 350, step: 10 }, { id: "misc", label: "Misc", plan: 120, min: 0, max: 300, step: 10 }],
    gemeente: { amount: 240, month: key(2), choices: [{ key: key(2), label: LONG[month(2).getMonth()] }, { key: key(3), label: LONG[month(3).getMonth()] }] },
    extras: [], oneOffs: [{ month: key(3), name: "Dentist", amount: -180 }], bridge: {},
    bank: { rules: [], big: 500, manual: [{ id: "save", name: "Savings", bank: N.bank, bal: 1450, asOf: today }], cards: [{ id: N.cardIds[0], name: "Platinum", bank: N.card }, { id: N.cardIds[1], name: "Gold", bank: N.card }] },
    tasks: [], paul: [],
    debts: { usTotal: "$2,140", usSub: "Two cards, both frozen", order: "Call in this order",
      cards: [{ name: "First card", balance: "$1,290", apr: "24.9%", when: "next month" }, { name: "Second card", balance: "$850", apr: "21.4%", when: "the month after" }],
      dutch: [{ name: "Personal loan", sub: "Fixed for two years", amount: "€210" }], leave: [], note: { title: "Both cards on a plan by spring", body: "Then the loan is the only one left." } },
  }

  const list = []; let n = 0
  const pay = (k, d, amt, who, own) => { if (d <= today) list.push({ id: p2(++n).padStart(4, "0") + "aaaaaaaaaaaa", k, d, amt, who, desc: "", ...(own && { own: true }) }) }
  const A = "aa00000001", B = { rf: "bf00000001", ro: "b000000001", rm: "bc00000001" }, budget = { rf: 320, ro: 160, rm: 120 }
  const bills = [...N.fixed.map(([, who, amt, d]) => [d, who, amt]), [N.loan[3], N.loan[1], N.loan[2]], ...N.subs.map(([, , who, amt, d]) => [d, who, amt])]
  // The same shopping every month: day, pocket, amount.
  const shop = [[1, "rf", 27.3], [2, "rf", 14.8], [4, "ro", 24.5], [5, "rf", 46.2], [6, "rm", 38.5], [8, "rf", 19.4], [10, "rf", 22.9], [11, "ro", 31], [12, "rf", 35.7], [15, "rf", 17.6], [16, "rm", 21.4], [18, "rf", 24.2], [19, "ro", 32], [20, "rf", 28.9], [23, "rm", 15.5], [26, "rf", 24.6]]
  for (const i of [-2, -1, 0]) {
    const ym = day(month(i)).slice(0, 8)
    bills.forEach(([d, who, amt]) => pay(A, ym + p2(d), -amt, who))
    Object.keys(B).forEach((k) => pay(B[k], ym + "01", budget[k], "Top-up", true))
    shop.forEach(([d, k, amt], j) => pay(B[k], ym + p2(d), -amt, N.shops[k][j % N.shops[k].length]))
  }
  pay(A, day(back(36)), -64, N.oneOff); pay(A, day(back(2)), -540, N.big)
  list.sort((a, b) => (a.d < b.d ? 1 : a.d > b.d ? -1 : 0))
  const big = list.find((t) => t.who === N.big), synced = new Date(now.getTime() - 38 * 60e3).toISOString()
  const held = (k) => Math.round((budget[k] + list.filter((t) => t.k === B[k] && t.d.slice(0, 7) === today.slice(0, 7) && t.amt < 0).reduce((s, t) => s + t.amt, 0)) * 100) / 100
  const acct = (k, bal, iban4) => ({ uid: "uid-" + k, k, name: "Account", cur: "EUR", bal, iban4: iban4 ?? null, synced })
  const conn = (id, bank, days, accounts) => ({ id, sid: "sid-" + id, bank, country: "NL", status: "ok", synced, until: new Date(now.getTime() + days * 864e5).toISOString(), accounts })
  const asked = (i, x) => ({ by: N.owner, at: back(-i * 30, 20).toISOString(), ...x })
  return {
    [`plan:${code}`]: plan,
    [`manual:${code}`]: { rev: 1, set: { [N.cardIds[0]]: { bal: 842.1, asOf: day(back(3)), by: N.owner }, [N.cardIds[1]]: { bal: 366.45, asOf: day(back(33)), by: N.owner } } },
    [`asks:${code}`]: { rev: 1, list: [
      { id: "ask00001", q: "Is the dentist in the plan?", by: N.owner, at: back(9, 14).toISOString(), a: "Yes, €180.", aBy: N.other, aAt: back(9, 17).toISOString() },
      { id: "ask00002", q: "Can I buy a winter coat this month?", by: N.owner, at: back(1, 19).toISOString(), a: "Wait for next month. Misc has room again from the 1st.", aBy: N.other, aAt: back(0, 1).toISOString() },
      { id: "ask00003", q: "Did the contract come through?", by: N.other, at: back(0, 2).toISOString() }] },
    [`recalc:${code}`]: { rev: 1, m: { [day(month(-2)).slice(0, 7)]: asked(-2, { feel: "okay" }), [day(month(-1)).slice(0, 7)]: asked(-1, { feel: "good", note: "Fewer dinners out helped." }) } },
    [`bank:${code}`]: { rev: 1, synced, conns: [conn("c1", N.bank, 70, [acct(A, 96.4, "4821")]), conn("c2", N.pocketBank, 41, [acct(B.rf, held("rf")), acct(B.ro, held("ro")), acct(B.rm, held("rm"))])] },
    [`banktx:${code}`]: { rev: 1, list },
    [`tags:${code}`]: { rev: 1, pay: { [list.find((t) => t.who === N.oneOff).id]: { b: "oneoff", by: N.owner } }, payee: {}, acct: { [B.rf]: { p: "food" }, [B.ro]: { p: "out" }, [B.rm]: { p: "misc" } } },
    [`clerk:${code}`]: { rev: 1, qs: [{ id: "q1", status: "open", text: `${N.big}, €540. What was it?`, rows: [big.id], answers: [{ label: "A one-off", b: "oneoff" }, { label: "Everyday", b: "everyday" }, { label: "Someone pays it back", b: "back" }].map((a) => ({ label: a.label, change: { kind: "pay", b: a.b }, was: [null] })), chose: null, at: back(2).toISOString() }] },
    [`logos:${code}`]: N.logos,
  }
}
