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
function quote(home, input) {
  const days = nights(input.checkInDate, input.checkOutDate);
  requireThat(days[0] >= today(home.timezone), 'Check-in is in the past.');
  const guests = integer(input.numberOfGuests, 1, home.capacity);
  return {
    days,
    guests,
    snapshot: {
      houseName: home.houseName,
      location: home.location,
      nightlyMinor: home.nightlyMinor,
      totalMinor: home.nightlyMinor * days.length,
      currency: home.currency,
      timezone: home.timezone,
      cancelBeforeDay: input.checkInDate,
      policy,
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
  sign,
  equal,
  money,
  policy,
};
