// The Forecast as a flight: the Nostromo on its way to the last month of the plan. The planet's size is
// how far along the plan is, the gates are the ends of the months, and spending behind the plan turns the
// ship off its course. Drawn point by point into a small picture, like the film's computers.
import { NOZZLES, SHIP, type V } from "./nostromo"
import { E, SFX } from "./ui"

type State = { p: number; n: number; ci: number; sev: "on" | "dev" | "off"; dev: number; left: number; dest: string; keys: string[]; say?: string }

const BG = "#020a05", INK = "#a8e6a1", HI = "#e2f7de", AMBER = "#eeb868", RED = "#ff6a55"
const hex = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16))
const STEPS = 7
const ramp = (h: string) => { const a = hex(BG), b = hex(h); return Uint32Array.from({ length: STEPS + 1 }, (_, i) => { const c = a.map((v, k) => Math.round(v + ((b[k] - v) * i) / STEPS)); return (255 << 24) | (c[2] << 16) | (c[1] << 8) | c[0] }) }
const GREEN = ramp(INK), WHITE = ramp(HI), RAMPS = { on: GREEN, dev: ramp(AMBER), off: ramp(RED) }
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16)
const clamp = (v: number, a = 0, b = 1) => (v < a ? a : v > b ? b : v)
const ease = (v: number) => 1 - Math.pow(1 - clamp(v), 3)
const mix = (a: number, b: number, t: number) => a + (b - a) * t
const seeded = (s: number) => () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296 }

/* ── The planet's weather: one seamless map, worked out once. ── */
const TW = 384, TH = 192
let map: Uint8Array | null = null
function weather() {
  if (map) return map
  const R = seeded(4), P = new Uint8Array(512), T = Float32Array.from({ length: 256 }, () => R()); for (let i = 0; i < 256; i++) P[i] = i
  for (let i = 255; i > 0; i--) { const j = (R() * (i + 1)) | 0, t = P[i]; P[i] = P[j]; P[j] = t } for (let i = 0; i < 256; i++) P[i + 256] = P[i]
  const s = (t: number) => t * t * (3 - 2 * t), at = (x: number, y: number, z: number) => T[P[P[P[x & 255] + (y & 255)] + (z & 255)]]
  const noise = (x: number, y: number, z: number) => { const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z), u = s(x - X), v = s(y - Y), w = s(z - Z)
    return mix(mix(mix(at(X, Y, Z), at(X + 1, Y, Z), u), mix(at(X, Y + 1, Z), at(X + 1, Y + 1, Z), u), v), mix(mix(at(X, Y, Z + 1), at(X + 1, Y, Z + 1), u), mix(at(X, Y + 1, Z + 1), at(X + 1, Y + 1, Z + 1), u), v), w) }
  map = new Uint8Array(TW * TH)
  for (let j = 0; j < TH; j++) { const la = (j / (TH - 1) - 0.5) * Math.PI, cy = Math.cos(la), y = Math.sin(la)
    for (let i = 0; i < TW; i++) { const lo = (i / TW) * Math.PI * 2, x = Math.cos(lo) * cy, z = Math.sin(lo) * cy
      const w = noise(x * 2.2 + 9, y * 4 + 3, z * 2.2 + 5) - 0.5, a = x * 1.7 + 20 + w, b = y * 7 + 30 + w * 2.6, c = z * 1.7 + 40 + w
      const v = noise(a, b, c) * 0.55 + noise(a * 2.3, b * 2, c * 2.3) * 0.28 + noise(a * 5, b * 3.4, c * 5) * 0.17
      map[j * TW + i] = clamp((v - 0.26) * 2.1) * 255 } }
  return map
}

const F = 300, NEAR = 0.16, GAP = 4.2, LIGHT: V = [-0.62, 0.62, -0.48]
let flown = false // the long way in is for the first look of a visit

