# SmartStock Pro on Google Play

**Why:** shops should be able to find, trust and install SmartStock Pro from the Play Store.
**Approved in chat:** 27 December 2026 (approach and scope below).

## Approaches
- **Wrap the live app (picked).** A Trusted Web Activity: a small Android app that opens the live site full screen. Website releases reach Play users without a new upload.
- Pack the files inside the app. Every change needs an upload and a review.
- Rebuild for Android. Months of work and a second app to maintain.

## What we build
1. **Play version knows it is the Play version.** The Android app opens `/SmartStockpro/?app=play`. The page also recognises the app by its referrer, `android-app://com.smartstockpro.app`. The mark lives in `sessionStorage`, never `localStorage`: the Android app shares its storage with Chrome, and the normal website must not change.
2. **No plan payments in the Play version.** Google's Payments policy does not allow plans to be sold there by Mobile Money. The Plan page shows the plan and "Go to our website to upgrade", as plain text. No prices, MoMo number, payment form, payment history or link. The platform owner still sees payments to confirm.
3. **Android project** in `android/`: package `com.smartstockpro.app` (my call; permanent after the first upload), targets Android 16 (API 36), notifications passed to the app.
4. **Proof of ownership.** `/.well-known/assetlinks.json` must be at the root of `ramidassen-pixel.github.io`, so it needs a separate public repository with that name. It lists two fingerprints: our upload key and Google Play's own signing key.
5. **Store listing** in `docs/google-play/`: texts, data safety answers, graphics, and the steps only the owner can do.

Already live: privacy policy and deletion steps at `/SmartStockpro/privacy.html#delete`.

## Not included
Google Play Billing, an iPhone app, a custom web address, any change to the normal website.

## Must not happen
- A payment form or price showing in the Play version.
- The normal website losing its payment form.
- The signing key or its password reaching git.
