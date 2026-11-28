const { test, before, after } = require('node:test');
const assert = require('node:assert/strict'),
  mongoose = require('mongoose');
const { randomUUID } = require('node:crypto');
const Home = require('../../models/home'),
  Booking = require('../../models/booking'),
  User = require('../../models/user');
const { Night, Job } = require('../../models/operations');
const { confirm, cancel, signature } = require('../../lib/reservations');
const { quote } = require('../../lib/domain');
const { migrate } = require('../../scripts/migrate');
let home, users;
const secret = 'test-only';
before(async () => {
  const uri = process.env.TEST_MONGODB_URI;
  assert.ok(uri, 'Set TEST_MONGODB_URI to a disposable replica set');
  await mongoose.connect(uri, {
    dbName: 'stays_test_' + randomUUID().replaceAll('-', ''),
    autoIndex: false,
  });
  await migrate(mongoose.connection.db, {}, true);
  users = await User.create(
    ['host', 'guest', 'guest'].map((userType, i) => ({
      firstName: 'Test',
      userType,
      email: i + '@test.invalid',
      password: 'unused',
    }))
  );
  home = await Home.create({
    hostId: users[0]._id,
    houseName: 'Original',
    location: 'Goa',
    nightlyMinor: 80000,
    currency: 'INR',
    capacity: 2,
    timezone: 'Asia/Kolkata',
    status: 'published',
  });
});
after(async () => {
  if (mongoose.connection.readyState === 1) {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});
function input(user, start, end) {
  const data = {
    homeId: home.id,
    checkInDate: start,
    checkOutDate: end,
    numberOfGuests: '1',
    requestKey: randomUUID(),
  };
  return {
    ...data,
    signature: signature(home, user, data, quote(home, data), secret),
  };
}
test('concurrent stays, retries, cancellation, immutable history and notification records', async () => {
  const guests = users.slice(1),
    attempts = guests.map((u) => input(u, '2090-01-01', '2090-01-04'));
  const outcomes = await Promise.allSettled(
    guests.map((u, i) => confirm(u, attempts[i], secret))
  );
  const i = outcomes.findIndex((o) => o.status === 'fulfilled');
  assert.notEqual(i, -1);
  assert.equal(outcomes[1 - i].reason.status, 409);
  const booked = outcomes[i].value;
  assert.equal((await confirm(guests[i], attempts[i], secret)).id, booked.id);
  assert.equal(await Night.countDocuments(), 3);
  assert.equal(await Job.countDocuments(), 1);
  const adjacent = input(guests[1 - i], '2090-01-04', '2090-01-06');
  await confirm(guests[1 - i], adjacent, secret);
  await assert.rejects(
    () => cancel(guests[1 - i], booked.id),
    (e) => e.status === 404
  );
  await Home.updateOne(
    { _id: home._id },
    { $set: { houseName: 'Changed', nightlyMinor: 100000 } }
  );
  const receipt = await Booking.findById(booked.id);
  assert.equal(receipt.snapshot.houseName, 'Original');
  assert.equal(receipt.snapshot.totalMinor, 240000);
  await cancel(guests[i], booked.id);
  await cancel(guests[i], booked.id);
  assert.equal(await Night.countDocuments(), 2);
  assert.equal(await Job.countDocuments(), 3);
  await assert.rejects(
    () => confirm(guests[1 - i], attempts[1 - i], secret),
    (e) => e.status === 409
  );
});
