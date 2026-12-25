import { useState, type ReactNode } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { Big, CardArt, E, Keys, Logo, M, Need, Row, SFX, Sec, cards, eur, eurAuto, holds, nowEnv, type Nav } from "../ui"
import { Result } from "./forecast"

const Page = ({ nav, title, back = "bank", big, line, children, side }: { nav: Nav; title: string; back?: string; big?: string; line?: ReactNode; children: ReactNode; side?: ReactNode }) => <div className="screen">
  <header><div className="top"><Button variant="outline" onClick={() => nav.go(back)}>‹ {back}</Button><h1>{title}</h1></div>
    {big && <div className="lead"><Big>{big}</Big>{line && <p className="line ty">{line}</p>}{side}</div>}</header>{children}</div>

export function Payments({ nav }: { nav: Nav }) {
  if (!E.hasBank()) return <Page nav={nav} title="Payments"><Need title={E.bankKey ? "Connect a bank" : "Enter the PIN"} onClick={() => (E.bankKey ? nav.open({ k: "manage" }) : E.openPin(E.BANKINFO.pin ? "unlock" : "set"))} /></Page>
  const f = E.payFilter, all = E.classified(), hand = E.allSpends(), hid = f.b === "hidden", cash = f.b === "cash"
  if (cash) hand.sort((a: any, b: any) => (a.d < b.d ? 1 : -1))
  const list = cash ? [] : E.visiblePayments().filter((c: any) => !!c.hidden === hid), shown = list.slice(0, 120), days: string[] = [...new Set<string>(shown.map((c: any) => c.t.d))]
  const chips = [["all", "All"], ...(all.some((c: any) => c.b === "check") ? [["check", "To sort"]] : []), ...E.BUCKETS, ["save", "To savings"], ["in", "Money in"], ...(hand.length ? [["cash", "By hand"]] : []), ...(all.some((c: any) => c.hidden) ? [["hidden", "Not counted"]] : [])]
  const set = E.setFilter
  return <Page nav={nav} title="Payments">
    <div className="sec"><label className="compose"><Input type="search" name="find" autoComplete="off" value={f.q} onChange={(e) => set({ q: e.target.value })} placeholder="Find a payee" aria-label="Find a payee" /></label>
      <div className="chips pt-3" role="group" aria-label="Kind">{chips.map(([b, l]) => <button key={b} type="button" className="chip" aria-pressed={f.b === b} onClick={() => set({ b })}>{l}</button>)}</div></div>
    {cash && <div className="panel">{hand.slice(0, 120).map((x: any) => <Row key={x.id} title={x.note || (E.isIn(x) ? "Money in" : "Cash")} sub={`${E.shortDate(x.d)}${E.isIn(x) ? "" : ", " + E.flexLabel(x.cat)}`} value={<M className={E.isIn(x) ? "okc" : ""}>{E.isIn(x) ? "+" : ""}{eurAuto(x.amt)}</M>} onClick={() => nav.open({ k: "spend", id: x.id })} />)}</div>}
    {!shown.length && !cash && <p className="dim">Nothing here. <button type="button" className="textlink" onClick={() => set({ b: "all", q: "" })}>Show all payments</button></p>}
    {days.map((d) => <Sec key={d} title={E.dayLabel(d)}><div className="panel">{shown.filter((c: any) => c.t.d === d).map((c: any) => <Row key={c.t.id} title={c.t.who} sub={c.own ? "Between your accounts" : c.pocket ? E.flexLabel(c.pocket) : E.bucketLabel(c.b)} value={<M className={c.t.amt > 0 ? "okc" : c.b === "check" ? "sig" : ""}>{c.t.amt > 0 ? "+" : ""}{eurAuto(Math.abs(c.t.amt))}</M>} onClick={() => nav.open({ k: "pay", id: c.t.id })} />)}</div></Sec>)}
    {list.length > shown.length && <p className="sm dim">The newest {shown.length} of {list.length}. Search to find older ones.</p>}
  </Page>
}

