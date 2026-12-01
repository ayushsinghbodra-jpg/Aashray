// SearchProvider contract used by the catalogue:
//   name                      identifier
//   readPreference            MongoDB read preference for catalogue reads ('primary' by default)
//   rankStage(input, ctx)     aggregation stages that add rankScore for sort=best
// Providers: mongo (default) and meilisearch (SEARCH_PROVIDER=meilisearch, see lib/search/meilisearch.js).
// Anything a non-Mongo provider cannot answer exactly falls back to the MongoDB pipeline.
const ranking = require('./ranking');
const mongo = {
  name: 'mongo',
  get readPreference() {
    return process.env.SEARCH_READ_PREFERENCE || 'primary';
  },
  rankStage(input = {}, now = Date.now()) {
    const targetMinor = Number(input.maxPrice) > 0 ? Number(input.maxPrice) * 100 : 0;
    return [{ $set: { rankScore: ranking.scoreExpr({ targetMinor }, now) } }];
  },
};
function provider(name = process.env.SEARCH_PROVIDER || 'mongo') {
  if (name === 'meilisearch') return { ...mongo, ...require('./search/meilisearch'), name: 'meilisearch' };
  if (name !== 'mongo') throw Error('Unsupported SEARCH_PROVIDER: ' + name);
  return mongo;
}
module.exports = { provider };
