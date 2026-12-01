const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const redis = require('../../lib/redis');
const cache = require('../../lib/cache');
const { limit } = require('../../lib/access');
const { hub } = require('../../lib/realtime');
const bus = require('../../lib/bus');
const skip = !process.env.TEST_REDIS_URL;

test('redis: shared rate limit, cache invalidation and websocket fan-out across processes', { skip }, async (t) => {
  process.env.REDIS_URL = process.env.TEST_REDIS_URL;
  assert.ok(await redis.connect());
  const peer = redis.get().duplicate();
  await peer.connect();
  const sub = await bus.start();
  t.after(async () => {
    await sub.quit();
    await peer.quit();
    await redis.close();
    delete process.env.REDIS_URL;
  });
  // Rate limit: counted in Redis (Mongo model is never touched), blocks over the maximum.
  const scope = 'rt-' + randomUUID();
  const mw = limit(scope, 2, 60000);
  const hit = () => mw({ ip: '9.9.9.9' }, {}, () => {});
  await hit();
  await hit();
  await assert.rejects(hit, (e) => e.status === 429);
  // Cache: another process bumping the namespace version invalidates this process's entries.
  const ns = 'ns-' + randomUUID();
  let calls = 0;
  assert.equal(await cache.wrap(ns, 'k', 60, async () => ++calls), 1);
  assert.equal(await cache.wrap(ns, 'k', 60, async () => ++calls), 1);
  await peer.incr('cache:' + ns + ':ver');
  assert.equal(await cache.wrap(ns, 'k', 60, async () => ++calls), 2);
  // Fan-out: a publish from another process reaches a socket joined in this one; our own echo is not duplicated.
  const got = [];
  hub.join('room1', { readyState: 1, send: (m) => got.push(JSON.parse(m)) });
  await peer.publish(bus.CHANNEL, JSON.stringify({ from: 'other-process', room: 'room1', event: { latest: 'm9' } }));
  await new Promise((r) => setTimeout(r, 200));
  assert.deepEqual(got, [{ latest: 'm9' }]);
  bus.publish('room1', { typing: true });
  await new Promise((r) => setTimeout(r, 200));
  assert.deepEqual(got, [{ latest: 'm9' }, { typing: true }]);
});
