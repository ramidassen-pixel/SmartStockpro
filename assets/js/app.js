/* === app.js === */
var UI = {
  toggleNotifPanel: function() {
    var p = Utils.get('notif-panel');
    if (!p) return;
    if (p.classList.contains('hidden')) { Notifs.check(); p.classList.remove('hidden'); }
    else p.classList.add('hidden');
  },
  applyTheme: function(theme) {
    document.documentElement.setAttribute('data-theme', theme || 'dark');
    var mc = document.querySelector('meta[name="theme-color"]');
    if (mc) mc.content = theme === 'light' ? '#f2f3f8' : '#070A12';
    // Top-bar theme button shows what you switch TO
    var tb = document.getElementById('theme-btn');
    if (tb && typeof Icons !== 'undefined') tb.innerHTML = Icons.svg(theme === 'light' ? 'moon' : 'sun', 19);
  },
  closeSidebar: function() {},
};

var App = {
  _hide: function(id) {
    var el = document.getElementById(id);
    if (el) { el.style.display = 'none'; el.classList.add('hidden'); }
  },
  _show: function(id, disp) {
    var el = document.getElementById(id);
    if (el) { el.style.display = disp || 'block'; el.classList.remove('hidden'); }
  },

  showLogin: function() {
    App._hide('loader');
    App._hide('app-shell');
    App._show('login-screen', 'flex');
    try { UI.applyTheme(DB.getSettings().theme || 'dark'); } catch(e) {}
  },

  showShell: function() {
    App._hide('loader');
    App._hide('login-screen');
    App._show('app-shell', 'flex');
    try {
      var user = Auth.currentUser || {};
      var s    = DB.getSettings();
      UI.applyTheme(s.theme || 'dark');
      var bn = document.getElementById('tb-biz-name');
      if (bn) bn.textContent = s.bizName || 'SmartStock Pro';
      var bs = document.getElementById('tb-biz-sub');
      if (bs) bs.textContent = s.bizPhone || s.bizAddress || 'Business Manager';
      var av = document.getElementById('tb-avatar');
      if (av && user.name) av.textContent = user.name[0].toUpperCase();
      if (s.bizLogo && typeof Settings !== 'undefined') Settings._applyBizLogo(s.bizLogo);
      if (user.photo && typeof Settings !== 'undefined') Settings._applyUserPhoto(user.photo, user);
      if (typeof Sidebar !== 'undefined') Sidebar.syncBrand();
      try { Notifs.check(); } catch(e2) {}
      try { TeamAlerts.fetch(); } catch(e4) {}   // bell + ringtone for what the team does
      try { TeamAlerts.syncPush(); } catch(e5) {}   // alerts while the app is closed
      if (typeof SuperAdmin !== 'undefined') { SuperAdmin._isAdmin = null; SuperAdmin.check(); }   // shows Platform Admin in More for the platform owner
      // Opened from the "Review in Team & Access" link in a join-request email
      var startPage = 'dashboard';
      if (location.hash === '#usermgmt') {
        startPage = 'usermgmt';
        try { history.replaceState(null, '', location.pathname + location.search); } catch(e3) {}
      }
      Router.go(startPage);
    } catch(e) { console.error('showShell:', e); Router.go('dashboard'); }
    // Opened from a computer's "Scan receipt with phone" QR code
    if (typeof ReceiptScan !== 'undefined') setTimeout(function() { try { ReceiptScan.phoneCheck(); } catch(e) {} }, 600);
  },

  boot: function() {
    // A password-reset link that landed on the main page: hand it to the reset page
    if (/(^|[#&])type=recovery(&|$)/.test(location.hash || '')) {
      location.replace('reset.html' + location.hash);
      return;
    }
    try { DB.load(); } catch(e) { console.error('DB:', e); }
    var attemptingRestore = false;
    try { attemptingRestore = Auth.bootSync(); } catch(e) { console.error('session:', e); }
    // Auth.bootSync() either:
    //  - returns false (no/invalid stored session) → show login now, or
    //  - returns true and asynchronously calls App.showShell() itself once
    //    the session is validated/refreshed and the profile is loaded.
    if (!attemptingRestore) App.showLogin();
  },
};
