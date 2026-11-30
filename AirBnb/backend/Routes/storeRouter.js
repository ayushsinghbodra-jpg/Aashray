const r = require('express').Router();
const c = require('../Controllers/storeController'),
  b = require('../Controllers/bookingController');
const { authenticated: a, verified: v, limit } = require('../lib/access');
r.get(['/', '/homes'], c.catalog, c.searchError);
r.get('/compare', async (req, res) => {
  const ids = [...new Set([].concat(req.query.id || []))];
  require('../lib/domain').requireThat(
    ids.length <= 3 &&
      ids.every((id) => typeof id === 'string' && /^[a-f0-9]{24}$/i.test(id)),
    'Select up to three homes to compare.'
  );
  const homes = await require('../models/home').find({
    _id: { $in: ids },
    status: 'published',
  });
  res.render('store/compare', { homes });
});
r.get('/homes/count', c.catalog);
r.get('/locations', c.locations);
r.get('/homes/:homeId', c.detail);
r.post(
  '/homes/:homeId/contact',
  a,
  v,
  limit('host-contact', 5, 3600000),
  (req, res) => res.redirect(307, '/homes/' + req.params.homeId + '/inquire')
);
r.get('/book/:homeId', a, v, b.page);
r.post('/book', a, v, limit('booking', 40, 60000), b.confirm);
r.get(['/bookings', '/bookings/:id'], a, b.history);
r.get('/bookings/:bookingId/trip.ics', a, async (req, res) => {
  const trip = await require('../models/booking').findOne({
    _id: req.params.bookingId,
    userId: req.user._id,
    status: { $in: ['confirmed', 'checked-in'] },
  });
  require('../lib/domain').requireThat(trip, 'Itinerary unavailable.', 404);
  const day = (value) => value.toISOString().slice(0, 10).replaceAll('-', '');
  const escaped = (value) =>
    value
      .replaceAll('\\', '\\\\')
      .replace(/[\r\n]+/g, '\\n')
      .replace(/[,;]/g, (c) => '\\' + c);
  res
    .type('text/calendar')
    .attachment('aashray-' + trip.id + '.ics')
    .send(
      [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//Aashray//Trips//EN',
        'BEGIN:VEVENT',
        'UID:' + trip.id + '@stays',
        'DTSTAMP:' +
          trip.bookingDate
            .toISOString()
            .replace(/[-:]/g, '')
            .replace(/\.\d{3}/, ''),
        'DTSTART;VALUE=DATE:' + day(trip.checkInDate),
        'DTEND;VALUE=DATE:' + day(trip.checkOutDate),
        'SUMMARY:' + escaped(trip.snapshot.houseName),
        'LOCATION:' + escaped(trip.snapshot.location),
        'END:VEVENT',
        'END:VCALENDAR',
        '',
      ].join('\r\n')
    );
});
r.get('/bookings/:bookingId/invoice.pdf', a, async (req, res) => {
  const booking = await require('../models/booking').findOne({
    _id: req.params.bookingId,
    userId: req.user._id,
  });
  require('../lib/domain').requireThat(booking, 'Reservation not found.', 404);
  require('../lib/invoice').sendInvoice(booking, res);
});
r.get('/bookings/:bookingId/receipt.pdf', a, async (req, res) => {
  const booking = await require('../models/booking').findOne({
    _id: req.params.bookingId,
    userId: req.user._id,
  });
  require('../lib/domain').requireThat(booking, 'Reservation not found.', 404);
  require('../lib/receipt').sendReceipt(booking, res);
});
r.post(
  '/bookings/:bookingId/pay',
  a,
  v,
  limit('checkout', 20, 60000),
  async (req, res) => {
    const booking = await require('../models/booking').findOne({
      _id: req.params.bookingId,
      userId: req.user._id,
    });
    require('../lib/domain').requireThat(
      booking,
      'Reservation not found.',
      404
    );
    res.redirect(303, await require('../lib/payment-provider').checkout(booking));
  }
);
r.post('/bookings/:bookingId/cancel', a, b.cancel);
r.get('/favourites', a, c.favourites);
r.post(['/favourites', '/favourites/delete/:homeId'], a, c.favourite);
module.exports = r;
