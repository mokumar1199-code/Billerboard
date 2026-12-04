/**
 * Export engine: GST reports to Excel (.xlsx) and PDF, plus printable invoice PDFs.
 */
const PDFDocument = require('pdfkit');
const XLSX = require('xlsx');
const path = require('path');
const fs = require('fs');

const INK = '#1f2937';
const MUTED = '#6b7280';
const PRIMARY = '#7c2d12';
const LIGHT = '#fef3c7';
const LINE = '#e5e7eb';

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

function resolveFont() {
  // Times New Roman is bundled so the printed bills have a consistent serif look.
  const bundled = path.join(__dirname, 'fonts', 'TimesNewRoman.ttf');
  const candidates = [
    bundled,
    '/Library/Fonts/Arial Unicode.ttf',
    '/System/Library/Fonts/Supplemental/Arial Unicode.ttf',
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return { path: c, unicode: true };
  }
  return { path: 'Helvetica', unicode: false };
}

/** Currency text for PDFs. Uses the real rupee sign when a Unicode font is bundled. */
function rs(n) {
  const v = Number(n) || 0;
  const prefix = resolveFont().unicode ? '₹' : 'Rs. ';
  return prefix + v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function num(n) {
  return (Number(n) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function pdfBuffer(build, options = {}) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 42, bufferPages: true, ...options });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    try {
      build(doc);
      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

function registerFonts(doc) {
  const font = resolveFont();
  const bold = path.join(__dirname, 'fonts', 'TimesNewRoman-Bold.ttf');
  if (font.unicode) {
    doc.registerFont('Body', font.path);
    doc.registerFont('Bold', fs.existsSync(bold) ? bold : font.path);
  } else {
    doc.registerFont('Body', 'Times-Roman');
    doc.registerFont('Bold', 'Times-Bold');
  }
  // Devanagari font for Hindi terms (Times New Roman has no Devanagari glyphs).
  const devanagari = path.join(__dirname, 'fonts', 'NotoSansDevanagari-Regular.ttf');
  if (fs.existsSync(devanagari)) doc.registerFont('Hindi', devanagari);
  return font;
}

const hasDevanagari = (s) => /[\u0900-\u097F]/.test(String(s || ''));

function drawHeader(doc, settings, title, subtitle) {
  const W = doc.page.width;
  doc.rect(0, 0, W, 104).fill(PRIMARY);
  doc.fillColor('#ffffff').font('Bold').fontSize(19).text(settings.shop_name || 'My Jewellery', 42, 20, { width: W - 220, ellipsis: true, height: 26 });
  doc.font('Body').fontSize(8.5).fillColor('#fde68a');
  const bits = [settings.shop_address, settings.shop_city, settings.shop_state, settings.shop_pincode].filter(Boolean).join(', ');
  if (bits) doc.text(bits, 42, 48, { width: W - 220, height: 12 });
  const contact = [settings.shop_phone && `Ph: ${settings.shop_phone}`, settings.shop_email, settings.shop_gstin && `GSTIN: ${settings.shop_gstin}`].filter(Boolean).join('   |   ');
  if (contact) doc.text(contact, 42, 62, { width: W - 220, height: 12 });
  doc.font('Bold').fontSize(12).fillColor('#ffffff').text(title, 42, 70, { width: W - 84, align: 'right', height: 18 });
  if (subtitle) {
    doc.font('Body').fontSize(8).fillColor('#fed7aa').text(subtitle, 42, 88, { width: W - 84, align: 'right', height: 12 });
  }
  doc.y = 118;
  doc.fillColor(INK);
}

function tableHeader(doc, cols, y) {
  const x0 = 42;
  doc.rect(x0, y, doc.page.width - 84, 22).fill('#f3f4f6');
  doc.fillColor(INK).font('Bold').fontSize(8);
  let x = x0 + 6;
  cols.forEach((c) => {
    doc.text(c.label, x, y + 7, { width: c.w - 8, align: c.align || 'left' });
    x += c.w;
  });
  return y + 22;
}

function drawFooter(doc, settings) {
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    doc.font('Body').fontSize(7.5).fillColor(MUTED);
    doc.text(`${settings.shop_name || 'Jewellery Bill'}  |  Generated ${new Date().toLocaleString('en-IN')}`, 42, doc.page.height - 56, { width: doc.page.width - 84, align: 'center', height: 11, ellipsis: true });
    doc.text(`Page ${i - range.start + 1} of ${range.count}`, 42, doc.page.height - 44, { width: doc.page.width - 84, align: 'center', height: 11 });
  }
}

/* ---------------------------- Invoice PDF ---------------------------- */

const COPY_LABELS = {
  original: 'ORIGINAL FOR RECIPIENT',
  duplicate: 'DUPLICATE FOR TRANSPORTER',
  triplicate: 'TRIPLICATE FOR SUPPLIER',
};

function signatureImage(doc, dataUrl, x, y, maxWidth) {
  try {
    if (!dataUrl || !dataUrl.startsWith('data:image')) return false;
    const b64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
    doc.image(Buffer.from(b64, 'base64'), x, y, { width: maxWidth, fit: [maxWidth, 42] });
    return true;
  } catch { return false; }
}

/**
 * GST Rule 46 compliant tax invoice.
 * Rule 3 requires three copies for supply of goods, each with the prescribed marking.
 * `copy` = original | duplicate | triplicate | all (default: all).
 */
async function invoicePDF(invoice, settings, copy = 'all') {
  const copies = copy === 'all' ? ['original', 'duplicate', 'triplicate'] : [copy];

  return pdfBuffer((doc) => {
    registerFonts(doc);
    const W = doc.page.width;

    // Item table columns: every tax head gets its own rate + amount column.
    const cols = [
      { label: '#', w: 20 }, { label: 'Description of Goods', w: 128 },
      { label: 'HSN', w: 42, align: 'center' }, { label: 'Qty', w: 32, align: 'right' },
      { label: 'UQC', w: 34, align: 'center' }, { label: 'Net Wt (g)', w: 44, align: 'right' },
      { label: 'Rate/g', w: 48, align: 'right' }, { label: 'Making', w: 48, align: 'right' },
      { label: 'Taxable Value', w: 58, align: 'right' },
      { label: 'CGST %', w: 32, align: 'center' }, { label: 'CGST Amt', w: 48, align: 'right' },
      { label: 'SGST %', w: 32, align: 'center' }, { label: 'SGST Amt', w: 48, align: 'right' },
      { label: 'IGST %', w: 32, align: 'center' }, { label: 'IGST Amt', w: 48, align: 'right' },
      { label: 'Total Amount', w: 60, align: 'right' },
    ];

    copies.forEach((copyType, copyIndex) => {
      if (copyIndex > 0) doc.addPage();

      // ---- Supplier header (Rule 46(a)) ----
      doc.rect(0, 0, W, 92).fill(PRIMARY);
      doc.fillColor('#ffffff').font('Bold').fontSize(18).text(settings.shop_name || 'Supplier', 42, 16, { width: W - 300, height: 24, ellipsis: true });
      const addr = [settings.shop_address, settings.shop_city, settings.shop_state, settings.shop_pincode].filter(Boolean).join(', ');
      doc.font('Body').fontSize(8.5).fillColor('#fde68a').text(addr, 42, 42, { width: W - 300, height: 12 });
      const contact = [
        settings.shop_gstin && `GSTIN: ${settings.shop_gstin}`,
        settings.shop_phone && `Ph: ${settings.shop_phone}`,
        settings.shop_email,
      ].filter(Boolean).join('   |   ');
      doc.text(contact, 42, 57, { width: W - 300, height: 12 });
      doc.font('Bold').fontSize(11).fillColor('#ffffff').text('TAX INVOICE', 42, 73, { width: 180, height: 16 });

      doc.roundedRect(W - 290, 16, 248, 30, 5).fill('#fbbf24');
      doc.fillColor('#451a03').font('Bold').fontSize(10).text(COPY_LABELS[copyType], W - 290, 25, { width: 248, align: 'center', height: 14 });
      const dt = new Date(invoice.invoice_date + 'T00:00:00');
      const dateText = Number.isNaN(dt.getTime()) ? invoice.invoice_date : dt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
      doc.fillColor('#ffffff').font('Body').fontSize(8.5);
      doc.text(`Invoice No: ${invoice.invoice_no}`, W - 290, 54, { width: 248, align: 'right', height: 12 });
      doc.text(`Date of Issue: ${dateText}`, W - 290, 68, { width: 248, align: 'right', height: 12 });

      // ---- Recipient + supply details (Rule 46(d),(e),(m),(n),(o)) ----
      let y = 104;
      doc.font('Bold').fontSize(8).fillColor(MUTED).text('BILL TO (RECIPIENT)', 42, y);
      const recipient = [invoice.customer_name, invoice.customer_address]
        .filter(Boolean).join('\n');
      doc.fillColor(INK).font('Body').fontSize(8.5).text(recipient, 42, y + 13, { width: 330, lineGap: 2, height: 30 });
      const reg = invoice.customer_gstin
        ? `GSTIN/UIN: ${invoice.customer_gstin}`
        : 'Recipient: UNREGISTERED';
      doc.text(reg, 42, y + 45, { width: 330, height: 11 });
      let extraY = y + 57;
      if (invoice.customer_pan) {
        doc.text(`PAN: ${invoice.customer_pan}`, 42, extraY, { width: 330, height: 11 });
        extraY += 12;
      }
      if (invoice.customer_state) {
        doc.text(`State: ${invoice.customer_state} (${invoice.customer_state_code || '-'})`, 42, extraY, { width: 330, height: 11 });
        extraY += 12;
      }
      if (invoice.customer_phone) doc.text(`Ph: ${invoice.customer_phone}`, 42, extraY, { width: 330, height: 11 });

      const rx = W - 290;
      doc.font('Bold').fontSize(8).fillColor(MUTED).text('SUPPLY DETAILS', rx, y);
      const supplyLines = [
        `Place of Supply: ${invoice.customer_state || settings.shop_state || '-'} (${invoice.customer_state_code || settings.shop_state_code || '-'})`,
        `Delivery Address: ${invoice.delivery_address || invoice.customer_address || 'Same as recipient address'}`,
        invoice.delivery_state && invoice.delivery_state !== invoice.customer_state
          ? `Delivery State: ${invoice.delivery_state} (${invoice.delivery_state_code || '-'})` : null,
        `Reverse Charge: ${invoice.reverse_charge ? 'YES' : 'NO'}`,
        `Supply Type: ${invoice.is_export ? 'EXPORT' : invoice.interstate ? 'INTER-STATE' : 'INTRA-STATE'}`,
      ].filter(Boolean);
      doc.font('Body').fontSize(8).fillColor(INK).text(supplyLines.join('\n'), rx, y + 13, { width: 248, lineGap: 2, height: 58 });

      if (invoice.is_export) {
        const endorsement = invoice.export_under_bond
          ? 'SUPPLY MEANT FOR EXPORT UNDER BOND OR LETTER OF UNDERTAKING WITHOUT PAYMENT OF IGST'
          : 'SUPPLY MEANT FOR EXPORT ON PAYMENT OF IGST';
        doc.rect(42, y + 86, W - 84, 20).fill('#fef3c7');
        doc.font('Bold').fontSize(8).fillColor('#92400e').text(endorsement, 48, y + 92, { width: W - 96, height: 10 });
        doc.font('Body').fontSize(7.5).text(`Country: ${invoice.export_country || '-'}   |   Removal application No.: ${invoice.export_app_no || '-'}   |   Date: ${invoice.export_app_date || '-'}`, 48, y + 102, { width: W - 96, height: 10 });
      }

      y = (invoice.is_export ? y + 120 : y + 88);
      doc.moveTo(42, y).lineTo(W - 42, y).strokeColor(LINE).stroke();
      y += 10;

      // ---- Line items (Rule 46(f)-(l)) ----
      y = tableHeader(doc, cols, y);
      (invoice.items || []).forEach((it, i) => {
        const cgstRate = invoice.interstate ? 0 : round2(it.gst_rate / 2);
        const sgstRate = cgstRate;
        const igstRate = invoice.interstate ? it.gst_rate : 0;
        const pct = (v) => v ? `${v}%` : '-';
        const cells = [
          String(i + 1),
          `${it.description || ''}${it.purity ? ` (${it.purity})` : ''}`,
          it.hsn || '-', String(it.quantity || 1), it.unit || 'GRM',
          num(it.net_weight), num(it.rate), num(it.making_charge),
          num(it.taxable_amount), pct(cgstRate), num(it.cgst),
          pct(sgstRate), num(it.sgst), pct(igstRate), num(it.igst), num(it.amount),
        ];
        doc.font('Body').fontSize(7.5).fillColor(INK);
        let x = 48;
        cells.forEach((val, ci) => {
          doc.text(String(val), x, y + 5, { width: cols[ci].w - 7, align: cols[ci].align || 'left', ellipsis: true, height: 11 });
          x += cols[ci].w;
        });
        y += 18;
        if (y > doc.page.height - 190) {
          doc.addPage();
          y = tableHeader(doc, cols, 52);
        }
      });

      y += 6;
      doc.moveTo(42, y).lineTo(W - 42, y).strokeColor(LINE).stroke();
      y += 12;

      // ---- Totals (total value, taxable value, tax amounts) ----
      const tx = W - 42 - 260;
      const totalRow = (label, value, bold = false) => {
        doc.font(bold ? 'Bold' : 'Body').fontSize(8.5).fillColor(bold ? PRIMARY : INK);
        doc.text(label, tx, y, { width: 175, align: 'right', height: 12 });
        doc.text(rs(value), tx + 180, y, { width: 80, align: 'right', height: 12 });
        y += 15;
      };
      totalRow('Total Value of Supply', invoice.total_value || invoice.subtotal);
      if (invoice.discount) totalRow('Discount (-)', -invoice.discount);
      totalRow('Taxable Value', invoice.taxable_value);
      if (invoice.cgst || invoice.sgst) {
        const r = round2((invoice.items[0]?.gst_rate || 0) / 2);
        totalRow(`CGST @ ${r}%`, invoice.cgst);
        totalRow(`SGST @ ${r}%`, invoice.sgst);
      }
      if (invoice.igst) totalRow(`IGST @ ${invoice.items[0]?.gst_rate || 0}%`, invoice.igst);
      if (invoice.old_gold_amount) totalRow('Old Gold Adjusted (-)', -invoice.old_gold_amount);
      if (invoice.round_off) totalRow('Round Off', invoice.round_off);
      doc.moveTo(tx, y + 1).lineTo(W - 42, y + 1).strokeColor(PRIMARY).stroke();
      y += 6;
      totalRow('TOTAL AMOUNT PAYABLE', invoice.total_amount, true);

      const leftY = Math.max(190, y - 15 * 8);
      doc.font('Body').fontSize(8).fillColor(INK);
      doc.text(`Amount in words: ${numberToWords(invoice.total_amount)} only`, 42, leftY, { width: tx - 60, height: 30 });
      const pay = [
        invoice.payment_mode && `Payment Mode: ${invoice.payment_mode}`,
        invoice.amount_paid ? `Amount Paid: ${rs(invoice.amount_paid)}` : null,
        invoice.amount_paid ? `Balance: ${rs(invoice.total_amount - invoice.amount_paid)}` : null,
      ].filter(Boolean).join('\n');
      if (pay) doc.text(pay, 42, leftY + 34, { width: 220, lineGap: 3 });

      // ---- Signature (Rule 46(p)) ----
      const sigY = Math.max(y + 14, leftY + 70);
      const sigX = W - 42 - 220;
      doc.font('Bold').fontSize(9).fillColor(INK).text(`For ${settings.shop_name || 'Supplier'}`, sigX, sigY, { width: 220, align: 'right', height: 12 });
      const drawn = signatureImage(doc, settings.signature_data, sigX + 120, sigY + 12, 100);
      doc.moveTo(sigX + 60, sigY + (drawn ? 52 : 24)).lineTo(W - 42, sigY + (drawn ? 52 : 24)).strokeColor(LINE).stroke();
      doc.font('Body').fontSize(8).fillColor(INK);
      doc.text(settings.signatory_name || 'Authorised Signatory', sigX, sigY + (drawn ? 56 : 28), { width: 220, align: 'right', height: 11 });
      doc.font('Body').fontSize(7.5).fillColor(MUTED);
      doc.text(settings.signatory_designation || 'Authorised Signatory', sigX, sigY + (drawn ? 68 : 40), { width: 220, align: 'right', height: 11 });

      // ---- Bank + terms + customer signature ----
      let footY = sigY + 92;
      const bankLines = [
        settings.bank_name && ['Bank Name  ', settings.bank_name],
        settings.bank_account && ['Account No.', settings.bank_account],
        settings.bank_ifsc && ['IFSC       ', settings.bank_ifsc],
        settings.upi_id && ['UPI ID     ', settings.upi_id],
      ].filter(Boolean);
      if (bankLines.length) {
        doc.font('Bold').fontSize(8).fillColor(INK).text('BANK DETAILS', 42, footY, { width: 200, height: 11 });
        footY += 14;
        bankLines.forEach(([label, value]) => {
          doc.font('Body').fontSize(8).fillColor(INK).text('•', 42, footY, { width: 10, height: 11 });
          doc.font('Body').fontSize(8).fillColor(MUTED).text(`${label} :`, 54, footY, { width: 88, height: 11 });
          doc.font('Body').fontSize(8).fillColor(INK).text(value, 146, footY, { width: 300, height: 11 });
          footY += 13;
        });
        footY += 4;
      }
      if (settings.terms) {
        const isHindi = hasDevanagari(settings.terms);
        doc.font(isHindi ? 'Hindi' : 'Body').fontSize(isHindi ? 8.5 : 8).fillColor(INK)
          .text(settings.terms, 42, footY, { width: W - 300, height: isHindi ? 34 : 20, lineGap: 2 });
      }
      doc.font('Body').fontSize(8).fillColor(MUTED).text('Customer Signature', 42, footY + 26, { width: 160 });
      doc.moveTo(42, footY + 40).lineTo(190, footY + 40).strokeColor(LINE).stroke();
      doc.font('Bold').fontSize(7.5).fillColor(MUTED).text(COPY_LABELS[copyType], 42, doc.page.height - 34, { width: W - 84, align: 'center', height: 10 });
    });

    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      doc.font('Body').fontSize(7).fillColor(MUTED);
      doc.text(`Page ${i - range.start + 1} of ${range.count}`, W - 130, doc.page.height - 30, { width: 88, align: 'right', height: 10 });
    }
  }, { layout: 'landscape' });
}

