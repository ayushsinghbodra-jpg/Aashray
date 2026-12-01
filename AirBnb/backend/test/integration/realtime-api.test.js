// End-to-end realtime and push: real sessions, real MongoDB, real WebSocket connections.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const session = require('express-session');
const WebSocket = require('ws');
const { randomUUID } = require('node:crypto');
const { Client } = require('./helpers');

const next = (ws, ms = 1500) => new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(Error('no message within ' + ms + ' ms')), ms);
  ws.once('message', (d) => (clearTimeout(t), resolve(JSON.parse(String(d)))));
});
const silent = (ws, ms = 300) => new Promise((resolve, reject) => {
  const h = (d) => reject(Error('unexpected message: ' + d));
  ws.once('message', h);
  setTimeout(() => (ws.off('message', h), resolve()), ms);
});

test('websocket chat and web push through the real app', { skip: !process.env.TEST_MONGODB_URI }, async (t) => {
  Object.assign(process.env, { SESSION_SECRET: 'x'.repeat(40), PUBLIC_ORIGIN: 'http://127.0.0.1', CLOUDINARY_CLOUD_NAME: 'x', CLOUDINARY_API_KEY: 'x', CLOUDINARY_API_SECRET: 'x', MAIL_FROM: 'a@example.com', RESEND_API_KEY: 'x', VAPID_PUBLIC_KEY: 'BPublicKeyForTests', VAPID_PRIVATE_KEY: 'private', VAPID_SUBJECT: 'mailto:ops@example.test' });
  await mongoose.connect(process.env.TEST_MONGODB_URI, { dbName: 'stays_rt_' + randomUUID().replaceAll('-', ''), autoIndex: false });
  require('../../app');
  for (const m of ['user', 'home', 'booking', 'community', 'operations', 'trust', 'push']) require('../../models/' + m);
  for (const m of Object.values(mongoose.models)) await m.createIndexes();
  const User = require('../../models/user'), Home = require('../../models/home'), Sub = require('../../models/push');
  const { Thread, Notice } = require('../../models/community');
  const store = new session.MemoryStore();
  const server = http.createServer(require('../../app').createApp(store));
  require('../../lib/realtime').attach(server, require('../../lib/chat').deps({ store, secret: process.env.SESSION_SECRET, origin: 'http://127.0.0.1' }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port, base = 'http://127.0.0.1:' + port;
  const sockets = [];
  t.after(async () => { for (const s of sockets) s.terminate(); ['VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT'].forEach((k) => delete process.env[k]); server.close(); await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });

  const pw = 'correct horse battery staple', hash = await bcrypt.hash(pw, 4);
  const mk = (n, type) => User.create({ firstName: n, email: n.toLowerCase() + '@example.test', password: hash, userType: type, verifiedAt: new Date() });
  const host = await mk('Host', 'host'), alice = await mk('Alice', 'guest'), mallory = await mk('Mallory', 'guest');
  const home = await Home.create({ hostId: host._id, houseName: 'RT', location: 'Goa', capacity: 2, nightlyMinor: 100000, currency: 'INR', timezone: 'Asia/Kolkata', status: 'published' });
  const A = new Client(base), H = new Client(base), M = new Client(base);
  await A.post('/auth/login', { email: 'alice@example.test', password: pw });
  await H.post('/auth/login', { email: 'host@example.test', password: pw });
  await M.post('/auth/login', { email: 'mallory@example.test', password: pw });
  await A.post('/homes/' + home.id + '/inquire', { message: 'Is early check-in possible?' }, '/homes/' + home.id);
  const thread = await Thread.findOne({ guestId: alice._id });
  const cookie = (c) => [...c.jar].map(([k, v]) => k + '=' + v).join('; ');
  const connect = (c, headers = {}) => new Promise((resolve) => {
    const ws = new WebSocket('ws://127.0.0.1:' + port + '/ws', { headers: { Origin: 'http://127.0.0.1', Cookie: cookie(c), ...headers } });
    sockets.push(ws);
    ws.on('open', () => resolve({ ws }));
    ws.on('unexpected-response', (q, r) => resolve({ status: r.statusCode }));
    ws.on('error', () => {});
  });
  const join = async (c) => { const { ws } = await connect(c); ws.send(JSON.stringify({ type: 'join', threadId: thread.id })); assert.equal((await next(ws)).type, 'joined'); return ws; };

  // --- handshake guards with real sessions
  assert.equal((await connect(new Client(base))).status, 401, 'no session');
  assert.equal((await connect(A, { Origin: 'http://evil.test' })).status, 403, 'wrong origin');
  const outsider = (await connect(M)).ws;
  outsider.send(JSON.stringify({ type: 'join', threadId: thread.id }));
  assert.equal((await next(outsider)).type, 'denied', 'a non-member cannot join');

  // --- members receive messages, typing and read receipts
  const wsA = await join(A), wsH = await join(H);
  const hostHears = next(wsH), aliceHearsOwn = next(wsA);
  const posted = await H.post('/inbox/' + thread.id, { message: 'Yes, from 11 am.' }, '/inbox/' + thread.id);
  assert.equal(posted.status, 303);
  const update = await hostHears;
  assert.ok(update.latest && update.typing === false, 'message announcement: ' + JSON.stringify(update));
  assert.equal((await aliceHearsOwn).latest, update.latest, 'the guest is told too');
  await silent(outsider);

  const aliceSeesTyping = next(wsA);
  wsH.send(JSON.stringify({ type: 'typing', threadId: thread.id }));
  assert.deepEqual(await aliceSeesTyping, { typing: true });
  await silent(wsH);
  assert.ok((await Thread.findById(thread._id)).hostTyping > new Date(), 'typing is persisted for the SSE fallback');

  const hostSeesRead = next(wsH);
  wsA.send(JSON.stringify({ type: 'read', threadId: thread.id, messageId: update.latest }));
  assert.deepEqual(await hostSeesRead, { read: update.latest });
  assert.equal(String((await Thread.findById(thread._id)).guestRead), update.latest);
  wsA.send(JSON.stringify({ type: 'read', threadId: thread.id, messageId: update.latest }));
  await silent(wsH, 300); // an unchanged receipt is not re-broadcast

  // --- a session invalidated server-side can no longer connect
  await User.updateOne({ _id: mallory._id }, { $inc: { version: 1 } });
  assert.equal((await connect(M)).status, 401, 'stale session version is refused');

  // --- web push API
  const subscribe = (c, f) => c.post('/push/subscribe', f, '/settings');
  const good = { endpoint: 'https://fcm.example.test/send/abc', p256dh: 'P'.repeat(65), auth: 'A'.repeat(22) };
  assert.equal((await subscribe(A, good)).status, 204);
  assert.equal((await subscribe(A, good)).status, 204, 'idempotent for the same endpoint');
  assert.equal(await Sub.countDocuments({ userId: alice._id }), 1);
  assert.equal((await subscribe(A, { ...good, endpoint: 'http://insecure.example.test/x' })).status, 422);
  assert.equal((await subscribe(A, { ...good, p256dh: 'short' })).status, 422);
  assert.ok([303, 403].includes((await subscribe(new Client(base), good)).status), 'anonymous is refused (login redirect or CSRF)');
  assert.equal(await Sub.countDocuments({ userId: { $ne: alice._id } }), 0);
  assert.equal((await H.post('/push/unsubscribe', { endpoint: good.endpoint }, '/settings')).status, 204);
  assert.equal(await Sub.countDocuments({ endpoint: good.endpoint }), 1, 'another user cannot remove it');
  const key = await A.req('/push/key');
  assert.equal(key.status, 200);
  assert.equal(JSON.parse(key.text).key, 'BPublicKeyForTests');

  // --- push delivery: a recent notice is sent exactly once, honouring the preference
  const sent = [];
  const send = async (s, body) => sent.push([s.endpoint, JSON.parse(body)]);
  const push = require('../../lib/push');
  await Notice.deleteMany({});
  await Notice.create({ userId: alice._id, text: 'New message about RT', path: '/inbox/' + thread.id });
  assert.equal(await push.deliverOne({ send }), 'sent');
  assert.equal(sent.length, 1);
  assert.equal(sent[0][1].path, '/inbox/' + thread.id);
  assert.equal(await push.deliverOne({ send }), 'idle', 'the notice was claimed and is not sent again');
  await A.post('/settings/push', {}, '/settings'); // checkbox absent = off
  assert.equal((await User.findById(alice._id)).push, false);
  await Notice.create({ userId: alice._id, text: 'second', path: '/notifications' });
  assert.equal(await push.deliverOne({ send }), 'skipped', 'opted-out users get nothing');
  assert.equal(sent.length, 1);
  await Notice.collection.insertOne({ userId: alice._id, text: 'ancient', path: '/x', _id: mongoose.Types.ObjectId.createFromTime(Math.floor(Date.now() / 1000) - 3600) });
  assert.equal(await push.deliverOne({ send }), 'idle', 'old notices are never replayed');
});
