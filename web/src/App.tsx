import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Drawer, DrawerContent } from "@/components/ui/drawer"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { Toaster } from "@/components/ui/sonner"
import { SheetBody } from "./sheets"
import { Forecast } from "./screens/forecast"
import { Bank, Debts, Month, Payments, Subs } from "./screens/money"
import { Mother } from "./screens/mother"
import { Today } from "./screens/today"
import { E, SFX, cards, redraw, useEngine, type Nav, type Sheet } from "./ui"

const TABS = [["today", "Today"], ["bank", "Bank"], ["forecast", "Forecast"], ["mother", "Mother"]] as const
const PAGES = ["today", "forecast", "mother", "payments", "bank", "month", "subs", "debts"]
const known = (p: string) => (PAGES.includes(p) ? p : "today")
const here = () => known(location.hash.slice(1))

/** Before the plan is there: the code, once per phone. */
function Code() {
  const [v, setV] = useState<string>(E.CODE)
  return <form className="screen" onSubmit={(e) => { e.preventDefault(); E.useCode(v) }}>
    <header><h1 className="big long cur">Runway</h1></header>
    <div className="grid gap-3"><Input name="code" autoComplete="off" autoCapitalize="none" value={v} onChange={(e) => { SFX.key(); setV(e.target.value) }} placeholder="Your code" aria-label="Your code" />
      {E.BOOTMSG && <p className="sm sig" role="alert">{E.BOOTMSG}</p>}<Button type="submit" size="lg">Open</Button></div></form>
}
/** A phone that was opened without a name in its link. */
const Who = () => <div className="screen"><header><h1>Who is this phone?</h1></header><div className="pair">{[E.PLAN.people.owner, E.PLAN.people.other].map((p: string) => <Button key={p} size="lg" variant="outline" onClick={() => E.setMe(p)}>{p}</Button>)}</div></div>

export function App() {
  useEngine()
  const [page, setPage] = useState(here), [from, setFrom] = useState("bank"), [sheet, setSheet] = useState<Sheet | null>(null), [openS, setOpenS] = useState(false)
  const ready = E.PHASE === "ready" && !!E.ME

  const go = (to: string) => { const p = known(to); setOpenS(false); if (to === "bills" && E.PLAN) setTimeout(() => open({ k: "bills" }), 60); if (p === page) return scrollTo({ top: 0 }); if (p === "subs") setFrom(page === "forecast" ? page : "bank"); if (page === "bank") E.clearBankMsg(); p === "forecast" ? SFX.compute() : SFX.chatter(); E.setPage(p); history.pushState(null, "", "#" + p); setPage(p) }
  const open = (s: Sheet) => { SFX.readout(); E.setSheet(s.k); setSheet(s); setOpenS(true) }
  const close = () => { SFX.close(); setOpenS(false) }
  const nav: Nav = { go, open }
  // The engine calls these; the ref keeps them the newest ones.
  const hooks = useRef({ go, open, close }); hooks.current = { go, open, close }
  useEffect(() => {
    E.connect({ render: redraw, open: (k: any) => hooks.current.open({ k }), close: () => hooks.current.close(), go: (p: string) => hooks.current.go(p), say: (t: string) => toast(t) })
    E.setPage(here()); E.start()
  }, [])

  // Every press is a key on MOTHER's deck, before it changes anything on screen.
  useEffect(() => { const f = (e: PointerEvent) => { SFX.arm(); const t = e.target as HTMLElement; if (t.closest("[data-quiet]")) return; if (t.closest("button, select, label, a, input, [role=slider]")) SFX.key() }; document.addEventListener("pointerdown", f, true); return () => document.removeEventListener("pointerdown", f, true) }, [])
  useEffect(() => { const f = () => { E.setPage(here()); setPage(here()) }; addEventListener("popstate", f); return () => removeEventListener("popstate", f) }, [])
  // MOTHER's own turns, never over an open menu: the month-end questions first, then the daily scan on Today.
  useEffect(() => { E.setSheet(openS ? sheet?.k ?? "open" : null); if (!openS && ready) { const t = setTimeout(() => { E.recalcCheck(); E.quietCheck() }, 400); return () => clearTimeout(t) } }, [page, ready, openS])
  useEffect(() => { if (page !== "mother") scrollTo(0, 0) }, [page])
  // The lines of a screen type in one after the other, in about a second however long it is.
  useLayoutEffect(() => { const l = document.querySelectorAll<HTMLElement>(".app .ty"); l.forEach((x, i) => x.style.setProperty("--i", String(Math.min(i, 26)))) }, [page, ready])

  if (E.PHASE === "code") return <main className="app dark"><Code /></main>
  if (E.PHASE === "ready" && !E.ME) return <main className="app dark"><Who /></main>
  const tab = ["today", "bank", "forecast", "mother"].includes(page) ? page : page === "subs" && from === "forecast" ? from : "bank"
  const call = (id: string) => (!ready ? 0 : id === "mother" ? E.toHear().length + E.toAnswer().length + E.clerkOpen().length + (E.recalcDue() ? 1 : 0)
    : id === "bank" ? E.classified().filter((c: any) => c.b === "check" && !c.hidden).length + cards().filter((c) => c.old).length + (E.hasBank() ? E.BANK.conns.filter((c: any) => E.consentNote(c).warn).length : E.BANKINFO.conns ? 1 : 0) : 0)
  const body = !ready ? <div className="screen" aria-busy="true"><Skeleton className="h-7 w-48" /><Skeleton className="h-20 w-64" /><Skeleton className="h-28" /><Skeleton className="h-40" /></div>
    : { today: <Today nav={nav} />, forecast: <Forecast nav={nav} />, mother: <Mother />, payments: <Payments nav={nav} />, bank: <Bank nav={nav} />, month: <Month nav={nav} />, subs: <Subs nav={nav} from={from} />, debts: <Debts nav={nav} /> }[page]
  return <>
    <main className="app dark" key={page}>{body}</main>
    <nav className="bar" aria-label="Main"><div>{TABS.map(([id, l]) => <button key={id} type="button" aria-current={tab === id ? "page" : undefined} onClick={() => go(id)}><em className={call(id) ? "call" : ""} aria-hidden />{l}{call(id) > 0 && <span className="sr-only">, {call(id)} waiting</span>}</button>)}</div></nav>
    <Drawer open={openS} onOpenChange={(o) => { if (!o) close() }}><DrawerContent aria-describedby={undefined}>{sheet && <SheetBody key={JSON.stringify(sheet)} s={sheet} nav={nav} close={close} />}</DrawerContent></Drawer>
    <Toaster position="top-center" />
  </>
}
