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
