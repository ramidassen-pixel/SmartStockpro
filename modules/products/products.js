/* === products.js === */
var Products = {
  filter: 'All', search: '', editId: null, catFilter: 'All',
  _sel: null,   // Set of product ids while choosing products to clear their quantity

  render() {
    const pg = Utils.get('pg-products');
    if (!pg) return;
    const prods = DB.getProducts();
    const active = prods.filter(p=>p.status!=='inactive');
    const low = active.filter(p=>p.qty<=(p.lowLevel||5)&&p.qty>0).length;
    const out = active.filter(p=>p.qty===0).length;
    const cats = ['All', ...DB.getCategories()];
    pg.innerHTML = `
      <div class="page-header">
        <div><div class="page-title">Products</div>
          <div class="page-sub">${active.length} products · ${low} low · ${out} out</div></div>
        <div class="page-actions">
          ${(() => { const n = typeof Shortages !== 'undefined' ? Shortages.waiting().length : 0; return n ? `<button class="btn-ghost btn-sm" onclick="Shortages.open('waiting')" title="Customers waiting for goods" style="color:var(--wa);border-color:var(--wa)">⏳ ${n}</button>` : ''; })()}
          <button class="btn-ghost btn-sm" onclick="Products.openScanner()" title="Scan barcode">📷</button>
          ${this._can('manage_inventory') ? `<button class="btn-ghost btn-sm" onclick="Products.openCount()" title="Count stock">📋 Count</button>` : ''}
          ${this._can('manage_inventory') ? `<button class="btn-ghost btn-sm" onclick="Products.toggleSelect()" title="Choose products to clear their quantity">${this._sel ? '✕ Done' : '☑ Select'}</button>` : ''}
          ${this._can('create_products') ? `<button class="btn-primary btn-sm" onclick="Products.openAddModal()">+ Add</button>` : ''}
        </div>
      </div>
      <div class="search-bar">
        <span>🔍</span>
        <input placeholder="Search by name, SKU, category..." oninput="Products.setSearch(this.value)" value="${Utils.esc(this.search)}">
      </div>
      <div class="chips">
        ${['All','In Stock','Low Stock','Out of Stock'].map(f=>`<div class="chip${this.filter===f?' active':''}" onclick="Products.setFilter('${f}')">${f}</div>`).join('')}
      </div>
      <div class="chips" style="margin-top:-6px">
        ${cats.map(c=>`<div class="chip${this.catFilter===c?' active':''}" style="${this.catFilter===c?'':'opacity:.7'}" onclick="Products.setCatFilter('${Utils.esc(c)}')">${c==='All'?'🗂 All Categories':Products._catIcon(c)+' '+c}</div>`).join('')}
        <div class="chip" style="background:var(--bg3);color:var(--t3)" onclick="Products.manageCategories()">⚙️ Manage</div>
      </div>
      <div id="prod-value"></div>
      <div id="prod-selbar"></div>
      <div id="prod-list" class="sec"></div>`;
    this._renderList();
  },

  setFilter(f) { this.filter=f; this.render(); },
  setCatFilter(c) { this.catFilter=c; this.render(); },
  setSearch(v) { this.search=v; this._renderList(); },

  _catIcon(cat) {
    const icons = {Tiles:'🟫',Cement:'🧱',Tools:'🔧',Paint:'🎨',Plumbing:'🚰',Electrical:'💡',Adhesives:'🧪',Stone:'🪨',Mosaic:'◻️',Paving:'🟧',Other:'📦'};
    return icons[cat] || '📦';
  },

  _renderList() {
    const settings = DB.getSettings();
    const cur = settings.currency || '$';
    const rate = parseFloat(settings.lrdRate)||0;
    const all = DB.getProducts().filter(p => {
      if (p.status==='inactive') return false;
      if (this.catFilter!=='All' && (p.category||'Other')!==this.catFilter) return false;
      const fs = this.filter;
      if (fs!=='All') {
        if (fs==='In Stock'&&(p.qty===0||p.qty<=(p.lowLevel||5))) return false;
        if (fs==='Low Stock'&&!(p.qty<=(p.lowLevel||5)&&p.qty>0)) return false;
        if (fs==='Out of Stock'&&p.qty!==0) return false;
      }
      if (this.search) {
        const q = this.search.toLowerCase();
        return (p.name||'').toLowerCase().includes(q)||(p.sku||'').toLowerCase().includes(q)||(p.category||'').toLowerCase().includes(q);
      }
      return true;
    });
    const el = Utils.get('prod-list');
    if (!el) return;
    this._shown = all.map(p => p.id);
    this._renderValue(all, cur);
    this._renderSelBar();
    if (!all.length) {
      el.innerHTML = '<div class="empty"><div class="empty-icon">📦</div><div class="empty-title">No products found</div><div class="empty-sub">Try a different filter or add a product</div></div>';
      return;
    }
    const canEdit = this._can('edit_products'), canDel = this._can('delete_products'), canMoney = this._can('view_cost_profit');
    el.innerHTML = `<div class="card">${all.map(p=>{
      const st = p.qty===0?'Out of Stock':p.qty<=(p.lowLevel||5)?'Low Stock':'In Stock';
      const margin = p.price>0 ? Math.round(((p.price-p.cost)/p.price)*100) : 0;
      const lrdLine = rate ? `<div style="font-size:10px;color:var(--t3);margin-top:1px">≈ L$${(p.price*rate).toLocaleString(undefined,{maximumFractionDigits:0})}</div>` : '';
      const thumb = p.photo
        ? `<img src="${p.photo}" style="width:100%;height:100%;object-fit:cover;border-radius:var(--r10)">`
        : (p.emoji||this._catIcon(p.category));
      const sel = this._sel, on = sel && sel.has(p.id);
      return `<div class="list-item" ${sel ? `role="checkbox" aria-checked="${on}" onclick="Products.toggleOne('${p.id}')" style="cursor:pointer;${on ? 'box-shadow:inset 3px 0 0 var(--g);background:var(--gb)' : ''}"` : canEdit ? `onclick="Products.openEditModal('${p.id}')"` : ''}>
        ${sel ? `<span style="width:22px;height:22px;flex-shrink:0;margin-right:4px;border-radius:6px;display:flex;align-items:center;justify-content:center;font-size:14px;font-weight:900;border:2px solid ${on ? 'var(--g)' : 'var(--t3)'};background:${on ? 'var(--g)' : 'transparent'};color:#111">${on ? '✓' : ''}</span>` : ''}
        <div class="list-icon" style="background:var(--goldbg);font-size:20px;overflow:hidden;padding:0">${thumb}</div>
        <div class="list-info">
          <div class="list-name">${Utils.esc(p.name)}${(() => { const w = typeof Shortages !== 'undefined' ? Shortages.forProduct(p.id) : []; if (!w.length) return ''; const q = w.reduce((a, s) => a + (parseFloat(s.qty) || 0), 0); return ` <span class="badge badge-warn" title="Customers waiting for this product" onclick="event.stopPropagation();Shortages.open('waiting')" style="cursor:pointer">⏳ ${Utils.num(q)} owed to ${w.length === 1 ? Utils.esc(w[0].customerName) : w.length + ' customers'}</span>`; })()}</div>
          <div class="list-meta"><span class="badge badge-gold">${Utils.esc(p.category||'—')}</span> · SKU: ${Utils.esc(p.sku||'—')}</div>
          ${DB.hasLocations() ? `<div style="font-size:10.5px;color:var(--t3);margin-top:3px">📍 ${Locations.breakdown(p)}</div>` : ''}
          <div style="margin-top:5px"><div class="progress"><div class="progress-fill" style="width:${Math.min(100,Math.max(3,Utils.pct(p.qty,(p.lowLevel||5)*4)))}%;background:${p.qty===0?'var(--er)':p.qty<=(p.lowLevel||5)?'var(--wa)':'var(--ok)'}"></div></div></div>
        </div>
        <div class="list-right">
          <div class="list-val">${Utils.cur(p.price,cur)}</div>
          ${lrdLine}
          ${canMoney ? `<div style="font-size:10px;color:var(--ok);margin-top:2px">${margin}% margin</div>` : ''}
          <div style="margin-top:3px">${Utils.statusBadge(st)}</div>
          <div class="list-actions" ${sel ? 'style="display:none"' : ''}>
            ${canMoney && (p.priceLog||[]).length ? `<button class="btn-ghost btn-sm btn-icon" title="Price history" onclick="event.stopPropagation();Products.openPriceHistory('${p.id}')">🕘</button>` : ''}
            ${canEdit ? `<button class="btn-ghost btn-sm btn-icon" onclick="event.stopPropagation();Products.openEditModal('${p.id}')">✏️</button>` : ''}
            ${canDel ? `<button class="btn-danger btn-sm btn-icon" onclick="event.stopPropagation();Products.del('${p.id}','${Utils.esc(p.name)}')">🗑</button>` : ''}
          </div>
        </div>
      </div>`;}).join('')}</div>`;
  },

  // ── CLEAR QUANTITIES (several products at once) ───────────────────────
  // Choose products, then set their quantity to 0 at every location.
  // The products themselves, their prices and their sales history stay.
  toggleSelect() {
    if (!this._sel && !this._need('manage_inventory')) return;
    this._sel = this._sel ? null : new Set();
    this.render();
  },

  toggleOne(id) {
    if (!this._sel) return;
    this._sel.has(id) ? this._sel.delete(id) : this._sel.add(id);
    this._renderList();
  },

  _selectShown(on) {
    if (!this._sel) return;
    (this._shown || []).forEach(id => on ? this._sel.add(id) : this._sel.delete(id));
    this._renderList();
  },

  _selProducts() {
    const ids = this._sel || new Set();
    return DB.getProducts().filter(p => ids.has(p.id));
  },

  _renderSelBar() {
    const bar = Utils.get('prod-selbar'); if (!bar) return;
    if (!this._sel) { bar.innerHTML = ''; return; }
    const chosen = this._selProducts(), n = chosen.length;
    const units = chosen.reduce((a, p) => a + Math.max(0, parseFloat(p.qty) || 0), 0);
    const shown = this._shown || [], allOn = shown.length && shown.every(id => this._sel.has(id));
    bar.innerHTML = `<div class="card" style="position:sticky;top:0;z-index:5;padding:10px 12px;margin:0 0 10px;display:flex;flex-wrap:wrap;align-items:center;gap:8px;border:1px solid var(--g)">
      <div style="flex:1;min-width:140px;font-size:13px"><b>${n}</b> selected${n ? ` · ${Utils.num(units)} in stock` : ' — tap products to choose them'}</div>
      <button class="btn-ghost btn-sm" onclick="Products._selectShown(${allOn ? 'false' : 'true'})">${allOn ? 'Unselect all' : 'Select all shown'}</button>
      <button class="btn-danger btn-sm" ${n ? '' : 'disabled style="opacity:.5"'} onclick="Products.clearSelectedQty()">🧹 Clear quantity</button>
    </div>`;
  },

  clearSelectedQty() {
    if (!this._need('manage_inventory')) return;
    const chosen = this._selProducts();
    if (!chosen.length) { Toast.show('Choose at least one product', 'warn'); return; }
    const withStock = chosen.filter(p => DB.getLocations().some(l => DB.stockAt(p, l.id) !== 0));
    const units = chosen.reduce((a, p) => a + Math.max(0, parseFloat(p.qty) || 0), 0);
    if (!withStock.length) { Toast.show('These products already have no stock', 'warn'); return; }
    const names = withStock.slice(0, 5).map(p => '• ' + p.name).join('\n') + (withStock.length > 5 ? '\n… and ' + (withStock.length - 5) + ' more' : '');
    if (!confirm('Set the quantity to 0 for ' + withStock.length + ' product' + (withStock.length > 1 ? 's' : '') + ' (' + Utils.num(units) + ' in stock now)?\n\n'
      + names + '\n\nThe products, prices and sales stay. Only the quantity is cleared.')) return;
    withStock.forEach(p => {
      // every location, so nothing is left in a warehouse
      DB.getLocations().forEach(l => {
        const have = DB.stockAt(DB.getProducts().find(x => x.id === p.id), l.id);
        if (have) DB.changeStock(p.id, l.id, -have, { type: 'adjustment', refType: 'manual', note: 'Quantity cleared' });
      });
    });
    Toast.show('Quantity cleared ✓ — ' + withStock.length + ' product' + (withStock.length > 1 ? 's' : '') + ' now at 0', 'ok');
    this._sel = null;
    this.render();
    if (typeof Stock !== 'undefined') Stock.render();
    if (typeof Notifs !== 'undefined') Notifs.check();
  },

  // ── STOCK VALUE (for the products listed, so it follows the filters) ─────
  _renderValue(list, cur) {
    const box = Utils.get('prod-value');
    if (!box) return;
    if (!this._can('view_cost_profit')) { box.innerHTML = ''; return; }
    const n = v => parseFloat(v) || 0;
    let atCost = 0, atPrice = 0, units = 0, noCost = 0;
    list.forEach(p => {
      const q = Math.max(0, n(p.qty)); units += q;
      atCost += q * n(p.cost); atPrice += q * n(p.price);
      if (q > 0 && !n(p.cost)) noCost++;
    });
    const filtered = this.filter !== 'All' || this.catFilter !== 'All' || this.search;
    let byLoc = '';
    if (DB.hasLocations()) {
      byLoc = DB.getLocations().map(l => {
        const v = list.reduce((a, p) => a + Math.max(0, DB.stockAt(p, l.id)) * n(p.cost), 0);
        return Utils.esc(l.name) + ': <b>' + Utils.cur(v, cur) + '</b>';
      }).join(' · ');
    }
    const tile = (label, val, color) => `<div style="flex:1;min-width:0">
        <div style="font-size:10px;color:var(--t3);text-transform:uppercase;letter-spacing:.04em">${label}</div>
        <div style="font-size:16px;font-weight:800;color:${color||'var(--t1)'};white-space:nowrap">${val}</div></div>`;
    box.innerHTML = `<div class="card card-body" style="margin:0 0 10px">
      <div style="font-size:11px;color:var(--t3);margin-bottom:6px">📦 Stock value${filtered ? ' — products shown' : ''} · ${Utils.num(units)} units</div>
      <div style="display:flex;gap:10px">
        ${tile('At cost', Utils.cur(atCost, cur))}
        ${tile('At selling price', Utils.cur(atPrice, cur))}
        ${tile('Profit if all sold', Utils.cur(atPrice - atCost, cur), 'var(--ok)')}
      </div>
      ${byLoc ? `<div style="font-size:11px;color:var(--t3);margin-top:6px">📍 At cost — ${byLoc}</div>` : ''}
      ${noCost ? `<div style="font-size:11px;color:var(--wa);margin-top:4px">⚠ ${noCost} product${noCost>1?'s have':' has'} stock but no cost price — the value at cost is too low</div>` : ''}
    </div>`;
  },

  // ── PERMISSIONS ─────────────────────────────────────────────────────────
  _can(k)  { return typeof Perms === 'undefined' || Perms.can(k); },
  _need(k) { return typeof Perms === 'undefined' || Perms.need(k); },

  openAddModal() {
    if (!this._need('create_products')) return;
    this.editId = null;
    this._photoData = null;
    Modal.open({
      title:'Add Product', sub:'Fill in product details',
      body: this._form(),
      footer:`<button class="btn-ghost" onclick="Modal.close()">Cancel</button>
              <button class="btn-ghost" style="flex:1" onclick="Products.save(true)">💾 Save & Add New</button>
              <button class="btn-primary" style="flex:1" onclick="Products.save()">💾 Save Product</button>`,
    });
  },

  openEditModal(id) {
    if (!this._need('edit_products')) return;
    this.editId = id;
    const p = DB.getProducts().find(x=>x.id===id);
    if (!p) return;
    this._photoData = p.photo || null;
    Modal.open({
      title:'Edit Product', sub:p.name,
      body: this._form(p),
      footer:`<button class="btn-ghost" onclick="Modal.close()">Cancel</button>
              <button class="btn-primary" style="flex:1" onclick="Products.save()">💾 Update</button>`,
    });
  },

  _form(p) {
    p = p || {};
    const cats = DB.getCategories();
    const sku = p.sku || Products._suggestSku(p.name, p.category);
    return `
      <div class="fg" style="text-align:center;margin-bottom:14px">
        <label class="fl" style="text-align:center;display:block">Product Photo</label>
        <div id="pf-photo-preview" onclick="Utils.get('pf-photo-input').click()"
             style="width:88px;height:88px;border-radius:var(--r14);background:var(--bg3);border:2px dashed var(--bd2);
             margin:0 auto;display:flex;align-items:center;justify-content:center;font-size:30px;cursor:pointer;overflow:hidden">
          ${p.photo ? `<img src="${p.photo}" style="width:100%;height:100%;object-fit:cover">` : '📷'}
        </div>
        <input type="file" id="pf-photo-input" accept="image/*" capture="environment" style="display:none" onchange="Products.onPhotoSelected(this)">
        <div style="font-size:11px;color:var(--t3);margin-top:6px">Tap to add a photo (optional)</div>
      </div>
      <div class="fg"><label class="fl">Product Name *</label>
        <input class="fi" id="pf-name" value="${Utils.esc(p.name||'')}" placeholder="${p.id ? 'e.g. Ceramic Floor Tile' : 'Type a name — products you already have show below'}" oninput="Products.onNameChange()" autocomplete="off">
        <div id="pf-sugg"></div></div>
      <div class="form-row">
        <div class="fg"><label class="fl">SKU / Barcode</label>
          <div style="display:flex;gap:6px">
            <input class="fi" id="pf-sku" value="${Utils.esc(sku)}" placeholder="Auto-generated" style="flex:1">
            <button type="button" class="btn-ghost btn-sm" onclick="Products.regenSku()" title="Regenerate">🔄</button>
          </div></div>
        <div class="fg"><label class="fl">Category</label>
          <select class="fi" id="pf-cat" onchange="Products.regenSku()">${cats.map(c=>`<option${p.category===c?' selected':''}>${c}</option>`).join('')}</select></div>
      </div>
      <div class="form-row-3">
        <div class="fg"><label class="fl">${DB.hasLocations() && p.id ? 'Total quantity *' : 'Quantity *'}</label>
          <input class="fi" id="pf-qty" type="number" value="${p.qty||0}" min="0">
          ${DB.hasLocations() && p.id ? `<div style="font-size:10.5px;color:var(--t3);margin-top:4px">${Locations.breakdown(p)} · a change here goes to ${Utils.esc(DB.getLocations()[0].name)}</div>` : ''}</div>
        ${this._can('view_cost_profit') ? `<div class="fg"><label class="fl">Cost Price</label>
          <input class="fi" id="pf-cost" type="number" step="0.01" value="${p.cost||0}" min="0"></div>`
        : !p.id ? `<div class="fg"><label class="fl">Cost Price</label>
          <input class="fi" id="pf-cost" type="number" step="0.01" placeholder="Hidden after saving" min="0"></div>` : ''}
        <div class="fg"><label class="fl">Selling Price *</label>
          <input class="fi" id="pf-price" type="number" step="0.01" value="${p.price||0}" min="0"></div>
      </div>
      ${p.id && (p.priceLog||[]).length ? `<details style="margin:-4px 0 12px"><summary style="cursor:pointer;font-size:12px;color:var(--t2)">🕘 Price history (${p.priceLog.length} change${p.priceLog.length>1?'s':''})</summary>
        <div style="margin-top:6px">${this._priceHistoryHtml(p)}</div></details>` : ''}
      ${DB.hasLocations() && !p.id ? `<div class="fg"><label class="fl">📍 Stock location *</label>
        ${Locations.select('pf-loc')}
        <div style="font-size:10.5px;color:var(--t3);margin-top:4px">The quantity above is put in this location</div></div>` : ''}
      <div class="form-row">
        <div class="fg"><label class="fl">Low Stock Alert</label>
          <input class="fi" id="pf-low" type="number" value="${p.lowLevel||5}" min="0"></div>
        <div class="fg"><label class="fl">Unit</label>
          <select class="fi" id="pf-unit">${['Box','Pcs','Bag','Roll','Litre','Kg','Set'].concat(p.unit && !['Box','Pcs','Bag','Roll','Litre','Kg','Set'].includes(p.unit) ? [p.unit] : []).map(u=>`<option${p.unit===u?' selected':''}>${Utils.esc(u)}</option>`).join('')}</select></div>
      </div>
      <div class="fg"><label class="fl">Description</label>
        <textarea class="fi" id="pf-desc" rows="2" placeholder="Optional...">${Utils.esc(p.desc||'')}</textarea></div>
      <div style="text-align:center;margin-top:4px">
        <button type="button" class="btn-ghost btn-sm" onclick="Products.printLabel('${p.id||''}')" ${!p.id?'disabled style="opacity:.4"':''}>🏷️ Print SKU Label</button>
      </div>
    `;
  },

  // ── PHOTO HANDLING ─────────────────────────────────────────────────────
  onPhotoSelected(input) {
    const file = input.files && input.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = function(e) {
      Products._resizeImage(e.target.result, 400, 400, function(resized) {
        Products._photoData = resized;
        const prev = Utils.get('pf-photo-preview');
        if (prev) prev.innerHTML = `<img src="${resized}" style="width:100%;height:100%;object-fit:cover">`;
      });
    };
    reader.readAsDataURL(file);
  },

  _resizeImage(src, maxW, maxH, callback) {
    const img = new Image();
    img.onload = function() {
      let w = img.width, h = img.height;
      if (w > maxW || h > maxH) { const r = Math.min(maxW/w, maxH/h); w = Math.round(w*r); h = Math.round(h*r); }
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      c.getContext('2d').drawImage(img, 0, 0, w, h);
      callback(c.toDataURL('image/jpeg', 0.8));
    };
    img.onerror = function() { callback(src); };
    img.src = src;
  },

  // ── SKU GENERATION ──────────────────────────────────────────────────────
  _suggestSku(name, category) {
    const catPrefix = {
      Tiles:'TIL', Cement:'CEM', Tools:'TOL', Paint:'PNT', Plumbing:'PLB',
      Electrical:'ELC', Adhesives:'ADH', Stone:'STN', Mosaic:'MOS', Paving:'PAV', Other:'OTH',
    };
    const prefix = catPrefix[category] || (category ? category.slice(0,3).toUpperCase() : 'PRD');
    const namePart = (name||'').replace(/[^a-zA-Z0-9]/g,'').slice(0,3).toUpperCase() || 'XXX';
    const rand = Math.floor(100 + Math.random()*900);
    return prefix + '-' + namePart + rand;
  },

  onNameChange() {
    const skuEl = Utils.get('pf-sku');
    if (skuEl && !skuEl.dataset.touched && !this.editId) {
      const name = Utils.val('pf-name');
      const cat  = (Utils.get('pf-cat')||{value:'Other'}).value;
      skuEl.value = Products._suggestSku(name, cat);
    }
    if (!this.editId) this._showSuggestions(Utils.val('pf-name'));
  },

  // ── EXISTING-PRODUCT SUGGESTIONS (Add Product) ─────────────────────────
  // While typing a name, list products that already exist with their stock,
  // so picking one adds stock to it instead of creating a duplicate.
  _matchProducts(text) {
    const norm = s => String(s||'').toLowerCase().replace(/\s*[x×]\s*/g,'x');
    const words = norm(text).split(/[\s\-–,]+/).filter(Boolean);
    if (!words.length) return [];
    return DB.getProducts()
      .filter(p => p.status !== 'inactive')
      .filter(p => { const hay = norm(p.name) + ' ' + norm(p.sku); return words.every(w => hay.includes(w)); })
      .sort((a,b) => {
        const an = norm(a.name).startsWith(words[0]) ? 0 : 1, bn = norm(b.name).startsWith(words[0]) ? 0 : 1;
        return an - bn || String(a.name).localeCompare(String(b.name));
      })
      .slice(0, 8);
  },

  _showSuggestions(text) {
    const box = Utils.get('pf-sugg');
    if (!box) return;
    const list = this._matchProducts(text);
    if (!list.length) { box.innerHTML = ''; return; }
    box.innerHTML = `
      <div style="margin-top:6px;border:1px solid var(--bd2);border-radius:var(--r14);background:var(--bg3);overflow:hidden">
        <div style="font-size:11px;color:var(--t3);padding:7px 12px 4px">Already in your products — tap one to add stock</div>
        ${list.map(p => {
          const qty = parseFloat(p.qty)||0, low = qty <= (parseFloat(p.lowLevel)||0);
          return `<button type="button" onclick="Products.pickExisting('${p.id}')"
            style="display:flex;align-items:center;gap:10px;width:100%;text-align:left;padding:9px 12px;border:0;border-top:1px solid var(--bd);background:none;color:inherit;cursor:pointer;font:inherit">
            <span style="flex:1;min-width:0">
              <span style="display:block;font-weight:600;font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${Utils.esc(p.name)}</span>
              <span style="display:block;font-size:11px;color:var(--t3)">${Utils.esc(p.category||'')} · ${Utils.cur(p.price)}${DB.hasLocations() ? ' · 📍 ' + Locations.breakdown(p) : ''}</span>
            </span>
            <span style="font-size:12px;font-weight:700;white-space:nowrap;color:${low ? 'var(--er)' : 'var(--ok)'}">${Utils.num(qty)} ${Utils.esc(p.unit||'')} in stock</span>
          </button>`;
        }).join('')}
      </div>`;
  },

  // ── PRICE HISTORY ──────────────────────────────────────────────────────
  // Every change of selling price or cost price, newest first (kept in
  // product.priceLog by DB.updateProduct). Cost lines only for view_cost_profit.
  _priceHistoryHtml(p) {
    const cur = DB.getSettings().currency || '$', money = this._can('view_cost_profit');
    const rows = (p.priceLog || []).filter(e => money || e.field === 'price').slice().reverse();
    if (!rows.length) return '<div style="font-size:12px;color:var(--t3)">No price changes recorded yet.</div>';
    return rows.map(e => {
      const up = e.to > e.from, pct = e.from ? Math.round((e.to - e.from) / e.from * 100) : null;
      const d = new Date(e.at), when = isNaN(d) ? '' : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) + ' ' + d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
      return `<div style="display:flex;gap:10px;align-items:flex-start;padding:7px 2px;border-bottom:1px solid var(--bd)">
        <div style="font-size:15px">${e.field === 'price' ? '🏷️' : '📦'}</div>
        <div style="flex:1;min-width:0">
          <div style="font-size:12.5px;font-weight:600">${e.field === 'price' ? 'Selling price' : 'Cost price'}:
            ${Utils.cur(e.from, cur)} → <span style="color:${up ? 'var(--er)' : 'var(--ok)'}">${Utils.cur(e.to, cur)}</span>
            ${pct !== null ? `<span style="font-size:11px;color:var(--t3)">(${up ? '+' : ''}${pct}%)</span>` : ''}</div>
          <div style="font-size:11px;color:var(--t3)">${Utils.esc(when)}${e.by ? ' · ' + Utils.esc(e.by) : ''}${e.note ? ' · ' + Utils.esc(e.note) : ''}</div>
        </div></div>`;
    }).join('');
  },

  openPriceHistory(id) {
    if (!this._need('view_cost_profit')) return;
    const p = DB.getProducts().find(x => x.id === id);
    if (!p) return;
    Modal.open({
      title: '🕘 Price history', sub: Utils.esc(p.name),
      body: `<div style="display:flex;gap:8px;margin-bottom:10px">
          <div class="card" style="flex:1;padding:10px;margin:0"><div style="font-size:11px;color:var(--t3)">Selling price now</div><div style="font-weight:800">${Utils.cur(p.price)}</div></div>
          <div class="card" style="flex:1;padding:10px;margin:0"><div style="font-size:11px;color:var(--t3)">Cost price now</div><div style="font-weight:800">${Utils.cur(p.cost)}</div></div>
        </div>${this._priceHistoryHtml(p)}`,
      footer: `<button class="btn-ghost" style="flex:1" onclick="Modal.close()">Close</button>`,
    });
  },

  // ── STOCK COUNT ────────────────────────────────────────────────────────
  // One list of every product with a box for the counted quantity. Only rows
  // that are filled in and differ from the app are saved, each as a
  // 'count' stock movement at the chosen location.
  openCount() {
    if (!this._need('manage_inventory')) return;
    const locSel = DB.hasLocations()
      ? `<div class="fg"><label class="fl">📍 Location being counted</label>${Locations.select('sc-loc', null, 'Products._countLocChanged()')}</div>` : '';
    Modal.open({
      title: '📋 Stock Count', sub: 'Type what you count. Leave a box empty to skip that product.',
      body: `${locSel}
        <div class="search-bar" style="margin:0 0 8px"><span>🔍</span>
          <input id="sc-q" placeholder="Find a product… (e.g. 24x48)" oninput="Products._countFilter(this.value)" autocomplete="off"></div>
        <div id="sc-sum"></div>
        <div id="sc-rows"></div>`,
      footer: `<button class="btn-ghost" onclick="Products._countCancel()">Cancel</button>
               <button class="btn-primary" style="flex:1" id="sc-save" onclick="Products.saveCount()">✓ Save count</button>`,
    });
    this._countRows();
  },

  _countLoc() { return (Utils.get('sc-loc')||{}).value || DB.mainLocationId(); },

  _countRows() {
    const el = Utils.get('sc-rows'); if (!el) return;
    const loc = this._countLoc();
    const prods = DB.getProducts().filter(p => p.status !== 'inactive')
      .sort((a,b) => String(a.name).localeCompare(String(b.name)));
    el.innerHTML = prods.map(p => {
      const now = DB.stockAt(p, loc);
      return `<div class="sc-row" data-id="${p.id}" data-q="${Utils.esc(String(p.name||'').toLowerCase().replace(/\s*[x×]\s*/g,'x') + ' ' + String(p.sku||'').toLowerCase())}"
        style="display:flex;align-items:center;gap:10px;padding:8px 2px;border-bottom:1px solid var(--bd)">
        <div style="flex:1;min-width:0">
          <div style="font-weight:600;font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${Utils.esc(p.name)}</div>
          <div style="font-size:11px;color:var(--t3)">In app: <b>${Utils.num(now)}</b> ${Utils.esc(p.unit||'')}<span class="sc-diff"></span></div>
        </div>
        <input class="fi sc-in" type="number" min="0" inputmode="numeric" placeholder="Count" data-now="${now}" data-cost="${parseFloat(p.cost)||0}"
          style="width:86px;text-align:center" oninput="Products._countChanged(this)" onkeydown="Products._countKey(event,this)">
      </div>`;
    }).join('') || '<div class="empty"><div class="empty-title">No products</div></div>';
    this._countChanged();
  },

  _countChanged(inp) {
    if (inp) {
      const d = inp.closest('.sc-row').querySelector('.sc-diff');
      const v = inp.value.trim(), diff = v === '' ? 0 : (parseFloat(v)||0) - parseFloat(inp.dataset.now);
      const val = diff * (parseFloat(inp.dataset.cost) || 0), money = this._can('view_cost_profit');
      d.innerHTML = v === '' ? '' : diff === 0 ? ' · <span style="color:var(--ok)">matches ✓</span>'
        : ` · <span style="color:${diff>0?'var(--ok)':'var(--er)'};font-weight:700">${diff>0?'+':''}${Utils.num(diff)}`
          + (money && val ? ` (${diff>0?'+':'−'}${Utils.cur(Math.abs(val))})` : '') + `</span>`;
    }
    this._countSummary();
    const n = this._countChanges().length, btn = Utils.get('sc-save');
    if (btn) btn.textContent = n ? `✓ Save count (${n} change${n>1?'s':''})` : '✓ Save count';
  },

  _countChanges() {
    return [...document.querySelectorAll('#sc-rows .sc-in')]
      .filter(i => i.value.trim() !== '' && (parseFloat(i.value)||0) !== parseFloat(i.dataset.now))
      .map(i => ({ id: i.closest('.sc-row').dataset.id, counted: Math.max(0, parseFloat(i.value)||0), now: parseFloat(i.dataset.now), cost: parseFloat(i.dataset.cost)||0 }));
  },

  // Money value of the differences found, at cost price
  _countValue(changes) {
    let short = 0, extra = 0, noCost = 0;
    changes.forEach(c => {
      const v = (c.counted - c.now) * c.cost;
      if (!c.cost) noCost++;
      if (v < 0) short += -v; else extra += v;
    });
    return { short, extra, net: extra - short, noCost };
  },

  _countSummary() {
    const box = Utils.get('sc-sum'); if (!box) return;
    const ch = this._countChanges();
    if (!ch.length || !this._can('view_cost_profit')) { box.innerHTML = ''; return; }
    const v = this._countValue(ch);
    const cell = (label, val, color) => `<div style="flex:1;text-align:center"><div style="font-size:10.5px;color:var(--t3)">${label}</div><div style="font-weight:800;color:${color}">${val}</div></div>`;
    box.innerHTML = `<div class="card" style="padding:9px 6px;margin:0 0 8px;display:flex;gap:4px">
        ${cell('Missing (at cost)', Utils.cur(v.short), v.short ? 'var(--er)' : 'var(--t2)')}
        ${cell('Extra found', Utils.cur(v.extra), v.extra ? 'var(--ok)' : 'var(--t2)')}
        ${cell('Net', (v.net < 0 ? '−' : v.net > 0 ? '+' : '') + Utils.cur(Math.abs(v.net)), v.net < 0 ? 'var(--er)' : v.net > 0 ? 'var(--ok)' : 'var(--t2)')}
      </div>${v.noCost ? `<div style="font-size:11px;color:var(--wa);margin:-4px 0 8px">⚠ ${v.noCost} counted product${v.noCost>1?'s have':' has'} no cost price, so ${v.noCost>1?'they are':'it is'} not in these totals</div>` : ''}`;
  },

  _countKey(e, inp) {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const all = [...document.querySelectorAll('#sc-rows .sc-row')].filter(r => r.style.display !== 'none').map(r => r.querySelector('.sc-in'));
    const next = all[all.indexOf(inp) + 1];
    if (next) { next.focus(); next.select(); }
  },

  _countFilter(text) {
    const words = String(text||'').toLowerCase().replace(/\s*[x×]\s*/g,'x').split(/[\s\-–,]+/).filter(Boolean);
    document.querySelectorAll('#sc-rows .sc-row').forEach(r => {
      r.style.display = words.every(w => r.dataset.q.includes(w)) ? '' : 'none';
    });
  },

  _countLocChanged() {
    // Counts typed so far belong to the old location, so start the list again
    if (document.querySelectorAll('#sc-rows .sc-in').length && [...document.querySelectorAll('#sc-rows .sc-in')].some(i => i.value.trim() !== ''))
      Toast.show('Location changed — the counts you typed were cleared', 'warn');
    this._countRows();
    const q = Utils.get('sc-q'); if (q) this._countFilter(q.value);
  },

  _countCancel() {
    const n = this._countChanges().length;
    if (n && !confirm('Discard ' + n + ' counted change' + (n>1?'s':'') + '?')) return;
    Modal.close();
  },

  saveCount() {
    if (!this._need('manage_inventory')) return;
    const changes = this._countChanges();
    if (!changes.length) { Toast.show('Nothing to save — no count differs from the app', 'warn'); return; }
    const loc = this._countLoc();
    const countId = Utils.uid('CNT');
    changes.forEach(c => {
      const diff = c.counted - c.now;
      DB.changeStock(c.id, loc, diff, { type: 'count', refType: 'count', refId: countId, note: 'Stock count',
        unitCost: c.cost, value: Math.round(diff * c.cost * 100) / 100 });
    });
    const v = this._countValue(changes), money = this._can('view_cost_profit') && (v.short || v.extra);
    Toast.show('Stock count saved ✓ — ' + changes.length + ' product' + (changes.length>1?'s':'') + ' updated' + (DB.hasLocations() ? ' in ' + DB.locationName(loc) : '')
      + (money ? ' · net ' + (v.net < 0 ? '−' : '+') + Utils.cur(Math.abs(v.net)) + ' at cost' : ''), 'ok');
    Modal.close();
    this.render();
    if (typeof Stock !== 'undefined') Stock.render();
    if (typeof Notifs !== 'undefined') Notifs.check();
  },

  pickExisting(id) {
    if (!this._need('manage_inventory')) return;
    const p = DB.getProducts().find(x => x.id === id);
    if (!p) return;
    Modal.close();
    setTimeout(function(){
      Stock.openAdjustProduct(p.id, p.name);
      const q = Utils.get('adj-qty'); if (q) q.focus();
    }, 220);
  },

  regenSku() {
    const name = Utils.val('pf-name');
    const cat  = (Utils.get('pf-cat')||{value:'Other'}).value;
    const skuEl = Utils.get('pf-sku');
    if (skuEl) skuEl.value = Products._suggestSku(name, cat);
  },

  // ── BARCODE SCANNER (camera-based, BarcodeDetector API with fallback) ──
  openScanner() {
    if (!('BarcodeDetector' in window)) {
      Modal.open({
        title:'📷 Scanner Unavailable', barColor:'var(--wa)',
        body: '<div style="text-align:center;padding:20px 10px">'
          + '<div style="font-size:42px;margin-bottom:12px">⚠️</div>'
          + '<div style="font-size:13px;color:var(--t2);line-height:1.7">Your browser doesn\'t support camera barcode scanning yet. You can still search products by typing their SKU code in the search bar.</div>'
          + '</div>',
        footer: '<button class="btn-primary btn-full" onclick="Modal.close()">OK</button>',
      });
      return;
    }
    Modal.open({
      title:'📷 Scan Barcode / SKU', barColor:'var(--in)',
      body: '<div style="text-align:center">'
        + '<video id="scanner-video" style="width:100%;border-radius:var(--r12);background:#000" autoplay playsinline muted></video>'
        + '<div id="scanner-result" style="margin-top:12px;font-size:12px;color:var(--t2)">Point camera at a barcode or printed SKU label...</div>'
        + '</div>',
      footer: '<button class="btn-ghost btn-full" onclick="Products.closeScanner()">Close Scanner</button>',
    });
    setTimeout(() => Products._startScanner(), 250);
  },

  _scannerStream: null,

  _startScanner() {
    const video = Utils.get('scanner-video');
    if (!video) return;
    navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } })
      .then(stream => {
        Products._scannerStream = stream;
        video.srcObject = stream;
        const detector = new BarcodeDetector({ formats: ['code_128','ean_13','ean_8','upc_a','upc_e','qr_code'] });
        const scanLoop = () => {
          if (!Products._scannerStream) return;
          detector.detect(video).then(codes => {
            if (codes.length) {
              Products._onScanResult(codes[0].rawValue);
            } else {
              requestAnimationFrame(scanLoop);
            }
          }).catch(() => requestAnimationFrame(scanLoop));
        };
        scanLoop();
      })
      .catch(err => {
        const resEl = Utils.get('scanner-result');
        if (resEl) resEl.innerHTML = '<span style="color:var(--er)">Camera access denied or unavailable.</span>';
      });
  },

  closeScanner() {
    if (Products._scannerStream) {
      Products._scannerStream.getTracks().forEach(t => t.stop());
      Products._scannerStream = null;
    }
    Modal.close();
  },

  _onScanResult(code) {
    Products.closeScanner();
    const prods = DB.getProducts();
    const match = prods.find(p => p.sku && p.sku.toLowerCase() === code.toLowerCase());
    const saleActive = !!Utils.get('s-prod-search');
    if (match) {
      if (saleActive && typeof Sales !== 'undefined') {
        Sales.addToCartById(match.id);
        Toast.show('Added: ' + match.name, 'ok');
      } else {
        Toast.show('Found: ' + match.name, 'ok');
        setTimeout(() => Products.openEditModal(match.id), 300);
      }
    } else {
      Toast.show('No product found for code: ' + code, 'warn');
      if (!saleActive) { this.search = code; this.render(); }
    }
  },

  // ── PRINT SKU LABEL (for products with no barcode) ──────────────────────
  printLabel(id) {
    const p = DB.getProducts().find(x=>x.id===id);
    if (!p) { Toast.show('Save the product first','err'); return; }
    const settings = DB.getSettings();
    const bizName = settings.bizName || 'SmartStock Pro';
    const cur = settings.currency || '$';

    const css = '*{margin:0;padding:0;box-sizing:border-box}'
      + 'body{font-family:Arial,Helvetica,sans-serif}'
      + '.label{width:280px;border:2px solid #111;border-radius:8px;padding:14px;text-align:center;margin:20px auto}'
      + '.biz{font-size:10px;color:#666;text-transform:uppercase;letter-spacing:.08em}'
      + '.name{font-size:16px;font-weight:800;margin:6px 0}'
      + '.price{font-size:22px;font-weight:900;color:#111;margin:8px 0}'
      + '.barcode{font-family:"Libre Barcode 128",monospace;font-size:42px;letter-spacing:2px;margin:4px 0}'
      + '.sku{font-size:13px;font-weight:700;letter-spacing:.1em;font-family:monospace}'
      + '@media print{@page{size:80mm 50mm;margin:2mm}}';

    const html = `<!DOCTYPE html><html><head><meta charset="UTF-8">
      <link href="https://fonts.googleapis.com/css2?family=Libre+Barcode+128&display=swap" rel="stylesheet">
      <style>${css}</style></head><body>
      <div class="label">
        <div class="biz">${Utils.esc(bizName)}</div>
        <div class="name">${Utils.esc(p.name)}</div>
        <div class="barcode">*${Utils.esc(p.sku||'NOSKU')}*</div>
        <div class="sku">${Utils.esc(p.sku||'')}</div>
        <div class="price">${Utils.cur(p.price,cur)}</div>
      </div>
      </body></html>`;

    Sales._printHtml(html, 'label-frame');
  },

  // ── CATEGORY MANAGEMENT ─────────────────────────────────────────────────
  manageCategories() {
    if (!this._need('edit_products')) return;
    const cats = DB.getCategories();
    Modal.open({
      title:'⚙️ Manage Categories', barColor:'var(--g)',
      body: `<div id="cat-list">${this._catListHtml(cats)}</div>
        <div class="fg" style="margin-top:14px"><label class="fl">Add New Category</label>
        <div style="display:flex;gap:8px">
          <input class="fi" id="new-cat-name" placeholder="e.g. Roofing" style="flex:1">
          <button class="btn-primary btn-sm" onclick="Products.addCategory()">+ Add</button>
        </div></div>`,
      footer:'<button class="btn-primary btn-full" onclick="Modal.close();Products.render()">Done</button>',
    });
  },

  _catListHtml(cats) {
    return `<div class="card">${cats.map(c => `
      <div class="list-item" style="padding:10px 14px">
        <div class="list-icon" style="background:var(--goldbg);font-size:16px">${this._catIcon(c)}</div>
        <div class="list-info"><div class="list-name" style="font-size:13px">${Utils.esc(c)}</div></div>
        <button class="btn-danger btn-sm btn-icon" onclick="Products.deleteCategory('${Utils.esc(c)}')">🗑</button>
      </div>`).join('')}</div>`;
  },

  addCategory() {
    const name = Utils.val('new-cat-name').trim();
    if (!name) { Toast.show('Enter a category name','err'); return; }
    const cats = DB.getCategories();
    if (cats.some(c => c.toLowerCase()===name.toLowerCase())) { Toast.show('Category already exists','err'); return; }
    cats.push(name);
    DB.saveCategories(cats);
    Toast.show('Category added ✓','ok');
    const listEl = Utils.get('cat-list');
    if (listEl) listEl.innerHTML = this._catListHtml(cats);
    const input = Utils.get('new-cat-name'); if (input) input.value='';
  },

  deleteCategory(name) {
    if (StaffMode.deny()) return;
    const inUse = DB.getProducts().some(p => p.category===name);
    if (inUse) { Toast.show('Cannot delete — products use this category','err'); return; }
    const cats = DB.getCategories().filter(c => c!==name);
    DB.saveCategories(cats);
    Toast.show('Category removed','warn');
    const listEl = Utils.get('cat-list');
    if (listEl) listEl.innerHTML = this._catListHtml(cats);
  },

  save(andNew) {
    if (!this._need(this.editId ? 'edit_products' : 'create_products')) return;
    const name  = Utils.val('pf-name');
    const price = parseFloat(Utils.val('pf-price')||0);
    const qty   = parseInt(Utils.val('pf-qty')||0);
    if (!name) { Toast.show('Product name is required','err'); return; }
    if (!price) { Toast.show('Selling price is required','err'); return; }
    // Quantity is the total; what's in the warehouses can't be more than that
    if (this.editId && DB.hasLocations()) {
      const cur = DB.getProducts().find(p => p.id === this.editId);
      const inOthers = cur ? (parseFloat(cur.qty)||0) - DB.stockAt(cur, DB.mainLocationId()) : 0;
      if (qty < inOthers) { Toast.show('The warehouses hold '+Utils.num(inOthers)+' of this product — the total cannot be less. Use Stock › Adjust at a warehouse instead.','err'); return; }
    }
    const data = {
      name, price, qty, sku:Utils.val('pf-sku'),
      category: Utils.get('pf-cat')?.value||'Other',
      // Someone who can't see cost prices gets no cost box when editing: keep the saved cost
      cost: Utils.get('pf-cost') ? parseFloat(Utils.val('pf-cost')||0)
          : parseFloat((DB.getProducts().find(p => p.id === this.editId) || {}).cost) || 0,
      lowLevel: isNaN(parseInt(Utils.val('pf-low'))) ? 5 : parseInt(Utils.val('pf-low')),
      unit: Utils.get('pf-unit')?.value||'Pcs',
      desc: Utils.val('pf-desc'),
      photo: this._photoData || null,
      status: 'active',
    };
    if (this.editId) {
      // A quantity change is put through changeStock so it shows in the stock history
      const cur = DB.getProducts().find(p => p.id === this.editId);
      const delta = qty - (parseFloat(cur && cur.qty) || 0);
      const rest = Object.assign({}, data, { _priceNote: 'Changed in Edit Product' }); delete rest.qty;
      if (cur && delta !== 0) {
        DB.changeStock(this.editId, DB.mainLocationId(), delta,
          { type: 'adjustment', refType: 'manual', note: 'Quantity changed in Edit Product' }, rest);
      } else {
        DB.updateProduct(this.editId, rest);
      }
      Toast.show('Product updated ✓','ok');
    }
    else {
      // Put the opening quantity at the chosen location (Store or a warehouse)
      const loc = (Utils.get('pf-loc')||{}).value || '';
      if (loc && qty > 0 && loc !== DB.mainLocationId()) {
        const added = DB.addProduct(Object.assign({}, data, { qty: 0 }));
        DB.changeStock(added.id, loc, qty, { type: 'grn', refType: 'manual', note: 'Opening stock' });
      } else {
        DB.addProduct(data);
      }
      Toast.show('Product added ✓' + (DB.hasLocations() && qty > 0 ? ' — ' + Utils.num(qty) + ' in ' + DB.locationName(loc || DB.mainLocationId()) : ''), 'ok');
    }
    this._photoData = null;
    Modal.close();
    this.render();
    Notifs.check();
    // Save & Add New: instantly reopen a clean form for the next product
    if (andNew && !this.editId) {
      const self = this;
      setTimeout(function(){ self.openAddModal(); }, 220);
    }
    this.editId = null;
  },

  del(id, name) {
    if (!this._need('delete_products')) return;
    confirmDel(`Delete "${name}"?`, () => {
      DB.deleteProduct(id);
      Toast.show('Product deleted','warn');
      this.render();
    });
  },
};
