// Checks how the app opens after a refresh: from saved data first, then the online account check.
//   node tests/startup.mjs
// Runs the real app files with a pretend browser and server: no network, no business data.
import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = f => fs.readFileSync(root + f, 'utf8');
const token = id => 'x.' + Buffer.from(JSON.stringify({ sub: id })).toString('base64url') + '.y';
const PROFILE = { id: 'u1', business_id: 'b1', name: 'Test Owner', email: 't@example.test', role: 'primary_admin', status: 'active', permissions: {} };
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(r => setImmediate(r)); };
const store = init => { const m = new Map(Object.entries(init)); return {
  getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), m }; };

// Starts the app the way a refresh does. server(url) returns { status, body } | 'offline' | 'hang'
function start({ profile = PROFILE, session = {}, page, server = () => ({ status: 200, body: [] }) } = {}) {
  const log = [];
  const local = store({});
  if (session) local.setItem('ssp_session', JSON.stringify({ access_token: token('u1'), refresh_token: 'r', expires_at: Date.now() + 3600e3, ...session }));
  if (profile) local.setItem('ssp_profile', JSON.stringify(profile));
  const tab = store(page ? { ssp_page: JSON.stringify(page) } : {});
  const ctx = {
    console, Promise, atob, setTimeout: f => { setImmediate(f); return 0; }, clearTimeout() {},
    navigator: { onLine: true }, location: { hash: '', pathname: '/', search: '', reload: () => log.push('reload') },
    localStorage: local, sessionStorage: tab, document: { documentElement: { setAttribute() {} }, getElementById: () => null, querySelector: () => null },
    fetch: url => {
      const r = server(url);
      if (r === 'offline') return Promise.reject(new Error('offline'));
      if (r === 'hang') return new Promise(() => {});
      return Promise.resolve({ ok: r.status < 400, status: r.status, json: () => Promise.resolve(r.body) });
    },
    SUPABASE_URL: 'https://db', SUPABASE_AUTH_URL: 'https://auth', SUPABASE_ANON: 'a',
    Toast: { show: m => log.push('toast ' + m) },
    PAGES: ['dashboard', 'sales', 'finance'],
    Perms: { canPage: p => p !== 'finance' || ctx.Auth.currentUser.role === 'primary_admin' },
    StaffMode: { active: () => false, home: () => 'dashboard', paint() {} },
    Router: { current: 'dashboard', go(p) { this.current = p; log.push('page ' + p); }, refresh() { log.push('redraw'); } },
    Notifs: { check() {}, fetchPending: () => Promise.resolve([]) },
    DB: { load() {}, getSettings: () => ({}), init: () => log.push('data'), syncFromCloud: () => Promise.resolve(),
      _ensureToken: () => Date.now() < ctx.Auth._session.expires_at - 120000 ? Promise.resolve() : ctx.Auth.refreshSession() },
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(read('assets/js/utils.js').match(/storage: \{[\s\S]*?\n  \},/)[0].replace(/^/, 'var Utils = { esc: String, get: () => null, ').replace(/,$/, '};'), ctx);
  vm.runInContext(read('assets/js/auth.js').replace(/^(const|let) /gm, 'var ').replace(/^var SUPABASE_\w+\s*=.*$/gm, ''), ctx);
  vm.runInContext("var SocialAuth = { finish: () => false, close() {}, paint() {}, choose() {} };", ctx);
  vm.runInContext(read('assets/js/app.js'), ctx);
  ctx.App.showLogin = () => log.push('login');
  ctx.App.boot();
  return { log, local, tab, ctx };
}
const answers = (user, biz = { id: 'b1', status: 'active' }) => url =>
  url.includes('platform_users') ? { status: 200, body: user ? [user] : [] } :
  url.includes('platform_businesses') ? { status: 200, body: [biz] } : { status: 200, body: {} };

const tests = {
  'opens at once, before the server answers': async () => {
    const a = start({ server: () => 'hang' });
    assert.deepEqual(a.log, ['data', 'page dashboard']);
  },
  'stays put when the account is fine': async () => {
    const a = start({ server: answers(PROFILE) }); await settle();
    assert.deepEqual(a.log, ['data', 'page dashboard']);
    assert.ok(a.local.getItem('ssp_profile'));
  },
  'first sign-in on a device still waits for the check': async () => {
    const a = start({ profile: null, server: answers(PROFILE) });
    assert.deepEqual(a.log, []); await settle();
    assert.deepEqual(a.log, ['data', 'page dashboard']);
  },
  'never opens from another person\'s saved profile': async () => {
    const a = start({ profile: { ...PROFILE, id: 'u2' }, server: () => 'hang' });
    assert.deepEqual(a.log, []);
  },
  'suspended, pending or removed: out, and the next start is gated': async () => {
    for (const u of [{ ...PROFILE, status: 'suspended' }, { ...PROFILE, status: 'pending' }, null]) {
      const a = start({ server: answers(u) }); await settle();
      assert.equal(a.log.at(-1), 'reload');
      assert.equal(a.local.getItem('ssp_profile'), null);
    }
  },
  'business scheduled for deletion: out, and gated': async () => {
    const a = start({ server: answers(PROFILE, { id: 'b1', status: 'pending_deletion' }) }); await settle();
    assert.equal(a.log.at(-1), 'reload');
    assert.equal(a.local.getItem('ssp_profile'), null);
  },
  'expired session the server refuses: sign-in with the reason': async () => {
    const a = start({ session: { expires_at: 1 }, server: () => ({ status: 400, body: {} }) }); await settle();
    assert.equal(a.log.at(-1), 'reload');
    assert.equal(a.local.getItem('ssp_session'), null);
    assert.match(a.tab.getItem('ssp_login_msg'), /expired/);
  },
  'expired session with server trouble or no internet: stays open': async () => {
    for (const s of [() => 'offline', () => ({ status: 503, body: {} }), () => ({ status: 429, body: {} })]) {
      const a = start({ session: { expires_at: 1 }, server: s }); await settle();
      assert.ok(!a.log.includes('reload') && !a.log.includes('login'), a.log.join());
      assert.ok(a.log.some(l => l.includes('Offline')));
      assert.ok(a.local.getItem('ssp_session'));
    }
  },
  'access changed: applied, and leaves a page no longer allowed': async () => {
    const a = start({ page: { u: 'u1', p: 'finance' }, server: answers({ ...PROFILE, role: 'sales_employee' }) });
    assert.equal(a.log.at(-1), 'page finance'); await settle();
    assert.equal(a.ctx.Auth.currentUser.role, 'sales_employee');
    assert.equal(a.log.at(-1), 'page dashboard');
  },
  'returns to the same page, but not another person\'s or a forbidden one': async () => {
    const at = (page, profile) => start({ page, profile, server: () => 'hang' }).log.at(-1);
    assert.equal(at({ u: 'u1', p: 'sales' }), 'page sales');
    assert.equal(at({ u: 'u9', p: 'sales' }), 'page dashboard');
    assert.equal(at({ u: 'u1', p: 'finance' }, { ...PROFILE, role: 'sales_employee' }), 'page dashboard');
  },
  'every file index.html loads is in the offline copy': async () => {
    const html = read('index.html'), sw = read('sw.js');
    const files = [...html.matchAll(/(?:<script src|<link rel="stylesheet" href)="([^"]+)"/g)].map(m => m[1]);
    assert.ok(files.length > 40);
    files.forEach(f => assert.ok(sw.includes("'" + f + "'"), f + ' missing from sw.js'));
  },
  'app files come from the device; other files and localhost from the server': async () => {
    const run = async (host, path) => {
      let handler, hits = [];
      const cache = { match: async () => 'saved', put: async () => {} };
      const self = { location: new URL('https://' + host + '/app/sw.js'), addEventListener: (n, f) => { if (n === 'fetch') handler = f; } };
      vm.runInNewContext(read('sw.js').replace(/^\uFEFF/, ''), { self, URL, Set, Request, caches: { open: async () => cache, match: async () => 'saved' },
        fetch: async r => { hits.push(r.url); return { status: 404 }; } });
      let out; handler({ request: { method: 'GET', url: 'https://' + host + '/app/' + path, mode: 'no-cors' }, respondWith: p => { out = p; } });
      return { out: await out, hits: hits.length };
    };
    assert.deepEqual(await run('shop.example', 'assets/js/app.js'), { out: 'saved', hits: 0 });
    assert.deepEqual(await run('shop.example', ''), { out: 'saved', hits: 0 });
    assert.equal((await run('shop.example', 'landing.html')).hits, 1);
    assert.equal((await run('localhost', 'assets/js/app.js')).hits, 1);
  },
};
let bad = 0;
for (const [name, fn] of Object.entries(tests)) {
  try { await fn(); console.log('ok   ' + name); } catch (e) { bad++; console.log('FAIL ' + name + '\n     ' + String(e.message).split('\n').slice(0, 6).join(' ')); }
}
console.log(bad ? bad + ' failed' : 'All startup checks passed');
process.exit(bad ? 1 : 0);
