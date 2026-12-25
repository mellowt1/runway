import { useEffect } from "react"
import { Big, E, Keys, Logo, M, Need, Row, SFX, Sec, eur, eurAuto, nowEnv, type Nav } from "../ui"

/** Bills that cost money if they wait. */
function billNeeds() {
  const W = E.watch(), l: string[] = []
  W?.bounced.forEach((x: any) => l.push(`Pay ${E.billName(x)} by hand`))
  W?.short.forEach((s: any) => l.push(`Move ${eurAuto(s.by)} to ${s.acct.replace(/ ··.*/, "")}`))
  if (W?.late.length) l.push(W.late.length === 1 ? `${E.billName(W.late[0])} is late` : `${W.late.length} bills are late`)
  return l
}
/** What else waits for someone, above everything. Most days there is nothing here. */
function needs(nav: Nav) {
  const l: { t: string; go: () => void; calm?: boolean }[] = [], fx = E.fixes(), due = E.recalcDue(), note = E.noticeOpen(!!fx)
  if (fx) l.push({ t: `${fx.now.month.label} is ${eur(fx.now.by)} short`, go: () => nav.open({ k: "fix" }) })
  else if (note) l.push({ t: `Note from ${note.from || E.PLAN.people.other}`, go: () => nav.open({ k: "fix" }) })
  if (due) l.push({ t: `How did ${due.label} go?`, go: () => E.startRecalc(due) })
  E.savingsAsk().forEach((m: any) => l.push({ t: `Type the ${m.name} balance`, go: () => nav.open({ k: "manual", id: m.id }) }))
  if (E.BANKINFO.conns && !E.bankKey) l.push({ t: "Enter the PIN", go: () => E.openPin("unlock") })
  const R = E.REMOTE
  if (E.changed() && R.by && R.by !== E.ME && R.updated && Date.now() - Date.parse(R.updated) < 3 * 864e5) l.push({ t: `${R.by} changed the plan`, go: () => nav.open({ k: "changed" }), calm: true })
  if (E.alerts === "off") l.push({ t: "Turn on alerts", go: () => E.alertsOn(), calm: true })
  return { l, fx }
}

export function Today({ nav }: { nav: Nav }) {
  const locked = E.BANKINFO.conns > 0 && !E.bankKey, e = nowEnv(), left = !e ? E.model(E.S).end : e.pockets ? e.pocketLeft : e.left, over = left < 0, perDay = e?.daysLeft ? Math.max(0, left / e.daysLeft) : 0
  const W = E.watch(), Q = E.quiet(), today = E.todayStr(), list = billNeeds(), days = e && `${e.daysLeft} ${e.daysLeft === 1 ? "day" : "days"}`, { l: top, fx } = needs(nav), sent = E.sendStatus()
  const next = (W?.items ?? []).filter((x: any) => !x.done && x.due && x.due >= today).sort((a: any, b: any) => (a.due < b.due ? -1 : 1)).slice(0, 3), unpaid = W ? W.items.length - W.done : 0, bills = () => nav.open({ k: "bills" })
  // The warning tone, once a day, while a month is below zero.
  useEffect(() => { SFX.alert(!!fx); return () => SFX.alert(false) }, [!!fx])
  return <div className="screen now">
    <header><div className="top"><h1>{new Date().toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })}</h1>
        <button type="button" className="textlink" onClick={() => nav.open({ k: "sound" })}>{SFX.isOn() ? "■" : "□"} Sound</button></div>
      <div className="lead"><Big cursor className={over && !locked ? "over" : ""}>{locked ? "Locked" : eur(Math.abs(left))}</Big>
        <p className="line ty">{locked ? "The PIN shows what is left." : !e ? <>left end of {E.PLAN.months.at(-1).label}</> : over ? <>over in {e.label}, {days} to go</> : <>left for {days}. <b>{eurAuto(E.cents(perDay))} a day</b></>}</p></div>
      {sent && <p className={`sm pt-2 ${sent.warn ? "sig" : "dim"}`} role="status">{sent.text}</p>}</header>

    {top.length > 0 && <div className="panel">{top.map((x) => x.calm ? <Row key={x.t} title={x.t} onClick={x.go} /> : <Need key={x.t} title={x.t} onClick={x.go} />)}</div>}

    {e && !locked && <div className="tanks ty">{e.cats.map((c: any) => <button key={c.id} type="button" className="cell" onClick={() => nav.open({ k: "pocket", id: c.id })} aria-label={`${c.label}: ${E.fmtLeft(c.left ?? 0)} left of ${eur(c.budget ?? 0)}`}>
      <span className="name">{c.label}</span><M className={c.left < 0 ? "warn" : ""}>{eur(c.left ?? 0)}</M><span className="of">of {eur(c.budget ?? 0)}</span>
      <span className="tank" aria-hidden><i style={{ "--v": Math.max(0, Math.min(1, c.budget ? c.left / c.budget : 0)) } as any} /></span></button>)}</div>}

    {W && <Sec title="Next bills" side={<button type="button" className="textlink" onClick={bills}>All {W.items.length} ›</button>}>
      {list.map((t) => <Need key={t} title={t} onClick={bills} />)}
      {next.length ? next.map((x: any) => <Row key={x.name} className="lrow" title={<><Logo name={x.name} /><span className="nm">{E.billName(x)}</span></>} value={<><span className="dim">{x.due === today ? "Today" : E.shortDate(x.due)}</span> <M className="amt">{eurAuto(x.left)}</M></>} />) : unpaid > 0 ? <Row title={`${unpaid} still to pay`} onClick={bills} /> : <Row title="Nothing left to pay this month" />}
    </Sec>}

    <Keys list={[...(Q ? [{ l: "Quiet days", v: Q.month.n, sub: "this month", go: () => nav.open({ k: "quiet" }) }] : [{ l: "Bank", v: E.BANKINFO.conns ? "Locked" : "Connect", sub: "with a PIN", go: () => nav.go("bank") }]), { l: "Cash", v: "+ Add", sub: "by hand", go: () => nav.open({ k: "cash" }) }]} />
  </div>
}
