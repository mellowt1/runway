// The Nostromo, measured by eye from photographs of the 1979 filming miniature. x is right, y up, z ahead;
// 0,0,0 is the middle engine's line. Half its width is 0.92, nose to tail about 2.6.
export type V = [number, number, number]
export type Face = { p: V[]; n: V; edge: number; shade: number; lit?: number; seams: [V, V][] }
export const SHIP: Face[] = [], NOZZLES: { c: V; r: number }[] = []

type Look = { edge?: number; shade?: number; lit?: number; plates?: number; grid?: [number, number] }
type P2 = [number, number]
const R = ((s: number) => () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296 })(23)
const mix = (a: number, b: number, t: number) => a + (b - a) * t
const lerp = (a: V, b: V, t: number): V => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)]
const mean = (l: V[]): V => [0, 1, 2].map((i) => l.reduce((t, v) => t + v[i], 0) / l.length) as V
const normal = (p: V[], from: V): V => {
  const c = mean(p); let n: V = [0, 0, 0] // Newell's way, so a face that is not quite flat still has one
  p.forEach((a, i) => { const b = p[(i + 1) % p.length]; n = [n[0] + (a[1] - b[1]) * (a[2] + b[2]), n[1] + (a[2] - b[2]) * (a[0] + b[0]), n[2] + (a[0] - b[0]) * (a[1] + b[1])] })
  const s = (n[0] * (c[0] - from[0]) + n[1] * (c[1] - from[1]) + n[2] * (c[2] - from[2]) < 0 ? -1 : 1) / (Math.hypot(...n) || 1); return [n[0] * s, n[1] * s, n[2] * s]
}
function face(p: V[], from: V, o: Look = {}) {
  const n = normal(p, from), { edge = 0.6, shade = 1, lit, plates = 0, grid } = o, seams: [V, V][] = []
  const on = (u: number, v: number, up = 0): V => { const q = lerp(lerp(p[0], p[1], u), lerp(p[3], p[2], u), v); return [q[0] + n[0] * up, q[1] + n[1] * up, q[2] + n[2] * up] }
  if (grid) { for (let i = 1; i < grid[0]; i++) seams.push([on(i / grid[0], 0, 0.002), on(i / grid[0], 1, 0.002)]); for (let i = 1; i < grid[1]; i++) seams.push([on(0, i / grid[1], 0.002), on(1, i / grid[1], 0.002)]) }
  SHIP.push({ p, n, edge, shade, lit, seams })
  // The miniature is covered in hull plates: seams, and here and there a plate that is lighter, darker or raised.
  if (plates) {
    const rows = plates, cols = Math.max(2, Math.round(plates * 1.6))
    for (let j = 0; j < rows; j++) { if (j) seams.push([on(0, j / rows), on(1, j / rows)]); for (let i = 1; i < cols; i++) if (R() < 0.62) { const u = (i + (R() - 0.5) * 0.6) / cols; seams.push([on(u, j / rows), on(u, (j + 1) / rows)]) }
      for (let i = 0; i < cols; i++) if (R() < 0.3) { const u = i / cols, w = (0.5 + R() * 0.5) / cols, v = (j + 0.12) / rows, h = 0.7 / rows, up = 0.004; SHIP.push({ p: [on(u, v, up), on(u + w, v, up), on(u + w, v + h, up), on(u, v + h, up)], n, edge: 0, shade: R() < 0.5 ? 0.6 : 1.22, seams: [] }) } }
  }
}
type Cut = { z: number; s: P2[] }
/** A hull drawn through a row of cross-sections; `ends` closes the back and the front. */
function loft(cuts: Cut[], o: Look = {}, ends: [Look | null, Look | null] = [{}, {}]) {
  const at = (c: Cut) => c.s.map(([x, y]): V => [x, y, c.z])
  for (let k = 1; k < cuts.length; k++) { const A = at(cuts[k - 1]), B = at(cuts[k]), mid = mean([...A, ...B]); A.forEach((_, i) => { const j = (i + 1) % A.length; face([A[i], B[i], B[j], A[j]], mid, o) }) }
  const a = at(cuts[0]), b = at(cuts.at(-1)!), m = mean([...a, ...b]); if (ends[0]) face(a, m, ends[0]); if (ends[1]) face(b, m, ends[1])
}
const flip = (c: Cut[]) => c.map((q) => ({ z: q.z, s: q.s.map(([x, y]): P2 => [-x, y]) }))
const pair = (c: Cut[], o?: Look, ends?: [Look | null, Look | null]) => { loft(c, o, ends); loft(flip(c), o, ends) }
const rect = (x0: number, x1: number, y0: number, y1: number): P2[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]
/** Eight-sided hull section, the same left and right. */
const oct = (top: number, yt: number, w: number, yu: number, yl: number, bot: number, yb: number): P2[] => [[top, yt], [w, yu], [w, yl], [bot, yb], [-bot, yb], [-w, yl], [-w, yu], [-top, yt]]
const ring = (x: number, y: number, r: number, k = 8, turn = 0.5): P2[] => Array.from({ length: k }, (_, i) => { const t = ((i + turn) / k) * Math.PI * 2; return [x + Math.cos(t) * r, y + Math.sin(t) * r] })

