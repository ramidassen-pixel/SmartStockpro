/* === teamalerts.js ===
   Tells the owner / admins when someone else on the team does something: a line in
   the bell, a pop-up, and a ringtone of its own. The events come from the activity log
   the database keeps (audit_log_list), so nothing a team member does is missed.
   Works while the app is open, also in a background tab. When the app is closed, the
   server sends the same alerts as push notifications to devices that turned them on
   (supabase/functions/team-push, shown by sw.js). */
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
  _push: null,         // this browser's push subscription, when alerts while closed are on
  _pushBusy: false,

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
    var self = this, biz = DB._bizId;
    this._pushedId(biz).then(function(pushed) {   // already shown while the app was closed
      if (DB._bizId !== biz) return;
      var fresh = self._rows.filter(function(l) { return Number(l.id) > Math.max(Number(last), pushed); });
      if (fresh.length) self._alert(fresh);
    });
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
      if (p === 'granted' && TeamAlerts._canPush()) { TeamAlerts.pushOn(); return; }
      Toast.show(p === 'granted' ? 'Pop-up alerts are on' : 'Pop-ups are blocked. Allow notifications for this site in your browser settings.', p === 'granted' ? 'ok' : 'warn');
    });
  },

  // ── Alerts while the app is closed (web push) ───────────────────────────
  _canPush: function() { return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window; },

  // Newest log line sw.js has shown as a push on this device
  _pushedId: function(biz) {
    if (!('caches' in window)) return Promise.resolve(0);
    return caches.match('push-last').then(function(r) { return r ? r.json() : null; })
      .then(function(d) { return d && d.biz === biz ? Number(d.id) || 0 : 0; }).catch(function() { return 0; });
  },

  // Subscribe this browser and tell the server. Safe to repeat.
  _subscribe: function() {
    var self = this, reg;
    return navigator.serviceWorker.ready.then(function(r) {
      reg = r;
      return fetch(DB._url() + '/functions/v1/team-push');
    }).then(function(r) {
      if (!r.ok) throw new Error('Push alerts are not set up on the server yet');
      return r.json();
    }).then(function(d) {
      var raw = atob(d.key.replace(/-/g, '+').replace(/_/g, '/')), key = new Uint8Array(raw.length);
      for (var i = 0; i < raw.length; i++) key[i] = raw.charCodeAt(i);
      return reg.pushManager.getSubscription().then(function(sub) {
        var old = sub && sub.options && sub.options.applicationServerKey;
        var same = old && new Uint8Array(old).join() === key.join();
        if (sub && same) return sub;
        return (sub ? sub.unsubscribe() : Promise.resolve()).then(function() {
          return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
        });
      });
    }).then(function(sub) {
      var k = sub.toJSON().keys;
      return DB.rpc('push_subscribe', { p_endpoint: sub.endpoint, p_p256dh: k.p256dh, p_auth: k.auth })
        .then(function() { self._push = sub; });
    });
  },

  pushOn: function() {
    var self = this, key = self._key('push');
    if (self._pushBusy) return;
    self._pushBusy = true;
    self._subscribe().then(function() {
      Utils.storage.set(key, true);
      Toast.show('Alerts are on, also when the app is closed', 'ok');
    }).catch(function(e) {
      Toast.show('Could not turn on alerts while the app is closed: ' + ((e && e.message) || 'try again'), 'warn', 6000);
    }).then(function() { self._pushBusy = false; Notifs._renderPanel(); });
  },

  pushOff: function() {
    Utils.storage.set(this._key('push'), false);
    this._dropPush();
    Notifs._renderPanel();
    Toast.show('Alerts while the app is closed are off', 'ok');
  },

  // Stop pushes to this browser: here, and in the server's list. Also called at sign-out,
  // just before the page reloads (keepalive lets the request finish).
  _dropPush: function() {
    var sub = this._push;
    this._push = null;
    if (!sub) return;
    sub.unsubscribe().catch(function() {});
    fetch(DB._rest('push_subscriptions') + '?endpoint=eq.' + encodeURIComponent(sub.endpoint), {
      method: 'DELETE', keepalive: true, headers: DB._hdr(),
    }).catch(function() {});
  },

  // At app start: renew this person's subscription, or end one left by someone else who
  // used this browser, so their alerts don't show up here
  syncPush: function() {
    var self = this;
    if (!self._canPush() || !Auth.currentUser || !DB._bizId) return;
    var wanted = Utils.storage.get(self._key('push')) === true;
    navigator.serviceWorker.ready.then(function(reg) { return reg.pushManager.getSubscription(); }).then(function(sub) {
      if (!wanted) { if (sub) return sub.unsubscribe(); return; }
      if (!self.isFor() || Notification.permission !== 'granted') return;
      self._push = sub;   // still works offline or if the renewal below fails
      return self._subscribe();
    }).catch(function() {}).then(function() { Notifs._renderPanel(); });
  },

  // Controls under the panel title
  controls: function() {
    if (!this.isFor()) return '';
    var on = this.soundOn(), perm = 'Notification' in window ? Notification.permission : '';
    var d = (typeof Install !== 'undefined') ? Install.device() : {};
    var hint = '';
    if (d.ios && !Install.isInstalled()) {
      hint = 'To get alerts when the app is closed on iPhone or iPad, first add SmartStock to your Home Screen (Share, then Add to Home Screen) and open it from there.';
    } else if (perm === 'denied') {
      hint = 'Pop-ups are blocked. Allow notifications for SmartStock in your device or browser settings to get alerts when the app is closed.';
    } else if (this._canPush()) {
      hint = 'When the app is closed, alerts use your phone\'s own notification sound, not the SmartStock ringtone.';
    }
    return '<div class="nh-alerts">'
      + '<button class="nh-btn" aria-pressed="' + on + '" onclick="TeamAlerts.toggleSound()">Ringtone: ' + (on ? 'On' : 'Off') + '</button>'
      + (on ? '<button class="nh-btn" onclick="TeamAlerts.ring()">Test sound</button>' : '')
      + ('Notification' in window && Notification.permission === 'default'
        ? '<button class="nh-btn" onclick="TeamAlerts.askPopups()">Allow pop-ups</button>' : '')
      + (perm === 'granted' && this._canPush()
        ? '<button class="nh-btn" aria-pressed="' + !!this._push + '" onclick="TeamAlerts.' + (this._push ? 'pushOff' : 'pushOn') + '()">When app is closed: ' + (this._push ? 'On' : 'Off') + '</button>' : '')
      + (hint ? '<div class="nh-hint">' + hint + '</div>' : '')
      + '</div>';
  },
};

['click', 'touchend', 'keydown'].forEach(function(ev) { document.addEventListener(ev, TeamAlerts.unlock, { passive: true }); });
// Live updates trigger soon(); this catches what they don't cover (team changes, a dropped connection)
setInterval(function() { TeamAlerts.fetch(); }, 45000);
document.addEventListener('visibilitychange', function() {
  if (document.visibilityState === 'visible') TeamAlerts.soon();
});
// sw.js got a push while the app is open: it asks whether this page already alerted about it
if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', function(e) {
  var m = e.data || {};
  if (m.type !== 'team-push') return;
  var mine = TeamAlerts.isFor() && DB._bizId === m.biz;
  var onScreen = !!mine && document.visibilityState === 'visible';   // then fetch() alerts, if it hasn't yet
  if (e.ports[0]) e.ports[0].postMessage({ seen: onScreen || (!!mine && Number(Utils.storage.get(TeamAlerts._key('last'))) >= m.id) });
  if (onScreen) TeamAlerts.fetch();
});
