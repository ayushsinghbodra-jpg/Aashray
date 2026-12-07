const r = require('express').Router(),
  { Schema, model } = require('mongoose');
const Home = require('../models/home'),
  User = require('../models/user'),
  Booking = require('../models/booking');
const { authenticated, verified, host } = require('../lib/access'),
  { field, integer, requireThat } = require('../lib/domain');
const offering = new Schema(
  {
    owner: Schema.Types.ObjectId,
    kind: { type: String, enum: ['experience', 'service'] },
    title: String,
    location: String,
    description: String,
    minor: Number,
  },
  { timestamps: true }
);
offering.index({ kind: 1, _id: -1 });
const Offering = model('StayOffering', offering);
r.get('/explore', async (req, res) => {
  const page = integer(req.query.page || 1, 1, 10000),
    kind = req.query.kind || 'experience';
  requireThat(['service', 'experience'].includes(kind), 'Choose a category.');
  const rows = await Offering.aggregate([
    { $match: { kind } },
    {
      $lookup: {
        from: 'users',
        localField: 'owner',
        foreignField: '_id',
        as: 'host',
      },
    },
    { $match: { 'host.0': { $exists: true }, 'host.0.disabledAt': null } },
    { $sort: { _id: -1 } },
    { $skip: (page - 1) * 20 },
    { $limit: 21 },
    { $unset: 'host' },
  ]);
  res.render('explore', {
    kind,
    rows: rows.slice(0, 20),
    more: rows.length > 20,
    page,
  });
});
r.post('/explore', authenticated, host, verified, async (req, res) => {
  const kind = req.body.kind;
  requireThat(
    ['service', 'experience'].includes(kind),
    'Choose an offering type.'
  );
  await Offering.create({
    owner: req.user._id,
    kind,
    title: field(req.body.title, 100),
    location: field(req.body.location, 100),
    description: field(req.body.description, 1200),
    minor: integer(req.body.rupees, 1, 999999) * 100,
  });
  res.redirect(303, '/explore?kind=' + kind);
});
r.post(
  '/explore/:id/remove',
  authenticated,
  host,
  verified,
  async (req, res) => {
    requireThat(
      (await Offering.deleteOne({ _id: req.params.id, owner: req.user._id }))
        .deletedCount,
      'Offering unavailable.',
      404
    );
    res.redirect(303, '/explore');
  }
);
r.post('/host/team/:id', authenticated, host, verified, async (req, res) => {
  const listing = await Home.findOne({
    _id: req.params.id,
    hostId: req.user._id,
  });
  requireThat(listing, 'Listing unavailable.', 404);
  const colleague = await User.findOne({
    email: field(req.body.email, 254).toLowerCase(),
    verifiedAt: { $ne: null },
    disabledAt: null,
  });
  requireThat(
    colleague && colleague.id !== req.user.id,
    'Choose another verified account.'
  );
  const op = req.body.remove === '1' ? '$pull' : '$addToSet';
  await Home.updateOne(
    { _id: listing._id, hostId: req.user._id },
    { [op]: { cohosts: colleague._id } }
  );
  res.redirect(303, '/host/pricing/' + listing.id);
});
r.get('/team', authenticated, verified, async (req, res) => {
  const page = integer(req.query.page || 1, 1, 10000);
  const homes = await Home.find({ cohosts: req.user._id, status: 'published' })
    .select('houseName')
    .sort({ _id: -1 })
    .skip((page - 1) * 20)
    .limit(21);
  const rows = await Promise.all(
    homes.slice(0, 20).map(async (home) => ({
      home,
      arrivals: await Booking.find({
        homeId: home._id,
        status: 'confirmed',
        checkOutDate: { $gte: new Date() },
      })
        .select('checkInDate checkOutDate numberOfGuests')
        .sort({ checkInDate: 1 })
        .limit(10),
    }))
  );
  res.render('team', { rows, page, more: homes.length > 20 });
});
module.exports = { r, Offering };
