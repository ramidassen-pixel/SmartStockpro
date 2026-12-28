# Daily Closing permission — design

**Why:** the owner wants to choose, in Team & Access, who may open Daily Closing and close a day.
Until now every signed-in member could.

**What changes**
- New permission `daily_closing` ("Daily Closing"), in the Money group of the Access window.
- On for primary admin, admin, accountant and sales employee. Off for store manager and viewer.
  The owner can change it per person.
- Without it the page is hidden from the menus and cannot be opened, whatever else the person may do.
- Approving and reopening stay under `approve_transactions`, now labelled
  "Approve Transactions & Reopen Closed Days".
- The database ignores a closing, or a closing's cash entries, from someone without it. It ignores
  rather than errors, because one refused write stalls the whole sync queue.

**Not changed:** staff mode (its sections do not open Daily Closing), the day lock, the closing page itself.

**Approaches:** (1) page and database — chosen; (2) hide the page only — simpler, but the database
would still accept a closing from someone who was blocked; (3) reuse "Approve Transactions" — would
also give cashiers the right to approve and reopen.

**Approved** by the owner on 2026-12-28.
