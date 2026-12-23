// node --test supabase/tests/team-push.test.mjs   (Node 23.6+; no network, no database)
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const file = (p) => readFileSync(new URL('../../' + p, import.meta.url), 'utf8').replace(/^\uFEFF/, '');
const b64 = (b) => Buffer.from(b).toString('base64url');

// ── The Edge Function, with Deno and the network faked ──
const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const PUB = b64(await crypto.subtle.exportKey('raw', pair.publicKey));
const PRIV = (await crypto.subtle.exportKey('jwk', pair.privateKey)).d;
const env = { SUPABASE_URL: 'https://db.test', SUPABASE_SERVICE_ROLE_KEY: 'svc', VAPID_PUBLIC_KEY: PUB, VAPID_PRIVATE_KEY: PRIV };
let serve, background;
globalThis.Deno = { env: { get: (k) => env[k] }, serve: (f) => { serve = f; } };
globalThis.EdgeRuntime = { waitUntil: (p) => { background = p; } };
const fn = await import('../functions/team-push/index.ts');

const RFC = {
  p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg',
  pub: 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8', priv: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
};

test('encryption matches the example in RFC 8291', async () => {
  const p = Buffer.from(RFC.pub, 'base64url'), curve = { name: 'ECDH', namedCurve: 'P-256' };
  const jwk = { kty: 'EC', crv: 'P-256', x: b64(p.subarray(1, 33)), y: b64(p.subarray(33)) };
  const keys = {
    publicKey: await crypto.subtle.importKey('jwk', jwk, curve, true, []),
    privateKey: await crypto.subtle.importKey('jwk', { ...jwk, d: RFC.priv }, curve, true, ['deriveBits']),
  };
  const out = await fn.encrypt('When I grow up, I want to be a watermelon', RFC.p256dh, RFC.auth,
    { keys, salt: new Uint8Array(Buffer.from('DGv6ra1nlYgDCS1FRnbzlw', 'base64url')) });
  assert.equal(b64(out), 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
});

test('the VAPID header is signed for the right push service', async () => {
  const h = await fn.vapid('https://fcm.googleapis.com/fcm/send/abc', PUB, PRIV);
  const [, head, claims, sig, k] = h.match(/^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/);
  assert.equal(k, PUB);
  assert.equal(JSON.parse(Buffer.from(claims, 'base64url')).aud, 'https://fcm.googleapis.com');
  assert.ok(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pair.publicKey, Buffer.from(sig, 'base64url'), Buffer.from(head + '.' + claims)));
});

// ── Same filter and wording as the app ──
const line = (id, table_name, action, o = {}) => ({ id, user_id: 'staff', user_name: 'Ama', via: 'app', table_name, record_id: 'r' + id, action, label: null, amount: null, changes: null, ...o });
const SALE = [   // newest first, as the database logs one sale
  line(13, 'settings', 'change', { changes: { invoiceNextNo: [7, 8] } }),
  line(12, 'payments', 'add', { amount: 1234.5, changes: { saleId: 'S1' } }),
  line(11, 'sales', 'add', { record_id: 'S1', label: 'INV-7', amount: 1234.5, changes: { customer: 'Kofi' } }),
];

function app() {   // teamalerts.js and the names from usermgmt.js, in a sandbox
  const um = file('modules/usermgmt/usermgmt.js');
  const names = um.slice(um.indexOf('_auditTables: {'), um.indexOf('_renderAudit:'));
  const ut = file('assets/js/utils.js');
  const cur = ut.slice(ut.indexOf('  cur: function'), ut.indexOf('  // One shared date formatter'));
  const box = { document: { addEventListener() {} }, setInterval() {}, setTimeout, clearTimeout, navigator: {}, console };
  vm.createContext(box);
  vm.runInContext(`var window = this; var UserMgmt = {${names}}; var Utils = {${cur}};
    var DB = { getSettings: function() { return { currency: 'L$' }; } };` + file('assets/js/teamalerts.js'), box);
  return box;
}

test('filter and wording are the same as in the app', () => {
  const box = app(), T = box.TeamAlerts;
  const rows = [...SALE];
  let id = 20;
  for (const t of [...Object.keys(box.UserMgmt._auditTables), 'something_new']) {
    for (const a of [...Object.keys(box.UserMgmt._auditVerbs), 'odd']) {
      for (const amount of [null, 0, -1500, 999999.999, '12.5']) {
        rows.push(line(id++, t, a, { amount, label: amount ? 'L' : null, user_name: amount === 0 ? null : 'Ama', via: amount ? 'app' : 'server',
          user_id: amount === 0 ? null : amount ? 'staff' : 'me',
          changes: amount === 0 ? { saleId: 'S1', customer: 'K', status: 'pending' } : amount ? { theme: [1, 2] } : null }));
      }
    }
  }
  for (const me of ['me', 'staff', 'x']) {
    assert.deepEqual(fn.relevant(rows, me).map((l) => l.id), Array.from(T.relevant(rows, me), (l) => l.id));
  }
  for (const l of rows) {
    assert.equal(fn.title(l), T.title(l));
    assert.equal(fn.detail(l, 'L$'), T.detail(l));
  }
});

