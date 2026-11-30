const { test } = require('node:test');
const assert = require('node:assert/strict');
const push = require('../lib/push');
const { Notice } = require('../models/community');
const User = require('../models/user');
const Sub = require('../models/push');
const env = { VAPID_PUBLIC_KEY: 'p', VAPID_PRIVATE_KEY: 'k', VAPID_SUBJECT: 'mailto:ops@example.test' };
const chain = (v) => ({ select: async () => v, limit: async () => v });

test('push stays idle without VAPID configuration and never touches the database', async (t) => {
  const claim = t.mock.method(Notice, 'findOneAndUpdate', async () => assert.fail());
  assert.equal(push.configured({}), false);
  assert.equal(await push.deliverOne({ env: {}, send: () => assert.fail() }), 'idle');
  assert.equal(claim.mock.callCount(), 0);
});
test('a recent notice is claimed once and sent to every device', async (t) => {
  const sent = [];
  let filter;
  t.mock.method(Notice, 'findOneAndUpdate', async (f) => ((filter = f), { userId: 'u1', text: 'New message', path: '/inbox/1' }));
  t.mock.method(User, 'findById', () => chain({ push: true }));
  t.mock.method(Sub, 'find', () => chain([{ endpoint: 'https://a.test/1', keys: { p256dh: 'x', auth: 'y' } }, { endpoint: 'https://b.test/2', keys: { p256dh: 'x', auth: 'y' } }]));
  const r = await push.deliverOne({ env, send: async (sub, body) => sent.push([sub.endpoint, JSON.parse(body)]) });
  assert.equal(r, 'sent');
  assert.equal(filter.pushedAt, null);
  assert.ok(filter._id.$gte);
  assert.deepEqual(sent.map((s) => s[0]), ['https://a.test/1', 'https://b.test/2']);
  assert.deepEqual(sent[0][1], { title: 'Aashray', body: 'New message', path: '/inbox/1' });
});
test('users who opted out, or have no devices, get nothing', async (t) => {
  t.mock.method(Notice, 'findOneAndUpdate', async () => ({ userId: 'u1', text: 't', path: '/x' }));
  t.mock.method(User, 'findById', () => chain({ push: false }));
  assert.equal(await push.deliverOne({ env, send: () => assert.fail() }), 'skipped');
  t.mock.method(User, 'findById', () => chain({ push: true }));
  t.mock.method(Sub, 'find', () => chain([]));
  assert.equal(await push.deliverOne({ env, send: () => assert.fail() }), 'skipped');
});
test('expired subscriptions are removed; other failures keep them', async (t) => {
  const removed = [];
  t.mock.method(Notice, 'findOneAndUpdate', async () => ({ userId: 'u1', text: 't', path: '/x' }));
  t.mock.method(User, 'findById', () => chain({}));
  t.mock.method(Sub, 'find', () => chain([{ _id: 's1', endpoint: 'https://a', keys: {} }, { _id: 's2', endpoint: 'https://b', keys: {} }]));
  t.mock.method(Sub, 'deleteOne', async (f) => removed.push(f._id));
  t.mock.method(console, 'error', () => {});
  await push.deliverOne({ env, send: async (s) => { throw Object.assign(Error('x'), { statusCode: s.endpoint === 'https://a' ? 410 : 500 }); } });
  assert.deepEqual(removed, ['s1']);
});
test('push payload never carries an off-site path; endpoints must be https', () => {
  assert.equal(JSON.parse(push.payloadFor({ text: 'x', path: '//evil.test' })).path, '/notifications');
  assert.equal(JSON.parse(push.payloadFor({ text: 'x', path: 'https://evil.test' })).path, '/notifications');
  assert.equal(JSON.parse(push.payloadFor({ text: 'x'.repeat(500), path: '/a' })).body.length, 140);
  assert.equal(push.validEndpoint('https://fcm.googleapis.com/x'), true);
  assert.equal(push.validEndpoint('http://x.test'), false);
  assert.equal(push.validEndpoint('javascript:alert(1)'), false);
});
