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
r.post('/bookings/:bookingId/cancel', a, b.cancel);
r.get('/favourites', a, c.favourites);
r.post(['/favourites', '/favourites/delete/:homeId'], a, c.favourite);
module.exports = r;
