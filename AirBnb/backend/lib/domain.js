const { createHmac, timingSafeEqual } = require('node:crypto');
class Problem extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
function requireThat(condition, message, status = 422) {
  if (!condition) throw new Problem(status, message);
}
function field(value, max, required = true) {
  requireThat(
    typeof value === 'string' &&
      value.trim().length <= max &&
      (!required || value.trim()),
    'Check the text fields and their lengths.'
  );
  return value.trim();
}
function integer(value, min, max) {
  requireThat(
    ['string', 'number'].includes(typeof value) &&
      /^\d+$/.test(String(value)) &&
      Number(value) >= min &&
      Number(value) <= max,
    'Enter a whole number between ' + min + ' and ' + max + '.'
  );
  return Number(value);
}
function today(zone, now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const get = (k) => parts.find((p) => p.type === k).value;
  return [get('year'), get('month'), get('day')].join('-');
}
function nights(start, end) {
  for (const date of [start, end]) {
    requireThat(
      typeof date === 'string' &&
        /^\d{4}-\d{2}-\d{2}$/.test(date) &&
        Number.isFinite(Date.parse(date)) &&
        new Date(date).toISOString().slice(0, 10) === date,
      'Enter valid check-in and checkout dates.'
    );
  }
  const count = (Date.parse(end) - Date.parse(start)) / 86400000;
  requireThat(count >= 1 && count <= 30, 'Choose a stay of 1 to 30 nights.');
  return Array.from({ length: count }, (_, i) =>
    new Date(Date.parse(start) + i * 86400000).toISOString().slice(0, 10)
  );
}
const policy =
  'Cancel before the local check-in date. No online payment is collected.';
// Older links and clients supply a single guest count. Count infants toward
// this property's stated occupancy and record pets separately.
function partyOf(input) {
  const detailed = ['adults', 'children', 'infants', 'pets'].some(
    (key) => input[key] !== undefined && input[key] !== ''
  );
  if (!detailed) return { guests: integer(input.numberOfGuests || 1, 1, 50) };
  const adults = integer(input.adults || 1, 1, 50);
  const children = integer(input.children || 0, 0, 49);
  const infants = integer(input.infants || 0, 0, 49);
  const pets = integer(input.pets || 0, 0, 10);
  const guests = integer(adults + children + infants, 1, 50);
  if (input.numberOfGuests)
    requireThat(
      guests === integer(input.numberOfGuests, 1, 50),
      'Party details and total guests must agree.'
    );
  return { guests, party: { adults, children, infants, pets } };
}

function quote(home, input) {
  const days = nights(input.checkInDate, input.checkOutDate);
  requireThat(days[0] >= today(home.timezone), 'Check-in is in the past.');
  const { guests, party } = partyOf(input);
  integer(guests, 1, home.capacity);
  requireThat(
    (party?.pets || 0) <= (home.maxPets || 0),
    'Too many pets for this listing.'
  );
  requireThat(
    days.length >= (home.minStay || 1) && days.length <= (home.maxStay || 30),
    'Dates fall outside the listing’s stay limits.'
  );
  const rates = days.map((day) => {
    const override = (home.rateRules || []).find(
      (r) => r.start <= day && day < r.end
    );
    const weekend = [5, 6].includes(new Date(day).getUTCDay());
    return (
      override?.nightlyMinor ||
      (weekend && home.weekendMinor) ||
      home.nightlyMinor
    );
  });
  const subtotalMinor = rates.reduce((sum, rate) => sum + rate, 0);
  const percent =
    days.length >= 28
      ? (home.monthlyDiscount ?? home.weeklyDiscount ?? 0)
      : days.length >= 7
        ? home.weeklyDiscount || 0
        : 0;
  const discountMinor = Math.round((subtotalMinor * percent) / 100);
  const cleaningMinor = home.cleaningMinor || 0;
  const serviceMinor = home.serviceMinor || 0;
  let promoMinor = 0;
  if (input.promoCode) {
    requireThat(
      typeof input.promoCode === 'string' &&
        home.promoCode &&
        input.promoCode.trim().toUpperCase() === home.promoCode,
      'This promo code is unavailable.'
    );
    promoMinor = Math.round(
      ((subtotalMinor - discountMinor) * home.promoPercent) / 100
    );
  }
  const taxableMinor =
    subtotalMinor - discountMinor - promoMinor + cleaningMinor + serviceMinor;
  const gstBps =
    require('./gst').bpsFor({ nightlyMinor: home.nightlyMinor, state: home.gstState }) ??
    integer(process.env.STAYS_GST_BPS || 0, 0, 10000);
  const policyDays = { flexible: 0, moderate: 5, strict: 14 }[
    home.cancellationPolicy || 'flexible'
  ];
  const cutoff = new Date(Date.parse(input.checkInDate) - policyDays * 86400000)
    .toISOString()
    .slice(0, 10);
  const terms = policyDays
    ? 'Cancel before ' + cutoff + ' (local date).'
    : 'Cancel before the local check-in date.';
  const gstMinor = Math.round((taxableMinor * gstBps) / 10000);
  return {
    days,
    guests,
    snapshot: {
      ...(home.isDemo ? { isDemo: true } : {}),
      ...(party ? { party } : {}),
      ...(home.bookingMode === 'request' ? { bookingMode: 'request' } : {}),
      houseName: home.houseName,
      location: home.location,
      nightlyMinor: home.nightlyMinor,
      ...(rates.some((r) => r !== home.nightlyMinor)
        ? { nightlyRates: rates }
        : {}),
      ...(input.promoCode ? { promoCode: home.promoCode, promoMinor } : {}),
      subtotalMinor,
      cleaningMinor,
      serviceMinor,
      discountMinor,
      gstBps,
      ...(home.gstState ? { gstState: home.gstState } : {}),
      gstMinor,
      totalMinor: taxableMinor + gstMinor,
      currency: home.currency,
      timezone: home.timezone,
      cancelBeforeDay: cutoff,
      policy:
        terms +
        (home.isDemo ? ' Demo reservation only. No payment is required.' : require('./payment-provider').mode() === 'razorpay_test'
          ? ' Test payment only. Full refund within the cancellation window.'
          : ' No online payment is collected.'),
    },
  };
}
function sign(data, secret) {
  return createHmac('sha256', secret)
    .update(JSON.stringify(data))
    .digest('hex');
}
function equal(a, b) {
  return (
    typeof a === 'string' &&
    typeof b === 'string' &&
    Buffer.byteLength(a) === Buffer.byteLength(b) &&
    timingSafeEqual(Buffer.from(a), Buffer.from(b))
  );
}
const money = (minor, currency = 'INR') =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency }).format(
    minor / 100
  );
module.exports = {
  Problem,
  requireThat,
  field,
  integer,
  today,
  nights,
  quote,
  partyOf,
  sign,
  equal,
  money,
  policy,
};
