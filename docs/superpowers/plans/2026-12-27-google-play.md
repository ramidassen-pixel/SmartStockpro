# Google Play: build plan

Design: `docs/superpowers/specs/2026-12-27-google-play-design.md`

- [x] `tests/play-app.mjs`: detection (address, referrer, neither) and the Plan page in both versions. See it fail.
- [x] `assets/js/playapp.js`, loaded first in `index.html`; add to `sw.js`; bump `CACHE`.
- [x] `modules/billing/billing.js`, `modules/settings/more.js`: Play wording.
- [x] `android/`: Gradle project, icons, `.gitignore` for keys and build output.
- [x] `docs/google-play/`: listing, data safety answers, owner's steps, graphics.
- [x] Run all tests; check both versions in the browser with made-up data.
- [x] With the owner's OK: install Android build tools, create the signing key, build the `.aab`, check it (trying it on a phone is still to do).
- [ ] With the owner's OK: merge, publish `assetlinks.json`.
