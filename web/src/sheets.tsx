import { useEffect, useState } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { DrawerTitle } from "@/components/ui/drawer"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { Days, Fresh, Months, Result, WhatIf, both } from "./screens/forecast"
import { Big, CardArt, E, Logo, M, Need, Row, SFX, Sec, cards, dayNo, eur, eurAuto, holds, nowEnv, redraw, stepDay, type Nav, type Sheet } from "./ui"

const Title = ({ children }: { children: React.ReactNode }) => <DrawerTitle asChild><h2>{children}</h2></DrawerTitle>
const Amount = ({ v, set, label }: { v: string; set: (s: string) => void; label: string }) => <input className="amount" name="amount" inputMode="decimal" autoComplete="off" placeholder="0" aria-label={label} value={v} onChange={(e) => { const n = e.target.value; SFX.digit(n.slice(-1)); set(n.replace(/[^\d.,]/g, "")) }} />

function Cash({ close }: { close: () => void }) {
  const [v, setV] = useState(""), [cat, setCat] = useState<string>(() => (!E.path() && E.store.get("runway-lastcat")) || E.PLAN.flex[0].id), [day, setDay] = useState<"today" | "yesterday">("today"), [note, setNote] = useState(""), [err, setErr] = useState("")
  const way = E.path(), ph = way?.phase, amt = E.parseAmount(v), c = ph ? { label: ph.name, left: ph.rest } : way ? null : nowEnv()?.cats.find((x: any) => x.id === cat), got = cat === "in"
  const save = () => { if (!(amt > 0)) { SFX.no(); setErr("Type an amount."); return } if (amt > 1e5) { SFX.no(); setErr("That is too much for one entry."); return } if (!got) E.store.set("runway-lastcat", cat); const s = { id: E.newId(), d: day === "today" ? E.todayStr() : E.addDays(E.todayStr(), -1), cat, ...(got && { dir: "in" }), amt: E.cents(amt), ...(note.trim() && { note: note.trim().slice(0, 60) }) }; SFX.ok(); close(); E.queueSpend(s); toast(got ? `${eurAuto(s.amt)} received` : `${eurAuto(s.amt)} added${ph ? " to " + ph.name : way ? "" : " to " + E.flexLabel(cat)}`, { action: { label: "Undo", onClick: () => { SFX.erase(); E.queueDelete(s.id) } } }) }
  return <form className="sheet" onSubmit={(e) => { e.preventDefault(); save() }}><Title>Add cash</Title><Amount v={v} set={(s) => { setErr(""); setV(s) }} label="Amount in euros" />
    <div className="wrapc" role="group" aria-label="Pocket">{[...(way ? [{ id: E.PLAN.flex[0].id, label: "Spent" }] : E.PLAN.flex), { id: "in", label: "Received" }].map((f: any) => <button key={f.id} type="button" className="chip" aria-pressed={cat === f.id} onClick={() => setCat(f.id)}>{f.label}</button>)}</div>
    <div className="wrapc" role="group" aria-label="Day">{(["today", "yesterday"] as const).map((d) => <button key={d} type="button" className="chip" aria-pressed={day === d} onClick={() => setDay(d)}>{d === "today" ? "Today" : "Yesterday"}</button>)}</div>
    <Input name="note" autoComplete="off" value={note} onChange={(e) => setNote(e.target.value)} placeholder="What for" aria-label="What for" />
    <p className={err ? "sm sig" : "sm dim"} role={err ? "alert" : undefined}>{err || (c ? `${c.label} has ${eurAuto(c.left ?? 0)}.` : got ? "Money that came in as cash." : " ")}</p>
    <Button type="submit" size="lg">Add {amt > 0 ? eurAuto(E.cents(amt)) : "cash"}</Button></form>
}

