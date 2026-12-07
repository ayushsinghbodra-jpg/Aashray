require('dotenv').config();
const fs = require('node:fs');
const mongoose = require('mongoose');
const Home = require('../models/home'),
  Booking = require('../models/booking'),
  User = require('../models/user');
const { Night } = require('../models/operations');
const { nights, integer, field } = require('../lib/domain');
const oid = (v) => new mongoose.Types.ObjectId(v);
async function migrateReservations(db, manifest, apply) {
  const versions = db.collection('schema_versions');
  if (await versions.findOne({ _id: 'booking-v1' }))
    return { applied: true, issues: [] };
  const issues = [],
    homes = [],
    bookings = [],
    occupied = new Set();
  const homeData = new Map();
  for await (const row of db.collection('homes').find()) {
    const id = String(row._id);
    if (row.currency && row.status) {
      homeData.set(id, row);
      continue;
    }
    try {
      const review = manifest.homes?.[id];
      if (!review) {
        homes.push([row._id, { status: 'archived', revision: 0 }]);
        continue;
      }
      if (!(await User.exists({ _id: oid(review.hostId), userType: 'host' })))
        throw Error('host missing');
      if (review.currency !== 'INR') throw Error('confirm INR explicitly');
      new Intl.DateTimeFormat('en', { timeZone: field(review.timezone, 80) });
      const update = {
        hostId: oid(review.hostId),
        currency: 'INR',
        timezone: review.timezone,
        capacity: integer(review.capacity, 1, 50),
        nightlyMinor: integer(review.nightlyMinor, 1, 999999999),
        status: 'draft',
        revision: 0,
      };
      homes.push([row._id, update]);
      homeData.set(id, { ...row, ...update });
    } catch {
      issues.push(
        'Review owner, currency, rate, capacity and timezone for listing ' + id
      );
    }
  }
  for await (const row of db.collection('bookings').find()) {
    const id = String(row._id);
    try {
      const start = row.checkInDate.toISOString().slice(0, 10),
        end = row.checkOutDate.toISOString().slice(0, 10);
      const days = nights(start, end);
      integer(row.numberOfGuests, 1, 50);
      if (!['confirmed', 'cancelled'].includes(row.status)) throw Error();
      const review = manifest.bookings?.[id];
      let update;
      if (!row.snapshot?.currency) {
        const home = homeData.get(String(row.homeId));
        if (
          !home?.hostId ||
          !review ||
          review.currency !== 'INR' ||
          !(await User.exists({ _id: row.userId }))
        )
          throw Error();
        const nightlyMinor = integer(review.nightlyMinor, 1, 999999999),
          totalMinor = integer(review.totalMinor, 1, 29999999970);
        const cutoff = field(review.cancelBeforeDay, 10);
        if (
          !/^\d{4}-\d{2}-\d{2}$/.test(cutoff) ||
          new Date(cutoff).toISOString().slice(0, 10) !== cutoff
        )
          throw Error('Review cancellation date');
        const snapshot = {
          cancelBeforeDay: cutoff,
          houseName: field(review.houseName, 120),
          location: field(review.location, 160),
          timezone: home.timezone,
          currency: 'INR',
          nightlyMinor,
          totalMinor,
          policy: field(review.policy, 500),
        };
        update = { hostId: home.hostId, snapshot };
      }
      if (row.status === 'confirmed') {
        for (const day of days) {
          const key = String(row.homeId) + '/' + day;
          if (occupied.has(key))
            issues.push('Overlapping confirmed booking ' + id + ' on ' + day);
          occupied.add(key);
        }
      }
      if (update) bookings.push([row, update, days]);
    } catch {
      issues.push(
        'Review booking dates, status, host and historical receipt for ' + id
      );
    }
  }
  const result = {
    legacyHomes: homes.length,
    quarantined: homes.filter(([, u]) => !u.hostId).length,
    legacyBookings: bookings.length,
    issues,
  };
  if (issues.length || !apply) return result;
  for (const Model of Object.values(mongoose.models))
    await Model.createIndexes();
  for (const [id, update] of homes)
    await Home.collection.updateOne({ _id: id }, { $set: update });
  for (const [row, update, days] of bookings) {
    await mongoose.connection.transaction(async (session) => {
      await Booking.collection.updateOne(
        { _id: row._id },
        { $set: update },
        { session }
      );
      if (row.status === 'confirmed')
        await Night.insertMany(
          days.map((day) => ({ homeId: row.homeId, day, bookingId: row._id })),
          { session, ordered: true }
        );
    });
  }
  await versions.updateOne(
    { _id: 'booking-v1' },
    { $set: { appliedAt: new Date() } },
    { upsert: true }
  );
  return { ...result, applied: true };
}
const galleryVersion = 'listing-gallery-v2';
async function galleries(db, manifest = {}, apply = false) {
  const result = await migrateReservations(db, manifest, apply);
  if (result.issues.length) return result;
  const versions = db.collection('schema_versions');
  if (await versions.findOne({ _id: galleryVersion })) return result;
  const homes = db.collection('homes');
  const missing = { photos: { $exists: false } };
  const galleryHomes = await homes.countDocuments(missing);
  if (!apply) return { ...result, applied: false, galleryHomes };
  // Atomic per listing; an interrupted run only visits remaining records.
  await homes.updateMany(missing, [
    {
      $set: {
        photos: {
          $cond: [
            { $eq: [{ $type: '$photo.url' }, 'string'] },
            [
              {
                _id: '$_id',
                url: '$photo.url',
                public_id: '$photo.public_id',
                caption: '',
              },
            ],
            [],
          ],
        },
      },
    },
  ]);
  await versions.updateOne(
    { _id: galleryVersion },
    { $set: { appliedAt: new Date() } },
    { upsert: true }
  );
  return { ...result, applied: true, galleryHomes };
}
const discoveryVersion = 'listing-discovery-v3';
async function discovery(db, manifest = {}, apply = false) {
  const result = await galleries(db, manifest, apply);
  const versions = db.collection('schema_versions');
  if (
    result.issues.length ||
    (await versions.findOne({ _id: discoveryVersion }))
  )
    return result;
  if (apply) {
    await Home.createIndexes();
    await versions.updateOne(
      { _id: discoveryVersion },
      { $set: { appliedAt: new Date() } },
      { upsert: true }
    );
  }
  return { ...result, discoveryIndexes: apply ? 'applied' : 'pending' };
}
async function payments(db, manifest = {}, apply = false) {
  const result = await discovery(db, manifest, apply);
  const versions = db.collection('schema_versions');
  if (
    result.issues.length ||
    (await versions.findOne({ _id: 'booking-payments-v4' }))
  )
    return result;
  if (apply) {
    await Booking.createIndexes();
    await require('../models/operations').Capture.createIndexes();
    await versions.updateOne(
      { _id: 'booking-payments-v4' },
      { $set: { appliedAt: new Date() } },
      { upsert: true }
    );
  }
  return { ...result, paymentIndexes: apply ? 'applied' : 'pending' };
}
async function migrate(db, manifest = {}, apply = false) {
  const result = await payments(db, manifest, apply),
    versions = db.collection('schema_versions');
  if (result.issues.length || (await versions.findOne({ _id: 'community-v5' })))
    return result;
  if (apply) {
    for (const model of [
      require('../Routes/wishlists').List,
      require('../Routes/extras').Offering,
      require('../lib/credits').Wallet,
      require('../lib/credits').Gift,
      ...Object.values(require('../models/community')),
    ])
      await model.createIndexes();
    await versions.updateOne(
      { _id: 'community-v5' },
      { $set: { appliedAt: new Date() } },
      { upsert: true }
    );
  }
  return { ...result, communityIndexes: apply ? 'applied' : 'pending' };
}
async function main() {
  const file = process.argv.find((a) => a.startsWith('--manifest='))?.slice(11);
  const manifest = file ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  await mongoose.connect(process.env.MONGODB_URI, {
    autoIndex: false,
    autoCreate: false,
  });
  const result = await migrate(
    mongoose.connection.db,
    manifest,
    process.argv.includes('--apply')
  );
  console.log(JSON.stringify(result, null, 2));
  if (result.issues.length) process.exitCode = 1;
}
if (require.main === module)
  main()
    .catch((e) => {
      console.error('Migration failed', e.name, e.code || '');
      process.exitCode = 1;
    })
    .finally(() => mongoose.disconnect());
module.exports = { migrate, galleryVersion };
