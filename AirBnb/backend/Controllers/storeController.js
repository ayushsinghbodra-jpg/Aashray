const Home = require('../models/home');
const User = require('../models/user');
const { integer, nights, field, requireThat } = require('../lib/domain');
exports.catalog = async (req, res) => {
  const input = req.query,
    page = integer(input.page || 1, 1, 10000);
  const filter = { status: 'published' };
  if (input.location) filter.location = field(input.location, 160);
  if (input.numberOfGuests)
    filter.capacity = { $gte: integer(input.numberOfGuests, 1, 50) };
  const pipe = [{ $match: filter }];
  if (input.checkInDate || input.checkOutDate) {
    const days = nights(input.checkInDate, input.checkOutDate);
    pipe.push(
      {
        $match: {
          $expr: {
            $lte: [
              {
                $dateToString: {
                  format: '%Y-%m-%d',
                  date: '$$NOW',
                  timezone: '$timezone',
                },
              },
              days[0],
            ],
          },
        },
      },
      {
        $lookup: {
          from: 'nights',
          localField: '_id',
          foreignField: 'homeId',
          pipeline: [{ $match: { day: { $in: days } } }, { $limit: 1 }],
          as: 'occupied',
        },
      },
      { $match: { 'occupied.0': { $exists: false } } }
    );
  }
  pipe.push({ $sort: { _id: -1 } }, { $skip: (page - 1) * 20 }, { $limit: 21 });
  const rows = await Home.aggregate(pipe).collation({
    locale: 'en',
    strength: 2,
  });
  const search = new URLSearchParams();
  for (const name of [
    'location',
    'checkInDate',
    'checkOutDate',
    'numberOfGuests',
  ])
    if (input[name]) search.set(name, input[name]);
  res.render('store/home-list', {
    homes: rows.slice(0, 20),
    hasNext: rows.length > 20,
    page,
    search: search.toString(),
    input,
  });
};
exports.searchError = (err, req, res, next) => {
  if (err.status !== 422) return next(err);
  return res
    .status(422)
    .render('store/home-list', {
      input: req.query,
      homes: [],
      page: 1,
      hasNext: false,
      search: '',
      error: err.message,
    });
};
exports.detail = async (req, res) => {
  const home = await Home.findOne({
    _id: req.params.homeId,
    status: 'published',
  });
  requireThat(home, 'Listing unavailable.', 404);
  res.render('store/home-detail', { home });
};
exports.favourites = async (req, res) => {
  const page = integer(req.query.page || 1, 1, 10000);
  const homes = await Home.find({
    _id: { $in: req.user.favourites },
    status: 'published',
  })
    .sort({ _id: -1 })
    .skip((page - 1) * 20)
    .limit(20);
  res.render('store/favourite-list', { homes, page });
};
exports.favourite = async (req, res) => {
  const id = req.params.homeId || req.body.id;
  if (req.params.homeId)
    await User.updateOne({ _id: req.user._id }, { $pull: { favourites: id } });
  else {
    requireThat(
      await Home.exists({ _id: id, status: 'published' }),
      'Listing unavailable.',
      404
    );
    await User.updateOne(
      { _id: req.user._id },
      { $addToSet: { favourites: id } }
    );
  }
  res.redirect(303, '/favourites');
};

exports.contact = async (req, res) => {
  requireThat(
    req.body.consent === 'on',
    'Consent is required to share your reply email.'
  );
  const message = field(req.body.message, 1000);
  const home = await Home.findOne({
    _id: req.params.homeId,
    status: 'published',
  });
  requireThat(home, 'Listing unavailable.', 404);
  const owner = await User.findOne({
    _id: home.hostId,
    disabledAt: null,
    verifiedAt: { $ne: null },
  });
  requireThat(owner, 'Host is unavailable.', 409);
  const { Job } = require('../models/operations');
  await Job.create({
    kind: 'email',
    payload: {
      to: owner.email,
      subject: 'Guest question about ' + home.houseName,
      text:
        'Reply to ' +
        req.user.email +
        ' about ' +
        home.houseName +
        '.\n\n' +
        message,
    },
  });
  res.render('message', {
    title: 'Question sent',
    message: 'The host can reply to your verified email.',
  });
};
