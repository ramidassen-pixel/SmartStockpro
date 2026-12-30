/* === closing.js === */
/* SmartStock Pro — Daily Closing (the cashier's end-of-day report)
   Same steps as the paper / Excel cashier report:
     1. Sales of the day, and the money received by payment method  (from the Sales page)
     2. Expenses of the day                          (from the Expenses page)
     3. Cash count of the box, US$ and L$            (typed by the cashier)
     4. Cash check:
          opening float
        + cash received today (cash sales, debt payments in cash, money moved in)
        − cash paid out today (expenses, salaries, suppliers, money moved out, paid from the drawer)
        − cash handed to the manager
        = cash that should be in the box  →  counted − expected = BALANCED / SHORT / OVER
     5. Close the day: the day is saved and locked. A manager approves it, or reopens it to correct it.
   While a day is open, what the cashier types is kept on this device (a draft) until the day is closed.
   Saved closings: DB.getClosings() / DB.saveClosing() in assets/js/database.js (table biz_closings). */
var ClosingReport = {
  _usdBills: [100, 50, 20, 10, 5, 2, 1],
  _lrdBills: [1000, 500, 100, 50, 20, 10, 5],
  _tolerance: 0.01,   // a difference smaller than this is BALANCED
  // Opening float of every day, for now. null = carried over from the last closing (see _floatSource)
  _fixedFloat: { usd: 0, lrd: 0 },
  date: null,         // day shown (YYYY-MM-DD); null = today

  /* ══════════════════════════════════════════════════════════════
     SMALL HELPERS
  ══════════════════════════════════════════════════════════════ */
  _r2: function(n) { return Math.round((parseFloat(n) || 0) * 100) / 100; },
  _num: function(v) { var n = parseFloat(v); return isFinite(n) ? n : 0; },
  _usd: function(n) { var v = ClosingReport._r2(n); return (v < 0 ? '−' : '') + Utils.cur(Math.abs(v), '$'); },
  _lrd: function(n) { var v = ClosingReport._r2(n); return (v < 0 ? '−' : '') + Utils.cur(Math.abs(v), 'L$'); },
  _signed: function(n) { var v = ClosingReport._r2(n); return (v > 0 ? '+' : v < 0 ? '−' : '') + Utils.cur(Math.abs(v), '$'); },
  _day: function() { return ClosingReport.date || Utils.today(); },
  _id: function(date) { return 'CL-' + date; },
  _user: function() { if (StaffMode.active()) return StaffMode.actor(); var u = (typeof Auth !== 'undefined' && Auth.currentUser) || {}; return u.name || u.username || u.email || ''; },
  _canApprove: function() { return typeof Perms !== 'undefined' && Perms.can('approve_transactions'); },
  _fullDate: function(d) { return new Date(d + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }); },
  _prevDay: function(d) { var t = new Date(d + 'T12:00:00'); t.setDate(t.getDate() - 1); return t.toISOString().slice(0, 10); },
  _editable: function(rec) { return !rec || rec.status === 'open'; },

  // Draft = what the cashier typed for a day that is not closed yet (kept on this device)
  _draftKey: function(date) { return 'ssp_close_draft_' + (DB._bizId || 'local') + '_' + date; },
  _getDraft: function(date) { return Utils.storage.get(ClosingReport._draftKey(date)); },
  _setDraft: function(date, inp) { Utils.storage.set(ClosingReport._draftKey(date), inp); },
  _dropDraft: function(date) { Utils.storage.del(ClosingReport._draftKey(date)); },

  /* ══════════════════════════════════════════════════════════════
     OPENING FLOAT: a fixed amount (_fixedFloat), or the last closing's count plus the cash moved on days not closed since
  ══════════════════════════════════════════════════════════════ */
  // Cash that moved in or out of the drawer between two dates (both included). Opening balances, count
  // adjustments and the entries a closing writes itself are not movements of a day.
  _drawerMoves: function(from, to) {
    var drawer = DB.drawerAccount();
    return DB.cashLedger(from).filter(function(l){
      return l.date <= to && l.account === drawer && l.kind !== 'opening' && l.kind !== 'adjustment' && !l.closingId;
    });
  },
  _nextDay: function(d) { var t = new Date(d + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + 1); return t.toISOString().slice(0, 10); },
  _floatSource: function(date) {
    var R = ClosingReport, prev = DB.closingBefore(date);
    if (R._fixedFloat) return { usd: R._fixedFloat.usd, lrd: R._fixedFloat.lrd, from: 'fixed', text: 'Fixed amount' };
    if (prev) {
      var c = prev.figures || {};
      var moves = R._drawerMoves(R._nextDay(prev.date), R._prevDay(date));
      var net = R._r2(moves.reduce(function(a, l){ return a + l.amount; }, 0));
      return { usd: R._r2(R._num(c.countUsd) + net), lrd: R._num(c.countLrd), from: prev.date,
               text: 'Counted at the closing of ' + Utils.date(prev.date)
                 + (moves.length ? ', ' + (net < 0 ? 'less ' : 'plus ') + R._usd(Math.abs(net)) + ' moved on days not closed since' : '') };
    }
    var acc = DB.drawerAccount();
    if (DB.cashReady() && acc && DB.cashStart() <= ClosingReport._prevDay(date)) {
      return { usd: DB.cashBalances(ClosingReport._prevDay(date))[acc] || 0, lrd: 0, from: 'cash',
               text: DB.cashAccountName(acc) + ' balance at the end of ' + Utils.date(ClosingReport._prevDay(date)) };
    }
    return null;
  },

  /* ══════════════════════════════════════════════════════════════
     INPUTS: draft → saved record → defaults
  ══════════════════════════════════════════════════════════════ */
  _inputsFrom: function(rec) {
    return { rate: rec.rate, floatUsd: rec.float && rec.float.usd, floatLrd: rec.float && rec.float.lrd,
             floatFrom: rec.float && rec.float.from, floatAuto: (rec.float && rec.float.auto) || null, handed: rec.handed,
             usd: Object.assign({}, rec.counts && rec.counts.usd), lrd: Object.assign({}, rec.counts && rec.counts.lrd),
             usdCoins: rec.counts && rec.counts.usdCoins, lrdCoins: rec.counts && rec.counts.lrdCoins,
             explanation: rec.explanation || '' };
  },
  _inputs: function(date, rec) {
    if (rec && !ClosingReport._editable(rec)) return ClosingReport._inputsFrom(rec);
    var d = ClosingReport._getDraft(date);
    if (d) return ClosingReport._refreshFloat(date, d);
    if (rec) return ClosingReport._refreshFloat(date, ClosingReport._inputsFrom(rec));
    var fs = ClosingReport._floatSource(date);
    return { rate: DB.lrdRate(), floatUsd: fs ? ClosingReport._r2(fs.usd) : '', floatLrd: fs ? ClosingReport._r2(fs.lrd) : '',
             floatFrom: fs ? fs.from : '', floatAuto: ClosingReport._floatAuto(fs), handed: '', usd: {}, lrd: {}, usdCoins: '', lrdCoins: '', explanation: '' };
  },
  // The float the app filled in (floatAuto), to tell it from one a person typed
  _floatAuto: function(fs) { return fs ? { usd: ClosingReport._r2(fs.usd), lrd: ClosingReport._r2(fs.lrd) } : null; },
  // An open day follows its source: when an earlier day is closed or corrected after this day was started,
  // the float is filled in again. A float a manager typed is kept; one a cashier typed only until there is a closing.
  _refreshFloat: function(date, inp) {
    var R = ClosingReport, fs = R._floatSource(date), auto = inp.floatAuto;
    var typed = !(inp.floatUsd === '' || inp.floatUsd == null) || !(inp.floatLrd === '' || inp.floatLrd == null);
    var changed = auto ? (R._r2(inp.floatUsd) !== auto.usd || R._r2(inp.floatLrd) !== auto.lrd) : typed;
    if (changed && !R._fixedFloat) {
      var fromClosing = !!inp.floatFrom && inp.floatFrom !== 'cash';
      var managers = R._canApprove() || (fromClosing && !!auto);
      if (managers || !fs || fs.from === 'cash') return inp;
    } else if (!fs && !auto) return inp;
    inp.floatUsd = fs ? R._r2(fs.usd) : ''; inp.floatLrd = fs ? R._r2(fs.lrd) : '';
    inp.floatFrom = fs ? fs.from : ''; inp.floatAuto = R._floatAuto(fs);
    return inp;
  },
  _readInputs: function() {
    var g = function(id) { var e = Utils.get(id); return e ? e.value : ''; };
    var inp = ClosingReport._cur || {};
    inp.rate = g('cl-rate'); inp.floatUsd = g('cl-float-usd'); inp.floatLrd = g('cl-float-lrd');
    inp.handed = g('cl-handed'); inp.usdCoins = g('cl-usd-coins'); inp.lrdCoins = g('cl-lrd-coins');
    inp.explanation = g('cl-expl');
    inp.usd = {}; ClosingReport._usdBills.forEach(function(b){ inp.usd[b] = g('cl-usd-' + b); });
    inp.lrd = {}; ClosingReport._lrdBills.forEach(function(b){ inp.lrd[b] = g('cl-lrd-' + b); });
    return inp;
  },

  /* ══════════════════════════════════════════════════════════════
     FIGURES: everything the report shows, worked out from the app's records
  ══════════════════════════════════════════════════════════════ */
  compute: function(date, inp, closingId) {
    var R = ClosingReport, n = R._num;
    var f = { date: date };
    var rate = n(inp.rate);
    f.rate = rate;

    // 1. Sales
    var sales = DB.getSales().filter(function(s){ return s.date === date; });
    f.salesCount = sales.length;
    f.totalSales = R._r2(sales.reduce(function(a, s){ return a + n(s.total); }, 0));
    var by = {};
    sales.forEach(function(s){ DB.salePays(s).forEach(function(x){ by[x.method] = R._r2((by[x.method] || 0) + n(x.amount)); }); });
    f.byMethod = by;
    f.received = R._received(date);
    f.receivedTotal = R._r2(f.received.reduce(function(a, m){ return a + m.amount; }, 0));
    f.unpaid = R._r2(sales.reduce(function(a, s){ return a + Math.max(0, n(s.balance)); }, 0));
    f.unpaidCount = sales.filter(function(s){ return n(s.balance) > 0.005; }).length;
    f.missing = R._missingNos(sales);
    f.invoices = R._invoiceList(sales, f.missing);

    // 2. Expenses of the day (all of them; the cash check only takes those paid from the drawer)
    var drawer = DB.drawerAccount();
    f.expenses = DB.getExpenses().filter(function(e){ return e.date === date; }).map(function(e){
      var acc = e.noCash ? null : DB._acc(e, e.method || 'Cash');
      return { label: e.description || e.category || 'Expense', category: e.category || '', amount: R._r2(e.amount),
               from: e.noCash ? 'No money moved' : DB.cashAccountName(acc), fromDrawer: !!acc && acc === drawer };
    });
    f.expensesTotal = R._r2(f.expenses.reduce(function(a, e){ return a + e.amount; }, 0));

    // 4. Cash moved in and out of the drawer today (cash ledger, see DB.cashLedger)
    var groups = {}, order = [];
    var names = {
      sale: 'Cash sales (paid at the sale)', collection: 'Debt payments received in cash',
      expense: 'Expenses paid from the box', salary: 'Salaries paid from the box', supplier: 'Supplier payments from the box',
      transfer_in: 'Money moved in from other accounts', transfer_out: 'Money moved out (e.g. to the bank)',
      owner_in: 'Owner put money in', owner_out: 'Owner took money out', paid_out: 'Other money paid out'
    };
    R._drawerMoves(date, date).forEach(function(l){
      var k = l.kind === 'transfer' || l.kind === 'owner' ? l.kind + (l.amount > 0 ? '_in' : '_out') : l.kind;
      if (!groups[k]) { groups[k] = { key: k, label: names[k] || k, amount: 0, count: 0 }; order.push(k); }
      groups[k].amount = R._r2(groups[k].amount + l.amount); groups[k].count++;
    });
    var rank = ['sale', 'collection', 'transfer_in', 'owner_in', 'expense', 'salary', 'supplier', 'paid_out', 'transfer_out', 'owner_out'];
    f.lines = order.map(function(k){ return groups[k]; }).sort(function(a, b){ return rank.indexOf(a.key) - rank.indexOf(b.key); });
    f.cashIn  = R._r2(f.lines.reduce(function(a, l){ return a + (l.amount > 0 ? l.amount : 0); }, 0));
    f.cashOut = R._r2(f.lines.reduce(function(a, l){ return a + (l.amount < 0 ? -l.amount : 0); }, 0));

    f.floatUsd = R._r2(n(inp.floatUsd)); f.floatLrd = R._r2(n(inp.floatLrd));
    f.floatTotal = R._r2(f.floatUsd + (rate > 0 ? f.floatLrd / rate : 0));
    f.handed = R._r2(n(inp.handed));
    f.expected = R._r2(f.floatTotal + f.cashIn - f.cashOut - f.handed);

    // 3. Count
    var cntUsd = 0, cntLrd = 0, touched = false;
    R._usdBills.forEach(function(b){ var v = inp.usd && inp.usd[b]; if (v !== '' && v != null) touched = true; cntUsd += n(v) * b; });
    R._lrdBills.forEach(function(b){ var v = inp.lrd && inp.lrd[b]; if (v !== '' && v != null) touched = true; cntLrd += n(v) * b; });
    if (inp.usdCoins !== '' && inp.usdCoins != null) touched = true;
    if (inp.lrdCoins !== '' && inp.lrdCoins != null) touched = true;
    f.countUsd = R._r2(cntUsd + n(inp.usdCoins));
    f.countLrd = R._r2(cntLrd + n(inp.lrdCoins));
    f.lrdInUsd = rate > 0 ? R._r2(f.countLrd / rate) : 0;
    f.counted = R._r2(f.countUsd + (rate > 0 ? f.countLrd / rate : 0));
    f.hasCount = touched;
    f.diff = R._r2(f.counted - f.expected);
    f.result = !touched ? '' : rate <= 0 ? 'NO RATE' : Math.abs(f.diff) < R._tolerance ? 'BALANCED' : f.diff < 0 ? 'SHORT' : 'OVER';

    // For information: profit of the day (not part of the cash check)
    var allocDay = (DB.getAllocatedDaily ? DB.getAllocatedDaily() : []).reduce(function(a, x){ return a + n(x.daily); }, 0);
    f.allocDay = R._r2(allocDay);
    f.profit = R._r2(f.totalSales - f.expensesTotal - f.allocDay);
    f.debtAll = R._r2(DB.getSales().reduce(function(a, s){ return a + (s.status !== 'Paid' ? Math.max(0, n(s.balance)) : 0); }, 0));

    f.checks = R._checks(date, sales, f.missing);
    return f;
  },

  // Money received on a day under the method it was really paid with: [{key, name, atSale, debt, amount}].
  // Same payments as the method cards on the Sales page; credit is not money received.
  _received: function(date) {
    var by = {};
    SalesMethods.lines([date, date]).forEach(function(l){
      var m = by[l.key] = by[l.key] || { atSale: 0, debt: 0 };
      m[l.debt ? 'debt' : 'atSale'] += l.amount;
    });
    return SalesMethods.keys().filter(function(k){ return k !== 'credit' && (by[k] || SalesMethods.isOn(k)); }).map(function(k){
      var m = by[k] || { atSale: 0, debt: 0 }, r2 = ClosingReport._r2;
      return { key: k, name: SalesMethods.meta(k).name, atSale: r2(m.atSale), debt: r2(m.debt), amount: r2(m.atSale + m.debt) };
    });
  },
  // Days closed before this was saved with the figures: work it out from the records
  _withReceived: function(f, date) {
    if (f.received) return f;
    var list = ClosingReport._received(date);
    return Object.assign({}, f, { received: list, receivedTotal: ClosingReport._r2(list.reduce(function(a, m){ return a + m.amount; }, 0)) });
  },
  // "Sales $60.00 + debt payments $40.00", only when debt payments are part of it
  _receivedNote: function(m) {
    if (!m.debt) return '';
    return m.atSale ? 'Sales ' + ClosingReport._usd(m.atSale) + ' + debt payments ' + ClosingReport._usd(m.debt) : 'Debt payments';
  },

  // Things the cashier should look at before closing
  // Invoice numbers missing between the day's first and last number (not used by any sale on any day)
  _missingNos: function(sales) {
    var nums = sales.map(function(s){ return String(s.invoiceNo || '').trim(); })
      .filter(function(x){ return /^\d+$/.test(x); }).map(Number);
    if (nums.length < 2) return [];
    var lo = Math.min.apply(null, nums), hi = Math.max.apply(null, nums);
    if (hi - lo > 500) return [];
    var used = {};
    DB.getSales().forEach(function(s){ var x = String(s.invoiceNo || '').trim(); if (/^\d+$/.test(x)) used[Number(x)] = true; });
    var missing = [];
    for (var i = lo + 1; i < hi; i++) if (!used[i]) missing.push(i);
    return missing;
  },

  // The day's invoices in number order, like the Excel sheet; a missing number gets its own row
  _invoiceList: function(sales, missing) {
    var n = ClosingReport._num, r2 = ClosingReport._r2;
    var rows = sales.map(function(s){
      var bal = Math.max(0, n(s.balance)), amt = r2(s.total);
      var method = DB.salePayment(s);
      var paid = bal < 0.005 ? 'paid' : bal >= amt - 0.005 ? 'unpaid' : 'part';
      return { no: String(s.invoiceNo || s.id || ''), method: method, amount: amt, balance: r2(bal), paid: paid,
               id: s.id, by: DB.soldBy(s), customer: s.customer || '', at: s.createdAt || '' };
    });
    (missing || []).forEach(function(m){ rows.push({ no: String(m), missing: true }); });
    rows.sort(function(a, b){
      var na = /^\d+$/.test(a.no), nb = /^\d+$/.test(b.no);
      if (na && nb) return Number(a.no) - Number(b.no);
      if (na !== nb) return na ? -1 : 1;
      return a.at < b.at ? -1 : a.at > b.at ? 1 : (a.no < b.no ? -1 : 1);
    });
    return rows;
  },

  _checks: function(date, sales, missing) {
    var out = [];
    if (missing && missing.length) out.push({ level: 'warn', text: 'Invoice number' + (missing.length > 1 ? 's' : '') + ' missing: '
      + missing.slice(0, 15).join(', ') + (missing.length > 15 ? ' … (' + missing.length + ' in all)' : '')
      + '. Enter ' + (missing.length > 1 ? 'them' : 'it') + ', or note why in the explanation.' });
    // Earlier days with sales or cash movements that are not closed (never closed, or reopened)
    var closings = DB.getClosings();
    if (closings.length) {
      var prev = DB.closingBefore(date), from = prev ? prev.date : ClosingReport._prevDay(closings[closings.length - 1].date);
      var open = {};
      DB.getSales().forEach(function(s){ if (s.date > from && s.date < date && !DB.dayLocked(s.date)) open[s.date] = true; });
      ClosingReport._drawerMoves(ClosingReport._nextDay(from), ClosingReport._prevDay(date)).forEach(function(l){ if (!DB.dayLocked(l.date)) open[l.date] = true; });
      closings.forEach(function(c){ if (c.status === 'open' && c.date > from && c.date < date) open[c.date] = true; });
      var days = Object.keys(open).sort();
      if (days.length) out.push({ level: 'warn', text: 'Not closed yet: ' + days.slice(0, 7).map(Utils.date).join(', ')
        + (days.length > 7 ? ' …' : '') + '. Close earlier days first' + (ClosingReport._fixedFloat ? '.' : ' so the opening float is right.') });
    }
    return out;
  },

  /* ══════════════════════════════════════════════════════════════
     RENDER
  ══════════════════════════════════════════════════════════════ */
  render: function() {
    var pg = Utils.get('pg-closing');
    if (!pg) return;
    var R = ClosingReport;
    var date = R._day();
    var rec = DB.getClosing(date);
    var editable = R._editable(rec);
    var inp = R._inputs(date, rec);
    R._cur = inp;
    // A closed day shows the figures saved at closing; an open day shows live figures
    var live = R.compute(date, inp, R._id(date));
    var f = R._withReceived((!editable && rec.figures) ? rec.figures : live, date);
    R._f = f;
    var dis = editable ? '' : ' disabled';
    var floatLocked = editable && (!!R._fixedFloat || (!!inp.floatFrom && inp.floatFrom !== 'cash' && !R._canApprove()));

    var html = '<div class="page-header">'
      + '<div><div class="page-title">Daily Closing</div><div class="page-sub">' + R._fullDate(date) + '</div></div>'
      + '<div class="page-actions">'
      + '<input type="date" class="fi" id="cl-date" value="' + date + '" max="' + Utils.today() + '" style="width:auto;padding:7px 10px" onchange="ClosingReport.go(this.value)">'
      + '<button class="btn-ghost btn-sm" onclick="ClosingReport.print()">🖨 Print</button>'
      + '</div></div>';

    html += R._statusBanner(rec, live);

    // Checks
    if (editable && f.checks && f.checks.length) {
      html += '<div class="sec">' + f.checks.map(function(c){
        return '<div style="padding:10px 12px;margin-bottom:8px;background:var(--wab);border:1px solid rgba(217,119,6,.35);border-radius:var(--r8);font-size:12.5px;color:var(--t1);line-height:1.5">⚠️ ' + Utils.esc(c.text) + '</div>';
      }).join('') + '</div>';
    }

    // ── 1. SALES ─────────────────────────────────────────────────
    html += '<div class="sec"><div class="sec-title">1. Sales</div><div class="card card-body">'
      + R._row('Total sales', R._usd(f.totalSales), 'var(--g)', true)
      + R._row('Not paid yet (credit given today)', R._usd(f.unpaid) + (f.unpaidCount ? ' · ' + f.unpaidCount : ''), f.unpaid > 0 ? 'var(--wa)' : 'var(--t2)')
      + R._row('Invoices', String(f.salesCount))
      + '</div>'
      + '<div class="card card-body" style="margin-top:10px"><div style="font-size:13px;font-weight:800;color:var(--t1);margin-bottom:4px">Money received, by payment method</div>'
      + f.received.map(function(m){
          var note = R._receivedNote(m);
          return R._row(Utils.esc(m.name) + (note ? '<div style="font-size:11px;color:var(--t3)">' + note + '</div>' : ''), R._usd(m.amount), m.amount ? 'var(--ok)' : 'var(--t3)');
        }).join('')
      + R._row('Total received', R._usd(f.receivedTotal), 'var(--g)', true)
      + '</div>'
      + R._invoiceTable(f)
      + '</div>';

    // ── 2. EXPENSES ──────────────────────────────────────────────
    html += '<div class="sec"><div class="sec-title">2. Expenses</div><div class="card card-body">'
      + (f.expenses && f.expenses.length ? f.expenses.map(function(e){
          return '<div style="display:flex;justify-content:space-between;gap:10px;padding:8px 0;border-bottom:1px solid var(--bd)">'
            + '<div style="min-width:0"><div style="font-size:13px;color:var(--t1)">' + Utils.esc(e.label) + '</div>'
            + '<div style="font-size:11px;color:var(--t3)">' + Utils.esc(e.category) + (e.category ? ' · ' : '') + 'paid from ' + Utils.esc(e.from) + '</div></div>'
            + '<div style="font-size:13px;font-weight:700;color:var(--er);font-family:var(--fm);white-space:nowrap">' + R._usd(e.amount) + '</div></div>';
        }).join('') : '<div style="font-size:13px;color:var(--t3);padding:4px 0">No expenses recorded for this day.</div>')
      + R._row('Total expenses', R._usd(f.expensesTotal), 'var(--er)', true)
      + (editable ? '<div style="font-size:11px;color:var(--t3);margin-top:8px">Add a missing expense on the <a href="#" onclick="Router.go(\'expenses\');return false">Expenses</a> page; it shows here at once.</div>' : '')
      + '</div></div>';

    // ── 3. RATE, FLOAT, HANDED + CASH COUNT ──────────────────────
    html += '<div class="sec"><div class="sec-title">3. Cash count</div>'
      + '<div class="card card-body" style="margin-bottom:12px">'
      + '<div class="form-row">'
      + '<div class="fg"><label class="fl">Rate (L$ for US$1)</label><input class="fi" type="number" step="0.01" min="0" id="cl-rate" value="' + Utils.esc(inp.rate) + '" oninput="ClosingReport.onInput()"' + dis + '></div>'
      + '<div class="fg"><label class="fl">Cash handed to manager / bank (US$)</label><input class="fi" type="number" step="0.01" min="0" id="cl-handed" value="' + Utils.esc(inp.handed) + '" placeholder="0.00" oninput="ClosingReport.onInput()"' + dis + '></div>'
      + '</div>'
      + '<div class="form-row">'
      + '<div class="fg"><label class="fl">Opening float US$</label><input class="fi" type="number" step="0.01" min="0" id="cl-float-usd" value="' + Utils.esc(inp.floatUsd === 0 ? '0' : inp.floatUsd) + '" placeholder="0.00" oninput="ClosingReport.onInput()"' + (floatLocked ? ' disabled' : dis) + '></div>'
      + '<div class="fg"><label class="fl">Opening float L$</label><input class="fi" type="number" step="1" min="0" id="cl-float-lrd" value="' + Utils.esc(inp.floatLrd === 0 ? '0' : inp.floatLrd) + '" placeholder="0" oninput="ClosingReport.onInput()"' + (floatLocked ? ' disabled' : dis) + '></div>'
      + '</div>'
      + '<div style="font-size:11px;color:var(--t3)">' + R._floatNote(date, inp, floatLocked) + '</div>'
      + '</div>'
      + '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:12px">'
      + R._countCard('usd', 'US$ notes', R._usdBills, inp.usd, inp.usdCoins, dis)
      + R._countCard('lrd', 'L$ notes', R._lrdBills, inp.lrd, inp.lrdCoins, dis)
      + '</div></div>';

    // ── 4. CASH CHECK ────────────────────────────────────────────
    html += '<div class="sec"><div class="sec-title">4. Cash check</div><div class="card card-body" id="cl-check">' + R._checkHtml(f) + '</div></div>';

    // ── 5. EXPLANATION + CLOSE / APPROVE ─────────────────────────
    html += '<div class="sec"><div class="sec-title">5. Explanation and handover</div><div class="card card-body">'
      + '<div class="fg"><label class="fl" id="cl-expl-label">' + R._explLabel(f) + '</label>'
      + '<textarea class="fi" id="cl-expl" rows="3" oninput="ClosingReport.onInput()" placeholder="e.g. Customer paid L$500 short, will bring it tomorrow"' + dis + '>' + Utils.esc(inp.explanation) + '</textarea></div>'
      + R._signoff(rec)
      + R._actions(rec)
      + '</div></div>';

    // Sales by staff + scanned receipts
    html += R._staffScreen(DB.getSales().filter(function(s){ return s.date === date; }), '$');

    // For information
    html += '<div class="sec"><div class="sec-title">Day summary (for information)</div><div class="card card-body">'
      + R._row('Total sales', R._usd(f.totalSales), 'var(--g)')
      + R._row('Expenses' + (f.allocDay > 0 ? ' + daily share of fixed costs' : ''), R._usd(f.expensesTotal + (f.allocDay || 0)), 'var(--er)')
      + (R._can('view_cost_profit') ? R._row('Profit of the day (before cost of goods)', R._usd(f.profit), f.profit >= 0 ? 'var(--ok)' : 'var(--er)', true) : '')
      + R._row('All customer debt still owed', R._usd(f.debtAll), f.debtAll > 0 ? 'var(--er)' : 'var(--ok)')
      + (R._can('view_cost_profit') ? '<div style="font-size:11px;color:var(--t3);margin-top:8px">Profit is not used in the cash check: rent and other shared costs do not leave the box.</div>' : '')
      + '</div></div>';

    html += R._historyHtml(date) + '<div style="height:40px"></div>';
    pg.innerHTML = html;
  },

  // Follows the owner's Access screen (profit needs See Cost Prices & Profit)
  _can: function(k) { return typeof Perms === 'undefined' || !Auth.currentUser || Perms.can(k); },

  // How an invoice was paid, in the words of the cashier report
  _methodLabel: function(r) {
    if (r.paid === 'unpaid') return /credit/i.test(r.method) ? 'Delivered, not paid' : r.method + ', not paid';
    if (r.paid === 'part') return r.method + ', owes ' + ClosingReport._usd(r.balance);
    return r.method;
  },

  // Section 1 list: one line per invoice, in number order, like the Excel sheet
  _invoiceTable: function(f) {
    var R = ClosingReport, rows = f.invoices || [];
    if (!rows.length) return '';
    var edit = R._editable(DB.getClosing(R._day()));
    var th = 'padding:8px 8px;font-size:11px;color:var(--t3);font-weight:700;text-align:left;border-bottom:1px solid var(--bd2);white-space:nowrap';
    var td = 'padding:8px 8px;font-size:13px;border-bottom:1px solid var(--bd);vertical-align:top';
    var i = 0;
    return '<div class="card" style="margin-top:10px;overflow-x:auto"><table style="width:100%;border-collapse:collapse;min-width:520px"><thead><tr>'
      + '<th style="' + th + ';text-align:right;width:34px">No.</th><th style="' + th + '">Invoice</th><th style="' + th + '">Paid by</th>'
      + '<th style="' + th + ';text-align:right">Amount</th><th style="' + th + '">Sold by</th><th style="' + th + '">Customer</th></tr></thead><tbody>'
      + rows.map(function(r){
          if (r.missing) return '<tr style="background:var(--wab)"><td style="' + td + '"></td>'
            + '<td style="' + td + ';font-family:var(--fm);font-weight:700;color:var(--wa);text-decoration:line-through">' + Utils.esc(r.no) + '</td>'
            + '<td colspan="4" style="' + td + ';color:var(--wa);font-weight:600">Missing: no sale has this number</td></tr>';
          i++;
          var col = r.paid === 'paid' ? 'var(--t1)' : 'var(--wa)';
          return '<tr><td style="' + td + ';text-align:right;color:var(--t3);font-family:var(--fm)">' + i + '</td>'
            + '<td style="' + td + ';font-family:var(--fm);font-weight:700;color:var(--t1)">' + Utils.esc(r.no) + '</td>'
            + '<td style="' + td + ';color:' + col + '">' + Utils.esc(R._methodLabel(r)) + '</td>'
            + '<td style="' + td + ';text-align:right;font-family:var(--fm);font-weight:700;color:var(--t1);white-space:nowrap">' + R._usd(r.amount) + '</td>'
            + '<td style="' + td + ';color:var(--t2)">' + R._soldByCell(r, edit) + '</td>'
            + '<td style="' + td + ';color:var(--t2)">' + Utils.esc(r.customer || '') + '</td></tr>';
        }).join('')
      + '</tbody></table></div>';
  },

  // "Sold by" on the closing list: a staff choice while the day is open, plain text once it is closed
  _soldByCell: function(r, edit) {
    if (!edit || !r.id) return r.by ? Utils.esc(r.by) : '<span style="color:var(--wa)">Not set</span>';
    var list = DB.sellerList().map(function(x){ return x.name; });
    if (r.by && list.indexOf(r.by) < 0) list.unshift(r.by);
    return '<select class="fi" aria-label="Sold by for invoice ' + Utils.esc(r.no) + '" '
      + 'onchange="ClosingReport.setSoldBy(\'' + Utils.esc(r.id) + '\',this.value)" '
      + 'style="padding:4px 6px;font-size:12px;min-width:120px;height:auto' + (r.by ? '' : ';border-color:var(--wa);color:var(--wa)') + '">'
      + '<option value="">Not set</option>'
      + list.map(function(n){ return '<option' + (n === r.by ? ' selected' : '') + '>' + Utils.esc(n) + '</option>'; }).join('')
      + '</select>';
  },

  setSoldBy: function(id, name) {
    var R = ClosingReport;
    if (!R._editable(DB.getClosing(R._day()))) { Toast.show('This day is closed. Reopen it to change who sold an invoice', 'err'); return; }
    DB.setSoldBy(id, name);
    if (document.getElementById('cl-rate') && R._getDraft(R._day())) R._setDraft(R._day(), R._readInputs());
    var y = window.scrollY; R.render(); window.scrollTo(0, y);
    var sale = DB.getSales().find(function(x){ return x.id === id; });
    Toast.show('Invoice ' + (sale ? Sales.no(sale) : '') + (name ? ': sold by ' + name : ': seller cleared'), 'ok');
  },

  go: function(date) {
    if (!date) return;
    if (date > Utils.today()) { Toast.show('That day has not happened yet', 'err'); date = Utils.today(); }
    ClosingReport.date = date === Utils.today() ? null : date;
    ClosingReport.render();
    window.scrollTo(0, 0);
  },

  _floatNote: function(date, inp, locked) {
    var fs = ClosingReport._floatSource(date);
    if (!ClosingReport._editable(DB.getClosing(date))) return 'Money in the box when the day started.';
    if (ClosingReport._fixedFloat) return 'The opening float is ' + ClosingReport._usd(fs.usd) + (fs.lrd ? ' + ' + ClosingReport._lrd(fs.lrd) : '') + ' every day. Cash left in the box from an earlier day will show as OVER.';
    if (!fs) return 'Money in the box when the day started. Type it the first time; after that it comes from the previous closing.';
    var t = 'From: ' + Utils.esc(fs.text) + ' (' + ClosingReport._usd(fs.usd) + (fs.lrd ? ' + ' + ClosingReport._lrd(fs.lrd) : '') + ').';
    if (locked) t += ' Only a manager can change it.';
    else if (ClosingReport._r2(inp.floatUsd) !== ClosingReport._r2(fs.usd) || ClosingReport._r2(inp.floatLrd) !== ClosingReport._r2(fs.lrd))
      t += ' <b style="color:var(--wa)">Changed from that amount.</b>';
    return t;
  },

  _countCard: function(cur, title, bills, qty, coins, dis) {
    var sym = cur === 'usd' ? '$' : 'L$';
    return '<div class="card card-body">'
      + '<div style="font-size:11px;font-weight:800;color:' + (cur === 'usd' ? 'var(--g)' : 'var(--in)') + ';text-transform:uppercase;letter-spacing:.1em;margin-bottom:8px">' + title + '</div>'
      + '<div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px;font-size:10px;font-weight:700;color:var(--t3);text-transform:uppercase;letter-spacing:.08em;padding-bottom:6px;border-bottom:1px solid var(--bd)">'
      + '<span>Note</span><span style="text-align:center">How many</span><span style="text-align:right">Amount</span></div>'
      + bills.map(function(b){
          var v = qty && qty[b] != null ? qty[b] : '';
          return '<div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px;align-items:center;padding:5px 0;border-bottom:1px solid var(--bd)">'
            + '<div style="font-size:14px;font-weight:700;color:var(--t1)">' + sym + b + '</div>'
            + '<input type="number" inputmode="numeric" min="0" step="1" id="cl-' + cur + '-' + b + '" value="' + Utils.esc(v) + '" oninput="ClosingReport.onInput()"' + dis
            + ' style="text-align:center;background:var(--bg3);border:1.5px solid var(--bd2);border-radius:8px;padding:7px;font-size:15px;font-weight:700;color:var(--t1);width:100%">'
            + '<div id="cl-' + cur + '-amt-' + b + '" style="text-align:right;font-size:13px;font-weight:700;font-family:var(--fm);color:var(--t2)"></div></div>';
        }).join('')
      + '<div style="display:grid;grid-template-columns:1fr 2fr;gap:8px;align-items:center;padding:6px 0;border-bottom:1px solid var(--bd)">'
      + '<div style="font-size:13px;color:var(--t2)">Coins / other</div>'
      + '<input type="number" step="0.01" min="0" id="cl-' + cur + '-coins" value="' + Utils.esc(coins == null ? '' : coins) + '" placeholder="amount" oninput="ClosingReport.onInput()"' + dis
      + ' style="text-align:right;background:var(--bg3);border:1.5px solid var(--bd2);border-radius:8px;padding:7px;font-size:14px;font-weight:700;color:var(--t1);width:100%"></div>'
      + '<div style="display:flex;justify-content:space-between;align-items:center;padding-top:10px">'
      + '<span style="font-size:13px;font-weight:800">TOTAL</span>'
      + '<span id="cl-' + cur + '-total" style="font-size:19px;font-weight:900;font-family:var(--fm);color:' + (cur === 'usd' ? 'var(--g)' : 'var(--in)') + '">—</span></div>'
      + (cur === 'lrd' ? '<div id="cl-lrd-inusd" style="text-align:right;font-size:12px;color:var(--in);margin-top:2px"></div>' : '')
      + '</div>';
  },

  _checkHtml: function(f) {
    var R = ClosingReport;
    var line = function(label, val, opts) {
      opts = opts || {};
      return '<div style="display:flex;justify-content:space-between;gap:10px;padding:' + (opts.big ? '10px' : '7px') + ' 0;border-bottom:1px solid var(--bd)' + (opts.top ? ';border-top:2px solid var(--bd2)' : '') + '">'
        + '<span style="font-size:13px;color:' + (opts.strong ? 'var(--t1);font-weight:800' : 'var(--t2)') + '">' + label + '</span>'
        + '<span style="font-size:' + (opts.big ? '17px' : '13.5px') + ';font-weight:' + (opts.strong ? '900' : '700') + ';font-family:var(--fm);color:' + (opts.color || 'var(--t1)') + ';white-space:nowrap">' + val + '</span></div>';
    };
    var h = line('Opening float' + (f.floatLrd ? ' (L$ at ' + f.rate + ')' : ''), R._usd(f.floatTotal));
    (f.lines || []).forEach(function(l){
      h += line((l.amount >= 0 ? '+ ' : '− ') + Utils.esc(l.label) + (l.count > 1 ? ' <span style="color:var(--t3)">(' + l.count + ')</span>' : ''),
        R._usd(Math.abs(l.amount)), { color: l.amount >= 0 ? 'var(--ok)' : 'var(--er)' });
    });
    if (!(f.lines || []).length) h += line('No cash came in or went out of the box today', '—', { color: 'var(--t3)' });
    if (f.handed) h += line('− Cash handed to manager / bank', R._usd(f.handed), { color: 'var(--er)' });
    h += line('Cash that should be in the box', R._usd(f.expected), { strong: true, top: true });
    h += line('Cash counted (US$ + L$ at ' + (f.rate || '—') + ')', f.hasCount ? R._usd(f.counted) : '—', { strong: true });
    h += line('Difference (counted − expected)', f.hasCount ? R._signed(f.diff) : '—', { big: true, strong: true, color: R._resColor(f.result) });
    var bg = f.result === 'BALANCED' ? 'var(--okb)' : f.result === 'OVER' ? 'var(--wab)' : f.result ? 'var(--erb)' : 'var(--bg3)';
    var txt = !f.result ? 'Count the box above' : f.result === 'BALANCED' ? '✅ BALANCED' : f.result === 'NO RATE' ? 'Enter the rate'
      : (f.result === 'SHORT' ? '❌ SHORT ' : '⚠️ OVER ') + Utils.cur(Math.abs(f.diff), '$');
    h += '<div style="margin-top:12px;text-align:center;padding:12px;border-radius:var(--r12);font-size:17px;font-weight:900;background:' + bg + ';color:' + R._resColor(f.result) + '">' + txt + '</div>';
    if (f.result === 'SHORT' || f.result === 'OVER')
      h += '<div style="font-size:12px;color:var(--t2);margin-top:8px;line-height:1.6">Check for a sale, expense or debt payment not entered, a wrong payment method, or a counting mistake. '
        + 'Explain below and tell the Manager or Assistant Manager the same day.</div>';
    h += '<div style="font-size:11px;color:var(--t3);margin-top:8px">Mobile Money, bank, cheque and credit sales are not in the box, so they are left out. Payments come from the Sales, Customers, Expenses, Salary and Cash Accounts pages.</div>';
    return h;
  },
  _resColor: function(r) { return r === 'BALANCED' ? 'var(--ok)' : r === 'OVER' ? 'var(--wa)' : r ? 'var(--er)' : 'var(--t3)'; },
  _explLabel: function(f) {
    return (f.result === 'SHORT' || f.result === 'OVER') ? 'Explanation <span style="color:var(--er)">* needed: the box is ' + f.result.toLowerCase() + '</span>' : 'Note (optional)';
  },

  // Live update while typing: totals and cash check only (inputs are not redrawn)
  onInput: function() {
    var R = ClosingReport, date = R._day();
    var inp = R._readInputs();
    R._setDraft(date, inp);
    var f = R.compute(date, inp, R._id(date));
    R._f = f;
    R._paintCount(inp, f);
    var c = Utils.get('cl-check'); if (c) c.innerHTML = R._checkHtml(f);
    var l = Utils.get('cl-expl-label'); if (l) l.innerHTML = R._explLabel(f);
  },
  _paintCount: function(inp, f) {
    var R = ClosingReport, n = R._num;
    R._usdBills.forEach(function(b){ var e = Utils.get('cl-usd-amt-' + b); if (e) e.textContent = n(inp.usd[b]) ? R._usd(n(inp.usd[b]) * b) : ''; });
    R._lrdBills.forEach(function(b){ var e = Utils.get('cl-lrd-amt-' + b); if (e) e.textContent = n(inp.lrd[b]) ? R._lrd(n(inp.lrd[b]) * b) : ''; });
    var t = Utils.get('cl-usd-total'); if (t) t.textContent = f.countUsd ? R._usd(f.countUsd) : '—';
    t = Utils.get('cl-lrd-total'); if (t) t.textContent = f.countLrd ? R._lrd(f.countLrd) : '—';
    t = Utils.get('cl-lrd-inusd'); if (t) t.textContent = f.countLrd ? '= ' + R._usd(f.lrdInUsd) + ' at ' + f.rate : '';
  },

  /* ══════════════════════════════════════════════════════════════
     STATUS, SIGN-OFF AND ACTIONS
  ══════════════════════════════════════════════════════════════ */
  _statusBanner: function(rec, live) {
    var R = ClosingReport;
    if (!rec) return '';
    var s = rec.status, b, c, t;
    if (s === 'approved') { b = 'var(--okb)'; c = 'var(--ok)'; t = '✅ Closed and approved — this day is locked'; }
    else if (s === 'closed') { b = 'var(--inb)'; c = 'var(--in)'; t = '🔒 Closed — waiting for a manager to approve'; }
    else { b = 'var(--wab)'; c = 'var(--wa)'; t = '✏️ Reopened by a manager — correct it and close it again'; }
    var h = '<div class="sec"><div style="padding:12px 14px;border-radius:var(--r12);background:' + b + ';color:' + c + ';font-weight:800;font-size:14px">' + t + '</div>';
    if (s !== 'open' && rec.figures) {
      var sf = rec.figures, moved = [];
      if (Math.abs(live.totalSales - sf.totalSales) > 0.005) moved.push('total sales ' + R._usd(sf.totalSales) + ' → ' + R._usd(live.totalSales));
      if (Math.abs(live.expected - sf.expected) > 0.005) moved.push('cash expected ' + R._usd(sf.expected) + ' → ' + R._usd(live.expected));
      if (Math.abs(live.expensesTotal - sf.expensesTotal) > 0.005) moved.push('expenses ' + R._usd(sf.expensesTotal) + ' → ' + R._usd(live.expensesTotal));
      // The day before was corrected after this day was closed: this day started from another amount
      var fs = R._floatSource(rec.date), au = rec.float && rec.float.auto;
      if (!R._fixedFloat && fs && au && (R._r2(fs.usd) !== au.usd || R._r2(fs.lrd) !== au.lrd))
        moved.push('opening float ' + R._usd(au.usd) + (au.lrd ? ' + ' + R._lrd(au.lrd) : '') + ' → ' + R._usd(fs.usd) + (fs.lrd ? ' + ' + R._lrd(fs.lrd) : ''));
      if (moved.length) h += '<div style="margin-top:8px;padding:10px 12px;background:var(--erb);border:1px solid var(--erbd);border-radius:var(--r8);font-size:12.5px;color:var(--er);line-height:1.5">'
        + '⚠️ Records for this day changed after it was closed: ' + moved.join('; ') + '. The report shows the figures saved at closing.'
        + (R._canApprove() ? ' Reopen it to close again with the new figures.' : '') + '</div>';
    }
    // Recorded for this day after it was closed (kept, and flagged by the database)
    var late = R._lateEntries(rec.date);
    if (late.length) h += '<div style="margin-top:8px;padding:10px 12px;background:var(--wab);border:1px solid var(--wabd);border-radius:var(--r8);font-size:12.5px;color:var(--wa);line-height:1.5">'
      + '⚠️ ' + late.length + ' record' + (late.length > 1 ? 's were' : ' was') + ' entered for this day after it was closed: '
      + late.slice(0, 6).map(function(x){ return Utils.esc(x); }).join('; ') + (late.length > 6 ? '…' : '')
      + '. They are not in the figures saved at closing.' + (R._canApprove() ? ' Check them, then reopen and close the day again if they are right.' : '') + '</div>';
    return h + '</div>';
  },

  // Sales, payments, expenses, salaries and cash entries the database flagged as
  // recorded for `date` after that day was closed (data.afterClosing)
  _lateEntries: function(date) {
    var out = [], d10 = function(v){ return String(v || '').slice(0, 10); };
    DB.getSales().forEach(function(s){ if (s.afterClosing && s.date === date) out.push('invoice ' + (s.invoiceNo || s.id) + ' ' + ClosingReport._usd(s.total)); });
    (DB.getPayments ? DB.getPayments() : []).forEach(function(p){ if (p.afterClosing && d10(p.paidAt || p.date) === date) out.push('payment ' + ClosingReport._usd(p.amount)); });
    DB.getExpenses().forEach(function(e){ if (e.afterClosing && e.date === date) out.push('expense ' + ClosingReport._usd(e.amount)); });
    DB.getPayroll().forEach(function(p){ if (p.afterClosing && d10(p.date || p.paidAt) === date) out.push('salary' + (ClosingReport._can('view_salaries') ? ' ' + ClosingReport._usd(p.netPay || p.amount) : '')); });
    DB.getCashEntries().forEach(function(e){ if (e.afterClosing && e.date === date) out.push((e.type || 'cash') + ' entry ' + ClosingReport._usd(e.amount)); });
    return out;
  },

  _signoff: function(rec) {
    if (!rec) return '';
    var t = function(iso) { return iso ? new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''; };
    var h = '<div style="margin:6px 0 4px;font-size:12.5px;color:var(--t2);line-height:1.8">';
    if (rec.closedBy) h += 'Closed by <b style="color:var(--t1)">' + Utils.esc(rec.closedBy) + '</b> · ' + t(rec.closedAt) + '<br>';
    if (rec.approvedBy) h += 'Approved by <b style="color:var(--t1)">' + Utils.esc(rec.approvedBy) + '</b> · ' + t(rec.approvedAt)
      + (rec.approveNote ? ' — “' + Utils.esc(rec.approveNote) + '”' : '') + '<br>';
    (rec.history || []).filter(function(x){ return x.action === 'reopened'; }).forEach(function(x){
      h += 'Reopened by ' + Utils.esc(x.by) + ' · ' + t(x.at) + (x.reason ? ' — “' + Utils.esc(x.reason) + '”' : '') + '<br>';
    });
    return h + '</div>';
  },

  _actions: function(rec) {
    var R = ClosingReport, h = '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">';
    if (R._editable(rec)) {
      h += '<button class="btn-primary" style="flex:1;min-width:180px" onclick="ClosingReport.closeDay()">🔒 Close the day</button>';
      h += '</div><div style="font-size:11px;color:var(--t3);margin-top:6px">Closing saves the day and locks it. Only a manager can reopen it.</div>';
      return h;
    }
    if (R._canApprove()) {
      if (rec.status === 'closed') h += '<button class="btn-primary" style="flex:1;min-width:160px" onclick="ClosingReport.approve()">✅ Approve</button>';
      h += '<button class="btn-ghost" onclick="ClosingReport.reopen()">✏️ Reopen</button>';
    } else if (rec.status === 'closed') {
      h += '<div style="font-size:12px;color:var(--t3)">A manager will check and approve this day.</div>';
    }
    return h + '</div>';
  },

  closeDay: function() {
    if (!Perms.need('daily_closing')) return;
    var R = ClosingReport, date = R._day();
    if (date > Utils.today()) { Toast.show('That day has not happened yet', 'err'); return; }
    var rec = DB.getClosing(date);
    if (!R._editable(rec)) { Toast.show('This day is already closed', 'err'); return; }
    var inp = R._readInputs();
    // An earlier day may have been closed or corrected (also on another device) while this page was open
    var was = R._r2(inp.floatUsd) + '|' + R._r2(inp.floatLrd);
    inp = R._refreshFloat(date, inp);
    if (was !== R._r2(inp.floatUsd) + '|' + R._r2(inp.floatLrd)) {
      R._setDraft(date, inp); R.render();
      Toast.show('The opening float changed because an earlier day changed. Check the result, then close the day', 'warn'); return;
    }
    var f = R.compute(date, inp, R._id(date));
    if (!(f.rate > 0)) { Toast.show('Enter the rate', 'err'); return; }
    if (!f.hasCount) { Toast.show('Count the cash in the box first (type 0 if it is empty)', 'err'); return; }
    if ((f.result === 'SHORT' || f.result === 'OVER') && !String(inp.explanation || '').trim()) {
      Toast.show('The box is ' + f.result.toLowerCase() + ': write an explanation', 'err');
      var e = Utils.get('cl-expl'); if (e) e.focus();
      return;
    }
    Modal.open({
      title: '🔒 Close ' + Utils.date(date) + '?', barColor: R._resColor(f.result),
      body: '<div style="font-size:13px;color:var(--t2);line-height:1.7">'
        + 'Cash that should be in the box: <b style="color:var(--t1)">' + R._usd(f.expected) + '</b><br>'
        + 'Cash counted: <b style="color:var(--t1)">' + R._usd(f.counted) + '</b><br>'
        + 'Result: <b style="color:' + R._resColor(f.result) + '">' + f.result + (f.result !== 'BALANCED' ? ' ' + Utils.cur(Math.abs(f.diff), '$') : '') + '</b></div>'
        + '<div style="font-size:12px;color:var(--t3);margin-top:10px">After closing, the day is locked. Only a manager can reopen it.'
        + (DB.cashReady() ? ' Cash Accounts will be updated so the drawer matches this count.' : '') + '</div>',
      footer: '<button class="btn-ghost" onclick="Modal.close()">Cancel</button>'
        + '<button class="btn-primary" style="flex:1" onclick="ClosingReport._doClose()">Close the day</button>',
    });
  },

  _doClose: function() {
    if (!Perms.need('daily_closing')) { Modal.close(); return; }
    var R = ClosingReport, date = R._day(), id = R._id(date);
    var rec = DB.getClosing(date) || {};
    if (!R._editable(DB.getClosing(date))) { Modal.close(); return; }
    var inp = R._readInputs();
    var f = R.compute(date, inp, id);
    var now = new Date().toISOString(), who = R._user();
    var out = {
      date: date, status: 'closed', rate: f.rate,
      float: { usd: f.floatUsd, lrd: f.floatLrd, from: inp.floatFrom || '', auto: inp.floatAuto || null },
      handed: f.handed,
      counts: { usd: inp.usd, lrd: inp.lrd, usdCoins: inp.usdCoins, lrdCoins: inp.lrdCoins },
      explanation: String(inp.explanation || '').trim(),
      figures: f,
      cashier: who, closedBy: who, closedAt: now,
      approvedBy: '', approvedAt: '', approveNote: '',
      history: (rec.history || []).concat([{ action: 'closed', by: who, at: now, result: f.result, diff: f.diff }]),
    };
    // Cash Accounts: record what left the drawer and make its balance match the count
    R._clearEntries(id);
    if (DB.cashReady() && date >= DB.cashStart()) {
      var acc = DB.drawerAccount();
      if (acc) {
        if (f.handed > 0) DB.addCashEntry({ type: 'paid_out', account: acc, amount: f.handed, date: date, label: 'Handed to manager / bank', note: 'Daily closing', closingId: id });
        var adj = R._r2(f.counted - (DB.cashBalances(date)[acc] || 0));
        if (adj) DB.addCashEntry({ type: 'adjustment', account: acc, amount: adj, date: date, note: 'Daily closing count', closingId: id });
      }
    }
    DB.saveClosing(out);
    R._dropDraft(date);
    Modal.close();
    Toast.show('Day closed ✓ ' + f.result, f.result === 'BALANCED' ? 'ok' : 'warn');
    R.render();
  },

  _clearEntries: function(id) {
    DB.closingEntries(id).forEach(function(e){ DB.deleteCashEntry(e.id); });
  },

  approve: function() {
    if (!Perms.need('daily_closing')) return;
    var R = ClosingReport;
    if (!R._canApprove()) { Toast.show('Only a manager can approve', 'err'); return; }
    Modal.open({
      title: '✅ Approve ' + Utils.date(R._day()) + '?', barColor: 'var(--ok)',
      body: '<div class="fg"><label class="fl">Comment (optional)</label><input class="fi" id="cl-appr-note" placeholder="e.g. Checked the box with the cashier"></div>',
      footer: '<button class="btn-ghost" onclick="Modal.close()">Cancel</button>'
        + '<button class="btn-primary" style="flex:1" onclick="ClosingReport._doApprove()">Approve</button>',
    });
  },
  _doApprove: function() {
    var R = ClosingReport, rec = DB.getClosing(R._day());
    if (!rec || rec.status !== 'closed' || !R._canApprove()) { Modal.close(); return; }
    var now = new Date().toISOString(), who = R._user(), note = Utils.val('cl-appr-note');
    rec = Object.assign({}, rec, { status: 'approved', approvedBy: who, approvedAt: now, approveNote: note,
      history: (rec.history || []).concat([{ action: 'approved', by: who, at: now, reason: note }]) });
    DB.saveClosing(rec);
    Modal.close(); Toast.show('Day approved ✓', 'ok'); R.render();
  },

  reopen: function() {
    if (!Perms.need('daily_closing')) return;
    var R = ClosingReport;
    if (!R._canApprove()) { Toast.show('Only a manager can reopen a day', 'err'); return; }
    Modal.open({
      title: '✏️ Reopen ' + Utils.date(R._day()) + '?', barColor: 'var(--wa)',
      body: '<div style="font-size:13px;color:var(--t2);margin-bottom:10px">The cashier can then correct the count and close it again. The reason is kept with the day.</div>'
        + '<div class="fg"><label class="fl">Reason *</label><input class="fi" id="cl-reopen-why" placeholder="e.g. A sale was entered after closing"></div>',
      footer: '<button class="btn-ghost" onclick="Modal.close()">Cancel</button>'
        + '<button class="btn-primary" style="flex:1" onclick="ClosingReport._doReopen()">Reopen</button>',
    });
  },
  _doReopen: function() {
    var R = ClosingReport, date = R._day(), rec = DB.getClosing(date);
    var why = Utils.val('cl-reopen-why');
    if (!why) { Toast.show('Write the reason', 'err'); return; }
    if (!rec || !R._canApprove()) { Modal.close(); return; }
    var now = new Date().toISOString(), who = R._user();
    R._clearEntries(R._id(date));
    R._dropDraft(date);
    rec = Object.assign({}, rec, { status: 'open', approvedBy: '', approvedAt: '', approveNote: '',
      history: (rec.history || []).concat([{ action: 'reopened', by: who, at: now, reason: why }]) });
    DB.saveClosing(rec);
    Modal.close(); Toast.show('Day reopened', 'ok'); R.render();
  },

  /* ══════════════════════════════════════════════════════════════
     SAVED DAYS
  ══════════════════════════════════════════════════════════════ */
  _historyHtml: function(current) {
    var R = ClosingReport, list = DB.getClosings().slice(0, 31);
    if (!list.length) return '';
    return '<div class="sec"><div class="sec-title">Saved days</div><div class="card" style="overflow-x:auto">'
      + '<table style="width:100%;border-collapse:collapse"><thead><tr>'
      + ['Date', 'Sales', 'Expected', 'Counted', 'Difference', 'Status'].map(function(h, i){
          return '<th style="padding:9px 10px;font-size:10.5px;color:var(--t3);text-transform:uppercase;letter-spacing:.05em;text-align:' + (i && i < 5 ? 'right' : 'left') + '">' + h + '</th>';
        }).join('') + '</tr></thead><tbody>'
      + list.map(function(c){
          var f = c.figures || {}, td = 'padding:9px 10px;font-size:12.5px;border-top:1px solid var(--bd);font-family:var(--fm);text-align:right;white-space:nowrap';
          var st = c.status === 'approved' ? '<span style="color:var(--ok)">Approved</span>' : c.status === 'closed' ? '<span style="color:var(--in)">Closed</span>' : '<span style="color:var(--wa)">Reopened</span>';
          return '<tr style="cursor:pointer' + (c.date === current ? ';background:var(--bg3)' : '') + '" onclick="ClosingReport.go(\'' + c.date + '\')">'
            + '<td style="' + td + ';text-align:left;font-family:inherit;color:var(--t1);font-weight:600">' + Utils.date(c.date) + '</td>'
            + '<td style="' + td + '">' + R._usd(f.totalSales) + '</td><td style="' + td + '">' + R._usd(f.expected) + '</td>'
            + '<td style="' + td + '">' + R._usd(f.counted) + '</td>'
            + '<td style="' + td + ';font-weight:800;color:' + R._resColor(f.result) + '">' + (f.result === 'BALANCED' ? 'Balanced' : R._signed(f.diff)) + '</td>'
            + '<td style="' + td + ';text-align:left;font-family:inherit">' + st + '</td></tr>';
        }).join('')
      + '</tbody></table></div></div>';
  },

  /* ══════════════════════════════════════════════════════════════
     PRINT: the cashier daily report on ONE A4 sheet
     Stone-yard ledger look: granite ink, slate labels, quarry lines, one result stamp.
     Left: the invoice list as on the Excel sheet. Right: payment totals, expenses, cash count.
     Bottom: the cash check as one line of sums, the stamp, explanation and signatures.
     A busy day shrinks to fit the page (script at the end of the document).
  ══════════════════════════════════════════════════════════════ */
  print: function() {
    var R = ClosingReport, date = R._day(), rec = DB.getClosing(date);
    var inp = R._editable(rec) ? R._readInputs() : R._inputsFrom(rec);
    var f = R._withReceived((!R._editable(rec) && rec.figures) ? rec.figures : R.compute(date, inp, R._id(date)), date);
    if (!f.invoices) f.invoices = R._invoiceList(DB.getSales().filter(function(s){ return s.date === date; }), f.missing || []);
    var s = DB.getSettings(), bizName = s.bizName || 'SmartStock Pro', n = R._num, E = Utils.esc;
    var d = new Date(date + 'T12:00:00');
    var tone = f.result === 'BALANCED' ? 'ok' : f.result === 'OVER' ? 'over' : f.result ? 'short' : 'none';
    var stamp = !f.result ? 'Not counted' : f.result === 'BALANCED' ? 'Balanced' : f.result === 'NO RATE' ? 'No rate'
      : (f.result === 'SHORT' ? 'Short ' : 'Over ') + Utils.cur(Math.abs(f.diff), '$');
    var status = !rec ? 'Draft, not closed yet' : rec.status === 'approved' ? 'Closed and approved' : rec.status === 'closed' ? 'Closed, waiting for approval' : 'Reopened for correction';
    var when = function(iso) { return iso ? new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : ''; };
    var money = function(v) { return R._usd(v); };

    // 1. Invoices
    var k = 0;
    var invRows = (f.invoices || []).map(function(r){
      if (r.missing) return '<tr class="miss"><td></td><td class="no">' + E(r.no) + '</td><td colspan="4">Missing: no sale has this number</td></tr>';
      k++;
      return '<tr' + (r.paid !== 'paid' ? ' class="owe"' : '') + '><td class="n">' + k + '</td><td class="no">' + E(r.no) + '</td>'
        + '<td>' + E(R._methodLabel(r)) + '</td><td class="r amt">' + money(r.amount) + '</td>'
        + '<td>' + E(r.by || '') + '</td><td class="cust">' + E(r.customer || '') + '</td></tr>';
    }).join('') || '<tr><td colspan="6" class="empty">No invoices this day</td></tr>';

    // Payment totals
    var payRows = f.received.map(function(m){
      var note = R._receivedNote(m);
      return '<tr><td>' + E(m.name) + (note ? '<span class="sub">' + note + '</span>' : '') + '</td><td class="r">' + money(m.amount) + '</td></tr>';
    }).join('');
    var owedRow = (f.unpaid > 0 ? '<tr class="owe"><td>Not paid yet</td><td class="r">' + money(f.unpaid) + '</td></tr>' : '');

    // 2. Expenses
    var expRows = (f.expenses || []).map(function(e){
      return '<tr><td>' + E(e.label) + '<span class="sub">' + E(e.from) + '</span></td><td class="r">' + money(e.amount) + '</td></tr>';
    }).join('') || '<tr><td colspan="2" class="empty">No expenses</td></tr>';

    // 3. Cash count
    var countTable = function(cur) {
      var bills = cur === 'usd' ? R._usdBills : R._lrdBills, q = inp[cur] || {}, sym = cur === 'usd' ? '$' : 'L$';
      var coins = n(cur === 'usd' ? inp.usdCoins : inp.lrdCoins);
      var total = cur === 'usd' ? f.countUsd : f.countLrd;
      return '<table class="cnt"><thead><tr><th>' + (cur === 'usd' ? 'US$' : 'L$') + '</th><th class="r">Notes</th><th class="r">Amount</th></tr></thead><tbody>'
        + bills.map(function(b){
            var c = n(q[b]);
            return '<tr' + (c ? '' : ' class="zero"') + '><td>' + sym + b + '</td><td class="r">' + (c || '–') + '</td><td class="r">' + (c ? Utils.cur(c * b, sym) : '') + '</td></tr>';
          }).join('')
        + '<tr' + (coins ? '' : ' class="zero"') + '><td colspan="2">Coins, other</td><td class="r">' + (coins ? Utils.cur(coins, sym) : '') + '</td></tr>'
        + '<tr class="tot"><td colspan="2">Total</td><td class="r">' + Utils.cur(total, sym) + '</td></tr></tbody></table>';
    };

    // 4. Cash check as one line of sums
    var tile = function(sign, label, value, cls) {
      return '<div class="tile' + (cls ? ' ' + cls : '') + '">' + (sign ? '<span class="sign">' + sign + '</span>' : '')
        + '<span class="tl">' + label + '</span><span class="tv">' + value + '</span></div>';
    };
    var detail = (f.lines || []).map(function(l){
      return '<li><span>' + (l.amount >= 0 ? '+ ' : '− ') + E(l.label) + (l.count > 1 ? ' (' + l.count + ')' : '') + '</span><b>' + money(Math.abs(l.amount)) + '</b></li>';
    }).join('');

    var css = ''
      + '@page{size:A4 portrait;margin:8mm}'
      + '*{margin:0;padding:0;box-sizing:border-box;-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important}'
      + ':root{--ink:#23272B;--slate:#56616B;--quarry:#C5CBD1;--dust:#EDF0F2;--moss:#1F7A4A;--brick:#B23A2E;--ochre:#9A6A00}'
      + 'body{font-family:Bahnschrift,"Roboto Condensed","Arial Narrow",Arial,sans-serif;color:var(--ink);font-size:10.5px;line-height:1.35;background:#fff}'
      + '@media screen{body{background:#D9DEE2;padding:16px}.sheet{box-shadow:0 2px 14px rgba(35,39,43,.25);margin:0 auto}}'
      + '.sheet{width:194mm;background:#fff;padding:7mm 7mm 6mm;font-variant-numeric:tabular-nums}'
      // header
      + '.hd{display:flex;align-items:stretch;justify-content:space-between;gap:12px;padding-bottom:9px;border-bottom:2.5px solid var(--ink)}'
      + '.biz{font-size:25px;font-weight:700;letter-spacing:-.01em;line-height:1}'
      + '.doc{font-size:13px;color:var(--slate);margin-top:5px}'
      + '.meta{font-size:10px;color:var(--slate);margin-top:6px;line-height:1.55}.meta b{color:var(--ink);font-weight:600}'
      + '.date{display:flex;align-items:stretch;border:1.5px solid var(--ink)}'
      + '.date .dd{background:var(--ink);color:#fff;font-size:34px;font-weight:700;line-height:1;padding:6px 10px;display:flex;align-items:center}'
      + '.date .dm{padding:6px 10px;display:flex;flex-direction:column;justify-content:center;font-size:11.5px;line-height:1.3}'
      + '.date .dm b{font-size:14px}'
      // sections
      + '.cols{display:grid;grid-template-columns:1fr 64mm;gap:10px;margin-top:9px}'
      + 'h2{display:flex;align-items:center;gap:6px;font-size:12.5px;font-weight:700;margin:0 0 4px}'
      + 'h2 .num{display:inline-flex;align-items:center;justify-content:center;width:17px;height:17px;background:var(--ink);color:#fff;font-size:10.5px;border-radius:2px}'
      + 'h2 .aside{margin-left:auto;font-size:10px;font-weight:400;color:var(--slate)}'
      + '.box{margin-bottom:9px}'
      + 'table{width:100%;border-collapse:collapse}'
      + 'th{font-size:9.5px;font-weight:600;color:var(--slate);text-align:left;padding:3px 5px;border-bottom:1.5px solid var(--ink)}'
      + 'td{padding:3px 5px;border-bottom:1px solid var(--quarry);vertical-align:top}'
      + '.r{text-align:right;white-space:nowrap}'
      + '.inv tbody tr:nth-child(even) td{background:var(--dust)}'
      + '.inv .n{color:var(--slate);text-align:right;width:20px}.inv .no{font-weight:700;white-space:nowrap}.inv .amt{font-weight:600}'
      + '.inv .cust{color:var(--slate)}'
      + '.inv tr.owe td{color:var(--ochre)}'
      + '.inv tr.miss td{background:repeating-linear-gradient(135deg,#fff 0 5px,var(--dust) 5px 10px)!important;color:var(--brick)}'
      + '.inv tr.miss .no{text-decoration:line-through}'
      + 'tr.sum td{border-top:2px solid var(--ink);border-bottom:none;font-weight:700;font-size:11.5px;padding-top:4px}'
      + '.side td{font-size:10.5px}.side tr.owe td{color:var(--ochre)}'
      + '.sub{display:block;font-size:9px;color:var(--slate)}'
      + '.cnt{margin-bottom:5px}.cnt td{padding:2px 5px}.cnt tr.zero td{color:#9AA3AB}'
      + '.cnt tr.tot td{border-top:1.5px solid var(--ink);border-bottom:none;font-weight:700;color:var(--ink)}'
      + '.conv{font-size:10px;color:var(--slate);text-align:right}'
      + '.empty{color:var(--slate);font-style:italic}'
      // cash check
      + '.check{margin-top:2px;border:1.5px solid var(--ink);padding:8px 9px 9px}'
      + '.eq{display:flex;align-items:stretch;gap:0}'
      + '.tile{flex:1;display:flex;flex-direction:column;justify-content:space-between;padding:3px 7px;border-right:1px solid var(--quarry);position:relative}'
      + '.tile:last-child{border-right:none}'
      + '.tile .sign{position:absolute;left:-9px;top:50%;transform:translateY(-50%);width:17px;height:17px;border-radius:50%;background:var(--ink);color:#fff;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:13px;line-height:1}'
      + '.tile{padding-left:12px}'
      + '.tl{font-size:9.5px;color:var(--slate)}.tv{font-size:15px;font-weight:700;margin-top:3px}'
      + '.tile.key{background:var(--dust)}.tile.key .tv{font-size:17px}'
      + '.detail{list-style:none;columns:2;column-gap:18px;margin-top:7px;padding-top:6px;border-top:1px dashed var(--quarry);font-size:9.5px;color:var(--slate)}'
      + '.detail li{display:flex;justify-content:space-between;gap:8px;break-inside:avoid;padding:1px 0}.detail b{color:var(--ink);font-weight:600}'
      + '.verdict{display:grid;grid-template-columns:1fr 1fr 58mm;gap:0;margin-top:8px;align-items:center}'
      + '.verdict .tile{border-right:1px solid var(--quarry)}'
      + '.stamp{justify-self:center;transform:rotate(-5deg);border:3px double currentColor;padding:5px 14px 4px;text-align:center;font-size:22px;font-weight:700;text-transform:uppercase;letter-spacing:.04em;line-height:1.05}'
      + '.stamp small{display:block;font-size:9px;letter-spacing:0;text-transform:none;font-weight:400;margin-top:2px}'
      + '.ok{color:var(--moss)}.over{color:var(--ochre)}.short{color:var(--brick)}.none{color:var(--slate)}'
      + '.diff.ok .tv{color:var(--moss)}.diff.over .tv{color:var(--ochre)}.diff.short .tv{color:var(--brick)}'
      // explanation + signatures
      + '.foot{display:grid;grid-template-columns:1.25fr 1fr 1fr;gap:10px;margin-top:10px}'
      + '.lbl{font-size:9.5px;color:var(--slate);margin-bottom:3px}'
      + '.expl{border:1px solid var(--quarry);min-height:44px;padding:5px 7px;font-size:10.5px;white-space:pre-wrap}'
      + '.sig{border-bottom:1px solid var(--ink);height:30px}'
      + '.who{font-size:10.5px;font-weight:600;margin-top:3px}.who span{display:block;font-weight:400;font-size:9.5px;color:var(--slate)}'
      + '.end{display:flex;justify-content:space-between;margin-top:9px;padding-top:5px;border-top:1px solid var(--quarry);font-size:8.5px;color:#8A949C}';

    var html = '<!DOCTYPE html><html><head><meta charset="UTF-8"><title>Cashier daily report ' + date + ' ' + E(bizName) + '</title><style>' + css + '</style></head><body><div class="sheet" id="sheet">'

      + '<header class="hd"><div>'
      + '<div class="biz">' + E(bizName) + '</div>'
      + '<div class="doc">Cashier daily report</div>'
      + '<div class="meta">Cashier <b>' + E((rec && rec.cashier) || R._user() || '—') + '</b>&ensp; Rate <b>L$' + f.rate + ' = US$1</b>&ensp; ' + E(status) + '</div>'
      + '</div><div class="date"><div class="dd">' + String(d.getDate()).padStart(2, '0') + '</div>'
      + '<div class="dm"><b>' + d.toLocaleDateString('en-US', { weekday: 'long' }) + '</b>' + d.toLocaleDateString('en-US', { month: 'long', year: 'numeric' }) + '</div></div></header>'

      + '<div class="cols"><div>'
      + '<div class="box"><h2><span class="num">1</span>Sales invoices<span class="aside">' + f.salesCount + ' invoice' + (f.salesCount === 1 ? '' : 's')
      + ((f.missing || []).length ? ', ' + f.missing.length + ' number' + (f.missing.length > 1 ? 's' : '') + ' missing' : '') + '</span></h2>'
      + '<table class="inv"><thead><tr><th class="r">No.</th><th>Invoice</th><th>Paid by</th><th class="r">US$</th><th>Sold by</th><th>Customer</th></tr></thead><tbody>'
      + invRows
      + '<tr class="sum"><td></td><td colspan="2">Total sales</td><td class="r">' + money(f.totalSales) + '</td><td colspan="2"></td></tr>'
      + '</tbody></table></div>'
      + '</div><div class="side">'
      + '<div class="box"><h2>Money received</h2><table><tbody>' + payRows
      + '<tr class="sum"><td>Total received</td><td class="r">' + money(f.receivedTotal) + '</td></tr>' + owedRow + '</tbody></table></div>'
      + '<div class="box"><h2><span class="num">2</span>Expenses</h2><table><tbody>' + expRows
      + '<tr class="sum"><td>Total</td><td class="r">' + money(f.expensesTotal) + '</td></tr></tbody></table></div>'
      + '<div class="box"><h2><span class="num">3</span>Cash count</h2>' + countTable('usd') + countTable('lrd')
      + (f.countLrd ? '<div class="conv">L$' + Utils.cur(f.countLrd, '').replace(/\.00$/, '') + ' ÷ ' + f.rate + ' = ' + money(f.lrdInUsd) + '</div>' : '')
      + '</div></div></div>'

      + '<section class="check"><h2><span class="num">4</span>Cash check</h2>'
      + '<div class="eq">'
      + tile('', 'Opening float' + (f.floatLrd ? ' (incl. L$' + f.floatLrd + ')' : ''), money(f.floatTotal))
      + tile('+', 'Cash received', money(f.cashIn))
      + tile('−', 'Cash paid out', money(f.cashOut))
      + tile('−', 'Handed to manager', money(f.handed))
      + tile('=', 'Should be in the box', money(f.expected), 'key')
      + '</div>'
      + (detail ? '<ul class="detail">' + detail + '</ul>' : '')
      + '<div class="verdict">'
      + tile('', 'Counted (US$ + L$ at ' + f.rate + ')', f.hasCount ? money(f.counted) : '—', 'key')
      + tile('', 'Difference', f.hasCount ? R._signed(f.diff) : '—', 'diff ' + tone)
      + '<div class="stamp ' + tone + '">' + E(stamp) + '<small>' + E(Utils.date(date)) + '</small></div>'
      + '</div></section>'

      + '<div class="foot">'
      + '<div><div class="lbl">Explanation' + (f.result === 'SHORT' || f.result === 'OVER' ? ' (box is ' + f.result.toLowerCase() + ')' : '') + '</div><div class="expl">' + E(inp.explanation || '') + '</div></div>'
      + '<div><div class="lbl">Cashier</div><div class="sig"></div><div class="who">' + E((rec && rec.closedBy) || '') + '<span>' + (rec && rec.closedAt ? 'Closed ' + when(rec.closedAt) : 'Name, signature, time') + '</span></div></div>'
      + '<div><div class="lbl">Manager or assistant manager</div><div class="sig"></div><div class="who">' + E((rec && rec.approvedBy) || '') + '<span>' + (rec && rec.approvedAt ? 'Approved ' + when(rec.approvedAt) : 'Name, signature, time') + '</span></div></div>'
      + '</div>'
      + '<div class="end"><span>SmartStock Pro</span><span>Printed ' + when(new Date().toISOString()) + '</span></div>'
      + '</div>'
      // Fit everything on one A4 page: shrink the sheet when a busy day makes it taller than the page
      + '<script>(function(){var s=document.getElementById("sheet");var mm=96/25.4;var availH=281*mm,availW=194*mm;'
      + 'function fit(){s.style.zoom="";var r=s.getBoundingClientRect();var z=Math.min(1,(availH-8)/r.height,availW/r.width);'
      + 'for(var i=0;i<8&&z<1;i++){s.style.zoom=z.toFixed(3);var h=s.getBoundingClientRect().height;if(h<=availH-4||z<=.45)break;z=Math.max(.45,z*(availH-6)/h);}}'
      + 'fit();if(document.fonts&&document.fonts.ready)document.fonts.ready.then(fit);window.addEventListener("beforeprint",fit);})();<\/script>'
      + '</body></html>';

    if (typeof Sales !== 'undefined' && Sales._printHtml) {
      Sales._printHtml(html, 'closing-print-frame');
    } else {
      var fr = document.createElement('iframe');
      fr.style.cssText = 'position:fixed;top:-9999px;left:-9999px;width:1px;height:1px;border:none';
      document.body.appendChild(fr);
      fr.contentDocument.open(); fr.contentDocument.write(html); fr.contentDocument.close();
      setTimeout(function(){ try { fr.contentWindow.print(); } catch(e) {} }, 600);
    }
  },

  /* ══════════════════════════════════════════════════════════════
     SALES BY STAFF + SCANNED PAPER RECEIPTS
     Who made the day's sales, what they collected, and which sales came
     from scanned receipts — with any whose paper total doesn't match.
  ══════════════════════════════════════════════════════════════ */
  // Cash put in the drawer when the sale was made (later debt payments are not part of it)
  _cashAtSale: function(s) {
    var n = ClosingReport._num, drawer = DB.drawerAccount(), got = 0, cash = 0;
    DB.getPaymentsForSale(s.id).forEach(function(p){
      got += n(p.amount);
      if (p.note === 'Initial payment' && DB._saleAcc(p, p.method) === drawer) cash += n(p.amount);
    });
    var gap = n(s.amountPaid) - got;   // paid at the sale with no payment record
    if (gap > 0.005 && DB._saleAcc(s, s.payment) === drawer) cash += gap;
    return cash;
  },
  _staff: function(sales) {
    var by = {};
    sales.forEach(function(s) {
      var k = DB.soldBy(s) || 'Not set';
      var r = by[k] || (by[k] = { name: k, count: 0, scanned: 0, total: 0, collected: 0, cash: 0, credit: 0 });
      var paid = parseFloat(s.amountPaid); if (!isFinite(paid)) paid = s.status === 'Paid' ? (parseFloat(s.total) || 0) : 0;
      r.count++; if (s.scan) r.scanned++;
      r.total += parseFloat(s.total) || 0;
      r.collected += paid;
      r.cash += ClosingReport._cashAtSale(s);
      r.credit += parseFloat(s.balance) || 0;
    });
    var rows = Object.keys(by).map(function(k) { return by[k]; }).sort(function(a, b) { return b.total - a.total; });
    var scanned = sales.filter(function(s) { return s.scan; });
    var mismatch = scanned.filter(function(s) {
      var wt = parseFloat(s.scan.writtenTotal);
      return isFinite(wt) && wt > 0 && Math.abs(wt - (parseFloat(s.total) || 0)) > 0.05;
    });
    var noPhoto = scanned.filter(function(s) { return !s.scan.photo; });
    return { rows: rows, scanned: scanned.length, manual: sales.length - scanned.length, mismatch: mismatch, noPhoto: noPhoto.length };
  },

  _staffScreen: function(sales, cur) {
    if (!sales.length) return '';
    var d = ClosingReport._staff(sales);
    var th = 'style="text-align:right;padding:6px 4px;font-size:10px;color:var(--t3);text-transform:uppercase;letter-spacing:.06em;font-weight:800"';
    var td = 'style="text-align:right;padding:7px 4px;font-family:var(--fm);font-size:12.5px"';
    var html = '<div class="sec"><div class="sec-title">Sales by staff</div><div class="card card-body" style="overflow-x:auto">'
      + '<table style="width:100%;border-collapse:collapse"><thead><tr style="border-bottom:1px solid var(--bd2)">'
      + '<th style="text-align:left;padding:6px 4px;font-size:10px;color:var(--t3);text-transform:uppercase;letter-spacing:.06em;font-weight:800">Staff</th>'
      + '<th '+th+'>Sales</th><th '+th+'>Total</th><th '+th+'>Cash in</th><th '+th+'>Credit</th></tr></thead><tbody>'
      + d.rows.map(function(r) {
          return '<tr style="border-bottom:1px solid var(--bd)"><td style="padding:7px 4px;font-weight:700;color:var(--t1);font-size:13px">' + Utils.esc(r.name)
            + (r.scanned ? '<div style="font-size:10.5px;color:var(--t3);font-weight:500">📷 ' + r.scanned + ' scanned</div>' : '') + '</td>'
            + '<td ' + td + '>' + r.count + '</td><td ' + td + '><b style="color:var(--g)">' + Utils.cur(r.total, cur) + '</b></td>'
            + '<td ' + td + '>' + Utils.cur(r.cash, cur) + '</td><td ' + td + '>' + (r.credit > 0 ? '<span style="color:var(--wa)">' + Utils.cur(r.credit, cur) + '</span>' : '—') + '</td></tr>';
        }).join('')
      + '</tbody></table>'
      + '<div style="font-size:11px;color:var(--t3);margin-top:8px">"Staff" is who entered the sale. "Cash in" is cash collected at the sale.</div>'
      + '</div></div>';

    if (d.scanned) {
      html += '<div class="sec"><div class="sec-title">Scanned paper receipts</div><div class="card card-body">'
        + ClosingReport._row('Scanned from paper', d.scanned + ' sale' + (d.scanned === 1 ? '' : 's'))
        + ClosingReport._row('Entered by hand', d.manual + ' sale' + (d.manual === 1 ? '' : 's'))
        + (d.noPhoto ? ClosingReport._row('Saved without photo', String(d.noPhoto), 'var(--wa)') : '')
        + (d.mismatch.length
          ? '<div style="margin-top:10px;padding:10px 12px;background:var(--erb);border:1px solid var(--erbd);border-radius:var(--r8)">'
            + '<div style="font-size:12px;font-weight:800;color:var(--er);margin-bottom:6px">⚠️ Saved total differs from the paper receipt</div>'
            + d.mismatch.map(function(s) {
                return '<div style="display:flex;justify-content:space-between;gap:8px;font-size:12px;padding:3px 0;cursor:pointer" onclick="Sales.viewInvoice(\'' + Utils.esc(s.id) + '\')">'
                  + '<span>' + Utils.esc(Sales.no(s)) + ' · ' + Utils.esc(DB.soldBy(s) || s.createdByName || 'Unknown') + '</span>'
                  + '<span style="font-family:var(--fm)">paper ' + Utils.cur(parseFloat(s.scan.writtenTotal), cur) + ' → saved ' + Utils.cur(parseFloat(s.total) || 0, cur) + '</span></div>';
              }).join('')
            + '</div>'
          : '<div style="margin-top:8px;font-size:12px;color:var(--ok);font-weight:600">✓ Every scanned sale matches the total written on its receipt</div>')
        + '</div></div>';
    }
    return html;
  },

  _row: function(label, value, color, bold, fontSize) {
    return '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;padding:9px 0;border-bottom:1px solid var(--bd)">'
      + '<span style="font-size:13px;color:var(--t2)">'+label+'</span>'
      + '<span style="font-size:'+(fontSize||(bold?'15px':'13px'))+';font-weight:'+(bold?'800':'600')+';color:'+(color||'var(--t1)')+';font-family:var(--fm);white-space:nowrap">'+value+'</span>'
      + '</div>';
  },
};

// Paint the count totals after the page is drawn (render builds the inputs, this fills the amounts)
(function() {
  var _render = ClosingReport.render;
  ClosingReport.render = function() {
    _render.apply(this, arguments);
    if (ClosingReport._cur && ClosingReport._f && Utils.get('cl-usd-total')) ClosingReport._paintCount(ClosingReport._cur, ClosingReport._f);
  };
})();
