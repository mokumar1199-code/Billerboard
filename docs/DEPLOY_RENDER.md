# Put Billerboard online — free private beta

This guide takes you from "code is on GitHub" to a working web address like
`https://billerboard.onrender.com`.

**Cost:** ₹0. No credit card is needed for either service.
**What you will create:** a Render account (runs the app) and a Backblaze B2 account
(private backup for the database).

> **Never paste passwords or keys into chat.** You will paste the four values into the
> Render dashboard. I only need to know *that* you finished a step.

---

## Why two services?

Render's free web service has a **temporary disk**. Every deploy or restart wipes local
files, including a SQLite database. To keep invoices safe, the app runs under
**Litestream**, which copies every database change to a private **Backblaze B2** bucket
within about a second. When Render restarts, Litestream restores the latest copy before
the app starts.

```
Browser → Render (Billerboard + SQLite) → Litestream → Backblaze B2 (private backup)
```

B2's first **10 GB** is free forever and needs no card. A jewellery store's database is
tiny (a few MB even after years of invoices).

---

## Part A — Create the private backup bucket

### A1. Create a Backblaze account

1. Open <https://www.backblaze.com/sign-up/cloud-storage>.
2. Enter your email and a password. **No card is required.**
3. Verify your email if asked.
4. If Backblaze asks what you want to use, choose **B2 Cloud Storage**.

### A2. Create a bucket

1. In the left menu, click **B2 Cloud Storage → Buckets**.
2. Click **Create a Bucket**.
3. **Bucket Unique Name:** something only you would pick, for example
   `billerboard-backups-mohit-2026`. Bucket names are global, so add a number if it is taken.
