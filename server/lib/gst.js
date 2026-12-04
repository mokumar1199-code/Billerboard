/**
 * GST + invoice amount calculations for jewellery billing.
 *
 * Jewellery (HSN 7113/7114) is taxed at 3% by default (1.5% CGST + 1.5% SGST,
 * or 3% IGST for inter-state supplies). The rate is configurable per item.
 *
 * Value of a line = (net weight × rate per gram) + making charges, × quantity.
 * Making charges are part of the taxable value for jewellery.
 */

const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

function financialYear(dateStr) {
  const d = new Date(dateStr + 'T00:00:00');
  if (Number.isNaN(d.getTime())) return '0000-00';
  const y = d.getFullYear();
  const m = d.getMonth() + 1;
  return m >= 4 ? `${y}-${String((y + 1) % 100).padStart(2, '0')}` : `${y - 1}-${String(y % 100).padStart(2, '0')}`;
}

/** Highest sequence used for a given prefix in the invoice's financial year. */
function fySequence(prefix, dateStr, existing) {
  const fy = financialYear(dateStr);
  const list = Array.isArray(existing) ? existing : (existing ? [existing] : []);
  const safePrefix = String(prefix).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`(?:^|/)${safePrefix}/([0-9]{4}-[0-9]{2})/([0-9]+)$`);
  let seq = 0;
  list.forEach((num) => {
    const match = String(num).match(pattern);
    if (match && match[1] === fy) seq = Math.max(seq, parseInt(match[2], 10));
  });
  return seq;
}

function nextInvoiceNumber(prefix, dateStr, existing) {
  const fy = financialYear(dateStr);
  return `${prefix}/${fy}/${String(fySequence(prefix, dateStr, existing) + 1).padStart(4, '0')}`;
}

/** PAN format prescribed by the Income Tax Department, e.g. ABCDE1234F. */
const validPAN = (value) => /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(String(value || '').trim().toUpperCase());


function isInterstate(customerStateCode, shopStateCode) {
  const c = String(customerStateCode || '').trim().toUpperCase();
  const s = String(shopStateCode || '').trim().toUpperCase();
  if (!c || !s) return false;
  return c !== s;
}

/**
 * Compute all amounts for an invoice payload.
 * @param {Object} p - invoice payload (items, discount, customer state, etc.)
 * @param {Object} settings - shop settings
 */
