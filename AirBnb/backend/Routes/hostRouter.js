const r = require('express').Router();
const { authenticated, verified, host, csrf, limit } = require('../lib/access');
const c = require('../Controllers/hostController');
const { parse } = require('../lib/media');
r.use(authenticated, host, verified);
const throttle = limit('listing-media', 30, 900000);
r.get('/add-home', c.form);
r.get('/host-home-list', c.dashboard);
r.get('/edit-home/:homeId', c.owned, c.form);
r.post('/add-home', throttle, parse, csrf, c.save, c.formError);
r.post(
  '/edit-home/:homeId',
  c.owned,
  throttle,
  parse,
  csrf,
  c.save,
  c.formError
);
r.post('/delete-home/:homeId', c.owned, c.archive);
r.post('/calendar/:homeId', c.owned, c.block);
module.exports = r;