// ── Sending ──
async function post(job, status = 201) {
  const calls = [];
  const real = globalThis.fetch, timer = globalThis.setTimeout;
  globalThis.setTimeout = (f, ms) => timer(f, ms === 4000 ? 0 : ms);
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), ...init });
    return String(url).includes('push_claim') ? Response.json(job) : new Response(null, { status: String(url).startsWith('https://db.test') ? 204 : status });
  };
  try {
    const r = await serve(new Request('https://f.test/', { method: 'POST', headers: { 'x-push-secret': 's' }, body: '{"business_id":"B1"}' }));
    assert.equal(r.status, 202);
    await background;
  } finally { globalThis.fetch = real; globalThis.setTimeout = timer; }
  return calls;
}
const sub = (user_id, last_id) => ({ endpoint: 'https://fcm.googleapis.com/' + user_id, p256dh: RFC.p256dh, auth: RFC.auth, user_id, last_id });

test('one sale is one push, and not to the person who made it', async () => {
  const calls = await post({ subs: [sub('owner', 10), sub('staff', 10), sub('late', 12)], rows: SALE, currency: '$' });
  assert.deepEqual(calls.map((c) => c.url), ['https://db.test/rest/v1/rpc/push_claim', 'https://fcm.googleapis.com/owner']);
  assert.ok(calls[1].headers.Topic.length <= 32);
});
test('nothing to send: no push', async () => { assert.equal((await post(null)).length, 1); });
test('a device that is gone is removed', async () => {
  const calls = await post({ subs: [sub('owner', 10)], rows: SALE, currency: null }, 410);
  assert.equal(calls[2].method, 'DELETE');
  assert.match(calls[2].url, /push_subscriptions\?endpoint=eq\.https%3A%2F%2Ffcm/);
});
test('calls without the secret are refused; anyone may read the public key', async () => {
  assert.equal((await serve(new Request('https://f.test/', { method: 'POST', body: '{"business_id":"B1"}' }))).status, 401);
  assert.deepEqual(await (await serve(new Request('https://f.test/'))).json(), { key: PUB });
});

// ── sw.js ──
async function push(pages, { ua = 'Mozilla/5.0 Chrome/140 Safari/537.36 AppleWebKit/537.36', waiting = [] } = {}) {
  const on = {}, shown = [], stored = {};
  const self = { addEventListener: (t, f) => { on[t] = f; }, navigator: { userAgent: ua }, location: { origin: 'https://a.test' },
    clients: { matchAll: async () => pages.map((seen) => ({ postMessage: (m, [port]) => { if (seen !== null) port.postMessage({ seen }); } })) },
    registration: { showNotification: async (title, o) => { shown.push({ title, ...o, open: true, close() { this.open = false; } }); },
      getNotifications: async ({ tag }) => [...waiting, ...shown].filter((n) => n.tag === tag) } };
  const chans = [];
  class Chan extends MessageChannel { constructor() { super(); chans.push(this); } }
  vm.runInContext(file('sw.js'), vm.createContext({ self, MessageChannel: Chan, setTimeout: (f) => setTimeout(f, 60), Response, URL, Request,
    caches: { open: async () => ({ put: async (k, r) => { stored[k] = await r.json(); } }) } }));
  let work;
  on.push({ data: { json: () => ({ title: 'Ama made a sale', body: 'INV-7', n: 1, id: 11, biz: 'B1' }) }, waitUntil: (p) => { work = p; } });
  await work;
  chans.forEach((c) => c.port1.close());
  assert.deepEqual(stored['push-last'], { id: 11, biz: 'B1' });
  return shown;
}
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

test('app closed: the alert is shown', async () => {
  const [n, ...rest] = await push([]);
  assert.equal(rest.length, 0); assert.equal(n.title, 'Ama made a sale'); assert.equal(n.body, 'INV-7');
});
test('app open and dealing with it: no second alert', async () => { assert.equal((await push([false, true])).length, 0); });
test('app open but frozen or on another business: shown', async () => {
  assert.equal((await push([null])).length, 1);
  assert.equal((await push([false])).length, 1);
});
test('an unread alert is counted, not lost', async () => {
  assert.equal((await push([], { waiting: [{ tag: 'team-activity', data: { n: 2 } }] }))[0].title, 'Ama made a sale (+2 more)');
});
test('iPhone with the app open: silent and taken away at once', async () => {
  const [n] = await push([true], { ua: IPHONE });
  assert.equal(n.silent, true); assert.equal(n.open, false);
});
