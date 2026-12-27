// Checks coming back from Google/Facebook sign-in: tokens, messages and who is asked what.
//   node tests/social-auth.mjs
// Runs the real app files with a pretend browser and server: no network, no business data.
import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { createHash, webcrypto } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = f => fs.readFileSync(root + f, 'utf8');
const token = (id, more = {}) => 'x.' + Buffer.from(JSON.stringify({ sub: id, ...more })).toString('base64url') + '.y';
const settle = async () => { for (let i = 0; i < 40; i++) await new Promise(r => setImmediate(r)); };
const store = () => { const m = new Map(); return { getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) }; };
const PEND = { v: 'verifier-1', p: 'google', tab: 'join' };
const ROW = { id: 'g1', business_id: 'b1', name: 'Gina', email: 'g@example.test', role: 'primary_admin', status: 'active' };

function start({ url = '/app/', pend, session, rows = [], server = {} } = {}) {
  const log = [], calls = [], local = store(), tab = store(), u = new URL('https://shop.example' + url);
  if (pend) local.setItem('ssp_oauth', JSON.stringify(pend));
  if (session) local.setItem('ssp_session', JSON.stringify(session));
  const ctx = {
    console, Promise, URLSearchParams, TextEncoder, Uint8Array, atob, btoa, crypto: webcrypto,
    setTimeout: f => { setImmediate(f); return 0; }, clearTimeout() {}, addEventListener() {}, navigator: { onLine: true },
    location: { origin: u.origin, pathname: u.pathname, search: u.search, hash: u.hash, reload: () => log.push('reload'), assign: x => log.push(x) },
    history: { replaceState: (a, b, x) => { ctx.location.search = ctx.location.hash = ''; log.push('url ' + x); } },
    localStorage: local, sessionStorage: tab, document: { getElementById: () => null, documentElement: { setAttribute() {} }, querySelector: () => null },
    fetch: (x, o = {}) => {
      calls.push([x, o.body && JSON.parse(o.body)]);
      const r = x.includes('/token') ? (server.token || { status: 200, body: { access_token: token('g1'), refresh_token: 'r1', expires_in: 3600, provider_token: 'secret' } })
        : x.includes('/user') && x.startsWith('https://auth') ? { status: 200, body: { id: 'g1', email: 'g@example.test', user_metadata: { name: 'Gina' } } }
        : x.includes('platform_users') ? { status: 200, body: rows } : { status: 200, body: [] };
      return r === 'offline' ? Promise.reject(new Error('offline')) : Promise.resolve({ ok: r.status < 400, status: r.status, json: async () => r.body });
    },
    SUPABASE_URL: 'https://db', SUPABASE_AUTH_URL: 'https://auth', SUPABASE_EMAIL_URL: 'https://mail', SUPABASE_ANON: 'a',
    DB: { load() {}, getSettings: () => ({}) },
  };
  ctx.window = ctx; vm.createContext(ctx);
  vm.runInContext(read('assets/js/utils.js').match(/storage: \{[\s\S]*?\n  \},/)[0].replace(/^/, 'var Utils = { esc: String, get: () => null, ').replace(/,$/, '};'), ctx);
  for (const f of ['auth', 'socialauth', 'app']) vm.runInContext(read(`assets/js/${f}.js`).replace(/^var SUPABASE_\w+\s*=.*$/gm, ''), ctx);
  ctx.App.showLogin = () => log.push('login');
  ctx.Auth._err = (id, m) => log.push('says ' + m);
  ctx.Auth._enterApp = r => log.push('enter ' + r.id);
  ctx.Auth._showPendingApproval = () => log.push('awaiting approval');
  ctx.SocialAuth.choose = su => log.push('ask ' + su.email + ' ' + ctx.SocialAuth._tab);
  return { log, calls, local, ctx, boot: async () => { ctx.App.boot(); await settle(); return log; } };
}
const says = l => (l.find(x => x.startsWith('says ')) || '');

