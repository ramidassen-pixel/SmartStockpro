/* === usermgmt.js === */
/* SmartStock Pro V5 — User & Role Management Module */
var UserMgmt = {
  activeTab: 'users',

  render: function() {
    var pg = Utils.get('pg-usermgmt');
    if (!pg) return;
    if (!Perms.can('manage_users') && !Perms.can('manage_roles')) {
      pg.innerHTML = '<div class="empty" style="padding:60px 20px"><div class="empty-icon">🔒</div><div class="empty-title">Access Restricted</div><div class="empty-sub">You do not have permission to manage users.</div></div>';
      return;
    }

    var tabs = [
      ['users',     '👥 Users'],
      ['businesses','🏢 Businesses'],
      ['branches',  '🏪 Branches'],
      ['roles',     '🛡️ Roles'],
      ['audit',     '📋 Audit Log'],
      ['activity',  '📈 Activity'],
    ];

    var user = Auth.currentUser || {};
    var isPrimary = user.role === 'primary_admin';

    pg.innerHTML = '<div class="page-header">'
      + '<div><div class="page-title">Team & Access</div><div class="page-sub">Roles, permissions & activity</div></div>'
      + (Perms.can('manage_users') ? '<div class="page-actions"><button class="btn-ghost btn-sm" onclick="UserMgmt.showAddUserInfo()">＋ Add User</button></div>' : '')
      + '</div>'
      + '<div class="chips">' + tabs.map(function(t){
          return '<div class="chip' + (UserMgmt.activeTab===t[0]?' active':'') + '" onclick="UserMgmt.setTab(\'' + t[0] + '\')">' + t[1] + '</div>';
        }).join('') + '</div>'
      + '<div id="um-body"></div>';

    UserMgmt._renderTab();
  },

  setTab: function(t) { UserMgmt.activeTab = t; UserMgmt.render(); },

  _renderTab: function() {
    var el = Utils.get('um-body');
    if (!el) return;
    var t = UserMgmt.activeTab;
    if (t === 'users')      UserMgmt._renderUsers(el);
    else if (t === 'businesses') UserMgmt._renderBusinesses(el);
    else if (t === 'branches')   UserMgmt._renderBranches(el);
    else if (t === 'roles')      UserMgmt._renderRoles(el);
    else if (t === 'audit')      UserMgmt._renderAudit(el);
    else if (t === 'activity')   UserMgmt._renderActivity(el);
  },

  /* ── USERS TAB — reads live from Supabase (platform_users), so the
     same staff list and pending approvals show identically on every
     device, not just the one that originally registered them. ──── */
  _renderUsers: function(el) {
    el.innerHTML = '<div style="text-align:center;padding:30px;color:var(--t3)">Loading team...</div>';
    var current = Auth.currentUser || {};
    var token = (Auth._session && Auth._session.access_token) || SUPABASE_ANON;

    fetch(SUPABASE_URL + '/rest/v1/platform_users?select=*&order=registered_at', {
      headers: { 'apikey': SUPABASE_ANON, 'Authorization': 'Bearer ' + token },
    })
    .then(function(r){ return r.json(); })
    .then(function(rows) {
      var allUsers = Array.isArray(rows) ? rows : [];
      // A non-admin's session only has RLS access to their own row;
      // an admin reading via admin-data would see the whole business —
      // for now this self-scoped read is enough to show "my own status"
      // for staff, and the full team for whoever the RLS allows.
      var users = allUsers.filter(function(u){ return u.business_id === current.currentBusinessId; });
      var pending = users.filter(function(u){ return u.status === 'pending'; });
      UserMgmt._team = {};
      users.forEach(function(u){ UserMgmt._team[u.id] = u; });

      var pendingHtml = '';
      if (pending.length && current.role === 'primary_admin') {
        var roleOpts = Object.keys(ROLE_PRESETS).filter(function(k){ return k !== 'primary_admin'; }).map(function(k){
          return '<option value="' + k + '">' + ROLE_PRESETS[k].icon + ' ' + ROLE_PRESETS[k].label + '</option>';
        }).join('');
        pendingHtml = '<div style="background:rgba(255,173,31,.06);border:1px solid var(--wabd);border-radius:var(--r14);padding:14px;margin:0 14px 14px">'
          + '<div style="font-size:11px;font-weight:800;color:var(--wa);text-transform:uppercase;letter-spacing:.1em;margin-bottom:12px">⏳ Pending Approvals (' + pending.length + ')</div>'
          + pending.map(function(u) {
              return '<div style="background:var(--bg2);border:1px solid var(--bd);border-radius:var(--r10);padding:12px;margin-bottom:8px">'
                + '<div style="display:flex;align-items:flex-start;gap:10px">'
                + '<div style="flex:1">'
                + '<div style="font-size:13px;font-weight:700;color:var(--t1)">' + Utils.esc(u.name) + '</div>'
                + '<div style="font-size:11px;color:var(--t2);margin-top:2px">' + Utils.esc(u.email) + '</div>'
                + '<div style="font-size:10px;color:var(--t3);margin-top:2px">📱 ' + Utils.esc(u.phone||'No phone') + ' · Requested: ' + Utils.date(u.registered_at) + '</div>'
                + '</div></div>'
                + '<div style="margin-top:10px;display:flex;gap:7px;align-items:center">'
                + '<select id="apr-role-' + u.id + '" style="flex:1;background:var(--bg3);border:1px solid var(--bd2);border-radius:6px;padding:6px;font-size:12px;color:var(--t1)">' + roleOpts + '</select>'
                + '<button class="btn-ok btn-sm" data-uid="' + u.id + '" onclick="UserMgmt.approveUser(this.dataset.uid)">✓ Approve</button>'
                + '<button class="btn-ghost btn-sm" data-uid="' + u.id + '" onclick="UserMgmt.openAccess(this.dataset.uid, true)" title="Approve and choose exactly what they can do">🔐 Choose access</button>'
                + '<button class="btn-danger btn-sm" data-uid="' + u.id + '" onclick="UserMgmt.rejectUser(this.dataset.uid)">✕ Reject</button>'
                + '</div></div>';
            }).join('')
          + '</div>';
      }

      var rows2 = users.filter(function(u){ return u.status !== 'pending'; }).map(function(u) {
        var isSelf  = u.id === current.id;
        var info    = Perms.getRoleInfo(u.role);
        var stats   = (typeof Activity !== 'undefined') ? Activity.getStats(u.id) : { lastLogin:null, totalSales:0 };
        var lastLogin = u.last_login_at ? new Date(u.last_login_at).toLocaleDateString() : (stats.lastLogin ? new Date(stats.lastLogin).toLocaleDateString() : 'Never');

        return '<div class="list-item">'
          + '<div class="list-icon" style="background:' + info.bg + ';font-size:20px">' + info.icon + '</div>'
          + '<div class="list-info">'
          + '<div class="list-name">' + Utils.esc(u.name || u.email) + (isSelf ? ' <span style="font-size:9px;background:var(--gb);color:var(--g);padding:2px 6px;border-radius:99px;font-weight:700">YOU</span>' : '') + '</div>'
          + '<div class="list-meta">' + Utils.esc(u.email) + ' · ' + Perms.roleBadge(u.role)
          + (u.permissions && Object.keys(u.permissions).length ? ' <span style="font-size:9px;color:var(--wa);font-weight:700">· CUSTOM ACCESS</span>' : '') + '</div>'
          + '<div class="list-meta" style="font-size:10px;color:var(--t3)">Last login: ' + lastLogin + ' · Sales: ' + (stats.totalSales||0) + '</div>'
          + '</div>'
          + '<div class="list-right">'
          + '<span style="padding:2px 8px;border-radius:99px;font-size:9px;font-weight:700;background:' + (u.status==='active'?'var(--okb)':'var(--erb)') + ';color:' + (u.status==='active'?'var(--ok)':'var(--er)') + '">' + (u.status||'active').toUpperCase() + '</span>'
          + '<div class="list-actions">'
          + (!isSelf && u.role !== 'primary_admin' && current.role === 'primary_admin' ? '<button class="btn-ghost btn-sm" data-uid="' + u.id + '" onclick="UserMgmt.openAccess(this.dataset.uid)">🔐 Access</button>' : '')
          + '</div></div></div>';
      }).join('');

      el.innerHTML = pendingHtml + '<div class="sec"><div class="card">' + (rows2 || '<div class="empty" style="padding:30px"><div class="empty-icon">👥</div><div class="empty-title">No users yet</div></div>') + '</div></div>'
        + '<div class="sec" style="text-align:center;padding:0 14px"><div style="font-size:11px;color:var(--t3);line-height:1.6">New staff join from the <strong>Sign In screen → Join Business</strong> tab — they\'ll appear here once they request access.</div></div>';
    })
    .catch(function(err) {
      el.innerHTML = '<div style="padding:20px;color:var(--er)">Could not load team: ' + err.message + '</div>';
    });
  },

  approveUser: function(userId) {
    var roleEl = Utils.get('apr-role-' + userId);
    var role   = roleEl ? roleEl.value : null;
    Auth.approveUser(userId, role);
    setTimeout(function(){ UserMgmt._renderTab(); }, 600);
  },

  rejectUser: function(userId) {
    Auth.rejectUser(userId);
    setTimeout(function(){ UserMgmt._renderTab(); }, 600);
  },

  showAddUserInfo: function() {
    Modal.open({
      title: '＋ Adding Staff', barColor: 'var(--in)',
      body: '<div style="text-align:center;padding:10px 0">'
        + '<div style="font-size:42px;margin-bottom:14px">📲</div>'
        + '<div style="font-size:13px;color:var(--t2);line-height:1.8">To add a new staff member, have them open SmartStock Pro on their own phone and use the <strong style="color:var(--g)">Join Business</strong> tab on the sign-in screen with your exact business name.</div>'
        + '<div style="font-size:12px;color:var(--t3);margin-top:14px;line-height:1.7">Their request will appear right here under <strong>Pending Approvals</strong> for you to approve.</div>'
        + '</div>',
      footer: '<button class="btn-primary btn-full" onclick="Modal.close()">Got it</button>',
    });
  },

  openAddUser: function() {
    if (!Perms.can('manage_users')) { Toast.show('No permission', 'err'); return; }
    var businesses = DB.get('businesses') || [];
    var bizOpts = businesses.map(function(b){ return '<option value="' + b.id + '">' + Utils.esc(b.name) + '</option>'; }).join('');
    var roleOpts = Object.keys(ROLE_PRESETS).map(function(k){
      return '<option value="' + k + '">' + ROLE_PRESETS[k].icon + ' ' + ROLE_PRESETS[k].label + '</option>';
    }).join('');

    Modal.open({
      title: 'Add New User', barColor: 'var(--g)',
      body: '<div class="form-row">'
          + '<div class="fg"><label class="fl">Full Name *</label><input class="fi" id="nu-name" placeholder="John Smith"></div>'
          + '<div class="fg"><label class="fl">Username *</label><input class="fi" id="nu-user" placeholder="john_smith"></div>'
          + '</div>'
          + '<div class="form-row">'
          + '<div class="fg"><label class="fl">Password *</label><input class="fi" id="nu-pass" type="password" placeholder="Min 6 chars"></div>'
          + '<div class="fg"><label class="fl">Role *</label><select class="fi" id="nu-role">' + roleOpts + '</select></div>'
          + '</div>'
          + '<div class="fg"><label class="fl">Assign to Business</label>'
          + '<select class="fi" id="nu-biz" multiple style="height:80px">' + bizOpts + '</select>'
          + '<div style="font-size:10px;color:var(--t3);margin-top:4px">Hold Ctrl/tap to select multiple</div></div>'
          + '<div class="fg"><label class="fl">Email</label><input class="fi" id="nu-email" type="email" placeholder="user@email.com"></div>'
          + '<div class="fg"><label class="fl">Phone</label><input class="fi" id="nu-phone" type="tel" placeholder="+231 77 000 000"></div>',
      footer: '<button class="btn-ghost" onclick="Modal.close()">Cancel</button>'
            + '<button class="btn-primary" style="flex:1" onclick="UserMgmt.saveNewUser()">✓ Create User</button>',
    });
  },

  saveNewUser: function() {
    var name  = Utils.val('nu-name').trim();
    var uname = Utils.val('nu-user').trim();
    var pw    = Utils.val('nu-pass');
    var role  = (Utils.get('nu-role')||{value:'sales_employee'}).value;
    if (!name || !uname) { Toast.show('Name and username required', 'err'); return; }
    if (pw.length < 6)   { Toast.show('Password min 6 characters', 'err'); return; }
    var users = DB.get('users') || [];
    if (users.find(function(u){ return u.username.toLowerCase() === uname.toLowerCase(); })) {
      Toast.show('Username already taken', 'err'); return;
    }
    // Get selected businesses
    var bizSel = Utils.get('nu-biz');
    var bizIds = bizSel ? Array.from(bizSel.selectedOptions).map(function(o){ return o.value; }) : [];
    var user = {
      id:          Utils.uid('U'),
      username:    uname,
      name:        name,
      email:       Utils.val('nu-email'),
      phone:       Utils.val('nu-phone'),
      role:        role,
      businessIds: bizIds,
      permissions: {},
      status:      'active',
      createdAt:   Utils.today(),
      createdBy:   (Auth.currentUser||{}).id,
      password:    pw,
    };
    users.push(user);
    DB.set('users', users);
    AuditLog.record('CREATE_USER', 'Created user: ' + uname + ' with role: ' + role);
    Toast.show('User "' + uname + '" created ✓', 'ok');
    Modal.close();
    UserMgmt.render();
  },

  openEditUser: function(id) {
    var users  = DB.get('users') || [];
    var u      = users.find(function(x){ return x.id === id; });
    if (!u) return;
    var roleOpts = Object.keys(ROLE_PRESETS).map(function(k){
      return '<option value="' + k + '"' + (u.role===k?' selected':'') + '>' + ROLE_PRESETS[k].icon + ' ' + ROLE_PRESETS[k].label + '</option>';
    }).join('');
    Modal.open({
      title: 'Edit User: ' + Utils.esc(u.username), barColor: 'var(--in)',
      body: '<div class="form-row">'
          + '<div class="fg"><label class="fl">Full Name</label><input class="fi" id="eu-name" value="' + Utils.esc(u.name||'') + '"></div>'
          + '<div class="fg"><label class="fl">Role</label><select class="fi" id="eu-role">' + roleOpts + '</select></div>'
          + '</div>'
          + '<div class="form-row">'
          + '<div class="fg"><label class="fl">Email</label><input class="fi" id="eu-email" value="' + Utils.esc(u.email||'') + '"></div>'
          + '<div class="fg"><label class="fl">Phone</label><input class="fi" id="eu-phone" value="' + Utils.esc(u.phone||'') + '"></div>'
          + '</div>'
          + '<div class="fg"><label class="fl">Status</label><select class="fi" id="eu-status"><option value="active"' + (u.status==='active'?' selected':'') + '>Active</option><option value="suspended"' + (u.status==='suspended'?' selected':'') + '>Suspended</option></select></div>'
          + '<div class="fg"><label class="fl">New Password (leave blank to keep)</label><input class="fi" id="eu-pass" type="password" placeholder="Leave blank to keep current"></div>',
      footer: '<button class="btn-ghost" onclick="Modal.close()">Cancel</button>'
            + '<button class="btn-danger btn-sm" onclick="UserMgmt.suspendUser(\'' + id + '\')">Suspend</button>'
            + '<button class="btn-primary" style="flex:1" onclick="UserMgmt.saveEditUser(\'' + id + '\')">💾 Save</button>',
    });
  },

  saveEditUser: function(id) {
    var users = DB.get('users') || [];
    var idx   = users.findIndex(function(x){ return x.id === id; });
    if (idx < 0) return;
    var newPw = Utils.val('eu-pass');
    var old   = users[idx];
    users[idx] = Object.assign({}, old, {
      name:   Utils.val('eu-name') || old.name,
      role:   (Utils.get('eu-role')||{value:old.role}).value,
      email:  Utils.val('eu-email'),
      phone:  Utils.val('eu-phone'),
      status: (Utils.get('eu-status')||{value:'active'}).value,
      password: newPw && newPw.length >= 6 ? newPw : old.password,
    });
    DB.set('users', users);
    AuditLog.record('EDIT_USER', 'Edited user: ' + old.username);
    Toast.show('User updated ✓', 'ok');
    Modal.close();
    UserMgmt.render();
  },

  suspendUser: function(id) {
    var users = DB.get('users') || [];
    var idx   = users.findIndex(function(x){ return x.id === id; });
    if (idx < 0) return;
    users[idx].status = 'suspended';
    DB.set('users', users);
    AuditLog.record('SUSPEND_USER', 'Suspended user: ' + users[idx].username);
    Toast.show('User suspended', 'warn');
    Modal.close();
    UserMgmt.render();
  },

  /* ── ACCESS: the owner picks what one team member may do ─────────────
     Saved to platform_users.role / .permissions. The database checks the same
     list (public.my_perm), and the member's app reads it when it next loads. */
  openAccess: function(userId, approving) {
    var u = (UserMgmt._team || {})[userId];
    if (!u) { Toast.show('Reload the team list and try again', 'err'); return; }
    var role = (u.role && u.role !== 'primary_admin' && ROLE_PRESETS[u.role]) ? u.role : 'sales_employee';
    if (approving) { var sel = Utils.get('apr-role-' + userId); if (sel && sel.value) role = sel.value; }
    var roleOpts = Object.keys(ROLE_PRESETS).filter(function(k){ return k !== 'primary_admin'; }).map(function(k){
      return '<option value="' + k + '"' + (k === role ? ' selected' : '') + '>' + ROLE_PRESETS[k].icon + ' ' + ROLE_PRESETS[k].label + '</option>';
    }).join('');
    var eff = Perms.effective(role, approving ? null : u.permissions);
    var groups = PERM_GROUPS.map(function(g) {
      return '<div style="margin-top:12px"><div style="font-size:10px;font-weight:800;color:var(--t3);text-transform:uppercase;letter-spacing:.1em;margin-bottom:4px">' + g.label + '</div>'
        + g.keys.map(function(k) {
            return '<label style="display:flex;align-items:center;gap:10px;padding:7px 2px;border-bottom:1px solid var(--bd);cursor:pointer">'
              + '<input type="checkbox" class="acc-perm" data-k="' + k + '"' + (eff[k] ? ' checked' : '') + ' style="-webkit-appearance:checkbox;appearance:auto;width:18px;height:18px;flex-shrink:0;accent-color:var(--g)">'
              + '<span style="font-size:13px;color:var(--t1)">' + PERMISSIONS[k] + '</span></label>';
          }).join('')
        + '</div>';
    }).join('');
    Modal.open({
      title: (approving ? 'Approve · ' : 'Access · ') + Utils.esc(u.name || u.email),
      sub: 'Choose what this person can do. Unticked pages are hidden from them.',
      barColor: 'var(--g)',
      body: '<div class="fg"><label class="fl">Start from a role</label>'
          + '<select class="fi" id="acc-role" onchange="UserMgmt._accFillRole(this.value)">' + roleOpts + '</select>'
          + '<div style="font-size:10px;color:var(--t3);margin-top:4px">Picking a role ticks its usual permissions — then adjust any box.</div></div>'
          + groups,
      footer: '<button class="btn-ghost" onclick="Modal.close()">Cancel</button>'
            + '<button class="btn-primary" style="flex:1" data-uid="' + u.id + '" data-approve="' + (approving ? '1' : '') + '" onclick="UserMgmt.saveAccess(this.dataset.uid, !!this.dataset.approve)">' + (approving ? '✓ Approve with this access' : '💾 Save access') + '</button>',
    });
  },

  _accFillRole: function(role) {
    var eff = Perms.effective(role, null);
    document.querySelectorAll('.acc-perm').forEach(function(cb){ cb.checked = !!eff[cb.dataset.k]; });
  },

  saveAccess: function(userId, approving) {
    var u = (UserMgmt._team || {})[userId];
    if (!u) return;
    var role = (Utils.get('acc-role') || {}).value || 'sales_employee';
    var preset = Perms.effective(role, null);
    // Store only the boxes that differ from the role, so it stays readable
    var perms = {};
    document.querySelectorAll('.acc-perm').forEach(function(cb){
      if (cb.checked !== preset[cb.dataset.k]) perms[cb.dataset.k] = cb.checked;
    });
    if (approving) {
      Auth.approveUser(userId, role, perms);
      Modal.close();
      setTimeout(function(){ UserMgmt._renderTab(); }, 800);
      return;
    }
    var token = Auth._session && Auth._session.access_token;
    fetch(SUPABASE_URL + '/rest/v1/platform_users?id=eq.' + encodeURIComponent(userId), {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'apikey': SUPABASE_ANON,
                 'Authorization': 'Bearer ' + (token || SUPABASE_ANON), 'Prefer': 'return=representation' },
      body: JSON.stringify({ role: role, permissions: perms }),
    })
    .then(function(r){ return r.json().then(function(b){ return { ok: r.ok, body: b }; }); })
    .then(function(res) {
      if (!res.ok || !Array.isArray(res.body) || !res.body[0]) {
        Toast.show('Could not save access' + (res.body && res.body.message ? ' — ' + res.body.message : ''), 'err'); return;
      }
      AuditLog.record('ACCESS_CHANGE', 'Set access for ' + (u.name || u.email) + ': ' + role
        + (Object.keys(perms).length ? ' with changes ' + JSON.stringify(perms) : ''));
      Toast.show('Access saved ✓ — applies next time they open the app', 'ok');
      Modal.close();
      UserMgmt._renderTab();
    })
    .catch(function(){ Toast.show('Could not save access — check connection', 'err'); });
  },

  openPromote: function(id) { UserMgmt.openAccess(id); },

  /* ── BUSINESSES TAB ─────────────────────────────────────── */
  _renderBusinesses: function(el) {
    var businesses = DB.get('businesses') || [];
    var canManage  = Perms.can('manage_businesses');

    var rows = businesses.map(function(b) {
      var branchCount = (DB.get('branches') || []).filter(function(br){ return br.businessId === b.id; }).length;
      return '<div class="list-item">'
        + '<div class="list-icon" style="background:var(--gb)">'
        + (b.logo ? '<img src="' + b.logo + '" style="width:36px;height:36px;border-radius:8px;object-fit:cover">' : '🏢')
        + '</div>'
        + '<div class="list-info">'
        + '<div class="list-name">' + Utils.esc(b.name) + '</div>'
        + '<div class="list-meta">' + (b.address||'No address') + '</div>'
        + '<div class="list-meta" style="font-size:10px;color:var(--t3)">' + branchCount + ' branch' + (branchCount!==1?'es':'') + ' · ' + (b.currency||'$') + ' · ' + (b.phone||'') + '</div>'
        + '</div>'
        + '<div class="list-right">'
        + '<button class="btn-ghost btn-sm" onclick="BusinessMgr.switchTo(\'' + b.id + '\')">Switch</button>'
        + (canManage ? '<button class="btn-ghost btn-sm btn-icon" onclick="UserMgmt.openEditBusiness(\'' + b.id + '\')">✏️</button>' : '')
        + '</div></div>';
    }).join('');

    el.innerHTML = '<div class="sec">'
      + (canManage ? '<div style="padding:0 14px 10px"><button class="btn-primary btn-sm" onclick="UserMgmt.openAddBusiness()">＋ Add Business</button></div>' : '')
      + (businesses.length ? '<div class="card">' + rows + '</div>' : '<div class="empty"><div class="empty-icon">🏢</div><div class="empty-title">No businesses yet</div><div class="empty-action"><button class="btn-primary btn-sm" onclick="UserMgmt.openAddBusiness()">＋ Add Business</button></div></div>')
      + '</div>';
  },

  openAddBusiness: function() {
    if (!Perms.can('manage_businesses')) { Toast.show('No permission', 'err'); return; }
    var currencies = ['$','L$','€','£','₦','₵'];
    Modal.open({
      title: '+ Add Business', barColor: 'var(--g)',
      body: '<div class="form-row">'
          + '<div class="fg"><label class="fl">Business Name *</label><input class="fi" id="nb-name" placeholder="e.g. Rock Stone Main"></div>'
          + '<div class="fg"><label class="fl">Currency</label><select class="fi" id="nb-cur">' + currencies.map(function(c){ return '<option value="' + c + '">' + c + '</option>'; }).join('') + '</select></div>'
          + '</div>'
          + '<div class="fg"><label class="fl">Address</label><input class="fi" id="nb-addr" placeholder="Street, City, Country"></div>'
          + '<div class="form-row">'
          + '<div class="fg"><label class="fl">Phone</label><input class="fi" id="nb-phone" type="tel" placeholder="+231 77 000 000"></div>'
          + '<div class="fg"><label class="fl">Email</label><input class="fi" id="nb-email" type="email" placeholder="info@business.com"></div>'
          + '</div>'
          + '<div class="form-row">'
          + '<div class="fg"><label class="fl">Tax Number</label><input class="fi" id="nb-tax" placeholder="Optional"></div>'
          + '<div class="fg"><label class="fl">Timezone</label><select class="fi" id="nb-tz"><option value="Africa/Monrovia">Africa/Monrovia (GMT+0)</option><option value="Africa/Lagos">Africa/Lagos (GMT+1)</option><option value="America/New_York">New York (GMT-5)</option><option value="Europe/London">London (GMT+0)</option><option value="Asia/Dubai">Dubai (GMT+4)</option></select></div>'
          + '</div>',
      footer: '<button class="btn-ghost" onclick="Modal.close()">Cancel</button>'
            + '<button class="btn-primary" style="flex:1" onclick="UserMgmt.saveNewBusiness()">💾 Save Business</button>',
    });
  },

  saveNewBusiness: function() {
    var name = Utils.val('nb-name').trim();
    if (!name) { Toast.show('Business name required', 'err'); return; }
    var biz = {
      id:        Utils.uid('BIZ'),
      name:      name,
      address:   Utils.val('nb-addr'),
      phone:     Utils.val('nb-phone'),
      email:     Utils.val('nb-email'),
      taxNo:     Utils.val('nb-tax'),
      currency:  (Utils.get('nb-cur')||{value:'$'}).value,
      timezone:  (Utils.get('nb-tz')||{value:'Africa/Monrovia'}).value,
      logo:      '',
      ownerId:   (Auth.currentUser||{}).id,
      createdAt: Utils.today(),
    };
    var bizes = DB.get('businesses') || [];
    bizes.push(biz);
    DB.set('businesses', bizes);
    // Assign to current user
    var user = Auth.currentUser;
    if (user) {
      var users = DB.get('users') || [];
      var idx = users.findIndex(function(u){ return u.id === user.id; });
      if (idx >= 0) {
        users[idx].businessIds = users[idx].businessIds || [];
        users[idx].businessIds.push(biz.id);
        DB.set('users', users);
      }
    }
    AuditLog.record('CREATE_BUSINESS', 'Created business: ' + name);
    Toast.show('Business "' + name + '" created ✓', 'ok');
    Modal.close();
    UserMgmt.render();
  },

  openEditBusiness: function(id) {
    var bizes = DB.get('businesses') || [];
    var b = bizes.find(function(x){ return x.id === id; });
    if (!b) return;
    var currencies = ['$','L$','€','£','₦','₵'];
    Modal.open({
      title: 'Edit Business', sub: Utils.esc(b.name), barColor: 'var(--in)',
      body: '<div class="fg"><label class="fl">Business Name</label><input class="fi" id="eb-name" value="' + Utils.esc(b.name) + '"></div>'
          + '<div class="fg"><label class="fl">Address</label><input class="fi" id="eb-addr" value="' + Utils.esc(b.address||'') + '"></div>'
          + '<div class="form-row">'
          + '<div class="fg"><label class="fl">Phone</label><input class="fi" id="eb-phone" value="' + Utils.esc(b.phone||'') + '"></div>'
          + '<div class="fg"><label class="fl">Currency</label><select class="fi" id="eb-cur">' + currencies.map(function(c){ return '<option value="' + c + '"' + (b.currency===c?' selected':'') + '>' + c + '</option>'; }).join('') + '</select></div>'
          + '</div>',
      footer: '<button class="btn-ghost" onclick="Modal.close()">Cancel</button>'
            + '<button class="btn-primary" style="flex:1" onclick="UserMgmt.saveEditBusiness(\'' + id + '\')">💾 Save</button>',
    });
  },

  saveEditBusiness: function(id) {
    var bizes = DB.get('businesses') || [];
    var idx = bizes.findIndex(function(x){ return x.id === id; });
    if (idx < 0) return;
    bizes[idx] = Object.assign({}, bizes[idx], {
      name:     Utils.val('eb-name') || bizes[idx].name,
      address:  Utils.val('eb-addr'),
      phone:    Utils.val('eb-phone'),
      currency: (Utils.get('eb-cur')||{value:'$'}).value,
    });
    DB.set('businesses', bizes);
    AuditLog.record('EDIT_BUSINESS', 'Edited business: ' + bizes[idx].name);
    Toast.show('Business updated ✓', 'ok');
    Modal.close();
    UserMgmt.render();
  },

  /* ── BRANCHES TAB ───────────────────────────────────────── */
  _renderBranches: function(el) {
    var branches   = DB.get('branches') || [];
    var businesses = DB.get('businesses') || [];
    var users      = DB.get('users') || [];
    var canManage  = Perms.can('manage_branches');

    var bizOpts = businesses.map(function(b){ return '<option value="' + b.id + '">' + Utils.esc(b.name) + '</option>'; }).join('');

    var rows = branches.map(function(br) {
      var biz = businesses.find(function(b){ return b.id === br.businessId; });
      var mgr = users.find(function(u){ return u.id === br.managerId; });
      return '<div class="list-item">'
        + '<div class="list-icon" style="background:var(--wab)">🏪</div>'
        + '<div class="list-info">'
        + '<div class="list-name">' + Utils.esc(br.name) + '</div>'
        + '<div class="list-meta">' + (biz ? Utils.esc(biz.name) : '') + ' · ' + (br.location||'No location') + '</div>'
        + '<div class="list-meta" style="font-size:10px;color:var(--t3)">Manager: ' + (mgr ? Utils.esc(mgr.name||mgr.username) : 'Unassigned') + '</div>'
        + '</div>'
        + (canManage ? '<div class="list-right"><button class="btn-ghost btn-sm btn-icon" onclick="UserMgmt.openEditBranch(\'' + br.id + '\')">✏️</button></div>' : '')
        + '</div>';
    }).join('');

    el.innerHTML = '<div class="sec">'
      + (canManage ? '<div style="padding:0 14px 10px"><button class="btn-primary btn-sm" onclick="UserMgmt.openAddBranch()">＋ Add Branch</button></div>' : '')
      + (branches.length ? '<div class="card">' + rows + '</div>'
        : '<div class="empty"><div class="empty-icon">🏪</div><div class="empty-title">No branches yet</div><div class="empty-action"><button class="btn-primary btn-sm" onclick="UserMgmt.openAddBranch()">＋ Add Branch</button></div></div>')
      + '</div>';
  },

  openAddBranch: function() {
    if (!Perms.can('manage_branches')) { Toast.show('No permission', 'err'); return; }
    var bizes = DB.get('businesses') || [];
    var users = DB.get('users') || [];
    var bizOpts = bizes.map(function(b){ return '<option value="' + b.id + '">' + Utils.esc(b.name) + '</option>'; }).join('');
    var mgrOpts = '<option value="">— None —</option>' + users.map(function(u){ return '<option value="' + u.id + '">' + Utils.esc(u.name||u.username) + '</option>'; }).join('');
    Modal.open({
      title: '+ Add Branch', barColor: 'var(--wa)',
      body: '<div class="fg"><label class="fl">Branch Name *</label><input class="fi" id="nbr-name" placeholder="e.g. Sinkor Branch"></div>'
          + '<div class="fg"><label class="fl">Business *</label><select class="fi" id="nbr-biz">' + bizOpts + '</select></div>'
          + '<div class="fg"><label class="fl">Location / Address</label><input class="fi" id="nbr-loc" placeholder="Street, City"></div>'
          + '<div class="form-row">'
          + '<div class="fg"><label class="fl">Branch Manager</label><select class="fi" id="nbr-mgr">' + mgrOpts + '</select></div>'
          + '<div class="fg"><label class="fl">Phone</label><input class="fi" id="nbr-phone" type="tel"></div>'
          + '</div>',
      footer: '<button class="btn-ghost" onclick="Modal.close()">Cancel</button>'
            + '<button class="btn-primary" style="flex:1" onclick="UserMgmt.saveNewBranch()">💾 Save Branch</button>',
    });
  },

  saveNewBranch: function() {
    var name  = Utils.val('nbr-name').trim();
    var bizId = (Utils.get('nbr-biz')||{value:''}).value;
    if (!name || !bizId) { Toast.show('Branch name and business required', 'err'); return; }
    var branch = {
      id:         Utils.uid('BR'),
      name:       name,
      businessId: bizId,
      location:   Utils.val('nbr-loc'),
      managerId:  (Utils.get('nbr-mgr')||{value:''}).value || null,
      phone:      Utils.val('nbr-phone'),
      createdAt:  Utils.today(),
    };
    var branches = DB.get('branches') || [];
    branches.push(branch);
    DB.set('branches', branches);
    AuditLog.record('CREATE_BRANCH', 'Created branch: ' + name);
    Toast.show('Branch "' + name + '" created ✓', 'ok');
    Modal.close();
    UserMgmt.render();
  },

  openEditBranch: function(id) {
    var branches = DB.get('branches') || [];
    var br = branches.find(function(x){ return x.id === id; }); if (!br) return;
    var users = DB.get('users') || [];
    var mgrOpts = '<option value="">— None —</option>' + users.map(function(u){ return '<option value="' + u.id + '"' + (br.managerId===u.id?' selected':'') + '>' + Utils.esc(u.name||u.username) + '</option>'; }).join('');
    Modal.open({
      title: 'Edit Branch', sub: Utils.esc(br.name), barColor: 'var(--in)',
      body: '<div class="fg"><label class="fl">Branch Name</label><input class="fi" id="ebr-name" value="' + Utils.esc(br.name) + '"></div>'
          + '<div class="fg"><label class="fl">Location</label><input class="fi" id="ebr-loc" value="' + Utils.esc(br.location||'') + '"></div>'
          + '<div class="fg"><label class="fl">Branch Manager</label><select class="fi" id="ebr-mgr">' + mgrOpts + '</select></div>',
      footer: '<button class="btn-ghost" onclick="Modal.close()">Cancel</button>'
            + '<button class="btn-primary" style="flex:1" onclick="UserMgmt.saveEditBranch(\'' + id + '\')">💾 Save</button>',
    });
  },

  saveEditBranch: function(id) {
    var branches = DB.get('branches') || [];
    var idx = branches.findIndex(function(x){ return x.id === id; }); if (idx<0) return;
    branches[idx] = Object.assign({}, branches[idx], {
      name:      Utils.val('ebr-name') || branches[idx].name,
      location:  Utils.val('ebr-loc'),
      managerId: (Utils.get('ebr-mgr')||{value:''}).value || null,
    });
    DB.set('branches', branches);
    AuditLog.record('EDIT_BRANCH', 'Edited branch: ' + branches[idx].name);
    Toast.show('Branch updated ✓', 'ok');
    Modal.close();
    UserMgmt.render();
  },

  /* ── ROLES TAB ──────────────────────────────────────────── */
  _renderRoles: function(el) {
    var canManage = Perms.can('manage_roles');
    var roleCards = Object.keys(ROLE_PRESETS).map(function(key) {
      var r    = ROLE_PRESETS[key];
      var pCount = Object.values(r.permissions).filter(Boolean).length;
      return '<div style="background:var(--bg2);border:1px solid var(--bd);border-radius:var(--r14);padding:14px;margin-bottom:10px">'
        + '<div style="display:flex;align-items:center;gap:10px;margin-bottom:10px">'
        + '<div style="width:40px;height:40px;border-radius:var(--r10);background:' + r.bg + ';display:flex;align-items:center;justify-content:center;font-size:18px">' + r.icon + '</div>'
        + '<div><div style="font-size:14px;font-weight:700;color:var(--t1)">' + r.label + '</div>'
        + '<div style="font-size:11px;color:var(--t2)">' + pCount + ' permissions</div></div>'
        + '<button class="btn-ghost btn-sm" style="margin-left:auto" onclick="UserMgmt.viewRole(\'' + key + '\')">View Permissions</button>'
        + '</div></div>';
    }).join('');

    // Custom roles
    var customRoles = DB.get('customRoles') || [];
    var customCards = customRoles.map(function(r) {
      var pCount = Object.values(r.permissions||{}).filter(Boolean).length;
      return '<div style="background:var(--bg2);border:1px solid var(--bd);border-radius:var(--r14);padding:14px;margin-bottom:10px">'
        + '<div style="display:flex;align-items:center;gap:10px">'
        + '<div style="width:40px;height:40px;border-radius:var(--r10);background:var(--pub);display:flex;align-items:center;justify-content:center;font-size:18px">⚙️</div>'
        + '<div><div style="font-size:14px;font-weight:700;color:var(--t1)">' + Utils.esc(r.name) + ' <span style="font-size:9px;background:var(--pub);color:var(--pu);padding:2px 6px;border-radius:99px">CUSTOM</span></div>'
        + '<div style="font-size:11px;color:var(--t2)">' + pCount + ' permissions</div></div>'
        + (canManage ? '<button class="btn-ghost btn-sm btn-icon" style="margin-left:auto" onclick="UserMgmt.editCustomRole(\'' + r.id + '\')">✏️</button>' : '')
        + '</div></div>';
    }).join('');

    el.innerHTML = '<div class="sec">'
      + (canManage ? '<div style="padding:0 14px 10px"><button class="btn-primary btn-sm" onclick="UserMgmt.openCustomRole()">⚙️ Create Custom Role</button></div>' : '')
      + '<div class="sec-title">System Roles</div>'
      + roleCards
      + (customRoles.length ? '<div class="sec-title" style="margin-top:8px">Custom Roles</div>' + customCards : '')
      + '</div>';
  },

  viewRole: function(roleKey) {
    var r = ROLE_PRESETS[roleKey]; if (!r) return;
    var permsHtml = Object.keys(PERMISSIONS).map(function(k) {
      var has = !!r.permissions[k];
      return '<div style="display:flex;align-items:center;gap:10px;padding:7px 0;border-bottom:1px solid var(--bd)">'
        + '<span style="font-size:18px">' + (has ? '✅' : '❌') + '</span>'
        + '<span style="font-size:13px;color:' + (has?'var(--t1)':'var(--t3)') + '">' + PERMISSIONS[k] + '</span>'
        + '</div>';
    }).join('');
    Modal.open({
      title: r.icon + ' ' + r.label, sub: 'Permission details', barColor: r.color,
      body: '<div class="card card-body">' + permsHtml + '</div>',
      footer: '<button class="btn-primary btn-full" onclick="Modal.close()">Close</button>',
    });
  },

  openCustomRole: function(editId) {
    var existing = editId ? (DB.get('customRoles') || []).find(function(r){ return r.id === editId; }) : null;
    var perms = (existing && existing.permissions) || {};
    var permsHtml = Object.keys(PERMISSIONS).map(function(k) {
      return '<div style="display:flex;align-items:center;gap:10px;padding:8px 0;border-bottom:1px solid var(--bd)">'
        + '<input type="checkbox" id="cr-' + k + '"' + (perms[k] ? ' checked' : '') + ' style="-webkit-appearance:checkbox;appearance:auto;width:18px;height:18px;flex-shrink:0;cursor:pointer;accent-color:var(--g)">'
        + '<label for="cr-' + k + '" style="font-size:13px;color:var(--t1);cursor:pointer;flex:1">' + PERMISSIONS[k] + '</label>'
        + '</div>';
    }).join('');
    var idArg = existing ? '\'' + existing.id + '\'' : '';
    Modal.open({
      title: existing ? 'Edit Custom Role' : 'Create Custom Role', barColor: 'var(--pu)',
      body: '<div class="fg"><label class="fl">Role Name *</label><input class="fi" id="cr-name" placeholder="e.g. Procurement Officer" value="' + (existing ? Utils.esc(existing.name) : '') + '"></div>'
          + '<div class="sec-title" style="padding:12px 0 6px">Select Permissions</div>'
          + '<div class="card card-body">' + permsHtml + '</div>',
      footer: (existing ? '<button class="btn-danger" onclick="UserMgmt.deleteCustomRole(' + idArg + ')">🗑</button>' : '')
            + '<button class="btn-ghost" onclick="Modal.close()">Cancel</button>'
            + '<button class="btn-primary" style="flex:1" onclick="UserMgmt.saveCustomRole(' + idArg + ')">💾 ' + (existing ? 'Save Changes' : 'Create Role') + '</button>',
    });
  },

  editCustomRole: function(id) { UserMgmt.openCustomRole(id); },

  saveCustomRole: function(editId) {
    var name = Utils.val('cr-name').trim();
    if (!name) { Toast.show('Role name required', 'err'); return; }
    var perms = {};
    Object.keys(PERMISSIONS).forEach(function(k) {
      var cb = Utils.get('cr-' + k);
      perms[k] = cb ? cb.checked : false;
    });
    var customs = DB.get('customRoles') || [];
    var existing = editId ? customs.find(function(r){ return r.id === editId; }) : null;
    if (existing) {
      existing.name = name;
      existing.permissions = perms;
      existing.updatedAt = Utils.today();
      DB.set('customRoles', customs);
      AuditLog.record('UPDATE_ROLE', 'Updated custom role: ' + name);
      Toast.show('Role "' + name + '" updated ✓', 'ok');
    } else {
      var role = { id: Utils.uid('ROLE'), name: name, permissions: perms, isCustom: true, createdAt: Utils.today() };
      customs.push(role);
      DB.set('customRoles', customs);
      AuditLog.record('CREATE_ROLE', 'Created custom role: ' + name);
      Toast.show('Role "' + name + '" created ✓', 'ok');
    }
    Modal.close();
    UserMgmt.render();
  },

  deleteCustomRole: function(id) {
    var customs = DB.get('customRoles') || [];
    var role = customs.find(function(r){ return r.id === id; });
    if (!role) return;
    if (!confirm('Delete custom role "' + role.name + '"?')) return;
    DB.set('customRoles', customs.filter(function(r){ return r.id !== id; }));
    AuditLog.record('DELETE_ROLE', 'Deleted custom role: ' + role.name);
    Toast.show('Role deleted', 'ok');
    Modal.close();
    UserMgmt.render();
  },

  /* ── AUDIT LOG TAB ──────────────────────────────────────── */
  // The activity log is kept by the database (supabase/migrations/20261221090000_audit_log.sql):
  // nobody can change or delete it from the app. Sign-ins and sign-outs are only kept on this device.
  _audit: { rows: [], done: false, loading: false, err: '', verify: null },
  _auditTables: {
    sales: 'invoice', payments: 'payment', expenses: 'expense', payroll: 'salary payment', cash_entries: 'cash entry',
    closings: 'daily closing', customers: 'customer', products: 'product', employees: 'employee', suppliers: 'supplier',
    supplier_bills: 'supplier bill', purchase_orders: 'purchase order', quotations: 'quotation', grns: 'goods received',
    allocations: 'expense allocation', monthly_statements: 'monthly statement', shipments: 'shipment',
    settings: 'business settings', team: 'team member'
  },
  _auditVerbs: { add: 'added', change: 'changed', 'delete': 'deleted', restore: 'restored', remove: 'removed' },

  _renderAudit: function(el) {
    if (!Perms.can('view_audit_logs')) {
      el.innerHTML = '<div class="empty"><div class="empty-icon">🔒</div><div class="empty-title">Restricted</div></div>';
      return;
    }
    UserMgmt._audit = { rows: [], done: false, loading: false, err: '', verify: null };
    el.innerHTML = '<div class="sec" id="aud-wrap"></div>';
    UserMgmt._auditPaint();
    UserMgmt._auditMore();
  },

  _auditMore: function() {
    var A = UserMgmt._audit;
    if (A.loading || A.done) return;
    if (!DB._bizId || !DB.rpc) { A.err = 'Sign in to see the activity log.'; A.done = true; UserMgmt._auditPaint(); return; }
    A.loading = true; A.err = ''; UserMgmt._auditPaint();
    var last = A.rows.length ? A.rows[A.rows.length - 1].id : null;
    DB.rpc('audit_log_list', { p_before: last, p_limit: 100 }).then(function(rows) {
      rows = Array.isArray(rows) ? rows : [];
      A.rows = A.rows.concat(rows); A.done = rows.length < 100; A.loading = false;
      UserMgmt._auditPaint();
    }, function(e) {
      A.loading = false;
      A.err = e && e.network ? 'You\'re offline. Connect to the internet to see the activity log.' : ((e && e.message) || 'Could not load the activity log.');
      UserMgmt._auditPaint();
    });
  },

  _auditVerify: function() {
    var A = UserMgmt._audit;
    A.verify = { checking: true }; UserMgmt._auditPaint();
    DB.rpc('audit_log_verify', {}).then(function(r) {
      r = Array.isArray(r) ? r[0] : r;
      A.verify = r || { ok: false }; UserMgmt._auditPaint();
    }, function(e) {
      A.verify = { error: (e && e.network) ? 'You\'re offline.' : ((e && e.message) || 'Could not check the log.') }; UserMgmt._auditPaint();
    });
  },

  _auditVal: function(v) {
    if (v === null || v === undefined || v === '') return '—';
    if (typeof v === 'object') { var t = JSON.stringify(v); return t.length > 40 ? (Array.isArray(v) ? v.length + ' items' : 'details') : t; }
    return String(v);
  },

  _auditLine: function(l) {
    var U = UserMgmt, cur = DB.getSettings().currency || '$';
    var what = U._auditTables[l.table_name] || l.table_name;
    var who = l.user_name || (l.via === 'server' ? 'System' : 'Someone');
    var title = Utils.esc(who) + ' <span style="font-weight:500;color:var(--t2)">' + (U._auditVerbs[l.action] || l.action) + ' ' + Utils.esc(what) + '</span>'
      + (l.label ? ' · ' + Utils.esc(l.label) : '')
      + (l.amount != null && l.table_name !== 'products' && l.table_name !== 'team' ? ' · ' + Utils.cur(parseFloat(l.amount) || 0, cur) : '');
    var ch = '';
    if (l.action === 'change' && l.changes && typeof l.changes === 'object') {
      ch = Object.keys(l.changes).slice(0, 6).map(function(k) {
        var pr = l.changes[k] || [];
        return '<b>' + Utils.esc(k) + '</b> ' + Utils.esc(U._auditVal(pr[0])) + ' → ' + Utils.esc(U._auditVal(pr[1]));
      }).join(' · ') + (Object.keys(l.changes).length > 6 ? ' …' : '');
    } else if (l.changes && l.changes.afterClosing) {
      ch = '⚠️ entered after the day was closed';
    }
    var d = new Date(l.at);
    var time = d.toLocaleDateString() + ' ' + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    var col = l.action === 'delete' || l.action === 'remove' ? 'var(--er)' : l.action === 'change' ? 'var(--wa)' : 'var(--g)';
    return '<div style="display:grid;grid-template-columns:4px 1fr auto;gap:10px;align-items:flex-start;padding:10px 14px;border-bottom:1px solid var(--bd)">'
      + '<div style="align-self:stretch;border-radius:2px;background:' + col + '"></div>'
      + '<div style="min-width:0"><div style="font-size:12.5px;font-weight:700;color:var(--t1);line-height:1.45">' + title + '</div>'
      + (ch ? '<div style="font-size:11.5px;color:var(--t2);margin-top:3px;line-height:1.5;word-break:break-word">' + ch + '</div>' : '')
      + '</div>'
      + '<div style="font-size:10.5px;color:var(--t3);white-space:nowrap;text-align:right">' + time + (l.via === 'server' && l.user_name ? '<br>via server' : '') + '</div>'
      + '</div>';
  },

  _auditPaint: function() {
    var el = Utils.get('aud-wrap'); if (!el) return;
    var A = UserMgmt._audit, v = A.verify;
    var vtxt = !v ? '' : v.checking ? '⏳ Checking…'
      : v.error ? '⚠️ ' + Utils.esc(v.error)
      : v.ok ? '✅ All ' + v.checked + ' entries are intact'
      : '❌ The log was changed outside the app at entry ' + v.first_bad_id + '. Contact support.';
    var local = AuditLog.get().filter(function(l){ return /LOGIN|LOGOUT|SWITCH/.test(l.action); }).slice(0, 20);
    el.innerHTML =
        '<div style="padding:0 14px;margin-bottom:10px;font-size:12px;color:var(--t2);line-height:1.5">'
      + '🔒 Kept by the server. Every change to sales, money, stock, customers, suppliers, staff and settings is recorded with who made it. Nobody can edit or delete it — not even the owner.</div>'
      + '<div style="padding:0 14px;display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:10px">'
      + '<button class="btn-ghost btn-sm" onclick="UserMgmt._auditVerify()">🛡️ Check the log is intact</button>'
      + '<button class="btn-ghost btn-sm" onclick="UserMgmt._exportAudit()"' + (A.rows.length ? '' : ' disabled') + '>📥 Export</button>'
      + (vtxt ? '<span style="font-size:12px;font-weight:700;color:' + (v && v.ok ? 'var(--ok)' : v && v.checking ? 'var(--t2)' : 'var(--er)') + '">' + vtxt + '</span>' : '')
      + '</div>'
      + (A.rows.length ? '<div class="card">' + A.rows.map(UserMgmt._auditLine).join('') + '</div>' : '')
      + (A.err ? '<div class="form-err" style="margin:10px 14px">' + Utils.esc(A.err) + '</div>' : '')
      + (A.loading ? '<div style="padding:14px;text-align:center;color:var(--t2);font-size:12px">Loading…</div>'
        : !A.done ? '<div style="padding:12px;text-align:center"><button class="btn-ghost btn-sm" onclick="UserMgmt._auditMore()">Load more</button></div>'
        : (!A.rows.length && !A.err ? '<div class="empty"><div class="empty-icon">📋</div><div class="empty-title">Nothing recorded yet</div></div>' : ''))
      + (local.length ? '<div style="padding:16px 14px 6px;font-size:11px;font-weight:800;color:var(--t3);letter-spacing:.04em">SIGN-INS ON THIS DEVICE</div><div class="card">'
          + local.map(function(l){
              var d = new Date(l.timestamp);
              return '<div style="display:flex;justify-content:space-between;gap:10px;padding:8px 14px;border-bottom:1px solid var(--bd);font-size:12px">'
                + '<span>' + Utils.esc(l.userName) + ' · ' + Utils.esc(l.action.toLowerCase().replace('_', ' ')) + '</span>'
                + '<span style="color:var(--t3)">' + d.toLocaleDateString() + ' ' + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + '</span></div>';
            }).join('') + '</div>' : '');
  },

  _exportAudit: function() {
    var U = UserMgmt, rows = U._audit.rows;
    var q = function(v){ return '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"'; };
    var csv = 'Time,User,Role,Via,Action,Record type,Record,Amount,Changes\n' + rows.map(function(l) {
      return [l.at, l.user_name, l.user_role, l.via, l.action, U._auditTables[l.table_name] || l.table_name, l.label || l.record_id,
              l.amount, l.changes ? JSON.stringify(l.changes) : ''].map(q).join(',');
    }).join('\n');
    var a = document.createElement('a');
    a.href = 'data:text/csv;charset=utf-8,' + encodeURIComponent(csv);
    a.download = 'activity_log_' + Utils.today() + '.csv';
    a.click();
    Toast.show('Activity log exported ✓ (' + rows.length + ' entries)', 'ok');
  },

  /* ── ACTIVITY TAB ───────────────────────────────────────── */
  _renderActivity: function(el) {
    var users = DB.get('users') || [];
    var cur   = DB.getSettings().currency || '$';

    // Performance cards per user
    var ranked = users.map(function(u) {
      var stats = Activity.getStats(u.id);
      var sales = DB.getSales().filter(function(s){ return s.userId === u.id; });
      var rev   = sales.reduce(function(a,s){ return a+(parseFloat(s.total)||0); }, 0);
      return Object.assign({}, u, { stats: stats, revenue: rev });
    }).sort(function(a,b){ return b.revenue - a.revenue; });

    var medals = ['🥇','🥈','🥉'];
    var cards  = ranked.map(function(u, i) {
      var info = Perms.getRoleInfo(u.role);
      var s    = u.stats;
      return '<div style="background:var(--bg2);border:1px solid var(--bd);border-radius:var(--r14);padding:14px;margin-bottom:10px">'
        + '<div style="display:flex;align-items:center;gap:12px;margin-bottom:12px">'
        + '<div style="font-size:28px">' + (medals[i]||'🏅') + '</div>'
        + '<div style="flex:1">'
        + '<div style="font-size:14px;font-weight:700;color:var(--t1)">' + Utils.esc(u.name||u.username) + '</div>'
        + '<div style="margin-top:3px">' + Perms.roleBadge(u.role) + '</div>'
        + '</div>'
        + '<div style="text-align:right"><div style="font-size:18px;font-weight:800;color:var(--g)">' + Utils.cur(u.revenue,cur) + '</div><div style="font-size:10px;color:var(--t3)">Total Revenue</div></div>'
        + '</div>'
        + '<div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px">'
        + UserMgmt._miniStat('🧾', 'Sales', s.totalSales)
        + UserMgmt._miniStat('📄', 'Quotations', s.totalQuotations)
        + UserMgmt._miniStat('📦', 'Products', s.totalProducts)
        + UserMgmt._miniStat('👥', 'Customers', s.totalCustomers)
        + UserMgmt._miniStat('🔑', 'Sessions', s.totalSessions)
        + UserMgmt._miniStat('⏱️', 'Avg Mins', s.avgSessionMins)
        + '</div>'
        + (s.lastLogin ? '<div style="font-size:10px;color:var(--t3);margin-top:8px">Last login: ' + new Date(s.lastLogin).toLocaleString() + '</div>' : '')
        + '</div>';
    }).join('');

    el.innerHTML = '<div class="sec">'
      + '<div class="sec-title">Employee Performance Rankings</div>'
      + (ranked.length ? cards : '<div class="empty"><div class="empty-icon">📈</div><div class="empty-title">No activity data yet</div></div>')
      + '</div>';
  },

  _miniStat: function(icon, label, val) {
    return '<div style="text-align:center;background:var(--bg3);border-radius:var(--r10);padding:8px 4px">'
      + '<div style="font-size:14px">' + icon + '</div>'
      + '<div style="font-size:16px;font-weight:700;color:var(--t1)">' + val + '</div>'
      + '<div style="font-size:9px;color:var(--t3);text-transform:uppercase;letter-spacing:.08em">' + label + '</div>'
      + '</div>';
  },
};
