# Switch user follows Team & Access — design

**Why:** what the owner ticks in Team & Access should also apply when they hand over their own device
with Switch user. Until now Switch user had two fixed sections and ignored the ticks.

**Behaviour**
- Someone with their own sign-in: gets their role and ticks. No section to choose.
- Someone without a sign-in, or "Someone else…": Salesperson or Data entry, as before.
- The ticks are read when switching (the app asks the server, waits up to 4 seconds, then uses the last
  ones saved on the device) and kept until the admin returns. A change applies at the next switch.
- Never available, whatever is ticked: Settings, Team & Access, backup, plan and billing, support, platform
  admin, the activity log, notifications, sign out, and what `StaffMode.deny()` already blocks.
- Also never: the AI assistant. It answers with the signed-in owner's access, so it could tell the
  employee figures they may not see.
- Nobody gets more than the person who is signed in has.
- Figures behind the privacy lock follow the ticks: salaries need See Salaries, dashboard profit needs
  See Cost Prices & Profit, sales totals need View Reports or View Financial Data.
- Closings, reports and payslips carry the employee's name.

**Approaches:** (1) use the person's own access — chosen by the owner; (2) add only Daily Closing to the
fixed sections — smaller, but the other ticks would still be ignored; (3) sign the employee in — needs
their password and internet, already possible.

**Limit (as before):** the browser still holds the owner's sign-in, so this stops normal use of the app,
not a skilled attacker, and the database's own activity log names the signed-in owner.

**Approved** by the owner on 2026-12-28.
