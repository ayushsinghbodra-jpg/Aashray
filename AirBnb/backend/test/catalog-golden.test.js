// Golden test: the exact MongoDB pipelines the catalogue builds for a spread of inputs.
// It guards refactors of the catalogue query. Regenerate deliberately with UPDATE_GOLDEN=1.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Home = require('../models/home');
const cache = require('../lib/cache');
const d = require('../lib/discovery');

const FIXED = Date.parse('2027-01-15T10:00:00Z');
const CASES = {
  'default': {},
  'location': { location: 'Goa, India' },
  'party and pets': { location: 'Goa, India', adults: '2', children: '1', pets: '1' },
  'price low': { minPrice: '1000', maxPrice: '5000', sort: 'price-low' },
  'rating': { sort: 'rating', minRating: '4' },
  'best': { sort: 'best', maxPrice: '6000' },
  'distance': { sort: 'distance', nearLat: '15.5', nearLng: '73.8' },
  'dates': { checkInDate: '2027-03-10', checkOutDate: '2027-03-13', location: 'Goa, India' },
  'flexible weekend': { flexible: 'weekend', month: '2027-03' },
  'trending': { category: 'Trending' },
  'features': { propertyType: d.types[0], amenities: [d.amenities[0], d.amenities[1]], bedrooms: '2' },
  'bounds': { bounds: '73.7,15.3,74.0,15.7' },
  'instant and page 3': { instant: '1', freeCancellation: '1', hostLanguage: 'English', page: '3' },
  'bad choice': { propertyType: 'Castle' },
  'horizon without flexible': { horizon: '3' },
  'bad price range': { minPrice: '9', maxPrice: '1' },
};
async function capture(query, route = '/homes') {
  const calls = [];
  const q = (pipe) => {
    const call = { pipeline: pipe };
    calls.push(call);
    const chain = { collation: (c) => ((call.collation = c), chain), read: (r) => ((call.read = r), chain), then: (ok, no) => Promise.resolve([]).then(ok, no) };
    return chain;
  };
  const original = Home.aggregate;
  Home.aggregate = q;
  const out = { calls };
  try {
    await require('../Controllers/storeController').catalog(
      { query, path: route, session: {} },
      { render: (view, data) => (out.render = { view, keys: Object.keys(data).sort(), page: data.page, search: data.search }), json: (d) => (out.json = d) }
    );
  } catch (e) {
    out.error = e.message;
  } finally {
    Home.aggregate = original;
  }
  return out;
}
test('catalogue pipelines match the recorded golden output', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: FIXED });
  cache.clear();
  const actual = {};
  for (const [name, query] of Object.entries(CASES)) {
    cache.clear();
    actual[name] = await capture(query);
  }
  cache.clear();
  actual['count route'] = await capture({ location: 'Goa, India' }, '/homes/count');
  const file = path.join(__dirname, 'fixtures/catalog-pipelines.json');
  if (process.env.UPDATE_GOLDEN === '1') fs.writeFileSync(file, JSON.stringify(actual, null, 1) + '\n');
  const golden = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual(JSON.parse(JSON.stringify(actual)), golden);
  assert.ok(Object.keys(golden).length >= 17);
  assert.ok(golden.dates.calls[0].pipeline.some((s) => s.$lookup), 'date search uses the nights lookup');
  assert.equal(golden['bad choice'].error !== undefined, true);
});
