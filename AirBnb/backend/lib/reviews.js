const mongoose = require('mongoose');
const Booking = require('../models/booking'),
  Home = require('../models/home');
const { field, integer, requireThat, today } = require('./domain');
const categories = ['cleanliness', 'accuracy', 'communication', 'value'];
const deadline = (b) =>
  require('./calendar').addDays(b.checkOutDate.toISOString().slice(0, 10), 14);
function localDeadline(booking) {
  const date = deadline(booking),
    midnight = Date.parse(date);
  let low = midnight - 86400000,
    high = midnight + 86400000;
  while (high - low > 1) {
    const mid = Math.floor((high + low) / 2);
    if (today(booking.snapshot.timezone, new Date(mid)) < date) low = mid;
    else high = mid;
  }
  return new Date(high);
}
async function reveal(booking, session, now) {
  if (booking.reviewsVisible || !(booking.guestReview || booking.hostReview))
    return;
  if (
    !(booking.guestReview && booking.hostReview) &&
    today(booking.snapshot.timezone, now) < deadline(booking)
  )
    return;
  booking.reviewsVisible = true;
  if (booking.guestReview) {
    const rating =
      categories.reduce((sum, key) => sum + booking.guestReview[key], 0) /
      categories.length;
    await Home.updateOne(
      { _id: booking.homeId },
      [
        {
          $set: {
            reviewSum: { $add: [{ $ifNull: ['$reviewSum', 0] }, rating] },
            reviewCount: { $add: [{ $ifNull: ['$reviewCount', 0] }, 1] },
          },
        },
        {
          $set: { reviewAverage: { $divide: ['$reviewSum', '$reviewCount'] } },
        },
      ],
      { session, updatePipeline: true }
    );
  }
  await booking.save({ session });
}
async function submit(id, user, body, now = new Date()) {
  return mongoose.connection.transaction(async (session) => {
    const booking = await Booking.findOne({
      _id: id,
      status: 'completed',
      $or: [{ userId: user._id }, { hostId: user._id }],
    }).session(session);
    requireThat(booking, 'Completed stay unavailable.', 404);
    const day = today(booking.snapshot.timezone, now);
    requireThat(
      day >= booking.checkOutDate.toISOString().slice(0, 10) &&
        day < deadline(booking),
      'Review window closed.',
      409
    );
    const guest = booking.userId.equals(user._id),
      key = guest ? 'guestReview' : 'hostReview';
    requireThat(!booking[key], 'Review already submitted.', 409);
    booking[key] = {
      text: require('./moderation').enforce(field(body.text, 2000)),
      ...(guest
        ? Object.fromEntries(categories.map((k) => [k, integer(body[k], 1, 5)]))
        : {}),
    };
    await booking.save({ session });
    await reveal(booking, session, now);
    if (!booking.reviewsVisible) {
      await require('../models/operations').Job.create(
        [
          {
            kind: 'reveal-review',
            due: localDeadline(booking),
            payload: { bookingId: booking.id },
          },
        ],
        { session }
      );
    }
  });
}
async function publish(id, now = new Date()) {
  await mongoose.connection.transaction(async (session) => {
    const b = await Booking.findById(id).session(session);
    if (b) await reveal(b, session, now);
  });
}
module.exports = { submit, publish, categories, deadline, localDeadline };
