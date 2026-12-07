// Meilisearch search provider. Opt in with SEARCH_PROVIDER=meilisearch, MEILI_URL, MEILI_KEY
// (and optionally MEILI_INDEX, default "homes"). MongoDB stays the source of truth: the index holds
// public listing fields only and is filled by lib/search-sync.js. The catalogue asks canServe(); any
// query this adapter cannot answer exactly (dates, flexible dates, geo, map bounds, trending, the
// "best" ranking) and any Meilisearch error fall back to the MongoDB pipeline.
// NOTE: written against the Meilisearch v1 HTTP API and tested with a mocked server; it has not been
// run against a live Meilisearch instance.
const SETTINGS = {
  searchableAttributes: ['houseName', 'location', 'description'],
  filterableAttributes: ['status', 'location', 'nightlyMinor', 'capacity', 'maxPets', 'propertyType', 'category', 'bookingMode', 'cancellationPolicy', 'hostLanguage', 'amenities', 'bedrooms', 'beds', 'bathrooms', 'reviewAverage'],
  sortableAttributes: ['nightlyMinor', 'reviewAverage', 'createdMs'],
  typoTolerance: { enabled: false }, // location filters must stay exact
};
const q = (v) => '"' + String(v).replaceAll('\\', '\\\\').replaceAll('"', '\\"') + '"';
function config(env = process.env) {
  if (!env.MEILI_URL) throw Error('SEARCH_PROVIDER=meilisearch needs MEILI_URL');
  return { url: env.MEILI_URL.replace(/\/$/, ''), key: env.MEILI_KEY || '', index: env.MEILI_INDEX || 'homes' };
}
/** @param {string} path @param {{method?: string, body?: any, env?: any, fetchImpl?: any}} [opts] */
async function call(path, { method = 'GET', body, env = process.env, fetchImpl = fetch } = {}) {
  const c = config(env);
  const res = await fetchImpl(c.url + path, {
    method,
    signal: AbortSignal.timeout(4000),
    headers: { 'Content-Type': 'application/json', ...(c.key ? { Authorization: 'Bearer ' + c.key } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw Error('Meilisearch ' + method + ' ' + path + ' returned ' + res.status);
  return res.status === 204 ? null : res.json();
}
// Public fields only: no host id, no private notes, no coordinates beyond what the page shows.
function toDoc(home) {
  const id = String(home._id);
  const created = home._id.getTimestamp ? home._id.getTimestamp().getTime() : 0;
  return {
    id, houseName: home.houseName, location: home.location, description: String(home.description || '').slice(0, 500),
    nightlyMinor: home.nightlyMinor, capacity: home.capacity, maxPets: home.maxPets || 0, propertyType: home.propertyType, category: home.category,
    bookingMode: home.bookingMode || 'instant', cancellationPolicy: home.cancellationPolicy, hostLanguage: home.hostLanguage,
    amenities: home.amenities || [], bedrooms: home.bedrooms, beds: home.beds, bathrooms: home.bathrooms,
    reviewAverage: home.reviewAverage, reviewCount: home.reviewCount || 0, status: home.status, createdMs: created,
  };
}
const SORTS = { newest: ['createdMs:desc'], 'price-low': ['nightlyMinor:asc', 'createdMs:desc'], 'price-high': ['nightlyMinor:desc', 'createdMs:desc'], rating: ['reviewAverage:desc', 'createdMs:desc'] };
// True only when this adapter answers the query exactly as the MongoDB pipeline would.
function canServe(input = {}) {
  const unsupported = ['checkInDate', 'checkOutDate', 'flexible', 'horizon', 'month', 'nearLat', 'nearLng', 'bounds', 'replaces'];
  if (unsupported.some((k) => input[k])) return false;
  if (input.category === 'Trending') return false;
  return Object.hasOwn(SORTS, input.sort || 'newest');
}
// input must already be validated (catalog-query.build); values are still quoted defensively.
/** @param {any} input @param {{guests?: number, party?: any}} [ctx] */
function buildFilter(input, { guests, party } = {}) {
  const f = ['status = "published"'];
  if (input.location) f.push('location = ' + q(input.location));
  if (party || input.numberOfGuests) f.push('capacity >= ' + Number(guests));
  if (party?.pets) f.push('maxPets >= ' + Number(party.pets));
  if (input.instant) f.push('bookingMode != "request"');
  if (input.freeCancellation) f.push('cancellationPolicy NOT IN ["moderate", "strict"]');
  if (input.minRating) f.push('reviewAverage >= ' + Number(input.minRating));
  if (input.minPrice) f.push('nightlyMinor >= ' + Number(input.minPrice) * 100);
  if (input.maxPrice) f.push('nightlyMinor <= ' + Number(input.maxPrice) * 100);
  if (input.propertyType) f.push('propertyType = ' + q(input.propertyType));
  if (input.hostLanguage) f.push('hostLanguage = ' + q(input.hostLanguage));
  if (input.category && input.category !== 'Trending') f.push('category = ' + q(input.category));
  for (const key of ['bedrooms', 'beds', 'bathrooms']) if (input[key]) f.push(key + ' >= ' + Number(input[key]));
  for (const a of [].concat(input.amenities || [])) f.push('amenities = ' + q(a));
  return f.join(' AND ');
}
// Returns { ids } in ranked order, at most pageSize + 1 (the extra one signals a next page).
/** @param {any} input @param {{page?: number, guests?: number, party?: any}} [opts] @param {any} [deps] */
async function search(input, { page = 1, guests, party } = {}, deps = {}) {
  const c = config(deps.env);
  const r = await call('/indexes/' + encodeURIComponent(c.index) + '/search', {
    method: 'POST', ...deps,
    body: { q: '', filter: buildFilter(input, { guests, party }), sort: SORTS[input.sort || 'newest'], limit: 21, offset: (page - 1) * 20, attributesToRetrieve: ['id'] },
  });
  return { ids: r.hits.map((h) => h.id) };
}
/** @param {any} [deps] */
async function ensureIndex(deps = {}) {
  const c = config(deps.env);
  try {
    await call('/indexes', { method: 'POST', ...deps, body: { uid: c.index, primaryKey: 'id' } });
  } catch {
    /* already exists */
  }
  await call('/indexes/' + encodeURIComponent(c.index) + '/settings', { method: 'PATCH', ...deps, body: SETTINGS });
}
/** @param {any[]} homes @param {any} [deps] */
async function upsert(homes, deps = {}) {
  if (!homes.length) return;
  await call('/indexes/' + encodeURIComponent(config(deps.env).index) + '/documents?primaryKey=id', { method: 'POST', ...deps, body: homes.map(toDoc) });
}
/** @param {any[]} ids @param {any} [deps] */
async function remove(ids, deps = {}) {
  if (!ids.length) return;
  await call('/indexes/' + encodeURIComponent(config(deps.env).index) + '/documents/delete-batch', { method: 'POST', ...deps, body: ids.map(String) });
}
module.exports = { name: 'meilisearch', SETTINGS, config, call, toDoc, canServe, buildFilter, search, ensureIndex, upsert, remove, q };