/** The banks, the cards, and everything about money that does not need to be on Today. */
export function Bank({ nav }: { nav: Nav }) {
  const cur = E.model(E.S), has = E.hasBank(), n = E.classified().filter((c: any) => c.b === "check" && !c.hidden).length, list = cards(), busy = E.bankMsg === "Syncing…", msg = busy ? "" : E.bankMsg
  return <div className="screen now">
    <header><div className="top"><h1>In the bank</h1>{has && <button type="button" className="textlink" disabled={busy} onClick={() => E.syncNow()}>{busy ? "Syncing" : `Synced ${E.syncedAt()}`} ↻</button>}</div>
      <div className="lead"><Big>{eur(has ? E.inTheBank() ?? 0 : E.PLAN.start)}</Big>{!has && <p className="line">on {E.shortDate(E.PLAN.asOf)}, from the plan</p>}</div>
      {msg && <p className="sm dim pt-2" role="status">{msg}</p>}</header>
    {!has && <div className="panel"><Need title={E.bankKey ? "Connect a bank" : E.BANKINFO.pin ? "Enter the PIN" : "Choose a PIN"} onClick={() => (E.bankKey ? nav.open({ k: "manage" }) : E.openPin(E.BANKINFO.pin ? "unlock" : "set"))} /></div>}
    {has && <Sec title="Banks" side={<button type="button" className="textlink" onClick={() => nav.open({ k: "manage" })}>Manage ›</button>}>{E.BANK.conns.map((c: any) => { const h = holds(c), note = E.consentNote(c); return <Row key={c.id} className="brow" title={<><Logo name={c.bank} /><span>{E.bankShort(c.bank)}<small className={note.warn ? "sig" : ""}>{note.warn ? note.text : h.say}</small></span></>} value={eur(h.sum, true)} onClick={() => nav.open({ k: "conn", id: c.id })} /> })}</Sec>}
    {list.length > 0 && <Sec title="Cards, to pay" side={<M>{eur(E.cents(list.reduce((t, c) => t + (c.bal ?? 0), 0)), true)}</M>}>{list.map((c) => <Row key={c.id} className="brow" title={<><CardArt id={c.id} name={c.name} /><span>{c.bank} {c.name}<small className={c.old ? "sig" : ""}>{c.bal === null ? "Not typed in yet" : c.old ? `Update, from ${E.shortDate(c.asOf)}` : `From ${E.shortDate(c.asOf)}`}</small></span></>} value={c.bal === null ? "Add" : eur(c.bal, true)} onClick={() => nav.open({ k: "card", id: c.id })} />)}</Sec>}
    <Keys list={[{ l: "Payments", v: n ? `${n} to sort` : "All", warn: n > 0, go: () => { E.setFilter({ b: n ? "check" : "all", m: null, q: "" }); nav.go("payments") } }, { l: "Every month", v: eur(cur.monthly), go: () => nav.go("month") }, { l: "Subscriptions", v: eur(cur.subsT, true), go: () => nav.go("subs") }, { l: "Debts", v: E.PLAN.debts.usTotal, go: () => nav.go("debts") }]} />
  </div>
}

