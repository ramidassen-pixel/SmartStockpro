/* === expenses.js === */
var Expenses = {

  // ── RENDER ─────────────────────────────────────────────────────────────────
  render: function() {
    var pg = Utils.get('pg-expenses');
    if (!pg) return;
    var list     = DB.getExpenses();
    var settings = DB.getSettings();
    var cur      = settings.currency || '$';
    var month    = Utils.today().slice(0, 7);
    var thisMonth = list.filter(function(e){ return e.date && e.date.startsWith(month); });
    var total     = thisMonth.reduce(function(a,e){ return a+(parseFloat(e.amount)||0); }, 0);

    // Category breakdown
    var cats = {};
    thisMonth.forEach(function(e){ cats[e.category]=(cats[e.category]||0)+(parseFloat(e.amount)||0); });

    // Allocated expenses
    var allocs     = DB.getAllocations();
    var allocToday = DB.getAllocatedDaily();
    var allocTotal = allocToday.reduce(function(a,x){ return a+x.daily; }, 0);

    // Regular expense rows
    var expRows = list.length ? list.map(function(e){
      var auto = !!e.shipmentId, eid = Utils.esc(e.id);   // booked by a shipment: not edited by hand
      return '<div class="list-item"'+(auto?'':' style="cursor:pointer" onclick="Expenses.openEditModal(\''+eid+'\')"')+'>'
        + '<div class="list-icon" style="background:var(--erb)">💸</div>'
        + '<div class="list-info">'
        + '<div class="list-name">'+Utils.esc(e.description||e.category)+'</div>'
        + '<div class="list-meta">'+Utils.esc(e.category)+' · '+Utils.date(e.date)+(e.recurring?' · 🔄':'')+(e.account?' · '+Utils.esc(DB.cashAccountName(e.account)):'')+'</div>'
        + '</div>'
        + '<div class="list-right">'
        + '<div class="list-val" style="color:var(--er)">'+Utils.cur(e.amount,cur)+'</div>'
        + '<div class="list-actions">'
        + (auto?'':'<button class="btn-ghost btn-sm btn-icon" onclick="event.stopPropagation();Expenses.openEditModal(\''+eid+'\')" title="Edit" aria-label="Edit expense">✏️</button>')
        + '<button class="btn-danger btn-sm btn-icon" onclick="event.stopPropagation();Expenses.del(\''+eid+'\')" title="Delete" aria-label="Delete expense">🗑</button></div>'
        + '</div></div>';
    }).join('') : '<div class="empty" style="padding:20px"><div class="empty-icon">💸</div><div class="empty-title">No manual expenses yet</div></div>';

    // Allocated expense rows (amber/orange, read-only)
    var allocRows = allocToday.length ? allocToday.map(function(a){
      return '<div style="display:flex;align-items:center;gap:11px;padding:12px 14px;border-bottom:1px solid rgba(245,158,11,.12);cursor:pointer" onclick="Allocations.render()">'
        + '<div style="width:40px;height:40px;border-radius:var(--r10);background:rgba(245,158,11,.12);display:flex;align-items:center;justify-content:center;font-size:17px;flex-shrink:0">🔒</div>'
        + '<div style="flex:1;min-width:0">'
        + '<div style="font-size:14px;font-weight:600;color:var(--t1)">'+Utils.esc(a.name)+'</div>'
        + '<div style="font-size:11px;color:var(--wa);margin-top:2px;font-family:var(--fm)">'+Utils.esc(a.periodLabel)+' · tap to edit in Allocations</div>'
        + '</div>'
        + '<div style="text-align:right;flex-shrink:0">'
        + '<div style="font-size:16px;font-weight:800;color:var(--wa)">'+Utils.cur(a.daily,cur)+'/day</div>'
        + '<div style="font-size:9px;color:var(--t3);font-family:var(--fm);margin-top:2px">ALLOCATED</div>'
        + '</div></div>';
    }).join('') : '<div style="padding:14px;text-align:center;color:var(--t3);font-size:13px">No active allocations. <span style="color:var(--wa);cursor:pointer" onclick="Allocations.render()">Set up allocations →</span></div>';

    var catChartHtml = Object.keys(cats).length
      ? '<div class="chart-wrap"><div class="chart-title">By Category</div><div class="chart-sub">Monthly breakdown</div>'+Charts.bar(Object.values(cats), Object.keys(cats), 'ok')+'</div>'
      : '';

    pg.innerHTML = '<div class="page-header">'
      + '<div><div class="page-title">Expenses</div>'
      + '<div class="page-sub">'+thisMonth.length+' manual · '+Utils.cur(total,cur)+' this month</div></div>'
      + '<div class="page-actions"><button class="btn-primary btn-sm" onclick="Expenses.openAddModal()">+ Add</button></div>'
      + '</div>'
      + '<div class="sec">'
      + '<div class="kpi-grid">'
      + '<div class="kpi" style="--kc:var(--er);--kibg:var(--erb)"><div class="kpi-icon">💸</div><div class="kpi-label">Manual (Month)</div><div class="kpi-value">'+Utils.cur(total,cur)+'</div><div class="kpi-sub">'+thisMonth.length+' entries</div></div>'
      + '<div class="kpi" style="--kc:var(--wa);--kibg:var(--wab)"><div class="kpi-icon">📅</div><div class="kpi-label">Allocated (Daily)</div><div class="kpi-value">'+Utils.cur(allocTotal,cur)+'</div><div class="kpi-sub">'+allocToday.length+' active</div></div>'
      + '</div>'
      + catChartHtml
      + '<div class="sec-title">Manual Expenses <span class="sec-link" onclick="Expenses.openAddModal()">+ Add</span></div>'
      + '<div class="card">'+expRows+'</div>'
      + '</div>'
      // Allocated section
      + '<div class="sec">'
      + '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px">'
      + '<div style="font-size:12px;font-weight:800;color:var(--wa);text-transform:uppercase;letter-spacing:.1em">🔒 Allocated Expenses</div>'
      + '<span style="font-size:12px;font-weight:600;color:var(--wa);cursor:pointer" onclick="Allocations.render()">Manage →</span>'
      + '</div>'
      + '<div style="background:rgba(245,158,11,.05);border:1px solid rgba(245,158,11,.2);border-radius:var(--r14);overflow:hidden">'
      + allocRows
      + (allocToday.length ? '<div style="padding:11px 14px;background:rgba(245,158,11,.08);border-top:1px solid rgba(245,158,11,.15);display:flex;justify-content:space-between;align-items:center">'
        + '<span style="font-size:12px;font-weight:700;color:var(--wa)">Total Allocated Today</span>'
        + '<span style="font-size:16px;font-weight:800;color:var(--wa);font-family:var(--fm)">'+Utils.cur(allocTotal,cur)+'</span>'
        + '</div>' : '')
      + '</div>'
      + '</div>';
  },

  // ── ADD / EDIT EXPENSE ─────────────────────────────────────────────────────
  CATS: ['Rent','Utilities','Salaries','Marketing','Maintenance','Transport','Insurance','Stock Purchase','Other'],
  editId: null,

  openAddModal: function() { this._openForm(null); },

  openEditModal: function(id) {
    var ex = DB.getExpenses().find(function(x){ return x.id === id; });
    if (!ex) { Toast.show('That expense no longer exists','err'); this.render(); return; }
    if (ex.shipmentId) { Toast.show('This was added automatically from a shipment, so it can’t be edited','err'); return; }
    if (!DB.needOpenDay(ex.date)) return;
    this._openForm(ex);
  },

  _openForm: function(ex) {
    if (typeof Perms !== 'undefined' && !Perms.need('manage_expenses')) return;
    this.editId = ex ? ex.id : null;
    var e = ex || {};
    // Keep a category or account that is no longer on the list, so editing never changes it silently
    var cats = this.CATS.slice();
    if (e.category && cats.indexOf(e.category) < 0) cats.unshift(e.category);
    var accs = DB.getCashAccounts().map(function(a){ return { id: a.id, name: a.name }; });
    var acc  = ex ? DB._acc(ex, ex.method || 'Cash') : DB.drawerAccount();
    if (acc && !accs.some(function(a){ return a.id === acc; })) accs.unshift({ id: acc, name: DB.cashAccountName(acc) || acc });
    var attr = function(v) { return Utils.esc(v).replace(/"/g, '&quot;'); };   // Utils.esc leaves quotes, e.g. 6" pipe
    var opt = function(v, label, on) { return '<option value="'+attr(v)+'"'+(on?' selected':'')+'>'+Utils.esc(label)+'</option>'; };
    Modal.open({
      title: ex ? 'Edit Expense' : 'Add Expense', barColor: 'var(--er)',
      body: '<div class="form-row">'
          + '<div class="fg"><label class="fl">Category *</label>'
          + '<select class="fi" id="ef-cat">' + cats.map(function(c){ return opt(c, c, c === e.category); }).join('') + '</select></div>'
          + '<div class="fg"><label class="fl">Amount *</label>'
          + '<input class="fi" id="ef-amt" type="number" step="0.01" placeholder="0.00" value="'+attr(ex ? String(e.amount) : '')+'"></div>'
          + '</div>'
          + '<div class="fg"><label class="fl">Description</label>'
          + '<input class="fi" id="ef-desc" placeholder="What was this for?" value="'+attr(e.description)+'"></div>'
          + '<div class="form-row">'
          + '<div class="fg"><label class="fl">Date</label>'
          + '<input class="fi" id="ef-date" type="date" value="'+attr(String(e.date || Utils.today()).slice(0, 10))+'"></div>'
          + '<div class="fg"><label class="fl">Recurring?</label>'
          + '<select class="fi" id="ef-rec">' + opt('0', 'No', !e.recurring) + opt('1', 'Yes — Monthly', !!e.recurring) + '</select></div>'
          + '</div>'
          + '<div class="fg"><label class="fl">Paid from</label>'
          + '<select class="fi" id="ef-acc">' + accs.map(function(a){ return opt(a.id, a.name, a.id === acc); }).join('') + '</select></div>',
      footer: '<button class="btn-ghost" onclick="Modal.close()">Cancel</button>'
            + '<button class="btn-primary" style="flex:1" onclick="Expenses.save()">💾 ' + (ex ? 'Save changes' : 'Save') + '</button>',
    });
  },

  save: function() {
    var amt = parseFloat(Utils.val('ef-amt')||0);
    if (!amt) { Toast.show('Amount is required','err'); return; }
    var data = {
      category: (Utils.get('ef-cat')||{value:'Other'}).value,
      description: Utils.val('ef-desc'),
      amount: amt,
      date: Utils.val('ef-date') || Utils.today(),
      recurring: !!parseInt(Utils.val('ef-rec')||'0'),
      account: (Utils.get('ef-acc')||{value:''}).value || DB.drawerAccount(),
    };
    if (!DB.needOpenDay(data.date)) return;
    if (this.editId) {
      var id = this.editId, old = DB.getExpenses().find(function(x){ return x.id === id; });
      // The day it is moving from must be open too (it may have been closed while the form was open)
      if (old && !DB.needOpenDay(old.date)) return;
      if (!DB.updateExpense(id, data)) { Toast.show('That expense was deleted on another device','err'); Modal.close(); this.render(); return; }
      Toast.show('Expense updated ✓','ok');
    } else {
      DB.addExpense(data);
      Toast.show('Expense saved ✓','ok');
    }
    this.editId = null;
    Modal.close();
    this.render();
  },

  del: function(id) {
    var ex = DB.getExpenses().find(function(x){ return x.id === id; });
    if (ex && !DB.needOpenDay(ex.date)) return;
    confirmDel('Delete this expense?', function(){
      DB.deleteExpense(id);
      Toast.show('Deleted','warn');
      Expenses.render();
    });
  },
};
