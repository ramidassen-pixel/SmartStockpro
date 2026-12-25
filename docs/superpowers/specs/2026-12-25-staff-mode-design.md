# Staff mode: hand the laptop to an employee

**Why:** the owner wants employees to sell on the owner's laptop without seeing the admin side
(profit, costs, salaries, finance, settings). Only the admin PIN opens the admin side again.

## Approaches
1. **Lock on this device (chosen).** The owner's sign-in stays; the app drops to a smaller set of
   permissions until the admin PIN is typed. Quick to switch, works offline.
2. **Sign out, employee signs in.** Already possible, enforced by the server, but slow and needs an
   account and internet for each person. Still the right choice for someone who isn't trusted.
3. **Server-side PIN sessions.** Strongest on a shared laptop, but needs internet to switch, which
   the shop can't count on.

## Behaviour
- "Switch user" (top bar, side menu, More) for the owner and admins: pick Salesperson or Data entry,
  then the employee. The first time, an admin PIN (4 to 6 digits) is created. It is separate from the
  privacy PIN.
- **Salesperson:** sales, quotations, customers; sees products and prices.
- **Data entry:** sales, customers, add and edit products, stock count, stock in/out, transfers.
- **Neither:** dashboard, costs, profit, sales totals, finance, reports, salaries, expenses, suppliers,
  closing, team, settings, backup, AI, notifications, sign out, editing or deleting invoices,
  deleting customers, quotations, products, categories or locations.
- The top bar shows who is working. Sales, stock movements and the activity log carry that name.
- Back to admin: the admin PIN. Five wrong tries = one minute wait. Forgotten PIN = account password,
  which also clears the PIN.
- The lock survives a refresh, a restart and a second tab.

## Limit
The browser still holds the owner's sign-in and data, so this stops normal use, not a skilled attacker.

## Code
`assets/js/staffmode.js` holds the lock. `Perms.can` and `Perms.canPage` ask it first, so existing
permission checks follow it. `Auth.currentUser` is not changed, so sync keeps the owner's identity.
