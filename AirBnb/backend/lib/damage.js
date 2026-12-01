// Host damage claims: a dispute of kind "damage", filed by the host after a completed stay.
// Decisions are recorded; no deposit is held and no money moves in this deployment.
const { requireThat, today } = require('./domain');
const windowDays = (env = process.env) => Math.min(30, Math.max(1, Number(env.STAYS_DAMAGE_WINDOW_DAYS) || 7));
const capMinor = (env = process.env) => Math.max(100, Number(env.STAYS_DAMAGE_CAP_MINOR) || 5000000);
const dayNumber = (iso) => Math.floor(Date.parse(iso) / 86400000);
function assertClaimable(booking, userId, claimMinor, { env = process.env, now = new Date() } = {}) {
  requireThat(String(booking.hostId) === String(userId), 'Only the host can file a damage claim.', 403);
  requireThat(booking.status === 'completed', 'A damage claim can be filed after the stay is completed.', 409);
  const checkout = booking.checkOutDate.toISOString().slice(0, 10);
  const todayLocal = today(booking.snapshot?.timezone || 'Asia/Kolkata', now);
  const elapsed = dayNumber(todayLocal) - dayNumber(checkout);
  requireThat(elapsed <= windowDays(env), 'The ' + windowDays(env) + '-day window for damage claims has closed.', 409);
  requireThat(Number.isInteger(claimMinor) && claimMinor >= 100 && claimMinor <= capMinor(env), 'Claim between INR 1 and INR ' + capMinor(env) / 100 + '.', 422);
}
module.exports = { assertClaimable, windowDays, capMinor };
