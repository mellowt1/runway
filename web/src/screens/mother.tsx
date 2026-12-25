import { useEffect, useRef, useState, type ReactNode } from "react"
import { E, SFX, eur, eurAuto, nowEnv, redraw } from "../ui"

const Line = ({ who, children, hi }: { who: string; children: ReactNode; hi?: boolean }) => <div className={`tl ${hi ? "hi" : ""}`}><span className="who">{who}</span><div>{children}</div></div>
const Out = ({ l, v }: { l: string; v: ReactNode }) => <span className="out"><span>{l}</span><span className="leader" /><span>{v}</span></span>

/** One word MOTHER answers herself, at once, from the figures on this phone. Anything else goes to a person. */
const WORDS: Record<string, { what: string; run: () => ReactNode }> = {
  left: { what: "what is left", run: () => { const R = E.path(); if (R && !R.came) return <>{R.phase && <Out l={`${R.phase.name}, ${R.phase.days} days`} v={eurAuto(R.phase.rest)} />}<Out l={`On ${E.shortDate(R.salary.d)}`} v={(R.end < 0 ? "−" : "") + eur(Math.abs(R.end))} /></>; const e = nowEnv(); if (!e) return "The plan has ended."; const left = e.pockets ? e.pocketLeft : e.left; return <>{e.cats.map((c: any) => <Out key={c.id} l={c.label} v={eur(c.left)} />)}<Out l={`${e.daysLeft} days`} v={`${eurAuto(E.cents(Math.max(0, left / Math.max(1, e.daysLeft))))} a day`} /></> } },
  bills: { what: "what is due", run: () => { const W = E.watch(); if (!W) return "No bank connected."; const l = W.items.filter((x: any) => !x.done); return l.length ? l.map((x: any) => <Out key={x.name} l={E.billName(x)} v={`${x.due ? E.shortDate(x.due) : ""} ${eurAuto(x.left)}`} />) : "All paid." } },
  quiet: { what: "quiet days", run: () => { const Q = E.quiet(); return Q ? <><Out l="This month" v={Q.month.n} /><Out l="In a row" v={Q.run} /></> : "No bank connected." } },
  bank: { what: "in the bank", run: () => (E.hasBank() ? <Out l="In the bank" v={eur(E.inTheBank() ?? 0)} /> : "No bank connected.") },
}
type Said = { at: string; w: string }
let said: Said[] = [], cut = ""

/** What a month-end check left behind, in one or two lines. */
function closed(r: any) {
  if (r.skip) return "Not this month"
  const moved = r.flex ? E.PLAN.flex.filter((f: any) => r.flex[f.id] !== undefined && r.was?.[f.id] !== r.flex[f.id]) : []
  return [r.feel && `${r.feel}${r.note ? `. ${r.note}` : ""}`, r.save != null && `Savings ${eur(r.save)}`, ...moved.map((f: any) => `${f.label} ${eur(r.flex[f.id])}`)].filter(Boolean).join("\n") || "Budgets kept"
}

