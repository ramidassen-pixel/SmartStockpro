// Switch user follows what is ticked in Team & Access.  Run: node tests/switch-user.mjs
import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const root = new URL('../', import.meta.url);
const read = (f) => fs.readFileSync(new URL(f, root), 'utf8');

function device(me, team, employees = []) {
  const m = new Map(), dom = {};
  const c = {
    console, Promise, navigator: { userAgent: 'test' }, setTimeout, clearTimeout, location: { hostname: 'x' }, window: { addEventListener() {} },
    localStorage: { getItem: (k) => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) },
    document: { getElementById: () => null, body: { classList: { toggle() {} } } },
    Auth: { currentUser: { status: 'active', permissions: {}, ...me } },
    Toast: { show() {} }, Modal: { open() {}, close() {} }, BackNav: { _closeOverlay: () => false },
    Utils: { val: (id) => dom[id], esc: (s) => s, today: () => '2026-12-28', uid: () => 'x', storage: { get() {}, set() {} } },
    Privacy: { hidden: true },
  };
  vm.createContext(c);
  const pages = read('assets/js/router.js').match(/^var PAGES = .*$/m)[0];
  const db = read('assets/js/database.js');
  const part = (from, to) => db.slice(db.indexOf(from), db.indexOf(to));
  vm.runInContext(pages + `;var Router={current:'sales',go(p){this.current=p}};var Icons={svg(){return ''}};
    var DB={_bizId:'b',get(){return []},set(){},getEmployees(){return this._emp},_team:null,
    ${part('  team: function() {', '  // A failure keeps the last list')}
    ${part('  // The team member behind a staffList id', '  // The staff list without the names')}
    _loadTeam(){return Promise.resolve()}};`, c);
  vm.runInContext(read('assets/js/rbac.js') + read('assets/js/staffmode.js'), c);
  c.T = team; c.E = employees;
  vm.runInContext("DB._team={biz:'b',list:T};DB._emp=E;StaffMode._write('pin',{s:1});StaffMode.paint=function(){}", c);
  const run = (code) => vm.runInContext(code, c);
  return {
    run,
    can: (k) => run(`Perms.can('${k}')`), page: (p) => run(`Perms.canPage('${p}')`),
    async to(who, name) { dom['sm-who'] = who; dom['sm-name'] = name; run('StaffMode._newPin=false;StaffMode.start()'); await new Promise((r) => setTimeout(r, 5)); return run('StaffMode.active()'); },
  };
}
const owner = { id: 'o', name: 'Owner', role: 'primary_admin' };
const user = (id, role, permissions, name = id) => ({ id, name, role, permissions });
const ADMIN_ONLY = ['settings', 'usermgmt', 'billing', 'superadmin', 'support', 'ai'];

let d = device(owner, [user('ann', 'sales_employee')]);
assert.ok(await d.to('user:ann'));
assert.ok(d.page('closing') && d.can('daily_closing'), 'Daily Closing shows for someone who has it');
assert.ok(!d.page('finance') && !d.can('view_cost_profit') && !d.can('approve_transactions'));
assert.equal(d.run('StaffMode.home()'), 'dashboard');
assert.equal(d.run('StaffMode.actor()'), 'ann');

d = device(owner, [user('bob', 'sales_employee', { daily_closing: false, view_financial: true, manage_payroll: true })]);
await d.to('user:bob');
assert.ok(!d.page('closing'), 'unticked: hidden');
assert.ok(d.page('finance') && d.page('salary'), 'ticked pages open');
const sees = (p) => d.run(`Router.current='${p}';StaffMode.seesFigures()`);
assert.ok(sees('sales') && !sees('salary') && !sees('dashboard'), 'hidden figures follow the ticks');

d = device(owner, [user('ada', 'admin'), user('two', 'primary_admin')]);
await d.to('user:ada');
assert.ok(d.can('approve_transactions') && d.can('view_salaries'));
for (const p of ADMIN_ONLY) assert.ok(!d.page(p), p + ' stays with the admin');
for (const k of ['access_settings', 'manage_users', 'view_audit_logs', 'access_ai', 'backup_database']) assert.ok(!d.can(k), k);
d.run("StaffMode._write('mode',null)"); await d.to('user:two');
for (const p of ADMIN_ONLY) assert.ok(!d.page(p), 'owner account: ' + p);

d = device({ id: 'ada', name: 'Ada', role: 'admin', permissions: { view_salaries: false } }, [user('o', 'primary_admin', {}, 'Boss')]);
await d.to('user:o');
assert.ok(d.can('view_financial') && !d.can('view_salaries'), 'never more than the signed-in admin has');

d = device(owner, [user('u1', 'sales_employee', {}, 'Joy')], [{ id: 'E1', name: 'joy ' }, { id: 'E2', name: 'Sam' }]);
await d.to('E1');
assert.ok(d.page('closing'), 'employee record matched to the sign-in with the same name');
d.run("StaffMode._write('mode',null)"); await d.to('E2');
assert.ok(d.page('sales') && !d.page('closing') && !d.page('dashboard'), 'no sign-in: the section, as before');
d.run("StaffMode._write('mode',null)"); await d.to('*', 'Visitor');
assert.ok(!d.page('closing') && d.run('StaffMode.home()') === 'sales');

d = device(owner, [{ id: 'old', name: 'Old' }]);
await d.to('user:old');
assert.ok(!d.page('closing') && d.page('sales'), 'ticks not on this device yet: the section');

d = device(owner, [user('gone', 'sales_employee')]);
d.run("DB._loadTeam=function(){DB._team={biz:'b',list:[]};return Promise.resolve()}");
assert.ok(!(await d.to('user:gone')), 'someone removed from the team cannot be switched to');

d = device(owner, [user('ann', 'sales_employee')]);
d.run("DB._loadTeam=function(){DB._team.list[0].permissions={daily_closing:false};return Promise.resolve()}");
await d.to('user:ann');
assert.ok(!d.page('closing'), 'the newest ticks are used');
console.log('switch-user: all passed');
