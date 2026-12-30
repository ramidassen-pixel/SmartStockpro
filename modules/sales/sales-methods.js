/* === sales-methods.js ===
   Sales by payment method: the method cards, the list of payments of one method, its printout,
   and the "Received in" / "Transaction number" fields of the sale and Pay Balance forms.

   What counts (same idea as DB.cashLedger):
   - every payment counts under the method it was paid with, once
   - money paid at the sale counts on the invoice date (invoices are often typed in a day or more later);
     money paid later on an invoice is a "Debt payment" and counts on the day it was received
   - what an invoice says was paid but has no payment record (most older sales) counts under the invoice's method
   - Credit is what is still owed on the invoices of the period
   - a sale can be paid with several methods at once: one "Initial payment" for each (part = 1, 2, …)
   Payment record fields: account (id of a cash account), payRef (transaction number). An old sale
   without a payment record keeps both on the sale itself. */
var SalesMethods = {
  sel: '',   // open method: cash | momo | bank | the id of an added method | credit | other ('' = all sales)
  acc: '',   // one provider of that method ('' = all)

  METHODS: {
    cash:   { name: 'Cash',          icon: '💵', c: 'var(--ok)' },
    momo:   { name: 'Mobile Money',  icon: '📱', c: 'var(--wa)' },
    bank:   { name: 'Bank Transfer', icon: '🏦', c: 'var(--in)' },
    credit: { name: 'Credit',        icon: '🧾', c: 'var(--er)' },
    other:  { name: 'Method not set', icon: '❔', c: 'var(--t2)' },   // money saved with the method "Credit"
  },

  CUSTOM_ICON: '💳',
  CUSTOM_COLORS: ['#0E9AA7', '#8E5BD6', '#C2558B', '#7A8B2E', '#B8692E', '#4C7FB8'],
  // Name, icon and colour of one method
  meta: function(key) {
    if (this.METHODS[key]) return this.METHODS[key];
    var list = DB.payMethods(), i = list.findIndex(function(m) { return m.id === key; });
    return { name: i < 0 ? 'Other' : list[i].name, icon: this.CUSTOM_ICON, c: this.CUSTOM_COLORS[Math.max(i, 0) % this.CUSTOM_COLORS.length] };
  },
  keys: function() { return ['cash', 'momo', 'bank'].concat(DB.payMethods().map(function(m) { return m.id; }), 'credit', 'other'); },
  // Still offered for new sales?
  isOn: function(key) {
    if (key === 'other') return false;
    var m = DB.payMethods().find(function(x) { return x.id === key; });
    return m ? !m.off : !PayMethods.isOff(this.meta(key).name);
  },

  // cash | momo | bank | the id of an added method, or null when the method says nothing about how money came in
  typeOf: function(method) {
    var own = DB.payMethod(method); if (own) return own.id;
    var id = DB.accountForMethod(method);
    if (!id) return null;
    var m = String(method || 'Cash').toLowerCase();
    if (/mobile|momo|orange|lonestar|mtn/.test(m)) return 'momo';
    if (/bank|cheque|check|card|transfer/.test(m)) return 'bank';
    return 'cash';
  },
  _r2: function(n) { return Math.round((parseFloat(n) || 0) * 100) / 100; },

  // Every payment and every amount owed: [{key, sale, date, at, amount, account, ref, debt}], newest first
  // range: [from, to] or null; keep(sale): which invoices take part
  lines: function(range, keep) {
    var self = this, out = [], bySale = {};
    DB.getPayments().forEach(function(p) { if (p.saleId) (bySale[p.saleId] = bySale[p.saleId] || []).push(p); });
    function add(key, s, date, at, amount, rec, method, debt) {
      date = String(date || '').slice(0, 10);
      amount = self._r2(amount);
      if (!amount || (range && !(date >= range[0] && date <= range[1]))) return;
      out.push({ key: key, sale: s, date: date, at: at || '', amount: amount, debt: !!debt,
        account: key === 'credit' || key === 'other' ? '' : DB._saleAcc(rec, method), ref: (rec && rec.payRef) || '' });
    }
    DB.getSales().forEach(function(s) {
      if (keep && !keep(s)) return;
      var got = 0;
      (bySale[s.id] || []).forEach(function(p) {
        got += parseFloat(p.amount) || 0;
        var first = p.note === 'Initial payment';
        add(self.typeOf(p.method) || 'other', s, first ? s.date : (p.paidAt || p.date || s.date), p.paidAt, p.amount, p, p.method, !first);
      });
      var gap = (parseFloat(s.amountPaid) || 0) - got;
      if (gap > 0.005) add(self.typeOf(s.payment) || 'other', s, s.date, s.createdAt, gap, s, s.payment, false);
      if ((parseFloat(s.balance) || 0) > 0.005) add('credit', s, s.date, s.createdAt, s.balance, null, '', false);
    });
    return out.sort(function(a, b) {
      return a.date !== b.date ? (a.date < b.date ? 1 : -1) : a.at < b.at ? 1 : a.at > b.at ? -1 : 0;
    });
  },
  sum: function(list) { return this._r2(list.reduce(function(a, l) { return a + l.amount; }, 0)); },
  // The payments for the dates and filters of the Sales page
  current: function() {
    var f = Object.assign({}, Sales.f, { date: 'all' }), ok = {};
    Sales._applyF(DB.getSales(), f).forEach(function(s) { ok[s.id] = true; });
    return this.lines(Sales._dateRange(Sales.f), function(s) { return ok[s.id]; });
  },
  shown: function(all) {
    var self = this;
    return all.filter(function(l) { return l.key === self.sel && (!self.acc || l.account === self.acc); });
  },
  _count: function(key, n) {
    var w = key === 'credit' ? 'invoice' : 'payment';
    return n + ' ' + w + (n === 1 ? '' : 's');
  },

  // ── ON THE SALES PAGE ──────────────────────────────────────────────────────
  pick: function(key) {
    this.sel = this.sel === key ? '' : key; this.acc = '';
    Sales._selMode = false; Sales._sel = {}; Sales._limit = 0;
    Sales.render();
  },
  pickAcc: function(id) { this.acc = id; Sales._limit = 0; Sales.render(); },

  cards: function(all, pm) {
    var self = this;
    return '<div class="sec"><div class="pm-bar"><span>By payment method</span>'
      + (PayMethods.canManage() ? '<button class="btn-ghost btn-sm" onclick="PayMethods.open()">⚙ Payment methods</button>' : '') + '</div>'
      + '<div class="pm-grid" role="group" aria-label="Payment methods">' + this.keys().map(function(k) {
      var m = self.meta(k), list = all.filter(function(l) { return l.key === k; }), on = self.sel === k;
      if (!list.length && !on && !self.isOn(k)) return '';
      return '<button class="pm-card' + (on ? ' on' : '') + '" style="--kc:' + m.c + '" aria-pressed="' + on + '" onclick="SalesMethods.pick(\'' + k + '\')">'
        + '<span class="pm-name"><span aria-hidden="true">' + m.icon + '</span> ' + Utils.esc(m.name) + '</span>'
        + '<span class="pm-val">' + pm(self.sum(list)) + '</span>'
        + '<span class="pm-sub">' + self._count(k, list.length) + (k === 'credit' ? ' still owed' : '') + '</span></button>';
    }).join('') + '</div></div>';
  },

  // Accounts of the open method that exist or have payments
  _accounts: function(list) {
    var key = this.sel, ids = DB.getCashAccounts().filter(function(a) { return a.type === key; }).map(function(a) { return a.id; });
    list.forEach(function(l) { if (l.account && ids.indexOf(l.account) < 0) ids.push(l.account); });
    return ids;
  },
  // Provider chips and the payments of the open method
  panel: function(all, pm, cur) {
    var self = this, m = this.meta(this.sel), list = all.filter(function(l) { return l.key === self.sel; });
    var ids = this._accounts(list);
    var chips = ids.length > 1
      ? '<div class="chips">' + [''].concat(ids).map(function(id) {
          var part = id ? list.filter(function(l) { return l.account === id; }) : list;
          return '<button class="chip' + (self.acc === id ? ' active' : '') + '" data-acc="' + Utils.esc(id) + '" onclick="SalesMethods.pickAcc(this.dataset.acc)">'
            + Utils.esc(id ? DB.cashAccountName(id) : 'All') + ' · ' + pm(self.sum(part)) + '</button>';
        }).join('') + '</div>' : '';
    var rows = this.shown(all), limit = Sales._limit || Sales.PAGE, more = rows.length - limit;
    var body = rows.length
      ? '<div class="card">' + rows.slice(0, limit).map(function(l) {
          var s = l.sale, meta = [Sales.no(s), Utils.date(l.date)];
          if (ids.length > 1 && !self.acc && l.account) meta.push(DB.cashAccountName(l.account));
          if (l.ref) meta.push('Ref ' + l.ref);
          if (l.key === 'credit' && (parseFloat(s.amountPaid) || 0) > 0) meta.push('Paid ' + Utils.cur(s.amountPaid, cur) + ' of ' + Utils.cur(s.total, cur));
          return '<div class="list-item" onclick="Sales.viewInvoice(\'' + s.id + '\')">'
            + '<div class="list-icon" style="background:var(--gb3);border-color:rgba(201,168,76,.15);font-size:20px">' + m.icon + '</div>'
            + '<div class="list-info"><div class="list-name">' + Utils.esc(s.customer || 'Walk-in') + '</div>'
            + '<div class="list-meta">' + Utils.esc(meta.join(' · ')) + '</div>'
            + (l.debt ? '<span class="pm-tag">Debt payment</span>' : '') + '</div>'
            + '<div class="list-right"><div class="list-val">' + Utils.cur(l.amount, cur) + '</div>'
            + (l.key === 'credit' ? '<div class="list-actions"><button class="btn-ok btn-sm" onclick="event.stopPropagation();Sales.openPayBalance(\'' + s.id + '\')">💳 Pay</button></div>' : '')
            + '</div></div>';
        }).join('') + '</div>'
        + (more > 0 ? '<button class="btn-ghost btn-full" style="margin-top:12px" onclick="Sales.showMore()">Show more (' + more + ' more)</button>' : '')
      : '<div class="empty"><div class="empty-icon">' + m.icon + '</div><div class="empty-title">'
        + (this.sel === 'credit' ? 'Nothing owed' : 'No ' + Utils.esc(m.name) + ' payments') + ' for ' + Utils.esc(Sales._dateLabel(Sales.f)) + '</div>'
        + '<div class="empty-sub">Try other dates, or go back to all sales</div></div>';
    return chips
      + '<div class="pm-head"><span><b>' + Utils.esc(m.name) + (this.acc ? ' · ' + Utils.esc(DB.cashAccountName(this.acc)) : '') + '</b> · '
      + this._count(this.sel, rows.length) + ' · ' + pm(this.sum(rows)) + '</span>'
      + '<button class="btn-ghost btn-sm" onclick="SalesMethods.pick(\'' + this.sel + '\')">✕ All sales</button></div>'
      + '<div class="sec">' + body + '</div>';
  },

  // ── FORM FIELDS (prefix: s = sale form, pb = Pay Balance, cv = quotation to invoice) ──
  // <option>s of the methods on offer
  options: function(credit) {
    var self = this;
    return this.keys().filter(function(k) { return self.isOn(k) && (credit || k !== 'credit'); })
      .map(function(k) { return '<option>' + Utils.esc(self.meta(k).name) + '</option>'; }).join('');
  },
  // Select a method, also one that is turned off now (an old sale being edited)
  choose: function(p, method) {
    var me = Utils.get(p + '-method'), name = DB.methodName(method); if (!me) return;
    if (![].some.call(me.options, function(o) { return o.value === name; })) me.add(new Option(name, name));
    me.value = name;
  },
  fields: function(p) {
    return '<div id="' + p + '-payx" class="hidden"><div class="form-row" style="margin-bottom:4px">'
      + '<div class="fg" id="' + p + '-accbox" style="margin:0"><label class="fl" for="' + p + '-acc">Received in</label><select class="fi" id="' + p + '-acc"></select></div>'
      + '<div class="fg" style="margin:0"><label class="fl" for="' + p + '-ref">Transaction number (optional)</label>'
      + '<input class="fi" id="' + p + '-ref" maxlength="60" autocomplete="off" placeholder="From the SMS or bank slip" oninput="SalesMethods.checkRef(\'' + p + '\')"></div>'
      + '</div><div id="' + p + '-payhint" style="font-size:11px;color:var(--t3);margin-bottom:10px;line-height:1.4"></div></div>';
  },
  // Call after the method changes (also when it is set by code). rec: a saved payment to show
  sync: function(p, rec) {
    var box = Utils.get(p + '-payx'), me = Utils.get(p + '-method'); if (!box || !me) return;
    var type = this.typeOf(me.value), own = DB.payMethod(me.value), show = type === 'momo' || type === 'bank' || !!(own && own.ref);
    // An added method always goes to its own account; a payment being edited stays where it was put
    if (rec) this._keep[p] = { type: type, account: rec.account || null };
    Utils.get(p + '-accbox').classList.toggle('hidden', !!own);
    box.classList.toggle('hidden', !show);
    if (rec) Utils.get(p + '-ref').value = rec.payRef || '';
    if (!show) return;
    if (own) { this.checkRef(p); return; }
    var sel = Utils.get(p + '-acc'), want = rec ? DB._acc(rec, me.value) : sel.value;
    var accs = DB.getCashAccounts().filter(function(a) { return a.type === type || (rec && a.id === rec.account); });
    sel.innerHTML = accs.map(function(a) { return '<option value="' + Utils.esc(a.id) + '">' + Utils.esc(a.name) + '</option>'; }).join('');
    if (accs.some(function(a) { return a.id === want; })) sel.value = want;
    this.checkRef(p);
  },
  _keep: {},
  // What the form says, ready to save on a payment. Cash and Credit have neither.
  read: function(p) {
    var me = Utils.get(p + '-method'), type = this.typeOf(me && me.value), own = DB.payMethod(me && me.value);
    if (own) {
      var k = this._keep[p], same = k && k.type === type && this._onSale(p) && Sales._editId;
      return { account: (same && k.account) || DB._saleAcc(null, own.name), payRef: (Utils.val(p + '-ref') || '').trim() };
    }
    if (type !== 'momo' && type !== 'bank') return { account: null, payRef: '' };
    return { account: Utils.val(p + '-acc') || null, payRef: (Utils.val(p + '-ref') || '').trim() };
  },
  // The invoice that already has this transaction number, or null
  refUsed: function(ref, exceptSaleId) {
    ref = String(ref || '').trim().toLowerCase(); if (!ref) return null;
    var same = function(r) { return String((r && r.payRef) || '').trim().toLowerCase() === ref; };
    var sales = DB.getSales(), hit = {};
    DB.getPayments().forEach(function(x) { if (x.saleId && x.saleId !== exceptSaleId && same(x)) hit[x.saleId] = true; });
    return sales.find(function(s) { return s.id !== exceptSaleId && (hit[s.id] || same(s)); }) || null;
  },
  checkRef: function(p) {
    var el = Utils.get(p + '-payhint'); if (!el) return;
    var used = this.refUsed(Utils.val(p + '-ref'), this._onSale(p) ? Sales._editId : null);
    el.style.color = used ? 'var(--wa)' : 'var(--t3)';
    el.textContent = used
      ? '⚠ This transaction number is already on invoice ' + Sales.no(used) + ' (' + (used.customer || 'Walk-in') + '). Check it before saving.'
      : !DB.payMethod(Utils.val(p + '-method')) && Utils.get(p + '-acc').options.length < 2 ? 'To choose between providers (Orange Money, Lonestar, a second bank), add them on the Cash Accounts page.' : '';
  },
  _onSale: function(p) { return /^s\d*$/.test(p); },   // s, s2, s3 …

  // ── SEVERAL METHODS ON ONE SALE ────────────────────────────────────────────
  // The first payment is the form's own method and amount (prefix s); each one added has prefix s2, s3 …
  // The payments made with a sale, in the order they were entered
  initial: function(pays) {
    return pays.filter(function(p) { return p.note === 'Initial payment'; })
      .sort(function(a, b) { return (a.part || 1) - (b.part || 1); });
  },
  extras: function() { return [].map.call(document.querySelectorAll('#s-extra .pay-x'), function(el) { return el.dataset.p; }); },
  // rec: a saved payment to show (editing a sale)
  addPart: function(rec) {
    var box = Utils.get('s-extra'), have = this.extras(); if (!box) return;
    if (have.length >= 5) { Toast.show('You can use up to 6 payments on one sale', 'warn'); return; }
    var n = 2; while (have.indexOf('s' + n) >= 0) n++;
    var p = 's' + n, el = document.createElement('div');
    delete this._keep[p];
    el.className = 'pay-x'; el.dataset.p = p;
    el.innerHTML = '<div class="pay-x-top"><b>Another payment</b><button type="button" onclick="SalesMethods.dropPart(\'' + p + '\')">✕ Remove</button></div>'
      + '<div class="form-row" style="margin-bottom:10px">'
      + '<div class="fg" style="margin:0"><label class="fl" for="' + p + '-method">Payment method</label><select class="fi" id="' + p + '-method" onchange="SalesMethods.sync(\'' + p + '\');Sales.updateTotals()">' + this.options() + '</select></div>'
      + '<div class="fg" style="margin:0"><label class="fl" for="' + p + '-amt">Amount (USD)</label><input class="fi" id="' + p + '-amt" type="number" inputmode="decimal" min="0" step="0.01" oninput="Sales.updateTotals()" style="font-size:16px;font-weight:700;color:var(--ok)"></div>'
      + '</div>' + this.fields(p);
    // While editing, Amount Paid includes money received after the sale; with several methods it is only the first one
    var first = Utils.get('s-amt-paid');
    if (!rec && !have.length && first.value !== '') first.value = this._r2(Math.max(0, first.value - this.later())) || '';
    box.appendChild(el);
    if (rec) {
      this.choose(p, rec.method); Utils.get(p + '-amt').value = rec.amount;
    } else {
      // Start with a method not used yet
      var used = ['s'].concat(have).map(function(x) { return Utils.val(x + '-method'); });
      var free = [].find.call(Utils.get(p + '-method').options, function(o) { return used.indexOf(o.value) < 0; });
      if (free) Utils.get(p + '-method').value = free.value;
    }
    this.sync(p, rec);
    if (!rec) { Sales.updateTotals(); Utils.get(p + '-amt').focus(); }
  },
  dropPart: function(p) {
    var el = document.querySelector('#s-extra .pay-x[data-p="' + p + '"]'); if (el) el.remove();
    var first = Utils.get('s-amt-paid');
    if (!this.extras().length && first.value !== '') first.value = this._r2((parseFloat(first.value) || 0) + this.later());
    Sales.updateTotals();
  },
  clearParts: function() { var box = Utils.get('s-extra'); if (box) box.innerHTML = ''; },
  // Money received on the sale being edited after it was made
  later: function() {
    if (!Sales._editId) return 0;
    return this._r2(DB.getPaymentsForSale(Sales._editId).reduce(function(a, p) { return a + (p.note === 'Initial payment' ? 0 : parseFloat(p.amount) || 0); }, 0));
  },
  // The payments on the form when more than one method is used, else null:
  // {parts: [{method, amount, details}], paid (with later payments), rest (what a blank first amount means), err}
  split: function(total) {
    var self = this, ex = this.extras(), cur = DB.getSettings().currency || '$'; if (!ex.length) return null;
    total = this._r2(total);
    var later = this.later(), err = '', m1 = Utils.val('s-method') || 'Cash', str = (Utils.val('s-amt-paid') || '').trim();
    var more = ex.map(function(p) {
      var x = { method: Utils.val(p + '-method') || 'Cash', amount: self._r2(Utils.val(p + '-amt')), details: self.read(p) };
      if (!(x.amount > 0) && !err) err = 'Enter the amount paid by ' + x.method + ', or remove it';
      return x;
    });
    var sum = more.reduce(function(a, x) { return a + Math.max(0, x.amount); }, 0), rest = Math.max(0, this._r2(total - later - sum));
    var one = str === '' ? (m1 === 'Credit' ? 0 : rest) : Math.max(0, this._r2(str));
    if (m1 === 'Credit' && one > 0 && !err) err = 'Choose how the ' + Utils.cur(one, cur) + ' was paid (not Credit)';
    var paid = this._r2(later + sum + one);
    if (paid > total + 0.005 && !err) err = 'The payments add up to ' + Utils.cur(paid, cur) + ', more than the total of ' + Utils.cur(total, cur);
    return { parts: [{ method: m1, amount: one, details: this.read('s') }].concat(more).filter(function(x) { return x.amount > 0; }),
      paid: paid, later: later, rest: rest, err: err };
  },
  // Label and hint of the first amount: it means something else when there are several payments
  label1: function(P) {
    var l = Utils.get('s-amt-label'), i = Utils.get('s-amt-paid'), m = Utils.val('s-method') || 'Cash'; if (!l || !i) return;
    l.textContent = !P ? 'Amount Paid (USD) — leave blank for full payment'
      : m === 'Credit' ? 'Credit: leave blank, the rest is owed' : 'Amount paid by ' + m + ' (USD) — leave blank for the rest';
    i.placeholder = P && m !== 'Credit' ? P.rest.toFixed(2) : '';
  },
  // "Mobile Money · Orange Money · Ref 123" for one payment
  label: function(rec, method) {
    var type = this.typeOf(method), out = [DB.methodName(method)];
    if (rec && rec.account && (type === 'momo' || type === 'bank')) {
      var n = DB.cashAccountName(rec.account);
      if (n !== out[0]) out.push(n);
    }
    if (rec && rec.payRef) out.push('Ref ' + rec.payRef);
    return out.join(' · ');
  },

  // ── PRINT: what is on the page (one method, or every payment) ──────────────
  print: function() {
    if (StaffMode.deny()) return;
    if (typeof Privacy !== 'undefined' && Privacy.masked()) {
      Toast.show('Show the figures first, then tap Print', 'warn'); Privacy.openUnlock(); return;
    }
    var all = this.current(), status = !this.sel && Sales.filter !== 'All' ? Sales.filter : '';
    if (status) all = all.filter(function(l) { return l.sale.status === status; });
    var rows = this.sel ? this.shown(all) : all.filter(function(l) { return l.key !== 'credit'; });
    if (!rows.length) { Toast.show('Nothing to print for these dates', 'warn'); return; }
    Sales._printHtml(this.html(all, rows, status), 'methods-print-frame');
  },
  html: function(all, rows, status) {
    var self = this, E = Utils.esc, s = DB.getSettings(), cur = s.currency || '$', biz = s.bizName || 'SmartStock Pro';
    var key = this.sel, m = key ? this.meta(key) : null, credit = key === 'credit';
    var money = function(v) { return Utils.cur(v, cur); };
    var ids = key && !credit ? this._accounts(rows) : [], refs = !key || key === 'momo' || key === 'bank' || rows.some(function(l) { return l.ref; });
    var f = Sales.f, only = [];
    if (this.acc) only.push('Received in ' + DB.cashAccountName(this.acc));
    if (status) only.push(status + ' invoices only');
    if (f.customer.length) only.push('Customer: ' + f.customer.join(', '));
    if (f.staff.length) only.push('Entered by: ' + f.staff.join(', '));
    if (f.invoice.trim()) only.push('Invoice: ' + f.invoice.trim());
    var r = Sales._dateRange(f), period = !r ? 'All dates' : r[0] === r[1] ? Utils.date(r[0])
      : r[0] === '0000-00-00' ? 'Up to ' + Utils.date(r[1]) : r[1] === '9999-12-31' ? 'From ' + Utils.date(r[0]) : Utils.date(r[0]) + ' to ' + Utils.date(r[1]);

    var cols = [['No.', 'n'], ['Date', ''], ['Invoice', 'no'], ['Customer', ''], ['Sold by', '']];
    if (!key) cols.push(['Paid by', '']);
    if (ids.length > 1 && !this.acc) cols.push(['Received in', '']);
    if (refs) cols.push(['Transaction no.', '']);
    if (credit) cols.push(['Total', 'r'], ['Paid', 'r']);
    cols.push([credit ? 'Owed' : 'Amount', 'r amt']);

    var body = rows.slice().reverse().map(function(l, i) {
      var x = l.sale, c = [i + 1, Utils.date(l.date), E(Sales.no(x)), E(x.customer || 'Walk-in') + (l.debt ? '<span class="sub">Debt payment</span>' : ''), E(DB.soldBy(x) || x.createdByName || '')];
      if (!key) c.push(E(self.meta(l.key).name));
      if (ids.length > 1 && !self.acc) c.push(E(l.account ? DB.cashAccountName(l.account) : ''));
      if (refs) c.push(E(l.ref));
      if (credit) c.push(money(x.total), money(x.amountPaid || 0));
      c.push(money(l.amount));
      return '<tr>' + c.map(function(v, j) { return '<td class="' + cols[j][1] + '">' + v + '</td>'; }).join('') + '</tr>';
    }).join('');

    // Totals per method, or per provider of one method
    var part = function(name, list, k) { return list.length ? '<tr><td>' + E(name) + '</td><td class="r">' + self._count(k, list.length) + '</td><td class="r amt">' + money(self.sum(list)) + '</td></tr>' : ''; };
    var split = !key
      ? this.keys().filter(function(k) { return k !== 'credit'; }).map(function(k) { return part(self.meta(k).name, rows.filter(function(l) { return l.key === k; }), k); }).join('')
      : ids.length > 1 && !this.acc ? ids.map(function(id) { return part(DB.cashAccountName(id), rows.filter(function(l) { return l.account === id; }), key); }).join('') : '';
    var owed = !key ? part('Still owed on credit (not in the total)', all.filter(function(l) { return l.key === 'credit'; }), 'credit') : '';
    var title = !key ? 'Payments received' : credit ? 'Credit still owed' : m.name + ' payments';

    var css = '@page{size:A4 portrait;margin:11mm}'
      + '*{margin:0;padding:0;box-sizing:border-box;-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important}'
      + ':root{--ink:#23272B;--slate:#56616B;--quarry:#C5CBD1;--dust:#EDF0F2}'
      + 'body{font-family:Bahnschrift,"Roboto Condensed","Arial Narrow",Arial,sans-serif;color:var(--ink);font-size:11px;line-height:1.35;background:#fff;font-variant-numeric:tabular-nums}'
      + '@media screen{body{background:#D9DEE2;padding:16px}.sheet{max-width:194mm;margin:0 auto;background:#fff;padding:9mm;box-shadow:0 2px 14px rgba(35,39,43,.25);overflow-x:auto}}'
      + '.hd{display:flex;align-items:flex-end;justify-content:space-between;gap:12px;padding-bottom:9px;border-bottom:2.5px solid var(--ink);margin-bottom:9px}'
      + '.biz{font-size:25px;font-weight:700;line-height:1}.doc{font-size:14px;margin-top:5px}.meta{font-size:10px;color:var(--slate);margin-top:4px}'
      + '.date{border:1.5px solid var(--ink);padding:6px 10px;font-size:13px;font-weight:700;text-align:center}'
      + 'table{width:100%;border-collapse:collapse}thead{display:table-header-group}tr{break-inside:avoid}'
      + 'th{font-size:9.5px;font-weight:600;color:var(--slate);text-align:left;padding:3px 5px;border-bottom:1.5px solid var(--ink)}'
      + 'td{padding:4px 5px;border-bottom:1px solid var(--quarry);vertical-align:top;overflow-wrap:anywhere}'
      + '.list tbody tr:nth-child(even) td{background:var(--dust)}'
      + '.r,th.r{text-align:right;white-space:nowrap}.n,th.n{text-align:right;color:var(--slate);width:26px;white-space:nowrap}.no{font-weight:700;white-space:nowrap}.amt{font-weight:700}'
      + '.sub{display:block;font-size:9px;color:var(--slate)}'
      + '.end{break-inside:avoid;margin-top:12px}'
      + '.split{width:62%;margin-left:auto}'
      + '.total{display:flex;justify-content:space-between;align-items:baseline;border:1.5px solid var(--ink);background:var(--dust);padding:8px 10px;margin-top:8px;font-size:12.5px;font-weight:700}.total b{font-size:20px}'
      + '.owed{color:var(--slate);margin-top:6px}'
      + '.foot{display:grid;grid-template-columns:1fr 1fr;gap:30px;margin-top:30px}.sig{border-bottom:1px solid var(--ink);height:26px}.who{font-size:10px;color:var(--slate);margin-top:3px}'
      + '.made{margin-top:14px;font-size:8.5px;color:#8A949C}';

    return '<!DOCTYPE html><html><head><meta charset="UTF-8"><title>' + E(title + ' ' + period + ' ' + biz) + '</title><style>' + css + '</style></head><body><div class="sheet">'
      + '<header class="hd"><div><div class="biz">' + E(biz) + '</div><div class="doc">' + E(title) + '</div>'
      + (only.length ? '<div class="meta">' + E(only.join(' · ')) + '</div>' : '') + '</div><div class="date">' + E(period) + '</div></header>'
      + '<table class="list"><thead><tr>' + cols.map(function(c) { return '<th class="' + c[1].replace(' amt', '') + '">' + c[0] + '</th>'; }).join('') + '</tr></thead><tbody>' + body + '</tbody></table>'
      + '<div class="end">' + (split ? '<table class="split"><tbody>' + split + '</tbody></table>' : '')
      + '<div class="total"><span>Total · ' + this._count(key, rows.length) + '</span><b>' + money(this.sum(rows)) + '</b></div>'
      + (owed ? '<table class="split owed"><tbody>' + owed + '</tbody></table>' : '')
      + '<div class="foot"><div><div class="sig"></div><div class="who">Prepared by (name, signature)</div></div>'
      + '<div><div class="sig"></div><div class="who">Checked by (name, signature)</div></div></div>'
      + '<div class="made">Printed ' + E(new Date().toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })) + '</div></div>'
      + '</div></body></html>';
  },
};
