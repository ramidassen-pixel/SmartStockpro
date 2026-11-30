/* === suppliers.js === */
var Suppliers = {
  editId: null,
  render() {
    const pg = Utils.get('pg-suppliers');
    if (!pg) return;
    const list = DB.getSuppliers();
    const settings = DB.getSettings();
    const cur = settings.currency || '$';
    pg.innerHTML = `
      <div class="page-header">
        <div><div class="page-title">Suppliers</div>
          <div class="page-sub">${list.length} suppliers</div></div>
        <div class="page-actions">
          <button class="btn-primary btn-sm" onclick="Suppliers.openAddModal()">+ Add</button>
        </div>
      </div>
      <div class="sec">
        ${list.length ? `<div class="card">${list.map(s=>`
          <div class="list-item" style="cursor:pointer" onclick="Suppliers.statement('${s.id}')">
            <div class="list-icon" style="background:var(--warnbg)">🏭</div>
            <div class="list-info">
              <div class="list-name">${Utils.esc(s.name)}</div>
              <div class="list-meta">${s.contact||'—'} · ${s.phone||'—'}</div>
              ${(s.balance||0)>0?`<div style="font-size:11px;color:var(--err)">Owe: ${Utils.cur(s.balance,cur)}</div>`:'<div style="font-size:11px;color:var(--ok)">Balance clear</div>'}
            </div>
            <div class="list-right">
              ${Utils.statusBadge(s.status||'Active')}
              <div class="list-actions">
                <button class="btn-ghost btn-sm btn-icon" onclick="event.stopPropagation();Suppliers.openEditModal('${s.id}')">✏️</button>
                <button class="btn-danger btn-sm btn-icon" onclick="event.stopPropagation();Suppliers.del('${s.id}','${Utils.esc(s.name)}')">🗑</button>
              </div>
            </div>
          </div>`).join('')}</div>` :
          '<div class="empty"><div class="empty-icon">🏭</div><div class="empty-title">No suppliers yet</div><div class="empty-sub">Add your first supplier</div></div>'}
      </div>`;
  },
  openAddModal() {
    this.editId = null;
    Modal.open({ title:'Add Supplier', body:this._form(), barColor:'var(--warn)',
      footer:`<button class="btn-ghost" onclick="Modal.close()">Cancel</button>
              <button class="btn-primary" style="flex:1" onclick="Suppliers.save()">💾 Save</button>` });
  },
  openEditModal(id) {
    this.editId = id;
    const s = DB.getSuppliers().find(x=>x.id===id);
    if (!s) return;
    Modal.open({ title:'Edit Supplier', sub:s.name, body:this._form(s), barColor:'var(--warn)',
      footer:`<button class="btn-ghost" onclick="Modal.close()">Cancel</button>
              <button class="btn-primary" style="flex:1" onclick="Suppliers.save()">💾 Update</button>` });
  },
  _form(s) {
    s = s||{};
    return `
      <div class="form-row">
        <div class="fg"><label class="fl">Company Name *</label><input class="fi" id="sf-name" value="${Utils.esc(s.name||'')}" placeholder="Supplier Co."></div>
        <div class="fg"><label class="fl">Contact Person</label><input class="fi" id="sf-contact" value="${Utils.esc(s.contact||'')}" placeholder="John Smith"></div>
      </div>
      <div class="form-row">
        <div class="fg"><label class="fl">Phone</label><input class="fi" id="sf-phone" value="${Utils.esc(s.phone||'')}" type="tel"></div>
        <div class="fg"><label class="fl">Email</label><input class="fi" id="sf-email" value="${Utils.esc(s.email||'')}" type="email"></div>
      </div>
      <div class="form-row">
        <div class="fg"><label class="fl">We owe them</label>
          <div class="fi" style="background:var(--bg3);color:var(--t2)">${Utils.cur(s.balance||0, DB.getSettings().currency||'$')}</div>
          <div style="font-size:10.5px;color:var(--t3);margin-top:4px">Worked out from their bills. ${s.id ? 'Owed from before? Add an <b>Opening balance</b> bill.' : 'Owed from before? After saving, add an Opening balance bill.'}</div></div>
        <div class="fg"><label class="fl">Status</label>
          <select class="fi" id="sf-status"><option${(s.status||'Active')==='Active'?' selected':''}>Active</option><option${s.status==='Inactive'?' selected':''}>Inactive</option></select></div>
      </div>
      <div class="fg"><label class="fl">Address</label><input class="fi" id="sf-addr" value="${Utils.esc(s.address||'')}" placeholder="Country, City"></div>`;
  },
  save() {
    const name = Utils.val('sf-name');
    if (!name) { Toast.show('Company name is required','err'); return; }
    const data = { name, contact:Utils.val('sf-contact'), phone:Utils.val('sf-phone'), email:Utils.val('sf-email'), address:Utils.val('sf-addr'), status:Utils.get('sf-status')?.value||'Active' };
    if (this.editId) { DB.updateSupplier(this.editId, data); Toast.show('Supplier updated ✓','ok'); }
    else { DB.addSupplier(Object.assign({ balance: 0 }, data)); Toast.show('Supplier added ✓','ok'); }
    Modal.close(); this.render();
  },
  // Statement: bills (what we owe) and payments (what we paid), oldest first, with a running balance
  statement(id) {
    const s = DB.getSuppliers().find(x=>x.id===id);
    if (!s) return;
    const cur = DB.getSettings().currency || '$';
    const bal = DB.recalcSupplier(id);
    const bills = DB.getSupplierBills().filter(b=>b.supplierId===id);
    const lines = [];
    bills.forEach(b=>{
      lines.push({ date:b.date||'', kind:'bill', label:'Bill '+b.id+(b.ref?' · '+b.ref:'')+({opening:' · Opening balance',other:' · Other'}[b.kind]||''), amt:parseFloat(b.total)||0, bill:b.id });
      const pays = Array.isArray(b.payments) ? b.payments : (DB.billPaid(b)>0 ? [{ amount:DB.billPaid(b), date:b.date||'', method:'', note:'Paid (date not recorded)' }] : []);
      pays.forEach(p=>lines.push({ date:p.date||b.date||'', kind:'pay', label:'Payment'+(p.method?' · '+p.method:'')+' on '+b.id+(p.note?' · '+p.note:''), amt:-(parseFloat(p.amount)||0), bill:b.id }));
    });
    lines.sort((a,b)=> (a.date<b.date?-1:a.date>b.date?1:(a.kind==='bill'?-1:1)));
    let run = 0;
    const rows = lines.map(l=>{
      run += l.amt;
      return `<tr style="cursor:pointer" onclick="Modal.close();Supply.viewBill('${l.bill}')">
        <td style="padding:8px 6px;font-size:12px;color:var(--t3);white-space:nowrap">${l.date?Utils.date(l.date):'—'}</td>
        <td style="padding:8px 6px;font-size:12.5px;color:var(--t1)">${Utils.esc(l.label)}</td>
        <td style="padding:8px 6px;font-size:12.5px;text-align:right;font-family:var(--fm);color:${l.amt<0?'var(--ok)':'var(--t1)'}">${l.amt<0?'−'+Utils.cur(-l.amt,cur):Utils.cur(l.amt,cur)}</td>
        <td style="padding:8px 6px;font-size:12.5px;text-align:right;font-family:var(--fm);font-weight:700">${Utils.cur(run,cur)}</td></tr>`;
    }).join('');
    const unbilled = DB.unbilledGRNs(id);
    const unbilledVal = unbilled.reduce((a,g)=>a+(parseFloat(g.total)||0),0);
    Modal.open({
      title: s.name, sub: 'Supplier statement', barColor: 'var(--wa)',
      body: `<div class="kpi-grid" style="margin-bottom:12px">
          <div class="kpi" style="--kc:${bal>0?'var(--wa)':'var(--ok)'};--kibg:${bal>0?'var(--wab)':'var(--okb)'}"><div class="kpi-label">We owe</div><div class="kpi-value" style="font-size:20px">${Utils.cur(bal,cur)}</div><div class="kpi-sub">${s.dueDate?'next due '+Utils.date(s.dueDate):'on open bills'}</div></div>
          <div class="kpi" style="--kc:${unbilled.length?'var(--wa)':'var(--ok)'};--kibg:${unbilled.length?'var(--wab)':'var(--okb)'}"><div class="kpi-label">Received, not billed</div><div class="kpi-value" style="font-size:20px">${Utils.cur(unbilledVal,cur)}</div><div class="kpi-sub">${unbilled.length} deliver${unbilled.length===1?'y':'ies'}</div></div>
        </div>`
        + (lines.length ? `<div class="card" style="overflow-x:auto"><table style="width:100%;border-collapse:collapse">
            <thead><tr><th style="padding:8px 6px;font-size:10px;color:var(--t3);text-align:left">DATE</th><th style="padding:8px 6px;font-size:10px;color:var(--t3);text-align:left">DETAIL</th><th style="padding:8px 6px;font-size:10px;color:var(--t3);text-align:right">AMOUNT</th><th style="padding:8px 6px;font-size:10px;color:var(--t3);text-align:right">BALANCE</th></tr></thead>
            <tbody>${rows}</tbody></table></div>`
          : '<div class="empty" style="padding:20px"><div class="empty-title">No bills from this supplier yet</div></div>')
        + (unbilled.length ? `<div style="font-size:12px;color:var(--wa);margin-top:10px">${unbilled.length} deliver${unbilled.length===1?'y has':'ies have'} no bill yet: ${unbilled.map(g=>g.id).join(', ')}</div>` : ''),
      footer: `<button class="btn-ghost" onclick="Modal.close()">Close</button>
               <button class="btn-primary" style="flex:1" onclick="Modal.close();Supply.openNewBill('${s.id}')">🧾 Add bill</button>`,
    });
  },
  del(id, name) { confirmDel(`Delete "${name}"?`, ()=>{ DB.deleteSupplier(id); Toast.show('Deleted','warn'); this.render(); }); },
};
