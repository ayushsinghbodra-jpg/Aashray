// Many real users race for the same nights of one listing. Exactly one reservation may win,
// everyone else must get a clean conflict, and the inventory must stay consistent.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const session = require('express-session');
const { randomUUID } = require('node:crypto');
const { Client, csrfOf, day } = require('./helpers');

test('30 users booking the same nights: exactly one wins, no double occupancy', { skip: !process.env.TEST_MONGODB_URI }, async (t) => {
  Object.assign(process.env, { SESSION_SECRET: 'x'.repeat(40), PUBLIC_ORIGIN: 'http://127.0.0.1', CLOUDINARY_CLOUD_NAME: 'x', CLOUDINARY_API_KEY: 'x', CLOUDINARY_API_SECRET: 'x', MAIL_FROM: 'a@example.com', RESEND_API_KEY: 'x' });
  await mongoose.connect(process.env.TEST_MONGODB_URI, { dbName: 'stays_race_' + randomUUID().replaceAll('-', ''), autoIndex: false });
  require('../../app'); // loads every model so its indexes (notably the unique home/night one) are created
  for (const m of ['user','home','booking','community','operations','trust','push']) require('../../models/' + m);
  for (const m of Object.values(mongoose.models)) await m.createIndexes();
  const User = require('../../models/user'), Home = require('../../models/home'), Booking = require('../../models/booking');
  const { Night } = require('../../models/operations');
  const server = http.createServer(require('../../app').createApp(new session.MemoryStore()));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  t.after(async () => { server.close(); await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });

  const password = 'correct horse battery staple', hash = await bcrypt.hash(password, 4);
  const host = await User.create({ firstName: 'Host', email: 'host@example.test', password: hash, userType: 'host', verifiedAt: new Date() });
  const home = await Home.create({ hostId: host._id, houseName: 'Contended', location: 'Goa', capacity: 4, nightlyMinor: 200000, currency: 'INR', timezone: 'Asia/Kolkata', status: 'published', photos: [{ url: 'https://res.cloudinary.com/demo/image/upload/a.jpg' }] });
  const N = 30;
  const clients = [];
  for (let i = 0; i < N; i++) {
    await User.create({ firstName: 'G' + i, email: 'g' + i + '@example.test', password: hash, verifiedAt: new Date() });
    const c = new Client(base);
    await require('../../models/operations').Rate.deleteMany({}); // all test users share one IP; the login limiter is tested elsewhere
    assert.equal((await c.post('/auth/login', { email: 'g' + i + '@example.test', password })).status, 303);
    clients.push(c);
  }
  // Everyone quotes first (separate requests), then all confirm at the same moment.
  const q = '?checkInDate=' + day(30) + '&checkOutDate=' + day(33) + '&numberOfGuests=2';
  const forms = await Promise.all(clients.map(async (c) => {
    const page = await c.req('/book/' + home.id + q);
    assert.equal(page.status, 200);
    const f = { _csrf: csrfOf(page.text) };
    for (const m of page.text.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)"/g)) f[m[1]] = m[2].replace(/&#34;/g, '"').replace(/&amp;/g, '&');
    return f;
  }));
  const results = await Promise.all(clients.map((c, i) => c.req('/book', { method: 'POST', form: forms[i] })));
  const wins = results.filter((r) => r.status === 303 && /\/bookings\//.test(r.location));
  const conflicts = results.filter((r) => r.status === 409);
  const other = results.filter((r) => !wins.includes(r) && !conflicts.includes(r));
  assert.equal(wins.length, 1, 'exactly one winner, got ' + wins.length + ' (conflicts ' + conflicts.length + ', other ' + other.map((r) => r.status) + ')');
  assert.equal(conflicts.length, N - 1, 'every loser gets a 409 conflict, others: ' + other.map((r) => r.status));
  assert.equal(await Booking.countDocuments({ homeId: home._id, status: 'confirmed' }), 1);
  const nights = await Night.find({ homeId: home._id });
  assert.equal(nights.length, 3, 'three nights occupied, once each');
  assert.equal(new Set(nights.map((n) => n.day)).size, 3);
  assert.equal(new Set(nights.map((n) => String(n.bookingId))).size, 1, 'all nights belong to the winning booking');
});
