require('dotenv').config();
const mongoose = require('mongoose');
const Booking = require('../models/booking');
const { Night } = require('../models/operations');
const { nights } = require('../lib/domain');
async function inspect() {
  let bookings = 0,
    occupied = 0,
    errors = 0;
  for await (const b of Booking.find({}).cursor()) {
    bookings++;
    let expected = [
      'requested',
      'pending',
      'confirmed',
      'checked-in',
      'completed',
    ].includes(b.status === 'disputed' ? b.dispute.previousStatus : b.status)
      ? nights(
          b.checkInDate.toISOString().slice(0, 10),
          b.checkOutDate.toISOString().slice(0, 10)
        )
      : [];
    if (['requested', 'pending'].includes(b.status) && b.replaces) {
      const parent = await Booking.findOne({
        _id: b.replaces,
        amendmentId: b._id,
        status: 'confirmed',
      });
      if (!parent) errors++;
      else {
        const shared = nights(
          parent.checkInDate.toISOString().slice(0, 10),
          parent.checkOutDate.toISOString().slice(0, 10)
        );
        expected = expected.filter((day) => !shared.includes(day));
      }
    }
    const rows = await Night.find({ bookingId: b._id }).lean();
    const days = new Set(
      rows.filter((n) => n.homeId.equals(b.homeId)).map((n) => n.day)
    );
    if (
      !b.snapshot?.currency ||
      expected.length !== rows.length ||
      !expected.every((day) => days.has(day))
    ) {
      errors++;
      console.error('Reservation mismatch', b.id);
    }
    occupied += rows.length;
  }
  const total = await Night.countDocuments({
    bookingId: { $type: 'objectId' },
  });
  if (total !== occupied) errors++;
  return { bookings, occupied, total, errors };
}
if (require.main === module)
  (async () => {
    await mongoose.connect(process.env.MONGODB_URI, { autoIndex: false });
    const result = await inspect();
    console.log(result);
    if (result.errors) process.exitCode = 1;
  })()
    .catch((e) => {
      console.error('Inventory check failed', e.name);
      process.exitCode = 1;
    })
    .finally(() => mongoose.disconnect());
module.exports = { inspect };
