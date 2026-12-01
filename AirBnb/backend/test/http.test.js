const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Duplex } = require('node:stream');
const { IncomingMessage, ServerResponse } = require('node:http');
const session = require('express-session');
const Home = require('../models/home');
const { createApp } = require('../app');

// Exercise Express, cookies and the rendered pages without opening a network port.
async function request(
  app,
  path,
  {
    method = 'GET',
    cookie,
    host = 'localhost',
    origin,
    fields,
    multipart = false,
  } = {}
) {
  const chunks = [];
  const socket = new Duplex({
    read() {},
    write(chunk, encoding, done) {
      chunks.push(Buffer.from(chunk));
      done();
    },
  });
  const req = new IncomingMessage(socket);
  req.method = method;
  req.url = path;
  req.complete = true;
  const boundary = 'stays-form-boundary';
  const body = multipart
    ? Object.entries(fields)
        .map(
          ([key, value]) =>
            '--' +
            boundary +
            '\r\nContent-Disposition: form-data; name="' +
            key +
            '"\r\n\r\n' +
            value +
            '\r\n'
        )
        .join('') +
      '--' +
      boundary +
      '--\r\n'
    : fields
      ? new URLSearchParams(fields).toString()
      : '';
  req.headers = {
    host,
    ...(cookie ? { cookie } : {}),
    ...(origin ? { origin } : {}),
    ...(fields
      ? {
          'content-type': multipart
            ? 'multipart/form-data; boundary=' + boundary
            : 'application/x-www-form-urlencoded',
          'content-length': String(Buffer.byteLength(body)),
        }
      : {}),
  };
  if (body) req.push(Buffer.from(body));
  req.push(null);
  const res = new ServerResponse(req);
  res.assignSocket(socket);
  await new Promise((resolve, reject) => {
    res.once('finish', resolve);
    res.once('error', reject);
    app.handle(req, res);
  });
  return {
    status: res.statusCode,
    headers: res.getHeaders(),
    body: Buffer.concat(chunks).toString(),
  };
}
test('guest catalogue, login redirect and CSRF checks through Express', async (t) => {
  process.env.SESSION_SECRET = 'test session secret for isolated memory store';
  const app = createApp(new session.MemoryStore());
  t.mock.method(Home, 'aggregate', () => {
    const q = { collation: () => q, read: () => q, then: (ok, no) => Promise.resolve([]).then(ok, no) };
    return q;
  });
  const list = await request(app, '/homes');
  assert.equal(list.status, 200);
  assert.match(list.body, /Find a home/);
  assert.equal(list.headers['set-cookie'], undefined);
  assert.equal(list.headers['x-content-type-options'], 'nosniff');
  const host = await request(app, '/host/host-home-list');
  assert.equal(host.status, 303);
  assert.equal(host.headers.location, '/auth/login');
  const login = await request(app, '/auth/login');
  assert.equal(login.status, 200);
  assert.match(login.body, /name="_csrf" value="[a-f0-9]{64}"/);
  const denied = await request(app, '/auth/logout', {
    method: 'POST',
    cookie: login.headers['set-cookie'][0].split(';')[0],
  });
  assert.equal(denied.status, 403);
  assert.match(denied.body, /Form expired/);
});

test('login, save a favourite and sign out via forms opened on the local IP', async (t) => {
  const bcrypt = require('bcryptjs');
  const User = require('../models/user');
  const { Rate } = require('../models/operations');
  const user = new User({
    email: 'guest@example.test',
    password: await bcrypt.hash('a test passphrase', 4),
    userType: 'guest',
    firstName: 'Guest',
  });
  const listing = '0123456789abcdef01234567';
  process.env.SESSION_SECRET =
    'isolated session secret for form submission test';
  process.env.PUBLIC_ORIGIN = 'http://localhost:3000';
  const app = createApp(new session.MemoryStore());
  t.mock.method(User, 'findOne', () => ({ select: async () => user }));
  t.mock.method(User, 'findById', async () => user);
  t.mock.method(Home, 'exists', async () => ({ _id: listing }));
  t.mock.method(Rate, 'findOneAndUpdate', async () => ({ count: 1 }));
  const update = t.mock.method(User, 'updateOne', async () => ({
    modifiedCount: 1,
  }));
  const host = '127.0.0.1:3000',
    origin = 'http://' + host;
  const cookieOf = (r) => r.headers['set-cookie'][0].split(';')[0];
  const tokenOf = (r) => r.body.match(/name="_csrf" value="([a-f0-9]+)"/)[1];
  const form = await request(app, '/auth/login', { host });
  assert.equal(form.headers['referrer-policy'], 'strict-origin');
  const login = await request(app, '/auth/login', {
    host,
    origin,
    method: 'POST',
    cookie: cookieOf(form),
    fields: {
      _csrf: tokenOf(form),
      email: user.email,
      password: 'a test passphrase',
    },
  });
  assert.equal(login.headers.location, '/');
  const cookie = cookieOf(login);
  const account = await request(app, '/account', { host, cookie });
  const fields = { _csrf: tokenOf(account), id: listing };
  for (const invalid of [
    'null',
    'http://localhost:3001',
    'https://another.example',
  ]) {
    const blocked = await request(app, '/favourites', {
      host,
      origin: invalid,
      method: 'POST',
      cookie,
      fields,
    });
    assert.equal(blocked.status, 403);
  }
  assert.equal(update.mock.callCount(), 0);
  const saved = await request(app, '/favourites', {
    host,
    origin,
    method: 'POST',
    cookie,
    fields,
  });
  assert.equal(saved.headers.location, '/favourites');
  assert.equal(update.mock.callCount(), 1);
  assert.deepEqual(update.mock.calls[0].arguments, [
    { _id: user._id },
    { $addToSet: { favourites: listing } },
  ]);
  const logout = await request(app, '/auth/logout', {
    host,
    origin,
    method: 'POST',
    cookie,
    fields,
  });
  assert.equal(logout.headers.location, '/');
  assert.equal(
    (await request(app, '/account', { host, cookie })).headers.location,
    '/auth/login'
  );
});
test('incorrect search dates keep the filter form visible', async () => {
  const r = await request(
    createApp(new session.MemoryStore()),
    '/homes?location=Goa&checkInDate=2090-01-01'
  );
  assert.equal(r.status, 422);
  assert.match(r.body, /role="alert"/);
  assert.match(r.body, /value="Goa"/);
});

