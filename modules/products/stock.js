/* === stock.js === */
/* SmartStock Pro V5 — Stock Movement History */
var Stock = {

  render: function() {
    var pg = Utils.get('pg-stock');
    if (!pg) return;
    var prods     = DB.getProducts();
    var movements = DB.getStockMovements ? DB.getStockMovements() : [];
    var settings  = DB.getSettings();
    var cur       = settings.currency || '$';

    // Summary stats
    // Transfers only move stock between locations; they are not stock in or out
    var realMv   = movements.filter(function(m){ return m.type !== 'transfer'; });
    var totalIn  = realMv.filter(function(m){ return m.qty > 0; }).reduce(function(a,m){ return a+m.qty; },0);
    var totalOut = realMv.filter(function(m){ return m.qty < 0; }).reduce(function(a,m){ return a+Math.abs(m.qty); },0);
    var lowStock = prods.filter(function(p){ return p.status!=='inactive' && p.qty<=(p.lowLevel||5); });
    var outStock = prods.filter(function(p){ return p.status!=='inactive' && p.qty<=0; });

    pg.innerHTML = '<div class="page-header">'
      + '<div><div class="page-title">Stock Movement</div>'
      + '<div class="page-sub">Inventory in & out history</div></div>'
      + '<div class="page-actions"><button class="btn-primary btn-sm" onclick="Stock.openAdjust()">📦 Adjust Stock</button></div>'
      + '</div>'

      // KPI cards
      + '<div class="sec"><div class="kpi-grid">'
      + '<div class="kpi" style="--kc:var(--ok);--kibg:var(--okb)"><div class="kpi-icon">📦</div><div class="kpi-label">Total Products</div><div class="kpi-value">'+prods.filter(function(p){return p.status!=='inactive';}).length+'</div></div>'
      + '<div class="kpi" style="--kc:var(--g);--kibg:var(--gb)"><div class="kpi-icon">📥</div><div class="kpi-label">Units In</div><div class="kpi-value">'+Utils.num(totalIn)+'</div><div class="kpi-sub">all time</div></div>'
      + '<div class="kpi" style="--kc:var(--in);--kibg:var(--inb)"><div class="kpi-icon">📤</div><div class="kpi-label">Units Out</div><div class="kpi-value">'+Utils.num(totalOut)+'</div><div class="kpi-sub">all time</div></div>'
      + '<div class="kpi" style="--kc:var(--er);--kibg:var(--erb)"><div class="kpi-icon">⚠️</div><div class="kpi-label">Low/Out Stock</div><div class="kpi-value">'+lowStock.length+'</div><div class="kpi-sub">need reorder</div></div>'
      + '</div></div>'

      // Alert banner if out of stock
      + (outStock.length ? '<div style="background:var(--erb);border:1.5px solid var(--erbd);border-radius:var(--r12);padding:12px 16px;margin:0 16px 12px;display:flex;align-items:center;gap:10px">'
        + '<div style="font-size:22px">🚫</div>'
        + '<div><div style="font-size:13px;font-weight:700;color:var(--er)">'+outStock.length+' product'+(outStock.length!==1?'s':'')+' out of stock</div>'
        + '<div style="font-size:11px;color:var(--t2)">'+outStock.slice(0,3).map(function(p){return Utils.esc(p.name);}).join(', ')+(outStock.length>3?'...':'')+'</div>'
        + '</div></div>' : '')

      // Low stock list
      + (lowStock.length ? '<div class="sec"><div class="sec-title">⚠️ Low Stock Alert ('+lowStock.length+')</div>'
        + '<div class="card">'
        + lowStock.map(function(p){
            var pct  = p.qty <= 0 ? 0 : Math.min(100, Math.round((p.qty/(p.lowLevel||5))*100));
            var col  = p.qty <= 0 ? 'var(--er)' : 'var(--wa)';
            return '<div class="list-item" onclick="Stock.openAdjustProduct(\''+p.id+'\',\''+Utils.esc(p.name)+'\')">'
              + '<div class="list-icon" style="background:var(--erb);font-size:18px">📦</div>'
              + '<div class="list-info">'
              + '<div class="list-name">'+Utils.esc(p.name)+'</div>'
              + '<div class="list-meta">'+Utils.esc(p.category||'')+(p.sku?' · SKU: '+p.sku:'')+'</div>'
              + '<div style="background:var(--bd);border-radius:99px;height:5px;margin-top:5px">'
              + '<div style="background:'+col+';border-radius:99px;height:5px;width:'+pct+'%"></div>'
              + '</div></div>'
              + '<div class="list-right">'
              + '<div style="font-size:20px;font-weight:900;color:'+col+'">'+Utils.num(p.qty)+'</div>'
              + '<div style="font-size:10px;color:var(--t3)">in stock</div>'
              + '<button class="btn-ghost btn-sm" onclick="event.stopPropagation();Stock.openAdjustProduct(\''+p.id+'\',\''+Utils.esc(p.name)+'\')" style="color:var(--ok);margin-top:4px;font-size:10px">+ Restock</button>'
              + '</div></div>';
          }).join('')
        + '</div></div>' : '')

      // Movement history
      + '<div class="sec"><div class="sec-title">📋 Movement History</div>'
      + (movements.length
          ? '<div class="card">'
            + movements.slice(0,50).map(function(mv){
                var isIn  = mv.qty > 0;
                var icon  = isIn ? '📥' : '📤';
                var color = isIn ? 'var(--ok)' : 'var(--er)';
                var bg    = isIn ? 'var(--okb)' : 'var(--erb)';
                var typeLabel = {
                  'sale':'Sale','grn':'Purchase/GRN','adjustment':'Manual Adjust',
                  'return':'Return','damage':'Damage/Loss','transfer':'Transfer','count':'Stock count',
                }[mv.type] || mv.type;
                return '<div class="list-item">'
                  + '<div class="list-icon" style="background:'+bg+';font-size:16px">'+icon+'</div>'
                  + '<div class="list-info">'
                  + '<div class="list-name">'+Utils.esc(mv.productName||'')+'</div>'
                  + '<div class="list-meta">'+typeLabel+(mv.locationName && DB.hasLocations()?' · 📍 '+Utils.esc(mv.locationName):'')+(mv.customer?' · '+Utils.esc(mv.customer):'')+(mv.note?' · '+Utils.esc(mv.note):'')+'</div>'
                  + '<div class="list-meta" style="font-size:10px;color:var(--t3)">'+Utils.date(mv.date)+(mv.refId?' · Ref: '+mv.refId.slice(-8):'')+'</div>'
                  + '</div>'
                  + '<div class="list-right">'
                  + '<div style="font-size:18px;font-weight:900;color:'+color+'">'+(isIn?'+':'')+Utils.num(mv.qty)+'</div>'
                  + '<div style="font-size:10px;color:var(--t3)">units</div>'
                  + (mv.type==='count' && mv.value && (typeof Perms==='undefined' || Perms.can('view_cost_profit'))
                      ? '<div style="font-size:10.5px;font-weight:700;color:'+color+'">'+(mv.value>0?'+':'−')+Utils.cur(Math.abs(mv.value))+'</div>' : '')
                  + '</div></div>';
              }).join('')
            + '</div>'
          : '<div class="empty"><div class="empty-icon">📋</div><div class="empty-title">No movement history yet</div><div class="empty-sub">History records automatically when sales are made</div></div>')
      + '</div>'
      + '<div style="height:40px"></div>';
  },

  /* ── Manual stock adjustment ───────────────────────────────── */
  openAdjust: function() { Stock._openAdjustForm(null, 'adjustment'); },
  // Restock one product (from the stock list or from Add Product's suggestions)
  openAdjustProduct: function(prodId) { Stock._openAdjustForm(prodId, 'grn'); },

  _openAdjustForm: function(prodId, type) {
    if (typeof Perms !== 'undefined' && !Perms.need('manage_inventory')) return;
    var prods = DB.getProducts().filter(function(p){ return p.status!=='inactive'; })
      .sort(function(a,b){ return String(a.name).localeCompare(String(b.name)); });
    if (!prodId && prods.length) prodId = prods[0].id;
    var p = prods.find(function(x){ return x.id===prodId; }) || {};
    var opts = prods.map(function(x){
      return '<option value="'+x.id+'"'+(x.id===prodId?' selected':'')+'>'+Utils.esc(x.name)+' ('+Utils.num(x.qty)+' in stock)</option>';
    }).join('');
    var supps = DB.getSuppliers ? DB.getSuppliers() : [];
    var suppOpts = '<option value="">— No supplier / not recorded —</option>'
      + supps.map(function(s){ return '<option value="'+s.id+'"'+(s.id===p.defaultSupplierId?' selected':'')+'>'+Utils.esc(s.name)+'</option>'; }).join('');
    var types = [['grn','📥 Stock Received (Purchase)'],['adjustment','✏️ Manual Adjustment'],['return','↩️ Customer Return'],['damage','💔 Damage / Loss']];

    Modal.open({
      title: p.id && type==='grn' ? '📦 Restock: '+Utils.esc(p.name) : '📦 Stock Adjustment',
      barColor: type==='grn' ? 'var(--ok)' : 'var(--in)',
      body:
        '<div class="fg"><label class="fl">Product *</label>'
        + '<select class="fi" id="adj-prod" onchange="Stock._adjProdChanged()">'+opts+'</select></div>'
        + (DB.hasLocations() ? '<div class="fg"><label class="fl">Location *</label>'+Locations.select('adj-loc')+'</div>' : '')
        + '<div class="form-row">'
        + '<div class="fg"><label class="fl">Type *</label>'
        + '<select class="fi" id="adj-type" onchange="Stock._adjTypeChanged()">'
        + types.map(function(t){ return '<option value="'+t[0]+'"'+(t[0]===type?' selected':'')+'>'+t[1]+'</option>'; }).join('')
        + '</select></div>'
        + '<div class="fg"><label class="fl" id="adj-qty-lbl">Quantity *</label>'
        + '<input class="fi" id="adj-qty" type="number" placeholder="0" oninput="Stock._adjPreview()"></div>'
        + '</div>'
        + '<div id="adj-grn">'
        + '<div class="form-row">'
        + '<div class="fg"><label class="fl">Cost price per unit *</label>'
        + '<input class="fi" id="adj-cost" type="number" step="0.01" min="0" value="'+(Stock._seeCost()?(parseFloat(p.cost)||0):'')+'" placeholder="Cost of this delivery" oninput="Stock._adjPreview()"></div>'
        + '<div class="fg"><label class="fl">Supplier</label>'
        + '<select class="fi" id="adj-supp">'+suppOpts+'</select></div>'
        + '</div>'
        + '<div id="adj-avg" style="font-size:11px;color:var(--t3);margin:-4px 0 10px"></div>'
        + '</div>'
        + '<div class="fg"><label class="fl">Note</label>'
        + '<input class="fi" id="adj-note" placeholder="e.g. Delivery note no., damaged in storage..."></div>'
        + '<div class="fg"><label class="fl">Date</label>'
        + '<input class="fi" id="adj-date" type="date" value="'+Utils.today()+'"></div>',
      footer: '<button class="btn-ghost" onclick="Modal.close()">Cancel</button>'
            + '<button class="btn-primary" style="flex:1" onclick="Stock.saveAdjust()">✓ Save</button>',
    });
    Stock._adjTypeChanged();
  },

  _adjProd: function() {
    var id = (Utils.get('adj-prod')||{value:''}).value;
    return DB.getProducts().find(function(p){ return p.id===id; });
  },
  _adjTypeChanged: function() {
    var t = (Utils.get('adj-type')||{value:''}).value, g = Utils.get('adj-grn'), l = Utils.get('adj-qty-lbl');
    if (g) g.style.display = t==='grn' ? '' : 'none';
    if (l) l.textContent = t==='adjustment' ? 'Quantity * (e.g. 10 or -5)' : t==='damage' ? 'Quantity lost *' : 'Quantity to add *';
    Stock._adjPreview();
  },
  _adjProdChanged: function() {
    var p = Stock._adjProd(), c = Utils.get('adj-cost'), s = Utils.get('adj-supp');
    if (p && c) c.value = Stock._seeCost() ? (parseFloat(p.cost)||0) : '';
    if (p && s && p.defaultSupplierId) s.value = p.defaultSupplierId;
    Stock._adjPreview();
  },
  // Cost prices are shown only with "See Cost Prices & Profit"; others can still record a delivery's cost
  _seeCost: function() { return typeof Perms === 'undefined' || Perms.can('view_cost_profit'); },
  // The cost price becomes the weighted average of the stock on hand and this delivery
  _avgCost: function(p, qty, cost) {
    var oldQty = Math.max(0, parseFloat(p.qty)||0), oldCost = parseFloat(p.cost)||0;
    return (oldQty + qty) > 0 ? (oldQty*oldCost + qty*cost) / (oldQty + qty) : cost;
  },
  _adjPreview: function() {
    var el = Utils.get('adj-avg'), p = Stock._adjProd();
    if (!el || !p) return;
    var qty = parseFloat(Utils.val('adj-qty'))||0, cost = parseFloat(Utils.val('adj-cost'));
    if (qty <= 0 || isNaN(cost)) { el.innerHTML = 'Pick a supplier to list this delivery under Suppliers › Goods received, so its bill can be recorded.'; return; }
    var avg = Stock._avgCost(p, qty, cost);
    if (!Stock._seeCost()) { el.innerHTML = 'Delivery value: <b>'+Utils.cur(qty*cost)+'</b>'; return; }
    el.innerHTML = 'Delivery value: <b>'+Utils.cur(qty*cost)+'</b> · cost price becomes <b>'+Utils.cur(avg)+'</b>'
      + ((parseFloat(p.cost)||0) !== Math.round(avg*100)/100 ? ' (was '+Utils.cur(p.cost||0)+')' : '');
  },

  saveAdjust: function() {
    if (typeof Perms !== 'undefined' && !Perms.need('manage_inventory')) return;
    var prodId = (Utils.get('adj-prod')||{value:''}).value;
    var type   = (Utils.get('adj-type')||{value:'adjustment'}).value;
    var qty    = parseInt(Utils.val('adj-qty'))||0;
    var note   = Utils.val('adj-note').trim();
    var date   = Utils.val('adj-date')||Utils.today();

    if (!prodId) { Toast.show('Select a product','err'); return; }
    if (!qty)    { Toast.show('Enter quantity','err'); return; }

    // Damage/loss = negative; received/returned = positive
    if (type === 'damage' && qty > 0) qty = -qty;
    if ((type === 'grn' || type === 'return') && qty < 0) qty = -qty;

    var p = DB.getProducts().find(function(x){ return x.id===prodId; });
    if (!p) { Toast.show('Product not found','err'); return; }

    var loc    = (Utils.get('adj-loc')||{value:''}).value || DB.mainLocationId();
    var oldQty = parseFloat(p.qty)||0, oldCost = parseFloat(p.cost)||0;
    var mv = { type: type, refType: 'manual', date: date, note: note || type, unitCost: oldCost };
    var extra = null, grn = null;

    if (type === 'grn') {
      var cost = parseFloat(Utils.val('adj-cost'));
      if (isNaN(cost) || cost < 0) { Toast.show('Enter the cost price per unit','err'); return; }
      var suppId = (Utils.get('adj-supp')||{value:''}).value;
      var supp = suppId ? (DB.getSuppliers()||[]).find(function(s){ return s.id===suppId; }) : null;
      if (supp) {
        // Same record Suppliers › Receive Stock makes, so the bill can be recorded against it
        grn = DB.addGRN({
          supplier: supp.name, supplierId: supp.id, poRef: null,
          items: [{ id: p.id, name: p.name, orderedQty: 0, receivedQty: qty, costPrice: cost, condition: 'Good' }],
          total: qty * cost, date: date, deliveryRef: note, status: 'Confirmed',
          location: loc, locationName: DB.locationName(loc),
        });
      }
      mv = { type: 'grn', refType: grn ? 'grn' : 'manual', refId: grn ? grn.id : undefined, date: date,
             note: (supp ? 'Received from ' + supp.name : 'Stock received') + (note ? ' · ' + note : ''),
             unitCost: cost, supplierId: supp ? supp.id : undefined, supplierName: supp ? supp.name : undefined };
      extra = { cost: parseFloat(Stock._avgCost(p, qty, cost).toFixed(4)), _priceNote: 'Average after restock' + (supp ? ' from ' + supp.name : '') };
      if (supp && !p.defaultSupplierId) extra.defaultSupplierId = supp.id;
    }

    // changeStock also uploads the change and records the movement
    DB.changeStock(prodId, loc, qty, mv, extra);
    var np = DB.getProducts().find(function(x){ return x.id===prodId; }) || {};
    var newQty = parseFloat(np.qty)||0;

    Toast.show(p.name + ': ' + oldQty + ' → ' + newQty + ' ✓'
      + (extra && Stock._seeCost() && Math.abs((parseFloat(np.cost)||0) - oldCost) > 0.005 ? ' · cost now ' + Utils.cur(np.cost) : '')
      + (grn ? ' · bill to record under Suppliers' : ''), 'ok');
    Modal.close();
    Stock.render();
    if (typeof Products !== 'undefined') Products.render(); // restock started from Add Product
    if (grn && typeof Supply !== 'undefined' && Supply.render) Supply.render();
  },
};