function Pay({ id, close }: { id: string; close: () => void }) {
  const c = E.classified().find((x: any) => x.t.id === id), [all, setAll] = useState(false)
  if (!c) return <div className="sheet"><Title>This payment is gone</Title></div>
  const name = E.payeeName(E.payeeOf(c.t)), acct = E.accountOf(c.t.k), kinds = [...E.BUCKETS, ["save", "Savings"], ["back", "Paid back"], ...(c.t.amt > 0 ? [["in", "Money in"]] : [])]
  const move = (b: string, l: string) => { const body = all ? { payee: E.payeeOf(c.t), b } : { id, b }, back = E.undoFor(body); SFX.ok(); close(); E.tagWrite([body]); toast(`${all ? "Every " + name : c.t.who} is ${l.toLowerCase()}`, { action: { label: "Undo", onClick: () => { SFX.close(); E.tagWrite([back]) } } }) }
  return <div className="sheet"><div><Title>{c.t.who}</Title><p className="sm dim">{E.dayLabel(c.t.d)}, {E.bankShort(acct?.bank)}{c.pocket ? ` ${E.flexLabel(c.pocket)}` : ""}</p></div>
    <Big className="long">{(c.t.amt > 0 ? "+" : "") + eur(Math.abs(c.t.amt), true)}</Big>
    {!c.own && <><div className="wrapc" role="group" aria-label="What was it">{kinds.map(([b, l]: any) => <button key={b} type="button" className="chip" aria-pressed={c.b === b} onClick={() => move(b, l)}>{l}</button>)}</div>
      <label className="srow"><span className="t">Every {name}</span><span className="leader" /><Switch checked={all} onCheckedChange={setAll} /></label>
      <label className="srow"><span className="t">Leave it out</span><span className="leader" /><Switch checked={!!c.hidden} onCheckedChange={(v) => { v ? SFX.erase() : SFX.ok(); E.tagWrite([{ id, hide: v }]) }} /></label></>}
    {c.b === "check" && <p className="sm sig">Not counted until you say what it was.</p>}</div>
}
function Repeat({ id, close }: { id: string; close: () => void }) {
  const r = E.watch()?.recur.find((x: any) => x.key === id)
  if (!r) return <div className="sheet"><Title>Sorted</Title></div>
  const pick = (b: string) => { SFX.ok(); close(); E.tagWrite([{ payee: E.payeeOf(r.list[0].t), b }]) }
  return <div className="sheet"><Title>{r.name}</Title><div className="panel">{r.list.map((c: any) => <Row key={c.t.id} title={E.dayLabel(c.t.d)} value={<M>{eurAuto(c.out)}</M>} />)}</div><div className="pair"><Button size="lg" variant="outline" onClick={() => pick("everyday")}>Everyday</Button><Button size="lg" onClick={() => pick("bills")}>A bill</Button></div></div>
}
function Manual({ id, close }: { id: string; close: () => void }) {
  const m = E.manualAccounts().find((x: any) => x.id === id), [v, setV] = useState(""), [err, setErr] = useState("")
  const save = async () => { const n = E.cents(E.parseAmount(v)); if (!v || !(n >= 0)) { SFX.no(); setErr("Type the balance, for example 1080."); return } if (!(await E.postManual(id, n))) { SFX.no(); setErr("That did not save. Try again."); return } SFX.ok(); close() }
  return <form className="sheet" onSubmit={(e) => { e.preventDefault(); save() }}><div><Title>{m.name} today</Title><p className="sm dim">It was {eur(E.manualBal(m))}</p></div><Amount v={v} set={setV} label="Balance in euros" />{err && <p className="sm sig" role="alert">{err}</p>}<Button type="submit" size="lg">Save</Button></form>
}
function Quiet({ close }: { close: () => void }) {
  const Q = E.quiet()
  if (!Q) return <div className="sheet"><Title>Quiet days</Title><p className="sm dim">This needs the bank.</p></div>
  const scan = E.quietReport(true), R = E.quietRank(Q), today = E.todayStr(), [y, mo] = Q.month.first.split("-").map(Number), lead = (new Date(y, mo - 1, 1).getDay() + 6) % 7, days: string[] = []
  for (let d = Q.month.first; d <= Q.month.last; d = E.addDays(d, 1)) days.push(d)
  return <div className="sheet"><div><Title>Quiet days</Title><p className="sm dim">Days without a card payment or cash. Bills do not count.</p></div>
    <div className="cal" role="img" aria-label={`${Q.month.n} quiet days this month`}>{[..."MTWTFSS"].map((d, i) => <b key={i}>{d}</b>)}{Array.from({ length: lead }, (_, i) => <i key={"x" + i} className="x" />)}{days.map((d) => { const x = Q.at[d]; return <i key={d} className={d > today ? "f" : d === today ? "t" : x?.ok && x.q ? "q" : ""}>{dayNo(d)}</i> })}</div>
    <div className="panel"><Row title="This month" sub={Q.prev ? `${Q.prev.n} last month` : undefined} value={<M>{Q.month.n}</M>} /><Row title="In a row" sub={`Best ${E.qDays(Q.best)}`} value={<M>{Q.run}</M>} /><Row title={R.name} sub={R.next ? `${R.next.need} to ${R.next.name}` : "Top rank"} value={<M>{Q.total}</M>} />{Q.avg && Q.month.n > 0 && <Row title="Held back" sub={`${Q.month.n} days at ${eur(Q.avg)}, a usual day`} value={<M>≈ {eur(Q.month.n * Q.avg)}</M>} />}</div>{scan && <Button size="lg" variant="outline" onClick={() => { close(); setTimeout(() => E.quietScan(scan, true), 260) }}>[ Run the scan ]</Button>}</div>
}
/** One bill the bank has not shown: someone can say it is paid, and take that back. */
function Bill({ id, close }: { id: string; close: () => void }) {
  const st = E.path()?.steps.find((y: any) => "step|" + y.id === id), x = E.watch()?.all.find((y: any) => y.key === id) ?? (st && { name: st.name, amount: Math.abs(st.amount), hand: st.hand, due: st.d })
  if (!x) return <div className="sheet"><Title>Sorted</Title></div>
  const said = E.tags().paid?.[id], put = (on: boolean) => { close(); E.setPaid(id, on) }
  return <div className="sheet"><div className="shead"><Title>{E.billName(x)}</Title>{x.due && <p className="sm dim">{E.shortDate(x.due)}</p>}</div>
    <div className="lead"><Big>{eur(x.amount, true)}</Big><p className="line">{x.hand ? <>paid{said?.by ? `, says ${said.by}` : ""}. Not in the bank</> : "not seen in the bank"}</p></div>
    {x.hand ? said && <Button size="lg" variant="outline" onClick={() => put(false)}>Not paid</Button> : <Button size="lg" onClick={() => put(true)}>It is paid</Button>}</div>
}
/** Every bill of the month in one menu: what is coming first, what is paid after it. */
function Bills({ nav }: { nav: Nav }) {
  const W = E.watch(), today = E.todayStr()
  if (!W) return <div className="sheet"><Title>Bills</Title><p className="sm dim">This needs the bank.</p></div>
  const open = W.items.filter((x: any) => !x.done).sort((a: any, b: any) => ((a.due || "9") < (b.due || "9") ? -1 : 1)), done = W.items.filter((x: any) => x.done).sort((a: any, b: any) => ((a.paid[0]?.d ?? "") < (b.paid[0]?.d ?? "") ? 1 : -1))
  const bad = (x: any) => x.bounced || x.late
  const when = (x: any) => (x.unseen ? "" : x.done ? (x.paid[0] ? E.ordinal(dayNo(x.paid[0].d)) : "By hand") : x.bounced ? "Came back" : x.late ? "Late" : !x.due ? "No day" : x.due === today ? "Today" : E.ordinal(dayNo(x.due)))
  const line = (x: any) => <Row key={x.name} className="lrow" title={<><Logo name={x.name} /><span className="nm">{E.billName(x)}</span></>} value={<><span className={bad(x) ? "sig" : "dim"}>{when(x)}</span> <M className="amt">{eurAuto(x.done ? x.amount : x.left)}</M></>} onClick={() => nav.open(x.paid[0] && x.done && !x.hand ? { k: "pay", id: x.paid[0].id } : { k: "bill", id: x.key })} />
  return <div className="sheet"><div className="shead"><Title>Bills</Title><p className="sm dim">{eur(W.toGo, true)} to go, {W.done} of {W.items.length} paid</p></div>
    {W.short.map((s: any) => <div key={s.k} className="panel"><Need title={`Move ${eurAuto(s.by)} to ${s.acct.replace(" ··", " ")}`} sub={`${eurAuto(s.need)} goes out by ${E.shortDate(s.last)}`} /></div>)}
    <Sec title={`Coming in ${W.label}`}>{open.length ? open.map(line) : <Row title="All paid" />}</Sec>{W.unseen.length > 0 && <Sec title="Not seen in the bank">{W.unseen.map(line)}</Sec>}<Sec title={`Paid in ${W.label}`}>{done.map(line)}</Sec>
    {W.recur.length > 0 && <Sec title="Is this a bill?">{W.recur.map((r: any) => <Row key={r.key} title={r.name} value={<M>{eurAuto(r.amt)}</M>} onClick={() => nav.open({ k: "repeat", id: r.key })} />)}</Sec>}</div>
}
/** One budget on the way to the salary: what is left of it, and what went out. */
function Phase({ id, nav }: { id: string; nav: Nav }) {
  const x = E.path()?.steps.find((y: any) => y.id === id)
  if (!x) return <div className="sheet"><Title>These days are over</Title></div>
  const list = [...E.classified().filter((c: any) => x.ids.includes(c.t.id)).map((c: any) => ({ id: c.t.id, d: c.t.d, n: c.t.who, amt: c.out, pay: true })), ...E.allSpends().filter((s: any) => !E.isIn(s) && s.d >= x.from && s.d <= x.to).map((s: any) => ({ id: s.id, d: s.d, n: s.note || "Cash", amt: s.amt, pay: false }))].sort((a, b) => (a.d < b.d ? 1 : -1))
  return <div className="sheet"><div className="shead"><Title>{x.name}</Title><p className="sm dim">{stepDay(x)}</p></div>
    <div className="lead"><Big className={x.rest < 0 ? "over" : ""}>{eur(Math.abs(x.rest), true)}</Big><p className="line">{x.rest < 0 ? "over" : <>left of {eur(x.budget, true)}. <b>{eurAuto(E.cents(x.rest / Math.max(1, x.days)))} a day</b></>}</p></div>
    {list.length > 0 && <Sec title="Last out">{list.slice(0, 8).map((y) => <Row key={y.id} title={y.n} value={<><span className="dim">{E.shortDate(y.d)}</span> <M className="amt">{eurAuto(y.amt)}</M></>} onClick={() => nav.open({ k: y.pay ? "pay" : "spend", id: y.id })} />)}</Sec>}
    <Button size="lg" onClick={() => nav.open({ k: "cash" })}>+ Cash</Button></div>
}
/** One pocket: what is left, and what went out of it. */
function Pocket({ id, nav }: { id: string; nav: Nav }) {
  const ci = E.monthIndexOf(E.todayStr()), e = nowEnv(), c = e?.cats.find((x: any) => x.id === id), left = c?.left ?? 0
  if (!e || !c) return <div className="sheet"><Title>The plan has ended</Title></div>
  const list = [...E.bankIn(ci).filter((x: any) => x.counts && x.b === "everyday" && x.pocket === id).map((x: any) => ({ id: x.t.id, d: x.t.d, n: x.t.who, amt: x.out, pay: true })), ...E.spendsIn(ci).filter((x: any) => x.cat === id && !E.isIn(x)).map((x: any) => ({ id: x.id, d: x.d, n: x.note || "Cash", amt: x.amt, pay: false }))].sort((a, b) => (a.d < b.d ? 1 : -1))
  return <div className="sheet"><div className="shead"><Title>{c.label}</Title>{!E.path() && <p className="sm dim">of {eur(c.budget)}</p>}</div>
    <div className="lead"><Big className={left < 0 ? "over" : ""}>{eur(left, true)}</Big><p className="line">{E.path() ? "in this pocket" : left < 0 ? "over" : <>left. <b>{eurAuto(E.cents(left / Math.max(1, e.daysLeft)))} a day</b></>}</p></div>
    <Sec title="Last out">{list.slice(0, 5).map((x) => <Row key={x.id} title={x.n} value={<><span className="dim">{E.shortDate(x.d)}</span> <M className="amt">{eurAuto(x.amt)}</M></>} onClick={() => nav.open({ k: x.pay ? "pay" : "spend", id: x.id })} />)}</Sec>
    <div className="pair">{E.hasBank() && <Button size="lg" variant="outline" onClick={() => { E.setFilter({ b: "everyday", m: null, q: "" }); nav.go("payments") }}>All payments</Button>}<Button size="lg" onClick={() => nav.open({ k: "cash" })}>+ Cash</Button></div></div>
}
/** One bank: each account, and how long the connection lasts. */
function Conn({ id, nav }: { id: string; nav: Nav }) {
  const c = E.BANK?.conns.find((x: any) => x.id === id)
  if (!c) return <div className="sheet"><Title>Disconnected</Title></div>
  const h = holds(c), n = E.consentNote(c)
  return <div className="sheet"><div className="shead"><span className="brand"><Logo name={c.bank} /><Title>{E.bankShort(c.bank)}</Title></span><M>{eur(h.sum, true)}</M></div>
    <div className="panel">{h.acc.map((x: any) => <Row key={x.a.k} title={x.p ? E.flexLabel(x.p) : `Current ${x.a.iban4 ?? ""}`} value={eur(x.a.bal, true)} onClick={x.p ? () => nav.open({ k: "pocket", id: x.p }) : undefined} />)}
      {h.save.map((m: any) => <Row key={m.id} title={m.name} sub={`Typed in ${E.shortDate(m.asOf)}`} value={eur(E.manualBal(m), true)} onClick={() => nav.open({ k: "manual", id: m.id })} />)}</div>
    {n.text && <p className={`sm ${n.warn ? "sig" : "dim"}`}>{n.text}</p>}
    {n.warn && c.status !== "error" && <Button size="lg" onClick={() => { nav.go("bank"); E.connectBank(c.bank, c.country) }}>Reconnect</Button>}</div>
}
/** Type what a credit card says today. */
function CardBal({ id, close }: { id: string; close: () => void }) {
  const c = cards().find((x) => x.id === id)!, [v, setV] = useState(""), [err, setErr] = useState("")
  const save = async () => { const n = E.cents(E.parseAmount(v)); if (!v || !(n >= 0)) { SFX.no(); setErr(`Type what the ${c.bank} app says, for example 420,50.`); return } if (!(await E.postManual(id, n))) { SFX.no(); setErr("That did not save. Try again."); return } SFX.ok(); close(); toast(`${c.name} is ${eurAuto(n)}`, c.bal === null ? undefined : { action: { label: "Undo", onClick: () => { SFX.erase(); E.postManual(id, c.bal!, c.asOf!) } } }) }
  return <form className="sheet" onSubmit={(e) => { e.preventDefault(); save() }}><div className="brand"><CardArt id={id} name={c.name} big /><div><Title>{c.bank} {c.name}</Title><p className="sm dim">{c.bal === null ? "Not typed in yet" : `${eur(c.bal, true)} on ${E.shortDate(c.asOf)}`}</p></div></div>
    <Amount v={v} set={(x) => { setErr(""); setV(x) }} label="Balance to pay, in euros" /><p className={err ? "sm sig" : "sm dim"} role={err ? "alert" : undefined}>{err || `The balance in the ${c.bank} app now`}</p><Button type="submit" size="lg">Save</Button></form>
}
function Sound() {
  return <div className="sheet"><Title>Sound</Title>
    <div><label className="srow"><span className="t">Sound</span><span className="leader" /><Switch aria-label="Sound" checked={SFX.isOn()} onCheckedChange={(v) => { SFX.set(v); redraw() }} /></label><label className="srow"><span className="t">Hum</span><span className="leader" /><Switch aria-label="Hum" checked={SFX.isHum()} disabled={!SFX.isOn()} onCheckedChange={(v) => { SFX.setHum(v); redraw() }} /></label>
      {E.alerts !== "none" && <label className="srow"><span className="t">Alerts</span><span className="leader" /><Switch aria-label="Alerts" checked={E.alerts === "on"} disabled={E.alerts !== "off"} onCheckedChange={() => E.alertsOn()} /></label>}</div>
    {E.alerts === "ios" && <p className="sm dim">For alerts: Share, then Add to Home Screen. Your code is {E.CODE}.</p>}{E.alerts === "denied" && <p className="sm dim">Alerts are blocked in this phone's settings.</p>}</div>
}
/** One entry typed in by hand. */
function Spend({ id, close }: { id: string; close: () => void }) {
  const x = E.allSpends().find((y: any) => y.id === id)
  if (!x) return <div className="sheet"><Title>Removed</Title></div>
  const remove = () => { SFX.erase(); close(); E.queueDelete(id); toast(`${eurAuto(x.amt)} removed`, { action: { label: "Undo", onClick: () => { SFX.ok(); E.queueSpend({ id: x.id, d: x.d, cat: x.cat, dir: x.dir, amt: x.amt, note: x.note }, x.by || null) } } }) }
  return <div className="sheet"><div><Title>{x.note || (E.isIn(x) ? "Money in" : "Cash")}</Title><p className="sm dim">{E.dayLabel(x.d)}{E.isIn(x) ? "" : `, ${E.flexLabel(x.cat)}`}{x.by ? `, by ${x.by}` : ""}</p></div><Big className="long">{(E.isIn(x) ? "+" : "") + eur(x.amt, true)}</Big><Button size="lg" variant="outline" onClick={remove}>Remove</Button></div>
}

/** The PIN: entering it, or choosing one. The engine keeps the digits and says what is wrong. */
function Pin() {
  const d = E.pinDraft, title = ({ unlock: "Enter the PIN", set: "Choose a PIN", change: "A new PIN" } as any)[d.mode] ?? "Once more"
  useEffect(() => { const f = (e: KeyboardEvent) => { if (e.metaKey || e.ctrlKey || e.altKey) return; const k = /^\d$/.test(e.key) ? e.key : e.key === "Backspace" ? "del" : ""; if (k) { e.preventDefault(); SFX.digit(k); E.pinKey(k) } else if (e.key === "Enter") { e.preventDefault(); E.pinSubmit() } }; addEventListener("keydown", f); return () => removeEventListener("keydown", f) }, [])
  const key = (k: string) => <button key={k} type="button" data-quiet onClick={() => { SFX.digit(k); E.pinKey(k) }} aria-label={k === "del" ? "Delete" : k}>{k === "del" ? "◂" : k}</button>
  return <div className="sheet"><div><Title>{title}</Title><p className={`sm ${d.err ? "sig" : "dim"}`} role={d.err ? "alert" : undefined}>{d.err || (d.mode === "unlock" ? "It opens the bank on this phone." : d.mode === "change" ? "Every other phone will need it too." : d.mode === "set" ? "Four to eight digits." : "Type it again.")}</p></div>
    <div className="pin" role="img" aria-label={`${d.digits.length} digits entered`}>{Array.from({ length: Math.max(4, d.digits.length) }, (_, i) => <i key={i} className={i < d.digits.length ? "on" : ""} />)}</div>
    <div className="pad">{[..."123456789"].map(key)}<span />{key("0")}{key("del")}</div>
    <Button size="lg" onClick={() => E.pinSubmit()}>{d.mode === "unlock" ? "Unlock" : d.mode === "set" || d.mode === "change" ? "Next" : "Set the PIN"}</Button></div>
}

const LANDS = [["NL", "Netherlands"], ["LT", "Lithuania"], ["BE", "Belgium"], ["DE", "Germany"], ["FI", "Finland"]]
function Connect() {
  const [q, setQ] = useState(""), L = E.BANKS_LIST
  useEffect(() => { if (!Array.isArray(E.BANKS_LIST)) E.loadBanks() }, [])
  const hit = Array.isArray(L) ? L.filter((b: any) => b.name.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 30) : []
  return <Sec title="Connect a bank"><div className="chips py-3" role="group" aria-label="Country">{LANDS.map(([c, l]) => <button key={c} type="button" className="chip" aria-pressed={E.bankCountry === c} onClick={() => E.setCountry(c)}>{l}</button>)}</div>
    {L === "loading" || !L ? <p className="sm dim">Loading</p> : L.error ? <Need title="The banks did not load" sub={String(L.detail || L.error).replace(/_/g, " ").slice(0, 120)} onClick={() => E.loadBanks()} /> : <>
      <Input type="search" name="bank" autoComplete="off" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a bank" aria-label="Find a bank" />
      {hit.length ? hit.map((b: any) => <Row key={b.name + b.country} title={b.name} onClick={() => E.connectBank(b.name, b.country)} />) : <p className="sm dim pt-3">No bank by that name here.</p>}</>}
    {E.bankMsg && <p className="sm sig pt-2" role="status">{E.bankMsg}</p>}</Sec>
}
/** Asks once more before something that cannot be taken back. */
function Sure({ label, ask, yes, go }: { label: string; ask: string; yes: string; go: () => void }) {
  const [on, set] = useState(false)
  return on ? <div className="grid gap-2 py-2"><p className="sm sig">{ask}</p><div className="pair"><Button size="lg" variant="outline" onClick={() => set(false)}>Keep it</Button><Button size="lg" onClick={go}>{yes}</Button></div></div> : <Row title={label} onClick={() => set(true)} />
}
/** The bank's settings: which account is which pocket, the connections, the PIN. */
function Manage({ close }: { close: () => void }) {
  const [add, setAdd] = useState(!E.hasBank()), conns = E.hasBank() ? E.BANK.conns : []
  const link = (k: string, p: string | null) => { SFX.ok(); E.tagWrite([{ acct: k, pocket: p }]) }
  return <div className="sheet"><Title>{conns.length ? "Manage" : "Your bank"}</Title>
    {conns.length > 0 && <Sec title="Which account is which pocket">{conns.flatMap((c: any) => c.accounts.filter((a: any) => !a.cur || a.cur === "EUR").map((a: any) => <div key={a.k} className="acct"><Row title={`${E.bankShort(c.bank)} ${a.iban4 ?? ""}`} value={a.bal == null ? "—" : eur(a.bal, true)} /><div className="wrapc" role="group" aria-label={`Pocket for ${E.bankShort(c.bank)} ${a.iban4 ?? eur(a.bal ?? 0, true)}`}>{[{ id: null, label: "None" }, ...E.PLAN.flex].map((f: any) => <button key={f.label} type="button" className="chip" aria-pressed={E.pocketOfAcct(a.k) === f.id} onClick={() => link(a.k, f.id)}>{f.label}</button>)}</div></div>))}</Sec>}
    {add ? <Connect /> : <Sec title="Banks">{conns.map((c: any) => <Sure key={c.id} label={`Disconnect ${E.bankShort(c.bank)}`} ask="Its payments leave Runway. Coming back means logging in at the bank again." yes="Disconnect" go={() => { close(); E.disconnectBank(c.id) }} />)}<Row title="+ Connect a bank" onClick={() => setAdd(true)} /></Sec>}
    <Sec title="This phone"><Row title="Change the PIN" onClick={() => E.openPin("change")} /><Sure label="Forget this phone" ask="The bank stays connected. This phone will need the PIN again." yes="Forget" go={() => { close(); E.forgetPhone() }} /></Sec></div>
}

/** A month below zero, with two ready ways out, and the note that came with the plan. */
function Fix({ nav, close }: { nav: Nav; close: () => void }) {
  const fx = E.fixes(), n = E.noticeOpen(!!fx), P = E.PLAN, use = (st: any) => { E.useFix(st); close(); toast("The plan is changed") }
  return <div className="sheet">{fx ? <><div className="shead"><Title>{fx.now.month.label} is short</Title><M className="warn">−{eur(fx.now.by)}</M></div>
      <Sec title={fx.aLeft && (!fx.b || fx.bLeft) ? "Each gets closer" : "Pick one"}>
        <Row title={`Spend ${eur(E.cents(E.flexTotal(E.S) - E.flexTotal(fx.a)))} less a month`} sub={P.flex.map((f: any) => `${f.label} ${eur(fx.a[f.id])}`).join(", ") + (fx.aLeft ? `. Still ${eur(fx.aLeft.by)} short` : "")} value="Use" onClick={() => use(fx.a)} />
        {fx.b && <Row title={`Pause ${fx.paused.length} ${fx.paused.length === 1 ? "subscription" : "subscriptions"}`} sub={fx.paused.map((x: any) => x.name).join(", ") + (E.flexTotal(E.S) > E.flexTotal(fx.b) ? `, and ${eur(E.cents(E.flexTotal(E.S) - E.flexTotal(fx.b)))} less a month` : "") + (fx.bLeft ? `. Still ${eur(fx.bLeft.by)} short` : "")} value="Use" onClick={() => use(fx.b)} />}
        <Row title="My own mix" onClick={() => nav.open({ k: "whatif" })} /></Sec></> : <Title>{n ? `Note from ${n.from || P.people.other}` : "Nothing is short"}</Title>}
    {n && <div className="grid gap-3">{fx && <p className="sm dim">Note from {n.from || P.people.other}</p>}<p className="note">{n.body}</p><Button size="lg" variant="outline" onClick={() => { E.noticeRead(); if (!fx) close() }}>Got it</Button></div>}</div>
}
/** What the other person moved, against the plan. */
function Changed() {
  const S = E.S, B = E.BASE, P = E.PLAN, l: [string, string, string][] = []
  P.flex.concat(P.extras ?? []).forEach((f: any) => { if (S[f.id] !== B[f.id]) l.push([f.label, eur(B[f.id]), eur(S[f.id])]) })
  if (S.salary !== B.salary) l.push(["Salary", eur(B.salary), eur(S.salary)])
  if (S.gem !== B.gem) l.push(["Gemeente", E.monthLabel(B.gem), E.monthLabel(S.gem)])
  P.subs.filter((s: any) => !s.cancelled).forEach((s: any) => { const on = S.subs.includes(s.id); if (on !== B.subs.includes(s.id)) l.push([s.name, on ? "off" : "kept", on ? "kept" : "off"]) })
  return <div className="sheet"><div><Title>What changed</Title>{E.REMOTE.by && <p className="sm dim">{E.REMOTE.by}, {E.ago(E.REMOTE.updated)}</p>}</div><div className="panel">{l.length ? l.map(([n, a, b]) => <Row key={n} title={n} value={<><span className="dim">{a} ▸</span> <M>{b}</M></>} />) : <Row title="Nothing differs from the plan" />}</div>
    {l.length > 0 && <Result was={E.model(B).end} now={E.model(S).end} last={P.months.at(-1).label} />}</div>
}

/** The month-end questions, one at a time, each one skippable. */
function Recalc({ close }: { close: () => void }) {
  const d = E.rcDraft, [v, setV] = useState(""), [err, setErr] = useState(""), [busy, setBusy] = useState(false)
  if (!d) return <div className="sheet"><Title>Sorted</Title></div>
  const at = d.steps[d.step], step = (n: number) => { d.step = Math.max(0, Math.min(d.steps.length - 1, d.step + n)); setErr(""); SFX.readout(); redraw() }
  const send = async (skip: boolean) => { setBusy(true); setErr(""); if (!(await E.sendRecalc(skip))) { setBusy(false); setErr("Not sent. Try again.") } }
  const save = async () => { if (!v) return step(1); const n = E.cents(E.parseAmount(v)); if (!(n >= 0 && n < 1e7)) { SFX.no(); setErr("Type the balance, for example 1080."); return } setBusy(true); const ok = await E.postManual(d.acct, n); setBusy(false); if (!ok) { SFX.no(); setErr("That did not save. Try again."); return } d.save = n; SFX.ok(); step(1) }
  const acct = E.manualAccounts().find((m: any) => m.id === d.acct)
  return <div className="sheet"><div className="shead"><Title>{at === "feel" ? `How did ${d.label} go?` : at === "save" ? `${acct?.name ?? "Savings"} today` : at === "flex" ? `Budgets from ${E.PLAN.months[d.i + 1].label}` : "Anything coming up?"}</Title><span className="sm dim whitespace-nowrap">{d.step + 1} of {d.steps.length}</span></div>
    {at === "feel" && <div className="pair">{E.RC_FEELS.map(([k, l]: any) => <Button key={k} size="lg" variant={d.feel === k ? "default" : "outline"} onClick={() => { d.feel = k; step(1) }}>{l}</Button>)}</div>}
    {at === "save" && <><Amount v={v} set={(x) => { setErr(""); setV(x) }} label="Balance in euros" /><Button size="lg" disabled={busy} onClick={save}>{v ? "Next" : "Later"}</Button></>}
    {at === "flex" && <><div className="panel">{E.PLAN.flex.map((f: any) => { const put = (n: number) => { const x = Math.max(f.min, Math.min(f.max, d.flex[f.id] + n * f.step)); if (x === d.flex[f.id]) return SFX.no(); d.flex[f.id] = x; redraw() }; return <div key={f.id} className="step"><span className="t">{f.label}<small>{d.flex[f.id] !== d.was[f.id] ? `Was ${eur(d.was[f.id])}` : `Plan ${eur(f.plan)}`}</small></span><button type="button" className="chip" aria-label={`Less for ${f.label}`} onClick={() => put(-1)}>−</button><M>{eur(d.flex[f.id])}</M><button type="button" className="chip" aria-label={`More for ${f.label}`} onClick={() => put(1)}>+</button></div> })}</div>
      <p className="sm dim">Left end of {E.PLAN.months.at(-1).label}: {eur(E.model({ ...E.S, ...d.flex }).end)}</p><Button size="lg" onClick={() => step(1)}>{E.rcChanged() ? "Next" : "Keep them"}</Button></>}
    {at === "note" && <><Input name="note" autoComplete="off" maxLength={240} value={d.note} onChange={(e) => { SFX.key(); d.note = e.target.value; redraw() }} placeholder="All clear" aria-label={`Costs, changes, or a question for ${E.PLAN.people.other}`} /><p className="sm dim">A cost, a change, or a question for {E.PLAN.people.other}.</p><Button size="lg" disabled={busy} onClick={() => send(false)}>{busy ? "Sending" : "Transmit"}</Button></>}
    {err && <p className="sm sig" role="alert">{err}</p>}
    <div className="pair">{d.step > 0 ? <Button variant="ghost" onClick={() => step(-1)}>Back</Button> : <Button variant="ghost" onClick={close}>Later</Button>}<Button variant="ghost" disabled={busy} onClick={() => send(true)}>Not this month</Button></div></div>
}

export function SheetBody({ s, nav, close }: { s: Sheet; nav: Nav; close: () => void }) {
  if ("id" in s) { if (s.k === "phase") return <Phase id={s.id} nav={nav} />; if (s.k === "pocket") return <Pocket id={s.id} nav={nav} />; if (s.k === "conn") return <Conn id={s.id} nav={nav} />; const P = { card: CardBal, pay: Pay, manual: Manual, repeat: Repeat, spend: Spend, bill: Bill }[s.k]; return <P id={s.id} close={close} /> }
  if (s.k === "cash") return <Cash close={close} />
  if (s.k === "days") return <div className="sheet"><Title>Day by day</Title><Days nav={nav} /></div>
  if (s.k === "fresh") return <div className="sheet"><Title>After the salary</Title><Fresh /></div>
  if (s.k === "months") return <div className="sheet"><Title>Month by month</Title><Months plan={both().plan} real={both().real} /></div>
  if (s.k === "whatif") return <div className="sheet"><Title>What if</Title><WhatIf nav={nav} /></div>
  return { quiet: <Quiet close={close} />, sound: <Sound />, bills: <Bills nav={nav} />, pin: <Pin />, manage: <Manage close={close} />, fix: <Fix nav={nav} close={close} />, changed: <Changed />, recalc: <Recalc close={close} /> }[s.k]
}