export function voyage(cv: HTMLCanvasElement) {
  const g = cv.getContext("2d")!, pic = document.createElement("canvas"), pg = pic.getContext("2d")!, soft = document.createElement("canvas"), sg = soft.getContext("2d")!
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches, tex = weather()
  let st: State | null = null, raf = 0, last = 0, W = 0, H = 0, Q = 1, dpr = 1, bw = 0, bh = 0, img: ImageData, px: Uint32Array, zb: Float32Array, cued = 0, over = false, dist = 0, head = 178
  const t0 = performance.now(), LONG = flown ? 1500 : 3800, LOCK = flown ? 700 : 2500; flown = true
  const R = seeded(7), far = Array.from({ length: 90 }, () => [R(), R(), 0.15 + R() * R() * 0.7]), dust = Array.from({ length: 70 }, () => [(R() - 0.62) * 16, (R() - 0.5) * 14, R() * 14])

  const size = () => {
    const w = cv.clientWidth, h = cv.clientHeight, d = Math.min(3, devicePixelRatio || 1); if (!w || !h) return false
    if (w === W && h === H && d === dpr && px) return true
    const lead = cv.parentElement?.querySelector(".lead"); if (lead) head = lead.getBoundingClientRect().bottom - cv.getBoundingClientRect().top + 6
    W = w; H = h; dpr = d; Q = 2; cv.width = Math.round(w * d); cv.height = Math.round(h * d); bw = pic.width = Math.ceil(w * Q); bh = pic.height = Math.ceil(h * Q); soft.width = Math.ceil(bw / 8); soft.height = Math.ceil(bh / 8)
    img = pg.createImageData(bw, bh); px = new Uint32Array(img.data.buffer); zb = new Float32Array(bw * bh); disc.key = ""; return true
  }
  const dot = (x: number, y: number, v: number, r: Uint32Array) => { x |= 0; y |= 0; if (x < 0 || y < 0 || x >= bw || y >= bh) return; const l = (v * STEPS + BAYER[(y & 3) * 4 + (x & 3)]) | 0; if (l > 0) px[y * bw + x] = r[l > STEPS ? STEPS : l] }
  /** A line on the picture; with depths it hides behind the ship. */
  const line = (x0: number, y0: number, x1: number, y1: number, v: number, r: Uint32Array, d0 = 9, d1 = 9) => {
    const n = Math.min(4000, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)))) || 1, c = r[Math.round(clamp(v) * STEPS)]
    for (let i = 0; i <= n; i++) { const t = i / n, x = (x0 + (x1 - x0) * t) | 0, y = (y0 + (y1 - y0) * t) | 0; if (x < 0 || y < 0 || x >= bw || y >= bh) continue; const k = y * bw + x; if ((d0 + (d1 - d0) * t) * 1.006 >= zb[k]) px[k] = c }
  }

  const bold = (x0: number, y0: number, x1: number, y1: number, v: number, r: Uint32Array, d0 = 9, d1 = 9) => { line(x0, y0, x1, y1, v, r, d0, d1); Math.abs(x1 - x0) > Math.abs(y1 - y0) ? line(x0, y0 + 1, x1, y1 + 1, v, r, d0, d1) : line(x0 + 1, y0, x1 + 1, y1, v, r, d0, d1) }

  /* The planet and its ring are placed once and kept; only the weather turns. */
  const disc = { key: "", at: [] as number[], lit: [] as number[], u: [] as number[], v: [] as number[], ring: [] as number[], ringLit: [] as number[] }
  const place = (cx: number, cy: number, r: number) => {
    const key = [cx, cy, r].map((v) => v.toFixed(1)).join(); if (key === disc.key) return
    Object.assign(disc, { key, at: [], lit: [], u: [], v: [], ring: [], ringLit: [] })
    const tilt = -0.3, c = Math.cos(tilt), s = Math.sin(tilt), flat = 0.2, L = [-0.78, 0.42, 0.46]
    for (let y = Math.max(0, Math.floor(cy - r)); y < Math.min(bh, cy + r); y++) for (let x = Math.max(0, Math.floor(cx - r)); x < Math.min(bw, cx + r); x++) {
      const a = (x + 0.5 - cx) / r, b = (cy - y - 0.5) / r, q = a * a + b * b; if (q > 1) continue
      const d = Math.sqrt(1 - q), n = a * L[0] + b * L[1] + d * L[2], e = a * c - b * s, f = a * s + b * c
      // the ring's shadow lies across the lit side
      const sh = Math.abs(f + 0.17 - 0.1 * d) < 0.055 ? 0.45 : 1
      disc.at.push(y * bw + x); disc.lit.push(clamp(n * 1.25 + 0.06) * sh + Math.pow(1 - d, 4) * 0.35 * clamp(n + 0.75)); disc.u.push(Math.atan2(e, d) / (Math.PI * 2) + 1); disc.v.push(Math.asin(clamp(f, -1, 1)) / Math.PI + 0.5)
    }
    const o = r * 2.05, tall = r * 0.74 // the ring is a flat ellipse: only its own rows
    for (let y = Math.max(0, Math.floor(cy - tall)); y < Math.min(bh, cy + tall); y++) for (let x = Math.max(0, Math.floor(cx - o)); x < Math.min(bw, cx + o); x++) {
      const a = (x + 0.5 - cx) / r, b = (cy - y - 0.5) / r, e = a * c - b * s, f = (a * s + b * c) / flat, qq = e * e + f * f; if (qq < 1.7424 || qq > 4.0804 || (f > 0 && a * a + b * b < 1)) continue
      const q = Math.sqrt(qq), band = q > 1.7 && q < 1.76 ? 0 : 0.2 + 0.24 * Math.sin(q * 46) * Math.sin(q * 17 + 1), dark = f > 0 && e > 0.1 && e < 1.9 && Math.abs(f - e * 0.55) < 0.75 ? 0.25 : 1
      disc.ring.push(y * bw + x); disc.ringLit.push(Math.max(0, band) * dark * (1 - 0.3 * clamp(e / 2)))
    }
  }

  const fill = (p: number[][], v: number, r: Uint32Array) => {
    let top = 1e9, end = -1e9; for (const q of p) { top = Math.min(top, q[1]); end = Math.max(end, q[1]) }
    for (let y = Math.max(0, Math.ceil(top - 0.5)); y <= Math.min(bh - 1, end - 0.5); y++) {
      let a = 1e9, b = -1e9, da = 0, db = 0; const m = y + 0.5
      for (let i = 0; i < p.length; i++) { const s = p[i], e = p[(i + 1) % p.length]; if (s[1] <= m === e[1] <= m) continue; const t = (m - s[1]) / (e[1] - s[1]), x = s[0] + (e[0] - s[0]) * t, d = s[2] + (e[2] - s[2]) * t; if (x < a) { a = x; da = d } if (x > b) { b = x; db = d } }
      const w = b - a || 1
      for (let x = Math.max(0, Math.ceil(a - 0.5)); x <= Math.min(bw - 1, b - 0.5); x++) { const d = da + ((db - da) * (x + 0.5 - a)) / w, k = y * bw + x; if (d <= zb[k]) continue; zb[k] = d; const l = (v * STEPS + BAYER[(y & 3) * 4 + (x & 3)]) | 0; px[k] = r[l > STEPS ? STEPS : l] }
    }
  }

  function draw(now: number) {
    if (!st || !size()) return
    const T = calm ? 1e9 : now - t0, t = calm ? 0 : now / 1000, dt = calm ? 0 : Math.min(0.1, (now - last) / 1000), u = clamp(T / LONG), way = ease(LONG > 2000 ? u : 0.5 + u / 2), turn = ease((T - LOCK) / 1100), dev = st.dev ? (0.13 + 0.3 * st.dev) * turn : 0
    px.fill(GREEN[0]); zb.fill(0)
    const from = Math.max(0, st.p - 1 / st.n), p = mix(from, st.p, way), room = Math.max(200, H - head), rad = Math.round((0.235 + 0.225 * p) * Math.min(room, 330)), r = rad * Q
    const cx = W * 0.69 * Q, cy = Math.max(head + room * 0.33, head + rad - 4) * Q, // it never grows over the figure
       f = F * Q

    // Far stars hang still; the dust near the ship streams past, faster on the way in.
    for (const s of far) { const x = s[0] * bw, y = s[1] * bh; dot(x, y, s[2], GREEN); if (s[2] > 0.3) { dot(x + 1, y, s[2], GREEN); dot(x, y + 1, s[2], GREEN); dot(x + 1, y + 1, s[2], GREEN) } }
    dist += dt * mix(5.5, 0.75, way); const trail = mix(0.9, 0.16, way)
    for (const s of dust) { const z = (((s[2] - dist) % 14) + 14) % 14 + 0.5, k = f / z, k1 = f / (z + trail); bold(cx + s[0] * k, cy + s[1] * k, cx + s[0] * k1, cy + s[1] * k1, clamp(1.15 - z / 11, 0.14, 0.75), GREEN) }

    place(cx, cy, r)
    const spin = t * 0.0045
    for (let i = 0; i < disc.at.length; i++) { const k = disc.at[i], tx = (((disc.u[i] + spin) * TW) | 0) % TW, ty = Math.min(TH - 1, (disc.v[i] * TH) | 0), v = disc.lit[i] * (0.2 + 0.66 * (tex[ty * TW + tx] / 255)), l = (v * STEPS + BAYER[(((k / bw) | 0) & 3) * 4 + ((k % bw) & 3)]) | 0; px[k] = GREEN[l > STEPS ? STEPS : l] }
    for (let i = 0; i < disc.ring.length; i++) { const k = disc.ring[i], l = (disc.ringLit[i] * STEPS + BAYER[(((k / bw) | 0) & 3) * 4 + ((k % bw) & 3)]) | 0; if (l) px[k] = GREEN[l] }

    // Where the ship belongs, in view units: low on the left, the planet dead ahead of it.
    const Z = 4.6 * clamp(300 / room, 1, 1.25), goal: V = [(-0.335 * W * Z) / F, (-(head + room * 0.71 - cy / Q) * Z) / F, Z], sway = calm ? 0 : Math.sin(t * 0.55)
    const at: V = [mix(-0.55, goal[0], way) - dev * 0.3, mix(-0.62, goal[1], way) + sway * 0.012, mix(-0.9, goal[2], way)]
    const yaw = 0.24 * way - dev * 0.8, pitch = mix(0.02, 0.03, way) // turned a little to us, to show its back and its side
    const roll = (calm ? 0 : Math.sin(t * 0.37) * 0.025) - 0.16 * (1 - way) - dev * 0.5
    const cr = Math.cos(roll), sr = Math.sin(roll), cp = Math.cos(pitch), sp = Math.sin(pitch), cw = Math.cos(yaw), sw = Math.sin(yaw)
    const rot = (v: V): V => { const x = v[0] * cr - v[1] * sr, y0 = v[0] * sr + v[1] * cr, y = y0 * cp - v[2] * sp, z0 = y0 * sp + v[2] * cp; return [x * cw + z0 * sw, y, z0 * cw - x * sw] }
    const add = (v: V): V => [v[0] + at[0], v[1] + at[1], v[2] + at[2]], scr = (v: V) => [cx + (v[0] * f) / v[2], cy - (v[1] * f) / v[2], 1 / v[2]]
    const hum = calm ? 1 : 0.88 + 0.12 * Math.sin(t * 31) * Math.sin(t * 13)
    const near = clamp(1.35 - at[2] / 5, 0.25, 1)
    for (const s of SHIP) {
      const n = rot(s.n), v = s.p.map((q) => add(rot(q))); if (n[0] * v[0][0] + n[1] * v[0][1] + n[2] * v[0][2] >= 0) continue
      const cut: V[] = []; v.forEach((a, i) => { const b = v[(i + 1) % v.length], A = a[2] > NEAR, B = b[2] > NEAR; if (A) cut.push(a); if (A !== B) { const k = (NEAR - a[2]) / (b[2] - a[2]); cut.push([mix(a[0], b[0], k), mix(a[1], b[1], k), NEAR]) } }); if (cut.length < 3) continue
      const q = cut.map(scr); fill(q, s.lit ? s.lit * hum : (0.05 + 0.56 * Math.max(0, n[0] * LIGHT[0] + n[1] * LIGHT[1] + n[2] * LIGHT[2])) * s.shade, s.lit && s.lit > 0.7 ? WHITE : GREEN)
      for (const [a, b] of s.seams) { const A = add(rot(a)), B = add(rot(b)); if (A[2] > NEAR && B[2] > NEAR) { const k = scr(A), l = scr(B); line(k[0], k[1], l[0], l[1], (0.3 * s.shade + 0.1) * near + 0.04, GREEN, k[2], l[2]) } }
      if (s.edge) for (let i = 0; i < q.length; i++) { const a = q[i], b = q[(i + 1) % q.length]; line(a[0], a[1], b[0], b[1], s.edge * (0.72 + 0.28 * near), GREEN, a[2], b[2]) }
    }

    // The course: a gate at the end of every month, light running along it to the planet.
    const show = ease((T - LOCK * 0.55) / 900)
    let mark: [number, number, string] | null = null
    if (show > 0) {
      const pt = (x: number, y: number, z: number) => scr([goal[0] + x, goal[1] + y, z]), rest = st.left * GAP
      for (let d = 1.35 + (calm ? 0 : 0.5 - ((t * 0.5) % 0.5)); d < rest * show + 1.35; d += 0.5) { const a = pt(0, 0, Z + d), b = pt(0, 0, Z + d + 0.22); bold(a[0], a[1], b[0], b[1], clamp(1 - d / 26, 0.4, 0.9), GREEN, a[2], b[2]) }
      for (let j = Math.min(st.n - 2, st.ci + 1); j >= st.ci && j >= 0; j--) {
        const d = (j + 1 - st.p * st.n) * GAP + 1.35; if (d < 1.2 || d > (rest + 1.35) * show) continue
        const next = j === st.ci, z = Z + d, c = [[-1, 0.62], [1, 0.62], [1, -0.5], [-1, -0.5]].map(([x, y]) => pt(x, y, z)), v = next ? 1 : clamp(0.95 - d / 30, 0.4, 0.8)
        for (let i = 0; i < 4; i++) { const a = c[i], b = c[(i + 1) % 4]; bold(a[0], a[1], mix(a[0], b[0], 0.22), mix(a[1], b[1], 0.22), v, next ? WHITE : GREEN, a[2], a[2]); bold(b[0], b[1], mix(b[0], a[0], 0.22), mix(b[1], a[1], 0.22), v, next ? WHITE : GREEN, a[2], a[2]) }
        if (next) mark = [c[0][0] / Q, c[0][1] / Q, st.keys[j]] // only the next month is named; the strip below has them all
      }
    }

    // The sight: where the ship's nose points. On the plan that is the planet; behind it, it slides off.
    const aim = ease((T - LOCK) / 600), col = aim < 1 ? GREEN : RAMPS[st.sev]
    if (aim > 0) {
      const ax = cx - Math.tan(dev) * f, half = mix(64, 17, aim) * Q, arm = 8 * Q
      for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) for (let w = 0; w < Math.max(2, Q * 1.4); w++) { const x = ax + sx * (half - w), y = cy + sy * (half - w); line(x, y, x - sx * arm, y, 1, col); line(x, y, x, y - sy * arm, 1, col) }
      if (st.dev) { const a = scr(add(rot([0, 0, 1.35]))), n = 26; for (let i = 0; i < n * turn; i++) { const k = i / n, m = (i + 0.5) / n; bold(mix(a[0], ax, k), mix(a[1], cy, k), mix(a[0], ax, m), mix(a[1], cy, m), 0.95, col) } }
    }

    pg.putImageData(img, 0, 0)
    g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = "source-over"; g.imageSmoothingEnabled = true; g.drawImage(pic, 0, 0, cv.width, cv.height)
    // Phosphor glow: the same picture, small and soft, laid over itself.
    sg.imageSmoothingEnabled = true; sg.drawImage(pic, 0, 0, soft.width, soft.height); g.imageSmoothingEnabled = true; g.globalCompositeOperation = "lighter"; g.globalAlpha = 0.34; g.drawImage(soft, 0, 0, cv.width, cv.height); g.globalAlpha = 1
    g.setTransform(dpr, 0, 0, dpr, 0, 0)
    for (const e of NOZZLES) { const v = add(rot(e.c)); if (v[2] < 0.5) continue; const s = scr(v), x = s[0] / Q, y = s[1] / Q, rr = ((e.r * F) / v[2]) * 3.6, b = g.createRadialGradient(x, y, 0, x, y, rr); b.addColorStop(0, `rgba(226,247,222,${0.42 * hum})`); b.addColorStop(0.3, `rgba(168,230,161,${0.2 * hum})`); b.addColorStop(1, "rgba(168,230,161,0)"); g.fillStyle = b; g.fillRect(x - rr, y - rr, rr * 2, rr * 2) }
    g.globalCompositeOperation = "source-over"; g.font = '13px "Share Tech Mono", monospace'; g.textAlign = "left"; g.lineJoin = "round"; g.lineWidth = 3; g.strokeStyle = BG
    const say = (s: string, x: number, y: number, c: string) => { g.strokeText(s, x, y); g.fillStyle = c; g.fillText(s, x, y) }
    g.globalAlpha = clamp((T - LOCK * 0.8) / 400)
    if (mark) say(mark[2].toUpperCase(), mark[0], mark[1] - 6, HI)
    g.textAlign = "right"; say(st.p >= 1 ? "ARRIVED" : st.say ?? `${st.dest.toUpperCase()} IN ${st.left.toFixed(1)} MONTHS`, W - 20, Math.min(H - 30, cy / Q + r / Q + 26), INK); g.globalAlpha = 1

    // The film computer's tones, in step with the sight: closing in it climbs, then the chirp; off the course it falls.
    const cues: [number, string][] = [[0, "4"], [130, "3"], [260, "1"], [390, "0"], ...(st.dev ? ([[620, "1"], [820, "3"], [1020, "4"]] as [number, string][]) : [])]
    if (!over && !calm) while (cued < cues.length && T >= LOCK + cues[cued][0]) SFX.digit(cues[cued++][1])
    if (!over && T >= LOCK + (st.dev ? 1200 : 600)) { over = true; st.sev === "on" ? SFX.ok() : st.sev === "dev" ? SFX.no() : SFX.warn() }
  }
  const loop = (now: number) => { raf = 0; if (document.hidden) return; if (now - last >= 32) { draw(now); last = now } if (!calm) raf = requestAnimationFrame(loop) }
  const kick = () => { if (!raf) raf = requestAnimationFrame(loop) }
  document.addEventListener("visibilitychange", kick); addEventListener("resize", kick); document.fonts?.ready.then(kick)
  return { set: (s: State) => { st = s; kick() }, stop: () => { cancelAnimationFrame(raf); raf = 1; document.removeEventListener("visibilitychange", kick); removeEventListener("resize", kick) } }
}
export const course = () => { const R = E.path(); return R ? E.pathNav(R) : E.navData(E.onTrack()) }