/* Main hull: long, blunt, a little wider at the shoulders of the nose. */
loft([
  { z: -0.95, s: oct(0.13, 0.17, 0.29, 0.04, -0.1, 0.16, -0.2) }, { z: -0.3, s: oct(0.16, 0.19, 0.32, 0.06, -0.14, 0.2, -0.24) },
  { z: 0.36, s: oct(0.16, 0.17, 0.31, 0.05, -0.14, 0.2, -0.24) }, { z: 0.84, s: oct(0.17, 0.13, 0.3, 0.02, -0.16, 0.19, -0.24) }, { z: 1.2, s: oct(0.12, 0.05, 0.2, -0.03, -0.15, 0.16, -0.2) },
], { plates: 4, edge: 0.55 }, [{ shade: 0.5 }, { shade: 0.5 }])
// The two snouts, the mask between them, the pipes over the nose, the probes.
pair([{ z: 1.18, s: rect(0.025, 0.185, -0.16, 0.0) }, { z: 1.33, s: rect(0.03, 0.17, -0.15, -0.015) }], { edge: 0.7 }, [null, { shade: 0.2, edge: 0.8 }])
loft([{ z: 0.98, s: rect(-0.075, 0.075, 0.05, 0.12) }, { z: 1.22, s: rect(-0.045, 0.045, -0.02, 0.05) }], { edge: 0.65 })
loft([{ z: 0.62, s: rect(0.09, 0.115, 0.13, 0.165) }, { z: 1.0, s: rect(0.1, 0.125, 0.07, 0.115) }], { edge: 0.5 }); loft([{ z: 0.7, s: rect(-0.13, -0.1, 0.12, 0.16) }, { z: 0.95, s: rect(-0.13, -0.1, 0.08, 0.115) }], { edge: 0.5 })
pair([{ z: 1.33, s: ring(0.1, -0.08, 0.022, 6) }, { z: 1.47, s: ring(0.1, -0.08, 0.014, 6) }], { edge: 0.6 })
for (const [x, y0, y1, z1] of [[0.02, -0.2, -0.42, 1.75], [-0.02, -0.2, -0.34, 1.68]]) loft([{ z: 1.05, s: rect(x - 0.008, x + 0.008, y0 - 0.008, y0 + 0.008) }, { z: z1, s: rect(x - 0.003, x + 0.003, y1 - 0.003, y1 + 0.003) }], { edge: 0.6 })

/* The module on top: neck, body, two square intakes ahead, the round collar, two small engines behind. */
loft([{ z: -0.55, s: oct(0.17, 0.27, 0.17, 0.25, 0.2, 0.14, 0.16) }, { z: 0.14, s: oct(0.2, 0.27, 0.2, 0.25, 0.2, 0.15, 0.16) }], { edge: 0.45, shade: 0.7 })
loft([{ z: -0.62, s: oct(0.13, 0.45, 0.19, 0.4, 0.31, 0.14, 0.26) }, { z: -0.35, s: oct(0.17, 0.48, 0.25, 0.42, 0.3, 0.18, 0.25) }, { z: 0.16, s: oct(0.17, 0.47, 0.26, 0.41, 0.3, 0.2, 0.25) }], { plates: 3, edge: 0.6 }, [{ shade: 0.5 }, { shade: 0.6 }])
pair([{ z: 0.14, s: rect(0.03, 0.255, 0.27, 0.43) }, { z: 0.36, s: rect(0.035, 0.245, 0.275, 0.415) }], { edge: 0.8 }, [null, { shade: 0.12, edge: 1, grid: [3, 3] }])
{ const z0 = -0.12, up = (r: number, y: number): V[] => ring(0, z0, r, 8).map(([x, z]) => [x, y, z]), o = up(0.185, 0.47), a = up(0.165, 0.525), b = up(0.125, 0.525), c = up(0.12, 0.485), m: V = [0, 0.4, z0]
  for (let i = 0; i < 8; i++) { const j = (i + 1) % 8; face([o[i], o[j], a[j], a[i]], m, { edge: 0.65 }); face([a[i], a[j], b[j], b[i]], m, { edge: 0.65, shade: 1.3 }) } face(c, m, { edge: 0.5, shade: 0.35 }) }

