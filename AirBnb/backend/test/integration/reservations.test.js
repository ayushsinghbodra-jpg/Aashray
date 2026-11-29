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
    hostId: users[0]._id,
    houseName: 'Hillside',
    location: 'Coorg',
    status: 'published',
    currency: 'INR',
    timezone: 'Asia/Kolkata',
    capacity: 4,
    nightlyMinor: 20000,
    cleaningMinor: 500,
    maxPets: 1,
  });
  const data = {
    homeId: listing.id,
    checkInDate: '2091-01-01',
    checkOutDate: '2091-01-03',
    adults: '1',
    children: '1',
    pets: '1',
    requestKey: randomUUID(),
  };
  data.signature = signature(
    listing,
    users[1],
    data,
    quote(listing, data),
    secret
  );
  const [a, b] = await Promise.all([
    confirm(users[1], data, secret),
    confirm(users[1], data, secret),
  ]);
  assert.equal(a.id, b.id);
  await Home.updateOne({ _id: listing._id }, { $set: { cleaningMinor: 1000 } });
  assert.equal(
    (await confirm(users[1], data, secret)).snapshot.totalMinor,
    40500
  );
  await assert.rejects(
    () => confirm(users[1], { ...data, adults: 2, children: 0 }, secret),
    (e) => e.status === 409
  );
  const later = {
    ...data,
    requestKey: randomUUID(),
    checkInDate: '2091-02-01',
    checkOutDate: '2091-02-03',
  };
  later.signature = signature(
    listing,
    users[1],
    later,
    quote(listing, later),
    secret
  );
  await assert.rejects(
    () => confirm(users[1], later, secret),
    (e) => e.status === 409
  );
  assert.equal(await Night.countDocuments({ homeId: listing._id }), 2);
});

