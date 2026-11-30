const mongoose = require('mongoose');
const Home = require('../models/home');
const Booking = require('../models/booking');
const { Night, Job, Audit } = require('../models/operations');
const { field, integer, nights, today, requireThat } = require('../lib/domain');
const { currentPhotos, planGallery } = require('../lib/gallery');
const { upload } = require('../lib/media');
exports.owned = async (req, res, next) => {
  req.home = await Home.findOne({
    _id: req.params.homeId,
    hostId: req.user._id,
  });
  requireThat(req.home, 'Listing not found.', 404);
  next();
};
exports.form = (req, res) =>
  res.render('host/edit-home', { home: req.home || {} });
exports.dashboard = async (req, res) => {
  const page = integer(req.query.page || 1, 1, 10000);
  const [homes, arrivals, blocks] = await Promise.all([
    Home.find({ hostId: req.user._id })
      .sort({ _id: -1 })
      .skip((page - 1) * 20)
      .limit(20),
    Booking.find({
      hostId: req.user._id,
      $or: [
        { status: 'checked-in' },
        { status: 'requested' },
        {
          status: 'confirmed',
          checkOutDate: { $gte: new Date(Date.now() - 86400000) },
        },
      ],
    })
      .sort({ checkInDate: 1 })
      .skip((page - 1) * 20)
      .limit(20),
    Night.aggregate([
      {
        $match: {
          bookingId: null,
          day: {
            $gte: new Date(Date.now() - 86400000).toISOString().slice(0, 10),
          },
        },
      },
      {
        $lookup: {
          from: 'homes',
          localField: 'homeId',
          foreignField: '_id',
          as: 'home',
        },
      },
      { $match: { 'home.hostId': req.user._id } },
      { $sort: { day: 1 } },
      { $skip: (page - 1) * 20 },
      { $limit: 20 },
    ]),
  ]);
  const start = today('Asia/Kolkata'),
    end = require('../lib/calendar').addDays(start, 30);
  const stats = await Home.aggregate([
    { $match: { hostId: req.user._id, status: 'published' } },
    {
      $lookup: {
        from: 'nights',
        localField: '_id',
        foreignField: 'homeId',
        pipeline: [
          {
            $match: {
              day: { $gte: start, $lt: end },
              bookingId: { $type: 'objectId' },
            },
          },
          {
            $lookup: {
              from: 'bookings',
              localField: 'bookingId',
              foreignField: '_id',
              as: 'stay',
            },
          },
          {
            $match: {
              'stay.status': { $in: ['confirmed', 'checked-in', 'completed'] },
            },
          },
          { $count: 'count' },
        ],
        as: 'occupied',
      },
    },
    {
      $group: {
        _id: null,
        homes: { $sum: 1 },
        occupied: {
          $sum: { $ifNull: [{ $arrayElemAt: ['$occupied.count', 0] }, 0] },
        },
      },
    },
  ]);
  const [todayArrivals, pendingRequests] = await Promise.all([
    Booking.countDocuments({
      hostId: req.user._id,
      status: { $in: ['confirmed', 'checked-in'] },
      $expr: {
        $eq: [
          { $dateToString: { format: '%Y-%m-%d', date: '$checkInDate' } },
          {
            $dateToString: {
              format: '%Y-%m-%d',
              date: '$$NOW',
              timezone: { $ifNull: ['$snapshot.timezone', 'UTC'] },
            },
          },
        ],
      },
    }),
    Booking.countDocuments({
      hostId: req.user._id,
      status: 'requested',
      requestExpires: { $gt: new Date() },
    }),
  ]);
  res.render('host/host-home-list', {
    todayArrivals,
    pendingRequests,
    homes,
    arrivals,
    blocks,
    page,
    stats: stats[0],
  });
};
function gstState(value) {
  requireThat(require('../lib/gst').STATES.includes(value), 'Choose a valid state.');
  return value;
}
exports.save = async (req, res) => {
  const b = req.body;
  const nightly = field(b.price, 12);
  requireThat(
    /^\d{1,7}(\.\d{1,2})?$/.test(nightly),
    'Enter a positive nightly price in INR with up to two decimal places.'
  );
  const nightlyMinor = Math.round(Number(nightly) * 100);
  requireThat(nightlyMinor > 0, 'Nightly price must be positive.');
  const timezone = field(b.timezone, 80);
  try {
    new Intl.DateTimeFormat('en', { timeZone: timezone });
  } catch {
    requireThat(false, 'Enter a valid IANA time zone.');
  }
  requireThat(
    ['draft', 'published'].includes(b.status),
    'Choose draft or published.'
  );
  if (b.status === 'published') require('../lib/identity').assertCanHost(req.user);
  const data = {
    ...require('../lib/discovery').listingDetails(b),
    houseName: field(b.houseName, 120),
    description: require('../lib/moderation').enforce(field(b.description || '', 3000, false)),
    location: field(b.location, 160),
    ...('gstState' in b ? { gstState: b.gstState ? gstState(b.gstState) : null } : {}),
    capacity: integer(b.capacity, 1, 50),
    nightlyMinor,
    currency: 'INR',
    timezone,
    status: b.status,
  };
  for (const key of [
    'weeklyDiscount',
    'monthlyDiscount',
    'minStay',
    'maxStay',
  ]) {
    if (b[key] !== undefined) {
      const stay = key.endsWith('Stay');
      data[key] =
        b[key] === '' ? null : integer(b[key], stay ? 1 : 0, stay ? 30 : 99);
    }
  }
  for (const key of ['cleaning', 'service']) {
    if (b[key] !== undefined) {
      requireThat(
        typeof b[key] === 'string' &&
          (!b[key] || /^\d{1,7}(\.\d{1,2})?$/.test(b[key])),
        'Enter fees in INR with up to two decimal places.'
      );
      data[key + 'Minor'] = Math.round(Number(b[key]) * 100);
    }
  }
  const merged = { ...req.home?.toObject(), ...data };
  requireThat(
    (merged.minStay || 1) <= (merged.maxStay || 30),
    'Minimum stay exceeds maximum stay.'
  );
  const plan = planGallery(req.home, b, Boolean(req.file));
  if (req.home)
    requireThat(
      ['draft', 'published'].includes(req.home.status),
      'Archived or suspended listings cannot be edited.',
      409
    );
  const staged = req.file ? await upload(req.file) : null;
  if (staged) {
    const photo = {
      ...staged.photo,
      _id: new mongoose.Types.ObjectId(),
      caption: plan.caption,
    };
    if (plan.mode === 'append') plan.photos.push(photo);
    else plan.photos.unshift(photo);
  }
  data.photos = plan.photos;
  data.photo = plan.photos.length
    ? { url: plan.photos[0].url, public_id: plan.photos[0].public_id }
    : null;
  await mongoose.connection.transaction(async (session) => {
    const active = await require('../models/user').updateOne(
      { _id: req.user._id, disabledAt: null },
      { $inc: { activityRevision: 1 } },
      { session }
    );
    requireThat(active.matchedCount, 'Account unavailable.', 403);
    if (req.home) {
      const previous = await Home.findOneAndUpdate(
        {
          _id: req.home._id,
          hostId: req.user._id,
          revision: integer(b.revision, 0, Number.MAX_SAFE_INTEGER),
          status: { $in: ['draft', 'published'] },
        },
        { $set: data, $inc: { revision: 1 } },
        { session }
      );
      requireThat(previous, 'Listing changed. Reload before editing.', 409);
      if (
        data.status === 'published' &&
        data.nightlyMinor < previous.nightlyMinor
      ) {
        const { PriceWatch, Notice } = require('../models/community');
        const watches = await PriceWatch.find({
          homeId: previous._id,
          threshold: { $gt: data.nightlyMinor },
        }).session(session);
        if (watches.length) {
          await Notice.insertMany(
            watches.map((w) => ({
              userId: w.userId,
              text:
                'Price drop at ' +
                data.houseName +
                ' · ' +
                require('../lib/domain').money(data.nightlyMinor) +
                ' per night',
              path: '/homes/' + previous.id,
            })),
            { session, ordered: true }
          );
          await PriceWatch.updateMany(
            { _id: { $in: watches.map((w) => w._id) } },
            { $set: { threshold: data.nightlyMinor } },
            { session }
          );
        }
      }
      const retained = new Set(data.photos.map((p) => p.public_id));
      await queueCleanup(
        currentPhotos(previous).filter((p) => !retained.has(p.public_id)),
        session
      );
    } else await Home.create([{ ...data, hostId: req.user._id }], { session });
    if (staged) await Job.deleteOne({ _id: staged.cleanup }, { session });
  });
  res.redirect(303, '/host/host-home-list');
};
exports.formError = (err, req, res, next) => {
  if (![422, 503].includes(err.status) && err.name !== 'MulterError')
    return next(err);
  const b = req.body || {};
  const home = {
    _id: req.home?._id,
    revision: req.home?.revision,
    photos: currentPhotos(req.home),
    houseName: b.houseName,
    location: b.location,
    description: b.description,
    ...Object.fromEntries(
      [
        'category',
        'propertyType',
        'bedrooms',
        'beds',
        'bathrooms',
        'latitude',
        'longitude',
        'minStay',
        'maxStay',
        'weeklyDiscount',
        'monthlyDiscount',
        'cleaning',
        'service',
        'maxPets',
        'cancellationPolicy',
        'hostLanguage',
        'houseRules',
        'safetyInfo',
        'neighbourhood',
        'checkInTime',
        'checkOutTime',
      ].map((k) => [k, b[k]])
    ),
    amenities: [].concat(b.amenities || []),
    priceInput: b.price,
    capacity: b.capacity,
    timezone: b.timezone,
    status: b.status,
  };
  res.status(err.status || 422).render('host/edit-home', {
    home,
    error:
      err.name === 'MulterError'
        ? 'Image exceeds the upload limits.'
        : err.message,
  });
};
async function queueCleanup(photos, session) {
  const ids = [...new Set(photos.map((p) => p.public_id).filter(Boolean))];
  if (ids.length)
    await Job.insertMany(
      ids.map((public_id) => ({ kind: 'media', payload: { public_id } })),
      { session, ordered: true }
    );
}
exports.archive = async (req, res) => {
  await mongoose.connection.transaction(async (session) => {
    const home = await Home.findOneAndUpdate(
      {
        _id: req.home._id,
        hostId: req.user._id,
        status: { $in: ['draft', 'published'] },
      },
      {
        $set: { status: 'archived', photos: [] },
        $unset: { photo: 1 },
        $inc: { revision: 1 },
      },
      { session }
    );
    requireThat(home, 'Listing is already inactive.', 409);
    await queueCleanup(currentPhotos(home), session);
    await Audit.create(
      [{ actor: req.user._id, action: 'archive', subject: home._id }],
      { session }
    );
  });
  res.redirect(303, '/host/host-home-list');
};
exports.block = async (req, res) => {
  const days = nights(req.body.start, req.body.end);
  requireThat(
    days[0] >= today(req.home.timezone),
    'Choose current or future dates.'
  );
  requireThat(
    ['block', 'release'].includes(req.body.action),
    'Unknown calendar operation.'
  );
  await mongoose.connection.transaction(async (session) => {
    const home = await Home.findOneAndUpdate(
      { _id: req.home._id, hostId: req.user._id, status: 'published' },
      { $inc: { inventoryRevision: 1 } },
      { session }
    );
    requireThat(home, 'Listing is unavailable.', 409);
    if (req.body.action === 'release')
      await Night.deleteMany(
        {
          homeId: home._id,
          day: { $in: days },
          bookingId: null,
          source: { $ne: 'ical' },
        },
        { session }
      );
    else
      await Night.insertMany(
        days.map((day) => ({ homeId: home._id, day })),
        { session, ordered: true }
      );
  });
  res.redirect(303, '/host/host-home-list');
};
