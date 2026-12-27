// Change this on EVERY release: devices open the app from their saved copy and only
// fetch new files when this file changes.
const CACHE = 'ssp-v6.92';
const ASSETS = [
  './',
  'index.html',
  'confirm.html',
  'reset.html',
  'forgot.html',
  'scan.html',
  'privacy.html',
  'assets/css/variables.css',
  'assets/css/reset.css',
  'assets/css/layout.css',
  'assets/css/components.css',
  'assets/css/pages.css',
  'assets/css/responsive.css',
  'assets/css/desktop.css',
  'assets/js/playapp.js',
  'assets/js/icons.js',
  'assets/js/sidebar.js',
  'assets/js/privacy.js',
  'assets/js/staffmode.js',
  'assets/js/utils.js',
  'assets/js/qr.js',
  'assets/js/database.js',
  'assets/js/auth.js',
  'assets/js/socialauth.js',
  'assets/js/quickcreate.js',
  'assets/js/router.js',
  'assets/js/notifications.js',
  'assets/js/teamalerts.js',
  'assets/js/charts.js',
  'assets/js/app.js',
  'assets/js/rbac.js',
  'assets/js/platform.js',
  'modules/dashboard/dashboard.js',
  'modules/products/products.js',
  'modules/products/shortages.js',
  'modules/sales/sales.js',
  'modules/sales/sales-methods.js',
  'modules/sales/pay-methods.js',
  'modules/sales/receipt-scan.js',
  'modules/customers/customers.js',
  'modules/suppliers/suppliers.js',
  'modules/suppliers/supply.js',
  'modules/expenses/expenses.js',
  'modules/expenses/allocations.js',
  'modules/salary/salary.js',
  'modules/finance/finance.js',
  'modules/reports/reports.js',
  'modules/quotations/quotations.js',
  'modules/billing/billing.js',
  'modules/ai/ai.js',
  'modules/settings/settings.js',
  'assets/js/globalsearch.js',
  'modules/settings/more.js',
  'modules/usermgmt/usermgmt.js',
  'modules/closing/closing.js',
  'modules/support/support.js',
  'modules/settings/backup.js',
  'modules/products/stock.js',
  'modules/products/locations.js',
  'modules/finance/cash.js',
  'modules/suppliers/shipments.js',
  'modules/reports/bizreports.js',
  'assets/js/install.js',
  'assets/js/boot.js',
  'pwa/manifest.json',
  'pwa/icon-192.png',
  'pwa/icon-512.png'
];
self.addEventListener('install', e => {
  // cache: 'reload' bypasses the browser HTTP cache so a new version never precaches stale files
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
// Tapping a team-activity pop-up brings the app to the front
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then(list =>
    list.length ? list[0].focus() : self.clients.openWindow('./')));
});
// The app's own files open from the saved copy: instant on any connection, and always one
// complete version. Everything else is network-first, with the saved copy when offline.
// On localhost the server always comes first, so a preview shows the latest edits.
const APP = new Set(ASSETS.map(u => new URL(u, self.location).pathname));
const LOCAL = ['localhost', '127.0.0.1'].includes(self.location.hostname);
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  if (url.origin !== self.location.origin) return; // never touch Supabase/API calls
  if (!LOCAL && APP.has(url.pathname)) {
    e.respondWith(caches.open(CACHE).then(c => c.match(e.request, { ignoreSearch: true })).then(hit => hit || fetch(e.request)));
    return;
  }
  e.respondWith(
    fetch(e.request, { cache: 'no-cache' }).then(res => {
      if (res && res.status === 200 && res.type === 'basic') {
        const clone = res.clone();
        caches.open(CACHE).then(c => c.put(e.request, clone));
      }
      return res;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(cached =>
      cached || (e.request.mode === 'navigate' ? caches.match('index.html') : undefined)
    ))
  );
});