function computeInvoice(p, settings = {}) {
  // Export of goods is always an inter-state supply (IGST) under section 5 of the
  // IGST Act. Supplies exported under a bond / LUT are not charged IGST at all.
  const isExport = !!p.is_export;
  const exportUnderBond = isExport && !!p.export_under_bond;
  const interstate = isExport || isInterstate(p.customer_state_code, settings.shop_state_code);
  const rawItems = Array.isArray(p.items) ? p.items : [];
  if (!rawItems.length) throw new Error('At least one line item is required');

  // First pass: raw taxable values (before invoice-level discount).
  const prepared = rawItems.map((it) => {
    const netWeight = Number(it.net_weight) || 0;
    const qty = Number(it.quantity) || 1;
    const rate = Number(it.rate) || 0;
    const grossWeight = Number(it.gross_weight) || 0;
    const metalValue = round2(netWeight * rate);
    const making =
      it.making_charge_type === 'percent'
        ? round2((metalValue * (Number(it.making_charge) || 0)) / 100)
        : round2(Number(it.making_charge) || 0);
    const taxable = round2((metalValue + making) * qty);
    return { ...it, _metalValue: metalValue, _making: making, _rawTaxable: taxable };
  });

  const rawTotal = prepared.reduce((sum, it) => sum + it._rawTaxable, 0);
  const discount = round2(Number(p.discount) || 0);
  const discountFactor = rawTotal > 0 ? Math.max(0, (rawTotal - discount) / rawTotal) : 1;

  const items = prepared.map((it) => {
    const taxable = round2(it._rawTaxable * discountFactor);
    const gstRate = Number(it.gst_rate) || 0;
    // Under bond / LUT, the supply is exported without payment of IGST.
    const appliedRate = exportUnderBond ? 0 : gstRate;
    const gst = round2((taxable * appliedRate) / 100);
    const cgst = interstate ? 0 : round2(gst / 2);
    const sgst = interstate ? 0 : round2(gst - cgst);
    const igst = interstate ? gst : 0;
    return {
      item_id: it.item_id || null,
      description: String(it.description || '').trim(),
      hsn: String(it.hsn || '').trim(),
      metal: String(it.metal || '').trim(),
      purity: String(it.purity || '').trim(),
      gross_weight: Number(it.gross_weight) || 0,
      net_weight: Number(it.net_weight) || 0,
      quantity: Number(it.quantity) || 1,
      rate: Number(it.rate) || 0,
      making_charge: Number(it.making_charge) || 0,
      making_charge_type: it.making_charge_type === 'percent' ? 'percent' : 'fixed',
      unit: String(it.unit || 'GRM').trim().toUpperCase(),
      gst_rate: appliedRate,
      taxable_amount: taxable,
      cgst,
      sgst,
      igst,
      amount: round2(taxable + gst),
    };
  });

  const subtotal = round2(items.reduce((s, it) => s + round2(it.net_weight * it.rate + (it.making_charge_type === 'percent' ? round2(it.net_weight * it.rate * it.making_charge / 100) : it.making_charge)) * it.quantity, 0));
  const taxableValue = round2(items.reduce((s, it) => s + it.taxable_amount, 0));
  const cgst = round2(items.reduce((s, it) => s + it.cgst, 0));
  const sgst = round2(items.reduce((s, it) => s + it.sgst, 0));
  const igst = round2(items.reduce((s, it) => s + it.igst, 0));
  const oldGold = round2(Number(p.old_gold_amount) || 0);
  const beforeRound = round2(taxableValue + cgst + sgst + igst - oldGold);
  const totalAmount = Math.round(beforeRound);
  const roundOff = round2(totalAmount - beforeRound);

  return {
    interstate,
    is_export: isExport,
    export_under_bond: exportUnderBond,
    items,
    total_value: subtotal,
    subtotal,
    discount: Math.min(discount, rawTotal),
    taxable_value: taxableValue,
    cgst,
    sgst,
    igst,
    old_gold_amount: oldGold,
    round_off: roundOff,
    total_amount: totalAmount,
    amount_paid: round2(Number(p.amount_paid) || 0),
  };
}

/**
 * Validate the mandatory particulars of a GST tax invoice (CBIC Rule 46 / Rule 1).
 * Returns blocking errors and non-blocking warnings.
 */
