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
  const text = field(words.join(' '), 2000);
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
    } else throw Error('Unknown operator command');
    await Audit.create([{ actor, action, subject: id, reason: text }], {
      session,
    });
  });
}
main()
  .catch((e) => {
    console.error('Operator command failed:', e.name);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
