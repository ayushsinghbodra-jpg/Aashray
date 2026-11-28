const { test } = require('node:test');
const assert = require('node:assert/strict');
const { nights, today, quote, integer, sign, equal } = require('../lib/domain');
test('uses half-open local dates over DST and leap days', () => {
  assert.deepEqual(nights('2028-02-28', '2028-03-01'), [
    '2028-02-28',
    '2028-02-29',
  ]);
  assert.deepEqual(nights('2028-03-11', '2028-03-13'), [
    '2028-03-11',
    '2028-03-12',
  ]);
  assert.equal(
    today('America/Los_Angeles', new Date('2028-01-01T03:00Z')),
    '2027-12-31'
  );
});
test('rejects impossible, reversed, empty, and overlong intervals', () => {
  for (const [a, b] of [
    ['2030-02-30', '2030-03-08'],
    ['2030-01-02', '2030-01-01'],
    ['2030-01-01', '2030-01-01'],
    ['2030-01-01', '2030-02-01'],
    ['', '2030-03-04'],
  ])
    assert.throws(() => nights(a, b));
});
test('quotes in minor units and enforces capacity and local date', () => {
  const h = {
    timezone: 'Asia/Kolkata',
    capacity: 2,
    nightlyMinor: 12999,
    currency: 'INR',
    houseName: 'Test',
    location: 'Goa',
  };
  const input = {
    checkInDate: '2090-02-01',
    checkOutDate: '2090-02-04',
    numberOfGuests: '2',
  };
  assert.equal(quote(h, input).snapshot.totalMinor, 38997);
  for (const guests of ['0', '1.5', '3', 'hello'])
    assert.throws(() => quote(h, { ...input, numberOfGuests: guests }));
  assert.throws(() =>
    quote(h, {
      ...input,
      checkInDate: '2001-01-01',
      checkOutDate: '2001-01-02',
    })
  );
  assert.throws(() => integer('', 1, 50));
});
test('quote signatures change with agreed terms', () => {
  const original = sign(['2090-03-01', 3100], 'secret');
  assert.equal(equal(original, sign(['2090-03-01', 3101], 'secret')), false);
  assert.equal(equal(original, null), false);
});
test('decode validates real pixels, rejects truncated inputs and strips metadata', async () => {
  const { decode } = require('../lib/media');
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACAQMAAABIeJ9nAAAAA1BMVEUAAP+KeNJXAAAADElEQVQI12NgYGAAAAAEAAEnNCcKAAAAAElFTkSuQmCC',
    'base64'
  );
  assert.equal((await decode(png)).subarray(0, 2).toString('hex'), 'ffd8');
  await assert.rejects(() => decode(Buffer.from('not an image')));
  await assert.rejects(() => decode(Buffer.from('89504e470d0a1a0a', 'hex')));
});
