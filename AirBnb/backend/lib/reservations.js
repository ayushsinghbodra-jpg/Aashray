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
      input.replaces || null,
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
    const { guests, party } = require('./domain').partyOf(input);
    const previousParty = existing.snapshot.party;
    requireThat(
      String(existing.replaces || '') === String(input.replaces || '') &&
        !!party === !!previousParty &&
        (!party ||
          Object.entries(party).every(
            ([key, value]) => previousParty[key] === value
          )) &&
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
      if (require('./payments').enabled())
        requireThat(
          result.snapshot.totalMinor >= 100,
          'Test checkout requires a reservation of at least INR 1.'
        );
      let previous;
      if (input.replaces) {
        previous = await Booking.findOne({
          _id: input.replaces,
          userId: user._id,
          homeId: home._id,
        }).session(session);
        requireThat(previous, 'Original reservation unavailable.', 404);
        requireThat(
          previous.status === 'confirmed' &&
            !previous.amendmentId &&
            (!previous.paymentId || require('./payments').enabled()) &&
            previous.snapshot.cancelBeforeDay >
              today(previous.snapshot.timezone),
          'This reservation cannot be amended online.',
          409
        );
      }
      const [booking] = await Booking.create(
        [
          {
            ...key,
            ...(previous ? { replaces: previous._id } : {}),
            homeId: home._id,
            hostId: home.hostId,
            checkInDate: input.checkInDate,
            checkOutDate: input.checkOutDate,
            numberOfGuests: result.guests,
            snapshot: result.snapshot,
            ...(require('./payments').enabled()
              ? {
                  status: 'pending',
                  holdUntil: new Date(Date.now() + 30 * 60000),
                }
              : { status: 'confirmed' }),
          },
        ],
        { session }
      );
      let newDays = result.days;
      if (previous) {
        const retained = await Night.distinct('day', {
          bookingId: previous._id,
          day: { $in: result.days },
        }).session(session);
        if (booking.status === 'pending') previous.amendmentId = booking._id;
        else {
          previous.status = 'replaced';
          await Night.updateMany(
            { bookingId: previous._id, day: { $in: retained } },
            { $set: { bookingId: booking._id } },
            { session }
          );
          await Night.deleteMany({ bookingId: previous._id }, { session });
        }
        await previous.save({ session });
        newDays = newDays.filter((day) => !retained.includes(day));
      }
      if (newDays.length)
        await Night.insertMany(
          newDays.map((day) => ({
            day,
            homeId: home._id,
            bookingId: booking._id,
          })),
          { session, ordered: true }
        );
      if (booking.status === 'pending') {
        const payload = { bookingId: booking.id };
        await Job.insertMany(
          [
            { kind: 'expire-hold', due: booking.holdUntil, payload },
            ...[5, 25, 60, 1440].map((minutes) => ({
              kind: 'reconcile-payment',
              due: new Date(Date.now() + minutes * 60000),
              payload,
            })),
          ],
          { session, ordered: true }
        );
      } else await receipt(user, booking, 'confirmed', session);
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
    if (['cancelled', 'refunded', 'expired'].includes(booking.status)) return;
    requireThat(!booking.amendmentId, 'Cancel the pending change first.', 409);
    requireThat(
      ['pending', 'confirmed'].includes(booking.status),
      'This reservation can no longer be cancelled.',
      409
    );
    requireThat(
      booking.status === 'pending' ||
        booking.snapshot.cancelBeforeDay > today(booking.snapshot.timezone),
      'Cancellation window has closed.',
      409
    );
    booking.status = 'cancelled';
    await booking.save({ session });
    await require('./payments').releaseNights(booking, session);
    if (booking.paymentId) {
      const capture = await require('../models/operations')
        .Capture.findById(booking.paymentId)
        .session(session);
      await require('./payments').refundJob(capture, session);
    }
    await receipt(user, booking, 'cancelled', session);
  });
}
module.exports = { confirm, cancel, signature, receipt };