test('test checkout holds exclude rivals, capture races expiry, duplicate deliveries and refunds converge', async () => {
  const payments = require('../../lib/payments');
  const { Capture } = require('../../models/operations');
  const original = { ...process.env };
  const realFetch = global.fetch;
  try {
    process.env.STAYS_PAYMENTS = 'razorpay-test';
    process.env.RAZORPAY_KEY_ID = 'rzp_test_fixture';
    process.env.RAZORPAY_KEY_SECRET = 'fixture';
    const listing = await Home.create({
      hostId: users[0]._id,
      houseName: 'Held home',
      location: 'Goa',
      status: 'published',
      currency: 'INR',
      timezone: 'Asia/Kolkata',
      capacity: 2,
      nightlyMinor: 50000,
    });
    function request(user, start, end) {
      const data = {
        homeId: listing.id,
        numberOfGuests: '1',
        checkInDate: start,
        checkOutDate: end,
        requestKey: randomUUID(),
      };
      data.signature = signature(
        listing,
        user,
        data,
        quote(listing, data),
        secret
      );
      return data;
    }
    const data = request(users[1], '2092-01-01', '2092-01-03');
    const [a, b] = await Promise.all([
      confirm(users[1], data, secret),
      confirm(users[1], data, secret),
    ]);
    assert.equal(a.id, b.id);
    assert.equal(a.status, 'pending');
    await assert.rejects(
      () =>
        confirm(
          users[2],
          request(users[2], data.checkInDate, data.checkOutDate),
          secret
        ),
      (e) => e.status === 409
    );
    const link = { reference_id: a.id, amount: 100000 };
    const pay = {
      id: 'pay_fixtureA',
      status: 'captured',
      currency: 'INR',
      amount: link.amount,
    };
    await Promise.all([
      payments.capturePayment(link, pay),
      payments.capturePayment(link, pay),
    ]);
    assert.equal((await Booking.findById(a.id)).status, 'confirmed');
    assert.equal(await Capture.countDocuments({ bookingId: a._id }), 1);
    assert.equal(
      await payments.expireOne(a.id, new Date(a.holdUntil.getTime() + 1)),
      false
    );
    await Promise.all([cancel(users[1], a.id), cancel(users[1], a.id)]);
    assert.equal(
      await Job.countDocuments({ kind: 'refund', 'payload.paymentId': pay.id }),
      1
    );
    const keys = [];
    global.fetch = async (_, options) => {
      keys.push(options.headers['X-Refund-Idempotency']);
      if (keys.length === 1) throw Error('response lost');
      return {
        ok: true,
        json: async () => ({
          id: 'rfnd_fixtureA',
          status: 'processed',
          amount: pay.amount,
          payment_id: pay.id,
        }),
      };
    };
    await assert.rejects(() => payments.processRefund(pay.id));
    await payments.processRefund(pay.id);
    await payments.processRefund(pay.id);
    assert.equal(keys.length, 2);
    assert.equal(keys[0], keys[1]);
    assert.equal((await Booking.findById(a.id)).status, 'refunded');
    const next = await confirm(
      users[2],
      request(users[2], data.checkInDate, data.checkOutDate),
      secret
    );
    const late = new Date(next.holdUntil.getTime() + 1);
    await Promise.all([
      payments.expireOne(next.id, late),
      payments.capturePayment(
        { ...link, reference_id: next.id },
        { ...pay, id: 'pay_fixtureB' },
        late
      ),
    ]);
    assert.equal((await Booking.findById(next.id)).status, 'expired');
    assert.equal(await Night.countDocuments({ homeId: listing._id }), 0);
    assert.equal(
      (await Capture.findById('pay_fixtureB')).state,
      'refund-pending'
    );
    assert.equal(
      (await require('../../scripts/check-inventory').inspect()).errors,
      0
    );
  } finally {
    global.fetch = realFetch;
    for (const key of [
      'STAYS_PAYMENTS',
      'RAZORPAY_KEY_ID',
      'RAZORPAY_KEY_SECRET',
    ]) {
      if (original[key] === undefined) delete process.env[key];
      else process.env[key] = original[key];
    }
  }
});
test('amendment conflict retains the original stay, successful retry transfers only its nights', async () => {
  const listing = await Home.create({
    hostId: users[0]._id,
    houseName: 'Modify',
    location: 'Goa',
    status: 'published',
    currency: 'INR',
    timezone: 'Asia/Kolkata',
    capacity: 2,
    nightlyMinor: 35000,
  });
  function make(start, end, replaces) {
    const data = {
      homeId: listing.id,
      checkInDate: start,
      checkOutDate: end,
      numberOfGuests: 1,
      requestKey: randomUUID(),
      replaces,
    };
    data.signature = signature(
      listing,
      users[1],
      data,
      quote(listing, data),
      secret
    );
    return data;
  }
  const first = await confirm(
    users[1],
    make('2092-03-01', '2092-03-04'),
    secret
  );
  await Night.create({ homeId: listing._id, day: '2092-03-04' });
  await assert.rejects(
    () => confirm(users[1], make('2092-03-02', '2092-03-05', first.id), secret),
    (e) => e.status === 409
  );
  assert.equal((await Booking.findById(first.id)).status, 'confirmed');
  assert.equal(await Night.countDocuments({ bookingId: first._id }), 3);
  const shorter = make('2092-03-02', '2092-03-04', first.id);
  const updated = await confirm(users[1], shorter, secret);
  assert.equal((await confirm(users[1], shorter, secret)).id, updated.id);
  assert.equal((await Booking.findById(first.id)).snapshot.totalMinor, 105000);
  assert.equal(updated.snapshot.totalMinor, 70000);
  assert.equal(await Night.countDocuments({ bookingId: updated._id }), 2);
});

