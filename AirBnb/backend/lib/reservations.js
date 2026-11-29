const mongoose = require('mongoose');
const Home = require('../models/home');
const Booking = require('../models/booking');
const { Night, Job } = require('../models/operations');
const { quote, sign, equal, requireThat, today, Problem } = require('./domain');

function signature(home, user, input, result, secret) {
  return sign(
    [
      String(home._id),
      String(user._id),
      input.checkInDate,
      input.checkOutDate,
      result.guests,
      result.snapshot,
      input.requestKey,
    ],
    secret
  );
}
async function confirm(user, input, secret) {
  requireThat(
    typeof input.requestKey === 'string' &&
      /^[a-f0-9-]{36}$/.test(input.requestKey),
    'Open a new quote.'
  );
  const key = { userId: user._id, requestKey: input.requestKey };
  function replay(existing) {
    const {guests,party} = require('./domain').partyOf(input);
    const previousParty = existing.snapshot.party;
    requireThat(
      (!!party === !!previousParty && (!party || Object.entries(party).every(([key,value])=>previousParty[key]===value))) &&
      String(existing.homeId) === input.homeId &&
        existing.numberOfGuests === guests &&
        existing.checkInDate.toISOString().slice(0, 10) === input.checkInDate &&
        existing.checkOutDate.toISOString().slice(0, 10) === input.checkOutDate,
      'This confirmation belongs to another stay.',
      409
    );
    return existing;
  }
  try {
    return await mongoose.connection.transaction(async (session) => {
      const existing = await Booking.findOne(key).session(session);
      if (existing) return replay(existing);
      // Serialize against archiving, suspension and changes to the listing terms.
      const home = await Home.findOneAndUpdate(
        { _id: input.homeId, status: 'published' },
        { $inc: { inventoryRevision: 1 } },
        { returnDocument: 'after', session }
      );
      requireThat(home, 'Listing is unavailable.', 404);
      requireThat(
        !home.hostId.equals(user._id),
        'Choose a different host’s listing.'
      );
      const result = quote(home, input);
      requireThat(
        equal(signature(home, user, input, result, secret), input.signature),
        'Your quote changed. Review the current price and confirm again.',
        409
      );
      const [booking] = await Booking.create(
        [
          {
            ...key,
            homeId: home._id,
            hostId: home.hostId,
            checkInDate: input.checkInDate,
            checkOutDate: input.checkOutDate,
            numberOfGuests: result.guests,
            snapshot: result.snapshot,
            status: 'confirmed',
          },
        ],
        { session }
      );
      await Night.insertMany(
        result.days.map((day) => ({
          day,
          homeId: home._id,
          bookingId: booking._id,
        })),
        { session, ordered: true }
      );
      await receipt(user, booking, 'confirmed', session);
      return booking;
    });
  } catch (err) {
    if (err.code !== 11000) throw err;
    const existing = await Booking.findOne(key);
    if (existing) return replay(existing);
    throw new Problem(
      409,
      'Some of these nights are unavailable. Choose other dates.'
    );
  }
}
async function receipt(user, booking, status, session) {
  const { houseName, totalMinor, currency } = booking.snapshot;
  const { money } = require('./domain');
  await Job.create(
    [
      {
        kind: 'email',
        payload: {
          to: user.email,
          subject: 'Reservation ' + status,
          text:
            'Reservation ' +
            booking.id +
            ' at ' +
            houseName +
            ' is ' +
            status +
            '. ' +
            booking.checkInDate.toISOString().slice(0, 10) +
            ' to ' +
            booking.checkOutDate.toISOString().slice(0, 10) +
            '. Total ' +
            money(totalMinor, currency) +
            '. No online payment collected.',
        },
      },
    ],
    { session }
  );
}
async function cancel(user, id) {
  await mongoose.connection.transaction(async (session) => {
    const booking = await Booking.findOne({
      _id: id,
      userId: user._id,
    }).session(session);
    requireThat(booking, 'Reservation not found.', 404);
    if (booking.status === 'cancelled') return;
    requireThat(
      booking.snapshot.cancelBeforeDay > today(booking.snapshot.timezone),
      'Cancellation window has closed.',
      409
    );
    booking.status = 'cancelled';
    await booking.save({ session });
    await Night.deleteMany({ bookingId: id }, { session });
    await receipt(user, booking, 'cancelled', session);
  });
}
module.exports = { confirm, cancel, signature };
