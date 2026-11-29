const test = require('node:test');
const assert = require('node:assert/strict');
const { listingDetails, applyFilters } = require('../lib/discovery');
const { quote } = require('../lib/domain');
test('host inputs retain only approximate coordinates and approved amenities', () => {
  assert.deepEqual(
    listingDetails({
      latitude: '12.3456',
      longitude: '76.5432',
      amenities: ['Kitchen', 'Kitchen'],
    }),
    {
      point: { type: 'Point', coordinates: [76.54, 12.35] },
      amenities: ['Kitchen'],
    }
  );
  assert.throws(() => listingDetails({ latitude: '99', longitude: '0' }));
  assert.throws(() => listingDetails({ amenities: { $ne: null } }));
});
test('price and amenity filters combine with deterministic sort', () => {
  const f = {};
  assert.deepEqual(
    applyFilters(f, {
      minPrice: '25',
      maxPrice: '50',
      sort: 'price-low',
      amenities: 'Wi-Fi',
    }),
    { nightlyMinor: 1, _id: -1 }
  );
  assert.deepEqual(f, {
    nightlyMinor: { $gte: 2500, $lte: 5000 },
    amenities: { $all: ['Wi-Fi'] },
  });
  assert.throws(() => applyFilters({}, { minPrice: '100', maxPrice: '1' }));
});
test('server quote discounts nightly subtotal once and itemizes fees and tax', () => {
  const h = {
    timezone: 'Asia/Kolkata',
    capacity: 2,
    nightlyMinor: 12345,
    weeklyDiscount: 10,
    cleaningMinor: 5000,
    serviceMinor: 1000,
  };
  const input = {
    checkInDate: '2090-06-01',
    checkOutDate: '2090-06-08',
    numberOfGuests: 1,
  };
  const previous = process.env.STAYS_GST_BPS;
  try {
    process.env.STAYS_GST_BPS = '500';
    const s = quote(h, input).snapshot;
    assert.deepEqual(
      [s.subtotalMinor, s.discountMinor, s.gstMinor, s.totalMinor],
      [86415, 8642, 4189, 87962]
    );
    assert.throws(() => quote({ ...h, maxStay: 6 }, input));
  } finally {
    if (previous === undefined) delete process.env.STAYS_GST_BPS;
    else process.env.STAYS_GST_BPS = previous;
  }
});
test('flexible weekends keep adjacent Friday and Saturday nights through month end', () => {
  const { flexibleRanges, monthDays } = require('../lib/calendar');
  const feb = monthDays('2028-02');
  assert.equal(feb.at(-1), '2028-02-29');
  const ranges = flexibleRanges(
    { flexible: 'weekend', month: '2026-07' },
    new Date('2026-07-29')
  );
  assert.deepEqual(ranges, [['2026-07-31', '2026-08-01']]);
});

test('guest composition enforces occupancy and the pet policy', () => {
  const { partyOf } = require('../lib/domain');
  assert.deepEqual(
    partyOf({ adults: '2', children: '1', infants: '1', pets: '2' }),
    { guests: 4, party: { adults: 2, children: 1, infants: 1, pets: 2 } }
  );
  assert.throws(() => partyOf({ adults: '2', numberOfGuests: '1' }));
  assert.throws(() =>
    quote(
      { timezone: 'UTC', capacity: 2, maxPets: 0 },
      { checkInDate: '2090-01-01', checkOutDate: '2090-01-02', pets: '1' }
    )
  );
});
test('Razorpay requires the exact signed raw body before processing a payment event', () => {
  const { verifiedBody } = require('../lib/payments'),
    crypto = require('node:crypto');
  const old = [process.env.STAYS_PAYMENTS, process.env.RAZORPAY_WEBHOOK_SECRET];
  try {
    process.env.STAYS_PAYMENTS = 'razorpay-test';
    process.env.RAZORPAY_WEBHOOK_SECRET = 'test';
    const body = Buffer.from('{"event":"payment_link.paid"}');
    const sig = crypto.createHmac('sha256', 'test').update(body).digest('hex');
    assert.equal(verifiedBody(body, sig).event, 'payment_link.paid');
    assert.throws(() =>
      verifiedBody(Buffer.concat([body, Buffer.from(' ')]), sig)
    );
  } finally {
    ['STAYS_PAYMENTS', 'RAZORPAY_WEBHOOK_SECRET'].forEach((k, i) => {
      if (old[i] === undefined) delete process.env[k];
      else process.env[k] = old[i];
    });
  }
});
test('calendar import validates all-day spans, deduplicates and excludes the checkout night', () => {
  const { importedDays } = require('../lib/ical');
  const file = [
    'BEGIN:VCALENDAR',
    'BEGIN:VEVENT',
    'DTSTART;VALUE=DATE:20900201',
    'DTEND;VALUE=DATE:20900204',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
  assert.deepEqual(importedDays(file, '2090-02-02'), [
    '2090-02-02',
    '2090-02-03',
  ]);
  assert.throws(() =>
    importedDays(file.replace('DTSTART;VALUE=DATE', 'RRULE'), '2090-01-01')
  );
  assert.throws(() =>
    importedDays(file.replace('20900201', '20900231'), '2090-01-01')
  );
});
test('seasonal pricing overrides weekend pricing and preserves the nightly breakdown', () => {
  const { quote } = require('../lib/domain');
  const h = {
    timezone: 'UTC',
    capacity: 2,
    nightlyMinor: 10000,
    weekendMinor: 20000,
    rateRules: [
      { start: '2090-05-05', end: '2090-05-06', nightlyMinor: 30000 },
    ],
  };
  const { snapshot } = quote(h, {
    checkInDate: '2090-05-05',
    checkOutDate: '2090-05-08',
    numberOfGuests: 1,
  });
  assert.deepEqual(snapshot.nightlyRates, [30000, 20000, 10000]);
  assert.equal(snapshot.totalMinor, 60000);
});
test('one-sided reviews open at the checkout-local midnight across the DST change', () => {
  const { localDeadline } = require('../lib/reviews');
  const checkOutDate = new Date('2026-10-25');
  assert.equal(
    localDeadline({
      checkOutDate,
      snapshot: { timezone: 'America/New_York' },
    }).toISOString(),
    '2026-11-08T05:00:00.000Z'
  );
  assert.equal(
    localDeadline({
      checkOutDate,
      snapshot: { timezone: 'Asia/Kolkata' },
    }).toISOString(),
    '2026-11-07T18:30:00.000Z'
  );
});
test('flexible any-month search spans a year, and discount thresholds apply only at 7 and 28 nights', () => {
  const { flexibleRanges, addDays } = require('../lib/calendar');
  const ranges = flexibleRanges(
    { flexible: 'weekend', horizon: 'year' },
    new Date('2089-01-01T12:00:00Z')
  );
  assert.ok(ranges.length >= 52 && ranges.at(-1)[0] >= '2089-12-24');
  assert.throws(() =>
    flexibleRanges({ flexible: 'week', horizon: 'year', month: '2089-01' })
  );
  const { quote } = require('../lib/domain');
  const home = {
    capacity: 2,
    nightlyMinor: 10000,
    timezone: 'UTC',
    weeklyDiscount: 10,
    monthlyDiscount: 20,
  };
  for (const [length, discount] of [
    [6, 0],
    [7, 7000],
    [27, 27000],
    [28, 56000],
  ]) {
    const result = quote(home, {
      checkInDate: '2090-01-01',
      checkOutDate: addDays('2090-01-01', length),
      numberOfGuests: 1,
    });
    assert.equal(result.snapshot.discountMinor, discount);
  }
});
