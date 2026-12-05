# Billerboard — Launch Checklist

This page separates **what is already built** from **what only you can do**.
Work through the "Your steps" section one at a time. Each step has a "done when"
check so you always know where you are.

---

## Part 1 — Already done (the MVP in this folder)

- [x] Email + password signup, login, logout, password reset tokens
- [x] One store per account, with owner/admin/staff/accountant roles
- [x] Every record is scoped to the logged-in store (tenant isolation)
- [x] Store setup page (shop, GSTIN, PAN, bank, UPI, invoice prefix, terms, signatory)
- [x] 16-item jewellery catalogue + 10 metal rates seeded for every new store
- [x] GST invoices: CGST+SGST intra-state, IGST inter-state, FY numbering, discounts, old gold, round-off
- [x] PAN required for cash ≥ ₹50,000 + format validation
- [x] Optional Rule 46(e) delivery-address enforcement
- [x] Receipt vouchers: advances (with GST) and old gold (no GST)
- [x] Invoice PDF (triplicate), voucher PDF, GST summary PDF, Excel export, GST JSON export
- [x] Audit log table for settings/invoice/rate changes
- [x] 20 automated tests (`npm test`) — all passing
- [x] Free hosted deployment config: Render blueprint + Litestream backups to Backblaze B2
- [x] Local run instructions and double-click launcher (`start.command`)

---

## Part 2 — Your steps (one at a time)

> **Rule:** never paste passwords, API keys or database URLs into chat.
> Put secrets directly into the hosting provider's environment-variable settings.
> I only need to know *that* an account exists, not the secret values.

### Step 1 — GitHub account and repository

**Why:** GitHub is where the code lives and how the free hosting service will deploy it.

1. Create a free account at <https://github.com> (if you don't have one).
2. Create a new **empty** repository named **Billerboard**.
3. Choose **Private** for now.
4. Do **not** add a README, .gitignore or license (the repo already has them).

**Done when:** you can see the empty `Billerboard` repository page.
**Then tell me:** the repository URL (e.g. `https://github.com/yourname/Billerboard`).

I will then give you two copy-paste commands to push the local code. If you install
GitHub Desktop, you can also drag the `billerboard` folder into it and click Publish.

### Step 2 — Decide the public web address

Options:

- **Free beta address** (e.g. `billerboard.onrender.com`) — zero cost, fine for private beta.
- **Own domain** (e.g. `billerboard.in`) — about ₹700–1,200/year; better for trust and branding.

**Done when:** you decide "free address for now" or "I bought a domain".
**Then tell me:** which one, and the domain name if you bought one.

### Step 3 — Hosting + backup accounts

Free-tier choices for the beta (no credit card needed):

| Service | What for | Free tier |
|---|---|---|
| **Render** | Runs the Billerboard web app | Yes (sleeps when idle) |
| **Backblaze B2** | Private off-site backup of the SQLite database | Yes (first 10 GB) |
| **Resend** or **Brevo** | Sends verify/reset emails (later step) | Yes (limited) |

Steps:

1. Create a Render account at <https://render.com> using your GitHub login.
2. Create a Backblaze account at <https://www.backblaze.com/sign-up/cloud-storage>
   (no card required), make a **private** bucket, and create an application key for it.
3. Create a Resend account at <https://resend.com> (you can add the real email later).

**Done when:** the Render and Backblaze dashboards exist.
**Then tell me:** "accounts created". I will give you the exact bucket settings and the
four values to paste into Render (you paste them, not me).

### Step 4 — Deploy from GitHub

Once step 1 is done and code is pushed:

1. In Render: **New + → Blueprint**, connect the **Billerboard** repo, click **Apply**.
2. Render reads `render.yaml` automatically (build, start, health check, Node 24).
3. Paste the four `LITESTREAM_*` values when Render asks for them.
4. Wait for the first deploy (5–10 minutes).

**Done when:** Render shows a live URL and the login page opens.
**Then tell me:** the live URL so I can check the deployment with you.

> The free filesystem is wiped on every restart. Litestream restores the database from
> B2 before the app starts, so invoices survive deploys and sleep/wake cycles.

### Step 5 — Email for password resets

Production deliberately **does not** return the reset token in the API response (local
development still does, so the flow can be tested). For real users, reset links must be
emailed once this step is done.

1. In Resend, verify a sending domain or use their test sender during beta.
2. Give me the verified "from" address (e.g. `no-reply@billerboard.in`).
3. I will wire the reset/verification emails into the app.
4. You paste the API key into Render's environment variables.

**Done when:** a password-reset email actually arrives in a test inbox.

### Step 6 — Accountant / CA review

Give your accountant:

- A sample invoice PDF.
- A sample GST report PDF and JSON file.
- A note that PAN is enforced for cash ≥ ₹50,000 and Rule 46(e) is configurable.

Ask them to confirm:

- [ ] Invoice particulars and CGST/SGST/IGST split
- [ ] Invoice numbering format (`PREFIX/FY/0001`)
- [ ] Whether Rule 46(e) strict mode should be ON for your store
- [ ] Receipt-voucher treatment of advances and old gold
- [ ] Data retention expectations

**Done when:** your accountant signs off or lists changes.
**Then tell me:** their feedback (or "approved").

### Step 7 — Privacy, terms and support

Before inviting real stores:

- [ ] Publish a simple Privacy Policy (what data is stored, where, how to delete it)
- [ ] Publish Terms of Use (beta, no warranty, your responsibility for tax filings)
- [ ] Provide a support email (e.g. `support@billerboard.in`)
- [ ] Decide how a store requests export/delete of its data

I can draft plain-language templates; you should have them reviewed for your jurisdiction.

**Done when:** the pages are live and linked in the app footer.

### Step 8 — Private beta test with 3–5 stores

1. Create their accounts (or let them sign up).
2. Watch them complete store setup and their first invoice.
3. Collect the top 3 confusions and the top 3 missing features.
4. Fix only the blockers; defer the rest.

**Done when:** 3 stores have issued a real invoice and no data-loss or numbering bug
appears.

---

## Part 3 — Things I can keep building for you

Tell me which to do next and I will implement it:

- Staff invite by email (owner adds a staff email; they join the same store)
- Multi-store per account (for owners with more than one shop)
- Async large-report generation (for years with thousands of invoices)
- Object storage for logo/signature (instead of database text)
- Automated restore drill for the B2 backups
- GitHub Actions CI (run `npm test` on every push)
- SQLite → Postgres importer when a store outgrows the single-instance beta
- Printable A5/A4 invoice layout options
- WhatsApp share summary (a `wa.me` link is intentional; no file injection)

---

## Part 4 — What NOT to do

- Do not put real customer data in a public demo.
- Do not reuse the development password-reset flow in production.
- Do not rely on SQLite for many concurrent stores; move to Postgres first.
- Do not treat this software as tax advice; your CA must verify the output.
