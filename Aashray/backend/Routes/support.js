const r = require('express').Router();
const { authenticated, verified, limit } = require('../lib/access');
const { requireThat, field } = require('../lib/domain');
const { Report } = require('../models/operations');
const moderation = require('../lib/moderation');
const support = require('../lib/support');

r.get('/help', (req, res) => {
  const q = String(req.query.q || '').slice(0, 80);
  res.render('help', { topics: require('../lib/help').find(q), q });
});
r.get('/support', authenticated, async (req, res) => {
  const tickets = await Report.find({ userId: req.user._id }).sort({ _id: -1 }).limit(30).select('message status createdAt firstResponseAt replies');
  res.render('support', { tickets, label: support.STATUS_LABEL, hours: support.hours(), respondedIn: support.respondedIn });
});
async function mine(req) {
  const t = await Report.findOne({ _id: req.params.id, userId: req.user._id });
  requireThat(t, 'Support request not found.', 404);
  return t;
}
r.get('/support/:id', authenticated, async (req, res) => {
  res.render('support-ticket', { ticket: await mine(req), label: support.STATUS_LABEL, hours: support.hours(), respondedIn: support.respondedIn });
});
r.post('/support/:id/reply', authenticated, verified, limit('support-reply', 20, 3600000), async (req, res) => {
  const t = await mine(req);
  requireThat(t.status !== 'resolved', 'This request is resolved. Open a new request.', 409);
  const text = moderation.enforce(field(req.body.text, 2000), { allow: ['email', 'phone', 'link'] });
  const done = await Report.updateOne(
    { _id: t._id, userId: req.user._id, status: { $ne: 'resolved' }, 'replies.59': { $exists: false } },
    { $set: { status: 'open' }, $push: { replies: { by: 'user', text, at: new Date() } } }
  );
  requireThat(done.matchedCount, 'This request cannot take more replies.', 409);
  res.redirect(303, '/support/' + t.id);
});
module.exports = r;
