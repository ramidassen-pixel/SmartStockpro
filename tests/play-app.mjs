// Checks that the Google Play version never offers plan payments, and that the website still does.
//   node tests/play-app.mjs
import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = f => fs.readFileSync(root + f, 'utf8');

function open({ search = '', referrer = '', saved = {}, me = {}, mine = [], review = [] } = {}) {
  const pg = { innerHTML: '' };
  const tab = new Map(Object.entries(saved));
  const ctx = {
    console, URLSearchParams, location: { search },
    document: { referrer },
    sessionStorage: { getItem: k => tab.has(k) ? tab.get(k) : null, setItem: (k, v) => tab.set(k, String(v)) },
    Utils: { get: id => id === 'pg-billing' ? pg : null, esc: String, date: String, statusBadge: s => s },
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(read('assets/js/playapp.js'), ctx);
  vm.runInContext(read('modules/billing/billing.js'), ctx);
  Object.assign(ctx.Billing, { _me: me, _mine: mine, _review: review });
  ctx.Billing._paint();
  return { play: ctx.PlayApp.active(), html: pg.innerHTML, tab };
}
const SELLING = /\$\s?\d|0880563614|MoMo|Mobile Money|Transaction ID|Send the money|I have paid|<a |href|pay below|plan below/i;
const PAID = { id: 'p1', plan: 'shop', months: 1, amount: 9, network: 'MTN MoMo', txn_id: 'T1', payer_phone: '0', status: 'approved' };

const tests = {
  'the website is not the Play version': () => {
    assert.equal(open().play, false);
    assert.equal(open({ referrer: 'https://www.google.com/' }).play, false);
    assert.equal(open({ referrer: 'android-app://com.google.android.gm/' }).play, false);
    assert.equal(open({ referrer: 'android-app://com.smartstockpro.apple/' }).play, false);
  },
  'the Android app is recognised by its address, its name, and after moving between pages': () => {
    const a = open({ search: '?app=play' });
    assert.equal(a.play, true);
    assert.equal(open({ referrer: 'android-app://com.smartstockpro.app/' }).play, true);
    assert.equal(open({ saved: Object.fromEntries(a.tab) }).play, true);
  },
  'the Play version never sells a plan, whatever the plan state': () => {
    for (const state of ['trial', 'trial_ended', 'active', 'expired', 'unknown'])
      for (const is_owner_of_shop of [true, false]) {
        const h = open({ search: '?app=play', me: { state, plan: 'shop', days_left: 3, is_owner_of_shop }, mine: [PAID] }).html;
        assert.doesNotMatch(h, SELLING, state);
        assert.match(h, /Go to our website to upgrade/, state);
      }
  },
  'the website still sells plans and lists payments': () => {
    const h = open({ me: { state: 'trial_ended', is_owner_of_shop: true }, mine: [PAID] }).html;
    for (const t of ['$9', '$19', '0880563614', 'I have paid', 'Your payments', 'Choose a plan below']) assert.ok(h.includes(t), t);
    assert.doesNotMatch(h, /Go to our website/);
  },
  'the platform owner can confirm payments in both': () => {
    for (const search of ['', '?app=play'])
      assert.match(open({ search, me: { state: 'owner', is_platform_admin: true }, review: [{ ...PAID, status: 'pending' }] }).html, /Payments to confirm \(1\)/);
  },
  'the Play version never offers to install the app again': () => {
    for (const [search, want] of [['?app=play', true], ['', false]]) {
      const ctx = { URLSearchParams, location: { search }, document: { referrer: '' }, navigator: {}, setTimeout() {}, addEventListener() {}, matchMedia: () => ({ matches: false }),
        sessionStorage: { getItem: () => null, setItem() {} } };
      ctx.window = ctx; vm.createContext(ctx);
      vm.runInContext(read('assets/js/playapp.js') + read('assets/js/install.js'), ctx);
      assert.equal(ctx.Install.isInstalled(), want);
    }
  },
  'the check loads before everything that uses it, and works offline': () => {
    const i = read('index.html');
    assert.ok(i.indexOf('assets/js/playapp.js') > 0 && i.indexOf('assets/js/playapp.js') < i.indexOf('assets/js/socialauth.js'));
    assert.ok(read('sw.js').includes("'assets/js/playapp.js'"));
  },
};
let bad = 0;
for (const [name, run] of Object.entries(tests)) {
  try { run(); console.log('ok   ' + name); } catch (e) { bad++; console.log('FAIL ' + name + '\n     ' + e.message); }
}
process.exit(bad ? 1 : 0);
