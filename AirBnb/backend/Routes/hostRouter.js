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
r.post('/stays/:id/transition', async (req, res) => {
  await require('../lib/stay-lifecycle').hostTransition(
    req.user._id,
    req.params.id,
    req.body.next
  );
  res.redirect(303, '/host/host-home-list');
});
r.get('/earnings', async (req, res) => {
  const page = require('../lib/domain').integer(req.query.page || 1, 1, 10000);
  const rows = await require('../models/booking')
    .find({
      hostId: req.user._id,
      'payout.status': { $in: ['held', 'simulated'] },
    })
    .sort({ _id: -1 })
    .skip((page - 1) * 20)
    .limit(21);
  res.render('host/earnings', {
    rows: rows.slice(0, 20),
    more: rows.length > 20,
    page,
  });
});
module.exports = r;
