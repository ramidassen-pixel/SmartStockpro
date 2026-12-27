(function() {
  function showError(msg) {
    var loader = document.getElementById('loader');
    if (!loader) return;
    loader.innerHTML = '<div style="display:flex;flex-direction:column;align-items:center;justify-content:center;height:100%;padding:30px;text-align:center">'
      + '<div style="font-size:48px;margin-bottom:16px">⚠️</div>'
      + '<div style="color:#FF4D6A;font-size:16px;font-weight:700;margin-bottom:12px">App Error</div>'
      + '<div style="color:#aaa;font-size:12px;max-width:280px;line-height:1.7">' + msg + '</div>'
      + '<button onclick="location.reload()" style="margin-top:24px;background:#D4A843;color:#07080D;border:none;padding:14px 32px;border-radius:12px;font-size:14px;font-weight:800;cursor:pointer">↻ Reload</button>'
      + '</div>';
  }
  function start() {
    try {
      if (typeof DB  === 'undefined') { showError('DB missing. Clear cache and reload.'); return; }
      if (typeof App === 'undefined') { showError('App missing. Clear cache and reload.'); return; }
      App.boot();
    } catch(e) { showError((e && e.message) ? e.message : String(e)); }
  }
  // As soon as the page is ready (after the side menu and icons, which wait for the same event)
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();

  // In the middle of something a reload would lose: a form, a print preview, typing
  function busy() {
    var a = document.activeElement;
    return !!document.querySelector('#modal-overlay:not(.hidden), [id$="-frame-overlay"]')
      || !!(a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName))
      || Array.prototype.some.call(document.querySelectorAll('.page.active input, .page.active textarea, #login-screen input'), function(i) { return i.value !== i.defaultValue; });
  }
  if ('serviceWorker' in navigator) {
    // When a new app version takes over, reload once so this device runs the new code.
    // If someone is busy, wait until they have finished and left the app.
    var reloaded = false;
    var update = function() {
      if (reloaded) return;
      if (!busy()) { reloaded = true; location.reload(); return; }
      document.addEventListener('visibilitychange', function() {
        if (document.visibilityState === 'hidden' && !busy() && !reloaded) { reloaded = true; location.reload(); }
      });
    };
    SWState.onchange = update;
    if (SWState.changed) update();
    window.addEventListener('load', function() {
      navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(function(reg) {
        // Check for a new version whenever the app is brought back to the front
        document.addEventListener('visibilitychange', function() {
          if (document.visibilityState === 'visible') reg.update().catch(function(){});
        });
      }).catch(function(){});
    });
  }
})();
