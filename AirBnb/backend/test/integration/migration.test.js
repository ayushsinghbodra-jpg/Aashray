const { test } = require('node:test');
const assert = require('node:assert/strict'),
  mongoose = require('mongoose');
const { randomUUID } = require('node:crypto');
const { migrate } = require('../../scripts/migrate');
const { inspect } = require('../../scripts/check-inventory');
const User = require('../../models/user');
test('reviewed legacy migration detects overlaps before writing and is repeatable', async () => {
  assert.ok(process.env.TEST_MONGODB_URI);
  await mongoose.connect(process.env.TEST_MONGODB_URI, {
    dbName: 'stays_migration_' + randomUUID().replaceAll('-', ''),
    autoIndex: false,
    autoCreate: false,
  });
  const db = mongoose.connection.db,
    oid = () => new mongoose.Types.ObjectId();
  try {
    const host = await User.create({
      email: 'host@example.test',
      firstName: 'Host',
      userType: 'host',
      password: 'unused',
    });
    const home = oid(),
      unowned = oid(),
      a = oid(),
      b = oid();
    await db.collection('homes').insertMany([
      {
        _id: home,
        price: 500,
        photo: {
          url: 'https://example.test/old.jpg',
          public_id: 'legacy/home',
        },
      },
      { _id: unowned, price: 200 },
    ]);
    const old = {
      userId: host._id,
      homeId: home,
      numberOfGuests: 1,
      checkInDate: new Date('2090-01-01'),
      checkOutDate: new Date('2090-01-03'),
      status: 'confirmed',
    };
    await db.collection('bookings').insertMany([
      { ...old, _id: a },
      { ...old, _id: b },
    ]);
    const snapshot = {
      cancelBeforeDay: '2090-01-01',
      houseName: 'Historical name',
      location: 'Goa',
      currency: 'INR',
      nightlyMinor: 50000,
      totalMinor: 100000,
      policy: 'Cancel before the local check-in date.',
    };
    const manifest = {
      homes: {
        [home]: {
          hostId: host.id,
          currency: 'INR',
          timezone: 'Asia/Kolkata',
          capacity: 2,
          nightlyMinor: 55000,
        },
      },
      bookings: { [a]: snapshot, [b]: snapshot },
    };
    assert.ok((await migrate(db, manifest, true)).issues.length);
    assert.equal(
      await db
        .collection('homes')
        .countDocuments({ status: { $exists: true } }),
      0
    );
    await db
      .collection('bookings')
      .updateOne({ _id: b }, { $set: { status: 'cancelled' } });
    assert.equal((await migrate(db, manifest, false)).issues.length, 0);
    assert.equal((await migrate(db, manifest, true)).applied, true);
    assert.equal(
      (await db.collection('homes').findOne({ _id: unowned })).status,
      'archived'
    );
    assert.equal((await migrate(db, manifest, true)).applied, true);
    const converted = await db.collection('homes').findOne({ _id: home });
    assert.equal(converted.photos[0].public_id, 'legacy/home');
    assert.equal(String(converted.photos[0]._id), String(home));
    // Simulate a partially completed gallery backfill after a v1 installation.
    await db
      .collection('schema_versions')
      .deleteOne({ _id: 'listing-gallery-v2' });
    await db
      .collection('homes')
      .updateOne({ _id: unowned }, { $unset: { photos: 1 } });
    assert.equal((await migrate(db, {}, false)).galleryHomes, 1);
    assert.equal((await migrate(db, {}, true)).galleryHomes, 1);
    assert.deepEqual(
      (await db.collection('homes').findOne({ _id: home })).photos,
      converted.photos
    );
    assert.deepEqual(await inspect(), {
      bookings: 2,
      occupied: 2,
      total: 2,
      errors: 0,
    });
  } finally {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});
