const mongoose = require('mongoose');
const Home = require('../models/home');
const Booking = require('../models/booking');
const { Night, Job, Audit } = require('../models/operations');
const { field, integer, nights, today, requireThat } = require('../lib/domain');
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
      status: 'confirmed',
      checkOutDate: { $gte: new Date(Date.now() - 86400000) },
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
  res.render('host/host-home-list', { homes, arrivals, blocks, page });
};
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
  const data = {
    houseName: field(b.houseName, 120),
    description: field(b.description || '', 3000, false),
    location: field(b.location, 160),
    capacity: integer(b.capacity, 1, 50),
    nightlyMinor,
    currency: 'INR',
    timezone,
    status: b.status,
  };
  requireThat(
    req.file || req.home?.photo?.url || b.status === 'draft',
    'Published listings need a photo.'
  );
  if (req.home)
    requireThat(
      ['draft', 'published'].includes(req.home.status),
      'Archived or suspended listings cannot be edited.',
      409
    );
  const staged = req.file ? await upload(req.file) : null;
  if (staged) data.photo = staged.photo;
  await mongoose.connection.transaction(async (session) => {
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
      if (staged && previous.photo?.public_id)
        await Job.create(
          [{ kind: 'media', payload: { public_id: previous.photo.public_id } }],
          { session }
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
    houseName: b.houseName,
    location: b.location,
    description: b.description,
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
exports.archive = async (req, res) => {
  await mongoose.connection.transaction(async (session) => {
    const home = await Home.findOneAndUpdate(
      {
        _id: req.home._id,
        hostId: req.user._id,
        status: { $in: ['draft', 'published'] },
      },
      {
        $set: { status: 'archived' },
        $unset: { photo: 1 },
        $inc: { revision: 1 },
      },
      { session }
    );
    requireThat(home, 'Listing is already inactive.', 409);
    if (home.photo?.public_id)
      await Job.create(
        [{ kind: 'media', payload: { public_id: home.photo.public_id } }],
        { session }
      );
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
      { $inc: { revision: 1 } },
      { session }
    );
    requireThat(home, 'Listing is unavailable.', 409);
    if (req.body.action === 'release')
      await Night.deleteMany(
        { homeId: home._id, day: { $in: days }, bookingId: null },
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
