// Web Push (VAPID). Off unless VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT are set.
// Each new in-app Notice becomes at most one push per subscription.
const Notice = () => require('../models/community').Notice;
const configured = (env = process.env) =>
  Boolean(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY && env.VAPID_SUBJECT);
function sender(env = process.env) {
  const webpush = require('web-push');
  webpush.setVapidDetails(env.VAPID_SUBJECT, env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY);
  return (sub, payload) => webpush.sendNotification(sub, payload, { TTL: 3600 });
}
const validEndpoint = (e) => {
  try {
    const u = new URL(e);
    return u.protocol === 'https:' && e.length <= 1000;
  } catch {
    return false;
  }
};
function payloadFor(notice) {
  const path = /^\/(?![/\\])/.test(notice.path || '') ? notice.path : '/notifications';
  return JSON.stringify({ title: 'Aashray', body: String(notice.text || '').slice(0, 140), path });
}
// Delivers one pending notice. Returns 'idle' | 'sent' | 'skipped'.
async function deliverOne({ env = process.env, send = undefined, now = new Date() } = {}) {
  if (!configured(env)) return 'idle';
  const Sub = require('../models/push');
  const User = require('../models/user');
  // Only recent notices: enabling push later must not replay history.
  const since = require('mongoose').Types.ObjectId.createFromTime(Math.floor((now.getTime() - 15 * 60000) / 1000));
  const notice = await Notice().findOneAndUpdate(
    { pushedAt: null, _id: { $gte: since } },
    { $set: { pushedAt: now } },
    { sort: { _id: 1 } }
  );
  if (!notice) return 'idle';
  const user = await User.findById(notice.userId).select('push disabledAt');
  if (!user || user.disabledAt || user.push === false) return 'skipped';
  const subs = await Sub.find({ userId: notice.userId }).limit(10);
  if (!subs.length) return 'skipped';
  const deliver = send || sender(env);
  const payload = payloadFor(notice);
  for (const s of subs) {
    try {
      await deliver({ endpoint: s.endpoint, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth } }, payload);
    } catch (e) {
      if ([404, 410].includes(e.statusCode)) await Sub.deleteOne({ _id: s._id });
      else console.error(JSON.stringify({ event: 'push_failed', status: e.statusCode || 0 }));
    }
  }
  return 'sent';
}
module.exports = { configured, deliverOne, payloadFor, validEndpoint };
