const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const mongoose = require('mongoose');
const { seed, catalogue } = require('../../scripts/seed-demo');
const Home = require('../../models/home');
const User = require('../../models/user');
const { confirm, signature, cancel } = require('../../lib/reservations');

test('demo seed preserves host ownership and edits, and demo checkout confirms without a charge', async () => {
  await mongoose.connect(process.env.TEST_MONGODB_URI, { dbName: 'demo_test_' + randomUUID().replaceAll('-', '') });
  try {
    await seed();
    const home = await Home.findOne({ location: 'Goa', isDemo: true });
    const host = await User.findById(home.hostId);
    assert.equal(host.userType, 'host');
    await Home.updateOne({ _id: home._id }, { houseName: 'Edited demo name' });
    await seed();
    assert.equal(await Home.countDocuments({ isDemo: true }), catalogue.length);
    assert.equal(await User.countDocuments(), catalogue.length);
    assert.equal((await Home.findById(home._id)).houseName, 'Edited demo name');
    const guest = await User.create({firstName:'Guest', email:'guest@example.invalid', password:'unused'});
    process.env.STAYS_PAYMENTS = 'razorpay-test';
    const listing = await Home.findById(home._id);
    const input = {homeId: home.id, requestKey: randomUUID(), checkInDate:'2090-01-01', checkOutDate:'2090-01-03', numberOfGuests:'1'};
    const quote = await require('../../lib/credits').tripQuote(listing, input, guest);
    input.signature = signature(listing, guest, input, quote, 'test');
    const booking = await confirm(guest, input, 'test');
    assert.equal(booking.status, 'confirmed');
    assert.equal(booking.snapshot.isDemo, true);
    assert.equal(booking.holdUntil, undefined);
    assert.equal((await confirm(guest, input, 'test')).id, booking.id);
    await cancel(guest, booking.id);
    assert.equal(await mongoose.connection.db.collection('nights').countDocuments(), 0);
  } finally {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});
