/**
 * Billerboard MVP automated tests.
 * Run with:  npm test
 *
 * Uses a throwaway SQLite file and an in-process HTTP server, so no internet
 * and no running server are required.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dbFile = path.join(os.tmpdir(), `billerboard-test-${process.pid}-${Date.now()}.db`);
const siteDir = path.join(os.tmpdir(), `billerboard-site-${process.pid}-${Date.now()}`);
fs.mkdirSync(siteDir, { recursive: true });
process.env.BB_DB_FILE = dbFile;
process.env.MOJERAZZ_SITE_DIR = siteDir;

let server;
let base;
let db;

class Client {
  constructor() { this.cookie = ''; }
  async req(method, p, body) {
    const headers = {};
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (this.cookie) headers.cookie = this.cookie;
    const res = await fetch(base + p, {
      method, headers, redirect: 'manual',
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const setCookies = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    if (setCookies.length) this.cookie = setCookies.map((c) => c.split(';')[0]).join('; ');
    const ct = res.headers.get('content-type') || '';
    let data;
    if (ct.includes('application/json')) data = await res.json();
    else data = Buffer.from(await res.arrayBuffer());
    return { status: res.status, data, headers: res.headers, ct };
  }
}

const owner = new Client();
const other = new Client();
const staff = new Client();

const STORE = {
  shop_name: 'Mohit Jewellers',
  shop_address: 'Main Bazaar',
  shop_city: 'Bahadurgarh',
  shop_state: 'Haryana',
  shop_state_code: '06',
  shop_pincode: '124507',
  shop_gstin: '06AVJPK9779N1ZI',
  invoice_prefix: 'MJR',
  terms: 'Thank you for your visit and Have a nice day.',
  signatory_name: 'RAJESH KUMAR',
  default_gst_rate: 3,
};

const line = (over = {}) => ({
  description: 'Gold Chain', hsn: '7113', metal: 'Gold', purity: '22K',
  net_weight: 10, rate: 6600, making_charge: 500, making_charge_type: 'fixed',
  quantity: 1, unit: 'GRM', gst_rate: 3, ...over,
});

const invoiceBody = (over = {}) => ({
  invoice_date: '2026-12-04', payment_mode: 'Cash',
  customer_name: 'Test Buyer', customer_pan: 'ABCDE1234F',
  customer_address: 'Delhi Road', customer_state: 'Haryana', customer_state_code: '06',
  items: [line()], ...over,
});

before(async () => {
  const app = require('../server/index');
  db = require('../server/db');
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  if (server) server.close();
  try { fs.unlinkSync(dbFile); } catch { /* ignore */ }
  try { fs.unlinkSync(dbFile + '.tmp'); } catch { /* ignore */ }
  try { fs.unlinkSync(dbFile + '-wal'); } catch { /* ignore */ }
  try { fs.unlinkSync(dbFile + '-shm'); } catch { /* ignore */ }
  try { fs.rmSync(siteDir, { recursive: true, force: true }); } catch { /* ignore */ }
});

let ownerOrgId = null;
let secondUserId = null;

test('signup creates user, organisation, settings and seeded master data', async () => {
  const res = await owner.req('POST', '/api/auth/signup', {
    name: 'Mohit', shop_name: 'Mohit Jewellers', email: 'm@example.com', password: 'secret123',
  });
  assert.equal(res.status, 201);
  assert.equal(res.data.ok, true);
  ownerOrgId = res.data.org_id;
  assert.ok(ownerOrgId);

  const store = await owner.req('GET', '/api/store');
  assert.equal(store.status, 200);
  assert.equal(store.data.settings.shop_name, 'Mohit Jewellers');
  assert.equal(store.data.settings.terms, 'Thank you for your visit and Have a nice day.');

  const items = await owner.req('GET', '/api/items');
  assert.equal(items.data.length, 16);
  const rates = await owner.req('GET', '/api/rates');
  assert.equal(rates.data.length, 10);
});