/* ------------------------ Receipt Voucher PDF ------------------------ */

/**
 * Printable receipt voucher (GST Rule 50) for advance payments and old gold deposits.
 * Advance money attracts GST at the applicable goods rate; old gold deposits do not.
 */
async function receiptVoucherPDF(v, settings) {
  return pdfBuffer((doc) => {
    registerFonts(doc);
    const W = doc.page.width;
    const isAdvance = v.receipt_type !== 'old_gold';
    const hasGold = v.receipt_type !== 'advance' && Number(v.old_gold_weight) > 0;

    // ---- Header ----
    doc.rect(0, 0, W, 100).fill(PRIMARY);
    doc.fillColor('#ffffff').font('Bold').fontSize(19).text(settings.shop_name || 'Supplier', 42, 18, { width: W - 300, height: 24, ellipsis: true });
    const addr = [settings.shop_address, settings.shop_city, settings.shop_state, settings.shop_pincode].filter(Boolean).join(', ');
    doc.font('Body').fontSize(8.5).fillColor('#fde68a').text(addr, 42, 44, { width: W - 300, height: 12 });
    const contact = [
      settings.shop_gstin && `GSTIN: ${settings.shop_gstin}`,
      settings.shop_phone && `Ph: ${settings.shop_phone}`,
      settings.shop_email,
    ].filter(Boolean).join('   |   ');
    doc.text(contact, 42, 59, { width: W - 300, height: 12 });

    doc.roundedRect(W - 250, 16, 208, 28, 5).fill('#fbbf24');
    doc.fillColor('#451a03').font('Bold').fontSize(10).text('RECEIPT VOUCHER', W - 250, 24, { width: 208, align: 'center', height: 14 });
    doc.fillColor('#ffffff').font('Body').fontSize(9).text(`Voucher No: ${v.voucher_no}`, W - 250, 52, { width: 208, align: 'right', height: 12 });
    const dt = new Date(v.voucher_date + 'T00:00:00');
    const dateText = Number.isNaN(dt.getTime()) ? v.voucher_date : dt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
    doc.text(`Date: ${dateText}`, W - 250, 66, { width: 208, align: 'right', height: 12 });
    doc.y = 118;
    doc.fillColor(INK);

    // ---- Received from ----
    let y = 122;
    doc.font('Bold').fontSize(8).fillColor(MUTED).text('RECEIVED FROM', 42, y);
    doc.fillColor(INK).font('Body').fontSize(10).text(v.customer_name, 42, y + 14, { width: 330, height: 14 });
    if (v.customer_address) doc.fontSize(8.5).text(v.customer_address, 42, y + 30, { width: 330, height: 12 });
    const lines = [];
    if (v.customer_gstin) lines.push(`GSTIN: ${v.customer_gstin}`);
    if (v.customer_pan) lines.push(`PAN: ${v.customer_pan}`);
    if (v.customer_phone) lines.push(`Ph: ${v.customer_phone}`);
    if (v.customer_state) lines.push(`State: ${v.customer_state} (${v.customer_state_code || '-'})`);
    if (lines.length) doc.fontSize(8).fillColor(MUTED).text(lines.join('   |   '), 42, y + 44, { width: 420, height: 12 });

    // Receipt type badge
    const typeLabel = v.receipt_type === 'old_gold' ? 'OLD GOLD DEPOSIT'
      : v.receipt_type === 'both' ? 'ADVANCE + OLD GOLD' : 'ADVANCE PAYMENT';
    doc.roundedRect(W - 250, 122, 208, 22, 4).fill('#fef3c7');
    doc.font('Bold').fontSize(8.5).fillColor('#92400e').text(typeLabel, W - 250, 128, { width: 208, align: 'center', height: 12 });
    doc.font('Body').fontSize(8).fillColor(MUTED).text(`Payment Mode: ${v.payment_mode || 'Cash'}`, W - 250, 152, { width: 208, align: 'right', height: 12 });

    y += 66;
    doc.moveTo(42, y).lineTo(W - 42, y).strokeColor(LINE).stroke();
    y += 14;

    // ---- Advance money section (Rule 50(f)-(h)) ----
    if (isAdvance) {
      doc.font('Bold').fontSize(9).fillColor(PRIMARY).text('ADVANCE MONEY RECEIVED', 42, y);
      y += 18;
      const cols = [
        { label: 'Description', w: 250 },
        { label: 'Amount', w: 90, align: 'right' },
        { label: 'Tax Rate', w: 70, align: 'center' },
        { label: 'CGST', w: 65, align: 'right' },
        { label: 'SGST', w: 65, align: 'right' },
        { label: 'IGST', w: 65, align: 'right' },
      ];
      y = tableHeader(doc, cols, y);
      const pct = v.igst ? `${v.tax_rate}%` : `${round2(v.tax_rate / 2)}%`;
      const cells = [
        'Advance towards jewellery purchase', num(v.amount), pct,
        v.cgst ? num(v.cgst) : '-', v.sgst ? num(v.sgst) : '-', v.igst ? num(v.igst) : '-',
      ];
      doc.font('Body').fontSize(8).fillColor(INK);
      let x = 48;
      cells.forEach((val, i) => {
        doc.text(String(val), x, y + 5, { width: cols[i].w - 7, align: cols[i].align || 'left', height: 11, ellipsis: true });
        x += cols[i].w;
      });
      y += 26;
      doc.moveTo(42, y).lineTo(W - 42, y).strokeColor(LINE).stroke();
      y += 12;
    }

    // ---- Old gold section (no GST) ----
    if (hasGold) {
      if (isAdvance) { doc.font('Bold').fontSize(9).fillColor(PRIMARY).text('OLD GOLD JEWELLERY DEPOSITED', 42, y); y += 18; }
      const gcols = [
        { label: 'Purity', w: 100 }, { label: 'Gross Wt (g)', w: 100, align: 'right' },
        { label: 'Rate / g', w: 110, align: 'right' }, { label: 'Value (no GST)', w: 140, align: 'right' },
      ];
      y = tableHeader(doc, gcols, y);
      const gcells = [v.old_gold_purity || '-', num(v.old_gold_weight), num(v.old_gold_rate), rs(v.old_gold_value)];
      doc.font('Body').fontSize(8).fillColor(INK);
      let x = 48;
      gcells.forEach((val, i) => {
        doc.text(String(val), x, y + 5, { width: gcols[i].w - 7, align: gcols[i].align || 'left', height: 11, ellipsis: true });
        x += gcols[i].w;
      });
      y += 26;
      doc.moveTo(42, y).lineTo(W - 42, y).strokeColor(LINE).stroke();
      y += 12;
    }

    // ---- Total received ----
    const tx = W - 42 - 220;
    doc.font('Bold').fontSize(10).fillColor(PRIMARY)
      .text('TOTAL AMOUNT RECEIVED', 42, y, { width: 300, height: 14 });
    doc.font('Bold').fontSize(14).fillColor(PRIMARY)
      .text(rs(v.total_amount), tx, y - 2, { width: 220, align: 'right', height: 18 });
    y += 22;
    doc.font('Body').fontSize(8).fillColor(INK)
      .text(`Amount in words: ${numberToWords(v.total_amount)} only`, 42, y, { width: W - 84, height: 13 });
    y += 20;

    if (v.notes) {
      doc.font('Body').fontSize(8).fillColor(INK).text(v.notes, 42, y, { width: W - 84, height: 14 });
      y += 16;
    }

    // ---- Signatory + receiver acknowledgement ----
    y += 16;
    doc.font('Body').fontSize(8).fillColor(MUTED).text('Received by', 42, y, { width: 160 });
    doc.moveTo(42, y + 20).lineTo(240, y + 20).strokeColor(LINE).stroke();
    doc.font('Bold').fontSize(9).fillColor(INK).text(`For ${settings.shop_name || 'Supplier'}`, W - 262, y, { width: 220, align: 'right', height: 12 });
    const drawn = signatureImage(doc, settings.signature_data, W - 162, y + 12, 100);
    doc.moveTo(W - 262, y + (drawn ? 52 : 24)).lineTo(W - 42, y + (drawn ? 52 : 24)).strokeColor(LINE).stroke();
    doc.font('Body').fontSize(8).fillColor(INK).text(settings.signatory_name || 'Authorised Signatory', W - 262, y + (drawn ? 56 : 28), { width: 220, align: 'right', height: 11 });
    doc.font('Body').fontSize(7.5).fillColor(MUTED).text(settings.signatory_designation || 'Authorised Signatory', W - 262, y + (drawn ? 68 : 40), { width: 220, align: 'right', height: 11 });

    doc.font('Body').fontSize(7.5).fillColor(MUTED)
      .text('Advances received are subject to GST at the applicable rate. Old gold deposits are not taxable supplies and carry no GST.', 42, doc.page.height - 74, { width: W - 84, height: 12 });
    doc.font('Bold').fontSize(7.5).fillColor(MUTED)
      .text('RECEIPT VOUCHER', 42, doc.page.height - 44, { width: W - 84, align: 'center', height: 10 });
  });
}

