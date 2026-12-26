/* === shipments.js ===
   Shipments (containers / imports) and landed costs, shown as a tab in Supply.
   A shipment groups the deliveries that came in it with the costs of bringing them in
   (freight, duty, clearing, transport …). Each cost is either a bill to pay later (it goes to
   that supplier's balance) or paid now from a cash account. "Apply" spreads the costs over the
   items and raises their cost price. How: see "Shipments" in assets/js/database.js. */
var Shipments = {
  _sh: null,        // shipment being edited
  KINDS: ['Freight', 'Customs duty', 'Clearing agent', 'Port charges', 'Transport', 'Insurance', 'Other'],

  _cur: function() { return DB.getSettings().currency || '$'; },
  _usd: function(c) {
    var a = parseFloat(c.amount) || 0;
    return Math.round((c.currency === 'LRD' ? a / (parseFloat(c.rate) || DB.lrdRate()) : a) * 100) / 100;
  },
  _goods: function(sh) {
    var grns = DB.getGRNs();
    return (sh.grnIds || []).reduce(function(a, id){ var g = grns.find(function(x){ return x.id === id; }); return a + (g ? parseFloat(g.total) || 0 : 0); }, 0);
  },
  _badge: function(sh) {
    return sh.status === 'applied'
      ? '<span class="badge" style="background:var(--okb);color:var(--ok);font-size:9px;font-weight:800;padding:2px 7px;border-radius:20px">APPLIED</span>'
      : '<span class="badge" style="background:var(--wab);color:var(--wa);font-size:9px;font-weight:800;padding:2px 7px;border-radius:20px">OPEN</span>';
  },

  // ── List (Supply → Shipments tab) ───────────────────────────────────────
  renderList: function(el) {
    var cur = Shipments._cur(), list = DB.getShipments();
    var intro = '<div class="sec"><div class="card card-body" style="font-size:13px;color:var(--t2);line-height:1.6">'
      + '<b style="color:var(--t1)">Containers and imports.</b> Receive the goods as usual under <b>Received (GRN)</b>, then make a shipment here: '
      + 'tick the deliveries that came in the container and add what it cost to bring them in (freight, duty, clearing, transport). '
      + '<b>Apply</b> spreads those costs over the items so their cost price — and your profit figures — include them.</div></div>';
    if (!list.length) {
      el.innerHTML = intro + '<div class="sec"><div class="empty"><div class="empty-icon">🚢</div><div class="empty-title">No shipments yet</div>'
        + '<div class="empty-action"><button class="btn-primary btn-sm" onclick="Shipments.openEdit()">＋ New Shipment</button></div></div></div>';
      return;
    }
    el.innerHTML = intro + '<div class="sec"><div class="card">' + list.map(function(sh){
      var goods = Shipments._goods(sh), costs = DB.shipmentCostTotal(sh);
      return '<div class="list-item" onclick="Shipments.view(\'' + sh.id + '\')">'
        + '<div class="list-icon" style="background:var(--inb)">🚢</div>'
        + '<div class="list-info"><div class="list-name">' + Utils.esc(sh.ref || sh.id) + '</div>'
        + '<div class="list-meta">' + Utils.date(sh.date) + (sh.supplier ? ' · ' + Utils.esc(sh.supplier) : '') + ' · ' + (sh.grnIds || []).length + ' deliveries</div>'
        + '<div class="list-meta" style="font-size:10px;color:var(--t3)">Goods ' + Utils.cur(goods, cur) + ' + costs ' + Utils.cur(costs, cur)
        + (goods ? ' (+' + (costs / goods * 100).toFixed(1) + '%)' : '') + '</div></div>'
        + '<div class="list-right"><div class="list-val">' + Utils.cur(goods + costs, cur) + '</div>' + Shipments._badge(sh)
        + (sh.status !== 'applied' ? '<div class="list-actions">' + Supply._rowBtns('Shipments.openEdit(\'' + sh.id + '\')', 'Shipments.remove(\'' + sh.id + '\')') + '</div>' : '')
        + '</div></div>';
    }).join('') + '</div></div>';
  },

  // ── New / edit ──────────────────────────────────────────────────────────
  openEdit: function(id) {
    var src = id ? DB.getShipment(id) : null;
    if (src && src.status === 'applied') { Shipments.view(id); return; }
    Shipments._sh = src ? JSON.parse(JSON.stringify(src))
      : { ref: '', supplier: '', supplierId: '', date: Utils.today(), method: 'value', grnIds: [], costs: [], notes: '', status: 'open' };
    var sh = Shipments._sh;
    var supps = DB.getSuppliers();
    Modal.open({
      title: src ? 'Edit shipment' : '🚢 New shipment', barColor: 'var(--in)',
      body: '<div class="form-row">'
        + '<div class="fg"><label class="fl">Container / reference *</label><input class="fi" id="sh-ref" value="' + Utils.esc(sh.ref) + '" placeholder="e.g. MSKU 123456-7"></div>'
        + '<div class="fg"><label class="fl">Arrival date</label><input class="fi" id="sh-date" type="date" value="' + Utils.esc(sh.date) + '"></div></div>'
        + '<div class="form-row">'
        + '<div class="fg"><label class="fl">Overseas supplier</label><select class="fi" id="sh-supp"><option value="">—</option>'
        + supps.map(function(s){ return '<option value="' + s.id + '"' + (s.id === sh.supplierId ? ' selected' : '') + '>' + Utils.esc(s.name) + '</option>'; }).join('') + '</select></div>'
        + '<div class="fg"><label class="fl">Spread costs by</label><select class="fi" id="sh-method" onchange="Shipments._sh.method=this.value;Shipments._renderPreview()">'
        + '<option value="value"' + (sh.method !== 'qty' ? ' selected' : '') + '>Value of goods</option>'
        + '<option value="qty"' + (sh.method === 'qty' ? ' selected' : '') + '>Number of units</option></select></div></div>'
        + '<div class="fl" style="margin:4px 0 6px">Deliveries in this shipment</div><div id="sh-grns"></div>'
        + '<div class="fl" style="margin:12px 0 6px">Costs of bringing it in</div><div id="sh-costs"></div>'
        + '<button class="btn-ghost btn-sm" style="margin:6px 0 12px" onclick="Shipments.addCost()">＋ Add a cost</button>'
        + '<div class="fg"><label class="fl">Notes</label><input class="fi" id="sh-notes" value="' + Utils.esc(sh.notes || '') + '"></div>'
        + '<div id="sh-preview"></div>',
      footer: '<button class="btn-ghost" onclick="Modal.close()">Cancel</button>'
        + '<button class="btn-primary" style="flex:1" onclick="Shipments.save()">💾 Save shipment</button>',
    });
    Shipments._renderGRNs(); Shipments._renderCosts(); Shipments._renderPreview();
  },

  _renderGRNs: function() {
    var el = Utils.get('sh-grns'); if (!el) return;
    var sh = Shipments._sh, cur = Shipments._cur();
    var list = DB.freeGRNs(sh.id);
    if (!list.length) {
      el.innerHTML = '<div style="background:var(--wab);border-radius:var(--r10);padding:12px;font-size:13px;color:var(--t1)">'
        + 'No deliveries to add. Receive the container goods first under <b>Supply → Received (GRN)</b>, then come back.</div>';
      return;
    }
    el.innerHTML = '<div class="card" style="max-height:220px;overflow:auto">' + list.map(function(g){
      var on = sh.grnIds.indexOf(g.id) > -1;
      return '<label class="list-item" style="cursor:pointer"><input type="checkbox" ' + (on ? 'checked ' : '')
        + 'onchange="Shipments._toggleGRN(\'' + g.id + '\',this.checked)" style="width:18px;height:18px;margin-right:10px">'
        + '<div class="list-info"><div class="list-name">' + g.id + ' · ' + Utils.esc(g.supplier || '') + ' · ' + Utils.date(g.date) + '</div>'
        + '<div class="list-meta">' + (g.items || []).map(function(i){ return Utils.esc(i.name) + ' ×' + i.receivedQty; }).join(', ') + (g.deliveryRef ? ' · ' + Utils.esc(g.deliveryRef) : '') + '</div></div>'
        + '<div class="list-right"><div class="list-val">' + Utils.cur(g.total, cur) + '</div></div></label>';
    }).join('') + '</div>';
  },
  _toggleGRN: function(id, on) {
    var a = Shipments._sh.grnIds, i = a.indexOf(id);
    if (on && i < 0) a.push(id); if (!on && i > -1) a.splice(i, 1);
    Shipments._renderPreview();
  },

  addCost: function() {
    Shipments._readCosts();
    Shipments._sh.costs.push({ id: Utils.uid('LC'), kind: 'Freight', payeeId: '', amount: '', currency: 'USD', rate: DB.lrdRate(), how: 'bill', paidFrom: DB.drawerAccount() });
    Shipments._renderCosts(); Shipments._renderPreview();
  },
  removeCost: function(i) { Shipments._readCosts(); Shipments._sh.costs.splice(i, 1); Shipments._renderCosts(); Shipments._renderPreview(); },
  _renderCosts: function() {
    var el = Utils.get('sh-costs'); if (!el) return;
    var cur = Shipments._cur(), supps = DB.getSuppliers();
    var costs = Shipments._sh.costs;
    if (!costs.length) { el.innerHTML = '<div style="font-size:12px;color:var(--t3)">No costs yet.</div>'; return; }
    el.innerHTML = costs.map(function(c, i){
      if (c.billId || c.entryId) {     // already recorded: shown, not edited here
        return '<div class="card card-body" style="margin-bottom:6px;font-size:13px;display:flex;justify-content:space-between;gap:8px">'
          + '<span><b>' + Utils.esc(c.kind) + '</b>' + (c.payee ? ' · ' + Utils.esc(c.payee) : '')
          + '<br><span style="font-size:11px;color:var(--t3)">' + (c.billId ? 'Bill ' + c.billId + ' (pay under Supplier Bills)' : 'Paid from ' + Utils.esc(DB.cashAccountName(c.paidFrom))) + '</span></span>'
          + '<span style="font-family:var(--fm);font-weight:700">' + (c.currency === 'LRD' ? 'L$' + (parseFloat(c.amount) || 0).toFixed(2) + ' = ' : '') + Utils.cur(c.amountUsd, cur) + '</span></div>';
      }
      var p = 'Shipments._costChanged()';
      return '<div class="card card-body" style="margin-bottom:6px">'
        + '<div class="form-row" style="margin:0">'
        + '<div class="fg" style="margin:0 0 6px"><select class="fi" id="lc-kind-' + i + '">' + Shipments.KINDS.map(function(k){ return '<option' + (k === c.kind ? ' selected' : '') + '>' + k + '</option>'; }).join('') + '</select></div>'
        + '<div class="fg" style="margin:0 0 6px"><input class="fi" id="lc-amt-' + i + '" type="number" step="0.01" min="0" placeholder="Amount" value="' + Utils.esc(c.amount) + '" oninput="' + p + '"></div>'
        + '<div class="fg" style="margin:0 0 6px;max-width:90px"><select class="fi" id="lc-cur-' + i + '" onchange="' + p + '"><option' + (c.currency !== 'LRD' ? ' selected' : '') + '>USD</option><option' + (c.currency === 'LRD' ? ' selected' : '') + '>LRD</option></select></div>'
        + '<button class="btn-ghost btn-sm btn-icon" title="Remove" onclick="Shipments.removeCost(' + i + ')">✕</button></div>'
        + '<div class="form-row" style="margin:0">'
        + '<div class="fg" style="margin:0"><select class="fi" id="lc-how-' + i + '" onchange="' + p + '">'
        + '<option value="bill"' + (c.how !== 'paid' ? ' selected' : '') + '>Bill — pay later</option><option value="paid"' + (c.how === 'paid' ? ' selected' : '') + '>Already paid</option></select></div>'
        + (c.how === 'paid'
          ? '<div class="fg" style="margin:0">' + Cash.select('lc-from-' + i, c.paidFrom) + '</div>'
          : '<div class="fg" style="margin:0"><select class="fi" id="lc-payee-' + i + '"><option value="">Who sends the bill? *</option>'
            + supps.map(function(s){ return '<option value="' + s.id + '"' + (s.id === c.payeeId ? ' selected' : '') + '>' + Utils.esc(s.name) + '</option>'; }).join('') + '</select></div>')
        + '</div>'
        + (c.currency === 'LRD' ? '<div style="font-size:11px;color:var(--t3);margin-top:4px">Rate L$<input id="lc-rate-' + i + '" type="number" step="0.01" value="' + Utils.esc(c.rate || DB.lrdRate()) + '" oninput="' + p + '" style="width:70px;margin:0 4px" class="fi"> per $1 · = ' + Utils.cur(Shipments._usd(c), cur) + '</div>' : '')
        + '</div>';
    }).join('');
  },
  _readCosts: function() {
    Shipments._sh.costs.forEach(function(c, i){
      if (c.billId || c.entryId || !Utils.get('lc-kind-' + i)) return;
      c.kind = Utils.val('lc-kind-' + i);
      c.amount = Utils.val('lc-amt-' + i);
      c.currency = Utils.val('lc-cur-' + i) || 'USD';
      if (Utils.get('lc-rate-' + i)) c.rate = parseFloat(Utils.val('lc-rate-' + i)) || DB.lrdRate();
      c.how = Utils.val('lc-how-' + i) || 'bill';
      if (Utils.get('lc-payee-' + i)) c.payeeId = Utils.val('lc-payee-' + i);
      if (Utils.get('lc-from-' + i)) c.paidFrom = Utils.val('lc-from-' + i);
      c.amountUsd = Shipments._usd(c);
    });
  },
  _costChanged: function() {
    var a = document.activeElement, id = a && a.id, pos = a && a.selectionStart;
    Shipments._readCosts(); Shipments._renderCosts(); Shipments._renderPreview();
    var b = id && Utils.get(id); if (b) { b.focus(); try { if (pos != null) b.setSelectionRange(pos, pos); } catch (e) {} }
  },

  _renderPreview: function() {
    var el = Utils.get('sh-preview'); if (!el) return;
    Shipments._readCosts();
    el.innerHTML = Shipments._allocTable(Shipments._sh, false);
  },
  // Table of how the costs land on each product
  _allocTable: function(sh, applied) {
    var cur = Shipments._cur();
    var lines = applied && sh.allocation ? sh.allocation : DB.shipmentAllocation(sh);
    if (!lines.length) return '';
    var goods = lines.reduce(function(a, l){ return a + l.value; }, 0), costs = DB.shipmentCostTotal(sh);
    var th = 'padding:7px 8px;font-size:10px;color:var(--t3);text-transform:uppercase;text-align:right;white-space:nowrap';
    var td = 'padding:7px 8px;font-size:12px;text-align:right;font-family:var(--fm);border-top:1px solid var(--bd);white-space:nowrap';
    return '<div class="fl" style="margin:12px 0 6px">' + (applied ? 'How the costs were spread' : 'How the costs will be spread') + '</div>'
      + '<div class="card" style="overflow-x:auto"><table style="width:100%;border-collapse:collapse"><thead><tr>'
      + '<th style="' + th + ';text-align:left">Product</th><th style="' + th + '">Units</th><th style="' + th + '">Unit cost</th>'
      + '<th style="' + th + '">+ Landed</th><th style="' + th + '">Landed unit cost</th>' + (applied ? '<th style="' + th + '">Cost price now</th>' : '') + '</tr></thead><tbody>'
      + lines.map(function(l){
          return '<tr><td style="' + td + ';text-align:left;font-family:inherit;font-weight:600;white-space:normal">' + Utils.esc(l.name) + '</td>'
            + '<td style="' + td + '">' + Utils.num(l.qty) + '</td><td style="' + td + '">' + Utils.cur(l.unitCost, cur) + '</td>'
            + '<td style="' + td + ';color:var(--wa)">+' + Utils.cur(l.perUnit, cur) + '</td>'
            + '<td style="' + td + ';font-weight:800;color:var(--g)">' + Utils.cur(l.landedUnit, cur) + '</td>'
            + (applied ? '<td style="' + td + '">' + Utils.cur(l.newCost, cur) + (l.soldQty ? '<div style="font-size:10px;color:var(--t3)">' + Utils.num(l.soldQty) + ' already sold</div>' : '') + '</td>' : '') + '</tr>';
        }).join('')
      + '</tbody></table>'
      + '<div style="padding:8px 10px;font-size:12px;color:var(--t2);border-top:1px solid var(--bd)">Goods ' + Utils.cur(goods, cur) + ' + costs ' + Utils.cur(costs, cur)
      + ' = <b>' + Utils.cur(goods + costs, cur) + '</b>' + (goods ? ' · costs add ' + (costs / goods * 100).toFixed(1) + '%' : '') + '</div></div>';
  },

  save: function() {
    Shipments._readCosts();
    var sh = Shipments._sh;
    sh.ref = (Utils.val('sh-ref') || '').trim();
    sh.date = Utils.val('sh-date') || Utils.today();
    sh.supplierId = Utils.val('sh-supp');
    var supp = DB.getSuppliers().find(function(s){ return s.id === sh.supplierId; });
    sh.supplier = supp ? supp.name : '';
    sh.method = Utils.val('sh-method') || 'value';
    sh.notes = Utils.val('sh-notes');
    if (!sh.ref) { Toast.show('Enter the container or reference', 'err'); return; }
    if (!sh.grnIds.length) { Toast.show('Tick at least one delivery', 'err'); return; }
    var bad = sh.costs.find(function(c){ return !c.billId && !c.entryId && (!(Shipments._usd(c) > 0) || (c.how !== 'paid' && !c.payeeId)); });
    if (bad) { Toast.show(!(Shipments._usd(bad) > 0) ? 'Enter the amount of each cost' : 'Choose who sends the bill for ' + bad.kind, 'err'); return; }

    // Record each new cost: a bill to pay later, or money already paid out of an account
    sh.costs.forEach(function(c){
      if (c.billId || c.entryId) return;
      c.amountUsd = Shipments._usd(c);
      var label = c.kind + ' · ' + sh.ref + (c.currency === 'LRD' ? ' (L$' + (parseFloat(c.amount) || 0).toFixed(2) + ')' : '');
      if (c.how === 'paid') {
        var e = DB.addCashEntry({ type: 'paid_out', account: c.paidFrom || DB.drawerAccount(), amount: c.amountUsd, date: sh.date, label: label });
        c.entryId = e.id;
      } else {
        var p = DB.getSuppliers().find(function(s){ return s.id === c.payeeId; });
        c.payee = p ? p.name : '';
        var b = DB.createBill({ supplier: c.payee, supplierId: c.payeeId, kind: 'other', ref: sh.ref, date: sh.date, total: c.amountUsd, notes: label });
        c.billId = b.id;
      }
    });
    var before = sh.id ? (DB.getShipment(sh.id) || {}).grnIds || [] : [];
    sh = DB.saveShipment(sh);
    before.forEach(function(g){ if (sh.grnIds.indexOf(g) < 0) DB.updateGRN(g, { shipmentId: null }); });
    sh.grnIds.forEach(function(g){ DB.updateGRN(g, { shipmentId: sh.id }); });
    Modal.close(); Toast.show('Shipment saved ✓', 'ok');
    Supply.tab = 'shipments'; Supply.render();
    Shipments.view(sh.id);
  },

  // ── View / apply ────────────────────────────────────────────────────────
  view: function(id) {
    var sh = DB.getShipment(id); if (!sh) return;
    var cur = Shipments._cur(), grns = DB.getGRNs(), applied = sh.status === 'applied';
    Modal.open({
      title: '🚢 ' + Utils.esc(sh.ref || sh.id), sub: Utils.date(sh.date) + (sh.supplier ? ' · ' + Utils.esc(sh.supplier) : ''), barColor: 'var(--in)',
      body: '<div style="margin-bottom:8px">' + Shipments._badge(sh)
        + (applied ? ' <span style="font-size:11px;color:var(--t3)">Applied ' + Utils.date(sh.appliedAt) + (sh.appliedBy ? ' by ' + Utils.esc(sh.appliedBy) : '') + '</span>' : '') + '</div>'
        + '<div class="sec-title" style="margin:6px 0">Deliveries</div><div class="card card-body">'
        + (sh.grnIds || []).map(function(gid){
            var g = grns.find(function(x){ return x.id === gid; }) || { id: gid, total: 0 };
            return '<div class="report-row"><span class="report-label"><a style="color:var(--ok);cursor:pointer" onclick="Modal.close();Supply.viewGRN(\'' + gid + '\')">' + gid + '</a> · ' + Utils.esc(g.supplier || '') + '</span>'
              + '<span class="report-val">' + Utils.cur(g.total, cur) + '</span></div>';
          }).join('') + '</div>'
        + '<div class="sec-title" style="margin:12px 0 6px">Costs</div><div class="card card-body">'
        + ((sh.costs || []).length ? sh.costs.map(function(c){
            return '<div class="report-row"><span class="report-label">' + Utils.esc(c.kind) + (c.payee ? ' · ' + Utils.esc(c.payee) : '')
              + '<span style="font-size:10px;color:var(--t3);margin-left:6px">' + (c.billId ? '<a style="color:var(--ok);cursor:pointer" onclick="Modal.close();Supply.viewBill(\'' + c.billId + '\')">' + c.billId + '</a>' : 'paid · ' + Utils.esc(DB.cashAccountName(c.paidFrom))) + '</span></span>'
              + '<span class="report-val">' + (c.currency === 'LRD' ? '<span style="font-size:10px;color:var(--t3)">L$' + (parseFloat(c.amount) || 0).toFixed(2) + '</span> ' : '') + Utils.cur(c.amountUsd, cur) + '</span></div>';
          }).join('') : '<div style="font-size:12px;color:var(--t3)">No costs added yet</div>') + '</div>'
        + Shipments._allocTable(sh, applied)
        + (applied && sh.soldShare > 0 ? '<div style="font-size:12px;color:var(--t2);margin-top:8px">Some units were sold before the costs were applied; their share, '
          + Utils.cur(sh.soldShare, cur) + ', was booked as an expense (Stock Purchase).</div>' : '')
        + (!applied ? '<div style="font-size:12px;color:var(--t3);margin-top:8px">Apply once all the costs are in. Cost prices change then, and the shipment can no longer be edited.</div>' : ''),
      footer: '<button class="btn-ghost" onclick="Modal.close()">Close</button>'
        + (!applied ? '<button class="btn-danger btn-sm" onclick="Shipments.remove(\'' + sh.id + '\')">🗑</button>'
          + '<button class="btn-ghost" onclick="Modal.close();Shipments.openEdit(\'' + sh.id + '\')">✏️ Edit</button>'
          + '<button class="btn-primary" style="flex:1" onclick="Shipments.apply(\'' + sh.id + '\')">Apply costs</button>' : ''),
    });
  },
  apply: function(id) {
    var sh = DB.getShipment(id); if (!sh) return;
    var costs = DB.shipmentCostTotal(sh);
    if (!(costs > 0)) { Toast.show('Add the costs first', 'err'); return; }
    if (!confirm('Spread ' + Utils.cur(costs, Shipments._cur()) + ' over the items of ' + (sh.ref || sh.id) + ' and update their cost prices? This cannot be undone.')) return;
    DB.applyShipment(id);
    Toast.show('Cost prices updated ✓', 'ok');
    Supply.render(); Shipments.view(id);
  },
  remove: function(id) {
    var sh = DB.getShipment(id); if (!sh) return;
    var n = (sh.costs || []).filter(function(c){ return c.billId || c.entryId; }).length;
    if (!confirm('Delete shipment ' + (sh.ref || sh.id) + '?' + (n ? ' The ' + n + ' cost(s) already recorded (bills / payments) are kept.' : ''))) return;
    DB.deleteShipment(id);
    Modal.close(); Toast.show('Shipment deleted', 'ok'); Supply.render();
  },
};
