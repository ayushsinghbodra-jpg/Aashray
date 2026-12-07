const PDFDocument = require('pdfkit');
const inr = (amount) => 'INR ' + (amount / 100).toFixed(2);
// Invoice number is stable per booking: AAS/<yyyymm>/<last 8 of id>.
function invoiceNumber(booking) {
  const d = (booking.createdAt || booking.checkInDate).toISOString().slice(0, 7).replace('-', '');
  return 'AAS/' + d + '/' + String(booking.id).slice(-8).toUpperCase();
}
function lines(s) {
  return [
    ['Nightly subtotal', s.subtotalMinor],
    ['Discount', s.discountMinor && -s.discountMinor],
    ['Promotional discount', s.promoMinor && -s.promoMinor],
    ['Cleaning fee', s.cleaningMinor],
    ['Service fee', s.serviceMinor],
  ].filter(([, v]) => v);
}
function sendInvoice(booking, res, env = process.env) {
  const s = booking.snapshot;
  const doc = new PDFDocument({ size: 'A4', margin: 54, info: { Title: 'Aashray invoice' } });
  res.type('application/pdf').attachment('aashray-invoice-' + booking.id + '.pdf');
  doc.pipe(res);
  doc.fontSize(22).text('Tax invoice').fontSize(10).fillColor('#a33148')
    .text('Demo document. No real money moves in this deployment and this is not a filed GST invoice.')
    .fillColor('black').moveDown().fontSize(11);
  doc.text('Invoice no: ' + invoiceNumber(booking));
  doc.text('Supplier GSTIN: ' + (env.STAYS_GSTIN || 'not configured'));
  doc.text('Place of supply: ' + (s.location || 'n/a') + (s.gstState ? ' (' + s.gstState + ')' : '')).moveDown();
  doc.text(s.houseName).text(
    booking.checkInDate.toISOString().slice(0, 10) + ' to ' + booking.checkOutDate.toISOString().slice(0, 10)
  ).moveDown();
  for (const [label, v] of lines(s)) doc.text(label + '   ' + inr(v));
  const taxable = s.totalMinor - (s.gstMinor || 0);
  doc.moveDown().text('Taxable value   ' + inr(taxable));
  const bps = s.gstBps || 0;
  if (bps && s.gstMinor) {
    // Intra-state supplies split evenly into CGST and SGST; the remainder paise goes to SGST.
    const cgst = Math.floor(s.gstMinor / 2);
    doc.text('CGST @ ' + bps / 200 + '%   ' + inr(cgst));
    doc.text('SGST @ ' + bps / 200 + '%   ' + inr(s.gstMinor - cgst));
  } else doc.text('GST @ 0%   ' + inr(0));
  doc.moveDown().fontSize(15).text('Total   ' + inr(s.totalMinor)).fontSize(11).moveDown().text(s.policy || '');
  doc.end();
}
module.exports = { sendInvoice, invoiceNumber };