test('paid amendments protect the original booking through failed checkout and transfer overlap on capture', async () => {
  const payments = require('../../lib/payments');
  process.env.STAYS_PAYMENTS = 'razorpay-test';
  try {
    const listing = await Home.create({
      hostId: users[0]._id,
      houseName: 'Change paid dates',
      location: 'Goa',
      status: 'published',
      currency: 'INR',
      timezone: 'UTC',
      capacity: 2,
      nightlyMinor: 15000,
    });
    async function reserve(start, end, replaces) {
      const data = {
        homeId: listing.id,
        checkInDate: start,
        checkOutDate: end,
        numberOfGuests: 1,
        replaces,
        requestKey: randomUUID(),
      };
      data.signature = signature(
        listing,
        users[1],
        data,
        quote(listing, data),
        secret
      );
      return confirm(users[1], data, secret);
    }
    const charge = (b, id) =>
      payments.capturePayment(
        { reference_id: b.id, amount: b.snapshot.totalMinor },
        {
          id,
          status: 'captured',
          currency: 'INR',
          amount: b.snapshot.totalMinor,
        }
      );
    const old = await reserve('2091-02-01', '2091-02-04');
    await charge(old, 'pay_original');
    const attempt = await reserve('2091-02-03', '2091-02-06', old.id);
    assert.equal(
      (await require('../../scripts/check-inventory').inspect()).errors,
      0
    );
    await payments.expireOne(
      attempt.id,
      new Date(attempt.holdUntil.getTime() + 1)
    );
    assert.equal(await Night.countDocuments({ bookingId: old._id }), 3);
    const replacement = await reserve('2091-02-03', '2091-02-06', old.id);
    await charge(replacement, 'pay_changed');
    assert.equal(await Night.countDocuments({ bookingId: replacement._id }), 3);
    assert.equal(await Night.countDocuments({ bookingId: old._id }), 0);
    assert.equal((await Booking.findById(old.id)).status, 'replaced');
    assert.equal(
      await Job.countDocuments({
        kind: 'refund',
        'payload.paymentId': 'pay_original',
      }),
      1
    );
    const lifecycle = require('../../lib/stay-lifecycle');
    await assert.rejects(
      () =>
        lifecycle.hostTransition(
          users[2]._id,
          replacement.id,
          'checked-in',
          new Date('2091-02-03')
        ),
      (e) => e.status === 404
    );
    await lifecycle.hostTransition(
      users[0]._id,
      replacement.id,
      'checked-in',
      new Date('2091-02-03')
    );
    const complete = await lifecycle.hostTransition(
      users[0]._id,
      replacement.id,
      'completed',
      new Date('2091-02-06')
    );
    assert.equal(complete.payout.amount, 45000);
    const notice = (state, time) =>
      payments.dispute({
        event: 'payment.dispute.' + state,
        created_at: time,
        payload: {
          dispute: {
            entity: { id: 'disp_fixture', payment_id: 'pay_changed' },
          },
        },
      });
    await notice('created', 1);
    assert.equal(
      (await Booking.findById(replacement.id)).payout.status,
      'held'
    );
    assert.equal(
      (await require('../../scripts/check-inventory').inspect()).errors,
      0
    );
    await notice('won', 2);
    await notice('created', 1);

    assert.equal(
      (
        await lifecycle.hostTransition(
          users[0]._id,
          replacement.id,
          'completed'
        )
      ).payout.status,
      'simulated'
    );
  } finally {
    delete process.env.STAYS_PAYMENTS;
  }
});