/* Shoulders: the arms that carry the pods. */
pair([{ z: -0.82, s: [[0.24, -0.08], [0.46, -0.06], [0.46, 0.1], [0.12, 0.2]] }, { z: -0.08, s: [[0.28, -0.08], [0.46, -0.06], [0.46, 0.1], [0.15, 0.2]] }], { plates: 3, edge: 0.6 })

/* The pods: a deep hood with a dark grille, and under it the second intake, slanted down and out. */
const pod = (k: number, x = 0.66): P2[] => ([[0.43, -0.12], [0.43, 0.14], [0.5, 0.215], [0.76, 0.215], [0.88, 0.09], [0.88, -0.06], [0.74, -0.225], [0.52, -0.225]] as P2[]).map(([a, b]) => [x + (a - x) * k, b * k])
pair([{ z: -0.98, s: pod(0.8) }, { z: -0.72, s: pod(1) }, { z: 0.08, s: pod(1) }, { z: 0.26, s: pod(0.94, 0.62) }], { plates: 3, edge: 0.65 }, [{ shade: 0.35 }, { shade: 0.75, edge: 0.9 }])
for (const s of [-1, 1]) face([[s * 0.5, 0.0, 0.263], [s * 0.815, 0.06, 0.263], [s * 0.745, 0.172, 0.263], [s * 0.515, 0.172, 0.263]], [s * 0.66, 0, 0], { shade: 0.12, edge: 0.9, grid: [4, 3] })
pair([{ z: 0.02, s: [[0.54, -0.23], [0.55, 0.05], [0.91, 0.14], [0.86, -0.18]] }, { z: 0.44, s: [[0.61, -0.29], [0.64, -0.12], [0.94, 0.0], [0.92, -0.16]] }], { plates: 2, edge: 0.75 }, [null, { shade: 0.12, edge: 1, grid: [2, 4] }])

/* The engines. */
const bell = (x: number, y: number, z: number, r: number, o: { back: number; flaps?: number; jets?: boolean }) => {
  loft([{ z, s: ring(x, y, r) }, { z: o.back, s: ring(x, y, r * 0.86) }], { edge: 0.55 }, [{ lit: 0.14, edge: 0.95 }, null])
  const disc = (k: number, lit: number, i: number, cx = x, cy = y, n = 8) => face(ring(cx, cy, r * k, n).map(([a, b]): V => [a, b, z - 0.003 * i]), [x, y, z + 1], { edge: 0, lit })
  if (o.jets) { disc(0.86, 0.42, 1); disc(0.7, 0.6, 2); const s = r * 0.33; for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) if (Math.abs(a + b) <= 2) disc(0.125, 1, 4, x + (a + b / 2) * s, y + b * s * 0.866, 6) }
  else { disc(0.8, 0.26, 1); disc(0.55, 0.55, 2); disc(0.34, 1, 3) }
  // Petals round the big three, some longer than others; seen from both sides.
  const n = o.flaps ?? 0; for (let i = 0; i < n; i++) { const t0 = ((i + 0.08) / n) * Math.PI * 2, t1 = ((i + 0.92) / n) * Math.PI * 2, far = i % 3 === 1 ? 1.66 : 1.5, d = i % 3 === 1 ? 0.08 : 0.06
    const q: V[] = [[x + Math.cos(t0) * r * 1.06, y + Math.sin(t0) * r * 1.06, z + 0.03], [x + Math.cos(t1) * r * 1.06, y + Math.sin(t1) * r * 1.06, z + 0.03], [x + Math.cos(t1) * r * far, y + Math.sin(t1) * r * far, z - d], [x + Math.cos(t0) * r * far, y + Math.sin(t0) * r * far, z - d]]
    face(q, [x, y, z], { edge: 0.7 }); const c = mean(q), out: V = [x + (c[0] - x) * 3, y + (c[1] - y) * 3, c[2] + 0.4]; face(q, out, { edge: 0.7, shade: 0.5 }) }
  NOZZLES.push({ c: [x, y, z], r })
}
bell(0, 0, -1.04, 0.145, { back: -0.9, flaps: 12, jets: true }); for (const s of [-1, 1]) { bell(s * 0.665, 0, -1.04, 0.155, { back: -0.94, flaps: 12, jets: true }); bell(s * 0.28, -0.14, -1.0, 0.135, { back: -0.5 }); bell(s * 0.175, 0.36, -0.68, 0.062, { back: -0.5 }) }

/* The nose was first drawn too long against the photographs: everything ahead of the pods is drawn in a little. */
const pull = (v: V) => { if (v[2] > 0.45) v[2] = 0.45 + (v[2] - 0.45) * 0.78 }
{ const seen = new Set<V>(); for (const f of SHIP) for (const v of [...f.p, ...f.seams.flat()]) if (!seen.has(v)) { seen.add(v); pull(v) } }
