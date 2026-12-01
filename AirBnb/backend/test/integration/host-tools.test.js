const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const session = require('express-session');
const { randomUUID } = require('node:crypto');
const { Client } = require('./helpers');

test('bank details, earnings CSV, bulk pricing and support tickets against the real app', { skip: !process.env.TEST_MONGODB_URI }, async (t) => {
  Object.assign(process.env, { SESSION_SECRET: 'x'.repeat(40), PUBLIC_ORIGIN: 'http://127.0.0.1', CLOUDINARY_CLOUD_NAME: 'x', CLOUDINARY_API_KEY: 'x', CLOUDINARY_API_SECRET: 'x', MAIL_FROM: 'a@example.com', RESEND_API_KEY: 'x' });
  await mongoose.connect(process.env.TEST_MONGODB_URI, { dbName: 'stays_tools_' + randomUUID().replaceAll('-', ''), autoIndex: false });
  require('../../app');
  for (const m of ['user', 'home', 'booking', 'community', 'operations', 'trust', 'push', 'bank']) require('../../models/' + m);
  for (const m of Object.values(mongoose.models)) await m.createIndexes();
  const User = require('../../models/user'), Home = require('../../models/home'), Booking = require('../../models/booking');
  const Bank = require('../../models/bank');
  const { Report } = require('../../models/operations');
  const { Notice } = require('../../models/community');
  const server = http.createServer(require('../../app').createApp(new session.MemoryStore()));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(async () => { delete process.env.STAYS_ADMIN_IDS; server.close(); await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });
  const base = 'http://127.0.0.1:' + server.address().port, pw = 'correct horse battery staple', hash = await bcrypt.hash(pw, 4);
  const mk = (n, type) => User.create({ firstName: n, email: n.toLowerCase() + '@example.test', password: hash, userType: type, verifiedAt: new Date() });
  const [h1, h2, guest, admin, other] = [await mk('Hostone', 'host'), await mk('Hosttwo', 'host'), await mk('Guest', 'guest'), await mk('Admin', 'guest'), await mk('Other', 'guest')];
  process.env.STAYS_ADMIN_IDS = admin.id;
  const cl = {};
  for (const [k, n] of [['h1', 'hostone'], ['h2', 'hosttwo'], ['g', 'guest'], ['a', 'admin'], ['o', 'other']]) { cl[k] = new Client(base); await cl[k].post('/auth/login', { email: n + '@example.test', password: pw }); }

  // --- bank details: encrypted at rest, masked in the UI, host-only
  assert.notEqual((await cl.g.req('/host/bank')).status, 200, 'guests cannot open payout settings');
  const bad = await cl.h1.post('/host/bank', { holder: 'Asha', account: '12', ifsc: 'bad' }, '/host/bank');
  assert.equal(bad.status, 422);
  const saved = await cl.h1.post('/host/bank', { holder: 'Asha Rao', account: '1234 5678 9012', ifsc: 'hdfc0001234' }, '/host/bank');
  assert.equal(saved.status, 303);
  const raw = await Bank.collection.findOne({ hostId: h1._id });
  assert.equal(raw.last4, '9012');
  assert.doesNotMatch(JSON.stringify(raw), /123456789012/, 'the account number is not stored in clear');
  assert.match(raw.accountEnc, /^v1\./);
  assert.equal(require('../../lib/secrets').decrypt(raw.accountEnc, String(h1._id)), '123456789012');
  const earn = await cl.h1.req('/host/earnings');
  assert.match(earn.text, /••••9012/);
  assert.doesNotMatch(earn.text, /123456789012/);
  assert.doesNotMatch((await cl.h2.req('/host/earnings')).text, /9012|Asha Rao/, 'another host never sees it');

  // --- earnings CSV: scoped to the host, formulas neutralised
  const home1 = await Home.create({ hostId: h1._id, houseName: 'One', location: 'Goa', capacity: 2, nightlyMinor: 100000, currency: 'INR', timezone: 'Asia/Kolkata', status: 'published' });
  await Booking.collection.insertOne({ hostId: h1._id, userId: guest._id, homeId: home1._id, status: 'completed', checkInDate: new Date('2026-11-10'), checkOutDate: new Date('2026-11-12'), snapshot: { houseName: '=HYPERLINK("http://evil.test","x")', currency: 'INR' }, payout: { status: 'simulated', amount: 123400 } });
  const csv = await cl.h1.req('/host/earnings.csv');
  assert.equal(csv.status, 200);
  assert.match(csv.headers.get('content-type'), /text\/csv/);
  assert.ok(csv.text.includes('"\'=HYPERLINK(""http://evil.test"",""x"")"'), 'formula prefix is neutralised: ' + csv.text);
  assert.match(csv.text, /"1234.00"/);
  assert.match(csv.text, /"2026-11-11"/, 'due date is 24 h after check-in');
  assert.equal((await cl.h2.req('/host/earnings.csv')).text.trim().split('\r\n').length, 1, 'another host gets only the header');
  assert.notEqual((await cl.g.req('/host/earnings.csv')).status, 200);

  // --- bulk pricing: only owned listings, overlap protected
  const a = await Home.create({ hostId: h1._id, houseName: 'A', location: 'Goa', capacity: 2, nightlyMinor: 100000, currency: 'INR', timezone: 'Asia/Kolkata', status: 'draft' });
  const b = await Home.create({ hostId: h1._id, houseName: 'B', location: 'Goa', capacity: 2, nightlyMinor: 100000, currency: 'INR', timezone: 'Asia/Kolkata', status: 'draft' });
  const foreign = await Home.create({ hostId: h2._id, houseName: 'Foreign', location: 'Goa', capacity: 2, nightlyMinor: 100000, currency: 'INR', timezone: 'Asia/Kolkata', status: 'draft' });
  const sel = [a.id, b.id, foreign.id];
  const submit = async (rupees, start, end) => {
    const csrf = (/name="_csrf" value="([a-f0-9]{64})"/.exec((await cl.h1.req('/host/bulk-pricing')).text) || [])[1];
    const body = new URLSearchParams([['_csrf', csrf], ...sel.map((id) => ['homeIds', id]), ['start', start], ['end', end], ['rupees', rupees]]).toString();
    return cl.h1.req('/host/bulk-pricing', { method: 'POST', form: undefined, body, headers: { 'content-type': 'application/x-www-form-urlencoded' } });
  };
  const first = await submit('4500', '2026-12-20', '2027-01-05');
  assert.equal(first.status, 200);
  assert.match(first.text, /2 updated, 1 skipped/);
  assert.equal((await Home.findById(a._id)).rateRules.length, 1);
  assert.equal((await Home.findById(a._id)).rateRules[0].nightlyMinor, 450000);
  assert.equal((await Home.findById(foreign._id)).rateRules.length, 0, 'a foreign listing is never changed');
  const again = await submit('5000', '2026-12-25', '2027-01-10');
  assert.match(again.text, /0 updated, 3 skipped/, 'overlapping range is refused for every listing');
  assert.equal((await Home.findById(a._id)).rateRules.length, 1);
  assert.equal((await submit('5000', '2027-02-01', '2027-02-05')).status, 200);
  assert.equal((await Home.findById(a._id)).rateRules.length, 2, 'a non-overlapping range is accepted');

  // --- support tickets: user, staff, SLA, isolation
  const post = await cl.g.post('/support', { message: 'My booking page shows the wrong dates.' }, '/account');
  assert.equal(post.status, 200);
  const ticket = await Report.findOne({ userId: guest._id });
  assert.equal(ticket.status, 'open');
  assert.match((await cl.g.req('/support')).text, /Waiting for support/);
  assert.equal((await cl.o.req('/support/' + ticket.id)).status, 404, 'other users cannot read it');
  assert.equal((await cl.o.post('/support/' + ticket.id + '/reply', { text: 'hi' }, '/account')).status, 404);
  assert.equal((await cl.g.post('/admin/support/reply', { id: ticket.id, text: 'x' }, '/account')).status, 404, 'non-staff cannot reply as support');
  assert.equal((await cl.a.post('/admin/support/reply', { id: ticket.id, text: 'We have fixed the dates.' }, '/admin')).status, 303);
  const answered = await Report.findById(ticket._id);
  assert.equal(answered.status, 'answered');
  assert.ok(answered.firstResponseAt);
  assert.equal(answered.replies[0].by, 'staff');
  assert.ok(await Notice.exists({ userId: guest._id, path: '/support/' + ticket.id }), 'the user is notified');
  const view = await cl.g.req('/support/' + ticket.id);
  assert.match(view.text, /Support replied/);
  assert.match(view.text, /fixed the dates/);
  assert.match(view.text, /first reply in 0 h/);
  assert.equal((await cl.g.post('/support/' + ticket.id + '/reply', { text: 'Thanks, one more thing.' }, '/support/' + ticket.id)).status, 303);
  assert.equal((await Report.findById(ticket._id)).status, 'open', 'a user reply reopens the ticket');
  await Report.updateOne({ _id: ticket._id }, { status: 'resolved' });
  assert.equal((await cl.g.post('/support/' + ticket.id + '/reply', { text: 'again' }, '/support')).status, 409);
  assert.equal((await cl.a.post('/admin/support/reply', { id: ticket.id, text: 'late' }, '/admin')).status, 404, 'staff cannot reply to a resolved ticket');
});
