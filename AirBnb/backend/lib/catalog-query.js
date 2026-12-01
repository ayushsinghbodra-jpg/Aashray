// Builds the catalogue search: the filter, the MongoDB aggregation pipeline (before sort and
// pagination) and the requested sort. Pure apart from reading the input, so it can be tested
// without a database (see test/catalog-golden.test.js).
const { flexibleRanges } = require('./calendar');
const { integer, nights, field, requireThat } = require('./domain');
function build(input) {
  const page = integer(input.page || 1, 1, 10000);
  requireThat(
    !input.horizon || input.flexible,
    'Choose a weekend or a week for an any-month search.'
  );
  const filter = { status: 'published' };
  if (input.location) filter.location = field(input.location, 160);
  const { guests, party } = require('../lib/domain').partyOf(input);
  if (party || input.numberOfGuests) filter.capacity = { $gte: guests };
  if (party?.pets) filter.maxPets = { $gte: party.pets };
  /** @type {Record<string, any>} */
  let sort = require('../lib/discovery').applyFilters(filter, input);
  /** @type {any[]} */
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
  return { input, page, guests, party, pipe, sort };
}
module.exports = { build };
