// Who may open Daily Closing (Team & Access → Access).  Run: node tests/closing-permission.mjs
import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const root = new URL('../', import.meta.url);
const read = (f) => fs.readFileSync(new URL(f, root), 'utf8');
const c = { staff: null, StaffMode: { def: () => c.staff }, Auth: { currentUser: null }, Toast: { show() {} }, console };
vm.createContext(c);
vm.runInContext(read('assets/js/rbac.js'), c);
const page = (role, permissions, staff = null) => {
  c.Auth.currentUser = { role, permissions }; c.staff = staff;
  return vm.runInContext("Perms.canPage('closing')", c);
};

const defaults = { primary_admin: true, admin: true, accountant: true, sales_employee: true, store_manager: false, viewer: false };
for (const [role, want] of Object.entries(defaults)) assert.equal(page(role), want, role);
assert.equal(page('sales_employee', { daily_closing: false }), false, 'unticked');
assert.equal(page('viewer', { daily_closing: true }), true, 'ticked');
assert.equal(page('admin', { daily_closing: false }), false, 'may approve, but not ticked');
assert.equal(page('primary_admin', {}, { perms: ['create_sales'], pages: ['sales'] }), false, 'staff mode');
assert.ok(vm.runInContext("PERM_GROUPS.some(g => g.keys.includes('daily_closing'))", c), 'offered in the Access window');

// The database keeps the same role defaults (public.my_perm in the newest migration that defines it)
const dir = new URL('supabase/migrations/', root);
const sql = fs.readdirSync(dir).sort().map((f) => fs.readFileSync(new URL(f, dir), 'utf8'))
  .filter((s) => s.includes('function public.my_perm(')).pop();
const presets = vm.runInContext('ROLE_PRESETS', c);
for (const role of Object.keys(defaults).filter((r) => r !== 'primary_admin')) {
  const list = sql.match(new RegExp(`when '${role}' then array\\[([^\\]]*)\\]`))[1].match(/\w+/g).sort();
  assert.deepEqual(list, Object.keys(presets[role].permissions).filter((k) => presets[role].permissions[k]).sort(), role + ': app and database differ');
}
console.log('closing-permission: all passed');
