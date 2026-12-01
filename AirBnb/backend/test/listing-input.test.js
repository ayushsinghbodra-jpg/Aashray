const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseListing } = require('../lib/listing-input');

const form = (over = {}) => ({ price: '3500.50', timezone: 'Asia/Kolkata', status: 'draft', houseName: 'Palm Cottage', location: 'Goa', capacity: '4', description: 'Quiet and green.', ...over });
const user = { id: 'u1' };
test('a valid form becomes the saved fields, with the price in paise', () => {
  const d = parseListing(form(), user);
  assert.equal(d.nightlyMinor, 350050);
  assert.equal(d.capacity, 4);
  assert.equal(d.currency, 'INR');
  assert.equal(d.status, 'draft');
  assert.equal(d.houseName, 'Palm Cottage');
  assert.equal(d.timezone, 'Asia/Kolkata');
});
test('prices must be positive INR with at most two decimals', () => {
  for (const price of ['', '0', '0.00', '-5', '12.345', '1e3', 'abc', '99999999', '1,000'])
    assert.throws(() => parseListing(form({ price }), user), (e) => e.status === 422, price);
  assert.equal(parseListing(form({ price: '0.01' }), user).nightlyMinor, 1);
});
test('time zone and status are validated', () => {
  assert.throws(() => parseListing(form({ timezone: 'Mars/Olympus' }), user), /time zone/);
  assert.throws(() => parseListing(form({ status: 'archived' }), user), /draft or published/);
  assert.throws(() => parseListing(form({ status: undefined }), user), /draft or published/);
});
test('capacity and text fields are bounded', () => {
  assert.throws(() => parseListing(form({ capacity: '0' }), user));
  assert.throws(() => parseListing(form({ capacity: '51' }), user));
  assert.throws(() => parseListing(form({ houseName: '' }), user));
  assert.throws(() => parseListing(form({ houseName: 'x'.repeat(121) }), user));
  assert.throws(() => parseListing(form({ description: 'x'.repeat(3001) }), user));
});
test('descriptions are moderated and contact details refused', () => {
  assert.throws(() => parseListing(form({ description: 'Call me on +91 98765 43210' }), user), (e) => e.status === 422);
  assert.throws(() => parseListing(form({ description: 'Pay me directly in cash' }), user), (e) => e.status === 422);
});
test('discounts, stays and fees: ranges, blanks and decimals', () => {
  const d = parseListing(form({ weeklyDiscount: '10', monthlyDiscount: '', minStay: '2', maxStay: '14', cleaning: '250', service: '99.5' }), user);
  assert.equal(d.weeklyDiscount, 10);
  assert.equal(d.monthlyDiscount, null, 'blank clears the setting');
  assert.equal(d.minStay, 2);
  assert.equal(d.maxStay, 14);
  assert.equal(d.cleaningMinor, 25000);
  assert.equal(d.serviceMinor, 9950);
  assert.throws(() => parseListing(form({ weeklyDiscount: '100' }), user));
  assert.throws(() => parseListing(form({ minStay: '0' }), user));
  assert.throws(() => parseListing(form({ maxStay: '31' }), user));
  assert.throws(() => parseListing(form({ cleaning: '12.345' }), user));
  assert.throws(() => parseListing(form({ cleaning: ['1', '2'] }), user));
});
test('GST state is optional, validated, and clearable', () => {
  assert.equal(parseListing(form({ gstState: 'KA' }), user).gstState, 'KA');
  assert.equal(parseListing(form({ gstState: '' }), user).gstState, null);
  assert.equal('gstState' in parseListing(form(), user), false, 'untouched when the field is absent');
  assert.throws(() => parseListing(form({ gstState: 'ZZ' }), user), /valid state/);
});
test('publishing needs verified identity only when the site requires it', () => {
  const pending = { identity: { status: 'pending' } };
  assert.equal(parseListing(form({ status: 'published' }), pending).status, 'published');
  process.env.STAYS_ID_HOSTS = 'true';
  try {
    assert.throws(() => parseListing(form({ status: 'published' }), pending), (e) => e.status === 403);
    assert.equal(parseListing(form({ status: 'draft' }), pending).status, 'draft', 'drafts are never gated');
    assert.equal(parseListing(form({ status: 'published' }), { identity: { status: 'verified' } }).status, 'published');
  } finally {
    delete process.env.STAYS_ID_HOSTS;
  }
});
