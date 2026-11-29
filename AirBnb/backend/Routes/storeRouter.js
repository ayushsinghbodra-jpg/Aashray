const r = require('express').Router();
const c = require('../Controllers/storeController'),
  b = require('../Controllers/bookingController');
const { authenticated: a, verified: v, limit } = require('../lib/access');
r.get(['/', '/homes'], c.catalog, c.searchError);
r.get('/locations', c.locations);
r.get('/homes/:homeId', c.detail);
r.post(
  '/homes/:homeId/contact',
  a,
  v,
  limit('host-contact', 5, 3600000),
  c.contact
);
r.get('/book/:homeId', a, v, b.page);
r.post('/book', a, v, limit('booking', 40, 60000), b.confirm);
r.get(['/bookings', '/bookings/:id'], a, b.history);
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
    res.redirect(303, await require('../lib/payments').checkout(booking));
  }
);
r.post('/bookings/:bookingId/cancel', a, b.cancel);
r.get('/favourites', a, c.favourites);
r.post(['/favourites', '/favourites/delete/:homeId'], a, c.favourite);
module.exports = r;