test('recover lost payment-link creation and reconcile a charge with no webhook', async () => {
  const p = require('../../lib/payments');
  const original = global.fetch;
  const keys = ['STAYS_PAYMENTS', 'RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET'];
  const old = keys.map((k) => process.env[k]);
  try {
    process.env.STAYS_PAYMENTS = 'razorpay-test';
    process.env.RAZORPAY_KEY_ID = 'rzp_test_fixture';
    process.env.RAZORPAY_KEY_SECRET = 'fixture';
    const args = input(users[1], '2094-06-01', '2094-06-03');
    const b = await confirm(users[1], args, secret);
    assert.ok(
      b.holdUntil - Date.now() <= 600000 && b.holdUntil - Date.now() > 590000
    );
    let link,
      paid = false,
      posts = 0;
    const pay = {
      id: 'pay_missingWebhook',
      status: 'captured',
      currency: 'INR',
      amount: b.snapshot.totalMinor,
    };
    global.fetch = async (url, options) => {
      const ok = (data) => ({ ok: true, json: async () => data });
      if (url.includes('?reference_id='))
        return ok({
          payment_links: link
            ? [{ ...link, status: paid ? 'paid' : 'created' }]
            : [],
        });
      if (url.endsWith('/payment_links') && options.method === 'POST') {
        posts++;
        link = {
          ...JSON.parse(options.body),
          id: 'plink_one',
          status: 'created',
          short_url: 'https://rzp.io/i/test',
        };
        throw Error('creation response lost');
      }
      if (url.endsWith('/plink_one'))
        return ok({ ...link, payments: [{ payment_id: pay.id }] });
      if (url.endsWith('/' + pay.id)) return ok(pay);
      throw Error('Unexpected API call');
    };
    await assert.rejects(() => p.checkout(b));
    assert.equal(await p.checkout(b), link.short_url);
    assert.equal(posts, 1);
    paid = true;
    await p.reconcile(b.id);
    await p.reconcile(b.id);
    assert.equal((await Booking.findById(b.id)).status, 'confirmed');
    assert.equal(
      await require('../../models/operations').Capture.countDocuments({
        bookingId: b._id,
      }),
      1
    );
  } finally {
    global.fetch = original;
    keys.forEach((key, i) => {
      if (old[i] === undefined) delete process.env[key];
      else process.env[key] = old[i];
    });
  }
});
test('request acceptance and expiry serialize, foreign hosts cannot decide, and reviews remain blind', async () => {
  const { decideRequest } = require('../../lib/reservations'),
    reviews = require('../../lib/reviews');
  home.bookingMode = 'request';
  await home.save();
  const args = input(users[1], '2097-01-01', '2097-01-03');
  const b = await confirm(users[1], args, secret);
  assert.equal(b.status, 'requested');
  await assert.rejects(
    () => decideRequest(b.id, users[2]._id, 'accept'),
    (e) => e.status === 404
  );
  await assert.rejects(
    () => reviews.submit(b.id, users[1], { text: 'Early' }),
    (e) => e.status === 404
  );
  const [accepted] = await Promise.all([
    decideRequest(b.id, users[0]._id, 'accept'),
    decideRequest(b.id, null, 'expire', new Date()),
  ]);
  assert.equal(accepted.status, 'confirmed');
  const other = await confirm(
    users[1],
    input(users[1], '2097-02-01', '2097-02-02'),
    secret
  );
  await Promise.all([
    decideRequest(other.id, null, 'expire', other.requestExpires),
    decideRequest(other.id, users[0]._id, 'accept', other.requestExpires),
  ]);
  assert.equal((await Booking.findById(other.id)).status, 'expired');
  assert.equal(await Night.countDocuments({ bookingId: other._id }), 0);
  const { hostTransition } = require('../../lib/stay-lifecycle');
  await hostTransition(
    users[0]._id,
    b.id,
    'checked-in',
    new Date('2097-01-01')
  );
  const now = new Date('2097-01-03');
  await hostTransition(users[0]._id, b.id, 'completed', now);
  await reviews.submit(
    b.id,
    users[1],
    {
      text: 'Quiet house',
      cleanliness: 5,
      accuracy: 5,
      value: 4,
      communication: 4,
    },
    now
  );
  assert.ok(!(await Booking.findById(b.id)).reviewsVisible);
  await reviews.submit(b.id, users[0], { text: 'Great guest' }, now);
  await reviews.publish(b.id, now);
  assert.equal((await Home.findById(home.id)).reviewAverage, 4.5);
  assert.equal((await Home.findById(home.id)).reviewCount, 1);
});

