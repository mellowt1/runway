// Stand-ins for the Worker's KV, the push service and the bank, so the tests and the
// proof script never leave this machine.
import { webcrypto as wc, generateKeyPairSync } from 'node:crypto';

const b64u = (buf) => Buffer.from(buf).toString('base64url');

export function fakeKV(init = {}) {
  const m = new Map(Object.entries(init).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
  return {
    m,
    async get(k) { return m.has(k) ? m.get(k) : null; },
    async put(k, v) { m.set(k, String(v)); },
    async delete(k) { m.delete(k); },
    async list({ prefix = '' } = {}) {
      return { keys: [...m.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true };
    },
    doc(k) { return m.has(k) ? JSON.parse(m.get(k)) : null; },
  };
}

// An env with VAPID keys and one phone signed up for alerts under `by`.
export async function pushEnv(kv, code, by = 'Sam') {
  const vapid = await wc.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign']);
  const phone = await wc.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const sub = {
    endpoint: 'https://push.test/phone-1',
    keys: { p256dh: b64u(await wc.subtle.exportKey('raw', phone.publicKey)), auth: b64u(wc.getRandomValues(new Uint8Array(16))) },
  };
  await kv.put(`push:${code}`, JSON.stringify([{ sub, by, at: '2026-11-01T00:00:00.000Z' }]));
  return {
    RUNWAY_KV: kv,
    VAPID_PUBLIC_KEY: b64u(await wc.subtle.exportKey('raw', vapid.publicKey)),
    VAPID_PRIVATE_KEY: (await wc.subtle.exportKey('jwk', vapid.privateKey)).d,
  };
}

// The bank's side of a sync: adds what eb.js needs to an env.
export function bankEnv(env) {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  return Object.assign(env, {
    EB_APP_ID: 'test-app',
    EB_PRIVATE_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }),
    EB_BASE: 'https://bank.test',
  });
}

/* Replaces fetch. Pushes are counted and answered 201; anything to bank.test is
   answered by `bank(path, url)`, which returns [status, body]. Nothing else is let out. */
export function fakeFetch(bank) {
  const real = globalThis.fetch;
  const seen = { pushes: 0, bank: [] };
  globalThis.fetch = async (url, init) => {
    const u = new URL(String(url));
    if (u.host === 'push.test') { seen.pushes++; return new Response('', { status: 201 }); }
    if (u.host === 'bank.test' && bank) {
      seen.bank.push(u.pathname);
      const [status, body] = bank(u.pathname, u);
      return new Response(JSON.stringify(body), { status });
    }
    throw new Error('the tests do not reach ' + u.host);
  };
  seen.restore = () => { globalThis.fetch = real; };
  return seen;
}
