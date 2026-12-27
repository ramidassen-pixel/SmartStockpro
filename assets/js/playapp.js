/* === playapp.js ===
   Is this page running inside the Google Play app?
   Google does not allow plans to be sold there by Mobile Money, so the Plan page shows no prices
   and no payment form in that version. The website is not affected.
   Kept in sessionStorage on purpose: the Android app shares localStorage with Chrome. */
var PlayApp = {
  KEY: 'ssp_play_app',
  PACKAGE: 'com.smartstockpro.app',   // same as applicationId in android/app/build.gradle

  _on: false,
  init: function() {
    var here = false;
    try { here = new URLSearchParams(location.search).get('app') === 'play'; } catch (e) {}
    // Opening an email link in the app has no ?app=play, but Android names the app as the referrer
    if (/^android-app:\/\/([^\/?#]+)/.test(document.referrer || '') && RegExp.$1 === this.PACKAGE) here = true;
    try {
      if (here) sessionStorage.setItem(this.KEY, '1');
      else here = sessionStorage.getItem(this.KEY) === '1';
    } catch (e) {}
    this._on = here;
  },
  active: function() { return this._on; },
};
PlayApp.init();
