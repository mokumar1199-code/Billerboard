-- ============================================================================
-- Billerboard — target PostgreSQL schema for the hosted SaaS.
--
-- The local MVP uses SQLite (node:sqlite) with the same table names so the
-- business logic and API contracts can be ported with minimal change.
--
-- Differences from the local MVP schema:
--   * UUID primary keys (gen_random_uuid) instead of integer autoincrement.
--   * NUMERIC for all money/tax values instead of REAL.
--   * TIMESTAMPTZ audit columns.
--   * Explicit tenant_id / org_id indexes and unique constraints.
--   * (Optional, recommended) Row Level Security policies at the bottom.
--
-- Run against a fresh database:
--   psql "$DATABASE_URL" -f docs/POSTGRES_SCHEMA.sql
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ============================== Identity ====================================

CREATE TABLE users (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email             TEXT NOT NULL,
  email_normalized  TEXT NOT NULL UNIQUE,
  password_hash     TEXT NOT NULL,
  name              TEXT NOT NULL DEFAULT '',
  email_verified_at TIMESTAMPTZ,
  is_active         BOOLEAN NOT NULL DEFAULT TRUE,
  last_login_at     TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE organizations (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name        TEXT NOT NULL,
  slug        TEXT NOT NULL UNIQUE,
  created_by  UUID REFERENCES users(id),
  is_active   BOOLEAN NOT NULL DEFAULT TRUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE memberships (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role        TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'staff', 'accountant')),
  status      TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('invited', 'active', 'disabled')),
  invited_by  UUID REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (org_id, user_id)
);
CREATE INDEX idx_memberships_user ON memberships(user_id);

