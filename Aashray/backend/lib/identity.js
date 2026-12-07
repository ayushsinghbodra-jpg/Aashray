// Identity verification: state machine + provider interface.
//   unverified -> pending -> verified | rejected ; rejected -> pending (retry)
// Provider interface: start(user) -> { ref }.  The 'manual' stub just records a
// request that an operator approves or rejects in /admin. A DigiLocker/Digio
// adapter would implement start() and feed results to apply().
const { createHmac, timingSafeEqual } = require('node:crypto');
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
// 'hosted' talks to an external KYC service (DigiLocker aggregator, Digio, etc.) through a small contract:
//   start:   POST STAYS_ID_URL  {reference, callbackUrl} with Bearer STAYS_ID_KEY
//            -> {ref, url}      url is where the person completes verification
//   result:  POST /webhooks/identity  {ref, status: 'verified'|'rejected'}
//            header x-signature = hex HMAC-SHA256 of the raw body with STAYS_ID_WEBHOOK_SECRET
// A real provider needs a thin mapping to this shape; nothing here is provider-specific.
const hosted = {
  name: 'hosted',
  async start(user, { env = process.env, fetchImpl = fetch } = {}) {
    requireThat(env.STAYS_ID_URL && env.STAYS_ID_WEBHOOK_SECRET, 'Identity provider unavailable.', 503);
    let body;
    try {
      const res = await fetchImpl(env.STAYS_ID_URL, {
        method: 'POST',
        signal: AbortSignal.timeout(8000),
        headers: { 'Content-Type': 'application/json', ...(env.STAYS_ID_KEY ? { Authorization: 'Bearer ' + env.STAYS_ID_KEY } : {}) },
        body: JSON.stringify({ reference: user.id, callbackUrl: (env.PUBLIC_URL || '') + '/webhooks/identity' }),
      });
      if (!res.ok) throw Error('status ' + res.status);
      body = await res.json();
    } catch {
      requireThat(false, 'Identity provider is not responding. Try again shortly.', 503);
    }
    requireThat(typeof body.ref === 'string' && body.ref.length <= 200, 'Identity provider unavailable.', 503);
    const url = typeof body.url === 'string' && /^https:\/\//.test(body.url) ? body.url : undefined;
    return { ref: body.ref, url };
  },
};
const providers = {
  manual: { name: 'manual', async start(user) { return { ref: 'manual-' + user.id }; } },
  hosted,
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
  const { ref, url } = await provider().start(user);
  const r = await User.updateOne(
    { _id: user._id, $or: [{ 'identity.status': status(user) }, ...(status(user) === 'unverified' ? [{ 'identity.status': null }] : [])] },
    { $set: { identity: { status: to, provider: provider().name, ref, updatedAt: new Date() } } }
  );
  requireThat(r.matchedCount, 'Identity status changed. Reload.', 409);
  return { url };
}
// Verifies and applies a provider result. Replays are harmless: only a pending request with this ref can change.
function verifyResult(raw, signature, env = process.env) {
  const secret = env.STAYS_ID_WEBHOOK_SECRET;
  requireThat(secret, 'Identity notifications are disabled.', 503);
  requireThat(Buffer.isBuffer(raw) && typeof signature === 'string' && /^[0-9a-f]{64}$/.test(signature), 'Invalid signature.', 400);
  requireThat(timingSafeEqual(createHmac('sha256', secret).update(raw).digest(), Buffer.from(signature, 'hex')), 'Invalid signature.', 400);
  let body;
  try {
    body = JSON.parse(raw.toString('utf8'));
  } catch {
    requireThat(false, 'Invalid identity event.', 400);
  }
  requireThat(typeof body?.ref === 'string' && ['verified', 'rejected'].includes(body.status), 'Invalid identity event.', 400);
  return body;
}
async function applyResult(User, { ref, status: to }) {
  const r = await User.updateOne(
    { 'identity.ref': ref, 'identity.provider': 'hosted', 'identity.status': 'pending' },
    { $set: { 'identity.status': to, 'identity.updatedAt': new Date() } }
  );
  return r.matchedCount === 1;
}
async function decide(User, userId, to) {
  requireThat(['verified', 'rejected'].includes(to), 'Choose verified or rejected.');
  const r = await User.updateOne(
    { _id: userId, 'identity.status': 'pending' },
    { $set: { 'identity.status': to, 'identity.updatedAt': new Date() } }
  );
  requireThat(r.matchedCount, 'No pending identity request.', 409);
}
module.exports = { transitions, next, status, assertCanBook, assertCanHost, request, decide, bookingLimit, verifyResult, applyResult, providers };
