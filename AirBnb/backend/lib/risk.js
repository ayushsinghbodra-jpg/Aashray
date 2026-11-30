// Rule-based booking risk. Pure: callers pass facts, get {score, reasons, level}.
const RULES = [
  ['new-account', 20, (f) => f.accountAgeDays < 2],
  ['high-value', 25, (f) => f.totalMinor >= (f.highValueMinor ?? 5000000)],
  ['rapid-bookings', 25, (f) => f.bookingsLastDay >= 3],
  ['failed-payments', 20, (f) => f.failedPayments >= 2],
  ['geo-mismatch', 15, (f) => f.country && f.homeCountry && f.country !== f.homeCountry],
  ['new-device', 10, (f) => f.newDevice === true],
  ['unverified-id', 10, (f) => f.identity !== 'verified' && f.totalMinor >= (f.highValueMinor ?? 5000000) / 2],
];
function score(facts) {
  const hit = RULES.filter(([, , test]) => test(facts));
  const total = Math.min(100, hit.reduce((s, [, w]) => s + w, 0));
  return { score: total, reasons: hit.map(([name]) => name) };
}
const threshold = (env = process.env) => Number(env.STAYS_RISK_THRESHOLD) || 50;
const needsReview = (result, env) => result.score >= threshold(env);
module.exports = { score, needsReview, threshold, RULES };
