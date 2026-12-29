/* === database.js === */
// SmartStock Pro V5 — Cloud-Sync Database Engine (Stage 2B)
// localStorage = offline cache | Supabase = source of truth
// Sync status: 'synced' | 'syncing' | 'offline' | 'error'

var DB = {
  KEY: 'ssp_v5',
  _data: null,
  _bizId: null,   // set by DB.init(bizId, token) after login
  _token: null,   // Supabase access token
  _syncStatus: 'synced',
  _fresh: false,  // nothing saved on this device yet: the first download is still running
  _realtimeSub: null,
  _pendingUploads: [], // offline queue

  // ── Supabase helpers ─────────────────────────────────────────────────────
  _url() { return 'https://ovbtqkpvhivqnnxojjwu.supabase.co'; },
  _anon() { return 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im92YnRxa3B2aGl2cW5ueG9qand1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODEyMTQ1NDEsImV4cCI6MjA5Njc5MDU0MX0.TZ_B5NBC3uIyqMYs442umeoi3o78CCwTZW6YgHS9efw'; },
  _hdr() {
    return {
      'Content-Type': 'application/json',
      'apikey': this._anon(),
      'Authorization': 'Bearer ' + (this._token || this._anon()),
      'Prefer': 'resolution=merge-duplicates,return=minimal',
    };
  },
  _rest(table) { return this._url() + '/rest/v1/' + table; },

  // ── Sync status indicator ────────────────────────────────────────────────
  _setStatus(s) {
    this._syncStatus = s;
    var el = document.getElementById('sync-status-indicator');
    if (!el) return;
    var map = { synced:'✅ Synced', syncing:'🔄 Updating…', offline:'📴 Offline', error:'⚠️ Sync Error' };
    var col = { synced:'#2ecc71', syncing:'#f39c12', offline:'#95a5a6', error:'#e74c3c' };
    el.textContent = map[s] || s;
    el.style.color = col[s] || '#fff';
  },

  // ── Initialise after login ───────────────────────────────────────────────
  init: function(bizId, token) {
    var self = this;
    this._bizId = bizId;
    this._token = token;
    // 🔒 DATA ISOLATION: every business gets its OWN local cache key.
    // Previously a single shared key ('ssp_v5') let a new account on the
    // same device see the previous business's data.
    this.KEY = 'ssp_v5_' + bizId;
    Utils.storage.del('ssp_v5'); // remove the old shared cache for good
    this._data = null;           // drop anything loaded before login
    this.load(); // always load local cache first so UI is instant
    this._fresh = !this._hadSaved;
    this._loadQueue();
    this._injectSyncIndicator();
    this._startRealtime();

    // Keep devices in step: re-sync when the app comes back to the foreground,
    // when the network returns, and every 2 minutes while open.
    if (!this._listenersAdded) {
      this._listenersAdded = true;
      document.addEventListener('visibilitychange', function() {
        if (document.visibilityState === 'visible') self._resyncSoon();
      });
      window.addEventListener('online', function() { self._resyncSoon(); });
      setInterval(function() {
        if (document.visibilityState === 'visible') self._resyncSoon();
      }, 120000);
    }
  },

  _injectSyncIndicator: function() {
    if (document.getElementById('sync-status-indicator')) return;
    var el = document.createElement('div');
    el.id = 'sync-status-indicator';
    el.style.cssText = 'position:fixed;bottom:60px;right:12px;z-index:9999;font-size:11px;font-weight:700;padding:4px 10px;border-radius:20px;background:rgba(0,0,0,0.55);backdrop-filter:blur(4px);pointer-events:none;transition:opacity .4s';
    el.textContent = '✅ Synced';
    el.style.color = '#2ecc71';
    document.body.appendChild(el);
  },

  // ── Cloud table ↔ local key map ──────────────────────────────────────────
  _tables: [
    ['biz_products','products'],
    ['biz_sales','sales'],
    ['biz_customers','customers'],
    ['biz_suppliers','suppliers'],
    ['biz_expenses','expenses'],
    ['biz_employees','employees'],
    ['biz_payroll','payroll'],
    ['biz_payments','payments'],
    ['biz_quotations','quotations'],
    ['biz_allocations','allocations'],
    ['biz_purchase_orders','purchaseOrders'],
    ['biz_grns','grns'],
    ['biz_supplier_bills','supplierBills'],
    ['biz_stock_movements','stockMovements'],
    ['biz_monthly_statements','monthlyStatements'],
    ['biz_cash_entries','cashEntries'],
    ['biz_shipments','shipments'],
    ['biz_closings','closings'],
    ['biz_shortages','shortages'],
  ],

  // ── Access token: refresh before it expires (Supabase tokens last ~1h) ───
  _ensureToken: function() {
    var self = this;
    if (typeof Auth === 'undefined' || !Auth._session) return Promise.resolve(self._token);
    var sess = Auth._session;
    if (sess.access_token && Date.now() < (sess.expires_at || 0) - 120000) {
      self._token = sess.access_token;
      return Promise.resolve(self._token);
    }
    if (typeof Auth.refreshSession !== 'function') return Promise.resolve(self._token);
    return Auth.refreshSession().then(function(newSess) {
      if (newSess && newSess.access_token) {
        var changed = self._token !== newSess.access_token;
        self._token = newSess.access_token;
        // Realtime socket was joined with the old token: reconnect with the new one
        if (changed && self._realtimeSub) { try { self._realtimeSub.close(); } catch(e) {} }
      }
      return self._token;
    }).catch(function() { return self._token; });
  },

  // ── Persistent upload queue (survives refresh / app close) ───────────────
  _queueKey: function() { return 'ssp_pending_' + (this._bizId || 'none'); },
  _loadQueue: function() {
    var q = Utils.storage.get(this._queueKey());
    // carry over anything queued in memory before login
    this._pendingUploads = (Array.isArray(q) ? q : []).concat(this._pendingUploads || []);
    this._saveQueue();
  },
  _saveQueue: function() {
    if (this._bizId) Utils.storage.set(this._queueKey(), this._pendingUploads);
  },
  _enqueue: function(item) {
    // Keep only the latest change per record
    this._pendingUploads = (this._pendingUploads || []).filter(function(x) {
      return !(x.cloudTable === item.cloudTable && x.id === item.id);
    });
    this._pendingUploads.push(item);
    this._saveQueue();
    this._scheduleFlush();
  },
  _isPending: function(cloudTable, id) {
    return (this._pendingUploads || []).some(function(x) {
      return x.cloudTable === cloudTable && (x.id === id || (x.op === 'delbulk' && x.ids.indexOf(id) >= 0));
    });
  },
  _scheduleFlush: function() {
    var self = this;
    clearTimeout(self._flushTimer);
    self._flushTimer = setTimeout(function() { self._flushPending(); }, 300);
  },

  // ── Push a single record to cloud (queued, upserted) ─────────────────────
  _push: function(cloudTable, id, data) {
    this._enqueue({ op: 'up', cloudTable: cloudTable, id: id, data: data });
  },

  // ── Soft-delete a record in cloud ────────────────────────────────────────
  _pushDelete: function(cloudTable, id) {
    this._enqueue({ op: 'del', cloudTable: cloudTable, id: id });
  },

  // ── Push settings to cloud ───────────────────────────────────────────────
  _pushSettings: function() {
    this._enqueue({ op: 'settings', cloudTable: 'biz_settings', id: '_settings' });
  },

  // ── Push categories to cloud ─────────────────────────────────────────────
  _pushCategories: function() {
    this._enqueue({ op: 'categories', cloudTable: 'biz_categories', id: '_categories' });
  },

  // Send one queued item; resolves true on success
  _sendItem: function(item) {
    var self = this, url, opts;
    var hdr = self._hdr();
    if (item.op === 'del') {
      url = self._rest(item.cloudTable) + '?id=eq.' + encodeURIComponent(item.id) + '&business_id=eq.' + encodeURIComponent(self._bizId);
      opts = { method: 'PATCH', headers: hdr, body: JSON.stringify({ deleted: true }) };
    } else if (item.op === 'delbulk') {
      // Soft-delete many records in one request: id=in.("a","b",...)
      var list = item.ids.map(function(x){ return '"' + String(x).replace(/"/g, '') + '"'; }).join(',');
      url = self._rest(item.cloudTable) + '?id=in.(' + encodeURIComponent(list) + ')&business_id=eq.' + encodeURIComponent(self._bizId);
      opts = { method: 'PATCH', headers: hdr, body: JSON.stringify({ deleted: true }) };
    } else if (item.op === 'settings') {
      url = self._rest('biz_settings');
      opts = { method: 'POST', headers: hdr, body: JSON.stringify({ business_id: self._bizId, data: self._data.settings, updated_at: new Date().toISOString() }) };
    } else if (item.op === 'categories') {
      url = self._rest('biz_categories');
      opts = { method: 'POST', headers: hdr, body: JSON.stringify({ business_id: self._bizId, categories: self._data.productCategories || [] }) };
    } else if (item.op === 'bulk') {
      url = self._rest(item.cloudTable);
      opts = { method: 'POST', headers: hdr, body: JSON.stringify(item.rows) };
    } else {
      url = self._rest(item.cloudTable);
      opts = { method: 'POST', headers: hdr, body: JSON.stringify({ id: item.id, business_id: self._bizId, data: item.data, deleted: false }) };
    }
    return fetch(url, opts).then(function(r) { return { ok: r.ok || r.status === 409, status: r.status }; });
  },

  // ── Flush queue: send everything, keep what fails for next time ──────────
  _flushPending: function() {
    var self = this;
    if (!self._bizId || !self._token) { if ((self._pendingUploads||[]).length) self._setStatus('offline'); return Promise.resolve(); }
    if (self._flushing) return self._flushing;
    if (!(self._pendingUploads || []).length) return Promise.resolve();
    self._setStatus('syncing');

    self._flushing = self._ensureToken().then(function() {
      var queue = self._pendingUploads.slice();
      var failed = false, retriedAuth = false;
      // Sequential, so order is kept and we can stop on network loss
      return queue.reduce(function(p, item) {
        return p.then(function() {
          if (failed) return;
          return self._sendItem(item).then(function(res) {
            if (res.status === 401 && !retriedAuth) {
              retriedAuth = true;
              if (Auth._session) Auth._session.expires_at = 0; // force refresh
              return self._ensureToken().then(function() { return self._sendItem(item); });
            }
            return res;
          }).then(function(res) {
            if (res && res.ok) {
              // remove exactly this item (a newer change for the same record may have been queued meanwhile)
              self._pendingUploads = self._pendingUploads.filter(function(x) { return x !== item; });
              self._saveQueue();
            } else {
              failed = true;
            }
          }).catch(function() { failed = true; });
        });
      }, Promise.resolve()).then(function() {
        self._setStatus(failed ? (navigator.onLine === false ? 'offline' : 'error') : 'synced');
      });
    }).then(function() { self._flushing = null; }, function() { self._flushing = null; });
    return self._flushing;
  },

  // GET with the current token; if the server rejects it (expired/revoked), refresh once and retry
  _authGet: function(url) {
    var self = this;
    return fetch(url, { headers: self._hdr() }).then(function(r) {
      if (r.status !== 401) return r;
      if (typeof Auth !== 'undefined' && Auth._session) Auth._session.expires_at = 0;
      return self._ensureToken().then(function() { return fetch(url, { headers: self._hdr() }); });
    });
  },

  // ── Fetch every row of a table, page by page (API returns max 1000 per call)
  _fetchAll: function(cloudTable, select) {
    var self = this, PAGE = 1000, all = [];
    function page(offset) {
      return self._authGet(self._rest(cloudTable) + '?business_id=eq.' + encodeURIComponent(self._bizId)
          + '&select=' + select + '&order=id.asc&limit=' + PAGE + '&offset=' + offset)
        .then(function(r) {
          if (!r.ok) throw new Error(cloudTable + ' HTTP ' + r.status);
          return r.json();
        })
        .then(function(rows) {
          if (!Array.isArray(rows)) throw new Error(cloudTable + ' bad response');
          all = all.concat(rows);
          return rows.length === PAGE ? page(offset + PAGE) : all;
        });
    }
    return page(0);
  },

  _resyncSoon: function() {
    var self = this;
    if (!self._bizId || !self._token) return;
    if (self._lastSync && Date.now() - self._lastSync < 20000) return; // not more than every 20s
    clearTimeout(self._resyncTimer);
    self._resyncTimer = setTimeout(function() { self.syncFromCloud(); }, 500);
  },

  // ── Pull ALL cloud data for this business ────────────────────────────────
  syncFromCloud: function() {
    var self = this;
    if (!self._bizId || !self._token) return Promise.resolve();
    if (self._syncing) return self._syncing;
    self._lastSync = Date.now();
    self._setStatus('syncing');
    var hadError = false;

    self._syncing = self._ensureToken()
    .then(function() { return self._flushPending(); }) // send local changes first so the cloud copy is current
    .then(function() {
      var fetches = self._tables.map(function(pair) {
        var cloudTable = pair[0], localKey = pair[1];
        return self._fetchAll(cloudTable, 'id,data,updated_at,deleted').then(function(rows) {
          var localArr = self.get(localKey) || [];
          var localMap = {}, cloudIds = {};
          localArr.forEach(function(item) { localMap[item.id] = item; });
          rows.forEach(function(row) {
            cloudIds[row.id] = true;
            if (self._isPending(cloudTable, row.id)) return; // local change not uploaded yet: keep it
            if (row.deleted) { delete localMap[row.id]; return; }
            var cloudItem = row.data || {};
            cloudItem.id = row.id;
            cloudItem._updatedAt = row.updated_at;
            localMap[row.id] = cloudItem;
          });
          // Self-heal: records that only exist on this device (an earlier upload failed) → upload them now
          var missing = Object.keys(localMap).filter(function(id) {
            return id && !cloudIds[id] && !self._isPending(cloudTable, id);
          });
          for (var i = 0; i < missing.length; i += 200) {
            var rowsOut = missing.slice(i, i + 200).map(function(id) {
              return { id: id, business_id: self._bizId, data: localMap[id], deleted: false };
            });
            self._pendingUploads.push({ op: 'bulk', cloudTable: cloudTable, id: '_bulk_' + Date.now() + '_' + i, rows: rowsOut });
          }
          // Keep newest first for the lists the app builds that way (sales/expenses)
          var merged = Object.values(localMap);
          if (localKey === 'sales' || localKey === 'expenses') merged.sort(function(a, b) {
            var da = String(a.date || a.createdAt || ''), db = String(b.date || b.createdAt || '');
            return da < db ? 1 : da > db ? -1 : 0;
          });
          self._data[localKey] = merged;
        }).catch(function() { hadError = true; });
      });

      fetches.push(
        self._authGet(self._rest('biz_settings') + '?business_id=eq.' + encodeURIComponent(self._bizId))
        .then(function(r){ if (!r.ok) throw new Error('settings'); return r.json(); })
        .then(function(rows) {
          if (Array.isArray(rows) && rows.length > 0 && !self._isPending('biz_settings', '_settings')) {
            var cloud = rows[0].data || {};
            self._data.settings = Object.assign({}, self._data.settings || {}, cloud);
            self._data.settings._updatedAt = rows[0].updated_at;
          }
        }).catch(function(){ hadError = true; }),

        self._authGet(self._rest('biz_categories') + '?business_id=eq.' + encodeURIComponent(self._bizId))
        .then(function(r){ if (!r.ok) throw new Error('categories'); return r.json(); })
        .then(function(rows) {
          if (Array.isArray(rows) && rows.length > 0 && !self._isPending('biz_categories', '_categories')) {
            self._data.productCategories = rows[0].categories;
          }
        }).catch(function(){ hadError = true; })
      );
      fetches.push(self._loadTeam());
      return Promise.all(fetches);
    })
    .then(function() {
      self.save();
      self._saveQueue();
      self._fresh = false;
      self._notifyRefresh(true);
      return self._flushPending(); // uploads any self-heal batches
    })
    .then(function() {
      if (hadError) self._setStatus(navigator.onLine === false ? 'offline' : 'error');
      else if (!(self._pendingUploads || []).length) self._setStatus('synced');
    })
    .catch(function() {
      self._setStatus('error');
      if (self._fresh) { self._fresh = false; self._notifyRefresh(true); }
    })
    .then(function() { self._syncing = null; });
    return self._syncing;
  },

  // ── Realtime subscriptions (Supabase Realtime via websocket) ─────────────
  _startRealtime: function() {
    var self = this;
    if (!self._bizId || !self._token) return;
    if (self._realtimeSub && self._realtimeSub.readyState <= 1) return; // already connecting/open
    try {
      var wsUrl = 'wss://ovbtqkpvhivqnnxojjwu.supabase.co/realtime/v1/websocket?apikey=' + self._anon() + '&vsn=1.0.0';
      var ws = new WebSocket(wsUrl);
      self._realtimeSub = ws;
      var hb = null, ref = 100;

      ws.onopen = function() {
        // Join the realtime channel for this business
        var tables = self._tables.map(function(p){ return p[0]; }).concat(['biz_categories','biz_settings']);
        tables.forEach(function(t, i) {
          ws.send(JSON.stringify({
            topic: 'realtime:public:' + t + ':business_id=eq.' + self._bizId,
            event: 'phx_join',
            payload: { config: { broadcast: { self: false }, presence: { key: '' }, postgres_changes: [{ event: '*', schema: 'public', table: t, filter: 'business_id=eq.' + self._bizId }] }, access_token: self._token },
            ref: String(i + 1)
          }));
        });
        // Heartbeat: the server drops sockets that stay silent for ~60s
        hb = setInterval(function() {
          try { ws.send(JSON.stringify({ topic: 'phoenix', event: 'heartbeat', payload: {}, ref: String(++ref) })); } catch(e) {}
        }, 25000);
        // Catch up on anything missed while disconnected
        self._resyncSoon();
      };

      ws.onmessage = function(e) {
        try {
          var msg = JSON.parse(e.data);
          if (msg.event !== 'postgres_changes') return;
          var payload = msg.payload && msg.payload.data;
          if (!payload) return;
          if (typeof TeamAlerts !== 'undefined') TeamAlerts.soon();
          self._pullTableByEvent(payload.table, payload.type, payload.record, payload.old_record);
        } catch(err) {}
      };

      ws.onerror = function() {};
      ws.onclose = function() {
        clearInterval(hb);
        if (self._realtimeSub === ws) self._realtimeSub = null;
        // Reconnect after 5s (with a fresh token if needed)
        setTimeout(function() { self._ensureToken().then(function(){ self._startRealtime(); }); }, 5000);
      };
    } catch(e) {}
  },

  _pullTableByEvent: function(cloudTable, eventType, record, oldRecord) {
    var self = this;
    var localKey = null;
    self._tables.forEach(function(p){ if (p[0] === cloudTable) localKey = p[1]; });

    if (cloudTable === 'biz_settings') {
      if (record && record.data && !self._isPending('biz_settings', '_settings')) {
        self._data.settings = Object.assign({}, self._data.settings, record.data);
        self.save();
        self._notifyRefresh();
      }
      return;
    }
    if (cloudTable === 'biz_categories') {
      if (record && record.categories && !self._isPending('biz_categories', '_categories')) {
        self._data.productCategories = record.categories;
        self.save();
        self._notifyRefresh();
      }
      return;
    }
    if (!localKey) return;
    var id = (record && record.id) || (oldRecord && oldRecord.id);
    if (id && self._isPending(cloudTable, id)) return; // our own newer change is on its way

    var arr = self._data[localKey] || [];
    if (eventType === 'DELETE' || (record && record.deleted)) {
      self._data[localKey] = arr.filter(function(x){ return x.id !== id; });
    } else if (record && record.data) {
      var item = record.data;
      item.id = record.id;
      item._updatedAt = record.updated_at;
      var idx = arr.findIndex(function(x){ return x.id === item.id; });
      if (idx > -1) arr[idx] = item;
      else arr.unshift(item);
      self._data[localKey] = arr;
    }
    self.save();
    self._notifyRefresh();
  },

  // Re-render the current page (and top bar) after cloud data changes
  _notifyRefresh: function(now) {
    var self = this;
    clearTimeout(self._refreshTimer);
    self._refreshTimer = setTimeout(function() {
      try {
        // Profile photo + logo live in the synced settings
        var s = self.getSettings();
        if (typeof Auth !== 'undefined' && Auth.currentUser && typeof Settings !== 'undefined') {
          var photos = s.userPhotos || {};
          if (Object.prototype.hasOwnProperty.call(photos, Auth.currentUser.id)) {
            Auth.currentUser.photo = photos[Auth.currentUser.id] || '';
          }
          Settings._applyUserPhoto(Auth.currentUser.photo || '', Auth.currentUser);
          Settings._applyBizLogo(s.bizLogo || '');
          var bn = document.getElementById('tb-biz-name'); if (bn && s.bizName) bn.textContent = s.bizName;
          if (typeof Sidebar !== 'undefined') Sidebar.syncBrand();
        }
        // Don't redraw under the user's fingers while they type in the page
        var a = document.activeElement;
        var typing = a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT') && !a.closest('.modal, #modal, [id*="modal"]');
        if (!typing && typeof Router !== 'undefined' && typeof Router.refresh === 'function') Router.refresh();
        if (typeof Notifs !== 'undefined') Notifs.check();
      } catch(e) {}
    }, now ? 0 : 400);
  },

  // ── Local cache (localStorage) ───────────────────────────────────────────
  _default: function() {
    return {
      settings: { bizName:'SmartStock Pro', currency:'$', tax:0, lowStock:5, theme:'dark' },
      users: [], products: [], sales: [], customers: [], suppliers: [],
      expenses: [], employees: [], payroll: [], notifications: [],
      payments: [], allocations: [], purchaseOrders: [], grns: [],
      supplierBills: [], quotations: [], employeeLoans: [], stockMovements: [], cashEntries: [], shipments: [], closings: [], shortages: [],
      monthlyStatements: [], businesses: [], branches: [], customRoles: [],
      auditLogs: [], activityLogs: [],
    };
  },

  load: function() {
    var raw = Utils.storage.get(this.KEY);
    this._hadSaved = !!raw;
    this._data = raw || this._default();
    var d = this._data;
    ['users','products','sales','customers','suppliers','expenses','employees','payroll',
     'notifications','payments','allocations','purchaseOrders','grns','supplierBills',
     'quotations','employeeLoans','businesses','branches','customRoles','auditLogs','activityLogs',
     'stockMovements','monthlyStatements','cashEntries','shipments','closings','shortages']
      .forEach(function(k){ if (!Array.isArray(d[k])) d[k] = []; });
    if (!d.settings) d.settings = this._default().settings;
    return this._data;
  },

  save: function() { if (this._data) Utils.storage.set(this.KEY, this._data); },
  get: function(key) { if (!this._data) this.load(); return this._data[key]; },
  set: function(key, val) { if (!this._data) this.load(); this._data[key] = val; this.save(); },

  // ── Settings ─────────────────────────────────────────────────────────────
  getSettings: function() { return this.get('settings') || {}; },
  saveSettings: function(s) {
    this._data.settings = Object.assign({}, this.getSettings(), s);
    this.save();
    this._pushSettings();
  },

  // ── Products ─────────────────────────────────────────────────────────────
  getProducts: function() { return this.get('products') || []; },
  getCategories: function() {
    var custom = this.get('productCategories');
    if (custom && custom.length) return custom;
    return ['Tiles','Cement','Tools','Paint','Plumbing','Electrical','Adhesives','Stone','Mosaic','Paving','Other'];
  },
  saveCategories: function(arr) {
    this.set('productCategories', arr);
    this._pushCategories();
  },
  addProduct: function(p) {
    p.id = Utils.uid('P'); p.createdAt = Utils.today();
    var arr = this.get('products'); arr.push(p); this.save();
    this._push('biz_products', p.id, p);
    return p;
  },
  updateProduct: function(id, data) {
    var arr = this.get('products'), i = arr.findIndex(function(x){ return x.id===id; });
    if (i > -1) {
      data = Object.assign({}, data);
      var why = data._priceNote; delete data._priceNote;
      var log = this._priceLogFor(arr[i], data, why);
      if (log) data.priceLog = log;
      arr[i] = Object.assign({}, arr[i], data, { updatedAt: Utils.today() }); this.save(); this._push('biz_products', id, arr[i]);
    }
  },
  // Price history: every change of selling price or cost price is kept on the
  // product as priceLog [{at, by, field:'price'|'cost', from, to, note}], newest last.
  // Returns the new log, or null when neither price changed.
  _priceLogFor: function(p, data, why) {
    var r = function(v){ return Math.round((parseFloat(v) || 0) * 10000) / 10000; };
    var add = [], at = new Date().toISOString();
    var by = StaffMode.actor();
    ['price', 'cost'].forEach(function(f){
      if (!Object.prototype.hasOwnProperty.call(data, f)) return;
      var from = r(p[f]), to = r(data[f]);
      if (from !== to) add.push({ at: at, by: by, field: f, from: from, to: to, note: why || '' });
    });
    if (!add.length) return null;
    return (Array.isArray(p.priceLog) ? p.priceLog : []).concat(add).slice(-100);
  },
  deleteProduct: function(id) {
    this._data.products = this.get('products').filter(function(x){ return x.id!==id; }); this.save();
    this._pushDelete('biz_products', id);
  },

  // ── Stock locations (Store, Warehouse 1, …) ───────────────────────────────
  // settings.locations = [{id, name}]; the first one is the main location (the Store).
  // A product's `qty` is always its TOTAL. `product.locQty` holds only the other locations;
  // the main location has whatever is left (qty − others). So screens that only change
  // `qty` (product form, quotations, offline sales) keep changing the main location.
  getLocations: function() {
    var l = this.getSettings().locations;
    return Array.isArray(l) && l.length ? l : [{ id: 'main', name: 'Store' }];
  },
  hasLocations: function() { return this.getLocations().length > 1; },
  mainLocationId: function() { return this.getLocations()[0].id; },
  locationName: function(id) {
    var l = this.getLocations().find(function(x){ return x.id === id; });
    return l ? l.name : (id ? id : this.getLocations()[0].name);
  },
  _isMain: function(locId) { return !locId || locId === this.mainLocationId(); },
  // Stock of one product at every location: { locId: qty }
  locQty: function(p) {
    var self = this, out = {}, others = 0, lq = (p && p.locQty) || {};
    var locs = this.getLocations();
    locs.forEach(function(l, i) {
      if (i === 0) return;
      var n = parseFloat(lq[l.id]) || 0; out[l.id] = n; others += n;
    });
    out[locs[0].id] = (parseFloat(p && p.qty) || 0) - others;
    return out;
  },
  stockAt: function(p, locId) {
    var m = this.locQty(p); return m[this._isMain(locId) ? this.mainLocationId() : locId] || 0;
  },
  // Add (delta > 0) or remove (delta < 0) stock at one location, never below 0 there.
  // `mv` = extra fields for the stock movement record (type, note, refId…); null = record none.
  // `extra` = other product fields to save at the same time (e.g. a new cost price).
  // Returns the quantity actually applied.
  changeStock: function(productId, locId, delta, mv, extra) {
    var p = this.getProducts().find(function(x){ return x.id === productId; });
    if (!p) return 0;
    var isMain = this._isMain(locId), loc = isMain ? this.mainLocationId() : locId;
    var total = parseFloat(p.qty) || 0;
    var lq = Object.assign({}, p.locQty || {});
    var before = this.stockAt(p, loc);
    var after = Math.max(0, before + (parseFloat(delta) || 0));
    var applied = after - before;
    if (!isMain) lq[loc] = after;
    var upd = Object.assign({}, extra || {}, { qty: total + applied });
    if (!isMain || p.locQty) upd.locQty = lq;
    this.updateProduct(productId, upd);
    if (mv !== null && applied !== 0) {
      this.addStockMovement(Object.assign({
        id: Utils.uid('MV'), productId: productId, productName: p.name, type: 'adjustment',
        qty: applied, qtyBefore: total, qtyAfter: total + applied,
        location: loc, locationName: this.locationName(loc), locBefore: before, locAfter: after,
        date: Utils.today(), createdBy: StaffMode.actor(),
        createdAt: new Date().toISOString(),
      }, mv || {}));
    }
    return applied;
  },
  // Move stock between two locations; the total doesn't change. Returns an error text or ''.
  transferStock: function(productId, fromId, toId, qty, note, refId) {
    var p = this.getProducts().find(function(x){ return x.id === productId; });
    var n = parseFloat(qty) || 0;
    if (!p) return 'Product not found';
    if (n <= 0) return 'Enter a quantity more than 0';
    var main = this.mainLocationId();
    fromId = fromId || main; toId = toId || main;
    if (fromId === toId) return 'Choose two different locations';
    var have = this.stockAt(p, fromId);
    if (have < n) return p.name + ': only ' + Utils.num(have) + ' in ' + this.locationName(fromId);
    var lq = Object.assign({}, p.locQty || {});
    var toBefore = this.stockAt(p, toId);
    if (fromId !== main) lq[fromId] = have - n;
    if (toId !== main) lq[toId] = toBefore + n;
    this.updateProduct(productId, { locQty: lq });
    var total = parseFloat(p.qty) || 0, ref = refId || Utils.uid('TR');
    var by = StaffMode.actor();
    var now = new Date().toISOString(), today = Utils.today();
    var label = this.locationName(fromId) + ' → ' + this.locationName(toId);
    this.addStockMovement({ id: ref + '-OUT-' + productId, productId: productId, productName: p.name, type: 'transfer',
      qty: -n, qtyBefore: total, qtyAfter: total, location: fromId, locationName: this.locationName(fromId),
      locBefore: have, locAfter: have - n, refType: 'transfer', refId: ref, note: label + (note ? ' · ' + note : ''),
      date: today, createdBy: by, createdAt: now });
    this.addStockMovement({ id: ref + '-IN-' + productId, productId: productId, productName: p.name, type: 'transfer',
      qty: n, qtyBefore: total, qtyAfter: total, location: toId, locationName: this.locationName(toId),
      locBefore: toBefore, locAfter: toBefore + n, refType: 'transfer', refId: ref, note: label + (note ? ' · ' + note : ''),
      date: today, createdBy: by, createdAt: now });
    return '';
  },

  // ── Sales ─────────────────────────────────────────────────────────────────
  getSales: function() { return this.get('sales') || []; },
  // Call a database function (e.g. record_sale). Rejects with err.network=true when offline,
  // or err.server=true + the server's message when the server refused it.
  rpc: function(fn, body) {
    var self = this;
    var call = function() {
      var h = Object.assign({}, self._hdr()); delete h.Prefer;
      return fetch(self._url() + '/rest/v1/rpc/' + fn, { method: 'POST', headers: h, body: JSON.stringify(body) });
    };
    return self._ensureToken().then(call).then(function(r) {
      if (r.status !== 401) return r;
      if (typeof Auth !== 'undefined' && Auth._session) Auth._session.expires_at = 0;
      return self._ensureToken().then(call);
    }).then(function(r) {
      return r.json().catch(function() { return {}; }).then(function(d) {
        if (r.ok) return d;
        var e = new Error((d && (d.message || d.msg)) || ('Server error ' + r.status));
        e.status = r.status; e.server = r.status < 500; e.network = r.status >= 500;
        throw e;
      });
    }, function() { var e = new Error('offline'); e.network = true; throw e; });
  },

  // Put what the server saved (record_sale) into this device's copy — nothing to upload again
  applyServerSale: function(res) {
    if (!res || !res.sale) return;
    var self = this, s = res.sale;
    var sales = this.get('sales'), i = sales.findIndex(function(x){ return x.id === s.id; });
    if (i > -1) sales[i] = s; else sales.unshift(s);
    var pays = this.get('payments');
    (res.payments && res.payments.length ? res.payments : res.payment ? [res.payment] : []).forEach(function(p) {
      if (!pays.some(function(x){ return x.id === p.id; })) pays.unshift(p);
    });
    (res.products || []).forEach(function(p) {
      var prods = self.get('products'), j = prods.findIndex(function(x){ return x.id === p.id; });
      var rec = Object.assign({}, p.data, { id: p.id });
      if (j > -1) prods[j] = rec; else prods.push(rec);
    });
    var mvs = this.get('stockMovements') || [];
    (res.movements || []).forEach(function(m) { if (!mvs.some(function(x){ return x.id === m.id; })) mvs.unshift(m); });
    this._data.stockMovements = mvs;
    this.save();
  },

  addSale: function(s) {
    s.id = s.id || Utils.uid('INV'); s.createdAt = Utils.today();
    var arr = this.get('sales'); arr.unshift(s); this.save();
    this._push('biz_sales', s.id, s);
    return s;
  },
  updateSale: function(id, data) {
    var arr = this.get('sales'), i = arr.findIndex(function(x){ return x.id===id; });
    if (i > -1) { arr[i] = Object.assign({}, arr[i], data); this.save(); this._push('biz_sales', id, arr[i]); }
  },
  deleteSale: function(id) {
    this._data.sales = this.get('sales').filter(function(x){ return x.id!==id; }); this.save();
    this._pushDelete('biz_sales', id);
  },
  // Delete many invoices at once (same effect as deleteSale for each), synced in batches of 100
  deleteSales: function(ids) {
    var gone = {}; ids.forEach(function(id){ gone[id] = true; });
    this._data.sales = this.get('sales').filter(function(x){ return !gone[x.id]; }); this.save();
    // drop any queued upload for these invoices, then queue the batched soft-deletes
    this._pendingUploads = (this._pendingUploads || []).filter(function(x){ return !(x.cloudTable === 'biz_sales' && gone[x.id]); });
    for (var i = 0; i < ids.length; i += 100) {
      this._pendingUploads.push({ op: 'delbulk', cloudTable: 'biz_sales', id: '_delbulk_' + Date.now() + '_' + i, ids: ids.slice(i, i + 100) });
    }
    this._saveQueue();
    this._scheduleFlush();
  },

  // ── Customers ─────────────────────────────────────────────────────────────
  getCustomers: function() { return this.get('customers') || []; },
  addCustomer: function(c) {
    c.id = Utils.uid('C'); c.createdAt = Utils.today(); c.totalSpent=0; c.purchases=0;
    var arr = this.get('customers'); arr.push(c); this.save();
    this._push('biz_customers', c.id, c);
    return c;
  },
  updateCustomer: function(id, data) {
    var arr = this.get('customers'), i = arr.findIndex(function(x){ return x.id===id; });
    if (i > -1) { arr[i] = Object.assign({}, arr[i], data); this.save(); this._push('biz_customers', id, arr[i]); }
  },
  deleteCustomer: function(id) {
    this._data.customers = this.get('customers').filter(function(x){ return x.id!==id; }); this.save();
    this._pushDelete('biz_customers', id);
  },
  findOrCreateCustomer: function(name, phone) {
    if (!name || name.toLowerCase() === 'walk-in customer') return null;
    var existing = this.getCustomers().find(function(c){ return c.name.toLowerCase().trim() === name.toLowerCase().trim(); });
    if (existing) return existing;
    return this.addCustomer({ name: name.trim(), phone: phone||'', email:'', status:'Active', credit:0 });
  },

  // ── Suppliers ─────────────────────────────────────────────────────────────
  getSuppliers: function() { return this.get('suppliers') || []; },
  addSupplier: function(s) {
    s.id = Utils.uid('S'); s.createdAt = Utils.today();
    var arr = this.get('suppliers'); arr.push(s); this.save();
    this._push('biz_suppliers', s.id, s);
    return s;
  },
  updateSupplier: function(id, data) {
    var arr = this.get('suppliers'), i = arr.findIndex(function(x){ return x.id===id; });
    if (i > -1) { arr[i] = Object.assign({}, arr[i], data); this.save(); this._push('biz_suppliers', id, arr[i]); }
  },
  deleteSupplier: function(id) {
    this._data.suppliers = this.get('suppliers').filter(function(x){ return x.id!==id; }); this.save();
    this._pushDelete('biz_suppliers', id);
  },

  // ── Expenses ──────────────────────────────────────────────────────────────
  getExpenses: function() { return this.get('expenses') || []; },
  addExpense: function(e) {
    e.id = Utils.uid('EXP'); e.createdAt = Utils.today();
    var arr = this.get('expenses'); arr.unshift(e); this.save();
    this._push('biz_expenses', e.id, e);
    return e;
  },
  updateExpense: function(id, data) {
    var arr = this.get('expenses'), i = arr.findIndex(function(x){ return x.id===id; });
    if (i < 0) return false;
    arr[i] = Object.assign({}, arr[i], data); this.save(); this._push('biz_expenses', id, arr[i]);
    return true;
  },
  deleteExpense: function(id) {
    this._data.expenses = this.get('expenses').filter(function(x){ return x.id!==id; }); this.save();
    this._pushDelete('biz_expenses', id);
  },

  // ── Employees ─────────────────────────────────────────────────────────────
  getEmployees: function() { return this.get('employees') || []; },
  // Team members with their own sign-in ({ id, name, role, permissions }), kept on this device for offline use.
  // The server gives admins the whole team, and other people only their own row.
  _team: null,
  _teamKey: function() { return 'ssp_team_' + this._bizId; },
  team: function() {
    if (!this._bizId) return [];
    if (!this._team || this._team.biz !== this._bizId) this._team = { biz: this._bizId, list: Utils.storage.get(this._teamKey()) || [] };
    return this._team.list;
  },
  // A failure keeps the last list; it never marks the sync as failed
  _loadTeam: function() {
    var self = this, biz = this._bizId;
    return this._authGet(this._rest('platform_users') + '?select=id,name,role,permissions&status=eq.active&order=name&business_id=eq.' + encodeURIComponent(biz))
      .then(function(r) { if (!r.ok) throw new Error('team'); return r.json(); })
      .then(function(rows) {
        if (!Array.isArray(rows) || biz !== self._bizId) return;
        self._team = { biz: biz, list: rows };
        Utils.storage.set(self._teamKey(), rows);
      }).catch(function() {});
  },
  // The team member behind a staffList id, or null when that person has no sign-in of their own.
  // An employee record belongs to the sign-in with the same name (staffList shows them once).
  teamMember: function(staffId) {
    var id = String(staffId || ''), list = this.team(), name = '';
    if (id.indexOf('user:') === 0) list = list.filter(function(u){ return 'user:' + u.id === id; });
    else {
      var e = this.getEmployees().find(function(x){ return String(x.id) === id; });
      name = String((e && e.name) || '').trim().toLowerCase();
      if (!name) return null;
      list = list.filter(function(u){ return String(u.name || '').trim().toLowerCase() === name; });
    }
    return list.length === 1 && list[0].role ? list[0] : null;
  },
  // People who can be chosen as "Sold by" on a sale: active employees and team members, plus the signed-in user
  staffList: function() {
    var out = [], seen = {};
    this.getEmployees().forEach(function(e){
      var name = String(e.name || '').trim();
      if (!name || (e.status && e.status !== 'active') || seen[name.toLowerCase()]) return;
      seen[name.toLowerCase()] = true; out.push({ id: e.id, name: name });
    });
    var myId = (typeof Auth !== 'undefined' && Auth.currentUser && Auth.currentUser.id) || '';
    this.team().forEach(function(u){
      var name = String(u.name || '').trim();
      if (!name || u.id === myId || seen[name.toLowerCase()]) return;
      seen[name.toLowerCase()] = true; out.push({ id: 'user:' + u.id, name: name });
    });
    out.sort(function(a, b){ return a.name.localeCompare(b.name); });
    var me = (typeof Auth !== 'undefined' && Auth.currentUser && Auth.currentUser.name) || '';
    if (me && !seen[me.toLowerCase()]) out.push({ id: 'user:' + (Auth.currentUser.id || ''), name: me });
    return out;
  },
  // The staff list without the names the owner turned off for "Sold by" (settings.soldByOff = ids).
  // New people are on until turned off. staffList stays complete, so past sales keep their seller.
  sellerList: function() {
    var off = this.getSettings().soldByOff || [];
    return this.staffList().filter(function(x){ return off.indexOf(x.id) < 0; });
  },
  setSeller: function(id, on) {
    var off = (this.getSettings().soldByOff || []).filter(function(x){ return x !== id; });
    if (!on) off.push(id);
    this.saveSettings({ soldByOff: off });
  },
  // Who sold this sale: the chosen "Sold by", else the person who entered it if they are on the staff list
  soldBy: function(s) {
    if (!s) return '';
    if (s.soldBy) return s.soldBy;
    var c = String(s.createdByName || '').trim().toLowerCase();
    var m = c && this.staffList().find(function(x){ return x.name.toLowerCase() === c; });
    return m ? m.name : '';
  },
  // Set "Sold by" on a sale (name '' clears it)
  setSoldBy: function(id, name) {
    var st = this.staffList().find(function(x){ return x.name === name; });
    this.updateSale(id, { soldBy: name || '', soldById: st ? st.id : null });
  },
  // The staff member matching the signed-in user (default "Sold by" on a new sale)
  staffMe: function() {
    var on = StaffMode.current();   // device handed to an employee: that employee
    if (on) return { id: on.id, name: on.name };
    var me = String((typeof Auth !== 'undefined' && Auth.currentUser && Auth.currentUser.name) || '').trim().toLowerCase();
    return this.staffList().find(function(x){ return x.name.toLowerCase() === me; }) || null;
  },
  addEmployee: function(e) {
    e.id = Utils.uid('E'); e.createdAt = Utils.today();
    var arr = this.get('employees'); arr.push(e); this.save();
    this._push('biz_employees', e.id, e);
    return e;
  },
  updateEmployee: function(id, data) {
    var arr = this.get('employees'), i = arr.findIndex(function(x){ return x.id===id; });
    if (i > -1) { arr[i] = Object.assign({}, arr[i], data); this.save(); this._push('biz_employees', id, arr[i]); }
  },
  deleteEmployee: function(id) {
    this._data.employees = this.get('employees').filter(function(x){ return x.id!==id; }); this.save();
    this._pushDelete('biz_employees', id);
  },

  // ── Payroll ───────────────────────────────────────────────────────────────
  getPayroll: function() { return this.get('payroll') || []; },
  addPayroll: function(p) {
    p.id = Utils.uid('PAY'); p.paidAt = Utils.today();
    var arr = this.get('payroll'); arr.unshift(p); this.save();
    this._push('biz_payroll', p.id, p);
    return p;
  },

  // ── Monthly Statements ────────────────────────────────────────────────────
  getMonthlyStatements: function() { return this.get('monthlyStatements') || []; },
  saveMonthlyStatement: function(stmt) {
    var arr = this.get('monthlyStatements') || [];
    var idx = arr.findIndex(function(s){ return s.id===stmt.id; });
    if (idx >= 0) arr[idx] = stmt; else arr.unshift(stmt);
    this.set('monthlyStatements', arr);
    this._push('biz_monthly_statements', stmt.id, stmt);
    return stmt;
  },

  // ── Stock Movements ───────────────────────────────────────────────────────
  getStockMovements: function() { return this.get('stockMovements') || []; },
  addStockMovement: function(mv) {
    mv.id = mv.id || Utils.uid('SM');
    var arr = this.get('stockMovements') || []; arr.unshift(mv); this.set('stockMovements', arr);
    this._push('biz_stock_movements', mv.id, mv);
  },

  // ── Cash accounts (Cash drawer, Mobile Money, Bank …) ─────────────────────
  // Balances are worked out from what is already recorded, from the start date on:
  //   money in  = sale payments (payments + what a sale says was paid that has no payment record)
  //   money out = expenses, payroll, supplier-bill payments
  //   plus cashEntries: opening balances, transfers, owner money in/out, count adjustments.
  // A record says which account with `account`; older records are matched by payment method.
  getCashAccounts: function() {
    var a = this.getSettings().cashAccounts;
    return Array.isArray(a) && a.length ? a : [
      { id: 'cash', name: 'Cash drawer', type: 'cash' },
      { id: 'momo', name: 'Mobile Money', type: 'momo' },
      { id: 'bank', name: 'Bank', type: 'bank' },
    ];
  },
  cashStart: function() { return this.getSettings().cashStart || ''; },
  cashReady: function() { return !!this.cashStart(); },
  cashAccountName: function(id) {
    var a = this.getCashAccounts().find(function(x){ return x.id === id; });
    return a ? a.name : (id || '—');
  },
  // Which account a payment method goes to (null = no money moved, e.g. Credit)
  accountForMethod: function(method) {
    var m = String(method || 'Cash').toLowerCase(), type;
    if (m.indexOf('credit') > -1) return null;
    if (/mobile|momo|orange|lonestar|mtn/.test(m)) type = 'momo';
    else if (/bank|cheque|check|card|transfer/.test(m)) type = 'bank';
    else type = 'cash';
    var accs = this.getCashAccounts();
    var a = accs.find(function(x){ return x.type === type; }) || accs[0];
    return a ? a.id : null;
  },
  _acc: function(rec, method) {
    if (rec && rec.account && this.getCashAccounts().some(function(a){ return a.id === rec.account; })) return rec.account;
    return this.accountForMethod(method);
  },

  // ── Payment methods the business added itself (Sales → Payment methods) ───
  // settings.payMethods: [{id, name, account, ref, off, aka}]  account = cash account the money goes to,
  //   ref = ask for a transaction number, off = no longer offered, aka = earlier names.
  // settings.payMethodsOff: built-in methods no longer offered.
  // Sales and payments keep the method's name as text; an earlier name still finds its method.
  payMethods: function() { var a = this.getSettings().payMethods; return Array.isArray(a) ? a : []; },
  payMethod: function(name) {
    var n = String(name || '').trim().toLowerCase(); if (!n) return null;
    var is = function(x) { return String(x).toLowerCase() === n; };
    return this.payMethods().find(function(m) { return is(m.name) || (m.aka || []).some(is); }) || null;
  },
  // The name to show for a method saved on a sale or payment
  methodName: function(name) { var m = this.payMethod(name); return m ? m.name : (name || 'Cash'); },
  // A sale paid with more than one method keeps payParts: [{method, amount}], what was paid with each when it was made.
  // Its `payment` is the first of them.
  // How a sale's total was paid: [{method, amount}]. In a split sale, what was not paid counts as Credit.
  salePays: function(s) {
    var self = this, total = parseFloat(s.total) || 0;
    if (!Array.isArray(s.payParts) || s.payParts.length < 2) return [{ method: this.methodName(s.payment), amount: total }];
    var out = s.payParts.map(function(x) { return { method: self.methodName(x.method), amount: parseFloat(x.amount) || 0 }; });
    var rest = Math.round((total - out.reduce(function(a, x) { return a + x.amount; }, 0)) * 100) / 100;
    if (rest > 0.005) out.push({ method: 'Credit', amount: rest });
    return out;
  },
  // "Cash + Mobile Money", or with cur "Cash $60.00 + Mobile Money $40.00"
  salePayment: function(s, cur) {
    var self = this;
    if (!Array.isArray(s.payParts) || s.payParts.length < 2) return this.methodName(s.payment);
    return s.payParts.map(function(x) { return self.methodName(x.method) + (cur ? ' ' + Utils.cur(x.amount, cur) : ''); })
      .filter(function(x, i, a) { return cur || a.indexOf(x) === i; }).join(' + ');
  },
  // Like _acc, for money received from customers. Only sales use the added methods: supplier and
  // salary payments have their own fixed list, and must not move when a method is added.
  _saleAcc: function(rec, method) {
    var m = this.payMethod(method), has = function(id) { return id && DB.getCashAccounts().some(function(a) { return a.id === id; }); };
    if (rec && has(rec.account)) return rec.account;
    return m && has(m.account) ? m.account : this.accountForMethod(m ? 'Bank' : method);
  },
  getCashEntries: function() { return this.get('cashEntries') || []; },
  addCashEntry: function(e) {
    e.id = e.id || Utils.uid('CE');
    e.createdAt = new Date().toISOString();
    e.by = e.by || StaffMode.actor();
    var arr = this.getCashEntries(); arr.unshift(e); this.set('cashEntries', arr);
    this._push('biz_cash_entries', e.id, e);
    return e;
  },
  deleteCashEntry: function(id) {
    this._data.cashEntries = this.getCashEntries().filter(function(x){ return x.id !== id; }); this.save();
    this._pushDelete('biz_cash_entries', id);
  },
  // Every money movement since the start date: [{date, account, amount (+in / −out), kind, label, ref, closingId}]
  // `from` (optional) replaces the start date, e.g. the daily closing reads one day even before tracking started.
  cashLedger: function(from) {
    var self = this, start = from || this.cashStart(), out = [];
    if (!start) return out;
    function add(date, account, amount, kind, label, ref, at, closingId) {
      date = String(date || '').slice(0, 10);
      amount = Math.round((parseFloat(amount) || 0) * 100) / 100;
      if (!account || !amount || date < start) return;
      out.push({ date: date, account: account, amount: amount, kind: kind, label: label, ref: ref || '', at: at || '', closingId: closingId || '' });
    }
    // Sales and the payments on them
    var paysBySale = {};
    this.getPayments().forEach(function(p){ if (p.saleId) (paysBySale[p.saleId] = paysBySale[p.saleId] || []).push(p); });
    var saleIds = {};
    this.getSales().forEach(function(s){
      saleIds[s.id] = s;
      var pays = paysBySale[s.id] || [];
      var recorded = pays.reduce(function(a, p){ return a + (parseFloat(p.amount) || 0); }, 0);
      var gap = (parseFloat(s.amountPaid) || 0) - recorded;   // paid at the sale with no payment record
      if (gap > 0.005) add(s.date, self._saleAcc(s, s.payment), gap, 'sale', 'Sale ' + (s.invoiceNo || s.id) + ' · ' + (s.customer || ''), s.id, s.createdAt);
    });
    this.getPayments().forEach(function(p){
      if (p.saleId && !saleIds[p.saleId]) return;            // its invoice was deleted
      var s = saleIds[p.saleId] || {}, inv = (s.invoiceNo || p.saleId || '') + (s.customer ? ' · ' + s.customer : '');
      // The payment made with the sale belongs to the invoice's date, even when the invoice was typed in later
      var first = p.note === 'Initial payment';
      add((first && s.date) || p.paidAt || p.date || '', self._saleAcc(p, p.method), p.amount, first ? 'sale' : 'collection',
        (first ? 'Sale ' : 'Payment received · ') + inv, p.id, p.paidAt);
    });
    // Money out
    this.getExpenses().forEach(function(e){
      if (e.noCash) return;                                   // book entry only, no money moved
      add(e.date, self._acc(e, e.method || 'Cash'), -(parseFloat(e.amount) || 0), 'expense', 'Expense · ' + (e.description || e.category || ''), e.id, e.createdAt);
    });
    var emps = {}; (this.get('employees') || []).forEach(function(e){ emps[e.id] = e.name; });
    this.getPayroll().forEach(function(p){
      p = Object.assign({ employeeName: emps[p.employeeId] }, p);
      add(p.date || p.paidAt, self._acc(p, p.method), -(parseFloat(p.netPay || p.amount) || 0), 'salary', 'Salary · ' + (p.employeeName || p.name || ''), p.id, p.paidAt);
    });
    this.supplierPayments(start).forEach(function(p){
      add(p.date, self._acc(p, p.method), -(parseFloat(p.amount) || 0), 'supplier', 'Supplier · ' + (p.supplier || '') + ' · ' + p.billId, p.billId, p.at);
    });
    // Entries made on the Cash Accounts page
    this.getCashEntries().forEach(function(e){
      var note = e.note ? ' · ' + e.note : '';
      if (e.type === 'opening')       add(e.date, e.account, e.amount, 'opening', 'Opening balance' + note, e.id, e.createdAt);
      else if (e.type === 'transfer') {
        add(e.date, e.from, -(parseFloat(e.amount) || 0), 'transfer', 'To ' + self.cashAccountName(e.to) + note, e.id, e.createdAt);
        add(e.date, e.to, e.amount, 'transfer', 'From ' + self.cashAccountName(e.from) + note, e.id, e.createdAt);
      }
      else if (e.type === 'owner_in')  add(e.date, e.account, e.amount, 'owner', 'Owner put money in' + note, e.id, e.createdAt);
      else if (e.type === 'owner_out') add(e.date, e.account, -(parseFloat(e.amount) || 0), 'owner', 'Owner took money out' + note, e.id, e.createdAt);
      else if (e.type === 'paid_out') add(e.date, e.account, -(parseFloat(e.amount) || 0), 'paid_out', (e.label || 'Paid out') + note, e.id, e.createdAt, e.closingId);
      else if (e.type === 'adjustment') add(e.date, e.account, e.amount, 'adjustment', 'Count adjustment' + note, e.id, e.createdAt, e.closingId);
    });
    out.sort(function(a, b){
      if (a.date !== b.date) return a.date < b.date ? -1 : 1;
      return a.at < b.at ? -1 : a.at > b.at ? 1 : 0;            // same day: in the order they were recorded
    });
    return out;
  },
  // Balance of every account at the end of `asOf` (default: today)
  cashBalances: function(asOf) {
    var bal = {}; this.getCashAccounts().forEach(function(a){ bal[a.id] = 0; });
    var to = asOf || '9999-12-31';
    this.cashLedger().forEach(function(l){
      if (l.date > to) return;
      bal[l.account] = Math.round(((bal[l.account] || 0) + l.amount) * 100) / 100;
    });
    return bal;
  },
  // The cash-type account the daily closing counts
  drawerAccount: function() {
    var a = this.getCashAccounts().find(function(x){ return x.type === 'cash'; });
    return a ? a.id : null;
  },

  // ── Shortage list: customers waiting for goods that were out of stock ──
  getShortages: function() { return this.get('shortages') || []; },
  addShortage: function(s) {
    s.id = s.id || Utils.uid('SH');
    var arr = this.get('shortages') || []; arr.unshift(s); this.set('shortages', arr);
    this._push('biz_shortages', s.id, s);
    return s;
  },
  updateShortage: function(id, upd) {
    var arr = this.get('shortages') || [], i = arr.findIndex(function(x){ return x.id === id; });
    if (i < 0) return null;
    arr[i] = Object.assign({}, arr[i], upd); this.set('shortages', arr);
    this._push('biz_shortages', id, arr[i]);
    return arr[i];
  },

  // ── Daily closings (modules/closing/closing.js) ──────────────────────────
  // One saved record per date, id 'CL-YYYY-MM-DD'. status: 'closed' → 'approved'; 'open' = reopened by a manager.
  // Once closed, only someone with "Approve Transactions & Reopen Closed Days" can change it (also enforced on the server).
  getClosings: function() { return (this.get('closings') || []).slice().sort(function(a, b){ return a.date < b.date ? 1 : a.date > b.date ? -1 : 0; }); },
  getClosing: function(date) { return (this.get('closings') || []).find(function(c){ return c.date === date; }) || null; },
  saveClosing: function(c) {
    c.id = 'CL-' + c.date;
    c.updatedAt = new Date().toISOString();
    var arr = (this.get('closings') || []).filter(function(x){ return x.id !== c.id; });
    arr.unshift(c); this.set('closings', arr);
    this._push('biz_closings', c.id, c);
    return c;
  },
  // A day saved in Daily Closing (closed or approved) is locked until a manager reopens it.
  // The database enforces the same lock (supabase/migrations/20261220110000_day_lock.sql).
  dayLocked: function(date) {
    var c = date ? this.getClosing(String(date).slice(0, 10)) : null;
    return !!(c && !c.deleted && (c.status === 'closed' || c.status === 'approved'));
  },
  // Use as: if (!DB.needOpenDay(date)) return;  — tells the user when the day is locked
  needOpenDay: function(date) {
    if (!this.dayLocked(date)) return true;
    try { Toast.show(Utils.date(String(date).slice(0, 10)) + ' is closed in Daily Closing. Ask a manager to reopen that day first.', 'err'); } catch(e) {}
    return false;
  },
  // Last closed or approved day before `date`
  closingBefore: function(date) {
    return this.getClosings().find(function(c){ return c.date < date && (c.status === 'closed' || c.status === 'approved'); }) || null;
  },
  // Cash entries the closing of `date` created (handed to manager, count difference)
  closingEntries: function(closingId) {
    return this.getCashEntries().filter(function(e){ return e.closingId === closingId; });
  },

  // ── Shipments (containers / imports) and landed costs ─────────────────────
  // A shipment groups received deliveries (grnIds) with the costs of bringing them in
  // (costs: [{id, kind, payee, payeeId, amount, currency, rate, amountUsd, billId, paidFrom}]).
  // Applying it spreads the costs over the items (by value or by quantity) and raises each
  // product's cost price. Units already sold before applying cannot carry their share, so that
  // share is booked as an expense (noCash: the money already left through the bill / payment).
  getShipments: function() { return this.get('shipments') || []; },
  getShipment: function(id) { return this.getShipments().find(function(s){ return s.id === id; }); },
  saveShipment: function(sh) {
    var arr = this.getShipments(), i = arr.findIndex(function(x){ return x.id === sh.id; });
    if (!sh.id) { sh.id = Utils.uid('SHP'); sh.createdAt = new Date().toISOString(); }
    sh.updatedAt = new Date().toISOString();
    if (i > -1) arr[i] = sh; else arr.unshift(sh);
    this.set('shipments', arr);
    this._push('biz_shipments', sh.id, sh);
    return sh;
  },
  deleteShipment: function(id) {
    var self = this, sh = this.getShipment(id);
    if (!sh || sh.status === 'applied') return false;
    (sh.grnIds || []).forEach(function(g){ self.updateGRN(g, { shipmentId: null }); });
    this._data.shipments = this.getShipments().filter(function(x){ return x.id !== id; }); this.save();
    this._pushDelete('biz_shipments', id);
    return true;
  },
  lrdRate: function() { return parseFloat(this.getSettings().lrdRate) || 198; },
  // Cost lines in USD
  shipmentCostTotal: function(sh) {
    return Math.round((sh.costs || []).reduce(function(a, c){ return a + (parseFloat(c.amountUsd) || 0); }, 0) * 100) / 100;
  },
  // Deliveries a shipment can take: not in another shipment
  freeGRNs: function(shipmentId) {
    return this.getGRNs().filter(function(g){ return !g.shipmentId || g.shipmentId === shipmentId; });
  },
  // How the costs are spread: one line per product
  shipmentAllocation: function(sh) {
    var by = {}, order = [], grns = this.getGRNs();
    (sh.grnIds || []).forEach(function(gid){
      var g = grns.find(function(x){ return x.id === gid; }); if (!g) return;
      (g.items || []).forEach(function(it){
        if (it.condition === 'Damaged') return;
        var q = parseFloat(it.receivedQty) || 0; if (!q) return;
        if (!by[it.id]) { by[it.id] = { productId: it.id, name: it.name, qty: 0, value: 0 }; order.push(it.id); }
        by[it.id].qty += q; by[it.id].value += q * (parseFloat(it.costPrice) || 0);
      });
    });
    var lines = order.map(function(k){ return by[k]; });
    var total = this.shipmentCostTotal(sh), useQty = sh.method === 'qty';
    var base = lines.reduce(function(a, l){ return a + (useQty ? l.qty : l.value); }, 0);
    if (!base && !useQty) { useQty = true; base = lines.reduce(function(a, l){ return a + l.qty; }, 0); }
    var given = 0;
    lines.forEach(function(l, i){
      var share = base ? (useQty ? l.qty : l.value) / base : 0;
      l.share = share;
      l.extra = i === lines.length - 1 ? Math.round((total - given) * 100) / 100 : Math.round(total * share * 100) / 100;
      given += l.extra;
      l.perUnit = l.qty ? l.extra / l.qty : 0;
      l.unitCost = l.qty ? l.value / l.qty : 0;
      l.landedUnit = l.unitCost + l.perUnit;
    });
    return lines;
  },
  // Raise cost prices. Returns the applied lines.
  applyShipment: function(id) {
    var self = this, sh = this.getShipment(id);
    if (!sh || sh.status === 'applied') return null;
    var lines = this.shipmentAllocation(sh), soldShare = 0;
    lines.forEach(function(l){
      var p = self.getProducts().find(function(x){ return x.id === l.productId; });
      if (!p) { l.soldQty = l.qty; soldShare += l.extra; l.applied = 0; return; }
      var onHand = Math.max(0, parseFloat(p.qty) || 0), inStock = Math.min(onHand, l.qty);
      var toStock = Math.round(l.perUnit * inStock * 100) / 100;
      l.soldQty = l.qty - inStock; l.applied = toStock; l.oldCost = parseFloat(p.cost) || 0;
      soldShare += l.extra - toStock;
      if (onHand > 0 && toStock) {
        l.newCost = parseFloat(((onHand * l.oldCost + toStock) / onHand).toFixed(4));
        self.updateProduct(p.id, { cost: l.newCost, _priceNote: 'Landed cost · ' + (sh.ref || sh.id) });
      } else l.newCost = l.oldCost;
    });
    soldShare = Math.round(soldShare * 100) / 100;
    var exp = null;
    if (soldShare > 0.004) {
      exp = this.addExpense({ category: 'Stock Purchase', description: 'Landed cost on goods already sold · ' + (sh.ref || sh.id),
        amount: soldShare, date: Utils.today(), noCash: true, shipmentId: sh.id });
    }
    sh.status = 'applied'; sh.appliedAt = new Date().toISOString(); sh.allocation = lines;
    sh.soldShare = soldShare; sh.expenseId = exp ? exp.id : null;
    sh.appliedBy = StaffMode.actor();
    this.saveShipment(sh);
    return lines;
  },

  // ── Payments (partial sale payments) ─────────────────────────────────────
  getPayments: function() { return this.get('payments') || []; },
  addPayment: function(p) {
    p.id = Utils.uid('PAY'); p.paidAt = p.paidAt || new Date().toISOString();
    var arr = this.get('payments'); arr.unshift(p); this.save();
    this._push('biz_payments', p.id, p);
    return p;
  },
  updatePayment: function(id, data) {
    var arr = this.get('payments'), i = arr.findIndex(function(x){ return x.id===id; });
    if (i > -1) { arr[i] = Object.assign({}, arr[i], data); this.save(); this._push('biz_payments', id, arr[i]); }
  },
  getPaymentsForSale: function(saleId) { return this.getPayments().filter(function(p){ return p.saleId === saleId; }); },
  getPaymentsForCustomer: function(custId) { return this.getPayments().filter(function(p){ return p.customerId === custId; }); },

  // ── Allocations ───────────────────────────────────────────────────────────
  getAllocations: function() { return this.get('allocations') || []; },
  addAllocation: function(a) {
    a.id = Utils.uid('ALC'); a.createdAt = Utils.today();
    var arr = this.get('allocations'); arr.push(a); this.save();
    this._push('biz_allocations', a.id, a);
    return a;
  },
  updateAllocation: function(id, data) {
    var arr = this.get('allocations'), i = arr.findIndex(function(x){ return x.id===id; });
    if (i > -1) { arr[i] = Object.assign({}, arr[i], data); this.save(); this._push('biz_allocations', id, arr[i]); }
  },
  deleteAllocation: function(id) {
    this._data.allocations = this.getAllocations().filter(function(x){ return x.id!==id; }); this.save();
    this._pushDelete('biz_allocations', id);
  },
  getAllocatedDaily: function() {
    var today = Utils.today();
    return this.getAllocations().filter(function(a){
      if (!a.startDate || a.startDate > today) return false;
      if (a.endDate && a.endDate < today) return false;
      return true;
    });
  },
  getAllocatedDailyTotal: function() {
    return this.getAllocatedDaily().reduce(function(sum,a){ return sum+(parseFloat(a.daily)||0); }, 0);
  },

  // ── Purchase Orders ───────────────────────────────────────────────────────
  getPurchaseOrders: function() { return this.get('purchaseOrders') || []; },
  addPurchaseOrder: function(p) {
    p.id = Utils.uid('PO'); p.createdAt = Utils.today();
    var arr = this.get('purchaseOrders'); arr.unshift(p); this.save();
    this._push('biz_purchase_orders', p.id, p);
    return p;
  },
  updatePurchaseOrder: function(id, data) {
    var arr = this.get('purchaseOrders'), i = arr.findIndex(function(x){ return x.id===id; });
    if (i > -1) { arr[i] = Object.assign({}, arr[i], data); this.save(); this._push('biz_purchase_orders', id, arr[i]); }
  },
  deletePurchaseOrder: function(id) {
    this._data.purchaseOrders = this.getPurchaseOrders().filter(function(x){ return x.id!==id; }); this.save();
    this._pushDelete('biz_purchase_orders', id);
  },

  // ── GRNs ──────────────────────────────────────────────────────────────────
  getGRNs: function() { return this.get('grns') || []; },
  addGRN: function(g) {
    g.id = Utils.uid('GRN'); g.createdAt = Utils.today();
    var arr = this.get('grns'); arr.unshift(g); this.save();
    this._push('biz_grns', g.id, g);
    return g;
  },
  updateGRN: function(id, data) {
    var arr = this.get('grns'), i = arr.findIndex(function(x){ return x.id===id; });
    if (i > -1) { arr[i] = Object.assign({}, arr[i], data); this.save(); this._push('biz_grns', id, arr[i]); }
  },

  // Correcting or deleting a delivery that is already in stock. The stock it added is put
  // right at the location it went into, the average cost is worked out again, and its bill follows.
  _grnQty: function(it) { return it.condition === 'Damaged' ? 0 : parseFloat(it.receivedQty) || 0; },
  // Stock and cost price of a product just before this delivery, as {qty, cost}. Null when the
  // cost price has changed again since: it can't be taken apart any more and is left alone.
  _grnCostBase: function(g, it, p) {
    var near = function(a, b){ return Math.abs((parseFloat(a) || 0) - (parseFloat(b) || 0)) < 0.00006; };
    if (it.costBase) return near(p.cost, it.costBase.after) ? it.costBase : null;
    var mv = (this.get('stockMovements') || []).find(function(m){ return m.type === 'grn' && m.refId === g.id && m.productId === it.id; });
    if (!mv) return null;
    var at = new Date(mv.createdAt).getTime();
    var log = (Array.isArray(p.priceLog) ? p.priceLog : []).filter(function(l){ return l.field === 'cost' && new Date(l.at).getTime() > at - 2000; });
    if (!log.length) return { qty: parseFloat(mv.qtyBefore) || 0, cost: parseFloat(p.cost) || 0 };   // the delivery didn't change it
    if (log.length > 1 || new Date(log[0].at).getTime() > at + 2000 || !near(log[0].to, p.cost)) return null;
    return { qty: parseFloat(mv.qtyBefore) || 0, cost: log[0].from };
  },
  // Why these quantities can't be saved, or ''. `items` = the corrected lines ([] = delete)
  _grnStockError: function(g, items) {
    var self = this, loc = g.location || this.mainLocationId();
    var bad = (g.items || []).map(function(it){
      var p = self.getProducts().find(function(x){ return x.id === it.id; }); if (!p) return '';
      var now = items.find(function(x){ return x.id === it.id; });
      var less = self._grnQty(it) - (now ? self._grnQty(now) : 0), have = self.stockAt(p, loc);
      return less > have ? it.name + ': only ' + Utils.num(have) + ' left in ' + self.locationName(loc) + ', so ' + Utils.num(less) + ' can’t be taken out' : '';
    }).filter(Boolean);
    return bad[0] || '';
  },
  // Move stock and cost price from the old lines to the new ones. Returns the names whose cost price was left alone.
  _grnRestock: function(g, items, note) {
    var self = this, loc = g.location || this.mainLocationId(), kept = [];
    (g.items || []).forEach(function(it){
      var p = self.getProducts().find(function(x){ return x.id === it.id; }); if (!p) return;
      var now = items.find(function(x){ return x.id === it.id; });
      var was = self._grnQty(it), n = now ? self._grnQty(now) : 0;
      if (was === n && (!n || (parseFloat(it.costPrice) || 0) === (parseFloat(now.costPrice) || 0))) return;
      var base = was ? self._grnCostBase(g, it, p) : { qty: parseFloat(p.qty) || 0, cost: parseFloat(p.cost) || 0 };
      var extra = {};
      if (base) {
        var q0 = Math.max(0, base.qty), avg = n > 0 ? (q0 * base.cost + n * (parseFloat(now.costPrice) || 0)) / (q0 + n) : base.cost;
        avg = parseFloat(avg.toFixed(4));
        extra = { cost: avg, _priceNote: note };
        if (now) now.costBase = { qty: q0, cost: base.cost, after: avg };
      } else kept.push(it.name);
      self.changeStock(it.id, loc, n - was, { type: 'adjustment', refType: 'grn', refId: g.id, note: note }, extra);
    });
    return kept;
  },
  // Returns { error } or { kept: [product names whose cost price was left alone] }
  correctGRN: function(id, data) {
    var g = this.getGRNs().find(function(x){ return x.id === id; }); if (!g) return { error: 'Delivery not found' };
    var items = data.items || g.items || [];
    var sum = function(list){ return Math.round(list.reduce(function(a, i){ return a + (parseFloat(i.receivedQty) || 0) * (parseFloat(i.costPrice) || 0); }, 0) * 100) / 100; };
    var changed = items.length !== (g.items || []).length || items.some(function(n, k){ var o = g.items[k]; return ['receivedQty','costPrice','condition'].some(function(f){ return n[f] !== o[f]; }); });
    if (!changed) { delete data.items; this.updateGRN(id, data); return { kept: [] }; }
    var sh = g.shipmentId ? this.getShipment(g.shipmentId) : null;
    if (sh && sh.status === 'applied') return { error: 'The costs of shipment ' + (sh.ref || sh.id) + ' are already applied to this delivery, so its items can’t change' };
    var err = this._grnStockError(g, items); if (err) return { error: err };
    var total = sum(items), diff = total - (parseFloat(g.total) || 0);
    var bill = g.billId ? this.getSupplierBills().find(function(b){ return b.id === g.billId; }) : null;
    if (bill && Math.abs(diff) > 0.004) {
      err = this.correctBill(bill.id, { goodsTotal: Math.round(((bill.goodsTotal != null ? parseFloat(bill.goodsTotal) : parseFloat(bill.total)) + diff) * 100) / 100,
        total: (parseFloat(bill.total) || 0) + diff });
      if (err) return { error: err };
    }
    var kept = this._grnRestock(g, items, 'Delivery ' + id + ' corrected');
    this.updateGRN(id, Object.assign({}, data, { items: items, total: total }));
    return { kept: kept };
  },
  // Why a delivery can't be deleted, or ''
  grnDeleteError: function(g) {
    var sh = g.shipmentId ? this.getShipment(g.shipmentId) : null;
    if (sh) return sh.status === 'applied' ? 'The costs of shipment ' + (sh.ref || sh.id) + ' are already applied to this delivery, so it can’t be deleted'
      : 'This delivery is in shipment ' + (sh.ref || sh.id) + '. Take it out of the shipment first';
    var bill = g.billId ? this.getSupplierBills().find(function(b){ return b.id === g.billId; }) : null;
    if (bill && this.billPaid(bill) > 0) return 'Its bill ' + bill.id + ' already has a payment. Delete the bill first';
    if (bill && (bill.grnIds || []).length > 1) return 'Its bill ' + bill.id + ' also covers other deliveries. Delete the bill first';
    return this._grnStockError(g, []);
  },
  // Deletes a delivery: takes its goods out of stock, and removes its (unpaid) bill
  deleteGRN: function(id) {
    var g = this.getGRNs().find(function(x){ return x.id === id; }); if (!g) return { error: 'Delivery not found' };
    var err = this.grnDeleteError(g); if (err) return { error: err };
    if (g.billId) this.deleteSupplierBill(g.billId);
    var kept = this._grnRestock(g, [], 'Delivery ' + id + ' deleted');
    this._data.grns = this.getGRNs().filter(function(x){ return x.id !== id; }); this.save();
    this._pushDelete('biz_grns', id);
    // Its purchase order is waiting for the goods again
    if (g.poRef && !this.getGRNs().some(function(x){ return x.poRef === g.poRef; })) {
      var po = this.getPurchaseOrders().find(function(x){ return x.id === g.poRef; });
      if (po && po.status === 'Received') this.updatePurchaseOrder(po.id, { status: 'Sent' });
    }
    return { kept: kept };
  },

  // ── Supplier Bills ────────────────────────────────────────────────────────
  getSupplierBills: function() { return this.get('supplierBills') || []; },
  addSupplierBill: function(b) {
    b.id = Utils.uid('BILL'); b.createdAt = Utils.today();
    var arr = this.get('supplierBills'); arr.unshift(b); this.save();
    this._push('biz_supplier_bills', b.id, b);
    return b;
  },
  updateSupplierBill: function(id, data) {
    var arr = this.get('supplierBills'), i = arr.findIndex(function(x){ return x.id===id; });
    if (i > -1) { arr[i] = Object.assign({}, arr[i], data); this.save(); this._push('biz_supplier_bills', id, arr[i]); }
  },
  deleteSupplierBill: function(id) {
    var b = this.getSupplierBills().find(function(x){ return x.id===id; });
    var self = this;
    // Its deliveries go back to "not billed"
    if (b) (b.grnIds || []).forEach(function(g){ self.updateGRN(g, { billId: null }); });
    this._data.supplierBills = this.getSupplierBills().filter(function(x){ return x.id!==id; }); this.save();
    this._pushDelete('biz_supplier_bills', id);
    if (b && b.supplierId) this.recalcSupplier(b.supplierId);
  },

  // ── What we owe suppliers: always worked out from their bills ─────────────
  // A bill is for goods received (grnIds: the deliveries on it) or, with kind
  // 'opening' / 'other', for something that isn't a delivery. Payments are kept on
  // the bill (bill.payments), so every payment has a date and method.
  billPaid: function(b) {
    if (Array.isArray(b.payments)) return b.payments.reduce(function(a, p){ return a + (parseFloat(p.amount) || 0); }, 0);
    return Math.max(0, (parseFloat(b.total) || 0) - (parseFloat(b.balance) || 0));   // bills from before payments were kept
  },
  // Deliveries from this supplier that no bill covers yet
  unbilledGRNs: function(supplierId) {
    return this.getGRNs().filter(function(g){
      return !g.billId && g.status !== 'Cancelled' && (!supplierId || g.supplierId === supplierId);
    });
  },
  // Supplier balance (and the next due date the dashboard shows) from the open bills
  recalcSupplier: function(supplierId) {
    var open = this.getSupplierBills().filter(function(b){ return b.supplierId === supplierId && (parseFloat(b.balance) || 0) > 0.005; });
    var bal = Math.round(open.reduce(function(a, b){ return a + (parseFloat(b.balance) || 0); }, 0) * 100) / 100;
    var due = open.map(function(b){ return b.dueDate; }).filter(Boolean).sort()[0] || '';
    var s = this.getSuppliers().find(function(x){ return x.id === supplierId; });
    if (s && ((parseFloat(s.balance) || 0) !== bal || (s.dueDate || '') !== due)) this.updateSupplier(supplierId, { balance: bal, dueDate: due });
    return bal;
  },
  // New bill; for goods it covers the given deliveries and marks them billed
  createBill: function(b) {
    var self = this;
    var total = Math.round((parseFloat(b.total) || 0) * 100) / 100;
    var bill = this.addSupplierBill(Object.assign({ kind: 'goods', grnIds: [], payments: [], extraCharges: 0 }, b,
      { total: total, balance: total, status: total > 0 ? 'Unpaid' : 'Paid' }));
    (bill.grnIds || []).forEach(function(g){ self.updateGRN(g, { billId: bill.id }); });
    if (bill.supplierId) this.recalcSupplier(bill.supplierId);
    return bill;
  },
  // Correct a bill; what was already paid on it stays paid. Returns an error text or ''.
  correctBill: function(id, data) {
    var b = this.getSupplierBills().find(function(x){ return x.id === id; });
    if (!b) return 'Bill not found';
    var paid = this.billPaid(b), upd = Object.assign({}, data), old = b.supplierId;
    if (upd.total != null) {
      var total = Math.round((parseFloat(upd.total) || 0) * 100) / 100;
      if (total < paid - 0.004) return 'Bill ' + id + ' can’t be less than the ' + Utils.cur(paid, this.getSettings().currency || '$') + ' already paid on it';
      var bal = Math.max(0, Math.round((total - paid) * 100) / 100);
      Object.assign(upd, { total: total, balance: bal, status: bal <= 0 ? 'Paid' : paid > 0 ? 'Partial' : 'Unpaid' });
    }
    this.updateSupplierBill(id, upd);
    if (old) this.recalcSupplier(old);
    if (upd.supplierId && upd.supplierId !== old) this.recalcSupplier(upd.supplierId);
    return '';
  },
  // The shipment one of whose costs is this bill
  billShipment: function(billId) {
    return this.getShipments().find(function(sh){ return (sh.costs || []).some(function(c){ return c.billId === billId; }); });
  },
  // Record a payment on a bill; returns the amount actually applied
  payBill: function(billId, amount, method, date, note) {
    var b = this.getSupplierBills().find(function(x){ return x.id === billId; });
    if (!b) return 0;
    var pay = Math.min(parseFloat(amount) || 0, parseFloat(b.balance) || 0);
    if (pay <= 0) return 0;
    pay = Math.round(pay * 100) / 100;
    var pays = Array.isArray(b.payments) ? b.payments.slice() : [];
    // A bill paid before payments were kept: record that earlier amount once, undated
    if (!Array.isArray(b.payments) && this.billPaid(b) > 0) pays.push({ id: Utils.uid('SP'), amount: this.billPaid(b), method: '', date: '', note: 'Paid before payments were recorded' });
    pays.push({ id: Utils.uid('SP'), amount: pay, method: method || 'Cash', date: date || Utils.today(), note: note || '',
      by: StaffMode.actor(), at: new Date().toISOString() });
    var bal = Math.max(0, Math.round(((parseFloat(b.balance) || 0) - pay) * 100) / 100);
    this.updateSupplierBill(billId, { payments: pays, balance: bal, status: bal <= 0 ? 'Paid' : 'Partial' });
    if (b.supplierId) this.recalcSupplier(b.supplierId);
    return pay;
  },
  // Everything paid to suppliers, for cash-out figures. from/to = 'YYYY-MM-DD' (optional)
  supplierPayments: function(from, to) {
    var out = [];
    this.getSupplierBills().forEach(function(b){
      var list = Array.isArray(b.payments) ? b.payments
        : (DB.billPaid(b) > 0 ? [{ amount: DB.billPaid(b), date: b.paidDate || b.date, method: '' }] : []);
      list.forEach(function(p){
        if ((from && (p.date || '') < from) || (to && (p.date || '') > to)) return;
        out.push(Object.assign({ billId: b.id, supplier: b.supplier, supplierId: b.supplierId }, p));
      });
    });
    return out;
  },

  // ── Quotations ────────────────────────────────────────────────────────────
  getQuotations: function() { return this.get('quotations') || []; },
  // Highest number used this year + 1, so deleting a quotation never makes
  // the next one reuse (and overwrite) an existing number.
  nextQuotationId: function() {
    var yr = new Date().getFullYear(), pre = 'QT-' + yr + '-', max = 0;
    this.getQuotations().forEach(function(x){
      if (x.id && x.id.indexOf(pre) === 0) { var n = parseInt(x.id.slice(pre.length), 10); if (n > max) max = n; }
    });
    return pre + String(max + 1).padStart(4,'0');
  },
  addQuotation: function(q) {
    q.id = this.nextQuotationId(); q.createdAt = Utils.today();
    var arr = this.get('quotations'); arr.unshift(q); this.save();
    this._push('biz_quotations', q.id, q);
    return q;
  },
  updateQuotation: function(id, data) {
    var arr = this.get('quotations'), i = arr.findIndex(function(x){ return x.id===id; });
    if (i > -1) { arr[i] = Object.assign({}, arr[i], data); this.save(); this._push('biz_quotations', id, arr[i]); }
  },
  deleteQuotation: function(id) {
    this._data.quotations = this.getQuotations().filter(function(x){ return x.id!==id; }); this.save();
    this._pushDelete('biz_quotations', id);
  },

  // ── Profit ────────────────────────────────────────────────────────────────
  // The one profit calculation. Every page uses it, so the same dates give the same figures:
  //   net profit = sales − cost of goods − expenses − salaries paid − fixed costs for every day they ran
  // from / to: first and last day, both counted. opts.cogs / opts.fixed = false leave that cost out
  // (the dashboard's own switches).
  profit: function(from, to, opts) {
    opts = opts || {};
    var today = Utils.today(), n = function(v) { return parseFloat(v)||0; };
    var r2 = function(v) { return Math.round(v*100)/100; };
    var inP = function(d) { d = String(d||'').slice(0,10); return d >= from && d <= to; };
    var sum = function(list, f) { return r2(list.reduce(function(a,x){ return a+f(x); }, 0)); };
    var p = {};
    p.sales    = this.getSales().filter(function(s){ return inP(s.date); });
    p.expenses = this.getExpenses().filter(function(e){ return inP(e.date); });
    p.payroll  = this.getPayroll().filter(function(x){ return inP(x.date || x.paidAt); });
    // A fixed cost's daily share is its total divided by all its calendar days, so every day
    // counts, Sundays too. Days still to come are not charged.
    p.allocations = this.getAllocations().map(function(a){
      var start = a.startDate > from ? a.startDate : from, end = [a.endDate || today, to, today].sort()[0];
      var days  = !a.startDate || start > end ? 0 : Math.round((new Date(end)-new Date(start))/86400000)+1;
      return { alloc: a, days: days, amount: n(a.daily)*days };
    }).filter(function(x){ return x.days > 0; });
    p.rev    = sum(p.sales, function(s){ return n(s.total); });
    p.cogs   = opts.cogs === false ? 0 : sum(p.sales, function(s){
      return (s.items||[]).reduce(function(b,i){ return b+n(i.cost)*(parseInt(i.qty)||1); }, 0);
    });
    p.gross  = r2(p.rev - p.cogs);
    p.manual = sum(p.expenses, function(e){ return n(e.amount); });
    p.salary = sum(p.payroll, function(x){ return n(x.netPay || x.amount); });
    p.fixed  = opts.fixed === false ? 0 : sum(p.allocations, function(x){ return x.amount; });
    p.totalExp = r2(p.manual + p.salary + p.fixed);
    p.net    = r2(p.gross - p.totalExp);
    return p;
  },
  // Profit of a whole month ('YYYY-MM')
  monthProfit: function(ym, opts) { return this.profit(ym+'-01', this.monthEnd(ym), opts); },
  // The real last day of a month: '2026-11' → '2026-11-30' (a made-up 31st would count a day too many)
  monthEnd: function(ym) { return new Date(Date.UTC(+ym.slice(0,4), +ym.slice(5,7), 0)).toISOString().slice(0,10); },

  // ── Stats ─────────────────────────────────────────────────────────────────
  stats: function() {
    var products = this.getProducts();
    var today    = Utils.today();
    var month    = this.monthProfit(today.slice(0,7));
    var todaySales  = this.getSales().filter(function(s){ return s.date===today; });
    var todayRev    = todaySales.reduce(function(a,s){ return a+(parseFloat(s.total)||0); }, 0);
    var lowStock    = products.filter(function(p){ return p.qty<=(p.lowLevel||5)&&p.status!=='inactive'; });
    var outStock    = products.filter(function(p){ return p.qty===0&&p.status!=='inactive'; });
    return { totalRev:month.rev, totalExp:month.manual, todayRev:todayRev,
      netProfit:month.net, totalCogs:month.cogs, grossProfit:month.gross,
      lowStock:lowStock, outStock:outStock,
      todayCount:todaySales.length, monthCount:month.sales.length };
  },
};
