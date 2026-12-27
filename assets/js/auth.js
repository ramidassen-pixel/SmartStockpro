/* === auth.js === */
/* SmartStock Pro V5 — Authentication via Supabase Auth (real, cross-device) */
var SUPABASE_EMAIL_URL = 'https://ovbtqkpvhivqnnxojjwu.supabase.co/functions/v1/send-email';
var SUPABASE_AUTH_URL  = 'https://ovbtqkpvhivqnnxojjwu.supabase.co/auth/v1';

var Auth = {
  currentUser: null,
  _session: null,   // { access_token, refresh_token, expires_at }

  /* ═══════════════════════════════════════════════════════
     LOGIN — real Supabase Auth, works from any device
  ═══════════════════════════════════════════════════════ */
  login: function() {
    if (Auth._loggingIn) return;   // Enter + click, or a double click, must not sign in twice
    var input = Utils.val('l-user').trim();
    var pw    = Utils.val('l-pass');
    if (!input) { Auth._err('login-err', '⚠️ Enter your email'); return; }
    if (!pw)    { Auth._err('login-err', '⚠️ Enter your password'); return; }
    if (!input.includes('@')) { Auth._err('login-err', '⚠️ Use the email address you registered with'); return; }

    Auth._loggingIn = true;
    Auth._provisionTried = false;  // each sign-in gets its own setup attempt
    var btn = Utils.get('login-submit-btn');
    if (btn) { btn.disabled = true; btn.textContent = 'Signing in…'; }

    fetch(SUPABASE_AUTH_URL + '/token?grant_type=password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'apikey': SUPABASE_ANON },
      body: JSON.stringify({ email: input.toLowerCase(), password: pw }),
    })
    .then(function(r){ return r.json().then(function(d){ return { ok: r.ok, data: d }; }); })
    .then(function(result) {
      if (!result.ok) {
        Auth._loginDone();
        var msg = (result.data && result.data.error_description) || (result.data && result.data.msg) || 'Login failed';
        if (msg.toLowerCase().includes('invalid')) {
          Auth._err('login-err', '❌ Incorrect email or password.');
        } else if (msg.toLowerCase().includes('confirm')) {
          Auth._err('login-err', '📧 Please confirm your email first. Check your inbox and Spam folder.');
          var le = Utils.get('login-err');
          if (le) {
            var a = document.createElement('button');
            a.type = 'button'; a.className = 'btn-ghost btn-sm'; a.style.marginTop = '8px'; a.id = 'resend-login-btn';
            a.textContent = 'Resend confirmation email';
            a.onclick = function() { Auth.resendConfirm(input.toLowerCase(), 'login-err', 'resend-login-btn'); };
            le.appendChild(document.createElement('br')); le.appendChild(a);
          }
        } else {
          Auth._err('login-err', '❌ ' + Utils.esc(msg));
        }
        return;
      }
      Auth._session = {
        access_token:  result.data.access_token,
        refresh_token: result.data.refresh_token,
        expires_at:    Date.now() + (result.data.expires_in || 3600) * 1000,
      };
      Utils.storage.set('ssp_session', Auth._session);
      // The button stays locked until the app opens or we are back on the sign-in screen
      Auth._loadProfileAndEnter();
    })
    .catch(function(err) {
      Auth._loginDone();
      Auth._err('login-err', '❌ Network error: ' + Utils.esc(err.message));
    });
  },

  _loggingIn: false,
  _loginDone: function() {
    Auth._loggingIn = false;
    var btn = Utils.get('login-submit-btn');
    if (btn) { btn.disabled = false; btn.textContent = 'Sign In →'; }
  },

  // Return to the sign-in screen, optionally with a message. Unless keepSession
  // is set, the saved sign-in is forgotten so the next app start asks again.
  _backToLogin: function(msg, keepSession) {
    // The app is already open: start again clean, and show the reason there
    if (Auth._opened) {
      if (keepSession) return;
      Utils.storage.del('ssp_session');
      Utils.storage.del('ssp_profile');
      try { sessionStorage.setItem('ssp_login_msg', msg || ''); } catch(e) {}
      location.reload();
      return;
    }
    if (!keepSession) {
      Utils.storage.del('ssp_session');
      Utils.storage.del('ssp_profile');
      Auth._session = null;
    }
    Auth._loginDone();
    App.showLogin();
    if (msg) setTimeout(function(){ Auth._err('login-err', msg); }, 100);
  },

  // ── Open first, check after ───────────────────────────────────────────────
  // A refresh opens the app at once from this device's saved data (bootSync).
  // The account is then checked online; anything but "active" ends up signed out.
  _opened: false,           // the app is on screen
  _refreshRejected: false,  // the server refused to renew the sign-in

  // The active profile last used here, only if it belongs to the signed-in person
  _savedProfile: function() {
    var row = Utils.storage.get('ssp_profile');
    return (row && row.id && row.business_id && row.status === 'active' && Auth._session &&
      row.id === Auth._tokenUserId(Auth._session.access_token)) ? row : null;
  },

  _verify: function() {
    return DB._ensureToken().then(function() {
      if (Auth._refreshRejected) Auth._backToLogin('🔒 Your session has expired. Please sign in again.');
      else if (Date.now() >= Auth._session.expires_at) Auth._offlineEnter();
      else Auth._loadProfileAndEnter();
    });
  },

  // The check found a problem: without the saved profile, the next start waits
  // for the server and shows the right screen (suspended, pending, deletion…)
  _recheck: function() {
    Utils.storage.del('ssp_profile');
    location.reload();
  },

  // Checked and still active: take over any change made to this account
  _applyProfile: function(row) {
    var u = Auth.currentUser;
    var pick = function(x) { return JSON.stringify([x.name, x.email, x.phone || '', x.role || 'sales_employee', x.permissions || {}]); };
    Utils.storage.set('ssp_profile', row);
    if (row.business_id !== u.currentBusinessId) { location.reload(); return; }
    if (pick(row) === pick(u)) return;
    u.name = row.name; u.email = u.username = row.email; u.phone = row.phone || '';
    u.role = row.role || 'sales_employee'; u.permissions = row.permissions || {};
    // Pages drawn with the old access must not stay in the document
    PAGES.forEach(function(p) { var el = Utils.get('pg-' + p); if (el) el.innerHTML = ''; });
    StaffMode.paint();
    if (Perms.canPage(Router.current)) Router.refresh();
    else Router.go('dashboard');
  },

  // No connection (or the server is down): open the app from what this device
  // already has, if this user has opened it here before. Otherwise say so and
  // keep the saved sign-in so it works once the connection is back.
  _offlineEnter: function() {
    var row = Auth._opened ? null : Auth._savedProfile();
    if (row) Auth._enterApp(row);
    if (Auth._opened) {
      try { Toast.show('📴 Offline — showing data saved on this device. Changes will sync when you are back online.', 'warn'); } catch(e) {}
      return;
    }
    Auth._backToLogin('❌ Unable to connect. Please check your internet connection and try again.', true);
  },

  // After a successful Supabase Auth login (or session restore), pull this
  // user's own platform_users + platform_businesses rows and assemble the
  // SAME-SHAPED currentUser object every other module already expects
  // (id, name, email, role, status, businessIds, currentBusinessId, ...).
  _loadProfileAndEnter: function(retried) {
    var hdr = {
      'Content-Type':  'application/json',
      'apikey':         SUPABASE_ANON,
      'Authorization': 'Bearer ' + Auth._session.access_token,
    };
    // Ask for THIS person's row only. The owner may read every team member's
    // row, so an unfiltered list could open the app as someone else.
    var uid = Auth._tokenUserId(Auth._session.access_token);
    if (!uid) { Auth._backToLogin('🔒 Your session has expired. Please sign in again.'); return; }
    fetch(SUPABASE_URL + '/rest/v1/platform_users?id=eq.' + encodeURIComponent(uid) + '&select=*', { headers: hdr })
      .then(function(r) {
        if (r.status === 401) {
          // Token expired or revoked: renew once, then give up and ask to sign in
          if (retried) { Auth._backToLogin('🔒 Your session has expired. Please sign in again.'); return; }
          var old = Auth._session.access_token;
          Auth._session.expires_at = 0;
          return Auth.refreshSession().then(function(s) {
            if (s && s.access_token && s.access_token !== old) Auth._loadProfileAndEnter(true);
            else if (navigator.onLine === false) Auth._offlineEnter();
            else Auth._backToLogin('🔒 Your session has expired. Please sign in again.');
          });
        }
        if (!r.ok) { Auth._offlineEnter(); return; }   // server trouble, not a missing profile
        return r.json().then(function(rows) {
          if (!Array.isArray(rows)) { Auth._offlineEnter(); return; }
          var row = rows[0] || null;
          if (Auth._opened && (!row || row.status !== 'active')) { Auth._recheck(); return; }
          if (!row) {
            // SELF-HEALING: the profile is missing (e.g. a signup that was
            // interrupted). Create it automatically and continue — a verified
            // user must never be locked out by missing records.
            Auth._provisionProfile();
            return;
          }
          if (!Auth._opened) Utils.storage.del('ssp_profile');   // only an active, entered profile is kept for offline use
          if (row.status === 'pending') {
            // Email the owner about this request (the server sends it only once)
            Auth._sendEmail({ type: 'join_request' }, null);
            Auth._showPendingApproval({ businessIds: [row.business_id] });
            return;
          }
          if (row.status === 'rejected') {
            Auth._backToLogin('❌ Your registration was rejected. Contact the business owner.');
            return;
          }
          if (row.status === 'suspended' || row.status === 'disabled') {
            Auth._backToLogin('🚫 This account has been ' + Utils.esc(row.status) + '. Contact your administrator.');
            return;
          }

          // ── ACCOUNT DELETION RECOVERY GATE ──────────────────────────────
          // If this account is inside its 30-day deletion window, offer
          // Restore / Continue Deletion instead of entering the app.
          if (row.status === 'pending_deletion') {
            Auth._showDeletionRecovery(row, null);
            return;
          }

          // Also check whether the whole BUSINESS is scheduled for deletion
          fetch(SUPABASE_URL + '/rest/v1/platform_businesses?id=eq.' + encodeURIComponent(row.business_id) + '&select=id,status,deletion_requested_at', { headers: hdr })
            .then(function(r){ return r.json(); })
            .then(function(bz) {
              var biz = (Array.isArray(bz) && bz[0]) || null;
              if (biz && biz.status === 'pending_deletion') {
                if (Auth._opened) { Auth._recheck(); return; }
                if ((row.role || '') === 'primary_admin') {
                  Auth._showDeletionRecovery(row, biz);
                } else {
                  Auth._backToLogin('🗑 This business is scheduled for deletion by its owner.');
                }
                return;
              }
              Auth._enterApp(row);
            })
            .catch(function(){ Auth._enterApp(row); });
        });
      })
      .catch(function() {
        Auth._offlineEnter();
      });
  },

  // The signed-in user's id (the "sub" claim inside the access token)
  _tokenUserId: function(token) {
    try {
      var p = String(token || '').split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      while (p.length % 4) p += '=';
      return JSON.parse(atob(p)).sub || null;
    } catch(e) { return null; }
  },

  // ── Self-healing profile provisioning ─────────────────────────────────────
  // Rebuilds the business profile + default records for a verified account
  // whose signup was interrupted. Safe to run repeatedly: every write uses
  // ignore-duplicates, so nothing is ever created twice.
  _provisionTried: false,

  _provisionProfile: function() {
    if (Auth._provisionTried) {
      Auth._backToLogin('❌ We could not finish setting up your account. Please check your connection and try again.');
      return;
    }
    Auth._provisionTried = true;

    // The stored session holds only tokens, so ask Supabase who this user is.
    fetch(SUPABASE_AUTH_URL + '/user', {
      headers: { 'apikey': SUPABASE_ANON, 'Authorization': 'Bearer ' + Auth._session.access_token },
    })
    .then(function(r){ if (!r.ok) throw new Error('user ' + r.status); return r.json(); })
    .then(function(su){ Auth._provisionFor(su); })
    .catch(function() {
      Auth._backToLogin('❌ Unable to connect. Please check your internet connection.');
    });
  },

  _provisionFor: function(su) {
    su = su || {};
    var meta = su.user_metadata || {};
    var email = su.email || '';
    var name  = meta.name || (email ? email.split('@')[0] : 'Owner');
    var role  = (meta.role || 'primary_admin') === 'primary_admin' ? 'primary_admin' : 'sales_employee';
    var bizId = meta.business_id || Utils.uid('BIZ');
    var bizName = meta.business_name || (name + "'s Business");
    var phone = meta.phone || '';

    var hdr = {
      'Content-Type': 'application/json',
      'apikey': SUPABASE_ANON,
      'Authorization': 'Bearer ' + Auth._session.access_token,
      'Prefer': 'return=minimal,resolution=ignore-duplicates',
    };
    function put(table, conflictKey, body) {
      return fetch(SUPABASE_URL + '/rest/v1/' + table + '?on_conflict=' + conflictKey, {
        method: 'POST', headers: hdr, body: JSON.stringify(body),
      });
    }

    var isOwner = (role === 'primary_admin');
    var userStatus = isOwner ? 'active' : 'pending'; // team joins still need approval

    // 1) Business (owners only — joiners attach to an existing business)
    var start = isOwner
      ? put('platform_businesses', 'id', {
          id: bizId, name: bizName, owner_name: name, owner_email: email,
          owner_phone: phone, status: 'active',
        })
      : Promise.resolve();

    start
    // 2) Owner / user profile
    .then(function() {
      return put('platform_users', 'id', {
        id: su.id, business_id: bizId, name: name, email: email,
        phone: phone, role: role, status: userStatus,
      });
    })
    // 3) Default records (owners only)
    .then(function() {
      if (!isOwner) return;
      return Promise.all([
        put('biz_settings', 'business_id', {
          business_id: bizId,
          data: {
            bizName: bizName, currency: '$', bizPhone: phone, bizEmail: email,
            expenseCategories: ['General','Rent','Utilities','Transport','Salaries','Supplies'],
          },
        }),
        put('biz_invoice_counters', 'business_id', {
          business_id: bizId, next_number: 1, prefix: 'INV-', pad_length: 6,
        }),
        put('biz_categories', 'business_id', {
          business_id: bizId,
          categories: ['General','Materials','Tools','Services'],
        }),
      ]);
    })
    // 4) Continue the normal login — the profile now exists
    .then(function() {
      Auth._loadProfileAndEnter();
    })
    .catch(function() {
      Auth._backToLogin('❌ Unable to connect. Please check your internet connection.');
    });
  },

  // ── Enter the app once all status gates have passed ──────────────────────
  _enterApp: function(row) {
    if (Auth._opened) { Auth._applyProfile(row); return; }
    Auth._opened = true;
    Auth._loggingIn = false;
    // Kept so the app can still open on this device without a connection
    if (row && row.status === 'active') Utils.storage.set('ssp_profile', row);
    var user = {
          id:                row.id,
          username:          row.email,
          name:              row.name,
          email:             row.email,
          phone:             row.phone || '',
          role:              row.role || 'sales_employee',
          status:            row.status || 'active',
          emailVerified:     true,
          businessIds:       [row.business_id],
          currentBusinessId: row.business_id,
          permissions:       row.permissions || {},
          createdAt:         row.registered_at,
          photo:             row.photo || '',
        };
        // Profile photos are stored in the synced business settings so every device sees them
        try {
          var _photos = (DB.getSettings() || {}).userPhotos || {};
          if (_photos[row.id]) user.photo = _photos[row.id];
        } catch(e) {}

        Auth.currentUser = user;
        // Side menu was drawn before sign-in: redraw it with only the pages this person may open
        try { if (typeof Sidebar !== 'undefined') { Sidebar.render(); Icons.hydrate(document.getElementById('sidebar')); } } catch(e) {}
        try { if (typeof Activity !== 'undefined') Activity.startSession(user); } catch(e) {}
        // After the sign-in is renewed, if it had run out
        try { if (typeof Platform !== 'undefined') DB._ensureToken().then(function() { Platform.pingLogin(user, row.business_id); }); } catch(e) {}

        // ── Stage 2B: Init cloud sync ──────────────────────────────────────
        try {
          DB.init(row.business_id, Auth._session.access_token);
          App.showShell(); // show UI immediately from local cache
          DB.syncFromCloud().then(function() {
            // (DB.syncFromCloud re-renders the current page and photo itself)
            // Pending staff are only on the server, not in the synced data
            if (user.role === 'primary_admin' && typeof Notifs !== 'undefined') {
              Notifs.fetchPending(true).then(function(pending) {
                var n = StaffMode.active() ? 0 : (pending || []).length;
                if (n > 0) Toast.show('📋 ' + n + ' join request' + (n > 1 ? 's' : '') + ' waiting — check Team & Access', 'warn');
              });
            }
          });
        } catch(e) {
          App.showShell();
        }
  },

  // ── Deletion recovery dialog ──────────────────────────────────────────────
  _pendingRestore: null,

  _showDeletionRecovery: function(row, biz) {
    var requestedAt = new Date((biz && biz.deletion_requested_at) || row.deletion_requested_at || Date.now());
    var daysLeft = Math.max(0, 30 - Math.floor((Date.now() - requestedAt.getTime()) / 86400000));
    Auth._pendingRestore = { row: row, biz: biz };
    Modal.open({
      title: '⏳ Scheduled for Deletion', barColor: 'var(--er, #FF6B6B)',
      body: '<div style="font-size:14px;line-height:1.8;text-align:center;padding:6px 2px">'
          + 'Your account is scheduled for deletion.<br><br>'
          + '<span style="font-size:19px;font-weight:700">You have ' + daysLeft + ' day' + (daysLeft === 1 ? '' : 's') + ' remaining to restore it.</span><br><br>'
          + '<span style="opacity:.8">Restoring brings everything back exactly as you left it — inventory, customers, sales, expenses, reports, settings and cloud sync. Nothing is lost.<br><br>Choosing Continue Deletion signs you out and deletion proceeds as scheduled.</span></div>',
      footer: '<button class="btn-ghost" onclick="Auth._continueDeletion()">Continue Deletion</button>'
            + '<button class="btn-primary" style="flex:1" onclick="Auth._restoreAccount()">✅ Restore Account</button>',
    });
  },

  _continueDeletion: function() {
    Auth._pendingRestore = null;
    try { Modal.close(); } catch(e) {}
    Auth._backToLogin();
  },

  _restoreAccount: function() {
    var ctx = Auth._pendingRestore || {};
    var row = ctx.row, biz = ctx.biz;
    if (!row || !Auth._session) { Auth._continueDeletion(); return; }
    var hdr = {
      'Content-Type': 'application/json',
      'apikey': SUPABASE_ANON,
      'Authorization': 'Bearer ' + Auth._session.access_token,
      'Prefer': 'return=minimal',
    };
    var restore = { status: 'active', deletion_requested_at: null };

    fetch(SUPABASE_URL + '/rest/v1/platform_users?id=eq.' + encodeURIComponent(row.id), {
      method: 'PATCH', headers: hdr, body: JSON.stringify(restore),
    })
    .then(function(r1) {
      if (!r1.ok) throw new Error('user restore failed');
      if (biz) {
        return fetch(SUPABASE_URL + '/rest/v1/platform_businesses?id=eq.' + encodeURIComponent(biz.id), {
          method: 'PATCH', headers: hdr, body: JSON.stringify(restore),
        }).then(function(r2){ if (!r2.ok) throw new Error('business restore failed'); });
      }
    })
    .then(function() {
      Auth._pendingRestore = null;
      try { Modal.close(); } catch(e) {}
      Toast.show('✅ Account restored — welcome back!');
      Auth._loadProfileAndEnter();
    })
    .catch(function() {
      Toast.show('Could not restore — check your connection and try again', 'err');
    });
  },

  /* ═══════════════════════════════════════════════════════
     REGISTRATION — CREATE NEW BUSINESS (real Supabase Auth account)
  ═══════════════════════════════════════════════════════ */
  signup: function(checkedPw) {
    var bizName  = Utils.val('s-biz').trim();
    var name     = Utils.val('s-name').trim();
    var email    = Utils.val('s-email').trim().toLowerCase();
    var phone    = Utils.val('s-phone').trim();
    var pw       = Utils.val('s-pass');
    var pwConf   = Utils.val('s-pass-conf');

    if (!bizName)  { Auth._err('signup-err', '⚠️ Business name is required'); return; }
    if (!name)     { Auth._err('signup-err', '⚠️ Your full name is required'); return; }
    if (!email || !email.includes('@')) { Auth._err('signup-err', '⚠️ Enter a valid email address'); return; }
    if (!phone)    { Auth._err('signup-err', '⚠️ Phone number is required'); return; }
    if (pw.length < 8) { Auth._err('signup-err', '⚠️ Password must be at least 8 characters'); return; }
    if (pw !== pwConf)  { Auth._err('signup-err', '⚠️ Passwords do not match'); return; }
    if (!Auth._strongPw(pw)) { Auth._err('signup-err', '⚠️ Password must contain uppercase, lowercase and a number'); return; }

    var btn = Utils.get('signup-submit-btn');
    if (btn) { btn.disabled = true; btn.textContent = 'Creating account…'; }

    // Breach check first; re-enter with the checked password once it passes
    if (checkedPw !== pw) {
      Auth._pwnedPw(pw).then(function(pwned) {
        if (pwned) {
          if (btn) { btn.disabled = false; btn.textContent = 'Create Account'; }
          Auth._err('signup-err', '⚠️ ' + Auth.PWNED_MSG);
          return;
        }
        Auth.signup(pw);
      });
      return;
    }

    var bizId  = Utils.uid('BIZ');
    var userMeta = { name: name, business_id: bizId, role: 'primary_admin', business_name: bizName, phone: phone };

    fetch(SUPABASE_AUTH_URL + '/signup?redirect_to=' + encodeURIComponent(Auth._confirmRedirect()), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'apikey': SUPABASE_ANON },
      body: JSON.stringify({ email: email, password: pw, data: userMeta }),
    })
    .then(function(r){ return r.json().catch(function(){ return {}; }).then(function(d){ return { ok: r.ok, status: r.status, data: d }; }); })
    .then(function(result) {
      if (btn) { btn.disabled = false; btn.textContent = 'Create Account'; }
      if (!result.ok) {
        var msg = (result.data && result.data.msg) || (result.data && result.data.error_description) || 'Sign up failed';
        if (msg.toLowerCase().includes('already') || msg.toLowerCase().includes('registered')) {
          Auth._err('signup-err', '❌ An account with this email already exists. Please sign in.');
        } else if (result.status === 429) {
          Auth._err('signup-err', '❌ Too many sign-up attempts. Please wait a few minutes and try again.');
        } else if (result.status >= 500) {
          Auth._err('signup-err', '❌ We couldn\'t send the confirmation email. Please try again in a few minutes. If it keeps happening, message us on WhatsApp: +231 88 975 6551.');
        } else {
          Auth._err('signup-err', '❌ ' + msg);
        }
        return;
      }

      // Email already registered: Supabase answers 200 with no identities and sends NO email
      if (Auth._isRepeatSignup(result.data)) {
        Auth._err('signup-err', '❌ This email already has an account. Sign in instead, or use "Forgot password?" if you can\'t remember it.');
        return;
      }

      // The business, owner profile and default settings are created on the
      // server when the email is confirmed (provision_profile_on_confirm).
      try { if (typeof AuditLog !== 'undefined') AuditLog.record('REGISTER', 'Created business: ' + bizName); } catch(e) {}

      // Supabase sends its own confirmation email automatically on signup.
      Auth._showCheckEmailScreen(email);
    })
    .catch(function(err) {
      if (btn) { btn.disabled = false; btn.textContent = 'Create Account'; }
      Auth._err('signup-err', '❌ Network error: ' + err.message);
    });
  },

  // With email confirmation on, Supabase hides whether an email is taken: a sign-up for an
  // existing address returns 200 with a placeholder user whose identities list is empty.
  _isRepeatSignup: function(data) {
    var u = (data && data.user) || data || {};
    return Array.isArray(u.identities) && u.identities.length === 0;
  },

  _showCheckEmailScreen: function(email) {
    var loginScreen = Utils.get('login-screen');
    if (!loginScreen) return;
    loginScreen.innerHTML =
      '<div style="width:100%;min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:20px;background:linear-gradient(160deg,#070A12,#0d1a2e,#070A12);box-sizing:border-box">'
      + '<div style="width:100%;max-width:420px;background:rgba(13,26,46,.9);border:1px solid rgba(212,168,67,.15);border-radius:20px;padding:24px 20px;box-sizing:border-box;text-align:center">'
      + '<div style="font-size:52px;margin-bottom:8px">📧</div>'
      + '<div style="font-size:20px;font-weight:800;color:var(--t1)">Check Your Email</div>'
      + '<div style="font-size:13px;color:var(--t2);margin:12px 0 20px;line-height:1.7">We sent a confirmation link to<br><strong style="color:var(--g)">' + Utils.esc(email) + '</strong><br><br>Open the email from <strong>SmartStock Pro</strong>, tap the link, then come back here and sign in.<br><br><span style="font-size:12px;color:var(--t3)">Not there after a few minutes? Check your Spam or Promotions folder, or send it again.</span></div>'
      + '<div id="resend-msg" style="font-size:12px;color:var(--t2);min-height:18px;margin-bottom:10px"></div>'
      + '<button class="btn-ghost btn-full" id="resend-btn" style="margin-bottom:10px">📨 Resend email</button>'
      + '<button class="btn-primary btn-full" onclick="location.reload()">← Back to Sign In</button>'
      + '</div></div>';
    loginScreen.style.display = 'block';
    loginScreen.classList.remove('hidden');
    var rb = Utils.get('resend-btn');
    if (rb) rb.onclick = function() { Auth.resendConfirm(email, 'resend-msg', 'resend-btn'); };
  },

  // Send the sign-up confirmation email again (Supabase /resend), with a 60s wait between sends
  _resendUntil: 0,
  resendConfirm: function(email, msgId, btnId) {
    var msgEl = Utils.get(msgId), btn = Utils.get(btnId);
    var say = function(t, ok) { if (msgEl) { msgEl.style.display = 'block'; msgEl.classList.remove('hidden'); msgEl.textContent = t; msgEl.style.color = ok ? 'var(--ok)' : 'var(--er)'; } };
    if (!email || email.indexOf('@') < 0) { say('Enter your email address first.', false); return; }
    var wait = Math.ceil((Auth._resendUntil - Date.now()) / 1000);
    if (wait > 0) { say('Please wait ' + wait + 's before sending again.', false); return; }
    if (btn) { btn.disabled = true; btn.textContent = 'Sending…'; }
    fetch(SUPABASE_AUTH_URL + '/resend', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'apikey': SUPABASE_ANON },
      body: JSON.stringify({ type: 'signup', email: email, options: { emailRedirectTo: Auth._confirmRedirect() } }),
    })
    .then(function(r) { return r.json().catch(function() { return {}; }).then(function(d) { return { ok: r.ok, status: r.status, data: d }; }); })
    .then(function(res) {
      if (res.ok) {
        Auth._resendUntil = Date.now() + 60000;
        say('✓ Sent again to ' + email + '. Check your inbox and Spam.', true);
        Auth._resendCountdown(btnId);
        return;
      }
      if (btn) { btn.disabled = false; btn.textContent = '📨 Resend email'; }
      if (res.status === 429) { Auth._resendUntil = Date.now() + 60000; say('Too many emails. Please wait a minute and try again.', false); }
      else if (res.status >= 500) say('We couldn\'t send the email right now. Try again in a few minutes.', false);
      else say((res.data && (res.data.msg || res.data.error_description)) || 'Could not resend the email.', false);
    })
    .catch(function() {
      if (btn) { btn.disabled = false; btn.textContent = '📨 Resend email'; }
      say('No connection. Try again when you are online.', false);
    });
  },
  _resendCountdown: function(btnId) {
    var tick = function() {
      var btn = Utils.get(btnId); if (!btn) return;
      var left = Math.ceil((Auth._resendUntil - Date.now()) / 1000);
      if (left > 0) { btn.disabled = true; btn.textContent = 'Resend in ' + left + 's'; setTimeout(tick, 1000); }
      else { btn.disabled = false; btn.textContent = '📨 Resend email'; }
    };
    tick();
  },

  /* ═══════════════════════════════════════════════════════
     JOIN EXISTING BUSINESS (real Supabase Auth account, status=pending)
  ═══════════════════════════════════════════════════════ */
  joinBusiness: function(checkedPw) {
    var bizName = Utils.val('j-biz').trim();
    var name    = Utils.val('j-name').trim();
    var email   = Utils.val('j-email').trim().toLowerCase();
    var phone   = Utils.val('j-phone').trim();
    var pw      = Utils.val('j-pass');
    var pwConf  = Utils.val('j-pass-conf');

    if (!bizName) { Auth._err('join-err', '⚠️ Enter the business name'); return; }
    if (!name)    { Auth._err('join-err', '⚠️ Enter your full name'); return; }
    if (!email || !email.includes('@')) { Auth._err('join-err', '⚠️ Enter a valid email'); return; }
    if (pw.length < 8) { Auth._err('join-err', '⚠️ Password must be at least 8 characters'); return; }
    if (pw !== pwConf)  { Auth._err('join-err', '⚠️ Passwords do not match'); return; }

    // Breach check first; re-enter with the checked password once it passes
    if (checkedPw !== pw) {
      Auth._err('join-err', '🔍 Checking password…');
      Auth._pwnedPw(pw).then(function(pwned) {
        if (pwned) { Auth._err('join-err', '⚠️ ' + Auth.PWNED_MSG); return; }
        Auth.joinBusiness(pw);
      });
      return;
    }

    Auth._err('join-err', '🔍 Searching for "' + Utils.esc(bizName) + '"...');
    // Not signed in yet, so the businesses table itself is hidden; this function
    // returns only the id + name of an active business with exactly that name.
    fetch(SUPABASE_URL + '/rest/v1/rpc/find_business_by_name', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'apikey': SUPABASE_ANON, 'Authorization': 'Bearer ' + SUPABASE_ANON },
      body: JSON.stringify({ p_name: bizName }),
    })
    .then(function(r){ if (!r.ok) throw new Error('lookup ' + r.status); return r.json(); })
    .then(function(results) {
      if (!Array.isArray(results) || !results.length) {
        Auth._err('join-err',
          '❌ No business named "' + Utils.esc(bizName) + '" found.<br><br>'
          + '<strong>Is this your first time?</strong><br>'
          + '👉 Go to <strong>New Biz</strong> tab to register your business.<br><br>'
          + 'If your employer created the business, ask them for the <strong>exact business name</strong>.'
        );
        return;
      }
      Auth._continueJoin(results[0], name, email, phone, pw);
    })
    .catch(function() {
      Auth._err('join-err', '❌ Could not search for that business. Check your connection and try again.');
    });
  },

  _continueJoin: function(biz, name, email, phone, pw) {
    var userMeta = { name: name, business_id: biz.id, role: 'sales_employee', business_name: biz.name, phone: phone };

    fetch(SUPABASE_AUTH_URL + '/signup?redirect_to=' + encodeURIComponent(Auth._confirmRedirect()), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'apikey': SUPABASE_ANON },
      body: JSON.stringify({ email: email, password: pw, data: userMeta }),
    })
    .then(function(r){ return r.json().catch(function(){ return {}; }).then(function(d){ return { ok: r.ok, status: r.status, data: d }; }); })
    .then(function(result) {
      if (!result.ok) {
        var msg = (result.data && result.data.msg) || 'Sign up failed';
        if (msg.toLowerCase().includes('already') || msg.toLowerCase().includes('registered')) {
          Auth._err('join-err', '❌ An account with this email already exists. Please sign in.');
        } else if (result.status === 429) {
          Auth._err('join-err', '❌ Too many sign-up attempts. Please wait a few minutes and try again.');
        } else if (result.status >= 500) {
          Auth._err('join-err', '❌ We couldn\'t send the confirmation email. Please try again in a few minutes. If it keeps happening, ask the shop owner to message SmartStock Pro on WhatsApp.');
        } else {
          Auth._err('join-err', '❌ ' + msg);
        }
        return;
      }

      if (Auth._isRepeatSignup(result.data)) {
        Auth._err('join-err', '❌ This email already has an account. Sign in instead, or use "Forgot password?" if you can\'t remember it.');
        return;
      }

      // The pending profile is created on the server when the email is confirmed.
      try { if (typeof AuditLog !== 'undefined') AuditLog.record('JOIN_REQUEST', 'Requested to join: ' + biz.name); } catch(e) {}
      Auth._showCheckEmailScreen(email);
      Toast.show('Request sent — confirm your email, then wait for approval', 'ok');
    })
    .catch(function(err) {
      Auth._err('join-err', '❌ Network error: ' + err.message);
    });
  },

  _showPendingApproval: function(user) {
    var loginScreen = Utils.get('login-screen');
    if (!loginScreen) return;
    loginScreen.innerHTML = '<div style="width:100%;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:20px;box-sizing:border-box">'
      + '<div class="login-card" style="width:100%;max-width:420px">'
      + '<div style="text-align:center;padding:20px 0">'
      + '<div style="font-size:64px;margin-bottom:14px">⏳</div>'
      + '<div class="login-title" style="font-size:20px">Awaiting Approval</div>'
      + '<div class="login-sub" style="margin-bottom:16px">Your email is confirmed!</div>'
      + '<div style="background:var(--wab);border:1px solid var(--wabd);border-radius:var(--r12);padding:16px;font-size:13px;color:var(--t1);line-height:1.7;margin-bottom:20px">'
      + 'Your registration request has been submitted to the Primary Admin.<br><br>'
      + 'You will be able to sign in once your account is approved.'
      + '</div>'
      + '<button class="btn-primary btn-full" style="margin-bottom:10px" onclick="location.reload()">🔄 Check again</button>'
      + '<button class="btn-ghost btn-full" onclick="Auth._leavePending()">← Sign in with a different account</button>'
      + '</div></div></div>';
    // On app start the sign-in screen is still hidden behind the loader
    Auth._loginDone();
    App._hide('loader');
    App._hide('app-shell');
    App._show('login-screen', 'flex');
  },

  // Leave the "Awaiting Approval" screen: end this device's session so the
  // next start shows the normal sign-in form instead of this screen again.
  _leavePending: function() {
    var token = Auth._session && Auth._session.access_token;
    if (token) {
      fetch(SUPABASE_AUTH_URL + '/logout?scope=local', {
        method: 'POST', keepalive: true, headers: { 'apikey': SUPABASE_ANON, 'Authorization': 'Bearer ' + token },
      }).catch(function(){});
    }
    Auth._session = null;
    Utils.storage.del('ssp_session');
    Utils.storage.del('ssp_profile');
    location.reload();
  },

  /* ═══════════════════════════════════════════════════════
     LOGOUT — ends the real Supabase session
  ═══════════════════════════════════════════════════════ */
  logout: function() {
    try { if (typeof Activity !== 'undefined') Activity.endSession(); } catch(e) {}
    try { if (typeof AuditLog !== 'undefined') AuditLog.record('LOGOUT', 'User logged out'); } catch(e) {}
    if (typeof SuperAdmin !== 'undefined') { SuperAdmin._isAdmin = null; SuperAdmin._data = null; }
    var token = Auth._session && Auth._session.access_token;
    if (token) {
      // scope=local: sign out THIS device only (Supabase's default signs out every
      // device). keepalive lets the request finish even though we reload next.
      fetch(SUPABASE_AUTH_URL + '/logout?scope=local', {
        method: 'POST', keepalive: true,
        headers: { 'apikey': SUPABASE_ANON, 'Authorization': 'Bearer ' + token },
      }).catch(function(){});
    }
    Auth.currentUser = null;
    Auth._session = null;
    try { sessionStorage.removeItem('ssp_page'); } catch(e) {}
    Utils.storage.del('ssp_session');
    Utils.storage.del('ssp_profile');
    location.reload();
  },

  /* ═══════════════════════════════════════════════════════
     APPROVAL WORKFLOW (called by UserMgmt) — updates platform_users
  ═══════════════════════════════════════════════════════ */
  approveUser: function(userId, role, permissions) {
    var token = Auth._session && Auth._session.access_token;
    var data  = { status: 'active' };
    if (role) data.role = role;
    if (permissions) data.permissions = permissions;
    fetch(SUPABASE_URL + '/rest/v1/platform_users?id=eq.' + encodeURIComponent(userId), {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'apikey': SUPABASE_ANON,
        'Authorization': 'Bearer ' + (token || SUPABASE_ANON),
        'Prefer': 'return=representation',
      },
      body: JSON.stringify(data),
    })
    .then(function(r){ return r.json(); })
    .then(function(rows) {
      var u = Array.isArray(rows) && rows[0];
      if (!u) { Toast.show('Could not approve — check connection', 'err'); return; }
      try { if (typeof AuditLog !== 'undefined') AuditLog.record('USER_APPROVED', 'Approved: ' + u.name + ' as ' + (role||u.role)); } catch(e) {}
      Auth._sendEmail({ type: 'approved', userId: u.id }, null);
      Toast.show(u.name + ' approved ✓', 'ok');
      try { if (typeof Notifs !== 'undefined') Notifs.fetchPending(true); } catch(e) {}
    })
    .catch(function() { Toast.show('Could not approve — check connection', 'err'); });
  },

  rejectUser: function(userId) {
    var token = Auth._session && Auth._session.access_token;
    fetch(SUPABASE_URL + '/rest/v1/platform_users?id=eq.' + encodeURIComponent(userId), {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'apikey': SUPABASE_ANON,
        'Authorization': 'Bearer ' + (token || SUPABASE_ANON),
      },
      body: JSON.stringify({ status: 'rejected' }),
    })
    .then(function(){
      try { if (typeof AuditLog !== 'undefined') AuditLog.record('USER_REJECTED', 'Rejected user: ' + userId); } catch(e) {}
      Toast.show('User rejected', 'warn');
      try { if (typeof Notifs !== 'undefined') Notifs.fetchPending(true); } catch(e) {}
    })
    .catch(function() { Toast.show('Could not reject — check connection', 'err'); });
  },

  /* ═══════════════════════════════════════════════════════
     UI TABS  (unchanged from before)
  ═══════════════════════════════════════════════════════ */
  showTab: function(tab) {
    var forms = ['login-form','signup-form','join-form'];
    var tabs  = ['ltab-in','ltab-up','ltab-join'];
    forms.forEach(function(f) {
      var el = Utils.get(f);
      if (el) { el.style.display = 'none'; el.classList.add('hidden'); }
    });
    tabs.forEach(function(t) {
      var el = Utils.get(t);
      if (el) {
        el.classList.remove('active');
        el.style.background = 'transparent';
        el.style.color = 'rgba(255,255,255,0.5)';
      }
    });
    ['login-err','signup-err','join-err'].forEach(function(e) {
      var el = Utils.get(e);
      if (el) { el.classList.add('hidden'); el.style.display = 'none'; }
    });
    var formMap = { 'in':'login-form', 'up':'signup-form', 'join':'join-form' };
    var tabMap  = { 'in':'ltab-in',    'up':'ltab-up',     'join':'ltab-join' };
    var showForm = Utils.get(formMap[tab]);
    var activeTab= Utils.get(tabMap[tab]);
    if (showForm) { showForm.style.display = 'block'; showForm.classList.remove('hidden'); }
    if (activeTab) {
      activeTab.classList.add('active');
      activeTab.style.background = '#D4A843';
      activeTab.style.color = '#07080D';
    }
  },

  togglePw: function(id) {
    var el = Utils.get(id);
    if (el) el.type = (el.type === 'password') ? 'text' : 'password';
  },

  /* ═══════════════════════════════════════════════════════
     HELPERS
  ═══════════════════════════════════════════════════════ */
  _err: function(id, msg) {
    var el = Utils.get(id);
    if (el) {
      el.innerHTML = msg;
      el.classList.remove('hidden');
      el.style.display = 'block';
    }
  },


  // URL of the post-confirmation landing page (works on any host)
  _confirmRedirect: function() {
    return location.origin + location.pathname.replace(/[^\/]*$/, '') + 'confirm.html';
  },

  _strongPw: function(pw) {
    return /[A-Z]/.test(pw) && /[a-z]/.test(pw) && /[0-9]/.test(pw);
  },

  /* Leaked-password check (Have I Been Pwned). Supabase's built-in version needs
     a paid plan, so the app checks new passwords itself. k-anonymity: only the
     first 5 hex chars of the SHA-1 hash leave the device. Resolves true if the
     password is known to be breached; fails open (false) if the check can't run. */
  PWNED_MSG: 'This password has appeared in a known data breach, so it isn\'t safe to use. Please choose a different one.',

  _pwnedPw: function(pw) {
    try {
      return crypto.subtle.digest('SHA-1', new TextEncoder().encode(pw))
        .then(function(buf) {
          var hash = Array.prototype.map.call(new Uint8Array(buf), function(b) {
            return ('0' + b.toString(16)).slice(-2);
          }).join('').toUpperCase();
          var suffix = hash.slice(5);
          return fetch('https://api.pwnedpasswords.com/range/' + hash.slice(0, 5), { headers: { 'Add-Padding': 'true' } })
            .then(function(r) { return r.ok ? r.text() : ''; })
            .then(function(body) {
              return body.split('\n').some(function(line) {
                var parts = line.trim().split(':');
                return parts[0] === suffix && Number(parts[1]) > 0; // padding rows have count 0
              });
            });
        })
        .catch(function() { return false; });
    } catch (e) {
      return Promise.resolve(false);
    }
  },

  /* ═══════════════════════════════════════════════════════
     SEND EMAIL via the send-email Edge Function (Brevo API).
     Only { type:'approved', userId } and { type:'support', ticketId };
     the server picks the recipient. Signup/reset emails are sent
     by Supabase Auth itself.
  ═══════════════════════════════════════════════════════ */
  _sendEmail: function(payload, fallbackCode) {
    var token = Auth._session && Auth._session.access_token;
    if (!token) return Promise.resolve({ sent: false, code: fallbackCode });
    return fetch(SUPABASE_EMAIL_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'apikey': SUPABASE_ANON, 'Authorization': 'Bearer ' + token },
      body: JSON.stringify(payload),
    })
    .then(function(res) { return res.json(); })
    .then(function(data) {
      if (data.success) return { sent: true };
      return { sent: false, code: fallbackCode };
    })
    .catch(function() {
      return { sent: false, code: fallbackCode };
    });
  },

  /* ═══════════════════════════════════════════════════════
     SESSION RESTORE — runs on app boot. Tries the stored
     Supabase session first (works across restarts on the
     SAME device); if the access token has expired, uses the
     refresh token to get a new one automatically.
  ═══════════════════════════════════════════════════════ */
  // Get a fresh access token with the refresh token. Shared by all callers so
  // only one refresh request is in flight at a time. Resolves with the session.
  refreshSession: function() {
    if (Auth._refreshing) return Auth._refreshing;
    var sess = Auth._session || Utils.storage.get('ssp_session');
    if (!sess || !sess.refresh_token) return Promise.resolve(sess);
    Auth._refreshing = fetch(SUPABASE_AUTH_URL + '/token?grant_type=refresh_token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'apikey': SUPABASE_ANON },
      body: JSON.stringify({ refresh_token: sess.refresh_token }),
    })
    .then(function(r){ return r.json().then(function(d){ return { ok: r.ok, status: r.status, data: d }; }); })
    .then(function(result) {
      // 429 = asked too often: not a refusal
      Auth._refreshRejected = !result.ok && result.status < 500 && result.status !== 429;
      if (!result.ok || !result.data.access_token) return Auth._session;
      Auth._session = {
        access_token:  result.data.access_token,
        refresh_token: result.data.refresh_token,
        expires_at:    Date.now() + (result.data.expires_in || 3600) * 1000,
      };
      Utils.storage.set('ssp_session', Auth._session);
      return Auth._session;
    })
    .then(function(s){ Auth._refreshing = null; return s; }, function(){ Auth._refreshing = null; return Auth._session; });
    return Auth._refreshing;
  },

  bootSync: function() {
    var sess = Utils.storage.get('ssp_session');
    if (!sess || !sess.access_token) return false;
    Auth._session = sess;

    // Used here before: open now, check the account in the background
    var saved = Auth._savedProfile();
    if (saved && (sess.refresh_token || Date.now() < sess.expires_at - 30000)) {
      Auth._enterApp(saved);
      Auth._verify();
      return true;
    }

    if (Date.now() < sess.expires_at - 30000) {
      Auth._loadProfileAndEnter();
      return true;
    }

    // Expired — try to refresh silently
    if (sess.refresh_token) {
      fetch(SUPABASE_AUTH_URL + '/token?grant_type=refresh_token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'apikey': SUPABASE_ANON },
        body: JSON.stringify({ refresh_token: sess.refresh_token }),
      })
      .then(function(r){ return r.json().catch(function(){ return {}; }).then(function(d){ return { ok: r.ok, status: r.status, data: d }; }); })
      .then(function(result) {
        // Server trouble is not a rejected sign-in: keep it and open offline
        if (result.status >= 500) { Auth._offlineEnter(); return; }
        if (!result.ok || !result.data.access_token) {
          Auth._backToLogin('🔒 Your session has expired. Please sign in again.');
          return;
        }
        Auth._session = {
          access_token:  result.data.access_token,
          refresh_token: result.data.refresh_token,
          expires_at:    Date.now() + (result.data.expires_in || 3600) * 1000,
        };
        Utils.storage.set('ssp_session', Auth._session);
        Auth._loadProfileAndEnter();
      })
      // No connection: keep the saved sign-in (renewed once back online)
      .catch(function() { Auth._offlineEnter(); });
      return true; // tell App we're attempting a restore (async)
    }

    Utils.storage.del('ssp_session');
    return false;
  },
};
