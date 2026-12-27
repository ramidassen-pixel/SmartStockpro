# Turn on Google and Facebook sign-in

The buttons appear by themselves once a provider is switched on in Supabase (step 3).
Keep client secrets private: paste them only into the Supabase dashboard.

**Order matters:** 1) apply the database migration `20261227090000_social_sign_up.sql`,
2) merge the app update, 3) only then switch a provider on. If a provider is switched on
before the migration, every new Google/Facebook user becomes the owner of an empty business.

**Callback URL** (needed at Google and at Meta):

```
https://ovbtqkpvhivqnnxojjwu.supabase.co/auth/v1/callback
```

## 1. Google

1. Open <https://console.cloud.google.com>, create a project called `SmartStock Pro`.
2. Go to **Google Auth Platform** and press **Get started**. App name `SmartStock Pro`, your support email, audience **External**.
3. **Clients → Create client → Web application**.
   - Authorized JavaScript origins: `https://ramidassen-pixel.github.io`
   - Authorized redirect URIs: the callback URL above
4. Copy the **Client ID** and **Client secret**.
5. **Audience → Publish app**. Until then, only people listed under "Test users" can sign in.

## 2. Facebook

1. Open <https://developers.facebook.com>, **My Apps → Create App**, use case **Authenticate and request data from users with Facebook Login**.
2. **Use cases → Authentication and account creation → Edit**: `email` and `public_profile` must both be added. If `email` is missing, press **Add**.
3. **Facebook Login → Settings → Valid OAuth Redirect URIs**: the callback URL above. Save.
4. **App settings → Basic**: copy the **App ID** and **App secret**. Fill in the app icon, a privacy policy URL and data deletion instructions (Meta needs them before the app can go Live).
5. Switch the app to **Live**. Until then, only people under **App roles** can sign in.

## 3. Supabase

In the project dashboard, **Authentication**:

1. **URL Configuration → Redirect URLs**: make sure these are listed.
   - `https://ramidassen-pixel.github.io/SmartStockpro/**`
   - `http://localhost:8766/**` (only if you preview at `localhost`; `127.0.0.1` already works)
2. **Sign In / Providers → Google**: switch on, paste the Client ID and secret, save.
3. **Sign In / Providers → Facebook**: switch on, paste the App ID and secret, save.
   Leave "Allow users without an email" **off**: the app needs an email address.

## 4. Try it

1. Sign in with Google using an email that already has a SmartStock account: you must land in the same business.
2. Sign in with a new Google account, choose **Join a business**: you must see "Awaiting Approval", and the owner gets the bell alert and the email.
3. Start and then cancel: you must see "sign-in was cancelled".
4. Repeat on an Android phone and an iPhone, in the browser and in the installed app.
