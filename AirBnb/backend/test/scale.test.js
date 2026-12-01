const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const session = require('express-session');
const cache = require('../lib/cache');
const ranking = require('../lib/ranking');
const { provider } = require('../lib/search-provider');
const redis = require('../lib/redis');
const { applyFilters } = require('../lib/discovery');

test('cache serves within the TTL, expires, invalidates by namespace and never caches errors', async (t) => {
  cache.clear();
  let calls = 0;
  const load = async () => ++calls;
  assert.equal(await cache.wrap('n', 'k', 60, load), 1);
  assert.equal(await cache.wrap('n', 'k', 60, load), 1);
  assert.equal(await cache.wrap('n', 'other', 60, load), 2);
  await cache.invalidate('n');
  assert.equal(await cache.wrap('n', 'k', 60, load), 3);
  assert.equal(await cache.wrap('m', 'k', 60, load), 4, 'other namespace untouched by n');
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  assert.equal(await cache.wrap('n', 'ttl', 1, load), 5);
  assert.equal(await cache.wrap('n', 'ttl', 1, load), 5);
  t.mock.timers.tick(2000);
  assert.equal(await cache.wrap('n', 'ttl', 1, load), 6);
  await assert.rejects(() => cache.wrap('n', 'bad', 60, async () => { throw Error('db down'); }), /db down/);
  assert.equal(await cache.wrap('n', 'bad', 60, async () => 'recovered'), 'recovered');
});
test('redis is off by default and callers get null so they use fallbacks', async () => {
  assert.equal(redis.enabled({}), false);
  assert.equal(redis.get(), null);
  assert.equal(await redis.connect({}), null);
});
const day = 86400000;
const base = { reviewCount: 50, reviewAverage: 4.5, nightlyMinor: 500000, createdMs: Date.now() - 30 * day };
test('ranking: few reviews are pulled toward the prior, newer and better-fitting listings rank higher', () => {
  const one = ranking.score({ ...base, reviewCount: 1, reviewAverage: 5 });
  const many = ranking.score({ ...base, reviewCount: 100, reviewAverage: 4.8 });
  assert.ok(many > one, 'one 5-star review must not beat 100 reviews at 4.8');
  assert.ok(ranking.score({ ...base, createdMs: Date.now() }) > ranking.score({ ...base, createdMs: Date.now() - 400 * day }));
  const ctx = { targetMinor: 500000 };
  assert.ok(ranking.score(base, ctx) > ranking.score({ ...base, nightlyMinor: 1500000 }, ctx));
  assert.ok(ranking.score({ ...base, distanceMetres: 500 }) > ranking.score({ ...base, distanceMetres: 80000 }));
  assert.ok(ranking.score(base, { conversion: 1 }) > ranking.score(base, { conversion: 0 }));
  const s = ranking.score({ reviewCount: 0, nightlyMinor: 1 });
  assert.ok(s > 0 && s < 1);
});
test('ranking weights sum to one and the aggregation expression is well formed', () => {
  assert.ok(Math.abs(Object.values(ranking.WEIGHTS).reduce((a, b) => a + b, 0) - 1) < 1e-9);
  const expr = ranking.scoreExpr({ targetMinor: 100 });
  assert.equal(Object.keys(expr)[0], '$add');
  assert.equal(expr.$add.length, 4);
});
test('search provider defaults to mongo, honours read preference, rejects unknown providers', () => {
  assert.equal(provider().name, 'mongo');
  assert.throws(() => provider('opensearch'), /Unsupported SEARCH_PROVIDER/);
  assert.equal(provider().readPreference, 'primary');
  process.env.SEARCH_READ_PREFERENCE = 'secondaryPreferred';
  try { assert.equal(provider().readPreference, 'secondaryPreferred'); } finally { delete process.env.SEARCH_READ_PREFERENCE; }
  const [stage] = provider().rankStage({ maxPrice: '5000' });
  assert.ok(stage.$set.rankScore);
  assert.deepEqual(applyFilters({}, { sort: 'best' }), { rankScore: -1, _id: -1 });
});

test('static assets: immutable only for the current release version, compressed, HTML never cached', async (t) => {
  Object.assign(process.env, { SESSION_SECRET: 'x'.repeat(40), PUBLIC_ORIGIN: 'http://127.0.0.1', RELEASE_ID: 'rel-1' });
  const { createApp } = require('../app');
  const server = http.createServer(createApp(new session.MemoryStore()));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const get = (p, headers = {}) => fetch('http://127.0.0.1:' + server.address().port + p, { headers });
  const cc = async (p) => (await get(p)).headers.get('cache-control');
  assert.equal(await cc('/output.css?v=rel-1'), 'public, max-age=31536000, immutable');
  assert.equal(await cc('/design/stays.js?v=rel-1'), 'public, max-age=31536000, immutable');
  assert.match(await cc('/output.css?v=stale'), /max-age=300/);
  assert.match(await cc('/output.css'), /max-age=300/);
  assert.match(await cc('/design/text.woff2'), /max-age=604800/);
  const worker = await get('/offline-worker.js');
  assert.doesNotMatch(worker.headers.get('cache-control') || '', /immutable|31536000/);
  const gz = await get('/output.css?v=rel-1', { 'accept-encoding': 'gzip' });
  assert.equal(gz.headers.get('content-encoding'), 'gzip');
  const page = await get('/auth/login');
  assert.match(page.headers.get('cache-control'), /no-store/);
  assert.match(await page.text(), /output\.css\?v=rel-1/);
});
