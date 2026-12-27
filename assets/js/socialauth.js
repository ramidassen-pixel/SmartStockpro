/* === socialauth.js ===
   Sign in / sign up with Google or Facebook, through Supabase Auth (PKCE flow).
   Supabase itself connects a Google/Facebook account to an existing account with the
   same verified email, so that person lands in the business they already have. Someone
   new has no business details yet: choose() asks whether to create or join one. */
var SocialAuth = {
  NAMES: { google: 'Google', facebook: 'Facebook' },
  LOGOS: {
    google: '<svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>',
    facebook: '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path fill="#fff" d="M24 12.07C24 5.4 18.63 0 12 0S0 5.4 0 12.07C0 18.1 4.39 23.1 10.13 24v-8.44H7.08v-3.49h3.05V9.41c0-3.02 1.79-4.69 4.53-4.69 1.31 0 2.68.24 2.68.24v2.97h-1.51c-1.49 0-1.96.93-1.96 1.89v2.25h3.33l-.53 3.49h-2.8V24C19.61 23.1 24 18.1 24 12.07z"/></svg>',
  },
  _on: [],         // providers switched on in Supabase
  _tab: 'in',      // sign-in tab in use: New Biz / Join Team answer the first question already

  // ── Buttons ─────────────────────────────────────────────────────────────
  // Ask Supabase which providers are switched on, so no button is ever a dead end
  paint: function() {
    if (!window.crypto || !crypto.subtle) return;   // PKCE needs https (or localhost)
    fetch(SUPABASE_AUTH_URL + '/settings', { headers: { 'apikey': SUPABASE_ANON } })
      .then(function(r) { return r.ok ? r.json() : {}; })
      .then(function(d) {
        SocialAuth._on = Object.keys(SocialAuth.NAMES).filter(function(p) { return !!(d.external && d.external[p] === true); });
        SocialAuth._draw();
      })
      .catch(function() { /* offline: email and password only */ });
  },
  _draw: function() {
    var box = Utils.get('social-auth');
    if (!box) return;
    box.classList.toggle('hidden', !this._on.length);
    box.innerHTML = !this._on.length ? '' : '<div class="sa-btns">' + this._on.map(function(p) {
      return '<button type="button" class="sa-btn sa-' + p + '" onclick="SocialAuth.start(\'' + p + '\')">' + SocialAuth.LOGOS[p] + '<span>Continue with ' + SocialAuth.NAMES[p] + '</span></button>';
    }).join('') + '</div><div class="sa-or"><span>or</span></div>';
  },
  // Below the short sign-in form; above the long sign-up forms, where it would not be seen
  onTab: function(tab) {
    this._tab = tab;
    var box = Utils.get('social-auth');
    if (box) box.classList.toggle('sa-top', tab !== 'in');
  },

  // ── Going to Google / Facebook ──────────────────────────────────────────
  _b64: function(bytes) {
    return btoa(String.fromCharCode.apply(null, bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  },
  // The app's own address, on the live site and in a local preview alike
  _returnTo: function() { return location.origin + location.pathname.replace(/[^\/]*$/, ''); },

  _going: false,
  start: function(provider) {
    if (this._going) return;
    this._going = true;
    var verifier = this._b64(crypto.getRandomValues(new Uint8Array(48)));
    crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)).then(function(hash) {
      Utils.storage.set('ssp_oauth', { v: verifier, p: provider, tab: SocialAuth._tab });
      location.assign(SUPABASE_AUTH_URL + '/authorize?provider=' + provider
        + '&redirect_to=' + encodeURIComponent(SocialAuth._returnTo())
        + '&code_challenge=' + SocialAuth._b64(new Uint8Array(hash)) + '&code_challenge_method=s256'
        + (provider === 'google' ? '&prompt=select_account' : ''));   // shared shop phones: always ask which account
    }).catch(function() {
      SocialAuth._going = false;
      Auth._err('login-err', '❌ This browser could not start the sign-in. Please use your email and password.');
    });
  },

  // ── Coming back ─────────────────────────────────────────────────────────
  // Called at app start. True = finishing the sign-in (async); false = carry on as normal.
  finish: function() {
    var q = new URLSearchParams(location.search), h = new URLSearchParams((location.hash || '').replace(/^#/, ''));
    var get = function(k) { return q.get(k) || h.get(k) || ''; };
    var pend = Utils.storage.get('ssp_oauth'), code = q.get('code');
    var failed = pend && (get('error') || get('error_code'));
    if (!code && !failed) return false;

    Utils.storage.del('ssp_oauth');
    // The one-time code must not stay in the address bar or the history
    try { history.replaceState(null, '', location.pathname); } catch(e) {}
    var name = (pend && this.NAMES[pend.p]) || 'Google or Facebook';
    if (failed) return this._stop(this._why(name, get('error'), get('error_code'), get('error_description')));
    if (!pend) return this._stop('⚠️ That sign-in was not finished on this device. Please try again.');
    this._tab = pend.tab || 'in';

    fetch(SUPABASE_AUTH_URL + '/token?grant_type=pkce', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'apikey': SUPABASE_ANON },
      body: JSON.stringify({ auth_code: code, code_verifier: pend.v }),
    })
    .then(function(r) { return r.json().catch(function() { return {}; }).then(function(d) { return { ok: r.ok, data: d }; }); })
    .then(function(res) {
      if (!res.ok || !res.data.access_token) {
        Auth._backToLogin('❌ ' + name + ' sign-in could not be completed. Please try again.', true);
        return;
      }
      Auth._session = {
        access_token:  res.data.access_token,
        refresh_token: res.data.refresh_token,
        expires_at:    Date.now() + (res.data.expires_in || 3600) * 1000,
      };
      Utils.storage.set('ssp_session', Auth._session);
      Auth._loadProfileAndEnter();
    })
    .catch(function() {
      Auth._backToLogin('❌ No connection. Please check your internet and try ' + name + ' again.', true);
    });
    return true;
  },
  // Shown by App.boot on the sign-in screen (not at all if this device is still signed in)
  _stop: function(msg) {
    try { if (!Utils.storage.get('ssp_session')) sessionStorage.setItem('ssp_login_msg', msg); } catch(e) {}
    return false;
  },
  _noEmail: function(name) {
    return '⚠️ Your ' + name + ' account did not share an email address, and SmartStock Pro needs one. Add an email to your ' + name + ' account and allow it when asked, or sign up with your email and a password.';
  },
  // Only fixed wording: the text in the address can be written by anyone
  _why: function(name, err, code, desc) {
    desc = String(desc).toLowerCase();
    if (code === 'provider_email_needs_verification' || desc.indexOf('unverified email') >= 0)
      return '📧 Your ' + name + ' email is not verified yet. We sent you a confirmation email: open the link in it, then try again.';
    if (desc.indexOf('email') >= 0 && desc.indexOf('external provider') >= 0)
      return this._noEmail(name);
    if (code === 'user_banned') return '🚫 This account has been blocked. Contact SmartStock Pro support.';
    if (code === 'bad_oauth_state' || code === 'flow_state_expired' || code === 'flow_state_not_found' || code === 'otp_expired')
      return '⌛ That sign-in took too long. Please try again.';
    if (err === 'access_denied') return 'ℹ️ ' + name + ' sign-in was cancelled. Try again, or use your email and password.';
    return '❌ ' + name + ' sign-in did not work. Please try again, or use your email and password.';
  },

  // ── First time here: create a business or join one ──────────────────────
  // Shown to anyone signed in without a profile. An email sign-up that was
  // interrupted gets its own details filled in.
  choose: function(su) {
    var meta = (su && su.user_metadata) || {}, email = (su && su.email) || '';
    if (!email) { Auth._backToLogin(this._noEmail('Google or Facebook')); return; }
    this.close();
    var div = document.createElement('div');
    div.id = 'sa-finish';
    div.innerHTML = '<div class="sa-card">'
      + '<div class="sa-title">Welcome to SmartStock Pro</div>'
      + '<div class="sa-sub">You are signed in as <strong id="sa-email"></strong>.<br>What would you like to do?</div>'
      + '<div class="sa-pick" role="group" aria-label="What would you like to do?">'
      + '<button type="button" id="sa-new" onclick="SocialAuth.pick(false)"><b>Create a business</b><span>I own or run the shop</span></button>'
      + '<button type="button" id="sa-join" onclick="SocialAuth.pick(true)"><b>Join a business</b><span>I work for the shop</span></button></div>'
      + '<form id="sa-form" class="hidden" onsubmit="SocialAuth.submit();return false">'
      + '<div id="sa-err" class="form-err hidden" role="alert"></div>'
      + '<p class="sa-note" id="sa-note"></p>'
      + '<div class="fg"><label class="fl" for="sa-biz">Business Name *</label><input class="fi" id="sa-biz" maxlength="120" autocomplete="organization"></div>'
      + '<div class="fg"><label class="fl" for="sa-name">Your Full Name *</label><input class="fi" id="sa-name" maxlength="120" autocomplete="name" placeholder="Full name"></div>'
      + '<div class="fg"><label class="fl" for="sa-phone">Phone Number *</label><input class="fi" id="sa-phone" type="tel" maxlength="40" autocomplete="tel" placeholder="+231 77 000 000"></div>'
      + '<button class="btn-primary btn-full" id="sa-go" type="submit"></button></form>'
      + '<button type="button" class="sa-leave" onclick="Auth._leavePending()">← Use a different account</button>'
      + '</div>';
    Utils.get('login-screen').appendChild(div);
    Utils.get('sa-email').textContent = email;
    // defaultValue: filled in, but not counted as typing (see busy() in boot.js)
    Utils.get('sa-biz').defaultValue   = meta.business_name || '';
    Utils.get('sa-name').defaultValue  = meta.name || meta.full_name || '';
    Utils.get('sa-phone').defaultValue = meta.phone || '';
    Auth._loginDone();
    App._hide('loader');
    App._hide('app-shell');
    App._show('login-screen', 'flex');
    if (this._tab === 'join' || (meta.role && meta.role !== 'primary_admin')) this.pick(true);
    else if (this._tab === 'up' || meta.role) this.pick(false);
  },
  close: function() { var el = Utils.get('sa-finish'); if (el) el.remove(); },

  _join: false,
  pick: function(join) {
    this._join = join;
    Utils.get('sa-new').setAttribute('aria-pressed', String(!join));
    Utils.get('sa-join').setAttribute('aria-pressed', String(join));
    Utils.get('sa-form').classList.remove('hidden');
    this._say('');
    Utils.get('sa-biz').placeholder = join ? 'Exact business name' : 'e.g. Rock Stone';
    Utils.get('sa-note').textContent = join
      ? 'Enter the exact name your employer registered. The owner must approve you before you can start.'
      : 'You will be the Primary Admin of this business.';
    Utils.get('sa-go').textContent = join ? 'Request to join' : 'Create business';
  },
  _say: function(msg) {
    var el = Utils.get('sa-err');
    el.textContent = msg;
    el.classList.toggle('hidden', !msg);
  },

  _busy: false,
  submit: function() {
    if (this._busy) return;
    var self = this, btn = Utils.get('sa-go'), label = btn.textContent, join = this._join;
    var biz = Utils.val('sa-biz').trim(), name = Utils.val('sa-name').trim(), phone = Utils.val('sa-phone').trim();
    if (!biz)   { this._say('Enter the business name.'); return; }
    if (!name)  { this._say('Enter your full name.'); return; }
    if (!phone) { this._say('Enter your phone number.'); return; }
    this._busy = true;
    btn.disabled = true; btn.textContent = 'Please wait…';
    this._say('');
    // This screen may have been open for a long time
    var fresh = Date.now() < Auth._session.expires_at - 30000 ? Promise.resolve() : Auth.refreshSession();
    fresh.then(function() {
      return fetch(SUPABASE_URL + '/rest/v1/rpc/finish_signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'apikey': SUPABASE_ANON, 'Authorization': 'Bearer ' + Auth._session.access_token },
        body: JSON.stringify({ p_join: join, p_business: biz, p_name: name, p_phone: phone }),
      });
    })
    .then(function(r) { if (!r.ok) throw new Error('finish_signup ' + r.status); return r.json(); })
    .then(function(res) {
      self._done(btn, label);
      if (res === 'no_business') {
        self._say('No business named "' + biz + '" was found. Ask the owner for the exact business name.');
        return;
      }
      self.close();
      App._hide('login-screen');
      App._show('loader', 'flex');
      Auth._loadProfileAndEnter();   // joining: shows "Awaiting Approval" and emails the owner
    })
    .catch(function() {
      self._done(btn, label);
      self._say(navigator.onLine === false ? 'No connection. Try again when you are online.' : 'We could not save that. Please try again in a moment.');
    });
  },
  _done: function(btn, label) { this._busy = false; btn.disabled = false; btn.textContent = label; },

  // ── Screens that ask for the account password ───────────────────────────
  // Someone who only ever used Google/Facebook has none: say how to set one.
  pwHint: function() {
    var list;
    try {
      var p = Auth._session.access_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      while (p.length % 4) p += '=';
      list = JSON.parse(atob(p)).app_metadata.providers;
    } catch(e) {}
    if (!Array.isArray(list) || !list.length || list.indexOf('email') >= 0) return '';
    return '<div class="pv-hint">You sign in with ' + list.map(function(x) { return SocialAuth.NAMES[x] || 'another service'; }).join(' / ')
      + '. If you have never set a SmartStock password, <a href="forgot.html" onclick="SocialAuth.toForgot()" style="color:var(--g);font-weight:700">set one by email</a> first.</div>';
  },
  toForgot: function() { try { sessionStorage.setItem('ssp_forgot_email', (Auth.currentUser || {}).email || ''); } catch(e) {} },
};

// Back button from Google/Facebook: the page returns as it was left
window.addEventListener('pageshow', function() { SocialAuth._going = false; });
