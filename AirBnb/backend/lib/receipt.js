const PDFDocument = require('pdfkit');
function sendReceipt(booking, res) {
  const doc = new PDFDocument({
    size: 'A4',
    margin: 54,
    info: { Title: 'Aashray reservation receipt' },
  });
  res.type('application/pdf').attachment('aashray-' + booking.id + '.pdf');
  doc.pipe(res);
  const s = booking.snapshot;
  const inr = (amount) => 'INR ' + (amount / 100).toFixed(2);
  doc.fontSize(22).text('Aashray reservation receipt').moveDown().fontSize(11);
  doc.text('Reservation ' + booking.id).text('Status: ' + booking.status);
  doc.text(s.houseName).text(s.location);
  doc
    .text(
      booking.checkInDate.toISOString().slice(0, 10) +
        ' to ' +
        booking.checkOutDate.toISOString().slice(0, 10)
    )
    .moveDown();
  for (const [key, label] of [
    ['subtotalMinor', 'Nightly subtotal'],
    ['discountMinor', 'Discount'],
    ['promoMinor', 'Promotional discount'],
    ['cleaningMinor', 'Cleaning'],
    ['serviceMinor', 'Service'],
    ['gstMinor', 'GST'],
    ['creditMinor', 'Gift balance applied'],
  ]) {
    if (s[key] != null)
      doc.text(
        label +
          '   ' +
          inr(
            ['discountMinor', 'promoMinor', 'creditMinor'].includes(key)
              ? -s[key]
              : s[key]
          )
      );
  }
  doc
    .moveDown()
    .fontSize(15)
    .text('Total   ' + inr(s.totalMinor))
    .fontSize(11)
    .moveDown()
    .text(s.policy);
  doc.end();
}
module.exports = { sendReceipt };
