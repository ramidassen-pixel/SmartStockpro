# SmartStock Pro on Google Play

The Android app in `android/` opens the live website full screen. **Normal releases need no upload**: publish
the website as usual. Upload a new Android version only when something in `android/` changes, or once a year
when Google raises the Android version apps must target.

| | |
|---|---|
| Package name | `com.smartstockpro.app` (can never change after the first upload) |
| Opens | `https://ramidassen-pixel.github.io/SmartStockpro/?app=play` |
| Privacy policy | `https://ramidassen-pixel.github.io/SmartStockpro/privacy.html` |
| Account deletion | `https://ramidassen-pixel.github.io/SmartStockpro/privacy.html#delete` |

## Rule to keep
The Play version must not show plan prices, a Mobile Money number, a payment form or a link to one.
`assets/js/playapp.js` recognises the Play version and `tests/play-app.mjs` checks the rule.

## Owner's steps
1. Open a developer account at `play.google.com/console` (one-time fee, ID check).
2. Create the app: name "SmartStock Pro", App, Free. "Free" is right: nothing is sold inside the app.
3. Fill in the listing from `listing.md` and the forms from `data-safety.md`.
4. Internal testing: upload the `.aab` and install it on your own phone.
5. App integrity > App signing: copy the **SHA-256 of the app signing key**. It goes into `assetlinks.json`
   next to the upload key's (already in `docs/google-play/assetlinks.json`), published at
   `https://ramidassen-pixel.github.io/.well-known/assetlinks.json`. Without it a browser bar shows at the top of the app.
6. Closed testing: at least 12 testers, opted in for 14 days in a row (personal accounts created after 13 Nov 2023).
7. Apply for production access.

Google's reviewers must be able to sign in. Under **App access**, give them an account for a separate test shop
with made-up data, never a real shop. Create it with email and password, not Google or Facebook.

## Signing key
Kept in `Documents/SmartStockPro-signing-key` on the owner's computer, with its details in `android/keystore.properties`.
Neither is ever committed.
Back up both. If the upload key is lost, ask Google for a reset in Play Console.

## Build
```
cd android
./gradlew bundleRelease     # needs android/local.properties with sdk.dir=C:/Users/<you>/Android/Sdk
                            # app/build/outputs/bundle/release/app-release.aab
```
Raise `versionCode` in `android/app/build.gradle` for every upload.
