/* === shortages.js ===
   Shortage list: customers waiting for goods that were not in stock when they
   wanted them. Sales put lines here ("Wait for supplier"); this screen shows
   who is waiting for what, marks what has come into stock, and closes entries
   when the customer has been served. Records live in DB 'shortages'
   (cloud table biz_shortages). */
var Shortages = {
  view: 'waiting',

  _can(k) { return typeof Perms === 'undefined' || Perms.can(k); },

  waiting() { return DB.getShortages().filter(s => (s.status || 'waiting') === 'waiting'); },

  // Waiting entries for one customer (by record, or by name for customers not saved yet)
  forCustomer(id, name) {
    const n = String(name || '').trim().toLowerCase();
    return this.waiting().filter(s => (id && s.customerId === id) || (!s.customerId && n && String(s.customerName || '').trim().toLowerCase() === n));
  },

  forProduct(productId) { return this.waiting().filter(s => s.productId === productId); },

  // Stock of the product in all locations together
  _stock(productId) {
    const p = DB.getProducts().find(x => x.id === productId);
    return p ? Math.max(0, parseFloat(p.qty) || 0) : 0;
  },

  // Put the part of a sale line that can't be supplied on the list
  add(o) {
    return DB.addShortage({
      customerId: o.customerId || null, customerName: o.customerName || 'Customer', customerPhone: o.customerPhone || '',
      productId: o.productId, productName: o.productName, unit: o.unit || '', qty: o.qty, price: o.price || 0,
      status: 'waiting', date: Utils.today(), createdAt: new Date().toISOString(),
      createdBy: (typeof Auth !== 'undefined' && Auth.currentUser && Auth.currentUser.name) || '',
    });
  },

  open(view) {
    if (view) this.view = view;
    Modal.open({
      title: '⏳ Shortage list',
      sub: 'Customers waiting for goods that were out of stock',
      body: '<div id="sh-body"></div>',
      footer: '<button class="btn-ghost" style="flex:1" onclick="Modal.close()">Close</button>',
    });
    this._render();
  },

  setView(v) { this.view = v; this._render(); },

  _render() {
    const el = Utils.get('sh-body'); if (!el) return;
    const all = DB.getShortages();
    const waiting = all.filter(s => (s.status || 'waiting') === 'waiting');
    const list = this.view === 'waiting' ? waiting : all.filter(s => s.status === 'done' || s.status === 'cancelled').slice(0, 100);
    const ready = waiting.filter(s => this._stock(s.productId) >= (parseFloat(s.qty) || 0)).length;
    const chip = (v, label) => `<div class="chip${this.view === v ? ' active' : ''}" onclick="Shortages.setView('${v}')">${label}</div>`;

    let html = `<div class="chips" style="margin:0 0 10px">${chip('waiting', 'Waiting (' + waiting.length + ')')}${chip('closed', 'Done / cancelled')}</div>`;
    if (this.view === 'waiting' && ready) html += `<div style="font-size:12px;font-weight:700;color:var(--ok);margin:-2px 0 10px">✅ ${ready} can be served now — the goods are in stock</div>`;
    if (!list.length) {
      el.innerHTML = html + `<div class="empty"><div class="empty-icon">⏳</div><div class="empty-title">${this.view === 'waiting' ? 'Nobody is waiting' : 'Nothing here yet'}</div>
        <div class="empty-sub">When a product is out of stock in a sale, tap “Wait for supplier” to put it here for the customer.</div></div>`;
      return;
    }

    // Group by customer
    const groups = {};
    list.forEach(s => {
      const k = s.customerId || ('name:' + String(s.customerName || '').toLowerCase());
      (groups[k] = groups[k] || { name: s.customerName, phone: s.customerPhone, items: [] }).items.push(s);
    });
    const canAct = this._can('create_sales');
    html += Object.values(groups).map(g => `<div class="card" style="padding:10px 12px;margin:0 0 10px">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px">
          <div style="font-weight:800;font-size:14px">👤 ${Utils.esc(g.name || 'Customer')}</div>
          ${g.phone ? `<a href="tel:${Utils.esc(g.phone)}" style="font-size:12px;color:var(--g);text-decoration:none">📞 ${Utils.esc(g.phone)}</a>` : ''}
        </div>
        ${g.items.map(s => {
          const need = parseFloat(s.qty) || 0, have = this._stock(s.productId), ok = have >= need;
          const state = s.status === 'done' ? '<span style="color:var(--ok)">✓ Served</span>'
            : s.status === 'cancelled' ? '<span style="color:var(--t3)">Cancelled</span>'
            : ok ? `<span style="color:var(--ok);font-weight:700">✅ In stock now (${Utils.num(have)})</span>`
            : `<span style="color:var(--wa);font-weight:700">🚚 Waiting for supplier${have ? ' · only ' + Utils.num(have) + ' in stock' : ''}</span>`;
          return `<div style="display:flex;gap:8px;align-items:center;padding:8px 0;border-top:1px solid var(--bd)">
            <div style="flex:1;min-width:0">
              <div style="font-size:13px;font-weight:700">${Utils.num(need)} ${Utils.esc(s.unit || '')} · ${Utils.esc(s.productName || '')}</div>
              <div style="font-size:11px;color:var(--t3)">${state} · since ${Utils.date(s.date)}${s.createdBy ? ' · ' + Utils.esc(s.createdBy) : ''}</div>
            </div>
            ${s.status === 'waiting' && canAct ? `<div style="display:flex;gap:6px;flex-shrink:0">
              <button class="btn-primary btn-sm" onclick="Shortages.markDone('${s.id}')" title="The customer got it">✓ Served</button>
              <button class="btn-ghost btn-sm btn-icon" onclick="Shortages.cancel('${s.id}')" title="Cancel">✕</button></div>` : ''}
          </div>`;
        }).join('')}
      </div>`).join('');
    el.innerHTML = html;
  },

  markDone(id) {
    if (!this._need('create_sales')) return;
    DB.updateShortage(id, { status: 'done', doneAt: new Date().toISOString(), doneBy: (Auth.currentUser && Auth.currentUser.name) || '' });
    Toast.show('Marked as served ✓', 'ok');
    this._refresh();
  },

  cancel(id) {
    if (!this._need('create_sales')) return;
    const s = DB.getShortages().find(x => x.id === id); if (!s) return;
    if (!confirm('Remove ' + s.productName + ' for ' + s.customerName + ' from the shortage list?')) return;
    DB.updateShortage(id, { status: 'cancelled', doneAt: new Date().toISOString(), doneBy: (Auth.currentUser && Auth.currentUser.name) || '' });
    Toast.show('Removed from the shortage list', 'warn');
    this._refresh();
  },

  _need(k) { return typeof Perms === 'undefined' || (Perms.need ? Perms.need(k) : Perms.can(k)); },

  _refresh() {
    this._render();
    if (typeof Products !== 'undefined' && Utils.get('pg-products')) { try { Products.render(); } catch (e) {} }
    if (typeof Customers !== 'undefined' && Customers._renderList) { try { Customers._renderList(); } catch (e) {} }
  },

  // Short alarm: vibrate (phones) and a short beep
  alarm() {
    try { if (navigator.vibrate) navigator.vibrate([120, 60, 120]); } catch (e) {}
    try {
      const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
      const ctx = this._ac || (this._ac = new AC());
      [0, 0.18].forEach(t => {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.type = 'square'; o.frequency.value = 880;
        g.gain.setValueAtTime(0.08, ctx.currentTime + t);
        g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + t + 0.14);
        o.connect(g); g.connect(ctx.destination);
        o.start(ctx.currentTime + t); o.stop(ctx.currentTime + t + 0.15);
      });
    } catch (e) {}
  },
};
