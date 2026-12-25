/* === cash.js ===
   Cash accounts: the Cash drawer, Mobile Money and the Bank. Shows what should be in each one,
   every money movement in and out, and records what has no other home in the app:
   opening balances, transfers (e.g. taking drawer cash to the bank), owner money in / out
   and count adjustments. How balances are worked out: see "Cash accounts" in assets/js/database.js. */
var Cash = {
  acc: 'all',     // account shown in the ledger
  days: 30,       // how far back the ledger goes

  // ── Small helper other screens use ──────────────────────────────────────
  select: function(elId, selected, extra) {
    var sel = selected || DB.drawerAccount();
    return '<select class="fi" id="'+elId+'"'+(extra||'')+'>'
      + DB.getCashAccounts().map(function(a){
          return '<option value="'+Utils.esc(a.id)+'"'+(a.id===sel?' selected':'')+'>'+Utils.esc(a.name)+'</option>';
        }).join('') + '</select>';
  },
  _icon: function(type) { return type === 'bank' ? '🏦' : type === 'momo' ? '📱' : type === 'other' ? '💳' : '💵'; },
  _cur: function() { return DB.getSettings().currency || '$'; },

  // ── Page ────────────────────────────────────────────────────────────────
  render: function() {
    var pg = Utils.get('pg-cash');
    if (!pg) return;
    var cur = Cash._cur(), accs = DB.getCashAccounts();

    if (!DB.cashReady()) {
      pg.innerHTML = '<div class="page-header"><div><div class="page-title">Cash Accounts</div>'
        + '<div class="page-sub">Cash drawer, Mobile Money, Bank</div></div></div>'
        + '<div class="sec"><div class="card card-body" style="line-height:1.6">'
        + '<div style="font-size:15px;font-weight:800;color:var(--t1);margin-bottom:6px">Know where your money is</div>'
        + '<div style="font-size:13px;color:var(--t2)">SmartStock will keep a running balance for each place you hold money. '
        + 'Sales and customer payments go in; expenses, salaries and supplier payments come out — each to the account that matches how it was paid.</div>'
        + '<ul style="font-size:13px;color:var(--t2);margin:10px 0 0 18px">'
        + '<li>Count what you have in each account today and enter it below.</li>'
        + '<li>Only money moved from that day on is counted.</li>'
        + '<li>Taking cash to the bank, or the owner putting in / taking out money, is recorded here.</li>'
        + '</ul></div></div>'
        + '<div class="sec"><div class="sec-title">Opening balances</div><div class="card card-body">'
        + '<div class="fg"><label class="fl">Start date</label><input class="fi" id="cs-start" type="date" value="'+Utils.today()+'"></div>'
        + accs.map(function(a){
            return '<div class="fg"><label class="fl">'+Cash._icon(a.type)+' '+Utils.esc(a.name)+' — amount at the start of that day</label>'
              + '<input class="fi" id="cs-open-'+Utils.esc(a.id)+'" type="number" step="0.01" placeholder="0.00"></div>';
          }).join('')
        + '<button class="btn-primary" style="margin-top:6px" onclick="Cash.saveSetup()">Start tracking</button>'
        + '</div></div>';
      return;
    }

    var bal = DB.cashBalances(), total = 0;
    accs.forEach(function(a){ total += bal[a.id] || 0; });
    var today = Utils.today(), tin = 0, tout = 0;
    DB.cashLedger().forEach(function(l){
      if (l.date !== today || l.kind === 'transfer') return;
      if (l.amount > 0) tin += l.amount; else tout -= l.amount;
    });

    var head = '<div class="page-header">'
      + '<div><div class="page-title">Cash Accounts</div>'
      + '<div class="page-sub">Tracking since '+Utils.date(DB.cashStart())+'</div></div>'
      + '<div class="page-actions">'
      + '<button class="btn-primary btn-sm" onclick="Cash.openTransfer()">⇄ Transfer</button>'
      + '<button class="btn-ghost btn-sm" onclick="Cash.openOwner()">Owner in / out</button>'
      + '<button class="btn-ghost btn-sm" onclick="Cash.openCount()">Count</button>'
      + '</div></div>';

    var kpis = '<div class="sec"><div class="kpi-grid">'
      + accs.map(function(a){
          var b = bal[a.id] || 0;
          return '<div class="kpi" style="--kc:'+(b<0?'var(--er)':'var(--g)')+';--kibg:var(--gb);cursor:pointer" onclick="Cash.acc=\''+Utils.esc(a.id)+'\';Cash._renderLedger()">'
            + '<div class="kpi-icon">'+Cash._icon(a.type)+'</div>'
            + '<div class="kpi-label">'+Utils.esc(a.name)+'</div>'
            + '<div class="kpi-value" style="font-size:20px">'+Utils.cur(b, cur)+'</div>'
            + '<div class="kpi-sub">should be there now</div></div>';
        }).join('')
      + '<div class="kpi" style="--kc:var(--in);--kibg:var(--inb)"><div class="kpi-icon">Σ</div>'
      + '<div class="kpi-label">All accounts</div><div class="kpi-value" style="font-size:20px">'+Utils.cur(total, cur)+'</div>'
      + '<div class="kpi-sub">Today: +'+Utils.cur(tin, cur)+' in · −'+Utils.cur(tout, cur)+' out</div></div>'
      + '</div></div>';

    pg.innerHTML = head + kpis
      + '<div class="sec"><div class="sec-title">📒 Money in and out</div>'
      + '<div class="form-row" style="margin-bottom:8px">'
      + '<div class="fg" style="margin:0"><select class="fi" id="cs-acc" onchange="Cash.acc=this.value;Cash._renderLedger()">'
      + '<option value="all">All accounts</option>'
      + accs.map(function(a){ return '<option value="'+Utils.esc(a.id)+'">'+Utils.esc(a.name)+'</option>'; }).join('')
      + '</select></div>'
      + '<div class="fg" style="margin:0"><select class="fi" id="cs-days" onchange="Cash.days=parseInt(this.value);Cash._renderLedger()">'
      + [[1,'Today'],[7,'Last 7 days'],[30,'Last 30 days'],[90,'Last 90 days'],[0,'Since the start']].map(function(o){
          return '<option value="'+o[0]+'"'+(o[0]===Cash.days?' selected':'')+'>'+o[1]+'</option>';
        }).join('')
      + '</select></div></div>'
      + '<div class="card" id="cs-ledger" style="overflow-x:auto"></div></div>'
      + '<div class="sec"><div class="sec-title">⚙️ Accounts</div><div class="card">'
      + accs.map(function(a){
          return '<div class="list-item"><div class="list-icon" style="background:var(--gb)">'+Cash._icon(a.type)+'</div>'
            + '<div class="list-info"><div class="list-name">'+Utils.esc(a.name)+'</div>'
            + '<div class="list-meta">'+({cash:'Cash — counted at daily closing',momo:'Mobile Money payments',bank:'Bank transfers, cheques, cards',other:'Added payment method'}[a.type]||'')+'</div></div>'
            + '<div class="list-right"><button class="btn-ghost btn-sm btn-icon" onclick="Cash.openAccount(\''+Utils.esc(a.id)+'\')">✏️</button></div></div>';
        }).join('')
      + '<div style="padding:10px"><button class="btn-ghost btn-sm" onclick="Cash.openAccount()">＋ Account</button></div>'
      + '</div></div><div style="height:40px"></div>';
    Cash._renderLedger();
  },

  _renderLedger: function() {
    var el = Utils.get('cs-ledger'); if (!el) return;
    var sel = Utils.get('cs-acc'); if (sel) sel.value = Cash.acc;
    var cur = Cash._cur(), acc = Cash.acc;
    var from = '';
    if (Cash.days) { var d = new Date(Utils.today() + 'T00:00:00'); d.setDate(d.getDate() - (Cash.days - 1)); from = d.toISOString().slice(0, 10); }
    var run = 0, rows = [];
    DB.cashLedger().forEach(function(l){
      if (acc !== 'all' && l.account !== acc) return;
      if (acc === 'all' && l.kind === 'transfer') { run += l.amount; return; }   // between own accounts: no change to the total
      run = Math.round((run + l.amount) * 100) / 100;
      if (!from || l.date >= from) rows.push({ l: l, bal: run });
    });
    if (!rows.length) { el.innerHTML = '<div class="empty" style="padding:20px"><div class="empty-icon">📒</div><div class="empty-title">Nothing in this period</div></div>'; return; }
    var th = 'padding:9px 10px;font-size:11px;color:var(--t3);text-transform:uppercase;letter-spacing:.04em;text-align:right;white-space:nowrap';
    var td = 'padding:9px 10px;font-size:13px;text-align:right;font-family:var(--fm);border-top:1px solid var(--bd);white-space:nowrap';
    var own = { opening: 1, transfer: 1, owner: 1, adjustment: 1 };
    el.innerHTML = '<table style="width:100%;border-collapse:collapse"><thead><tr>'
      + '<th style="'+th+';text-align:left">Date</th><th style="'+th+';text-align:left">What</th>'
      + (acc === 'all' ? '<th style="'+th+';text-align:left">Account</th>' : '')
      + '<th style="'+th+'">In</th><th style="'+th+'">Out</th><th style="'+th+'">Balance</th><th style="'+th+'"></th></tr></thead><tbody>'
      + rows.reverse().slice(0, 400).map(function(r){
          var l = r.l;
          return '<tr><td style="'+td+';text-align:left">'+Utils.date(l.date)+'</td>'
            + '<td style="'+td+';text-align:left;font-family:inherit;color:var(--t1);white-space:normal">'+Utils.esc(l.label)+'</td>'
            + (acc === 'all' ? '<td style="'+td+';text-align:left;font-family:inherit;color:var(--t2)">'+Utils.esc(DB.cashAccountName(l.account))+'</td>' : '')
            + '<td style="'+td+';color:var(--g)">'+(l.amount > 0 ? Utils.cur(l.amount, cur) : '')+'</td>'
            + '<td style="'+td+';color:var(--er)">'+(l.amount < 0 ? Utils.cur(-l.amount, cur) : '')+'</td>'
            + '<td style="'+td+';font-weight:700;color:'+(r.bal<0?'var(--er)':'var(--t1)')+'">'+Utils.cur(r.bal, cur)+'</td>'
            + '<td style="'+td+'">'+(own[l.kind] ? '<button class="btn-ghost btn-sm btn-icon" title="Remove this entry" onclick="Cash.removeEntry(\''+Utils.esc(l.ref)+'\')">🗑</button>' : '')+'</td></tr>';
        }).join('')
      + '</tbody></table>';
  },

  // ── Setup ───────────────────────────────────────────────────────────────
  saveSetup: function() {
    var start = Utils.val('cs-start') || Utils.today();
    if (start > Utils.today()) { Toast.show('Start date cannot be in the future', 'err'); return; }
    var accs = DB.getCashAccounts();
    DB.saveSettings({ cashStart: start, cashAccounts: accs });
    accs.forEach(function(a){
      var v = parseFloat(Utils.val('cs-open-' + a.id)) || 0;
      if (v) DB.addCashEntry({ type: 'opening', account: a.id, amount: v, date: start });
    });
    Toast.show('Cash accounts started ✓', 'ok');
    Cash.render();
  },

  // ── Transfer between accounts (e.g. deposit drawer cash at the bank) ────
  openTransfer: function() {
    var accs = DB.getCashAccounts();
    var bank = accs.find(function(a){ return a.type === 'bank'; });
    Modal.open({
      title: '⇄ Move money between accounts', barColor: 'var(--in)',
      body: '<div class="form-row">'
        + '<div class="fg"><label class="fl">From</label>' + Cash.select('ct-from', DB.drawerAccount()) + '</div>'
        + '<div class="fg"><label class="fl">To</label>' + Cash.select('ct-to', bank ? bank.id : accs[accs.length - 1].id) + '</div></div>'
        + '<div class="form-row">'
        + '<div class="fg"><label class="fl">Amount *</label><input class="fi" id="ct-amt" type="number" step="0.01" placeholder="0.00"></div>'
        + '<div class="fg"><label class="fl">Date</label><input class="fi" id="ct-date" type="date" value="'+Utils.today()+'"></div></div>'
        + '<div class="fg"><label class="fl">Note</label><input class="fi" id="ct-note" placeholder="e.g. Deposit slip 1234"></div>',
      footer: '<button class="btn-ghost" onclick="Modal.close()">Cancel</button>'
        + '<button class="btn-primary" style="flex:1" onclick="Cash.saveTransfer()">Save</button>',
    });
  },
  saveTransfer: function() {
    var from = Utils.val('ct-from'), to = Utils.val('ct-to'), amt = parseFloat(Utils.val('ct-amt')) || 0;
    var date = Utils.val('ct-date') || Utils.today();
    if (from === to) { Toast.show('Choose two different accounts', 'err'); return; }
    if (!(amt > 0)) { Toast.show('Enter the amount', 'err'); return; }
    if (!Cash._dateOk(date)) return;
    DB.addCashEntry({ type: 'transfer', from: from, to: to, amount: amt, date: date, note: Utils.val('ct-note') });
    Modal.close(); Toast.show('Transfer saved ✓', 'ok'); Cash.render();
  },

  // ── Owner puts money in / takes money out ───────────────────────────────
  openOwner: function() {
    Modal.open({
      title: 'Owner money in / out', barColor: 'var(--in)',
      body: '<div class="form-row">'
        + '<div class="fg"><label class="fl">Type</label><select class="fi" id="co-type">'
        + '<option value="owner_out">Owner took money out</option><option value="owner_in">Owner put money in</option></select></div>'
        + '<div class="fg"><label class="fl">Account</label>' + Cash.select('co-acc') + '</div></div>'
        + '<div class="form-row">'
        + '<div class="fg"><label class="fl">Amount *</label><input class="fi" id="co-amt" type="number" step="0.01" placeholder="0.00"></div>'
        + '<div class="fg"><label class="fl">Date</label><input class="fi" id="co-date" type="date" value="'+Utils.today()+'"></div></div>'
        + '<div class="fg"><label class="fl">Note</label><input class="fi" id="co-note" placeholder="What was it for?"></div>'
        + '<div style="font-size:11px;color:var(--t3)">This is not a business expense and does not change profit.</div>',
      footer: '<button class="btn-ghost" onclick="Modal.close()">Cancel</button>'
        + '<button class="btn-primary" style="flex:1" onclick="Cash.saveOwner()">Save</button>',
    });
  },
  saveOwner: function() {
    var amt = parseFloat(Utils.val('co-amt')) || 0, date = Utils.val('co-date') || Utils.today();
    if (!(amt > 0)) { Toast.show('Enter the amount', 'err'); return; }
    if (!Cash._dateOk(date)) return;
    DB.addCashEntry({ type: Utils.val('co-type'), account: Utils.val('co-acc'), amount: amt, date: date, note: Utils.val('co-note') });
    Modal.close(); Toast.show('Saved ✓', 'ok'); Cash.render();
  },

  // ── Count an account and record the difference ──────────────────────────
  openCount: function(accId) {
    var a = accId || DB.drawerAccount();
    Modal.open({
      title: 'Count an account', barColor: 'var(--wa)',
      body: '<div class="fg"><label class="fl">Account</label>' + Cash.select('cc-acc', a, ' onchange="Cash._countHint()"') + '</div>'
        + '<div class="fg"><label class="fl">Amount counted now *</label><input class="fi" id="cc-amt" type="number" step="0.01" placeholder="0.00" oninput="Cash._countHint()"></div>'
        + '<div class="fg"><label class="fl">Note</label><input class="fi" id="cc-note" placeholder="Reason for the difference, if known"></div>'
        + '<div id="cc-hint" style="font-size:13px;color:var(--t2)"></div>',
      footer: '<button class="btn-ghost" onclick="Modal.close()">Cancel</button>'
        + '<button class="btn-primary" style="flex:1" onclick="Cash.saveCount()">Record the difference</button>',
    });
    Cash._countHint();
  },
  _countHint: function() {
    var el = Utils.get('cc-hint'); if (!el) return;
    var cur = Cash._cur(), acc = Utils.val('cc-acc'), exp = DB.cashBalances()[acc] || 0;
    var v = Utils.val('cc-amt');
    var diff = v === '' ? null : Math.round(((parseFloat(v) || 0) - exp) * 100) / 100;
    el.innerHTML = 'Should be there: <b>' + Utils.cur(exp, cur) + '</b>'
      + (diff === null ? '' : diff === 0 ? ' · <b style="color:var(--g)">Matches ✓</b>'
        : ' · <b style="color:' + (diff < 0 ? 'var(--er)' : 'var(--wa)') + '">' + (diff < 0 ? 'Short ' : 'Over ') + Utils.cur(Math.abs(diff), cur) + '</b>');
  },
  saveCount: function() {
    var acc = Utils.val('cc-acc'), v = Utils.val('cc-amt');
    if (v === '') { Toast.show('Enter the amount you counted', 'err'); return; }
    var diff = Math.round(((parseFloat(v) || 0) - (DB.cashBalances()[acc] || 0)) * 100) / 100;
    if (!diff) { Modal.close(); Toast.show('Matches — nothing to record ✓', 'ok'); return; }
    if (!DB.needOpenDay(Utils.today())) return;
    DB.addCashEntry({ type: 'adjustment', account: acc, amount: diff, date: Utils.today(), note: Utils.val('cc-note') || (diff < 0 ? 'Short at count' : 'Over at count') });
    Modal.close(); Toast.show('Difference recorded ✓', 'ok'); Cash.render();
  },

  // ── Accounts ────────────────────────────────────────────────────────────
  openAccount: function(id) {
    var a = id ? DB.getCashAccounts().find(function(x){ return x.id === id; }) : null;
    Modal.open({
      title: a ? 'Rename account' : 'Add account', barColor: 'var(--g)',
      body: '<div class="fg"><label class="fl">Name *</label><input class="fi" id="ca-name" value="'+Utils.esc(a ? a.name : '')+'" placeholder="e.g. Ecobank USD"></div>'
        + (a ? '' : '<div class="fg"><label class="fl">Kind</label><select class="fi" id="ca-type">'
          + '<option value="bank">Bank</option><option value="momo">Mobile Money</option><option value="cash">Cash</option></select>'
          + '<div style="font-size:11px;color:var(--t3);margin-top:4px">Payments are matched to the first account of their kind; you can pick any account on expenses.</div></div>'
          + '<div class="fg"><label class="fl">Amount in it today</label><input class="fi" id="ca-open" type="number" step="0.01" placeholder="0.00"></div>'),
      footer: '<button class="btn-ghost" onclick="Modal.close()">Cancel</button>'
        + '<button class="btn-primary" style="flex:1" onclick="Cash.saveAccount(\''+(a ? Utils.esc(a.id) : '')+'\')">Save</button>',
    });
  },
  saveAccount: function(id) {
    var name = (Utils.val('ca-name') || '').trim();
    if (!name) { Toast.show('Enter a name', 'err'); return; }
    var accs = DB.getCashAccounts().map(function(x){ return Object.assign({}, x); });
    if (accs.some(function(x){ return x.id !== id && x.name.toLowerCase() === name.toLowerCase(); })) { Toast.show('That name is already used', 'err'); return; }
    if (id) {
      accs.forEach(function(x){ if (x.id === id) x.name = name; });
      DB.saveSettings({ cashAccounts: accs });
    } else {
      var nid = Utils.uid('ACC');
      accs.push({ id: nid, name: name, type: Utils.val('ca-type') || 'bank' });
      DB.saveSettings({ cashAccounts: accs });
      var open = parseFloat(Utils.val('ca-open')) || 0;
      if (open) DB.addCashEntry({ type: 'opening', account: nid, amount: open, date: Utils.today() });
    }
    Modal.close(); Toast.show('Saved ✓', 'ok'); Cash.render();
  },

  removeEntry: function(id) {
    var ce = DB.getCashEntries().find(function(x){ return x.id === id; });
    if (ce && !ce.closingId && !DB.needOpenDay(ce.date)) return;
    if (!confirm('Remove this entry? The balance will be worked out again without it.')) return;
    DB.deleteCashEntry(id);
    Toast.show('Removed', 'ok'); Cash.render();
  },

  _dateOk: function(date) {
    if (!DB.needOpenDay(date)) return false;
    if (date < DB.cashStart()) { Toast.show('Date is before tracking started (' + Utils.date(DB.cashStart()) + ')', 'err'); return false; }
    return true;
  },
};
