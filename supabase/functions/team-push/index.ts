// team-push — phone / desktop notifications about team activity while the app is closed.
//
//   GET                  → { key }: the public VAPID key the app subscribes with
//   POST { business_id } → called by the database (trigger trg_team_push) after new
//      biz_audit_log lines. Needs the x-push-secret header, checked by push_claim().
//      Waits a few seconds so the lines of one sale become one alert, then sends each
//      owner / admin device what the rest of the team did.
//
// Deploy with JWT verification OFF: the database has no user token to send.
//
// Secrets (Supabase → Edge Functions → Secrets), made with `npx web-push generate-vapid-keys`:
//   VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') || '';
const SERVICE_ROLE_KEY = Deno.env.get('SERVICE_ROLE_KEY') || Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
const VAPID_PUBLIC_KEY = (Deno.env.get('VAPID_PUBLIC_KEY') || '').trim();
const VAPID_PRIVATE_KEY = (Deno.env.get('VAPID_PRIVATE_KEY') || '').trim();
const APP_URL = 'https://ramidassen-pixel.github.io/SmartStockpro/';
const WAIT_MS = 4000;

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

// ── What to say ───────────────────────────────────────────────────────────
// Same rules and wording as TeamAlerts (assets/js/teamalerts.js) and the names in
// modules/usermgmt/usermgmt.js. supabase/tests/team-push.test.mjs fails if they drift.
type Line = {
  id: number; user_id: string | null; user_name: string | null; via: string; table_name: string;
  record_id: string; action: string; label: string | null; amount: number | null;
  // deno-lint-ignore no-explicit-any
  changes: Record<string, any> | null;
};

const TABLES: Record<string, string> = {
  sales: 'invoice', payments: 'payment', expenses: 'expense', payroll: 'salary payment', cash_entries: 'cash entry',
  closings: 'daily closing', customers: 'customer', products: 'product', employees: 'employee', suppliers: 'supplier',
  supplier_bills: 'supplier bill', purchase_orders: 'purchase order', quotations: 'quotation', grns: 'goods received',
  allocations: 'expense allocation', monthly_statements: 'monthly statement', shipments: 'shipment',
  settings: 'business settings', team: 'team member',
};
const VERBS: Record<string, string> = { add: 'added', change: 'changed', delete: 'deleted', restore: 'restored', remove: 'removed' };

export function relevant(rows: Line[], myId: string): Line[] {
  const sold = new Set(rows.filter((l) => l.table_name === 'sales' && l.action === 'add').map((l) => l.record_id));
  return rows.filter((l) => {
    if (l.user_id && l.user_id === myId) return false;
    const ch = l.changes || {};
    if (l.table_name === 'payments' && l.action === 'add' && ch.saleId && sold.has(ch.saleId)) return false;
    if (l.table_name === 'settings' && l.action === 'change'
      && Object.keys(ch).every((k) => k === 'invoiceNextNo' || k === 'theme')) return false;
    return true;
  });
}

const isJoin = (l: Line) => l.table_name === 'team' && l.action === 'add' && !!l.changes && l.changes.status === 'pending';

export function title(l: Line): string {
  if (isJoin(l)) return (l.label || 'Someone') + ' wants to join your team';
  const who = l.user_name || (l.via === 'server' ? 'System' : 'Someone');
  if (l.table_name === 'sales' && l.action === 'add') return who + ' made a sale';
  return who + ' ' + (VERBS[l.action] || l.action) + ' ' + (TABLES[l.table_name] || l.table_name);
}

export function detail(l: Line, currency: string): string {
  const parts: string[] = [];
  if (l.label && !isJoin(l)) parts.push(l.label);
  if (l.table_name === 'sales' && l.changes && typeof l.changes.customer === 'string') parts.push(l.changes.customer);
  if (l.amount != null && l.table_name !== 'products' && l.table_name !== 'team') {
    const [whole, cents] = (Number(l.amount) || 0).toFixed(2).split('.');
    parts.push(currency + whole.replace(/\B(?=(\d{3})+$)/g, ',') + '.' + cents);
  }
  return parts.join(' · ');
}

// ── Web Push (RFC 8291 encryption, RFC 8292 VAPID) ────────────────────────
const enc = new TextEncoder();
const unb64 = (s: string) =>
  Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '')), (c) => c.charCodeAt(0));
const b64 = (b: Uint8Array | ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const join = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};
async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, len: number) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, len * 8));
}

