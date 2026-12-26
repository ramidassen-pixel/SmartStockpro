// Checks that every page gives the same net profit for the same dates.
//   node tests/net-profit.mjs
// Runs the real app files on made-up records in memory: no browser, no network, no business data.
import fs from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = f => fs.readFileSync(root + f, 'utf8');
const TODAY = '2026-12-27';                       // a Sunday, when the dashboard used to skip fixed costs

class FakeDate extends Date {
  constructor(...a) { if (a.length) super(...a); else super(TODAY + 'T12:00:00Z'); }
  static now() { return new FakeDate().getTime(); }
}
const els = {}, printed = [];
const el = id => els[id] ||= { id, innerHTML: '', style: {}, dataset: {}, classList: { add() {}, remove() {}, toggle() {} } };
const ctx = {
  console, setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {}, requestAnimationFrame() {},
  Date: FakeDate, navigator: { onLine: false }, location: { href: '', search: '', hash: '' },
  fetch: () => { throw new Error('no network in this check'); },
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  document: { getElementById: el, querySelector: () => null, querySelectorAll: () => [], addEventListener() {},
    createElement: () => el('tmp'), body: el('body'), documentElement: el('html') },
  addEventListener() {}, innerWidth: 1200,
};
ctx.window = ctx;
vm.createContext(ctx);
const load = (code, name) => vm.runInContext(code, ctx, { filename: name });
for (const f of ['assets/js/icons.js', 'assets/js/utils.js', 'assets/js/database.js', 'assets/js/charts.js', 'assets/js/rbac.js',
  'modules/dashboard/dashboard.js', 'modules/sales/sales-methods.js', 'modules/reports/reports.js', 'modules/reports/bizreports.js', 'modules/ai/ai.js', 'modules/finance/finance.js']) load(read(f), f);
load(`var Auth = { currentUser: null }; var StaffMode = { def: function(){ return null; }, actor: function(){ return ''; } };
  var Sales = { no: function(s){ return s.id; }, _printHtml: function(h){ __printed.push(h); } }; var Toast = { show: function(){} };
  var Router = { go: function(){}, current: '' }; DB._push = DB._pushSettings = function(){}; DB.save = function(){};`.replace('__printed', 'printed'), 'stubs');
ctx.printed = printed;
const { DB, Dashboard, Reports, BizReports, AI, Finance } = vm.runInContext('({DB,Dashboard,Reports,BizReports,AI,Finance})', ctx);

const sale = (id, date, total, cost, qty = 1) => ({ id, date, total, amountPaid: total, status: 'Paid', payment: 'Cash', items: [{ name: 'Item', qty, price: total / qty, cost }] });
DB._data = Object.assign(DB._default(), {
  sales: [sale('S5', '2026-12-27', 100, 30), sale('S4', '2026-12-26', 80, 20), sale('S3', '2026-12-05', 300, 50, 2),
    sale('S2', '2026-11-10', 1000, 400), sale('S1', '2025-12-15', 100, 0)],
  expenses: [{ id: 'E1', date: '2026-12-27', amount: 5, category: 'Fuel' }, { id: 'E2', date: '2026-12-03', amount: 25, category: 'Fuel' }, { id: 'E3', date: '2026-11-20', amount: 60, category: 'Rent' }],
  payroll: [{ id: 'P1', date: '2026-12-27', netPay: 40, amount: 40 }, { id: 'P2', paidAt: '2026-12-15T10:00:00Z', netPay: 200, amount: 250 }, { id: 'P3', date: '2026-11-28', amount: 500 }],
  allocations: [{ id: 'A', name: 'Rent', startDate: '2026-12-10', endDate: '2027-01-08', daily: 10, amount: 290 },   // still running
    { id: 'B', name: 'Old rent', startDate: '2026-11-01', endDate: '2026-12-05', daily: 3, amount: 102 },              // ended this month
    { id: 'C', name: 'Internet', startDate: '2026-12-20', endDate: null, daily: 2, amount: 60 }],                      // no end date
});

// Worked out by hand: sales − cost of goods − expenses − salaries − fixed costs for each day they ran
const WANT = {
  today: 100 - 30 - 5 - 40 - 12,                         // 13
  yesterday: 80 - 20 - 0 - 0 - 12,                       // 48
  week: 180 - 50 - 5 - 40 - (7 * 10 + 7 * 2),            // 1   (21–27 Dec)
  month: 480 - 150 - 30 - 240 - (18 * 10 + 5 * 3 + 8 * 2), // -151
  last: 1000 - 400 - 60 - 500 - 30 * 3,                  // -50
  all: 1580 - 550 - 90 - 740 - (18 * 10 + 35 * 3 + 8 * 2),  // -101
  year: 1480 - 550 - 90 - 740 - (18 * 10 + 35 * 3 + 8 * 2), // -201
};

let bad = 0, ran = 0;
const same = (what, got, want) => { ran++; const ok = typeof want === 'number' ? Math.abs(got - want) < 0.005 : got === want;
  if (!ok) bad++; console.log((ok ? 'ok   ' : 'FAIL ') + what + ': ' + got + (ok ? '' : '   wanted ' + want)); };