4. **Files in Bucket are:** **Private**.
5. **Default Encryption:** leave **Disabled** (Litestream's connection is already encrypted).
6. **Region:** choose the one closest to India, for example `us-west-004` or
   `ap-southeast-001` if offered.
7. Click **Create a Bucket**.

### A3. Find the S3 endpoint

1. Open the bucket you just created.
2. On the bucket page, find **Endpoint** (sometimes under "Bucket Settings").
3. Copy the value. It looks like:

   ```
   s3.us-west-004.backblazeb2.com
   ```

   The `us-west-004` part is the region. Keep the whole endpoint.

   > You only paste the endpoint into Render. The start script derives the region
   > (`us-west-004` in this example) automatically.

### A4. Create an application key

1. In the left menu, click **Application Keys**.
2. Click **Add a New Application Key**.
3. **Name of Key:** `billerboard-litestream`.
4. **Allow access to Bucket(s):** choose the bucket from A2.
5. **Type of Access:** **Read and Write**.
6. Leave **File name prefix** and **Duration** empty/default.
7. Click **Create New Key**.
8. Copy these two values **now** — the secret is shown only once:

   | Value | Looks like | Goes into Render as |
   |---|---|---|
   | **keyID** | `005a1b2c3d4e5f6...` | `LITESTREAM_ACCESS_KEY_ID` |
   | **applicationKey** | `K005abc123...` (long) | `LITESTREAM_SECRET_ACCESS_KEY` |

   Also note:
   - Bucket name → `LITESTREAM_BUCKET`
   - Endpoint → `LITESTREAM_S3_ENDPOINT`

**Done when:** you have all four values written down privately.

**Check the key before Render:** double-click `check-backblaze.command` in the
repository folder and paste the keyID and applicationKey when asked. It must print
`AUTH OK` and list your bucket. The secret is hidden while you type and never printed.

---

## Part B — Deploy on Render

### B1. Create the Render account

1. Open <https://render.com>.
2. Click **Get Started** → **GitHub**.
3. Authorize Render to read your GitHub account.
4. Choose the **Free** plan if asked. **No card is required.**

### B2. Create the service from the repository

The repository already contains `render.yaml`, so Render can create everything at once.

1. In the Render dashboard, click **New +** (top right).
2. Choose **Blueprint**.
3. Connect the **Billerboard** repository (`mokumar1199-code/Billerboard`).
4. Click **Apply** / **Create Blueprint**.
5. Render shows a service named **billerboard**. It asks for the four environment values.
   Paste the values from Part A:

   | Key | Value |
   |---|---|
   | `LITESTREAM_BUCKET` | your bucket name |
   | `LITESTREAM_S3_ENDPOINT` | `s3.us-west-004.backblazeb2.com` (your endpoint) |
   | `LITESTREAM_ACCESS_KEY_ID` | the **keyID** |
   | `LITESTREAM_SECRET_ACCESS_KEY` | the **applicationKey** |

   > The region is derived from the endpoint automatically. Do not add a region variable.

6. Click **Deploy** / **Apply**. Paste values by **field name**, not by the order above;
   Render may show the fields in a different order.

Render will now:

- install Node 24 and the app's dependencies,
- download the Litestream backup agent (checksum-verified),
- start the app with continuous backups.

The first build takes about **5–10 minutes**. You can watch the **Logs** tab.

**Done when:** the log shows:

```
Backup config: endpoint=... region=... bucket=...
replicating to ... type=s3
Billerboard MVP running at http://localhost:...
```

and the service status is **Live**.

### B3. Open your web address

At the top of the service page, copy the URL that looks like:

```
https://billerboard-xxxx.onrender.com
```

Open it. You should see the Billerboard login page. This is the address you can share
with beta testers.

> **First visit after a quiet period:** Render's free plan sleeps after 15 idle minutes.
> The first request can take up to about a minute while the app and its database wake up.
> That is normal for the free tier.

---

## Part C — Verify the live app (5 minutes)

1. Click **Create account**.
2. Enter your name, shop name, email and a password (8+ characters).
3. Fill **Store Settings** (shop name, address, state code, GSTIN, invoice prefix,
   signatory) and click **Save**.
4. Open **Items & Rates**, enter your base gold 24K and silver 999 rates, and click
   **Save base rates**.
5. Create a customer and a test **GST invoice**.
6. Open **GST Reports** and download the PDF/Excel to confirm exports work.

Then confirm the backup is running:

1. In Render, open the **Logs** tab.
2. You should see lines containing `replicating to` and `s3`.
3. In Backblaze, open the bucket. After a few seconds you should see a `billerboard/`
   folder with backup files inside.

---

## Part D — Enable password-reset emails (one time)

The app is ready to send reset emails; it just needs a sending account.

1. Create a free **Brevo** account at <https://www.brevo.com> (300 emails/day free).
2. In Brevo, verify the address you will send from:
   **Senders, Domains & Dedicated IPs → Senders → Add a sender**. Open the
   verification email and click the link.
3. Create an API key: **SMTP & API → API Keys → Generate a new API key**.
   Copy it — Brevo may show it only once.
4. Before Render, double-click **`check-email.command`** in the repository folder.
   Paste the verified sender address and the API key when asked. It must print
   `AUTH OK`, `Sender verified` and `TEST EMAIL SENT`. The key is hidden while you
   type and never printed or saved.
5. In Render → **billerboard** → **Environment**, add:

   | Key | Value |
   |---|---|
   | `APP_BASE_URL` | `https://billerboard.onrender.com` |
   | `MAIL_FROM` | the address you verified in Brevo |
   | `MAIL_FROM_NAME` | `Billerboard` |
   | `BREVO_API_KEY` | the Brevo API key |

5. Click **Save Changes**. Render redeploys automatically.
6. Open `https://billerboard.onrender.com/api/health`. It should now include
   `"email":true`.
7. Log out, click **Forgot password?**, enter your account email, and confirm the
   email arrives and the link opens the **Choose a new password** screen.

> Never paste the API key into chat. Put it directly into Render's environment page.
> To use Resend instead of Brevo, set `RESEND_API_KEY` and `MAIL_FROM` instead.

---

## Part E — How updates work

1. I push changes to the GitHub repository (or you upload them).
2. Render detects the push and redeploys automatically.
3. On startup, Litestream restores the latest database from B2 **before** the new code
   runs, so invoices survive the deploy.

Nothing is stored only on Render's temporary disk.

---

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| Build fails at "Litestream download checksum failed" | Rare download corruption | In Render, click **Manual Deploy → Clear build cache & deploy** |
| Log says `LITESTREAM_BUCKET is not set` | Environment variable missing | Render → service → **Environment** → add it, then redeploy |
| Log says `Access Denied` / `403` from B2 | Wrong key, wrong bucket, or key not limited to this bucket | Recreate the application key with **Read and Write** on the correct bucket |
| Log says `InvalidAccessKeyId` from B2 | Endpoint or region is wrong (B2 rejects keys sent to another region) | Copy the endpoint from the bucket page exactly, e.g. `s3.us-west-004.backblazeb2.com`; the start script derives the region from it. Also run `check-backblaze.command` to confirm the key. |
| Log says `no such host` / DNS error | Wrong endpoint | Copy the endpoint from the bucket page exactly, e.g. `s3.us-west-004.backblazeb2.com` |
| Health check fails / `database: false` | Database could not restore | Open **Logs**; verify the four values, then **Manual Deploy** |
| Site takes ~1 minute on first visit | Render free sleeps when idle | Expected on the free plan; keep the tab open or use a free uptime pinger |
| Reset email never arrives | Sender not verified, API key missing, or health shows `"email":false` | Recheck **Part D**; check spam too |
| `"email":false` on `/api/health` | `MAIL_FROM`, `BREVO_API_KEY` or `RESEND_API_KEY` is missing in Render | Add the values in Render → Environment and redeploy |
| "Cannot GET /" | Still building | Wait for status **Live** and refresh |
| Invoice disappears after a restart | Litestream not configured | Check the four env values and that the log shows `replicating to` |

### Getting a raw copy of the database

The B2 bucket contains Litestream's incremental backup files, not a plain `.db` file.
To export a plain copy, run this on a computer with the Litestream binary:

```bash
export LITESTREAM_ACCESS_KEY_ID='...'
export LITESTREAM_SECRET_ACCESS_KEY='...'
litestream restore -o billerboard-backup.db \
  "s3://YOUR_BUCKET/billerboard?endpoint=s3.us-west-004.backblazeb2.com&region=us-west-004"
```

Ask me and I can walk you through it.

---

## Limits and rules of the free beta

- **One instance only.** Do not increase the instance count while using SQLite; two
  copies writing the same file would corrupt data. Render's free plan is one instance.
- **10 GB backup limit.** Far more than a jewellery store will use for years.
- **15-minute sleep.** The app sleeps when nobody uses it. The first visit is slower.
- **No card, no auto-charge.** Both services stay on their free plans unless you
  explicitly upgrade them.
- **Private beta only.** Before a public/paid launch, wire transactional email, add rate
  limiting and a privacy policy, and have your CA review the GST output.

---

## What I need from you when you finish

Reply with:

1. "B2 done" once the bucket and key exist (do **not** send the key values).
2. "Render deployed" and the live URL.

I will then test the live URL end-to-end and check the backup/restore path with you.
