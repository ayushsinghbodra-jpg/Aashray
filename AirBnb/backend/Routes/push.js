const r = require('express').Router();
const { authenticated, verified, limit } = require('../lib/access');
const { requireThat } = require('../lib/domain');
const push = require('../lib/push');
const Sub = require('../models/push');
const User = require('../models/user');

r.get('/push/key', authenticated, (req, res) => {
  requireThat(push.configured(), 'Push notifications are not enabled.', 404);
  res.json({ key: process.env.VAPID_PUBLIC_KEY });
});
r.post('/push/subscribe', authenticated, verified, limit('push', 20, 3600000), async (req, res) => {
  requireThat(push.configured(), 'Push notifications are not enabled.', 404);
  const { endpoint, p256dh, auth } = req.body;
  requireThat(push.validEndpoint(endpoint), 'Invalid subscription.');
  requireThat(/^[\w-]{40,200}$/.test(p256dh || '') && /^[\w-]{10,60}$/.test(auth || ''), 'Invalid subscription.');
  requireThat((await Sub.countDocuments({ userId: req.user._id })) < 10 || (await Sub.exists({ endpoint })), 'Too many devices.', 409);
  await Sub.updateOne({ endpoint }, { $set: { userId: req.user._id, keys: { p256dh, auth } } }, { upsert: true });
  res.sendStatus(204);
});
r.post('/push/unsubscribe', authenticated, async (req, res) => {
  await Sub.deleteOne({ endpoint: String(req.body.endpoint || ''), userId: req.user._id });
  res.sendStatus(204);
});
r.post('/settings/push', authenticated, async (req, res) => {
  await User.updateOne({ _id: req.user._id }, { $set: { push: req.body.push === 'on' } });
  res.redirect(303, '/settings');
});
// Device recognition for fraud protection is opt-in.
r.post('/settings/device', authenticated, async (req, res) => {
  const on = req.body.deviceConsent === 'on';
  await User.updateOne({ _id: req.user._id }, { $set: { deviceConsent: on }, ...(on ? {} : { $unset: { knownDevices: '' } }) });
  res.redirect(303, '/settings');
});
module.exports = r;
