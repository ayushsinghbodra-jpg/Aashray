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

test('a reservation and gallery edit both commit, but two edits from one revision cannot overwrite each other', async () => {
  const hosts = require('../../Controllers/hostController');
  const photos = ['before', 'after'].map((name) => ({
    _id: new mongoose.Types.ObjectId(),
    url: 'https://example.test/' + name,
    public_id: name,
    caption: name,
  }));
  home = await Home.create({
    hostId: users[0]._id,
    houseName: 'Garden',
    location: 'Goa',
    capacity: 2,
    timezone: 'Asia/Kolkata',
    status: 'published',
    currency: 'INR',
    nightlyMinor: 10000,
    photos,
    photo: photos[0],
  });
  const form = {
    houseName: 'Garden',
    location: 'Goa',
    capacity: '2',
    timezone: 'Asia/Kolkata',
    price: '100',
    status: 'published',
    revision: '0',
  };
  const save = (body) =>
    hosts.save(
      { user: users[0], home, body: { ...form, ...body } },
      { redirect() {} }
    );
  await Promise.all([
    save({
      ['position_' + photos[0]._id]: '2',
      ['position_' + photos[1]._id]: '1',
    }),
    confirm(users[1], input(users[1], '2091-02-01', '2091-02-03'), secret),
  ]);
  home = await Home.findById(home._id);
  assert.equal(home.photo.public_id, 'after');
  form.revision = String(home.revision);
  const edits = await Promise.allSettled([
    save({ ['caption_' + photos[0]._id]: 'Guest room' }),
    save({ ['caption_' + photos[0]._id]: 'Patio' }),
  ]);
  assert.equal(edits.filter((e) => e.status === 'fulfilled').length, 1);
  assert.equal(edits.find((e) => e.status === 'rejected').reason.status, 409);
  home = await Home.findById(home._id);
  form.revision = String(home.revision);
  await assert.rejects(
    () =>
      save({
        ['remove_' + photos[0]._id]: 'on',
        ['remove_' + photos[1]._id]: 'on',
      }),
    (e) => e.status === 422
  );
  await save({ ['remove_' + photos[1]._id]: 'on' });
  assert.equal((await Home.findById(home._id)).photo.public_id, 'before');
  assert.equal(
    await Job.countDocuments({ kind: 'media', 'payload.public_id': 'after' }),
    1
  );
  assert.equal(await Night.countDocuments({ homeId: home._id }), 2);
});

test('itemized quotes survive concurrent retries and reject a changed party or stale fee', async () => {
  const listing = await Home.create({
    hostId:users[0]._id, houseName:'Hillside',location:'Coorg',status:'published',
    currency:'INR', timezone:'Asia/Kolkata', capacity:4, nightlyMinor:20000, cleaningMinor:500, maxPets:1
  });
  const data={homeId:listing.id,checkInDate:'2091-01-01',checkOutDate:'2091-01-03',adults:'1',children:'1',pets:'1',requestKey:randomUUID()};
  data.signature=signature(listing,users[1],data,quote(listing,data),secret);
  const [a,b]=await Promise.all([confirm(users[1],data,secret),confirm(users[1],data,secret)]);
  assert.equal(a.id,b.id);
  await Home.updateOne({_id:listing._id},{$set:{cleaningMinor:1000}});
  assert.equal((await confirm(users[1],data,secret)).snapshot.totalMinor,40500);
  await assert.rejects(()=>confirm(users[1],{...data,adults:2,children:0},secret),e=>e.status===409);
  const later={...data,requestKey:randomUUID(),checkInDate:'2091-02-01',checkOutDate:'2091-02-03'};
  later.signature=signature(listing,users[1],later,quote(listing,later),secret);
  await assert.rejects(()=>confirm(users[1],later,secret),e=>e.status===409);
  assert.equal(await Night.countDocuments({homeId:listing._id}),2);
});