function validateCompliance(p, calc, settings = {}) {
  const errors = [];
  const warnings = [];

  // (a) Supplier name, address and GSTIN.
  if (!String(settings.shop_name || '').trim()) errors.push('Supplier name is required in Settings.');
  if (![settings.shop_address, settings.shop_city, settings.shop_state, settings.shop_pincode].some((v) => String(v || '').trim())) {
    errors.push('Supplier address is required in Settings.');
  }
  if (!String(settings.shop_gstin || '').trim()) errors.push('Supplier GSTIN is required in Settings.');

  // (b) Consecutive unique serial number (generated) and (c) date — checked by caller.
  if (!p.invoice_date) errors.push('Invoice date is required.');

  // (d) Recipient particulars.
  if (!String(p.customer_name || '').trim()) errors.push('Recipient name is required.');
  if (!String(p.customer_address || '').trim()) errors.push('Recipient address is required.');
  if (!String(p.customer_state || '').trim() || !String(p.customer_state_code || '').trim()) {
    errors.push('Place of supply (State name and code) is required to decide CGST/SGST vs IGST.');
  }

  // High-value cash purchases: PAN card details are mandatory (Income Tax / KYC).
  const cashPurchase = /cash/i.test(String(p.payment_mode || ''));
  const pan = String(p.customer_pan || '').trim().toUpperCase();
  if (pan && !validPAN(pan)) errors.push('PAN number is invalid — use the format ABCDE1234F.');
  if (cashPurchase && calc.total_amount >= 50000 && !pan) {
    errors.push('PAN card details are mandatory for cash purchases of ₹50,000 or more.');
  }
  // GST Rule 46(e): delivery address for unregistered buyers above ₹50,000.
  // Configurable — off by default for this B2C shop, on for strict compliance.
  const registered = !!(p.customer_gstin && String(p.customer_gstin).trim());
  if (!registered && calc.taxable_value >= 50000 && !String(p.delivery_address || '').trim()) {
    const msg = 'GST Rule 46(e): add a delivery address for unregistered buyers above ₹50,000.';
    if (settings.enforce_delivery_address) errors.push(msg);
    else warnings.push(msg);
  }

  // (f)–(l) Line particulars.
  calc.items.forEach((it, i) => {
    if (!String(it.description || '').trim()) errors.push(`Line ${i + 1}: description is required.`);
    if (!String(it.hsn || '').trim()) errors.push(`Line ${i + 1}: HSN code is required.`);
    if (!(Number(it.quantity) > 0)) errors.push(`Line ${i + 1}: quantity must be greater than zero.`);
    if (!String(it.unit || '').trim()) errors.push(`Line ${i + 1}: unit / UQC is required.`);
  });
  if (!calc.total_value) errors.push('Total value of supply must be greater than zero.');

  // Export endorsements.
  if (p.is_export) {
    if (!String(p.export_country || '').trim()) errors.push('Country of destination is required for export invoices.');
    if (!String(p.export_app_no || '').trim() || !p.export_app_date) errors.push('Export application number and date are required.');
  }
  if (!settings.signatory_name && !settings.signature_data) {
    warnings.push('Add an authorised signatory name or signature image in Settings for a complete invoice.');
  }

  return { ok: errors.length === 0, errors, warnings };
}

/** Consecutive receipt-voucher number, unique per financial year (GST Rule 50(b)). */
function nextVoucherNumber(dateStr, existing) {
  const fy = financialYear(dateStr);
  return `RV/${fy}/${String(fySequence('RV', dateStr, existing) + 1).padStart(4, '0')}`;
}

/**
 * Compute a receipt voucher.
 *
 * - Advance money received for a taxable supply attracts GST at the rate of the
 *   goods (Sec 12(2), CGST Act; GST Rule 50). Intra-state => CGST + SGST,
 *   inter-state => IGST.
 * - Old gold deposited by the customer is NOT a taxable supply by the jeweller,
 *   so no GST is charged on it. Its value is weight (g) x rate per gram.
 */
function computeVoucher(p, settings = {}) {
  const amount = round2(Number(p.amount) || 0);
  const rate = round2(Number(p.tax_rate) || 0);
  const interstate = !!p.customer_state_code && !!settings.shop_state_code
    && String(p.customer_state_code) !== String(settings.shop_state_code);
  const tax = round2(amount * rate / 100);
  const igst = interstate ? tax : 0;
  const cgst = interstate ? 0 : round2(tax / 2);
  const sgst = interstate ? 0 : round2(tax - cgst);
  const oldGoldValue = round2((Number(p.old_gold_weight) || 0) * (Number(p.old_gold_rate) || 0));
  const total = round2(amount + cgst + sgst + igst + oldGoldValue);
  return { amount, rate, interstate, cgst, sgst, igst, old_gold_value: oldGoldValue, total_amount: total };
}

module.exports = {
  round2,
  financialYear,
  fySequence,
  validPAN,
  nextInvoiceNumber,
  nextVoucherNumber,
  isInterstate,
  computeInvoice,
  computeVoucher,
  validateCompliance,
};
