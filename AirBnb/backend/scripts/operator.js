require('dotenv').config();
const mongoose = require('mongoose');
const { Audit, Report, Job } = require('../models/operations');
const Booking = require('../models/booking'),
  Home = require('../models/home'),
  User = require('../models/user');
const { field, requireThat } = require('../lib/domain');
async function main() {
  const [action, id, ...words] = process.argv.slice(2);
  const actor = process.env.OPERATOR_ID;
  requireThat(
    actor && mongoose.isObjectIdOrHexString(actor),
    'Set OPERATOR_ID to the operator account id.'
  );
  await mongoose.connect(process.env.MONGODB_URI);
  if (action === 'reports') {
    for await (const r of Report.find({ status: 'open' })
      .sort({ createdAt: 1 })
      .limit(100))
      console.log(
        r.id,
        String(r.userId),
        r.homeId || '',
        JSON.stringify(r.message)
      );
    return;
  }
  await operate(actor, action, id, words.join(' '));
}
async function operate(actor, action, id, reason) {
  const text = field(reason, 2000);
  await mongoose.connection.transaction(async (session) => {
    if (action === 'resolve') {
      const r = await Report.findOneAndUpdate(
        { _id: id, status: 'open' },
        { $set: { status: 'resolved' } },
        { session }
      );
      requireThat(r, 'Open report not found.');
      const user = await User.findById(r.userId).session(session);
      if (user)
        await Job.create(
          [
            {
              kind: 'email',
              payload: {
                to: user.email,
                subject: 'Support request ' + id,
                text,
              },
            },
          ],
          { session }
        );
    } else if (action === 'suspend') {
      const h = await Home.findOneAndUpdate(
        { _id: id, status: { $in: ['draft', 'published'] } },
        { $set: { status: 'suspended' }, $inc: { revision: 1 } },
        { session }
      );
      requireThat(h, 'Active listing not found.');
      const stays = await Booking.find({
        homeId: id,
        status: 'confirmed',
        checkOutDate: { $gte: new Date() },
      }).session(session);
      const ids = [h.hostId, ...stays.map((s) => s.userId)];
      const users = await User.find({ _id: { $in: ids } }).session(session);
      for (const u of users)
        await Job.create(
          [
            {
              kind: 'email',
              payload: {
                to: u.email,
                subject: 'Listing suspended: ' + h.houseName,
                text,
              },
            },
          ],
          { session }
        );
    } else if (action === 'retry-job') {
      const result = await Job.updateOne(
        { _id: id, deadAt: { $type: 'date' } },
        {
          $set: { due: new Date(), attempts: 0 },
          $unset: { deadAt: 1, lease: 1 },
        },
        { session }
      );
      requireThat(
        result.modifiedCount,
        'No failed delivery available for retry.',
        409
      );
    } else if (action === 'suspend-user') {
      requireThat(String(id) !== String(actor), 'Choose another account.');
      const user = await User.findOneAndUpdate(
        { _id: id, disabledAt: null },
        { $set: { disabledAt: new Date() }, $inc: { version: 1 } },
        { session }
      );
      requireThat(user, 'Active account unavailable.', 404);
      await Home.updateMany(
        { hostId: id, status: { $in: ['draft', 'published'] } },
        { $set: { status: 'suspended' }, $inc: { revision: 1 } },
        { session }
      );
    } else if (action === 'refund') {
      const booking = await Booking.findById(id).session(session);
      requireThat(
        booking?.paymentId && !booking.amendmentId,
        'Captured payment unavailable.',
        409
      );
      if (['cancelled', 'refunded'].includes(booking.status)) return;
      requireThat(
        booking.status === 'confirmed',
        'Only a confirmed test charge can be overridden.',
        409
      );
      const capture = await require('../models/operations')
        .Capture.findById(booking.paymentId)
        .session(session);
      requireThat(
        capture?.state === 'received',
        'Payment already under review.',
        409
      );
      booking.status = 'cancelled';
      await booking.save({ session });
      await require('../lib/payments').releaseNights(booking, session);
      await require('../lib/payments').refundJob(capture, session);
      await require('../lib/reservations').receipt(
        await User.findById(booking.userId).session(session),
        booking,
        'cancelled',
        session
      );
    } else requireThat(false, 'Unknown operator command.');
    await Audit.create([{ actor, action, subject: id, reason: text }], {
      session,
    });
  });
}
module.exports = { operate };
if (require.main === module)
  main()
    .catch((e) => {
      console.error('Operator command failed:', e.name);
      process.exitCode = 1;
    })
    .finally(() => mongoose.disconnect());