/* ---------------------------- GST Report PDF ---------------------------- */

async function gstReportPDF(invoices, meta, settings) {
  return pdfBuffer((doc) => {
    registerFonts(doc);
    drawHeader(doc, settings, 'GST SUMMARY REPORT', `${meta.from} to ${meta.to}`);

    const total = invoices.reduce((a, v) => a + v.total_amount, 0);
    const tax = invoices.reduce((a, v) => a + v.taxable_value, 0);
    const cgst = invoices.reduce((a, v) => a + v.cgst, 0);
    const sgst = invoices.reduce((a, v) => a + v.sgst, 0);
    const igst = invoices.reduce((a, v) => a + v.igst, 0);

    let y = doc.y;
    const card = (label, value, x, isMoney = true) => {
      doc.roundedRect(x, y, 118, 46, 4).fill(LIGHT);
      doc.font('Body').fontSize(7.5).fillColor(MUTED).text(label.toUpperCase(), x + 8, y + 8, { width: 102, height: 10 });
      doc.font('Bold').fontSize(12).fillColor(PRIMARY).text(isMoney ? rs(value) : String(value), x + 8, y + 22, { width: 102, height: 16 });
    };
    card('Invoices', invoices.length, 42, false);
    card('Taxable Value', tax, 168);
    card('Total Tax', cgst + sgst + igst, 294);
    card('Grand Total', total, 420);
    y += 62;

    doc.font('Bold').fontSize(10).fillColor(INK).text('Rate-wise Tax Summary', 42, y);
    y += 18;
    const rateCols = [
      { label: 'GST Rate', w: 70, align: 'center' },
      { label: 'Taxable Value', w: 120, align: 'right' },
      { label: 'CGST', w: 90, align: 'right' },
      { label: 'SGST', w: 90, align: 'right' },
      { label: 'IGST', w: 90, align: 'right' },
      { label: 'Total Tax', w: 98, align: 'right' },
    ];
    y = tableHeader(doc, rateCols, y);
    const rateMap = {};
    invoices.forEach((inv) => {
      (inv.rates || []).forEach((r) => {
        const k = r.gst_rate;
        if (!rateMap[k]) rateMap[k] = { gst_rate: k, taxable: 0, cgst: 0, sgst: 0, igst: 0 };
        rateMap[k].taxable += r.taxable;
        rateMap[k].cgst += r.cgst;
        rateMap[k].sgst += r.sgst;
        rateMap[k].igst += r.igst;
      });
    });
    Object.values(rateMap).sort((a, b) => a.gst_rate - b.gst_rate).forEach((r) => {
      doc.font('Body').fontSize(8).fillColor(INK);
      let x = 48;
      const vals = [`${r.gst_rate}%`, num(r.taxable), num(r.cgst), num(r.sgst), num(r.igst), num(r.cgst + r.sgst + r.igst)];
      vals.forEach((v, i) => {
        doc.text(v, x, y + 5, { width: rateCols[i].w - 8, align: rateCols[i].align || 'left' });
        x += rateCols[i].w;
      });
      y += 18;
    });
    y += 12;

    doc.font('Bold').fontSize(10).fillColor(INK).text('Invoice-wise Details', 42, y);
    y += 18;
    const invCols = [
      { label: 'Invoice No', w: 120 },
      { label: 'Date', w: 68 },
      { label: 'Customer', w: 118 },
      { label: 'Taxable', w: 80, align: 'right' },
      { label: 'CGST', w: 62, align: 'right' },
      { label: 'SGST', w: 62, align: 'right' },
      { label: 'IGST', w: 62, align: 'right' },
      { label: 'Total', w: 98, align: 'right' },
    ];
    y = tableHeader(doc, invCols, y);
    invoices.forEach((inv) => {
      const dd = new Date(inv.invoice_date + 'T00:00:00');
      const ds = Number.isNaN(dd.getTime()) ? inv.invoice_date : dd.toLocaleDateString('en-IN', { day: '2-digit', month: '2-digit', year: 'numeric' });
      const vals = [inv.invoice_no, ds, inv.customer_name, num(inv.taxable_value), num(inv.cgst), num(inv.sgst), num(inv.igst), num(inv.total_amount)];
      doc.font('Body').fontSize(7.5).fillColor(INK);
      let x = 48;
      vals.forEach((v, i) => {
        doc.text(String(v), x, y + 5, { width: invCols[i].w - 8, align: invCols[i].align || 'left', ellipsis: true, height: 11 });
        x += invCols[i].w;
      });
      y += 16;
      if (y > doc.page.height - 90) {
        doc.addPage();
        y = tableHeader(doc, invCols, 52);
      }
    });
    drawFooter(doc, settings);
  });
}

