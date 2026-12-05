/**
 * Billerboard SaaS MVP — auth, tenancy, and jewellery billing APIs.
 * Local dev uses embedded SQLite (node:sqlite). No internet needed to run.
 */
const fs = require('fs');
const path = require('path');

// Minimal .env loader (no dependency). Existing process.env wins.
const envFile = path.join(__dirname, '..', '.env');
if (fs.existsSync(envFile)) {
  fs.readFileSync(envFile, 'utf8').split(/\r?\n/).forEach((line) => {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m || line.trim().startsWith('#')) return;
    if (process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  });
}

const express = require('express');
const cookieParser = require('cookie-parser');
const os = require('os');
const db = require('./db');
const gst = require('./lib/gst');
const { invoicePDF, receiptVoucherPDF, gstReportPDF, gstExcel, gstJson } = require('./lib/exports');
const { securityHeaders, rateLimit } = require('./lib/security');
const { emailConfigured, sendMail, passwordResetEmail } = require('./lib/mailer');
const { version: APP_VERSION } = require('../package.json');

const app = express();
const PORT = Number(process.env.PORT || 3300);
const COOKIE = 'bb_session';

app.set('trust proxy', 1);
app.use(securityHeaders);
app.use(express.json({ limit: '3mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());
app.use(express.static(path.join(__dirname, '..', 'public')));

/* ------------------------------- helpers ------------------------------- */
const clean = (v) => String(v ?? '').trim();
const lower = (v) => clean(v).toLowerCase();
const money = (v) => Math.round((Number(v) || 0) * 100) / 100;
const rateValue = (v) => {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > 1000000) {
    const e = new Error('Rate must be between 0 and ₹10,00,000 per gram');
    e.status = 400;
    throw e;
  }
  return money(n);
};
const financialYear = (date) => gst.financialYear(date);

function localDate(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function appBaseUrl(req) {
  const configured = String(process.env.APP_BASE_URL || '').trim();
  const base = configured || `${req.protocol}://${req.get('host')}`;
  return base.replace(/\/+$/, '');
}

function sendError(res, err, status = 400) {
  res.status(err.status || status).json({ error: err.message || 'Request failed' });
}

function requireAuth(req, res, next) {
  const session = db.findSession(req.cookies[COOKIE]);
  if (!session) return res.status(401).json({ error: 'Login required' });
  req.user = { id: session.user_id, email: session.email, name: session.user_name };
  req.session = session;
  next();
}

function resolveOrg(req, res, next) {
  const requested = Number(req.query.org_id || req.body?.org_id || req.headers['x-org-id'] || 0);
  const member = requested
    ? db.get(`SELECT m.*, o.name AS org_name, o.slug AS org_slug FROM memberships m JOIN organizations o ON o.id=m.org_id
              WHERE m.user_id=? AND m.org_id=? AND m.status='active'`, [req.user.id, requested])
    : db.get(`SELECT m.*, o.name AS org_name, o.slug AS org_slug FROM memberships m JOIN organizations o ON o.id=m.org_id
              WHERE m.user_id=? AND m.status='active' ORDER BY m.id LIMIT 1`, [req.user.id]);
  if (!member) return res.status(403).json({ error: 'No active store found for this account' });
  req.org = { id: member.org_id, role: member.role, name: member.org_name, slug: member.org_slug };
  next();
}

function requireRole(...roles) {
  return (req, res, next) => roles.includes(req.org.role)
    ? next() : res.status(403).json({ error: 'Your role cannot perform this action' });
}

function setSessionCookie(res, token) {
  res.cookie(COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 14 * 24 * 60 * 60 * 1000,
    path: '/',
  });
}

function settings(orgId) {
  return db.get('SELECT * FROM org_settings WHERE org_id=?', [orgId]);
}

/* ------------------------- rate portal helpers ------------------------ */
const RATE_TZ = 'Asia/Kolkata';
const RATE_SLOTS = [
  { id: 'beginning', label: 'Beginning of day', time: '10:30' },
  { id: 'afternoon', label: 'Afternoon', time: '14:30' },
  { id: 'closing', label: 'Closing', time: '19:30' },
];

function istNowParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: RATE_TZ,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(date);
  const get = (type) => parts.find((p) => p.type === type)?.value || '';
  const hh = Number(get('hour')) % 24;
  const mm = Number(get('minute'));
  return {
    day: `${get('year')}-${get('month')}-${get('day')}`,
    time: `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`,
    minutes: hh * 60 + mm,
  };
}

function slotMinutes(time) {
  const [h, m] = String(time).split(':').map(Number);
  return h * 60 + m;
}

const RATE_SEED = [
  ['Gold', '24K', 'Gold 24K (999)'], ['Gold', '22K', 'Gold 22K (916)'],
  ['Gold', '18K', 'Gold 18K (750)'], ['Gold', '14K', 'Gold 14K (585)'], ['Gold', '9K', 'Gold 9K (375)'],
  ['Silver', '999', 'Silver 999 (Pure)'], ['Silver', '925', 'Silver 925 (92.5%)'],
  ['Silver', '80%', 'Silver 80% (handmade)'], ['Silver', '70%', 'Silver 70%'], ['Silver', '50%', 'Silver 50%'],
];

function ensureRateRows(orgId, userId) {
  const t = new Date().toISOString();
  RATE_SEED.forEach(([metal, purity, label]) => {
    if (!db.get('SELECT id FROM metal_rates WHERE org_id=? AND metal=? AND purity=?', [orgId, metal, purity])) {
      db.run('INSERT INTO metal_rates (org_id, metal, purity, label, rate_per_gram, updated_by, created_at, updated_at) VALUES (?,?,?,?,0,?,?,?)',
        [orgId, metal, purity, label, userId, t, t]);
    }
  });
}

function rateRows(orgId) {
  return db.all(`SELECT * FROM metal_rates WHERE org_id=?
    ORDER BY CASE WHEN metal='Gold' THEN 0 ELSE 1 END,
      CASE purity WHEN '24K' THEN 0 WHEN '22K' THEN 1 WHEN '18K' THEN 2 WHEN '14K' THEN 3 WHEN '9K' THEN 4
        WHEN '999' THEN 5 WHEN '925' THEN 6 WHEN '80%' THEN 7 WHEN '70%' THEN 8 WHEN '50%' THEN 9 ELSE 10 END, id`,
    [orgId]);
}

function rateMap(orgId) {
  const map = {};
  rateRows(orgId).forEach((r) => { map[`${r.metal}|${r.purity}`] = r; });
  return map;
}

function baseRates(orgId) {
  const map = rateMap(orgId);
  return {
    gold24k: Number(map['Gold|24K']?.rate_per_gram || 0),
    silver999: Number(map['Silver|999']?.rate_per_gram || 0),
  };
}

function publicRateData(orgId, slug) {
  const base = baseRates(orgId);
  const computed = [];
  const goldRatios = { '24K': 1, '22K': 22 / 24, '18K': 18 / 24, '14K': 14 / 24, '9K': 9 / 24 };
  const silverRatios = { '999': 1, '925': 0.925, '80%': 0.8, '70%': 0.7, '50%': 0.5 };
  Object.entries(goldRatios).forEach(([purity, ratio]) => {
    computed.push({ metal: 'Gold', purity, rate_per_gram: money(base.gold24k * ratio) });
  });
  Object.entries(silverRatios).forEach(([purity, ratio]) => {
    computed.push({ metal: 'Silver', purity, rate_per_gram: money(base.silver999 * ratio) });
  });
  const updatedAt = rateRows(orgId).reduce((latest, r) => (r.updated_at > latest ? r.updated_at : latest), '');
  return {
    store: slug || '',
    generated_at: new Date().toISOString(),
    updated_at: updatedAt,
    base,
    rates: computed,
    note: 'Public read-only rate feed. Product prices are not published.',
  };
}

function rateSyncInfo() {
  const dir = clean(process.env.MOJERAZZ_SITE_DIR || '');
  if (!dir) return { configured: false, note: 'Set MOJERAZZ_SITE_DIR to auto-write rates.json into the website.' };
  const targets = [path.join(dir, 'rates.json')];
  const publish = path.join(dir, 'publish', 'rates.json');
  if (fs.existsSync(path.dirname(publish))) targets.push(publish);
  return {
    configured: true,
    directory: dir,
    files: targets,
    exists: targets.filter((f) => fs.existsSync(f)),
  };
}

function writeSiteRateSnapshot(orgId, slug) {
  const info = rateSyncInfo();
  if (!info.configured) return info;
  const payload = JSON.stringify(publicRateData(orgId, slug), null, 2) + '\n';
  const written = [];
  info.files.forEach((target) => {
    const tmp = `${target}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, payload, { encoding: 'utf8', mode: 0o644 });
    fs.renameSync(tmp, target);
    written.push(target);
  });
  return { ...info, written, ok: true };
}

function pendingRateReminders(orgId) {
  const now = istNowParts();
  return RATE_SLOTS.map((slot) => {
    const row = db.get('SELECT * FROM rate_reminders WHERE org_id=? AND day=? AND slot=?', [orgId, now.day, slot.id]);
    let status = row?.status || 'pending';
    let due = now.minutes >= slotMinutes(slot.time);
    if (status === 'snoozed' && row?.snoozed_until && Date.parse(row.snoozed_until) > Date.now()) due = false;
    if (status === 'done' || status === 'nochange') due = false;
    return {
      id: slot.id, label: slot.label, time: slot.time, status, due,
      snoozed_until: row?.snoozed_until || null,
      note: row?.note || '',
    };
  });
}

function nextDocumentNo(orgId, docType, prefix, date) {
  const fy = financialYear(date);
  db.run('BEGIN');
  try {
    db.run(`INSERT INTO document_sequences (org_id, doc_type, prefix, financial_year, last_seq, updated_at)
            VALUES (?,?,?,?,1,?)
            ON CONFLICT(org_id, doc_type, prefix, financial_year)
            DO UPDATE SET last_seq = last_seq + 1, updated_at = excluded.updated_at`,
      [orgId, docType, prefix, fy, db.now()]);
    const row = db.get('SELECT last_seq FROM document_sequences WHERE org_id=? AND doc_type=? AND prefix=? AND financial_year=?',
      [orgId, docType, prefix, fy]);
    db.run('COMMIT');
    const seq = String(row.last_seq).padStart(4, '0');
    return { number: `${prefix}/${fy}/${seq}`, fy };
  } catch (e) {
    db.run('ROLLBACK');
    throw e;
  }
}

function loadInvoice(orgId, id) {
  const inv = db.get('SELECT * FROM invoices WHERE org_id=? AND id=?', [orgId, id]);
  if (!inv) return null;
  const items = db.all('SELECT * FROM invoice_items WHERE org_id=? AND invoice_id=? ORDER BY line_no, id', [orgId, id]);
  return { ...inv, items };
}

function reportData(orgId, from, to) {
  const rows = db.all('SELECT * FROM invoices WHERE org_id=? AND invoice_date BETWEEN ? AND ? ORDER BY invoice_date, id', [orgId, from, to]);
  const invoices = rows.map((r) => loadInvoice(orgId, r.id));
  const detailRows = [];
  invoices.forEach((inv) => inv.items.forEach((it) => detailRows.push({
    invoice_no: inv.invoice_no, invoice_date: inv.invoice_date, customer_gstin: inv.customer_gstin,
    hsn: it.hsn, description: it.description, metal: it.metal, purity: it.purity,
    quantity: it.quantity, unit: it.unit, net_weight: it.net_weight, rate: it.rate,
    making_charge: it.making_charge, gst_rate: it.gst_rate,
    taxable_amount: it.taxable_amount, cgst: it.cgst, sgst: it.sgst, igst: it.igst, amount: it.amount,
  })));
  return { invoices, detailRows };
}

/* ------------------------------- auth APIs ------------------------------ */

// Throttle credential guessing and mass signups. Generous enough for real
// users, low enough to make scripted abuse slow.
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 60 });
const signupLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 20,
  message: 'Too many accounts created from this connection. Please try again later.',
});

app.post('/api/auth/signup', authLimiter, signupLimiter, (req, res) => {
  try {
    const b = req.body || {};
    if (clean(b.password).length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters' });
    if (!clean(b.shop_name)) return res.status(400).json({ error: 'Shop name is required' });
    const created = db.createUserOrg(b.email, b.password, b.name, b.shop_name);
    const token = db.createSession(created.userId, req.ip, req.get('user-agent') || '');
    setSessionCookie(res, token);
    res.status(201).json({ ok: true, user: { id: created.userId, email: clean(b.email), name: clean(b.name) }, org_id: created.orgId });
  } catch (e) { sendError(res, e, 409); }
});

app.post('/api/auth/login', authLimiter, (req, res) => {
  try {
    const b = req.body || {};
    const user = db.get('SELECT * FROM users WHERE email_normalized=?', [lower(b.email)]);
    if (!user || !user.is_active || !db.verifyPassword(b.password, user.password_hash)) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }
    db.run('UPDATE users SET last_login_at=? WHERE id=?', [db.now(), user.id]);
    const token = db.createSession(user.id, req.ip, req.get('user-agent') || '');
    setSessionCookie(res, token);
    res.json({ ok: true, user: { id: user.id, email: user.email, name: user.name } });
  } catch (e) { sendError(res, e); }
});

app.post('/api/auth/logout', requireAuth, (req, res) => {
  db.run('UPDATE sessions SET revoked_at=? WHERE id=?', [db.now(), req.session.id]);
  res.clearCookie(COOKIE, { path: '/' });
  res.json({ ok: true });
});

app.get('/api/auth/me', (req, res) => {
  const session = db.findSession(req.cookies[COOKIE]);
  if (!session) return res.json({ user: null, organizations: [] });
  const user = { id: session.user_id, email: session.email, name: session.user_name };
  const orgs = db.all(`SELECT o.id, o.name, o.slug, m.role FROM memberships m
                       JOIN organizations o ON o.id=m.org_id
                       WHERE m.user_id=? AND m.status='active' ORDER BY m.id`, [user.id]);
  res.json({ user, organizations: orgs });
});

app.post('/api/auth/password-reset/request', authLimiter, async (req, res) => {
  const user = db.get('SELECT * FROM users WHERE email_normalized=?', [lower(req.body?.email)]);
  if (!user) return res.json({ ok: true, message: 'If the email exists, a reset link has been sent.' });
  const token = db.createToken();
  db.run('INSERT INTO email_tokens (user_id, token_type, token_hash, expires_at, created_at) VALUES (?,?,?,?,?)',
    [user.id, 'reset', db.hashSecret(token), new Date(Date.now() + 60 * 60 * 1000).toISOString(), db.now()]);
  const link = `${appBaseUrl(req)}/?reset=${encodeURIComponent(token)}`;
  const mail = passwordResetEmail({ name: user.name, link });
  await sendMail({ to: user.email, ...mail });
  const payload = { ok: true, message: 'If the email exists, a reset link has been sent.' };
  // Never expose the reset token on the hosted service. Local development keeps
  // it so the flow can be tested before an email provider is configured.
  if (process.env.NODE_ENV !== 'production') {
    payload.message = 'Reset link created (development only).';
    payload.dev_token = token;
  }
  res.json(payload);
});

app.post('/api/auth/password-reset/confirm', authLimiter, (req, res) => {
  const b = req.body || {};
  if (clean(b.password).length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters' });
  const row = db.get(`SELECT * FROM email_tokens WHERE token_hash=? AND token_type='reset' AND used_at IS NULL AND expires_at > ?`,
    [db.hashSecret(b.token), db.now()]);
  if (!row) return res.status(400).json({ error: 'Invalid or expired reset token' });
  db.run('BEGIN');
  try {
    db.run('UPDATE users SET password_hash=?, updated_at=? WHERE id=?', [db.hashPassword(b.password), db.now(), row.user_id]);
    db.run('UPDATE email_tokens SET used_at=? WHERE id=?', [db.now(), row.id]);
    db.run('COMMIT');
  } catch (e) { db.run('ROLLBACK'); throw e; }
  res.json({ ok: true });
});

app.get('/api/health', (req, res) => {
  let database = false;
  try { database = Number(db.get('SELECT 1 AS ok')?.ok) === 1; } catch { /* reported below */ }
  res.status(database ? 200 : 500).json({
    ok: database,
    app: 'Billerboard',
    version: APP_VERSION,
    commit: (process.env.RENDER_GIT_COMMIT || '').slice(0, 7) || null,
    date: localDate(),
    database,
    email: emailConfigured(),
  });
});

/* ----------------------- public read-only rate feed --------------------- */
/* No auth, no customer data, no write access. Safe to mirror into the
   static MOJERAZZ site as rates.json. */
app.use('/api/public', (req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(204).end();
  next();
});

app.get('/api/public/rates/:slug', (req, res) => {
  const slug = clean(req.params.slug);
  const org = db.get('SELECT id, name, slug FROM organizations WHERE slug=? AND is_active=1', [slug]);
  if (!org) return res.status(404).json({ error: 'Store not found' });
  res.setHeader('Cache-Control', 'public, max-age=60');
  res.json(publicRateData(org.id, org.slug));
});

/* ---------------------------- protected APIs ---------------------------- */

app.use('/api', requireAuth, resolveOrg);

app.get('/api/store', (req, res) => res.json({ org: req.org, settings: settings(req.org.id) }));
app.put('/api/store', requireRole('owner', 'admin'), (req, res) => {
  const b = req.body || {};
  const s = settings(req.org.id);
  if (!s) return res.status(404).json({ error: 'Store settings not found' });
  const fields = ['shop_name','shop_address','shop_city','shop_state','shop_state_code','shop_pincode','shop_phone','shop_email',
    'shop_gstin','shop_pan','invoice_prefix','bank_name','bank_account','bank_ifsc','upi_id','terms','logo_data',
    'signatory_name','signatory_designation','signature_data','default_gst_rate'];
  const provided = fields.filter((f) => Object.prototype.hasOwnProperty.call(b, f));
  if (provided.length) {
    db.run(`UPDATE org_settings SET ${provided.map((f) => `${f}=?`).join(',')}, enforce_delivery_address=?, updated_at=? WHERE org_id=?`,
      [...provided.map((f) => (f === 'enforce_delivery_address' ? (b[f] ? 1 : 0) : (b[f] ?? ''))),
        b.enforce_delivery_address !== undefined ? (b.enforce_delivery_address ? 1 : 0) : s.enforce_delivery_address,
        db.now(), req.org.id]);
  } else {
    db.run('UPDATE org_settings SET enforce_delivery_address=?, updated_at=? WHERE org_id=?',
      [b.enforce_delivery_address ? 1 : 0, db.now(), req.org.id]);
  }
  db.audit(req.org.id, req.user.id, 'settings.updated', 'org_settings', req.org.id, '', req.ip);
  res.json(settings(req.org.id));
});

app.get('/api/customers', (req, res) => res.json(db.all('SELECT * FROM customers WHERE org_id=? ORDER BY name LIMIT 1000', [req.org.id])));
app.post('/api/customers', (req, res) => {
  const b = req.body || {};
  if (!clean(b.name)) return res.status(400).json({ error: 'Customer name is required' });
  const t = db.now();
  db.run(`INSERT INTO customers (org_id,name,phone,email,address,city,state,state_code,gstin,pan,created_by,created_at,updated_at)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [req.org.id, clean(b.name), clean(b.phone), clean(b.email), clean(b.address), clean(b.city), clean(b.state), clean(b.state_code),
      clean(b.gstin).toUpperCase(), clean(b.pan).toUpperCase(), req.user.id, t, t]);
  res.status(201).json(db.get('SELECT * FROM customers WHERE id=?', [db.lastInsertId()]));
});
app.put('/api/customers/:id', (req, res) => {
  const b = req.body || {};
  const exists = db.get('SELECT * FROM customers WHERE org_id=? AND id=?', [req.org.id, req.params.id]);
  if (!exists) return res.status(404).json({ error: 'Customer not found' });
  const v = { ...exists, ...b };
  db.run(`UPDATE customers SET name=?,phone=?,email=?,address=?,city=?,state=?,state_code=?,gstin=?,pan=?,updated_at=? WHERE org_id=? AND id=?`,
    [clean(v.name), clean(v.phone), clean(v.email), clean(v.address), clean(v.city), clean(v.state), clean(v.state_code),
      clean(v.gstin).toUpperCase(), clean(v.pan).toUpperCase(), db.now(), req.org.id, req.params.id]);
  res.json(db.get('SELECT * FROM customers WHERE id=?', [req.params.id]));
});
app.delete('/api/customers/:id', requireRole('owner', 'admin'), (req, res) => {
  db.run('DELETE FROM customers WHERE org_id=? AND id=?', [req.org.id, req.params.id]);
  res.json({ ok: true });
});

app.get('/api/rates', (req, res) => {
  ensureRateRows(req.org.id, req.user.id);
  res.json(rateRows(req.org.id));
});

/* Owner-only rate edit. Enter base rates once; every purity is derived. */
app.put('/api/rates', requireRole('owner', 'admin'), (req, res) => {
  ensureRateRows(req.org.id, req.user.id);
  const b = req.body || {};
  const hasBase = b.gold24k !== undefined || b.silver999 !== undefined;
  const t = db.now();

  if (hasBase) {
    const gold24 = rateValue(b.gold24k);
    const silver999 = rateValue(b.silver999);
    const ratios = {
      'Gold|24K': 1, 'Gold|22K': 22 / 24, 'Gold|18K': 18 / 24, 'Gold|14K': 14 / 24, 'Gold|9K': 9 / 24,
      'Silver|999': 1, 'Silver|925': 0.925, 'Silver|80%': 0.8, 'Silver|70%': 0.7, 'Silver|50%': 0.5,
    };
    db.run('BEGIN');
    try {
      Object.entries(ratios).forEach(([key, ratio]) => {
        const [metal, purity] = key.split('|');
        const value = metal === 'Gold' ? gold24 * ratio : silver999 * ratio;
        db.run('UPDATE metal_rates SET rate_per_gram=?, updated_by=?, updated_at=? WHERE org_id=? AND metal=? AND purity=?',
          [money(value), req.user.id, t, req.org.id, metal, purity]);
      });
      db.run('COMMIT');
    } catch (e) { db.run('ROLLBACK'); throw e; }
    db.audit(req.org.id, req.user.id, 'rates.updated_base', 'metal_rates', req.org.id,
      `gold24k=${gold24}, silver999=${silver999}`, req.ip);
  } else {
    const list = Array.isArray(b.rates) ? b.rates : (Array.isArray(b) ? b : []);
    list.forEach((r) => {
      if (r.id == null) return;
      db.run('UPDATE metal_rates SET rate_per_gram=?, updated_by=?, updated_at=? WHERE org_id=? AND id=?',
        [money(r.rate_per_gram), req.user.id, t, req.org.id, r.id]);
    });
    db.audit(req.org.id, req.user.id, 'rates.updated_manual', 'metal_rates', req.org.id, '', req.ip);
  }

  const now = istNowParts();
  const elapsed = RATE_SLOTS.filter((s) => now.minutes >= slotMinutes(s.time));
  const slotsToClose = elapsed.length ? elapsed : [RATE_SLOTS[0]];
  slotsToClose.forEach((slot) => {
    db.run(`INSERT INTO rate_reminders (org_id, day, slot, status, snoozed_until, note, updated_by, updated_at)
            VALUES (?,?,?,'done',NULL,'Rates updated',?,?)
            ON CONFLICT(org_id, day, slot) DO UPDATE SET status='done', snoozed_until=NULL, note='Rates updated', updated_by=excluded.updated_by, updated_at=excluded.updated_at`,
      [req.org.id, now.day, slot.id, req.user.id, t]);
  });

  let sync = { configured: false };
  try { sync = writeSiteRateSnapshot(req.org.id, req.org.slug); }
  catch (e) { sync = { configured: true, ok: false, error: e.message }; }

  res.json({ rates: rateRows(req.org.id), sync });
});

app.get('/api/rate-reminders', (req, res) => {
  res.json({
    timezone: RATE_TZ,
    slots: RATE_SLOTS,
    reminders: pendingRateReminders(req.org.id),
    lastUpdated: rateRows(req.org.id).reduce((latest, r) => (r.updated_at > latest ? r.updated_at : latest), ''),
    sync: rateSyncInfo(),
  });
});

app.post('/api/rate-reminders/:slot/action', requireRole('owner', 'admin'), (req, res) => {
  const slot = RATE_SLOTS.find((s) => s.id === req.params.slot);
  if (!slot) return res.status(400).json({ error: 'Unknown reminder slot' });
  const action = clean(req.body?.action);
  if (!['snooze', 'nochange', 'done'].includes(action)) return res.status(400).json({ error: 'Unknown action' });
  const now = istNowParts();
  let status = 'pending';
  let snoozedUntil = null;
  let note = '';

  if (action === 'snooze') {
    status = 'snoozed';
    const minutes = Number(req.body?.minutes) || 60;
    snoozedUntil = new Date(Date.now() + minutes * 60 * 1000).toISOString();
    note = `Snoozed ${minutes} minutes`;
  } else if (action === 'nochange') {
    status = 'nochange';
    note = 'No change needed';
  } else {
    status = 'done';
    note = 'Marked done';
  }

  db.run(`INSERT INTO rate_reminders (org_id, day, slot, status, snoozed_until, note, updated_by, updated_at)
          VALUES (?,?,?,?,?,?,?,?)
          ON CONFLICT(org_id, day, slot) DO UPDATE SET status=excluded.status, snoozed_until=excluded.snoozed_until,
            note=excluded.note, updated_by=excluded.updated_by, updated_at=excluded.updated_at`,
    [req.org.id, now.day, slot.id, status, snoozedUntil, note, req.user.id, db.now()]);
  db.audit(req.org.id, req.user.id, `rates.reminder_${action}`, 'rate_reminders', req.org.id, `${slot.id} ${note}`, req.ip);
  res.json({ ok: true, reminders: pendingRateReminders(req.org.id) });
});

app.get('/api/items', (req, res) => res.json(db.all('SELECT * FROM items WHERE org_id=? AND is_active=1 ORDER BY metal, purity, name', [req.org.id])));
app.post('/api/items', (req, res) => {
  const b = req.body || {};
  if (!clean(b.name)) return res.status(400).json({ error: 'Item name is required' });
  const t = db.now();
  db.run(`INSERT INTO items (org_id,name,description,hsn,metal,purity,gross_weight,net_weight,making_charge,making_charge_type,gst_rate,unit,is_active,created_by,created_at,updated_at)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,1,?,?,?)`,
    [req.org.id, clean(b.name), clean(b.description), clean(b.hsn) || '7113', clean(b.metal) || 'Gold', clean(b.purity) || '22K',
      Number(b.gross_weight) || 0, Number(b.net_weight) || 0, Number(b.making_charge) || 0,
      b.making_charge_type === 'percent' ? 'percent' : 'fixed', Number(b.gst_rate) || 3, clean(b.unit) || 'GRM',
      req.user.id, t, t]);
  res.status(201).json(db.get('SELECT * FROM items WHERE id=?', [db.lastInsertId()]));
});
app.delete('/api/items/:id', requireRole('owner', 'admin'), (req, res) => {
  db.run('UPDATE items SET is_active=0, updated_at=? WHERE org_id=? AND id=?', [db.now(), req.org.id, req.params.id]);
  res.json({ ok: true });
});

/* ------------------------------- invoices ------------------------------- */

function validateInvoicePayload(b, calc, s) {
  const issues = [];
  if (!clean(b.customer_name)) issues.push('Customer name is required');
  if (!clean(b.customer_address)) issues.push('Customer address is required');
  if (!clean(b.customer_state) || !clean(b.customer_state_code)) issues.push('Place of supply (state and code) is required');
  if (!s.shop_name || !s.shop_gstin) issues.push('Complete your store GST details in Settings');
  if (!calc.items.length) issues.push('At least one item is required');
  calc.items.forEach((it, i) => {
    if (!it.description || !it.hsn || !(it.quantity > 0)) issues.push(`Line ${i + 1}: description, HSN and quantity are required`);
  });
  if (/cash/i.test(String(b.payment_mode || '')) && calc.total_amount >= 50000) {
    if (!clean(b.customer_pan)) issues.push('PAN is required for cash purchases of ₹50,000 or more');
    else if (!gst.validPAN(b.customer_pan)) issues.push('PAN must be in ABCDE1234F format');
  } else if (clean(b.customer_pan) && !gst.validPAN(b.customer_pan)) {
    issues.push('PAN must be in ABCDE1234F format');
  }
  if (s.enforce_delivery_address && !clean(b.customer_gstin) && calc.taxable_value >= 50000 && !clean(b.delivery_address)) {
    issues.push('Delivery address is required by Rule 46(e)');
  }
  return issues;
}

app.post('/api/invoices', (req, res) => {
  try {
    const b = req.body || {};
    if (!b.invoice_date) return res.status(400).json({ error: 'Invoice date is required' });
    const s = settings(req.org.id);
    const calc = gst.computeInvoice(b, { ...s, shop_state_code: s.shop_state_code });
    const issues = validateInvoicePayload(b, calc, s);
    if (issues.length) return res.status(422).json({ error: 'Invoice is not compliant', issues });
    const seq = nextDocumentNo(req.org.id, 'invoice', s.invoice_prefix || 'INV', b.invoice_date);
    const t = db.now();
    let invoiceId = null;
    db.run('BEGIN');
    try {
      db.run(`INSERT INTO invoices (org_id,invoice_no,invoice_date,financial_year,customer_id,customer_name,customer_phone,customer_gstin,customer_pan,
        customer_address,customer_state,customer_state_code,delivery_address,delivery_state,delivery_state_code,reverse_charge,is_export,
        export_country,export_app_no,export_app_date,export_under_bond,total_value,subtotal,discount,taxable_value,cgst,sgst,igst,
        old_gold_amount,round_off,total_amount,amount_paid,payment_mode,notes,status,created_by,updated_by,created_at,updated_at)
        VALUES (${Array(39).fill('?').join(',')})`,
      [req.org.id, seq.number, b.invoice_date, seq.fy, b.customer_id ? Number(b.customer_id) : null, clean(b.customer_name), clean(b.customer_phone),
        clean(b.customer_gstin).toUpperCase(), clean(b.customer_pan).toUpperCase(), clean(b.customer_address), clean(b.customer_state),
        clean(b.customer_state_code), clean(b.delivery_address), clean(b.delivery_state), clean(b.delivery_state_code),
        b.reverse_charge ? 1 : 0, b.is_export ? 1 : 0, clean(b.export_country), clean(b.export_app_no), clean(b.export_app_date),
        b.export_under_bond ? 1 : 0, calc.total_value, calc.subtotal, calc.discount, calc.taxable_value, calc.cgst, calc.sgst, calc.igst,
        calc.old_gold_amount, calc.round_off, calc.total_amount, calc.amount_paid, clean(b.payment_mode) || 'Cash', clean(b.notes),
        'issued', req.user.id, req.user.id, t, t]);
      invoiceId = db.lastInsertId();
      calc.items.forEach((it, i) => db.run(`INSERT INTO invoice_items (org_id,invoice_id,item_id,description,hsn,metal,purity,gross_weight,
        net_weight,quantity,unit,rate,making_charge,making_charge_type,gst_rate,taxable_amount,cgst,sgst,igst,amount,line_no)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [req.org.id, invoiceId, it.item_id || null, it.description, it.hsn, it.metal, it.purity, it.gross_weight, it.net_weight,
          it.quantity, it.unit, it.rate, it.making_charge, it.making_charge_type, it.gst_rate, it.taxable_amount, it.cgst, it.sgst,
          it.igst, it.amount, i + 1]));
      db.audit(req.org.id, req.user.id, 'invoice.created', 'invoice', invoiceId, seq.number, req.ip);
      db.run('COMMIT');
    } catch (e) { db.run('ROLLBACK'); throw e; }
    res.status(201).json(loadInvoice(req.org.id, invoiceId));
  } catch (e) { sendError(res, e); }
});

app.get('/api/invoices', (req, res) => {
  const to = clean(req.query.to) || localDate();
  const from = clean(req.query.from) || to.slice(0, 7) + '-01';
  const q = `%${clean(req.query.q)}%`;
  res.json(db.all(`SELECT * FROM invoices WHERE org_id=? AND invoice_date BETWEEN ? AND ? AND (invoice_no LIKE ? OR customer_name LIKE ?)
                   ORDER BY invoice_date DESC, id DESC LIMIT 500`, [req.org.id, from, to, q, q]));
});
app.get('/api/invoices/:id', (req, res) => {
  const inv = loadInvoice(req.org.id, req.params.id);
  if (!inv) return res.status(404).json({ error: 'Invoice not found' });
  res.json(inv);
});
app.put('/api/invoices/:id', (req, res) => {
  const existing = loadInvoice(req.org.id, req.params.id);
  if (!existing) return res.status(404).json({ error: 'Invoice not found' });
  const b = { ...existing, ...(req.body || {}) };
  const s = settings(req.org.id);
  const calc = gst.computeInvoice(b, s);
  const issues = validateInvoicePayload(b, calc, s);
  if (issues.length) return res.status(422).json({ error: 'Invoice is not compliant', issues });
  db.run('BEGIN');
  try {
    db.run(`UPDATE invoices SET invoice_date=?,customer_name=?,customer_phone=?,customer_gstin=?,customer_pan=?,customer_address=?,
      customer_state=?,customer_state_code=?,delivery_address=?,delivery_state=?,delivery_state_code=?,reverse_charge=?,is_export=?,
      export_country=?,export_app_no=?,export_app_date=?,export_under_bond=?,total_value=?,subtotal=?,discount=?,taxable_value=?,
      cgst=?,sgst=?,igst=?,old_gold_amount=?,round_off=?,total_amount=?,amount_paid=?,payment_mode=?,notes=?,updated_by=?,updated_at=?
      WHERE org_id=? AND id=?`,
    [b.invoice_date, clean(b.customer_name), clean(b.customer_phone), clean(b.customer_gstin).toUpperCase(),
      clean(b.customer_pan).toUpperCase(), clean(b.customer_address), clean(b.customer_state), clean(b.customer_state_code),
      clean(b.delivery_address), clean(b.delivery_state), clean(b.delivery_state_code), b.reverse_charge ? 1 : 0, b.is_export ? 1 : 0,
      clean(b.export_country), clean(b.export_app_no), clean(b.export_app_date), b.export_under_bond ? 1 : 0,
      calc.total_value, calc.subtotal, calc.discount, calc.taxable_value, calc.cgst, calc.sgst, calc.igst, calc.old_gold_amount,
      calc.round_off, calc.total_amount, calc.amount_paid, clean(b.payment_mode), clean(b.notes), req.user.id, db.now(), req.org.id, req.params.id]);
    db.run('DELETE FROM invoice_items WHERE org_id=? AND invoice_id=?', [req.org.id, req.params.id]);
    calc.items.forEach((it, i) => db.run(`INSERT INTO invoice_items (org_id,invoice_id,item_id,description,hsn,metal,purity,gross_weight,
      net_weight,quantity,unit,rate,making_charge,making_charge_type,gst_rate,taxable_amount,cgst,sgst,igst,amount,line_no)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [req.org.id, req.params.id, it.item_id || null, it.description, it.hsn, it.metal, it.purity, it.gross_weight, it.net_weight,
        it.quantity, it.unit, it.rate, it.making_charge, it.making_charge_type, it.gst_rate, it.taxable_amount, it.cgst, it.sgst,
        it.igst, it.amount, i + 1]));
    db.audit(req.org.id, req.user.id, 'invoice.updated', 'invoice', req.params.id, existing.invoice_no, req.ip);
    db.run('COMMIT');
  } catch (e) { db.run('ROLLBACK'); throw e; }
  res.json(loadInvoice(req.org.id, req.params.id));
});
app.delete('/api/invoices/:id', requireRole('owner', 'admin'), (req, res) => {
  db.run('DELETE FROM invoice_items WHERE org_id=? AND invoice_id=?', [req.org.id, req.params.id]);
  db.run('DELETE FROM invoices WHERE org_id=? AND id=?', [req.org.id, req.params.id]);
  res.json({ ok: true });
});

/* ------------------------------ vouchers -------------------------------- */

app.get('/api/vouchers', (req, res) => {
  const to = clean(req.query.to) || localDate();
  const from = clean(req.query.from) || to.slice(0, 7) + '-01';
  res.json(db.all(`SELECT * FROM receipt_vouchers WHERE org_id=? AND voucher_date BETWEEN ? AND ? ORDER BY voucher_date DESC, id DESC LIMIT 500`,
    [req.org.id, from, to]));
});
app.post('/api/vouchers', (req, res) => {
  const b = req.body || {};
  if (!b.voucher_date) return res.status(400).json({ error: 'Voucher date is required' });
  if (!clean(b.customer_name)) return res.status(400).json({ error: 'Customer name is required' });
  const s = settings(req.org.id);
  const calc = gst.computeVoucher(b, s);
  const seq = nextDocumentNo(req.org.id, 'receipt_voucher', 'RV', b.voucher_date);
  const t = db.now();
  db.run(`INSERT INTO receipt_vouchers (org_id,voucher_no,voucher_date,financial_year,customer_id,customer_name,customer_phone,
    customer_gstin,customer_pan,customer_address,customer_state,customer_state_code,receipt_type,amount,tax_rate,cgst,sgst,igst,
    old_gold_weight,old_gold_purity,old_gold_rate,old_gold_value,total_amount,payment_mode,reverse_charge,notes,status,created_by,
    updated_by,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  [req.org.id, seq.number, b.voucher_date, seq.fy, b.customer_id || null, clean(b.customer_name), clean(b.customer_phone),
    clean(b.customer_gstin).toUpperCase(), clean(b.customer_pan).toUpperCase(), clean(b.customer_address), clean(b.customer_state),
    clean(b.customer_state_code), b.receipt_type || 'advance', calc.amount, calc.rate, calc.cgst, calc.sgst, calc.igst,
    Number(b.old_gold_weight) || 0, clean(b.old_gold_purity), Number(b.old_gold_rate) || 0, calc.old_gold_value, calc.total_amount,
    clean(b.payment_mode) || 'Cash', b.reverse_charge ? 1 : 0, clean(b.notes), 'issued', req.user.id, req.user.id, t, t]);
  res.status(201).json(db.get('SELECT * FROM receipt_vouchers WHERE id=?', [db.lastInsertId()]));
});
app.put('/api/vouchers/:id', (req, res) => {
  const existing = db.get('SELECT * FROM receipt_vouchers WHERE org_id=? AND id=?', [req.org.id, req.params.id]);
  if (!existing) return res.status(404).json({ error: 'Voucher not found' });
  const b = { ...existing, ...(req.body || {}) };
  const calc = gst.computeVoucher(b, settings(req.org.id));
  db.run(`UPDATE receipt_vouchers SET voucher_date=?,customer_name=?,customer_phone=?,customer_gstin=?,customer_pan=?,customer_address=?,
    customer_state=?,customer_state_code=?,receipt_type=?,amount=?,tax_rate=?,cgst=?,sgst=?,igst=?,old_gold_weight=?,old_gold_purity=?,
    old_gold_rate=?,old_gold_value=?,total_amount=?,payment_mode=?,notes=?,updated_by=?,updated_at=? WHERE org_id=? AND id=?`,
  [b.voucher_date, clean(b.customer_name), clean(b.customer_phone), clean(b.customer_gstin).toUpperCase(), clean(b.customer_pan).toUpperCase(),
    clean(b.customer_address), clean(b.customer_state), clean(b.customer_state_code), b.receipt_type, calc.amount, calc.rate,
    calc.cgst, calc.sgst, calc.igst, Number(b.old_gold_weight) || 0, clean(b.old_gold_purity), Number(b.old_gold_rate) || 0,
    calc.old_gold_value, calc.total_amount, clean(b.payment_mode), clean(b.notes), req.user.id, db.now(), req.org.id, req.params.id]);
  res.json(db.get('SELECT * FROM receipt_vouchers WHERE id=?', [req.params.id]));
});
app.delete('/api/vouchers/:id', requireRole('owner', 'admin'), (req, res) => {
  db.run('DELETE FROM receipt_vouchers WHERE org_id=? AND id=?', [req.org.id, req.params.id]);
  res.json({ ok: true });
});

/* --------------------------- reports/exports ---------------------------- */

app.get('/api/reports', (req, res) => {
  const to = clean(req.query.to) || localDate();
  const from = clean(req.query.from) || to.slice(0, 7) + '-01';
  const { invoices, detailRows } = reportData(req.org.id, from, to);
  const sum = (k) => money(invoices.reduce((a, v) => a + (Number(v[k]) || 0), 0));
  res.json({ from, to, invoices, detailRows, summary: {
    count: invoices.length, taxable: sum('taxable_value'), cgst: sum('cgst'), sgst: sum('sgst'),
    igst: sum('igst'), total: sum('total_amount'),
  } });
});
app.get('/api/export/excel', (req, res) => {
  const to = clean(req.query.to) || localDate();
  const from = clean(req.query.from) || to.slice(0, 7) + '-01';
  const { invoices, detailRows } = reportData(req.org.id, from, to);
  const buf = gstExcel(invoices, detailRows, { from, to }, settings(req.org.id));
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="Billerboard_Report_${from}_to_${to}.xlsx"`);
  res.send(buf);
});
app.get('/api/export/report-pdf', async (req, res) => {
  const to = clean(req.query.to) || localDate();
  const from = clean(req.query.from) || to.slice(0, 7) + '-01';
  const { invoices } = reportData(req.org.id, from, to);
  const buf = await gstReportPDF(invoices, { from, to }, settings(req.org.id));
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="Billerboard_GST_Report_${from}_to_${to}.pdf"`);
  res.send(buf);
});
app.get('/api/export/json', (req, res) => {
  const to = clean(req.query.to) || localDate();
  const from = clean(req.query.from) || to.slice(0, 7) + '-01';
  const { invoices, detailRows } = reportData(req.org.id, from, to);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="Billerboard_GSTR1_${from}_to_${to}.json"`);
  res.send(JSON.stringify(gstJson(invoices, detailRows, { from, to }, settings(req.org.id)), null, 2));
});
app.get('/api/invoices/:id/pdf', async (req, res) => {
  const inv = loadInvoice(req.org.id, req.params.id);
  if (!inv) return res.status(404).json({ error: 'Invoice not found' });
  const buf = await invoicePDF(inv, settings(req.org.id), 'all');
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${inv.invoice_no.replace(/[^a-zA-Z0-9-]/g, '_')}.pdf"`);
  res.send(buf);
});
app.get('/api/vouchers/:id/pdf', async (req, res) => {
  const v = db.get('SELECT * FROM receipt_vouchers WHERE org_id=? AND id=?', [req.org.id, req.params.id]);
  if (!v) return res.status(404).json({ error: 'Voucher not found' });
  const buf = await receiptVoucherPDF(v, settings(req.org.id));
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${v.voucher_no.replace(/[^a-zA-Z0-9-]/g, '_')}.pdf"`);
  res.send(buf);
});

app.use((err, req, res, next) => {
  console.error(err);
  sendError(res, err, 500);
});

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`\n  Billerboard MVP running at http://localhost:${PORT}`);
    console.log(`  Database: ${db.DB_FILE}`);
    console.log(`  Email: ${emailConfigured() ? 'configured' : 'not configured (password reset links will not be sent)'}\n`);
  });
}

module.exports = app;
