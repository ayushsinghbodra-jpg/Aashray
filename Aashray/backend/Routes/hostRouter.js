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
r.get('/calendar/:homeId/export.ics', c.owned, async (req, res) => {
  const { Night } = require('../models/operations');
  const start = require('../lib/domain').today(req.home.timezone),
    { addDays } = require('../lib/calendar');
  const days = await Night.distinct('day', {
    homeId: req.home._id,
    day: { $gte: start, $lt: addDays(start, 730) },
  });
  const stamp = new Date()
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '');
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Aashray//Availability//EN',
  ];
  for (const day of days.sort())
    lines.push(
      'BEGIN:VEVENT',
      'UID:' + req.home.id + '-' + day + '@stays',
      'DTSTAMP:' + stamp,
      'SUMMARY:Unavailable',
      'DTSTART;VALUE=DATE:' + day.replaceAll('-', ''),
      'DTEND;VALUE=DATE:' + addDays(day, 1).replaceAll('-', ''),
      'END:VEVENT'
    );
  res
    .type('text/calendar')
    .attachment('aashray-availability.ics')
    .send([...lines, 'END:VCALENDAR', ''].join('\r\n'));
});
r.post('/calendar/:homeId/import', c.owned, async (req, res) => {
  const { today } = require('../lib/domain');
  const start = today(req.home.timezone),
    days = require('../lib/ical').importedDays(req.body.calendar, start);
  await require('../lib/calendar-sync').applyImport(req.home, days, start, req.user._id);
  res.redirect(303, '/host/pricing/' + req.home.id);
});
// Scheduled import: store (or clear) a public https iCal URL; the worker syncs it every 30 minutes.
r.post('/calendar/:homeId/url', c.owned, async (req, res) => {
  const Home = require('../models/home');
  const url = String(req.body.icalUrl || '').trim();
  if (url) await require('../lib/safe-fetch').assertPublicUrl(url);
  await Home.updateOne(
    { _id: req.home._id, hostId: req.user._id },
    url ? { $set: { icalUrl: url, icalSync: { failures: 0 } } } : { $unset: { icalUrl: '', icalSync: '' } }
  );
  res.redirect(303, '/host/pricing/' + req.home.id);
});
r.get('/pricing/:homeId', c.owned, (req, res) =>
  res.render('host/pricing', { home: req.home })
);
r.post('/pricing/:homeId', c.owned, async (req, res) => {
  const { integer, requireThat, nights } = require('../lib/domain');
  const query = {
    _id: req.home._id,
    hostId: req.user._id,
    revision: integer(req.body.revision, 0, Number.MAX_SAFE_INTEGER),
    status: { $in: ['draft', 'published'] },
  };
  const update = { $inc: { revision: 1 } };
  if (req.body.action === 'promo') {
    const code = String(req.body.promoCode || '')
      .trim()
      .toUpperCase();
    requireThat(
      !code || /^[A-Z0-9-]{3,24}$/.test(code),
      'Use 3–24 letters, digits or hyphens.'
    );
    update.$set = {
      promoCode: code,
      promoPercent: code ? integer(req.body.percent, 1, 95) : 0,
    };
  } else if (req.body.action === 'weekend')
    update.$set = {
      weekendMinor: req.body.rupees
        ? integer(req.body.rupees, 1, 9999999) * 100
        : null,
    };
  else if (req.body.action === 'remove')
    update.$pull = { rateRules: { _id: req.body.ruleId } };
  else {
    requireThat(req.body.action === 'add', 'Unknown pricing operation.');
    const { start, end } = req.body;
    require('../lib/ical').parseDate(String(start).replaceAll('-', ''));
    require('../lib/ical').parseDate(String(end).replaceAll('-', ''));
    nights(start, require('../lib/calendar').addDays(start, 1));
    nights(require('../lib/calendar').addDays(end, -1), end);
    requireThat(
      start < end && (Date.parse(end) - Date.parse(start)) / 86400000 <= 366,
      'Choose a range up to one year.'
    );
    requireThat(
      req.home.rateRules.length < 100 &&
        !req.home.rateRules.some((r) => r.start < end && start < r.end),
      'Pricing rules must not overlap.'
    );
    update.$push = {
      rateRules: {
        start,
        end,
        nightlyMinor: integer(req.body.rupees, 1, 9999999) * 100,
      },
    };
  }
  requireThat(
    (await require('../models/home').updateOne(query, update)).matchedCount,
    'Prices changed. Reload and retry.',
    409
  );
  res.redirect(303, '/host/pricing/' + req.home.id);
});
r.post('/requests/:id', async (req, res) => {
  require('../lib/domain').requireThat(
    ['accept', 'decline'].includes(req.body.decision),
    'Choose accept or decline.'
  );
  await require('../lib/reservations').decideRequest(
    req.params.id,
    req.user._id,
    req.body.decision
  );
  res.redirect(303, '/host/host-home-list');
});
r.post('/stays/:id/transition', async (req, res) => {
  await require('../lib/stay-lifecycle').hostTransition(
    req.user._id,
    req.params.id,
    req.body.next
  );
  res.redirect(303, '/host/host-home-list');
});
r.get('/reviews', async (req, res) => {
  const page = require('../lib/domain').integer(req.query.page || 1, 1, 10000);
  const rows = await require('../models/booking')
    .find({ hostId: req.user._id, status: 'completed' })
    .select('snapshot.houseName checkOutDate guestReview reviewsVisible')
    .sort({ checkOutDate: -1, _id: -1 })
    .skip((page - 1) * 20)
    .limit(21);
  res.render('host/reviews', {
    rows: rows.slice(0, 20),
    more: rows.length > 20,
    page,
  });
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
  const totals = await require('../models/booking').aggregate([
    { $match: { hostId: req.user._id, 'payout.status': { $in: ['held', 'simulated'] } } },
    { $group: { _id: '$payout.status', amount: { $sum: '$payout.amount' }, count: { $sum: 1 } } },
  ]);
  const bank = await require('../models/bank').findOne({ hostId: req.user._id }).select('holder ifsc last4');
  res.render('host/earnings', {
    rows: rows.slice(0, 20),
    more: rows.length > 20,
    page,
    totals,
    bank,
    dueAt: require('../lib/payout-provider').dueAt,
  });
});
// Full export of this host's payout ledger, host-scoped, as CSV.
r.get('/earnings.csv', async (req, res) => {
  const rows = await require('../models/booking')
    .find({ hostId: req.user._id, 'payout.status': { $in: ['held', 'simulated'] } })
    .select('snapshot.houseName snapshot.currency checkInDate checkOutDate payout')
    .sort({ _id: -1 })
    .limit(5000)
    .lean();
  const cell = (v) => {
    let t = String(v ?? '');
    if (/^[=+\-@\t\r]/.test(t)) t = "'" + t; // stop spreadsheet formula injection from listing names
    return '"' + t.replaceAll('"', '""') + '"';
  };
  const lines = [['booking', 'listing', 'check_in', 'check_out', 'amount_inr', 'status', 'due'].join(',')].concat(
    rows.map((b) =>
      [b._id, b.snapshot?.houseName, b.checkInDate.toISOString().slice(0, 10), b.checkOutDate.toISOString().slice(0, 10), (b.payout.amount / 100).toFixed(2), b.payout.status, require('../lib/payout-provider').dueAt(b).toISOString().slice(0, 10)].map(cell).join(',')
    )
  );
  res.type('text/csv').attachment('aashray-earnings.csv').send(lines.join('\r\n') + '\r\n');
});
r.get('/bank', async (req, res) => {
  res.render('host/bank', { bank: await require('../models/bank').findOne({ hostId: req.user._id }).select('holder ifsc last4'), error: null });
});
r.post('/bank', limit('bank', 10, 3600000), async (req, res) => {
  const pp = require('../lib/payout-provider');
  const v = pp.validateBank(req.body);
  await require('../models/bank').updateOne(
    { hostId: req.user._id },
    { $set: { holder: v.holder, ifsc: v.ifsc, last4: v.account.slice(-4), accountEnc: require('../lib/secrets').encrypt(v.account, String(req.user._id)) } },
    { upsert: true }
  );
  res.redirect(303, '/host/earnings');
});
r.get('/bulk-pricing', async (req, res) => {
  const homes = await require('../models/home').find({ hostId: req.user._id, status: { $in: ['draft', 'published'] } }).select('houseName location status').sort({ _id: -1 }).limit(50);
  res.render('host/bulk-pricing', { homes, result: null });
});
r.post('/bulk-pricing', limit('bulk-pricing', 20, 3600000), async (req, res) => {
  const bulk = require('../lib/bulk-pricing');
  const result = await bulk.apply(req.user._id, bulk.parse(req.body));
  const homes = await require('../models/home').find({ hostId: req.user._id, status: { $in: ['draft', 'published'] } }).select('houseName location status').sort({ _id: -1 }).limit(50);
  res.render('host/bulk-pricing', { homes, result });
});
module.exports = r;
