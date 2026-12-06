# Billerboard — Launch Checklist

This page separates **what is already built** from **what only you can do**.
Work through the "Your steps" section one at a time. Each step has a "done when"
check so you always know where you are.

---

## Part 1 — Already done (the MVP in this folder)

- [x] Email + password signup, login, logout, password reset tokens
- [x] Forgot-password screen, reset email templates (Brevo or Resend), and reset page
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
- [x] 23 automated tests (`npm test`) — all passing
- [x] Security headers (CSP, HSTS, frame denial) and auth rate limiting
- [x] Free hosted deployment config: Render blueprint + Litestream backups to Backblaze B2
- [x] **Live beta deployed:** <https://billerboard.onrender.com>
- [x] Restore drill passed: redeployed twice, invoice and login survived via B2 restore
- [x] Local run instructions and double-click launcher (`start.command`)

---

## Part 2 — Your steps (one at a time)

> **Rule:** never paste passwords, API keys or database URLs into chat.
> Put secrets directly into the hosting provider's environment-variable settings.
> I only need to know *that* an account exists, not the secret values.

### Step 1 — GitHub account and repository

**Status: done** — code is pushed to `mokumar1199-code/Billerboard` (`main`).

### Step 2 — Decide the public web address

**Status: done for now** — using the free address <https://billerboard.onrender.com>.
A custom domain can be added later without changing the app.

### Step 3 — Hosting + backup accounts

**Status: Render and Backblaze done.** Render runs the app; B2 stores the private
database backup. Resend/Brevo is still needed for Step 5 (password-reset emails).

### Step 4 — Deploy from GitHub

**Status: done and verified.** The service is **Live**, health checks pass, data
survives redeploys, and PDF/Excel/JSON exports work.

### Step 5 — Email for password resets (next)

The app now has the **Forgot password?** screen and the reset email template. It only
needs a sending account.

1. Create a free **Brevo** account at <https://www.brevo.com> (300 emails/day).
2. Verify your sending address: **Senders, Domains & Dedicated IPs → Senders →
   Add a sender**, then click the link in the verification email.
3. Create an API key: **SMTP & API → API Keys → Generate a new API key**.
4. Double-click **`check-email.command`** and paste the sender address and API key.
   It must print `AUTH OK`, `Sender verified` and `TEST EMAIL SENT`.
5. In Render → **billerboard** → **Environment**, add:
   - `APP_BASE_URL` = `https://billerboard.onrender.com`
   - `MAIL_FROM` = your verified sender address
   - `MAIL_FROM_NAME` = `Billerboard`
   - `BREVO_API_KEY` = the API key (paste it here, never into chat)
6. Save. Render redeploys. `/api/health` should show `"email":true`.
7. Log out, click **Forgot password?**, and confirm the email arrives and the link
   opens the **Choose a new password** screen.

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
- SQLite → Postgres importer when a store outgrows the single-instance beta
- Printable A5/A4 invoice layout options
- WhatsApp share summary (a `wa.me` link is intentional; no file injection)

---

## Part 4 — What NOT to do

- Do not put real customer data in a public demo.
- Do not reuse the development password-reset flow in production.
- Do not rely on SQLite for many concurrent stores; move to Postgres first.
- Do not treat this software as tax advice; your CA must verify the output.
