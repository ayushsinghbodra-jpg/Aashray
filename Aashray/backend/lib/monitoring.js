// Error reporting to Sentry, off unless SENTRY_DSN is set. Uses Sentry's HTTP envelope API
// directly (no SDK, so no extra dependency tree). Only error type, message, stack, release,
// route and request id are sent: never bodies, cookies, query strings or user data.
const { createHash } = require('node:crypto');
function parseDsn(dsn) {
  try {
    const u = new URL(dsn);
    const project = u.pathname.replace(/^\/+/, '');
    if (!u.username || !/^\d+$/.test(project)) return null;
    return { key: u.username, url: u.protocol + '//' + u.host + '/api/' + project + '/envelope/' };
  } catch {
    return null;
  }
}
const seen = new Map();
let windowStart = 0;
let sentInWindow = 0;
function allow(fingerprint, now) {
  if (windowStart === 0 || now - windowStart > 60000) [windowStart, sentInWindow] = [now, 0];
  if (sentInWindow >= 20) return false; // flood guard: at most 20 events a minute
  const last = seen.get(fingerprint);
  if (last !== undefined && now - last < 60000) return false; // one per distinct error per minute
  seen.set(fingerprint, now);
  if (seen.size > 200) seen.delete(seen.keys().next().value);
  sentInWindow++;
  return true;
}
function envelope(err, ctx, env) {
  const id = createHash('sha1').update(String(Math.random()) + Date.now()).digest('hex').slice(0, 32);
  const event = {
    event_id: id,
    timestamp: Date.now() / 1000,
    platform: 'node',
    level: 'error',
    release: env.RELEASE_ID || 'development',
    environment: env.NODE_ENV || 'development',
    tags: { request_id: ctx.requestId, route: ctx.route, status: String(ctx.status || '') },
    exception: { values: [{ type: err.name || 'Error', value: String(err.message).slice(0, 500), stacktrace: { frames: String(err.stack || '').split('\n').slice(1, 30).reverse().map((f) => ({ filename: f.trim().slice(0, 300) })) } }] },
  };
  const header = { event_id: id, sent_at: new Date().toISOString() };
  return [JSON.stringify(header), JSON.stringify({ type: 'event' }), JSON.stringify(event)].join('\n');
}
async function capture(err, ctx = {}, { env = process.env, fetchImpl = fetch, now = Date.now() } = {}) {
  const dsn = env.SENTRY_DSN && parseDsn(env.SENTRY_DSN);
  if (!dsn) return false;
  const fp = (err.name || '') + '|' + String(err.message).slice(0, 100) + '|' + (ctx.route || '');
  if (!allow(fp, now)) return false;
  try {
    await fetchImpl(dsn.url, {
      method: 'POST',
      signal: AbortSignal.timeout(3000),
      headers: { 'Content-Type': 'application/x-sentry-envelope', 'X-Sentry-Auth': 'Sentry sentry_version=7, sentry_client=aashray/1.0, sentry_key=' + dsn.key },
      body: envelope(err, ctx, env),
    });
    return true;
  } catch {
    return false; // monitoring must never break a request
  }
}
const reset = () => (seen.clear(), (windowStart = 0), (sentInWindow = 0));
module.exports = { capture, parseDsn, envelope, reset };
