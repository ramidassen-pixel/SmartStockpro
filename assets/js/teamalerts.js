/* === teamalerts.js ===
   Tells the owner / admins when someone else on the team does something: a line in
   the bell, a pop-up, and a ringtone of its own. The events come from the activity log
   the database keeps (audit_log_list), so nothing a team member does is missed.
   Works while the app is open, also in a background tab. */
var TeamAlerts = {
  WINDOW: 100,         // newest log lines looked at
  _rows: [],           // log lines worth showing, newest first
  _newest: 0,          // newest log id seen in this session
  _loaded: false,
  _busy: null,
  _again: false,
  _timer: null,
  _ctx: null,
  _ringWaiting: false, // browsers block sound until the first tap: ring then

  // Owner and admins only (the server checks the permission too)
  isFor: function() {
    var u = (typeof Auth !== 'undefined') && Auth.currentUser;
    return !!(u && (u.role === 'primary_admin' || u.role === 'admin')
      && typeof Perms !== 'undefined' && Perms.can('view_audit_logs')
      && typeof DB !== 'undefined' && DB._bizId && Auth._session);
  },
  _key: function(name) { return 'ssp_alerts_' + name + '_' + DB._bizId + '_' + Auth.currentUser.id; },

  // ── Fetching ────────────────────────────────────────────────────────────
  // Something changed on the server: look shortly after, so one sale is one check
  soon: function() {
    clearTimeout(this._timer);
    this._timer = setTimeout(function() { TeamAlerts.fetch(); }, 1500);
  },

  fetch: function() {
    var self = this;
    if (!self.isFor()) { self._rows = []; return Promise.resolve(); }
    if (self._busy) { self._again = true; return self._busy; }
    var get = function(n) { return DB.rpc('audit_log_list', { p_before: null, p_limit: n }); };
    // Once loaded, ask for the newest line only, and the full list only if it is new
    self._busy = (self._loaded ? get(1) : Promise.resolve(null)).then(function(top) {
      if (top && !(top[0] && Number(top[0].id) > self._newest)) return;
      return get(self.WINDOW).then(function(rows) { if (Array.isArray(rows)) self._take(rows); });
    }).catch(function() { /* offline: the next check catches up */ }).then(function() {
      self._busy = null;
      if (self._again) { self._again = false; self.soon(); }
    });
    return self._busy;
  },

  _take: function(rows) {
    if (!this.isFor()) return;
    this._rows = this.relevant(rows, Auth.currentUser.id);
    this._loaded = true;
    if (rows.length) this._newest = Number(rows[0].id);
    // Last line this person was alerted about on this device (shared by open tabs)
    var key = this._key('last'), last = Utils.storage.get(key);
    Utils.storage.set(key, Math.max(this._newest, Number(last) || 0));
    if (typeof Notifs !== 'undefined') Notifs.check(true);
    if (last === null) return;   // first time on this device: list, but don't ring for old activity
    var fresh = this._rows.filter(function(l) { return Number(l.id) > Number(last); });
    if (fresh.length) this._alert(fresh);
  },

  // Other people's activity, without the lines the app writes by itself
  relevant: function(rows, myId) {
    var sold = {};
    rows.forEach(function(l) { if (l.table_name === 'sales' && l.action === 'add') sold[l.record_id] = true; });
    return rows.filter(function(l) {
      if (l.user_id && l.user_id === myId) return false;
      var ch = l.changes || {};
      // the payment taken with a new sale is part of that sale
      if (l.table_name === 'payments' && l.action === 'add' && ch.saleId && sold[ch.saleId]) return false;
      // the invoice counter moves with every sale; the theme is a personal choice
      if (l.table_name === 'settings' && l.action === 'change'
        && Object.keys(ch).every(function(k) { return k === 'invoiceNextNo' || k === 'theme'; })) return false;
      return true;
    });
  },

  // ── Wording ─────────────────────────────────────────────────────────────
  _pages: {
    sales: 'sales', payments: 'sales', expenses: 'expenses', allocations: 'expenses', payroll: 'salary', employees: 'salary',
    cash_entries: 'cash', closings: 'closing', customers: 'customers', products: 'products', suppliers: 'suppliers',
    supplier_bills: 'supply', purchase_orders: 'supply', grns: 'supply', shipments: 'supply', quotations: 'quotations',
    monthly_statements: 'reports', settings: 'settings', team: 'usermgmt',
  },
  _isJoin: function(l) {
    return l.table_name === 'team' && l.action === 'add' && !!l.changes && l.changes.status === 'pending';
  },
  title: function(l) {
    if (this._isJoin(l)) return (l.label || 'Someone') + ' wants to join your team';
    var who = l.user_name || (l.via === 'server' ? 'System' : 'Someone');
    if (l.table_name === 'sales' && l.action === 'add') return who + ' made a sale';
    var U = (typeof UserMgmt !== 'undefined') ? UserMgmt : { _auditVerbs: {}, _auditTables: {} };
    return who + ' ' + (U._auditVerbs[l.action] || l.action) + ' ' + (U._auditTables[l.table_name] || l.table_name);
  },
  detail: function(l) {
    var parts = [];
    if (l.label && !this._isJoin(l)) parts.push(l.label);
    if (l.table_name === 'sales' && l.changes && typeof l.changes.customer === 'string') parts.push(l.changes.customer);
    if (l.amount != null && l.table_name !== 'products' && l.table_name !== 'team') {
      parts.push(Utils.cur(parseFloat(l.amount) || 0, DB.getSettings().currency || '$'));
    }
    return parts.join(' · ');
  },
  _when: function(at) {
    var d = new Date(at), t = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    return d.toDateString() === new Date().toDateString() ? t : d.toLocaleDateString([], { day: 'numeric', month: 'short' }) + ' ' + t;
  },

  // Lines for the bell: the last two days
  items: function() {
    if (!this.isFor()) return [];
    var self = this, since = Date.now() - 2 * 86400000, owner = Auth.currentUser.role === 'primary_admin';
    return this._rows.filter(function(l) {
      if (owner && self._isJoin(l)) return false;   // the bell already lists people waiting for approval
      return new Date(l.at).getTime() > since;
    }).map(function(l) {
      var gone = l.action === 'delete' || l.action === 'remove';
      return { key: 'act:' + l.id, type: gone ? 'err' : 'info', icon: 'users', title: self.title(l),
        body: [self.detail(l), self._when(l.at)].filter(Boolean).join(' · '), go: self._pages[l.table_name] || 'usermgmt' };
    });
  },

  // ── Alerting ────────────────────────────────────────────────────────────
  _alert: function(fresh) {
    var l = fresh[0], more = fresh.length - 1;
    var title = this.title(l) + (more ? ' (+' + more + ' more)' : ''), detail = this.detail(l);
    this.ring();
    if (document.visibilityState === 'visible') {
      Toast.show(title + (detail ? ' — ' + detail : ''), 'gold', 6000);
    } else if ('Notification' in window && Notification.permission === 'granted' && navigator.serviceWorker) {
      navigator.serviceWorker.ready.then(function(reg) {
        return reg.showNotification(title, { body: detail, icon: 'pwa/icon-192.png', tag: 'team-activity', renotify: true, vibrate: [200, 100, 200, 100, 400] });
      }).catch(function() {});
    }
  },

  soundOn: function() { return Utils.storage.get('ssp_alert_sound') !== false; },
  toggleSound: function() {
    var on = !this.soundOn();
    Utils.storage.set('ssp_alert_sound', on);
    if (!on) this._ringWaiting = false;
    Notifs._renderPanel();
    if (on) this.ring();
  },

  _audio: function() {
    var C = window.AudioContext || window.webkitAudioContext;
    if (!this._ctx && C) { try { this._ctx = new C(); } catch (e) {} }
    return this._ctx;
  },
  ring: function() {
    if (!this.soundOn()) return;
    var ctx = this._audio();
    if (!ctx) return;
    if (ctx.state === 'running') { this._play(ctx); return; }
    this._ringWaiting = true;      // played by unlock() on the next tap
    ctx.resume().then(function() { TeamAlerts._flush(); }).catch(function() {});
  },
  _flush: function() {
    if (this._ringWaiting && this._ctx && this._ctx.state === 'running') { this._ringWaiting = false; this._play(this._ctx); }
  },
  unlock: function() {
    if (!TeamAlerts.isFor()) return;
    var ctx = TeamAlerts._audio();
    if (ctx && ctx.state !== 'running') ctx.resume().then(function() { TeamAlerts._flush(); }).catch(function() {});
  },
  // The SmartStock ringtone: a rising bell phrase, played twice (about 2 seconds)
  _play: function(ctx) {
    var t0 = ctx.currentTime + 0.05;
    var out = ctx.createDynamicsCompressor();
    out.connect(ctx.destination);
    [[0, 659.25], [0.14, 830.61], [0.28, 987.77], [0.46, 1318.51],
     [1.0, 659.25], [1.14, 830.61], [1.28, 987.77], [1.46, 1318.51]].forEach(function(n) {
      [[1, 0.5], [2, 0.18], [3, 0.07]].forEach(function(h) {   // overtones give it the bell colour
        var o = ctx.createOscillator(), g = ctx.createGain(), t = t0 + n[0];
        o.type = 'sine'; o.frequency.value = n[1] * h[0];
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(h[1], t + 0.012);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.75);
        o.connect(g); g.connect(out); o.start(t); o.stop(t + 0.8);
      });
    });
    try { if (navigator.vibrate) navigator.vibrate([200, 100, 200]); } catch (e) {}
  },

  askPopups: function() {
    Notification.requestPermission().then(function(p) {
      Notifs._renderPanel();
      Toast.show(p === 'granted' ? 'Pop-up alerts are on' : 'Pop-ups are blocked. Allow notifications for this site in your browser settings.', p === 'granted' ? 'ok' : 'warn');
    });
  },

  // Controls under the panel title
  controls: function() {
    if (!this.isFor()) return '';
    var on = this.soundOn();
    return '<div class="nh-alerts">'
      + '<button class="nh-btn" aria-pressed="' + on + '" onclick="TeamAlerts.toggleSound()">Ringtone: ' + (on ? 'On' : 'Off') + '</button>'
      + (on ? '<button class="nh-btn" onclick="TeamAlerts.ring()">Test sound</button>' : '')
      + ('Notification' in window && Notification.permission === 'default'
        ? '<button class="nh-btn" onclick="TeamAlerts.askPopups()">Allow pop-ups</button>' : '')
      + '</div>';
  },
};

['click', 'touchend', 'keydown'].forEach(function(ev) { document.addEventListener(ev, TeamAlerts.unlock, { passive: true }); });
// Live updates trigger soon(); this catches what they don't cover (team changes, a dropped connection)
setInterval(function() { TeamAlerts.fetch(); }, 45000);
document.addEventListener('visibilitychange', function() {
  if (document.visibilityState === 'visible') TeamAlerts.soon();
});
