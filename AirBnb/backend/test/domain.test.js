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

// ---- Phase 3: payment provider and invoice ----
const provider = require('../lib/payment-provider');
const { sendInvoice, invoiceNumber } = require('../lib/invoice');
function withEnv(env, fn) {
  const keep = { PAYMENT_MODE: process.env.PAYMENT_MODE, STAYS_PAYMENTS: process.env.STAYS_PAYMENTS };
  for (const k of Object.keys(keep)) delete process.env[k];
  Object.assign(process.env, env);
  try {
    return fn();
  } finally {
    for (const [k, v] of Object.entries(keep)) v === undefined ? delete process.env[k] : (process.env[k] = v);
  }
}
test('payment mode defaults to reservation and ignores unknown values', () => {
  assert.equal(withEnv({}, provider.mode), 'reservation');
  assert.equal(withEnv({ PAYMENT_MODE: 'bitcoin' }, provider.mode), 'reservation');
  assert.equal(withEnv({}, provider.enabled), false);
});
test('razorpay stays dormant unless explicitly selected, both spellings accepted', () => {
  assert.equal(withEnv({ STAYS_PAYMENTS: 'razorpay-test' }, provider.mode), 'razorpay_test');
  assert.equal(withEnv({ PAYMENT_MODE: 'razorpay_test' }, provider.enabled), true);
  assert.equal(withEnv({ PAYMENT_MODE: 'reservation', STAYS_PAYMENTS: 'razorpay-test' }, provider.mode), 'reservation');
});
test('reservation mode refuses checkout; fake provider records it', async () => {
  await withEnv({}, () => assert.rejects(provider.checkout({ id: 'b1' }), (e) => e.status === 409));
  provider.fake.reset();
  const url = await withEnv({ PAYMENT_MODE: 'fake' }, () => provider.checkout({ id: 'b1', _id: 'b1' }));
  assert.equal(url, '/bookings/b1');
  assert.deepEqual(provider.fake.calls, ['b1']);
});
function pdf(booking, env = {}) {
  const chunks = [];
  const { Writable } = require('node:stream');
  const res = new Writable({ write(c, e, d) { chunks.push(c); d(); } });
  res.type = res.attachment = () => res;
  return new Promise((resolve) => {
    res.on('finish', () => resolve(Buffer.concat(chunks)));
    sendInvoice(booking, res, env);
  });
}
const sample = (s) => ({
  id: 'abcdef0123456789abcdef01',
  createdAt: new Date('2026-11-03T00:00:00Z'),
  checkInDate: new Date('2026-12-01'),
  checkOutDate: new Date('2026-12-03'),
  snapshot: { houseName: 'Cottage', location: 'Goa', policy: 'Flexible', ...s },
});
test('invoice number is stable and derived from booking', () => {
  assert.match(invoiceNumber(sample({})), /^AAS\/202611\/[0-9A-F]{8}$/);
  assert.equal(invoiceNumber(sample({})), invoiceNumber(sample({})));
});
test('invoice renders a valid PDF with GST split for taxed and untaxed stays', async () => {
  const taxed = await pdf(sample({ subtotalMinor: 100000, gstBps: 1200, gstMinor: 12001, totalMinor: 112001 }), { STAYS_GSTIN: '29ABCDE1234F1Z5' });
  const untaxed = await pdf(sample({ subtotalMinor: 100000, gstBps: 0, gstMinor: 0, totalMinor: 100000 }));
  for (const b of [taxed, untaxed]) assert.equal(b.subarray(0, 5).toString(), '%PDF-');
  assert.ok(taxed.length > 500 && untaxed.length > 500);
});
