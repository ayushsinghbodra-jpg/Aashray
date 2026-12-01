// Two real users against the real app and a real replica set: user B must not reach user A's
// bookings, receipts, conversations, disputes, listings or push subscriptions through any route.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const session = require('express-session');
const { randomUUID } = require('node:crypto');

const { Client, csrfOf, day } = require('./helpers');

test('user B cannot reach user A resources', { skip: !process.env.TEST_MONGODB_URI }, async (t) => {
  Object.assign(process.env, { SESSION_SECRET: 'x'.repeat(40), PUBLIC_ORIGIN: 'http://127.0.0.1', CLOUDINARY_CLOUD_NAME: 'x', CLOUDINARY_API_KEY: 'x', CLOUDINARY_API_SECRET: 'x', MAIL_FROM: 'a@example.com', RESEND_API_KEY: 'x' });
  await mongoose.connect(process.env.TEST_MONGODB_URI, { dbName: 'stays_access_' + randomUUID().replaceAll('-', ''), autoIndex: false });
  require('../../app'); // loads every model so its indexes (notably the unique home/night one) are created
  for (const m of ['user','home','booking','community','operations','trust','push']) require('../../models/' + m);
  for (const m of Object.values(mongoose.models)) await m.createIndexes();
  const User = require('../../models/user'), Home = require('../../models/home');
  const { createApp } = require('../../app');
  const server = http.createServer(createApp(new session.MemoryStore()));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  t.after(async () => { server.close(); await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });

  const password = 'correct horse battery staple';
  const hash = await bcrypt.hash(password, 4);
  const mk = (name, userType) => User.create({ firstName: name, email: name.toLowerCase() + '@example.test', password: hash, userType, verifiedAt: new Date(), termsAcceptedAt: new Date() });
  const [host, alice, bob] = [await mk('Host', 'host'), await mk('Alice', 'guest'), await mk('Bob', 'guest')];
  const home = await Home.create({ hostId: host._id, houseName: 'Alice trip home', location: 'Goa', capacity: 4, nightlyMinor: 300000, currency: 'INR', timezone: 'Asia/Kolkata', status: 'published', photos: [{ url: 'https://res.cloudinary.com/demo/image/upload/a.jpg' }], photo: { url: 'https://res.cloudinary.com/demo/image/upload/a.jpg' } });
  const hostOnly = await Home.create({ hostId: host._id, houseName: 'Host draft', location: 'Goa', capacity: 2, nightlyMinor: 100000, currency: 'INR', timezone: 'Asia/Kolkata', status: 'draft' });

  const A = new Client(base), B = new Client(base), H = new Client(base), anon = new Client(base);
  await A.login('alice@example.test', password);
  await B.login('bob@example.test', password);
  await H.login('host@example.test', password);

  // Alice books through the real flow, messages the host and opens a dispute.
  const q = '?checkInDate=' + day(40) + '&checkOutDate=' + day(42) + '&numberOfGuests=2';
  const quote = await A.req('/book/' + home.id + q);
  assert.equal(quote.status, 200);
  const form = { _csrf: csrfOf(quote.text) };
  for (const m of quote.text.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)"/g)) form[m[1]] = m[2].replace(/&#34;/g, '"').replace(/&amp;/g, '&');
  const booked = await A.req('/book', { method: 'POST', form });
  assert.equal(booked.status, 303, 'alice booking: ' + booked.status);
  const bookingPath = booked.location, bid = bookingPath.split('/').pop();
  assert.match((await A.req(bookingPath)).text, /confirmed/i, 'alice sees her own booking');

  const inquiry = await A.post('/homes/' + home.id + '/inquire', { message: 'Is parking available for two cars?' }, '/homes/' + home.id);
  assert.ok([200, 303].includes(inquiry.status), 'inquiry: ' + inquiry.status);
  const { Thread } = require('../../models/community');
  const thread = await Thread.findOne({ guestId: alice._id });
  assert.ok(thread, 'thread exists');
  const disp = await A.post('/bookings/' + bid + '/dispute', { reason: 'The key was missing at arrival.' }, bookingPath);
  assert.equal(disp.status, 303, 'dispute: ' + disp.status);
  const did = disp.location.split('/').pop();
  const PushSub = require('../../models/push');
  await PushSub.create({ userId: alice._id, endpoint: 'https://push.example.test/alice', keys: { p256dh: 'p'.repeat(60), auth: 'a'.repeat(20) } });

  // Bob (authenticated) and an anonymous client must be refused everywhere.
  const secret = /Alice trip home|missing at arrival|parking available/;
  const denied = [
    ['GET', bookingPath], ['GET', bookingPath + '/receipt.pdf'], ['GET', bookingPath + '/invoice.pdf'], ['GET', bookingPath + '/trip.ics'],
    ['GET', '/inbox/' + thread.id], ['GET', '/inbox/' + thread.id + '/events'], ['GET', '/disputes/' + did],
    ['GET', '/host/edit-home/' + home.id], ['GET', '/host/pricing/' + home.id],
  ];
  for (const [method, path] of denied) {
    for (const [who, c] of [['bob', B], ['anonymous', anon]]) {
      const r = await c.req(path, { method });
      assert.ok(r.status !== 200 || !secret.test(r.text), who + ' got A\'s data from ' + path);
      assert.ok(r.status !== 200, who + ' received 200 for ' + path + ' (expected redirect or 4xx)');
    }
  }
  // State-changing attempts by Bob must not change Alice's data.
  const attempts = [
    ['/bookings/' + bid + '/cancel', {}, bookingPath], ['/bookings/' + bid + '/pay', {}, '/homes'],
    ['/inbox/' + thread.id, { message: 'I am not in this thread' }, '/inbox'], ['/disputes/' + did + '/evidence', { text: 'forged evidence' }, '/inbox'],
    ['/host/edit-home/' + home.id, { houseName: 'Hijacked', price: '1', capacity: '1', location: 'X', timezone: 'Asia/Kolkata', status: 'draft' }, '/account'],
    ['/host/calendar/' + home.id + '/url', { icalUrl: 'https://example.com/x.ics' }, '/account'],
    ['/push/unsubscribe', { endpoint: 'https://push.example.test/alice' }, '/settings'],
  ];
  for (const [path, body, csrfFrom] of attempts) {
    const r = await B.post(path, body, csrfFrom);
    // /push/unsubscribe is an idempotent no-op for foreign endpoints (204); the database check below proves nothing was deleted.
    if (path !== '/push/unsubscribe') assert.ok(r.status !== 204, 'bob got a success status from ' + path);
  }
  const Booking = require('../../models/booking'), { Dispute } = require('../../models/trust'), { Message } = require('../../models/community');
  assert.equal((await Booking.findById(bid)).status, 'confirmed', 'bob must not cancel alice booking');
  assert.equal((await Dispute.findById(did)).evidence.length, 0, 'bob must not add evidence');
  assert.equal(await Message.countDocuments({ threadId: thread._id }), 1, 'only alice\'s inquiry exists in the thread');
  assert.equal((await Message.find({ threadId: thread._id })).some((m) => /not in this thread/.test(m.text)), false);
  assert.equal((await Home.findById(home._id)).houseName, 'Alice trip home', 'bob must not edit alice host listing');
  assert.equal((await Home.findById(home._id)).icalUrl, undefined, 'bob must not set the calendar url');
  assert.ok(await PushSub.exists({ endpoint: 'https://push.example.test/alice' }), 'bob must not delete alice push subscription');
  assert.ok((await H.req('/host/edit-home/' + hostOnly.id)).status === 200, 'the real host can still edit');

  // Alice is not locked out of her own resources, and the host sees only what belongs to them.
  for (const path of [bookingPath, bookingPath + '/receipt.pdf', '/inbox/' + thread.id, '/disputes/' + did]) assert.equal((await A.req(path)).status, 200, 'alice must reach ' + path);
  assert.equal((await H.req('/inbox/' + thread.id)).status, 200, 'the host is a thread member');
  assert.notEqual((await H.req(bookingPath)).status, 200, 'host sees bookings only through host routes');
});