test('claim retries and simultaneous credit-funded stays cannot spend the same gift twice', async () => {
  const {
    Gift,
    Wallet,
    claim,
    digest,
    tripQuote,
  } = require('../../lib/credits');
  const code = 'a'.repeat(40),
    guest = users[1];
  await Gift.create({ _id: digest(code), amount: 30000, recipient: guest._id });
  const claims = await Promise.allSettled([
    claim(guest._id, code),
    claim(guest._id, code),
  ]);
  assert.equal(claims.filter((r) => r.status === 'fulfilled').length, 1);
  const listing = await Home.create({
    hostId: users[0]._id,
    houseName: 'Gift home',
    location: 'Goa',
    currency: 'INR',
    capacity: 2,
    nightlyMinor: 20000,
    promoCode: 'STAY25',
    promoPercent: 25,
    timezone: 'UTC',
    status: 'published',
  });
  async function args(start, end) {
    const data = {
      homeId: listing.id,
      numberOfGuests: '1',
      checkInDate: start,
      checkOutDate: end,
      promoCode: 'STAY25',
      useCredit: '1',
      requestKey: randomUUID(),
    };
    const result = await tripQuote(listing, data, guest);
    data.signature = signature(listing, guest, data, result, secret);
    return data;
  }
  const values = await Promise.all([
    args('2098-01-01', '2098-01-03'),
    args('2098-02-01', '2098-02-03'),
  ]);
  const outcomes = await Promise.allSettled(
    values.map((data) => confirm(guest, data, secret))
  );
  const i = outcomes.findIndex((r) => r.status === 'fulfilled');
  assert.notEqual(i, -1);
  assert.equal(outcomes[1 - i].status, 'rejected');
  const booked = outcomes[i].value;
  assert.equal(booked.snapshot.totalMinor, 0);
  assert.equal(booked.snapshot.promoMinor, 10000);
  assert.equal((await confirm(guest, values[i], secret)).id, booked.id);
  await Promise.all([cancel(guest, booked.id), cancel(guest, booked.id)]);
  assert.equal((await Wallet.findById(guest._id)).balance, 30000);
});
test('failed delivery enters the dead-letter queue and an audited retry retains its idempotency key', async () => {
  const entry = await Job.create({
    kind: 'email',
    payload: { to: 'fixture@example.test', subject: 'Test', text: 'Fixture' },
    attempts: 15,
    due: new Date(0),
  });
  const original = global.fetch;
  try {
    global.fetch = async () => ({ ok: false });
    await require('../../lib/jobs').tick();
    assert.ok((await Job.findById(entry._id)).deadAt);
    await require('../../scripts/operator').operate(
      users[0]._id,
      'retry-job',
      entry.id,
      'Fixture provider recovered'
    );
    const recovered = await Job.findById(entry._id);
    assert.equal(recovered.attempts, 0);
    assert.equal(recovered.deadAt, undefined);
    await Job.updateOne({ _id: entry._id }, { $set: { due: new Date(0) } });
    global.fetch = async (url, request) => {
      assert.equal(request.headers['Idempotency-Key'], entry.id);
      return { ok: true };
    };
    await require('../../lib/jobs').tick();
    assert.equal(await Job.findById(entry._id), null);
  } finally {
    global.fetch = original;
  }
});
test('standout-host recognition uses only completed stays and visible reviews within the year', async () => {
  const { hostRecognition } = require('../../lib/host-recognition');
  const hostId = new mongoose.Types.ObjectId(),
    now = new Date('2090-08-01');
  const row = {
    hostId,
    status: 'completed',
    checkOutDate: new Date('2090-07-01'),
    reviewsVisible: true,
    guestReview: { cleanliness: 5, value: 5, accuracy: 5, communication: 5 },
  };
  await Booking.collection.insertMany(
    Array.from({ length: 9 }, () => ({ ...row }))
  );
  await Booking.collection.insertOne({
    ...row,
    checkOutDate: new Date('2088-01-01'),
  });
  assert.equal(await hostRecognition(hostId, now), null);
  await Booking.collection.insertOne({ ...row, reviewsVisible: false });
  assert.equal((await hostRecognition(hostId, now)).reviews, 9);
  await Booking.collection.updateMany(
    { hostId },
    { $set: { 'guestReview.value': 1 } }
  );
  assert.equal(await hostRecognition(hostId, now), null);
});
