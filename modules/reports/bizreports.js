/* === bizreports.js ===
   Business reports (Reports → Business reports): the figures that tie stock, cash and suppliers
   together.
     • Stock      — what is in each location, value at cost, low stock per location
     • Cash flow  — per cash account: opening, money in / out by kind, closing (needs Cash Accounts)
     • Payables   — what is owed to suppliers and how overdue it is
     • Profit     — sales, cost of goods sold (includes applied landed costs), expenses by category
   Every tab can be exported as CSV. */
var BizReports = {
  tab: 'stock',
  from: '',
  to: '',
  _csv: null,        // [header, ...rows] of the tab on screen

  _cur: function() { return DB.getSettings().currency || '$'; },
  // Money tabs (cash flow, payables) need View Financial Data; the profit tab and stock
  // values at cost need See Cost Prices & Profit. Both follow the owner's Access screen.
  _can: function(k) { return typeof Perms === 'undefined' || !Auth.currentUser || Perms.can(k); },
  _canSeeMoney: function() { return BizReports._can('view_financial'); },
  _canSeeCost: function() { return BizReports._can('view_cost_profit'); },
  _range: function() {
    var t = Utils.today();
    if (!BizReports.to) BizReports.to = t;
    if (!BizReports.from) BizReports.from = t.slice(0, 7) + '-01';
    return [BizReports.from, BizReports.to];
  },
  setPeriod: function(p) {
    var t = Utils.today(), d = new Date(t + 'T12:00:00');
    if (p === 'month') { BizReports.from = t.slice(0, 7) + '-01'; BizReports.to = t; }
    else if (p === 'last') {
      d.setDate(1); d.setMonth(d.getMonth() - 1);
      var y = d.getFullYear(), m = d.getMonth() + 1, last = new Date(y, m, 0).getDate();
      BizReports.from = y + '-' + String(m).padStart(2, '0') + '-01';
      BizReports.to = y + '-' + String(m).padStart(2, '0') + '-' + String(last).padStart(2, '0');
    }
    else if (p === 'year') { BizReports.from = t.slice(0, 4) + '-01-01'; BizReports.to = t; }
    BizReports.render();
  },
  setTab: function(t) { BizReports.tab = t; BizReports.render(); },

  // ── Page ────────────────────────────────────────────────────────────────
  render: function() {
    var pg = Utils.get('pg-reports'); if (!pg) return;
    var r = BizReports._range();
    var tabs = [['stock', '📦 Stock'], ['cash', '💵 Cash flow'], ['payables', '🧾 Payables'], ['profit', '📈 Profit']]
      .filter(function(t){ return t[0] === 'stock' || (t[0] === 'profit' ? BizReports._canSeeCost() : BizReports._canSeeMoney()); });
    if (!tabs.some(function(t){ return t[0] === BizReports.tab; })) BizReports.tab = 'stock';
    var dated = BizReports.tab === 'cash' || BizReports.tab === 'profit';
    pg.innerHTML = '<div class="page-header">'
      + '<div><div class="page-title">Business Reports</div><div class="page-sub">Stock, cash, suppliers and profit</div></div>'
      + '<div class="page-actions"><button class="btn-ghost btn-sm" onclick="BizReports.exportCSV()">⬇ CSV</button>'
      + '<button class="btn-ghost btn-sm" onclick="Reports.switchToFinancial()">← Back</button></div></div>'
      + '<div class="chips" style="padding:0 14px">' + tabs.map(function(t){
          return '<div class="chip' + (BizReports.tab === t[0] ? ' active' : '') + '" onclick="BizReports.setTab(\'' + t[0] + '\')">' + t[1] + '</div>';
        }).join('') + '</div>'
      + (dated ? '<div class="sec"><div class="form-row" style="margin:0;align-items:flex-end">'
        + '<div class="fg" style="margin:0"><label class="fl">From</label><input class="fi" type="date" id="br-from" value="' + r[0] + '" onchange="BizReports.from=this.value;BizReports.render()"></div>'
        + '<div class="fg" style="margin:0"><label class="fl">To</label><input class="fi" type="date" id="br-to" value="' + r[1] + '" onchange="BizReports.to=this.value;BizReports.render()"></div></div>'
        + '<div class="chips" style="padding:6px 0 0">'
        + '<div class="chip" onclick="BizReports.setPeriod(\'month\')">This month</div>'
        + '<div class="chip" onclick="BizReports.setPeriod(\'last\')">Last month</div>'
        + '<div class="chip" onclick="BizReports.setPeriod(\'year\')">This year</div></div></div>' : '')
      + '<div id="br-body"></div><div style="height:40px"></div>';
    var body = Utils.get('br-body');
    if (BizReports.tab !== 'stock' && !(BizReports.tab === 'profit' ? BizReports._canSeeCost() : BizReports._canSeeMoney())) {
      body.innerHTML = '<div class="sec"><div class="empty"><div class="empty-icon">🔒</div><div class="empty-title">You don\'t have permission to see this report. Ask the business owner.</div></div></div>';
      BizReports._csv = null; return;
    }
    if (BizReports.tab === 'stock') BizReports._stock(body);
    else if (BizReports.tab === 'cash') BizReports._cash(body);
    else if (BizReports.tab === 'payables') BizReports._payables(body);
    else BizReports._profit(body);
  },

  // ── Small building blocks ───────────────────────────────────────────────
  _kpi: function(icon, label, value, sub, color) {
    return '<div class="kpi" style="--kc:' + (color || 'var(--g)') + ';--kibg:var(--gb)"><div class="kpi-icon">' + icon + '</div>'
      + '<div class="kpi-label">' + label + '</div><div class="kpi-value" style="font-size:20px">' + value + '</div>'
      + (sub ? '<div class="kpi-sub">' + sub + '</div>' : '') + '</div>';
  },
  // cols: [{h, right}], rows: arrays of cell html, foot: array of cell html (optional)
  _table: function(cols, rows, foot) {
    var th = 'padding:9px 10px;font-size:11px;color:var(--t3);text-transform:uppercase;letter-spacing:.04em;white-space:nowrap';
    var td = 'padding:9px 10px;font-size:13px;border-top:1px solid var(--bd)';
    var al = function(c){ return c.right ? 'text-align:right;font-family:var(--fm);white-space:nowrap' : 'text-align:left'; };
    if (!rows.length) return '<div class="card"><div class="empty" style="padding:20px"><div class="empty-title">Nothing to show</div></div></div>';
    return '<div class="card" style="overflow-x:auto"><table style="width:100%;border-collapse:collapse"><thead><tr>'
      + cols.map(function(c){ return '<th style="' + th + ';' + al(c) + '">' + c.h + '</th>'; }).join('') + '</tr></thead><tbody>'
      + rows.map(function(r){ return '<tr>' + r.map(function(v, i){ return '<td style="' + td + ';' + al(cols[i]) + '">' + v + '</td>'; }).join('') + '</tr>'; }).join('')
      + (foot ? '<tr>' + foot.map(function(v, i){ return '<td style="' + td + ';' + al(cols[i]) + ';font-weight:800;border-top:2px solid var(--bd)">' + v + '</td>'; }).join('') + '</tr>' : '')
      + '</tbody></table></div>';
  },
  _r2: function(n) { return Math.round((n || 0) * 100) / 100; },

  // ── 1. Stock by location ────────────────────────────────────────────────
  _stock: function(el) {
    var cur = BizReports._cur(), money = BizReports._canSeeCost();
    var locs = DB.getLocations();
    var prods = DB.getProducts().filter(function(p){ return p.status !== 'inactive'; });
    var tot = {}; locs.forEach(function(l){ tot[l.id] = { units: 0, value: 0, low: 0 }; });
    var all = { units: 0, value: 0 }, lowList = [];
    prods.forEach(function(p){
      var m = DB.locQty(p), cost = parseFloat(p.cost) || 0, min = parseFloat(p.minStock || p.reorderLevel) || 0;
      locs.forEach(function(l){
        var n = m[l.id] || 0;
        if (n > 0) { tot[l.id].units += n; tot[l.id].value += n * cost; }
      });
      var q = parseFloat(p.qty) || 0;
      all.units += Math.max(0, q); all.value += Math.max(0, q) * cost;
      if (min && q <= min) lowList.push(p);
    });
    var kpis = '<div class="sec"><div class="kpi-grid">'
      + locs.map(function(l, i){
          return BizReports._kpi(i === 0 ? '🏪' : '🏭', Utils.esc(l.name), Utils.num(tot[l.id].units) + ' units',
            money ? Utils.cur(tot[l.id].value, cur) + ' at cost' : '', i === 0 ? 'var(--g)' : 'var(--in)');
        }).join('')
      + BizReports._kpi('Σ', 'All locations', money ? Utils.cur(all.value, cur) : Utils.num(all.units) + ' units', Utils.num(all.units) + ' units · ' + prods.length + ' products', 'var(--in)')
      + '</div></div>';
    var cols = [{ h: 'Product' }].concat(locs.map(function(l){ return { h: Utils.esc(l.name), right: true }; }))
      .concat([{ h: 'Total', right: true }]).concat(money ? [{ h: 'Unit cost', right: true }, { h: 'Value', right: true }] : []);
    var sorted = prods.slice().sort(function(a, b){ return (a.name || '').localeCompare(b.name || ''); });
    var rows = sorted.map(function(p){
      var m = DB.locQty(p), q = parseFloat(p.qty) || 0, cost = parseFloat(p.cost) || 0;
      return ['<b>' + Utils.esc(p.name) + '</b>'].concat(locs.map(function(l){ var n = m[l.id] || 0; return '<span style="color:' + (n < 0 ? 'var(--er)' : n === 0 ? 'var(--t3)' : 'inherit') + '">' + Utils.num(n) + '</span>'; }))
        .concat(['<b>' + Utils.num(q) + '</b>']).concat(money ? [Utils.cur(cost, cur), Utils.cur(Math.max(0, q) * cost, cur)] : []);
    });
    var foot = ['Total'].concat(locs.map(function(l){ return Utils.num(tot[l.id].units); })).concat([Utils.num(all.units)]).concat(money ? ['', Utils.cur(all.value, cur)] : []);
    el.innerHTML = kpis
      + (lowList.length ? '<div class="sec"><div class="sec-title">⚠️ Low stock (' + lowList.length + ')</div><div class="card card-body" style="font-size:13px;line-height:1.8">'
        + lowList.map(function(p){ return '<b>' + Utils.esc(p.name) + '</b> — ' + Utils.num(parseFloat(p.qty) || 0) + ' left (' + Locations.breakdown(p) + ')'; }).join('<br>') + '</div></div>' : '')
      + '<div class="sec"><div class="sec-title">📦 Stock by location</div>' + BizReports._table(cols, rows, foot) + '</div>';
    BizReports._csv = [['Product'].concat(locs.map(function(l){ return l.name; })).concat(['Total']).concat(money ? ['Unit cost', 'Value'] : [])]
      .concat(sorted.map(function(p){
        var m = DB.locQty(p), q = parseFloat(p.qty) || 0, cost = parseFloat(p.cost) || 0;
        return [p.name].concat(locs.map(function(l){ return m[l.id] || 0; })).concat([q]).concat(money ? [cost, BizReports._r2(Math.max(0, q) * cost)] : []);
      }));
  },

  // ── 2. Cash flow per account ────────────────────────────────────────────
  _cash: function(el) {
    var cur = BizReports._cur(), r = BizReports._range();
    if (!DB.cashReady()) {
      el.innerHTML = '<div class="sec"><div class="empty"><div class="empty-icon">💵</div><div class="empty-title">Cash Accounts is not started yet</div>'
        + '<div class="empty-sub">Enter what is in the drawer, Mobile Money and the bank, and this report shows money in and out of each.</div>'
        + '<div class="empty-action"><button class="btn-primary btn-sm" onclick="Router.go(\'cash\')">Start Cash Accounts</button></div></div></div>';
      BizReports._csv = null; return;
    }
    var accs = DB.getCashAccounts(), ledger = DB.cashLedger();
    var KINDS = [['sale', 'Sales'], ['collection', 'Customer payments'], ['expense', 'Expenses'], ['salary', 'Salaries'], ['supplier', 'Supplier payments'],
      ['paid_out', 'Shipment costs paid'], ['owner', 'Owner in / out'], ['transfer', 'Transfers'], ['adjustment', 'Count adjustments']];
    var per = {}; accs.forEach(function(a){ per[a.id] = { open: 0, kinds: {}, close: 0 }; });
    ledger.forEach(function(l){
      var p = per[l.account]; if (!p) return;
      if (l.date < r[0] || (l.kind === 'opening' && l.date <= r[1])) p.open += l.amount;   // opening balances belong to the opening line
      else if (l.date <= r[1]) p.kinds[l.kind] = (p.kinds[l.kind] || 0) + l.amount;
      if (l.date <= r[1]) p.close += l.amount;
    });
    var tIn = 0, tOut = 0, tOpen = 0, tClose = 0;
    accs.forEach(function(a){
      var p = per[a.id]; tOpen += p.open; tClose += p.close;
      Object.keys(p.kinds).forEach(function(k){ if (k === 'transfer') return; var v = p.kinds[k]; if (v > 0) tIn += v; else tOut -= v; });
    });
    var kpis = '<div class="sec"><div class="kpi-grid">'
      + BizReports._kpi('↘', 'Money in', Utils.cur(tIn, cur), 'not counting transfers', 'var(--ok)')
      + BizReports._kpi('↗', 'Money out', Utils.cur(tOut, cur), '', 'var(--er)')
      + BizReports._kpi('=', 'Net change', Utils.cur(tIn - tOut, cur), Utils.cur(tOpen, cur) + ' → ' + Utils.cur(tClose, cur), (tIn - tOut) >= 0 ? 'var(--ok)' : 'var(--er)')
      + '</div></div>';
    var used = KINDS.filter(function(k){ return accs.some(function(a){ return per[a.id].kinds[k[0]]; }); });
    var cols = [{ h: '' }].concat(accs.map(function(a){ return { h: Utils.esc(a.name), right: true }; })).concat([{ h: 'Total', right: true }]);
    var money = function(v){ return v ? '<span style="color:' + (v < 0 ? 'var(--er)' : 'var(--ok)') + '">' + (v < 0 ? '−' : '+') + Utils.cur(Math.abs(v), cur) + '</span>' : '<span style="color:var(--t3)">—</span>'; };
    var rows = [['<b>Opening ' + Utils.date(r[0]) + '</b>'].concat(accs.map(function(a){ return Utils.cur(per[a.id].open, cur); })).concat([Utils.cur(tOpen, cur)])]
      .concat(used.map(function(k){
        var sum = 0;
        return [k[1]].concat(accs.map(function(a){ var v = per[a.id].kinds[k[0]] || 0; sum += v; return money(v); })).concat([money(sum)]);
      }));
    var foot = ['Closing ' + Utils.date(r[1])].concat(accs.map(function(a){ return Utils.cur(per[a.id].close, cur); })).concat([Utils.cur(tClose, cur)]);
    el.innerHTML = kpis + '<div class="sec"><div class="sec-title">💵 Cash flow by account</div>' + BizReports._table(cols, rows, foot)
      + (r[0] < DB.cashStart() ? '<div style="font-size:11px;color:var(--t3);margin-top:6px">Cash tracking started ' + Utils.date(DB.cashStart()) + '; earlier money is not included.</div>' : '') + '</div>';
    BizReports._csv = [['', ].concat(accs.map(function(a){ return a.name; })).concat(['Total'])]
      .concat([['Opening ' + r[0]].concat(accs.map(function(a){ return BizReports._r2(per[a.id].open); })).concat([BizReports._r2(tOpen)])])
      .concat(used.map(function(k){ var s = 0; return [k[1]].concat(accs.map(function(a){ var v = per[a.id].kinds[k[0]] || 0; s += v; return BizReports._r2(v); })).concat([BizReports._r2(s)]); }))
      .concat([['Closing ' + r[1]].concat(accs.map(function(a){ return BizReports._r2(per[a.id].close); })).concat([BizReports._r2(tClose)])]);
  },

  // ── 3. Supplier payables and how overdue ────────────────────────────────
  _payables: function(el) {
    var cur = BizReports._cur(), today = Utils.today();
    var BUCKETS = [['notdue', 'Not due yet'], ['d30', '1–30 days late'], ['d60', '31–60 days late'], ['d60p', 'Over 60 days late']];
    var days = function(a, b){ return Math.round((new Date(a + 'T12:00:00') - new Date(b + 'T12:00:00')) / 86400000); };
    var bySupp = {}, order = [], tot = { all: 0, notdue: 0, d30: 0, d60: 0, d60p: 0 }, soon = [];
    DB.getSupplierBills().forEach(function(b){
      var bal = parseFloat(b.balance) || 0; if (bal <= 0.004) return;
      var due = b.dueDate || b.date || today, late = days(today, due);
      var k = late <= 0 ? 'notdue' : late <= 30 ? 'd30' : late <= 60 ? 'd60' : 'd60p';
      var key = b.supplierId || b.supplier;
      if (!bySupp[key]) { bySupp[key] = { name: b.supplier || '—', all: 0, notdue: 0, d30: 0, d60: 0, d60p: 0, bills: 0 }; order.push(key); }
      var s = bySupp[key]; s[k] += bal; s.all += bal; s.bills++;
      tot[k] += bal; tot.all += bal;
      if (late <= 0 && late >= -7) soon.push({ b: b, bal: bal, due: due });
    });
    order.sort(function(a, b){ return bySupp[b].all - bySupp[a].all; });
    var overdue = tot.d30 + tot.d60 + tot.d60p;
    var kpis = '<div class="sec"><div class="kpi-grid">'
      + BizReports._kpi('🧾', 'We owe suppliers', Utils.cur(tot.all, cur), order.length + ' suppliers', 'var(--in)')
      + BizReports._kpi('⏰', 'Overdue', Utils.cur(overdue, cur), tot.d60p ? Utils.cur(tot.d60p, cur) + ' over 60 days' : '', overdue ? 'var(--er)' : 'var(--ok)')
      + BizReports._kpi('📅', 'Due in 7 days', Utils.cur(soon.reduce(function(a, x){ return a + x.bal; }, 0), cur), soon.length + ' bills', 'var(--wa)')
      + '</div></div>';
    var c = function(v){ return v ? Utils.cur(v, cur) : '<span style="color:var(--t3)">—</span>'; };
    var cols = [{ h: 'Supplier' }].concat(BUCKETS.map(function(b){ return { h: b[1], right: true }; })).concat([{ h: 'Total', right: true }]);
    var rows = order.map(function(k){ var s = bySupp[k]; return ['<b>' + Utils.esc(s.name) + '</b> <span style="font-size:11px;color:var(--t3)">' + s.bills + ' bills</span>'].concat(BUCKETS.map(function(b){ return c(s[b[0]]); })).concat(['<b>' + Utils.cur(s.all, cur) + '</b>']); });
    var foot = ['Total'].concat(BUCKETS.map(function(b){ return c(tot[b[0]]); })).concat([Utils.cur(tot.all, cur)]);
    soon.sort(function(a, b){ return a.due < b.due ? -1 : 1; });
    el.innerHTML = kpis
      + '<div class="sec"><div class="sec-title">🧾 What we owe, by how late</div>' + BizReports._table(cols, rows, foot) + '</div>'
      + (soon.length ? '<div class="sec"><div class="sec-title">📅 Due in the next 7 days</div><div class="card">' + soon.map(function(x){
          return '<div class="list-item" onclick="Router.go(\'supply\');Supply.tab=\'invoices\';Supply.render();Supply.viewBill(\'' + x.b.id + '\')">'
            + '<div class="list-info"><div class="list-name">' + Utils.esc(x.b.supplier || '') + '</div><div class="list-meta">' + x.b.id + (x.b.ref ? ' · ' + Utils.esc(x.b.ref) : '') + ' · due ' + Utils.date(x.due) + '</div></div>'
            + '<div class="list-right"><div class="list-val">' + Utils.cur(x.bal, cur) + '</div></div></div>';
        }).join('') + '</div></div>' : '');
    BizReports._csv = [['Supplier'].concat(BUCKETS.map(function(b){ return b[1]; })).concat(['Total'])]
      .concat(order.map(function(k){ var s = bySupp[k]; return [s.name].concat(BUCKETS.map(function(b){ return BizReports._r2(s[b[0]]); })).concat([BizReports._r2(s.all)]); }));
  },

  // ── 4. Profit ───────────────────────────────────────────────────────────
  _profit: function(el) {
    var cur = BizReports._cur(), r = BizReports._range();
    var sales = DB.getSales().filter(function(s){ return s.date >= r[0] && s.date <= r[1] && s.status !== 'Void' && s.status !== 'Cancelled'; });
    var rev = 0, cogs = 0, byProd = {};
    sales.forEach(function(s){
      rev += parseFloat(s.total) || 0;
      (s.items || []).forEach(function(i){
        var q = parseFloat(i.qty) || 0, c = (parseFloat(i.cost) || 0) * q, v = (parseFloat(i.price) || 0) * q;
        cogs += c;
        var k = i.id || i.name;
        if (!byProd[k]) byProd[k] = { name: i.name, qty: 0, rev: 0, cost: 0 };
        byProd[k].qty += q; byProd[k].rev += v; byProd[k].cost += c;
      });
    });
    var exps = DB.getExpenses().filter(function(e){ return e.date >= r[0] && e.date <= r[1]; });
    var byCat = {}, expTot = 0;
    exps.forEach(function(e){ var a = parseFloat(e.amount) || 0; byCat[e.category || 'Other'] = (byCat[e.category || 'Other'] || 0) + a; expTot += a; });
    var pay = DB.getPayroll().filter(function(p){ var d = p.date || String(p.paidAt || '').slice(0, 10); return d >= r[0] && d <= r[1]; })
      .reduce(function(a, p){ return a + (parseFloat(p.netPay || p.amount) || 0); }, 0);
    if (pay) { byCat['Salaries (payroll)'] = (byCat['Salaries (payroll)'] || 0) + pay; expTot += pay; }
    var gross = rev - cogs, net = gross - expTot;
    var shipments = DB.getShipments().filter(function(s){ var d = String(s.appliedAt || '').slice(0, 10); return s.status === 'applied' && d >= r[0] && d <= r[1]; });
    var landed = shipments.reduce(function(a, s){ return a + DB.shipmentCostTotal(s); }, 0);
    var kpis = '<div class="sec"><div class="kpi-grid">'
      + BizReports._kpi('💰', 'Sales', Utils.cur(rev, cur), sales.length + ' invoices', 'var(--g)')
      + BizReports._kpi('📦', 'Gross profit', Utils.cur(gross, cur), rev ? (gross / rev * 100).toFixed(1) + '% of sales' : '', gross >= 0 ? 'var(--ok)' : 'var(--er)')
      + BizReports._kpi('💸', 'Expenses', Utils.cur(expTot, cur), '', 'var(--er)')
      + BizReports._kpi(net >= 0 ? '📈' : '📉', 'Net profit', Utils.cur(net, cur), rev ? (net / rev * 100).toFixed(1) + '% of sales' : '', net >= 0 ? 'var(--ok)' : 'var(--er)')
      + '</div></div>';
    var pl = [['Sales', Utils.cur(rev, cur)], ['Cost of goods sold', '(' + Utils.cur(cogs, cur) + ')'], ['<b>Gross profit</b>', '<b>' + Utils.cur(gross, cur) + '</b>']]
      .concat(Object.keys(byCat).sort(function(a, b){ return byCat[b] - byCat[a]; }).map(function(k){ return ['&nbsp;&nbsp;' + Utils.esc(k), (k === 'Salaries (payroll)' && !BizReports._can('view_salaries')) ? '— — —' : '(' + Utils.cur(byCat[k], cur) + ')']; }));
    var prods = Object.keys(byProd).map(function(k){ return byProd[k]; }).sort(function(a, b){ return (b.rev - b.cost) - (a.rev - a.cost); });
    var prodRows = prods.slice(0, 50).map(function(p){
      var gp = p.rev - p.cost;
      return ['<b>' + Utils.esc(p.name) + '</b>', Utils.num(p.qty), Utils.cur(p.rev, cur), Utils.cur(p.cost, cur),
        '<span style="color:' + (gp < 0 ? 'var(--er)' : 'var(--ok)') + '">' + Utils.cur(gp, cur) + '</span>', p.rev ? (gp / p.rev * 100).toFixed(1) + '%' : '—'];
    });
    el.innerHTML = kpis
      + '<div class="sec"><div class="sec-title">📈 Profit and loss · ' + Utils.date(r[0]) + ' – ' + Utils.date(r[1]) + '</div>'
      + BizReports._table([{ h: '' }, { h: '', right: true }], pl, ['Net profit', Utils.cur(net, cur)])
      + '<div style="font-size:11px;color:var(--t3);margin-top:6px;line-height:1.6">Cost of goods sold uses each item\'s cost price at the time of sale, which includes freight, duty and clearing once a shipment\'s costs are applied.'
      + (shipments.length ? ' Shipments applied in this period: ' + shipments.map(function(s){ return Utils.esc(s.ref || s.id); }).join(', ') + ' (' + Utils.cur(landed, cur) + ' of landed costs).' : '') + '</div></div>'
      + '<div class="sec"><div class="sec-title">🏷 Profit by product</div>'
      + BizReports._table([{ h: 'Product' }, { h: 'Sold', right: true }, { h: 'Sales', right: true }, { h: 'Cost', right: true }, { h: 'Gross profit', right: true }, { h: 'Margin', right: true }], prodRows)
      + (prods.length > 50 ? '<div style="font-size:11px;color:var(--t3);margin-top:6px">Top 50 of ' + prods.length + ' — the CSV has all.</div>' : '') + '</div>';
    BizReports._csv = [['Line', 'Amount'], ['Sales', BizReports._r2(rev)], ['Cost of goods sold', BizReports._r2(-cogs)], ['Gross profit', BizReports._r2(gross)]]
      .concat(Object.keys(byCat).map(function(k){ return [k, BizReports._r2(-byCat[k])]; }))
      .concat([['Net profit', BizReports._r2(net)], [], ['Product', 'Sold', 'Sales', 'Cost', 'Gross profit']])
      .concat(prods.map(function(p){ return [p.name, p.qty, BizReports._r2(p.rev), BizReports._r2(p.cost), BizReports._r2(p.rev - p.cost)]; }));
  },

  exportCSV: function() {
    if (!BizReports._csv) { Toast.show('Nothing to export', 'err'); return; }
    var csv = BizReports._csv.map(function(row){
      return row.map(function(cell){ return '"' + String(cell == null ? '' : cell).replace(/"/g, '""') + '"'; }).join(',');
    }).join('\r\n');
    var a = document.createElement('a');
    a.href = 'data:text/csv;charset=utf-8,' + encodeURIComponent(csv);
    a.download = 'smartstock_' + BizReports.tab + '_' + Utils.today() + '.csv';
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    Toast.show('CSV exported ✓', 'ok');
  },
};
