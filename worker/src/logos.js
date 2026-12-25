/* The logos beside the bills. Whose logo it is says who gets paid, so the pictures and
 * the words they go with are kept here per code (logos:<code>) and never in the repo.
 *
 *   GET /api/logos/:code                 -> { list: [{ m: [words], img }], cards: { id: img } }
 *   PUT /api/logos/:code  (admin token)  <- the same
 *
 * `m` are lower-case words looked for in a payee's name; every img is a data: URL.
 */
const TTL = 400 * 24 * 3600;
const MAX = 1000000;
const IMG = /^data:image\/(png|webp|jpeg);base64,[A-Za-z0-9+/]+=*$/;

export async function logoRoutes(request, env, url, json) {
  const m = url.pathname.match(/^\/api\/logos\/([a-z0-9]+)$/i);
  if (!m) return null;
  const code = m[1].toLowerCase();
  if (!/^[a-z0-9]{6,16}$/.test(code)) return json({ error: 'bad code' }, 400);
  const key = `logos:${code}`;

  if (request.method === 'GET') {
    const raw = await env.RUNWAY_KV.get(key);
    return raw ? json.raw(raw) : json({ error: 'no logos for this code' }, 404);
  }
  if (request.method === 'PUT') {
    const token = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    if (!env.ADMIN_TOKEN || token !== env.ADMIN_TOKEN) return json({ error: 'admin token required' }, 401);
    const pack = clean(await request.json().catch(() => null));
    if (!pack) return json({ error: 'logos required: { list: [{ m, img }], cards }' }, 400);
    const text = JSON.stringify(pack);
    if (text.length > MAX) return json({ error: 'logos too large' }, 413);
    await env.RUNWAY_KV.put(key, text, { expirationTtl: TTL });
    return json({ ok: true, bytes: text.length, list: pack.list.length, cards: Object.keys(pack.cards).length });
  }
  return json({ error: 'method' }, 405);
}

// All or nothing: a picture that is not a picture refuses the whole pack.
function clean(b) {
  if (!b || !Array.isArray(b.list)) return null;
  const list = [], cards = {};
  for (const l of b.list) {
    const m = (Array.isArray(l && l.m) ? l.m : []).map((x) => String(x).toLowerCase().trim()).filter(Boolean);
    if (!m.length || !IMG.test(String(l.img))) return null;
    list.push({ m, img: l.img });
  }
  for (const [id, img] of Object.entries(b.cards || {})) {
    if (!/^[a-z0-9_-]{1,24}$/.test(id) || !IMG.test(String(img))) return null;
    cards[id] = img;
  }
  return { list, cards };
}
