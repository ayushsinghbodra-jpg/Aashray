const { test } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const meili = require('../lib/search/meilisearch');
const sync = require('../lib/search-sync');
const { provider } = require('../lib/search-provider');
const Home = require('../models/home');
const cache = require('../lib/cache');

const env = { MEILI_URL: 'https://search.example.test/', MEILI_KEY: 'secret-key', MEILI_INDEX: 'homes_test' };
const oid = (n) => mongoose.Types.ObjectId.createFromTime(1700000000 + n);
const rec = () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, method: init.method, headers: init.headers, body: init.body ? JSON.parse(init.body) : undefined });
    return { ok: true, status: 200, json: async () => ({ hits: [{ id: String(oid(2)) }, { id: String(oid(1)) }] }) };
  };
  return { calls, fetchImpl };
};

test('config needs a URL and trims the trailing slash', () => {
  assert.throws(() => meili.config({}), /MEILI_URL/);
  assert.deepEqual(meili.config(env), { url: 'https://search.example.test', key: 'secret-key', index: 'homes_test' });
  assert.equal(meili.config({ MEILI_URL: 'http://x' }).index, 'homes');
});
test('indexed documents carry public fields only', () => {
  const doc = meili.toDoc({ _id: oid(5), hostId: 'secret-host', houseName: 'Palm', location: 'Goa', description: 'd'.repeat(900), nightlyMinor: 100, capacity: 2, status: 'published', amenities: ['Wifi'], icalUrl: 'https://private.example/x.ics', point: { coordinates: [1, 2] }, photos: [{}] });
  assert.equal(doc.id, String(oid(5)));
  assert.equal(doc.description.length, 500);
  assert.equal(doc.createdMs, 1700000005000);
  for (const hidden of ['hostId', 'icalUrl', 'point', 'photos', '_id']) assert.equal(hidden in doc, false, hidden);
  assert.deepEqual(doc.amenities, ['Wifi']);
  assert.equal(doc.bookingMode, 'instant');
});
test('canServe accepts plain filtered searches and refuses what only MongoDB answers exactly', () => {
  assert.equal(meili.canServe({}), true);
  assert.equal(meili.canServe({ location: 'Goa', sort: 'price-low', minPrice: '10', amenities: ['Wifi'] }), true);
  assert.equal(meili.canServe({ sort: 'rating' }), true);
  for (const refused of [{ checkInDate: '2027-01-01' }, { checkOutDate: '2027-01-03' }, { flexible: 'weekend' }, { month: '2027-03' }, { sort: 'distance' }, { sort: 'best' }, { nearLat: '1' }, { bounds: '1,2,3,4' }, { category: 'Trending' }, { sort: 'nonsense' }, { replaces: 'x' }])
    assert.equal(meili.canServe(refused), false, JSON.stringify(refused));
});
test('filters are built from validated input and cannot be injected through values', () => {
  assert.equal(meili.buildFilter({}), 'status = "published"');
  const f = meili.buildFilter({ location: 'Goa, India', instant: '1', freeCancellation: '1', minRating: '4', minPrice: '1000', maxPrice: '5000', propertyType: 'Cottage', category: 'Beach', bedrooms: '2', amenities: ['Wifi', 'Kitchen'] }, { guests: 3, party: { adults: 3, children: 0, infants: 0, pets: 1 } });
  for (const part of ['status = "published"', 'location = "Goa, India"', 'capacity >= 3', 'maxPets >= 1', 'bookingMode != "request"', 'cancellationPolicy NOT IN ["moderate", "strict"]', 'reviewAverage >= 4', 'nightlyMinor >= 100000', 'nightlyMinor <= 500000', 'propertyType = "Cottage"', 'category = "Beach"', 'bedrooms >= 2', 'amenities = "Wifi"', 'amenities = "Kitchen"'])
    assert.ok(f.includes(part), part + ' missing from ' + f);
  const evil = meili.buildFilter({ location: 'Goa" OR status = "draft', amenities: ['a\\" OR 1 = 1'] });
  assert.ok(evil.includes('location = "Goa\\" OR status = \\"draft"'), evil);
  assert.ok(evil.includes('amenities = "a\\\\\\" OR 1 = 1"'), evil);
  assert.equal(evil.split(' AND ').length, 3, 'values never become extra clauses');
  assert.equal(meili.buildFilter({ category: 'Trending' }), 'status = "published"');
});
test('search posts a ranked, paginated query with the API key and returns ids in order', async () => {
  const { calls, fetchImpl } = rec();
  const r = await meili.search({ location: 'Goa', sort: 'price-low' }, { page: 3, guests: 2 }, { env, fetchImpl });
  assert.deepEqual(r.ids, [String(oid(2)), String(oid(1))]);
  assert.equal(calls[0].url, 'https://search.example.test/indexes/homes_test/search');
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].headers.Authorization, 'Bearer secret-key');
  assert.deepEqual(calls[0].body.sort, ['nightlyMinor:asc', 'createdMs:desc']);
  assert.equal(calls[0].body.limit, 21);
  assert.equal(calls[0].body.offset, 40);
  assert.match(calls[0].body.filter, /location = "Goa"/);
  const bad = async () => ({ ok: false, status: 503 });
  await assert.rejects(() => meili.search({}, { page: 1 }, { env, fetchImpl: bad }), /returned 503/);
});
test('ensureIndex creates the index (ignoring "exists") and applies exact-match settings', async () => {
  const calls = [];
  let n = 0;
  const fetchImpl = async (url, init) => (calls.push([init.method, url.replace(env.MEILI_URL.slice(0, -1), ''), init.body && JSON.parse(init.body)]), n++ === 0 ? { ok: false, status: 409 } : { ok: true, status: 202, json: async () => ({}) });
  await meili.ensureIndex({ env, fetchImpl });
  assert.deepEqual(calls[0], ['POST', '/indexes', { uid: 'homes_test', primaryKey: 'id' }]);
  assert.equal(calls[1][0], 'PATCH');
  assert.equal(calls[1][1], '/indexes/homes_test/settings');
  assert.equal(calls[1][2].typoTolerance.enabled, false, 'location filters stay exact');
  assert.ok(calls[1][2].filterableAttributes.includes('location'));
  assert.ok(calls[1][2].sortableAttributes.includes('createdMs'));
});
test('upsert and remove send documents and ids, and skip empty batches', async () => {
  const { calls, fetchImpl } = rec();
  await meili.upsert([], { env, fetchImpl });
  await meili.remove([], { env, fetchImpl });
  assert.equal(calls.length, 0);
  await meili.upsert([{ _id: oid(1), houseName: 'A', status: 'published' }], { env, fetchImpl });
  await meili.remove([oid(3)], { env, fetchImpl });
  assert.match(calls[0].url, /\/documents\?primaryKey=id$/);
  assert.equal(calls[0].body[0].houseName, 'A');
  assert.match(calls[1].url, /\/documents\/delete-batch$/);
  assert.deepEqual(calls[1].body, [String(oid(3))]);
});

