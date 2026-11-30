const { test } = require('node:test');
const assert = require('node:assert/strict');
const { csrf, authenticated, host, verified } = require('../lib/access');
const { owned } = require('../Controllers/hostController');
const Home = require('../models/home');
test('state changes require the session form token', () => {
  const req = { method: 'GET', session: {} },
    res = { locals: {} };
  csrf(req, res, () => {});
  req.method = 'POST';
  req.get = () => undefined;
  assert.throws(
    () => csrf(req, res, () => {}),
    (e) => e.status === 403
  );
  req.body = { _csrf: res.locals.csrf };
  let passed = false;
  csrf(req, res, () => {
    passed = true;
  });
  assert.ok(passed);
});
test('host routes require a current host and verified address', () => {
  assert.throws(
    () => host({ user: { userType: 'guest' } }, null, () => {}),
    (e) => e.status === 403
  );
  verified(
    { user: {} },
    {
      redirect: (status, url) => {
        assert.equal(status, 303);
        assert.equal(url, '/account');
      },
    },
    () => assert.fail('must verify first')
  );
});
test('owner lookup scopes database operations to the session user', async (t) => {
  const req = { params: { homeId: 'listing' }, user: { _id: 'host' } };
  t.mock.method(Home, 'findOne', async (filter) => {
    assert.deepEqual(filter, { _id: 'listing', hostId: 'host' });
    return null;
  });
  await assert.rejects(
    () => owned(req, {}, () => assert.fail()),
    (e) => e.status === 404
  );
});
test('login retains local booking selection', () => {
  const req = {
    session: {},
    method: 'GET',
    originalUrl: '/book/123?numberOfGuests=2',
  };
  authenticated(
    req,
    {
      redirect: (status, path) => {
        assert.equal(status, 303);
        assert.equal(path, '/auth/login');
      },
    },
    () => assert.fail()
  );
  assert.equal(req.session.returnTo, req.originalUrl);
});

// ---- Phase 2 additions ----
const { noOperators, unsafe } = require('../lib/sanitize');
const { limit } = require('../lib/access');
const { Rate } = require('../models/operations');
test('operator-style input is rejected before reaching a query', () => {
  for (const body of [
    { 'email[$ne]': 'x' },
    { $where: '1' },
    { 'a.b': '1' },
    { email: { $ne: 'x' } },
    { tags: [{ $gt: '' }] },
  ])
    assert.throws(
      () => noOperators({ query: {}, body }, {}, () => assert.fail()),
      (e) => e.status === 400
    );
  let ok = false;
  noOperators({ query: { q: 'goa' }, body: { tags: ['a', 'b'], n: '2' } }, {}, () => (ok = true));
  assert.ok(ok);
  assert.equal(unsafe('plain'), false);
});
test('rate limiter blocks the request after the configured maximum', async (t) => {
  let count = 0;
  t.mock.method(Rate, 'findOneAndUpdate', async () => ({ count: ++count }));
  const mw = limit('t', 2, 60000);
  const call = () => mw({ ip: '1.2.3.4' }, {}, () => {});
  await call();
  await call();
  await assert.rejects(call, (e) => e.status === 429);
});
test('rate limit keys are per scope and per client address', async (t) => {
  const ids = new Set();
  t.mock.method(Rate, 'findOneAndUpdate', async (f) => {
    ids.add(f._id);
    return { count: 1 };
  });
  await limit('a', 5, 1000)({ ip: '1.1.1.1' }, {}, () => {});
  await limit('a', 5, 1000)({ ip: '2.2.2.2' }, {}, () => {});
  await limit('b', 5, 1000)({ ip: '1.1.1.1' }, {}, () => {});
  assert.equal(ids.size, 3);
});
test('CSRF rejects a missing, wrong or other-session token', () => {
  const res = { locals: {} };
  const session = {};
  csrf({ method: 'GET', session }, res, () => {});
  for (const body of [{}, { _csrf: 'wrong' }, { _csrf: session.csrf.slice(1) }])
    assert.throws(
      () => csrf({ method: 'POST', session, body, get: () => undefined }, res, () => {}),
      (e) => e.status === 403
    );
  let ok = false;
  csrf({ method: 'POST', session, body: { _csrf: session.csrf }, get: () => undefined }, res, () => (ok = true));
  assert.ok(ok);
});
test('anonymous users are redirected from authenticated routes', () => {
  const res = { redirect: (s, l) => (res.out = [s, l]) };
  authenticated({ method: 'POST', session: {}, originalUrl: '/x' }, res, () => assert.fail());
  assert.deepEqual(res.out, [303, '/auth/login']);
});
test('IDOR guard: owner-only lookups are scoped to the session user', () => {
  const src = (f) =>
    require('node:fs').readFileSync(require('node:path').join(__dirname, '..', f), 'utf8');
  const store = src('Routes/storeRouter.js');
  assert.ok((store.match(/_id: req\.params\.bookingId,\s*userId: req\.user\._id/g) || []).length >= 2);
  const community = src('Routes/community.js');
  assert.match(community, /\.\.\.members\(req\.user\._id\)/);
  assert.match(community, /\$or: \[\{ userId: req\.user\._id \}, \{ hostId: req\.user\._id \}\]/);
});
