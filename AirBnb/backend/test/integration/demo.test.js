const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const mongoose = require('mongoose');
const { seed, catalogue } = require('../../scripts/seed-demo');
const Home = require('../../models/home');
const User = require('../../models/user');
const { confirm } = require('../../lib/reservations');

test('demo seed preserves host ownership and edits, and preview cannot create a booking', async () => {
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
    await assert.rejects(confirm(guest, { requestKey: randomUUID(), homeId: home.id }, 'test'), /Demo homes offer price previews only/);
    assert.equal(await mongoose.connection.db.collection('bookings').countDocuments(), 0);
  } finally {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});
