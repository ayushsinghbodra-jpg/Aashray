const { randomUUID } = require('node:crypto');
const Home = require('../models/home');
const Booking = require('../models/booking');
const { Night } = require('../models/operations');
const { quote, requireThat, integer } = require('../lib/domain');
const bookings = require('../lib/reservations');
exports.page = async (req, res) => {
  const home = await Home.findOne({
    _id: req.params.homeId,
    status: 'published',
  });
  requireThat(home, 'Listing unavailable.', 404);
  if (String(home.hostId) === String(req.user._id))
    return res.redirect(303, '/host/edit-home/' + home.id);
  const input = {
    ...req.query,
    numberOfGuests:
      req.query.numberOfGuests ||
      (['adults', 'children', 'infants', 'pets'].some((k) => req.query[k])
        ? ''
        : '1'),
  };
  let result = null,
    signature = null,
    error = null;
  const requestKey = randomUUID();
  if (input.checkInDate || input.checkOutDate) {
    try {
      if (input.replaces)
        requireThat(
          await Booking.exists({
            _id: input.replaces,
            userId: req.user._id,
            homeId: home._id,
            status: 'confirmed',
            amendmentId: null,
          }),
          'Original reservation unavailable.',
          404
        );
      result = await require('../lib/credits').tripQuote(home, input, req.user);
      requireThat(
        !(await Night.exists({
          homeId: home._id,
          day: { $in: result.days },
          ...(input.replaces ? { bookingId: { $ne: input.replaces } } : {}),
        })),
        'Some nights are unavailable.',
        409
      );
      signature = bookings.signature(
        home,
        req.user,
        { ...input, requestKey },
        result,
        process.env.SESSION_SECRET
      );
    } catch (e) {
      if (!e.status) throw e;
      res.status(e.status);
      error = e.message;
      result = null;
    }
  }
  res.render('store/reserve', {
    home,
    input,
    result,
    requestKey,
    signature,
    error,
  });
};
exports.confirm = async (req, res) => {
  let booking;
  try {
    booking = await bookings.confirm(
      req.user,
      req.body,
      process.env.SESSION_SECRET
    );
  } catch (e) {
    if (e.status !== 409) throw e;
    const home = await Home.findOne({
      _id: req.body.homeId,
      status: 'published',
    });
    if (!home) throw e;
    return res.status(409).render('store/reserve', {
      home,
      input: req.body,
      result: null,
      error: e.message,
    });
  }
  await flagRisk(req.user, booking).catch((e) =>
    console.log(JSON.stringify({ event: 'risk_error', message: e.message }))
  );
  res.redirect(303, '/bookings/' + booking.id);
};
async function flagRisk(user, booking) {
  const { score, needsReview } = require('../lib/risk');
  const { RiskFlag } = require('../models/trust');
  const since = (ms) => require('mongoose').Types.ObjectId.createFromTime(Math.floor((Date.now() - ms) / 1000));
  const day = since(86400000);
  const week = since(7 * 86400000);
  const [bookingsLastDay, failedPayments] = await Promise.all([
    Booking.countDocuments({ userId: user._id, _id: { $gte: day } }),
    Booking.countDocuments({ userId: user._id, status: 'expired', _id: { $gte: week } }),
  ]);
  const result = score({
    accountAgeDays: (Date.now() - user._id.getTimestamp().getTime()) / 86400000,
    totalMinor: booking.snapshot?.totalMinor || 0,
    bookingsLastDay,
    failedPayments,
    identity: require('../lib/identity').status(user),
  });
  if (needsReview(result))
    await RiskFlag.updateOne(
      { bookingId: booking._id },
      { $setOnInsert: { userId: user._id, score: result.score, reasons: result.reasons } },
      { upsert: true }
    );
}
exports.flagRisk = flagRisk;
exports.history = async (req, res) => {
  const page = integer(req.query.page || 1, 1, 10000);
  const query = { userId: req.user._id };
  if (req.params.id) query._id = req.params.id;
  const tab = req.query.tab || 'all';
  requireThat(
    ['all', 'upcoming', 'past', 'cancelled'].includes(tab),
    'Choose a trip filter.'
  );
  if (!req.params.id && tab !== 'all') {
    const inactive = [
      'cancelled',
      'expired',
      'replaced',
      'refunded',
      'declined',
    ];
    if (tab === 'cancelled') query.status = { $in: inactive };
    else {
      query.status = { $nin: inactive };
      const operator = tab === 'past' ? '$lte' : '$gt';
      query.$expr = {
        [operator]: [
          {
            $dateToString: {
              format: '%Y-%m-%d',
              date: '$checkOutDate',
              timezone: 'UTC',
            },
          },
          {
            $dateToString: {
              format: '%Y-%m-%d',
              date: '$$NOW',
              timezone: '$snapshot.timezone',
            },
          },
        ],
      };
    }
  }
  const bookings = await Booking.find(query)
    .sort({ _id: -1 })
    .skip((page - 1) * 20)
    .limit(20);
  requireThat(!req.params.id || bookings.length, 'Reservation not found.', 404);
  res.render('store/bookings', {
    bookings,
    page,
    tab,
    detail: Boolean(req.params.id),
  });
};
exports.cancel = async (req, res) => {
  await bookings.cancel(req.user, req.params.bookingId);
  res.redirect(303, '/bookings/' + req.params.bookingId);
};
