const CACHE = 'ssp-v6.68';
const ASSETS = [
  './',
  'index.html',
  'confirm.html',
  'reset.html',
  'forgot.html',
  'scan.html',
  'assets/css/variables.css',
  'assets/css/reset.css',
  'assets/css/layout.css',
  'assets/css/components.css',
  'assets/css/pages.css',
  'assets/css/responsive.css',
  'assets/css/desktop.css',
  'assets/js/icons.js',
  'assets/js/sidebar.js',
  'assets/js/privacy.js',
  'assets/js/utils.js',
  'assets/js/qr.js',
  'assets/js/database.js',
  'assets/js/auth.js',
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
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE && k !== 'ssp-push').map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
// Team activity pushed by the server (supabase/functions/team-push), also when the app is closed.
// One alert only: if the app is on screen, or already told the person about it in the
// background, it is left at that.
self.addEventListener('push', e => {
  let m = {};
  try { m = e.data.json(); } catch (err) {}
  e.waitUntil(showPush(m));
});
async function showPush(m) {
  const tag = 'team-activity';
  const pages = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const seen = await Promise.all(pages.map(p => askPage(p, m)));
  // So the app doesn't ring for it again when it is opened
  try { await (await caches.open('ssp-push')).put('push-last', new Response(JSON.stringify({ id: m.id, biz: m.biz }))); } catch (err) {}
  const opts = { icon: 'pwa/icon-192.png', tag };
  if (seen.includes(true)) {
    // iPhones cancel the subscription of an app that shows nothing for a push: show it silently and take it away
    const ua = self.navigator.userAgent;
    if (!/applewebkit/i.test(ua) || /chrome|android/i.test(ua)) return;
    await self.registration.showNotification(m.title || 'Team activity', { ...opts, tag: 'team-activity-quiet', body: m.body || '', silent: true });
    (await self.registration.getNotifications({ tag: 'team-activity-quiet' })).forEach(n => n.close());
    return;
  }
  // Add to an alert that is still waiting to be read
  const waiting = (await self.registration.getNotifications({ tag })).reduce((n, x) => n + ((x.data && x.data.n) || 0), 0);
  const n = (m.n || 1) + waiting;
  await self.registration.showNotification((m.title || 'New team activity') + (n > 1 ? ' (+' + (n - 1) + ' more)' : ''),
    { ...opts, body: m.body || '', renotify: true, vibrate: [200, 100, 200, 100, 400], data: { n } });
}
// Is this open page dealing with it, or has it already? (no answer = no)
function askPage(page, m) {
  return new Promise(done => {
    const ch = new MessageChannel();
    ch.port1.onmessage = ev => done(!!(ev.data && ev.data.seen));
    setTimeout(() => done(false), 1000);
    page.postMessage({ type: 'team-push', id: m.id, biz: m.biz }, [ch.port2]);
  });
}
// Tapping a team-activity pop-up brings the app to the front
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then(list =>
    list.length ? list[0].focus() : self.clients.openWindow('./')));
});
// Network-first: when online, always use the newest files (so every device runs the
// same version); fall back to the cached copy only when offline.
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  if (new URL(e.request.url).origin !== self.location.origin) return; // never touch Supabase/API calls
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
