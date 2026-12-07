// "Recommended" ranking. score() is the reference implementation; scoreExpr() is the same
// formula as a MongoDB aggregation expression so the database can sort by it. A parity test
// (test/integration/ranking.test.js) keeps them aligned. Conversion needs booking history,
// so it is only used when a caller supplies it (JS path), not in the database sort.
const WEIGHTS = { rating: 0.4, recency: 0.2, price: 0.2, distance: 0.2 };
const PRIOR_MEAN = 4.0;
const PRIOR_WEIGHT = 5;
const DAY = 86400000;
const clamp = (n) => Math.max(0, Math.min(1, n));
function parts(home, ctx = {}, now = Date.now()) {
  const count = home.reviewCount || 0;
  const avg = home.reviewAverage || 0;
  // Bayesian average: few reviews are pulled toward the prior instead of ranking first on one 5-star.
  const rating = ((avg * count + PRIOR_MEAN * PRIOR_WEIGHT) / (count + PRIOR_WEIGHT)) / 5;
  const ageDays = Math.max(0, (now - (home.createdAt?.getTime?.() ?? home.createdMs ?? now)) / DAY);
  const recency = 1 / (1 + ageDays / 90);
  const price = ctx.targetMinor > 0 ? clamp(1 - Math.abs(home.nightlyMinor - ctx.targetMinor) / ctx.targetMinor) : 0.5;
  const distance = home.distanceMetres != null ? 1 / (1 + home.distanceMetres / 1000 / 10) : 0.5;
  return { rating, recency, price, distance };
}
function score(home, ctx = {}, now = Date.now()) {
  const p = parts(home, ctx, now);
  let total = WEIGHTS.rating * p.rating + WEIGHTS.recency * p.recency + WEIGHTS.price * p.price + WEIGHTS.distance * p.distance;
  if (ctx.conversion != null) total = total * 0.9 + 0.1 * clamp(ctx.conversion);
  return total;
}
function scoreExpr(ctx = {}, now = Date.now()) {
  const count = { $ifNull: ['$reviewCount', 0] };
  const avg = { $ifNull: ['$reviewAverage', 0] };
  const rating = { $divide: [{ $divide: [{ $add: [{ $multiply: [avg, count] }, PRIOR_MEAN * PRIOR_WEIGHT] }, { $add: [count, PRIOR_WEIGHT] }] }, 5] };
  const ageDays = { $max: [0, { $divide: [{ $subtract: [now, { $toLong: { $toDate: '$_id' } }] }, DAY] }] };
  const recency = { $divide: [1, { $add: [1, { $divide: [ageDays, 90] }] }] };
  const price = ctx.targetMinor > 0
    ? { $max: [0, { $min: [1, { $subtract: [1, { $divide: [{ $abs: { $subtract: ['$nightlyMinor', ctx.targetMinor] } }, ctx.targetMinor] }] }] }] }
    : 0.5;
  const distance = { $cond: [{ $ne: [{ $type: '$distanceMetres' }, 'missing'] }, { $divide: [1, { $add: [1, { $divide: ['$distanceMetres', 10000] }] }] }, 0.5] };
  return { $add: [{ $multiply: [WEIGHTS.rating, rating] }, { $multiply: [WEIGHTS.recency, recency] }, { $multiply: [WEIGHTS.price, price] }, { $multiply: [WEIGHTS.distance, distance] }] };
}
module.exports = { score, scoreExpr, parts, WEIGHTS };
