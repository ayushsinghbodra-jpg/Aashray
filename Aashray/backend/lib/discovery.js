const { requireThat, integer, field } = require('./domain');

const types = ['Apartment', 'House', 'Cabin', 'Villa', 'Cottage'];
const amenities = [
  'Wi-Fi',
  'Kitchen',
  'Parking',
  'Pool',
  'Air conditioning',
  'Washer',
];
const categories = [
  'Beachfront',
  'Hills',
  'Cabins',
  'Pools',
  'Countryside',
  'City',
];
const languages = [
  'English',
  'Hindi',
  'Telugu',
  'Tamil',
  'Kannada',
  'Malayalam',
  'Bengali',
  'Marathi',
  'Gujarati',
  'Punjabi',
  'Urdu',
];
const descriptions = {
  houseRules: 'House rules',
  safetyInfo: 'Safety information',
  neighbourhood: 'Neighbourhood',
};
const roomFields = ['bedrooms', 'beds', 'bathrooms'];
function choice(value, allowed) {
  requireThat(allowed.includes(value), 'Choose a listed option.');
  return value;
}
function coordinate(value, limit) {
  requireThat(
    typeof value === 'string' &&
      /^-?\d+(\.\d+)?$/.test(value) &&
      Math.abs(Number(value)) <= limit,
    'Check the map coordinates.'
  );
  return Number(value);
}
function selected(value) {
  const items = value === undefined ? [] : [].concat(value);
  return [...new Set(items.map((item) => choice(item, amenities)))];
}
function listingDetails(body) {
  const data = {};
  for (const [key, options] of [
    ['propertyType', types],
    ['category', categories],
  ]) {
    if (body[key] !== undefined)
      data[key] = body[key] ? choice(body[key], options) : null;
  }
  for (const key of roomFields) {
    if (body[key] !== undefined)
      data[key] = body[key] === '' ? null : integer(body[key], 0, 50);
  }
  if (body.arrivalMessage !== undefined)
    data.arrivalMessage = field(body.arrivalMessage, 600, false);
  if (body.seasonHint !== undefined)
    data.seasonHint = field(body.seasonHint, 300, false);
  if (body.nearby !== undefined)
    data.nearby = field(body.nearby, 300, false)
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 10);
  if (body.bookingMode)
    data.bookingMode = choice(body.bookingMode, ['instant', 'request']);
  if (body.cancellationPolicy)
    data.cancellationPolicy = choice(body.cancellationPolicy, [
      'flexible',
      'moderate',
      'strict',
    ]);
  if (body.maxPets !== undefined)
    data.maxPets = integer(body.maxPets || 0, 0, 10);
  if (body.hostLanguage !== undefined)
    data.hostLanguage = body.hostLanguage
      ? choice(body.hostLanguage, languages)
      : null;
  for (const key of Object.keys(descriptions))
    if (body[key] !== undefined) data[key] = field(body[key], 1000, false);
  for (const key of ['checkInTime', 'checkOutTime']) {
    if (body[key] !== undefined) {
      requireThat(
        body[key] === '' || /^([01]\d|2[0-3]):[0-5]\d$/.test(body[key]),
        'Choose valid local check-in and checkout times.'
      );
      data[key] = body[key];
    }
  }
  if (body.amenitiesPresent || body.amenities)
    data.amenities = selected(body.amenities);
  if (body.latitude || body.longitude) {
    // Store only the public, neighbourhood-level point.
    const approx = (n) => Math.round(n * 100) / 100;
    data.point = {
      type: 'Point',
      coordinates: [
        approx(coordinate(body.longitude, 180)),
        approx(coordinate(body.latitude, 90)),
      ],
    };
  } else if (body.latitude === '' && body.longitude === '') data.point = null;
  return data;
}
function applyFilters(filter, input) {
  if (input.instant) {
    choice(input.instant, ['1']);
    filter.bookingMode = { $ne: 'request' };
  }
  if (input.freeCancellation) {
    choice(input.freeCancellation, ['1']);
    filter.cancellationPolicy = { $nin: ['moderate', 'strict'] };
  }
  if (input.minRating)
    filter.reviewAverage = { $gte: integer(input.minRating, 1, 5) };
  if (input.minPrice || input.maxPrice) {
    const range = {};
    if (input.minPrice) range.$gte = integer(input.minPrice, 0, 10000000) * 100;
    if (input.maxPrice) range.$lte = integer(input.maxPrice, 0, 10000000) * 100;
    requireThat(
      !(range.$gte > range.$lte),
      'Maximum price must be at least the minimum.'
    );
    filter.nightlyMinor = range;
  }
  if (input.propertyType)
    filter.propertyType = choice(input.propertyType, types);
  if (input.hostLanguage)
    filter.hostLanguage = choice(input.hostLanguage, languages);
  if (input.category && input.category !== 'Trending')
    filter.category = choice(input.category, categories);
  for (const key of roomFields)
    if (input[key]) filter[key] = { $gte: integer(input[key], 0, 50) };
  if (input.amenities) filter.amenities = { $all: selected(input.amenities) };
  if (input.bounds) {
    requireThat(typeof input.bounds === 'string', 'Invalid map bounds.');
    const parts = input.bounds.split(',');
    requireThat(parts.length === 4, 'Invalid map bounds.');
    const [w, s, e, n] = parts.map((v, i) => coordinate(v, i % 2 ? 90 : 180));
    requireThat(w < e && s < n, 'Invalid map bounds.');
    filter.point = {
      $geoWithin: {
        $box: [
          [w, s],
          [e, n],
        ],
      },
    };
  }
  const sort = choice(input.sort || 'newest', [
    'newest',
    'price-low',
    'price-high',
    'distance',
    'rating',
    'best',
  ]);
  if (sort === 'best') return { rankScore: -1, _id: -1 };
  if (sort === 'rating') return { reviewAverage: -1, _id: -1 };
  if (sort === 'distance') return { distanceMetres: 1, _id: -1 };
  return sort === 'newest'
    ? { _id: -1 }
    : { nightlyMinor: sort === 'price-low' ? 1 : -1, _id: -1 };
}
module.exports = {
  types,
  amenities,
  categories,
  languages,
  descriptions,
  coordinate,
  roomFields,
  listingDetails,
  applyFilters,
};