const tests = {
  'start: PKCE challenge matches the kept verifier, and returns to this app': async () => {
    const a = start({ url: '/app/index.html?x=1' });
    a.ctx.SocialAuth.start('google'); a.ctx.SocialAuth.start('google'); await new Promise(r => setTimeout(r, 30));
    assert.equal(a.log.length, 1, 'a double tap goes once');
    const q = new URL(a.log[0]).searchParams, kept = JSON.parse(a.local.getItem('ssp_oauth'));
    assert.equal(q.get('code_challenge'), createHash('sha256').update(kept.v).digest('base64url'));
    assert.ok(kept.v.length >= 43); assert.equal(q.get('code_challenge_method'), 's256');
    assert.equal(q.get('redirect_to'), 'https://shop.example/app/');
    assert.ok(!a.log[0].includes(kept.v));
  },
  'existing account: opens their business; code gone from the address; session kept like a normal sign-in': async () => {
    const a = start({ url: '/app/?code=abc', pend: PEND, rows: [ROW] }); await a.boot();
    assert.deepEqual(a.log, ['url /app/', 'enter g1']);
    assert.deepEqual(a.calls[0], ['https://auth/token?grant_type=pkce', { auth_code: 'abc', code_verifier: 'verifier-1' }]);
    const s = JSON.parse(a.local.getItem('ssp_session'));
    assert.deepEqual(Object.keys(s).sort(), ['access_token', 'expires_at', 'refresh_token']);
    assert.ok(s.expires_at > Date.now() + 3500e3); assert.equal(a.local.getItem('ssp_oauth'), null);
    assert.ok(a.calls.some(c => c[0].includes('platform_users?id=eq.g1')), 'only their own row is asked for');
  },
  'new person: asked, nothing created': async () => {
    const a = start({ url: '/app/?code=abc', pend: PEND }); await a.boot();
    assert.equal(a.log.at(-1), 'ask g@example.test join');
    assert.ok(!a.calls.some(c => c[1] && !c[0].includes('/token')), 'no writes');
  },
  'waiting for approval: owner is emailed': async () => {
    const a = start({ url: '/app/?code=abc', pend: PEND, rows: [{ ...ROW, role: 'sales_employee', status: 'pending' }] }); await a.boot();
    assert.equal(a.log.at(-1), 'awaiting approval');
    assert.deepEqual(a.calls.find(c => c[0] === 'https://mail')[1], { type: 'join_request' });
  },
  'cancelled, no email, unverified, too slow, unknown: a clear message each': async () => {
    const cases = [
      ['error=access_denied&error_description=The+user+denied', /Google sign-in was cancelled/],
      ['error=server_error&error_code=unexpected_failure&error_description=Error+getting+user+email+from+external+provider', /did not share an email/],
      ['error=access_denied&error_code=provider_email_needs_verification&error_description=Unverified+email+with+google', /not verified yet/],
      ['error=invalid_request&error_code=bad_oauth_state', /took too long/],
      ['error=server_error&error_description=%3Cimg+src=x+onerror=alert(1)%3E', /did not work/],
    ];
    for (const [q, want] of cases) for (const at of ['?', '#']) {
      const l = await start({ url: '/app/' + at + q, pend: PEND }).boot();
      assert.match(says(l), want); assert.ok(!says(l).includes('<img')); assert.ok(l.includes('url /app/'));
    }
  },
  'refused code or no connection: back to sign-in with a message, nothing saved': async () => {
    for (const [t, want] of [[{ status: 400, body: { error_code: 'bad_code_verifier' } }, /could not be completed/], ['offline', /No connection/]]) {
      const a = start({ url: '/app/?code=abc', pend: PEND, server: { token: t } }); await a.boot();
      assert.match(says(a.log), want); assert.equal(a.local.getItem('ssp_session'), null);
    }
  },
  'a code this device did not ask for is dropped': async () => {
    const a = start({ url: '/app/?code=evil' }); await a.boot();
    assert.match(says(a.log), /not finished on this device/); assert.equal(a.calls.length, 0);
    const s = { access_token: token('g1'), refresh_token: 'r', expires_at: Date.now() + 3600e3 };
    const b = start({ url: '/app/?code=evil', session: s, rows: [ROW] }); await b.boot();
    assert.deepEqual(b.log, ['url /app/', 'enter g1'], 'someone already signed in stays signed in');
  },
  'other links are left alone': async () => {
    for (const url of ['/app/', '/app/#usermgmt', '/app/#error=access_denied&error_code=otp_expired'])
      assert.deepEqual(await start({ url }).boot(), ['login']);
  },
  'password hint only for people without an email sign-in': async () => {
    const a = start(), hint = p => { a.ctx.Auth._session = { access_token: token('g1', { app_metadata: { providers: p } }) }; return a.ctx.SocialAuth.pwHint(); };
    assert.match(hint(['google']), /sign in with Google/); assert.equal(hint(['email', 'google']), ''); assert.equal(hint(undefined), '');
  },
};
let bad = 0;
for (const [name, fn] of Object.entries(tests)) {
  try { await fn(); console.log('ok   ' + name); } catch (e) { bad++; console.log('FAIL ' + name + '\n     ' + String(e.message).split('\n').slice(0, 6).join(' ')); }
}
console.log(bad ? bad + ' failed' : 'All social sign-in checks passed');
process.exit(bad ? 1 : 0);
