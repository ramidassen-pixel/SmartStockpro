/* === supply.js === */
var Supply = {

  // ══════════════════════════════════════════════════════════════════════════
  // MAIN RENDER — tab switching
  // ══════════════════════════════════════════════════════════════════════════
  tab: 'overview',

  render: function() {
    var pg = Utils.get('pg-supply');
    if (!pg) return;
    var tabs = [
      ['overview', '📊 Overview'],
      ['po',       '📋 Purchase Orders'],
      ['grn',      '📦 Received (GRN)'],
      ['invoices', '🧾 Supplier Bills'],
      ['shipments','🚢 Shipments'],
      ['reorder',  '🔔 Reorder Alerts'],
    ];
    var chipHtml = '<div class="chips" style="padding:0 14px 0">'
      + tabs.map(function(t){
          return '<div class="chip'+(Supply.tab===t[0]?' active':'')+'" onclick="Supply.setTab(\''+t[0]+'\')">'+t[1]+'</div>';
        }).join('') + '</div>';

    pg.innerHTML = '<div class="page-header">'
      + '<div><div class="page-title">Supply</div><div class="page-sub">Procurement &amp; stock management</div></div>'
      + '<div class="page-actions">'+(Supply.tab==='po'?'<button class="btn-primary btn-sm" onclick="Supply.openNewPO()">＋ New PO</button>':Supply.tab==='grn'?'<button class="btn-primary btn-sm" onclick="Supply.openNewGRN()">＋ Receive Stock</button>':Supply.tab==='invoices'?'<button class="btn-primary btn-sm" onclick="Supply.openNewBill()">＋ Add Bill</button>':Supply.tab==='shipments'?'<button class="btn-primary btn-sm" onclick="Shipments.openEdit()">＋ New Shipment</button>':'')
      + '</div></div>'
      + chipHtml
      + '<div id="supply-body"></div>';

    Supply._renderTab();
  },

  // Who may change what is recorded here (the server checks deliveries too, see guard_biz_grns)
  _can: function(kind) {
    return (kind==='grn'?['manage_inventory','manage_purchases']:['manage_purchases','manage_suppliers']).some(function(k){ return Perms.can(k); });
  },
  _allow: function(kind) {
    if (Supply._can(kind)) return true;
    Toast.show('You don’t have permission to change this — ask the owner','err'); return false;
  },
  // ✏️ and 🗑 on a list row; edit/del = the calls to make ('' = no button)
  _rowBtns: function(edit, del) {
    return (edit?'<button class="btn-ghost btn-sm btn-icon" title="Edit" aria-label="Edit" onclick="event.stopPropagation();'+edit+'">✏️</button>':'')
      + (del?'<button class="btn-danger btn-sm btn-icon" title="Delete" aria-label="Delete" onclick="event.stopPropagation();'+del+'">🗑</button>':'');
  },
  // Text for value="…" (Utils.esc leaves quotes as they are)
  _attr: function(t) { return Utils.esc(t).replace(/"/g,'&quot;'); },
  _refresh: function() { if (Router.current==='suppliers') Suppliers.render(); else Supply.render(); },

  setTab: function(t) { Supply.tab = t; Supply.render(); },

  _renderTab: function() {
    var body = Utils.get('supply-body');
    if (!body) return;
    if (Supply.tab === 'overview')  Supply._renderOverview(body);
    else if (Supply.tab === 'po')   Supply._renderPOList(body);
    else if (Supply.tab === 'grn')  Supply._renderGRNList(body);
    else if (Supply.tab === 'invoices') Supply._renderBills(body);
    else if (Supply.tab === 'reorder')  Supply._renderReorder(body);
    else if (Supply.tab === 'shipments') Shipments.renderList(body);
  },

  // ══════════════════════════════════════════════════════════════════════════
  // TAB 1 — OVERVIEW
  // ══════════════════════════════════════════════════════════════════════════
  _renderOverview: function(el) {
    var settings  = DB.getSettings();
    var cur       = settings.currency || '$';
    var suppliers = DB.getSuppliers();
    var pos       = DB.getPurchaseOrders();
    var grns      = DB.getGRNs();
    var bills     = DB.getSupplierBills();
    var products  = DB.getProducts().filter(function(p){ return p.status !== 'inactive'; });

    var totalOwed    = bills.filter(function(b){ return b.status !== 'Paid'; })
                        .reduce(function(a,b){ return a+(parseFloat(b.balance)||0); },0);
    var openPOs      = pos.filter(function(p){ return p.status !== 'Received' && p.status !== 'Cancelled'; }).length;
    var pendingGRNs  = grns.filter(function(g){ return g.status === 'Pending'; }).length;
    var unbilled     = DB.unbilledGRNs();
    var unbilledVal  = unbilled.reduce(function(a,g){ return a+(parseFloat(g.total)||0); },0);
    var overdueCount = bills.filter(function(b){ return b.status!=='Paid' && b.dueDate && b.dueDate < Utils.today(); }).length;

    // Stock value
    var stockValue = products.reduce(function(a,p){ return a+(parseFloat(p.cost)||0)*(parseInt(p.qty)||0); },0);

    // Reorder count
    var reorderNeeded = products.filter(function(p){ return p.qty <= (p.reorderPoint || p.lowLevel || 5); }).length;

    var kpis = '<div class="sec"><div class="kpi-grid">'
      + '<div class="kpi" style="--kc:var(--wa);--kibg:var(--wab)">'
      + '<div class="kpi-icon">💳</div><div class="kpi-label">Owed to Suppliers</div>'
      + '<div class="kpi-value">'+Utils.cur(totalOwed,cur)+'</div>'
      + '<div class="kpi-sub">'+(overdueCount>0?overdueCount+' overdue':'All current')+'</div></div>'

      + '<div class="kpi" style="--kc:'+(unbilled.length?'var(--wa)':'var(--ok)')+';--kibg:'+(unbilled.length?'var(--wab)':'var(--okb)')+';cursor:pointer" onclick="Supply.setTab(\'grn\')">'
      + '<div class="kpi-icon">📦</div><div class="kpi-label">Received, Not Billed</div>'
      + '<div class="kpi-value">'+Utils.cur(unbilledVal,cur)+'</div>'
      + '<div class="kpi-sub">'+(unbilled.length?unbilled.length+' deliver'+(unbilled.length!==1?'ies':'y')+' waiting for a bill':'Every delivery is billed')+'</div></div>'

      + '<div class="kpi" style="--kc:var(--in);--kibg:var(--inb)">'
      + '<div class="kpi-icon">📋</div><div class="kpi-label">Open POs</div>'
      + '<div class="kpi-value">'+openPOs+'</div>'
      + '<div class="kpi-sub">Purchase orders active</div></div>'

      + '<div class="kpi" style="--kc:var(--g);--kibg:var(--gb)">'
      + '<div class="kpi-icon">📦</div><div class="kpi-label">Stock Value</div>'
      + '<div class="kpi-value">'+Utils.cur(stockValue,cur)+'</div>'
      + '<div class="kpi-sub">At cost price</div></div>'

      + '<div class="kpi" style="--kc:'+(reorderNeeded>0?'var(--er)':'var(--ok)')+';--kibg:'+(reorderNeeded>0?'var(--erb)':'var(--okb)')+'">'
      + '<div class="kpi-icon">'+(reorderNeeded>0?'🔔':'✅')+'</div><div class="kpi-label">Reorder Needed</div>'
      + '<div class="kpi-value">'+reorderNeeded+'</div>'
      + '<div class="kpi-sub">'+(reorderNeeded>0?'Products low':'All stocked')+'</div></div>'
      + '</div></div>';

    // Recent POs
    var recentPORows = pos.slice(0,5).map(function(po) {
      var sc = {Draft:'var(--t3)',Sent:'var(--in)',Confirmed:'var(--wa)',Received:'var(--ok)',Cancelled:'var(--er)'}[po.status]||'var(--t3)';
      return '<div class="list-item" onclick="Supply.viewPO(\''+po.id+'\') ">'
        + '<div class="list-icon" style="background:var(--inb)">📋</div>'
        + '<div class="list-info"><div class="list-name">'+Utils.esc(po.supplier)+'</div>'
        + '<div class="list-meta">'+po.id+' · '+Utils.date(po.date)+'</div></div>'
        + '<div class="list-right"><div class="list-val">'+Utils.cur(po.total,cur)+'</div>'
        + '<span style="font-size:9px;padding:2px 8px;border-radius:99px;background:'+sc+'18;color:'+sc+';border:1px solid '+sc+'40;font-weight:700">'+po.status+'</span>'
        + '</div></div>';
    }).join('');

    // Overdue bills
    var overdueRows = bills.filter(function(b){ return b.status!=='Paid' && b.dueDate && b.dueDate < Utils.today(); })
      .slice(0,5).map(function(b) {
        var days = Math.round((new Date()-new Date(b.dueDate))/86400000);
        return '<div class="list-item" onclick="Supply.viewBill(\''+b.id+'\') ">'
          + '<div class="list-icon" style="background:var(--erb)">🧾</div>'
          + '<div class="list-info"><div class="list-name">'+Utils.esc(b.supplier)+'</div>'
          + '<div class="list-meta">'+b.id+' · Due: '+Utils.date(b.dueDate)+' ('+days+'d overdue)</div></div>'
          + '<div class="list-right"><div class="list-val" style="color:var(--er)">'+Utils.cur(b.balance,cur)+'</div>'
          + '<span style="font-size:9px;padding:2px 7px;border-radius:99px;background:var(--erb);color:var(--er);border:1px solid rgba(239,68,68,.3);font-weight:700">OVERDUE</span>'
          + '</div></div>';
      }).join('');

    var unbilledRows = unbilled.slice(0,5).map(function(g){
      return '<div class="list-item" onclick="Supply.viewGRN(\''+g.id+'\')">'
        + '<div class="list-icon" style="background:var(--wab)">📦</div>'
        + '<div class="list-info"><div class="list-name">'+Utils.esc(g.supplier)+'</div>'
        + '<div class="list-meta">'+g.id+' · '+Utils.date(g.date)+'</div></div>'
        + '<div class="list-right"><div class="list-val">'+Utils.cur(g.total,cur)+'</div>'
        + '<button class="btn-primary btn-sm" style="margin-top:4px" onclick="event.stopPropagation();Supply.openNewBill(\''+g.supplierId+'\',\''+g.id+'\')">🧾 Bill</button>'
        + '</div></div>';
    }).join('');

    el.innerHTML = kpis
      + (unbilledRows ? '<div class="sec"><div class="sec-title">📦 Goods received, bill not recorded <span class="sec-link" onclick="Supply.setTab(\'grn\')">View All →</span></div><div class="card">'+unbilledRows+'</div></div>' : '')
      + (pos.length ? '<div class="sec"><div class="sec-title">Recent Purchase Orders <span class="sec-link" onclick="Supply.setTab(\'po\')">View All →</span></div><div class="card">'+recentPORows+'</div></div>' : '')
      + (overdueRows ? '<div class="sec"><div class="sec-title">⚠️ Overdue Bills <span class="sec-link" onclick="Supply.setTab(\'invoices\')">View All →</span></div><div class="card">'+overdueRows+'</div></div>' : '')
      + (pos.length===0&&bills.length===0 ? '<div class="sec"><div class="empty"><div class="empty-icon">🏭</div><div class="empty-title">No supply activity yet</div><div class="empty-sub">Create a Purchase Order to get started</div><div class="empty-action"><button class="btn-primary btn-sm" onclick="Supply.setTab(\'po\')">＋ New Purchase Order</button></div></div></div>' : '');
  },

  // ══════════════════════════════════════════════════════════════════════════
  // TAB 2 — PURCHASE ORDERS
  // ══════════════════════════════════════════════════════════════════════════
  _renderPOList: function(el) {
    var settings = DB.getSettings(); var cur = settings.currency||'$';
    var pos = DB.getPurchaseOrders();
    var statusColors = {Draft:'var(--t3)',Sent:'var(--in)',Confirmed:'var(--wa)',Received:'var(--ok)',Cancelled:'var(--er)'};

    var rows = pos.map(function(po) {
      var sc = statusColors[po.status]||'var(--t3)';
      return '<div class="list-item" onclick="Supply.viewPO(\''+po.id+'\')">'
        + '<div class="list-icon" style="background:var(--inb)">📋</div>'
        + '<div class="list-info"><div class="list-name">'+Utils.esc(po.supplier)+'</div>'
        + '<div class="list-meta">'+po.id+' · '+Utils.date(po.date)+'</div>'
        + '<div class="list-meta" style="font-size:10px;color:var(--t3)">'+(po.items||[]).length+' item'+(((po.items||[]).length)!==1?'s':'')+' · Expected: '+(po.expectedDate?Utils.date(po.expectedDate):'TBD')+'</div>'
        + '</div>'
        + '<div class="list-right"><div class="list-val">'+Utils.cur(po.total,cur)+'</div>'
        + '<span style="font-size:9px;padding:2px 8px;border-radius:99px;background:'+sc+'18;color:'+sc+';border:1px solid '+sc+'40;font-weight:700">'+po.status+'</span>'
        + '<div class="list-actions" style="flex-wrap:wrap;max-width:104px;margin-left:auto">'
        + (po.status!=='Received'&&po.status!=='Cancelled'?'<button class="btn-ok btn-sm" onclick="event.stopPropagation();Supply.openReceiveGRN(\''+po.id+'\')">📦 Receive</button>':'')
        + (Supply._can('po')?Supply._rowBtns(Supply._poOpen(po)?'Supply.openEditPO(\''+po.id+'\')':'', 'Supply.deletePO(\''+po.id+'\')'):'')
        + '</div></div></div>';
    }).join('');

    el.innerHTML = pos.length
      ? '<div class="sec"><div class="card">'+rows+'</div></div>'
      : '<div class="sec"><div class="empty"><div class="empty-icon">📋</div><div class="empty-title">No purchase orders yet</div><div class="empty-sub">Tap "+ New PO" to order from a supplier</div></div></div>';
  },

  // Goods not in yet: the order can still change
  _poOpen: function(po) { return po.status!=='Received'&&po.status!=='Cancelled'; },
  openEditPO: function(id) {
    if (!Supply._allow('po')) return;
    var po=DB.getPurchaseOrders().find(function(x){ return x.id===id; });
    if (po && Supply._poOpen(po)) Supply.openNewPO(po);
  },

  openNewPO: function(po) {
    var suppliers = DB.getSuppliers();
    var products  = DB.getProducts().filter(function(p){ return p.status!=='inactive'; });
    var cur       = DB.getSettings().currency||'$';
    if (!suppliers.length) { Toast.show('Add a supplier first','warn'); return; }
    Supply._poCart = po ? (po.items||[]).map(function(i){ return Object.assign({},i); }) : [];
    Supply._poEditId = po ? po.id : null;

    Modal.open({
      title:po?'Edit Purchase Order':'New Purchase Order', sub:po?po.id:'Order stock from a supplier', barColor:'var(--in)',
      body:'<div class="form-row">'
          +'<div class="fg"><label class="fl">Supplier *</label>'
          +'<select class="fi" id="po-supp" onchange="Supply._onPOSuppChange(this)">'+QuickCreate.supplierOptions(po&&po.supplierId)+'</select></div>'
          +'<div class="fg"><label class="fl">Expected Delivery</label>'
          +'<input class="fi" id="po-exp" type="date" value="'+(po?Supply._attr(po.expectedDate||''):Utils.today())+'"></div></div>'
          +'<div class="fg"><label class="fl">Add Products</label>'
          +'<select class="fi" id="po-prod-sel" onchange="Supply.addToPOCart(this)">'+QuickCreate.productOptions()+'</select></div>'
          +'<div id="po-cart-wrap"><div style="text-align:center;padding:14px;color:var(--t3);font-size:13px">No items added yet</div></div>'
          +'<div id="po-total-wrap"></div>'
          +'<div class="fg"><label class="fl">Notes</label><input class="fi" id="po-notes" value="'+Supply._attr(po&&po.notes||'')+'" placeholder="Any instructions..."></div>',
      footer:'<button class="btn-ghost" onclick="Modal.close()">Cancel</button>'
            +'<button class="btn-primary" style="flex:1" onclick="Supply.savePO()">💾 Save PO</button>',
    });
    if (po) Supply._renderPOCart();
  },

  addToPOCart: function(sel) {
    // Intercept "+ Add New Product"
    if (QuickCreate.onProductChange(sel, function(newProd) {
      // Refresh dropdown and add new product to cart
      var poSel = Utils.get('po-prod-sel');
      if (poSel) poSel.innerHTML = QuickCreate.productOptions();
      Supply._poCart.push({id:newProd.id,name:newProd.name,qty:1,costPrice:parseFloat(newProd.cost)||0});
      Supply._renderPOCart();
    })) return;
    var id=sel.value; if(!id) return;
    var p=DB.getProducts().find(function(x){ return x.id===id; }); if(!p) return;
    sel.value='';
    if (Supply._poCart.find(function(i){ return i.id===id; })) return;
    Supply._poCart.push({id:id,name:p.name,qty:1,costPrice:parseFloat(p.cost)||0});
    Supply._renderPOCart();
  },

  _onPOSuppChange: function(sel) {
    QuickCreate.onSupplierChange(sel, function(newSupp) {
      var poSuppSel = Utils.get('po-supp');
      if (poSuppSel) {
        poSuppSel.innerHTML = QuickCreate.supplierOptions(newSupp.id);
        poSuppSel.value = newSupp.id;
      }
    });
  },

  _renderPOCart: function() {
    var el=Utils.get('po-cart-wrap'); if(!el) return;
    var cur=DB.getSettings().currency||'$';
    if(!Supply._poCart.length){ el.innerHTML='<div style="text-align:center;padding:14px;color:var(--t3);font-size:13px">No items added yet</div>'; Utils.get('po-total-wrap').innerHTML=''; return; }
    el.innerHTML=Supply._poCart.map(function(item,i){
      return '<div style="display:grid;grid-template-columns:1fr auto auto auto;gap:8px;align-items:center;padding:8px 0;border-bottom:1px solid var(--bd)">'
        +'<span style="font-size:13px;font-weight:600;color:var(--t1)">'+Utils.esc(item.name)+'</span>'
        +'<input type="number" value="'+item.qty+'" min="1" oninput="Supply._setPOQty('+i+',this.value)" style="width:60px;text-align:center;font-size:13px;font-weight:600;background:var(--bg3);border:1px solid var(--bd2);border-radius:6px;padding:4px;color:var(--t1)">'
        +'<input type="number" value="'+item.costPrice+'" min="0" step="0.01" oninput="Supply._setPOCost('+i+',this.value)" style="width:80px;text-align:right;font-size:13px;font-weight:600;background:var(--gb);border:1px solid rgba(201,168,76,.2);border-radius:6px;padding:4px;color:var(--g)">'
        +'<button onclick="Supply._poCart.splice('+i+',1);Supply._renderPOCart()" style="background:var(--erb);border:1px solid var(--erbd);color:var(--er);border-radius:50%;width:22px;height:22px;cursor:pointer;font-size:12px;display:flex;align-items:center;justify-content:center">✕</button>'
        +'</div>';
    }).join('');
    var total=Supply._poCart.reduce(function(a,i){ return a+(i.costPrice*i.qty); },0);
    Utils.get('po-total-wrap').innerHTML='<div style="display:flex;justify-content:space-between;padding:10px 0;font-size:15px;font-weight:800"><span style="color:var(--t1)">PO Total</span><span style="color:var(--g);font-family:var(--fm)">'+Utils.cur(total,cur)+'</span></div>';
  },

  _setPOQty: function(i,v){ var n=parseInt(v); if(!isNaN(n)&&n>0){ Supply._poCart[i].qty=n; Supply._renderPOCart(); } },
  _setPOCost: function(i,v){ var n=parseFloat(v); if(!isNaN(n)&&n>=0){ Supply._poCart[i].costPrice=n; Supply._renderPOCart(); } },

  savePO: function() {
    var suppId=(Utils.get('po-supp')||{value:''}).value;
    if(!suppId){ Toast.show('Select a supplier','err'); return; }
    if(!Supply._poCart.length){ Toast.show('Add at least one product','err'); return; }
    var supp=DB.getSuppliers().find(function(s){ return s.id===suppId; });
    var total=Supply._poCart.reduce(function(a,i){ return a+(i.costPrice*i.qty); },0);
    var data={
      supplier: supp?supp.name:'Unknown',
      supplierId: suppId,
      items: Supply._poCart.map(function(i){ return Object.assign({},i); }),
      total: total,
      expectedDate: Utils.val('po-exp'),
      notes: Utils.val('po-notes'),
    };
    if (Supply._poEditId) DB.updatePurchaseOrder(Supply._poEditId, data);
    else DB.addPurchaseOrder(Object.assign(data, { date: Utils.today(), status: 'Sent' }));
    Toast.show(Supply._poEditId?'Purchase Order updated ✓':'Purchase Order saved ✓','ok');
    Supply._poEditId=null;
    Modal.close();
    Supply.render();
  },

  viewPO: function(id) {
    var po=DB.getPurchaseOrders().find(function(x){ return x.id===id; }); if(!po) return;
    var cur=DB.getSettings().currency||'$';
    var sc={Draft:'var(--t3)',Sent:'var(--in)',Confirmed:'var(--wa)',Received:'var(--ok)',Cancelled:'var(--er)'}[po.status]||'var(--t3)';
    var statusOpts=['Draft','Sent','Confirmed','Received','Cancelled'].map(function(s){
      return '<option'+(po.status===s?' selected':'')+'>'+s+'</option>';
    }).join('');

    Modal.open({
      title:po.id, sub:Utils.esc(po.supplier)+' · '+Utils.date(po.date), barColor:'var(--in)',
      body:'<div style="background:var(--bg3);border:1px solid var(--bd2);border-radius:var(--r10);padding:12px;margin-bottom:12px">'
          +'<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">'
          +'<span style="font-size:12px;color:var(--t2)">Status</span>'
          +'<select onchange="Supply.updatePOStatus(\''+id+'\',this.value)" style="background:var(--bg2);border:1px solid var(--bd2);border-radius:6px;padding:4px 8px;font-size:12px;color:var(--t1)">'+statusOpts+'</select>'
          +'</div>'
          +'<div class="report-row"><span class="report-label">Expected Delivery</span><span class="report-val">'+(po.expectedDate?Utils.date(po.expectedDate):'Not set')+'</span></div>'
          +'<div class="report-row"><span class="report-label">PO Total</span><span class="report-val gold">'+Utils.cur(po.total,cur)+'</span></div>'
          +'</div>'
          +'<div class="sec-title" style="margin-bottom:6px">Ordered Items</div>'
          +'<div class="card card-body">'
          +(po.items||[]).map(function(item){
              return '<div class="report-row"><span class="report-label">'+Utils.esc(item.name)+'<span style="font-size:10px;color:var(--t3);margin-left:6px">×'+item.qty+'</span></span>'
                +'<span class="report-val gold">'+Utils.cur(item.costPrice*item.qty,cur)+'</span></div>';
            }).join('')
          +'</div>'+(po.notes?'<div style="font-size:12px;color:var(--t2);margin-top:10px;padding:10px;background:var(--bg3);border-radius:var(--r8)">'+Utils.esc(po.notes)+'</div>':''),
      footer:'<button class="btn-ghost" onclick="Modal.close()">Close</button>'
            +(Supply._poOpen(po)&&Supply._can('po')?'<button class="btn-ghost" onclick="Modal.close();Supply.openEditPO(\''+id+'\')">✏️ Edit</button>':'')
            +(po.status!=='Received'&&po.status!=='Cancelled'?'<button class="btn-primary" style="flex:1" onclick="Modal.close();Supply.openReceiveGRN(\''+id+'\')">📦 Receive Stock</button>':''),
    });
  },

  updatePOStatus: function(id,status) {
    DB.updatePurchaseOrder(id,{status:status});
    Toast.show('Status updated ✓','ok');
    if (status==='Received') { Modal.close(); Supply.render(); }
  },

  deletePO: function(id) {
    if (!Supply._allow('po')) return;
    confirmDel('Delete this purchase order?',function(){ DB.deletePurchaseOrder(id); Toast.show('Deleted','warn'); Supply.render(); });
  },

  // ══════════════════════════════════════════════════════════════════════════
  // TAB 3 — GOODS RECEIVED NOTES (GRN)
  // ══════════════════════════════════════════════════════════════════════════
  _renderGRNList: function(el) {
    var settings=DB.getSettings(); var cur=settings.currency||'$';
    var grns=DB.getGRNs();
    var rows=grns.map(function(g){
      var sc=g.status==='Confirmed'?'var(--ok)':'var(--wa)';
      return '<div class="list-item" onclick="Supply.viewGRN(\''+g.id+'\')">'
        +'<div class="list-icon" style="background:var(--gb3)">📦</div>'
        +'<div class="list-info"><div class="list-name">'+Utils.esc(g.supplier)+'</div>'
        +'<div class="list-meta">'+g.id+' · '+Utils.date(g.date)+'</div>'
        +'<div class="list-meta" style="font-size:10px;color:var(--t3)">'+(g.poRef?'PO: '+g.poRef:'Manual receive')+'</div></div>'
        +'<div class="list-right"><div class="list-val">'+Utils.cur(g.total,cur)+'</div>'
        +Supply._billBadge(g)
        +(Supply._can('grn')?'<div class="list-actions">'+Supply._rowBtns('Supply.openEditGRN(\''+g.id+'\')','Supply.deleteGRN(\''+g.id+'\')')+'</div>':'')
        +'</div></div>';
    }).join('');

    el.innerHTML = grns.length
      ? '<div class="sec"><div class="card">'+rows+'</div></div>'
      : '<div class="sec"><div class="empty"><div class="empty-icon">📦</div><div class="empty-title">No stock received yet</div><div class="empty-sub">Record stock arrivals from suppliers here</div><div class="empty-action"><button class="btn-primary btn-sm" onclick="Supply.openNewGRN()">＋ Receive Stock</button></div></div></div>';
  },

  _billBadge: function(g) {
    var c=g.billId?'var(--ok)':'var(--wa)';
    return '<span style="font-size:9px;padding:2px 8px;border-radius:99px;background:'+c+'18;color:'+c+';border:1px solid '+c+'40;font-weight:700">'+(g.billId?'BILLED':'NOT BILLED')+'</span>';
  },

  openReceiveGRN: function(poId) {
    var po=DB.getPurchaseOrders().find(function(x){ return x.id===poId; });
    Supply._grnCart = po ? po.items.map(function(i){ return {id:i.id,name:i.name,orderedQty:i.qty,receivedQty:i.qty,costPrice:i.costPrice,condition:'Good'}; }) : [];
    Supply._grnPoRef = poId;
    Supply._openGRNForm(po?po.supplier:'', po?po.supplierId:'');
  },

  openNewGRN: function() {
    Supply._grnCart = [];
    Supply._grnPoRef = null;
    Supply._openGRNForm('', '');
  },

  _openGRNForm: function(supplierName, supplierId) {
    var suppliers=DB.getSuppliers();
    var products=DB.getProducts().filter(function(p){ return p.status!=='inactive'; });
    var cur=DB.getSettings().currency||'$';

    Modal.open({
      title:'Receive Stock', sub:Supply._grnPoRef?'Receiving against '+Supply._grnPoRef:'Manual stock receipt', barColor:'var(--ok)',
      body:'<div class="form-row">'
          +'<div class="fg"><label class="fl">Supplier</label>'
          +'<select class="fi" id="grn-supp" onchange="Supply._onGRNSuppChange(this)">'+QuickCreate.supplierOptions(supplierId)+'</select></div>'
          +'<div class="fg"><label class="fl">Received Date</label>'
          +'<input class="fi" id="grn-date" type="date" value="'+Utils.today()+'"></div></div>'
          +(DB.hasLocations()?'<div class="fg"><label class="fl">Received into *</label>'+Locations.select('grn-loc', DB.getSettings().defaultReceiveLocation)+'</div>':'')
          +(Supply._grnCart.length?'':
              '<div class="fg"><label class="fl">Add Product</label>'
              +'<select class="fi" id="grn-prod-sel" onchange="Supply.addToGRNCart(this)">'+QuickCreate.productOptions()+'</select></div>'
          )
          +'<div id="grn-cart-wrap"></div>'
          +'<div class="fg" style="margin-top:8px"><label class="fl">Delivery Note / Reference</label><input class="fi" id="grn-ref" placeholder="e.g. DN-1234"></div>'
          +Supply._grnBillSection(),
      footer:'<button class="btn-ghost" onclick="Modal.close()">Cancel</button>'
            +'<button class="btn-primary" style="flex:1" onclick="Supply.saveGRN()">✅ Confirm Receipt</button>',
    });
    // Pre-fill supplier
    if (supplierId) { var el=Utils.get('grn-supp'); if(el) el.value=supplierId; }
    Supply._renderGRNCart();
  },

  addToGRNCart: function(sel) {
    if (QuickCreate.onProductChange(sel, function(newProd) {
      var grnSel = Utils.get('grn-prod-sel');
      if (grnSel) grnSel.innerHTML = QuickCreate.productOptions();
      Supply._grnCart.push({id:newProd.id,name:newProd.name,orderedQty:0,receivedQty:1,costPrice:parseFloat(newProd.cost)||0,condition:'Good'});
      Supply._renderGRNCart();
    })) return;
    var id=sel.value; if(!id) return;
    var p=DB.getProducts().find(function(x){ return x.id===id; }); if(!p) return;
    sel.value='';
    if (Supply._grnCart.find(function(i){ return i.id===id; })) return;
    Supply._grnCart.push({id:id,name:p.name,orderedQty:0,receivedQty:1,costPrice:parseFloat(p.cost)||0,condition:'Good'});
    Supply._renderGRNCart();
  },

  _onGRNSuppChange: function(sel) {
    QuickCreate.onSupplierChange(sel, function(newSupp) {
      var grnSuppSel = Utils.get('grn-supp');
      if (grnSuppSel) {
        grnSuppSel.innerHTML = QuickCreate.supplierOptions(newSupp.id);
        grnSuppSel.value = newSupp.id;
      }
    });
  },

  removeFromGRNCart: function(i) { Supply._grnCart.splice(i,1); Supply._renderGRNCart(); },

  _renderGRNCart: function() {
    var el=Utils.get('grn-cart-wrap'); if(!el) return;
    var cur=DB.getSettings().currency||'$';
    if(!Supply._grnCart.length){ el.innerHTML='<div style="text-align:center;padding:14px;color:var(--t3);font-size:13px">No items added yet</div>'; Supply._grnBillTotal(); return; }
    el.innerHTML='<div style="font-size:10px;font-weight:700;color:var(--t3);text-transform:uppercase;letter-spacing:.08em;margin:10px 0 6px">Items to Receive</div>'
      +Supply._grnCart.map(function(item,i){
          return '<div style="background:var(--bg3);border:1px solid var(--bd2);border-radius:var(--r10);padding:10px 12px;margin-bottom:8px">'
            +'<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px">'
            +'<span style="font-size:13px;font-weight:700;color:var(--t1);min-width:0">'+Utils.esc(item.name)+'</span>'
            +'<button type="button" title="Remove this product" aria-label="Remove '+Supply._attr(item.name)+'" onclick="Supply.removeFromGRNCart('+i+')" style="flex-shrink:0;background:var(--erb);border:1px solid var(--erbd);color:var(--er);border-radius:99px;padding:5px 11px;cursor:pointer;font-size:12px;font-weight:700">✕ Remove</button></div>'
            +'<div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px">'
            +'<div><div style="font-size:9px;color:var(--t3);text-transform:uppercase;margin-bottom:4px">Qty Received</div>'
            +'<input type="number" value="'+item.receivedQty+'" min="0" oninput="Supply._grnCart['+i+'].receivedQty=parseInt(this.value)||0;Supply._grnBillTotal()" style="width:100%;font-size:14px;font-weight:700;background:var(--bg2);border:1.5px solid var(--bd2);border-radius:6px;padding:5px 8px;color:var(--ok)"></div>'
            +'<div><div style="font-size:9px;color:var(--t3);text-transform:uppercase;margin-bottom:4px">Cost Price</div>'
            +'<input type="number" value="'+item.costPrice+'" min="0" step="0.01" oninput="Supply._grnCart['+i+'].costPrice=parseFloat(this.value)||0;Supply._grnBillTotal()" style="width:100%;font-size:14px;font-weight:700;background:var(--gb);border:1.5px solid rgba(201,168,76,.2);border-radius:6px;padding:5px 8px;color:var(--g)"></div>'
            +'<div><div style="font-size:9px;color:var(--t3);text-transform:uppercase;margin-bottom:4px">Condition</div>'
            +'<select onchange="Supply._grnCart['+i+'].condition=this.value" style="width:100%;background:var(--bg2);border:1px solid var(--bd2);border-radius:6px;padding:5px;color:var(--t1);font-size:12px">'
            +'<option'+(item.condition==='Good'?' selected':'')+'>Good</option>'
            +'<option'+(item.condition==='Damaged'?' selected':'')+'>Damaged</option>'
            +'<option'+(item.condition==='Short'?' selected':'')+'>Short</option>'
            +'</select></div>'
            +'</div></div>';
        }).join('');
    Supply._grnBillTotal();
  },

  // ── Supplier bill recorded together with the delivery ─────────────────────
  _grnBillSection: function() {
    return '<div style="border-top:1px solid var(--bd);margin-top:12px;padding-top:12px">'
      +'<div class="fg"><label class="fl">Supplier bill</label>'
      +'<select class="fi" id="grn-bill-mode" onchange="Supply._onGRNBillMode()">'
      +'<option value="now">The bill came with the goods — record it now</option>'
      +'<option value="later">The bill will come later</option>'
      +'</select></div>'
      +'<div id="grn-bill-fields"><div class="form-row">'
      +'<div class="fg"><label class="fl">Supplier invoice no.</label><input class="fi" id="grn-bill-ref" placeholder="e.g. INV-789"></div>'
      +'<div class="fg"><label class="fl">Due date</label><input class="fi" id="grn-bill-due" type="date"></div></div>'
      +'<div class="fg"><label class="fl">Extra charges on the bill</label><input class="fi" id="grn-bill-extra" type="number" min="0" step="0.01" placeholder="Transport, loading… (0 if none)" oninput="Supply._grnBillTotal()"></div>'
      +'<div id="grn-bill-total" style="font-size:13px;color:var(--t2);background:var(--bg3);border-radius:var(--r10);padding:10px 12px"></div></div>'
      +'</div>';
  },
  _onGRNBillMode: function() {
    var f=Utils.get('grn-bill-fields'), m=(Utils.get('grn-bill-mode')||{}).value;
    if(f) f.style.display = m==='later' ? 'none' : '';
  },
  _grnBillTotal: function() {
    var el=Utils.get('grn-bill-total'); if(!el) return;
    var cur=DB.getSettings().currency||'$';
    var goods=Supply._grnCart.reduce(function(a,i){ return a+(i.receivedQty||0)*(i.costPrice||0); },0);
    var extra=parseFloat(Utils.val('grn-bill-extra')||0)||0;
    el.innerHTML='Goods '+Utils.cur(goods,cur)+(extra?' + charges '+Utils.cur(extra,cur):'')
      +' = <b style="color:var(--wa)">Bill '+Utils.cur(goods+extra,cur)+'</b> <span style="font-size:11px;color:var(--t3)">· added to what you owe this supplier</span>';
  },

  saveGRN: function() {
    var suppId=(Utils.get('grn-supp')||{value:''}).value;
    if(!suppId){ Toast.show('Select a supplier','err'); return; }
    if(!Supply._grnCart.length){ Toast.show('Add at least one item','err'); return; }
    var supp=DB.getSuppliers().find(function(s){ return s.id===suppId; });
    var total=Supply._grnCart.reduce(function(a,i){ return a+i.receivedQty*i.costPrice; },0);
    var grnLoc=(Utils.get('grn-loc')||{value:''}).value||DB.mainLocationId();

    var grn=DB.addGRN({
      supplier: supp?supp.name:'Unknown',
      supplierId: suppId,
      poRef: Supply._grnPoRef||null,
      items: Supply._grnCart.map(function(i){ return Object.assign({},i); }),
      total: total,
      date: Utils.val('grn-date')||Utils.today(),
      deliveryRef: Utils.val('grn-ref'),
      status: 'Confirmed',
      location: grnLoc, locationName: DB.locationName(grnLoc),
    });

    // Update product stock (at the location it went into) and cost price (weighted average)
    Supply._grnCart.forEach(function(item) {
      if (item.condition==='Damaged') return; // Don't add damaged to stock
      var p=DB.getProducts().find(function(x){ return x.id===item.id; });
      if(p){
        var newQty   = (parseInt(p.qty)||0) + item.receivedQty;
        var oldValue = (parseInt(p.qty)||0) * (parseFloat(p.cost)||0);
        var newValue = item.receivedQty * item.costPrice;
        var avgCost  = newQty>0 ? (oldValue+newValue)/newQty : item.costPrice;
        DB.changeStock(item.id, grnLoc, item.receivedQty,
          { type:'grn', refType:'grn', refId:grn&&grn.id, note:'Received from '+(supp?supp.name:'supplier')+(Utils.val('grn-ref')?' · '+Utils.val('grn-ref'):''), date:Utils.val('grn-date')||Utils.today() },
          { cost:parseFloat(avgCost.toFixed(4)), _priceNote:'Average after delivery from '+(supp?supp.name:'supplier') });
      }
    });

    // Mark PO as received
    if(Supply._grnPoRef) DB.updatePurchaseOrder(Supply._grnPoRef,{status:'Received'});

    // The supplier's bill for these goods, if it came with them
    var billNow=(Utils.get('grn-bill-mode')||{value:'later'}).value==='now';
    if(billNow){
      var extra=parseFloat(Utils.val('grn-bill-extra')||0)||0;
      DB.createBill({
        supplier: supp?supp.name:'Unknown', supplierId: suppId, kind:'goods',
        ref: Utils.val('grn-bill-ref'), date: grn.date, dueDate: Utils.val('grn-bill-due'),
        grnIds:[grn.id], goodsTotal: total, extraCharges: extra, total: total+extra,
        notes: 'Goods received '+grn.id+(grn.deliveryRef?' ('+grn.deliveryRef+')':''),
      });
    }

    Toast.show(billNow?'Stock received and bill recorded ✓':'Stock received ✓ — bill still to come','ok');
    Modal.close();
    Supply.render();
  },

  viewGRN: function(id) {
    var g=DB.getGRNs().find(function(x){ return x.id===id; }); if(!g) return;
    var cur=DB.getSettings().currency||'$';
    Modal.open({
      title:g.id, sub:Utils.esc(g.supplier)+' · '+Utils.date(g.date), barColor:'var(--ok)',
      body:'<div class="card card-body">'
          +'<div class="report-row"><span class="report-label">Supplier</span><span class="report-val">'+Utils.esc(g.supplier)+'</span></div>'
          +(g.poRef?'<div class="report-row"><span class="report-label">PO Reference</span><span class="report-val">'+g.poRef+'</span></div>':'')
          +'<div class="report-row"><span class="report-label">Supplier bill</span><span class="report-val">'+(g.billId?'<a style="color:var(--ok);cursor:pointer" onclick="Modal.close();Supply.viewBill(\''+g.billId+'\')">'+g.billId+' →</a>':'<span style="color:var(--wa)">Not billed yet</span>')+'</span></div>'
          +(g.shipmentId?'<div class="report-row"><span class="report-label">Shipment</span><span class="report-val"><a style="color:var(--ok);cursor:pointer" onclick="Modal.close();Shipments.view(\''+g.shipmentId+'\')">'+Utils.esc((DB.getShipment(g.shipmentId)||{}).ref||g.shipmentId)+' →</a></span></div>':'')
          +(g.locationName?'<div class="report-row"><span class="report-label">Received into</span><span class="report-val">'+Utils.esc(g.locationName)+'</span></div>':'')
          +(g.deliveryRef?'<div class="report-row"><span class="report-label">Delivery Note</span><span class="report-val">'+Utils.esc(g.deliveryRef)+'</span></div>':'')
          +'<div class="report-row"><span class="report-label">Total Value</span><span class="report-val gold">'+Utils.cur(g.total,cur)+'</span></div>'
          +'</div>'
          +'<div class="sec-title" style="margin:12px 0 6px">Items Received</div>'
          +'<div class="card card-body">'
          +(g.items||[]).map(function(item){
              var cond=item.condition!=='Good'?'<span style="font-size:9px;color:var(--er);margin-left:5px">'+item.condition+'</span>':'';
              return '<div class="report-row"><span class="report-label">'+Utils.esc(item.name)+cond+'<span style="font-size:10px;color:var(--t3);margin-left:6px">×'+item.receivedQty+'</span></span>'
                +'<span class="report-val gold">'+Utils.cur(item.costPrice*item.receivedQty,cur)+'</span></div>';
            }).join('')
          +'</div>',
      footer:'<button class="btn-ghost" onclick="Modal.close()">Close</button>'
            +(Supply._can('grn')?'<button class="btn-ghost" onclick="Modal.close();Supply.openEditGRN(\''+g.id+'\')">✏️ Edit</button>':'')
            +(g.billId?'':'<button class="btn-primary" style="flex:1" onclick="Modal.close();Supply.openNewBill(\''+g.supplierId+'\',\''+g.id+'\')">🧾 Record its bill</button>'),
    });
  },

  // Correct a delivery: stock, cost price and its bill follow (DB.correctGRN)
  openEditGRN: function(id) {
    if (!Supply._allow('grn')) return;
    var g=DB.getGRNs().find(function(x){ return x.id===id; }); if(!g) return;
    Supply._grnCart=(g.items||[]).map(function(i){ return Object.assign({},i); });
    Modal.open({
      title:'Edit Delivery', sub:g.id, barColor:'var(--ok)',
      body:'<div class="form-row">'
          +'<div class="fg"><label class="fl">Supplier</label>'
          +(g.billId?'<div class="fi" style="background:var(--bg3);color:var(--t2)">'+Utils.esc(g.supplier)+'</div>'
            :'<select class="fi" id="grn-supp" onchange="Supply._onGRNSuppChange(this)">'+QuickCreate.supplierOptions(g.supplierId)+'</select>')+'</div>'
          +'<div class="fg"><label class="fl">Received Date</label><input class="fi" id="grn-date" type="date" value="'+Supply._attr(g.date||'')+'"></div></div>'
          +'<div id="grn-cart-wrap"></div>'
          +'<div class="fg" style="margin-top:8px"><label class="fl">Delivery Note / Reference</label><input class="fi" id="grn-ref" value="'+Supply._attr(g.deliveryRef||'')+'"></div>'
          +'<div style="font-size:12px;color:var(--t3)">Changing a quantity or cost price, or removing a product, also corrects the stock'+(g.locationName?' in '+Utils.esc(g.locationName):'')+(g.billId?' and bill '+g.billId:'')+'.</div>',
      footer:'<button class="btn-ghost" onclick="Modal.close()">Cancel</button>'
            +'<button class="btn-primary" style="flex:1" onclick="Supply.saveEditGRN(\''+id+'\')">💾 Update</button>',
    });
    Supply._renderGRNCart();
  },
  saveEditGRN: function(id) {
    if (!Supply._allow('grn')) return;
    if (!Supply._grnCart.length) { Toast.show('A delivery needs at least one product. To remove it all, delete the delivery','err'); return; }
    var data={ date: Utils.val('grn-date')||Utils.today(), deliveryRef: Utils.val('grn-ref'), items: Supply._grnCart.map(function(i){ return Object.assign({},i); }) };
    if (data.items.some(function(i){ return i.receivedQty<0||i.costPrice<0; })) { Toast.show('Quantities and prices cannot be negative','err'); return; }
    if (Utils.get('grn-supp')) {
      var supp=DB.getSuppliers().find(function(s){ return s.id===Utils.get('grn-supp').value; });
      if(!supp){ Toast.show('Select a supplier','err'); return; }
      data.supplierId=supp.id; data.supplier=supp.name;
    }
    var r=DB.correctGRN(id, data);
    if(r.error){ Toast.show(r.error,'err'); return; }
    Modal.close(); Supply._refresh();
    Supply._grnDone('Delivery updated ✓', r.kept);
  },
  deleteGRN: function(id) {
    if (!Supply._allow('grn')) return;
    var g=DB.getGRNs().find(function(x){ return x.id===id; }); if(!g) return;
    var err=DB.grnDeleteError(g); if(err){ Toast.show(err,'err'); return; }
    confirmDel('Delete delivery '+id+'? Its goods are taken out of stock'+(g.billId?', and its bill '+g.billId+' is deleted too':'')+'.', function(){
      var r=DB.deleteGRN(id);
      if(r.error){ Toast.show(r.error,'err'); return; }
      Supply._refresh();
      Supply._grnDone('Delivery deleted', r.kept);
    });
  },
  _grnDone: function(msg, kept) {
    Toast.show(msg+(kept.length?' · check the cost price of '+kept.join(', ')+': it changed after this delivery, so it was left as it is':''), kept.length?'warn':'ok');
  },

  // ══════════════════════════════════════════════════════════════════════════
  // TAB 4 — SUPPLIER BILLS / INVOICES
  // ══════════════════════════════════════════════════════════════════════════
  _renderBills: function(el) {
    var settings=DB.getSettings(); var cur=settings.currency||'$';
    var bills=DB.getSupplierBills();
    var today=Utils.today();

    var rows=bills.map(function(b){
      var isOverdue=b.status!=='Paid'&&b.dueDate&&b.dueDate<today;
      var sc=b.status==='Paid'?'var(--ok)':isOverdue?'var(--er)':'var(--wa)';
      var label=b.status==='Paid'?'PAID':isOverdue?'OVERDUE':'UNPAID';
      return '<div class="list-item" onclick="Supply.viewBill(\''+b.id+'\')">'
        +'<div class="list-icon" style="background:var(--wab)">🧾</div>'
        +'<div class="list-info"><div class="list-name">'+Utils.esc(b.supplier)+'</div>'
        +'<div class="list-meta">'+b.id+' · '+Utils.date(b.date)+'</div>'
        +'<div class="list-meta" style="font-size:10px;color:var(--t3)">Due: '+(b.dueDate?Utils.date(b.dueDate):'No due date')+'</div></div>'
        +'<div class="list-right"><div class="list-val">'+Utils.cur(b.total,cur)+'</div>'
        +(b.balance>0?'<div style="font-size:10px;color:var(--wa);margin-top:2px">Bal: '+Utils.cur(b.balance,cur)+'</div>':'')
        +'<span style="font-size:9px;padding:2px 8px;border-radius:99px;background:'+sc+'18;color:'+sc+';border:1px solid '+sc+'40;font-weight:700">'+label+'</span>'
        +'<div class="list-actions" style="flex-wrap:wrap;max-width:104px;margin-left:auto">'
        +(b.status!=='Paid'?'<button class="btn-ok btn-sm" onclick="event.stopPropagation();Supply.openPayBill(\''+b.id+'\')">💳 Pay</button>':'')
        +(Supply._can('bill')?Supply._rowBtns('Supply.openEditBill(\''+b.id+'\')','Supply.deleteBill(\''+b.id+'\')'):'')
        +'</div></div></div>';
    }).join('');

    el.innerHTML = bills.length
      ? '<div class="sec"><div class="card">'+rows+'</div></div>'
      : '<div class="sec"><div class="empty"><div class="empty-icon">🧾</div><div class="empty-title">No supplier bills yet</div><div class="empty-sub">Record supplier invoices here to track what you owe</div><div class="empty-action"><button class="btn-primary btn-sm" onclick="Supply.openNewBill()">＋ Add Bill</button></div></div></div>';
  },

  // New bill. For goods, it is built from the supplier's deliveries that no bill covers yet.
  openNewBill: function(supplierId, grnId) {
    Supply._billPick = grnId ? [grnId] : [];
    Modal.open({
      title:'Add Supplier Bill', sub:'Record an invoice from a supplier', barColor:'var(--wa)',
      body:'<div class="fg"><label class="fl">Supplier *</label>'
          +'<select class="fi" id="bill-supp" onchange="Supply._onBillSuppChange(this)">'+QuickCreate.supplierOptions(supplierId)+'</select></div>'
          +'<div class="fg"><label class="fl">This bill is for *</label>'
          +'<select class="fi" id="bill-kind" onchange="Supply._renderBillForm()">'
          +'<option value="goods">Goods we received</option>'
          +'<option value="opening">Opening balance (owed before using SmartStock)</option>'
          +'<option value="other">Something else (service, transport, repairs…)</option>'
          +'</select></div>'
          +'<div id="bill-grns"></div>'
          +'<div class="form-row">'
          +'<div class="fg"><label class="fl">Supplier Invoice Number</label><input class="fi" id="bill-ref" placeholder="e.g. INV-789"></div>'
          +'<div class="fg"><label class="fl">Invoice Date</label><input class="fi" id="bill-date" type="date" value="'+Utils.today()+'"></div></div>'
          +'<div class="fg"><label class="fl">Due Date</label><input class="fi" id="bill-due" type="date"></div>'
          +'<div id="bill-amt-wrap"></div>'
          +'<div class="fg"><label class="fl">Notes</label><input class="fi" id="bill-notes" placeholder="What was this for?"></div>',
      footer:'<button class="btn-ghost" onclick="Modal.close()">Cancel</button>'
            +'<button class="btn-primary" style="flex:1" onclick="Supply.saveBill()">💾 Save Bill</button>',
    });
    if (supplierId) { var el=Utils.get('bill-supp'); if(el) el.value=supplierId; }
    Supply._renderBillForm();
  },

  _onBillSuppChange: function(sel) {
    if (QuickCreate.onSupplierChange(sel, function(newSupp) {
      var billSel = Utils.get('bill-supp');
      if (billSel) { billSel.innerHTML = QuickCreate.supplierOptions(newSupp.id); billSel.value = newSupp.id; }
      Supply._billPick = []; Supply._renderBillForm();
    })) return;
    Supply._billPick = [];
    Supply._renderBillForm();
  },

  _renderBillForm: function() {
    var cur=DB.getSettings().currency||'$';
    var suppId=(Utils.get('bill-supp')||{value:''}).value;
    var kind=(Utils.get('bill-kind')||{value:'goods'}).value;
    var gEl=Utils.get('bill-grns'), aEl=Utils.get('bill-amt-wrap');
    if(!gEl||!aEl) return;
    if(kind!=='goods'){
      gEl.innerHTML='';
      aEl.innerHTML='<div class="fg"><label class="fl">Amount *</label>'
        +'<input class="fi" id="bill-amt" type="number" step="0.01" min="0" placeholder="0.00" style="font-size:18px;font-weight:700"></div>';
      return;
    }
    if(!suppId){ gEl.innerHTML='<div style="font-size:12px;color:var(--t3);margin-bottom:10px">Choose the supplier to see the goods received from them that are not billed yet.</div>'; aEl.innerHTML=''; return; }
    var list=DB.unbilledGRNs(suppId);
    if(!list.length){
      gEl.innerHTML='<div style="background:var(--wab);border-radius:var(--r10);padding:12px;font-size:13px;color:var(--t1);margin-bottom:10px">'
        +'No goods from this supplier are waiting for a bill. Record the delivery first under <b>Received (GRN)</b>: '
        +'a bill for goods must match goods that arrived.</div>';
      aEl.innerHTML=''; return;
    }
    gEl.innerHTML='<div class="fl" style="margin-bottom:6px">Goods received, not billed yet. Tick the ones on this bill</div><div class="card" style="margin-bottom:10px">'
      +list.map(function(g){
        var on=Supply._billPick.indexOf(g.id)>-1;
        return '<label class="list-item" style="cursor:pointer"><input type="checkbox" '+(on?'checked ':'')+'onchange="Supply._toggleBillGRN(\''+g.id+'\',this.checked)" style="width:18px;height:18px;margin-right:10px">'
          +'<div class="list-info"><div class="list-name">'+g.id+' · '+Utils.date(g.date)+'</div>'
          +'<div class="list-meta">'+(g.items||[]).map(function(i){ return Utils.esc(i.name)+' ×'+i.receivedQty; }).join(', ')+(g.deliveryRef?' · '+Utils.esc(g.deliveryRef):'')+'</div></div>'
          +'<div class="list-right"><div class="list-val">'+Utils.cur(g.total,cur)+'</div></div></label>';
      }).join('')+'</div>';
    aEl.innerHTML='<div class="fg"><label class="fl">Extra charges on the bill</label>'
      +'<input class="fi" id="bill-extra" type="number" min="0" step="0.01" placeholder="Transport, loading… (0 if none)" oninput="Supply._billTotal()"></div>'
      +'<div id="bill-total" style="font-size:13px;color:var(--t2);background:var(--bg3);border-radius:var(--r10);padding:10px 12px;margin-bottom:10px"></div>';
    Supply._billTotal();
  },
  _toggleBillGRN: function(id, on) {
    Supply._billPick = Supply._billPick.filter(function(x){ return x!==id; });
    if(on) Supply._billPick.push(id);
    Supply._billTotal();
  },
  _billGoods: function() {
    return DB.getGRNs().filter(function(g){ return Supply._billPick.indexOf(g.id)>-1; })
      .reduce(function(a,g){ return a+(parseFloat(g.total)||0); },0);
  },
  _billTotal: function() {
    var el=Utils.get('bill-total'); if(!el) return;
    var cur=DB.getSettings().currency||'$';
    var goods=Supply._billGoods(), extra=parseFloat(Utils.val('bill-extra')||0)||0;
    el.innerHTML=Supply._billPick.length
      ? 'Goods '+Utils.cur(goods,cur)+(extra?' + charges '+Utils.cur(extra,cur):'')+' = <b style="color:var(--wa)">Bill '+Utils.cur(goods+extra,cur)+'</b>'
      : 'Tick the deliveries this bill is for';
  },

  saveBill: function() {
    var suppId=(Utils.get('bill-supp')||{value:''}).value;
    var kind=(Utils.get('bill-kind')||{value:'goods'}).value;
    if(!suppId){ Toast.show('Select a supplier','err'); return; }
    var supp=DB.getSuppliers().find(function(s){ return s.id===suppId; });
    var bill={ supplier: supp?supp.name:'Unknown', supplierId: suppId, kind: kind,
      ref: Utils.val('bill-ref'), date: Utils.val('bill-date')||Utils.today(), dueDate: Utils.val('bill-due'),
      notes: Utils.val('bill-notes') };
    if(kind==='goods'){
      var open=DB.unbilledGRNs(suppId);
      var picked=Supply._billPick.filter(function(id){ return open.some(function(g){ return g.id===id; }); });
      if(!picked.length){ Toast.show('Tick the goods this bill is for','err'); return; }
      var goods=Supply._billGoods(), extra=parseFloat(Utils.val('bill-extra')||0)||0;
      if(extra<0){ Toast.show('Extra charges cannot be negative','err'); return; }
      bill.grnIds=picked; bill.goodsTotal=goods; bill.extraCharges=extra; bill.total=goods+extra;
    } else {
      var amt=parseFloat(Utils.val('bill-amt')||0);
      if(!(amt>0)){ Toast.show('Enter the amount','err'); return; }
      bill.total=amt;
    }
    DB.createBill(bill);
    Supply._billPick=[];
    Toast.show('Bill saved ✓','ok');
    Modal.close();
    if (Router.current==='suppliers') Suppliers.render(); else Supply.render();
  },

  viewBill: function(id) {
    var b=DB.getSupplierBills().find(function(x){ return x.id===id; }); if(!b) return;
    var cur=DB.getSettings().currency||'$';
    var today=Utils.today();
    var isOverdue=b.status!=='Paid'&&b.dueDate&&b.dueDate<today;
    var kindLabel={goods:'Goods received',opening:'Opening balance',other:'Other'}[b.kind]||'Not linked to a delivery';
    var grns=(b.grnIds||[]).map(function(gid){ return DB.getGRNs().find(function(g){ return g.id===gid; }); }).filter(Boolean);
    var pays=Array.isArray(b.payments)?b.payments:(DB.billPaid(b)>0?[{amount:DB.billPaid(b),date:'',method:'',note:'Paid before payments were recorded'}]:[]);
    Modal.open({
      title:b.id, sub:Utils.esc(b.supplier), barColor:b.status==='Paid'?'var(--ok)':isOverdue?'var(--er)':'var(--wa)',
      body:'<div class="card card-body">'
          +'<div class="report-row"><span class="report-label">Supplier</span><span class="report-val">'+Utils.esc(b.supplier)+'</span></div>'
          +'<div class="report-row"><span class="report-label">For</span><span class="report-val">'+kindLabel+'</span></div>'
          +(b.ref?'<div class="report-row"><span class="report-label">Supplier Invoice No.</span><span class="report-val">'+Utils.esc(b.ref)+'</span></div>':'')
          +'<div class="report-row"><span class="report-label">Invoice Date</span><span class="report-val">'+Utils.date(b.date)+'</span></div>'
          +(b.dueDate?'<div class="report-row"><span class="report-label">Due Date</span><span class="report-val" style="color:'+(isOverdue?'var(--er)':'var(--t1)')+'">'+Utils.date(b.dueDate)+(isOverdue?' ⚠️ OVERDUE':'')+'</span></div>':'')
          +(b.goodsTotal!=null?'<div class="report-row"><span class="report-label">Goods</span><span class="report-val">'+Utils.cur(b.goodsTotal,cur)+'</span></div>':'')
          +(b.extraCharges?'<div class="report-row"><span class="report-label">Extra charges</span><span class="report-val">'+Utils.cur(b.extraCharges,cur)+'</span></div>':'')
          +'<div class="report-row"><span class="report-label">Total Amount</span><span class="report-val gold">'+Utils.cur(b.total,cur)+'</span></div>'
          +'<div class="report-row"><span class="report-label">Paid</span><span class="report-val" style="color:var(--ok)">'+Utils.cur(DB.billPaid(b),cur)+'</span></div>'
          +'<div class="report-row"><span class="report-label">Balance Due</span><span class="report-val" style="color:'+(b.balance>0?'var(--wa)':'var(--ok)')+'">'+Utils.cur(b.balance,cur)+'</span></div>'
          +(b.notes?'<div style="font-size:12px;color:var(--t2);margin-top:8px;padding-top:8px;border-top:1px solid var(--bd)">'+Utils.esc(b.notes)+'</div>':'')
          +'</div>'
          +(grns.length?'<div class="sec-title" style="margin:12px 0 6px">📦 Goods on this bill</div><div class="card">'
            +grns.map(function(g){
              return '<div class="list-item" onclick="Modal.close();Supply.viewGRN(\''+g.id+'\')" style="cursor:pointer">'
                +'<div class="list-info"><div class="list-name">'+g.id+' · '+Utils.date(g.date)+(g.locationName?' · '+Utils.esc(g.locationName):'')+'</div>'
                +'<div class="list-meta">'+(g.items||[]).map(function(i){ return Utils.esc(i.name)+' ×'+i.receivedQty+(i.condition&&i.condition!=='Good'?' ('+i.condition+')':''); }).join(', ')+'</div></div>'
                +'<div class="list-right"><div class="list-val">'+Utils.cur(g.total,cur)+'</div></div></div>';
            }).join('')+'</div>':'')
          +(!b.kind?'<div style="font-size:12px;color:var(--t3);margin-top:10px">This bill was recorded before bills were linked to deliveries.</div>':'')
          +(pays.length?'<div class="sec-title" style="margin:12px 0 6px">💳 Payments</div><div class="card">'
            +pays.map(function(p){
              return '<div class="list-item"><div class="list-info"><div class="list-name">'+(p.date?Utils.date(p.date):'Date not recorded')+(p.method?' · '+Utils.esc(p.method):'')+'</div>'
                +(p.note||p.by?'<div class="list-meta">'+Utils.esc([p.note,p.by].filter(Boolean).join(' · '))+'</div>':'')+'</div>'
                +'<div class="list-right"><div class="list-val" style="color:var(--ok)">'+Utils.cur(p.amount,cur)+'</div></div></div>';
            }).join('')+'</div>':''),
      footer:'<button class="btn-ghost" onclick="Modal.close()">Close</button>'
            +(Supply._can('bill')?'<button class="btn-ghost" onclick="Modal.close();Supply.openEditBill(\''+id+'\')">✏️ Edit</button>':'')
            +(b.status!=='Paid'?'<button class="btn-primary" style="flex:1" onclick="Modal.close();Supply.openPayBill(\''+id+'\')">💳 Pay Bill</button>':''),
    });
  },

  openEditBill: function(id) {
    if (!Supply._allow('bill')) return;
    var b=DB.getSupplierBills().find(function(x){ return x.id===id; }); if(!b) return;
    var cur=DB.getSettings().currency||'$', goods=(b.grnIds||[]).length>0, ship=DB.billShipment(id), paid=DB.billPaid(b);
    var fixed=function(t){ return '<div class="fi" style="background:var(--bg3);color:var(--t2)">'+t+'</div>'; };
    var note=function(t){ return '<div style="font-size:12px;color:var(--t3);margin-top:4px">'+t+'</div>'; };
    Modal.open({
      title:'Edit Supplier Bill', sub:b.id, barColor:'var(--wa)',
      body:'<div class="fg"><label class="fl">Supplier</label>'
          +(goods||ship?fixed(Utils.esc(b.supplier)):'<select class="fi" id="eb-supp">'+DB.getSuppliers().map(function(s){
              return '<option value="'+s.id+'"'+(s.id===b.supplierId?' selected':'')+'>'+Utils.esc(s.name)+'</option>'; }).join('')
            +(DB.getSuppliers().some(function(s){ return s.id===b.supplierId; })?'':'<option value="" selected>'+Utils.esc(b.supplier||'—')+'</option>')+'</select>')+'</div>'
          +'<div class="form-row">'
          +'<div class="fg"><label class="fl">Supplier Invoice Number</label><input class="fi" id="eb-ref" value="'+Supply._attr(b.ref||'')+'"></div>'
          +'<div class="fg"><label class="fl">Invoice Date</label><input class="fi" id="eb-date" type="date" value="'+Supply._attr(b.date||'')+'"></div></div>'
          +'<div class="fg"><label class="fl">Due Date</label><input class="fi" id="eb-due" type="date" value="'+Supply._attr(b.dueDate||'')+'"></div>'
          +(ship?'<div class="fg"><label class="fl">Amount</label>'+fixed(Utils.cur(b.total,cur))+note('This is a cost of shipment '+Utils.esc(ship.ref||ship.id)+', so the amount is fixed.')+'</div>'
            :goods?'<div class="fg"><label class="fl">Extra charges on the bill</label><input class="fi" id="eb-extra" type="number" min="0" step="0.01" value="'+(parseFloat(b.extraCharges)||0)+'">'
              +note('Goods: '+Utils.cur((parseFloat(b.total)||0)-(parseFloat(b.extraCharges)||0),cur)+'. To change them, edit the delivery under Received (GRN).')+'</div>'
            :'<div class="fg"><label class="fl">Amount *</label><input class="fi" id="eb-amt" type="number" min="0" step="0.01" value="'+(parseFloat(b.total)||0)+'"></div>')
          +'<div class="fg"><label class="fl">Notes</label><input class="fi" id="eb-notes" value="'+Supply._attr(b.notes||'')+'"></div>'
          +(paid>0?note(Utils.cur(paid,cur)+' is already paid on this bill and stays recorded.'):''),
      footer:'<button class="btn-ghost" onclick="Modal.close()">Cancel</button>'
            +'<button class="btn-primary" style="flex:1" onclick="Supply.saveEditBill(\''+id+'\')">💾 Update</button>',
    });
  },
  saveEditBill: function(id) {
    if (!Supply._allow('bill')) return;
    var b=DB.getSupplierBills().find(function(x){ return x.id===id; }); if(!b) return;
    var data={ ref: Utils.val('eb-ref'), date: Utils.val('eb-date')||b.date, dueDate: Utils.val('eb-due'), notes: Utils.val('eb-notes') };
    var supp=Utils.get('eb-supp')&&DB.getSuppliers().find(function(s){ return s.id===Utils.get('eb-supp').value; });
    if(supp){ data.supplierId=supp.id; data.supplier=supp.name; }
    if(Utils.get('eb-extra')){
      var extra=parseFloat(Utils.val('eb-extra')||0)||0;
      if(extra<0){ Toast.show('Extra charges cannot be negative','err'); return; }
      data.total=(parseFloat(b.total)||0)-(parseFloat(b.extraCharges)||0)+extra; data.extraCharges=extra;
    } else if(Utils.get('eb-amt')){
      var amt=parseFloat(Utils.val('eb-amt')||0);
      if(!(amt>0)){ Toast.show('Enter the amount','err'); return; }
      data.total=amt;
    }
    var err=DB.correctBill(id, data);
    if(err){ Toast.show(err,'err'); return; }
    Toast.show('Bill updated ✓','ok'); Modal.close(); Supply._refresh();
  },
  deleteBill: function(id) {
    if (!Supply._allow('bill')) return;
    var b=DB.getSupplierBills().find(function(x){ return x.id===id; }); if(!b) return;
    var ship=DB.billShipment(id), paid=DB.billPaid(b), cur=DB.getSettings().currency||'$';
    if(ship&&ship.status==='applied'){ Toast.show('This bill is a cost of shipment '+(ship.ref||ship.id)+', already applied to cost prices, so it can’t be deleted','err'); return; }
    // Its payments go with it, so they must not belong to a closed day
    var days=(Array.isArray(b.payments)?b.payments:paid>0?[{date:b.paidDate||b.date}]:[]).map(function(p){ return p.date; });
    if(!days.every(function(d){ return DB.needOpenDay(d); })) return;
    confirmDel('Delete bill '+id+' from '+(b.supplier||'this supplier')+'?'
      +(paid>0?' The '+Utils.cur(paid,cur)+' paid on it is removed too, and goes back into your cash figures.':'')
      +((b.grnIds||[]).length?' The goods stay in stock and show as not billed.':'')
      +(ship?' It is also taken off shipment '+(ship.ref||ship.id)+'.':''), function(){
      if(ship){ ship.costs=ship.costs.filter(function(c){ return c.billId!==id; }); DB.saveShipment(ship); }
      DB.deleteSupplierBill(id);
      Toast.show('Bill deleted','warn'); Supply._refresh();
    });
  },

  openPayBill: function(id) {
    var b=DB.getSupplierBills().find(function(x){ return x.id===id; }); if(!b) return;
    var cur=DB.getSettings().currency||'$';
    Modal.open({
      title:'Pay Bill', sub:Utils.esc(b.supplier)+' · '+Utils.cur(b.balance,cur)+' outstanding', barColor:'var(--ok)',
      body:'<div style="background:var(--gb3);border:1px solid rgba(201,168,76,.2);border-radius:var(--r10);padding:12px;margin-bottom:12px">'
          +'<div style="display:flex;justify-content:space-between;font-size:13px;margin-bottom:4px"><span style="color:var(--t2)">Total Bill</span><span style="font-weight:700">'+Utils.cur(b.total,cur)+'</span></div>'
          +'<div style="display:flex;justify-content:space-between;font-size:15px;font-weight:800"><span style="color:var(--wa)">Balance Due</span><span style="color:var(--wa)">'+Utils.cur(b.balance,cur)+'</span></div>'
          +'</div>'
          +'<div class="fg"><label class="fl">Amount Paying Now *</label>'
          +'<input class="fi" id="pb2-amt" type="number" value="'+(parseFloat(b.balance)||0).toFixed(2)+'" min="0.01" step="0.01" style="font-size:18px;font-weight:700;color:var(--ok)"></div>'
          +'<div class="form-row">'
          +'<div class="fg"><label class="fl">Payment Method</label>'
          +'<select class="fi" id="pb2-method"><option>Cash</option><option>Mobile Money</option><option>Bank Transfer</option><option>Cheque</option></select></div>'
          +'<div class="fg"><label class="fl">Date Paid</label><input class="fi" id="pb2-date" type="date" value="'+Utils.today()+'"></div></div>'
          +'<div class="fg"><label class="fl">Note</label><input class="fi" id="pb2-note" placeholder="e.g. receipt no., who received it"></div>',
      footer:'<button class="btn-ghost" onclick="Modal.close()">Cancel</button>'
            +'<button class="btn-primary" style="flex:1" onclick="Supply.payBill(\''+id+'\')">💳 Record Payment</button>',
    });
  },

  payBill: function(id) {
    var amt=parseFloat(Utils.val('pb2-amt')||0);
    if(!(amt>0)){ Toast.show('Enter valid amount','err'); return; }
    var paid=DB.payBill(id, amt, (Utils.get('pb2-method')||{value:'Cash'}).value, Utils.val('pb2-date')||Utils.today(), Utils.val('pb2-note'));
    if(!paid){ Toast.show('Nothing left to pay on this bill','err'); return; }
    var b=DB.getSupplierBills().find(function(x){ return x.id===id; });
    Toast.show(b&&b.status==='Paid'?'Bill fully paid ✅':'Payment recorded ✓','ok');
    Modal.close();
    if (Router.current==='suppliers') Suppliers.render(); else Supply.render();
  },

  // ══════════════════════════════════════════════════════════════════════════
  // TAB 5 — REORDER ALERTS + AUTO-PO
  // ══════════════════════════════════════════════════════════════════════════
  _renderReorder: function(el) {
    var settings=DB.getSettings(); var cur=settings.currency||'$';
    var products=DB.getProducts().filter(function(p){ return p.status!=='inactive'; });
    var suppliers=DB.getSuppliers();

    // Products needing reorder
    var needReorder=products.filter(function(p){ return p.qty<=(p.reorderPoint||p.lowLevel||5); });
    // Products fine
    var stockOK=products.filter(function(p){ return p.qty>(p.reorderPoint||p.lowLevel||5); });

    var reorderRows=needReorder.map(function(p){
      var pct=Math.min(100,Math.max(2,Math.round((p.qty/Math.max(p.reorderPoint||p.lowLevel||5,1))*100)));
      var isOut=p.qty===0;
      var lc=isOut?'var(--er)':'var(--wa)';
      var defaultSupp=suppliers.find(function(s){ return s.id===p.defaultSupplierId; });
      return '<div style="background:var(--bg3);border:1px solid var(--bd2);border-radius:var(--r12);padding:13px 14px;margin-bottom:10px">'
        +'<div style="display:flex;align-items:flex-start;justify-content:space-between;gap:10px;margin-bottom:10px">'
        +'<div><div style="font-size:14px;font-weight:700;color:var(--t1)">'+Utils.esc(p.name)+'</div>'
        +'<div style="font-size:11px;color:var(--t2);margin-top:3px">Current: <strong style="color:'+lc+'">'+p.qty+'</strong> · Reorder point: '+(p.reorderPoint||p.lowLevel||5)+'</div>'
        +'<div style="font-size:11px;color:var(--t3);margin-top:1px">Reorder qty: '+(p.reorderQty||20)+' · Cost price: '+Utils.cur(p.cost||0,cur)+'</div>'
        +'</div>'
        +'<span style="padding:3px 10px;border-radius:99px;font-size:9px;font-weight:800;background:'+lc+'18;color:'+lc+';border:1px solid '+lc+'40;white-space:nowrap">'+(isOut?'OUT OF STOCK':'LOW STOCK')+'</span>'
        +'</div>'
        +'<div class="progress" style="height:5px;margin-bottom:10px"><div class="progress-fill" style="width:'+pct+'%;background:'+lc+'"></div></div>'
        +'<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">'
        +(defaultSupp?'<span style="font-size:11px;color:var(--t2)">Supplier: <strong>'+Utils.esc(defaultSupp.name)+'</strong></span>':'<span style="font-size:11px;color:var(--t3)">No default supplier set</span>')
        +'<button class="btn-primary btn-sm" style="margin-left:auto" onclick="Supply.createAutoPO(\''+p.id+'\')">📋 Create PO</button>'
        +'<button class="btn-ghost btn-sm" onclick="Supply.openSetReorderLevels(\''+p.id+'\')">⚙️ Settings</button>'
        +'</div></div>';
    }).join('');

    el.innerHTML = '<div class="sec">'
      + (needReorder.length
          ? '<div style="background:rgba(239,68,68,.06);border:1px solid rgba(239,68,68,.15);border-radius:var(--r12);padding:12px 14px;margin-bottom:14px">'
            +'<div style="font-size:12px;font-weight:700;color:var(--er);margin-bottom:3px">⚠️ '+needReorder.length+' product'+(needReorder.length!==1?'s':'')+' need reordering</div>'
            +'<div style="font-size:11px;color:var(--t2)">Tap "Create PO" to auto-generate a Purchase Order</div></div>'
            + reorderRows
          : '<div style="background:var(--okb);border:1px solid var(--okbd);border-radius:var(--r12);padding:14px;text-align:center;font-size:14px;font-weight:600;color:var(--ok)">✓ All products are well stocked</div>')
      + (stockOK.length?'<div style="font-size:10px;color:var(--t3);text-align:center;margin-top:12px">'+stockOK.length+' other products at adequate stock levels</div>':'')
      + '</div>';
  },

  createAutoPO: function(productId) {
    var p=DB.getProducts().find(function(x){ return x.id===productId; }); if(!p) return;
    var suppliers=DB.getSuppliers();
    // suppOpts built via QuickCreate for auto-PO
    var cur=DB.getSettings().currency||'$';
    var orderQty=p.reorderQty||20;
    var total=orderQty*(parseFloat(p.cost)||0);

    Modal.open({
      title:'Create Purchase Order', sub:'Reorder: '+Utils.esc(p.name), barColor:'var(--in)',
      body:'<div style="background:var(--gb3);border:1px solid rgba(201,168,76,.2);border-radius:var(--r10);padding:12px;margin-bottom:12px">'
          +'<div style="font-size:13px;font-weight:700;color:var(--t1)">'+Utils.esc(p.name)+'</div>'
          +'<div style="font-size:11px;color:var(--t2);margin-top:4px">Current stock: <strong style="color:var(--er)">'+p.qty+'</strong> · Reorder qty: <strong>'+orderQty+'</strong></div>'
          +'</div>'
          +'<div class="fg"><label class="fl">Supplier *</label>'
          +'<select class="fi" id="auto-po-supp" onchange="Supply._onAutoPOSuppChange(this)">'+QuickCreate.supplierOptions(p.defaultSupplierId)+'</select></div>'
          +'<div class="form-row">'
          +'<div class="fg"><label class="fl">Order Quantity</label>'
          +'<input class="fi" id="auto-po-qty" type="number" value="'+orderQty+'" min="1" oninput="Supply._updateAutoPOTotal(\''+productId+'\',this.value)"></div>'
          +'<div class="fg"><label class="fl">Cost Price</label>'
          +'<input class="fi" id="auto-po-cost" type="number" value="'+(parseFloat(p.cost)||0).toFixed(2)+'" step="0.01" oninput="Supply._updateAutoPOTotal(\''+productId+'\',null)"></div>'
          +'</div>'
          +'<div id="auto-po-total" style="font-size:16px;font-weight:800;color:var(--g);text-align:right;padding:8px 0">PO Total: '+Utils.cur(total,cur)+'</div>',
      footer:'<button class="btn-ghost" onclick="Modal.close()">Cancel</button>'
            +'<button class="btn-primary" style="flex:1" onclick="Supply.saveAutoPO(\''+productId+'\')">💾 Create PO</button>',
    });
  },

  _updateAutoPOTotal: function(productId, newQty) {
    var qty  = parseInt((Utils.get('auto-po-qty')||{value:'0'}).value)||0;
    var cost = parseFloat((Utils.get('auto-po-cost')||{value:'0'}).value)||0;
    var cur  = DB.getSettings().currency||'$';
    var el   = Utils.get('auto-po-total');
    if (el) el.textContent = 'PO Total: '+Utils.cur(qty*cost,cur);
  },

  _onAutoPOSuppChange: function(sel) {
    QuickCreate.onSupplierChange(sel, function(newSupp) {
      var autoSel = Utils.get('auto-po-supp');
      if (autoSel) {
        autoSel.innerHTML = QuickCreate.supplierOptions(newSupp.id);
        autoSel.value = newSupp.id;
      }
    });
  },

  saveAutoPO: function(productId) {
    var p=DB.getProducts().find(function(x){ return x.id===productId; }); if(!p) return;
    var suppId=(Utils.get('auto-po-supp')||{value:''}).value;
    var qty=parseInt((Utils.get('auto-po-qty')||{value:'0'}).value)||0;
    var cost=parseFloat((Utils.get('auto-po-cost')||{value:'0'}).value)||0;
    if(!suppId){ Toast.show('Select a supplier','err'); return; }
    if(qty<1){ Toast.show('Enter quantity','err'); return; }
    var supp=DB.getSuppliers().find(function(s){ return s.id===suppId; });
    DB.addPurchaseOrder({
      supplier: supp?supp.name:'Unknown',
      supplierId: suppId,
      items:[{id:productId,name:p.name,qty:qty,costPrice:cost,orderedQty:qty}],
      total: qty*cost,
      date: Utils.today(),
      status:'Sent',
      autoGenerated:true,
    });
    // Save default supplier for next time
    DB.updateProduct(productId,{defaultSupplierId:suppId,reorderQty:qty});
    Toast.show('Purchase Order created ✓','ok');
    Modal.close();
    Supply.render();
  },

  openSetReorderLevels: function(id) {
    var p=DB.getProducts().find(function(x){ return x.id===id; }); if(!p) return;
    var suppliers=DB.getSuppliers();
    // suppOpts via QuickCreate
    Modal.open({
      title:'Reorder Settings', sub:Utils.esc(p.name), barColor:'var(--in)',
      body:'<div class="form-row">'
          +'<div class="fg"><label class="fl">Reorder Point</label>'
          +'<input class="fi" id="rl-point" type="number" value="'+(p.reorderPoint||p.lowLevel||5)+'" min="0">'
          +'<div style="font-size:10px;color:var(--t3);margin-top:3px">Alert when stock reaches this level</div></div>'
          +'<div class="fg"><label class="fl">Reorder Quantity</label>'
          +'<input class="fi" id="rl-qty" type="number" value="'+(p.reorderQty||20)+'" min="1">'
          +'<div style="font-size:10px;color:var(--t3);margin-top:3px">How many to order each time</div></div>'
          +'</div>'
          +'<div class="fg"><label class="fl">Default Supplier</label>'
          +'<select class="fi" id="rl-supp" onchange="Supply._onRLSuppChange(this)">'+QuickCreate.supplierOptions(p.defaultSupplierId,'— none —')+'</select></div>',
      footer:'<button class="btn-ghost" onclick="Modal.close()">Cancel</button>'
            +'<button class="btn-primary" style="flex:1" onclick="Supply.saveReorderSettings(\''+id+'\')">💾 Save</button>',
    });
  },

  _onRLSuppChange: function(sel) {
    QuickCreate.onSupplierChange(sel, function(newSupp) {
      var rlSel = Utils.get('rl-supp');
      if (rlSel) {
        rlSel.innerHTML = QuickCreate.supplierOptions(newSupp.id, '— none —');
        rlSel.value = newSupp.id;
      }
    });
  },

  saveReorderSettings: function(id) {
    DB.updateProduct(id,{
      reorderPoint: parseInt(Utils.val('rl-point')||5),
      reorderQty:   parseInt(Utils.val('rl-qty')||20),
      defaultSupplierId: (Utils.get('rl-supp')||{value:''}).value||null,
    });
    Toast.show('Reorder settings saved ✓','ok');
    Modal.close();
    Supply.render();
  },
};