CREATE TABLE sessions (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash  TEXT NOT NULL UNIQUE,
  expires_at  TIMESTAMPTZ NOT NULL,
  revoked_at  TIMESTAMPTZ,
  ip_address  TEXT,
  user_agent  TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_sessions_user ON sessions(user_id);
CREATE INDEX idx_sessions_expires ON sessions(expires_at);

CREATE TABLE email_tokens (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_type  TEXT NOT NULL CHECK (token_type IN ('verify', 'reset', 'invite')),
  token_hash  TEXT NOT NULL UNIQUE,
  expires_at  TIMESTAMPTZ NOT NULL,
  used_at     TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================= Store settings ================================

CREATE TABLE org_settings (
  org_id                    UUID PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  shop_name                 TEXT NOT NULL DEFAULT '',
  shop_address              TEXT NOT NULL DEFAULT '',
  shop_city                 TEXT NOT NULL DEFAULT '',
  shop_state                TEXT NOT NULL DEFAULT '',
  shop_state_code           TEXT NOT NULL DEFAULT '',
  shop_pincode              TEXT NOT NULL DEFAULT '',
  shop_phone                TEXT NOT NULL DEFAULT '',
  shop_email                TEXT NOT NULL DEFAULT '',
  shop_gstin                TEXT NOT NULL DEFAULT '',
  shop_pan                  TEXT NOT NULL DEFAULT '',
  invoice_prefix            TEXT NOT NULL DEFAULT 'INV',
  bank_name                 TEXT NOT NULL DEFAULT '',
  bank_account              TEXT NOT NULL DEFAULT '',
  bank_ifsc                 TEXT NOT NULL DEFAULT '',
  upi_id                    TEXT NOT NULL DEFAULT '',
  terms                     TEXT NOT NULL DEFAULT 'Thank you for your visit and Have a nice day.',
  enforce_delivery_address  BOOLEAN NOT NULL DEFAULT FALSE,
  logo_url                  TEXT,
  signatory_name            TEXT NOT NULL DEFAULT '',
  signatory_designation     TEXT NOT NULL DEFAULT 'Authorised Signatory',
  signature_url             TEXT,
  default_gst_rate          NUMERIC(5,2) NOT NULL DEFAULT 3.00,
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================ Billing master data ============================

CREATE TABLE customers (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  phone       TEXT NOT NULL DEFAULT '',
  email       TEXT NOT NULL DEFAULT '',
  address     TEXT NOT NULL DEFAULT '',
  city        TEXT NOT NULL DEFAULT '',
  state       TEXT NOT NULL DEFAULT '',
  state_code  TEXT NOT NULL DEFAULT '',
  gstin       TEXT NOT NULL DEFAULT '',
  pan         TEXT NOT NULL DEFAULT '',
  created_by  UUID REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_customers_org_name  ON customers(org_id, name);
CREATE INDEX idx_customers_org_phone ON customers(org_id, phone);

CREATE TABLE metal_rates (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id         UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  metal          TEXT NOT NULL,
  purity         TEXT NOT NULL,
  label          TEXT NOT NULL DEFAULT '',
  rate_per_gram  NUMERIC(12,2) NOT NULL DEFAULT 0,
  updated_by     UUID REFERENCES users(id),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (org_id, metal, purity)
);

CREATE TABLE items (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id              UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name                TEXT NOT NULL,
  description         TEXT NOT NULL DEFAULT '',
  hsn                 TEXT NOT NULL DEFAULT '7113',
  metal               TEXT NOT NULL DEFAULT 'Gold',
  purity              TEXT NOT NULL DEFAULT '22K',
  gross_weight        NUMERIC(12,3) NOT NULL DEFAULT 0,
  net_weight          NUMERIC(12,3) NOT NULL DEFAULT 0,
  making_charge       NUMERIC(12,2) NOT NULL DEFAULT 0,
  making_charge_type  TEXT NOT NULL DEFAULT 'fixed' CHECK (making_charge_type IN ('fixed', 'percent')),
  gst_rate            NUMERIC(5,2) NOT NULL DEFAULT 3.00,
  unit                TEXT NOT NULL DEFAULT 'GRM',
  is_active           BOOLEAN NOT NULL DEFAULT TRUE,
  created_by          UUID REFERENCES users(id),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_items_org_name ON items(org_id, name);

-- ======================= Concurrency-safe numbering ==========================

CREATE TABLE document_sequences (
  org_id         UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  doc_type       TEXT NOT NULL CHECK (doc_type IN ('invoice', 'receipt_voucher')),
  prefix         TEXT NOT NULL,
  financial_year TEXT NOT NULL,
  last_seq       INTEGER NOT NULL DEFAULT 0,
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, doc_type, prefix, financial_year)
);

-- =============================== Invoices ====================================

CREATE TABLE invoices (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id                UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  invoice_no            TEXT NOT NULL,
  invoice_date          DATE NOT NULL,
  financial_year        TEXT NOT NULL,

  customer_id           UUID REFERENCES customers(id),
  customer_name         TEXT NOT NULL,
  customer_phone        TEXT NOT NULL DEFAULT '',
  customer_gstin        TEXT NOT NULL DEFAULT '',
  customer_pan          TEXT NOT NULL DEFAULT '',
  customer_address      TEXT NOT NULL DEFAULT '',
  customer_state        TEXT NOT NULL DEFAULT '',
  customer_state_code   TEXT NOT NULL DEFAULT '',

  delivery_address      TEXT NOT NULL DEFAULT '',
  delivery_state        TEXT NOT NULL DEFAULT '',
  delivery_state_code   TEXT NOT NULL DEFAULT '',

  reverse_charge        BOOLEAN NOT NULL DEFAULT FALSE,
  is_export             BOOLEAN NOT NULL DEFAULT FALSE,
  export_country        TEXT NOT NULL DEFAULT '',
  export_app_no         TEXT NOT NULL DEFAULT '',
  export_app_date       DATE,
  export_under_bond     BOOLEAN NOT NULL DEFAULT FALSE,

  total_value           NUMERIC(14,2) NOT NULL DEFAULT 0,
  subtotal              NUMERIC(14,2) NOT NULL DEFAULT 0,
  discount              NUMERIC(14,2) NOT NULL DEFAULT 0,
  taxable_value         NUMERIC(14,2) NOT NULL DEFAULT 0,
  cgst                  NUMERIC(14,2) NOT NULL DEFAULT 0,
  sgst                  NUMERIC(14,2) NOT NULL DEFAULT 0,
  igst                  NUMERIC(14,2) NOT NULL DEFAULT 0,
  old_gold_amount       NUMERIC(14,2) NOT NULL DEFAULT 0,
  round_off             NUMERIC(14,2) NOT NULL DEFAULT 0,
  total_amount          NUMERIC(14,2) NOT NULL DEFAULT 0,
  amount_paid           NUMERIC(14,2) NOT NULL DEFAULT 0,
  payment_mode          TEXT NOT NULL DEFAULT '',
  notes                 TEXT NOT NULL DEFAULT '',

  status                TEXT NOT NULL DEFAULT 'issued'
                          CHECK (status IN ('draft', 'issued', 'cancelled')),
  created_by            UUID REFERENCES users(id),
  updated_by            UUID REFERENCES users(id),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (org_id, invoice_no)
);
CREATE INDEX idx_invoices_org_date     ON invoices(org_id, invoice_date DESC, id DESC);
CREATE INDEX idx_invoices_org_customer ON invoices(org_id, customer_name);

CREATE TABLE invoice_items (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id              UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  invoice_id          UUID NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  item_id             UUID REFERENCES items(id),
  description         TEXT NOT NULL,
  hsn                 TEXT NOT NULL DEFAULT '',
  metal               TEXT NOT NULL DEFAULT '',
  purity              TEXT NOT NULL DEFAULT '',
  gross_weight        NUMERIC(12,3) NOT NULL DEFAULT 0,
  net_weight          NUMERIC(12,3) NOT NULL DEFAULT 0,
  quantity            NUMERIC(12,3) NOT NULL DEFAULT 1,
  unit                TEXT NOT NULL DEFAULT 'GRM',
  rate                NUMERIC(14,2) NOT NULL DEFAULT 0,
  making_charge       NUMERIC(14,2) NOT NULL DEFAULT 0,
  making_charge_type  TEXT NOT NULL DEFAULT 'fixed' CHECK (making_charge_type IN ('fixed', 'percent')),
  gst_rate            NUMERIC(5,2) NOT NULL DEFAULT 3.00,
  taxable_amount      NUMERIC(14,2) NOT NULL DEFAULT 0,
  cgst                NUMERIC(14,2) NOT NULL DEFAULT 0,
  sgst                NUMERIC(14,2) NOT NULL DEFAULT 0,
  igst                NUMERIC(14,2) NOT NULL DEFAULT 0,
  amount              NUMERIC(14,2) NOT NULL DEFAULT 0,
  line_no             INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX idx_invoice_items_invoice ON invoice_items(invoice_id);
CREATE INDEX idx_invoice_items_org     ON invoice_items(org_id);

-- =========================== Receipt vouchers ================================

CREATE TABLE receipt_vouchers (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id                UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  voucher_no            TEXT NOT NULL,
  voucher_date          DATE NOT NULL,
  financial_year        TEXT NOT NULL,

  customer_id           UUID REFERENCES customers(id),
  customer_name         TEXT NOT NULL,
  customer_phone        TEXT NOT NULL DEFAULT '',
  customer_gstin        TEXT NOT NULL DEFAULT '',
  customer_pan          TEXT NOT NULL DEFAULT '',
  customer_address      TEXT NOT NULL DEFAULT '',
  customer_state        TEXT NOT NULL DEFAULT '',
  customer_state_code   TEXT NOT NULL DEFAULT '',

  receipt_type          TEXT NOT NULL DEFAULT 'advance'
                          CHECK (receipt_type IN ('advance', 'old_gold', 'both')),
  amount                NUMERIC(14,2) NOT NULL DEFAULT 0,
  tax_rate              NUMERIC(5,2)  NOT NULL DEFAULT 0,
  cgst                  NUMERIC(14,2) NOT NULL DEFAULT 0,
  sgst                  NUMERIC(14,2) NOT NULL DEFAULT 0,
  igst                  NUMERIC(14,2) NOT NULL DEFAULT 0,
  old_gold_weight       NUMERIC(12,3) NOT NULL DEFAULT 0,
  old_gold_purity       TEXT NOT NULL DEFAULT '',
  old_gold_rate         NUMERIC(14,2) NOT NULL DEFAULT 0,
  old_gold_value        NUMERIC(14,2) NOT NULL DEFAULT 0,
  total_amount          NUMERIC(14,2) NOT NULL DEFAULT 0,
  payment_mode          TEXT NOT NULL DEFAULT 'Cash',
  reverse_charge        BOOLEAN NOT NULL DEFAULT FALSE,
  notes                 TEXT NOT NULL DEFAULT '',

  status                TEXT NOT NULL DEFAULT 'issued'
                          CHECK (status IN ('issued', 'cancelled')),
  created_by            UUID REFERENCES users(id),
  updated_by            UUID REFERENCES users(id),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (org_id, voucher_no)
);
CREATE INDEX idx_vouchers_org_date ON receipt_vouchers(org_id, voucher_date DESC, id DESC);

-- ================================ Audit ======================================

CREATE TABLE audit_logs (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id      UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id     UUID REFERENCES users(id),
  action      TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id   TEXT,
  details     TEXT,
  ip_address  TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_audit_org_created ON audit_logs(org_id, created_at DESC);

-- ===================== Optional: Row Level Security ==========================
-- Defense in depth. The app must SET app.current_org before queries:
--   SET LOCAL app.current_org = '<org uuid>';
-- Then these policies keep one store from ever reading another store's rows,
-- even if an application query forgets a WHERE org_id clause.

-- ALTER TABLE customers       ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE metal_rates     ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE items           ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE invoices        ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE invoice_items   ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE receipt_vouchers ENABLE ROW LEVEL SECURITY;

-- CREATE POLICY customers_org ON customers
--   USING (org_id = current_setting('app.current_org')::uuid);
-- CREATE POLICY invoices_org ON invoices
--   USING (org_id = current_setting('app.current_org')::uuid);
-- ...repeat for each tenant table...