test('duplicate email and short password are rejected', async () => {
  const dup = await owner.req('POST', '/api/auth/signup', {
    name: 'X', shop_name: 'X', email: 'M@Example.com', password: 'secret123',
  });
  assert.equal(dup.status, 409);
  const short = await owner.req('POST', '/api/auth/signup', {
    name: 'X', shop_name: 'X', email: 'x@example.com', password: '123',
  });
  assert.equal(short.status, 400);
});

test('unauthenticated API access is blocked and health works', async () => {
  const anon = new Client();
  const res = await anon.req('GET', '/api/customers');
  assert.equal(res.status, 401);
  const health = await anon.req('GET', '/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.data.app, 'Billerboard');
  assert.equal(health.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(health.headers.get('x-frame-options'), 'DENY');
  assert.match(health.headers.get('content-security-policy') || '', /default-src 'self'/);
  assert.match(health.headers.get('content-security-policy') || '', /frame-ancestors 'none'/);
  assert.equal(typeof health.data.email, 'boolean');
});

test('password reset email has a one-hour link and escaped name', () => {
  const { passwordResetEmail } = require('../server/lib/mailer');
  const mail = passwordResetEmail({ name: 'A & B', link: 'https://example.com/?reset=abc123' });
  assert.match(mail.subject, /Reset your Billerboard password/);
  assert.match(mail.text, /1 hour/);
  assert.match(mail.html, /A &amp; B/);
  assert.match(mail.html, /reset=abc123/);
});

test('mailer posts a reset email to Brevo without exposing the key', async () => {
  const mailer = require('../server/lib/mailer');
  const saved = {
    key: process.env.BREVO_API_KEY,
    from: process.env.MAIL_FROM,
    fetch: global.fetch,
  };
  process.env.BREVO_API_KEY = 'test-brevo-key';
  process.env.MAIL_FROM = 'no-reply@example.com';
  let captured = null;
  global.fetch = async (url, opts) => {
    captured = { url: String(url), opts };
    return { ok: true, status: 200, text: async () => '' };
  };
  try {
    const mail = mailer.passwordResetEmail({ name: 'Test', link: 'https://example.com/?reset=token1' });
    const result = await mailer.sendMail({ to: 'user@example.com', ...mail });
    assert.deepEqual(result, { sent: true, provider: 'brevo' });
    assert.match(captured.url, /^https:\/\/api\.brevo\.com\/v3\/smtp\/email$/);
    assert.equal(captured.opts.headers['api-key'], 'test-brevo-key');
    const body = JSON.parse(captured.opts.body);
    assert.equal(body.sender.email, 'no-reply@example.com');
    assert.equal(body.to[0].email, 'user@example.com');
    assert.match(body.htmlContent, /reset=token1/);
  } finally {
    global.fetch = saved.fetch;
    if (saved.key === undefined) delete process.env.BREVO_API_KEY; else process.env.BREVO_API_KEY = saved.key;
    if (saved.from === undefined) delete process.env.MAIL_FROM; else process.env.MAIL_FROM = saved.from;
  }
});

test('rate limiter blocks requests above the limit', () => {
  const { rateLimit } = require('../server/lib/security');
  const limiter = rateLimit({ windowMs: 60_000, max: 2 });
  const run = () => {
    const res = {
      headers: {},
      setHeader(name, value) { this.headers[name] = value; },
      status(code) { this.code = code; return this; },
      json(body) { this.body = body; return this; },
    };
    let nextCalled = false;
    limiter({ ip: '203.0.113.9' }, res, () => { nextCalled = true; });
    return { res, nextCalled };
  };
  assert.equal(run().nextCalled, true);
  assert.equal(run().nextCalled, true);
  const blocked = run();
  assert.equal(blocked.nextCalled, false);
  assert.equal(blocked.res.code, 429);
  assert.equal(blocked.res.headers['RateLimit-Remaining'], '0');
});

test('login works and me lists the organisation', async () => {
  const res = await owner.req('POST', '/api/auth/login', { email: 'M@EXAMPLE.COM', password: 'secret123' });
  assert.equal(res.status, 200);
  const me = await owner.req('GET', '/api/auth/me');
  assert.equal(me.data.user.email, 'm@example.com');
  assert.equal(me.data.organizations.length, 1);
  assert.equal(me.data.organizations[0].role, 'owner');
});

test('store settings and rate card can be updated', async () => {
  const put = await owner.req('PUT', '/api/store', STORE);
  assert.equal(put.status, 200);
  assert.equal(put.data.shop_gstin, '06AVJPK9779N1ZI');
  assert.equal(put.data.enforce_delivery_address, 0);

  const rates = (await owner.req('GET', '/api/rates')).data;
  const updated = await owner.req('PUT', '/api/rates', {
    rates: rates.map((r, i) => ({ id: r.id, rate_per_gram: i === 0 ? 7200 : 6600 })),
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.data.rates[0].rate_per_gram, 7200);
});

test('owner base rates auto-convert all purities and sync the website feed', async () => {
  const put = await owner.req('PUT', '/api/rates', { gold24k: 7500, silver999: 150 });
  assert.equal(put.status, 200, JSON.stringify(put.data));
  assert.equal(put.data.sync.ok, true);

  const list = (await owner.req('GET', '/api/rates')).data;
  const rateFor = (metal, purity) => list.find((r) => r.metal === metal && r.purity === purity).rate_per_gram;
  assert.equal(rateFor('Gold', '24K'), 7500);
  assert.equal(rateFor('Gold', '22K'), 6875);
  assert.equal(rateFor('Gold', '18K'), 5625);
  assert.equal(rateFor('Gold', '14K'), 4375);
  assert.equal(rateFor('Gold', '9K'), 2812.5);
  assert.equal(rateFor('Silver', '999'), 150);
  assert.equal(rateFor('Silver', '925'), 138.75);
  assert.equal(rateFor('Silver', '80%'), 120);
  assert.equal(rateFor('Silver', '70%'), 105);
  assert.equal(rateFor('Silver', '50%'), 75);

  const feed = await owner.req('GET', '/api/public/rates/mohit-jewellers');
  assert.equal(feed.status, 200);
  assert.equal(feed.data.base.gold24k, 7500);
  assert.equal(feed.data.base.silver999, 150);
  assert.equal(feed.data.rates.find((r) => r.purity === '22K').rate_per_gram, 6875);
  assert.match(feed.headers.get('access-control-allow-origin') || '', /\*/);

  const snapshot = JSON.parse(fs.readFileSync(path.join(siteDir, 'rates.json'), 'utf8'));
  assert.equal(snapshot.base.gold24k, 7500);
  assert.equal(snapshot.note.includes('Product prices are not published'), true);
});

test('rate reminders can be snoozed or marked no-change', async () => {
  const initial = await owner.req('GET', '/api/rate-reminders');
  assert.equal(initial.status, 200);
  assert.equal(initial.data.slots.length, 3);
  assert.equal(initial.data.reminders.length, 3);

  const nochange = await owner.req('POST', '/api/rate-reminders/beginning/action', { action: 'nochange' });
  assert.equal(nochange.status, 200);
  assert.equal(nochange.data.reminders.find((r) => r.id === 'beginning').status, 'nochange');

  const snooze = await owner.req('POST', '/api/rate-reminders/afternoon/action', { action: 'snooze', minutes: 30 });
  assert.equal(snooze.status, 200);
  const afternoon = snooze.data.reminders.find((r) => r.id === 'afternoon');
  assert.equal(afternoon.status, 'snoozed');
  assert.ok(afternoon.snoozed_until);

  const bad = await owner.req('POST', '/api/rate-reminders/closing/action', { action: 'unknown' });
  assert.equal(bad.status, 400);
});

test('customer create, update and list are tenant scoped', async () => {
  const created = await owner.req('POST', '/api/customers', {
    name: 'Test Buyer', phone: '9999999999', address: 'Delhi Road', state: 'Haryana', state_code: '06',
  });
  assert.equal(created.status, 201);
  const id = created.data.id;
  const upd = await owner.req('PUT', `/api/customers/${id}`, { name: 'Test Buyer Updated' });
  assert.equal(upd.data.name, 'Test Buyer Updated');
  const list = await owner.req('GET', '/api/customers');
  assert.equal(list.data.length, 1);
  assert.equal(list.data[0].name, 'Test Buyer Updated');
});

test('intra-state invoice gets CGST + SGST and a FY number', async () => {
  const res = await owner.req('POST', '/api/invoices', invoiceBody());
  assert.equal(res.status, 201, JSON.stringify(res.data));
  assert.equal(res.data.invoice_no, 'MJR/2026-27/0001');
  assert.equal(res.data.financial_year, '2026-27');
  assert.equal(res.data.cgst, 997.5);
  assert.equal(res.data.sgst, 997.5);
  assert.equal(res.data.igst, 0);
  assert.equal(res.data.taxable_value, 66500);
  assert.equal(res.data.total_amount, 68495);
  assert.equal(res.data.items.length, 1);
});

test('invoice numbering increments per financial year', async () => {
  const res = await owner.req('POST', '/api/invoices', invoiceBody());
  assert.equal(res.status, 201, JSON.stringify(res.data));
  assert.equal(res.data.invoice_no, 'MJR/2026-27/0002');
});

test('inter-state invoice gets IGST instead of CGST/SGST', async () => {
  const res = await owner.req('POST', '/api/invoices', invoiceBody({
    customer_state: 'Maharashtra', customer_state_code: '27',
  }));
  assert.equal(res.status, 201, JSON.stringify(res.data));
  assert.equal(res.data.cgst, 0);
  assert.equal(res.data.sgst, 0);
  assert.equal(res.data.igst, 1995);
});

test('cash purchases of 50,000 or more require a valid PAN', async () => {
  const noPan = await owner.req('POST', '/api/invoices', invoiceBody({ customer_pan: '' }));
  assert.equal(noPan.status, 422);
  assert.match(noPan.data.issues.join(' '), /PAN/);

  const badPan = await owner.req('POST', '/api/invoices', invoiceBody({ customer_pan: 'ABCDE123' }));
  assert.equal(badPan.status, 422);

  const nonCash = await owner.req('POST', '/api/invoices', invoiceBody({ payment_mode: 'UPI', customer_pan: '' }));
  assert.equal(nonCash.status, 201, JSON.stringify(nonCash.data));
});

test('editing an invoice keeps its original number', async () => {
  const res = await owner.req('PUT', '/api/invoices/1', invoiceBody({ invoice_date: '2026-12-05' }));
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.invoice_no, 'MJR/2026-27/0001');
  assert.equal(res.data.invoice_date, '2026-12-05');
});

test('invoice PDF and report exports are generated', async () => {
  const pdf = await owner.req('GET', '/api/invoices/1/pdf');
  assert.equal(pdf.status, 200);
  assert.match(pdf.ct, /application\/pdf/);
  assert.ok(pdf.data.length > 1000);

  const excel = await owner.req('GET', '/api/export/excel?from=2026-12-01&to=2026-12-31');
  assert.equal(excel.status, 200);
  assert.ok(excel.data.length > 1000);

  const json = await owner.req('GET', '/api/export/json?from=2026-12-01&to=2026-12-31');
  assert.equal(json.status, 200);
  assert.equal(json.data.gstin, '06AVJPK9779N1ZI');

  const report = await owner.req('GET', '/api/export/report-pdf?from=2026-12-01&to=2026-12-31');
  assert.equal(report.status, 200);
  assert.match(report.ct, /application\/pdf/);
});

test('receipt voucher: advance carries GST, old gold does not', async () => {
  const res = await owner.req('POST', '/api/vouchers', {
    voucher_date: '2026-12-04', receipt_type: 'both', customer_name: 'Test Buyer',
    customer_state: 'Haryana', customer_state_code: '06',
    amount: 10000, tax_rate: 3, old_gold_weight: 5, old_gold_purity: '22K', old_gold_rate: 6000,
  });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  assert.equal(res.data.voucher_no, 'RV/2026-27/0001');
  assert.equal(res.data.cgst, 150);
  assert.equal(res.data.sgst, 150);
  assert.equal(res.data.old_gold_value, 30000);
  assert.equal(res.data.total_amount, 40300);

  const pdf = await owner.req('GET', `/api/vouchers/${res.data.id}/pdf`);
  assert.equal(pdf.status, 200);
  assert.ok(pdf.data.length > 1000);
});

test('tenant isolation: a second store cannot see the first store data', async () => {
  const res = await other.req('POST', '/api/auth/signup', {
    name: 'Other', shop_name: 'Other Store', email: 'o@example.com', password: 'secret123',
  });
  assert.equal(res.status, 201);
  secondUserId = res.data.user.id;

  const customers = await other.req('GET', '/api/customers');
  assert.deepEqual(customers.data, []);
  const invoices = await other.req('GET', '/api/invoices?from=2026-12-01&to=2026-12-31');
  assert.deepEqual(invoices.data, []);
  const store = await other.req('GET', '/api/store');
  assert.equal(store.data.settings.shop_name, 'Other Store');
});

test('staff role can create invoices but cannot delete', async () => {
  // Promote the second user to staff in the first store.
  db.run("INSERT INTO memberships (org_id, user_id, role, status, created_at, updated_at) VALUES (?,?,?,?,?,?)",
    [ownerOrgId, secondUserId, 'staff', 'active', db.now(), db.now()]);

  const store = await staff.req('POST', '/api/auth/login', { email: 'o@example.com', password: 'secret123' });
  assert.equal(store.status, 200);

  const scoped = await staff.req('GET', `/api/invoices?org_id=${ownerOrgId}&from=2026-12-01&to=2026-12-31`);
  assert.equal(scoped.status, 200);
  assert.ok(scoped.data.length >= 3);

  const del = await staff.req('DELETE', `/api/invoices/1?org_id=${ownerOrgId}`);
  assert.equal(del.status, 403);

  const rateEdit = await staff.req('PUT', `/api/rates?org_id=${ownerOrgId}`, { gold24k: 9999, silver999: 999 });
  assert.equal(rateEdit.status, 403);
});

test('password reset request and confirm change the password', async () => {
  const req = await other.req('POST', '/api/auth/password-reset/request', { email: 'o@example.com' });
  assert.equal(req.status, 200);
  assert.ok(req.data.dev_token);
  const confirm = await other.req('POST', '/api/auth/password-reset/confirm', {
    token: req.data.dev_token, password: 'newsecret123',
  });
  assert.equal(confirm.status, 200);
  const login = await other.req('POST', '/api/auth/login', { email: 'o@example.com', password: 'newsecret123' });
  assert.equal(login.status, 200);
});

test('unauthenticated auth check returns no user (no console error)', async () => {
  const anon = new Client();
  const me = await anon.req('GET', '/api/auth/me');
  assert.equal(me.status, 200);
  assert.equal(me.data.user, null);
});

test('logout revokes the session', async () => {
  const out = await other.req('POST', '/api/auth/logout');
  assert.equal(out.status, 200);
  const me = await other.req('GET', '/api/auth/me');
  assert.equal(me.status, 200);
  assert.equal(me.data.user, null);
});
