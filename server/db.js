/**
 * Billerboard MVP database.
 *
 * Uses Node's built-in `node:sqlite` so the MVP needs no database server and
 * works offline in development. For hosted SaaS, port the same tables to
 * PostgreSQL later (see docs/POSTGRES_SCHEMA.sql).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = path.join(__dirname, '..', 'data');
const DB_FILE = process.env.BB_DB_FILE || path.join(DATA_DIR, 'billerboard.db');

let db;

function getDb() {
  if (!db) throw new Error('Database not initialised');
  return db;
}

function run(sql, params = []) {
  return getDb().prepare(sql).run(...params);
}

function all(sql, params = []) {
  return getDb().prepare(sql).all(...params);
}

function get(sql, params = []) {
  return getDb().prepare(sql).get(...params) || null;
}

function lastInsertId() {
  return Number(get('SELECT last_insert_rowid() AS id').id);
}

function now() {
  return new Date().toISOString();
}

const SCHEMA = `
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL,
  email_normalized TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  email_verified_at TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  last_login_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS organizations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  created_by INTEGER REFERENCES users(id),
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS memberships (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('owner','admin','staff','accountant')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('invited','active','disabled')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(org_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_memberships_user ON memberships(user_id);

CREATE TABLE IF NOT EXISTS sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  ip_address TEXT DEFAULT '',
  user_agent TEXT DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS email_tokens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_type TEXT NOT NULL CHECK (token_type IN ('verify','reset')),
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS org_settings (
  org_id INTEGER PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  shop_name TEXT NOT NULL DEFAULT '',
  shop_address TEXT NOT NULL DEFAULT '',
  shop_city TEXT NOT NULL DEFAULT '',
  shop_state TEXT NOT NULL DEFAULT '',
  shop_state_code TEXT NOT NULL DEFAULT '',
  shop_pincode TEXT NOT NULL DEFAULT '',
  shop_phone TEXT NOT NULL DEFAULT '',
  shop_email TEXT NOT NULL DEFAULT '',
  shop_gstin TEXT NOT NULL DEFAULT '',
  shop_pan TEXT NOT NULL DEFAULT '',
  invoice_prefix TEXT NOT NULL DEFAULT 'INV',
  bank_name TEXT NOT NULL DEFAULT '',
  bank_account TEXT NOT NULL DEFAULT '',
  bank_ifsc TEXT NOT NULL DEFAULT '',
  upi_id TEXT NOT NULL DEFAULT '',
  terms TEXT NOT NULL DEFAULT 'Thank you for your visit and Have a nice day.',
  enforce_delivery_address INTEGER NOT NULL DEFAULT 0,
  logo_data TEXT NOT NULL DEFAULT '',
  signatory_name TEXT NOT NULL DEFAULT '',
  signatory_designation TEXT NOT NULL DEFAULT 'Authorised Signatory',
  signature_data TEXT NOT NULL DEFAULT '',
  default_gst_rate REAL NOT NULL DEFAULT 3,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS customers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  phone TEXT DEFAULT '',
  email TEXT DEFAULT '',
  address TEXT DEFAULT '',
  city TEXT DEFAULT '',
  state TEXT DEFAULT '',
  state_code TEXT DEFAULT '',
  gstin TEXT DEFAULT '',
  pan TEXT DEFAULT '',
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_customers_org ON customers(org_id, name);

CREATE TABLE IF NOT EXISTS metal_rates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  metal TEXT NOT NULL,
  purity TEXT NOT NULL,
  label TEXT DEFAULT '',
  rate_per_gram REAL NOT NULL DEFAULT 0,
  updated_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(org_id, metal, purity)
);

CREATE TABLE IF NOT EXISTS items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT DEFAULT '',
  hsn TEXT DEFAULT '7113',
  metal TEXT DEFAULT 'Gold',
  purity TEXT DEFAULT '22K',
  gross_weight REAL DEFAULT 0,
  net_weight REAL DEFAULT 0,
  making_charge REAL DEFAULT 0,
  making_charge_type TEXT DEFAULT 'fixed' CHECK (making_charge_type IN ('fixed','percent')),
  gst_rate REAL DEFAULT 3,
  unit TEXT DEFAULT 'GRM',
  is_active INTEGER DEFAULT 1,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_items_org ON items(org_id, name);

CREATE TABLE IF NOT EXISTS document_sequences (
  org_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  doc_type TEXT NOT NULL CHECK (doc_type IN ('invoice','receipt_voucher')),
  prefix TEXT NOT NULL,
  financial_year TEXT NOT NULL,
  last_seq INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY(org_id, doc_type, prefix, financial_year)
);

CREATE TABLE IF NOT EXISTS invoices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  invoice_no TEXT NOT NULL,
  invoice_date TEXT NOT NULL,
  financial_year TEXT NOT NULL,
  customer_id INTEGER REFERENCES customers(id),
  customer_name TEXT NOT NULL,
  customer_phone TEXT DEFAULT '',
  customer_gstin TEXT DEFAULT '',
  customer_pan TEXT DEFAULT '',
  customer_address TEXT DEFAULT '',
  customer_state TEXT DEFAULT '',
  customer_state_code TEXT DEFAULT '',
  delivery_address TEXT DEFAULT '',
  delivery_state TEXT DEFAULT '',
  delivery_state_code TEXT DEFAULT '',
  reverse_charge INTEGER DEFAULT 0,
  is_export INTEGER DEFAULT 0,
  export_country TEXT DEFAULT '',
  export_app_no TEXT DEFAULT '',
  export_app_date TEXT DEFAULT '',
  export_under_bond INTEGER DEFAULT 0,
  total_value REAL DEFAULT 0,
  subtotal REAL DEFAULT 0,
  discount REAL DEFAULT 0,
  taxable_value REAL DEFAULT 0,
  cgst REAL DEFAULT 0,
  sgst REAL DEFAULT 0,
  igst REAL DEFAULT 0,
  old_gold_amount REAL DEFAULT 0,
  round_off REAL DEFAULT 0,
  total_amount REAL DEFAULT 0,
  amount_paid REAL DEFAULT 0,
  payment_mode TEXT DEFAULT '',
  notes TEXT DEFAULT '',
  status TEXT DEFAULT 'issued' CHECK (status IN ('draft','issued','cancelled')),
  created_by INTEGER REFERENCES users(id),
  updated_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(org_id, invoice_no)
);
CREATE INDEX IF NOT EXISTS idx_invoices_org_date ON invoices(org_id, invoice_date DESC, id DESC);

CREATE TABLE IF NOT EXISTS invoice_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  item_id INTEGER REFERENCES items(id),
  description TEXT NOT NULL,
  hsn TEXT DEFAULT '',
  metal TEXT DEFAULT '',
  purity TEXT DEFAULT '',
  gross_weight REAL DEFAULT 0,
  net_weight REAL DEFAULT 0,
  quantity REAL DEFAULT 1,
  unit TEXT DEFAULT 'GRM',
  rate REAL DEFAULT 0,
  making_charge REAL DEFAULT 0,
  making_charge_type TEXT DEFAULT 'fixed' CHECK (making_charge_type IN ('fixed','percent')),
  gst_rate REAL DEFAULT 3,
  taxable_amount REAL DEFAULT 0,
  cgst REAL DEFAULT 0,
  sgst REAL DEFAULT 0,
  igst REAL DEFAULT 0,
  amount REAL DEFAULT 0,
  line_no INTEGER DEFAULT 1
);
CREATE INDEX IF NOT EXISTS idx_invoice_items_invoice ON invoice_items(invoice_id);

CREATE TABLE IF NOT EXISTS receipt_vouchers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  voucher_no TEXT NOT NULL,
  voucher_date TEXT NOT NULL,
  financial_year TEXT NOT NULL,
  customer_id INTEGER REFERENCES customers(id),
  customer_name TEXT NOT NULL,
  customer_phone TEXT DEFAULT '',
  customer_gstin TEXT DEFAULT '',
  customer_pan TEXT DEFAULT '',
  customer_address TEXT DEFAULT '',
  customer_state TEXT DEFAULT '',
  customer_state_code TEXT DEFAULT '',
  receipt_type TEXT DEFAULT 'advance' CHECK (receipt_type IN ('advance','old_gold','both')),
  amount REAL DEFAULT 0,
  tax_rate REAL DEFAULT 0,
  cgst REAL DEFAULT 0,
  sgst REAL DEFAULT 0,
  igst REAL DEFAULT 0,
  old_gold_weight REAL DEFAULT 0,
  old_gold_purity TEXT DEFAULT '',
  old_gold_rate REAL DEFAULT 0,
  old_gold_value REAL DEFAULT 0,
  total_amount REAL DEFAULT 0,
  payment_mode TEXT DEFAULT 'Cash',
  reverse_charge INTEGER DEFAULT 0,
  notes TEXT DEFAULT '',
  status TEXT DEFAULT 'issued' CHECK (status IN ('issued','cancelled')),
  created_by INTEGER REFERENCES users(id),
  updated_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(org_id, voucher_no)
);
CREATE INDEX IF NOT EXISTS idx_vouchers_org_date ON receipt_vouchers(org_id, voucher_date DESC, id DESC);

CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id),
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT DEFAULT '',
  details TEXT DEFAULT '',
  ip_address TEXT DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_org ON audit_logs(org_id, created_at DESC);

CREATE TABLE IF NOT EXISTS rate_reminders (
  org_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  slot TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','snoozed','done','nochange')),
  snoozed_until TEXT,
  note TEXT DEFAULT '',
  updated_by INTEGER REFERENCES users(id),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (org_id, day, slot)
);
CREATE INDEX IF NOT EXISTS idx_rate_reminders_org_day ON rate_reminders(org_id, day);
`;

const DEFAULT_RATES = [
  ['Gold', '24K', 'Gold 24K (999)'],
  ['Gold', '22K', 'Gold 22K (916)'],
  ['Gold', '18K', 'Gold 18K (750)'],
  ['Gold', '14K', 'Gold 14K (585)'],
  ['Gold', '9K', 'Gold 9K (375)'],
  ['Silver', '999', 'Silver 999 (Pure)'],
  ['Silver', '925', 'Silver 925 (92.5%)'],
  ['Silver', '80%', 'Silver 80% (handmade)'],
  ['Silver', '70%', 'Silver 70%'],
  ['Silver', '50%', 'Silver 50%'],
];

const DEFAULT_ITEMS = [
  ['Gold Chain', 'Gold', '22K', '7113'],
  ['Gold Ring', 'Gold', '22K', '7113'],
  ['Gold Bangle', 'Gold', '22K', '7113'],
  ['Gold Bracelet', 'Gold', '22K', '7113'],
  ['Gold Necklace / Haar', 'Gold', '22K', '7113'],
  ['Gold Mangalsutra', 'Gold', '22K', '7113'],
  ['Gold Pendant / Locket', 'Gold', '22K', '7113'],
  ['Gold Anklet (Payal)', 'Gold', '22K', '7113'],
  ['Gold Coin 24K', 'Gold', '24K', '7113'],
  ['18K Gold Ring', 'Gold', '18K', '7113'],
  ['14K Gold Ring', 'Gold', '14K', '7113'],
  ['Silver Chain', 'Silver', '925', '7113'],
  ['Silver Ring', 'Silver', '925', '7113'],
  ['Silver Bangle', 'Silver', '925', '7113'],
  ['Silver Coin 999', 'Silver', '999', '7114'],
  ['Silver Idol / Statue', 'Silver', '925', '7114'],
];

function init() {
  fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
  db = new DatabaseSync(DB_FILE);
  // WAL mode is required by Litestream (hosted backups) and gives better
  // read concurrency for the local app as well.
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec(SCHEMA);
}

function hashSecret(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password, stored) {
  const [salt, expected] = String(stored || '').split(':');
  if (!salt || !expected) return false;
  const actual = crypto.scryptSync(String(password), salt, 64);
  const expectedBuf = Buffer.from(expected, 'hex');
  return actual.length === expectedBuf.length && crypto.timingSafeEqual(actual, expectedBuf);
}

function createToken() {
  return crypto.randomBytes(32).toString('base64url');
}

function slugify(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
}

function uniqueSlug(base) {
  const clean = slugify(base) || 'store';
  let slug = clean;
  let n = 2;
  while (get('SELECT id FROM organizations WHERE slug = ?', [slug])) slug = `${clean}-${n++}`;
  return slug;
}

function seedOrg(orgId, userId, shopName) {
  const t = now();
  DEFAULT_RATES.forEach(([metal, purity, label]) => {
    if (!get('SELECT id FROM metal_rates WHERE org_id=? AND metal=? AND purity=?', [orgId, metal, purity])) {
      run('INSERT INTO metal_rates (org_id, metal, purity, label, rate_per_gram, updated_by, created_at, updated_at) VALUES (?,?,?,?,0,?,?,?)',
        [orgId, metal, purity, label, userId, t, t]);
    }
  });
  DEFAULT_ITEMS.forEach(([name, metal, purity, hsn]) => {
    if (!get('SELECT id FROM items WHERE org_id=? AND name=?', [orgId, name])) {
      run(`INSERT INTO items (org_id, name, description, hsn, metal, purity, making_charge, making_charge_type, gst_rate, unit, is_active, created_by, created_at, updated_at)
           VALUES (?,?,?,?,?,?,0,'fixed',3,'GRM',1,?,?,?)`, [orgId, name, '', hsn, metal, purity, userId, t, t]);
    }
  });
}

function createUserOrg(email, password, name, shopName) {
  const normalized = String(email || '').trim().toLowerCase();
  if (!normalized || !password) throw new Error('Email and password are required');
  if (get('SELECT id FROM users WHERE email_normalized=?', [normalized])) throw new Error('An account with this email already exists');
  const t = now();
  run('BEGIN');
  try {
    run('INSERT INTO users (email, email_normalized, password_hash, name, email_verified_at, is_active, created_at, updated_at) VALUES (?,?,?,?,?,1,?,?)',
      [String(email).trim(), normalized, hashPassword(password), String(name || '').trim(), t, t, t]);
    const userId = lastInsertId();
    const orgName = String(shopName || `${name || 'My'}'s Jewellers`).trim();
    run('INSERT INTO organizations (name, slug, created_by, is_active, created_at, updated_at) VALUES (?,?,?,1,?,?)',
      [orgName, uniqueSlug(orgName), userId, t, t]);
    const orgId = lastInsertId();
    run('INSERT INTO memberships (org_id, user_id, role, status, created_at, updated_at) VALUES (?,?,?,?,?,?)',
      [orgId, userId, 'owner', 'active', t, t]);
    run(`INSERT INTO org_settings (org_id, shop_name, shop_email, invoice_prefix, terms, default_gst_rate, created_at, updated_at)
         VALUES (?,?,?,?,?,3,?,?)`,
      [orgId, orgName, normalized, 'INV', 'Thank you for your visit and Have a nice day.', t, t]);
    seedOrg(orgId, userId, orgName);
    run('COMMIT');
    return { userId, orgId };
  } catch (e) {
    run('ROLLBACK');
    throw e;
  }
}

function createSession(userId, ip = '', agent = '') {
  const token = createToken();
  const t = now();
  const expires = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString();
  run('INSERT INTO sessions (user_id, token_hash, expires_at, ip_address, user_agent, created_at) VALUES (?,?,?,?,?,?)',
    [userId, hashSecret(token), expires, ip, agent, t]);
  return token;
}

function findSession(token) {
  if (!token) return null;
  return get(`SELECT s.*, u.email, u.name AS user_name
              FROM sessions s JOIN users u ON u.id = s.user_id
              WHERE s.token_hash=? AND s.revoked_at IS NULL AND s.expires_at > ?`,
    [hashSecret(token), now()]);
}

function audit(orgId, userId, action, entityType, entityId = '', details = '', ip = '') {
  run('INSERT INTO audit_logs (org_id, user_id, action, entity_type, entity_id, details, ip_address, created_at) VALUES (?,?,?,?,?,?,?,?)',
    [orgId, userId, action, entityType, String(entityId), details, ip, now()]);
}

init();

module.exports = {
  DB_FILE, getDb, run, all, get, lastInsertId, now,
  hashSecret, hashPassword, verifyPassword, createToken,
  createUserOrg, createSession, findSession, audit, seedOrg,
};
