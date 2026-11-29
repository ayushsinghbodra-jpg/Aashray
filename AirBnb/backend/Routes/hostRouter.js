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
  const { Night } = require('../models/operations'),
    Home = require('../models/home'),
    { today, requireThat } = require('../lib/domain');
  const start = today(req.home.timezone),
    days = require('../lib/ical').importedDays(req.body.calendar, start);
  await require('mongoose').connection.transaction(async (session) => {
    requireThat(
      await Home.findOneAndUpdate(
        { _id: req.home._id, hostId: req.user._id, status: 'published' },
        { $inc: { inventoryRevision: 1 } },
        { session }
      ),
      'Listing unavailable.',
      409
    );
    const conflicts = await Night.exists({
      homeId: req.home._id,
      day: { $in: days },
      source: { $ne: 'ical' },
    }).session(session);
    requireThat(
      !conflicts,
      'Import overlaps an existing booking or manual block. Review the calendar.',
      409
    );
    await Night.deleteMany(
      {
        homeId: req.home._id,
        source: 'ical',
        day: { $gte: start, $nin: days },
      },
      { session }
    );
    if (days.length)
      await Night.bulkWrite(
        days.map((day) => ({
          updateOne: {
            filter: { homeId: req.home._id, day, source: 'ical' },
            update: {
              $setOnInsert: { homeId: req.home._id, day, source: 'ical' },
            },
            upsert: true,
          },
        })),
        { session }
      );
  });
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
  res.render('host/earnings', {
    rows: rows.slice(0, 20),
    more: rows.length > 20,
    page,
  });
});
module.exports = r;
