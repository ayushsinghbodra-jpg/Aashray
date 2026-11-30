// SearchProvider contract used by the catalogue:
//   name                      identifier
//   readPreference            MongoDB read preference for catalogue reads ('primary' by default)
//   rankStage(input, ctx)     aggregation stages that add rankScore for sort=best
// Only the MongoDB provider exists. An OpenSearch/Meilisearch adapter was deliberately not
// built (free-tier target); it would implement this same shape plus an index sync worker.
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
  if (name !== 'mongo') throw Error('Unsupported SEARCH_PROVIDER: ' + name);
  return mongo;
}
module.exports = { provider };
