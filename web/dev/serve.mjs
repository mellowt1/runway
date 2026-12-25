// The built page with the real Worker behind it, on this machine only: a stand-in for the
// Worker's storage and for the bank, filled with made-up money. Nothing goes out.
//   npm --prefix web run try            then open the address it prints. The PIN is 1234.
//   RUNWAY_SAMPLE=<file.local.mjs>      other names and logos for the made-up money
import { createServer } from "node:http"
import fs from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"
import worker from "../../worker/src/worker.js"
import { bankEnv, fakeFetch, fakeKV, pushEnv } from "../../test/fake.mjs"
import { day, docs, names } from "./sample.mjs"

const ROOT = path.resolve(import.meta.dirname, "../..")
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".png": "image/png", ".wav": "audio/wav", ".webmanifest": "application/manifest+json" }
const FILES = new Set(["index.html", "sw.js", "manifest.webmanifest", "icon-180.png", "icon-192.png", "icon-512.png", "sounds/mother.wav"])

export async function serve({ port = 0, N = names } = {}) {
  const kv = fakeKV(), env = bankEnv(await pushEnv(kv, "nobody1"))
  env.ADMIN_TOKEN = "local-admin"
  const state = { down: false, syncs: 0, bankDown: false }
  let origin = ""
  // The bank: two lists of banks, a login page that says yes, and accounts that answer.
  fakeFetch((p, u) => {
    if (state.bankDown) return [429, { error: "slow down" }]
    if (p === "/aspsps") return [200, { aspsps: (u.searchParams.get("country") === "NL" ? [N.bank, N.pocketBank, "Third Bank"] : ["Far Bank"]).map((name) => ({ name, country: u.searchParams.get("country"), maximum_consent_validity: 90 * 86400 })) }]
    if (p === "/auth") return [200, { url: origin + "/bank-login?state=" + state.auth }]
    if (p === "/sessions") return [200, { session_id: "s-new", access: { valid_until: new Date(Date.now() + 90 * 864e5).toISOString() }, accounts: [{ uid: "uid-new", name: "Account", currency: "EUR", account_id: { iban: "NL00THIR0000001111" } }] }]
    if (p.startsWith("/sessions/")) return [200, {}]
    const uid = p.split("/")[2]
    if (p.endsWith("/balances")) { state.syncs++; let bal = 250; for (const [k, v] of kv.m) if (k.startsWith("bank:")) for (const c of JSON.parse(v).conns) for (const a of c.accounts) if (a.uid === uid && a.bal !== undefined) bal = a.bal; return [200, { balances: [{ balance_type: "CLBD", balance_amount: { amount: String(bal), currency: "EUR" } }] }] }
    return [200, { transactions: uid === "uid-new" ? [{ entry_reference: "n1", status: "BOOK", credit_debit_indicator: "DBIT", booking_date: day(new Date()), transaction_amount: { amount: "12.00", currency: "EUR" }, creditor: { name: "Corner Market" } }] : [] }]
  })
  const wait = []
  const call = (req) => worker.fetch(req, env, { waitUntil: (p) => wait.push(p) })
  // The state of a login is the bank's to pass back, so it is read off the request to /auth.
  const inner = globalThis.fetch
  globalThis.fetch = (u, o) => { if (String(u).endsWith("/auth")) state.auth = JSON.parse(o.body).state; return inner(u, o) }

  const server = createServer(async (q, r) => {
    const chunks = []; for await (const c of q) chunks.push(c)
    const proto = q.headers["x-forwarded-proto"] || "http", url = new URL(q.url, `${proto}://${q.headers.host}`)
    env.APP_URL = url.origin + "/"
    const send = (status, type, body) => { r.writeHead(status, { "Content-Type": type, "Cache-Control": "no-cache" }); r.end(body) }
    if (url.pathname.startsWith("/api/")) {
      if (state.down) return q.socket.destroy()
      const res = await call(new Request(url, { method: q.method, headers: q.headers, body: chunks.length ? Buffer.concat(chunks) : undefined }))
      r.writeHead(res.status, { ...Object.fromEntries(res.headers), "Access-Control-Allow-Origin": "*" }); return r.end(Buffer.from(await res.arrayBuffer()))
    }
    if (url.pathname === "/bank-login") { r.writeHead(302, { Location: `/api/bank/callback?state=${url.searchParams.get("state")}&code=ok` }); return r.end() }
    const f = url.pathname.slice(1) || "index.html"
    if (!FILES.has(f)) return send(404, "text/plain", "no such file")
    let body = fs.readFileSync(path.join(ROOT, f))
    if (f === "index.html") body = body.toString().replace("https://runway.paul-o-a04.workers.dev", url.origin)
    send(200, TYPES[path.extname(f)], body)
  })
  await new Promise((ok) => server.listen(port, "127.0.0.1", ok))
  origin = `http://localhost:${server.address().port}`
  return {
    origin, kv, env, state, stop: () => server.close(),
    /** Fills one code; `edit` may change the documents first. Returns the key a phone gets for the PIN. */
    async seed(code, edit = () => {}) {
      const d = docs(code, N); edit(d, code)
      for (const [k, v] of Object.entries(d)) if (v) await kv.put(k, JSON.stringify(v))
      return (await (await call(new Request(`${origin}/api/pin/${code}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pin: "1234", by: N.owner }) }))).json()).key
    },
  }
}

if (process.argv[1] === import.meta.filename) {
  const file = process.env.RUNWAY_SAMPLE, N = file ? { ...names, ...(await import(pathToFileURL(path.resolve(file)).href)).names } : names
  const s = await serve({ port: Number(process.env.PORT) || 8080, N })
  await s.seed("sample01")
  console.log(`${s.origin}/?c=sample01&me=${N.owner}   (the other phone: &me=${N.other}; the PIN is 1234)`)
}