export function Mother() {
  const [text, setText] = useState(""), [pos, setPos] = useState(0), [on, setOn] = useState(false), [to, setTo] = useState<any>(undefined), [err, setErr] = useState(""), [all, setAll] = useState(false)
  const box = useRef<HTMLTextAreaElement>(null), log = useRef<HTMLDivElement>(null), hold = useRef(false)
  const wait = E.toAnswer(), clerk = E.clerkOpen(), helper = E.lc(E.ME) === E.lc(E.PLAN.people.other), other = E.otherName(), due = E.recalcDue()
  // The helper is here to answer, so that prompt starts as a reply; the reader's starts as a question.
  const target = to === null ? null : to ? wait.find((x: any) => x.id === to.id) ?? null : helper ? wait[0] ?? null : null

  // An answer nobody has read yet plays on MOTHER's own screen.
  const news = E.toHear().length
  useEffect(() => { E.motherCheck() }, [news])

  // The terminal follows its last line, unless earlier lines were just asked for.
  useEffect(() => { const down = () => { if (hold.current) { hold.current = false; return } scrollTo(0, document.documentElement.scrollHeight) }; down(); const o = new ResizeObserver(down); o.observe(log.current!); return () => o.disconnect() }, [])

  const run = (w: string) => { SFX.readout(); if (w === "clear") { cut = new Date().toISOString(); said = [] } else said.push({ at: new Date().toISOString(), w }); setText(""); redraw() }
  const send = async () => {
    const t = text.trim(), w = t.toLowerCase().replace(/[?.!]$/, ""); if (!t) return SFX.no()
    setErr("")
    if (!target && (w in WORDS || w === "help" || w === "clear")) return run(w)
    if (!target && clerk[0] && /^\d$/.test(t)) { const n = Number(t), k = clerk[0].answers.length; if (n < 1 || n > k + 1) return SFX.no(); setText(""); return E.clerkAnswer(clerk[0].id, n > k ? null : n - 1) }
    setText(""); setTo(undefined)
    if (!(target ? await E.sendAnswer(target, t) : await E.sendAsk(t))) { setText(t); setTo(target); setErr("Not sent. No connection. Try again.") }
  }
  const lines: { at: string; el: ReactNode }[] = [
    ...E.ASKS.filter((x: any) => !wait.includes(x)).map((x: any) => ({ at: E.toHear().includes(x) ? "9" : x.at, el: <div key={x.id} className="ex">
      <Line who={x.by}>&gt; {x.q}</Line>
      {!x.a ? <Line who=""><span className="dim cur">Sent to {other}. Waiting</span></Line> : E.toHear().includes(x) ? <Line hi who={x.aBy}>Response received<button type="button" className="word opt" onClick={() => E.playAnswer(x)}><b>▸</b> Receive</button></Line> : <Line hi who={x.aBy}>{x.a}</Line>}</div> })),
    ...Object.keys(E.RECALC).map((k) => { const r = E.RECALC[k]; return { at: r.at, el: <div key={k} className="ex"><Line who="Mother">{E.PLAN.months[E.monthIndexOf(k + "-15")]?.label} is closed. How did it go?</Line><Line who={r.by}>&gt; {closed(r)}</Line></div> } }),
    ...E.clerkQs().filter((q: any) => q.status !== "open").map((q: any) => ({ at: q.doneAt ?? q.at, el: <div key={q.id} className="ex"><Line who="Mother">{q.text}</Line><Line who={q.by}>&gt; {q.status === "answered" ? q.answers[q.chose]?.label : q.status === "left" ? "Leave it" : "Changed by hand"}</Line></div> })),
    ...said.map((s, i) => ({ at: s.at, el: <div key={"s" + i} className="ex"><Line who={E.ME}>&gt; {s.w}</Line><Line hi who="Mother">{s.w === "help" ? <>{Object.entries(WORDS).map(([k, x]) => <button key={k} type="button" className="word" onClick={() => run(k)}><Out l={k} v={x.what} /></button>)}<button type="button" className="word" onClick={() => run("clear")}><Out l="clear" v="empty screen" /></button><span className="dim">Anything else goes to {other}.</span></> : WORDS[s.w].run()}</Line></div> })),
  ].filter((l) => l.at > cut).sort((a, b) => (a.at < b.at ? -1 : 1))
  const shown = all ? lines : lines.slice(-3)

  return <div className="screen term" onClick={(e) => { if (!(e.target as HTMLElement).closest("button") && !getSelection()?.toString()) box.current?.focus() }}>
    <header className="ty"><h1>MU/TH/UR 6000</h1><p className="dim">Interface 2037</p><p className="dim">Ready for inquiry. Type <button type="button" className="word in" onClick={() => run("help")}>help</button></p></header>
    <div className="log" ref={log} role="log">
      {shown.length < lines.length && <button type="button" className="word dim" onClick={() => { hold.current = true; SFX.readout(); setAll(true) }}>▴ {lines.length - shown.length} earlier</button>}
      {shown.map((l) => l.el)}
      {due && <div className="ex"><Line hi who="Mother">{due.label} is closing. How did it go?<button type="button" className="word opt" onClick={() => E.startRecalc(due)}><b>▸</b> Begin</button></Line></div>}
      {clerk.map((q: any) => <div key={q.id} className="ex"><Line hi who="Mother">{q.text}{[...q.answers.map((a: any) => a.label), "Leave it"].map((l: string, i: number) => <button key={l} type="button" className="word opt" onClick={() => E.clerkAnswer(q.id, i === q.answers.length ? null : i)}><b>{i + 1}</b> {l}</button>)}</Line></div>)}
      {wait.map((x: any) => <div key={x.id} className="ex"><Line hi who={x.by}>{x.q}{target !== x && <button type="button" className="word opt" onClick={() => { setTo(x); box.current?.focus() }}><b>▸</b> Reply</button>}</Line></div>)}
      <form className={`prompt ${on ? "on" : ""}`} onSubmit={(e) => { e.preventDefault(); send() }}>
        {target && <p className="sm sig">Reply to {target.by} <button type="button" className="textlink" onClick={() => setTo(null)}>Ask instead</button></p>}
        <div className="tl"><span className="who">{E.ME}</span><div className="type"><span className="pre">&gt;</span><div className="mir" aria-hidden>{text.slice(0, pos)}<i>{text[pos] === "\n" ? "" : text[pos] ?? ""}</i>{text.slice(pos + 1)}</div>
          <textarea ref={box} id="ask" name="ask" rows={1} maxLength={240} autoComplete="off" enterKeyHint="send" value={text} aria-label={target ? `Your answer to ${target.by}` : `Your question for ${other}`} onFocus={() => setOn(true)} onBlur={() => setOn(false)}
            onChange={(e) => { SFX.key(); setErr(""); setText(e.target.value); setPos(e.target.selectionStart) }} onSelect={(e) => setPos(e.currentTarget.selectionStart)} onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); send() } }} /></div>
          {text.trim() && <button type="submit" className="chip">Send</button>}</div>
        {err && <p className="sm sig" role="alert">{err}</p>}
      </form>
    </div>
  </div>
}
