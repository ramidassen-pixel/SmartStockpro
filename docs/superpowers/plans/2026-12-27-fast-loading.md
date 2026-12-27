# Fast Loading Implementation Plan

**Goal:** the app opens at once on refresh and never sticks on the logo.
**Architecture:** optimistic open in `auth.js`, checked in the background; service worker serves
precached files first. Plain scripts, no build step.
**Spec:** `docs/superpowers/specs/2026-12-27-fast-loading-design.md`

## Review Focus
- Saved profile belongs to someone else → must not open from it.
- Expired session, refused by the server → sign-in screen, unsynced changes kept.
- Suspended while a page is open → out, with no reload loop.
- Brand-new business with no sales → placeholders go away after the first sync.
- Script listed in `index.html` but not in `sw.js` → test fails.

## Tasks (test: `node tests/startup.mjs`)
- [x] 1. `auth.js`: `_savedProfile()`, `_verify()`, `_recheck()`, `_applyProfile(row)`, `_opened`
- [x] 2. `router.js` / `app.js`: remember page as `ssp_page` `{u, p}`
- [x] 3. `database.js` `_fresh`, router placeholders, slow notice in `index.html`, `boot.js` without the timer
- [x] 4. `sw.js`: precached files cache-first, everything else network-first, version bump
- [x] 5. Browser check: refresh, slow, offline
