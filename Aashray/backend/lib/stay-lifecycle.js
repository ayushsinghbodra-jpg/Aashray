const mongoose = require('mongoose');
const Booking = require('../models/booking');
const { requireThat, today } = require('./domain');

const hostTransitions = new Map([
  ['checked-in', 'confirmed'],
  ['completed', 'checked-in'],
]);
async function hostTransition(hostId, id, next, now = new Date()) {
  const expected = hostTransitions.get(next);
  requireThat(expected, 'Unknown stay transition.');
  return mongoose.connection.transaction(async (session) => {
    const booking = await Booking.findOne({ _id: id, hostId }).session(session);
    requireThat(booking, 'Stay unavailable.', 404);
    if (booking.status === next) return booking;
    requireThat(
      !booking.amendmentId && booking.status === expected,
      'The stay has changed.',
      409
    );
    const localDay = today(booking.snapshot.timezone, now);
    const arrival = booking.checkInDate.toISOString().slice(0, 10),
      departure = booking.checkOutDate.toISOString().slice(0, 10);
    requireThat(
      next === 'completed'
        ? localDay >= departure
        : localDay >= arrival && localDay < departure,
      'This action is outside the stay dates.',
      409
    );
    booking.status = next;
    if (
      next === 'completed' &&
      (booking.paymentId || booking.snapshot.creditMinor)
    ) {
      booking.payout = {
        status: 'simulated',
        amount:
          booking.snapshot.totalMinor +
          (booking.snapshot.creditMinor || 0) -
          (booking.snapshot.serviceMinor || 0) -
          (booking.snapshot.gstMinor || 0),
        recordedAt: now,
      };
    }
    await booking.save({ session });
    if (next === 'completed')
      await require('../models/community').Reminder.create(
        [
          {
            bookingId: booking._id,
            kind: 'review',
            due: new Date(now.getTime() + 86400000),
          },
        ],
        { session }
      );
    if (next === 'completed')
      await require('../models/community').Notice.insertMany(
        [booking.userId, booking.hostId].map((userId) => ({
          userId,
          text: 'Review your stay at ' + booking.snapshot.houseName,
          path: '/reviews/' + booking.id,
        })),
        { session, ordered: true }
      );
    return booking;
  });
}
module.exports = { hostTransition };