const cursor = (initial) => {
  const state = { cur: initial, updates: [] };
  return { state, Cursor: { findById: () => ({ lean: async () => state.cur }), updateOne: async (f, u) => { state.updates.push(u.$set); state.cur = u.$set; } } };
};
const homesModel = (rows, seen = []) => ({ find: (f) => (seen.push(f), { sort: () => ({ limit: () => ({ lean: async () => rows }) }) }) });
test('syncBatch upserts published listings, removes the rest and advances the cursor only on success', async () => {
  const at = new Date('2026-12-01T00:00:00Z');
  const rows = [{ _id: oid(1), updatedAt: at, status: 'published', houseName: 'A' }, { _id: oid(2), updatedAt: at, status: 'archived' }, { _id: oid(3), updatedAt: new Date('2026-12-02T00:00:00Z'), status: 'published', houseName: 'C' }];
  const { state, Cursor } = cursor(undefined);
  const calls = [];
  const adapter = { upsert: async (h) => calls.push(['up', h.map((x) => x.houseName)]), remove: async (ids) => calls.push(['rm', ids.length]) };
  const seen = [];
  assert.deepEqual(await sync.syncBatch({ Home: homesModel(rows, seen), Cursor, adapter }), { synced: 2, removed: 1 });
  assert.deepEqual(seen[0], {}, 'first run reads everything');
  assert.deepEqual(calls, [['up', ['A', 'C']], ['rm', 1]]);
  assert.equal(String(state.updates[0].lastId), String(oid(3)));
  assert.equal(state.updates[0].at.toISOString(), '2026-12-02T00:00:00.000Z');
  await sync.syncBatch({ Home: homesModel([], seen), Cursor, adapter });
  assert.ok(seen[1].$or, 'later runs resume from the (updatedAt, _id) cursor so equal timestamps are not skipped');
  assert.deepEqual(await sync.syncBatch({ Home: homesModel([]), Cursor, adapter }), { synced: 0, removed: 0 });
  const before = state.updates.length;
  const failing = { upsert: async () => { throw Error('meili down'); }, remove: async () => {} };
  await assert.rejects(() => sync.syncBatch({ Home: homesModel(rows), Cursor, adapter: failing }), /meili down/);
  assert.equal(state.updates.length, before, 'a failed batch does not move the cursor');
});
test('sync tick is off by default, backs off after a failure and recovers', async (t) => {
  sync.reset();
  t.mock.method(console, 'error', () => {});
  assert.equal(await sync.tick({ env: {} }), 'off');
  const on = { SEARCH_PROVIDER: 'meilisearch' };
  const { Cursor } = cursor(undefined);
  let healthy = false;
  const adapter = { ensureIndex: async () => { if (!healthy) throw Error('down'); }, upsert: async () => {}, remove: async () => {} };
  const deps = { Home: homesModel([{ _id: oid(1), updatedAt: new Date(), status: 'published' }]), Cursor, adapter };
  assert.equal(await sync.tick({ env: on, deps, now: 1000 }), 'failed');
  assert.equal(await sync.tick({ env: on, deps, now: 2000 }), 'waiting', 'inside the backoff window nothing is attempted');
  healthy = true;
  assert.equal(await sync.tick({ env: on, deps, now: 1000 + 6000 }), 'synced');
  assert.equal(await sync.tick({ env: on, deps: { ...deps, Home: homesModel([]) }, now: 1000 + 7000 }), 'idle');
  sync.reset();
});
test('provider factory returns the adapter on request and still refuses unknown names', () => {
  assert.equal(provider('meilisearch').name, 'meilisearch');
  assert.equal(typeof provider('meilisearch').canServe, 'function');
  assert.equal(typeof provider('meilisearch').rankStage, 'function', 'keeps the Mongo ranking for fallbacks');
  assert.equal(provider('mongo').name, 'mongo');
  assert.throws(() => provider('opensearch'), /Unsupported/);
});

