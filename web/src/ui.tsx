import { useSyncExternalStore, type ReactNode } from "react"
// @ts-ignore the engine is plain JavaScript
import * as Engine from "./engine.js"
/** The maths, the bank rules, the writes and the sounds. A namespace, so its variables stay live. */
export const E = Engine as any
export const SFX = E.SFX

let tick = 0
const ears = new Set<() => void>()
export const redraw = () => { tick++; ears.forEach((f) => f()) }
export const useEngine = () => useSyncExternalStore((f) => (ears.add(f), () => ears.delete(f)), () => tick)

export type Sheet = { k: "cash" | "quiet" | "sound" | "bills" | "months" | "whatif" | "pin" | "manage" | "fix" | "changed" | "recalc" | "days" | "fresh" } | { k: "pocket" | "conn" | "card" | "pay" | "manual" | "repeat" | "spend" | "phase" | "bill"; id: string }
/** What every screen gets: where to go and what to open. */
export type Nav = { go: (page: string) => void; open: (s: Sheet) => void }

export const eur = (v: number, cents = false): string => E.fmt(v, cents)
export const eurAuto = (v: number): string => E.fmtAmt(v)
export const M = ({ children, className = "" }: { children: ReactNode; className?: string }) => <span className={`m ${className}`}>{children}</span>
export const Big = ({ children, className = "", cursor }: { children: string; className?: string; cursor?: boolean }) => <p className={`big ty ${children.length > 6 ? "long" : ""} ${cursor ? "cur" : ""} ${className}`}>{children}</p>

export function Sec({ title, side, children }: { title: string; side?: ReactNode; children?: ReactNode }) {
  return <section className="sec"><div className="sechead ty"><h2>{title}</h2>{side}</div>{children}</section>
}
/** A name, dots, its value. With onClick it is a button and ends in ›. `d` is a day in front of the name. */
export function Row({ title, sub, value, onClick, className = "", label, d }: { title: ReactNode; sub?: ReactNode; value?: ReactNode; onClick?: () => void; className?: string; label?: string; d?: ReactNode }) {
  const inside = <><span className="rt" data-d={d ?? ""}><span className="t">{title}</span>{(value !== undefined || onClick) && <span className="leader" />}<span className="v">{value}{onClick && " ›"}</span></span>{sub ? <small>{sub}</small> : null}</>
  return onClick ? <button type="button" className={`row ty ${className}`} onClick={onClick} aria-label={label}>{inside}</button> : <div className={`row ty ${className}`}>{inside}</div>
}
export const Need = ({ title, sub, onClick }: { title: string; sub?: string; onClick?: () => void }) => <Row className="need" title={<><span className="tri" aria-hidden>▲</span>{title}</>} sub={sub} onClick={onClick} />
export const longDay = (d: string) => { const [y, m, n] = d.split("-").map(Number); return new Date(y, m - 1, n).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }) }
export const dayNo = (d: string) => Number(d.slice(8))

/** The logo beside a bill or a bank. It comes from the Worker (see logos in engine.js); without one, the first letter. */
export function Logo({ name, payee }: { name: string; payee?: string | string[] }) {
  const all = [...E.PLAN.fixed, ...E.PLAN.subs, ...E.PLAN.loans], who = all.find((x: any) => x.name === name)?.payee ?? name, img = E.logoOf(payee ?? who) ?? E.logoOf(name)
  return <span className="logo" aria-hidden>{img ? <img src={img} alt="" /> : <b>{name[0]}</b>}</span>
}
/** Two or three keys in a row; each opens a submenu. */
export const Keys = ({ list }: { list: { l: string; v: ReactNode; go: () => void; warn?: boolean; sub?: string }[] }) => <div className={`tanks keys n${list.length} ty`}>{list.map((k) => <button key={k.l} type="button" className="cell" onClick={k.go}><span className="name">{k.l} ›</span><M className={k.warn && !k.sub ? "warn" : ""}>{k.v}</M>{k.sub && <span className={`of ${k.warn ? "warn" : ""}`}>{k.sub}</span>}</button>)}</div>

/** The credit cards the plan lists. Their balance is typed in by hand and is money to pay, so it never counts as money in the bank. */
export type Card = { id: string; name: string; bank: string; bal: number | null; asOf: string | null; old: boolean }
export const cards = (): Card[] => (E.PLAN.bank?.cards ?? []).map((c: any) => { const m = E.MANUAL[c.id]; return { ...c, bal: m ? m.bal : null, asOf: m?.asOf ?? null, old: !!m && E.daysFrom(m.asOf, E.todayStr()) > 31 } })
export function CardArt({ id, name, big }: { id: string; name: string; big?: boolean }) { const img = E.LOGOS?.cards?.[id]; return img ? <img className={`cardart ${big ? "big" : ""}`} src={img} alt="" /> : <span className={`cardart none ${big ? "big" : ""}`} aria-hidden>{name[0]}</span> }
/** The day of a step on the way to the salary, in a few letters. */
export const stepDay = (x: any): string => x.when ?? (x.spend ? (x.from.slice(0, 7) === x.to.slice(0, 7) ? `${dayNo(x.from)} to ${E.shortDate(x.to)}` : `${E.shortDate(x.from)} to ${E.shortDate(x.to)}`) : E.shortDate(x.d))
/** This month's budgets, or null once today is outside the months of the plan. */
export const nowEnv = () => { const i = E.monthIndexOf(E.todayStr()); return E.inRange(i) ? E.envelope(i) : null }
/** Everything held at one bank: its connected accounts and the savings typed in for it. */
export function holds(c: any) {
  const acc = c.accounts.map((a: any) => ({ a, p: E.pocketOfAcct(a.k) })), save = E.manualAccounts().filter((m: any) => E.bankShort(m.bank) === E.bankShort(c.bank)), pk = acc.filter((x: any) => x.p).length, cur = acc.length - pk
  return { acc, save, sum: E.cents(acc.reduce((t: number, x: any) => t + (x.a.bal ?? 0), 0) + save.reduce((t: number, m: any) => t + E.manualBal(m), 0)), say: [cur && "Current", pk && `${pk} pockets`, save.length && "savings"].filter(Boolean).join(" + ") }
}
