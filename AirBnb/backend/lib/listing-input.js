// Validates and normalises the host listing form into the fields saved on a listing.
// Moved verbatim out of hostController.save so it can be tested without a request.
const { field, integer, requireThat } = require('./domain');
function gstState(value) {
  requireThat(require('../lib/gst').STATES.includes(value), 'Choose a valid state.');
  return value;
}
function parseListing(b, user) {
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
  if (b.status === 'published') require('../lib/identity').assertCanHost(user);
  /** @type {Record<string, any>} */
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
  return data;
}
module.exports = { parseListing, gstState };
