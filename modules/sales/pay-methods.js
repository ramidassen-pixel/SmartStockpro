/* === pay-methods.js ===
   Sales → Payment methods: the ways customers can pay. Cash and Credit are always there; Mobile Money
   and Bank Transfer can be turned off; the business adds its own (Visa Card, Cheque, Western Union …).
   Saved in settings (see DB.payMethods), so it reaches every device. */
var PayMethods = {
  BUILT_IN: ['Cash', 'Mobile Money', 'Bank Transfer', 'Credit'],
  // The people who may open Cash Accounts: a method decides which account the money goes to
  canManage: function() { return !StaffMode.active() && Perms.canPage('cash'); },
  _allowed: function() {
    if (this.canManage()) return true;
    Toast.show('Only people who manage the business money can change payment methods', 'err');
    return false;
  },
  isOff: function(name) { return (DB.getSettings().payMethodsOff || []).indexOf(name) >= 0; },
  isUsed: function(m) {
    var names = [m.name].concat(m.aka || []).map(function(x) { return x.toLowerCase(); });
    var hit = function(v) { return names.indexOf(String(v || '').toLowerCase()) >= 0; };
    return DB.getSales().some(function(s) { return hit(s.payment); }) || DB.getPayments().some(function(p) { return hit(p.method); });
  },

  // ── The list ───────────────────────────────────────────────────────────────
  open: function() {
    if (!this._allowed()) return;
    var row = function(icon, name, sub, on, toggle, edit) {
      return '<div class="pmm-row' + (on ? '' : ' off') + '"><span class="pmm-ico" aria-hidden="true">' + icon + '</span>'
        + '<div class="pmm-txt"><b>' + Utils.esc(name) + '</b><span>' + Utils.esc(sub) + '</span></div>'
        + (edit ? '<button class="btn-ghost btn-sm" onclick="' + edit + '" aria-label="Edit ' + Utils.esc(name) + '">Edit</button>' : '')
        + (toggle ? '<button class="pmm-sw' + (on ? ' on' : '') + '" role="switch" aria-checked="' + on + '" aria-label="' + Utils.esc(name) + '" onclick="' + toggle + '"><i></i></button>'
                  : '<span class="pmm-fix">Always on</span>') + '</div>';
    };
    var M = SalesMethods.METHODS;
    var html = row(M.cash.icon, 'Cash', 'Goes to the cash drawer', true)
      + ['momo', 'bank'].map(function(k) {
          var n = M[k].name;
          return row(M[k].icon, n, 'You choose the account when you take the payment', !PayMethods.isOff(n), 'PayMethods.toggleBuiltIn(\'' + n + '\')');
        }).join('')
      + DB.payMethods().map(function(m) {
          return row(SalesMethods.CUSTOM_ICON, m.name, 'Goes to ' + DB.cashAccountName(DB._saleAcc(null, m.name)) + (m.ref ? ' · asks for a transaction number' : ''),
            !m.off, 'PayMethods.toggle(\'' + m.id + '\')', 'PayMethods.edit(\'' + m.id + '\')');
        }).join('')
      + row(M.credit.icon, 'Credit', 'The customer pays later', true);
    Modal.open({
      title: 'Payment methods', sub: 'The ways your customers can pay', barColor: 'var(--g)',
      body: html + '<div class="flt-hint" style="margin-top:8px">Turning a method off only hides it from new sales. Its old sales and totals stay.</div>',
      footer: '<button class="btn-ghost" onclick="Modal.close()">Done</button>'
        + '<button class="btn-primary" style="flex:1" onclick="PayMethods.edit()">＋ Add payment method</button>',
    });
  },
  toggleBuiltIn: function(name) {
    if (!this._allowed()) return;
    var off = (DB.getSettings().payMethodsOff || []).slice(), i = off.indexOf(name);
    if (i < 0) off.push(name); else off.splice(i, 1);
    DB.saveSettings({ payMethodsOff: off });
    this._changed();
  },
  toggle: function(id) {
    if (!this._allowed()) return;
    this._put(id, function(m) { m.off = !m.off; });
    this._changed();
  },
  _put: function(id, change) {
    DB.saveSettings({ payMethods: DB.payMethods().map(function(m) {
      if (m.id !== id) return m;
      m = Object.assign({}, m); change(m); return m;
    }) });
  },
  _changed: function() { this.open(); Sales.render(); },

  // ── Add / edit ─────────────────────────────────────────────────────────────
  edit: function(id) {
    if (!this._allowed()) return;
    var m = id ? DB.payMethods().find(function(x) { return x.id === id; }) : null;
    var accs = DB.getCashAccounts(), cur = m ? DB._saleAcc(null, m.name) : '';
    Modal.open({
      title: m ? 'Edit payment method' : 'Add payment method', barColor: 'var(--g)',
      body: '<div id="pmm-err" class="form-err hidden" role="alert"></div>'
        + '<div class="fg"><label class="fl" for="pmm-name">Name *</label><input class="fi" id="pmm-name" maxlength="40" autocomplete="off" placeholder="e.g. Visa Card, Cheque, Western Union"></div>'
        + '<div class="fg"><label class="fl" for="pmm-acc">Where the money goes</label><select class="fi" id="pmm-acc">'
        + (m ? '' : '<option value="">Its own new balance</option>')
        + accs.map(function(a) { return '<option value="' + Utils.esc(a.id) + '"' + (a.id === cur ? ' selected' : '') + '>' + Utils.esc(a.name) + '</option>'; }).join('') + '</select>'
        + '<div class="flt-hint">' + (m ? 'A change here only counts for new payments. Payments already saved stay where they are.'
            : 'Its own balance keeps this money apart on the Cash Accounts page. For cheques or cards paid into your bank, choose the bank.') + '</div></div>'
        + '<label class="pmm-check"><input type="checkbox" id="pmm-ref"' + (!m || m.ref ? ' checked' : '') + '> Ask for a transaction number</label>',
      footer: (m && !this.isUsed(m) ? '<button class="btn-danger" onclick="PayMethods.remove(\'' + m.id + '\')">Delete</button>' : '')
        + '<button class="btn-ghost" onclick="PayMethods.open()">Back</button>'
        + '<button class="btn-primary" style="flex:1" onclick="PayMethods.save(\'' + (m ? m.id : '') + '\')">Save</button>',
    });
    Utils.get('pmm-name').value = m ? m.name : '';
  },
  // Why this name can't be used, or ''
  nameError: function(name, id) {
    var n = name.toLowerCase();
    if (!name) return 'Enter a name';
    if (/[<>"\\]/.test(name)) return 'The name can\'t contain < > " or \\';
    if (this.BUILT_IN.some(function(b) { return b.toLowerCase() === n; })) return name + ' is already in the app. Turn it on in the list instead.';
    var other = DB.payMethod(name);
    if (other && other.id !== id) return other.name.toLowerCase() === n ? 'You already have ' + other.name : name + ' is the earlier name of ' + other.name + '. Choose another name.';
    return '';
  },
  save: function(id) {
    if (!this._allowed()) return;
    var name = (Utils.val('pmm-name') || '').replace(/\s+/g, ' ').trim(), acc = Utils.val('pmm-acc'), ref = !!Utils.get('pmm-ref').checked;
    var err = this.nameError(name, id);
    if (!err && !id && !acc && DB.getCashAccounts().some(function(a) { return a.name.toLowerCase() === name.toLowerCase(); })) {
      err = 'You already have an account called ' + name + '. Choose it under "Where the money goes".';
    }
    if (err) { var e = Utils.get('pmm-err'); e.textContent = err; e.classList.remove('hidden'); return; }
    if (id) {
      // The balance made for this method is renamed with it
      var was = DB.payMethods().find(function(x) { return x.id === id; }), list = DB.getCashAccounts();
      if (was && was.name !== name && !list.some(function(a) { return a.name.toLowerCase() === name.toLowerCase(); })) {
        DB.saveSettings({ cashAccounts: list.map(function(a) {
          return a.id === was.account && a.type === 'other' && a.name === was.name ? Object.assign({}, a, { name: name }) : a;
        }) });
      }
      this._put(id, function(m) {
        if (m.name !== name) {   // sales saved under the earlier name still belong to it
          m.aka = (m.aka || []).concat(m.name).filter(function(x, i, a) { return x.toLowerCase() !== name.toLowerCase() && a.indexOf(x) === i; });
          m.name = name;
        }
        m.account = acc; m.ref = ref;
      });
    } else {
      var set = {};
      if (!acc) {
        acc = Utils.uid('ACC');
        set.cashAccounts = DB.getCashAccounts().concat({ id: acc, name: name, type: 'other' });
      }
      set.payMethods = DB.payMethods().concat({ id: Utils.uid('PM'), name: name, account: acc, ref: ref });
      DB.saveSettings(set);
    }
    Toast.show(name + ' saved ✓', 'ok');
    this._changed();
  },
  remove: function(id) {
    if (!this._allowed()) return;
    var m = DB.payMethods().find(function(x) { return x.id === id; });
    if (!m) { this.open(); return; }
    if (this.isUsed(m)) { Toast.show(m.name + ' is used on sales. Turn it off instead.', 'warn'); return; }
    if (!confirm('Delete ' + m.name + '? It has not been used on any sale.')) return;
    DB.saveSettings({ payMethods: DB.payMethods().filter(function(x) { return x.id !== id; }) });
    if (SalesMethods.sel === id) SalesMethods.sel = '';
    Toast.show(m.name + ' deleted', 'warn');
    this._changed();
  },
};