// `fixed` is for the test only: the RFC's example uses a known key pair and salt
export async function encrypt(text: string, p256dh: string, auth: string, fixed?: { keys: CryptoKeyPair; salt: Uint8Array }) {
  const theirs = unb64(p256dh);
  const curve = { name: 'ECDH', namedCurve: 'P-256' };
  const mine = fixed?.keys || await crypto.subtle.generateKey(curve, true, ['deriveBits']) as CryptoKeyPair;
  const salt = fixed?.salt || crypto.getRandomValues(new Uint8Array(16));
  const pub = new Uint8Array(await crypto.subtle.exportKey('raw', mine.publicKey));
  const shared = new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'ECDH', public: await crypto.subtle.importKey('raw', theirs, curve, false, []) }, mine.privateKey, 256));
  const ikm = await hkdf(unb64(auth), shared, join(enc.encode('WebPush: info\0'), theirs, pub), 32);
  const key = await crypto.subtle.importKey('raw', await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16), 'AES-GCM', false, ['encrypt']);
  const iv = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, join(enc.encode(text), new Uint8Array([2]))));
  return join(salt, new Uint8Array([0, 0, 16, 0, pub.length]), pub, body);   // header: salt, record size 4096, key
}

export async function vapid(endpoint: string, publicKey: string, privateKey: string) {
  const pub = unb64(publicKey);
  const key = await crypto.subtle.importKey('jwk',
    { kty: 'EC', crv: 'P-256', x: b64(pub.slice(1, 33)), y: b64(pub.slice(33, 65)), d: privateKey.replace(/=+$/, '') },
    { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const part = (o: unknown) => b64(enc.encode(JSON.stringify(o)));
  const body = part({ typ: 'JWT', alg: 'ES256' }) + '.'
    + part({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: APP_URL });
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(body));
  return `vapid t=${body}.${b64(sig)}, k=${b64(pub)}`;
}

// ── Sending ───────────────────────────────────────────────────────────────
type Sub = { endpoint: string; p256dh: string; auth: string; user_id: string; last_id: number };

async function db(path: string, init: RequestInit) {
  return await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { ...init, headers: {
    apikey: SERVICE_ROLE_KEY, Authorization: `Bearer ${SERVICE_ROLE_KEY}`, 'Content-Type': 'application/json' } });
}

async function send(s: Sub, message: unknown) {
  const r = await fetch(s.endpoint, {
    method: 'POST',
    headers: {
      Authorization: await vapid(s.endpoint, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY),
      'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream',
      TTL: '86400', Urgency: 'high',
      Topic: 'team-activity',   // a phone that was off gets the latest alert, not a pile of them
    },
    body: await encrypt(JSON.stringify(message), s.p256dh, s.auth),
    signal: AbortSignal.timeout(10000),
  });
  if (r.status === 404 || r.status === 410) {   // alerts were turned off or the app removed
    await db('push_subscriptions?endpoint=eq.' + encodeURIComponent(s.endpoint), { method: 'DELETE' });
  } else if (!r.ok) {
    console.error('Push refused', new URL(s.endpoint).host, r.status, (await r.text()).slice(0, 200));
  }
}

export async function run(business: string, secret: string) {
  await new Promise((done) => setTimeout(done, WAIT_MS));
  const r = await db('rpc/push_claim', { method: 'POST', body: JSON.stringify({ p_secret: secret, p_business: business }) });
  if (!r.ok) { console.error('push_claim', r.status, (await r.text()).slice(0, 200)); return; }
  const job = await r.json() as { subs: Sub[]; rows: Line[]; currency: string | null } | null;
  if (!job) return;   // another call already sent these
  await Promise.all(job.subs.map(async (s) => {
    const fresh = relevant(job.rows, s.user_id).filter((l) => Number(l.id) > Number(s.last_id));
    if (!fresh.length) return;
    try {
      await send(s, { title: title(fresh[0]), body: detail(fresh[0], job.currency || '$').slice(0, 300),
        n: fresh.length, id: Number(fresh[0].id), biz: business });
    } catch (e) { console.error('Push failed', new URL(s.endpoint).host, String(e)); }
  }));
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) return json({ error: 'Push alerts are not set up yet.' }, 503);
  if (req.method === 'GET') return json({ key: VAPID_PUBLIC_KEY });
  if (req.method !== 'POST') return json({ error: 'GET or POST only' }, 405);
  const secret = req.headers.get('x-push-secret') || '';
  const body = await req.json().catch(() => null);
  if (!secret || !body || typeof body.business_id !== 'string') return json({ error: 'Not allowed' }, 401);
  // Answer now and work on: the database only waits 5 seconds
  // deno-lint-ignore no-explicit-any
  (globalThis as any).EdgeRuntime.waitUntil(run(body.business_id, secret).catch((e) => console.error(String(e))));
  return json({ ok: true }, 202);
});
