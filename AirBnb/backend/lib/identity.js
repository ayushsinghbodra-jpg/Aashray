// Identity verification: state machine + provider interface.
//   unverified -> pending -> verified | rejected ; rejected -> pending (retry)
// Provider interface: start(user) -> { ref }.  The 'manual' stub just records a
// request that an operator approves or rejects in /admin. A DigiLocker/Digio
// adapter would implement start() and feed results to apply().
const { requireThat } = require('./domain');
const transitions = {
  unverified: ['pending'],
  pending: ['verified', 'rejected'],
  rejected: ['pending'],
  verified: [],
};
function next(from, to) {
  requireThat(
    (transitions[from || 'unverified'] || []).includes(to),
    'Identity status cannot change from ' + (from || 'unverified') + ' to ' + to + '.',
    409
  );
  return to;
}
const providers = {
  manual: { name: 'manual', async start(user) { return { ref: 'manual-' + user.id }; } },
};
function provider(name = process.env.STAYS_ID_PROVIDER || 'manual') {
  requireThat(providers[name], 'Identity provider unavailable.', 503);
  return providers[name];
}
const status = (user) => user?.identity?.status || 'unverified';
// STAYS_ID_BOOKING_ABOVE_MINOR: unset/0 disables. STAYS_ID_HOSTS=true gates publishing.
function bookingLimit(env = process.env) {
  const n = Number(env.STAYS_ID_BOOKING_ABOVE_MINOR);
  return Number.isInteger(n) && n > 0 ? n : null;
}
function assertCanBook(user, totalMinor, env = process.env) {
  const limit = bookingLimit(env);
  requireThat(
    limit === null || totalMinor <= limit || status(user) === 'verified',
    'Bookings above INR ' + (limit / 100).toFixed(0) + ' need verified identity. Verify under Account.',
    403
  );
}
function assertCanHost(user, env = process.env) {
  requireThat(
    env.STAYS_ID_HOSTS !== 'true' || status(user) === 'verified',
    'Verify your identity under Account before publishing a listing.',
    403
  );
}
async function request(User, user) {
  const to = next(status(user), 'pending');
  const { ref } = await provider().start(user);
  const r = await User.updateOne(
    { _id: user._id, $or: [{ 'identity.status': status(user) }, ...(status(user) === 'unverified' ? [{ 'identity.status': null }] : [])] },
    { $set: { identity: { status: to, provider: provider().name, ref, updatedAt: new Date() } } }
  );
  requireThat(r.matchedCount, 'Identity status changed. Reload.', 409);
}
async function decide(User, userId, to) {
  requireThat(['verified', 'rejected'].includes(to), 'Choose verified or rejected.');
  const r = await User.updateOne(
    { _id: userId, 'identity.status': 'pending' },
    { $set: { 'identity.status': to, 'identity.updatedAt': new Date() } }
  );
  requireThat(r.matchedCount, 'No pending identity request.', 409);
}
module.exports = { transitions, next, status, assertCanBook, assertCanHost, request, decide, bookingLimit };
