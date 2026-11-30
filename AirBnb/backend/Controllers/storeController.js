const Home = require('../models/home');
const { Night } = require('../models/operations');
const { monthDays, addDays, flexibleRanges } = require('../lib/calendar');
const User = require('../models/user');
const { integer, nights, field, requireThat } = require('../lib/domain');
exports.catalog = async (req, res) => {
  const input = req.query,
    page = integer(input.page || 1, 1, 10000);
  requireThat(
    !input.horizon || input.flexible,
    'Choose a weekend or a week for an any-month search.'
  );
  const filter = { status: 'published' };
  if (input.location) filter.location = field(input.location, 160);
  const { guests, party } = require('../lib/domain').partyOf(input);
  if (party || input.numberOfGuests) filter.capacity = { $gte: guests };
  if (party?.pets) filter.maxPets = { $gte: party.pets };
  let sort = require('../lib/discovery').applyFilters(filter, input);
  const pipe = [];
  if (input.sort === 'distance') {
    const { coordinate } = require('../lib/discovery');
    const near = {
      type: 'Point',
      coordinates: [
        coordinate(input.nearLng, 180),
        coordinate(input.nearLat, 90),
      ],
    };
    pipe.push({
      $geoNear: {
        key: 'point',
        near,
        spherical: true,
        distanceField: 'distanceMetres',
      },
    });
  }
  pipe.push({ $match: filter });
  if (input.flexible || input.checkInDate || input.checkOutDate) {
    requireThat(
      !(input.flexible && (input.checkInDate || input.checkOutDate)),
      'Choose exact dates or flexible dates.'
    );
    const ranges = input.flexible
      ? flexibleRanges(input)
      : [nights(input.checkInDate, input.checkOutDate)];
    const days = [...new Set(ranges.flat())];
    const length = ranges[0]?.length || 0;
    pipe.push(
      {
        $match: {
          $expr: {
            $and: [
              { $lte: [{ $ifNull: ['$minStay', 1] }, length] },
              { $gte: [{ $ifNull: ['$maxStay', 30] }, length] },
            ],
          },
        },
      },
      {
        $lookup: {
          from: 'nights',
          localField: '_id',
          foreignField: 'homeId',
          pipeline: [
            { $match: { day: { $in: days } } },
            { $project: { _id: 0, day: 1 } },
          ],
          as: 'occupied',
        },
      },
      {
        $set: {
          matchedRange: {
            $arrayElemAt: [
              {
                $filter: {
                  input: { $literal: ranges },
                  as: 'range',
                  limit: 1,
                  cond: {
                    $and: [
                      {
                        $gte: [
                          { $arrayElemAt: ['$$range', 0] },
                          {
                            $dateToString: {
                              format: '%Y-%m-%d',
                              date: '$$NOW',
                              timezone: '$timezone',
                            },
                          },
                        ],
                      },
                      {
                        $eq: [
                          {
                            $size: {
                              $setIntersection: ['$$range', '$occupied.day'],
                            },
                          },
                          0,
                        ],
                      },
                    ],
                  },
                },
              },
              0,
            ],
          },
        },
      },
      { $match: { matchedRange: { $exists: true } } },
      { $unset: 'occupied' }
    );
  }
  if (input.category === 'Trending') {
    const since = new Date(Date.now() - 30 * 86400000);
    pipe.push(
      {
        $lookup: {
          from: 'bookings',
          localField: '_id',
          foreignField: 'homeId',
          pipeline: [
            { $match: { status: 'confirmed', bookingDate: { $gte: since } } },
            { $count: 'count' },
          ],
          as: 'recentBookings',
        },
      },
      {
        $set: { bookingCount: { $arrayElemAt: ['$recentBookings.count', 0] } },
      },
      { $match: { bookingCount: { $gt: 0 } } }
    );
    if (!input.sort || input.sort === 'newest')
      sort = { bookingCount: -1, _id: -1 };
  }
  if (req.path === '/homes/count') {
    const [result] = await Home.aggregate([
      ...pipe,
      { $count: 'total' },
    ]).collation({ locale: 'en', strength: 2 });
    return res.json({ total: result?.total || 0 });
  }
  const searchProvider = require('../lib/search-provider').provider();
  if (input.sort === 'best') pipe.push(...searchProvider.rankStage(input));
  pipe.push({ $sort: sort }, { $skip: (page - 1) * 20 }, { $limit: 21 });
  const rows = await Home.aggregate(pipe)
    .collation({ locale: 'en', strength: 2 })
    .read(searchProvider.readPreference);
  const search = new URLSearchParams();
  for (const name of [
    'location',
    'checkInDate',
    'checkOutDate',
    'numberOfGuests',
    'minRating',
    'instant',
    'freeCancellation',
    'adults',
    'children',
    'infants',
    'pets',
    'flexible',
    'horizon',
    'month',
    'sort',
    'nearLat',
    'nearLng',
    'hostLanguage',
    'minPrice',
    'maxPrice',
    'propertyType',
    'category',
    'beds',
    'bedrooms',
    'bathrooms',
    'amenities',
    'bounds',
  ])
    if (input[name])
      for (const value of [].concat(input[name])) search.append(name, value);
  const recentIds = req.session?.recentHomes || [];
  const recentRows = recentIds.length
    ? await Home.find({ _id: { $in: recentIds }, status: 'published' })
        .select('houseName')
        .lean()
    : [];
  const histogram = await require('../lib/cache').wrap('catalogue', 'histogram', 60, () =>
    Home.aggregate([
      { $match: { status: 'published' } },
      { $bucketAuto: { groupBy: '$nightlyMinor', buckets: 8 } },
    ]).read(searchProvider.readPreference)
  );
  const listings = rows.slice(0, 20).map((home) => {
    const params = new URLSearchParams();
    if (home.matchedRange) {
      params.set('checkInDate', home.matchedRange[0]);
      params.set('checkOutDate', addDays(home.matchedRange.at(-1), 1));
    }
    if (party)
      for (const [key, value] of Object.entries(party)) params.set(key, value);
    else if (input.numberOfGuests)
      params.set('numberOfGuests', input.numberOfGuests);
    const trip =
      home.matchedRange &&
      require('../lib/domain').quote(home, Object.fromEntries(params));
    return {
      ...home,
      partySize: guests,
      tripTotal: trip?.snapshot.totalMinor,
      bookingSearch: params.toString(),
    };
  });
  if (input.location && input.checkInDate && listings.length >= 3) {
    const totals = listings.map((h) => h.tripTotal).filter(Number.isFinite);
    const minimum = Math.min(...totals);
    if (totals.some((total) => total > minimum))
      for (const h of listings) h.lowestTotal = h.tripTotal === minimum;
  }
  res.render('store/home-list', {
    homes: listings,
    histogram,
    recent: recentIds
      .map((id) => recentRows.find((h) => String(h._id) === id))
      .filter(Boolean),
    hasNext: rows.length > 20,
    page,
    search: search.toString(),
    input,
  });
};
exports.searchError = (err, req, res, next) => {
  if (err.status !== 422) return next(err);
  return res.status(422).render('store/home-list', {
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
  const month =
    req.query.month ||
    require('../lib/domain').today(home.timezone).slice(0, 7);
  const days = monthDays(month);
  const [occupied, host] = await Promise.all([
    Night.find({
      homeId: home._id,
      day: { $gte: days[0], $lte: days.at(-1) },
    })
      .select('day bookingId')
      .lean(),
    User.findById(home.hostId).select('firstName').lean(),
  ]);
  req.session.recentHomes = [
    home.id,
    ...(req.session.recentHomes || []).filter((id) => id !== home.id),
  ].slice(0, 8);
  const lists = req.user
    ? await require('../Routes/wishlists')
        .List.find({ owner: req.user._id })
        .select('name')
        .sort({ _id: -1 })
        .limit(100)
    : [];
  const reviews = await require('../models/booking')
    .find({
      homeId: home._id,
      reviewsVisible: true,
      'guestReview.text': { $exists: true },
    })
    .select('guestReview hostReply')
    .sort({ _id: -1 })
    .limit(20);
  const watching =
    req.user &&
    (await require('../models/community').PriceWatch.exists({
      userId: req.user._id,
      homeId: home._id,
    }));
  const bookingParams = new URLSearchParams();
  for (const key of [
    'checkInDate',
    'checkOutDate',
    'numberOfGuests',
    'adults',
    'children',
    'infants',
    'pets',
  ]) {
    if (typeof req.query[key] === 'string' && req.query[key])
      bookingParams.set(key, req.query[key]);
  }
  const selection =
    bookingParams.has('checkInDate') && bookingParams.has('checkOutDate')
      ? require('../lib/domain').quote(home, Object.fromEntries(bookingParams))
      : null;
  res.render('store/home-detail', {
    bookingSearch: bookingParams.toString(),
    selection,
    lists,
    reviews,
    watching,
    home,
    host,
    listingUrl: process.env.PUBLIC_ORIGIN + '/homes/' + home.id,
    recognition: host
      ? await require('../lib/host-recognition').hostRecognition(home.hostId)
      : null,
    calendar: {
      month,
      days,
      states: Object.fromEntries(
        occupied.map((n) => [n.day, n.bookingId ? 'Booked' : 'Blocked'])
      ),
    },
  });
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
  if (req.get('accept') === 'application/json')
    return res.json({ saved: !req.params.homeId });
  res.redirect(303, '/favourites');
};

exports.locations = async (req, res) => {
  const prefix = field(req.query.q || '', 80, false);
  if (prefix.length < 2) return res.json([]);
  const rows = await require('../lib/cache').wrap('catalogue', 'loc:' + prefix.toLowerCase(), 120, () => Home.aggregate([
    {
      $match: {
        status: 'published',
        location: {
          $regex: '^' + prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
          $options: 'i',
        },
      },
    },
    { $group: { _id: '$location' } },
    { $sort: { _id: 1 } },
    { $limit: 8 },
  ]));
  res.json(rows.map((row) => row._id));
};
