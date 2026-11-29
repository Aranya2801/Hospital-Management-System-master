const config = require('../config');

// Everything in paise. GST is computed per line and rounded per line,
// which is how most Indian billing software prints it (and what auditors expect
// to see when they add up the lines themselves).
function priceLine({ category, qty = 1, unitPrice, gstRate }) {
  const rate = gstRate != null ? gstRate : config.gst[category] || 0;
  const lineTotal = qty * unitPrice;
  const lineTax = Math.round((lineTotal * rate) / 100);
  return { gstRate: rate, lineTotal, lineTax };
}

function totals(items, discount = 0) {
  const subtotal = items.reduce((s, i) => s + i.lineTotal, 0);
  const tax = items.reduce((s, i) => s + i.lineTax, 0);
  if (discount > subtotal) throw new Error('Discount larger than subtotal');
  return { subtotal, tax, discount, total: subtotal - discount + tax };
}

// CGST/SGST split for intra-state supply. Odd paise goes to CGST.
function splitGst(tax) {
  const sgst = Math.floor(tax / 2);
  return { cgst: tax - sgst, sgst };
}

function statusAfterPayment(bill) {
  if (bill.paid <= 0) return bill.status === 'draft' ? 'draft' : 'issued';
  if (bill.paid >= bill.total) return 'paid';
  return 'partially_paid';
}

function roomDays(admittedAt, dischargedAt) {
  // hospitals usually charge any part of a day as a full day, min 1
  const ms = new Date(dischargedAt || Date.now()) - new Date(admittedAt);
  return Math.max(1, Math.ceil(ms / 864e5));
}

module.exports = { priceLine, totals, splitGst, statusAfterPayment, roomDays };
