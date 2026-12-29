import { useEffect } from "react"
import { Big, E, Keys, Logo, M, Need, Row, SFX, Sec, eur, eurAuto, nowEnv, stepDay, type Nav } from "../ui"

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
  const R = E.path(); if (R?.short) l.push({ t: `${eur(R.short.by)} short by ${E.shortDate(R.short.at)}`, go: () => nav.open({ k: "days" }) })
  R?.waits.filter((w: any) => w.step.late).forEach((w: any) => l.push({ t: `Still waiting for ${w.step.name}`, go: () => nav.open({ k: "days" }) }))
  if (due) l.push({ t: `How did ${due.label} go?`, go: () => E.startRecalc(due) })
  E.savingsAsk().forEach((m: any) => l.push({ t: `Type the ${m.name} balance`, go: () => nav.open({ k: "manual", id: m.id }) }))
  if (E.BANKINFO.conns && !E.bankKey) l.push({ t: "Enter the PIN", go: () => E.openPin("unlock") })
  const F = E.REMOTE
  if (!R && E.changed() && F.by && F.by !== E.ME && F.updated && Date.now() - Date.parse(F.updated) < 3 * 864e5) l.push({ t: `${F.by} changed the plan`, go: () => nav.open({ k: "changed" }), calm: true })
  if (E.alerts === "off") l.push({ t: "Turn on alerts", go: () => E.alertsOn(), calm: true })
  return { l, fx: fx || R?.short }
}


export function Today({ nav }: { nav: Nav }) {
  const way = E.path(); if (way && !way.came) return <TodayWay nav={nav} R={way} />
  return <TodayMonth nav={nav} />
}
const Head = ({ nav, big, line, over }: { nav: Nav; big: string; line: React.ReactNode; over: boolean }) => { const sent = E.sendStatus(); return <header><div className="top"><h1>{new Date().toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })}</h1>
    <button type="button" className="textlink" onClick={() => nav.open({ k: "sound" })}>{SFX.isOn() ? "■" : "□"} Sound</button></div>
  <div className="lead"><Big cursor className={over ? "over" : ""}>{big}</Big><p className="line ty">{line}</p></div>
  {sent && <p className={`sm pt-2 ${sent.warn ? "sig" : "dim"}`} role="status">{sent.text}</p>}</header> }
/** Today on the way to the salary: the budget of these days, and the next payments of the plan.
    After the last budget it says what is left on the day of the salary. */
function TodayWay({ nav, R }: { nav: Nav; R: any }) {
  const locked = E.BANKINFO.conns > 0 && !E.bankKey, p = R.phase, open = R.steps.filter((x: any) => !x.done && !x.hand && !x.spend), n = open.length, next = open.filter((x: any) => x.amount < 0).slice(0, 3), over = (p ? p.rest : R.end) < 0, Q = E.quiet(), { l: top, fx } = needs(nav), days = p && `${p.days} ${p.days === 1 ? "day" : "days"}`, bills = billNeeds()
  useEffect(() => { SFX.alert(!!fx); return () => SFX.alert(false) }, [!!fx])
  return <div className="screen now">
    <Head nav={nav} over={over && !locked} big={locked ? "Locked" : eur(Math.abs(p ? p.rest : R.end))} line={locked ? "The PIN shows what is left." : !p ? <>{over ? "short" : "left"} on {E.shortDate(R.salary.d)}</> : over ? <>over in {p.name}, {days} to go</> : <>{p.short ?? p.name} for {days}. <b>{eurAuto(E.cents(p.rest / Math.max(1, p.days)))} a day</b></>} />
    {top.length > 0 && <div className="panel">{top.map((x) => x.calm ? <Row key={x.t} title={x.t} onClick={x.go} /> : <Need key={x.t} title={x.t} onClick={x.go} />)}</div>}
    {!locked && p && <div className={`tanks n${R.steps.filter((x: any) => x.spend).length} ty`}>{R.steps.filter((x: any) => x.spend).map((x: any) => <button key={x.id} type="button" className={`cell ${x.id === p.id ? "" : "rest"}`} onClick={() => nav.open({ k: "phase", id: x.id })} aria-label={`${x.name}, ${stepDay(x)}: ${E.fmtLeft(x.rest)} left of ${eur(x.budget)}`}>
      <span className="name">{x.name}</span><M className={x.rest < 0 ? "warn" : ""}>{eur(x.rest)}</M><span className="of">{x.id === p.id ? `to ${E.shortDate(x.to)}` : `from ${E.shortDate(x.from)}`}</span>
      <span className="tank" aria-hidden><i style={{ "--v": Math.max(0, Math.min(1, x.rest / x.budget)) } as any} /></span></button>)}</div>}
    {!locked && <Sec title="Coming up" side={<button type="button" className="textlink" onClick={() => nav.open({ k: "days" })}>All {n} ›</button>}>
      {bills.map((t) => <Need key={t} title={t} onClick={() => nav.open({ k: "bills" })} />)}
      {next.length ? next.map((x: any) => <Row key={x.id} className="lrow" title={<><Logo name={x.name} payee={x.payee} /><span className="nm">{x.name}</span></>} value={<><span className={x.late ? "sig" : "dim"}>{x.late ? "Late" : stepDay(x)}</span> <M className="amt">{eurAuto(-x.left)}</M></>} />) : <Row title="Nothing left to pay before the salary" />}
    </Sec>}
    <Keys list={[...(Q ? [{ l: "Quiet days", v: Q.month.n, sub: "this month", go: () => nav.open({ k: "quiet" }) }] : [{ l: "Bank", v: E.BANKINFO.conns ? "Locked" : "Connect", sub: "with a PIN", go: () => nav.go("bank") }]), { l: "Cash", v: "+ Add", sub: "by hand", go: () => nav.open({ k: "cash" }) }]} />
  </div>
}
function TodayMonth({ nav }: { nav: Nav }) {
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
