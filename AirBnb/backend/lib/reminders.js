const mongoose = require('mongoose');
const { Reminder, Notice } = require('../models/community');
const Booking = require('../models/booking'),
  User = require('../models/user'),
  { Job } = require('../models/operations');
async function deliverOne(now = new Date()) {
  if (!(await Reminder.exists({ due: { $lte: now } }))) return;
  await mongoose.connection.transaction(async (session) => {
    const item = await Reminder.findOneAndDelete(
      { due: { $lte: now } },
      { sort: { due: 1 }, session }
    );
    if (!item) return;
    const booking = await Booking.findById(item.bookingId).session(session);
    const status = item.kind === 'arrival' ? 'confirmed' : 'completed';
    if (!booking || booking.status !== status) return;
    if (
      item.kind === 'arrival' &&
      require('./domain').today(booking.snapshot.timezone, now) >
        booking.checkInDate.toISOString().slice(0, 10)
    )
      return;
    if (
      item.kind === 'review' &&
      (booking.guestReview ||
        now >= require('./reviews').localDeadline(booking))
    )
      return;
    const user = await User.findById(booking.userId).session(session);
    if (!user || user.disabledAt) return;
    const text =
      (item.kind === 'arrival'
        ? 'Upcoming check-in at '
        : 'Review your stay at ') + booking.snapshot.houseName;
    const home =
      item.kind === 'arrival'
        ? await require('../models/home')
            .findById(booking.homeId)
            .select('arrivalMessage')
            .session(session)
        : null;
    const detail = home?.arrivalMessage
      ? text + ' · ' + home.arrivalMessage
      : text;
    const path =
      (item.kind === 'arrival' ? '/bookings/' : '/reviews/') + booking.id;
    await Notice.create([{ userId: user._id, text: detail, path }], {
      session,
    });
    if (user.reminders !== false)
      await Job.create(
        [
          {
            kind: 'email',
            payload: {
              to: user.email,
              subject: text,
              text: detail + '\n' + process.env.PUBLIC_ORIGIN + path,
            },
          },
        ],
        { session }
      );
  });
}
module.exports = { deliverOne };