const text = h => h.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');
const MONEY = '([-−(]?\\s?\\$?-?[\\d,]+\\.\\d\\d)';
const num = s => (/[-−(]/.test(s) ? -1 : 1) * parseFloat(s.replace(/[^\d.]/g, ''));
const pick = (h, label, nth = 1) => { const m = text(h).match(new RegExp(label + '\\s+' + (MONEY + '\\s+').repeat(nth - 1).replace(/\((?=\[)/g, '(?:') + MONEY)); return m ? num(m[1]) : NaN; };
const page = id => el(id).innerHTML;
const line = (t, label) => { const m = t.match(new RegExp('^' + label + ': ' + MONEY, 'm')); return m ? num(m[1]) : NaN; };

// Money text: commas only between groups of three digits, also for losses
const { Utils } = vm.runInContext('({Utils})', ctx);
for (const [v, want] of [[-151, '$-151.00'], [-50, '$-50.00'], [-1234.5, '$-1,234.50'], [-123456, '$-123,456.00'], [-1234567, '$-1,234,567.00'],
  [0, '$0.00'], [151, '$151.00'], [1234567.891, '$1,234,567.89']]) same('Money text of ' + v, Utils.cur(v, '$'), want);

// Finance
for (const p of ['month', 'last', 'year', 'all']) { Finance.period = p; Finance.render(); same('Finance page, ' + p, pick(page('pg-finance'), 'NET PROFIT'), WANT[p]); }
// Dashboard
Dashboard.render();
same('Dashboard, today', pick(page('pg-dashboard'), 'Net profit'), WANT.today);
same('Dashboard, month', pick(page('pg-dashboard'), 'Net profit', 2), WANT.month);
same('Dashboard, less than yesterday', pick(page('pg-dashboard'), '↓'), WANT.yesterday - WANT.today);
same('Dashboard, no Mon–Sat rule', /Mon–Sat|Sunday — not|on Sundays/.test(page('pg-dashboard')), false);
// Reports
for (const p of ['today', 'week', 'month', 'year']) { Reports.setPeriod(p); same('Reports, ' + p, pick(page('pg-reports'), 'NET PROFIT'), WANT[p]); }
for (const [d, k] of [[TODAY, 'today'], ['2026-12-26', 'yesterday']]) {
  Reports.view = 'daily'; Reports.setDailyDate(d); same('Daily report, ' + k, pick(page('pg-reports'), 'NET PROFIT'), WANT[k]);
  Reports.printDailyReport ? Reports.printDailyReport() : Reports.printDaily();
  same('Daily report printout, ' + k, pick(printed.at(-1) || '', 'NET PROFIT[A-Z ]*'), WANT[k]);
}
Reports.setDailyDate('2026-11-28'); same('Daily report, a day with only a salary', pick(page('pg-reports'), 'NET PROFIT'), -503);
// Business reports → Profit
BizReports.tab = 'profit';
for (const [from, to, k] of [[TODAY, TODAY, 'today'], ['2026-12-01', TODAY, 'month'], ['2026-11-01', '2026-11-30', 'last'], ['2026-01-01', TODAY, 'year']]) {
  BizReports.from = from; BizReports.to = to; BizReports.render();
  same('Business reports, ' + k, pick(page('br-body'), 'Net profit'), WANT[k]);
  same('Business reports CSV, ' + k, BizReports._csv.find(r => r[0] === 'Net profit')[1], WANT[k]);
}
// AI
let full = AI._buildFullContext();
same('AI report, today', line(full, 'Today Net Profit'), WANT.today);
same('AI report, month', line(full, 'Month Net Profit'), WANT.month);
same('AI summary, month', line(AI._context(), 'Net profit this month'), WANT.month);
same('AI report, cash is the Finance page\'s cash', line(full, 'Cash Available \\(est\\.\\)'), Finance._cash().balance);
same('AI report, salaries use net pay', line(full, 'Total salary paid'), 740);

// The dashboard's switches change the dashboard only
DB._data.settings.cogsEnabled = false; DB._data.settings.allocEnabled = false;
Dashboard.render(); Reports.setPeriod('month');
same('Switches off: dashboard, month', pick(page('pg-dashboard'), 'Net profit', 2), 480 - 30 - 240);
same('Switches off: reports, month', pick(page('pg-reports'), 'NET PROFIT'), WANT.month);
DB._data.settings.cogsEnabled = true; DB._data.settings.allocEnabled = true;

// Permissions: no salary amount (40 today, 240 this month) without See Salaries; no profit without See Cost Prices & Profit
const as = perms => { ctx.Auth.currentUser = perms && { role: 'custom', permissions: { view_financial: true, view_reports: true, ...perms } }; };
const all = () => { Dashboard.render(); Reports.setPeriod('month'); const a = page('pg-dashboard') + page('pg-reports');
  Reports.view = 'daily'; Reports.setDailyDate(TODAY); (Reports.printDailyReport || Reports.printDaily).call(Reports);
  BizReports.render(); return text(a + page('pg-reports') + printed.at(-1) + page('br-body')) + JSON.stringify(BizReports._csv) + AI._buildFullContext() + AI._context(); };
BizReports.from = '2026-12-01'; BizReports.to = TODAY;
as({ view_cost_profit: true, view_salaries: true });
same('With both permissions, salaries show', /240\.00/.test(all()), true);
as({ view_cost_profit: true, view_salaries: false });
same('Without See Salaries, no salary amount', (all().match(/.{30}\b(40|240|740)\.00\b.{10}|"Salaries[^"]*",-?\d+/g) || []).join(' | '), '');
as({ view_cost_profit: false, view_salaries: true });
same('Without See Cost & Profit, no net profit', (all().match(/net profit[^$]{0,40}\$?-?[\d,]+\.\d\d/gi) || []).join(' | '), '');
as(null);

console.log('\n' + (ran - bad) + ' of ' + ran + ' passed');
process.exit(bad ? 1 : 0);