test('host signs up, verifies the emailed link and saves a multipart listing draft', async (t) => {
  const mongoose = require('mongoose'),
    User = require('../models/user');
  const { Job, Rate } = require('../models/operations');
  let account, mail;
  t.mock.method(Rate, 'findOneAndUpdate', async () => ({ count: 1 }));
  t.mock.method(mongoose.connection, 'transaction', async (work) => work({}));
  t.mock.method(User.prototype, 'save', async function () {
    account = this;
    return this;
  });
  t.mock.method(User, 'findById', async () => account);
  t.mock.method(Job, 'create', async (jobs) => {
    mail = jobs[0].payload;
    return jobs;
  });
  t.mock.method(User, 'findOneAndUpdate', async (filter, update) => {
    assert.equal(filter.verifyHash, account.verifyHash);
    account.verifiedAt = update.$set.verifiedAt;
    return account;
  });
  t.mock.method(User, 'updateOne', async (filter) => ({
    matchedCount: Number(
      String(filter._id) === account.id && !account.disabledAt
    ),
  }));
  const listings = t.mock.method(Home, 'create', async (docs) => docs);
  process.env.SESSION_SECRET = 'isolated test for host form submission';
  const origin = (process.env.PUBLIC_ORIGIN = 'http://localhost:3000'),
    host = 'localhost:3000';
  const app = createApp(new session.MemoryStore());
  const token = (r) => r.body.match(/name="_csrf" value="([a-f0-9]+)"/)[1];
  const cookieOf = (r) => r.headers['set-cookie'][0].split(';')[0];
  const page = await request(app, '/auth/signup', { host });
  const signup = await request(app, '/auth/signup', {
    host,
    origin,
    method: 'POST',
    cookie: cookieOf(page),
    fields: {
      _csrf: token(page),
      firstName: 'Test',
      email: 'host@example.test',
      password: 'valid test password',
      confirmPassword: 'valid test password',
      userType: 'host',
      terms: 'on',
    },
  });
  assert.equal(signup.headers.location, '/account');
  const cookie = cookieOf(signup);
  const before = await request(app, '/host/add-home', { host, cookie });
  assert.equal(before.headers.location, '/account');
  const path = new URL(mail.text.split(' ').at(-1)).pathname;
  const verify = await request(app, path, { host, cookie });
  const verified = await request(app, path, {
    host,
    origin,
    cookie,
    method: 'POST',
    fields: { _csrf: token(verify) },
  });
  assert.equal(verified.headers.location, '/host/add-home');
  const draft = await request(app, '/host/add-home', { host, cookie });
  const saved = await request(app, '/host/add-home', {
    method: 'POST',
    multipart: true,
    host,
    origin,
    cookie,
    fields: {
      _csrf: token(draft),
      houseName: 'Courtyard',
      location: 'Goa',
      capacity: '2',
      price: '450.50',
      timezone: 'Asia/Kolkata',
      status: 'draft',
    },
  });
  assert.equal(saved.headers.location, '/host/host-home-list');
  const home = listings.mock.calls[0].arguments[0][0];
  assert.equal(home.nightlyMinor, 45050);
  assert.equal(home.status, 'draft');
  assert.equal(String(home.hostId), account.id);
});

test('sitemap publishes only public listing IDs at the configured canonical origin', async (t) => {
  t.mock.method(Home, 'countDocuments', async (filter) => {
    assert.deepEqual(filter, { status: 'published' });
    return 1;
  });
  const rows = {
    sort() {
      return this;
    },
    skip() {
      return this;
    },
    limit() {
      return this;
    },
    select() {
      return this;
    },
    lean() {
      return [{ _id: 'abc123' }];
    },
  };
  t.mock.method(Home, 'find', (filter) => {
    assert.deepEqual(filter, { status: 'published' });
    return rows;
  });
  process.env.PUBLIC_ORIGIN = 'http://localhost:3000';
  const app = createApp(new session.MemoryStore());
  assert.match(
    (await request(app, '/robots.txt')).body,
    /Sitemap: http:\/\/localhost:3000\/sitemap.xml/
  );
  assert.match(
    (await request(app, '/sitemap.xml')).body,
    /sitemap.xml\?page=1/
  );
  assert.match(
    (await request(app, '/sitemap.xml?page=1')).body,
    /localhost:3000\/homes\/abc123/
  );
});
