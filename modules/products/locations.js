/* === locations.js ===
   Stock locations: the Store and the warehouses. Shows what is where, moves stock between
   locations (transfers) and lets the owner add, rename or remove a location.
   How stock per location is kept: see "Stock locations" in assets/js/database.js. */
var Locations = {
  q: '',
  _tr: [],          // lines of the transfer being prepared: {id, name, qty}

  // ── Small helpers other screens use ─────────────────────────────────────
  select: function(elId, selected, onchange) {
    var sel = selected || DB.mainLocationId();
    return '<select class="fi" id="'+elId+'"'+(onchange?' onchange="'+onchange+'"':'')+'>'
      + DB.getLocations().map(function(l){
          return '<option value="'+Utils.esc(l.id)+'"'+(l.id===sel?' selected':'')+'>'+Utils.esc(l.name)+'</option>';
        }).join('') + '</select>';
  },
  breakdown: function(p) {
    var m = DB.locQty(p);
    return DB.getLocations().map(function(l){ return Utils.esc(l.name)+': '+Utils.num(m[l.id]||0); }).join(' · ');
  },

  // ── Page ────────────────────────────────────────────────────────────────
  render: function() {
    var pg = Utils.get('pg-locations');
    if (!pg) return;
    var locs  = DB.getLocations();
    var cur   = DB.getSettings().currency || '$';
    var prods = DB.getProducts().filter(function(p){ return p.status !== 'inactive'; });
    var multi = locs.length > 1;

    var head = '<div class="page-header">'
      + '<div><div class="page-title">Stock Locations</div>'
      + '<div class="page-sub">'+(multi ? locs.length+' locations · what is where' : 'Store and warehouses')+'</div></div>'
      + '<div class="page-actions">'
      + (multi ? '<button class="btn-primary btn-sm" onclick="Locations.openTransfer()">⇄ Transfer</button>' : '')
      + '<button class="btn-ghost btn-sm" onclick="Locations.openEdit()">＋ Location</button>'
      + '</div></div>';

    if (!multi) {
      pg.innerHTML = head
        + '<div class="sec"><div class="card card-body" style="line-height:1.6">'
        + '<div style="font-size:15px;font-weight:800;color:var(--t1);margin-bottom:6px">Keep stock per location</div>'
        + '<div style="font-size:13px;color:var(--t2)">Right now all your stock counts as one place: <b>'+Utils.esc(locs[0].name)+'</b>. '
        + 'Add your warehouses (for example <b>Warehouse 1</b> and <b>Warehouse 2</b>) and SmartStock will show how much of each product is in each place.</div>'
        + '<ul style="font-size:13px;color:var(--t2);margin:10px 0 0 18px">'
        + '<li>Every invoice says which location the goods leave from.</li>'
        + '<li>Received stock goes into the location you choose.</li>'
        + '<li>Moving goods (e.g. Warehouse 1 → Store) is recorded as a transfer.</li>'
        + '</ul>'
        + '<div style="font-size:12px;color:var(--t3);margin-top:10px">After adding a warehouse, all existing stock is still in '+Utils.esc(locs[0].name)+'. '
        + 'Use <b>Transfer</b> to move what is really in each warehouse there.</div>'
        + '<button class="btn-primary" style="margin-top:14px" onclick="Locations.openEdit()">＋ Add a warehouse</button>'
        + '</div></div>';
      return;
    }

    // Totals per location
    var tot = {}; locs.forEach(function(l){ tot[l.id] = { units: 0, value: 0, items: 0 }; });
    prods.forEach(function(p){
      var m = DB.locQty(p), cost = parseFloat(p.cost) || 0;
      locs.forEach(function(l){
        var n = m[l.id] || 0;
        if (n > 0) { tot[l.id].units += n; tot[l.id].value += n * cost; tot[l.id].items++; }
      });
    });
    var kpis = '<div class="sec"><div class="kpi-grid">' + locs.map(function(l, i){
      return '<div class="kpi" style="--kc:'+(i===0?'var(--g)':'var(--in)')+';--kibg:'+(i===0?'var(--gb)':'var(--inb)')+'">'
        + '<div class="kpi-icon">'+(i===0?'🏪':'🏭')+'</div>'
        + '<div class="kpi-label">'+Utils.esc(l.name)+'</div>'
        + '<div class="kpi-value">'+Utils.num(tot[l.id].units)+'</div>'
        + '<div class="kpi-sub">'+tot[l.id].items+' products'+((typeof Perms === 'undefined' || Perms.can('view_cost_profit')) ? ' · '+Utils.cur(tot[l.id].value, cur)+' at cost' : '')+'</div></div>';
    }).join('') + '</div></div>';

    // Defaults
    var st = DB.getSettings();
    var defaults = '<div class="sec"><div class="card card-body"><div class="form-row" style="margin:0">'
      + '<div class="fg" style="margin:0"><label class="fl">Invoices take stock from</label>'
      + Locations.select('loc-def-sale', st.defaultSaleLocation, "Locations.setDefault('defaultSaleLocation',this.value)") + '</div>'
      + '<div class="fg" style="margin:0"><label class="fl">Received stock goes into</label>'
      + Locations.select('loc-def-recv', st.defaultReceiveLocation, "Locations.setDefault('defaultReceiveLocation',this.value)") + '</div>'
      + '</div><div style="font-size:11px;color:var(--t3);margin-top:6px">These are the starting choice; staff can change it on each invoice or delivery.</div></div></div>';

    pg.innerHTML = head + kpis + defaults
      + '<div class="sec"><div class="sec-title">📦 Stock by location</div>'
      + '<input class="fi" id="loc-q" placeholder="Search product…" value="'+Utils.esc(Locations.q)+'" oninput="Locations.q=this.value;Locations._renderTable()" style="margin-bottom:8px" autocomplete="off">'
      + '<div class="card" id="loc-table" style="overflow-x:auto"></div></div>'
      + '<div class="sec"><div class="sec-title">⇄ Recent transfers</div><div id="loc-transfers"></div></div>'
      + '<div class="sec"><div class="sec-title">⚙️ Locations</div><div class="card">'
      + locs.map(function(l, i){
          return '<div class="list-item"><div class="list-icon" style="background:'+(i===0?'var(--gb)':'var(--inb)')+'">'+(i===0?'🏪':'🏭')+'</div>'
            + '<div class="list-info"><div class="list-name">'+Utils.esc(l.name)+'</div>'
            + '<div class="list-meta">'+(i===0?'Main location — stock not recorded elsewhere is here':Utils.num(tot[l.id].units)+' units')+'</div></div>'
            + '<div class="list-right"><div class="list-actions">'
            + (StaffMode.active()?'':'<button class="btn-ghost btn-sm btn-icon" onclick="Locations.openEdit(\''+Utils.esc(l.id)+'\')">✏️</button>')
            + (i>0&&!StaffMode.active()?'<button class="btn-danger btn-sm btn-icon" onclick="Locations.remove(\''+Utils.esc(l.id)+'\')">🗑</button>':'')
            + '</div></div></div>';
        }).join('')
      + '</div></div><div style="height:40px"></div>';
    Locations._renderTable();
    Locations._renderTransfers();
  },

  _renderTable: function() {
    var el = Utils.get('loc-table'); if (!el) return;
    var locs = DB.getLocations(), q = (Locations.q || '').toLowerCase();
    var prods = DB.getProducts().filter(function(p){
      return p.status !== 'inactive' && (!q || (p.name||'').toLowerCase().indexOf(q) > -1 || (p.sku||'').toLowerCase().indexOf(q) > -1);
    }).sort(function(a, b){ return (a.name||'').localeCompare(b.name||''); });
    if (!prods.length) { el.innerHTML = '<div class="empty" style="padding:20px"><div class="empty-title">No products found</div></div>'; return; }
    var th = 'padding:9px 10px;font-size:11px;color:var(--t3);text-transform:uppercase;letter-spacing:.04em;text-align:right;white-space:nowrap';
    var td = 'padding:9px 10px;font-size:13px;text-align:right;font-family:var(--fm);border-top:1px solid var(--bd)';
    el.innerHTML = '<table style="width:100%;border-collapse:collapse"><thead><tr>'
      + '<th style="'+th+';text-align:left">Product</th>'
      + locs.map(function(l){ return '<th style="'+th+'">'+Utils.esc(l.name)+'</th>'; }).join('')
      + '<th style="'+th+'">Total</th><th style="'+th+'"></th></tr></thead><tbody>'
      + prods.slice(0, 300).map(function(p){
          var m = DB.locQty(p);
          return '<tr><td style="'+td+';text-align:left;font-family:inherit;font-weight:600;color:var(--t1)">'+Utils.esc(p.name)+'</td>'
            + locs.map(function(l){
                var n = m[l.id] || 0;
                return '<td style="'+td+';color:'+(n<0?'var(--er)':n===0?'var(--t3)':'var(--t1)')+'">'+Utils.num(n)+'</td>';
              }).join('')
            + '<td style="'+td+';font-weight:800;color:var(--g)">'+Utils.num(parseFloat(p.qty)||0)+'</td>'
            + '<td style="'+td+'"><button class="btn-ghost btn-sm" onclick="Locations.openTransfer(\''+p.id+'\')">⇄</button></td></tr>';
        }).join('')
      + '</tbody></table>'
      + (prods.length > 300 ? '<div style="padding:10px;font-size:12px;color:var(--t3)">Showing 300 of '+prods.length+' — search to narrow down</div>' : '');
  },

  _renderTransfers: function() {
    var el = Utils.get('loc-transfers'); if (!el) return;
    var groups = {}, order = [];
    DB.getStockMovements().forEach(function(m){
      if (m.type !== 'transfer' || !(m.qty > 0)) return;
      if (!groups[m.refId]) { groups[m.refId] = { note: m.note, date: m.date, by: m.createdBy, lines: [] }; order.push(m.refId); }
      groups[m.refId].lines.push(m);
    });
    if (!order.length) { el.innerHTML = '<div class="card"><div class="empty" style="padding:20px"><div class="empty-icon">⇄</div><div class="empty-title">No transfers yet</div><div class="empty-sub">Moving goods between the Store and warehouses shows here</div></div></div>'; return; }
    el.innerHTML = '<div class="card">' + order.slice(0, 20).map(function(ref){
      var g = groups[ref], units = g.lines.reduce(function(a, m){ return a + m.qty; }, 0);
      return '<div class="list-item"><div class="list-icon" style="background:var(--inb)">⇄</div>'
        + '<div class="list-info"><div class="list-name">'+Utils.esc(g.note||'')+'</div>'
        + '<div class="list-meta">'+g.lines.map(function(m){ return Utils.esc(m.productName)+' ×'+Utils.num(m.qty); }).join(', ')+'</div>'
        + '<div class="list-meta" style="font-size:10px;color:var(--t3)">'+Utils.date(g.date)+(g.by?' · '+Utils.esc(g.by):'')+'</div></div>'
        + '<div class="list-right"><div style="font-size:16px;font-weight:800;color:var(--in)">'+Utils.num(units)+'</div><div style="font-size:10px;color:var(--t3)">units</div></div></div>';
    }).join('') + '</div>';
  },

  setDefault: function(key, val) {
    if (StaffMode.deny()) return;
    var o = {}; o[key] = val; DB.saveSettings(o);
    Toast.show('Saved ✓', 'ok');
  },

  // ── Add / rename / remove a location ────────────────────────────────────
  openEdit: function(id) {
    if (StaffMode.deny()) return;
    var l = id ? DB.getLocations().find(function(x){ return x.id === id; }) : null;
    var n = DB.getLocations().length;
    var suggest = l ? l.name : 'Warehouse ' + n;
    Modal.open({
      title: l ? 'Rename location' : 'Add a location', barColor: 'var(--in)',
      body: '<div class="fg"><label class="fl">Name *</label><input class="fi" id="loc-name" value="'+Utils.esc(suggest)+'" placeholder="e.g. Warehouse 1"></div>'
        + (l ? '' : '<div style="font-size:12px;color:var(--t3)">It starts empty. Use Transfer to move stock into it, or receive a delivery straight into it.</div>'),
      footer: '<button class="btn-ghost" onclick="Modal.close()">Cancel</button>'
        + '<button class="btn-primary" style="flex:1" onclick="Locations.saveEdit('+(l?'\''+Utils.esc(l.id)+'\'':'')+')">✓ Save</button>',
    });
  },
  saveEdit: function(id) {
    if (StaffMode.deny()) return;
    var name = (Utils.val('loc-name') || '').trim();
    if (!name) { Toast.show('Enter a name', 'err'); return; }
    var locs = DB.getLocations().map(function(x){ return Object.assign({}, x); });
    if (locs.some(function(x){ return x.id !== id && x.name.toLowerCase() === name.toLowerCase(); })) { Toast.show('There is already a location called '+name, 'err'); return; }
    if (id) locs.forEach(function(x){ if (x.id === id) x.name = name; });
    else locs.push({ id: Utils.uid('LOC'), name: name });
    DB.saveSettings({ locations: locs });
    Modal.close();
    Toast.show(id ? 'Renamed ✓' : name + ' added ✓', 'ok');
    Locations.render();
  },
  remove: function(id) {
    if (StaffMode.deny()) return;
    var l = DB.getLocations().find(function(x){ return x.id === id; });
    if (!l) return;
    var holding = DB.getProducts().filter(function(p){ return (parseFloat((p.locQty||{})[id])||0) !== 0; });
    if (holding.length) { Toast.show(l.name+' still holds stock of '+holding.length+' product(s). Transfer it out first.', 'err'); return; }
    if (!confirm('Remove the location "'+l.name+'"?')) return;
    DB.getProducts().forEach(function(p){
      if (p.locQty && id in p.locQty) { var lq = Object.assign({}, p.locQty); delete lq[id]; DB.updateProduct(p.id, { locQty: lq }); }
    });
    var st = DB.getSettings(), upd = { locations: DB.getLocations().filter(function(x){ return x.id !== id; }) };
    if (st.defaultSaleLocation === id) upd.defaultSaleLocation = '';
    if (st.defaultReceiveLocation === id) upd.defaultReceiveLocation = '';
    DB.saveSettings(upd);
    Toast.show(l.name+' removed', 'warn');
    Locations.render();
  },

  // ── Transfer: move one or more products between two locations ───────────
  openTransfer: function(productId) {
    if (typeof Perms !== 'undefined' && !Perms.need('manage_inventory')) return;
    var locs = DB.getLocations();
    Locations._tr = [];
    var p = productId ? DB.getProducts().find(function(x){ return x.id === productId; }) : null;
    // Suggest moving from the warehouse that has the product to the Store
    var from = locs[1] ? locs[1].id : locs[0].id, to = locs[0].id;
    if (p) {
      var m = DB.locQty(p), best = null;
      locs.forEach(function(l){ if (l.id !== to && (m[l.id]||0) > 0 && (!best || m[l.id] > m[best])) best = l.id; });
      if (best) from = best; else { from = to; to = locs[1].id; }
      Locations._tr.push({ id: p.id, name: p.name, qty: 1 });
    }
    var opts = '<option value="">— Add a product —</option>' + DB.getProducts().filter(function(x){ return x.status !== 'inactive'; })
      .sort(function(a, b){ return (a.name||'').localeCompare(b.name||''); })
      .map(function(x){ return '<option value="'+x.id+'">'+Utils.esc(x.name)+'</option>'; }).join('');
    Modal.open({
      title: '⇄ Transfer stock', sub: 'Moves goods between locations — the total stays the same', barColor: 'var(--in)',
      body: '<div class="form-row">'
        + '<div class="fg"><label class="fl">From *</label>'+Locations.select('tr-from', from, 'Locations._renderTr()')+'</div>'
        + '<div class="fg"><label class="fl">To *</label>'+Locations.select('tr-to', to)+'</div></div>'
        + '<div class="fg"><label class="fl">Products</label><select class="fi" id="tr-prod" onchange="Locations._addTr(this)">'+opts+'</select></div>'
        + '<div id="tr-lines"></div>'
        + '<div class="fg" style="margin-top:8px"><label class="fl">Note</label><input class="fi" id="tr-note" placeholder="e.g. Truck to store, driver Musa"></div>',
      footer: '<button class="btn-ghost" onclick="Modal.close()">Cancel</button>'
        + '<button class="btn-primary" style="flex:1" onclick="Locations.saveTransfer()">✓ Confirm transfer</button>',
    });
    Locations._renderTr();
  },
  _addTr: function(sel) {
    var id = sel.value; sel.value = '';
    if (!id) return;
    var p = DB.getProducts().find(function(x){ return x.id === id; }); if (!p) return;
    var ex = Locations._tr.find(function(x){ return x.id === id; });
    if (ex) ex.qty++; else Locations._tr.push({ id: p.id, name: p.name, qty: 1 });
    Locations._renderTr();
  },
  _renderTr: function() {
    var el = Utils.get('tr-lines'); if (!el) return;
    var from = (Utils.get('tr-from')||{}).value;
    if (!Locations._tr.length) { el.innerHTML = '<div style="text-align:center;padding:12px 0;color:var(--t3);font-size:13px">No products added yet</div>'; return; }
    el.innerHTML = '<div class="card">' + Locations._tr.map(function(line, i){
      var p = DB.getProducts().find(function(x){ return x.id === line.id; });
      var have = p ? DB.stockAt(p, from) : 0;
      return '<div class="list-item"><div class="list-info"><div class="list-name">'+Utils.esc(line.name)+'</div>'
        + '<div class="list-meta" style="color:'+(have < line.qty ? 'var(--er)' : 'var(--t3)')+'">'+Utils.num(have)+' in '+Utils.esc(DB.locationName(from))+'</div></div>'
        + '<div class="list-right" style="display:flex;align-items:center;gap:6px">'
        + '<input type="number" min="1" value="'+line.qty+'" oninput="Locations._tr['+i+'].qty=parseFloat(this.value)||0" onchange="Locations._renderTr()" style="width:70px;text-align:center;font-weight:700;background:var(--bg3);border:1px solid var(--bd2);border-radius:6px;padding:5px;color:var(--t1)">'
        + '<button class="btn-danger btn-sm btn-icon" onclick="Locations._tr.splice('+i+',1);Locations._renderTr()">✕</button></div></div>';
    }).join('') + '</div>';
  },
  saveTransfer: function() {
    if (typeof Perms !== 'undefined' && !Perms.need('manage_inventory')) return;
    var from = (Utils.get('tr-from')||{}).value, to = (Utils.get('tr-to')||{}).value;
    var note = (Utils.val('tr-note') || '').trim();
    if (from === to) { Toast.show('Choose two different locations', 'err'); return; }
    if (!Locations._tr.length) { Toast.show('Add at least one product', 'err'); return; }
    // Check every line first, so a transfer is all-or-nothing
    for (var i = 0; i < Locations._tr.length; i++) {
      var line = Locations._tr[i], p = DB.getProducts().find(function(x){ return x.id === line.id; });
      if (!(line.qty > 0)) { Toast.show('Enter a quantity for '+line.name, 'err'); return; }
      var have = p ? DB.stockAt(p, from) : 0;
      if (have < line.qty) { Toast.show(line.name+': only '+Utils.num(have)+' in '+DB.locationName(from), 'err'); return; }
    }
    var ref = Utils.uid('TR'), n = 0;
    Locations._tr.forEach(function(line){ if (!DB.transferStock(line.id, from, to, line.qty, note, ref)) n += line.qty; });
    Locations._tr = [];
    Modal.close();
    Toast.show(Utils.num(n)+' units moved '+DB.locationName(from)+' → '+DB.locationName(to)+' ✓', 'ok');
    if (Router.current === 'locations') Locations.render();
  },
};
