import { useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { Slider } from "@/components/ui/slider"
import { Big, E, Keys, M, Need, Row, SFX, eur, type Nav } from "../ui"
import { course, voyage } from "../voyage"

/** The flight: the ship is today, the planet is the last month of the plan and grows as it comes closer. */
function Flight() {
  const cv = useRef<HTMLCanvasElement>(null), fly = useRef<ReturnType<typeof voyage> | null>(null), nd = course()
  useEffect(() => { const v = (fly.current = voyage(cv.current!)); v.set(course()); return () => { v.stop(); fly.current = null } }, [])
  useEffect(() => { fly.current?.set(nd) })
  return <canvas ref={cv} role="img" aria-label={nd.p >= 1 ? `The ship has arrived at ${nd.dest}.` : `The ship on its way to ${nd.dest}, ${nd.left.toFixed(1)} months to go.`} />
}

/** What the flight says in words, with the closed months under it. */
function Verdict() {
  const tk = E.onTrack(), nd = course(), [why, setWhy] = useState(false)
  const head = nd.sev === "on" ? (nd.p >= 1 ? "Arrived" : "On course") : nd.sev === "dev" ? "Course deviation" : "Off course"
  const sub = nd.sev === "on" ? (nd.ahead ? `${eur(nd.gap)} ahead of the plan` : "Kept to the plan") : `${eur(-nd.gap)} behind the plan`
  return <div className={`panel log ${nd.sev === "on" ? "" : "dev"}`}>
    <button type="button" className={`verdict ${nd.sev === "on" ? "" : "dev"}`} aria-expanded={why} onClick={() => { setWhy(!why); SFX.readout() }}><b>{nd.sev === "on" ? "■" : "▲"} {head}</b><span className="rt"><span>{sub}</span><span>{tk.why.length ? (why ? "Hide ›" : "Why ›") : ""}</span></span></button>
    <div className="route" aria-hidden>{nd.cells.map((c: any, i: number) => <span key={c.key} className={c.cls.includes("bad") ? "lost" : c.cls.includes("now") ? "now" : i < nd.ci ? "kept" : ""}><b>{c.mark}</b>{c.key}</span>)}</div>
    {why && tk.why.map((x: any, i: number) => <Row key={i} title={x.name} sub={x.label} value={<M>{x.amount > 0 ? "+" : ""}{eur(x.amount)}</M>} />)}
  </div>
}

/** The plan and how it goes now; the same twice when the plan has no separate track. */
export const both = () => { const tk = E.onTrack(); if (tk) return tk; const plan = E.model(E.S); return { plan, real: plan } }

export function Months({ plan, real }: { plan: any; real: any }) {
  const now = E.PLAN.months[E.monthIndexOf(E.todayStr())]?.key, [sel, setSel] = useState<string>(now ?? plan.M[0].key)
  const hi = Math.max(0, ...plan.M.map((m: any) => m.bal), ...real.M.map((m: any) => m.bal)), lo = Math.min(0, ...plan.M.map((m: any) => m.bal), ...real.M.map((m: any) => m.bal)), span = hi - lo || 1
  const y = (v: number) => ((hi - v) / span) * 100, m = plan.by[sel], r = real.by[sel], gap = Math.abs(r.bal - m.bal) >= 25
  return <div className="panel">
    <div className="months" role="group" aria-label="What is left at the end of each month">{plan.M.map((x: any) => { const rr = real.by[x.key].bal; return <button key={x.key} type="button" aria-pressed={sel === x.key} aria-label={`${x.label}: ${eur(x.bal)} left`} onClick={() => setSel(x.key)}>
      <span className="col"><i style={{ top: `${y(Math.max(0, x.bal))}%`, height: `${Math.max(1, (Math.abs(x.bal) / span) * 100)}%` }} />{Math.abs(rr - x.bal) >= 25 && <u style={{ top: `${y(rr)}%` }} />}<u className="zero" style={{ top: `${y(0)}%` }} /></span>{x.key}</button> })}</div>
    <Row title={`End of ${m.label}`} sub={gap ? `${eur(r.bal)} as it goes now` : undefined} value={eur(m.bal)} />
    {m.items.map((it: any, i: number) => <Row key={i} title={it.name} value={<M className={it.amount > 0 ? "okc" : ""}>{it.amount > 0 ? "+" : ""}{eur(it.amount)}</M>} />)}
  </div>
}

function Lever({ id, label, min, max, step, plan }: { id: string; label: string; min: number; max: number; step: number; plan: number }) {
  const v = Number(E.S[id]) || 0, at = (plan - min) / (max - min)
  return <div className="lever"><div className="rt"><span>{label}</span><span className="leader" /><M>{eur(v)}</M></div>
    <div className="slide" data-vaul-no-drag><span className="mark" style={{ left: `calc(9px + (100% - 18px) * ${at})` }} /><Slider aria-label={label} value={[v]} min={min} max={max} step={step} onValueChange={([n]) => { E.setState({ ...E.S, [id]: n }) }} onValueCommit={() => { SFX.compute(); E.push() }} /></div>
    <span className="sm dim">{v === plan ? "As planned" : `Plan ${eur(plan)}`}</span></div>
}

export function WhatIf({ nav }: { nav: Nav }) {
  const cur = E.model(E.S), base = E.model(E.BASE), P = E.PLAN, sal = P.salary
  return <><div className="panel">
    {P.flex.map((f: any) => <Lever key={f.id} {...f} />)}
    <Lever id="salary" label={`Salary, from ${E.monthLabel(sal.from)}`} min={sal.min} max={sal.max} step={sal.step} plan={sal.amount} />
    {(P.extras ?? []).map((x: any) => <Lever key={x.id} {...x} />)}
    {P.gemeente?.choices?.length > 0 && <div className="lever"><div className="rt"><span>Gemeente {eur(P.gemeente.amount)}</span></div><div className="wrapc pt-2" role="group" aria-label="Month the gemeente lands in">{P.gemeente.choices.map((c: any) => <button key={c.key} type="button" className="chip" aria-pressed={E.S.gem === c.key} onClick={() => { E.setState({ ...E.S, gem: c.key }); SFX.compute(); E.push() }}>{c.label}</button>)}</div></div>}
    <Row title="Subscriptions" value={<M>{eur(cur.subsT, true)}</M>} onClick={() => nav.go("subs")} />
  </div><Result was={base.end} now={cur.end} last={P.months.at(-1).label} /></>
}

export function Forecast({ nav }: { nav: Nav }) {
  const cur = E.model(E.S), last = E.PLAN.months.at(-1).label, m = E.PLAN.months[E.monthIndexOf(E.todayStr())], tk = both(), short = E.shortOf(E.S)
  return <div className="screen fly">
    <header className={E.onTrack() ? `space ${short ? "less" : ""}` : ""}>{E.onTrack() && <Flight />}<div className="top"><h1>Coming months</h1></div>
      <div className="lead"><Big>{eur(cur.end)}</Big><p className="line ty">left end of {last}</p></div></header>
    {short && <div className="panel"><Need title={`${short.month.label} is ${eur(short.by)} short`} onClick={() => nav.open({ k: "fix" })} /></div>}
    {E.onTrack() && <Verdict />}
    <Keys list={[{ l: "Month by month", v: tk.plan.by[m?.key] ? eur(tk.plan.by[m.key].bal) : "Open", sub: m ? `end of ${m.label}` : "the plan", go: () => nav.open({ k: "months" }) },
      { l: "What if", v: E.changed() ? "Changed" : "Try it", sub: E.changed() ? "not the plan" : "move a budget", warn: E.changed(), go: () => nav.open({ k: "whatif" }) }]} />
  </div>
}
export function Result({ was, now, last }: { was: number; now: number; last: string }) {
  return <div className="result" role="status"><span className="sm dim">End of {last}</span><span className="flex items-center gap-3"><span><M className="was">{eur(was)} ▸ </M><M className="now">{eur(now)}</M></span>
    <Button variant="outline" aria-label="Back to the plan" onClick={() => { SFX.wipe(); E.resetAll() }}>Reset</Button></span></div>
}
