const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const session = require('express-session');
const { randomUUID, createHash } = require('node:crypto');
const { Client } = require('./helpers');

// 1x1 transparent PNG
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
test('chat image attachments: stored, moderated, member-only, validated', { skip: !process.env.TEST_MONGODB_URI }, async (t) => {
  Object.assign(process.env, { SESSION_SECRET: 'x'.repeat(40), PUBLIC_ORIGIN: 'http://127.0.0.1', CLOUDINARY_CLOUD_NAME: 'x', CLOUDINARY_API_KEY: 'x', CLOUDINARY_API_SECRET: 'x', MAIL_FROM: 'a@example.com', RESEND_API_KEY: 'x' });
  await mongoose.connect(process.env.TEST_MONGODB_URI, { dbName: 'stays_chatimg_' + randomUUID().replaceAll('-', ''), autoIndex: false });
  require('../../app');
  for (const m of ['user', 'home', 'booking', 'community', 'operations', 'trust', 'push']) require('../../models/' + m);
  for (const m of Object.values(mongoose.models)) await m.createIndexes();
  const User = require('../../models/user'), Home = require('../../models/home');
  const { Message, Thread } = require('../../models/community');
  const { Job } = require('../../models/operations');
  const cloud = require('../../config/cloudinary');
  const uploads = [];
  const realStream = cloud.uploader.upload_stream;
  cloud.uploader.upload_stream = (opts, cb) => ({ end: (bytes) => (uploads.push(bytes.length), cb(null, { secure_url: 'https://res.cloudinary.com/demo/image/upload/' + opts.public_id + '.jpg' })) });
  const server = http.createServer(require('../../app').createApp(new session.MemoryStore()));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(async () => { cloud.uploader.upload_stream = realStream; delete process.env.IMAGE_MODERATION; delete process.env.STAYS_IMAGE_BLOCKLIST; server.close(); await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });
  const base = 'http://127.0.0.1:' + server.address().port;

  const hash = await bcrypt.hash('correct horse battery staple', 4);
  const mk = (n, type) => User.create({ firstName: n, email: n.toLowerCase() + '@example.test', password: hash, userType: type, verifiedAt: new Date() });
  const host = await mk('Host', 'host'); await mk('Alice', 'guest'); await mk('Mallory', 'guest');
  const home = await Home.create({ hostId: host._id, houseName: 'Chatty', location: 'Goa', capacity: 2, nightlyMinor: 100000, currency: 'INR', timezone: 'Asia/Kolkata', status: 'published' });
  const A = new Client(base), M = new Client(base);
  await A.post('/auth/login', { email: 'alice@example.test', password: 'correct horse battery staple' });
  await M.post('/auth/login', { email: 'mallory@example.test', password: 'correct horse battery staple' });
  await A.post('/homes/' + home.id + '/inquire', { message: 'Hello, is the home free in March?' }, '/homes/' + home.id);
  const thread = await Thread.findOne({ guestId: (await User.findOne({ email: 'alice@example.test' }))._id });
  assert.ok(thread);
  const send = async (client, { text, file, type = 'image/png', name = 'p.png' } = {}) => {
    const csrf = await client.csrf('/inbox/' + thread.id).catch(() => null);
    const fd = new FormData();
    fd.set('_csrf', csrf || await client.csrf());
    if (text !== undefined) fd.set('message', text);
    if (file) fd.set('photo', new Blob([file], { type }), name);
    return client.req('/inbox/' + thread.id, { method: 'POST', body: fd, headers: { Origin: 'http://127.0.0.1' } });
  };

  const ok = await send(A, { text: 'Here is the entrance', file: PNG });
  assert.equal(ok.status, 303, 'image message accepted: ' + ok.status);
  const withImage = await Message.findOne({ threadId: thread._id, 'image.url': { $exists: true } });
  assert.ok(withImage, 'message stores the image');
  assert.match(withImage.image.url, /^https:\/\/res\.cloudinary\.com\//);
  assert.equal(uploads.length, 1);
  assert.ok(uploads[0] > 100, 'the re-encoded JPEG, not the raw upload, is what is stored');
  assert.equal(await Job.countDocuments({ kind: 'media' }), 0, 'cleanup job removed once the message committed');
  const page = await A.req('/inbox/' + thread.id);
  assert.match(page.text, /class="chat-image"/);
  assert.match(page.text, /f_auto,q_auto,w_480/);

  assert.equal((await send(A, { file: PNG })).status, 303, 'image-only message is allowed');
  assert.equal((await send(A, { text: '' })).status, 422, 'empty message is refused');
  assert.equal((await send(A, { text: 'x', file: Buffer.from('<?php evil ?>'), type: 'image/jpeg', name: 'x.jpg' })).status, 422, 'non-image bytes are refused');
  assert.equal(uploads.length, 2, 'refused files never reach the photo service');

  const before = await Message.countDocuments({ threadId: thread._id });
  const intruder = await send(M, { text: 'let me in', file: PNG });
  assert.ok([403, 404].includes(intruder.status), 'a non-member cannot post: ' + intruder.status);
  assert.equal(await Message.countDocuments({ threadId: thread._id }), before);
  assert.equal(uploads.length, 2, 'a non-member upload never reaches the photo service');
  assert.doesNotMatch((await M.req('/inbox/' + thread.id)).text, /entrance/);

  const bad = await new Client(base).req('/inbox/' + thread.id, { method: 'POST', body: new FormData(), headers: { Origin: 'http://evil.test' } });
  assert.equal(bad.status, 403, 'wrong origin refused');

  process.env.IMAGE_MODERATION = 'heuristic';
  const processed = await require('../../lib/media').decode(PNG);
  process.env.STAYS_IMAGE_BLOCKLIST = createHash('sha256').update(processed).digest('hex');
  const blocked = await send(A, { text: 'blocked image', file: PNG });
  assert.equal(blocked.status, 422, 'moderation blocklist applies to chat images');
  assert.equal(uploads.length, 2);
});
