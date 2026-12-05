# Billerboard

**Jewellery billing for every store — private beta.**

Billerboard is a multi-tenant jewellery-billing web app. Any store can sign up with an
email and password, set up its own shop details, and then create GST invoices, receipt
vouchers, and reports — completely separate from every other store.

This is the **SaaS MVP** and it runs **100% locally** for development. It needs no
internet, no Docker and no external database. The only local requirement is **Node.js
22.5 or newer** (it uses Node's built-in SQLite driver).

---

## What it does today

| Area | Included |
|---|---|
| Accounts | Email + password signup/login/logout, 14-day sessions, password reset tokens |
| Tenancy | Each account owns one store; every row is scoped by `org_id`; roles `owner` / `admin` / `staff` / `accountant` |
| Store setup | Name, address, GSTIN, PAN, bank, UPI, invoice prefix, terms, signatory, default GST rate |
| Master data | 16-item starter catalogue, 10 daily metal rates (gold 24K/22K/18K/14K/9K, silver 999/925/80%/70%/50%), customers |
| Invoices | GST-compliant invoice numbers (`PREFIX/FY/0001`), CGST+SGST or IGST, discounts, old-gold adjustment, round-off |
| Compliance | PAN required for cash ≥ ₹50,000 with `ABCDE1234F` validation; optional Rule 46(e) delivery-address enforcement |
| Receipt vouchers | Advances (GST applies) and old-gold deposits (no GST), `RV/FY/0001` numbering |
| Exports | Invoice PDF (triplicate), voucher PDF, GST summary PDF, Excel, GSTR-style JSON |
| Tests | 20 automated tests covering auth, tenancy, GST, compliance, PDFs, roles, rate conversion, reminders and public feed |
| Rate portal | Owner-only base-rate entry, auto purity conversion, 3 in-portal reminders (10:30 / 14:30 / 19:30 IST), snooze / no-change, audit log, read-only public feed |
| Audit | Basic audit log table for settings/invoice/rate actions |

**Not in this MVP (deliberately):** staff invitations by email, multi-store per user,
payments/subscriptions, object storage, hosted Postgres, email delivery for reset links.

### Rate portal and MOJERAZZ sync

- Open **Items & Rates** while logged in as owner/admin.
- Enter only the two base rates: **gold 24K** and **silver 999**. Billerboard derives
  gold 22K/18K/14K/9K and silver 925/80%/70%/50% with fixed purity ratios.
- Three reminders appear inside the logged-in portal at **10:30, 14:30 and 19:30 IST**.
  Each can be **snoozed 30 min / 1 hr** or marked **No change**. Optional desktop
  alerts can be enabled from the Rate reminders card while the portal tab is open.
- The read-only feed is `/api/public/rates/<store-slug>`. It contains only metal
  rates, never customer data or product prices.
- If `MOJERAZZ_SITE_DIR` points at the MOJERAZZ website folder, saving base rates
  writes `rates.json` into both the website and its `publish/` copy. The public
  estimator reads that file. If Billerboard is hosted later, set the website's
  `store.rateFeedUrl` to the hosted feed URL and allow that origin in the CSP.

---

## Run it locally (2 minutes)

### 1. Install Node dependencies once

```bash
cd billerboard
npm install
```

### 2. Start the app

```bash
npm start
```

Open **http://localhost:3300**.

> On this Mac the bundled Node is at
> `/Users/mohitsoni/Downloads/resume tailor/jewellery-billing/.tools/node/bin`.
> If `node` is not on your PATH, run:
>
> ```bash
> export PATH="/Users/mohitsoni/Downloads/resume tailor/jewellery-billing/.tools/node/bin:$PATH"
> cd "/Users/mohitsoni/Downloads/resume tailor/billerboard"
> npm start
> ```

You can also double-click **`start.command`** (macOS) inside the `billerboard` folder.

### 3. Create your store

1. Click **Create account**.
2. Enter your name, shop name, email and a password (8+ characters).
3. You are logged in as **owner** and taken to **Store Settings**.
4. Fill in shop name, address, state code, GSTIN, invoice prefix and signatory.
5. Go to **Items & Rates**, enter today's gold/silver rates and click **Save today's rates**.

You are ready to bill.

---

## Daily workflow

1. **Items & Rates** → update today's rate card.
2. **Invoices → New invoice**:
   - pick a saved customer or type the details,
   - choose a catalogue item (rate autofills from the rate card),
   - set net weight, making charge and GST %,
   - save → the PDF opens automatically.
3. **Receipt Vouchers** for advances and old gold.
4. **GST Reports** for monthly Excel / JSON / PDF.
5. **Customers** to keep repeat buyers.

### Invoice numbering

Numbers are allocated per store, per financial year, per prefix:

```
MJR/2026-27/0001
MJR/2026-27/0002
```

The next financial year starts again at `0001`. Editing an invoice keeps its number.

### Roles

| Role | Can do |
|---|---|
| `owner` | Everything, including settings and deletes |
| `admin` | Everything except ownership-level changes |
| `staff` | Create invoices/vouchers, manage customers; cannot delete records |
| `accountant` | Read-only in this MVP (fine for exports) |

> The MVP creates the owner automatically at signup. A staff **invite by email** flow is
> the next planned feature; until then staff accounts can be added by an administrator at
> the database level.

---

## Tests

```bash
npm test
```

Expected: **18 passing**. Tests use a throwaway database in your temp folder and an
in-process server, so they never touch your real data.

---

## Project structure

```
billerboard/
├── server/
│   ├── index.js          # Express app: auth, tenancy, invoices, vouchers, exports
│   ├── db.js             # SQLite schema, password hashing, sessions, seeding
│   ├── migrate.js        # Creates/updates the local database
│   └── lib/
│       ├── gst.js        # GST calculations, PAN validation, FY numbering
│       └── exports.js    # PDF / Excel / JSON generation
├── public/
│   ├── index.html
│   ├── css/app.css
│   └── js/app.js         # Single-page UI (vanilla JS, no build step)
├── tests/api.test.js     # Automated API tests
├── docs/
│   ├── POSTGRES_SCHEMA.sql   # Target hosted database schema
│   ├── LAUNCH_CHECKLIST.md   # What is done and what only you can do
│   └── PUSH_TO_GITHUB.md     # Step-by-step GitHub upload for non-technical users
├── data/                 # Local SQLite database (git-ignored)
├── start.command         # Double-click launcher for macOS
├── .env.example
└── package.json
```

---

## Data and backups

- Local database: `data/billerboard.db` (SQLite, one file).
- Copy that file to back up. It is git-ignored so customer data is never committed.
- On the hosted version this becomes managed PostgreSQL + backups.

---

## Security notes (MVP)

- Passwords are hashed with `scrypt` and a per-user salt.
- Session tokens are random 256-bit values; only their SHA-256 hash is stored.
- Cookies are `httpOnly`, `sameSite=lax`, and `secure` when `NODE_ENV=production`.
- No query runs without an `org_id` from the logged-in membership.
- **Before public launch:** switch password reset from returning a dev token to sending
  email, add rate limiting / CSRF/secure headers, and run a security review.

---

## Going to production (the short version)

The MVP stores data in SQLite for zero-setup development. A public SaaS should move to
PostgreSQL and a proper host. `docs/POSTGRES_SCHEMA.sql` contains the target schema.

1. Create a GitHub repository named **Billerboard** and push this folder.
2. Create a free hosted Postgres (Neon / Supabase / Railway).
3. Create a free app host (Render / Railway / Fly.io) and connect the repo.
4. Add environment variables and a custom domain.
5. Create a free transactional email account (Resend / Brevo) for reset links.
6. Get a CA/legal review of the GST output and publish privacy/terms pages.

`docs/LAUNCH_CHECKLIST.md` turns this into a one-question-at-a-time checklist.

---

## Disclaimer

Billerboard is billing software, not a substitute for professional advice. GST rules,
invoice particulars and retention requirements should be verified with your accountant
before using it for real tax invoices.