export function Month({ nav }: { nav: Nav }) {
  const way = E.path(), cur = E.model(E.S), ci = E.monthIndexOf(E.todayStr()), e = nowEnv(), list = E.bankIn(ci), P = E.PLAN, sum = E.sum
  const rows = [["Fixed costs", sum(P.fixed), null], ["Loans", sum(P.loans), null], ["Subscriptions", cur.subsT, () => nav.go("subs")], ["Everyday", E.flexTotal(E.S), () => nav.go("forecast")]].slice(0, way ? 3 : 4) as [string, number, (() => void) | null][]
  const so = [["Everyday", E.flexTotal(E.S), e ? E.cents(e.bank + e.logged) : 0, "everyday"], ["Bills", sum(P.fixed) + cur.subsT, E.bucketSum(list, "bills"), "bills"], ["Debt payments", sum(P.loans), E.bucketSum(list, "debt"), "debt"], ["One-offs", 0, E.bucketSum(list, "oneoff"), "oneoff"]] as [string, number, number, string][]
  return <Page nav={nav} title="Every month" big={eur(way ? cur.monthly - E.flexTotal(E.S) : cur.monthly)} line={way ? "in bills in a normal month." : "is what a normal month costs."}>
    <Sec title="Where it goes"><div className="panel">{rows.map(([l, v, go]) => <Row key={l} title={l} value={<M>{eur(v)}</M>} onClick={go ?? undefined} />)}</div></Sec>
    {e && E.hasBank() && <Sec title={`${e.label} so far`}><div className="panel">{so.map(([l, p, v, b]) => <Row key={b} title={l} sub={way ? undefined : p ? `of ${eur(p)} planned` : "None planned"} value={<M className={!way && v > p ? "sig" : ""}>{eur(v)}</M>} onClick={() => { E.setFilter({ b, m: ci, q: "" }); nav.go("payments") }} />)}</div></Sec>}
  </Page>
}

export function Subs({ nav, from }: { nav: Nav; from: string }) {
  const cur = E.model(E.S), base = E.model(E.BASE), live = E.PLAN.subs.filter((s: any) => !s.cancelled), gone = E.PLAN.subs.filter((s: any) => s.cancelled)
  const flip = (id: string, on: boolean) => { E.setState({ ...E.S, subs: on ? [...E.S.subs, id] : E.S.subs.filter((x: string) => x !== id) }); on ? SFX.ok() : SFX.erase(); E.push() }
  return <Page nav={nav} back={from} title="Subscriptions" big={eur(cur.subsT, true)} line={<>a month, <b>{eur(cur.subsT * 12)} a year.</b></>}>
    <div className="panel">{live.map((s: any) => { const on = E.S.subs.includes(s.id); return <label key={s.id} className="srow ty"><Logo name={s.name} /><span className={`t ${on ? "" : "dim"}`}>{s.name}</span><span className="leader" /><M className={on ? "" : "dim"}>{eur(s.amount, true)}</M><Switch checked={on} onCheckedChange={(v) => flip(s.id, v)} aria-label={`Keep ${s.name}`} /></label> })}</div>
    {!E.path() && cur.subsT !== base.subsT && <Result was={base.end} now={cur.end} last={E.PLAN.months.at(-1).label} />}
    {gone.length > 0 && <Sec title="Cancelled"><div className="panel">{gone.map((s: any) => <Row key={s.id} className="lrow" title={<><Logo name={s.name} /><span className="nm">{s.name}</span></>} value={<M className="dim">{eur(s.amount, true)}</M>} />)}</div></Sec>}
  </Page>
}

export function Debts({ nav }: { nav: Nav }) {
  const D = E.PLAN.debts
  return <Page nav={nav} title="Debts" big={D.usTotal} line={D.usSub}>
    <Sec title={D.order}><div className="panel trail">{D.cards.map((c: any, i: number) => <Row key={c.name} d={i + 1} title={c.name} sub={`${c.apr}, ${c.when}`} value={<M>{c.balance}</M>} />)}</div></Sec>
    <Sec title="In the Netherlands"><div className="panel">{D.dutch.map((r: any) => <Row key={r.name} title={r.name} sub={r.sub} onClick={r.lever && !E.path() ? () => nav.open({ k: "whatif" }) : undefined} value={<M>{r.amount ?? (r.lever === "gem" ? E.monthLabel(E.S.gem) : eur(Number(E.S[r.lever]) || 0))}</M>} />)}</div></Sec>
    <Sec title="The goal"><div className="panel"><Row title={D.note.title} sub={D.note.body} /></div></Sec>
  </Page>
}
