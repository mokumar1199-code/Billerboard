# Billerboard

**Jewellery billing for every store — private beta.**

**Live beta:** <https://billerboard.onrender.com>

Billerboard is a multi-tenant jewellery-billing web app. Any store can sign up with an
email and password, set up its own shop details, and then create GST invoices, receipt
vouchers, and reports — completely separate from every other store.

This is the **SaaS MVP**. It runs **100% locally** for development with no internet, no
Docker and no external database, and it can also run as a **free private beta** on Render
with the SQLite file continuously backed up to Backblaze B2 by Litestream. The only local
requirement is **Node.js 24 or newer** (it uses Node's built-in SQLite driver).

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
payments/subscriptions, customer-facing file uploads, transactional email for reset links.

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
5. Go to **Items & Rates**, enter the base gold 24K / silver 999 rates and click **Save base rates**.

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

Expected: **20 passing**. Tests use a throwaway database in your temp folder and an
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
├── scripts/
│   ├── install-litestream.sh  # Downloads the backup agent on Render
│   └── start-render.sh        # Restores the DB, then starts the app
├── docs/
│   ├── DEPLOY_RENDER.md      # Free hosted beta, step by step
│   ├── POSTGRES_SCHEMA.sql   # Optional future Postgres schema
│   ├── LAUNCH_CHECKLIST.md   # What is done and what only you can do
│   └── PUSH_TO_GITHUB.md     # Step-by-step GitHub upload for non-technical users
├── data/                 # Local SQLite database (git-ignored)
├── litestream.yml        # Continuous backup configuration
├── render.yaml           # One-click Render blueprint
├── start.command         # Double-click launcher for macOS
├── .env.example
└── package.json
```

---

## Host it (free private beta)

The repository includes everything needed for a **free** Render deployment:

- `render.yaml` creates the web service.
- `scripts/install-litestream.sh` downloads Litestream during the build.
- `scripts/start-render.sh` restores the latest database backup, then starts the app.
- `litestream.yml` streams every change to a private Backblaze B2 bucket.
- `.node-version` pins Node 24 (needed for the built-in SQLite driver).

The full walkthrough is in **`docs/DEPLOY_RENDER.md`**. Backblaze B2's first 10 GB is
free and asks for no credit card, and Render's free web plan asks for no card either.
Render free services sleep after 15 idle minutes, so the first visit after a quiet
period can take up to a minute.

---

## Data and backups

- Local database: `data/billerboard.db` (SQLite, WAL mode, one file plus temporary
  `-wal` / `-shm` files while the app runs).
- To back it up locally, stop the app and copy `data/billerboard.db` somewhere safe.
  It is git-ignored so customer data is never committed.
- On the hosted beta, Litestream streams every change to a **private Backblaze B2
  bucket** and restores the latest copy automatically when Render restarts the service.
  B2's first 10 GB is free.
- A free host runs one instance. Do not scale the hosted service to multiple instances
  while it uses a single SQLite file.

---

## Security notes (MVP)

- Passwords are hashed with `scrypt` and a per-user salt.
- Session tokens are random 256-bit values; only their SHA-256 hash is stored.
- Cookies are `httpOnly`, `sameSite=lax`, and `secure` when `NODE_ENV=production`.
- No query runs without an `org_id` from the logged-in membership.
- **Before public launch:** wire transactional email for password resets (production
  deliberately does **not** return the reset token in the API response), add rate limiting
  and CSRF/secure headers, and run a security review.

---

## Going to production (the short version)

The **free private beta** is already prepared: Render runs the app, and Litestream keeps
a durable copy of the SQLite database in Backblaze B2. Follow `docs/DEPLOY_RENDER.md`.

Before a **public paid** launch:

1. Wire transactional email (Resend / Brevo) for password resets and staff invites.
2. Add rate limiting, CSRF/secure headers and email verification.
3. Move to managed PostgreSQL when you outgrow a single SQLite instance;
   `docs/POSTGRES_SCHEMA.sql` is a starting point.
4. Add a custom domain, privacy policy and terms.
5. Get a CA/legal review of the GST output.

`docs/LAUNCH_CHECKLIST.md` turns this into a one-question-at-a-time checklist.

---

## Disclaimer

Billerboard is billing software, not a substitute for professional advice. GST rules,
invoice particulars and retention requirements should be verified with your accountant
before using it for real tax invoices.
