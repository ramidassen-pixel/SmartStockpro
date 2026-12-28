/* === staffmode.js ===
   Staff mode: the owner hands this device to an employee without signing out.
   - "Switch user" picks who is working. Someone with their own sign-in gets what is ticked for them in
     Team & Access (minus LOCKED_*); anyone else gets a section, Salesperson or Data entry.
   - While it is on, Perms.can / Perms.canPage (rbac.js) answer for that person or section, not for the owner.
   - Only the admin PIN (made on this device) or the account password opens the admin side again.
   The choice is kept on this device, so a refresh or a second tab stays locked. The owner's sign-in is
   still in the browser: this stops normal use of the app, not someone skilled with browser tools.
   Auth.currentUser is left alone on purpose (sync uses it); use StaffMode.actor() for "who did this". */
var StaffMode = {
  ROLES: {
    sales: {
      label: 'Salesperson', desc: 'Sales, quotations and customers',
      home: 'sales',
      pages: ['sales', 'products', 'customers', 'quotations', 'more'],
      perms: ['create_sales', 'create_quotations', 'manage_customers'],
    },
    data: {
      label: 'Data entry', desc: 'Sales, customers, products and stock',
      home: 'products',
      pages: ['sales', 'products', 'customers', 'stock', 'locations', 'more'],
      perms: ['create_sales', 'manage_customers', 'create_products', 'edit_products', 'manage_inventory'],
    },
  },
  // Stay with the admin whatever is ticked. The AI is here because it answers with the signed-in owner's access.
  LOCKED_PERMS: ['access_settings', 'backup_database', 'manage_users', 'manage_roles', 'manage_businesses',
    'manage_branches', 'transfer_ownership', 'view_audit_logs', 'access_ai'],
  LOCKED_PAGES: ['settings', 'usermgmt', 'billing', 'superadmin', 'support', 'ai'],
  MAX_TRIES: 5,
  WAIT_MS: 60 * 1000,
  _role: 'sales',
  _newPin: false,

  // ── What is stored on this device ─────────────────────────────────────────
  _key: function(what) {
    return 'ssp_staff_' + what + '_' + location.hostname + '_' + ((Auth.currentUser && Auth.currentUser.id) || 'user');
  },
  _read: function(what) { try { return JSON.parse(localStorage.getItem(this._key(what)) || 'null'); } catch (e) { return null; } },
  // Returns false when it could not be saved (storage full or blocked)
  _write: function(what, val) {
    try {
      if (val === null) localStorage.removeItem(this._key(what));
      else localStorage.setItem(this._key(what), JSON.stringify(val));
      return true;
    } catch (e) { return false; }
  },

  // ── Asked by the rest of the app ──────────────────────────────────────────
  // Who is using the device ({ role, name, id, access }), or null when the admin side is open.
  // access ({ role, permissions }) is there for someone with their own sign-in; role is then 'access'
  current: function() {
    if (typeof Auth === 'undefined' || !Auth.currentUser) return null;
    var s = this._read('mode');
    if (!s) return null;
    return this.ROLES[s.role] || s.access ? s : { role: 'sales', name: s.name || 'Staff', id: null };
  },
  active: function() { return !!this.current(); },
  def: function() { var s = this.current(); return !s ? null : s.access ? this._accessDef(s.access) : this.ROLES[s.role]; },
  // What a team member's own role and ticks allow here: never the locked parts, never more than the signed-in user has
  _accessDef: function(a) {
    var self = this, eff = Perms.effective(a.role, a.permissions);
    var perms = Object.keys(eff).filter(function(k) { return eff[k] && self.LOCKED_PERMS.indexOf(k) < 0 && Perms.own(k); });
    return {
      label: Perms.getRoleInfo(a.role).label, home: 'dashboard', perms: perms,
      pages: PAGES.filter(function(p) {
        return self.LOCKED_PAGES.indexOf(p) < 0
          && (!PAGE_ACCESS[p] || PAGE_ACCESS[p].some(function(k) { return perms.indexOf(k) >= 0; }));
      }),
    };
  },
  // Figures behind the privacy lock (privacy.js): shown only to a person whose ticks allow them
  seesFigures: function() {
    var s = this.current();
    if (!s || !s.access) return false;
    if (Router.current === 'salary') return Perms.can('view_salaries');
    if (Router.current === 'dashboard') return Perms.can('view_cost_profit');
    return Perms.can('view_reports') || Perms.can('view_financial');
  },
  home: function() { var d = this.def(); return d ? d.home : 'dashboard'; },
  // Name to record on sales, stock movements and the activity log
  actor: function() {
    var s = this.current();
    return s ? s.name : ((typeof Auth !== 'undefined' && Auth.currentUser && Auth.currentUser.name) || '');
  },
  // For actions that have no permission of their own. Use as: if (StaffMode.deny()) return;
  deny: function() {
    if (!this.active()) return false;
    Toast.show('Only the admin can do that', 'err');
    return true;
  },
  canSwitch: function() {
    var u = Auth.currentUser;
    return !!u && (u.role === 'primary_admin' || u.role === 'admin');
  },

  // ── Top bar, menus and page ───────────────────────────────────────────────
  // Top-bar button, side menu and which bottom tabs show
  paint: function() {
    var s = this.current(), btn = document.getElementById('staff-btn'), label = s ? this.def().label : '';
    document.body.classList.toggle('staff-mode', !!s);
    document.body.classList.toggle('staff-access', !!(s && s.access));   // this person has a dashboard
    if (btn) {
      btn.classList.toggle('hidden', !s && !this.canSwitch());
      btn.classList.toggle('on', !!s);
      btn.innerHTML = Icons.svg(s ? 'lock' : 'users', 18) + '<span>' + (s
        ? '<b>' + Utils.esc(s.name) + '</b><i> · ' + label + '</i>'
        : 'Switch user') + '</span>';
      var tip = s ? 'Return to admin' : 'Hand this device to an employee';
      btn.title = tip; btn.setAttribute('aria-label', s ? s.name + ', ' + label + '. ' + tip : tip);
    }
    if (typeof Sidebar !== 'undefined') { Sidebar.render(); Icons.hydrate(document.getElementById('sidebar')); }
  },
  _changed: function() {
    Modal.close();
    // Anything already open (print preview, notifications, unlocked figures) belongs to the other side
    while (BackNav._closeOverlay()) {}
    if (typeof Privacy !== 'undefined') Privacy.hidden = true;
    if (typeof Sales !== 'undefined') { Sales._selMode = false; Sales._sel = {}; }
    if (typeof Products !== 'undefined') Products._sel = null;
    // Pages drawn for the other side must not stay in the document
    PAGES.forEach(function(p) { var el = document.getElementById('pg-' + p); if (el) el.innerHTML = ''; });
    var nl = document.getElementById('notif-list'); if (nl) nl.innerHTML = '';
    this.paint();
    Router.go(this.home());
  },
  tap: function() { if (this.active()) this.openExit(); else this.openSwitch(); },

  // ── Admin → staff ─────────────────────────────────────────────────────────
  openSwitch: function() {
    if (this.active() || !this.canSwitch()) return;
    this._newPin = !this._read('pin');
    this._role = 'sales';
    this._fresh = DB._loadTeam();   // the newest ticks; start() waits for them
    var me = String(Auth.currentUser.name || '').trim().toLowerCase();
    var staff = DB.staffList().filter(function(x) { return x.name.toLowerCase() !== me; });
    Modal.open({
      title: 'Switch user', sub: 'Lock the admin side and hand over this device', barColor: 'var(--g)',
      body: '<div class="fg"><label class="fl" for="sm-who">Who is working?</label>'
        + '<select class="fi" id="sm-who" onchange="StaffMode._who()">'
        + (staff.length ? '<option value="">Choose a name</option>' : '')
        + staff.map(function(x) { return '<option value="' + Utils.esc(x.id) + '">' + Utils.esc(x.name) + '</option>'; }).join('')
        + '<option value="*">Someone else…</option></select></div>'
        + '<div class="fg' + (staff.length ? ' hidden' : '') + '" id="sm-name-row"><label class="fl" for="sm-name">Employee\'s name</label>'
        + '<input class="fi" id="sm-name" maxlength="60" autocomplete="off" placeholder="Name"></div>'
        + '<div id="sm-section"><div class="fl">Section</div><div class="sm-roles" id="sm-roles"></div></div>'
        + '<p class="pv-hint hidden" id="sm-access" style="margin-bottom:10px"></p>'
        + '<div id="sm-pin-box"></div>'
        + '<div id="sm-err" class="form-err hidden" role="alert"></div>',
      footer: '<button class="btn-ghost" onclick="Modal.close()">Cancel</button>'
        + '<button class="btn-primary" style="flex:1" id="sm-go" onclick="StaffMode.start()">' + Icons.svg('lock', 18) + ' Lock admin &amp; switch</button>',
    });
    this._paintRoles();
    this._paintPinBox();
    this._paintAccess();
    this._fresh.then(function() { StaffMode._paintAccess(); });
  },
  // Someone with their own sign-in has their own access, so there is no section to choose
  _paintAccess: function() {
    var box = document.getElementById('sm-access'), who = Utils.val('sm-who');
    if (!box) return;
    var u = DB.teamMember(who);
    document.getElementById('sm-section').classList.toggle('hidden', !who || !!u);
    box.classList.toggle('hidden', !u);
    if (u) box.textContent = u.name + ' (' + Perms.getRoleInfo(u.role).label + ') can do what you ticked in Team & Access. '
      + 'Settings, team, backup, billing, support and the AI assistant stay locked.';
  },
  _paintRoles: function() {
    var box = document.getElementById('sm-roles'), self = this;
    if (!box) return;
    box.innerHTML = Object.keys(this.ROLES).map(function(k) {
      var r = self.ROLES[k], on = k === self._role;
      return '<button type="button" class="sm-role' + (on ? ' on' : '') + '" aria-pressed="' + on + '" onclick="StaffMode.pick(\'' + k + '\')">'
        + Icons.svg(k === 'sales' ? 'receipt' : 'package', 22) + '<b>' + r.label + '</b><span>' + r.desc + '</span></button>';
    }).join('');
  },
  pick: function(k) { if (this.ROLES[k]) { this._role = k; this._paintRoles(); } },
  _who: function() {
    var other = Utils.val('sm-who') === '*';
    document.getElementById('sm-name-row').classList.toggle('hidden', !other);
    this._paintAccess();
    if (other) document.getElementById('sm-name').focus();
  },
  _paintPinBox: function() {
    var box = document.getElementById('sm-pin-box');
    if (!box) return;
    box.innerHTML = this._newPin
      ? '<p class="pv-hint" style="margin-bottom:10px">Create an admin PIN. You\'ll need it to get back to the admin side, so don\'t share it with staff. It works on this device only.</p>'
        + this._field('sm-pin', 'New admin PIN (4–6 digits)', true, 'StaffMode.start()')
        + this._field('sm-pin2', 'Type the PIN again', true, 'StaffMode.start()')
      : '<button type="button" class="pv-link" onclick="StaffMode._newPin=true;StaffMode._paintPinBox()">Change admin PIN</button>';
  },
  _field: function(id, label, numeric, onEnter) {
    // read-only until tapped + autocomplete off: the browser can't slip a saved password in
    return '<div class="fg"><label class="fl" for="' + id + '">' + label + '</label><div class="pw-wrap">'
      + '<input class="fi" id="' + id + '" name="' + id + '-' + Date.now() + '" type="password"'
      + (numeric ? ' inputmode="numeric" pattern="[0-9]*" maxlength="6" autocomplete="one-time-code"' : ' autocomplete="new-password"')
      + ' data-lpignore="true" data-1p-ignore readonly onfocus="this.removeAttribute(\'readonly\')" onpointerdown="this.removeAttribute(\'readonly\')"'
      + ' onkeydown="if(event.key===\'Enter\')' + onEnter + '">'
      + '<span class="pw-eye" onclick="Auth.togglePw(\'' + id + '\')">' + Icons.svg('eye', 18) + '</span></div></div>';
  },
  _err: function(msg) {
    var e = document.getElementById('sm-err');
    if (e) { e.textContent = msg; e.classList.remove('hidden'); }
  },

  start: function() {
    if (this.active() || !this.canSwitch()) return;
    if (this._starting) return;
    var self = this, who = Utils.val('sm-who'), name = '', id = null, btn = document.getElementById('sm-go');
    if (who === '*') name = (Utils.val('sm-name') || '').trim();
    else {
      var st = DB.staffList().find(function(x) { return String(x.id) === who; });
      if (st) { name = st.name; id = st.id; }
    }
    if (!name) { this._err(who === '*' ? 'Type the employee\'s name.' : 'Choose who is working.'); return; }
    var lock = function() {
      if (self.active() || (btn && !document.getElementById('sm-go'))) return;   // cancelled while waiting
      if (id && !DB.staffList().some(function(x) { return x.id === id; })) { self._err(name + ' is no longer on your team.'); return; }
      var u = id && DB.teamMember(id);
      var mode = { role: u ? 'access' : self._role, name: name, id: id, at: new Date().toISOString() };
      if (u) mode.access = { role: u.role, permissions: u.permissions || {} };
      if (!self._read('pin')) { self._err('This device couldn\'t save the PIN, so the admin side was not locked.'); return; }
      AuditLog.record('STAFF_MODE_ON', 'Handed over to ' + name + ' (' + (u ? Perms.getRoleInfo(u.role).label : self.ROLES[self._role].label) + ')');
      if (!self._write('mode', mode)) {
        self._err('This device\'s storage is full, so the admin side was not locked.'); return;
      }
      self._changed();
      Toast.show('Admin locked. ' + name + ' can work now', 'ok');
    };
    // Wait for the newest ticks, but not for long: without internet the ones saved on this device are used
    var go = function() {
      self._starting = true;
      if (btn) btn.disabled = true;
      var done = function() { self._starting = false; if (btn) btn.disabled = false; lock(); };
      Promise.race([self._fresh || DB._loadTeam(), new Promise(function(r) { setTimeout(r, 4000); })]).then(done, done);
    };
    if (!this._newPin) { go(); return; }
    var a = Utils.val('sm-pin') || '', b = Utils.val('sm-pin2') || '';
    if (!/^\d{4,6}$/.test(a)) { this._err('Use 4 to 6 digits for the admin PIN.'); return; }
    if (a !== b) { this._err('The two PINs don\'t match. Type them again.'); return; }
    this._savePin(a).then(go, function() { self._err('This browser can\'t save a PIN, so the admin side was not locked.'); });
  },

  // ── PIN (salted PBKDF2 hash, same method as the privacy PIN) ──────────────
  _savePin: function(pin) {
    var self = this;
    return Promise.resolve().then(function() {
      var salt = Privacy._b64(Privacy._rand(16)), iter = 150000;
      return Privacy._hashPin(pin, salt, iter).then(function(h) {
        if (!self._write('pin', { s: salt, h: h, i: iter })) throw new Error('not saved');
        self._write('tries', null);
      });
    });
  },

  // ── Staff → admin ─────────────────────────────────────────────────────────
  _exitMode: 'pin',
  openExit: function(mode) {
    var s = this.current();
    if (!s) return;
    this._exitMode = mode || (this._read('pin') ? 'pin' : 'password');
    var pin = this._exitMode === 'pin';
    Modal.open({
      title: 'Return to admin', sub: s.name + ' · ' + this.def().label, barColor: 'var(--g)',
      body: '<div class="pv-lock">' + Icons.svg('shield-lock', 30) + '</div>'
        + '<p class="pv-text">The admin side is locked. Only the owner or an admin can open it.</p>'
        + (pin ? this._field('sm-exit', 'Admin PIN', true, 'StaffMode.unlock()')
               : this._field('sm-exit', 'SmartStock account password', false, 'StaffMode.unlock()') + SocialAuth.pwHint())
        + '<div id="sm-err" class="form-err hidden" role="alert"></div>'
        + (pin ? '<button class="pv-link" onclick="StaffMode.openExit(\'password\')">Forgot the PIN? Use the account password</button>'
               : (this._read('pin') ? '<button class="pv-link" onclick="StaffMode.openExit(\'pin\')">Use the admin PIN instead</button>' : '')),
      footer: '<button class="btn-ghost" onclick="Modal.close()">Cancel</button>'
        + '<button class="btn-primary" style="flex:1" id="sm-go" onclick="StaffMode.unlock()">' + Icons.svg('lock-open', 18) + ' Open admin</button>',
    });
    setTimeout(function() { var i = document.getElementById('sm-exit'); if (i) { i.value = ''; i.removeAttribute('readonly'); i.focus(); } }, 150);
  },
  _busy: false,
  unlock: function() {
    if (this._busy || !this.active()) return;
    var box = document.getElementById('sm-exit'), val = (box || {}).value || '';
    if (this._exitMode === 'password') return this._unlockPassword(val);
    var self = this, rec = this._read('pin'), t = this._read('tries') || { n: 0, until: 0 };
    if (!rec) { this.openExit('password'); return; }
    // Kept on the device, so a refresh doesn't give more tries
    if (Date.now() < t.until) { this._err('Too many wrong PINs. Wait a minute, or use the account password.'); return; }
    if (!val) { this._err('Enter the admin PIN.'); return; }
    this._busy = true;
    Promise.resolve().then(function() { return Privacy._hashPin(val, rec.s, rec.i); }).then(function(h) {
      self._busy = false;
      if (h === rec.h) { self._exit('PIN'); return; }
      t.n++; t.until = 0;
      if (t.n >= self.MAX_TRIES) { t.n = 0; t.until = Date.now() + self.WAIT_MS; }
      self._write('tries', t);
      if (box) { box.value = ''; box.focus(); }
      self._err(t.until ? 'Too many wrong PINs. Wait a minute, or use the account password.' : 'That PIN isn\'t right. Try again.');
    }, function() { self._busy = false; self._err('This browser can\'t check the PIN. Use the account password.'); });
  },
  _unlockPassword: function(pw) {
    var self = this, email = Auth.currentUser && Auth.currentUser.email;
    if (!pw) { this._err('Enter the account password.'); return; }
    this._busy = true;
    fetch(SUPABASE_AUTH_URL + '/token?grant_type=password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'apikey': SUPABASE_ANON },
      body: JSON.stringify({ email: String(email || '').trim().toLowerCase(), password: pw }),
    }).then(function(r) {
      self._busy = false;
      if (r.ok) { self._write('pin', null); self._exit('account password'); Toast.show('PIN cleared. You\'ll create a new one next time', 'ok'); }
      else if (r.status === 429) self._err('Too many tries. Wait a minute and try again.');
      else self._err('That password isn\'t right. Try again.');
    }).catch(function() { self._busy = false; self._err('No internet connection. Use the admin PIN instead.'); });
  },
  _exit: function(how) {
    var s = this.current();
    this._write('tries', null);
    this._write('mode', null);
    AuditLog.record('STAFF_MODE_OFF', 'Admin opened with the ' + how + ' after ' + ((s && s.name) || 'staff'));
    this._changed();
    try { Notifs.check(); } catch (e) {}
    Toast.show('Admin side open', 'ok');
  },
};

// Another tab was locked or unlocked: follow it
window.addEventListener('storage', function(e) {
  if (Auth.currentUser && e.key === StaffMode._key('mode')) StaffMode._changed();
});
