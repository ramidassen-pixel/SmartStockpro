# Fast, honest loading on refresh

**Why:** a refresh showed the logo for about 3.8 s (3 s of it a fixed timer) with a pretend progress
bar, then waited on two account checks with no time limit. Customers may give up and leave.

## Approaches
1. **Open from this device, check in the background (chosen).** Fast on any connection.
   Cost: someone just suspended can glimpse data already on their device until the check returns, and
   the old version may show for a few seconds after a release.
2. **Only shorten the timer.** Simple, but a slow connection still sticks on the logo.
3. **Rebuild with a bundler and lazy loading.** Smaller download, but far more change than needed.

## Behaviour
- No fixed wait. With a saved sign-in and a saved active profile for the same person, the app opens at
  once from saved data. The session, profile and business status are then checked online.
- Check says suspended, rejected, pending, removed or scheduled for deletion: the saved profile is
  forgotten and the app reloads into the normal gated sign-in. Session refused: sign-in screen with the
  reason. Role or access changed: applied in place. No connection: stay in, with the offline message.
- A refresh returns to the same page, per tab and per person, only if they may still open it.
- First load on a device shows grey placeholders, never $0.00. The corner badge says "Updating…".
- After 8 s on the logo or placeholders: "Slow connection" and a Try again button (CSS only, so it works
  even when scripts have not arrived).
- App files open from the device copy. A new version downloads in the background and the app reloads
  once, never while a form, print preview or typing is in progress. **Every release must bump `CACHE`
  in `sw.js`.** On localhost files always come from the server, so previews show edits.

## Not included
Keeping unsaved forms, scroll position or sub-tabs across a refresh.
