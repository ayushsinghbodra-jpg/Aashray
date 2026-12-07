const r = require('express').Router();
const { authenticated, verified, limit } = require('../lib/access');
const { requireThat, field } = require('../lib/domain');
const User = require('../models/user');
const Booking = require('../models/booking');
const { Report } = require('../models/operations');
const { Dispute } = require('../models/trust');
const identity = require('../lib/identity');
const disputes = require('../lib/disputes');
const moderation = require('../lib/moderation');

r.post('/identity/start', authenticated, verified, limit('identity', 5, 3600000), async (req, res) => {
  const { url } = await identity.request(User, req.user);
  if (url) return res.redirect(303, url);
  res.render('message', {
    title: 'Verification requested',
    message: 'An operator will review your request. You will see the result under Account.',
  });
});

// User report flow for messages, reviews and listings.
r.post('/report', authenticated, limit('report-content', 10, 3600000), async (req, res) => {
  requireThat(['message', 'review', 'listing'].includes(req.body.targetKind), 'Choose what you are reporting.');
  requireThat(/^[a-f0-9]{24}$/i.test(req.body.targetId || ''), 'Report target is invalid.');
  const report = await Report.create({
    userId: req.user._id,
    targetKind: req.body.targetKind,
    targetId: req.body.targetId,
    message: field(req.body.message, 2000),
  });
  res.render('message', { title: 'Report received', message: 'Thank you. Reference ' + report.id + '.' });
});

async function participant(req) {
  const booking = await Booking.findOne({
    _id: req.params.bookingId,
    $or: [{ userId: req.user._id }, { hostId: req.user._id }],
  });
  requireThat(booking, 'Reservation not found.', 404);
  return booking;
}
r.post('/bookings/:bookingId/dispute', authenticated, verified, limit('dispute', 5, 3600000), async (req, res) => {
  const booking = await participant(req);
  const damage = req.body.kind === 'damage';
  let claimMinor;
  if (damage) {
    claimMinor = Math.round(Number(req.body.claimRupees) * 100);
    require('../lib/damage').assertClaimable(booking, req.user._id, claimMinor);
  }
  requireThat(['confirmed', 'checked-in', 'completed', 'cancelled', 'refunded'].includes(booking.status), 'This reservation cannot be disputed.', 409);
  requireThat(!(await Dispute.exists({ bookingId: booking._id, status: { $ne: 'decided' } })), 'A dispute is already open.', 409);
  const dispute = await Dispute.create({
    bookingId: booking._id,
    openedBy: req.user._id,
    guestId: booking.userId,
    hostId: booking.hostId,
    reason: moderation.enforce(field(req.body.reason, 2000), { allow: ['email', 'phone', 'link'] }),
    ...(damage ? { kind: 'damage', claimMinor } : {}),
  });
  res.redirect(303, '/disputes/' + dispute.id);
});
r.get('/host/damage/:bookingId', authenticated, async (req, res) => {
  const booking = await Booking.findOne({ _id: req.params.bookingId, hostId: req.user._id });
  requireThat(booking, 'Reservation not found.', 404);
  const damage = require('../lib/damage');
  res.render('host/damage', { booking, windowDays: damage.windowDays(), capRupees: damage.capMinor() / 100 });
});
async function mine(req) {
  const d = await Dispute.findOne({ _id: req.params.id, $or: [{ guestId: req.user._id }, { hostId: req.user._id }] });
  requireThat(d, 'Dispute not found.', 404);
  return d;
}
r.get('/disputes/:id', authenticated, async (req, res) => {
  res.render('store/dispute', { d: await mine(req) });
});
r.post('/disputes/:id/evidence', authenticated, verified, limit('dispute-evidence', 20, 3600000), async (req, res) => {
  const d = await mine(req);
  disputes.assertMove(d.status, 'evidence');
  const text = moderation.enforce(field(req.body.text, 2000), { allow: ['email', 'phone', 'link'] });
  const role = String(d.guestId) === String(req.user._id) ? 'guest' : 'host';
  const done = await Dispute.updateOne(
    { _id: d._id, status: { $in: ['open', 'evidence'] }, 'evidence.49': { $exists: false } },
    { $set: { status: 'evidence' }, $push: { evidence: { by: req.user._id, role, text } } }
  );
  requireThat(done.matchedCount, 'Evidence can no longer be added.', 409);
  res.redirect(303, '/disputes/' + d.id);
});
module.exports = r;
