# SmartStock Pro V5

<div align="center">
  <img src="pwa/icon-512.png" alt="SmartStock Pro" width="120" height="120" style="border-radius:24px">
  
  **Professional Business Management System**
  
  Built for Rock Stone — Monrovia, Liberia 🇱🇷
  
  [![Live App](https://img.shields.io/badge/Live%20App-GitHub%20Pages-brightgreen)](https://ramidassen-pixel.github.io/SmartStockpro/)
  [![PWA](https://img.shields.io/badge/PWA-Installable-blue)](https://ramidassen-pixel.github.io/SmartStockpro/)
  [![Backend](https://img.shields.io/badge/Backend-Supabase-3ecf8e)](https://supabase.com)
</div>

---

## 🌐 Live App

```
https://ramidassen-pixel.github.io/SmartStockpro/
```

> ⚠️ Always open from the live URL above — do not open index.html from a local downloads folder.

---

## 📱 Features

### 💰 Sales & Invoicing
- Point-of-sale with customer auto-fill
- Partial payments & credit tracking
- Professional invoice printing (A4)
- Payment receipt generation
- Outstanding balance management
- Edit a saved invoice; choose the staff member who made each sale ("Sold by")
- Choose Store or a warehouse for each line of a sale
- **Shortage alarm:** if a line is short at its location, the sale warns (with a beep) and won't save until you take it from another location or put the missing quantity on the customer's **shortage list**. The list shows who is waiting for what and which items can be served now.
- **Receipt scan:** photograph a handwritten paper receipt and the New Sale form fills itself. From a computer, scan the QR code with a phone: it opens a camera page that needs no app and no sign-in. Staff check every line before saving.

### 📦 Inventory Management
- Full product CRUD with categories
- Add Product suggests existing products (with their stock) while you type
- **Stock locations:** the Store and any warehouses, with transfers between them
- Stock count screen; the money value of count differences is shown
- Price and cost history for each product
- Select several products and clear their quantity
- Low stock alerts & reorder notifications
- Cost price & selling price tracking
- Stock value calculations
- Barcode/SKU support

### 👥 Customer Management
- Customer profiles with purchase history
- Invoice & payment history
- Debt tracking & collections
- Search by name, phone, invoice number

### 🏭 Supply Management
- Purchase Orders (PO-YYYY-XXXX)
- Goods Received Notes (GRN)
- Supplier bills linked to the goods received
- Reorder alerts with Auto-PO generation
- Weighted average cost calculation
- **Shipments:** group a container's deliveries with freight, duty, clearing and other costs (USD or LRD) and spread them over the items' cost prices

### 📄 Quotations
- Professional quotations (QT-YYYY-XXXX)
- Per-item discount & tax support
- Convert quotation → invoice in one tap
- Client auto-sync to customer database
- Professional A4 print layout

### 📊 Financial Reports
- Profit & Loss statement (net profit subtracts the cost of goods sold)
- Warning for sales whose products have no cost price
- **Cash accounts:** cash drawer, Mobile Money and Bank balances, with transfers, owner money in/out and count adjustments
- Business reports: stock by location, cash flow, payables, profit
- COGS breakdown by product
- Expense analysis by category
- 6-month revenue trend chart
- Daily & monthly reports
- **Daily Closing:** a saved end-of-day cashier report (invoice list, counted cash vs. what the drawer should hold, one-page printout). Once a day is closed it is **locked**: its sales, payments, expenses and cash can't be changed until a manager reopens it with a reason.
- Month closing
- Privacy mode hides every profit figure on the dashboard

### 🤖 AI Business Assistant
- Ask questions about your business in plain English or French
- Answers come from your real figures: the AI looks them up through read-only database tools, it doesn't guess
- Daily business report with Executive Summary, Health Score /100 and recommendations
- Can *propose* a WhatsApp message or a draft purchase order — nothing happens until you confirm
- Runs on a free AI provider (Google Gemini or Groq) or on Claude (Anthropic), set on the server
- Follows each person's access: someone without See Cost Prices & Profit or See Salaries gets answers without those figures

### 👔 Team & Businesses
- Email sign-up; the person who creates a business becomes its owner
- Staff join an existing business and wait for the owner's approval
- **Team & Access:** the owner picks a starting role for each member, then ticks or unticks individual permissions, including **See Cost Prices & Profit**, **See Salaries** and **Daily Closing**. Pages a member may not use are hidden, and the database enforces the same permissions, so they can't be worked around. **Switch user** (handing over the admin's own device) follows the same ticks for people with their own sign-in; settings, team, backup, billing, support and the AI assistant stay locked until the admin PIN is typed.
- **Activity log:** every add, change and delete (sales, payments, expenses, salaries, cash, closings, products, customers, staff and more) is recorded by the database with who did it and what changed. Nobody, the owner included, can edit or delete the log; each line is fingerprinted to the one before it, so tampering shows.
- One account can belong to more than one business

### 💳 Plans & Billing
- Free trial, then **Shop** ($9/month, 1 shop, up to 3 staff) or **Business** ($19/month, up to 10 staff, suppliers, purchase orders, salary)
- Pay by Mobile Money, then submit the transaction ID in the app; the platform owner approves it
- The Google Play version shows the plan but no prices or payment form, because Google does not allow Mobile Money there. See `docs/google-play/README.md`

### ⚙️ More Modules
- Expense tracking & allocations
- Salary & payroll management
- Supplier management
- Support center
- Settings with logo & profile upload
- Dark/Light theme toggle
- Data export & backup

---

## 🗂️ Project Structure

```
SmartStockpro/
│
├── index.html                    ← The app (loads the CSS, assets/js and modules)
├── landing.html                  ← Public landing page
├── confirm.html                  ← Email confirmation page
├── forgot.html                   ← "Send me a reset link" page
├── reset.html                    ← Set a new password (from the email link)
├── scan.html                     ← Phone camera page for receipt scan (no app, no sign-in)
├── sw.js                         ← Service worker (root scope, offline cache)
├── README.md
│
├── assets/
│   ├── css/                      ← variables, reset, layout, components, pages, responsive, desktop
│   └── js/
│       ├── utils.js              ← Utilities & helpers
│       ├── icons.js              ← Icon set
│       ├── qr.js                 ← QR codes (phone-camera receipt scan)
│       ├── database.js           ← Cloud-sync engine (Supabase + offline cache & upload queue)
│       ├── auth.js               ← Supabase Auth: sign-in, sign-up, join, confirmation
│       ├── quickcreate.js        ← Inline supplier/product creation
│       ├── router.js             ← Page routing
│       ├── notifications.js      ← Stock & alert system
│       ├── charts.js             ← Chart helpers
│       ├── app.js                ← App boot & shell management
│       ├── rbac.js               ← Role-based access control
│       ├── platform.js           ← Multi-business layer
│       ├── globalsearch.js       ← Global search
│       ├── privacy.js            ← Privacy notice
│       ├── sidebar.js            ← Desktop sidebar
│       ├── install.js            ← "Install app" prompt
│       └── boot.js               ← Splash, error guard, SW registration
│
├── modules/
│   ├── dashboard/                ← KPIs, breakdown card, toggles
│   ├── products/                 ← Products, stock movements, locations, shortage list
│   ├── sales/                    ← POS, invoicing, receipts, receipt scan
│   ├── customers/                ← Customer profiles
│   ├── suppliers/                ← Suppliers; PO, GRN, bills, reorder, shipments
│   ├── expenses/                 ← Expenses, recurring cost allocations
│   ├── salary/                   ← Payroll
│   ├── finance/                  ← P&L, cash flow, cash accounts
│   ├── reports/                  ← Financial, daily and business reports
│   ├── quotations/               ← Quotations
│   ├── billing/                  ← Plans & Mobile Money payments
│   ├── ai/                       ← AI assistant & reports
│   ├── closing/                  ← Daily Closing (locks the day), month closing
│   ├── support/                  ← Support center
│   ├── usermgmt/                 ← User management
│   └── settings/                 ← Settings, More menu, backup/export
│
├── supabase/
│   ├── functions/                ← Edge Functions (Deno)
│   │   ├── ai-agent-v2/          ← AI assistant (the one the app uses)
│   │   ├── ai-agent/, ai-proxy/  ← Older AI endpoints
│   │   ├── scan-receipt/         ← Reads receipt photos with AI
│   │   ├── send-email/           ← App emails through the Brevo API
│   │   ├── purge-files/          ← Removes the stored files of deleted businesses
│   │   └── admin-data/           ← Platform-owner admin & support data
│   └── migrations/               ← Database changes (security & permissions, sales/stock, AI views, plans, backups, day lock, activity log)
│
├── ai-eval/                      ← 45-question test suite for the AI assistant (see ai-eval/README.md)
├── marketing/                    ← Landing page copy & outreach messages
│
└── pwa/
    ├── manifest.json             ← PWA manifest
    ├── service-worker.js
    ├── icon-192.png
    └── icon-512.png
```

---

## 🚀 Getting Started

### First Time
1. Open the live app URL
2. Tap **Create Account**
3. Enter your **Business Name**, your name, **email** and a password
4. Confirm your email from the link we send (check Spam too)
5. Sign in and start adding products and recording sales

You can also use **Continue with Google** or **Continue with Facebook** when they are switched on (see [docs/social-sign-in-setup.md](docs/social-sign-in-setup.md)).

### Join a Business as Staff
1. Tap **Create Account** and choose to join an existing business
2. Search for the business and send your request
3. The owner approves you, then you can sign in

### Install as App (Android)
1. Open in Chrome
2. Tap ⋮ menu → **Add to Home Screen**
3. SmartStock Pro installs as a native-like app

### Forgot Password
1. On the login screen, tap **Forgot password?**
2. Enter your registered **email**
3. Open the link in the email and set a new password

Passwords found in known data breaches are refused at sign-up, join, reset and change password.

---

## 🛠️ Tech Stack

| Layer | Technology |
|---|---|
| Frontend | Vanilla JavaScript, no framework or build step |
| Styling | Custom CSS with CSS Variables |
| Database & Auth | Supabase (PostgreSQL, row-level security, Auth) |
| Server code | Supabase Edge Functions (Deno) |
| Offline | localStorage cache + upload queue, service worker |
| AI | Google Gemini / Groq (free) or Anthropic Claude, chosen by server secrets |
| Email | Brevo API |
| Hosting | GitHub Pages |
| PWA | Service Worker + Web App Manifest |

---

## 📋 Data & Privacy

- Business data is stored in a **Supabase cloud database**, which is the source of truth. Every business only sees its own records: row-level security enforces this in the database itself.
- A copy is cached on the device (localStorage) so the app keeps working offline. Changes made offline are queued and uploaded when the connection returns. The top bar shows the sync status.
- The database is backed up every night at 02:00 (Liberia time). Backups are kept for 30 days in a private schema that the app and the internet cannot read.
- AI questions and receipt photos are sent to the AI provider configured on the server (Google, Groq or Anthropic) to get an answer. AI keys live only in Supabase secrets, never in the app.
- App emails (confirmation, password reset) are sent through Brevo.
- Export a backup anytime: Settings → Export Data. Import: Settings → Import Backup.

---

## 🔧 Development

### Run locally
Serve the folder over HTTP (opening `index.html` directly won't work):

```
python -m http.server 8766 --bind 127.0.0.1
```

Then open http://127.0.0.1:8766. The local copy talks to the live Supabase project.

### Supabase
- Database changes go in `supabase/migrations/` (one dated `.sql` file each).
- Accounts deleted more than 30 days ago are removed at 03:00 UTC by `purge_expired_deletions()`. It empties every `public` table that has a `business_id`. Test it with `supabase/tests/purge_deleted_accounts.sql` (it undoes itself).
- Edge Functions are deployed with JWT verification **on**. `purge-files` needs it **off**: the database calls it with its own secret. AI and email keys are Supabase secrets: `AI_API_KEY` (or `GEMINI_API_KEY` / `GROQ_API_KEY`), `ANTHROPIC_API_KEY`, optional `AI_PROVIDER`, `AI_MODEL`, `SCAN_MODEL`, `BUSINESS_TZ`.

### Release a new version

Change `CACHE` in `sw.js` on every release. Devices open the app from their saved copy, so without a new
version name they keep running the old files.

### Test the app start and the profit figures

```bash
node tests/startup.mjs
node tests/net-profit.mjs
node tests/purge-files.mjs
node tests/play-app.mjs
```

### Test the AI assistant
See `ai-eval/README.md`: make the day's answer key from the database, then run `ai-eval/run.mjs` to grade the agent on 45 questions.

---

Built by **Ramie** for Rock Stone, Monrovia, Liberia.  
Developed using Claude AI (Anthropic) as the development assistant.

**Business:** Rock Stone — Tile & Building Materials  
**Location:** Monrovia, Liberia 🇱🇷

---

<div align="center">
  <sub>SmartStock Pro V5 — © 2026 Rock Stone, Monrovia, Liberia</sub>
</div>