async function runCatalog(query, { fetchImpl, found }, t) {
  process.env.SEARCH_PROVIDER = 'meilisearch';
  Object.assign(process.env, env);
  cache.clear();
  const realFetch = globalThis.fetch;
  globalThis.fetch = fetchImpl;
  const aggregates = [];
  t.mock.method(Home, 'aggregate', (pipe) => { aggregates.push(pipe); const c = { collation: () => c, read: () => c, then: (ok, no) => Promise.resolve([]).then(ok, no) }; return c; });
  t.mock.method(Home, 'find', () => ({ lean: async () => found }));
  const out = {};
  try {
    await require('../Controllers/storeController').catalog({ query, path: '/homes', session: {} }, { render: (v, d) => (out.data = d) });
  } finally {
    globalThis.fetch = realFetch;
    delete process.env.SEARCH_PROVIDER;
    for (const k of Object.keys(env)) delete process.env[k];
  }
  return { out, aggregates };
}
test('catalogue uses the index for plain searches and keeps the ranked order', async (t) => {
  const fetchImpl = async () => ({ ok: true, status: 200, json: async () => ({ hits: [{ id: String(oid(2)) }, { id: String(oid(1)) }] }) });
  const found = [{ _id: oid(1), houseName: 'One', nightlyMinor: 1, currency: 'INR' }, { _id: oid(2), houseName: 'Two', nightlyMinor: 2, currency: 'INR' }];
  const { out, aggregates } = await runCatalog({ location: 'Goa, India', sort: 'price-low' }, { fetchImpl, found }, t);
  assert.deepEqual(out.data.homes.map((h) => h.houseName), ['Two', 'One'], 'order comes from the search index');
  assert.equal(aggregates.some((p) => p.some((s) => s.$sort)), false, 'the Mongo search pipeline did not run');
});
test('catalogue falls back to MongoDB on an index error, a missing listing, or a query it cannot serve', async (t) => {
  const failing = async () => { throw Error('connection refused'); };
  t.mock.method(console, 'log', () => {});
  t.mock.method(console, 'error', () => {});
  const a = await runCatalog({ location: 'Goa, India' }, { fetchImpl: failing, found: [] }, t);
  assert.ok(a.aggregates.some((p) => p.some((s) => s.$sort)), 'index failure -> Mongo pipeline');
  t.mock.restoreAll();
  const stale = async () => ({ ok: true, status: 200, json: async () => ({ hits: [{ id: String(oid(9)) }] }) });
  const b = await runCatalog({}, { fetchImpl: stale, found: [] }, t);
  assert.ok(b.aggregates.some((p) => p.some((s) => s.$sort)), 'an id missing in MongoDB (stale index) -> Mongo pipeline');
  t.mock.restoreAll();
  let called = false;
  const spy = async () => { called = true; return { ok: true, status: 200, json: async () => ({ hits: [] }) }; };
  const c = await runCatalog({ checkInDate: '2027-03-10', checkOutDate: '2027-03-12' }, { fetchImpl: spy, found: [] }, t);
  assert.equal(called, false, 'date searches never touch the index');
  assert.ok(c.aggregates.some((p) => p.some((s) => s.$lookup)));
});