/* ---------------------------- Excel report ---------------------------- */

function gstExcel(invoices, detailRows, meta, settings) {
  const wb = XLSX.utils.book_new();

  const styleHeader = (ws, widths) => {
    ws['!cols'] = widths.map((w) => ({ wch: w }));
  };
  const currencyColumns = (ws, columns, fromRow) => {
    columns.forEach((col) => {
      for (let r = fromRow; r <= (ws['!ref'] ? XLSX.utils.decode_range(ws['!ref']).e.r : fromRow); r++) {
        const addr = col + (r + 1);
        if (ws[addr] && typeof ws[addr].v === 'number') ws[addr].z = '₹#,##0.00';
      }
    });
  };

  // Sheet 1: Summary
  const totalTaxable = invoices.reduce((a, v) => a + v.taxable_value, 0);
  const totalCgst = invoices.reduce((a, v) => a + v.cgst, 0);
  const totalSgst = invoices.reduce((a, v) => a + v.sgst, 0);
  const totalIgst = invoices.reduce((a, v) => a + v.igst, 0);
  const totalAll = invoices.reduce((a, v) => a + v.total_amount, 0);
  const summaryAoa = [
    ['GST SUMMARY REPORT'],
    [],
    ['Period From', meta.from, 'Period To', meta.to],
    ['Shop', settings.shop_name || '', 'GSTIN', settings.shop_gstin || ''],
    ['Generated', new Date().toLocaleString('en-IN'), 'Invoices', invoices.length],
    [],
    ['Particulars', 'Amount (₹)'],
    ['Taxable Value', totalTaxable],
    ['CGST', totalCgst],
    ['SGST', totalSgst],
    ['IGST', totalIgst],
    ['Total Tax', totalCgst + totalSgst + totalIgst],
    ['Grand Total', totalAll],
  ];
  const wsSummary = XLSX.utils.aoa_to_sheet(summaryAoa);
  styleHeader(wsSummary, [26, 22, 22, 26]);
  wsSummary['A1'].s = { font: { bold: true, sz: 15, color: { rgb: '7C2D12' } } };
  wsSummary['A7'].s = { font: { bold: true }, fill: { fgColor: { rgb: 'FEF3C7' } } };
  wsSummary['B7'].s = { font: { bold: true }, fill: { fgColor: { rgb: 'FEF3C7' } } };
  currencyColumns(wsSummary, ['B'], 7);
  XLSX.utils.book_append_sheet(wb, wsSummary, 'Summary');

  // Sheet 2: Invoices (one per bill)
  const invHead = ['Invoice No', 'Date', 'Customer Name', 'Customer GSTIN', 'Customer PAN', 'Place of Supply', 'State Code', 'Delivery Address', 'Reverse Charge', 'Total Value', 'Discount', 'Taxable Value', 'CGST', 'SGST', 'IGST', 'Old Gold', 'Round Off', 'Total Amount', 'Payment Mode', 'Export Country'];
  const invRows = invoices.map((v) => [
    v.invoice_no, v.invoice_date, v.customer_name, v.customer_gstin, v.customer_pan || '', v.customer_state, v.customer_state_code,
    v.delivery_address, v.reverse_charge ? 'YES' : 'NO', v.total_value || v.subtotal, v.discount,
    v.taxable_value, v.cgst, v.sgst, v.igst, v.old_gold_amount, v.round_off, v.total_amount,
    v.payment_mode, v.export_country || '',
  ]);
  const wsInv = XLSX.utils.aoa_to_sheet([invHead, ...invRows]);
  styleHeader(wsInv, [22, 13, 26, 20, 14, 18, 11, 32, 14, 15, 12, 15, 12, 12, 12, 13, 12, 15, 16, 16]);
  currencyColumns(wsInv, ['J', 'K', 'L', 'M', 'N', 'O', 'P', 'Q', 'R'], 1);
  XLSX.utils.book_append_sheet(wb, wsInv, 'Invoices');

  // Sheet 3: Invoice Details (GSTR-1 style, one per line)
  const detHead = ['Invoice No', 'Date', 'Customer GSTIN', 'HSN Code', 'Description', 'Metal', 'Purity', 'Quantity', 'UQC', 'Net Weight (g)', 'Rate/g', 'Making Charges', 'GST Rate %', 'Taxable Value', 'CGST', 'SGST', 'IGST', 'Line Total'];
  const detRows = detailRows.map((r) => [
    r.invoice_no, r.invoice_date, r.customer_gstin, r.hsn, r.description, r.metal, r.purity,
    r.quantity ?? 1, r.unit || 'GRM', r.net_weight, r.rate, r.making_charge, r.gst_rate,
    r.taxable_amount, r.cgst, r.sgst, r.igst, r.amount,
  ]);
  const wsDet = XLSX.utils.aoa_to_sheet([detHead, ...detRows]);
  styleHeader(wsDet, [22, 13, 20, 11, 30, 10, 9, 10, 8, 14, 11, 14, 11, 15, 12, 12, 12, 15]);
  currencyColumns(wsDet, ['J', 'K', 'L', 'N', 'O', 'P', 'Q', 'R'], 1);
  XLSX.utils.book_append_sheet(wb, wsDet, 'Invoice Details');

  // Sheet 4: HSN-wise summary (for GSTR-1)
  const hsnMap = {};
  detailRows.forEach((r) => {
    const k = r.hsn || '7113';
    if (!hsnMap[k]) hsnMap[k] = { hsn: k, taxable: 0, cgst: 0, sgst: 0, igst: 0 };
    hsnMap[k].taxable += r.taxable_amount;
    hsnMap[k].cgst += r.cgst;
    hsnMap[k].sgst += r.sgst;
    hsnMap[k].igst += r.igst;
  });
  const hsnHead = ['HSN Code', 'Taxable Value', 'CGST', 'SGST', 'IGST', 'Total Tax'];
  const hsnRows = Object.values(hsnMap).sort((a, b) => a.hsn.localeCompare(b.hsn)).map((h) => [h.hsn, h.taxable, h.cgst, h.sgst, h.igst, h.cgst + h.sgst + h.igst]);
  const wsHsn = XLSX.utils.aoa_to_sheet([hsnHead, ...hsnRows]);
  styleHeader(wsHsn, [16, 18, 15, 15, 15, 16]);
  currencyColumns(wsHsn, ['B', 'C', 'D', 'E', 'F'], 1);
  XLSX.utils.book_append_sheet(wb, wsHsn, 'HSN Summary');

  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

/* ---------------------------- Helpers ---------------------------- */

function numberToWords(n) {
  const num = Math.floor(Number(n) || 0);
  if (num === 0) return 'Zero Rupees';
  const ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  const two = (x) => (x < 20 ? ones[x] : `${tens[Math.floor(x / 10)]}${x % 10 ? ' ' + ones[x % 10] : ''}`);
  const three = (x) => (x >= 100 ? `${ones[Math.floor(x / 100)]} Hundred${x % 100 ? ' ' + two(x % 100) : ''}` : two(x));
  const parts = [];
  const cr = Math.floor(num / 10000000);
  const lk = Math.floor((num % 10000000) / 100000);
  const th = Math.floor((num % 100000) / 1000);
  const rem = num % 1000;
  if (cr) parts.push(`${three(cr)} Crore`);
  if (lk) parts.push(`${three(lk)} Lakh`);
  if (th) parts.push(`${three(th)} Thousand`);
  if (rem) parts.push(three(rem));
  return parts.join(' ');
}

/* ---------------------------- GSTR-1 style JSON ---------------------------- */

/**
 * Structured data extract for an accountant. Mirrors the main GSTR-1 buckets
 * (B2B, B2C > 2.5 lakh, B2C others and HSN-wise summary) but is not a direct
 * portal upload file — the GSTN schema is versioned and must be verified.
 */
function gstJson(invoices, detailRows, meta, settings) {
  // Local numeric rounder (shadows the currency formatter used by the PDFs).
  const rs = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;
  const p = (n) => String(n).padStart(2, '0');
  const fp = meta.to && /^\d{4}-\d{2}/.test(meta.to)
    ? `${p(Number(meta.to.slice(5, 7)))}${meta.to.slice(0, 4)}` : '';
  const sum = (key) => rs(invoices.reduce((a, v) => a + (Number(v[key]) || 0), 0));

  const line = (it) => ({
    hsn: it.hsn, description: it.description, qty: it.quantity, unit: it.unit,
    net_weight: it.net_weight, rate_per_gram: it.rate, gst_rate: it.gst_rate,
    taxable_value: rs(it.taxable_amount), cgst: rs(it.cgst), sgst: rs(it.sgst),
    igst: rs(it.igst), total: rs(it.amount),
  });
  const doc = (v) => ({
    invoice_no: v.invoice_no, invoice_date: v.invoice_date,
    recipient_gstin: v.customer_gstin || null, recipient_name: v.customer_name,
    place_of_supply: v.customer_state_code || null,
    supply_type: v.igst > 0 ? 'INTERSTATE' : 'INTRASTATE',
    reverse_charge: !!v.reverse_charge, is_export: !!v.is_export,
    export_country: v.export_country || null,
    taxable_value: rs(v.taxable_value), cgst: rs(v.cgst), sgst: rs(v.sgst),
    igst: rs(v.igst), total_amount: rs(v.total_amount),
    items: (v.items || []).map(line),
  });

  // HSN-wise totals across all invoice lines.
  const hsnMap = {};
  detailRows.forEach((r) => {
    const key = r.hsn || 'UNKNOWN';
    if (!hsnMap[key]) hsnMap[key] = { hsn: key, description: r.description, qty: 0, taxable_value: 0, cgst: 0, sgst: 0, igst: 0 };
    const h = hsnMap[key];
    h.qty += Number(r.quantity) || 0;
    h.taxable_value += Number(r.taxable_amount) || 0;
    ['cgst', 'sgst', 'igst'].forEach((k) => { h[k] += Number(r[k]) || 0; });
  });
  Object.values(hsnMap).forEach((h) => {
    ['taxable_value', 'cgst', 'sgst', 'igst'].forEach((k) => { h[k] = rs(h[k]); });
  });

  // B2C others aggregated by tax rate (small tickets are reported rate-wise).
  const rateMap = {};
  invoices.filter((v) => !v.customer_gstin && v.taxable_value < 250000).forEach((v) => {
    const key = Number(v.items?.[0]?.gst_rate ?? 3);
    if (!rateMap[key]) rateMap[key] = { gst_rate: key, taxable_value: 0, cgst: 0, sgst: 0, igst: 0, invoice_count: 0 };
    const r = rateMap[key];
    r.invoice_count += 1;
    ['taxable_value', 'cgst', 'sgst', 'igst'].forEach((k) => { r[k] += Number(v[k]) || 0; });
  });
  Object.values(rateMap).forEach((r) => {
    ['taxable_value', 'cgst', 'sgst', 'igst'].forEach((k) => { r[k] = rs(r[k]); });
  });

  return {
    gstin: settings.shop_gstin || '',
    trade_name: settings.shop_name || '',
    return_period: fp,
    period_from: meta.from,
    period_to: meta.to,
    generated_at: new Date().toISOString(),
    summary: {
      invoice_count: invoices.length,
      taxable_value: sum('taxable_value'), cgst: sum('cgst'), sgst: sum('sgst'),
      igst: sum('igst'), total_tax: rs(sum('cgst') + sum('sgst') + sum('igst')),
      grand_total: sum('total_amount'),
    },
    b2b: invoices.filter((v) => v.customer_gstin).map(doc),
    b2c_large: invoices.filter((v) => !v.customer_gstin && v.taxable_value >= 250000).map(doc),
    b2c_others: Object.values(rateMap),
    hsn_summary: Object.values(hsnMap),
    invoices: invoices.map(doc),
    note: 'Data extract for your accountant. Verify against the current GSTN JSON schema before uploading to the portal.',
  };
}

module.exports = { invoicePDF, receiptVoucherPDF, gstReportPDF, gstExcel, gstJson, rs, num };
