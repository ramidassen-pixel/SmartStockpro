# Daily Closing permission — plan

**Spec:** docs/superpowers/specs/2026-12-28-daily-closing-permission-design.md

- [x] `assets/js/rbac.js`: `daily_closing` in PERMISSIONS, PERM_GROUPS (Money), PAGE_ACCESS (`closing`) and the
      admin, accountant and sales_employee presets; rename the approve label.
- [x] `modules/closing/closing.js`: `Perms.need('daily_closing')` when closing, approving and reopening.
- [x] Migration `20261228090000_daily_closing_permission.sql`: `my_perm` presets, `guard_biz_closing_write`,
      `guard_biz_cash_entries` (closing entries: `daily_closing` replaces `create_sales` / `edit_sales`).
- [x] README line; bump CACHE in `sw.js`.
- [x] Check: each role by default, tick on and off, an approver without the tick, upsert of an existing closing.
- [x] Release order: migration first (applied 2026-12-28), then the app.
